/**
 * VER UN PEDIDO ENTERO Y LOS PEDIDOS DE UN CLIENTE (admin, vendedor y oficina)
 *
 * abrirVista(id, opc): el pedido entero, comodo en el celular, en la hoja
 * (js/hoja.js). Arriba lo que identifica al pedido (numero, fecha, estado,
 * cliente, quien lo cargo y el total); despues las observaciones (o el aviso de
 * que no se pudieron leer); un buscador dentro del pedido (con 90 lineas es lo
 * que mas sirve); las lineas en dos renglones, sin tabla (una tabla no entra en
 * 360 px); y los totales. Es HTML comun: se puede agrandar con los dedos, a
 * diferencia de la vista previa de impresion.
 *   opc: { hoja, sku (salta a esa linea y la resalta), alVolver, alCambiar(id) }
 *
 * pintarPorCliente(cont, opc): elegir un cliente y ver sus pedidos de un
 * periodo (esta semana por defecto), los haya cargado quien sea. Cada llamada
 * pinta en un contenedor propio dentro de cont: pintar dos veces no duplica
 * los clics.
 *   opc: { clientes() (promesa: los clientes que este usuario puede elegir),
 *          buscar(lista, texto), alAbrir(id, estado), inicial: { elegido, periodo } }
 *
 * Todo sale del servidor (ver_pedido, pedidos_de_cliente) y se pinta con
 * escape; nada se guarda en el navegador. Los errores se traducen a un texto
 * para el vendedor (textoErrorVer): el detalle tecnico, por ejemplo que columna
 * se corrio, queda solo en el registro del servidor. El formato de numeros y
 * fechas nunca rompe la pantalla: si el navegador falla, sale sin formato.
 */
import { abrirHoja, esAncha } from './hoja.js';

export const PERIODOS = [['semana', 'Esta semana'], ['semana_pasada', 'Semana pasada'],
  ['mes', 'Este mes'], ['3meses', 'Últimos 3 meses']];
const MIN_LINEAS_BUSCADOR = 6;    // con menos lineas el buscador estorba
const ZONA = 'America/Argentina/Buenos_Aires';
// Una lectura: un reintento y 12 s por intento (peor caso ~26 s, api.js)
export const REINTENTOS_VER = 1;
export const MARGEN_VER_MS = 12000;
// A los 6 s se avisa que tarda; Volver esta siempre disponible. En un objeto
// para que la prueba lo ponga en 0 y no tenga que esperar de verdad
export const TIEMPOS = { avisoTardaMs: 6000 };

// ---------- formato que nunca rompe la pantalla ----------
function seguro(fn, respaldo) {
  try { return fn(); } catch (e) { return typeof respaldo === 'function' ? respaldo() : respaldo; }
}
const dos = n => String(n).padStart(2, '0');
const fmt = n => {
  const v = Number(n) || 0;
  return '$' + seguro(() => v.toLocaleString('es-AR', { maximumFractionDigits: 2 }), () => String(Math.round(v * 100) / 100));
};
const num = n => {
  const v = Number(n) || 0;
  return seguro(() => v.toLocaleString('es-AR', { maximumFractionDigits: 2 }), () => String(Math.round(v * 100) / 100));
};
const fecha = (iso, conHora = false) => {
  const d = new Date(iso);
  if (!iso || isNaN(d)) return '';
  return seguro(() => d.toLocaleString('es-AR', { timeZone: ZONA, day: '2-digit', month: '2-digit',
      ...(conHora ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : {}) }),
    // Sin formato del navegador: con el reloj del equipo
    () => dos(d.getDate()) + '/' + dos(d.getMonth() + 1) + (conHora ? ' ' + dos(d.getHours()) + ':' + dos(d.getMinutes()) : ''));
};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Los acentos con sus codigos, no en crudo: en crudo se rompen al copiar y pegar
// (test/pedidos/prueba_rango_acentos.mjs lo controla en todo el proyecto)
export const sinAcentos = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const llamar = payload => window.Api.llamar({ ...payload, token: sessionStorage.getItem('authToken') }, REINTENTOS_VER, MARGEN_VER_MS);

/** Texto para el vendedor de cada error del servidor: nunca un codigo tecnico */
export function textoErrorVer(error) {
  return ({
    columnas_corridas: 'No se puede mostrar: la planilla de pedidos cambió de forma y hay que revisarla. Avisá a la oficina.',
    no_autorizado: 'No tenés permiso para ver este pedido.',
    no_encontrado: 'No se encontró el pedido.',
    anulado: 'Este pedido está anulado.',
    rol_sin_permiso: 'Tu usuario no puede ver pedidos.',
    falta_cuenta: 'Elegí un cliente.',
    token_invalido: 'La sesión venció. Volvé a entrar y probá de nuevo.',
    accion_desconocida: 'Esta pantalla todavía no está disponible. Probá más tarde.',
    sin_conexion: 'No hay conexión o el servidor no respondió. Probá de nuevo en un rato.'
  })[error] || 'No se pudo abrir. Probá de nuevo en un rato; si sigue, avisá a la oficina.';
}

/** El pedido llego pero no se pudo armar: reintentar no sirve, va a fallar igual */
export function textoErrorArmado(numero) {
  return `Hubo un problema al mostrar el pedido${numero ? ' N° ' + numero : ''}. Avisá a la oficina.`;
}

/** Mientras carga: a los TIEMPOS.avisoTardaMs, si sigue ahi, dice que tarda. Tolera null */
export function avisarSiTarda(nodo) {
  if (!nodo) return;
  setTimeout(() => {
    if (nodo.isConnected) nodo.textContent = 'Está tardando más de lo normal. Podés esperar o volver.';
  }, TIEMPOS.avisoTardaMs);
}

/** Chips de estado de un pedido (lista y vista) */
export function chipsPedido(p) {
  const imp = p.impreso === 'si' ? ['imp', 'Impreso'] : p.impreso === 'intento' ? ['int', 'Sin confirmar'] : ['pend', 'Pendiente'];
  return `<span class="cc-chip cc-chip-${imp[0]}">${imp[1]}</span>` +
    (p.prueba ? '<span class="cc-chip">PRUEBA</span>' : '') +
    (p.cambiado ? '<span class="cc-chip">Cliente cambiado</span>' : '') +
    (p.delCliente ? '<span class="cc-chip vp-chip-cli">Del cliente</span>' : '');
}

/** Tarjeta de un pedido en la lista de un cliente */
export function tarjetaPedido(p) {
  const n = Number(p.lineas) || 0;
  return `<button type="button" class="cc-pedido" data-id="${esc(p.id)}">
      <span class="cc-ped-fila"><b>N° ${esc(p.numero)}</b> · ${esc(fecha(p.fecha))} ${chipsPedido(p)}</span>
      <span class="cc-ped-fila cc-ped-cli">${n === 1 ? '1 línea' : n + ' líneas'}<b class="cc-ped-total">${esc(fmt(p.total))}</b></span>
    </button>`;
}

/** Observaciones: las tres situaciones se ven distintas */
function htmlObservaciones(d) {
  // La nota libre viene de la cabecera, no de la hoja de observaciones: se
  // muestra siempre que haya, tambien si esa hoja no se pudo leer
  const nota = d.obsLibre ? `<p class="cc-nota vp-obs-libre"><b>Nota:</b> ${esc(d.obsLibre)}</p>` : '';
  // Solo si el servidor dice que las leyo (un servidor sin el dato tambien avisa)
  if (d.obsLeidas !== true) {
    return `<p class="cc-aviso cc-aviso-fuerte vp-obs-ilegible">No se pudieron leer ${nota ? 'las demás observaciones' : 'las observaciones'} de este pedido.
      Puede tener alguna (por ejemplo, la entrega especial) que acá no se ve: mirala en la hoja impresa o avisá a la oficina.</p>${nota}`;
  }
  const obs = d.observaciones || [];
  const n = obs.length + (d.obsLibre ? 1 : 0);
  if (!n) return '<p class="cc-nota vp-obs-sin">Sin observaciones.</p>';
  return `
    <details class="vp-obs">
      <summary>Observaciones (${n})</summary>
      <ul>${obs.map(o => `
        <li><b>${esc([o.codigo, o.texto].filter(Boolean).join(' '))}</b>
          ${o.detalle ? `<span class="vp-obs-det">${esc(o.detalle).replace(/\n/g, '<br>')}</span>` : ''}
          ${(o.items || []).length ? `<ul class="vp-obs-items">${o.items.map(it =>
            `<li>${esc(it.sku)} · ${esc(it.nombre)} × ${esc(num(it.cantidad))}</li>`).join('')}</ul>` : ''}
        </li>`).join('')}
        ${d.obsLibre ? `<li><b>Nota</b> <span class="vp-obs-det">${esc(d.obsLibre)}</span></li>` : ''}
      </ul>
    </details>`;
}

/**
 * Lo que el vendedor cambio respecto de lo que pidio el cliente (tanda 2c), como
 * lo lee ver_pedido (leerDiferencias en Codigo.gs). Informacion, no advertencia:
 * sin color de alerta. null: la seccion no va (no viene de un pedido del cliente,
 * o es anterior a la tanda 2b). Si algo no se puede armar, el texto tal cual
 */
const TIT_DIF = 'Cambios respecto de lo que pidió el cliente';
const unirConY = xs => (xs.length < 2 ? (xs[0] || '') : xs.slice(0, -1).join(', ') + ' y ' + xs[xs.length - 1]);
const difCruda = texto => `
    <details class="vp-obs vp-dif vp-dif-crudo">
      <summary>${TIT_DIF}</summary>
      <ul><li class="vp-dif-nota">Este registro se editó a mano en la planilla; se muestra tal cual:</li>
        <li><pre class="vp-dif-texto" style="white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;margin:0">${esc(texto)}</pre></li></ul>
    </details>`;

export function htmlDiferencias(df) {
  if (!df || typeof df !== 'object') return '';
  try {
    // Alguien edito la celda a mano: se muestra tal cual, plegado
    if (df.legible !== true) return difCruda(df.texto);
    if (df.medido === false) {
      return `<p class="cc-nota vp-dif vp-dif-sin-calcular">No se pudieron calcular los cambios respecto de lo que pidió el cliente${
        df.sinCalcular ? ` (${esc(df.sinCalcular)})` : ''}.</p>`;
    }
    // Se midio y no hubo cambios: se dice, a la vista (no es lo mismo que no saberlo)
    if (df.sinDiferencias) return '<p class="cc-nota vp-dif vp-dif-ninguna">El vendedor no cambió nada de lo que pidió el cliente.</p>';
    const items = Array.isArray(df.items) ? df.items : [];
    const faltan = df.recortado ? Number(df.faltan) || 0 : 0;
    // Cada parte sale de los campos que arma el servidor, sin leer el texto. El
    // texto visible es el mismo de siempre: solo cambia como se ve. En gris (de
    // consulta) el numero de cada pedido; en negrita, al final, lo que sale. Sin
    // colores de alerta: recortar es lo normal
    const gris = n => `<span class="vp-dif-pedido" style="color:#6b7280">(${esc(String(n ?? ''))})</span>`;
    const pidio = it => (!(Number(it.pidio) > 0) ? esc('no lo pidió')
      : esc('pidió ') + ((it.porOrigen || []).length
        ? it.porOrigen.map(o => `${esc(num(o.cantidad))} ${gris(o.numero)}`).join(' + ') : esc(num(it.pidio))));
    const va = it => `<strong class="vp-dif-va">${esc(Number(it.va) > 0 ? 'va ' + num(it.va) : 'no va')}</strong>`;
    const pedidos = (df.pedidos || []).map(x => String(x ?? '')).filter(Boolean);
    return `
    <details class="vp-obs vp-dif vp-dif-items">
      <summary>${TIT_DIF} (${items.length + faltan})</summary>
      <ul>${pedidos.length ? `<li class="vp-dif-pedidos">Comparado con: ${esc(unirConY(pedidos))}</li>` : ''}${
        items.map(it => `<li class="vp-dif-item">${[esc(String(it.sku ?? '')), esc(String(it.nombre ?? '').trim()), pidio(it), va(it)]
          .filter(Boolean).join(' · ')}</li>`).join('')}${
        df.sinNombres ? '<li class="vp-dif-nota">Sin nombres: no entraban en la planilla.</li>' : ''}${
        faltan ? `<li class="vp-dif-nota vp-dif-recortado">… y ${faltan} ${faltan === 1
          ? 'cambio más que no entró' : 'cambios más que no entraron'} en la planilla.</li>` : ''}</ul>
    </details>`;
  } catch (e) {
    console.warn('[VerPedido] No se pudieron armar las diferencias:', e);
    return difCruda(df.texto);
  }
}

/**
 * Tanda 3b-2: los pedidos del cliente de una revision, en el orden de P, con
 * numero e id (revisionesDe, servidor v53+). Solo los que traen los dos. Sin la
 * lista (servidor viejo): vacia, y se usa revisionDe / revisionDeId como antes
 */
function revisionesDe(d) {
  return (Array.isArray(d.revisionesDe) ? d.revisionesDe : [])
    .filter(o => o && typeof o === 'object' && String(o.numero ?? '') !== '' && String(o.id ?? '') !== '')
    .map(o => ({ numero: String(o.numero), id: String(o.id) }));
}

/** HTML del pedido entero (lo que devuelve ver_pedido) */
export function htmlPedido(d) {
  const lineas = d.lineas || [];
  const impreso = d.impreso === 'si' && d.fechaImpresion ? ` · impreso el ${esc(fecha(d.fechaImpresion, true))}` : '';
  const delCliente = !d.delCliente ? ''
    : d.revisadoEn ? `<p class="cc-aviso">Lo cargó el cliente y ya se revisó: la revisión es el N° ${esc(d.revisadoEn)}.</p>`
    : '<p class="cc-aviso">Lo cargó el cliente y todavía no se revisó.</p>';
  // Una revision: de que pedidos del cliente viene (3b-2: todos, revisionesDe;
  // servidor viejo: solo el primero, revisionDe). En los demas pedidos no se agrega nada
  const origenes = revisionesDe(d);
  const deRevision = origenes.length > 1
    ? `<p class="cc-aviso">Revisión de los pedidos que cargó el cliente: N° ${esc(unirConY(origenes.map(o => o.numero)))}.</p>`
    : d.revisionDe ? `<p class="cc-aviso">Revisión del pedido que cargó el cliente: N° ${esc(d.revisionDe)}.</p>` : '';
  const buscador = lineas.length >= MIN_LINEAS_BUSCADOR
    ? '<input type="search" class="cc-buscar vp-buscar" placeholder="Buscar en este pedido (código o nombre)" aria-label="Buscar en este pedido">' : '';
  const htmlLineas = lineas.map(l => `
      <li class="vp-linea" data-sku="${esc(l.sku)}" data-q="${esc(sinAcentos(l.sku + ' ' + l.nombre))}">
        <span class="vp-lin-nom">${esc(l.nombre || l.sku)}</span>
        <span class="vp-lin-det"><span class="vp-lin-cod">${esc(l.sku)}</span>
          <span>${esc(num(l.cantidad))} u. × ${esc(fmt(l.precio))}</span>
          ${l.promo ? '<small class="vp-marca">promo</small>' : ''}
          ${Number(l.descLinea) > 0 ? `<small class="vp-marca">−${esc(num(l.descLinea))}%</small>` : ''}
          <b class="vp-lin-sub">${esc(fmt(l.subtotal))}</b></span>
      </li>`).join('');
  const desc = [Number(d.descTotalPct) > 0 && `Descuento ${num(d.descTotalPct)}%`,
    Number(d.descExtraPct) > 0 && `y ${num(d.descExtraPct)}%`].filter(Boolean).join(' ');
  return `
    <div class="vp-cab">
      <p class="cc-ped-fila"><b>N° ${esc(d.numero)}</b> · ${esc(fecha(d.fecha, true))} ${chipsPedido(d)}</p>
      <p class="cc-ped-fila cc-ped-cli">${esc(d.cliente)} · ${esc(d.nombre)}</p>
      <p class="cc-nota">Cargado por: ${esc(d.cargadoPor)} · ${lineas.length === 1 ? '1 línea' : lineas.length + ' líneas'}${impreso}</p>
      <p class="vp-total">${esc(fmt(d.totalNeto))}</p>
    </div>
    ${delCliente}${deRevision}
    ${htmlDiferencias(d.diferencias)}
    ${htmlObservaciones(d)}
    ${buscador}
    <p class="cc-nota vp-sin" hidden>Ninguna línea coincide.</p>
    <ul class="vp-lineas">${htmlLineas}</ul>
    <dl class="vp-totales">
      <dt>Subtotal</dt><dd>${esc(fmt(d.totalBruto))}</dd>
      ${desc ? `<dt>${esc(desc)}</dt><dd>−${esc(fmt(Number(d.totalBruto) - Number(d.totalNeto)))}</dd>` : ''}
      <dt class="vp-tot-neto">Total</dt><dd class="vp-tot-neto">${esc(fmt(d.totalNeto))}</dd>
    </dl>`;
}

/** Filtra las lineas por codigo o nombre (sin acentos). Devuelve cuantas quedan */
export function filtrarLineas(cont, q) {
  const t = sinAcentos(q);
  let vis = 0;
  cont.querySelectorAll('.vp-linea').forEach(li => {
    const ve = !t || li.dataset.q.includes(t);
    li.hidden = !ve;
    if (ve) vis++;
  });
  const sin = cont.querySelector('.vp-sin');
  if (sin) sin.hidden = vis > 0;
  return vis;
}

/** Resalta la linea de ese codigo y la trae a la vista. Devuelve la linea o null */
export function resaltar(cont, sku) {
  const s = String(sku || '').trim().toUpperCase();
  if (!s) return null;
  const li = [...cont.querySelectorAll('.vp-linea')].find(x => x.dataset.sku.toUpperCase() === s);
  if (!li) return null;
  li.classList.add('vp-resaltada');
  li.scrollIntoView?.({ block: 'center' });
  return li;
}

function pie(h, botones) {
  const bs = botones.filter(Boolean);
  h.pie.hidden = !bs.length;
  h.pie.innerHTML = bs.map(([t, cls], k) => `<button type="button" class="${cls}" data-k="${k}">${esc(t)}</button>`).join('');
  h.pie.querySelectorAll('button').forEach(b => b.addEventListener('click', () => bs[Number(b.dataset.k)][2](b)));
}

/** El pedido entero en la hoja (la que se pasa, o una nueva) */
export async function abrirVista(id, opc = {}) {
  const h = opc.hoja || abrirHoja({ titulo: 'Pedido' });
  const volver = opc.alVolver && ['Volver', 'hj-btn', () => opc.alVolver()];
  h.ponerTitulo('Pedido');
  h.cuerpo.innerHTML = '<p class="cc-cargando">Abriendo el pedido…</p>';
  const cargando = h.cuerpo.firstElementChild;
  pie(h, [volver]);   // Volver tambien mientras carga: nadie queda esperando sin salida
  avisarSiTarda(cargando);
  let d;
  try { d = await llamar({ accion: 'ver_pedido', id }); } catch (e) { d = { ok: false, error: 'sin_conexion' }; }
  // Mientras cargaba se cerro la hoja o se mostro otra cosa en ella: no se pisa
  if (!cargando.isConnected) return;
  if (!d?.ok) {
    h.cuerpo.innerHTML = `<p class="cc-error">${esc(textoErrorVer(d?.error))}</p>`;
    pie(h, [volver]);
    return;
  }
  try {
    h.cuerpo.innerHTML = htmlPedido(d);
  } catch (e) {
    console.warn('[VerPedido] No se pudo armar el pedido:', e);
    h.cuerpo.innerHTML = `<p class="cc-error">${esc(textoErrorArmado(d.numero))}</p>`;
    pie(h, [volver]);
    return;
  }
  // ponerTitulo usa textContent (js/hoja.js): el numero se muestra tal cual,
  // nunca se interpreta como HTML. Con esc() un "&" se veria como "&amp;"
  h.ponerTitulo(`Pedido N° ${d.numero}`);
  const inp = h.cuerpo.querySelector('.vp-buscar');
  inp?.addEventListener('input', () => filtrarLineas(h.cuerpo, inp.value));
  resaltar(h.cuerpo, opc.sku);
  // Una revision de un pedido de cliente: abrir el original (lo que pidio el
  // cliente) en la misma hoja. Su Volver vuelve a esta revision, y el de la
  // revision, a donde se vino. Solo si el servidor manda el id (puede verlo)
  // 3b-2: una revision de varios pedidos del cliente, un boton por cada uno
  // ("Ver CLI-13", "Ver CLI-14"), en el orden de P; con uno, como antes
  const abrirOriginal = oid => () => abrirVista(oid, { hoja: h, alVolver: () => abrirVista(id, { ...opc, hoja: h }) });
  const origenes = revisionesDe(d);
  const verOriginales = origenes.length > 1
    ? origenes.map(o => [`Ver ${o.numero}`, 'hj-btn vp-ver-origen', abrirOriginal(o.id)])
    : [d.revisionDeId && ['Ver el pedido del cliente', 'hj-btn', abrirOriginal(d.revisionDeId)]];
  pie(h, [volver, ...verOriginales, d.sePuedeCambiar && opc.alCambiar && ['Cambiar el cliente', 'hj-btn', () => opc.alCambiar(d.id)]]);
}

/** Pedidos de un cliente: elegirlo, el periodo y la lista. Devuelve { estado() } */
export function pintarPorCliente(cont, opc) {
  // Contenedor propio de esta llamada: si se vuelve a pintar sobre cont, este
  // se descarta con su escuchador y un toque nunca abre el pedido dos veces
  cont.innerHTML = '<div class="vp-por-cliente"></div>';
  const raiz = cont.firstElementChild;
  let lista = null;
  let elegido = opc.inicial?.elegido || null;   // { cuenta, nombre }
  let periodo = opc.inicial?.periodo || 'semana';
  let pedidoN = 0;

  raiz.addEventListener('click', e => {
    const b = e.target.closest('.cc-pedido');
    if (b) opc.alAbrir(b.dataset.id, { elegido, periodo });
  });

  function elegir() {
    elegido = null;
    pedidoN++;   // una respuesta que llegue tarde ya no pinta nada
    raiz.innerHTML = `
      <input type="search" class="cc-buscar vp-cli-buscar" placeholder="Cuenta o nombre del cliente" aria-label="Buscar cliente" autocomplete="off">
      <div class="cc-clientes"></div>`;
    const inp = raiz.querySelector('.vp-cli-buscar');
    const res = raiz.querySelector('.cc-clientes');
    const pintar = () => {
      if (!lista) { res.innerHTML = '<p class="cc-cargando">Cargando clientes…</p>'; return; }
      const enc = opc.buscar(lista, inp.value);
      res.innerHTML = enc.map(c => `<button type="button" class="cc-cli" data-cuenta="${esc(c.cuenta)}">
          <b>${esc(c.cuenta)}</b> ${esc(c.nombre)}</button>`).join('') ||
        `<p class="cc-nota">${sinAcentos(inp.value) ? 'Ningún cliente coincide.' : 'Escribí la cuenta o el nombre.'}</p>`;
    };
    inp.addEventListener('input', pintar);
    res.addEventListener('click', e => {
      const b = e.target.closest('.cc-cli');
      const c = b && lista?.find(x => x.cuenta === b.dataset.cuenta);
      if (c) { elegido = { cuenta: c.cuenta, nombre: c.nombre }; mostrar(); }
    });
    Promise.resolve().then(() => opc.clientes()).catch(() => []).then(l => { lista = l || []; if (inp.isConnected) pintar(); });
    pintar();
    if (esAncha()) inp.focus();
  }

  async function mostrar() {
    const mio = ++pedidoN;
    raiz.innerHTML = `
      <div class="vp-cli-elegido"><span><b>${esc(elegido.cuenta)}</b> · ${esc(elegido.nombre)}</span>
        <button type="button" class="vp-otro">Otro cliente</button></div>
      <div class="vp-periodos" role="group" aria-label="Período">${PERIODOS.map(([k, t]) =>
        `<button type="button" class="vp-per${k === periodo ? ' vp-per-act' : ''}" data-p="${k}" aria-pressed="${k === periodo}">${t}</button>`).join('')}</div>
      <div class="vp-res"><p class="cc-cargando">Buscando los pedidos…</p></div>`;
    raiz.querySelector('.vp-otro').addEventListener('click', elegir);
    raiz.querySelector('.vp-periodos').addEventListener('click', e => {
      const b = e.target.closest('.vp-per');
      if (b && b.dataset.p !== periodo) { periodo = b.dataset.p; mostrar(); }
    });
    avisarSiTarda(raiz.querySelector('.vp-res .cc-cargando'));
    let d;
    try { d = await llamar({ accion: 'pedidos_de_cliente', cuenta: elegido.cuenta, periodo }); } catch (e) { d = { ok: false, error: 'sin_conexion' }; }
    // Otro periodo u otro cliente mientras tanto, o esta pantalla ya se reemplazo
    const res = raiz.querySelector('.vp-res');
    if (mio !== pedidoN || !res || !raiz.isConnected) return;
    if (!d?.ok) { res.innerHTML = `<p class="cc-error">${esc(textoErrorVer(d?.error))}</p>`; return; }
    const ps = d.pedidos || [];
    const nombreP = ((PERIODOS.find(x => x[0] === periodo) || [])[1] || '').toLowerCase();
    res.innerHTML =
      (d.hayMas ? `<p class="cc-aviso">Se muestran los ${ps.length} más recientes de ${Number(d.total) || ps.length}.</p>` : '') +
      (ps.length ? `<div class="cc-lista">${ps.map(tarjetaPedido).join('')}</div>`
                 : `<p class="cc-nota">No hay pedidos de este cliente en el período elegido (${esc(nombreP)}).</p>`);
  }

  if (elegido) mostrar(); else elegir();
  return { estado: () => ({ elegido, periodo }) };
}

// Para otras entradas (el aviso de la tanda 2 abre un pedido con su linea resaltada)
window.VerPedido = { abrirVista };
