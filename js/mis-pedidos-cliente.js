/**
 * MIS PEDIDOS DEL CLIENTE (tanda 5)
 *
 * El cliente ve lo que el mismo cargo en las ultimas 72 horas, para controlar
 * que pidio. Nada mas que eso: sin precios (no puede saber si hay stock ni si
 * el precio cambia el dia que se factura), sin estado y sin nada de la
 * revision. El servidor (mis_pedidos_recientes) ya devuelve solo eso; aca,
 * igual, se pinta solo lo que esta en la lista blanca (numero, fecha y, de
 * cada linea, codigo, nombre y cantidad): si algun dia llegara otro campo, no
 * se muestra.
 *
 * La opcion "Mis pedidos" va solo en el menu de funcionalidades
 * (js/funcionalidades-menu.js), y solo si el servidor dice que la cuenta esta
 * habilitada (config: clientes_mis_pedidos). Se pregunta una vez por sesion,
 * con el token: un servidor viejo (accion_desconocida), un error o la falta de
 * conexion dejan la opcion afuera, sin reintentar en esta pagina.
 *
 * Buscador (tanda 5b): el mismo campo de "Ver pedido", con 6 lineas o mas
 * sumando todos los pedidos. Busca en todos a la vez, por codigo y por nombre,
 * sin acentos; oculta las lineas que no coinciden y los pedidos sin ninguna, y
 * dice cuantas coinciden y en que pedidos (solo con el numero de cada uno).
 *
 * "Ya lo pediste" (tanda 6): al cargar un articulo, el cliente ve si ya lo
 * pidio el mismo en las ultimas 72 horas (en el campo de cantidad de la tarjeta
 * y en la linea del carrito). Sale de la misma accion (mis_pedidos_recientes),
 * traida en segundo plano y guardada en la sesion: nunca hay espera al cargar.
 * Se guarda SOLO numero, fecha y, por codigo, la cantidad que cargo el cliente:
 * nada de la revision (ni cantidades cambiadas, ni estado, ni impreso, ni
 * anulado), aunque el servidor mandara de mas. Lo ven las mismas cuentas que
 * "Mis pedidos". Se vuelve a traer al abrir "Mis pedidos", despues de cada
 * pedido guardado y si lo guardado tiene mas de 30 minutos. Si falla, no hay
 * aviso (nunca un error).
 */

import { abrirHoja } from './hoja.js';
import { sinAcentos } from './ver-pedido.js';

export const ACCION = 'mis_pedidos_recientes';
export const CLAVE_HABILITADO = 'misPedidosHabilitado';
export const REINTENTOS = 1;
export const MARGEN_MS = 12000;
export const TEXTOS = {
  titulo: 'Mis pedidos de las últimas 72 horas',
  buscando: 'Buscando tus pedidos…',
  vacio: 'No cargaste pedidos en las últimas 72 horas.',
  error: 'No se pudieron traer tus pedidos. Probá de nuevo en unos minutos.'
};
const ZONA = 'America/Argentina/Buenos_Aires';
export const MIN_LINEAS_BUSCADOR = 6;   // el mismo umbral que "Ver pedido": con menos, estorba
export const TEXTO_NINGUNA = 'Ninguna línea coincide.';
const unirConY = xs => (xs.length < 2 ? (xs[0] || '') : xs.slice(0, -1).join(', ') + ' y ' + xs[xs.length - 1]);
export const CLAVE_RECIENTES = 'misPedidosRecientes';
export const VIGENCIA_MS = 30 * 60 * 1000;   // lo guardado se vuelve a traer pasada media hora
export const HORAS_AVISO = 72;               // la ventana del servidor; se vuelve a filtrar al leer
// Rojo oscuro: llama la atencion sin confundirse con un error (#dc2626) y se lee
// en 11 px (6,5:1 sobre blanco). El mismo de "Comprado" (.compra-cliente en
// estilos-copia.css): los avisos de compra van todos en este color
export const COLOR_YA_PEDISTE = '#b91c1c';

const llamar = payload => window.Api.llamar({ ...payload, token: sessionStorage.getItem('authToken') }, REINTENTOS, MARGEN_MS);

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function cuentaPropia() {
  try {
    return String(JSON.parse(localStorage.getItem('clientData') || '{}').account || '').trim();
  } catch (e) {
    return '';
  }
}

const esCliente = () => sessionStorage.getItem('authRol') === 'cliente_estandar';

// "lun 01/12 09:05", en la zona de Argentina. Con formatToParts y padStart:
// toLocaleDateString con solo dia y mes da "1/12"
const FECHA = new Intl.DateTimeFormat('es-AR', { timeZone: ZONA, weekday: 'short', day: '2-digit', month: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function fechaCorta(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const p = {};
  FECHA.formatToParts(new Date(t)).forEach(x => { p[x.type] = x.value; });
  const dia = String(p.weekday || '').replace('.', '').toLowerCase().slice(0, 3);
  const dos = v => String(v || '').padStart(2, '0');
  return `${dia} ${dos(p.day)}/${dos(p.month)} ${dos(p.hour)}:${dos(p.minute)}`;
}

function cantidadTexto(n) {
  const v = Number(n);
  return Number.isFinite(v) ? v.toLocaleString('es-AR', { maximumFractionDigits: 3 }) : '';
}

/** Un pedido: solo numero, fecha y lineas (codigo, nombre, cantidad) */
export function htmlPedido(p) {
  const lineas = Array.isArray(p?.lineas) ? p.lineas : [];
  const n = lineas.length;
  const fecha = fechaCorta(p?.fecha);
  const cab = `Pedido N° ${esc(p?.numero)}${fecha ? ' · ' + esc(fecha) : ''} · ${n} ${n === 1 ? 'artículo' : 'artículos'}`;
  const ls = lineas.map(l => `
        <li class="mpc-linea" data-q="${esc(sinAcentos(String(l?.sku ?? '') + ' ' + String(l?.nombre ?? '')))}"><b class="mpc-cant">${esc(cantidadTexto(l?.cantidad))} ×</b> <span class="mpc-nom">${esc(l?.nombre)}</span> <span class="mpc-cod">${esc(l?.sku)}</span></li>`).join('');
  return `
    <section class="mpc-pedido" data-numero="${esc(p?.numero)}">
      <p class="mpc-cab">${cab}</p>
      <ul class="mpc-lineas">${ls}
      </ul>
    </section>`;
}

function ponerEstilos() {
  if (document.getElementById('mpc-estilos')) return;
  const st = document.createElement('style');
  st.id = 'mpc-estilos';
  st.textContent = `
    .mpc-pedido { padding: 10px 0; border-bottom: 1px solid #eee; }
    .mpc-pedido:last-child { border-bottom: none; }
    .mpc-cab { margin: 0 0 6px; font-size: 14px; font-weight: 700; color: #111; }
    .mpc-lineas { margin: 0; padding: 0; list-style: none; }
    .mpc-linea { margin: 3px 0; font-size: 14px; color: #333; line-height: 1.35; }
    .mpc-cant { color: #111; }
    .mpc-cod { margin-left: 4px; font-size: 12px; color: #888; white-space: nowrap; }
    .mpc-nota { margin: 8px 0; font-size: 14px; color: #555; }
    .mpc-resumen { margin: 6px 0 2px; font-size: 14px; font-weight: 600; color: #111; }
    .mpc-pedido[hidden], .mpc-linea[hidden], .mpc-resumen[hidden], .mpc-nota[hidden] { display: none; }`;
  document.head.appendChild(st);
}

/**
 * El texto de lo que encontro el buscador: "3 líneas coinciden, en 2 pedidos:
 * N° CLI-15 (2) y CLI-14 (1)." / "1 línea coincide, en el pedido N° CLI-15."
 * porPedido: [[numero, cuantas]] de los pedidos con alguna coincidencia
 */
export function textoResumen(porPedido) {
  const total = porPedido.reduce((a, x) => a + x[1], 0);
  const lineas = total === 1 ? '1 línea coincide' : `${total} líneas coinciden`;
  if (porPedido.length === 1) return `${lineas}, en el pedido N° ${porPedido[0][0]}.`;
  return `${lineas}, en ${porPedido.length} pedidos: N° ${unirConY(porPedido.map(([n, c]) => `${n} (${c})`))}.`;
}

/**
 * Filtra todos los pedidos de la hoja por codigo o nombre (sin acentos):
 * oculta las lineas que no coinciden y los pedidos sin ninguna, y escribe el
 * resumen (o "Ninguna línea coincide."). Vacio: todo como antes, sin resumen.
 * Devuelve cuantas lineas coinciden
 */
export function filtrarPedidos(cont, q) {
  const t = sinAcentos(q);
  const porPedido = [];
  let total = 0;
  cont.querySelectorAll('.mpc-pedido').forEach(sec => {
    let aca = 0;
    sec.querySelectorAll('.mpc-linea').forEach(li => {
      const ve = !t || li.dataset.q.includes(t);
      li.hidden = !ve;
      if (ve) aca++;
    });
    sec.hidden = !!t && aca === 0;
    if (t && aca) porPedido.push([sec.dataset.numero || '', aca]);
    total += aca;
  });
  const res = cont.querySelector('.mpc-resumen');
  const sin = cont.querySelector('.mpc-ninguna');
  // textContent: los numeros se muestran tal cual, nunca como HTML
  if (res) { res.hidden = !t || !porPedido.length; res.textContent = t && porPedido.length ? textoResumen(porPedido) : ''; }
  if (sin) sin.hidden = !t || porPedido.length > 0;
  return total;
}

/** Abre la hoja y pide la lista (cada vez que se abre: lo que se ve es de ahora) */
export async function abrir() {
  ponerEstilos();
  const h = abrirHoja({ titulo: TEXTOS.titulo });
  h.cuerpo.innerHTML = `<p class="mpc-nota">${esc(TEXTOS.buscando)}</p>`;
  h.pie.hidden = false;
  h.pie.innerHTML = '<button type="button" class="hj-btn mpc-cerrar">Cerrar</button>';
  h.pie.querySelector('.mpc-cerrar').addEventListener('click', h.cerrar);
  let d = null;
  try { d = await llamar({ accion: ACCION }); } catch (e) { d = null; }
  // Cerrada mientras esperaba: no se pinta nada
  if (!h.cuerpo.isConnected) return;
  if (!d || d.ok !== true || !Array.isArray(d.pedidos)) {
    h.cuerpo.innerHTML = `<p class="mpc-nota mpc-error">${esc(TEXTOS.error)}</p>`;
    return;
  }
  // La misma respuesta sirve para el aviso "Ya lo pediste" (tanda 6)
  guardarRecientes(d.pedidos);
  if (!d.pedidos.length) {
    h.cuerpo.innerHTML = `<p class="mpc-nota mpc-vacio">${esc(TEXTOS.vacio)}</p>`;
    return;
  }
  const nLineas = d.pedidos.reduce((a, p) => a + (Array.isArray(p?.lineas) ? p.lineas.length : 0), 0);
  const buscador = nLineas >= MIN_LINEAS_BUSCADOR
    ? `<input type="search" class="cc-buscar vp-buscar mpc-buscar" placeholder="Buscar en tus pedidos (código o nombre)" aria-label="Buscar en tus pedidos">
    <p class="mpc-resumen" hidden></p>
    <p class="mpc-nota mpc-ninguna" hidden>${esc(TEXTO_NINGUNA)}</p>` : '';
  h.cuerpo.innerHTML = buscador + d.pedidos.map(htmlPedido).join('');
  const inp = h.cuerpo.querySelector('.mpc-buscar');
  inp?.addEventListener('input', () => filtrarPedidos(h.cuerpo, inp.value));
}

// ---------- "Ya lo pediste" (tanda 6) ----------

const normSku = s => String(s ?? '').trim().toUpperCase();

/**
 * Lo unico que se guarda de cada pedido: numero, fecha y, por codigo (en
 * mayusculas, sin espacios), la cantidad que cargo el cliente. Lista blanca:
 * cualquier otro campo del servidor se descarta aca
 */
export function resumirPedidos(pedidos) {
  return (Array.isArray(pedidos) ? pedidos : []).map(p => {
    const skus = {};
    (Array.isArray(p?.lineas) ? p.lineas : []).forEach(l => {
      const k = normSku(l?.sku);
      const c = Number(l?.cantidad);
      if (!k || !Number.isFinite(c)) return;
      skus[k] = (skus[k] || 0) + c;
    });
    return { numero: String(p?.numero ?? ''), fecha: String(p?.fecha ?? ''), skus };
  });
}

function guardarRecientes(pedidos) {
  const cuenta = cuentaPropia();
  if (!cuenta) return;
  try {
    sessionStorage.setItem(CLAVE_RECIENTES, JSON.stringify({ cuenta, traido: Date.now(), pedidos: resumirPedidos(pedidos) }));
  } catch (e) { return; }
  document.dispatchEvent(new CustomEvent('mis-pedidos:recientes'));
}

function leerRecientes() {
  try {
    const g = JSON.parse(sessionStorage.getItem(CLAVE_RECIENTES) || 'null');
    if (!g || g.cuenta !== cuentaPropia() || !Array.isArray(g.pedidos)) return null;
    return g;
  } catch (e) {
    return null;
  }
}

const puedeAvisar = () => api.habilitado && esCliente() && !!sessionStorage.getItem('authToken');

let trayendo = null, otraVez = false, ultimoIntento = 0;

/**
 * Trae los pedidos recientes y los guarda (en segundo plano). Si ya se estaba
 * trayendo, se trae otra vez al terminar: lo de antes de un pedido guardado no sirve
 */
export function traerRecientes() {
  if (!puedeAvisar()) return Promise.resolve(false);
  if (trayendo) { otraVez = true; return trayendo; }
  trayendo = (async () => {
    let bien = false;
    do {
      otraVez = false;
      ultimoIntento = Date.now();
      let d = null;
      try { d = await llamar({ accion: ACCION }); } catch (e) { d = null; }
      bien = !!(d && d.ok === true && Array.isArray(d.pedidos));
      if (bien) guardarRecientes(d.pedidos);
    } while (otraVez);
    return bien;
  })().finally(() => { trayendo = null; });
  return trayendo;
}

// Sin datos o con mas de media hora: se traen de nuevo (un intento por media hora)
function refrescarSiHaceFalta(g = leerRecientes()) {
  if (!puedeAvisar() || trayendo) return;
  const viejo = !g || !(Date.now() - Number(g.traido) < VIGENCIA_MS);
  if (viejo && Date.now() - ultimoIntento >= VIGENCIA_MS) traerRecientes();
}

/**
 * Si el cliente ya pidio este articulo en las ultimas 72 horas: el pedido mas
 * reciente que lo tiene ({ numero, fecha, cantidad }) y cuantos mas hay (mas).
 * null si no, para cualquier otro rol o sin datos de esta cuenta
 */
export function yaPediste(sku) {
  if (!api.habilitado || !esCliente()) return null;
  const g = leerRecientes();
  refrescarSiHaceFalta(g);
  const k = normSku(sku);
  if (!g || !k) return null;
  const desde = Date.now() - HORAS_AVISO * 3600 * 1000;
  const con = g.pedidos
    .map(p => ({ p, t: Date.parse(p?.fecha) }))
    .filter(x => Number.isFinite(x.t) && x.t >= desde && x.p?.skus && Object.prototype.hasOwnProperty.call(x.p.skus, k))
    .sort((a, b) => b.t - a.t);
  if (!con.length) return null;
  const u = con[0].p;
  return { numero: String(u.numero ?? '').trim(), fecha: u.fecha, cantidad: Number(u.skus[k]), mas: con.length - 1 };
}

// "lun 21/12": la fecha de fechaCorta, sin la hora
const diaCorto = iso => fechaCorta(iso).replace(/ \d{2}:\d{2}$/, '');
const masVeces = n => (n > 0 ? ` (y ${n} ${n === 1 ? 'vez' : 'veces'} más)` : '');

/**
 * El aviso del campo de cantidad de la tarjeta, en una linea: "Ya lo pediste el
 * lun 21/12: 3 u." (y "(y 1 vez más)"). Texto plano, va con textContent. Con
 * conNumero, el numero del pedido al final (para el title). Vacio si no hay
 */
export function textoYaPediste(sku, { conNumero = false } = {}) {
  const y = yaPediste(sku);
  if (!y) return '';
  return `Ya lo pediste el ${diaCorto(y.fecha)}: ${cantidadTexto(y.cantidad)} u.${masVeces(y.mas)}` +
    (conNumero && y.numero ? ` (${y.numero})` : '');
}

/** La marca de la linea del carrito: ' · ya lo pediste el lun 21/12 (3 u., CLI-15)'. Vacio si no hay */
export function htmlYaPediste(sku) {
  const y = yaPediste(sku);
  if (!y) return '';
  const det = `${cantidadTexto(y.cantidad)} u.` + (y.numero ? `, ${y.numero}` : '');
  const tx = `ya lo pediste el ${diaCorto(y.fecha)} (${det})` + (y.mas > 0 ? ` y ${y.mas} ${y.mas === 1 ? 'vez' : 'veces'} más` : '');
  return ` · <span class="cp-ya-pediste" style="color:${COLOR_YA_PEDISTE};font-weight:700">${esc(tx)}</span>`;
}

const api = { habilitado: false, abrir, consultarHabilitado, yaPediste, textoYaPediste, htmlYaPediste, traerRecientes,
  COLOR: COLOR_YA_PEDISTE };

function marcarHabilitado() {
  if (api.habilitado) return;
  api.habilitado = true;
  document.dispatchEvent(new CustomEvent('mis-pedidos:habilitado'));
  // Los pedidos recientes, para el aviso: en segundo plano (si no estan ya en la sesion)
  refrescarSiHaceFalta();
}

let consultado = false;

/**
 * Pregunta al servidor si esta cuenta ve "Mis pedidos" (una vez por sesion:
 * la respuesta queda en sessionStorage, con la cuenta). Solo un cliente con token
 */
export async function consultarHabilitado() {
  if (consultado || !esCliente() || !sessionStorage.getItem('authToken')) return;
  const cuenta = cuentaPropia();
  if (!cuenta) return;
  consultado = true;
  try {
    const g = JSON.parse(sessionStorage.getItem(CLAVE_HABILITADO) || 'null');
    if (g && g.cuenta === cuenta && typeof g.habilitado === 'boolean') {
      if (g.habilitado) marcarHabilitado();
      return;
    }
  } catch (e) {}
  let d = null;
  try { d = await llamar({ accion: ACCION, soloHabilitado: true }); } catch (e) { return; }
  if (!d || d.ok !== true || typeof d.habilitado !== 'boolean') return;
  sessionStorage.setItem(CLAVE_HABILITADO, JSON.stringify({ cuenta, habilitado: d.habilitado }));
  if (d.habilitado) marcarHabilitado();
}

window.MisPedidosCliente = api;
document.addEventListener('auth:token-listo', () => { consultarHabilitado(); });
// Un pedido recien guardado tiene que dar aviso enseguida: se vuelve a traer
document.addEventListener('pedido:guardado', () => { traerRecientes(); });
consultarHabilitado();
