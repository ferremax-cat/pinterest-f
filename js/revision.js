/**
 * REVISION DE PEDIDOS
 *
 * El vendedor ve los pedidos que confirmaron sus clientes y todavia no
 * reviso. Al elegir uno, se carga en su carrito con el cliente seleccionado,
 * y al confirmar queda guardado como revision vinculada al original.
 */

let pendientes = [];
let reintentoPendientes = false;
// Tanda 3b-2: lo que manda pedidos_pendientes ademas de la lista (servidor v55).
// unificar: la bandeja agrupa por cliente solo si el servidor dice que Revisar
// abre todos sus pedidos juntos. diasGrupo: el titulo de la seccion de los
// antiguos. Sin los campos (servidor viejo): un pedido por fila y titulo sin numero
let unificar = false;
let diasGrupo = null;
// Tanda 10 (servidor v58): pedidos_pendientes manda descartar = true si sabe
// descartar y quien pregunta puede (admin o vendedor). Sin el campo, no hay boton
let descartar = false;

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
    if (d.ok) {
      pendientes = d.pedidos || [];
      unificar = d.unificar === true;
      diasGrupo = Number.isInteger(d.diasGrupo) && d.diasGrupo > 0 ? d.diasGrupo : null;
      descartar = d.descartar === true;
      ok = true;
    }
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
    // Con los demas iconos redondos, en su grupo; sin el grupo, como antes
    const grupo = nav.querySelector('.nav-redondos');
    const iconos = nav.querySelector('.iconos');
    if (grupo) grupo.appendChild(btn);
    else if (iconos) nav.insertBefore(btn, iconos);
    else nav.appendChild(btn);
    btn.addEventListener('click', tocarIcono);
  }

  const n = pendientes.length;
  const viejos = pendientes.filter(esAntiguo).length;
  btn.dataset.estado = n ? 'hay' : 'vacio';
  btn.title = n ? `${n} pedido${n !== 1 ? 's' : ''} de clientes para revisar` +
      (viejos ? ` (${viejos} ${diasGrupo ? `de más de ${diasGrupo} días` : `más viejo${viejos !== 1 ? 's' : ''}`})` : '')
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

// ---------- la bandeja en dos secciones (tanda 3b-2) ----------

/** De mas de diasGrupo dias (lo decide el servidor: antiguo). Una fecha ilegible tambien */
function esAntiguo(p) { return p.antiguo === true; }

function tituloViejos() {
  return diasGrupo ? `Pendientes de más de ${diasGrupo} días` : 'Pendientes más viejos';
}

const EST_SECCION = 'margin:12px 0 2px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.03em;';

function fechaFila(p) {
  const t = Date.parse(p.fecha);
  if (isNaN(t)) return 'fecha ilegible';
  return new Date(t).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/**
 * "hace N días": en un antiguo, siempre (en negrita); en los demas, desde los 2
 * dias, para que un pedido que espera se distinga sin cambiar el orden
 */
function textoHace(p, viejo) {
  if (!Number.isInteger(p.dias) || (!viejo && p.dias < 2)) return '';
  const t = p.dias === 1 ? 'hace 1 día' : `hace ${p.dias} días`;
  return ` · <span class="pp-hace" style="color:#b45309${viejo ? ';font-weight:700' : ''}">${t}</span>`;
}

const textoArticulos = p => `${p.lineas} artículo${p.lineas !== 1 ? 's' : ''}`;
const htmlNumero = p => p.numero ? `<b class="pp-numero">N° ${escTexto(p.numero)}</b> · ` : '';

/**
 * Las filas de "Para revisar": con unificar, una por cliente con todos sus
 * pedidos (del mas viejo al mas nuevo adentro), en el lugar de su pedido mas
 * nuevo; sin unificar (apagado o servidor viejo), una por pedido, como antes
 * de la 3b. La lista llega del mas nuevo al mas viejo
 */
function filasDeRecientes(lista) {
  if (!unificar) return lista.map(p => [p]);
  const por = new Map();
  lista.forEach(p => {
    const k = String(p.cliente);
    if (!por.has(k)) por.set(k, []);
    por.get(k).push(p);
  });
  // Adentro, del mas viejo al mas nuevo por fecha (como los abre el servidor); a
  // igual fecha, o sin fecha legible, se respeta el orden en que llegaron, al reves
  const t = p => { const x = Date.parse(p.fecha); return isNaN(x) ? Infinity : x; };
  return [...por.values()].map(ps => ps.slice().reverse().sort((a, b) => (t(a) - t(b)) || 0));
}

/**
 * Debajo de la fila, si alguno de sus pedidos ya esta abierto en el carrito de
 * esa cuenta (con algo cargado): cuales, y cuales llegaron despues. Se ve antes
 * de tocar Revisar. Mismo criterio que la guarda (estadoCarritoDe)
 */
function htmlAbierto(cuenta, ids) {
  const estado = estadoCarritoDe(cuenta, ids);
  if (estado !== 'mismo' && estado !== 'llegoOtro') return '';
  const abiertos = idsDe(window.Carrito.getOrigen(cuenta));
  const aca = ids.filter(x => abiertos.indexOf(x) >= 0);
  const nuevos = ids.filter(x => abiertos.indexOf(x) < 0);
  const nA = numerosDe(aca), nN = numerosDe(nuevos);
  let t = nA ? `Abierto en tu carrito: ${unirConY(nA)}` : 'Abierto en tu carrito';
  if (nuevos.length) {
    t += nN ? ` · ${unirConY(nN)} ${nuevos.length > 1 ? 'llegaron' : 'llegó'} después` : ' · llegó otro pedido después';
  }
  return `<p class="pp-abierto" style="margin:3px 0 0;font-size:12px;color:#1d4ed8">${escTexto(t)}</p>`;
}

/** Una fila: un pedido (como siempre) o los de un cliente juntos, con un solo Revisar */
function htmlFila(ps, opc = {}) {
  const p0 = ps[0];
  const ids = ps.map(p => String(p.id));
  const cuenta = String(p0.cliente);
  const prueba = ps.some(p => p.prueba) ? ' <b style="color:#b45309">· PRUEBA</b>' : '';
  // data-id: el mas viejo (el servidor arma el mismo grupo desde cualquiera);
  // data-ids: todos, para la guarda
  const boton = `<button class="rv-abrir" data-id="${escTexto(p0.id)}" data-ids="${escTexto(ids.join(','))}">Revisar</button>`;
  const abierto = htmlAbierto(cuenta, ids);
  if (ps.length === 1) {
    return `
      <div class="pp-fila${opc.viejo ? ' pp-viejo' : ''}">
        <div class="pp-desc">
          <p class="pp-nombre">${escTexto(p0.nombre)}${prueba}</p>
          <p class="pp-meta">${htmlNumero(p0)}${escTexto(cuenta)} · ${fechaFila(p0)} · ${textoArticulos(p0)}${textoHace(p0, opc.viejo)}</p>
          <p class="pp-precio" style="color:#111"><b>${fmt(p0.total)}</b></p>${abierto}${htmlDescartar(p0, cuenta)}
        </div>
        ${boton}
      </div>`;
  }
  // El total de la fila: la suma de sus pedidos, redondeada a centavos. Si alguno no trae
  // un total numerico no se muestra: mejor ningun numero que uno mal sumado
  const totales = ps.map(p => p.total);
  const total = totales.every(Number.isFinite)
    ? ` · <b class="pp-total-grupo" style="color:#111">${fmt(Math.round(totales.reduce((s, x) => s + x, 0) * 100) / 100)}</b>` : '';
  const lineas = ps.map(p => `
            <li class="pp-cli" data-id="${escTexto(p.id)}" style="margin:2px 0;font-size:12px;color:#4b5563">${htmlNumero(p)}${fechaFila(p)} · ${textoArticulos(p)} · <b style="color:#111">${fmt(p.total)}</b>${textoHace(p, false)}${htmlDescartar(p, cuenta, true)}</li>`).join('');
  return `
      <div class="pp-fila pp-grupo">
        <div class="pp-desc">
          <p class="pp-nombre">${escTexto(p0.nombre)}${prueba}</p>
          <p class="pp-meta">${escTexto(cuenta)} · ${ps.length} pedidos, se revisan juntos${total}</p>
          <ul class="pp-cli-lista" style="margin:3px 0 0;padding:0;list-style:none">${lineas}
          </ul>${abierto}
        </div>
        ${boton}
      </div>`;
}

// ---------- descartar un pedido del cliente (tanda 10) ----------

/** Admin y vendedor, con un servidor que sabe descartar. La oficina y el cliente nunca */
function puedeDescartar() {
  const rol = sessionStorage.getItem('authRol') || window.menuFuncionalidades?.usuarioActual?.rol || '';
  return descartar && (rol === 'admin' || rol === 'vendedor_estandar');
}

/** Ese pedido esta abierto en el carrito de su cuenta con algo cargado (el criterio de la guarda) */
function abiertoConAlgo(cuenta, id) {
  const C = window.Carrito;
  if (idsDe(C.getOrigen(cuenta)).indexOf(String(id)) < 0) return false;
  return C.leer(cuenta).length > 0 || C.porDecidir(cuenta).length > 0 ||
    (C.getAjustePedido(cuenta).observaciones || []).length > 0;
}

const EST_DESCARTAR = 'display:inline-block;margin-top:6px;padding:3px 10px;font-size:12px;line-height:1.3;' +
  'border-radius:6px;border:1px solid #9ca3af;background:#fff;color:#4b5563;cursor:pointer';
const EST_DESCARTAR_LINEA = 'margin-left:8px;padding:1px 8px;font-size:11px;line-height:1.3;' +
  'border-radius:6px;border:1px solid #9ca3af;background:#fff;color:#4b5563;cursor:pointer';
export const TEXTO_ABIERTO_DESCARTAR = 'Para descartarlo, primero dejalo sin revisar en tu carrito';

/**
 * El boton Descartar de un pedido de la fila (enLinea: en el renglon de un
 * grupo). Abierto en el carrito con algo cargado: en su lugar, como hacerlo.
 * '' si quien mira no puede descartar
 */
function htmlDescartar(p, cuenta, enLinea = false) {
  if (!puedeDescartar()) return '';
  if (abiertoConAlgo(cuenta, p.id)) {
    return `<span class="rv-descartar-no" style="display:block;margin-top:4px;font-size:11px;color:#6b7280">${TEXTO_ABIERTO_DESCARTAR}</span>`;
  }
  return `<button type="button" class="rv-descartar" data-id="${escTexto(p.id)}" style="${enLinea ? EST_DESCARTAR_LINEA : EST_DESCARTAR}">Descartar</button>`;
}

/** Los errores del descarte, en palabras. d: la respuesta (o { error: 'sin_conexion' }) */
export function textoErrorDescarte(d) {
  const e = d?.error;
  if (e === 'ya_revisado') {
    const n = d.revision ? ` en el N° ${d.revision}` : '';
    return `Ya se revisó${n}: descartar el pedido del cliente no frena esa revisión. Si no se va a preparar, consultá con la oficina.`;
  }
  if (e === 'no_autorizado' || e === 'rol_sin_permiso') return 'No podés descartar este pedido.';
  if (e === 'no_es_del_cliente') return 'Solo se descartan pedidos que mandó el cliente.';
  if (e === 'estado_ocupado') return 'Este pedido tiene otra marca en la planilla y no se puede descartar desde la app. Consultá con la oficina.';
  if (e === 'no_encontrado') return 'Ese pedido ya no está en la planilla.';
  if (e === 'token_invalido') return 'Tu sesión venció. Volvé a iniciar sesión y probá de nuevo.';
  return 'No se pudo confirmar el descarte. Probá de nuevo en un rato: si ya se había descartado, no pasa nada.';
}

/**
 * Un carrito vacio que quedo con ese pedido como origen (abandonado: la caja
 * vacia no tiene Vaciar): se le saca el origen, para que nada lo confirme
 * despues como revision de un pedido descartado. Con algo cargado no se llega
 * aca: el boton no esta (abiertoConAlgo)
 */
function soltarOrigenVacio(cuenta, id) {
  const C = window.Carrito;
  if (idsDe(C.getOrigen(cuenta)).indexOf(String(id)) < 0 || abiertoConAlgo(cuenta, id)) return;
  C.setOrigen('', null, cuenta);
}

/**
 * La confirmacion: definitiva y sin motivo. Cancelar tiene el foco; Escape o
 * tocar afuera tambien cancelan. Textos con textContent (vienen del servidor)
 */
function confirmarDescarte(id) {
  const p = pendientes.find(x => String(x.id) === String(id));
  if (!p) return;
  document.getElementById('rv-confirma-descartar')?.remove();
  const capa = document.createElement('div');
  capa.id = 'rv-confirma-descartar';
  capa.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9800;' +
    'display:flex;align-items:center;justify-content:center;padding:16px;';
  capa.innerHTML = `
    <div class="rv-conf-caja" role="dialog" aria-modal="true" style="background:#fff;border-radius:10px;max-width:400px;width:100%;padding:18px;box-shadow:0 8px 30px rgba(0,0,0,.3);box-sizing:border-box">
      <p class="rv-conf-titulo" style="margin:0 0 6px;font-size:16px;font-weight:700;color:#111"></p>
      <p class="rv-conf-detalle" style="margin:0 0 10px;font-size:13px;color:#4b5563"></p>
      <p class="rv-conf-texto" style="margin:0 0 16px;font-size:14px;line-height:1.45;color:#111">El pedido sale de la bandeja y <b>no se va a preparar</b>. <b>Es definitivo: no se puede deshacer desde la app.</b> El cliente no recibe ningún aviso.</p>
      <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap">
        <button type="button" class="rv-conf-cancelar" style="padding:8px 14px;border-radius:6px;border:1px solid #9ca3af;background:#fff;color:#111;font-size:14px;cursor:pointer">Cancelar</button>
        <button type="button" class="rv-conf-descartar" style="padding:8px 14px;border-radius:6px;border:none;background:#dc2626;color:#fff;font-size:14px;font-weight:700;cursor:pointer">Descartar definitivamente</button>
      </div>
    </div>`;
  capa.querySelector('.rv-conf-titulo').textContent = p.numero ? `¿Descartar el pedido N° ${p.numero}?` : '¿Descartar este pedido del cliente?';
  capa.querySelector('.rv-conf-detalle').textContent =
    `${p.nombre || ''} · cuenta ${p.cliente} · ${textoArticulos(p)} · ${fmt(p.total)}`;
  document.body.appendChild(capa);

  const alTeclado = e => { if (e.key === 'Escape') { e.stopPropagation(); cerrar(); } };
  function cerrar() { capa.remove(); document.removeEventListener('keydown', alTeclado, true); }
  document.addEventListener('keydown', alTeclado, true);
  capa.addEventListener('click', e => { if (e.target === capa) cerrar(); });
  const cancelar = capa.querySelector('.rv-conf-cancelar');
  cancelar.addEventListener('click', cerrar);
  const si = capa.querySelector('.rv-conf-descartar');
  si.addEventListener('click', () => ejecutarDescarte(p, cerrar, si, cancelar));
  cancelar.focus();
}

/** Descarta en el servidor, cierra la confirmacion y vuelve a pintar la bandeja con el resultado */
async function ejecutarDescarte(p, cerrar, si, cancelar) {
  si.disabled = cancelar.disabled = true;
  si.textContent = 'Descartando…';
  let d;
  try {
    d = await window.Api.llamar({ accion: 'descartar_pedido', token: sessionStorage.getItem('authToken'), id: p.id });
  } catch (e) {
    d = { ok: false, error: 'sin_conexion' };
  }
  cerrar();
  let aviso;
  if (d?.ok) {
    soltarOrigenVacio(String(p.cliente), p.id);
    const n = d.numero || p.numero;
    aviso = { texto: n ? `Pedido N° ${n} descartado` : 'Pedido descartado', tipo: 'ok' };
  } else {
    console.warn('[Revision] No se pudo descartar:', d?.error);
    aviso = { texto: textoErrorDescarte(d), tipo: 'error' };
  }
  const ok = await consultarPendientes();
  if (document.getElementById('panel-revision')) abrirPanel({ error: !ok, aviso });
}

/** Arriba de la lista: el resultado de un descarte (o de abrir uno ya descartado) */
function htmlAvisoDescarte(aviso) {
  if (!aviso) return '';
  const color = aviso.tipo === 'ok' ? 'background:#ecfdf5;color:#065f46' : 'background:#fef2f2;color:#991b1b';
  return `<p class="rv-aviso-descarte" data-tipo="${aviso.tipo}" style="margin:0 0 8px;padding:8px 10px;border-radius:6px;font-size:13px;${color}"></p>`;
}

/**
 * opc.buscando: la consulta esta en curso; opc.error: no se pudo consultar (se ve la lista de antes).
 * opc.aviso (tanda 10): { texto, tipo: 'ok' | 'error' } del ultimo descarte
 */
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

  // Tanda 3b-2: dos secciones. Arriba los que se pueden revisar juntos (por
  // cliente, si el servidor unifica), en el orden de siempre (del mas nuevo al
  // mas viejo: el vendedor busca al cliente, no recorre la lista). Abajo, aparte,
  // los de mas de diasGrupo dias, uno por fila y del mas viejo al mas nuevo, para
  // que no queden mezclados y dormidos. Sin antiguos, no hay titulos: como antes
  const recientes = pendientes.filter(p => !esAntiguo(p));
  const viejos = pendientes.filter(esAntiguo)
    .sort((a, b) => (Number.isInteger(b.dias) ? b.dias : -1) - (Number.isInteger(a.dias) ? a.dias : -1));
  const filasRecientes = filasDeRecientes(recientes).map(ps => htmlFila(ps)).join('');
  const filasViejos = viejos.map(p => htmlFila([p], { viejo: true })).join('');
  const filas = !viejos.length ? `<div class="pp-sec pp-sec-recientes">${filasRecientes}</div>`
    : (recientes.length ? `<div class="pp-sec pp-sec-recientes"><p class="pp-seccion" style="${EST_SECCION}color:#374151">Para revisar</p>${filasRecientes}</div>` : '') +
      `<div class="pp-sec pp-sec-viejos"><p class="pp-seccion" style="${EST_SECCION}color:#b45309">${escTexto(tituloViejos())}</p>${filasViejos}</div>`;

  cont.innerHTML = `
    <div class="pp-caja">
      <div class="pp-cab">
        <div>
          <p class="pp-titulo">Pedidos para revisar</p>
          <p class="pp-sub">${sub}</p>
        </div>
        <button class="pp-cerrar">&times;</button>
      </div>
      ${htmlAvisoDescarte(opc.aviso)}${aviso}${vacio}<div class="pp-lista">${filas}</div>
    </div>`;

  cont.dataset.estado = opc.buscando ? 'buscando' : opc.error ? 'error' : 'listo';
  document.body.appendChild(cont);

  cont.addEventListener('click', (e) => { if (e.target === cont) cont.remove(); });
  cont.querySelector('.pp-cerrar').addEventListener('click', () => cont.remove());
  cont.querySelectorAll('.rv-abrir').forEach(b => {
    b.addEventListener('click', () => revisar(b.dataset.id, b));
  });
  const avisoDesc = cont.querySelector('.rv-aviso-descarte');
  if (avisoDesc) avisoDesc.textContent = opc.aviso.texto;
  cont.querySelectorAll('.rv-descartar').forEach(b => {
    b.addEventListener('click', () => confirmarDescarte(b.dataset.id));
  });
  // Tanda 16: mientras se busca, la lista es la de antes y puede tener pedidos que
  // otro ya reviso o descarto: no se toca hasta que llega la nueva (tocarIcono
  // vuelve a dibujar el panel). Con la lista de antes por una consulta fallida
  // quedan activos: el servidor ya protege, y si no, no se podria trabajar
  if (opc.buscando) {
    cont.querySelectorAll('.rv-abrir, .rv-descartar').forEach(b => {
      b.disabled = true;
      b.title = 'Buscando pedidos nuevos…';
      if (b.classList.contains('rv-descartar')) { b.style.opacity = '0.5'; b.style.cursor = 'wait'; }
    });
  }
}

/** Tanda 16 (servidor v59): el aviso de un pedido que otro ya reviso. d: la respuesta de pedido_detalle */
export function textoYaRevisado(d) {
  const n = d?.revision === undefined || d?.revision === null ? '' : String(d.revision).trim();
  return n ? `Este pedido ya se revisó en el N° ${n}: salió de la bandeja.`
    : 'Este pedido ya tiene una revisión: salió de la bandeja.';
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
 *  - 'llegoOtro' (3b-2): la fila trae pedidos ya abiertos y otros que llegaron
 *    despues de abrirlos, con articulos cargados. No se abre el carrito en
 *    silencio (el nuevo quedaria afuera sin que nadie lo vea) ni se recarga
 *    (pisaria lo que cambio el vendedor): se avisa;
 *  - '': se puede cargar. Un origen con el carrito vacio se toma como
 *    abandonado: quitar las lineas con la X no borra el origen y la caja vacia
 *    no tiene Vaciar, asi que bloquear ahi dejaria al vendedor sin salida
 * ids: los pedidos de la fila (uno, o los de un cliente juntos), lista o 'a,b'
 */
function estadoCarritoDe(cuenta, ids) {
  const C = window.Carrito;
  if (C.getPendiente(cuenta)) return 'pendiente';
  const actual = C.getOrigen(cuenta);
  if (!actual) return '';
  // Tanda 3b-1: lo pedido mas de una vez (por decidir o en "No llevar") tambien
  // es algo cargado, aunque no este en el carrito
  const conArticulos = C.leer(cuenta).length > 0 || C.porDecidir(cuenta).length > 0;
  // El origen puede ser una lista (pedidos abiertos juntos): tocar Revisar en
  // cualquiera de ellos solo abre el carrito
  const abiertos = idsDe(actual);
  const fila = Array.isArray(ids) ? ids.map(String) : idsDe(ids);
  const yaAbiertos = fila.filter(x => abiertos.indexOf(x) >= 0).length;
  if (fila.length && yaAbiertos === fila.length) return conArticulos ? 'mismo' : '';
  if (yaAbiertos) return conArticulos ? 'llegoOtro' : '';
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
function avisarBloqueo(motivo, cuenta, boton, ids = []) {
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
    : motivo === 'llegoOtro' ? textoLlegoOtro(abiertos, ids)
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

/**
 * 3b-2: un pedido del cliente llego despues de abrir los demas. Los numeros
 * salen de la bandeja (numerosDe); si falta alguno, texto sin numeros
 */
function textoLlegoOtro(abiertos, ids) {
  const nuevos = idsDe(ids).filter(x => abiertos.indexOf(x) < 0);
  const nN = numerosDe(nuevos), nA = numerosDe(abiertos);
  const salida = 'o dejala sin revisar y volvé a abrir para revisarlos todos juntos.';
  if (!nN || !nA) {
    return 'Llegó otro pedido de este cliente después de que abriste la revisión. Confirmá la revisión abierta ' +
      'y el nuevo queda en la bandeja para revisarlo después, ' + salida;
  }
  const varios = nuevos.length > 1;
  return `${varios ? `Los pedidos N° ${unirConY(nN)} llegaron` : `El pedido N° ${nN[0]} llegó`} después de que abriste ` +
    `${unirConY(nA)}. Confirmá la revisión abierta y ${unirConY(nN)} ${varios ? 'quedan' : 'queda'} en la bandeja para ` +
    `${varios ? 'revisarlos' : 'revisarlo'} después, ${salida}`;
}

/** Aplica la guarda: true si ya se resolvio (aviso o carrito abierto) y no hay que cargar */
async function resueltoPorGuarda(cuenta, ids, boton) {
  const estado = estadoCarritoDe(cuenta, ids);
  if (estado === 'pendiente' || estado === 'otro' || estado === 'llegoOtro') { avisarBloqueo(estado, cuenta, boton, ids); return true; }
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
  // 3b-2: todos los pedidos de la fila (los de un cliente juntos), para la guarda
  const ids = idsDe(boton?.dataset?.ids || id);
  if (enLista && await resueltoPorGuarda(String(enLista.cliente), ids, boton)) return;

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
    // Tanda 10: lo descartaron mientras la bandeja estaba abierta
    if (!d.ok && d.error === 'descartado') {
      boton.disabled = false;
      boton.textContent = 'Revisar';
      const ok = await consultarPendientes();
      if (document.getElementById('panel-revision')) {
        abrirPanel({ error: !ok, aviso: { texto: 'Este pedido ya se descartó: salió de la bandeja.', tipo: 'error' } });
      }
      return;
    }
    // Tanda 16 (servidor v59): otro ya lo reviso (bandeja vieja). No se carga nada
    // y el carrito no se toca: lo mismo que con uno descartado, con su texto
    if (!d.ok && d.error === 'ya_revisado') {
      boton.disabled = false;
      boton.textContent = 'Revisar';
      const ok = await consultarPendientes();
      if (document.getElementById('panel-revision')) {
        abrirPanel({ error: !ok, aviso: { texto: textoYaRevisado(d), tipo: 'error' } });
      }
      return;
    }
    if (!d.ok) throw new Error(d.error);

    // La fila ya no esta en la lista (se actualizo con el panel abierto): la
    // guarda con la cuenta del pedido, antes de tocar el carrito
    if (!enLista && await resueltoPorGuarda(String(d.cliente), ids, boton)) {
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