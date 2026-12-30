// PRUEBA DEL ORIGEN DE UN CARRITO DE REVISION QUE QUEDA VACIO (tanda 15), con jsdom,
// la app real (api.js, sesion.js, carrito.js, carrito-panel.js, revision.js y lo que
// importan) y el Codigo.gs real cargado con servidor_simulado.cjs.
// El caso: un carrito de revision vaciado de a un articulo conservaba su pedido de
// origen; semanas despues, lo primero que el vendedor le cargaba a ese cliente quedaba
// atado al pedido viejo y el servidor lo rechazaba (origen_ya_revisado).
// - al salir el ultimo articulo (la X, la cantidad en 0) se suelta el origen, con sus
//   articulos, el detalle y los otros pedidos; el ajuste queda; un aviso en pantalla;
// - lo de anoche: despues de soltarlo, otro revisa el pedido del cliente y lo que el
//   vendedor carga sale como pedido nuevo, sin rechazo;
// - sacar todo y volver a empezar la misma revision: Revisar la vuelve a cargar;
// - revision con solo observaciones: al irse la ultima;
// - varios pedidos unificados: con algo en el bloque (por decidir o "No llevar") el
//   origen queda; con el detalle perdido se suelta; abrir un grupo que saca lo que el
//   vendedor tenia no avisa nada;
// - con un pedido esperando confirmacion no se toca nada;
// - la limpieza del arranque (descartarViejos): vacio con origen, restos sin origen,
//   unificadas de mas y de menos de 7 dias, sin fecha, otro operador, con pendiente,
//   y los carritos comunes como siempre. En silencio.
// Uso, desde la raiz del proyecto: node test/pedidos/prueba_origen_vacio.mjs
import { createRequire } from 'module';
import { JSDOM, prepararModulos } from './preparar.mjs';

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
const consola = [];
for (const k of ['info', 'debug']) console[k] = () => {};
console.log = (...a) => { consola.push(a.join(' ')); };
console.warn = () => {};

// ---------- servidor ----------
const srv = crearServidor();
srv.reiniciar({
  usuarios: [['codigo', 'clave', 'nombre', 'rol', 'activo'],
    ['100', '100', 'Ferreteria Cien', 'cliente_estandar', 'SI'], ['200', '200', 'Ferreteria Doscientos', 'cliente_estandar', 'SI'],
    ['V1', 'V1', 'Vendedor Uno', 'vendedor_estandar', 'SI'], ['AD', 'AD', 'Admin', 'admin', 'SI']],
  finanzas: [['cuenta', 'nombre', 'vendedor', 'saldo', 'compro_mes', 'pg_prom_3m', 'pago_mes', 'cupo_mes', 'ult_operacion', 'revendedor'],
    ['100', 'Ferreteria Cien', 'V1', 0, 0, 0, 0, 1000000, '', 'NO'], ['200', 'Ferreteria Doscientos', 'V1', 0, 0, 0, 0, 1000000, '', 'NO']],
  config: [['clave', 'valor'], ['cuenta_prueba', '999'], ['cuentas_alta', '157,158,159'], ['descuentos_total', '5,7'],
    ['clientes_carrito', '100,200'], ['unificar_pedidos', 'si'], ['avisos_pedidos', 'si']]
});
const token = clave => srv.post({ accion: 'login', clave }).token;
const linea = ([sku, cantidad]) => ({ sku, nombre: 'Articulo ' + sku, cantidad, listaAplicada: 'D',
  mecanismo: 'lista_cliente', precioBase: 100, precio: 100, subtotal: 100 * cantidad });
const pedidoDe = (id, cuenta, ls, extra = {}) => ({ id, cliente: cuenta, lista: 'D', canal: 'app',
  totalBruto: 100 * ls.reduce((a, x) => a + x[1], 0), totalNeto: 100 * ls.reduce((a, x) => a + x[1], 0), lineas: ls.map(linea), ...extra });
const delCliente = (id, cuenta, ls) => srv.post({ accion: 'guardar_pedido', token: token(cuenta), pedido: pedidoDe(id, cuenta, ls) }).numero;
const num = {};
num['a-1'] = delCliente('a-1', '100', [['P001', 2], ['P002', 1]]);

// ---------- catalogo ----------
const catalogo = Object.fromEntries(['P001', 'P002', 'P003', 'P004'].map(c => [c, { name: 'Articulo ' + c, category: 'x', bulk: 1, prices: { D: 100, E: 90, F: 80 } }]));
const MODULOS = ['api.js', 'registro-fallos.js', 'sesion.js', 'config.js', 'carrito.js', 'datos-catalogo.js', 'carrito-panel.js',
  'observaciones.js', 'hoja.js', 'habituales.js', 'historial-cliente.js', 'alta-cliente.js', 'revision.js', 'promo-panel.js',
  'mis-pedidos-cliente.js', 'ver-pedido.js'];

// ---------- la pagina del vendedor ----------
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

localStorage.setItem('clientData', JSON.stringify({ account: 'V1', priceList: 'D' }));
w.menuFuncionalidades = { usuarioActual: { clave: 'V1', rol: 'vendedor_estandar' } };
sessionStorage.setItem('authRol', 'vendedor_estandar');
const l = srv.post({ accion: 'login', clave: 'V1' });
sessionStorage.setItem('authToken', l.token); sessionStorage.setItem('authVence', String(l.vence));
sessionStorage.setItem('authCodigo', l.codigo);

const guardados = [];
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes('script.google.com')) {
    if ((init.method || 'GET') === 'POST') {
      const body = JSON.parse(init.body);
      if (body.accion === 'guardar_pedido') guardados.push(body.pedido);
      const resp = srv.post(body);
      if (body.accion === 'guardar_pedido') guardados.at(-1).__resp = resp;
      return { ok: true, text: async () => JSON.stringify(resp), json: async () => resp };
    }
    const resp = srv.get(Object.fromEntries(new URL(u).searchParams));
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

const C = w.Carrito;
const Q = s => document.querySelector(s), QQ = s => [...document.querySelectorAll(s)];
const bandeja = async () => { Q('#panel-revision')?.remove(); Q('#btn-revision')?.click();
  return esperar(() => Q('#panel-revision')?.dataset.estado === 'listo'); };
const revisar = async id => { await bandeja(); Q(`#panel-revision .rv-abrir[data-id="${id}"]`)?.click() ||
  Q(`#panel-revision .rv-abrir[data-ids*="${id}"]`)?.click(); };
const aviso = () => Q('.aviso-origen-soltado');
const sacarAviso = () => QQ('.aviso-origen-soltado').forEach(a => a.remove());
const clave = (c, suf = '') => `carrito::V1::${c}${suf}`;
const claves = c => Object.keys(localStorage).filter(k => k === clave(c) || k.startsWith(clave(c) + '::')).map(k => k.slice(clave(c).length) || '(articulos)').sort();
const eventos = [];
document.addEventListener('carrito:origen-soltado', e => eventos.push(e.detail));
const quitarEnPanel = sku => { C.leer().length && w.CarritoPanel.abrir();
  Q(`#carrito-panel .cp-quitar[data-sku="${sku}"]`)?.click(); };
// El pedido no "vuelve" a la bandeja: nunca salio (la bandeja depende solo del servidor)
const TEXTO_UNO = n => `El carrito quedó vacío. El pedido N° ${n} sigue en la bandeja, sin revisar.`;
const TEXTO_VARIOS = ns => `El carrito quedó vacío. Los pedidos N° ${ns} siguen en la bandeja, sin revisar.`;
const TEXTO_UNO_SIN = 'El carrito quedó vacío. El pedido del cliente sigue en la bandeja, sin revisar.';
const TEXTO_VARIOS_SIN = 'El carrito quedó vacío. Los pedidos del cliente siguen en la bandeja, sin revisar.';

// =================== 1. un pedido del cliente, vaciado con la X ===================
await revisar('a-1');
ver('(premisa) Revisar a-1: dos articulos y su origen', await esperar(() => C.getOrigen('100') === 'a-1' && C.leer('100').length === 2),
  JSON.stringify(claves('100')));
C.setAjustePedido({ descuento: 5, motivo: '', obsLibre: '', observaciones: [] });
ver('(premisa) origen, sus articulos y los otros pedidos guardados', claves('100').includes('::origen') && claves('100').includes('::origenSkus'));
await tick(4);
quitarEnPanel('P001');
await tick(4);
ver('saca uno de dos: el origen queda y no hay aviso', C.getOrigen('100') === 'a-1' && !aviso() && !eventos.length);
quitarEnPanel('P002');
await tick(4);
ver('saca el ultimo: el origen se suelta', C.getOrigen('100') === '', JSON.stringify(claves('100')));
ver('... con sus articulos, el detalle y los otros pedidos', !claves('100').some(k => /^::(origen|origenSkus|origenDetalle|otrosPedidos)$/.test(k)),
  JSON.stringify(claves('100')));
ver('... el ajuste queda (como en cualquier carrito vaciado con la X)', C.getAjustePedido('100').descuento === 5);
ver('... un evento con ese pedido', eventos.length === 1 && JSON.stringify(eventos[0]) === JSON.stringify({ cliente: '100', ids: ['a-1'] }),
  JSON.stringify(eventos));
ver('... el aviso con el numero, afuera del panel y tocable', aviso()?.textContent === TEXTO_UNO(num['a-1']) &&
  aviso().parentElement === document.body && aviso().style.position === 'fixed', aviso()?.textContent);
ver('... el panel muestra la caja vacia, sin "Dejar sin revisar"', !!Q('#carrito-panel .cp-vacio') && !Q('#carrito-panel .cp-vaciar'));
aviso()?.click();
ver('tocar el aviso lo cierra', !aviso());
ver('el pedido del cliente sigue pendiente en el servidor (sigue en la bandeja)', await bandeja() &&
  !!Q('#panel-revision .rv-abrir[data-id="a-1"], #panel-revision .rv-abrir[data-ids*="a-1"]'));
Q('#panel-revision')?.remove();

// =================== 2. lo de anoche: otro revisa y el vendedor carga despues ===================
const rev = srv.post({ accion: 'guardar_pedido', token: token('AD'), pedido: pedidoDe('rev-a1', '100', [['P001', 2]], { idOrigen: 'a-1', revision: 1 }) });
ver('(premisa) otro revisa a-1', rev.ok === true, JSON.stringify(rev));
C.agregar('P003', 4); C.agregar('P004', 1);
w.CarritoPanel.abrir();
await tick(6);
ver('lo que carga despues no queda atado: dice "Vaciar"', Q('#carrito-panel .cp-vaciar')?.textContent === 'Vaciar' && C.getOrigen('100') === '');
Q('#carrito-panel .cp-confirmar')?.click();
ver('confirmar: se guarda como pedido nuevo, sin origen', await esperar(() => guardados.at(-1)?.__resp) &&
  guardados.at(-1).idOrigen === '' && guardados.at(-1).revision === 0 && guardados.at(-1).__resp.ok === true,
  JSON.stringify(guardados.at(-1)?.__resp));
ver('... pantalla de exito, sin el rechazo origen_ya_revisado', await esperar(() => !!Q('#carrito-panel .cp-exito')) &&
  guardados.at(-1).__resp.error === undefined);
Q('#carrito-panel .cp-cerrar-exito')?.click();
await tick(4);

// =================== 3. sacar todo y volver a empezar la misma revision ===================
num['a-2'] = delCliente('a-2', '100', [['P002', 3]]);
await revisar('a-2');
ver('(premisa) Revisar a-2', await esperar(() => C.getOrigen('100') === 'a-2' && C.cantidadDe('P002', '100') === 3));
sacarAviso(); eventos.length = 0;
const cant = () => Q('#carrito-panel .cp-cant[data-sku="P002"]');
w.CarritoPanel.abrir(); await tick(4);
if (cant()) { cant().value = '0'; cant().dispatchEvent(new w.Event('change')); }
await tick(4);
ver('la cantidad en 0 tambien suelta el origen, con su aviso', C.getOrigen('100') === '' && aviso()?.textContent === TEXTO_UNO(num['a-2']),
  aviso()?.textContent);
await revisar('a-2');
ver('Revisar otra vez la vuelve a cargar entera, con su origen', await esperar(() => C.getOrigen('100') === 'a-2' && C.cantidadDe('P002', '100') === 3),
  JSON.stringify(claves('100')));
C.vaciar('100'); sacarAviso(); eventos.length = 0;
w.CarritoPanel.cerrar?.();

// =================== 4. revision con solo observaciones ===================
C.setOrigen('o-1', [], '100');
C.setAjustePedido({ descuento: 0, motivo: '', obsLibre: '', observaciones: [{ clave: 'X1', items: [] }] }, '100');
ver('(premisa) sin articulos y con una observacion: el origen queda', C.getOrigen('100') === 'o-1' && !eventos.length);
C.setAjustePedido({ descuento: 0, motivo: '', obsLibre: '', observaciones: [] }, '100');
ver('se va la ultima observacion: se suelta, con su aviso', C.getOrigen('100') === '' && eventos.length === 1 && aviso()?.textContent === TEXTO_UNO_SIN,
  aviso()?.textContent);
sacarAviso(); eventos.length = 0;
C.setAjustePedido({ descuento: 7, motivo: '', obsLibre: '', observaciones: [] }, '100');
ver('cambiar el descuento de un carrito sin origen no avisa nada', !eventos.length && !aviso());
C.agregar('P001', 1); C.setOrigen('o-2', ['P001'], '100');
C.setAjustePedido({ descuento: 0, motivo: '', obsLibre: '', observaciones: [{ clave: 'X1', items: [] }] }, '100');
C.setAjustePedido({ descuento: 0, motivo: '', obsLibre: '', observaciones: [] }, '100');
ver('se va la ultima observacion pero hay articulos: el origen queda', C.getOrigen('100') === 'o-2' && !eventos.length);
C.vaciar('100');

// =================== 5. varios pedidos unificados ===================
num['g-1'] = delCliente('g-1', '200', [['P001', 1], ['P002', 2]]);
num['g-2'] = delCliente('g-2', '200', [['P001', 3]]);
await w.busquedaClientes.seleccionarCliente('200');
C.agregar('P001', 5, '200');   // el vendedor ya lo tenia: abrir el grupo lo saca (queda por decidir)
sacarAviso(); eventos.length = 0;
await revisar('g-1');
ver('(premisa) el grupo: P002 en el carrito, P001 por decidir', await esperar(() => C.getOrigen('200') === 'g-1,g-2' &&
  C.cantidadDe('P002', '200') === 2 && C.cantidadDe('P001', '200') === 0 && C.porDecidir('200').length === 1), JSON.stringify(claves('200')));
ver('abrir un grupo que saca lo que el vendedor tenia no avisa nada', !eventos.length && !aviso());
C.quitar('P002', '200');
ver('saca el unico articulo con algo por decidir: el origen queda', C.getOrigen('200') === 'g-1,g-2' && !eventos.length);
C.decidir('P001', 3, '200');
C.quitar('P001', '200');
ver('elige y despues lo saca con la X ("No llevar"): el bloque lo muestra y el origen queda',
  C.getOrigen('200') === 'g-1,g-2' && C.porDecidir('200')[0]?.decidida === 0 && !eventos.length);
w.CarritoPanel.abrir(); await tick(4);
ver('... el panel no es la caja vacia: tiene "Dejar sin revisar"', Q('#carrito-panel .cp-vaciar')?.textContent === 'Dejar sin revisar' &&
  !Q('#carrito-panel .cp-vacio'));
C.deshacer('P001', '200');
ver('Deshacer: vuelve a por decidir y el origen queda', C.getOrigen('200') === 'g-1,g-2' && C.porDecidir('200')[0]?.decidida === null && !eventos.length);
C.vaciar('200');
// detalle perdido: no se puede confirmar, y sin nada en pantalla se suelta
C.agregar('P003', 1, '200'); C.setOrigen('h-1,h-2', ['P003'], '200');
C.quitar('P003', '200');
ver('varios con el detalle perdido: se suelta, con el aviso en plural', C.getOrigen('200') === '' &&
  JSON.stringify(eventos.at(-1)?.ids) === '["h-1","h-2"]' && aviso()?.textContent === TEXTO_VARIOS_SIN, aviso()?.textContent);
sacarAviso(); eventos.length = 0;

// =================== 6. con un pedido esperando confirmacion ===================
C.agregar('P003', 1, '200'); C.setOrigen('p-1', ['P003'], '200');
C.setPendiente({ id: 'x-pend', lineas: [] }, '200');
C.quitar('P003', '200');
ver('con un pedido esperando: no se saca nada ni se suelta el origen', C.getOrigen('200') === 'p-1' && C.leer('200').length === 1 && !eventos.length);
C.borrarPendiente('200'); C.vaciar('200');
w.CarritoPanel.cerrar?.();

// =================== 6b. varios pedidos con numero, sin nada repetido ===================
// a-2 sigue pendiente (se abrio y se vacio en la seccion 3): con k-1 y k-2 son un
// grupo de tres sin articulos repetidos (nada por decidir)
num['k-1'] = delCliente('k-1', '100', [['P003', 1]]);
num['k-2'] = delCliente('k-2', '100', [['P004', 2]]);
sacarAviso(); eventos.length = 0;
await revisar('k-1');
ver('(premisa) el grupo de tres, sin nada por decidir', await esperar(() => C.getOrigen('100') === 'a-2,k-1,k-2' &&
  C.leer('100').length === 3 && C.porDecidir('100').length === 0), JSON.stringify([C.getOrigen('100'), claves('100')]));
C.quitar('P002', '100'); C.quitar('P003', '100');
ver('saca dos de tres: el origen queda', C.getOrigen('100') === 'a-2,k-1,k-2' && !eventos.length);
C.quitar('P004', '100');
ver('saca el ultimo: se suelta, con los tres numeros en el aviso', C.getOrigen('100') === '' &&
  aviso()?.textContent === TEXTO_VARIOS(`${num['a-2']}, ${num['k-1']} y ${num['k-2']}`), aviso()?.textContent);
ver('... los tres siguen en la bandeja', await bandeja() && ['a-2', 'k-1', 'k-2'].every(id =>
  !!Q(`#panel-revision .rv-abrir[data-id="${id}"], #panel-revision .rv-abrir[data-ids*="${id}"]`)));
Q('#panel-revision')?.remove();
sacarAviso(); eventos.length = 0;
w.CarritoPanel.cerrar?.();

// =================== 7. la limpieza del arranque ===================
const DIA = 24 * 60 * 60 * 1000;
const ahora = Date.now();
const poner = (k, v) => localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
const detalle = origen => ({ origen, pedidos: origen.split(',').map(id => ({ id, numero: '', fecha: '' })),
  skus: { P001: { nombre: 'Articulo P001', pedidos: origen.split(',').map((id, i) => ({ id, numero: '', fecha: '', cantidad: i + 1 })), decidida: null } } });
// 501: lo de anoche, vacio con origen hace semanas
poner(clave('501'), []); poner(clave('501', '::origen'), 'z-1'); poner(clave('501', '::origenSkus'), ['P001']);
poner(clave('501', '::otrosPedidos'), { origen: 'z-1', skus: {} }); poner(clave('501', '::mod'), String(ahora - 40 * DIA));
poner(clave('501', '::ajuste'), { descuento: 5, observaciones: [] });
// 502: con articulos y origen, reciente
poner(clave('502'), [{ sku: 'P001', cantidad: 1, orden: 0, agregado: ahora }]); poner(clave('502', '::origen'), 'z-2'); poner(clave('502', '::mod'), String(ahora));
// 503: vacio con origen y un pedido esperando
poner(clave('503'), []); poner(clave('503', '::origen'), 'z-3'); poner(clave('503', '::pendiente'), { id: 'x', lineas: [] });
// 504: restos sin origen
poner(clave('504', '::origenSkus'), ['P001']); poner(clave('504', '::origenDetalle'), detalle('z-4,z-5')); poner(clave('504', '::otrosPedidos'), { origen: 'z-4', skus: {} });
// 505: de otro operador
poner('carrito::OTRO::505', []); poner('carrito::OTRO::505::origen', 'z-6');
// 506 / 507 / 508: unificadas con solo lo pedido mas de una vez (de 8 dias, de 2, sin fecha)
for (const [c, mod] of [['506', ahora - 8 * DIA], ['507', ahora - 2 * DIA], ['508', null]]) {
  poner(clave(c), []); poner(clave(c, '::origen'), `u-${c},v-${c}`); poner(clave(c, '::origenDetalle'), detalle(`u-${c},v-${c}`));
  if (mod) poner(clave(c, '::mod'), String(mod));
}
// 509 / 510: carritos comunes de 8 y de 2 dias (como siempre)
poner(clave('509'), [{ sku: 'P001', cantidad: 1, orden: 0, agregado: ahora - 8 * DIA }]); poner(clave('509', '::mod'), String(ahora - 8 * DIA));
poner(clave('510'), [{ sku: 'P001', cantidad: 1, orden: 0, agregado: ahora - 2 * DIA }]); poner(clave('510', '::mod'), String(ahora - 2 * DIA));
sacarAviso(); eventos.length = 0; consola.length = 0;
const n = C.descartarViejos();
ver('vacio con origen de hace semanas: se suelta', C.getOrigen('501') === '' && !claves('501').some(k => /^::(origen|origenSkus|otrosPedidos)$/.test(k)),
  JSON.stringify(claves('501')));
ver('... el ajuste queda', C.getAjustePedido('501').descuento === 5);
ver('con articulos y origen: no se toca', C.getOrigen('502') === 'z-2' && C.leer('502').length === 1);
ver('vacio con origen y un pedido esperando: no se toca', C.getOrigen('503') === 'z-3' && !!C.getPendiente('503'));
ver('restos sin origen: se borran', claves('504').length === 0, JSON.stringify(claves('504')));
ver('de otro operador: no se toca', localStorage.getItem('carrito::OTRO::505::origen') === 'z-6' && localStorage.getItem('carrito::OTRO::505') === '[]');
ver('unificada con solo el bloque, de 8 dias: se descarta entera', claves('506').length === 0, JSON.stringify(claves('506')));
ver('unificada con solo el bloque, de 2 dias: queda', C.getOrigen('507') === 'u-507,v-507' && C.porDecidir('507').length === 1);
ver('unificada sin fecha: queda y empieza a contar hoy', C.getOrigen('508') === 'u-508,v-508' &&
  Math.abs(Number(localStorage.getItem(clave('508', '::mod'))) - ahora) < 60000);
ver('carritos comunes: el de 8 dias se descarta y el de 2 queda (como siempre)', claves('509').length === 0 && C.leer('510').length === 1);
ver('devuelve los descartados: el comun y la unificada', n === 2, String(n));
ver('en silencio: ni evento ni aviso', !eventos.length && !aviso());
ver('... una linea en la consola con lo que hizo', consola.some(x => x.includes('[Carrito] Revisiones sueltas') && x.includes('501') &&
  x.includes('504') && x.includes('506')), JSON.stringify(consola.filter(x => x.includes('[Carrito]'))));
const n2 = C.descartarViejos();
ver('una segunda vez no hace nada', n2 === 0 && C.getOrigen('507') === 'u-507,v-507' && C.getOrigen('502') === 'z-2');

log(`${ok}/${ok + fallas} pruebas bien`);
process.exit(fallas ? 1 : 0);
