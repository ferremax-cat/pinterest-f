/**
 * PANEL DEL CARRITO
 *
 * Dos vistas segun el rol:
 * - Vendedor: ventana centrada, semaforo de credito, reordenar por prioridad.
 * - Cliente: lamina lateral con imagen, sin nada de credito.
 *
 * El precio se pide siempre a js/precios.js. Este modulo solo dibuja.
 */

import * as Obs from './observaciones.js';
import * as Hab from './habituales.js';
// Cliente nuevo en una cuenta puente: datos del comercio (lo usa tambien busqueda-clientes.js)
import * as Alta from './alta-cliente.js';

const fmt = n => '$' + n.toLocaleString('es-AR', { maximumFractionDigits: 2 });
const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const VERDE = '#16a34a';
const NARANJA = '#ff9404';
const ROJO = '#dc2626';
const SIN_CUPO = '#d1d5db';   // barra de las lineas cuando no hay semaforo

let moviendo = null;   // sku de la linea que se esta reubicando

// Se acaba de confirmar un pedido de un vendedor: al cerrar la pantalla de
// exito, sin cliente y al buscador de clientes (ver cerrar)
let elegirClienteAlCerrar = false;

// Cuenta del cliente cuyo carrito se abrio desde el icono de pendientes: no
// es el que se esta atendiendo. Vale mientras el panel siga abierto
let abiertoDesdePendientes = null;

let config = null;

// Valores por defecto, para poder trabajar sin la configuracion del servidor.
// porDefecto: auth:token-listo los descarta para pedir la de verdad
const configPorDefecto = () => ({ descuentosLinea: [5,7,10], descuentosTotal: [5,7,10],
  descuentoRevendedor: 23, observaciones: [], umbralAviso: 0,
  umbralBloqueo: 0, modoObservacion: true, porDefecto: true });

// La configuracion (y con ella el catalogo de observaciones) vale 30 minutos:
// despues, al abrir el panel se usa la guardada y se pide la nueva en segundo
// plano (revalidarConfig). La hora de lectura va en configCarritoEn
const VIGENCIA_CONFIG_MS = 30 * 60 * 1000;
const CLAVE_CONFIG_EN = 'configCarritoEn';

function guardarConfig(d) {
  sessionStorage.setItem('configCarrito', JSON.stringify(d));
  sessionStorage.setItem(CLAVE_CONFIG_EN, String(Date.now()));
}

async function cargarConfigInterna() {
  if (config) return config;

  // Guardada en la sesion: se pide al entrar y se revalida cada 30 minutos al
  // abrir el panel (revalidarConfig). Se mira antes que el token: un intento
  // sin token (al cargar la pagina, mientras se pide) no tiene que tapar la
  // configuracion que ya estaba
  try {
    const guardada = sessionStorage.getItem('configCarrito');
    if (guardada) {
      config = JSON.parse(guardada);
      // Sin hora (guardada antes de esta version): cuenta como leida ahora, asi
      // no se piden todas de golpe al actualizar la app
      if (!sessionStorage.getItem(CLAVE_CONFIG_EN)) sessionStorage.setItem(CLAVE_CONFIG_EN, String(Date.now()));
      return config;
    }
  } catch (e) {}

  const token = sessionStorage.getItem('authToken');
  if (!token) {
    // Sin endpoint: valores por defecto para poder trabajar igual, sin
    // dejarlos en memoria: con el token se pide la configuracion de verdad
    return configPorDefecto();
  }

  try {
    const d = await window.Api.llamar({ accion: 'config', token });
    if (d.ok) {
      config = d;
      guardarConfig(d);
    }
  } catch (e) {
    console.warn('[Carrito] No se pudo traer la configuracion:', e);
  }

  if (!config) config = configPorDefecto();
  window.__cfgCheck = true;
  return config;
}


// Si ya hay una consulta en curso, esperarla: los reintentos programados
// al cargar la pagina lanzaban varias iguales al mismo tiempo
let configEnCurso = null;

async function cargarConfig() {
  if (config) return config;
  if (!configEnCurso) {
    configEnCurso = cargarConfigInterna().finally(() => { configEnCurso = null; });
  }
  return configEnCurso;
}

/**
 * Trae el disponible del cliente en vista. El panel no puede depender de
 * que la seleccion de cliente lo haya guardado: puede haber fallado.
 * Devuelve 'ok', 'fallo' (sin respuesta o con error) o 'sin_datos' (no hay
 * token o cliente elegido: no se consulto).
 */
async function asegurarDisponible() {
  // Solo sirve el disponible de este mismo cliente
  if (getDisponible() !== null) return 'ok';

  const token = sessionStorage.getItem('authToken');
  const cli = window.Precios?.getClienteVista();
    if (!token || !cli) {
    console.log('[Carrito] asegurarDisponible corta — token:', !!token, 'cliente:', cli);
    return 'sin_datos';
  }

    try {
    const d = await window.Api.llamar({ accion: 'finanzas', token, cuenta: String(cli.cuenta) });
    if (d.ok && d.disponible !== undefined) {
      sessionStorage.setItem('disponibleCliente', String(d.disponible));
      sessionStorage.setItem('disponibleDeCuenta', String(cli.cuenta));
      return 'ok';
    }
    console.warn('[Carrito] La consulta del cupo no trajo disponible:', d.error || d);
  } catch (e) {
    console.warn('[Carrito] No se pudo traer el disponible:', e);
  }
  return 'fallo';
}

// ---------- falla de la consulta del cupo ----------
// La falla se recuerda por cuenta: al cerrar y abrir el panel el aviso
// sigue, sin volver a consultar sola. Solo "Reintentar" consulta de nuevo.

let consultandoCupo = false;
// Cuenta para la que ya se arranco una consulta sin pedido del usuario:
// evita repetirla en cada redibujo si no hay token o cliente
let consultaAutoDe = null;

function cupoFallido() {
  const cli = window.Precios?.getClienteVista();
  return !!cli && sessionStorage.getItem('cupoFallidoDe') === String(cli.cuenta);
}

/**
 * Unica forma de consultar el cupo: guarda o borra la falla y redibuja.
 * mostrarConsultando: redibujar al empezar, para que el boton Reintentar
 * pase a "Consultando…" (no se usa al abrir, donde ya hay un spinner).
 */
async function pedirCupo(mostrarConsultando) {
  if (consultandoCupo) return;
  consultandoCupo = true;
  if (mostrarConsultando) dibujar();

  const cli = window.Precios?.getClienteVista();
  const r = await asegurarDisponible();
  consultandoCupo = false;

  if (cli && r === 'fallo') sessionStorage.setItem('cupoFallidoDe', String(cli.cuenta));
  if (r === 'ok') sessionStorage.removeItem('cupoFallidoDe');

  dibujar();
}

function esVendedor() {
  const rol = sessionStorage.getItem('authRol')
      || window.menuFuncionalidades?.usuarioActual?.rol
      || '';
  // Sin rol todavia se mantiene como antes; con rol, solo los que piden
  if (rol === 'cliente_estandar') return false;
  return rol === '' || window.Carrito.puedePedir();
}

function getDisponible() {
  // El disponible se guarda junto con la cuenta a la que pertenece:
  // asi nunca se usa el de un cliente para otro
  const v = sessionStorage.getItem('disponibleCliente');
  const de = sessionStorage.getItem('disponibleDeCuenta');
  const cli = window.Precios?.getClienteVista();

  if (v === null) return null;
  if (cli && de && String(cli.cuenta) !== String(de)) return null;
  return Number(v);
}

function colorAcumulado(acum, disponible) {
  if (disponible === null) return null;
  if (acum <= disponible) return VERDE;
  if (acum <= disponible * 1.3) return NARANJA;
  return ROJO;
}

// ---------- armado ----------

function contenedor() {
  let cont = document.getElementById('carrito-panel');
  if (!cont) {
    cont = document.createElement('div');
    cont.id = 'carrito-panel';
    document.body.appendChild(cont);
    cont.addEventListener('click', (e) => {
      if (e.target === cont) cerrar();
    });
  }
  return cont;
}

// opc.desde: 'pendientes' si se abrio desde el icono de carritos pendientes
export function abrir(opc = {}) {
  const cont = contenedor();
  // Abrir desde los pendientes marca a ese cliente. Cualquier otra apertura
  // con el panel cerrado lo desmarca; con el panel ya abierto (por ejemplo,
  // auth:token-listo lo vuelve a abrir) se conserva lo que habia
  const yaAbierto = cont.style.display === 'flex';
  if (opc.desde === 'pendientes') {
    abiertoDesdePendientes = String(window.Precios?.getClienteVista()?.cuenta ?? '');
  } else if (!yaAbierto) {
    abiertoDesdePendientes = null;
  }
  cont.className = esVendedor() ? 'cp-fondo cp-centrado' : 'cp-fondo cp-lateral';
  cont.style.display = 'flex';
  document.body.style.overflow = 'hidden';

  if (!esVendedor()) { dibujar(); return; }

  // Configuracion de mas de 30 minutos: la nueva se pide en segundo plano
  revalidarConfig();

  // Sin token no hay cupo ni confirmacion posible
    if (sessionStorage.getItem('authDegradado') === '1') {
    const motivo = sessionStorage.getItem('authMotivo');
    // token_pendiente: el token del personal se esta pidiendo (sesion.js);
    // al llegar, auth:token-listo vuelve a abrir el panel
    const [titulo, texto] =
      motivo === 'token_pendiente' ? ['Conectando con el sistema de pedidos…', 'Probá de nuevo en unos segundos.']
      : motivo === 'sin_servicio' ? ['El sistema de pedidos no está disponible', 'Podés seguir viendo el catálogo. Probá de nuevo en unos minutos.']
      : ['Tu sesión expiró', 'Salí y volvé a entrar para armar pedidos.'];
    cont.innerHTML = `
      <div class="cp-caja">
        <div class="cp-cargando">
          <p style="color:#dc2626;font-weight:600">${titulo}</p>
          <p>${texto}</p>
          <button class="cp-cerrar-exito">Entendido</button>
        </div>
      </div>`;
    cont.querySelector('.cp-cerrar-exito').addEventListener('click', cerrar);
    return;
  }

  // Carrito sin articulos: no hay semaforo que calcular. Se dibuja ya, y si
  // la configuracion en memoria no trae el catalogo de observaciones (no
  // estaba cargada, o son los valores por defecto) se pide y se vuelve a
  // dibujar: de el salen el boton de observaciones y las ya cargadas
  // (pedido solo de observaciones), que sin el no se ven
  if (!window.Carrito.leer().length) {
    dibujar();
    if (Obs.catalogo(config) === null) cargarConfig().then(() => dibujar());
    return;
  }

  

  // Con el cupo y la configuracion ya cargados, abre sin esperar nada
  if (getDisponible() !== null && config) {
    console.log('[Carrito] camino rapido');
    dibujar();
    return;
  }

  // La consulta del cupo ya fallo para este cliente: se abre con el aviso
  // y no se vuelve a consultar sola (para eso esta el boton Reintentar)
  if (cupoFallido()) {
    console.log('[Carrito] cupo no disponible: abre con el aviso');
    if (config) dibujar();
    else cargarConfig().then(() => dibujar());
    return;
  }

  console.log('[Carrito] camino lento — disponible:', !!sessionStorage.getItem('disponibleCliente'), 'config:', !!config);

  // Sin el cupo no hay semaforo, y mostrar el panel a medias confunde:
  // esperamos el dato con un aviso claro
  cont.innerHTML = `
    <div class="cp-caja">
      <div class="cp-cargando">
        <div class="cp-spinner"></div>
        <p>Consultando el cupo del cliente...</p>
      </div>
    </div>`;

  Promise.all([cargarConfig(), pedirCupo()]).then(() => dibujar());
}

export function cerrar() {
  const cont = document.getElementById('carrito-panel');
  if (cont) cont.style.display = 'none';
  document.body.style.overflow = '';
  // Cerrado el panel, si sigue con ese cliente ya lo esta atendiendo
  abiertoDesdePendientes = null;

  // Despues de confirmar un pedido (vendedor), con Listo o tocando afuera:
  // se saca al cliente y se abre el buscador de clientes, para que el
  // proximo pedido empiece eligiendo a quien. Es en este toque, asi el
  // celular abre el teclado
  if (elegirClienteAlCerrar && window.busquedaClientes?.elegirOtroCliente) {
    elegirClienteAlCerrar = false;
    window.busquedaClientes.elegirOtroCliente();
    return;
  }
  elegirClienteAlCerrar = false;

  // Foco en el buscador con el texto seleccionado: el usuario escribe
  // su proxima busqueda sin tener que borrar lo anterior
  const buscador = document.querySelector('input[placeholder*="Buscar en cat"]');
  if (buscador) {
    buscador.focus();
    buscador.select();
  }
}

function dibujar() {
  // Si se vuelve a dibujar el carrito, la pantalla de exito ya no esta
  elegirClienteAlCerrar = false;

  const pend = window.Carrito?.getPendiente?.();
  if (pend) {
    dibujarPendiente(pend);
    return;
  }


  const cont = document.getElementById('carrito-panel');
  if (!cont || cont.style.display === 'none') return;

  // Conservar la posicion: al redibujar se perdia y el usuario tenia
  // que volver a buscar donde estaba
  const lista = cont.querySelector('.cp-lista');
  const scroll = lista ? lista.scrollTop : 0;

  cont.innerHTML = esVendedor() ? vistaVendedor() : vistaCliente();
  conectar(cont);

  const listaNueva = cont.querySelector('.cp-lista');
  if (listaNueva && scroll) listaNueva.scrollTop = scroll;

  ajustarAltura();
}

// ---------- revision unificada: lo pedido mas de una vez (tanda 3b-1) ----------
// Varios pedidos del cliente abiertos juntos: un articulo que esta en dos o mas
// no entra al carrito hasta que el vendedor elige la cantidad. Sin colores de
// alerta: elegir es parte de revisar, no un error. Los textos del servidor
// (numeros, nombres) van escapados

const EST_BOTON_DEC = 'padding:4px 10px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;' +
  'color:#1f2937;font-size:12px;line-height:1.3;cursor:pointer;white-space:nowrap';
const EST_ENLACE_DEC = 'padding:0;border:none;background:none;color:#2563eb;font-size:inherit;' +
  'text-decoration:underline;cursor:pointer';

const numeroDe = p => String(p.numero ?? '').trim() || 'otro pedido';
// El boton de la suma: "los dos", "los tres"... hasta "los diez"; despues, con numero ("los 11")
const PALABRAS_TODOS = ['', '', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez'];
const textoTodos = n => 'los ' + (PALABRAS_TODOS[n] || String(n));

/** "CLI-13 (lun 01/12) × 2 · CLI-15 (mié 03/12) × 3 · vos tenías 4" */
function htmlDesglose(s) {
  const partes = (s.pedidos || []).map(p => {
    const f = window.Carrito.fechaCorta(p.fecha);
    return `${escHtml(numeroDe(p))}${f ? ` (${escHtml(f)})` : ''} × ${Number(p.cantidad) || 0}`;
  });
  if (s.previa) partes.push(`<span class="cp-previa">vos tenías ${Number(s.previa) || 0}</span>`);
  return partes.join(' · ');
}

/** El bloque arriba de las lineas: un articulo por fila, con sus botones (o tachado, en "No llevar") */
function htmlPorDecidir(lista) {
  if (!lista.length) return '';
  const items = lista.map(s => {
    const sku = escHtml(s.sku);
    const nombre = escHtml(s.nombre || window.productManager?.getProduct(s.sku)?.nombre || s.sku);
    const noLleva = s.decidida === 0;
    const cab = `<p class="cp-dec-nombre" style="margin:0;font-size:13px;line-height:1.3;color:${noLleva ? '#6b7280' : '#1f2937'}` +
      `${noLleva ? ';text-decoration:line-through' : ''}">${nombre} <span style="font-size:11px;color:#6b7280">· ${sku}</span></p>` +
      `<p class="cp-dec-desglose" style="margin:2px 0 0;font-size:11px;line-height:1.35;color:#4b5563">${htmlDesglose(s)}</p>`;
    if (noLleva) {
      return `<div class="cp-decidir cp-dec-nollevar" data-sku="${sku}" style="padding:8px 0;border-top:1px solid #e5e7eb">${cab}
        <p style="margin:4px 0 0;font-size:12px;color:#374151">No llevar · <button type="button" class="cp-dec-deshacer" data-sku="${sku}" style="${EST_ENLACE_DEC}">Deshacer</button></p></div>`;
    }
    const { suma } = window.Carrito.cantidadesPosibles(s);
    // Un boton por pedido, aunque la cantidad se repita: "2 (CLI-1 y CLI-2)" se leia
    // como una unidad de cada uno (21/12). Solo con 4 o mas pedidos que piden todos
    // lo mismo va uno solo, "2 (cada uno)", para no hacer una fila de botones iguales
    const pedidos = (s.pedidos || []).filter(p => (Number(p.cantidad) || 0) > 0);
    const cant = p => Number(p.cantidad) || 0;
    const botonDe = (c, texto) =>
      `<button type="button" class="cp-dec-elegir" data-sku="${sku}" data-cant="${c}" style="${EST_BOTON_DEC}">${c} (${escHtml(texto)})</button>`;
    const botones = pedidos.length >= 4 && pedidos.every(p => cant(p) === cant(pedidos[0]))
      ? [botonDe(cant(pedidos[0]), 'cada uno')]
      : pedidos.map(p => botonDe(cant(p), numeroDe(p)));
    if (suma) botones.push(`<button type="button" class="cp-dec-elegir cp-dec-suma" data-sku="${sku}" data-cant="${suma}" style="${EST_BOTON_DEC}">${suma} (${textoTodos(pedidos.length)})</button>`);
    botones.push(`<button type="button" class="cp-dec-otra" data-sku="${sku}" style="${EST_BOTON_DEC}">Otra</button>`);
    botones.push(`<button type="button" class="cp-dec-no" data-sku="${sku}" style="${EST_BOTON_DEC}">No llevar</button>`);
    return `<div class="cp-decidir" data-sku="${sku}" style="padding:8px 0;border-top:1px solid #e5e7eb">${cab}
      <div class="cp-dec-botones" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">${botones.join('')}</div>
      <div class="cp-dec-otra-campo" style="display:none;align-items:center;gap:6px;margin-top:6px">
        <input type="number" min="1" step="1" class="cp-dec-otra-n" aria-label="Otra cantidad"
          style="width:72px;height:28px;text-align:center;font-size:12px;border:1px solid #ccc;border-radius:5px">
        <button type="button" class="cp-dec-otra-ok" data-sku="${sku}" style="${EST_BOTON_DEC}">OK</button>
      </div></div>`;
  }).join('');
  return `<div class="cp-por-decidir" style="margin:8px 0 4px;padding:8px 12px;border:1px solid #e5e7eb;border-radius:8px;background:#f9fafb">
    <p class="cp-dec-titulo" style="margin:0 0 2px;font-size:13px;font-weight:700;color:#1f2937">Pedidos más de una vez: elegí la cantidad</p>${items}</div>`;
}

/** La marca de una linea ya elegida: "Elegiste 5 · el cliente pidió 2 (CLI-13) + 3 (CLI-15)", con "cambiar" */
function htmlElegiste(l, det) {
  const s = det?.skus?.[l.sku];
  if (!s || !(s.decidida > 0)) return '';
  const pidio = (s.pedidos || []).map(p => `${Number(p.cantidad) || 0} (${escHtml(numeroDe(p))})`).join(' + ');
  return ` · <span class="cp-elegiste" style="color:#374151;font-weight:600">Elegiste ${Number(l.cantidad) || 0} · el cliente pidió ${pidio}</span>` +
    ` <button type="button" class="cp-dec-cambiar" data-sku="${escHtml(l.sku)}" style="${EST_ENLACE_DEC}">cambiar</button>`;
}

/** Debajo del nombre del cliente, con varios pedidos abiertos juntos: cuales son */
function htmlRevisionDe(det) {
  const ps = det?.pedidos || [];
  if (ps.length < 2) return '';
  const nums = ps.map(p => String(p.numero ?? '').trim());
  const txt = nums.every(Boolean) ? `Revisión de los pedidos N° ${unirConY(nums)}` : `Revisión de ${ps.length} pedidos del cliente`;
  return `<p class="cp-revision-de" style="margin:2px 0 0;font-size:12px;color:#374151">${escHtml(txt)}</p>`;
}

const TEXTO_DETALLE_PERDIDO = 'No se encontró lo que había que elegir de los pedidos del cliente. ' +
  'Dejalos sin revisar y volvé a abrirlos.';
const textoFaltan = n => (n === 1 ? 'Falta elegir 1 cantidad' : `Faltan elegir ${n} cantidades`);

/** Al lado del total: cuantos faltan elegir y cuanta plata son ("entre $X y $Y") */
function htmlFaltaElegir(fd) {
  if (!fd.perdido && !fd.faltan) return '';
  let txt = TEXTO_DETALLE_PERDIDO;
  if (!fd.perdido) {
    const r = window.Carrito.rangoPorDecidir();
    txt = `Faltan elegir ${r.faltan}`;
    if (r.faltan > r.sinPrecio.length) txt += r.min === r.max ? ` · ${fmt(r.min)}` : ` · entre ${fmt(r.min)} y ${fmt(r.max)}`;
    if (r.sinPrecio.length) txt += ` · sin precio: ${r.sinPrecio.join(', ')}`;
  }
  return `<p class="cp-falta-elegir" style="margin:3px 0 0;font-size:12px;color:#374151;font-weight:600">${escHtml(txt)}</p>`;
}

// ---------- vista del vendedor ----------

function vistaVendedor() {
  const lineas = window.Carrito.detalle();
  const disponible = getDisponible();
  const cliente = window.Precios?.getClienteVista();
  const total = lineas.reduce((a, l) => a + (l.subtotal || 0), 0);
  const tot = window.Carrito.totales();
  const aj = window.Carrito.getAjustePedido(); 
    // En una revision, marcar lo que el cliente no habia pedido
  const origenSkus = window.Carrito.getOrigen() ? window.Carrito.getOrigenSkus() : null;
  // Observaciones nuevas: solo si el servidor manda la lista (si no, el select de antes)
  const conObs = Obs.catalogo(config) !== null;
  const obsLista = conObs ? (aj.observaciones || []) : [];
  // Tanda 3b-1: lo pedido mas de una vez y lo que impide confirmar
  const det = window.Carrito.getOrigenDetalle();
  const dec = window.Carrito.porDecidir();
  const fd = window.Carrito.faltanDecidir();
  const bloqueaConfirmar = fd.perdido || fd.faltan > 0;

  // Con observaciones el pedido se puede confirmar aunque no tenga articulos.
  // Con algo por decidir tampoco es una caja vacia: el bloque tiene que verse
  if (!lineas.length && !obsLista.length && !dec.length) return cajaVacia(cliente?.nombre || '', conObs);

  let acum = 0;
  let hayRojo = false;

  // El acumulado se mide sobre el neto. El descuento sobre el total no
  // alcanza a las lineas en promocion: solo las demas se multiplican por el
  // factor. Misma cuenta que calcularSemaforo en el servidor, asi el color
  // que se ve es el que queda registrado
  const descontable = tot.bruto - tot.enPromo;
  const factorTotal = descontable > 0 ? (tot.neto - tot.enPromo) / descontable : 1;

  const filas = lineas.map((l, i) => {
    acum += (l.subtotal || 0) * (l.enPromo ? 1 : factorTotal);
    const c = colorAcumulado(acum, disponible);
    if (c === ROJO) hayRojo = true;
    const col = c || 'inherit';
    // Sin cupo no hay semaforo: barra gris, nunca un color que sugiera
    // que la linea entra en el credito
    const barra = c || SIN_CUPO;

    if (moviendo && moviendo !== l.sku) {
      return `
        <div class="cp-fila cp-destino" data-destino="${l.sku}">
          <div class="cp-barra" style="background:${barra}"></div>
          <div class="cp-desc">
            <p class="cp-nombre" style="color:${col}">${l.nombre || l.sku}</p>
            <p class="cp-meta">Colocar aquí</p>
          </div>
          <span></span>
          <span class="cp-sub" style="color:${col}">${l.subtotal !== null ? fmt(l.subtotal) : '--'}</span>
          <span></span><span></span>
        </div>`;
    }

    if (moviendo === l.sku) {
      return `
        <div class="cp-fila cp-movible">
          <div class="cp-barra" style="background:${barra}"></div>
          <div class="cp-desc">
            <p class="cp-nombre" style="color:${col}">${l.nombre || l.sku}</p>
            <p class="cp-meta">Elegí dónde colocarlo</p>
          </div>
          <span></span>
          <span class="cp-sub" style="color:${col}">${l.subtotal !== null ? fmt(l.subtotal) : '--'}</span>
          <span></span>
          <button class="cp-cancelar-mover" title="Cancelar">&times;</button>
        </div>`;
    }

    return `
      <div class="cp-fila" data-i="${i}" data-sku="${l.sku}">
        <div class="cp-barra" style="background:${barra}"></div>
          <div class="cp-desc">
          <p class="cp-nombre" style="color:${col}">${l.nombre || l.sku}</p>
          <p class="cp-meta">${l.sku}${l.bulto ? ' · bulto ' + l.bulto : ''}${disponible !== null ? ' · acum. ' + fmt(acum) : ''}${l.enPromo ? ' · <span class="cp-promo">' + textoPromo(l) + '</span>' : (l.descEfectivo ? ' · <span class="cp-ajustado">' + (l.listaForzada ? 'lista ' + l.listaForzada + ' · ' : '') + (l.descEfectivo > 0 ? '-' : '+') + Math.abs(l.descEfectivo) + '%</span>' : '')}${l.cantVendedor ? ' · <span class="cp-previa">vos tenías ' + l.cantVendedor + '</span>' : ''}${origenSkus && !origenSkus.includes(l.sku) ? ' · <span class="cp-previa">agregado por vos</span>' : ''}${htmlElegiste(l, det)}${window.Carrito.htmlMarcasOtros(l.sku)}</p>
        </div>
        <input type="number" min="1" class="cp-cant" value="${l.cantidad}" data-sku="${l.sku}">
        <span class="cp-sub" style="color:${col}">${l.subtotal !== null ? fmt(l.subtotal) : '--'}</span>
        <button class="cp-menu" data-sku="${l.sku}" title="Mas opciones">&#8942;</button>
        <button class="cp-quitar" data-sku="${l.sku}" title="Quitar">&times;</button>
      </div>`;
  }).join('');

  // El excedente se mide contra el total NETO, ya con el descuento aplicado
  const exc = disponible !== null ? tot.neto - disponible : null;

  // Sin cupo: o fallo la consulta (aviso con Reintentar) o se esta
  // consultando. En ese ultimo caso, si nadie lo pidio todavia para este
  // cliente, se consulta una sola vez
  if (lineas.length && disponible === null && !cupoFallido() && !consultandoCupo) {
    const cuenta = String(cliente?.cuenta ?? '');
    if (consultaAutoDe !== cuenta) {
      consultaAutoDe = cuenta;
      setTimeout(() => pedirCupo(), 0);
    }
  }

    const cabecera = disponible === null && cupoFallido() ? `
    <div class="cp-cupo" style="background:#fff7ed;border-left:4px solid ${NARANJA};align-items:center;gap:12px">
      <span class="cp-cupo-rot" style="color:#1f2937;line-height:1.4">No se pudo consultar el cupo del cliente.
        El semáforo no está disponible: revisá el crédito antes de confirmar.</span>
      <button class="cp-cupo-reintentar" ${consultandoCupo ? 'disabled' : ''}
        style="flex-shrink:0;padding:6px 12px;border:1px solid ${ROJO};border-radius:6px;background:#fff;
        color:${ROJO};font-size:13px;font-weight:600;cursor:pointer">${consultandoCupo ? 'Consultando…' : 'Reintentar'}</button>
    </div>` : disponible === null ? `
    <div class="cp-cupo" style="background:#f4f4f4">
      <span class="cp-cupo-rot">Consultando cupo del cliente...</span>
      <span class="cp-cupo-num" style="color:#999">--</span>
    </div>` : `
    <div class="cp-cupo" style="background:${exc > 0 ? 'rgba(220,38,38,.08)' : 'rgba(22,163,74,.08)'}">
      <span class="cp-cupo-rot">${exc > 0 ? 'Se pasa del cupo por' : 'Margen disponible'}</span>
      <span class="cp-cupo-num" style="color:${exc > 0 ? ROJO : VERDE}">${fmt(Math.abs(exc))}</span>
    </div>`;

  // Observaciones: debajo de los articulos; sin articulos, ocupan el lugar de la lista
  const bloqueObs = conObs ? `
      <div class="cp-obs${lineas.length ? '' : ' cp-obs-solo'}">
        ${lineas.length ? '' : '<p class="cp-solo-obs">Pedido solo de observaciones: sin artículos.</p>'}
        ${Obs.htmlLista(config, obsLista, (o, def) => Obs.importeEstimado(def, o), ctxEntrega())}
        <button type="button" class="cp-obs-agregar">+ Agregar observación</button>
      </div>` : '';

  return `
    <div class="cp-caja">
      <div class="cp-cab">
        <div>
          <p class="cp-titulo">${escHtml(cliente?.nombre || 'Pedido')}</p>
          <p class="cp-sub-titulo">${cliente ? 'Lista ' + cliente.lista + ' · ' : ''}${lineas.length} artículo${lineas.length !== 1 ? 's' : ''}${obsLista.length ? ` · ${obsLista.length} obs.` : ''}</p>
          ${htmlRevisionDe(det)}
        </div>
        <button class="cp-cerrar" title="Cerrar">&times;</button>
      </div>
      ${lineas.length ? cabecera : ''}
      <div class="cp-lista">${htmlPorDecidir(dec.filter(s => s.decidida === null || s.decidida === 0))}${lineas.length ? filas : bloqueObs}</div>
      ${lineas.length ? bloqueObs : ''}
      <div class="cp-pie">
        ${lineas.length && !moviendo ? Hab.htmlCarrito(lineas.map(l => l.sku)) : ''}
        <div class="cp-desc-total">
          <span class="cp-total-rot">Al total</span>
          <select class="cp-desc-pedido">
            <option value="0">Sin descuento</option>
            ${(config?.descuentosTotal || [5,7,10]).map(d =>
              `<option value="${d}" ${tot.descuentoTotal === d ? 'selected' : ''}>-${d}%</option>`).join('')}
          </select>
          ${tot.descuentoTotal === window.Carrito.DESC_CON_EXTRA ? `
          <label class="cp-desc-extra" title="Segundo descuento, sobre el total ya descontado">
            <input type="checkbox" class="cp-desc-extra-chk" ${tot.descuentoExtra ? 'checked' : ''}>
            y además -${window.Carrito.DESC_EXTRA}%
          </label>` : ''}
          ${tot.descuentoExtra ? `<span class="cp-ref">= -${tot.descuentoCombinado.toLocaleString('es-AR')}% al total</span>` : ''}
          ${conObs ? '' : `
          <select class="cp-obs-pedido">
            <option value="">Sin observación</option>
            ${(config?.observaciones || []).map(o =>
              `<option value="${escHtml(o)}" ${aj.motivo === o ? 'selected' : ''}>${escHtml(o)}</option>`).join('')}
          </select>`}
          ${tot.enPromo ? `<span class="cp-nota-promo">${fmt(tot.enPromo)} en promoción, sin descuento</span>` : ''}
        </div>
        <div class="cp-pie-abajo">
          <div>
            <div>
              ${lineas.length || dec.length ? `
              <span class="cp-total-rot">Total</span>
              <span class="cp-total-num">${fmt(tot.neto)}</span>` : '<span class="cp-total-solo-obs">Solo observaciones</span>'}
            </div>
            ${tot.descGlobal !== 0 ? `<p class="cp-ref-total">de lista ${fmt(tot.aLista)} · <b>${tot.descGlobal > 0 ? '-' : '+'}${Math.abs(tot.descGlobal)}% efectivo</b></p>` : ''}
            ${htmlFaltaElegir(fd)}
          </div>
          <div class="cp-acciones">
            <button class="cp-vaciar">${origenesAbiertos().length ? 'Dejar sin revisar' : 'Vaciar'}</button>
            <button class="cp-seguir">Volver al catálogo</button>
            <button class="cp-confirmar"${bloqueaConfirmar ? ` disabled title="${escHtml(fd.perdido ? TEXTO_DETALLE_PERDIDO : textoFaltan(fd.faltan))}"` : ''}>Confirmar pedido</button>
          </div>
        </div>
      </div>
    </div>`;
}

// ---------- vista del cliente ----------

function vistaCliente() {
  const lineas = window.Carrito.detalle();
  const total = lineas.reduce((a, l) => a + (l.subtotal || 0), 0);
  

  if (!lineas.length) return cajaVacia('');

  const filas = lineas.map(l => `
    <div class="cp-fila-cli" data-sku="${l.sku}">
    <div class="cp-img" data-sku="${l.sku}"${l.img ? ` style="background-image:url(${l.img})"` : ''}></div>
      <div class="cp-desc-cli">
        <p class="cp-nombre-cli">${l.nombre || l.sku}</p>
        <p class="cp-meta">${l.sku}${l.bulto ? ' · bulto ' + l.bulto : ''}${l.enPromo ? ' · <span class="cp-promo">' + textoPromo(l) + '</span>' : ''}${window.MisPedidosCliente?.htmlYaPediste?.(l.sku) || ''}</p>
        <div class="cp-linea-cli">
          <input type="number" min="1" class="cp-cant" value="${l.cantidad}" data-sku="${l.sku}">
          <span class="cp-unit">${l.precio !== null ? fmt(l.precio) : '--'} c/u</span>
          <span class="cp-sub-cli">${l.subtotal !== null ? fmt(l.subtotal) : '--'}</span>
          <button class="cp-quitar" data-sku="${l.sku}" title="Quitar">&times;</button>
        </div>
      </div>
    </div>`).join('');

  return `
    <div class="cp-caja">
      <div class="cp-cab">
        <div>
          <p class="cp-titulo">Mi pedido</p>
          <p class="cp-sub-titulo">${lineas.length} artículo${lineas.length !== 1 ? 's' : ''}</p>
        </div>
        <button class="cp-cerrar" title="Cerrar">&times;</button>
      </div>
      <div class="cp-lista">${filas}</div>
      <div class="cp-pie">
        <div>
          <span class="cp-total-rot">Total</span>
          <span class="cp-total-num">${fmt(total)}</span>
        </div>
        <div class="cp-acciones">
          <button class="cp-seguir">Seguir comprando</button>  
          <button class="cp-confirmar">Confirmar pedido</button>
        </div>
      </div>
    </div>`;
}

// conObs: el vendedor puede armar un pedido solo de observaciones
function cajaVacia(nombre, conObs) {
  return `
    <div class="cp-caja">
      <div class="cp-cab">
        <div>
          <p class="cp-titulo">${nombre || 'Pedido'}</p>
          <p class="cp-sub-titulo">Sin artículos</p>
        </div>
        <button class="cp-cerrar" title="Cerrar">&times;</button>
      </div>
      <div class="cp-vacio">Agregá productos desde el catálogo tocando el carrito de cada tarjeta.
        ${conObs ? '<button type="button" class="cp-obs-agregar">+ Agregar observación</button>' : ''}</div>
    </div>`;
}

// ---------- eventos ----------

function conectar(cont) {
  cont.querySelector('.cp-cerrar')?.addEventListener('click', cerrar);

  // Volver a consultar el cupo despues de una falla
  cont.querySelector('.cp-cupo-reintentar')?.addEventListener('click', () => pedirCupo(true));

    cont.querySelectorAll('.cp-cant').forEach(inp => {
    inp.addEventListener('change', () => {
      const n = parseInt(inp.value, 10);
      if (!n || n <= 0) window.Carrito.quitar(inp.dataset.sku);
      else window.Carrito.agregar(inp.dataset.sku, n);
      dibujar();
    });

    // Seleccionar al entrar: se escribe la cantidad nueva sin borrar
    inp.addEventListener('focus', () => inp.select());
    inp.addEventListener('click', () => inp.select());
  });

  cont.querySelectorAll('.cp-quitar').forEach(b => {
    b.addEventListener('click', () => {
      window.Carrito.quitar(b.dataset.sku);
      dibujar();
    });
  });

  // Tanda 3b-1: elegir la cantidad de lo pedido mas de una vez
  cont.querySelectorAll('.cp-dec-elegir').forEach(b => {
    b.addEventListener('click', () => { window.Carrito.decidir(b.dataset.sku, Number(b.dataset.cant)); dibujar(); });
  });
  cont.querySelectorAll('.cp-dec-no').forEach(b => {
    b.addEventListener('click', () => { window.Carrito.decidir(b.dataset.sku, 0); dibujar(); });
  });
  cont.querySelectorAll('.cp-dec-deshacer, .cp-dec-cambiar').forEach(b => {
    b.addEventListener('click', () => { window.Carrito.deshacer(b.dataset.sku); dibujar(); });
  });
  cont.querySelectorAll('.cp-dec-otra').forEach(b => {
    b.addEventListener('click', () => {
      const campo = b.closest('.cp-decidir')?.querySelector('.cp-dec-otra-campo');
      if (!campo) return;
      campo.style.display = 'flex';
      campo.querySelector('.cp-dec-otra-n')?.focus();
    });
  });
  cont.querySelectorAll('.cp-dec-otra-ok').forEach(b => {
    const inp = b.parentElement.querySelector('.cp-dec-otra-n');
    // Otra: un entero mayor a 0. Lo demas no decide nada (para "no llevar" esta su boton)
    const elegir = () => {
      const n = Number(inp.value);
      if (!Number.isInteger(n) || n <= 0) { inp.focus(); return; }
      window.Carrito.decidir(b.dataset.sku, n);
      dibujar();
    };
    b.addEventListener('click', elegir);
    inp?.addEventListener('keydown', e => { if (e.key === 'Enter') elegir(); });
  });

  cont.querySelector('.cp-vaciar')?.addEventListener('click', confirmarVaciar);

  cont.querySelector('.cp-confirmar')?.addEventListener('click', confirmarPedido);

  // "¿Se olvida algo?": agrega con la cantidad que suele llevar (js/habituales.js)
  Hab.conectarCarrito(cont);

  // Menu de tres puntos: por ahora solo Mover y Quitar
  cont.querySelectorAll('.cp-menu').forEach(b => {
    b.addEventListener('click', () => abrirMenu(b));
  });

    // Imagenes de la vista cliente: se reutiliza la que ya cargo el catalogo,
  // asi no hay que resolver el id ni descargar nada de nuevo
  cont.querySelectorAll('.cp-img').forEach(d => {
    const sku = d.dataset.sku;
    const fotoCat = document.querySelector(`.price-tag[data-sku="${sku}"]`)
      ?.closest('.container-img')?.querySelector('img');
    // currentSrc: la versión que ya bajó el navegador (con srcset puede no ser src)
    const enCatalogo = fotoCat?.currentSrc || fotoCat?.src;

    if (enCatalogo) {
      d.style.backgroundImage = `url(${enCatalogo})`;
      return;
    }

    // imageMap es un Map: con [sku] nunca encontraba nada
    const id = window.imageLoader?.imageMap?.get?.(sku);
    // Miniatura de 120 con WebP si se puede (js/fotos.js); sin Fotos, la de siempre
    if (id) d.style.backgroundImage = `url(${window.Fotos?.url(id, 120) ?? `https://lh3.googleusercontent.com/d/${id}=w120`})`;
  });

    cont.querySelectorAll('.cp-destino').forEach(f => {
    f.addEventListener('click', () => {
      if (!moviendo) return;
      window.Carrito.reordenar(moviendo, f.dataset.destino);
      moviendo = null;
      dibujar();
    });
  });

  cont.querySelector('.cp-cancelar-mover')?.addEventListener('click', () => {
    moviendo = null;
    dibujar();
  });

  cont.querySelector('.cp-seguir')?.addEventListener('click', cerrar);  
  
    cont.querySelector('.cp-desc-pedido')?.addEventListener('change', (e) => {
    const aj = window.Carrito.getAjustePedido();
    // Si deja de ser -7%, setAjustePedido desmarca el segundo descuento
    window.Carrito.setAjustePedido({ ...aj, descuento: e.target.value });
    dibujar();
  });

  cont.querySelector('.cp-desc-extra-chk')?.addEventListener('change', (e) => {
    const aj = window.Carrito.getAjustePedido();
    window.Carrito.setAjustePedido({ ...aj, descuentoExtra: e.target.checked ? window.Carrito.DESC_EXTRA : 0 });
    dibujar();
  });

  cont.querySelector('.cp-obs-pedido')?.addEventListener('change', (e) => {
    const aj = window.Carrito.getAjustePedido();
    window.Carrito.setAjustePedido({ ...aj, motivo: e.target.value });
    dibujar();
  });

  // Observaciones: la lista y la carga se abren en una hoja aparte, sin consultar al servidor
  cont.querySelector('.cp-obs-agregar')?.addEventListener('click', () => {
    Obs.abrirSelector(config, {
      actuales: window.Carrito.getAjustePedido().observaciones || [],
      alAgregar: o => cambiarObs(lista => [...lista, o]),
      alGuardarExistente: o => cambiarObs(lista => lista.map(x => x.id === o.id ? o : x)),
      ctx: ctxEntrega()
    });
  });
  cont.querySelectorAll('.cp-obs-linea').forEach(b => b.addEventListener('click', () => {
    const o = (window.Carrito.getAjustePedido().observaciones || []).find(x => x.id === b.dataset.obs);
    if (!o) return;
    Obs.abrirEditor(config, o, {
      alGuardar: nueva => cambiarObs(lista => lista.map(x => x.id === nueva.id ? nueva : x)),
      alQuitar: () => cambiarObs(lista => lista.filter(x => x.id !== o.id)),
      ctx: ctxEntrega()
    });
  }));
}

/** Cambia las observaciones del carrito en vista (setAjustePedido redibuja) */
function cambiarObs(cambio) {
  const aj = window.Carrito.getAjustePedido();
  window.Carrito.setAjustePedido({ ...aj, observaciones: cambio(aj.observaciones || []) });
}

/**
 * Contexto de la hoja de la entrega especial: las listas de la config
 * (quien entrega, quien hace el recorrido, cuentas que no se pueden elegir)
 * y si el cliente en vista es nuevo (cuenta puente). Con eso la hoja sabe si
 * pide "despues de quien". Sin las filas en config, listas vacias: como antes
 */
function ctxEntrega() {
  const cli = window.Precios?.getClienteVista();
  return Obs.contextoEntrega(config, esVendedor() && Alta.esCuentaAlta(cli?.cuenta));
}

function abrirMenu(btn) {
  const fila = btn.closest('.cp-fila');
  const sku = btn.dataset.sku;

  // Si el menu de esta linea ya esta abierto, cerrarlo
  const siguiente = fila.nextElementSibling;
  const yaAbierto = siguiente && siguiente.classList.contains('cp-panel-menu');

  document.querySelectorAll('.cp-panel-menu').forEach(p => p.remove());
  if (yaAbierto) return;

  const l = window.Carrito.detalle().find(x => x.sku === sku);
  if (!l) return;

  // Tanda 3a: los otros pedidos del cliente con este articulo, con el total
  // entre todos (la cantidad de la linea, se recalcula al redibujar)
  const otros = window.Carrito.htmlDetalleOtros(sku, l.cantidad);

  // Articulo con promocion vigente: el vendedor puede otorgar un escalon
  // aunque la cantidad no lo alcance (Carrito.otorgarPromo)
  const promo = window.Promos?.promoDe(sku);
  const selPromo = promo ? htmlSelectorPromo(l, promo) : '';
  const conectarSelPromo = pan => {
    pan.querySelector('.cp-promo-tramo')?.addEventListener('change', (e) => {
      window.Carrito.otorgarPromo(sku, e.target.value || null);
      dibujar();
    });
  };

  // Las lineas en promocion tienen precio cerrado: solo el selector de tramo y
  // mover. Los ajustes de linea quedan guardados, dormidos, y vuelven a regir
  // si la linea sale de la promocion
  if (l.enPromo) {
    const pan = document.createElement('div');
    pan.className = 'cp-panel-menu';
    pan.innerHTML = `
      ${otros}
      ${selPromo}
      <button class="cp-mover" data-sku="${sku}">Mover</button>`;
    fila.insertAdjacentElement('afterend', pan);
    pan.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    conectarSelPromo(pan);
    pan.querySelector('.cp-mover').addEventListener('click', () => {
      moviendo = sku;
      dibujar();
    });
    return;
  }

  const cfg = config || { descuentosLinea: [5,7,10], observaciones: [] };
  const cli = window.Precios?.getClienteVista();
  const listaCli = cli?.lista || '';

  const mec = l.mecanismo || 'lista_cliente';  

  // Un solo desplegable: las tres listas mas precio especial
  const valorSel = mec === 'precio_libre' ? 'libre'
                 : (l.listaForzada || listaCli);

  const opcListas = ['D','E','F'].map(x =>
    `<option value="${x}" ${valorSel === x ? 'selected' : ''}>Lista ${x}${x === listaCli ? ' (cliente)' : ''}</option>`
  ).join('') +
  `<option value="libre" ${valorSel === 'libre' ? 'selected' : ''}>Precio especial</option>`;

    const opcDesc = (cfg.descuentosLinea || []).map(d =>
    `<option value="${d}" ${Number(l.descuento) === d ? 'selected' : ''}>-${d}%</option>`
  ).join('');

 

  

  const pan = document.createElement('div');
  pan.className = 'cp-panel-menu';
  pan.innerHTML = `
    ${otros}
    ${selPromo}
    <select class="cp-lista" data-sku="${sku}">${opcListas}</select>
    <input type="number" class="cp-precio-libre" data-sku="${sku}" placeholder="Precio"
    value="${l.precioLibre || ''}" style="display:${mec === 'precio_libre' ? '' : 'none'}">
    <button class="cp-ok-precio" title="Confirmar precio" style="display:${mec === 'precio_libre' ? '' : 'none'}">&#10003;</button>
    <select class="cp-desc-linea" data-sku="${sku}">
      <option value="0">Sin descuento</option>${opcDesc}
    </select>
    
    <button class="cp-mover" data-sku="${sku}">Mover</button>
    <span class="cp-ref">de lista ${fmt(l.precioBase || 0)}${l.descEfectivo ? ' · <b style="color:#ff9404">' + (l.descEfectivo > 0 ? '-' : '+') + Math.abs(l.descEfectivo) + '% efectivo</b>' : ''}</span>`;
  fila.insertAdjacentElement('afterend', pan);

    // Si el panel queda fuera de la vista, traerlo: en pantallas chicas
  // se abre debajo del borde y parece que no paso nada
  pan.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    // Si ya hay precio especial, dejarlo seleccionado para reescribir directo
  const inpPrecio = pan.querySelector('.cp-precio-libre');
  if (mec === 'precio_libre' && inpPrecio.value) {
    inpPrecio.focus();
    inpPrecio.select();
  }

    const aplicar = () => {
    const sel = pan.querySelector('.cp-lista').value;
    const esLibre = sel === 'libre';

    window.Carrito.ajustarLinea(sku, {
      mecanismo: esLibre ? 'precio_libre' : (sel === listaCli ? 'lista_cliente' : 'otra_lista'),
      lista: esLibre ? null : sel,
      precioLibre: pan.querySelector('.cp-precio-libre').value,
      descuento: pan.querySelector('.cp-desc-linea').value,
      
    });
    dibujar();
  };

    pan.querySelector('.cp-lista').addEventListener('change', (e) => {
    const esLibre = e.target.value === 'libre';
    pan.querySelector('.cp-precio-libre').style.display = esLibre ? '' : 'none';
    pan.querySelector('.cp-ok-precio').style.display = esLibre ? '' : 'none';
    if (esLibre) {
      pan.querySelector('.cp-precio-libre').focus();
      pan.querySelector('.cp-precio-libre').select();
    } else {
      aplicar();
    }
  });

  pan.querySelector('.cp-precio-libre').addEventListener('change', aplicar);

  pan.querySelector('.cp-precio-libre').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') aplicar();
  });

  pan.querySelector('.cp-ok-precio').addEventListener('click', aplicar);

  pan.querySelector('.cp-desc-linea').addEventListener('change', aplicar);

  conectarSelPromo(pan);

  pan.querySelector('.cp-mover').addEventListener('click', () => {
    moviendo = sku;
    dibujar();
  });
}

/**
 * Selector de promocion del menu de la linea: "Por cantidad" (lo que
 * corresponda), "Precio de promocion" (solo por debajo del minimo) y cada
 * tramo de la escalera, cualquiera, no solo el siguiente. Los tramos que la
 * cantidad ya alcanza van deshabilitados: corresponden solos, no se otorgan.
 * Queda elegido lo otorgado (l.promoDesde de detalle) o "Por cantidad"
 */
function htmlSelectorPromo(l, promo) {
  const otorgado = l.otorgado ? l.promoDesde : null;
  const pct = d => String(d).replace('.', ',');
  const sel = v => (otorgado === v ? ' selected' : '');
  const opciones = ['<option value="">Por cantidad (precio que corresponda)</option>'];
  if (l.cantidad < promo.cantidadMinima) {
    opciones.push(`<option value="${promo.cantidadMinima}"${sel(promo.cantidadMinima)}>Precio de promoción</option>`);
  }
  promo.tramos.forEach(t => {
    const ya = l.cantidad >= t.desde;
    opciones.push(`<option value="${t.desde}"${ya ? ' disabled' : sel(t.desde)}>` +
      `${t.desde} o más: −${pct(t.desc)} %${ya ? ' (ya corresponde)' : ''}</option>`);
  });
  return `<select class="cp-promo-tramo" data-sku="${l.sku}" title="Promoción">${opciones.join('')}</select>`;
}

/** Meta de una linea en promocion: "Promo", "Promo −5 %", "Promo −5 % otorgado", "Promo otorgado" */
function textoPromo(l) {
  return 'Promo' + (l.promoPct ? ` −${String(l.promoPct).replace('.', ',')} %` : '') + (l.otorgado ? ' otorgado' : '');
}

function nuevoId() {
  if (crypto?.randomUUID) return crypto.randomUUID();
  return 'PED-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
}



// Motivo que se muestra en la vista de confirmacion pendiente
let motivoPendiente = '';
// El error que dejo la confirmacion pendiente: decide si se ofrece "Volver al carrito"
let errorPendiente = '';

// Los motivos van dentro del HTML de la vista pendiente: el N° que manda el
// servidor se escapa siempre, y si no vino el texto no lo menciona (nunca
// "N° undefined"). El mismo criterio para todos los motivos con N°
const numeroServidor = n => (n === undefined || n === null ? '' : String(n).trim());
function escaparTexto(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * Motivo de origen_ya_revisado: otra revision ya tomo este pedido del cliente.
 * No dice "Vaciá": el carrito puede tener trabajo del vendedor ademas de lo del
 * cliente. La salida es "Volver al carrito" (volverAlCarrito)
 */
function textoOrigenRevisado(numero, varios) {
  const n = numeroServidor(numero);
  // Tanda 3b-1: con varios pedidos abiertos juntos, uno ya tiene otra revision.
  // La app no puede sacar un pedido del grupo: la salida es volver a armarlo,
  // y el servidor lo arma sin el que ya se reviso
  if (varios) {
    return (n ? `Uno de estos pedidos del cliente ya fue revisado en el N° ${escaparTexto(n)}`
      : 'Uno de estos pedidos del cliente ya tiene otra revisión') +
      ' y esta revisión no se guardó. Para seguir, tocá «Volver al carrito», después «Dejar sin revisar», y abrí de nuevo ' +
      'los pedidos: se cargan sin el que ya se revisó. Si tenés dudas, consultá con la oficina.';
  }
  if (!n) return 'Este pedido del cliente ya tiene otra revisión y esta no se guardó. Consultá con la oficina antes de continuar.';
  return `Este pedido del cliente ya fue revisado en el N° ${escaparTexto(n)} y esta revisión no se guardó. Consultá con la oficina antes de continuar.`;
}

/**
 * Motivo de origen_descartado (tanda 10): el pedido del cliente se descarto
 * mientras se revisaba. La salida es la misma que con origen_ya_revisado
 * (volverAlCarrito y despues Dejar sin revisar): el carrito puede tener trabajo
 * del vendedor, no se borra nada solo
 */
function textoOrigenDescartado(numero, varios) {
  const n = numeroServidor(numero);
  const cual = n ? `el pedido del cliente N° ${escaparTexto(n)}` : 'el pedido del cliente';
  return (varios ? `Uno de estos pedidos del cliente (${n ? 'N° ' + escaparTexto(n) : 'sin número'}) se descartó`
    : `${cual.charAt(0).toUpperCase() + cual.slice(1)} se descartó`) +
    ' mientras lo revisabas y esta revisión no se guardó. Tocá «Volver al carrito» y después «Dejar sin revisar». ' +
    'Si igual hay que prepararlo, consultá con la oficina.';
}

/** Motivo de id_con_otro_contenido, con el mismo criterio para el N° */
function textoOtroContenido(numero) {
  const n = numeroServidor(numero);
  return 'Este pedido figura guardado' + (n ? ' (N° ' + escaparTexto(n) + ')' : '') +
    ' con otro contenido. Consultá con la oficina antes de continuar.';
}

// Errores con los que el servidor rechaza el pedido antes de escribir nada
const RECHAZOS_PREVIOS = ['token_invalido', 'pedido_vacio', 'falta_cliente',
  'cliente_no_encontrado', 'cliente_de_otro_vendedor', 'no_autorizado',
  'rol_sin_permiso', 'observaciones_no_permitidas', 'observaciones_invalidas',
  'observacion_inactiva', 'observacion_sin_articulos', 'observacion_sin_cantidad',
  'ajuste_incompleto', 'faltan_columnas_obs', 'observacion_sin_precio',
  // Entrega especial (observacion con efecto entrega): datos que faltan o no
  // valen. Los de ENTREGA_A_CORREGIR valen tambien en un reintento (ver confirmarPedido)
  'entrega_incompleta', 'entrega_fecha_invalida', 'entrega_repetida', 'entrega_vencida',
  'entrega_quien_invalido', 'entrega_falta_despues', 'entrega_despues_invalido',
  'entrega_falta_viaje', 'entrega_viaje_invalido',
  // Cliente nuevo: se rechazan antes de escribir nada
  'faltan_datos_alta', 'datos_alta_incompletos', 'formula_alta_invalida', 'alta_no_permitida',
  'faltan_columnas_alta',
  // Cliente cuya cuenta no esta en clientes_carrito (o la sacaron mientras armaba el pedido)
  'carrito_no_habilitado',
  // Una linea con una cantidad que no vale, o el registro de cambios respecto de
  // lo que pidio el cliente mal armado: el servidor los rechaza antes de escribir
  // nada. Un servidor que todavia no los da no los manda nunca
  'cantidad_invalida', 'diferencias_invalidas'];

// Texto de un rechazo; los que no estan se muestran con su codigo
const TEXTOS_RECHAZO = {
  entrega_incompleta: 'Falta el día o quién entrega en la entrega especial. Revisala y confirmá de nuevo.',
  entrega_fecha_invalida: 'La fecha de la entrega especial no es válida (un domingo, o no coincide con el día elegido). Revisala y confirmá de nuevo.',
  entrega_repetida: 'El pedido tiene dos entregas especiales: dejá una sola y confirmá de nuevo.',
  entrega_vencida: 'La fecha de la entrega especial ya pasó y el pedido no se guardó. Elegí otro día y confirmá de nuevo.',
  entrega_quien_invalido: 'Quien entrega ya no está en la lista de repartidores y el pedido no se guardó. Elegí quién entrega y confirmá de nuevo.',
  entrega_falta_despues: 'Falta "después de quién" en la entrega especial y el pedido no se guardó. Elegí el cliente y confirmá de nuevo.',
  entrega_despues_invalido: 'El cliente de "después de quién" no se puede usar y el pedido no se guardó. Elegí otro cliente y confirmá de nuevo.',
  entrega_falta_viaje: 'Falta el viaje (1 o 2) de la entrega especial y el pedido no se guardó. Elegilo y confirmá de nuevo.',
  entrega_viaje_invalido: 'El viaje de la entrega especial no es válido (tiene que ser 1 o 2). Revisalo y confirmá de nuevo.',
  carrito_no_habilitado: 'Tu cuenta todavía no tiene habilitados los pedidos desde la app. Consultá con tu vendedor.',
  cantidad_invalida: 'Hay un artículo con una cantidad que no vale y el pedido no se guardó. Revisá las cantidades y confirmá de nuevo.',
  diferencias_invalidas: 'No se pudo registrar lo que cambió respecto del pedido del cliente y el pedido no se guardó. Confirmá de nuevo; si se repite, consultá con la oficina.'
};

// Rechazos de la entrega especial que se corrigen en la hoja. El servidor los
// da solo si no hay nada escrito de este pedido (uno ya guardado responde ok,
// como duplicado): valen tambien en un reintento
const ENTREGA_A_CORREGIR = ['entrega_vencida', 'entrega_quien_invalido',
  'entrega_falta_despues', 'entrega_despues_invalido', 'entrega_falta_viaje'];

// Rechazos que vienen de una configuracion vieja: la de la pestaña vive en
// sessionStorage y se revalida recien a los 30 minutos, asi que la lista de
// quien entrega, la de quien hace el recorrido o los dias de dos viajes pueden
// haber cambiado. Sin pedirla de nuevo, la hoja ofreceria lo mismo que el
// servidor acaba de rechazar (sin el bloque del viaje, por ejemplo)
const PIDEN_CONFIG = ['entrega_quien_invalido', 'entrega_falta_despues', 'entrega_falta_viaje'];

/**
 * Vuelve a pedir la configuracion y la guarda, igual que al entrar a una
 * pestaña nueva. Una sola consulta, sin reintentos: si falla (sin señal, la
 * sesion vencida) se sigue con la que habia
 */
async function refrescarConfig() {
  const token = sessionStorage.getItem('authToken');
  if (!token) return false;
  try {
    const d = await window.Api.llamar({ accion: 'config', token }, 0);
    if (d?.ok) {
      config = d;
      guardarConfig(d);
      return true;
    }
  } catch (e) {
    console.warn('[Carrito] No se pudo volver a traer la configuracion:', e);
  }
  return false;
}

let revalidando = false;

/**
 * Al abrir el panel: si la configuracion tiene mas de 30 minutos, se pide la
 * nueva en segundo plano (el panel ya se abrio con la guardada, sin esperar).
 * Una sola consulta: si falla, sigue la que habia hasta la proxima apertura.
 * La cache del servidor tambien dura hasta 1 hora: un cambio en la planilla
 * llega antes si se corre limpiarCacheConfig.
 */
function revalidarConfig() {
  if (revalidando || !config || config.porDefecto || !sessionStorage.getItem('authToken')) return;
  const leida = Number(sessionStorage.getItem(CLAVE_CONFIG_EN)) || 0;
  if (Date.now() - leida <= VIGENCIA_CONFIG_MS) return;
  revalidando = true;
  refrescarConfig()
    .then(nueva => { if (nueva) redibujarConConfigNueva(); })
    .finally(() => { revalidando = false; });
}

/**
 * Llego la configuracion nueva con el panel abierto: se redibuja solo si se
 * puede sin molestar. Si no, la usa el proximo dibujo.
 */
function redibujarConConfigNueva() {
  const cont = document.getElementById('carrito-panel');
  if (cont?.style.display !== 'flex' || moviendo) return;
  // Solo la vista normal del carrito: no la pantalla de exito, la de espera
  // del cupo ni la confirmacion pendiente
  if (!cont.querySelector('.cp-cab') || cont.querySelector('.cp-exito, .cp-cargando')) return;
  if (document.body.dataset.enviandoPedido) return;
  // Una hoja abierta (observacion, alta) o el menu de una linea
  if (document.querySelector('.hj-fondo, .cp-panel-menu')) return;
  // Escribiendo en el panel (cantidad, descuento): no se le borra
  const a = document.activeElement;
  if (a && cont.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
  dibujar();
}

/** La entrega sin el dato que rechazo el servidor */
function limpiarEntrega(e, error) {
  // Sin fecha, el viaje tampoco vale: cada dia se divide distinto
  if (error === 'entrega_vencida') {
    const { viaje, ...resto } = e;
    return { ...resto, fecha: '', dia: '' };
  }
  // Sin quien entrega, "despues de quien" tampoco vale: depende de la sigla
  if (error === 'entrega_quien_invalido') {
    // El viaje se pide por la sigla: al elegir otra, la hoja lo vuelve a pedir si hace falta
    const { despuesDe, viaje, ...resto } = e;
    return { ...resto, quien: '' };
  }
  if (error === 'entrega_despues_invalido') {
    const { despuesDe, ...resto } = e;
    return resto;
  }
  // entrega_falta_despues, entrega_falta_viaje: no hay nada que borrar, falta el dato
  return { ...e };
}

/**
 * Entrega a corregir (el servidor rechazo con uno de ENTREGA_A_CORREGIR: no
 * hay nada guardado de este pedido). El carrito sigue entero, porque solo se
 * vacia al confirmarse: se borra el pendiente, se limpia solo el dato que
 * fallo (asi ademas el carrito queda modificado hoy y la limpieza de los de
 * mas de 7 dias no lo descarta) y se abre la hoja de la entrega para
 * corregirlo. Con PIDEN_CONFIG, antes se vuelve a pedir la configuracion, asi
 * la hoja muestra las listas con las que valida el servidor. Al confirmar de
 * nuevo, el pedido sale con otro id
 */
async function corregirEntrega(error) {
  // Mientras se pide, el pendiente sigue y el boton queda deshabilitado
  if (PIDEN_CONFIG.includes(error)) await refrescarConfig();
  window.Carrito.borrarPendiente();
  motivoPendiente = '';
  const aj = window.Carrito.getAjustePedido();
  const esEnt = o => Obs.esEntrega(Obs.defDe(config, o.clave)) && o.entrega;
  const lista = (aj.observaciones || []).map(o => esEnt(o) ? { ...o, entrega: limpiarEntrega(o.entrega, error) } : o);
  // setAjustePedido redibuja el panel (ya sin el pendiente)
  window.Carrito.setAjustePedido({ ...aj, observaciones: lista });
  avisar(TEXTOS_RECHAZO[error], 'error');
  const o = lista.find(esEnt);
  if (o) {
    Obs.abrirEditor(config, o, {
      alGuardar: nueva => cambiarObs(l => l.map(x => x.id === nueva.id ? nueva : x)),
      alQuitar: () => cambiarObs(l => l.filter(x => x.id !== o.id)),
      ctx: ctxEntrega()
    });
  }
}

/**
 * Vista del carrito mientras no se sabe si el pedido se guardo: no permite
 * editar, solo reintentar con el mismo pedido o cerrar el panel. Con
 * origen_ya_revisado, ademas, volver al carrito (volverAlCarrito).
 */
function dibujarPendiente(pend) {
  const cont = document.getElementById('carrito-panel');
  if (!cont) return;

  // Los ultimos caracteres son los que distinguen un pedido de otro
  const idCorto = String(pend.id).slice(-8);
  const hora = new Date(pend.desde).toLocaleTimeString('es-AR',
    { hour: '2-digit', minute: '2-digit' });
  const texto = motivoPendiente
    || 'No pudimos confirmar si el pedido se guardó. Tocá Reintentar: si ya estaba guardado, no se va a duplicar.';

  cont.innerHTML = `
    <div class="cp-caja">
      <div class="cp-exito">
        <div class="cp-check" style="background:#ff9404">!</div>
        <p class="cp-exito-tit">Confirmación pendiente</p>
        <p class="cp-exito-det">${texto}</p>
        <p class="cp-exito-det">Pedido ${idCorto} · ${hora}</p>
        <button class="cp-reintentar cp-cerrar-exito">Reintentar confirmación</button>
        ${motivoPendiente && (errorPendiente === 'origen_ya_revisado' || errorPendiente === 'origen_descartado')
          ? '<button class="cp-volver-carrito" style="display:block;margin:10px auto 0">Volver al carrito</button>' : ''}
        <button class="cp-pend-cerrar" style="display:block;margin:10px auto 0;background:none;border:none;text-decoration:underline;cursor:pointer">Cerrar</button>
      </div>
    </div>`;

  cont.querySelector('.cp-reintentar').addEventListener('click', confirmarPedido);
  cont.querySelector('.cp-pend-cerrar').addEventListener('click', cerrar);
  cont.querySelector('.cp-volver-carrito')?.addEventListener('click', volverAlCarrito);
}

/**
 * "Volver al carrito", solo con origen_ya_revisado y origen_descartado (tanda 10,
 * el mismo caso: rechazado antes de escribir): el servidor lo rechazo antes
 * de escribir y un reintento nunca va a andar (el estado del servidor no cambia
 * solo). Ese error ademas prueba que este pedido NO esta guardado: si lo
 * estuviera, el servidor responde como duplicado antes de controlar el origen.
 * Se saca solo el pendiente: las lineas, el origen y los ajustes quedan como
 * estaban. Con otros errores la duda sigue (puede estar guardado) y volver a
 * editar invitaria a guardarlo dos veces: por eso el boton no esta
 */
function volverAlCarrito() {
  window.Carrito.borrarPendiente();
  motivoPendiente = '';
  errorPendiente = '';
  dibujar();
}


/**
 * Aviso dentro del panel: los del navegador muestran la direccion del
 * sitio y quedan mal. Los de error quedan a la vista hasta que se tocan,
 * para que se puedan leer completos; los demas se van a los 3 segundos.
 */
function avisar(texto, tipo) {
  const cont = document.getElementById('carrito-panel');
  if (!cont) return;

  document.querySelectorAll('.cp-aviso').forEach(a => a.remove());

  const esError = tipo === 'error';
  const av = document.createElement('div');
  av.className = 'cp-aviso ' + (esError ? 'cp-aviso-error' : '');
  av.textContent = texto;

  if (esError) {
    av.setAttribute('role', 'alert');
    av.title = 'Tocá para cerrar';
    const cerrarAv = document.createElement('span');
    cerrarAv.className = 'cp-aviso-cerrar';
    cerrarAv.setAttribute('aria-hidden', 'true');
    cerrarAv.textContent = '×';
    av.appendChild(cerrarAv);
    av.addEventListener('click', () => av.remove());
  } else {
    setTimeout(() => av.remove(), 3000);
  }

  cont.querySelector('.cp-caja')?.appendChild(av);
}

/**
 * Los pedidos del cliente abiertos en este carrito: la clave ::origen separada
 * por coma, con la misma regla que origenesDe del servidor (recortados, sin
 * vacios ni repetidos). Hoy la app guarda uno solo; desde la 3b, una lista
 */
function origenesAbiertos() {
  const ids = [];
  String(window.Carrito.getOrigen() || '').split(',').forEach(x => {
    const id = x.trim();
    if (id && ids.indexOf(id) < 0) ids.push(id);
  });
  return ids;
}

/** "A", "A y B", "A, B y C" */
function unirConY(xs) {
  return xs.length < 2 ? (xs[0] || '') : xs.slice(0, -1).join(', ') + ' y ' + xs[xs.length - 1];
}

/**
 * El detalle de la confirmacion con una revision abierta: que pedidos siguen en
 * la bandeja, sin revisar (nunca salieron: la bandeja depende solo del
 * servidor, y el carrito vive en el navegador). Los numeros salen de la bandeja (Revision.numerosDe, el mismo
 * criterio que la guarda de revision.js): si alguno no esta o llego sin
 * numero, el texto queda neutro. Va con textContent
 */
function textoDejarSinRevisar(ids) {
  const nums = window.Revision?.numerosDe ? window.Revision.numerosDe(ids) : null;
  const varios = ids.length > 1;
  const quien = nums ? (varios ? `Los pedidos N° ${unirConY(nums)}` : `El pedido N° ${nums[0]}`)
    : (varios ? 'Los pedidos del cliente' : 'El pedido del cliente');
  return `${quien} ${varios ? 'siguen' : 'sigue'} en la bandeja, sin revisar. Se borra lo que cargaste en el carrito.`;
}

/**
 * Confirmacion de vaciar dentro del panel: confirm() del navegador muestra
 * la direccion del sitio y rompe el diseño. Cancelar es la opcion segura:
 * tiene el foco y tambien se cancela con Escape o tocando afuera.
 * Con una revision abierta el boton dice "Dejar sin revisar": el pedido del
 * cliente no se borra: sigue en la bandeja, sin revisar. La accion es la misma
 */
function confirmarVaciar() {
  const caja = document.querySelector('#carrito-panel .cp-caja');
  if (!caja || caja.querySelector('.cp-confirma')) return;

  const n = window.Carrito.cantidadItems();
  const cli = window.Precios?.getClienteVista();
  const ids = origenesAbiertos();
  const conOrigen = ids.length > 0;

  const capa = document.createElement('div');
  capa.className = 'cp-confirma';
  capa.innerHTML = `
    <div class="cp-confirma-caja" role="alertdialog" aria-modal="true" aria-labelledby="cp-confirma-tit">
      <p class="cp-confirma-tit" id="cp-confirma-tit">${conOrigen ? '¿Dejar sin revisar?' : '¿Vaciar el pedido?'}</p>
      <p class="cp-confirma-det"></p>
      <div class="cp-confirma-botones">
        <button type="button" class="cp-confirma-cancelar">Cancelar</button>
        <button type="button" class="cp-confirma-vaciar">${conOrigen ? 'Dejar sin revisar' : 'Vaciar pedido'}</button>
      </div>
    </div>`;

  // Con textContent: el nombre del cliente y los numeros no se interpretan como HTML
  capa.querySelector('.cp-confirma-det').textContent = conOrigen ? textoDejarSinRevisar(ids) :
    `Se van a quitar ${n} artículo${n !== 1 ? 's' : ''}` +
    (cli?.nombre ? ` del pedido de ${cli.nombre}` : '') + '. No se puede deshacer.';

  caja.appendChild(capa);

  const alTeclado = e => {
    if (e.key === 'Escape') { e.stopPropagation(); cerrarConfirma(); }
  };
  const cerrarConfirma = () => {
    capa.remove();
    document.removeEventListener('keydown', alTeclado);
  };

  capa.querySelector('.cp-confirma-cancelar').addEventListener('click', cerrarConfirma);
  capa.querySelector('.cp-confirma-vaciar').addEventListener('click', () => {
    cerrarConfirma();
    // Carrito abierto desde los pendientes (y sigue siendo ese cliente): no
    // es el que se esta atendiendo. Despues de vaciarlo, sin cliente y al
    // buscador de clientes, como al confirmar. Vaciar el del cliente que se
    // atiende lo deja seleccionado, para seguir con el
    const cuentaVista = String(window.Precios?.getClienteVista()?.cuenta ?? '');
    const desdePendientes = !!abiertoDesdePendientes && abiertoDesdePendientes === cuentaVista;
    window.Carrito.vaciar();
    if (desdePendientes) {
      // Despues de vaciar: vaciar() redibuja, y dibujar() borra la marca
      elegirClienteAlCerrar = true;
      cerrar();
      return;
    }
    dibujar();
  });
  // Tocar afuera de la tarjeta (sobre la capa) cancela
  capa.addEventListener('click', e => { if (e.target === capa) cerrarConfirma(); });
  document.addEventListener('keydown', alTeclado);

  capa.querySelector('.cp-confirma-cancelar').focus();
}

// Campos que puede tener una linea guardada del carrito, de esta version y
// de las anteriores (agregar(), ajustarLinea(), marcarPrevia())
const CAMPOS_LINEA = ['sku', 'cantidad', 'orden', 'nombre', 'bulto', 'img', 'precioResp',
  'listaResp', 'agregado', 'mecanismo', 'listaForzada', 'precioLibre', 'descuento', 'cantVendedor', 'sugerido'];

/**
 * Registra en el formulario de fallos un error al preparar o confirmar el
 * pedido, con la estructura de las lineas guardadas (que campos tienen y
 * cuales faltan, sin datos personales). Nunca lanza: un fallo del registro
 * no puede tapar el error original.
 */
function registrarErrorPedido(err, etapa) {
  try {
    let resumen;
    try {
      const lineas = window.Carrito?.leer?.();
      if (!Array.isArray(lineas)) {
        resumen = 'lineas: ' + (lineas === undefined ? 'sin Carrito' : typeof lineas);
      } else {
        const n = lineas.length;
        const tiene = {};
        const raros = new Set();
        const otros = new Set();
        lineas.forEach(l => {
          if (!l || typeof l !== 'object') { raros.add('linea_' + typeof l); return; }
          CAMPOS_LINEA.forEach(c => { if (l[c] !== undefined && l[c] !== null) tiene[c] = (tiene[c] || 0) + 1; });
          Object.keys(l).forEach(k => { if (!CAMPOS_LINEA.includes(k)) otros.add(k); });
          if (typeof l.sku !== 'string') raros.add('sku_' + typeof l.sku);
          if (typeof l.cantidad !== 'number') raros.add('cantidad_' + typeof l.cantidad);
        });
        const faltan = CAMPOS_LINEA.filter(c => (tiene[c] || 0) < n).map(c => `${c} ${n - (tiene[c] || 0)}`);
        resumen = `lineas ${n}; faltan: ${faltan.join(', ') || 'ninguno'}` +
          (raros.size ? `; raros: ${[...raros].join(', ')}` : '') +
          (otros.size ? `; otros: ${[...otros].join(', ')}` : '');
      }
    } catch (e) {
      resumen = 'lineas: no se pudieron leer';
    }

    // Uso aproximado de localStorage: un QuotaExceededError se explica con esto
    let usoLs = '?';
    try {
      let total = 0;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) || '';
        total += k.length + (localStorage.getItem(k) || '').length;
      }
      usoLs = Math.round(total / 1024) + ' KB';
    } catch (e) {}

    const pila = String(err?.stack || '').split('\n').slice(1, 3).map(s => s.trim()).join(' | ');
    const detalle = `etapa ${etapa} · ${String(err?.name || 'Error')}: ${String(err?.message ?? err).slice(0, 120)}` +
      ` · ${pila.slice(0, 150)} · ${resumen} · localStorage ${usoLs}`;

    window.RegistroFallos?.registrarFallo('pedido_no_preparado', detalle, undefined, { repetir: true });
  } catch (e) {
    console.warn('[Carrito] No se pudo registrar el fallo:', e);
  }
}

async function confirmarPedido() {

  window.__t0 = performance.now();
  const btn = document.querySelector('.cp-confirmar, .cp-reintentar');
  if (!btn || btn.disabled) return;

  const cli = window.Precios?.getClienteVista();
  const esVend = esVendedor();

  // Sin cliente elegido el pedido no tiene destinatario
  if (esVend && !cli) {
    avisar('Elegí un cliente antes de confirmar el pedido.', 'error');
    return;
  }

  const textoOriginal = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Guardando...';

  // Ultimo paso alcanzado, para el registro de fallos
  let etapa = 'inicio';

  try {
    // Enviando: la app no se recarga sola ni con "Actualizar" (actualizacion-app.js),
    // porque cortaria la llamada. Dentro del try: el finally la borra siempre
    document.body.dataset.enviandoPedido = '1';

    // Con una confirmacion pendiente se reenvia exactamente el mismo pedido,
    // con el mismo id: el servidor lo reconoce y no lo duplica
    const pend = window.Carrito.getPendiente();
    const esReintento = !!(pend && pend.pedido);
    let pedido;

    if (esReintento) {
      pedido = pend.pedido;
    } else {
      etapa = 'verificar';
      const d = await window.Carrito.detalleVerificado();

      console.log('[Tiempos] verificación:', Math.round(performance.now() - window.__t0), 'ms');

      // Sin precios, detalleVerificado no trae lineas: el aviso va antes de
      // usarlas (antes el log de abajo fallaba y se mostraba un error de conexion)
      if (!d.ok) {
        const fuera = d.fueraDeCatalogo || [];
        const faltan = (d.skus || []).filter(s => !fuera.includes(s));
        // Un codigo que ya no esta en el catalogo no se arregla reintentando
        const partes = [];
        if (fuera.length) {
          partes.push(fuera.length === 1
            ? `${fuera[0]} ya no está en el catálogo: quitalo del pedido.`
            : `${fuera.join(', ')} ya no están en el catálogo: quitalos del pedido.`);
        }
        if (faltan.length) {
          partes.push('Faltan precios de ' + faltan.join(', ') + '. Probá de nuevo en unos segundos.');
        }
        avisar(partes.join(' '), 'error');
        return;
      }

      console.log('[Pedido] líneas:', (d.lineas || []).map(l => ({ sku: l.sku, mecanismo: l.mecanismo, listaForzada: l.listaForzada, descuento: l.descuento, precioLibre: l.precioLibre, precioBase: l.precioBase, precio: l.precio })));

      etapa = 'totales';
      const t = window.Carrito.totales();
      const aj = window.Carrito.getAjustePedido();

      // Cada observacion completa antes de enviar (el servidor igual lo controla)
      const obsPed = aj.observaciones || [];
      // Los articulos de las observaciones, en memoria para su precio de lista (cache local)
      const faltanObs = obsPed.flatMap(o => o.items.map(it => it.sku)).filter(s => !window.productManager?.getProduct(s));
      if (faltanObs.length) {
        try { await window.productManagerInstance?.loadSpecificProducts(faltanObs); } catch (e) {}
      }
      const ctx = ctxEntrega();
      const incompleta = obsPed.find(o => Obs.falta(Obs.defDe(config, o.clave), o, ctx));
      if (incompleta) {
        const def = Obs.defDe(config, incompleta.clave);
        avisar(`Revisá la observación ${def ? Obs.nombreObs(def) : incompleta.clave}: ${Obs.falta(def, incompleta, ctx)}.`, 'error');
        return;
      }
      const cd = JSON.parse(localStorage.getItem('clientData') || '{}');

      // De donde vino cada linea: una sugerencia de habituales ('habitual' o
      // 'habitual_lista', aun en una revision: la agrego el vendedor) o, en una
      // revision, el cliente, el vendedor o los dos. Lo demas, vacio como siempre
      const origenSkus = window.Carrito.getOrigen() ? window.Carrito.getOrigenSkus() : null;
      const origenDe = (l) => {
        const delCliente = !!origenSkus && origenSkus.includes(l.sku);
        if (l.sugerido && !delCliente) return l.sugerido;
        return !origenSkus ? '' : !delCliente ? 'vendedor' : (l.cantVendedor ? 'ambos' : 'cliente');
      };

      // Cliente nuevo (cuenta puente): el pedido lleva los datos del comercio y
      // la formula (js/alta-cliente.js). Sin ellos no se envia
      const cuentaAlta = esVend && Alta.esCuentaAlta(cli?.cuenta) ? String(cli.cuenta) : '';
      const datosAlta = cuentaAlta ? Alta.paraPedido(window.Carrito.getAlta(cuentaAlta)) : null;
      if (cuentaAlta && !datosAlta) {
        avisar('Faltan los datos del comercio: volvé a elegir la cuenta del cliente nuevo y completalos.', 'error');
        return;
      }

      etapa = 'armar';
      pedido = {
        id: nuevoId(),
        cliente: esVend ? cli.cuenta : String(cd.account || ''),
        // Sin articulos, detalleVerificado no trae la lista: la del cliente en vista
        lista: d.lista || cli?.lista || '',
        canal: 'app',
        idOrigen: window.Carrito.getOrigen() || '',
        revision: window.Carrito.getOrigen() ? 1 : 0,
        totalBruto: t.bruto,
        descuentoTotal: t.descuentoTotal,
        // Segundo descuento en cascada (solo con el -7%): columna desc_total_extra_pct
        descuentoExtra: t.descuentoExtra,
        totalNeto: t.neto,
        descEfectivoGlobal: t.descGlobal,
        // Con la lista nueva, el resumen de motivo_obs lo arma el servidor
        motivo: Obs.catalogo(config) ? '' : aj.motivo,
        obsLibre: aj.obsLibre,
        // Solo clave, articulos y lado: texto, grupo y efecto los pone el servidor
        // (tambien el texto de la entrega: de aca van la fecha, el dia, la sigla,
        // el viaje solo si corresponde y, si hay "despues de quien", solo la
        // cuenta: el nombre lo pone el servidor)
        observaciones: obsPed.map(o => ({
          clave: o.clave,
          ...(Obs.esEntrega(Obs.defDe(config, o.clave)) && o.entrega
            ? { entrega: { fecha: o.entrega.fecha, dia: o.entrega.dia || '', quien: o.entrega.quien,
                ...(o.entrega.viaje && Obs.pideViaje(o.entrega, ctxEntrega()) ? { viaje: Number(o.entrega.viaje) } : {}),
                ...(o.entrega.despuesDe?.cuenta ? { despuesDe: String(o.entrega.despuesDe.cuenta) } : {}) } } : {}),
          items: o.items.map(it => ({
            sku: it.sku, nombre: it.nombre || '', cantidad: Number(it.cantidad), lado: it.lado || '',
            // Lista actual, con los precios en memoria; sin precio, null (a verificar al facturar)
            precioLista: Obs.llevaLista(Obs.defDe(config, o.clave), it) ? (window.Precios?.precioLista(it.sku) ?? null) : null,
            // La 117: el precio que definio el vendedor (final), con su lista y descuento
            ...(Obs.llevaPrecio(Obs.defDe(config, o.clave)) ? Obs.envioPrecio(it) : {})
          }))
        })),
        lineas: d.lineas.map(l => ({
          sku: l.sku,
          nombre: l.nombre,
          cantidad: l.cantidad,
          // En promocion la lista no se aplico: la del cliente, aunque haya una
          // forzada dormida (antes se guardaba la forzada: ver corte en G)
          listaAplicada: l.enPromo ? d.lista : (l.listaForzada || d.lista),
          // Registrar la promocion: sin esto el precio rebajado queda sin motivo
          mecanismo: l.enPromo ? 'promocion' : (l.mecanismo || 'lista_cliente'),
          precioBase: l.precioBase,
          precio: l.precio,
          descEfectivo: l.descEfectivo,
          // El porcentaje que eligio el vendedor (desc_efectivo_linea mezcla la
          // diferencia de lista con este descuento). En promocion, el % del
          // tramo sobre el precio especial (0 sin tramo)
          descuentoLinea: l.enPromo ? (l.promoPct || 0) : (Number(l.descuento) || 0),
          // Linea en promocion: precio especial base (columna P) y desde que
          // cantidad rige lo aplicado (Q; null en una promocion sin tramos por cantidad)
          precioPromo: l.enPromo ? l.precioEspecial : null,
          promoDesde: l.enPromo ? (l.promoDesde ?? null) : null,
          subtotal: l.subtotal,
          origenLinea: origenDe(l)
        })),
        ...(datosAlta ? { alta: datosAlta } : {})
      };

      // Tanda 3b-1, segunda capa: con algo pedido mas de una vez sin elegir (o
      // con el detalle de los pedidos perdido) no se arma el pendiente ni se
      // envia nada, aunque el boton se haya forzado. Lo por decidir no esta en
      // el carrito: sin esta capa el pedido saldria sin esos articulos
      const fd = window.Carrito.faltanDecidir();
      if (fd.perdido || fd.faltan > 0) {
        avisar(fd.perdido ? TEXTO_DETALLE_PERDIDO : `${textoFaltan(fd.faltan)} antes de confirmar.`, 'error');
        return;
      }

      // Registrar el intento antes de enviarlo: si la respuesta no llega,
      // el carrito queda bloqueado con este mismo pedido
      etapa = 'pendiente';
      window.Carrito.setPendiente(pedido);
    }

    etapa = 'enviar';
    let resp;
    try {
      // Guardar tarda mas que una consulta: 20 s por intento y 2 reintentos
      resp = await window.Api.llamar({
        accion: 'guardar_pedido',
        token: sessionStorage.getItem('authToken'),
        pedido
      }, 2, 20000);
    } catch (e) {
      // Sin respuesta: no se sabe si se guardo
      console.error('[Carrito] Sin respuesta al guardar:', e);
      motivoPendiente = '';
      dibujar();
      return;
    }

    etapa = 'respuesta';
    console.log('[Tiempos] total con guardado:', Math.round(performance.now() - window.__t0), 'ms');
    console.log('[Pedido] respuesta del servidor:', resp);

    if (!resp.ok) {
      // Entrega a corregir: el servidor la rechaza solo si no hay nada escrito
      // de este pedido (uno ya guardado responde ok, como duplicado), asi que
      // vale tambien en un reintento
      if (ENTREGA_A_CORREGIR.includes(resp.error)) {
        await corregirEntrega(resp.error);
        return;
      }
      // Rechazado antes de escribir y sin intentos previos: no se guardo nada
      if (!esReintento && RECHAZOS_PREVIOS.includes(resp.error)) {
        window.Carrito.borrarPendiente();
        avisar(TEXTOS_RECHAZO[resp.error] || 'No se pudo guardar: ' + resp.error, 'error');
        return;
      }
      // En cualquier otro caso la duda sigue: el carrito queda bloqueado
      // Pedido del cliente que ya tiene otra revision: guardar esta prepararia dos
      // veces lo mismo. El servidor la rechaza antes de escribir, pero el carrito
      // queda bloqueado igual, con el pedido en ::pendiente: nada se borra solo
      errorPendiente = resp.error;
      motivoPendiente = resp.error === 'origen_ya_revisado'
        ? textoOrigenRevisado(resp.numero, String(pedido.idOrigen || '').includes(','))
        // Tanda 10: el pedido del cliente se descarto mientras se revisaba
        : resp.error === 'origen_descartado'
        ? textoOrigenDescartado(resp.numero, String(pedido.idOrigen || '').includes(','))
        : resp.error === 'token_invalido'
        ? 'Tu sesión venció. Volvé a iniciar sesión y tocá Reintentar.'
        : resp.error === 'id_con_otro_contenido'
          ? textoOtroContenido(resp.numero)
          // Quedaron lineas de un intento anterior distintas a este pedido:
          // reintentar no lo arregla
          : resp.error === 'lineas_con_otro_contenido'
            ? 'Este pedido quedó guardado a medias con otro contenido. Consultá con la oficina antes de continuar.'
            // El servidor escribio pero no pudo confirmarlo al releer: reintentar
            // completa lo que falte sin duplicar
            : resp.error === 'verificacion_fallida'
              ? 'No se pudo confirmar que el pedido quedó guardado completo. Tocá Reintentar en unos minutos: no se va a duplicar.'
              : 'El servidor respondió con un error (' + resp.error + '). Tocá Reintentar en unos minutos.';
      dibujar();
      return;
    }

    // Guardado confirmado (nuevo o ya existente)
    const totalConfirmado = pedido.totalNeto;
    const nombreCli = cli ? cli.nombre
      : (JSON.parse(localStorage.getItem('clientData') || '{}').name || '');

    // El nombre de "despues de quien" no viaja (solo la cuenta): se toma del
    // carrito antes de vaciarlo
    const despuesCarrito = (window.Carrito.getAjustePedido().observaciones || []).find(o => o.entrega?.despuesDe)?.entrega.despuesDe;

    motivoPendiente = '';
    window.Carrito.vaciar();
    // Tanda 6: el pedido recien guardado ya cuenta para el aviso "Ya lo pediste"
    document.dispatchEvent(new CustomEvent('pedido:guardado'));
    // El pedido revisado deja de figurar como pendiente
    window.Revision?.consultarPendientes();
    window.Carrito.setAjustePedido({ descuento: 0, motivo: '', obsLibre: '', observaciones: [] });
    Obs.registrarUsos(pedido.observaciones || []);

    // Cliente nuevo: todavia sin numero de pedido, con su numero de alta
    const esAltaResp = resp.alta === true;
    // La entrega especial con la que quedo guardado: la del pedido enviado (en
    // un reintento, la del pendiente, la misma que tiene el pedido guardado).
    // Si ya paso (un duplicado de dias atras), se dice, para que no se suponga otra
    const entGuardada = (pedido.observaciones || []).find(o => o.entrega)?.entrega;
    // "despues de quien": la cuenta enviada; el nombre, del carrito si es la misma
    const ctaDespues = entGuardada?.despuesDe ? String(entGuardada.despuesDe) : '';
    const nomDespues = ctaDespues && String(despuesCarrito?.cuenta) === ctaDespues ? despuesCarrito.nombre || '' : '';
    const htmlEntrega = entGuardada?.fecha
      ? `<p class="cp-exito-det">Entrega especial: ${escHtml(Obs.fmtEntregaLarga(entGuardada.fecha))} · ${escHtml(entGuardada.quien || '')}` +
        `${entGuardada.viaje ? ` · viaje ${escHtml(entGuardada.viaje)}` : ''}` +
        `${ctaDespues ? ` · después de ${escHtml((ctaDespues + ' ' + nomDespues).trim())}` : ''}` +
        `${entGuardada.fecha < Obs.hoyIso() ? ' <b>(esa fecha ya pasó: así quedó guardado)</b>' : ''}</p>`
      : '';
    const cont = document.getElementById('carrito-panel');
    // "Cambiar el cliente": solo un vendedor o admin, en un pedido real (ni
    // alta ni prueba) y con la pantalla del cambio cargada
    const puedeCambiar = esVend && !esAltaResp && !resp.prueba && !/^PRU-/.test(String(resp.numero || '')) && !!window.CambioCuenta;
    cont.innerHTML = `
      <div class="cp-caja">
        <div class="cp-exito">
          <div class="cp-check">&#10003;</div>
          <p class="cp-exito-tit">${esAltaResp ? 'Alta registrada' : 'Pedido confirmado'}</p>
          <p class="cp-exito-num">${esAltaResp ? `${escHtml(resp.numero)} · falta número de cuenta` : `N° ${escHtml(resp.numero)}`}</p>
          <p class="cp-exito-det">${escHtml(nombreCli)}</p>
          ${htmlEntrega}
          <p class="cp-exito-total">${pedido.lineas.length ? fmt(totalConfirmado) : 'Solo observaciones'}</p>
          ${esAltaResp ? '<p class="cp-exito-det">Oficina carga el número de cuenta del cliente nuevo; recién entonces el pedido se imprime.</p>' : ''}
          <button class="cp-cerrar-exito">Listo</button>
          ${puedeCambiar ? '<button type="button" class="cp-cambiar-cliente">Cambiar el cliente</button>' : ''}
        </div>
      </div>`;
    // Vendedor: al cerrar esta pantalla, sin cliente y al buscador de
    // clientes. Un cliente confirma su propio pedido: no tiene a quien elegir
    elegirClienteAlCerrar = esVend;
    cont.querySelector('.cp-cerrar-exito').addEventListener('click', cerrar);
    // Cliente equivocado: un enlace chico, no una pregunta; abre la hoja del
    // cambio con este pedido (js/cambio-cuenta.js)
    cont.querySelector('.cp-cambiar-cliente')?.addEventListener('click', () => {
      cerrar();
      window.CambioCuenta.abrirPedido(resp.id || pedido.id);
    });

  } catch (err) {
    console.error('[Carrito] Error al confirmar:', err);
    registrarErrorPedido(err, etapa);
    if (window.Carrito.getPendiente()) {
      dibujar();
    } else {
      // El pedido no se llego a enviar: no es un problema de conexion
      avisar('No se pudo preparar el pedido. El carrito quedó guardado. Probá de nuevo y, si se repite, avisá.', 'error');
    }
  } finally {
    // Tambien si fallo o quedo la confirmacion pendiente
    delete document.body.dataset.enviandoPedido;
    btn.disabled = false;
    btn.textContent = textoOriginal;
  }
}


/**
 * Ajusta el alto del panel a la altura visible real. En los celulares las
 * barras del navegador tapan el pie y ni vh ni dvh lo resuelven del todo.
 */
function ajustarAltura() {
  const caja = document.querySelector('#carrito-panel .cp-caja');
  if (!caja) return;

  // Reservar espacio para la barra del navegador: en algunos celulares
  // ni innerHeight ni visualViewport la descuentan
  const alto = (window.visualViewport?.height || window.innerHeight) - 60;
  caja.style.setProperty('height', window.innerHeight + 'px', 'important');
  caja.style.setProperty('max-height', window.innerHeight + 'px', 'important');
}

// ---------- enganche ----------

// detail: { desde: 'pendientes' } cuando se abre desde el icono de pendientes
document.addEventListener('carrito:abrir', e => abrir(e.detail || {}));
document.addEventListener('carrito:cambio', dibujar);
// Tanda 6: llegaron los pedidos recientes del cliente con su carrito abierto:
// se redibuja para poner las marcas "ya lo pediste" (no la pantalla de exito)
document.addEventListener('mis-pedidos:recientes', () => {
  if (document.querySelector('#carrito-panel .cp-fila-cli')) dibujar();
});

// Llegaron los habituales con el panel abierto: se agrega solo el bloque, sin
// redibujar (no se pierde lo que se esta escribiendo ni la pantalla de exito)
document.addEventListener('habituales:listo', () => {
  const cont = document.getElementById('carrito-panel');
  if (cont?.style.display !== 'flex' || moviendo || !esVendedor() || !cont.querySelector('.cp-fila')) return;
  const pie = cont.querySelector('.cp-pie');
  if (!pie || pie.querySelector('.cp-sug')) return;
  pie.insertAdjacentHTML('afterbegin', Hab.htmlCarrito(window.Carrito.leer().map(l => l.sku)));
  Hab.conectarCarrito(pie);
});
// Intentar varias veces: el rol tarda en estar disponible al cargar
[500, 1500, 3000].forEach(ms => setTimeout(() => { if (!config && esVendedor()) cargarConfig(); }, ms));

// Llego el token del personal: la configuracion que se cargo sin token son
// los valores por defecto, se vuelve a pedir; y si el panel estaba abierto
// con el aviso de conexion, se vuelve a abrir para mostrar el carrito
document.addEventListener('auth:token-listo', () => {
  // Los valores por defecto se descartan siempre, aunque sessionStorage
  // tenga algo: si no, quedan tapando la configuracion de verdad
  if (!sessionStorage.getItem('configCarrito') || config?.porDefecto) config = null;
  if (esVendedor()) cargarConfig();
  if (document.getElementById('carrito-panel')?.style.display === 'flex') abrir();
});

window.addEventListener('resize', () => {
  if (document.getElementById('carrito-panel')?.style.display === 'flex') ajustarAltura();
});

// Aviso cuando se intenta cargar sin cliente elegido
document.addEventListener('carrito:sin-cliente', () => {
  document.querySelectorAll('.aviso-sin-cliente').forEach(a => a.remove());
  const av = document.createElement('div');
  av.className = 'aviso-sin-cliente';
  av.textContent = 'Elegí un cliente antes de cargar productos';
  av.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);' +
      'bottom:80px;background:#dc2626;color:#fff;padding:12px 18px;' +
      'border-radius:8px;font-size:13px;z-index:99999;text-align:center;' +
      'box-shadow:0 4px 14px rgba(0,0,0,.3)';
  document.body.appendChild(av);
  setTimeout(() => av.remove(), 3000);
});


// Aviso cuando se intenta modificar un carrito con confirmacion pendiente
// Tanda 15: el carrito de una revision quedo vacio y solto su pedido de origen
// (carrito.js, soltarOrigenSiVacio). Afuera del panel, como el aviso de bloqueo:
// la cantidad en 0 tambien se pone desde la tarjeta, con el panel cerrado, y el
// panel se redibuja con cada cambio. Corto: el cartel dura 8 s. El pedido no
// "vuelve" a la bandeja: nunca salio (la bandeja depende solo del servidor). Los
// numeros salen de la bandeja; si falta alguno, el texto sin numeros
export function textoOrigenSoltado(ids) {
  const nums = window.Revision?.numerosDe ? window.Revision.numerosDe(ids) : null;
  const varios = ids.length > 1;
  const quien = nums ? (varios ? `Los pedidos N° ${unirConY(nums)}` : `El pedido N° ${nums[0]}`)
    : (varios ? 'Los pedidos del cliente' : 'El pedido del cliente');
  return `El carrito quedó vacío. ${quien} ${varios ? 'siguen' : 'sigue'} en la bandeja, sin revisar.`;
}

document.addEventListener('carrito:origen-soltado', e => {
  const ids = Array.isArray(e.detail?.ids) ? e.detail.ids : [];
  if (!ids.length) return;
  document.querySelectorAll('.aviso-origen-soltado').forEach(a => a.remove());
  const av = document.createElement('div');
  av.className = 'aviso-origen-soltado';
  av.setAttribute('role', 'status');
  av.title = 'Tocá para cerrar';
  av.textContent = textoOrigenSoltado(ids);
  av.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);' +
      'bottom:80px;background:#374151;color:#fff;padding:12px 18px;' +
      'border-radius:8px;font-size:13px;z-index:99999;text-align:center;' +
      'box-shadow:0 4px 14px rgba(0,0,0,.3);cursor:pointer;max-width:90vw';
  av.addEventListener('click', () => av.remove());
  document.body.appendChild(av);
  setTimeout(() => av.remove(), 8000);
});

document.addEventListener('carrito:bloqueado', () => {
  document.querySelectorAll('.aviso-bloqueado').forEach(a => a.remove());
  const av = document.createElement('div');
  av.className = 'aviso-bloqueado';
  av.textContent = 'Este cliente tiene un pedido sin confirmar. Tocá acá para abrir el carrito y reintentar.';
  av.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);' +
      'bottom:80px;background:#ff9404;color:#fff;padding:12px 18px;' +
      'border-radius:8px;font-size:13px;z-index:99999;text-align:center;' +
      'box-shadow:0 4px 14px rgba(0,0,0,.3);cursor:pointer;max-width:90vw';
  av.addEventListener('click', () => { av.remove(); abrir(); });
  document.body.appendChild(av);
  setTimeout(() => av.remove(), 5000);
});


window.CarritoPanel = { abrir, cerrar };