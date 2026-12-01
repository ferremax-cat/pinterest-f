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

async function revisar(id, boton) {
  boton.disabled = true;
  boton.textContent = 'Cargando...';

  try {
    const d = await window.Api.llamar({
      accion: 'pedido_detalle',
      token: sessionStorage.getItem('authToken'),
      id
    });
    if (!d.ok) throw new Error(d.error);

    // Seleccionar el cliente igual que desde el buscador: lista, barra y cupo
    await window.busquedaClientes.seleccionarCliente(d.cliente);

    // Traer los productos a memoria antes de cargarlos
    await window.productManager.loadSpecificProducts(d.lineas.map(l => l.sku));

    for (const l of d.lineas) {
      const previa = window.Carrito.cantidadDe(l.sku);
      window.Carrito.agregar(l.sku, l.cantidad);
      if (previa && previa !== l.cantidad) window.Carrito.marcarPrevia(l.sku, previa);
    }

    window.Carrito.setOrigen(id, d.lineas.map(l => String(l.sku).trim().toUpperCase()));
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

window.Revision = { consultarPendientes, abrirPanel };