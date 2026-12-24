// PRUEBA DE PUNTA A PUNTA DE "DESCARTAR" UN PEDIDO DEL CLIENTE (tanda 10), con jsdom,
// la app real (api.js, sesion.js, carrito.js, carrito-panel.js, revision.js y lo que
// importan) y el Codigo.gs real cargado con servidor_simulado.cjs.
// - el boton en la bandeja: uno por pedido (en la fila de uno, debajo del total; en
//   la de un grupo, al final de cada renglon), solo admin y vendedor y solo con un
//   servidor que lo sabe (descartar en pedidos_pendientes). La oficina no tiene
//   bandeja ni boton;
// - abierto en el carrito con algo cargado: sin boton, con como hacerlo; un carrito
//   vacio que quedo con ese origen se suelta al descartar;
// - la confirmacion: numero, cliente, cuenta, articulos y total, que es definitivo,
//   que el cliente no se entera; Cancelar (con el foco), Escape y tocar afuera no
//   llaman al servidor;
// - descartar: la columna O con la gramatica de esAnulado, la bandeja y el contador
//   al dia, el aviso; los errores (ya revisado mientras tanto, sin conexion);
// - Revisar un pedido que ya se descarto (bandeja vieja): avisa y no carga nada;
// - el carrito con una revision cuyo pedido se descarto mientras tanto
//   (origen_descartado): bloqueado sin borrar nada, con su texto y Volver al carrito.
// Uso, desde la raiz del proyecto: node test/pedidos/prueba_descartar.mjs
import { createRequire } from 'module';
import { RAIZ, JSDOM, prepararModulos } from './preparar.mjs';

const require = createRequire(import.meta.url);
const { crearServidor } = require('./servidor_simulado.cjs');

const log = console.log.bind(console);
let ok = 0, fallas = 0;
const ver = (nombre, cond, extra = '') => { if (cond) ok++; else { fallas++; log('FALLA:', nombre, extra); } };
process.on('uncaughtException', e => { log('FALLA: la prueba se corto con un error de JavaScript:', e?.stack || e); log(`${ok}/${ok + fallas + 1} pruebas bien`); process.exit(1); });
process.on('unhandledRejection', e => { log('FALLA: promesa rechazada sin atender:', e?.stack || e); log(`${ok}/${ok + fallas + 1} pruebas bien`); process.exit(1); });
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };
const dormir = ms => new Promise(r => setTimeout(r, ms));
const esperar = async (cond, topeMs = 6000) => {
  const desde = Date.now();
  while (Date.now() - desde < topeMs) { if (cond()) return true; await dormir(20); }
  return !!cond();
};
for (const k of ['log', 'info', 'debug']) console[k] = () => {};
const avisoConsola = console.warn; console.warn = () => {};

// ---------- servidor ----------
const srv = crearServidor();
const USUARIOS = [['codigo', 'clave', 'nombre', 'rol', 'activo'],
  ['100', '100', 'Ferreteria Cien', 'cliente_estandar', 'SI'], ['200', '200', 'Ferreteria Doscientos', 'cliente_estandar', 'SI'],
  ['V1', 'V1', 'Vendedor Uno', 'vendedor_estandar', 'SI'], ['AD', 'AD', 'Admin', 'admin', 'SI'], ['OF', 'OF', 'Oficina', 'oficina', 'SI']];
const FINANZAS = [['cuenta', 'nombre', 'vendedor', 'saldo', 'compro_mes', 'pg_prom_3m', 'pago_mes', 'cupo_mes', 'ult_operacion', 'revendedor'],
  ['100', 'Ferreteria Cien', 'V1', 0, 0, 0, 0, 1000000, '', 'NO'], ['200', 'Ferreteria Doscientos', 'V1', 0, 0, 0, 0, 1000000, '', 'NO']];
srv.reiniciar({
  usuarios: JSON.parse(JSON.stringify(USUARIOS)), finanzas: JSON.parse(JSON.stringify(FINANZAS)),
  config: [['clave', 'valor'], ['cuenta_prueba', '999'], ['cuentas_alta', '157,158,159'], ['descuentos_total', '5,7'],
    ['clientes_carrito', '100,200'], ['unificar_pedidos', 'si'], ['avisos_pedidos', 'si']]
});
const token = clave => srv.post({ accion: 'login', clave }).token;
const linea = ([sku, cantidad]) => ({ sku, nombre: 'Articulo ' + sku, cantidad, listaAplicada: 'D',
  mecanismo: 'lista_cliente', precioBase: 100, precio: 100, subtotal: 100 * cantidad });
const pedidoDe = (id, cuenta, ls, extra = {}) => ({ id, cliente: cuenta, lista: 'D', canal: 'app',
  totalBruto: 100 * ls.reduce((a, x) => a + x[1], 0), totalNeto: 100 * ls.reduce((a, x) => a + x[1], 0), lineas: ls.map(linea), ...extra });
const delCliente = (id, cuenta, ls) => srv.post({ accion: 'guardar_pedido', token: token(cuenta), pedido: pedidoDe(id, cuenta, ls) });
const filaSrv = id => srv.estado.hojas.pedidos_cabecera.find(r => r[0] === id);
const ENC = srv.estado.hojas.pedidos_cabecera[0];
const estadoSrv = id => filaSrv(id)?.[ENC.indexOf('estado')];
const numSrv = {};
// 100: dos pedidos (un grupo); 200: tres sueltos que se descartan de a uno
[['g-1', '100', [['P001', 1]]], ['g-2', '100', [['P002', 2]]], ['s-1', '200', [['P003', 3]]]]
  .forEach(([id, c, ls]) => { numSrv[id] = delCliente(id, c, ls).numero; });

// ---------- catalogo ----------
const catalogo = Object.fromEntries(['P001', 'P002', 'P003'].map(c => [c, { name: 'Articulo ' + c, category: 'x', bulk: 1, prices: { D: 100, E: 90, F: 80 } }]));
const MODULOS = ['api.js', 'registro-fallos.js', 'sesion.js', 'config.js', 'carrito.js', 'datos-catalogo.js', 'carrito-panel.js',
  'observaciones.js', 'hoja.js', 'habituales.js', 'historial-cliente.js', 'alta-cliente.js', 'revision.js', 'promo-panel.js',
  'mis-pedidos-cliente.js', 'ver-pedido.js'];

// ---------- una pagina nueva (modulos nuevos, ventana nueva) del personal ----------
// clave: V1 (vendedor), AD (admin) u OF (oficina). ctl.cambiarPendientes(resp): cambia la
// respuesta de pedidos_pendientes (un servidor viejo, sin descartar). ctl.fallarDescartar:
// descartar_pedido no llega (sin conexion)
async function pagina(clave, rol) {
  const importar = prepararModulos(MODULOS);
  const dom = new JSDOM(`<!doctype html><html><body>
    <nav><input type="text" placeholder="Buscar"><div class="iconos"></div></nav>
  </body></html>`, { url: 'https://ferremax.test/catalogo.html', pretendToBeVisual: true });
  const w = dom.window;
  for (const k of ['window', 'document', 'sessionStorage', 'localStorage', 'CustomEvent', 'Event', 'HTMLElement', 'Node',
    'getComputedStyle', 'requestAnimationFrame', 'FormData', 'KeyboardEvent'])
    globalThis[k] = k === 'window' ? w : w[k];
  w.CSS = w.CSS || {}; w.CSS.escape = w.CSS.escape || (s => String(s).replace(/["\\]/g, '\\$&')); globalThis.CSS = w.CSS;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  for (const k of ['Element', 'HTMLElement']) w[k].prototype.scrollIntoView = function () {};

  localStorage.setItem('clientData', JSON.stringify({ account: clave, priceList: 'D' }));
  w.menuFuncionalidades = { usuarioActual: { clave, rol } };
  sessionStorage.setItem('authRol', rol);
  const l = srv.post({ accion: 'login', clave });
  sessionStorage.setItem('authToken', l.token); sessionStorage.setItem('authVence', String(l.vence));
  sessionStorage.setItem('authCodigo', l.codigo);

  const llamadas = [];
  const ctl = { cambiarPendientes: null, fallarDescartar: false, cuerpos: [] };
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('script.google.com')) {
      if ((init.method || 'GET') === 'POST') {
        const body = JSON.parse(init.body);
        llamadas.push(body.accion);
        ctl.cuerpos.push(body);
        if (body.accion === 'descartar_pedido' && ctl.fallarDescartar) throw new Error('sin conexion (simulada)');
        const resp = srv.post(body);
        if (body.accion === 'pedidos_pendientes' && ctl.cambiarPendientes && resp.ok) ctl.cambiarPendientes(resp);
        return { ok: true, text: async () => JSON.stringify(resp), json: async () => resp };
      }
      const p = Object.fromEntries(new URL(u).searchParams);
      llamadas.push('GET ' + p.accion);
      const resp = srv.get(p);
      return { ok: true, json: async () => resp, text: async () => JSON.stringify(resp) };
    }
    if (u.includes('formResponse')) return { ok: true };
    return { ok: true, json: async () => (u.includes('imagenes') ? { images: {} } : catalogo) };
  };

  let cuentaVista = null;
  w.Precios = { getClienteVista: () => (cuentaVista ? { cuenta: cuentaVista, lista: 'D', nombre: 'Cliente ' + cuentaVista } : null),
    precioLista: s => (catalogo[s] ? 100 : null), repintarTodos() {}, pintarCinta() {} };
  w.productManager = { getProduct: s => (catalogo[s] ? { nombre: catalogo[s].name, bulto: 1, precios: catalogo[s].prices, precio: 100 } : null),
    loadSpecificProducts: async () => ({}) };
  w.productManagerInstance = { loadSpecificProducts: async () => ({}) };
  w.busquedaClientes = { seleccionarCliente: async c => { cuentaVista = String(c); document.dispatchEvent(new CustomEvent('cliente:cambio')); } };

  for (const m of ['api.js', 'registro-fallos.js', 'sesion.js', 'carrito.js', 'carrito-panel.js', 'revision.js', 'promo-panel.js']) await importar(m);
  await tick();
  await dormir(3300);   // la consulta del arranque de revision.js (a los 3 s)
  await tick(10);
  const Q = s => document.querySelector(s), QQ = s => [...document.querySelectorAll(s)];
  const bandeja = async () => { Q('#panel-revision')?.remove(); Q('#btn-revision')?.click();
    return esperar(() => Q('#panel-revision')?.dataset.estado === 'listo'); };
  return { w, Q, QQ, llamadas, ctl, bandeja,
    botones: () => QQ('#panel-revision .rv-descartar').map(b => b.dataset.id),
    boton: id => QQ('#panel-revision .rv-descartar').find(b => b.dataset.id === id) || null,
    conf: () => Q('#rv-confirma-descartar'),
    aviso: () => Q('#panel-revision .rv-aviso-descarte'),
    idsBandeja: () => QQ('#panel-revision .rv-abrir').flatMap(b => (b.dataset.ids || b.dataset.id).split(',')),
    numeroIcono: () => Q('#btn-revision .rv-numero')?.textContent ?? '' };
}

// =================== el vendedor ===================
let p = await pagina('V1', 'vendedor_estandar');
ver('(premisa) la bandeja del vendedor con los tres pedidos', await p.bandeja() &&
  JSON.stringify(p.idsBandeja().sort()) === '["g-1","g-2","s-1"]', JSON.stringify(p.idsBandeja()));

// ---- el boton
ver('un Descartar por pedido (tambien en el grupo, uno por renglon)', JSON.stringify(p.botones().sort()) === '["g-1","g-2","s-1"]',
  JSON.stringify(p.botones()));
const filaS1 = p.boton('s-1')?.closest('.pp-fila');
ver('fila de un pedido: el boton dentro de la descripcion, debajo del total; Revisar sigue igual',
  !!filaS1 && p.boton('s-1').parentElement.classList.contains('pp-desc') &&
  p.boton('s-1').previousElementSibling?.classList.contains('pp-precio') &&
  filaS1.querySelectorAll('.rv-abrir').length === 1 && filaS1.querySelector('.rv-abrir').textContent === 'Revisar');
ver('fila del grupo: el boton al final de cada renglon', ['g-1', 'g-2'].every(id =>
  p.boton(id)?.closest('li.pp-cli')?.dataset.id === id && p.boton(id) === p.boton(id).parentElement.lastElementChild));
ver('el boton dice Descartar, sin mas', p.botones().every(id => p.boton(id).textContent === 'Descartar'));

// ---- la confirmacion, y cancelar de tres maneras: no llama al servidor
const llamadasDescartar = () => p.llamadas.filter(a => a === 'descartar_pedido').length;
p.boton('s-1').click();
let c = p.conf();
const titulo = () => c?.querySelector('.rv-conf-titulo')?.textContent;
const detalle = () => c?.querySelector('.rv-conf-detalle')?.textContent;
const texto = () => c?.querySelector('.rv-conf-texto')?.textContent;
ver('la confirmacion: "¿Descartar el pedido N° CLI-…?"', titulo() === `¿Descartar el pedido N° ${numSrv['s-1']}?`, titulo());
ver('... con el cliente, la cuenta, los articulos y el total', detalle() === 'Ferreteria Doscientos · cuenta 200 · 1 artículo · $300', detalle());
ver('... dice que no se va a preparar', /El pedido sale de la bandeja y no se va a preparar\./.test(texto()), texto());
ver('... dice que es definitivo y que no se deshace desde la app', /Es definitivo: no se puede deshacer desde la app\./.test(texto()), texto());
ver('... dice que el cliente no recibe ningun aviso', /El cliente no recibe ningún aviso\./.test(texto()), texto());
ver('... flota encima de la bandeja', c?.style.position === 'fixed' && Number(c.style.zIndex) > 9700);
ver('... botones Cancelar y Descartar definitivamente (en rojo), el foco en Cancelar',
  c?.querySelector('.rv-conf-cancelar')?.textContent === 'Cancelar' && c?.querySelector('.rv-conf-descartar')?.textContent === 'Descartar definitivamente' &&
  /220, 38, 38|#dc2626/.test(c?.querySelector('.rv-conf-descartar')?.style.background) && document.activeElement === c?.querySelector('.rv-conf-cancelar'));
c.querySelector('.rv-conf-cancelar').click();
await tick(4);
ver('Cancelar: se cierra y no llama al servidor', !p.conf() && llamadasDescartar() === 0 && estadoSrv('s-1') === 'recibido');
p.boton('s-1').click();
document.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Escape' }));
await tick(4);
ver('Escape: se cierra y no llama al servidor; la bandeja sigue abierta', !p.conf() && llamadasDescartar() === 0 && !!p.Q('#panel-revision'));
p.boton('s-1').click();
p.conf().dispatchEvent(new p.w.MouseEvent('click', { bubbles: true }));
await tick(4);
ver('tocar afuera: se cierra y no llama al servidor', !p.conf() && llamadasDescartar() === 0 && estadoSrv('s-1') === 'recibido');

// ---- descartar
const iconoAntes = p.numeroIcono();
p.boton('s-1').click();
p.conf().querySelector('.rv-conf-descartar').click();
ver('Descartar definitivamente: una llamada con ese id', await esperar(() => llamadasDescartar() === 1) &&
  p.ctl.cuerpos.find(x => x.accion === 'descartar_pedido')?.id === 's-1');
ver('... la bandeja vuelve a pintarse con el aviso', await esperar(() => p.aviso()?.textContent === `Pedido N° ${numSrv['s-1']} descartado`) &&
  p.aviso().dataset.tipo === 'ok', p.aviso()?.textContent);
ver('... la columna O con la gramatica de esAnulado', /^Anulado: descartado desde la app por V1 el \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/.test(estadoSrv('s-1')),
  estadoSrv('s-1'));
ver('... salio de la bandeja; los otros siguen', !p.idsBandeja().includes('s-1') && p.idsBandeja().includes('g-1') && p.idsBandeja().includes('g-2'));
ver('... el contador del icono bajo uno', Number(p.numeroIcono()) === Number(iconoAntes) - 1, iconoAntes + ' -> ' + p.numeroIcono());
ver('... la confirmacion ya no esta', !p.conf());

// ---- un renglon del grupo
p.boton('g-2').click();
p.conf().querySelector('.rv-conf-descartar').click();
ver('descartar un pedido del grupo: queda el otro, en una fila sola', await esperar(() => p.aviso()?.textContent === `Pedido N° ${numSrv['g-2']} descartado`) &&
  JSON.stringify(p.idsBandeja()) === '["g-1"]' && !p.Q('#panel-revision .pp-grupo'), JSON.stringify(p.idsBandeja()));

// ---- abierto en el carrito con algo cargado: sin boton
const C = p.w.Carrito;
p.Q('#panel-revision .rv-abrir[data-id="g-1"]').click();
ver('(premisa) Revisar g-1 lo carga en el carrito', await esperar(() => C.getOrigen('100') === 'g-1' && C.leer('100').length === 1));
p.Q('#carrito-panel .cp-cerrar')?.click();
delCliente('g-3', '100', [['P003', 1]]);
numSrv['g-3'] = filaSrv('g-3') && srv.post({ accion: 'pedidos_pendientes', token: token('V1') }).pedidos.find(x => x.id === 'g-3')?.numero;
await p.bandeja();
const filaG = p.Q('#panel-revision .pp-cli[data-id="g-1"]') || p.Q('#panel-revision .rv-abrir[data-ids*="g-1"]')?.closest('.pp-fila');
ver('abierto en tu carrito con algo cargado: sin boton para ese pedido', !p.boton('g-1') &&
  (filaG?.textContent || '').includes('Para descartarlo, primero dejalo sin revisar en tu carrito'), filaG?.textContent);
ver('... el que llego despues si tiene boton', !!p.boton('g-3'));

// ---- Dejar sin revisar (vaciar) y el boton vuelve
C.vaciar('100'); C.setOrigen('', null, '100');
// Un carrito vacio que quedo con ese origen (abandonado): el boton esta, y al descartar se suelta el origen
C.setOrigen('g-1', ['P001'], '100');
await p.bandeja();
ver('carrito vacio con ese origen: el boton esta', !!p.boton('g-1'));
p.boton('g-1').click();
p.conf().querySelector('.rv-conf-descartar').click();
ver('... al descartar, el carrito suelta el origen', await esperar(() => p.aviso()?.dataset.tipo === 'ok' && C.getOrigen('100') === '') &&
  ctlAnulado('g-1'), C.getOrigen('100'));
function ctlAnulado(id) { return /^Anulado: descartado desde la app por V1/.test(estadoSrv(id)); }

// ---- ya revisado mientras la bandeja estaba abierta
delCliente('r-1', '200', [['P001', 2]]);
await p.bandeja();
ver('(premisa) r-1 en la bandeja con su boton', !!p.boton('r-1'));
const rev = srv.post({ accion: 'guardar_pedido', token: token('AD'), pedido: pedidoDe('rev-r1', '200', [['P001', 2]], { idOrigen: 'r-1', revision: 1 }) });
ver('(premisa) otro lo revisa mientras tanto', rev.ok === true, JSON.stringify(rev));
p.boton('r-1').click();
p.conf().querySelector('.rv-conf-descartar').click();
ver('descartar uno ya revisado: el aviso dice en que revision quedo y que no frena nada',
  await esperar(() => p.aviso()?.dataset.tipo === 'error') &&
  p.aviso().textContent === `Ya se revisó en el N° ${rev.numero}: descartar el pedido del cliente no frena esa revisión. Si no se va a preparar, consultá con la oficina.`,
  p.aviso()?.textContent);
ver('... no se escribio nada y la bandeja se actualizo (ya no esta)', estadoSrv('r-1') === 'recibido' && !p.idsBandeja().includes('r-1'));

// ---- sin conexion
delCliente('r-2', '200', [['P002', 1]]);
await p.bandeja();
p.ctl.fallarDescartar = true;
p.boton('r-2').click();
p.conf().querySelector('.rv-conf-descartar').click();
// api.js reintenta tres veces, con esperas, antes de dar el error (descartar dos veces no hace dano: yaEstaba)
ver('sin conexion: aviso de error, el pedido sigue', await esperar(() => p.aviso()?.dataset.tipo === 'error', 20000) &&
  /No se pudo confirmar el descarte/.test(p.aviso().textContent) && p.idsBandeja().includes('r-2') && estadoSrv('r-2') === 'recibido',
  p.aviso()?.textContent);
p.ctl.fallarDescartar = false;

// ---- Revisar un pedido que ya se descarto (bandeja vieja)
await p.bandeja();
ver('(premisa) lo descarta otro (un admin) con la bandeja abierta', srv.post({ accion: 'descartar_pedido', token: token('AD'), id: 'r-2' }).ok === true);
p.Q('#panel-revision .rv-abrir[data-id="r-2"]').click();
ver('Revisar uno ya descartado: avisa y no carga nada', await esperar(() => p.aviso()?.textContent === 'Este pedido ya se descartó: salió de la bandeja.') &&
  C.leer('200').length === 0 && C.getOrigen('200') === '' && !p.idsBandeja().includes('r-2'), p.aviso()?.textContent);

// ---- el carrito: el pedido se descarto mientras se revisaba
delCliente('x-1', '200', [['P003', 2]]);
await p.bandeja();
p.Q('#panel-revision .rv-abrir[data-id="x-1"]').click();
ver('(premisa) x-1 cargado en el carrito', await esperar(() => C.getOrigen('200') === 'x-1' && C.leer('200').length === 1));
const numX1 = srv.post({ accion: 'descartar_pedido', token: token('AD'), id: 'x-1' }).numero;
const filasAntes = srv.estado.hojas.pedidos_cabecera.length, linAntes = srv.estado.hojas.pedidos_lineas.length;
p.Q('#carrito-panel .cp-confirmar').click();
const panel = () => p.Q('#carrito-panel');
ver('confirmar la revision de un pedido descartado: Confirmación pendiente con su texto',
  await esperar(() => /se descartó mientras lo revisabas/.test(panel()?.textContent || '')) &&
  panel().textContent.includes(`El pedido del cliente N° ${numX1} se descartó mientras lo revisabas y esta revisión no se guardó.`) &&
  panel().textContent.includes('Tocá «Volver al carrito» y después «Dejar sin revisar».'), panel()?.textContent.slice(0, 400));
ver('... el servidor no escribio nada', srv.estado.hojas.pedidos_cabecera.length === filasAntes && srv.estado.hojas.pedidos_lineas.length === linAntes);
ver('... con Volver al carrito', !!p.Q('#carrito-panel .cp-volver-carrito'));
p.Q('#carrito-panel .cp-volver-carrito').click();
await tick(6);
ver('... Volver al carrito: las lineas y el origen siguen, sin pendiente', C.leer('200').length === 1 && C.getOrigen('200') === 'x-1' &&
  !C.getPendiente('200') && !!p.Q('#carrito-panel .cp-vaciar'));
ver('... y el carrito ofrece Dejar sin revisar', p.Q('#carrito-panel .cp-vaciar')?.textContent === 'Dejar sin revisar');

// ---- un servidor que no sabe descartar: sin boton
p.ctl.cambiarPendientes = r => { delete r.descartar; };
delCliente('v-1', '200', [['P001', 1]]);
await p.bandeja();
ver('servidor sin descartar: ningun boton', p.idsBandeja().includes('v-1') && p.botones().length === 0, JSON.stringify(p.botones()));
p.ctl.cambiarPendientes = r => { r.descartar = false; };
await p.bandeja();
ver('descartar false: ningun boton', p.botones().length === 0);
p.ctl.cambiarPendientes = null;

// =================== el admin ===================
p = await pagina('AD', 'admin');
ver('el admin: bandeja con Descartar', await p.bandeja() && p.botones().includes('v-1'), JSON.stringify(p.botones()));
p.boton('v-1').click();
p.conf().querySelector('.rv-conf-descartar').click();
ver('... descarta, con su codigo en la columna O', await esperar(() => p.aviso()?.dataset.tipo === 'ok') &&
  /^Anulado: descartado desde la app por AD el /.test(estadoSrv('v-1')), estadoSrv('v-1'));

// =================== la oficina ===================
p = await pagina('OF', 'oficina');
ver('la oficina: sin bandeja y sin ningun boton Descartar', !p.Q('#btn-revision') && !p.Q('.rv-descartar') &&
  !p.llamadas.includes('descartar_pedido'));

console.warn = avisoConsola;
log(`${ok}/${ok + fallas} pruebas bien`);
process.exit(fallas ? 1 : 0);
