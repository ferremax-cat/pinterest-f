/**
 * CARRITO DE COMPRAS FERREMAX
 *
 * Reglas que gobiernan este modulo:
 * - Guarda SKU y cantidad. El precio se pide siempre a js/precios.js
 *   y se resuelve al mostrar, nunca se congela aca.
 * - Cada par (operador, cliente destino) tiene su propio carrito, para que
 *   el vendedor pueda atender varios clientes en paralelo.
 * - El orden de carga se conserva: define el semaforo acumulativo.
 */

// Prueba con vendedores (en config.js): mientras este en true, los clientes
// ven el catalogo como hasta ahora, sin carrito ni promociones. Pasar a false
// para habilitar el carrito a todos.
import { SOLO_VENDEDORES } from './config.js';
import { pedirToken } from './sesion.js';
import { imagenes, productos as leerProductos } from './datos-catalogo.js';

const PREFIJO = 'carrito::';

// Un carrito sin cambios durante este tiempo se descarta solo
const DIAS_CARRITO_VIGENTE = 7;

/** El carrito esta disponible para quien esta usando la app. */
export function carritoHabilitado() {

  // Consumidor final y deposito son cuentas internas: nunca arman pedidos
  const propia = window.menuFuncionalidades?.usuarioActual?.numero_cuenta
      || window.menuFuncionalidades?.usuarioActual?.clave || '';
  if (['1', '3'].includes(String(propia).trim())) return false;

  const enVista = window.Precios?.getClienteVista();
  if (enVista && ['1', '3'].includes(String(enVista.cuenta).trim())) return false;

  if (!puedePedir()) return false;
  if (!SOLO_VENDEDORES) return true;
  if (getRol() !== 'cliente_estandar') return true;
  // Cliente: solo si su cuenta esta en clientes_carrito (config del servidor,
  // lo pregunta habilitarCarritoCliente) Y ya tiene el token en la mano. Si el
  // login le falla no ve nada nuevo: el boton de agregar sin token terminaria
  // en un error al confirmar
  return sessionStorage.getItem('carritoCliente') === 'si' && !!sessionStorage.getItem('authToken');
}

// Mapa de imagenes: se carga una vez y sirve para los productos que se
// agregan sin haber pasado por una tarjeta del catalogo
let mapaImagenes = null;
let pidiendoMapa = false;

// Compartido con la galería y la búsqueda: una sola descarga (ver
// datos-catalogo.js). Si falla, el mapa queda vacío y agregar() lo vuelve a pedir
async function cargarMapaImagenes() {
  if (pidiendoMapa) return;
  pidiendoMapa = true;
  try {
    mapaImagenes = (await imagenes()).images || {};
  } catch (e) {
    mapaImagenes = {};
  } finally {
    pidiendoMapa = false;
  }
}

cargarMapaImagenes();
// Fotos nuevas con la pagina abierta (frescura-imagenes.js): el mapa nuevo
document.addEventListener('imagenes:actualizadas', e => {
  if (e.detail?.images) mapaImagenes = e.detail.images;
});

// ---------- identidad ----------

/**
 * El vendedor necesita un cliente elegido: sin eso el pedido no tiene
 * destinatario y los precios que se muestran no son los de nadie.
 */
function faltaCliente() {
  return motivoSinCarrito() !== '';
}

/**
 * Por que no se puede cargar al carrito ahora: 'no_habilitado' (rol sin
 * pedidos, o todavia sin rol), 'sin_token' (sesion degradada), 'sin_cliente'
 * (vendedor sin cliente elegido), o '' si se puede
 */
function motivoSinCarrito() {
  if (!carritoHabilitado()) return 'no_habilitado';
  if (sessionStorage.getItem('authDegradado') === '1') return 'sin_token';
  if (getRol() === 'cliente_estandar') return '';
  return window.Precios?.getClienteVista() ? '' : 'sin_cliente';
}


function getOperador() {
  const u = window.menuFuncionalidades?.usuarioActual;
  return String(u?.clave || 'anonimo');
}

function getRol() {
  return sessionStorage.getItem('authRol')
      || window.menuFuncionalidades?.usuarioActual?.rol
      || '';
}

// "oficina" ve el catalogo e imprime, pero no arma pedidos
const ROLES_CON_PEDIDO = ['admin', 'vendedor_estandar', 'cliente_estandar'];

/** Quien esta usando la app puede armar pedidos. */
export function puedePedir() {
  return ROLES_CON_PEDIDO.includes(getRol());
}

/**
 * Cliente al que se le esta cargando el pedido.
 * Para el vendedor es el que tenga seleccionado; para el cliente, el mismo.
 */
export function getClienteDestino() {
  if (getRol() !== 'cliente_estandar' && window.Precios) {
    const enVista = window.Precios.getClienteVista();
    if (enVista) return String(enVista.cuenta);
  }
  try {
    const cd = JSON.parse(localStorage.getItem('clientData') || '{}');
    return String(cd.account || '');
  } catch (e) {
    return '';
  }
}

function claveCarrito(cliente) {
  return PREFIJO + getOperador() + '::' + (cliente || getClienteDestino());
}

// ---------- lectura y escritura ----------

export function leer(cliente) {
  try {
    const raw = localStorage.getItem(claveCarrito(cliente));
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    console.warn('[Carrito] No se pudo leer:', e);
    return [];
  }
}

function guardar(lineas, cliente) {

  if (getPendiente(cliente)) {
    avisarBloqueado(cliente);
    return false;
  }

  try {
    localStorage.setItem(claveCarrito(cliente), JSON.stringify(lineas));
    marcarModificado(cliente);
    document.dispatchEvent(new CustomEvent('carrito:cambio', {
      detail: { cliente: cliente || getClienteDestino(), lineas }
    }));
    return true;
  } catch (e) {
    console.error('[Carrito] No se pudo guardar:', e);
    return false;
  }
}

/**
 * Ultimo cambio del carrito. Sirve para listar los carritos pendientes y
 * descartar los abandonados. Un carrito anterior a este cambio no la tiene:
 * se usa el ultimo articulo agregado.
 */
function marcarModificado(cliente) {
  localStorage.setItem(claveCarrito(cliente) + '::mod', String(Date.now()));
}

function ultimaModificacion(cliente, lineas) {
  const mod = Number(localStorage.getItem(claveCarrito(cliente) + '::mod')) || 0;
  if (mod) return mod;
  return Math.max(0, ...(lineas || leer(cliente)).map(l => Number(l.agregado) || 0));
}

// ---------- operaciones ----------

/**
 * opc.sugerido: de donde vino el articulo ('habitual': sugerencia del carrito;
 * 'habitual_lista': lista de la barra). Solo en una linea nueva; al confirmar va
 * a origen_linea. Los demas llamados no lo pasan y todo sigue igual
 */
export function agregar(sku, cantidad, cliente, opc = {}) {

  if (faltaCliente()) {
    document.dispatchEvent(new CustomEvent('carrito:sin-cliente'));
    return null;
  }


  
  if (getPendiente(cliente)) {
    avisarBloqueado(cliente);
    return null;
  }

  const codigo = String(sku).trim().toUpperCase();
  const cant = Number(cantidad);
  if (!codigo || !cant || cant <= 0) return null;

  const lineas = leer(cliente);
  const existente = lineas.find(l => l.sku === codigo);

  if (existente) {
    existente.cantidad = cant;
    // Un tramo otorgado que ya corresponde por cantidad deja de contar como
    // otorgado y se borra (el precio no cambia: ahora lo da la cantidad). Si
    // despues se baja la cantidad, el descuento NO vuelve solo, a proposito:
    // hay que otorgarlo de nuevo desde el menu de la linea
    if (existente.promoOtorgado && cant >= existente.promoOtorgado) delete existente.promoOtorgado;
  } else {
       
    const p = window.productManager?.getProduct(codigo);

    // Guardar la imagen que ya cargo el catalogo: si el usuario busca otra
    // cosa, la tarjeta desaparece y el carrito se queda sin la referencia
        // Primero la del catalogo si esta en pantalla; si no, el mapa de imagenes
        // Primero la del catalogo si esta en pantalla; si no, el mapa de imagenes
    // currentSrc: la versión que ya bajó el navegador (con srcset puede no ser src)
    const fotoCat = document.querySelector(`.price-tag[data-sku="${codigo}"]`)
      ?.closest('.container-img')?.querySelector('img');
    let img = fotoCat?.currentSrc || fotoCat?.src || null;

    if (!img && mapaImagenes?.[codigo]) {
      // Miniatura de 120 (con WebP si se puede), no la original de hasta 1600 px
      const id = mapaImagenes[codigo];
      img = window.Fotos?.url(id, 120) ?? `https://lh3.googleusercontent.com/d/${id}=w120`;
    }

    // Mapa vacío porque falló la descarga: volver a pedirlo para los próximos
    // productos (este se agrega igual, sin foto)
    if (!img && mapaImagenes && !Object.keys(mapaImagenes).length) cargarMapaImagenes();

    // Respaldo del precio: el manager carga productos bajo demanda y puede
    // no tenerlo mas adelante. El precio vigente se sigue pidiendo a Precios
    const precioResp = window.Precios?.precioLista(codigo) ?? null;  

    // Con que lista se calculo el respaldo: permite detectar despues si
    // corresponde al cliente correcto antes de guardar el pedido
    const listaResp = window.Precios?.getClienteVista()?.lista
      || JSON.parse(localStorage.getItem('clientData') || '{}').priceList
      || null;

    lineas.push({
      sku: codigo,
      cantidad: cant,
      orden: lineas.length,
      nombre: p?.nombre || '',
      bulto: p?.bulto || null,
      img,
      precioResp,
      listaResp,
      agregado: Date.now(),
      ...(opc.sugerido ? { sugerido: String(opc.sugerido) } : {})
    });
  }

  if (guardar(lineas, cliente)) anotarDecision(codigo, cant, cliente);
  return lineas;
}

/** Saca la linea sin tocar lo que queda por decidir (lo usan quitar, decidir y deshacer) */
function sacarLinea(codigo, cliente) {
  const lineas = leer(cliente).filter(l => l.sku !== codigo);
  lineas.forEach((l, i) => { l.orden = i; });
  return guardar(lineas, cliente) ? lineas : null;
}

export function quitar(sku, cliente) {
  const codigo = String(sku).trim().toUpperCase();
  const estaba = leer(cliente).some(l => l.sku === codigo);
  const lineas = sacarLinea(codigo, cliente);
  // Tanda 3b-1: un articulo pedido en varios pedidos del cliente que el
  // vendedor ya habia elegido y ahora quita con la X queda en "No llevar"
  // (a la vista, con Deshacer): nunca sin estado. Si no estaba en el carrito
  // (el campo de cantidad en 0 sobre uno por decidir) no se decide nada
  if (lineas && estaba) anotarDecision(codigo, 0, cliente);
  // Tanda 15: si con esto el carrito quedo vacio, suelta su pedido de origen
  if (lineas) avisarOrigenSoltado(soltarOrigenSiVacio(cliente), cliente);
  return lineas || leer(cliente);
}

// ---------- el origen de un carrito vacio (tanda 15) ----------
// Un carrito de revision vaciado de a un articulo (la X, o la cantidad en 0)
// conservaba su pedido de origen: la caja vacia no lo muestra, no vence (la
// limpieza de los 7 dias solo ve carritos con algo) y semanas despues el primer
// articulo que se le cargaba a ese cliente quedaba atado al pedido viejo; al
// confirmar, el servidor lo rechazaba (origen_ya_revisado) y el trabajo se perdia.

/**
 * El carrito no muestra nada: sin articulos, sin observaciones y sin nada en el
 * bloque de lo pedido mas de una vez (por decidir o en "No llevar"). El mismo
 * criterio que la caja vacia del panel y que abiertoConAlgo de revision.js
 */
function sinNadaCargado(cliente) {
  return !leer(cliente).length && !(getAjustePedido(cliente).observaciones || []).length &&
    !porDecidir(cliente).length;
}

/**
 * Un carrito vacio suelta su pedido de origen (como soltarOrigenVacio de
 * revision.js al descartar): se borran el origen, sus articulos, el detalle de
 * los pedidos unificados y los otros pedidos (setOrigen vacio). El ajuste y los
 * datos del cliente nuevo quedan, como en cualquier carrito vaciado con la X.
 * Con un pedido esperando confirmacion no se toca nada. Devuelve los ids
 * soltados ([] si no habia nada que soltar)
 */
function soltarOrigenSiVacio(cliente) {
  const origen = getOrigen(cliente);
  if (!origen || getPendiente(cliente) || !sinNadaCargado(cliente)) return [];
  const ids = idsDeOrigen(origen);
  setOrigen('', null, cliente);
  return ids;
}

/** El panel avisa que el pedido del cliente volvio a la bandeja (carrito-panel.js) */
function avisarOrigenSoltado(ids, cliente) {
  if (!ids.length) return;
  document.dispatchEvent(new CustomEvent('carrito:origen-soltado', {
    detail: { cliente: cliente || getClienteDestino(), ids }
  }));
}

export function vaciar(cliente) {
  localStorage.removeItem(claveCarrito(cliente));
  localStorage.removeItem(claveCarrito(cliente) + '::origen');
  localStorage.removeItem(claveCarrito(cliente) + '::origenSkus');
  localStorage.removeItem(claveCarrito(cliente) + '::origenDetalle');
  localStorage.removeItem(claveCarrito(cliente) + '::otrosPedidos');
  localStorage.removeItem(claveCarrito(cliente) + '::pendiente');
  localStorage.removeItem(claveCarrito(cliente) + '::ajuste');
  localStorage.removeItem(claveCarrito(cliente) + '::alta');
  localStorage.removeItem(claveCarrito(cliente) + '::mod');
  document.dispatchEvent(new CustomEvent('carrito:cambio', {
    detail: { cliente: cliente || getClienteDestino(), lineas: [] }
  }));
}

// ---------- cliente nuevo (js/alta-cliente.js) ----------
// En una cuenta puente, los datos del comercio y la formula viajan con su
// carrito: sobreviven a una recarga, van en el pedido y se borran con vaciar()

export function getAlta(cliente) {
  try {
    const raw = localStorage.getItem(claveCarrito(cliente) + '::alta');
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

/** false si el carrito tiene un pedido pendiente de confirmar (no se cambia) */
export function setAlta(alta, cliente) {
  if (getPendiente(cliente)) {
    avisarBloqueado(cliente);
    return false;
  }
  localStorage.setItem(claveCarrito(cliente) + '::alta', JSON.stringify(alta));
  marcarModificado(cliente);
  return true;
}



// ---------- confirmacion pendiente ----------
// Si no se pudo confirmar el guardado de un pedido, su id queda registrado
// aca y el carrito se bloquea hasta que el servidor responda: asi cualquier
// reintento viaja con el mismo id y el pedido nunca se duplica

export function getPendiente(cliente) {
  try {
    const raw = localStorage.getItem(claveCarrito(cliente) + '::pendiente');
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

export function setPendiente(pedido, cliente) {
  localStorage.setItem(claveCarrito(cliente) + '::pendiente',
    JSON.stringify({ id: pedido.id, desde: Date.now(), pedido }));
}

export function borrarPendiente(cliente) {
  localStorage.removeItem(claveCarrito(cliente) + '::pendiente');
}

function avisarBloqueado(cliente) {
  console.warn('[Carrito] Bloqueado: hay un pedido con confirmacion pendiente');
  document.dispatchEvent(new CustomEvent('carrito:bloqueado', {
    detail: { cliente: cliente || getClienteDestino() }
  }));
}

export function cantidadDe(sku, cliente) {
  const codigo = String(sku).trim().toUpperCase();
  const l = leer(cliente).find(x => x.sku === codigo);
  return l ? l.cantidad : 0;
}

export function cantidadItems(cliente) {
  return leer(cliente).length;
}

// ---------- totales ----------

/**
 * Devuelve las lineas con su precio resuelto AHORA.
 * El precio nunca sale de lo guardado: siempre de js/precios.js.
 */
export function detalle(cliente) {
  return leer(cliente)
    .sort((a, b) => a.orden - b.orden)
    .map(resolverLinea);
}

/**
 * El precio de una linea, AHORA: lo usa detalle() y, en la tanda 3b-1, el
 * rango en plata de lo que falta elegir (lineas supuestas { sku, cantidad },
 * con el mismo precio y las mismas promociones por cantidad)
 */
function resolverLinea(l) {
      const { base, aplicado } = preciosDeLinea(l);

      if (aplicado === null) {
        return { ...l, precioBase: null, precio: null, subtotal: null, descEfectivo: 0 };
      }

      // La promocion manda sobre cualquier ajuste: es un precio cerrado. Lo que
      // corresponde por cantidad, o el escalon que otorgo el vendedor si la
      // cantidad todavia no lo alcanza (un tramo que ya no existe se ignora).
      // Los ajustes de linea (lista, precio especial libre, descuento) quedan
      // guardados, dormidos, y vuelven a regir cuando la linea sale de la promocion
      const auto = window.Promos?.precioSegunCantidad(l.sku, l.cantidad) || null;
      const dado = l.promoOtorgado && l.cantidad < l.promoOtorgado
        ? window.Promos?.precioDeEscalon(l.sku, l.promoOtorgado) || null : null;
      const pr = dado || auto;

      if (pr) {
        // promo_desde: desde que cantidad rige lo aplicado. Vacio solo en una
        // promocion sin tramos que corresponde por cantidad
        const promoDesde = (dado || pr.conTramos) ? pr.desde : null;
        return {
          ...l,
          precioBase: base,
          precio: pr.precio,
          subtotal: Math.round(pr.precio * l.cantidad * 100) / 100,
          descEfectivo: base ? Math.round((1 - pr.precio / base) * 1000) / 10 : 0,
          enPromo: true,
          otorgado: !!dado,
          promoPct: pr.pct,
          promoDesde,
          precioEspecial: pr.precioEspecial,
          cantidadMinima: pr.cantidadMinima
        };
      }

      const { precio, descEfectivo } = precioAjustado(l);
      return {
        ...l,
        precioBase: base,
        precio,
        subtotal: Math.round(precio * l.cantidad * 100) / 100,
        descEfectivo
      };
}

export function total(cliente) {
  return detalle(cliente).reduce((acc, l) => acc + (l.subtotal || 0), 0);
}

// ---------- carritos abiertos (vendedor) ----------

export function carritosAbiertos() {
  const mio = PREFIJO + getOperador() + '::';

  // Cada cliente una vez: por su clave de articulos o por la de ajuste (un
  // carrito solo de observaciones puede no tener articulos). Las demas claves
  // auxiliares (::origen, ::origenSkus, ::pendiente, ::mod) no son carritos
  const clientes = new Set();
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith(mio)) continue;
    const resto = k.slice(mio.length);
    if (!resto.includes('::')) clientes.add(resto);
    else if (resto.endsWith('::ajuste')) clientes.add(resto.slice(0, -'::ajuste'.length));
  }

  const res = [];
  clientes.forEach(cliente => {
    const lineas = leer(cliente);
    const obs = (getAjustePedido(cliente).observaciones || []).length;
    if (!lineas.length && !obs) return;

    res.push({
      cliente,
      items: lineas.length,
      obs,
      modificado: ultimaModificacion(cliente, lineas),
      pendiente: !!getPendiente(cliente)
    });
  });
  return res;
}

/**
 * Descarta los carritos sin cambios hace mas de DIAS_CARRITO_VIGENTE dias.
 * Nunca los que tienen una confirmacion pendiente: ahi esta el id del
 * pedido que quizas ya se guardo, y borrarlo podria duplicarlo.
 */
export function descartarViejos() {
  const limite = Date.now() - DIAS_CARRITO_VIGENTE * 24 * 60 * 60 * 1000;
  const viejos = carritosAbiertos().filter(c => !c.pendiente && c.modificado && c.modificado < limite);
  viejos.forEach(c => vaciar(c.cliente));
  if (viejos.length) {
    console.log(`[Carrito] Descartados ${viejos.length} carritos sin cambios hace más de ${DIAS_CARRITO_VIGENTE} días:`,
      viejos.map(c => c.cliente).join(', '));
  }
  return viejos.length + limpiarOrigenes(limite).revisiones;
}

const CLAVES_ORIGEN = ['::origen', '::origenSkus', '::origenDetalle', '::otrosPedidos'];

/**
 * Tanda 15: lo que dejaron las versiones anteriores, que carritosAbiertos no ve
 * (no tiene articulos ni observaciones). Solo las claves de quien usa la app, y
 * nunca un carrito con un pedido esperando confirmacion. En silencio (solo la
 * consola): son restos que el vendedor no ve.
 * - Carrito vacio con origen: se suelta en el acto (no hay nada que esperar).
 * - Restos sin origen (::origenSkus, ::origenDetalle, ::otrosPedidos): se borran.
 * - Revision unificada con solo lo pedido mas de una vez (sin articulos ni
 *   observaciones), sin cambios hace mas de DIAS_CARRITO_VIGENTE dias: se
 *   descarta entera, como cualquier carrito viejo. Sin fecha de cambio, empieza
 *   a contar hoy.
 */
function limpiarOrigenes(limite) {
  const mio = PREFIJO + getOperador() + '::';
  const clientes = new Set();
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith(mio)) continue;
    const resto = k.slice(mio.length);
    const aux = CLAVES_ORIGEN.find(a => resto.endsWith(a));
    if (aux) clientes.add(resto.slice(0, -aux.length));
  }
  const res = { soltados: [], restos: [], revisiones: 0 };
  const revisionesViejas = [];
  clientes.forEach(cliente => {
    if (getPendiente(cliente)) return;
    if (!getOrigen(cliente)) {
      const sueltas = CLAVES_ORIGEN.slice(1).map(a => claveCarrito(cliente) + a).filter(k => localStorage.getItem(k) !== null);
      sueltas.forEach(k => localStorage.removeItem(k));
      if (sueltas.length) res.restos.push(cliente);
      return;
    }
    if (soltarOrigenSiVacio(cliente).length) { res.soltados.push(cliente); return; }
    if (leer(cliente).length || (getAjustePedido(cliente).observaciones || []).length || !porDecidir(cliente).length) return;
    const mod = ultimaModificacion(cliente, []);
    if (!mod) { marcarModificado(cliente); return; }
    if (mod < limite) revisionesViejas.push(cliente);
  });
  revisionesViejas.forEach(cliente => vaciar(cliente));
  res.revisiones = revisionesViejas.length;
  if (res.soltados.length || res.restos.length || res.revisiones) {
    console.log('[Carrito] Revisiones sueltas: origen soltado en ' + (res.soltados.join(', ') || 'ninguno') +
      '; restos borrados en ' + (res.restos.join(', ') || 'ninguno') +
      '; revisiones unificadas descartadas: ' + (revisionesViejas.join(', ') || 'ninguna'));
  }
  return res;
}

// ---------- interfaz: icono en la tarjeta ----------

const SVG_CARRITO = `<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor">
  <path d="M7 18c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zM1 2v2h2l3.6 7.59-1.35 2.45c-.16.28-.25.61-.25.96 0 1.1.9 2 2 2h12v-2H7.42c-.14 0-.25-.11-.25-.25l.03-.12.9-1.63h7.45c.75 0 1.41-.41 1.75-1.03l3.58-6.49c.08-.14.12-.31.12-.48 0-.55-.45-1-1-1H5.21l-.94-2H1zm16 16c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/>
</svg>`;

export function ponerIcono(contenedor, sku) {
  if (!contenedor || !sku) return;

  // El icono vive sobre la imagen, no en la pildora: hay que buscarlo
  // en el mismo lugar donde se crea, si no se duplica en cada repintado
  const sobreImagen = contenedor.parentElement || contenedor;
  let btn = sobreImagen.querySelector(':scope > .btn-carrito');

  // Sin cliente elegido no se puede cargar nada: el icono no va
  if (faltaCliente()) {
    if (btn) btn.remove();
    return;
  }

  if (!btn) {
    btn = document.createElement('button');
    btn.className = 'btn-carrito';
    btn.type = 'button';
    sobreImagen.appendChild(btn);
  }

  btn.dataset.sku = sku;
  refrescarIcono(btn, sku);
}

function refrescarIcono(btn, sku) {
  const cant = cantidadDe(sku);
  btn.innerHTML = SVG_CARRITO + (cant ? `<span class="badge-carrito">${cant}</span>` : '');
  btn.classList.toggle('con-items', cant > 0);
  btn.title = cant ? `${cant} en el pedido` : 'Agregar al pedido';
}

/**
 * Despues de cargar un articulo: foco en el buscador de productos y el campo
 * vacio, listo para el proximo codigo o nombre. Los resultados quedan: cambiar
 * value no dispara 'input', asi que no se busca de nuevo ni se borra la lista.
 * Se llama dentro del toque (OK) o de la tecla (Enter) del usuario: en el
 * celular el teclado queda abierto
 */
function volverAlBuscador() {
  // En la busqueda de clientes ese mismo campo busca clientes: no tocarlo
  if (document.body.classList.contains('modo-busqueda-clientes')) return;
  const buscador = document.querySelector('nav input[type="text"]');
  if (!buscador) return;

  buscador.value = '';
  // La X de limpiar se muestra solo con texto (catalogo.html la actualiza con
  // 'input', que aca no se dispara): se oculta igual que lo haria ese manejador
  const x = document.querySelector('.search-clear-btn');
  if (x) x.style.display = 'none';

  // Sin desplazar la pagina: la lista queda donde estaba
  buscador.focus({ preventScroll: true });
}

// El estilo de un aviso de una linea dentro del campo de cantidad (tanda 3a):
// display, relleno y margen propios contra '.container-img div' de
// estilos-copia.css, y dos renglones como mucho
function estiloAvisoTarjeta(color) {
  return 'display:block;flex:0 0 100%;width:100%;max-width:100%;min-width:0;' +
    'box-sizing:border-box;padding:0;margin:0;' +
    'white-space:normal;overflow:hidden;max-height:2.6em;' +
    'display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;' +
    `font-size:11px;line-height:1.3;font-weight:600;color:${color}`;
}

// ---------- el campo de cantidad y el teclado en pantalla (tanda 8) ----------
// Desplazar la pagina solo sirve si aparece un teclado en pantalla que tapa el
// campo; en la computadora mueve la pagina sola y se pierde de vista donde estaba.
// Dos reglas juntas:
// - como se toco el icono: el pointerType de ese clic, no el puntero principal del
//   equipo (una notebook tactil informa "fine" aunque la toquen con el dedo). Con
//   el mouse, o con Enter desde el teclado (llega vacio), nunca. Un navegador que
//   no lo informa (undefined) queda solo con la regla siguiente;
// - si de verdad hay teclado: el alto visible (visualViewport, corregido por el
//   zoom) queda al menos 100 px por debajo de innerHeight, y el campo queda fuera
//   de lo visible (si el telefono ya lo acomodo, no se mueve otra vez).
// Se revisa a los 300 ms (el teclado ya abierto) y mientras sube, hasta 1,5 s.
const ALTO_TECLADO_PX = 100;
const ESPERA_TECLADO_MS = 1500;

/** Hay un teclado en pantalla: el alto visible, sin el zoom, se achico */
function hayTeclado() {
  const vv = window.visualViewport;
  if (!vv) return false;
  return vv.height * (vv.scale || 1) <= window.innerHeight - ALTO_TECLADO_PX;
}

/** El elemento queda fuera de lo visible (en coordenadas de la pagina) */
function fueraDeLoVisible(el) {
  const vv = window.visualViewport;
  const r = el.getBoundingClientRect();
  return r.bottom > vv.offsetTop + vv.height || r.top < vv.offsetTop;
}

/** puntero: el pointerType del clic que abrio el campo ('' o undefined si no lo hay) */
function subirSobreTeclado(pop, puntero) {
  if (puntero === 'mouse' || puntero === '') return;
  const llevar = () => pop.scrollIntoView({ behavior: 'smooth', block: 'center' });
  const vv = window.visualViewport;
  if (!vv) {
    // Navegador sin visualViewport: como antes, solo en pantalla angosta (el
    // mismo corte que esAncha de hoja.js)
    if (window.matchMedia?.('(min-width: 768px)')?.matches) return;
    setTimeout(() => { if (pop.isConnected) llevar(); }, 300);
    return;
  }
  let hecho = false, t300 = null, tFin = null;
  const terminar = () => {
    vv.removeEventListener('resize', revisar);
    clearTimeout(t300);
    clearTimeout(tFin);
  };
  function revisar() {
    if (hecho || !pop.isConnected) return;
    if (hayTeclado() && fueraDeLoVisible(pop)) {
      hecho = true;
      terminar();
      llevar();
    }
  }
  vv.addEventListener('resize', revisar);
  t300 = setTimeout(revisar, 300);
  tFin = setTimeout(terminar, ESPERA_TECLADO_MS);
}

function abrirCampoCantidad(btn, sku, puntero) {
  document.querySelectorAll('.popover-cantidad').forEach(p => p.remove());

  const actual = cantidadDe(sku);
  const p = window.productManager?.getProduct(sku);

  const pop = document.createElement('div');
  pop.className = 'popover-cantidad';
  const promo = window.Promos?.promoDe(sku);

  pop.innerHTML = `
    <input type="number" min="0" step="1" value="${actual || ''}" placeholder="0" class="input-cantidad">
    <button type="button" class="btn-ok-cantidad">OK</button>
    <div class="aviso-promo"></div>
    <div class="aviso-otros"></div>
    <div class="aviso-ya-pediste"></div>
    ${p?.bulto ? `<div class="nota-bulto">Bulto: ${p.bulto}</div>` : ''}
  `;

  btn.parentElement.appendChild(pop);

  // El z-index del CSS queda pisado por otras reglas del contenedor
  pop.style.setProperty('z-index', '9000', 'important');

  // El teclado del celular tapa la mitad inferior: traer el campo a la vista,
  // solo si de verdad aparecio un teclado y lo tapa (tanda 8)
  subirSobreTeclado(pop, puntero);

  const input = pop.querySelector('.input-cantidad');

    // Aviso del ahorro: se actualiza mientras escribe, para que vea cuanto
  // le falta llegar al precio promocional
  const avisoPromo = pop.querySelector('.aviso-promo');

    function refrescarAviso() {
    if (!promo || !avisoPromo) return;

    const n = parseInt(input.value, 10) || 0;
    const lista = window.Precios?.precioLista(sku) || 0;
    const fmt = window.Precios.formatearPrecio;
    // La misma cuenta que el carrito (promociones.js): lo que corresponde por cantidad
    const pr = window.Promos.precioSegunCantidad(sku, n);
    const sig = window.Promos.siguienteTramo(sku, n);
    const pct = d => String(d).replace('.', ',');
    const proximo = sig ? `<span class="linea-precio">Desde ${sig.desde} u.: −${pct(sig.desc)} %</span>` : '';

    if (pr) {
      const ahorro = (lista - pr.precio) * n;
      avisoPromo.innerHTML =
        `<b class="precio-promo">${fmt(pr.precio)}</b> c/u${pr.pct ? ` (−${pct(pr.pct)} %)` : ''}` +
        `<span class="linea-ahorro">Ahorrás ${fmt(ahorro)}</span>` + proximo;
      avisoPromo.className = 'aviso-promo activa';
    } else {
      avisoPromo.innerHTML =
        `x${promo.cantidadMinima} u. → <b class="precio-promo">${fmt(promo.precio)}</b> c/u` + proximo;
      avisoPromo.className = 'aviso-promo';
    }
  }

  input.addEventListener('input', refrescarAviso);
  refrescarAviso();

  // Tanda 3a: los otros pedidos del cliente con este articulo, en una linea
  // corta (dos renglones como mucho, con "..."). Este campo mide 165 px y crece
  // hacia arriba dentro de una tarjeta con overflow:hidden, y la regla
  // ".container-img div" de estilos-copia.css le pone display:flex y 15 px de
  // relleno a todo div de la tarjeta: el detalle largo quedaba en columnas
  // angostas y empujaba el campo y el OK fuera de la vista. Por eso aca van
  // display, relleno y margen propios. El detalle completo (grupos, notas y
  // total) esta en el menu del carrito. Con textContent: el numero viene del
  // servidor
  const avisoOtros = pop.querySelector('.aviso-otros');
  const resumenOtros = textoResumenOtros(sku);
  if (resumenOtros) {
    avisoOtros.textContent = resumenOtros;
    avisoOtros.title = resumenOtros;
    avisoOtros.style.cssText = estiloAvisoTarjeta(COLOR_OTROS);
  } else {
    avisoOtros.style.display = 'none';
  }

  // Tanda 6: el cliente ya pidio este articulo en las ultimas 72 horas (solo lo
  // que cargo el mismo y cuando: js/mis-pedidos-cliente.js). Mismo lugar y mismo
  // estilo propio que el aviso de arriba, por la misma regla '.container-img div'
  const avisoYa = pop.querySelector('.aviso-ya-pediste');
  const textoYa = window.MisPedidosCliente?.textoYaPediste?.(sku) || '';
  if (textoYa) {
    avisoYa.textContent = textoYa;
    avisoYa.title = window.MisPedidosCliente.textoYaPediste(sku, { conNumero: true }) || textoYa;
    avisoYa.style.cssText = estiloAvisoTarjeta(window.MisPedidosCliente.COLOR);
  } else {
    avisoYa.style.display = 'none';
  }

  input.focus();
  input.select();

  const confirmar = () => {
    const n = parseInt(input.value, 10);
    if (!n || n <= 0) { quitar(sku); } else { agregar(sku, n); }
    refrescarIcono(btn, sku);
    pop.remove();
    // Listo para el proximo articulo: OK y Enter pasan por aca, dentro de la
    // accion del usuario (en el celular el teclado sigue abierto)
    volverAlBuscador();
  };

  pop.querySelector('.btn-ok-cantidad').addEventListener('click', confirmar);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') confirmar();
    if (e.key === 'Escape') pop.remove();
  });

  setTimeout(() => {
    document.addEventListener('click', function cerrar(ev) {
      if (!pop.contains(ev.target) && !btn.contains(ev.target)) {
        pop.remove();
        document.removeEventListener('click', cerrar);
      }
    });
  }, 500);
}

// ---------- boton flotante ----------

const SVG_CARRITO_GRANDE = `<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
  <path d="M7 18c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zM1 2v2h2l3.6 7.59-1.35 2.45c-.16.28-.25.61-.25.96 0 1.1.9 2 2 2h12v-2H7.42c-.14 0-.25-.11-.25-.25l.03-.12.9-1.63h7.45c.75 0 1.41-.41 1.75-1.03l3.58-6.49c.08-.14.12-.31.12-.48 0-.55-.45-1-1-1H5.21l-.94-2H1zm16 16c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/>
</svg>`;

/** Aviso breve del boton apagado: sin sistema de pedidos, pero nada se perdio */
function avisarPedidoGuardado() {
  document.querySelectorAll('.aviso-fab-sin-servicio').forEach(a => a.remove());
  const av = document.createElement('div');
  av.className = 'aviso-fab-sin-servicio';
  av.setAttribute('role', 'status');
  av.textContent = 'El sistema de pedidos no está disponible en este momento. ' +
    'Tus artículos están guardados: vas a poder confirmar el pedido cuando vuelva.';
  // Mismo estilo que los demas avisos flotantes, arriba del boton y de la franja roja
  av.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);' +
    'bottom:130px;background:#333;color:#fff;padding:12px 18px;' +
    'border-radius:8px;font-size:13px;z-index:99999;text-align:center;' +
    'max-width:90vw;box-shadow:0 4px 14px rgba(0,0,0,.3)';
  document.body.appendChild(av);
  setTimeout(() => av.remove(), 4000);
}

export function crearBotonFlotante() {

    // El rol puede no estar listo todavia: reintentar antes de descartar,
  // porque esta funcion tambien reemplaza los botones viejos
  if (!carritoHabilitado()) {
    const rolListo = sessionStorage.getItem('authRol')
        || window.menuFuncionalidades?.usuarioActual?.rol;
    if (!rolListo && (crearBotonFlotante._intentos || 0) < 5) {
      crearBotonFlotante._intentos = (crearBotonFlotante._intentos || 0) + 1;
      setTimeout(crearBotonFlotante, 800);
    }
    return;
  }

  if (document.getElementById('fab-carrito')) return;

  // Reutilizar el primer boton inferior, que quedo sin uso
  const cont = document.querySelector('.btn-inferiores');
  const existente = cont?.querySelector('a');

    // El segundo boton inferior no se usa: sacarlo libera espacio
  const segundo = cont?.querySelectorAll('a')[1];
  if (segundo) segundo.remove();

  let btn;
  if (existente) {
    btn = existente;
    btn.removeAttribute('href');
  } else {
    btn = document.createElement('button');
    document.body.appendChild(btn);
  }

  btn.id = 'fab-carrito';
  btn.className = 'fab-carrito';
  btn.title = 'Ver pedido';

  btn.addEventListener('click', (e) => {
    e.preventDefault();
    // Sin token el pedido no se puede abrir ni confirmar, pero no se perdio:
    // un aviso breve en lugar del panel
    if (btn.classList.contains('fab-sin-servicio')) {
      avisarPedidoGuardado();
      return;
    }
    document.dispatchEvent(new CustomEvent('carrito:abrir'));
  });

  refrescarBotonFlotante();
  setTimeout(refrescarBotonFlotante, 1500);
}

export function refrescarBotonFlotante() {
  const btn = document.getElementById('fab-carrito');
  if (!btn) return;

  const motivo = motivoSinCarrito();
  const n = cantidadItems();
  // Las observaciones se marcan aunque no haya articulos (pedido solo de observaciones)
  const nObs = (getAjustePedido().observaciones || []).length;

  // Sin token, con algo cargado y con cliente: el boton queda a la vista,
  // apagado. Si desapareciera, el vendedor creeria que perdio el pedido
  const conCliente = getRol() === 'cliente_estandar' || !!window.Precios?.getClienteVista();
  const sinServicio = motivo === 'sin_token' && conCliente && (n > 0 || nObs > 0);

  // En los demas casos (sin cliente, carrito no habilitado, o sin token y
  // nada cargado) se oculta, como siempre
  if (motivo && !sinServicio) {
    // Oculto con algo cargado: el vendedor puede creer que el carrito esta
    // vacio. Se registra el motivo (una vez por sesion) para encontrar la causa.
    // Sin cliente es el caso normal (por ejemplo, despues de confirmar)
    if (btn.style.display !== 'none' && motivo !== 'sin_cliente' && n > 0) {
      const detalle = `${motivo} · rol ${getRol() || '-'} · ${sessionStorage.getItem('authMotivo') || '-'}`;
      console.warn('[Carrito] Boton flotante oculto con articulos cargados:', detalle);
      window.RegistroFallos?.registrarFallo('boton_carrito_oculto', detalle);
    }
    btn.style.display = 'none';
    return;
  }
  btn.style.display = '';

  btn.innerHTML = SVG_CARRITO_GRANDE + (n ? `<span class="fab-badge">${n}</span>` : '') +
    (nObs ? '<span class="fab-obs" title="Con observaciones">OBS</span>' : '');
  btn.classList.toggle('vacio', n === 0 && nObs === 0);
  btn.classList.toggle('fab-sin-servicio', sinServicio);
  btn.title = sinServicio
    ? 'Sistema de pedidos no disponible: tus artículos están guardados'
    : 'Ver pedido';
  if (sinServicio) {
    // Para saber cuanto pasa (una vez por sesion)
    window.RegistroFallos?.registrarFallo('boton_carrito_sin_servicio',
      `${n} articulos · ${sessionStorage.getItem('authMotivo') || '-'}`);
  }
}

// Mantener el contador al dia
document.addEventListener('carrito:cambio', refrescarBotonFlotante);
document.addEventListener('DOMContentLoaded', crearBotonFlotante);
if (document.readyState !== 'loading') crearBotonFlotante();

/**
 * Al volver a la pestaña o al restaurarse desde la cache del navegador, la
 * sesion o el cliente pudieron cambiar sin que nadie avisara: se vuelve a
 * dibujar el boton, y se crea si todavia no estaba (por ejemplo, si al
 * cargar el rol tardo mas que los reintentos de crearBotonFlotante)
 */
function asegurarBotonFlotante() {
  if (document.getElementById('fab-carrito')) refrescarBotonFlotante();
  else crearBotonFlotante();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) asegurarBotonFlotante(); });
window.addEventListener('pageshow', asegurarBotonFlotante);

/**
 * Mueve una linea a la posicion de otra. El orden define el semaforo
 * acumulado, asi que reordenar es decidir que entra en el cupo.
 */
export function reordenar(skuMovido, skuDestino, cliente) {
  const lineas = leer(cliente).sort((a, b) => a.orden - b.orden);
  const desde = lineas.findIndex(l => l.sku === skuMovido);
  const hasta = lineas.findIndex(l => l.sku === skuDestino);
  if (desde < 0 || hasta < 0) return;

  const [m] = lineas.splice(desde, 1);
  lineas.splice(hasta, 0, m);
  lineas.forEach((l, i) => { l.orden = i; });

  guardar(lineas, cliente);
  return lineas;
}

// Un solo manejador para todos los iconos: sobrevive a que las tarjetas
// se recreen, cosa que pasa en varias rutas de render
document.addEventListener('click', (e) => {
  const btn = e.target.closest('.btn-carrito');
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();
  // Con que se toco (mouse, dedo, lapiz): decide si hace falta subir el campo
  abrirCampoCantidad(btn, btn.dataset.sku, e.pointerType);
});


// Mantener los iconos del catalogo al dia cuando el carrito cambia
// desde otro lado, por ejemplo el panel
document.addEventListener('carrito:cambio', () => {
  document.querySelectorAll('.btn-carrito').forEach(btn => {
    if (btn.dataset.sku) refrescarIcono(btn, btn.dataset.sku);
  });
  // La cinta de promocion muestra el precio con la cantidad cargada (precios.js)
  if (window.Precios?.pintarCinta) {
    document.querySelectorAll('.price-tag[data-sku]').forEach(tag => {
      window.Precios.pintarCinta(tag.parentElement, tag.dataset.sku);
    });
  }
});

// ---------- promocion otorgada por el vendedor ----------

/**
 * El vendedor otorga un escalon de la promocion aunque la cantidad no lo
 * alcance: un tramo (desde = su cantidad) o el precio especial por debajo del
 * minimo (desde = CANTIDAD_MINIMA). null o vacio: "Por cantidad". Un escalon
 * que no existe o que la cantidad ya alcanza no se guarda (es el automatico).
 * Se guarda en la linea (promoOtorgado), asi sobrevive a una recarga; la linea
 * sigue siendo mecanismo 'promocion'. Los ajustes de linea no se tocan
 */
export function otorgarPromo(sku, desde, cliente) {
  if (getPendiente(cliente)) {
    avisarBloqueado(cliente);
    return null;
  }
  const codigo = String(sku).trim().toUpperCase();
  const lineas = leer(cliente);
  const l = lineas.find(x => x.sku === codigo);
  if (!l) return null;

  const d = Number(desde) || 0;
  if (d && l.cantidad < d && window.Promos?.precioDeEscalon(codigo, d)) l.promoOtorgado = d;
  else delete l.promoOtorgado;

  guardar(lineas, cliente);
  return l;
}

/**
 * Despues de actualizar las promociones (promociones.js): borra los tramos
 * otorgados que ya no existen, en el carrito en vista. Solo ese: el grupo de
 * la promocion es el del cliente en vista, asi que en otro carrito no se puede
 * saber. En los demas, detalle() igual ignora un escalon que no existe.
 * Devuelve cuantos borro.
 */
export function limpiarOtorgadosInvalidos(cliente) {
  if (getPendiente(cliente)) return 0;
  const lineas = leer(cliente);
  let n = 0;
  lineas.forEach(l => {
    if (l.promoOtorgado && !window.Promos?.precioDeEscalon(l.sku, l.promoOtorgado)) {
      delete l.promoOtorgado;
      n++;
    }
  });
  if (n) guardar(lineas, cliente);
  return n;
}

// ---------- ajustes de precio (solo vendedor) ----------

/**
 * Guarda el ajuste de una linea. El precio se sigue derivando: aca solo
 * se registra COMO debe calcularse.
 *
 * @param {string} sku
 * @param {object} ajuste  { mecanismo, lista, precioLibre, descuento, motivo, obsLibre }
 *   mecanismo: 'lista_cliente' | 'otra_lista' | 'precio_libre'
 */
export function ajustarLinea(sku, ajuste, cliente) {
  const codigo = String(sku).trim().toUpperCase();
  const lineas = leer(cliente);
  const l = lineas.find(x => x.sku === codigo);
  if (!l) return null;

  l.mecanismo = ajuste.mecanismo || 'lista_cliente';
  l.listaForzada = ajuste.mecanismo === 'otra_lista' ? ajuste.lista : null;
  l.precioLibre = ajuste.mecanismo === 'precio_libre' ? Number(ajuste.precioLibre) || null : null;
  l.descuento = Number(ajuste.descuento) || 0;
  l.motivo = ajuste.motivo || '';
  l.obsLibre = ajuste.obsLibre || '';

  guardar(lineas, cliente);
  return l;
}

/**
 * Precio de una linea segun su mecanismo, ANTES del descuento de linea.
 * Devuelve tambien el precio que le hubiera correspondido al cliente,
 * que es la referencia contra la que se mide el descuento efectivo.
 */
function preciosDeLinea(l) {
  const base = window.Precios?.precioLista(l.sku) ?? l.precioResp ?? null;

  if (l.mecanismo === 'precio_libre' && l.precioLibre) {
    return { base, aplicado: l.precioLibre };
  }

  if (l.mecanismo === 'otra_lista' && l.listaForzada) {
    const p = window.productManager?.getProduct(l.sku);
    const otro = p?.precios?.[l.listaForzada];
    return { base, aplicado: otro ?? base };
  }

  return { base, aplicado: base };
}

/**
 * Precio final de una linea sin promocion, o de un articulo de la 117: el
 * mecanismo (lista del cliente, otra lista o precio especial) y despues el
 * descuento. descuentoExtra solo lo usa la 117 (-7% y ademas -5% en cascada).
 * Devuelve tambien el precio de partida (precioAplicado: el de la lista
 * elegida o el precio especial, antes del descuento)
 */
export function precioAjustado(l) {
  const { base, aplicado } = preciosDeLinea(l);
  if (aplicado === null) return { precioBase: null, precioAplicado: null, precio: null, descEfectivo: 0 };

  const factor = (1 - (Number(l.descuento) || 0) / 100) * (1 - (Number(l.descuentoExtra) || 0) / 100);
  // Dos decimales: el sistema de facturacion calcula el unitario
  // con descuento y despues multiplica
  const precio = Math.round(aplicado * factor * 100) / 100;

  // Cuanto representa el precio final respecto del que le hubiera
  // correspondido al cliente por su lista: es el numero que se controla
  const descEfectivo = base ? (1 - precio / base) * 100 : 0;
  return { precioBase: base, precioAplicado: aplicado, precio, descEfectivo: Math.round(descEfectivo * 10) / 10 };
}

// Segundo descuento sobre el total: solo se ofrece junto con el -7%, y se
// aplica en cascada sobre el resultado del primero (-7% y -5% = -11,65%)
const DESC_CON_EXTRA = 7;
const DESC_EXTRA = 5;

// ---------- ajuste del pedido ----------

export function getAjustePedido(cliente) {
  try {
    const raw = localStorage.getItem(claveCarrito(cliente) + '::ajuste');
    // Un ajuste guardado antes de existir el segundo descuento no lo trae: 0
    // Un ajuste guardado antes de existir las observaciones no las trae: []
    return raw ? { descuentoExtra: 0, observaciones: [], ...JSON.parse(raw) }
               : { descuento: 0, descuentoExtra: 0, motivo: '', obsLibre: '', observaciones: [] };
  } catch (e) {
    return { descuento: 0, descuentoExtra: 0, motivo: '', obsLibre: '', observaciones: [] };
  }
}

export function setAjustePedido(ajuste, cliente) {

  if (getPendiente(cliente)) {
    avisarBloqueado(cliente);
    return;
  }

  // Tanda 15: cuantas observaciones habia, para saber si se fue la ultima
  const obsAntes = (getAjustePedido(cliente).observaciones || []).length;

  // El segundo descuento solo vale con el -7%: con cualquier otro valor se
  // borra, asi que al volver al -7% la casilla aparece desmarcada
  const descuento = Number(ajuste.descuento) || 0;
  const descuentoExtra = descuento === DESC_CON_EXTRA && Number(ajuste.descuentoExtra) === DESC_EXTRA
    ? DESC_EXTRA : 0;

  localStorage.setItem(claveCarrito(cliente) + '::ajuste', JSON.stringify({
    descuento,
    descuentoExtra,
    motivo: ajuste.motivo || '',
    obsLibre: ajuste.obsLibre || '',
    // Observaciones del pedido (js/observaciones.js): se borran con vaciar()
    observaciones: Array.isArray(ajuste.observaciones) ? ajuste.observaciones : []
  }));
  marcarModificado(cliente);
  document.dispatchEvent(new CustomEvent('carrito:cambio', {
    detail: { cliente: cliente || getClienteDestino() }
  }));
  // Tanda 15: se fue la ultima observacion de un carrito sin nada mas: suelta su origen
  if (obsAntes && !(Array.isArray(ajuste.observaciones) && ajuste.observaciones.length)) {
    avisarOrigenSoltado(soltarOrigenSiVacio(cliente), cliente);
  }
}

/**
 * Totales con la cascada: primero los descuentos de linea, despues el
 * descuento sobre el total y, si hay, el segundo descuento sobre ese
 * resultado. -5% y -10% dan 14,5%, no 15%; -7% y -5% dan 11,65%.
 */
export function totales(cliente) {
  const lineas = detalle(cliente);
  const aj = getAjustePedido(cliente);
  const d1 = Number(aj.descuento) || 0;
  // Mismo criterio que setAjustePedido: el segundo solo junto con el -7%
  const d2 = d1 === DESC_CON_EXTRA && Number(aj.descuentoExtra) === DESC_EXTRA ? DESC_EXTRA : 0;

  const bruto = Math.round(lineas.reduce((a, l) => a + (l.subtotal || 0), 0) * 100) / 100;

  // Las lineas en promocion no admiten descuento: los porcentajes se aplican
  // solo sobre el resto del pedido
  const enPromo = Math.round(lineas.filter(l => l.enPromo)
    .reduce((a, l) => a + (l.subtotal || 0), 0) * 100) / 100;
  const descontable = bruto - enPromo;

  const factor = (1 - d1 / 100) * (1 - d2 / 100);
  const neto = Math.round((enPromo + descontable * factor) * 100) / 100;

  // Referencia: lo que hubiera costado a lista del cliente, sin ajustes
  const aLista = Math.round(lineas.reduce((a, l) => a + ((l.precioBase || 0) * l.cantidad), 0) * 100) / 100;
  const descGlobal = aLista ? Math.round((1 - neto / aLista) * 1000) / 10 : 0;

  return {
    bruto, neto, aLista, descGlobal, enPromo,
    descuentoTotal: d1,
    descuentoExtra: d2,
    // Los dos juntos, para mostrar: 7 y 5 dan 11,65
    descuentoCombinado: Math.round((1 - factor) * 10000) / 100
  };
}

/**
 * Fuerza que todos los productos del carrito esten en memoria con la lista
 * del cliente actual, y devuelve el detalle con precios verificados.
 *
 * CRITICO: sin esto, un producto que salio de memoria usaria su precio de
 * respaldo, que puede haberse calculado con la lista de otro cliente.
 */
export async function detalleVerificado(cliente) {
  const lineas = leer(cliente);
  if (!lineas.length) return { ok: true, lineas: [] };

  const listaActual = window.Precios?.getClienteVista()?.lista
    || JSON.parse(localStorage.getItem('clientData') || '{}').priceList
    || null;

  // Traer a memoria los que falten, con la lista del cliente actual
  const faltantes = lineas
    .map(l => l.sku)
    .filter(sku => !window.productManager?.getProduct(sku));

  if (faltantes.length && window.productManagerInstance?.loadSpecificProducts) {
    try {
      await window.productManagerInstance.loadSpecificProducts(faltantes);
    } catch (e) {
      console.warn('[Carrito] No se pudieron cargar todos los productos:', e);
    }
  }

  // Verificar uno por uno: ninguno puede quedar sin precio confirmado
  const sinPrecio = [];
  const conListaVieja = [];

  lineas.forEach(l => {
    const p = window.productManager?.getProduct(l.sku);
    if (!p) { sinPrecio.push(l.sku); return; }
    if (l.listaResp && listaActual && l.listaResp !== listaActual) {
      conListaVieja.push(l.sku);
    }
  });

  if (sinPrecio.length) {
    // Los que ya no estan en productos.json (dados de baja o con otro codigo)
    // no se arreglan reintentando: hay que quitarlos del pedido. Si el
    // catalogo no se puede leer, no se afirma nada y quedan como sin precio
    let fueraDeCatalogo = [];
    try {
      const catalogo = await leerProductos();
      fueraDeCatalogo = sinPrecio.filter(sku =>
        !catalogo[sku] && !catalogo[String(sku).toUpperCase()]);
    } catch (e) {
      console.warn('[Carrito] No se pudo revisar el catálogo:', e);
    }
    return { ok: false, error: 'sin_precio', skus: sinPrecio, fueraDeCatalogo };
  }

  return {
    ok: true,
    lineas: detalle(cliente),
    lista: listaActual,
    advertencias: conListaVieja
  };
}

let intentosReconexion = 0;

// Mientras se espera el token del personal, la franja no aparece antes de
// este tiempo desde que abrio la pagina
const ESPERA_FRANJA_MS = 5000;

// Aviso permanente cuando el sistema de pedidos no responde, con opcion
// de reintentar sin tener que salir y volver a entrar
function avisarSinServicio() {
  const franja = document.getElementById('franja-sin-servicio');

  if (sessionStorage.getItem('authDegradado') !== '1') {
    franja?.remove();
    return;
  }
  if (franja) return;

  // El token del personal se esta pidiendo: no alarmar en los primeros 5
  // segundos. Si para entonces no llego, la franja aparece como siempre
  const faltan = ESPERA_FRANJA_MS - performance.now();
  if (sessionStorage.getItem('authMotivo') === 'token_pendiente' && faltan > 0) {
    setTimeout(avisarSinServicio, faltan);
    return;
  }

  const f = document.createElement('div');
  f.id = 'franja-sin-servicio';
  f.style.cssText = 'position:fixed;left:0;right:0;bottom:0;background:#dc2626;' +
      'color:#fff;padding:8px 14px;font-size:12px;text-align:center;z-index:9998;' +
      'display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap;';
  f.innerHTML = `
    <span id="franja-texto">Sistema de pedidos e impresión no disponible — solo consulta de precios</span>
    <button id="franja-reintentar" style="background:#fff;color:#dc2626;border:none;
      border-radius:5px;padding:4px 12px;font-size:12px;font-weight:600;cursor:pointer;">
      Reintentar
    </button>`;
  document.body.appendChild(f);

  f.querySelector('#franja-reintentar').addEventListener('click', reintentarConexion);
}

async function reintentarConexion() {
  const btn = document.getElementById('franja-reintentar');
  const txt = document.getElementById('franja-texto');
  if (!btn) return;

  btn.disabled = true;
  btn.textContent = 'Conectando...';

  // Si llega, el evento auth:token-listo saca la franja y habilita el carrito
  if (await pedirToken()) return;

  intentosReconexion++;
  btn.disabled = false;
  btn.textContent = 'Reintentar';

  if (intentosReconexion >= 2) {
    txt.textContent = 'El sistema sigue sin responder. Esperá unos minutos y volvé a intentar.';
  } else {
    txt.textContent = 'No se pudo conectar. Probá de nuevo.';
  }
}

// Token recuperado (al entrar o con Reintentar): habilitar el carrito
document.addEventListener('auth:token-listo', () => {
  intentosReconexion = 0;
  document.getElementById('franja-sin-servicio')?.remove();
  window.Precios?.repintarTodos();
  // Un cliente con el carrito habilitado no tenia el boton: se crea con su
  // token (si ya existe, o si no corresponde, no hace nada)
  crearBotonFlotante();
  refrescarBotonFlotante();
});

setTimeout(avisarSinServicio, 2000);

// El personal entra sin esperar el token: pedirlo ya, en segundo plano.
// Tambien cubre una sesion que quedo degradada en un login anterior
if (sessionStorage.getItem('authDegradado') === '1') pedirToken();

// ---------- carrito de clientes, cuenta por cuenta ----------
// Los clientes entran sin token (esClienteSinToken, loginManager.js). Si su
// cuenta esta en la fila clientes_carrito de la config del servidor, piden el
// token y, cuando llega, ven el carrito (carritoHabilitado). Se pregunta una
// vez por sesion: la respuesta queda en sessionStorage, carritoCliente 'si' o
// 'no' (el login la borra). Sin la fila, con un error o con un servidor
// viejo: 'no', y todo queda como antes. No se marca authDegradado: si el
// login falla no aparece la franja de reconexion y el cliente ve lo de siempre
const ESPERA_ROL_MS = 15000;
const CORTE_CARRITO_CLIENTE_MS = 10000;

// El rol del cliente sale del menu de funcionalidades, que aparece un rato despues de cargar
async function esperarRol() {
  const desde = Date.now();
  while (!getRol() && Date.now() - desde < ESPERA_ROL_MS) await new Promise(r => setTimeout(r, 300));
  return getRol();
}

async function habilitarCarritoCliente() {
  if (!SOLO_VENDEDORES || sessionStorage.getItem('carritoCliente') !== null) return;
  if (await esperarRol() !== 'cliente_estandar') return;
  if (sessionStorage.getItem('carritoCliente') !== null) return;
  let cuenta = '';
  try { cuenta = String(JSON.parse(localStorage.getItem('clientData') || '{}').account || '').trim(); } catch (e) {}
  if (!cuenta) return;

  // La direccion del servidor, como la deja api.js en la pagina (window.Api)
  const url = window.Api?.URL;
  if (!url) { sessionStorage.setItem('carritoCliente', 'no'); return; }
  let habilitado = false;
  const control = new AbortController();
  const corte = setTimeout(() => control.abort(), CORTE_CARRITO_CLIENTE_MS);
  try {
    const r = await fetch(url + '?accion=carrito_cliente&cuenta=' + encodeURIComponent(cuenta),
      { cache: 'no-store', signal: control.signal });
    const d = await r.json();
    habilitado = d?.ok === true && d.habilitado === true;
  } catch (e) {
    console.info('[Carrito] No se pudo saber si la cuenta tiene el carrito habilitado:', e?.message || e);
  } finally {
    clearTimeout(corte);
  }
  sessionStorage.setItem('carritoCliente', habilitado ? 'si' : 'no');
  if (!habilitado) return;

  // Con el token, auth:token-listo muestra el carrito y las promociones
  if (await pedirToken()) return;
  // Sin token el cliente sigue como antes, sin carrito. Queda registrado (sin
  // la clave; la cuenta en el detalle) para enterarse de quien no pudo entrar
  window.RegistroFallos?.registrarFallo('carrito_cliente_sin_token', 'cuenta ' + cuenta + ' · ' +
    (sessionStorage.getItem('authMotivo') || 'sin motivo'), 'sin clave · (cliente_estandar)');
  sessionStorage.removeItem('authMotivo');
}

habilitarCarritoCliente();

// ---------- revision de pedidos ----------

/**
 * Pedido del cliente que se esta revisando en este carrito, si lo hay.
 * Al confirmar, la revision queda vinculada a ese pedido.
 */
export function getOrigen(cliente) {
  return localStorage.getItem(claveCarrito(cliente) + '::origen') || '';
}

/**
 * id: el pedido del cliente, o desde la tanda 3b-1 la lista 'a,b' de los que se
 * revisan juntos. detalle (3b-1, solo con varios): lo que queda por decidir
 * (ver getOrigenDetalle). Sin detalle, la clave se borra: no queda un resto
 * de otra revision
 */
export function setOrigen(id, skus, cliente, detalle) {
  const k = claveCarrito(cliente) + '::origen';
  if (id) {
    localStorage.setItem(k, id);
    localStorage.setItem(k + 'Skus', JSON.stringify(skus || []));
    if (detalle) localStorage.setItem(k + 'Detalle', JSON.stringify(detalle));
    else localStorage.removeItem(k + 'Detalle');
  } else {
    localStorage.removeItem(k);
    localStorage.removeItem(k + 'Skus');
    localStorage.removeItem(k + 'Detalle');
    localStorage.removeItem(claveCarrito(cliente) + '::otrosPedidos');
  }
}

/** Articulos que traia el pedido del cliente que se esta revisando. */
export function getOrigenSkus(cliente) {
  try {
    return JSON.parse(localStorage.getItem(claveCarrito(cliente) + '::origenSkus') || '[]');
  } catch (e) {
    return [];
  }
}

/**
 * El vendedor ya tenia este articulo cargado: queda la cantidad del cliente
 * y se recuerda la anterior, para mostrarle la diferencia.
 */
export function marcarPrevia(sku, cantidadPrevia, cliente) {
  const codigo = String(sku).trim().toUpperCase();
  const lineas = leer(cliente);
  const l = lineas.find(x => x.sku === codigo);
  if (!l) return;
  l.cantVendedor = cantidadPrevia;
  guardar(lineas, cliente);
}

// ---------- revision unificada: lo que queda por decidir (tanda 3b-1) ----------
// Al abrir juntos varios pedidos del cliente (revision.js), un articulo que esta
// en dos o mas NO entra al carrito: el vendedor elige la cantidad (2 y 2 puede
// ser 2 o 4) y nunca se suma en silencio. La clave ::origenDetalle:
// { origen: 'a,b', pedidos: [{ id, numero, fecha }],
//   skus: { SKU: { nombre, pedidos: [{ id, numero, fecha, cantidad }], decidida, previa } } }
// decidida: null (falta elegir), la cantidad elegida, o 0 ("No llevar").
// previa: lo que el vendedor ya tenia cargado de ese articulo ("vos tenias")

/** Los ids de una lista 'a,b': recortados, sin vacios ni repetidos (como origenesDe del servidor) */
function idsDeOrigen(v) {
  const ids = [];
  String(v || '').split(',').forEach(x => { const id = x.trim(); if (id && ids.indexOf(id) < 0) ids.push(id); });
  return ids;
}

const mismosIds = (a, b) => {
  const x = idsDeOrigen(a).sort(), y = idsDeOrigen(b).sort();
  return x.length === y.length && x.every((id, i) => id === y[i]);
};

/** El detalle de la revision abierta. null si no hay, si no se puede leer o si es de otros pedidos */
export function getOrigenDetalle(cliente) {
  const origen = getOrigen(cliente);
  if (!origen) return null;
  try {
    const d = JSON.parse(localStorage.getItem(claveCarrito(cliente) + '::origenDetalle') || 'null');
    if (!d || typeof d !== 'object' || !d.skus || typeof d.skus !== 'object' || Array.isArray(d.skus)) return null;
    return mismosIds(d.origen, origen) ? d : null;
  } catch (e) {
    return null;
  }
}

function guardarDetalle(d, cliente) {
  localStorage.setItem(claveCarrito(cliente) + '::origenDetalle', JSON.stringify(d));
  marcarModificado(cliente);
  document.dispatchEvent(new CustomEvent('carrito:cambio', {
    detail: { cliente: cliente || getClienteDestino(), lineas: leer(cliente) }
  }));
}

const sinElegir = s => !(typeof s.decidida === 'number' && s.decidida >= 0);

/** Los articulos pedidos mas de una vez, en su orden, con su estado: [{ sku, nombre, pedidos, decidida, previa }] */
export function porDecidir(cliente) {
  const d = getOrigenDetalle(cliente);
  if (!d) return [];
  return Object.keys(d.skus).map(sku => ({ sku, ...d.skus[sku],
    decidida: sinElegir(d.skus[sku]) ? null : d.skus[sku].decidida }));
}

/**
 * Lo que impide confirmar: { perdido, faltan }. perdido: la revision abre
 * varios pedidos y su detalle falta o es de otros (D3): las lineas por decidir
 * solo viven ahi, asi que no se ignora, se bloquea. faltan: cuantos quedan sin elegir
 */
export function faltanDecidir(cliente) {
  if (idsDeOrigen(getOrigen(cliente)).length < 2) return { perdido: false, faltan: 0 };
  const d = getOrigenDetalle(cliente);
  if (!d) return { perdido: true, faltan: 0 };
  return { perdido: false, faltan: Object.keys(d.skus).filter(k => sinElegir(d.skus[k])).length };
}

/**
 * Una cantidad puesta por cualquier camino (el campo del catalogo, el del
 * carrito, habituales, promociones o los botones del bloque) sobre un articulo
 * del detalle cuenta como decision: queda esa cantidad (0: "No llevar")
 */
function anotarDecision(codigo, cantidad, cliente) {
  const d = getOrigenDetalle(cliente);
  const s = d?.skus[codigo];
  if (!s) return;
  if (s.decidida === cantidad) return;
  s.decidida = cantidad;
  guardarDetalle(d, cliente);
  // Lo que el vendedor tenia antes de abrir los pedidos: se recuerda en la linea
  if (cantidad > 0 && s.previa && s.previa !== cantidad && !leer(cliente).find(l => l.sku === codigo)?.cantVendedor) {
    marcarPrevia(codigo, s.previa, cliente);
  }
}

/**
 * Elegir la cantidad de un articulo pedido mas de una vez. n > 0: entra al
 * carrito con esa cantidad; 0: "No llevar" (sale del carrito si estaba).
 * false si no se pudo (no es de la revision abierta, o hay un pedido esperando)
 */
export function decidir(sku, n, cliente) {
  const codigo = String(sku).trim().toUpperCase();
  const d = getOrigenDetalle(cliente);
  if (!d?.skus[codigo]) return false;
  if (getPendiente(cliente)) { avisarBloqueado(cliente); return false; }
  const cant = Number(n);
  if (!Number.isInteger(cant) || cant < 0) return false;
  if (cant > 0) return agregar(codigo, cant, cliente) !== null;
  if (leer(cliente).some(l => l.sku === codigo) && !sacarLinea(codigo, cliente)) return false;
  anotarDecision(codigo, 0, cliente);
  return true;
}

/** "cambiar" y "Deshacer": el articulo vuelve a quedar por decidir y sale del carrito */
export function deshacer(sku, cliente) {
  const codigo = String(sku).trim().toUpperCase();
  const d = getOrigenDetalle(cliente);
  if (!d?.skus[codigo]) return false;
  if (getPendiente(cliente)) { avisarBloqueado(cliente); return false; }
  if (leer(cliente).some(l => l.sku === codigo) && !sacarLinea(codigo, cliente)) return false;
  const d2 = getOrigenDetalle(cliente);
  d2.skus[codigo].decidida = null;
  guardarDetalle(d2, cliente);
  return true;
}

/** Las cantidades que se ofrecen: cada una distinta, en orden, y la suma de todas */
export function cantidadesPosibles(s) {
  const cants = [];
  (s.pedidos || []).forEach(p => { const c = Number(p.cantidad) || 0; if (c > 0 && cants.indexOf(c) < 0) cants.push(c); });
  const suma = (s.pedidos || []).reduce((a, p) => a + (Number(p.cantidad) || 0), 0);
  return { distintas: cants, suma: cants.indexOf(suma) < 0 && suma > 0 ? suma : null };
}

/**
 * Cuanta plata es lo que falta elegir: { faltan, min, max, sinPrecio: [sku] }.
 * Por articulo, el minimo y el maximo entre sus cantidades posibles (las
 * distintas y la suma), valuadas como los subtotales de linea (sin el
 * descuento sobre el total). "No llevar" y "Otra" no cuentan: con "No llevar"
 * el minimo seria siempre cero y no serviria
 */
export function rangoPorDecidir(cliente) {
  let min = 0, max = 0, faltan = 0;
  const sinPrecio = [];
  porDecidir(cliente).filter(s => s.decidida === null).forEach(s => {
    faltan++;
    const { distintas, suma } = cantidadesPosibles(s);
    const valores = distintas.concat(suma ? [suma] : [])
      .map(cantidad => resolverLinea({ sku: s.sku, cantidad }).subtotal);
    if (!valores.length || valores.some(v => v === null || v === undefined)) { sinPrecio.push(s.sku); return; }
    min += Math.min(...valores);
    max += Math.max(...valores);
  });
  return { faltan, min: Math.round(min * 100) / 100, max: Math.round(max * 100) / 100, sinPrecio };
}

// ---------- otros pedidos del cliente (tanda 3a) ----------
// Al abrir un pedido del cliente, revision.js guarda los articulos que ese
// cliente ya tiene en otros pedidos (pedido_detalle con avisos, servidor 2d):
// sin revisar, ya confirmados (revisiones y pedidos que cargo la casa) e
// impresos. Solo informa: nada de esto cambia una cantidad ni viaja en el pedido.
// Una entrada por pedido y articulo: { tipo, numero, fecha, cantidad,
// origenes (revisiones), impreso (pedidos de la casa) }. tipo: pendiente,
// revisada, impresa (revision ya impresa) o casa

const escOtros = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// El mismo naranja para las cuatro situaciones
const COLOR_OTROS = '#c2410c';

export function setOtrosPedidos(id, skus, cliente) {
  const k = claveCarrito(cliente) + '::otrosPedidos';
  if (id && skus && Object.keys(skus).length) localStorage.setItem(k, JSON.stringify({ origen: id, skus }));
  else localStorage.removeItem(k);
}

/**
 * Las entradas de un articulo. Vacio si no hay, si lo guardado es de otro
 * pedido del cliente (un resto de otra revision) o para un cliente
 */
export function getOtrosPedidos(sku, cliente) {
  if (getRol() === 'cliente_estandar') return [];
  const origen = getOrigen(cliente);
  if (!origen) return [];
  try {
    const d = JSON.parse(localStorage.getItem(claveCarrito(cliente) + '::otrosPedidos') || 'null');
    if (!d || d.origen !== origen || !d.skus) return [];
    const lista = d.skus[String(sku).trim().toUpperCase()];
    return Array.isArray(lista) ? lista : [];
  } catch (e) {
    return [];
  }
}

// Grupo de cada entrada: de lo que el vendedor resuelve solo a lo que necesita
// a la oficina. 0 sin revisar, 1 ya confirmados, 2 ya impresos
function grupoOtro(e) {
  if (e.tipo === 'pendiente') return 0;
  if (e.tipo === 'impresa' || (e.tipo === 'casa' && e.impreso === true)) return 2;
  return 1;
}

function otrosOrdenados(lista) {
  return lista.map((e, i) => ({ e, i }))
    .sort((a, b) => (grupoOtro(a.e) - grupoOtro(b.e)) || (a.i - b.i)).map(x => x.e);
}

// Situacion de cada entrada, para las marcas: lo que el vendedor necesita ver de
// un vistazo (si todavia se puede cambiar o si ya esta en el deposito). Cuatro
// como maximo. Un pedido de la casa ya impreso va con los impresos (17/12)
function situacionOtro(e) {
  if (e.tipo === 'pendiente') return 'sin_revisar';
  if (e.tipo === 'impresa' || (e.tipo === 'casa' && e.impreso === true)) return 'impreso';
  if (e.tipo === 'casa') return 'casa';
  return 'va';
}

// El texto de una situacion: el primer numero y cuantos mas hay en la misma
function textoSituacion(sit, numero, mas) {
  const n = (String(numero ?? '').trim() || 'otro pedido') + (mas > 0 ? ` y ${mas} más` : '');
  if (sit === 'sin_revisar') return `también en ${n} (sin revisar)`;
  if (sit === 'impreso') return `ya impreso en ${n}`;
  if (sit === 'casa') return `ya está en ${n} (no lo pidió el cliente)`;
  return `ya va en ${n}`;
}

function textoMarcaOtro(e) {
  return textoSituacion(situacionOtro(e), e.numero, 0);
}

// "lun 14/12", en hora de Argentina (UTC-3, sin horario de verano)
const DIAS_OTROS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
function fechaOtro(iso) {
  const t = Date.parse(iso);
  if (isNaN(t)) return '';
  const d = new Date(t - 3 * 3600 * 1000);
  const dd = n => String(n).padStart(2, '0');
  return `${DIAS_OTROS[d.getUTCDay()]} ${dd(d.getUTCDate())}/${dd(d.getUTCMonth() + 1)}`;
}

/** Las marcas de la linea del carrito: ' · <span>…</span>' por cada pedido */
export function htmlMarcasOtros(sku, cliente) {
  // Una marca por situacion (no una por pedido), en el orden de los grupos: con
  // varios pedidos en la misma, el primero y "y N mas"
  const porSit = [];
  otrosOrdenados(getOtrosPedidos(sku, cliente)).forEach(e => {
    const sit = situacionOtro(e);
    const ya = porSit.find(x => x.sit === sit);
    if (ya) ya.cant++;
    else porSit.push({ sit, numero: e.numero, cant: 1 });
  });
  return porSit
    .map(x => ` · <span class="cp-otros" style="color:${COLOR_OTROS};font-weight:700">${escOtros(textoSituacion(x.sit, x.numero, x.cant - 1))}</span>`)
    .join('');
}

/**
 * Una sola linea para el campo de cantidad del catalogo, que no tiene lugar
 * para el detalle: el primer pedido en el orden de los grupos, con sus
 * unidades, y cuantos mas hay. Texto plano (va con textContent). Vacio si no
 * hay otros pedidos
 */
export function textoResumenOtros(sku, cliente) {
  const lista = otrosOrdenados(getOtrosPedidos(sku, cliente));
  if (!lista.length) return '';
  const primero = lista[0];
  return `${textoMarcaOtro(primero)} · ${Number(primero.cantidad) || 0} u.` +
    (lista.length > 1 ? ` · y ${lista.length - 1} más` : '');
}

/**
 * El detalle en el menu de la linea del carrito, agrupado: sin revisar, ya confirmados, ya
 * impresos, y al final el total entre todos con la cantidad del carrito que se
 * le pasa (solo informativo: no cambia nada). Vacio si no hay otros pedidos
 */
export function htmlDetalleOtros(sku, cantidadCarrito, cliente) {
  const lista = otrosOrdenados(getOtrosPedidos(sku, cliente));
  if (!lista.length) return '';
  // La nota de la oficina una sola vez: en los confirmados, o en los impresos
  // si no hay confirmados
  const OFICINA = 'No se cambian desde acá: si hay que corregir algo, avisale a la oficina.';
  const hayConfirmados = lista.some(e => grupoOtro(e) === 1);
  const GRUPOS = [
    { titulo: 'Sin revisar', nota: '' },
    { titulo: 'Ya confirmados', nota: OFICINA },
    { titulo: 'Ya impresos', nota: 'Pueden estar preparados o facturados.' + (hayConfirmados ? '' : ' ' + OFICINA) }
  ];
  const item = e => {
    const partes = [escOtros(String(e.numero ?? '').trim() || 'sin número')];
    const f = fechaOtro(e.fecha);
    if (f) partes.push(f);
    partes.push((Number(e.cantidad) || 0) + ' u.');
    const origenes = (e.origenes || []).map(o => String(o).trim()).filter(Boolean);
    const extra = e.tipo === 'casa' ? ' (no lo pidió el cliente)'
      : origenes.length ? ' (de ' + origenes.map(escOtros).join(', ') + ')' : '';
    return `<div class="op-item" data-tipo="${escOtros(e.tipo)}">${partes.join(' · ')}${extra}</div>`;
  };
  const bloques = GRUPOS.map((g, k) => {
    const del = lista.filter(e => grupoOtro(e) === k);
    if (!del.length) return '';
    return `<div class="op-grupo" data-grupo="${k}" style="margin-top:4px">` +
      `<div class="op-grupo-tit" style="font-weight:700">${g.titulo}</div>${del.map(item).join('')}` +
      (g.nota ? `<div class="op-nota" style="font-style:italic">${g.nota}</div>` : '') + '</div>';
  }).join('');
  const otros = lista.reduce((a, e) => a + (Number(e.cantidad) || 0), 0);
  const enCarrito = Number(cantidadCarrito) || 0;
  return `<div class="otros-pedidos" style="width:100%;flex:1 0 100%;font-size:11px;line-height:1.35;text-align:left;color:${COLOR_OTROS}">` +
    '<div class="op-titulo" style="font-weight:700">El cliente ya tiene este artículo en otros pedidos</div>' + bloques +
    `<div class="op-total" style="margin-top:4px">Total entre todos: ${enCarrito + otros} u. ` +
    `(este carrito ${enCarrito} + otros pedidos ${otros}). Es solo informativo.</div></div>`;
}

window.Carrito = {
  getClienteDestino, leer, agregar, quitar, vaciar, reordenar,
  cantidadDe, cantidadItems, detalle, detalleVerificado, total, totales, carritosAbiertos, descartarViejos,
  ponerIcono, crearBotonFlotante, refrescarBotonFlotante,
  ajustarLinea, precioAjustado, getAjustePedido, setAjustePedido, DESC_CON_EXTRA, DESC_EXTRA,
  otorgarPromo, limpiarOtorgadosInvalidos,
  getOrigen, setOrigen, marcarPrevia, getOrigenSkus, carritoHabilitado, puedePedir,
  getOrigenDetalle, porDecidir, faltanDecidir, decidir, deshacer, cantidadesPosibles, rangoPorDecidir, fechaCorta: fechaOtro,
  setOtrosPedidos, getOtrosPedidos, htmlMarcasOtros, htmlDetalleOtros, textoResumenOtros,
  getPendiente, setPendiente, borrarPendiente, getAlta, setAlta,
  // Para las pruebas (tanda 8)
  _subirSobreTeclado: subirSobreTeclado, _hayTeclado: hayTeclado,
};