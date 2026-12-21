/**
 * REVISION DE PEDIDOS
 *
 * El vendedor ve los pedidos que confirmaron sus clientes y todavia no
 * reviso. Al elegir uno, se carga en su carrito con el cliente seleccionado,
 * y al confirmar queda guardado como revision vinculada al original.
 */

let pendientes = [];
let reintentoPendientes = false;

const SVG_BANDEJA = `<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor">
  <path d="M19 3H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2V5a2 2 0 00-2-2zm0 12h-4a3 3 0 01-6 0H5V5h14z"/>
</svg>`;

function esVendedor() {
  const rol = sessionStorage.getItem('authRol')
      || window.menuFuncionalidades?.usuarioActual?.rol || '';
  return window.Carrito.puedePedir() && rol !== 'cliente_estandar';
}

// Un texto que viene del servidor, para ponerlo en el HTML
function escTexto(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmt(n) {
  return '$' + Number(n).toLocaleString('es-AR', { maximumFractionDigits: 2 });
}

// Una consulta en curso se reutiliza: quien llama mientras tanto (el arranque,
// el toque en el icono, confirmar un pedido) recibe la misma
let consultaEnCurso = null;

/** Consulta los pedidos para revisar y repinta el icono. Devuelve true si la respuesta llego */
export function consultarPendientes() {
  if (!consultaEnCurso) consultaEnCurso = consultar().finally(() => { consultaEnCurso = null; });
  return consultaEnCurso;
}

async function consultar() {

  const t0 = performance.now();
  if (!esVendedor() || !sessionStorage.getItem('authToken')) {
    pendientes = [];
    pintarIcono();
    return false;
  }
  let ok = false;
  try {
    const d = await window.Api.llamar({
      accion: 'pedidos_pendientes',
      token: sessionStorage.getItem('authToken')
    });
    // Si el servidor no responde bien, queda la lista que ya habia (el panel lo avisa)
    if (d.ok) { pendientes = d.pedidos || []; ok = true; }
    reintentoPendientes = false;
  } catch (e) {
    // Si fallo, un solo intento mas en medio minuto: sin esto la lista no se
    // actualiza hasta que el vendedor toca el icono o vuelve a entrar
    if (!reintentoPendientes) {
      reintentoPendientes = true;
      setTimeout(consultarPendientes, 30000);
    }
  }
  console.log('[Revision] pendientes en', Math.round(performance.now() - t0), 'ms —', pendientes.length, 'pedidos');
  pintarIcono();
  return ok;
}

/**
 * El icono, siempre a la vista para quien revisa (vendedor y admin), para poder
 * buscar pedidos nuevos cuando se quiera. Se distingue de un vistazo: con
 * pendientes, azul y con el numero; sin pendientes, gris y sin numero.
 * Tocarlo consulta y abre el panel (tocarIcono)
 */
function pintarIcono() {
  let btn = document.getElementById('btn-revision');
  if (!esVendedor()) {
    btn?.remove();
    return;
  }

  if (!btn) {
    const nav = document.querySelector('nav');
    if (!nav) return;
    btn = document.createElement('button');
    btn.id = 'btn-revision';
    btn.type = 'button';
    const iconos = nav.querySelector('.iconos');
    if (iconos) nav.insertBefore(btn, iconos);
    else nav.appendChild(btn);
    btn.addEventListener('click', tocarIcono);
  }

  const n = pendientes.length;
  btn.dataset.estado = n ? 'hay' : 'vacio';
  btn.title = n ? `${n} pedido${n !== 1 ? 's' : ''} de clientes para revisar`
    : 'Sin pedidos de clientes para revisar (tocá para buscar)';
  btn.style.cssText = 'position:relative;width:32px;height:32px;border-radius:50%;' +
    (n ? 'background:#2563eb;color:#fff;' : 'background:#e5e7eb;color:#9ca3af;') +
    'border:none;display:inline-flex;align-items:center;justify-content:center;' +
    'cursor:pointer;padding:0;margin:0 4px;flex-shrink:0;';
  btn.innerHTML = SVG_BANDEJA + (n
    ? `<span class="rv-numero" style="position:absolute;top:-5px;right:-5px;background:#fff;color:#2563eb;
      border:1.5px solid #2563eb;border-radius:9px;min-width:17px;height:17px;
      font-size:10px;font-weight:700;display:flex;align-items:center;
      justify-content:center;">${n}</span>`
    : '');
}

/**
 * Tocar el icono: el panel se abre en el acto, diciendo que busca, y se
 * consulta (una sola vez aunque se toque seguido: consultarPendientes reutiliza
 * la consulta en curso). Con la respuesta se vuelve a pintar; si fallo, queda
 * la lista de antes con un aviso. Si el panel se cerro mientras tanto, no se reabre
 */
async function tocarIcono() {
  abrirPanel({ buscando: true });
  const ok = await consultarPendientes();
  if (document.getElementById('panel-revision')) abrirPanel({ error: !ok });
}

/** opc.buscando: la consulta esta en curso; opc.error: no se pudo consultar (se ve la lista de antes) */
function abrirPanel(opc = {}) {
  document.getElementById('panel-revision')?.remove();

  const n = pendientes.length;
  const sub = opc.buscando ? 'Buscando pedidos nuevos…' : `${n} pendiente${n !== 1 ? 's' : ''}`;
  const aviso = opc.error
    ? '<p class="pp-aviso" style="margin:0 0 8px;padding:8px 10px;border-radius:6px;background:#fff7ed;color:#9a3412;font-size:13px">' +
      'No se pudo consultar ahora: esta es la lista de antes. Probá de nuevo en un rato.</p>'
    : '';
  const vacio = !n && !opc.buscando
    ? '<p class="pp-vacio" style="margin:12px 0;color:#6b7280;text-align:center">No hay pedidos para revisar</p>'
    : '';

  const cont = document.createElement('div');
  cont.id = 'panel-revision';
  cont.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);' +
    'z-index:9700;display:flex;align-items:center;justify-content:center;padding:16px;';

  const filas = pendientes.map(p => {
    const fecha = new Date(p.fecha).toLocaleString('es-AR',
      { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    return `
      <div class="pp-fila">
        <div class="pp-desc">
          <p class="pp-nombre">${p.nombre}${p.prueba ? ' <b style="color:#b45309">· PRUEBA</b>' : ''}</p>
          <p class="pp-meta">${p.numero ? `<b class="pp-numero">N° ${escTexto(p.numero)}</b> · ` : ''}${p.cliente} · ${fecha} · ${p.lineas} artículo${p.lineas !== 1 ? 's' : ''}</p>
          <p class="pp-precio" style="color:#111"><b>${fmt(p.total)}</b></p>
        </div>
        <button class="rv-abrir" data-id="${p.id}">Revisar</button>
      </div>`;
  }).join('');

  cont.innerHTML = `
    <div class="pp-caja">
      <div class="pp-cab">
        <div>
          <p class="pp-titulo">Pedidos para revisar</p>
          <p class="pp-sub">${sub}</p>
        </div>
        <button class="pp-cerrar">&times;</button>
      </div>
      ${aviso}${vacio}<div class="pp-lista">${filas}</div>
    </div>`;

  cont.dataset.estado = opc.buscando ? 'buscando' : opc.error ? 'error' : 'listo';
  document.body.appendChild(cont);

  cont.addEventListener('click', (e) => { if (e.target === cont) cont.remove(); });
  cont.querySelector('.pp-cerrar').addEventListener('click', () => cont.remove());
  cont.querySelectorAll('.rv-abrir').forEach(b => {
    b.addEventListener('click', () => revisar(b.dataset.id, b));
  });
}

/**
 * Guarda antes de cargar un pedido del cliente en el carrito de su cuenta. El
 * carrito recuerda un solo pedido de origen: abrir otro encima lo pisaba y el
 * primero quedaba en la bandeja, aunque sus lineas viajaran en la revision.
 * Devuelve:
 *  - 'pendiente': ese carrito tiene un pedido esperando confirmacion (agregar
 *    no carga nada ahi, pero el origen se pisaba igual);
 *  - 'otro': ya esta revisando otro pedido de ese cliente y tiene algo cargado
 *    (articulos u observaciones). Para salir sin confirmar esta "Dejar sin
 *    revisar" (el Vaciar del carrito con una revision abierta);
 *  - 'mismo': ese mismo pedido ya esta abierto con articulos: se abre el
 *    carrito sin volver a cargar las lineas (pisaria lo que cambio el vendedor);
 *  - '': se puede cargar. Un origen con el carrito vacio se toma como
 *    abandonado: quitar las lineas con la X no borra el origen y la caja vacia
 *    no tiene Vaciar, asi que bloquear ahi dejaria al vendedor sin salida
 */
function estadoCarritoDe(cuenta, id) {
  const C = window.Carrito;
  if (C.getPendiente(cuenta)) return 'pendiente';
  const actual = C.getOrigen(cuenta);
  if (!actual) return '';
  // Tanda 3b-1: lo pedido mas de una vez (por decidir o en "No llevar") tambien
  // es algo cargado, aunque no este en el carrito
  const conArticulos = C.leer(cuenta).length > 0 || C.porDecidir(cuenta).length > 0;
  // El origen puede ser una lista (pedidos abiertos juntos): tocar Revisar en
  // cualquiera de ellos solo abre el carrito
  if (idsDe(actual).indexOf(id) >= 0) return conArticulos ? 'mismo' : '';
  const conObs = (C.getAjustePedido(cuenta).observaciones || []).length > 0;
  return conArticulos || conObs ? 'otro' : '';
}

/** Elige la cuenta y abre su carrito (el del pedido que ya se esta revisando) */
async function irAlCarrito(cuenta) {
  await window.busquedaClientes.seleccionarCliente(cuenta);
  document.getElementById('panel-revision')?.remove();
  window.CarritoPanel.abrir();
}

/**
 * Debajo de la fila: por que no se abre ese pedido, con un boton para ir al
 * carrito, donde se confirma o se vacia. Texto con textContent (el numero
 * viene del servidor)
 */
function avisarBloqueo(motivo, cuenta, boton) {
  document.querySelectorAll('#panel-revision .rv-bloqueo').forEach(x => x.remove());
  const actual = window.Carrito.getOrigen(cuenta);
  const abierto = pendientes.find(p => p.id === actual);   // el pedido abierto, si esta en la bandeja (puede venir sin numero)
  // Varios abiertos juntos (3b-1): el texto con numeros solo si todos estan en
  // la bandeja con su numero, el mismo criterio que con uno
  const abiertos = idsDe(actual);
  const nums = abiertos.length > 1 ? numerosDe(abiertos) : null;
  const aviso = document.createElement('div');
  aviso.className = 'rv-bloqueo';
  aviso.dataset.motivo = motivo;
  aviso.style.cssText = 'margin:0 0 8px;padding:8px 10px;border-radius:6px;background:#fff7ed;color:#9a3412;font-size:13px';
  aviso.innerHTML = '<p style="margin:0 0 6px"></p><button type="button" class="rv-ir-carrito">Ir al carrito</button>';
  aviso.querySelector('p').textContent = motivo === 'pendiente'
    ? 'Este cliente tiene un pedido esperando confirmación. Resolvelo en el carrito antes de revisar otro.'
    : nums ? `Ya estás revisando los pedidos N° ${unirConY(nums)} de este cliente. Confirmalos o dejalos sin revisar antes de abrir otro.`
    : abiertos.length === 1 && abierto?.numero ? `Ya estás revisando el pedido N° ${abierto.numero} de este cliente. Confirmalo o dejalo sin revisar antes de abrir otro.`
    // Texto neutro en dos casos: el pedido abierto no esta en la bandeja (la lista
    // del panel puede estar vieja, la bandeja viene filtrada por vendedor, o el
    // cliente cambio de vendedor y el pedido sigue pendiente), o esta pero llego sin
    // numero. No se dice por que, y no se invita a confirmar: si ese pedido ya tiene
    // revision, confirmar guardaria una segunda del mismo origen
    : 'Ya estás revisando otro pedido de este cliente. Andá al carrito, revisalo y decidí antes de abrir otro.';
  aviso.querySelector('.rv-ir-carrito').addEventListener('click', () => irAlCarrito(cuenta));
  const fila = boton.closest('.pp-fila');
  if (fila) fila.after(aviso);
  else document.querySelector('#panel-revision .pp-lista')?.prepend(aviso);
}

/** Aplica la guarda: true si ya se resolvio (aviso o carrito abierto) y no hay que cargar */
async function resueltoPorGuarda(cuenta, id, boton) {
  const estado = estadoCarritoDe(cuenta, id);
  if (estado === 'pendiente' || estado === 'otro') { avisarBloqueo(estado, cuenta, boton); return true; }
  if (estado === 'mismo') { await irAlCarrito(cuenta); return true; }
  return false;
}

/**
 * Tanda 3a: los articulos que el cliente ya tiene en otros pedidos, por SKU,
 * con lo que devuelve pedido_detalle con avisos (servidor 2d). Sin las listas
 * (servidor viejo o avisos_pedidos apagado): null, y el carrito no marca nada.
 * Una entrada por pedido y articulo, con las unidades de ese pedido: nada se
 * suma al carrito
 */
function otrosPedidosDe(d, delGrupo = []) {
  if (!Array.isArray(d.otrosPendientes) && !Array.isArray(d.revisadas) && !Array.isArray(d.cargadosCasa)) return null;
  const skus = {};
  const anotar = (ped, base) => {
    const porSku = {};
    (ped.lineas || []).forEach(l => {
      const s = String(l.sku ?? '').trim().toUpperCase();
      if (s) porSku[s] = (porSku[s] || 0) + (Number(l.cantidad) || 0);
    });
    Object.keys(porSku).forEach(s => {
      (skus[s] = skus[s] || []).push(Object.assign(
        { numero: String(ped.numero ?? ''), fecha: String(ped.fecha ?? ''), cantidad: porSku[s] }, base));
    });
  };
  // D2 (3b-1): con el grupo, el servidor manda en otrosPendientes tambien a los
  // demas pedidos que se abren en esta misma revision. No son "otros": se descartan
  (d.otrosPendientes || []).filter(x => delGrupo.indexOf(String(x.id ?? '')) < 0)
    .forEach(x => anotar(x, { tipo: 'pendiente' }));
  (d.revisadas || []).forEach(x => anotar(x, { tipo: x.impreso === true ? 'impresa' : 'revisada',
    origenes: (x.origenes || []).map(o => String(o ?? '')) }));
  (d.cargadosCasa || []).forEach(x => anotar(x, { tipo: 'casa', impreso: x.impreso === true }));
  return skus;
}

/** Los ids de una lista 'a,b' (el ::origen del carrito): recortados, sin vacios ni repetidos */
function idsDe(v) {
  const ids = [];
  String(v || '').split(',').forEach(x => { const k = x.trim(); if (k && ids.indexOf(k) < 0) ids.push(k); });
  return ids;
}

/** "A", "A y B", "A, B y C" */
function unirConY(xs) {
  return xs.length < 2 ? (xs[0] || '') : xs.slice(0, -1).join(', ') + ' y ' + xs[xs.length - 1];
}

const skuDe = l => String(l.sku ?? '').trim().toUpperCase();

/**
 * Tanda 3b-1: varios pedidos del cliente en una sola revision (pedido_detalle
 * con grupo, del mas viejo al mas nuevo). Se unen los PEDIDOS, no las
 * cantidades: un articulo que esta en uno solo entra con su cantidad, como
 * siempre (dentro de un mismo pedido, sus lineas se suman); uno que esta en dos
 * o mas queda por decidir (::origenDetalle) y NO entra al carrito, aunque las
 * cantidades sean iguales. Si el vendedor ya lo tenia cargado, sale del
 * carrito y se recuerda ("vos tenias")
 */
function cargarGrupo(d, grupo) {
  const C = window.Carrito;
  const ids = grupo.map(p => String(p.id));
  const orden = [];
  const enPedidos = {};   // sku -> [{ id, numero, fecha, cantidad }]
  const nombres = {};
  grupo.forEach(p => {
    const cant = {};
    const suyos = [];
    (p.lineas || []).forEach(l => {
      const s = skuDe(l);
      if (!s) return;
      if (!(s in cant)) { cant[s] = 0; suyos.push(s); }
      cant[s] += Number(l.cantidad) || 0;
      if (!nombres[s]) nombres[s] = String(l.nombre ?? '');
    });
    suyos.forEach(s => {
      if (!enPedidos[s]) { enPedidos[s] = []; orden.push(s); }
      enPedidos[s].push({ id: String(p.id), numero: String(p.numero ?? ''), fecha: String(p.fecha ?? ''), cantidad: cant[s] });
    });
  });

  const skus = {};
  orden.forEach(s => {
    const previa = C.cantidadDe(s);
    if (enPedidos[s].length === 1) {
      const cantidad = enPedidos[s][0].cantidad;
      C.agregar(s, cantidad);
      if (previa && previa !== cantidad) C.marcarPrevia(s, previa);
      return;
    }
    if (previa) C.quitar(s);
    skus[s] = { nombre: nombres[s], pedidos: enPedidos[s], decidida: null, ...(previa ? { previa } : {}) };
  });

  const origen = ids.join(',');
  C.setOrigen(origen, orden, undefined, {
    origen,
    pedidos: grupo.map(p => ({ id: String(p.id), numero: String(p.numero ?? ''), fecha: String(p.fecha ?? '') })),
    skus
  });
  C.setOtrosPedidos(origen, otrosPedidosDe(d, ids));
}

async function revisar(id, boton) {
  // La cuenta sale de la fila de la bandeja: la guarda se decide sin consultar
  const enLista = pendientes.find(p => p.id === id);
  if (enLista && await resueltoPorGuarda(String(enLista.cliente), id, boton)) return;

  boton.disabled = true;
  boton.textContent = 'Cargando...';

  try {
    const d = await window.Api.llamar({
      accion: 'pedido_detalle',
      token: sessionStorage.getItem('authToken'),
      id,
      // Tanda 3a: los demas pedidos del cliente, para marcar sus articulos
      avisos: true,
      // Tanda 3b-1: todos sus pedidos pendientes, para revisarlos juntos. Sin
      // pedidos en la respuesta (servidor viejo o unificar_pedidos apagado), uno solo
      grupo: true
    });
    if (!d.ok) throw new Error(d.error);

    // La fila ya no esta en la lista (se actualizo con el panel abierto): la
    // guarda con la cuenta del pedido, antes de tocar el carrito
    if (!enLista && await resueltoPorGuarda(String(d.cliente), id, boton)) {
      boton.disabled = false;
      boton.textContent = 'Revisar';
      return;
    }

    // Seleccionar el cliente igual que desde el buscador: lista, barra y cupo
    await window.busquedaClientes.seleccionarCliente(d.cliente);

    // Dos o mas pedidos en el grupo: se revisan juntos. Uno solo (o sin grupo): como siempre
    const grupo = Array.isArray(d.pedidos) && d.pedidos.length > 1 ? d.pedidos : null;

    // Traer los productos a memoria antes de cargarlos (los del grupo entero:
    // tambien los que quedan por decidir, para su precio)
    const todas = grupo ? grupo.flatMap(p => p.lineas || []) : d.lineas;
    await window.productManager.loadSpecificProducts(todas.map(l => l.sku));

    if (grupo) {
      cargarGrupo(d, grupo);
    } else {
      for (const l of d.lineas) {
        const previa = window.Carrito.cantidadDe(l.sku);
        window.Carrito.agregar(l.sku, l.cantidad);
        if (previa && previa !== l.cantidad) window.Carrito.marcarPrevia(l.sku, previa);
      }

      window.Carrito.setOrigen(id, d.lineas.map(l => String(l.sku).trim().toUpperCase()));
      window.Carrito.setOtrosPedidos(id, otrosPedidosDe(d));
    }
    document.getElementById('panel-revision')?.remove();
    window.CarritoPanel.abrir();

  } catch (e) {
    console.warn('[Revision] No se pudo abrir el pedido:', e);
    boton.disabled = false;
    boton.textContent = 'Reintentar';
  }
}

// Consultar despues de que la app termino de cargar, para no coincidir
// con las demas consultas del inicio
// Una sola vez por carga de pagina: la primera de las dos (a los 3 s, o cuando
// llega el token) que encuentre token. Antes corrian las dos cuando el token
// llegaba antes de los 3 s. Tocar el icono y confirmar un pedido siguen
// consultando, con la consulta en curso reutilizada
let arranqueHecho = false;
function consultarAlArrancar() {
  if (arranqueHecho || !sessionStorage.getItem('authToken')) return;
  arranqueHecho = true;
  consultarPendientes();
}
setTimeout(consultarAlArrancar, 3000);

// El personal entra sin token y lo recibe despues: sin esto, la consulta
// de los 3 segundos no encuentra token y la bandeja no aparece
document.addEventListener('auth:token-listo', consultarAlArrancar);

/**
 * Los numeros de esos pedidos, tomados de la bandeja (la misma lista que usa
 * la guarda). null si alguno no esta en la bandeja o llego sin numero: el
 * carrito usa entonces el texto neutro, como el aviso de la guarda
 */
function numerosDe(ids) {
  const nums = (ids || []).map(id => pendientes.find(p => p.id === id)?.numero);
  return nums.length && nums.every(x => x !== undefined && x !== null && String(x) !== '') ? nums.map(String) : null;
}

window.Revision = { consultarPendientes, abrirPanel, numerosDe };