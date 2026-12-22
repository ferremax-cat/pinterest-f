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
 */

import { abrirHoja } from './hoja.js';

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
        <li class="mpc-linea"><b class="mpc-cant">${esc(cantidadTexto(l?.cantidad))} ×</b> <span class="mpc-nom">${esc(l?.nombre)}</span> <span class="mpc-cod">${esc(l?.sku)}</span></li>`).join('');
  return `
    <section class="mpc-pedido">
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
    .mpc-nota { margin: 8px 0; font-size: 14px; color: #555; }`;
  document.head.appendChild(st);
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
  h.cuerpo.innerHTML = d.pedidos.length ? d.pedidos.map(htmlPedido).join('')
    : `<p class="mpc-nota mpc-vacio">${esc(TEXTOS.vacio)}</p>`;
}

const api = { habilitado: false, abrir, consultarHabilitado };

function marcarHabilitado() {
  if (api.habilitado) return;
  api.habilitado = true;
  document.dispatchEvent(new CustomEvent('mis-pedidos:habilitado'));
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
consultarHabilitado();
