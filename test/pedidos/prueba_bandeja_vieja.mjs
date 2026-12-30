// PRUEBA DE LA BANDEJA DESACTUALIZADA (tanda 16), con jsdom, la app real (api.js,
// sesion.js, carrito.js, carrito-panel.js, revision.js y lo que importan) y el
// Codigo.gs real cargado con servidor_simulado.cjs.
// El caso: al tocar el icono, el panel se abria con la lista de antes y los botones
// activos mientras decia "Buscando…"; un toque abria un pedido que otro ya habia
// revisado, pedido_detalle lo entregaba y el carrito quedaba atado a el (al
// confirmar: origen_ya_revisado y el trabajo perdido).
// - mientras busca: Revisar y Descartar desactivados, sin llamar al servidor;
//   activos al llegar la lista nueva, y tambien con la lista de antes si la
//   consulta fallo;
// - Revisar un pedido que otro ya reviso: el aviso con el numero de la revision (o
//   sin numero), la bandeja al dia, el carrito sin tocar;
// - un grupo con uno ya revisado: se refresca y el otro se abre solo;
// - la revision propia abierta: Revisar abre el carrito sin llamar al servidor;
// - con el servidor viejo (sin el control): se carga como antes de esta tanda.
// Uso, desde la raiz del proyecto: node test/pedidos/prueba_bandeja_vieja.mjs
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
for (const k of ['log', 'info', 'debug', 'warn']) console[k] = () => {};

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
const revisaOtro = (idRev, cuenta, origen, ls) => srv.post({ accion: 'guardar_pedido', token: token('AD'),
  pedido: pedidoDe(idRev, cuenta, ls, { idOrigen: origen, revision: 1 }) });
const filaSrv = id => srv.estado.hojas.pedidos_cabecera.find(r => r[0] === id);
const ENC = srv.estado.hojas.pedidos_cabecera[0];
const num = {};
num['s-1'] = delCliente('s-1', '200', [['P001', 2]]);
num['s-2'] = delCliente('s-2', '200', [['P002', 1]]);   // del mismo cliente: grupo con s-1

// ---------- catalogo ----------
const catalogo = Object.fromEntries(['P001', 'P002', 'P003'].map(c => [c, { name: 'Articulo ' + c, category: 'x', bulk: 1, prices: { D: 100, E: 90, F: 80 } }]));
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

// ctl.retener: pedidos_pendientes espera a ctl.soltar(). ctl.fallarPendientes: no llega.
// ctl.servidorViejo: pedido_detalle como antes de la tanda 16 (sin el control: se
// simula dejando la revision anulada solo durante esa llamada). ctl.sinNumero: la
// respuesta ya_revisado sin el numero de la revision
const ctl = { retener: false, soltar: null, fallarPendientes: false, servidorViejo: null, sinNumero: false };
const llamadas = [];
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes('script.google.com')) {
    if ((init.method || 'GET') === 'POST') {
      const body = JSON.parse(init.body);
      llamadas.push(body.accion);
      if (body.accion === 'pedidos_pendientes') {
        if (ctl.fallarPendientes) throw new Error('sin conexion (simulada)');
        if (ctl.retener) await new Promise(r => { ctl.soltar = r; });
      }
      let resp;
      if (body.accion === 'pedido_detalle' && ctl.servidorViejo) {
        const f = filaSrv(ctl.servidorViejo), est = ENC.indexOf('estado'), antes = f[est];
        f[est] = 'Anulado: simulacion del servidor viejo';
        try { resp = srv.post(body); } finally { f[est] = antes; }
      } else resp = srv.post(body);
      if (body.accion === 'pedido_detalle' && ctl.sinNumero && resp.error === 'ya_revisado') { resp = { ...resp }; delete resp.revision; }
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
  precioLista: s => (catalogo[s] ? 100 : null), repintarTodos() {}, pintarCinta() {}, limpiarClienteVista() { cuentaVista = null; } };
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
const R = await importar('revision.js');
const estado = () => Q('#panel-revision')?.dataset.estado;
const abrirBandeja = () => { Q('#panel-revision')?.remove(); Q('#btn-revision')?.click(); };
const bandeja = async () => { abrirBandeja(); return esperar(() => estado() === 'listo'); };
const revisar = id => QQ('#panel-revision .rv-abrir').find(b => b.dataset.id === id || (b.dataset.ids || '').split(',').includes(id));
const aviso = () => Q('#panel-revision .rv-aviso-descarte');
const idsBandeja = () => QQ('#panel-revision .rv-abrir').flatMap(b => (b.dataset.ids || b.dataset.id).split(','));
const cuantas = a => llamadas.filter(x => x === a).length;

ver('(premisa) la bandeja con s-1 y s-2 (un grupo)', await bandeja() && JSON.stringify(idsBandeja().sort()) === '["s-1","s-2"]',
  JSON.stringify(idsBandeja()));

// =================== 1. mientras busca, nada se toca ===================
ctl.retener = true;
abrirBandeja();
ver('al tocar el icono: el panel dice que busca, con la lista de antes', await esperar(() => estado() === 'buscando') && idsBandeja().length === 2);
await esperar(() => !!ctl.soltar);
const botones = () => QQ('#panel-revision .rv-abrir, #panel-revision .rv-descartar');
ver('... Revisar y Descartar desactivados', botones().length >= 3 && botones().every(b => b.disabled), String(botones().length));
ver('... con el titulo "Buscando pedidos nuevos…"', botones().every(b => b.title === 'Buscando pedidos nuevos…'));
const detAntes = cuantas('pedido_detalle'), descAntes = cuantas('descartar_pedido');
revisar('s-1')?.click(); Q('#panel-revision .rv-descartar')?.click();
await tick(6);
ver('... tocarlos no llama al servidor ni abre la confirmacion', cuantas('pedido_detalle') === detAntes &&
  cuantas('descartar_pedido') === descAntes && !Q('#rv-confirma-descartar'));
ctl.retener = false; ctl.soltar(); ctl.soltar = null;
ver('al llegar la lista nueva: activos', await esperar(() => estado() === 'listo') && botones().every(b => !b.disabled && b.title !== 'Buscando pedidos nuevos…'));

// Con la lista de antes por una consulta fallida: activos (el servidor protege)
ctl.fallarPendientes = true;
abrirBandeja();
// api.js reintenta antes de darla por perdida: unos 12 s
ver('consulta fallida: la lista de antes, con su aviso y los botones activos', await esperar(() => estado() === 'error', 20000) &&
  idsBandeja().length === 2 && botones().every(b => !b.disabled));
ctl.fallarPendientes = false;

// =================== 2. Revisar uno que otro ya reviso ===================
await bandeja();
const rev1 = revisaOtro('rev-s1', '200', 's-1', [['P001', 2]]);
ver('(premisa) mientras la bandeja esta abierta, otro revisa s-1', rev1.ok === true, JSON.stringify(rev1));
ver('(premisa) la fila del grupo sigue en el panel (lista de antes)', !!revisar('s-1'));
revisar('s-1').click();
ver('Revisar: el aviso dice en que revision quedo', await esperar(() => aviso()?.dataset.tipo === 'error') &&
  aviso().textContent === `Este pedido ya se revisó en el N° ${rev1.numero}: salió de la bandeja.`, aviso()?.textContent);
ver('... la bandeja al dia: s-1 ya no esta, s-2 si', !idsBandeja().includes('s-1') && idsBandeja().includes('s-2'), JSON.stringify(idsBandeja()));
ver('... el carrito no se toco: sin articulos ni origen', C.leer('200').length === 0 && C.getOrigen('200') === '' && !Q('#carrito-panel.cp-abierto'));
ver('... no se eligio el cliente', cuentaVista === null);
ver('... el boton vuelve a decir Revisar (no "Reintentar")', revisar('s-2')?.textContent === 'Revisar');

// El otro del grupo se abre solo
revisar('s-2').click();
ver('el otro del grupo se abre solo, con su origen', await esperar(() => C.getOrigen('200') === 's-2' && C.cantidadDe('P002', '200') === 1),
  JSON.stringify([C.getOrigen('200'), C.leer('200')]));
Q('#carrito-panel .cp-cerrar')?.click();

// La revision propia abierta: Revisar abre el carrito sin llamar al servidor
await bandeja();
const det2 = cuantas('pedido_detalle');
revisar('s-2')?.click();
await tick(10);
ver('la revision propia abierta: Revisar abre el carrito sin pedir el detalle', cuantas('pedido_detalle') === det2 && C.getOrigen('200') === 's-2');
Q('#carrito-panel .cp-cerrar')?.click();
C.vaciar('200');

// Sin el numero de la revision: texto neutro
num['t-1'] = delCliente('t-1', '100', [['P003', 1]]);
await bandeja();
revisaOtro('rev-t1', '100', 't-1', [['P003', 1]]);
ctl.sinNumero = true;
revisar('t-1')?.click();
ver('sin el numero de la revision: "Este pedido ya tiene una revisión: salió de la bandeja."', await esperar(() => aviso()?.dataset.tipo === 'error') &&
  aviso().textContent === 'Este pedido ya tiene una revisión: salió de la bandeja.', aviso()?.textContent);
ctl.sinNumero = false;
ver('textoYaRevisado: sin respuesta, vacio o con espacios, neutro', [undefined, {}, { revision: '' }, { revision: '  ' }, { revision: null }]
  .every(d => R.textoYaRevisado(d) === 'Este pedido ya tiene una revisión: salió de la bandeja.'));

// =================== 3. con el servidor viejo (sin el control) ===================
num['u-1'] = delCliente('u-1', '100', [['P001', 4]]);
await bandeja();
const revU = revisaOtro('rev-u1', '100', 'u-1', [['P001', 4]]);
ctl.servidorViejo = 'rev-u1';
revisar('u-1')?.click();
ver('servidor viejo: se carga como antes de esta tanda (el hueco que cierra el servidor)', await esperar(() => C.getOrigen('100') === 'u-1' &&
  C.cantidadDe('P001', '100') === 4), JSON.stringify([revU.numero, C.getOrigen('100')]));
ctl.servidorViejo = null;

log(`${ok}/${ok + fallas} pruebas bien`);
process.exit(fallas ? 1 : 0);
