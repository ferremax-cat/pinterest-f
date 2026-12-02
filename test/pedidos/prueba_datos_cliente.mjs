// PRUEBA DE LOS DATOS DEL CLIENTE LEIDOS EN CADA CARGA (js/datos-cliente.js)
// con jsdom. El catalogo entraba con la copia de clientData del ultimo ingreso
// con clave: el APP-1713 salio con la lista F cuando la cuenta ya era D.
// Criterio: los precios son los correctos o no estan. Sin la lectura no hay
// catalogo; una cuenta que ya no figura (lectura correcta) va al login.
// Modulos reales: datos-cliente, registro-fallos, precios, carrito,
// datos-catalogo y loginManager (con productManager e imageLoader de mentira).
// Cada "carga de pagina" importa una copia nueva de datos-cliente y
// registro-fallos, como el navegador al recargar. Datos sinteticos, salvo la
// comparacion con el login, que usa los JSON reales del proyecto (sin mostrar
// ninguna cuenta).
// Uso, desde la raiz del proyecto:
//   node test/pedidos/prueba_datos_cliente.mjs
import { readFileSync } from 'fs';
import { join } from 'path';
import { RAIZ, JSDOM, prepararModulos } from './preparar.mjs';

const CONFIG = '// Reemplazo minimo para la prueba\n' +
  "export const config = { sheetId: 'x', apiEndpoints: { sheets: 'https://sheets.test' } };\n" +
  'export const SOLO_VENDEDORES = true;\nexport const CUENTAS_ALTA = [];\n';
const REEMPLAZOS = {
  'config.js': CONFIG,
  'sesion.js': '// Reemplazo minimo para la prueba\nexport const pedirToken = () => Promise.resolve(false);\n',
  'productManager.js': '// Reemplazo minimo\nexport default class ProductManager { static getInstance() { return new ProductManager(); } }\n',
  'imageLoader.js': '// Reemplazo minimo\nexport default class ImageLoader { static getInstance() { return new ImageLoader(); } }\n'
};

// Cada carga de pagina prepara una copia de los modulos (y su limpieza al salir)
process.setMaxListeners(0);

let ok = 0, fallas = 0;
const ver = (nombre, cond, extra = '') => { if (cond) ok++; else { fallas++; console.log('FALLA:', nombre, extra); } };
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };

// ---------- pagina ----------
const dom = new JSDOM('<!doctype html><html><body><section class="gallery-container"></section></body></html>',
  { url: 'https://ferremax.test/catalogo.html', pretendToBeVisual: true });
const w = dom.window;
for (const k of ['window', 'document', 'sessionStorage', 'localStorage', 'CustomEvent', 'Event', 'HTMLElement', 'Node', 'FormData',
  'requestAnimationFrame', 'getComputedStyle'])
  globalThis[k] = k === 'window' ? w : w[k];

// ---------- servidor (GitHub Pages) y formulario de fallos ----------
const archivos = {};    // nombre de archivo -> contenido
let estado = {};        // nombre -> 'red' | 'roto' | status HTTP
let alPedir = null;     // se llama al pedir un archivo (nombre)
const pedidos = [];     // { nombre, opc }
const registros = [];   // envios al formulario de fallos
globalThis.fetch = async (url, opc = {}) => {
  url = String(url);
  if (url.includes('docs.google.com/forms')) {
    const d = {}; opc.body.forEach((v, k) => { d[k] = String(v); }); registros.push(d);
    return { ok: true };
  }
  const nombre = url.split('/').pop().split('?')[0];
  pedidos.push({ nombre, opc });
  if (alPedir) await alPedir(nombre);
  const e = estado[nombre];
  if (e === 'red') throw new TypeError('Failed to fetch');
  if (typeof e === 'number') return { ok: false, status: e, json: async () => ({}) };
  if (e === 'roto') return { ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected end of JSON input'); } };
  if (!(nombre in archivos)) throw new Error('url inesperada ' + url);
  return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(archivos[nombre])) };
};
const CAMPO_MOTIVO = 'entry.2068454387', CAMPO_DETALLE = 'entry.1115975132', CAMPO_USUARIO = 'entry.1626397435';

// ---------- datos sinteticos ----------
const CTA = '987654', OTRA = '876543';
const PERMISOS = {
  [CTA]: { name: 'FERRETERIA NUEVA', categories: 'SANITARIOS, PINTURAS', priceList: 'D' },
  [OTRA]: { name: 'OTRA', categories: 'PINTURAS', priceList: 'E' },
  // Personal: como las reales, claves numericas, con lista, rubros y grupo
  '500001': { name: 'VENDEDOR UNO', categories: 'PINTURAS', priceList: 'E' },
  '500002': { name: 'ADMIN UNO', categories: 'PINTURAS', priceList: 'D' },
  '500003': { name: 'OFICINA UNO', categories: 'PINTURAS', priceList: 'F' }
};
const GRUPOS = { groups: { G1: ['111', '5.' + CTA], G2: [OTRA, '500001', '500002.500003'] } };
const CATALOGO_GRUPOS = { G1: ['P1', 'P2'], G2: ['P3'] };
const GUARDADO = { account: CTA, name: 'NOMBRE VIEJO', categories: ['SANITARIOS'], priceList: 'F', groups: ['G1'],
  productCodes: ['P1', 'P2'], productCodesHuella: 'h1', promotions: { x: 1 }, lastLogin: '2026-11-20T10:00:00.000Z' };
const servirSinteticos = () => {
  Object.keys(archivos).forEach(k => delete archivos[k]);
  Object.assign(archivos, { 'clientes_permisos.json': PERMISOS, 'grupos_clientes.json': GRUPOS,
    'catalogo_grupos.json': CATALOGO_GRUPOS });
};
const guardado = () => localStorage.getItem('clientData');
const pantalla = () => document.getElementById('catalogo-no-disponible');
const navegaciones = [];

/**
 * Una carga de pagina: deja clientData (o nada), importa copias nuevas de
 * datos-cliente y registro-fallos (la lectura empieza al importar) y llama a
 * refrescarCliente. prep(): para cambiar archivos o estados antes de importar
 */
async function cargar(datos, prep, rol = 'cliente_estandar') {
  localStorage.clear();
  pantalla()?.remove();
  servirSinteticos();
  estado = {};
  alPedir = null;
  if (datos) localStorage.setItem('clientData', JSON.stringify(datos));
  w.menuFuncionalidades = { usuarioActual: { clave: datos ? datos.account : '', nombre: 'X', rol } };
  prep?.();
  pedidos.length = 0; registros.length = 0; navegaciones.length = 0;
  const M = await prepararModulos(['datos-cliente.js', 'registro-fallos.js'])('datos-cliente.js');
  M.navegar.a = url => navegaciones.push('a ' + url);
  M.navegar.recargar = () => navegaciones.push('recargar');
  const antes = guardado();
  const r = await M.refrescarCliente();
  await tick();
  return { r, M, antes };
}

// ---------- modulos de la pagina (una sola vez) ----------
const importar = prepararModulos(['precios.js', 'carrito.js', 'datos-catalogo.js', 'registro-fallos.js', 'loginManager.js'], REEMPLAZOS);
sessionStorage.setItem('authRol', 'cliente_estandar');
sessionStorage.setItem('carritoCliente', 'si');
sessionStorage.setItem('authToken', 't');
const PRECIOS = { D: 120, E: 115, F: 110 };   // F = D menos 1/12, como en el APP-1713
servirSinteticos();
await importar('precios.js');
await importar('carrito.js');
await tick();
const P = w.Precios, C = w.Carrito;
// productManager como lo arma catalogo.html: con el clientData de localStorage
const armarProductManager = () => {
  w.productManager = { clientData: JSON.parse(guardado()),
    getProduct: s => (['P1', 'P2', 'P3'].includes(s) ? { nombre: 'Articulo ' + s, bulto: 1, precios: { ...PRECIOS }, precio: 0 } : null) };
};

// ===== 1. El caso del APP-1713: guardado F, el archivo dice D =====
{
  const { r, antes } = await cargar(GUARDADO);
  const cd = JSON.parse(guardado());
  ver('1 sigue el catalogo (true) y sin pantalla', r === true && !pantalla());
  ver('1 la lista pasa a D', cd.priceList === 'D', cd.priceList);
  ver('1 nombre y rubros del archivo (rubros como lista, sin espacios)',
    cd.name === 'FERRETERIA NUEVA' && JSON.stringify(cd.categories) === '["SANITARIOS","PINTURAS"]', JSON.stringify(cd));
  ver('1 la cuenta, el grupo y los destacados quedan', cd.account === CTA && JSON.stringify(cd.groups) === '["G1"]' &&
    JSON.stringify(cd.productCodes) === '["P1","P2"]');
  ver('1 sin cambio de grupo: la huella de los destacados queda y catalogo_grupos.json no se pide',
    cd.productCodesHuella === 'h1' && !pedidos.some(p => p.nombre === 'catalogo_grupos.json'));
  ver('1 promociones y ultimo ingreso no se tocan', JSON.stringify(cd.promotions) === '{"x":1}' && cd.lastLogin === GUARDADO.lastLogin);
  ver('1 se leyeron los dos archivos', ['clientes_permisos.json', 'grupos_clientes.json'].every(n => pedidos.some(p => p.nombre === n)));
  ver('1 sin registro ni navegacion', registros.length === 0 && navegaciones.length === 0);

  // Precios con productManager armado despues, como catalogo.html
  armarProductManager();
  ver('1 Precios.precioLista da el precio de D (120)', P.precioLista('P1') === 120, String(P.precioLista('P1')));
  // Control: con la copia vieja, el mismo armado daba F (la prueba distingue)
  localStorage.setItem('clientData', antes);
  armarProductManager();
  ver('1 control: con la copia guardada daba F (110)', P.precioLista('P1') === 110);
}

// ===== 2. El pedido (carrito real): sale con la lista D y precios de D =====
{
  await cargar(GUARDADO);
  armarProductManager();
  C.vaciar();
  C.agregar('P1', 2);
  C.agregar('P2', 1);
  const d = await C.detalleVerificado();
  ver('2 detalleVerificado ok con lista D', d.ok === true && d.lista === 'D', JSON.stringify({ ok: d.ok, lista: d.lista }));
  ver('2 las lineas con precio de D', d.lineas.length === 2 && d.lineas.every(l => l.precio === 120), JSON.stringify(d.lineas.map(l => l.precio)));
  ver('2 el pedido es de la cuenta del cliente', C.getClienteDestino() === CTA);
  C.vaciar();
}

// ===== 3. datosDeCuenta da lo mismo que el login real, con los JSON reales =====
{
  const { M } = await cargar(null);
  const leerJson = n => JSON.parse(readFileSync(join(RAIZ, 'json', n), 'utf-8'));
  const reales = { 'clientes_permisos.json': leerJson('clientes_permisos.json'),
    'grupos_clientes.json': leerJson('grupos_clientes.json'), 'catalogo_grupos.json': leerJson('catalogo_grupos.json') };
  Object.keys(archivos).forEach(k => delete archivos[k]);
  Object.assign(archivos, reales);
  const { default: LoginManager } = await importar('loginManager.js');
  const log = console.log; console.log = () => {};
  let distintas = 0, total = 0, conGrupo = 0;
  const opcLogin = [];
  try {
    const lm = new LoginManager();
    for (const cuenta of Object.keys(reales['clientes_permisos.json'])) {
      localStorage.clear();
      pedidos.length = 0;
      const cd = await lm.validateClient(cuenta);
      const cfg = await lm.loadClientConfig(cd);
      opcLogin.push(...pedidos.filter(p => p.nombre === 'clientes_permisos.json').map(p => p.opc));
      // processLogin (loginManager.js:147): los destacados son los del primer grupo
      const delLogin = { account: cfg.account, name: cfg.name, categories: cfg.categories, priceList: cfg.priceList,
        groups: cfg.groups, productCodes: reales['catalogo_grupos.json'][cfg.groups[0]] || [] };
      const nuestro = M.datosDeCuenta(cuenta, reales['clientes_permisos.json'], reales['grupos_clientes.json'],
        reales['catalogo_grupos.json']);
      total++;
      if (cfg.groups.length) conGrupo++;
      if (JSON.stringify(delLogin) !== JSON.stringify(nuestro)) distintas++;
    }
  } finally { console.log = log; }
  ver(`3 las ${total} cuentas reales: datosDeCuenta igual al login`, total > 400 && distintas === 0, `${distintas} distintas`);
  ver('3 la comparacion incluye cuentas con grupo', conGrupo > 0, String(conGrupo));
  ver('9 el login lee clientes_permisos.json con no-cache', opcLogin.length > 0 && opcLogin.every(o => o && o.cache === 'no-cache'),
    JSON.stringify(opcLogin[0]));
}

// ===== 4. Cambio de grupo =====
{
  // El guardado dice G2; el archivo pone la cuenta en G1
  await cargar({ ...GUARDADO, groups: ['G2'], productCodes: ['P3'] });
  const cd = JSON.parse(guardado());
  ver('4 cambio de grupo: groups G1 y destacados de G1', JSON.stringify(cd.groups) === '["G1"]' &&
    JSON.stringify(cd.productCodes) === '["P1","P2"]', JSON.stringify(cd));
  ver('4 cambio de grupo: se borra la huella de los destacados', !('productCodesHuella' in cd));
  ver('4 cambio de grupo: catalogo_grupos.json se pide', pedidos.some(p => p.nombre === 'catalogo_grupos.json'));
}

// ===== 5. Fallos: sin la lectura no hay catalogo, ni copia guardada =====
const CASOS_FALLO = [
  ['clientes_permisos.json sin red', () => { estado['clientes_permisos.json'] = 'red'; }, 'clientes_permisos.json'],
  ['clientes_permisos.json HTTP 500', () => { estado['clientes_permisos.json'] = 500; }, 'clientes_permisos.json'],
  ['clientes_permisos.json cortado', () => { estado['clientes_permisos.json'] = 'roto'; }, 'clientes_permisos.json'],
  ['clientes_permisos.json con forma rara (lista)', () => { archivos['clientes_permisos.json'] = []; }, 'clientes_permisos.json'],
  ['grupos_clientes.json sin red', () => { estado['grupos_clientes.json'] = 'red'; }, 'grupos_clientes.json'],
  ['grupos_clientes.json HTTP 404', () => { estado['grupos_clientes.json'] = 404; }, 'grupos_clientes.json'],
  ['grupos_clientes.json sin groups', () => { archivos['grupos_clientes.json'] = { otra: 1 }; }, 'grupos_clientes.json'],
  ['lista invalida (G)', () => { archivos['clientes_permisos.json'] = { ...PERMISOS, [CTA]: { ...PERMISOS[CTA], priceList: 'G' } }; }, 'clientes_permisos.json'],
  ['sin lista', () => { const e = { ...PERMISOS[CTA] }; delete e.priceList; archivos['clientes_permisos.json'] = { ...PERMISOS, [CTA]: e }; }, 'clientes_permisos.json'],
  ['sin rubros', () => { const e = { ...PERMISOS[CTA] }; delete e.categories; archivos['clientes_permisos.json'] = { ...PERMISOS, [CTA]: e }; }, 'clientes_permisos.json'],
  ['entrada null', () => { archivos['clientes_permisos.json'] = { ...PERMISOS, [CTA]: null }; }, 'clientes_permisos.json']
];
for (const [nombre, prep, archivo] of CASOS_FALLO) {
  const { r, antes } = await cargar(GUARDADO, prep);
  ver(`5 ${nombre}: el catalogo no sigue (false)`, r === false);
  ver(`5 ${nombre}: pantalla de no disponible con Reintentar`, !!pantalla() &&
    /No se pudo cargar el catálogo/.test(pantalla().textContent) && pantalla().querySelector('button')?.textContent === 'Reintentar');
  ver(`5 ${nombre}: la copia guardada queda entera`, guardado() === antes);
  ver(`5 ${nombre}: nunca al login ni recarga`, navegaciones.length === 0, JSON.stringify(navegaciones));
  ver(`5 ${nombre}: un registro carga_catalogo_fallida con el archivo`, registros.length === 1 &&
    registros[0][CAMPO_MOTIVO] === 'carga_catalogo_fallida' && registros[0][CAMPO_DETALLE].startsWith(archivo + ':'),
    JSON.stringify(registros));
  ver(`5 ${nombre}: el registro no lleva la cuenta (es la clave)`, registros.length > 0 &&
    registros.every(d => Object.values(d).every(v => !v.includes(CTA))), JSON.stringify(registros));
}
// Con cambio de grupo, si falla catalogo_grupos.json tampoco hay catalogo
{
  const { r, antes } = await cargar({ ...GUARDADO, groups: ['G2'] }, () => { estado['catalogo_grupos.json'] = 503; });
  ver('5 catalogo_grupos.json falla con cambio de grupo: pantalla y copia entera', r === false && !!pantalla() && guardado() === antes &&
    registros[0]?.[CAMPO_DETALLE].startsWith('catalogo_grupos.json:'));
}
// No se pudo guardar la lectura (localStorage lleno): tampoco hay catalogo
{
  const original = w.Storage.prototype.setItem;
  let r;
  try {
    ({ r } = await cargar(GUARDADO, () => {
      w.Storage.prototype.setItem = function (k, v) { if (k === 'clientData') throw new Error('QuotaExceededError'); return original.call(this, k, v); };
    }));
  } finally { w.Storage.prototype.setItem = original; }
  ver('5 no se puede guardar lo leido: pantalla y no sigue', r === false && !!pantalla() &&
    JSON.parse(guardado()).priceList === 'F' && registros[0]?.[CAMPO_DETALLE].startsWith('clientData:'));
}

// ===== 6. productos.json: la misma pantalla =====
{
  const { M } = await cargar(GUARDADO);
  const DC = await prepararModulos(['datos-catalogo.js'])('datos-catalogo.js');
  estado['productos.json'] = 503;
  registros.length = 0;
  const sigue = await M.productosDisponibles(DC.productos());
  await tick();
  ver('6 productos.json falla: no sigue y pantalla', sigue === false && !!pantalla());
  ver('6 productos.json falla: registro con el archivo', registros.length === 1 &&
    registros[0][CAMPO_MOTIVO] === 'carga_catalogo_fallida' && registros[0][CAMPO_DETALLE].startsWith('productos.json:'),
    JSON.stringify(registros));
  pantalla()?.remove();
  delete estado['productos.json'];
  archivos['productos.json'] = { P1: { name: 'x', prices: PRECIOS } };
  ver('6 productos.json bien: sigue y sin pantalla', (await M.productosDisponibles(DC.productos())) === true && !pantalla());
}

// ===== 7. Reintentar recarga la pagina =====
{
  await cargar(GUARDADO, () => { estado['clientes_permisos.json'] = 'red'; });
  pantalla()?.querySelector('button')?.click();
  ver('7 Reintentar recarga', JSON.stringify(navegaciones) === '["recargar"]', JSON.stringify(navegaciones));
}

// ===== 8. Cuenta dada de baja =====
{
  const { r } = await cargar(GUARDADO, () => { const p = { ...PERMISOS }; delete p[CTA]; archivos['clientes_permisos.json'] = p; });
  ver('8 baja: no sigue, borra clientData y va al login', r === false && guardado() === null &&
    JSON.stringify(navegaciones) === '["a login.html"]', JSON.stringify(navegaciones));
  ver('8 baja: sin pantalla de no disponible', !pantalla());
}

// ===== 9. Siempre preguntando al servidor =====
{
  await cargar({ ...GUARDADO, groups: ['G2'] });
  const de = n => pedidos.filter(p => p.nombre === n);
  ver('9 las tres lecturas de datos-cliente con no-cache',
    ['clientes_permisos.json', 'grupos_clientes.json', 'catalogo_grupos.json'].every(n => de(n).length === 1 && de(n)[0].opc?.cache === 'no-cache'),
    JSON.stringify(pedidos));
  // precios.js (el vendedor elige un cliente)
  pedidos.length = 0;
  sessionStorage.setItem('authRol', 'vendedor_estandar');
  await P.setClienteVista(OTRA, 'OTRA');
  sessionStorage.setItem('authRol', 'cliente_estandar');
  sessionStorage.removeItem('clienteVista');
  const pp = de('clientes_permisos.json');
  ver('9 precios.js lee clientes_permisos.json con no-cache', pp.length === 1 && pp[0].opc?.cache === 'no-cache', JSON.stringify(pp));
}

// ===== 10. Otra pestaña entra con otra cuenta mientras se lee =====
{
  const OTRO_CD = { account: OTRA, name: 'OTRA', priceList: 'E', groups: ['G2'], productCodes: ['P3'] };
  const { r } = await cargar(GUARDADO, () => {
    alPedir = n => { if (n === 'clientes_permisos.json') localStorage.setItem('clientData', JSON.stringify(OTRO_CD)); };
  });
  ver('10 otra cuenta en el medio: no se pisa y se recarga', r === false && guardado() === JSON.stringify(OTRO_CD) &&
    JSON.stringify(navegaciones) === '["recargar"]', JSON.stringify({ navegaciones, g: guardado() }));
}

// ===== Sin cuenta guardada: sigue como siempre (catalogo.html manda al login) =====
{
  const { r } = await cargar(null);
  ver('sin cuenta: sigue, sin lecturas ni pantalla', r === true && pedidos.length === 0 && !pantalla() && navegaciones.length === 0);
}

// ===== 12. El personal (vendedor, admin, oficina) usa el mismo catalogo =====
// Sus claves estan en clientes_permisos.json (el login lo exige): se refrescan
// como cualquier cuenta y siguen entrando. Uno que ya no esta va al login
for (const [cuenta, rol] of [['500001', 'vendedor_estandar'], ['500002', 'admin'], ['500003', 'oficina']]) {
  const viejo = { account: cuenta, name: 'VIEJO', categories: ['PINTURAS'], priceList: 'D', groups: ['G2'],
    productCodes: ['P3'], lastLogin: GUARDADO.lastLogin };
  const { r } = await cargar(viejo, null, rol);
  const cd = JSON.parse(guardado() || 'null');
  ver(`12 ${rol}: sigue entrando, con la lista y el nombre del archivo`, r === true && !pantalla() && navegaciones.length === 0 &&
    cd?.account === cuenta && cd.priceList === PERMISOS[cuenta].priceList && cd.name === PERMISOS[cuenta].name,
    JSON.stringify({ r, navegaciones, cd }));
}
{
  const viejo = { account: '500001', name: 'VIEJO', categories: ['PINTURAS'], priceList: 'E', groups: ['G2'], productCodes: ['P3'] };
  const { r } = await cargar(viejo, () => { const p = { ...PERMISOS }; delete p['500001']; archivos['clientes_permisos.json'] = p; },
    'vendedor_estandar');
  ver('12 vendedor que ya no esta en el archivo: va al login como cualquier baja', r === false && guardado() === null &&
    JSON.stringify(navegaciones) === '["a login.html"]', JSON.stringify(navegaciones));
}

// ===== 13. Con los JSON reales: el personal, la 7 y las puente se leen bien =====
// Todo usuario que no es cliente en funcionalidades_usuarios.json, la cuenta de
// prueba 7 y las puente 157, 158 y 159, por el mismo codigo que corre al
// cargar el catalogo (leer). Solo cantidades: ninguna clave en la salida
{
  const { M } = await cargar(null);
  const leerJson = n => JSON.parse(readFileSync(join(RAIZ, 'json', n), 'utf-8'));
  Object.keys(archivos).forEach(k => delete archivos[k]);
  Object.assign(archivos, { 'clientes_permisos.json': leerJson('clientes_permisos.json'),
    'grupos_clientes.json': leerJson('grupos_clientes.json'), 'catalogo_grupos.json': leerJson('catalogo_grupos.json') });
  const usuarios = leerJson('funcionalidades_usuarios.json').usuarios;
  const personal = Object.entries(usuarios).filter(([, u]) => u.rol !== 'cliente_estandar');
  const porRol = {}, malos = {};
  for (const [cuenta, u] of personal) {
    let r;
    try { r = await M.leer(cuenta, ['(otro grupo)']); } catch (e) { r = { estado: 'error' }; }
    porRol[u.rol] = (porRol[u.rol] || 0) + 1;
    if (r.estado !== 'ok' || ['D', 'E', 'F'].indexOf(r.datos.priceList) < 0) malos[u.rol] = (malos[u.rol] || 0) + 1;
  }
  ver('13 hay personal de los tres roles en los datos reales',
    ['admin', 'vendedor_estandar', 'oficina'].every(x => porRol[x] > 0), JSON.stringify(porRol));
  ver('13 todo el personal real se lee bien (ninguno iria al login ni a la pantalla)', Object.keys(malos).length === 0,
    'por rol, con problema: ' + JSON.stringify(malos) + ' de ' + JSON.stringify(porRol));
  for (const cuenta of ['7', '157', '158', '159']) {
    let r;
    try { r = await M.leer(cuenta, ['(otro grupo)']); } catch (e) { r = { estado: 'error: ' + e.message }; }
    ver(`13 cuenta ${cuenta} (prueba o puente) se lee bien`, r.estado === 'ok' && ['D', 'E', 'F'].indexOf(r.datos.priceList) >= 0,
      r.estado);
  }
}

// ===== 11. catalogo.html: el orden del arranque =====
{
  const html = readFileSync(join(RAIZ, 'catalogo.html'), 'utf-8');
  const inicio = html.indexOf("document.addEventListener('DOMContentLoaded', async function()");
  const cuerpo = html.slice(inicio);
  const iRefresco = cuerpo.indexOf('if (!(await refrescarCliente())) return;');
  const iLectura = cuerpo.indexOf("localStorage.getItem('clientData')");
  const iProductos = cuerpo.indexOf('if (!(await productosDisponibles(descargaProductos))) return;');
  const iInit = cuerpo.indexOf('window.productManager.initialize(');
  const iInstancia = cuerpo.indexOf('ProductManager.getInstance(');
  ver('11 catalogo.html importa refrescarCliente y productosDisponibles de datos-cliente.js',
    /import \{ refrescarCliente, productosDisponibles \} from '\.\/js\/datos-cliente\.js';/.test(html));
  ver('11 la descarga de productos.json empieza al cargar el modulo', /const descargaProductos = leerProductosCatalogo\(\);/.test(html) &&
    html.indexOf('const descargaProductos') < inicio);
  ver('11 refrescarCliente antes de la primera lectura de clientData', inicio > 0 && iRefresco > 0 && iRefresco < iLectura,
    `${iRefresco} / ${iLectura}`);
  ver('11 productos.json obligatorio antes de crear e inicializar productManager',
    iProductos > 0 && iProductos < iInstancia && iProductos < iInit, `${iProductos} / ${iInstancia} / ${iInit}`);
}

console.log(`\n${ok}/${ok + fallas} pruebas bien`);
process.exit(fallas ? 1 : 0);
