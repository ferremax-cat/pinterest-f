// PRUEBA DE "MIS PEDIDOS" DEL CLIENTE (tanda 5: js/mis-pedidos-cliente.js y la
// opcion del menu en js/funcionalidades-menu.js) con jsdom.
// El menu: la opcion aparece solo si el servidor dice que la cuenta esta
// habilitada (una consulta por sesion, con el token); nunca para el personal,
// nunca con un servidor viejo, un error o sin conexion, y nunca por venir en
// funcionalidades.json. La hoja: titulo, pedidos del mas nuevo al mas viejo,
// "N artículos", "3 × NOMBRE" con el codigo, la fecha con cero adelante, sin
// pedidos, error, que cada apertura vuelve a pedir la lista, y la LISTA BLANCA:
// aunque el servidor mandara estado, precio, total o impreso, la pantalla no
// los muestra (nunca "anulado" ni nada que lo sugiera). Datos sinteticos; no
// conecta a nada. El buscador (tanda 5b): con 6 lineas o mas entre todos los
// pedidos, busca en todos a la vez por codigo y nombre sin acentos, oculta los
// pedidos sin coincidencias, dice cuantas coinciden y en cuales, y "Ninguna línea
// coincide." si no hay; la lista blanca sigue valiendo con el buscador.
// Uso, desde la raiz del proyecto:
//   node test/pedidos/prueba_mis_pedidos_cliente.mjs
import { JSDOM, RAIZ } from './preparar.mjs';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { createRequire } from 'module';

let ok = 0, fallas = 0;
const ver = (nombre, cond, extra = '') => { if (cond) ok++; else { fallas++; console.log('FALLA:', nombre, extra); } };
const cortada = e => { console.log('FALLA: la prueba se corto con un error de JavaScript:', String((e && e.stack) || e).slice(0, 300));
  console.log(`\n${ok}/${ok + fallas + 1} pruebas bien`); process.exit(1); };
process.on('uncaughtException', cortada);
process.on('unhandledRejection', cortada);

// Los modulos reales, copiados a una carpeta temporal. Cada escenario importa su
// propia copia de mis-pedidos-cliente.js (estado nuevo, como una pagina recien abierta)
const dir = mkdtempSync(join(tmpdir(), 'ferremax-prueba-'));
process.on('exit', () => { try { rmSync(dir, { recursive: true, force: true }); } catch (e) {} });
mkdirSync(join(dir, 'js'));
writeFileSync(join(dir, 'package.json'), '{ "type": "module" }\n');
copyFileSync(join(RAIZ, 'js', 'hoja.js'), join(dir, 'js', 'hoja.js'));
copyFileSync(join(RAIZ, 'js', 'ver-pedido.js'), join(dir, 'js', 'ver-pedido.js'));   // sinAcentos, para el buscador
const MODULO = readFileSync(join(RAIZ, 'js', 'mis-pedidos-cliente.js'));
const MENU = readFileSync(join(RAIZ, 'js', 'funcionalidades-menu.js'), 'utf8');
const { VirtualConsole } = createRequire(join(RAIZ, 'package.json'))('jsdom');
let nCopia = 0;

const tick = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };
const texto = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();

// funcionalidades.json de prueba: el cliente tiene "Mi Cuenta"; extraCliente simula que
// alguien agrego mis_pedidos_recientes al rol desde el Excel
function funcData(extraCliente = []) {
  return {
    funcionalidades: {
      mi_cuenta: { id: 'mi_cuenta', nombre: 'Mi Cuenta', icono: '👤', activa: true },
      mis_pedidos: { id: 'mis_pedidos', nombre: 'Mis Pedidos', icono: '📝', activa: true },
      mis_pedidos_recientes: { id: 'mis_pedidos_recientes', nombre: 'Mis pedidos (Excel)', icono: '📋', activa: true }
    },
    roles: {
      cliente_estandar: { funcionalidades: ['mi_cuenta'].concat(extraCliente) },
      vendedor_estandar: { funcionalidades: ['mis_pedidos'] },
      admin: { funcionalidades: ['all'] }
    }
  };
}

/**
 * Una pagina nueva. rol: el de la sesion ('' sin sesion); token: si ya hay token;
 * habilitado(b): la respuesta a soloHabilitado (una funcion: puede tirar o demorar);
 * lista(b): la respuesta a la lista. guardado: lo que ya habia en sessionStorage.
 * menuAntes: el menu se arma antes de cargar el modulo
 */
async function escenario({ rol = 'cliente_estandar', cuenta = '100', token = true, habilitado = () => ({ ok: true, habilitado: true }),
  lista = () => ({ ok: true, habilitado: true, horas: 72, pedidos: [] }), guardado = {}, extraCliente = [], menuAntes = false } = {}) {
  const dom = new JSDOM(`<!doctype html><html><head></head><body>
    <button id="menu-funcionalidades-trigger"></button>
    <div id="menu-funcionalidades" style="display:none"><div class="menu-funcionalidades-content"></div></div>
  </body></html>`, { url: 'https://ferremax.test/catalogo.html', runScripts: 'outside-only', virtualConsole: new VirtualConsole() });
  const w = dom.window;
  await tick(4);
  for (const k of ['window', 'document', 'sessionStorage', 'localStorage', 'CustomEvent', 'Event'])
    globalThis[k] = k === 'window' ? w : w[k];
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.alert = () => {};
  localStorage.setItem('clientData', JSON.stringify({ account: cuenta, name: 'Cliente ' + cuenta }));
  if (rol) sessionStorage.setItem('authRol', rol);
  if (token) sessionStorage.setItem('authToken', 'tok');
  Object.entries(guardado).forEach(([k, v]) => sessionStorage.setItem(k, v));
  const llamadas = [];
  w.Api = { llamar: async (b, reintentos, margen) => {
    llamadas.push({ b: JSON.parse(JSON.stringify(b)), reintentos, margen });
    if (b.accion !== 'mis_pedidos_recientes') return { ok: false, error: 'accion_desconocida' };
    return b.soloHabilitado === true ? habilitado(b) : lista(b);
  } };
  w.fetch = async url => ({ json: async () => (String(url).includes('funcionalidades_usuarios')
    ? { usuarios: { [cuenta]: { clave: cuenta, nombre: 'Cliente ' + cuenta, rol: rol || 'cliente_estandar', numero_cuenta: cuenta } } }
    : funcData(extraCliente)) });
  // La clase del menu queda en el ambito del eval: se la expone para la prueba
  w.eval(MENU + '\n;window.__MenuPrueba = FuncionalidadesMenu;');
  const Menu = w.__MenuPrueba;
  const menu = new Menu();
  const nombre = 'mpc-' + (++nCopia) + '.js';
  writeFileSync(join(dir, 'js', nombre), MODULO);
  let mod;
  if (menuAntes) { await menu.init(); mod = await import(pathToFileURL(join(dir, 'js', nombre)).href); }
  else { mod = await import(pathToFileURL(join(dir, 'js', nombre)).href); await tick(); await menu.init(); }
  await tick();
  const items = () => [...document.querySelectorAll('.menu-funcionalidad-item')].map(x => x.dataset.funcId);
  const item = () => document.querySelector('.menu-funcionalidad-item[data-func-id="mis_pedidos_recientes"]');
  const consultas = () => llamadas.filter(x => x.b.soloHabilitado === true);
  const pedidasLista = () => llamadas.filter(x => x.b.accion === 'mis_pedidos_recientes' && x.b.soloHabilitado !== true);
  const hoja = () => document.querySelector('.hj-fondo');
  return { w, mod, menu, llamadas, items, item, consultas, pedidasLista, hoja };
}

// ============ el menu ============
{
  const e = await escenario();
  ver('menu: cliente habilitado, aparece "Mis pedidos"', !!e.item() && texto(e.item()) === '📋 Mis pedidos' &&
    JSON.stringify(e.items()) === '["mi_cuenta","mis_pedidos_recientes"]', JSON.stringify(e.items()));
  ver('menu: una sola consulta, con el token, soloHabilitado, 1 reintento y 12 s', e.consultas().length === 1 &&
    JSON.stringify(e.consultas()[0].b) === '{"accion":"mis_pedidos_recientes","soloHabilitado":true,"token":"tok"}' &&
    e.consultas()[0].reintentos === 1 && e.consultas()[0].margen === 12000, JSON.stringify(e.llamadas));
  ver('menu: la respuesta queda en la sesion, con la cuenta', sessionStorage.getItem('misPedidosHabilitado') === '{"cuenta":"100","habilitado":true}');
  ver('menu: no se pidio la lista todavia', e.pedidasLista().length === 0);
  e.w.dispatchEvent(new e.w.Event('x'));
  document.dispatchEvent(new CustomEvent('auth:token-listo'));
  await tick();
  ver('menu: otro aviso de token no vuelve a consultar', e.consultas().length === 1);
  // Tocar la opcion abre la hoja
  e.item().click();
  await tick();
  ver('menu: tocar "Mis pedidos" abre la hoja y pide la lista', !!e.hoja() && texto(e.hoja().querySelector('.hj-titulo')) === 'Mis pedidos de las últimas 72 horas' &&
    e.pedidasLista().length === 1);
}
{
  // La respuesta llega despues de armado el menu: el aviso lo vuelve a armar
  let soltar;
  const e = await escenario({ habilitado: () => new Promise(r => { soltar = () => r({ ok: true, habilitado: true }); }) });
  ver('menu: mientras el servidor no contesta, sin la opcion', !e.item());
  soltar(); await tick();
  ver('menu: al llegar el si, aparece (sin duplicarse)', !!e.item() && e.items().filter(x => x === 'mis_pedidos_recientes').length === 1);
}
{
  const e = await escenario({ menuAntes: true });
  ver('menu: armado antes de cargar el modulo, igual aparece', !!e.item());
}
{
  const e = await escenario({ habilitado: () => ({ ok: true, habilitado: false }) });
  ver('menu: no habilitado, no aparece', !e.item() && JSON.stringify(e.items()) === '["mi_cuenta"]', JSON.stringify(e.items()));
  ver('menu: el no tambien queda en la sesion', sessionStorage.getItem('misPedidosHabilitado') === '{"cuenta":"100","habilitado":false}');
}
for (const [caso, f] of [['servidor viejo (accion_desconocida)', () => ({ ok: false, error: 'accion_desconocida' })],
  ['un error', () => ({ ok: false, error: 'no_habilitado' })], ['sin conexion', () => { throw new Error('sin conexion'); }],
  ['ok sin habilitado', () => ({ ok: true })], ['habilitado como texto', () => ({ ok: true, habilitado: 'si' })]]) {
  const e = await escenario({ habilitado: f });
  ver('menu: ' + caso + ', no aparece', !e.item());
  ver('menu: ' + caso + ', no queda nada guardado', sessionStorage.getItem('misPedidosHabilitado') === null);
  document.dispatchEvent(new CustomEvent('auth:token-listo')); await tick();
  ver('menu: ' + caso + ', no reintenta en esta pagina', e.consultas().length === 1, e.consultas().length);
}
for (const rol of ['vendedor_estandar', 'admin', 'oficina', '']) {
  const e = await escenario({ rol });
  ver('menu: ' + (rol || 'sin rol') + ', no aparece y no consulta', !e.item() && e.llamadas.length === 0, JSON.stringify(e.llamadas));
}
{
  const e = await escenario({ rol: 'admin', extraCliente: [] });
  ver('menu: el admin ve todas las de funcionalidades.json menos "Mis pedidos" del cliente', !e.items().includes('mis_pedidos_recientes') &&
    e.items().includes('mis_pedidos'), JSON.stringify(e.items()));
}
{
  // Si algun dia funcionalidades.json la trae para el cliente (desde el Excel), igual manda el servidor
  const e = await escenario({ extraCliente: ['mis_pedidos_recientes'], habilitado: () => ({ ok: true, habilitado: false }) });
  ver('menu: en funcionalidades.json pero no habilitado: no aparece', !e.item(), JSON.stringify(e.items()));
  const e2 = await escenario({ extraCliente: ['mis_pedidos_recientes'] });
  ver('menu: en funcionalidades.json y habilitado: una sola vez, la de la app', e2.items().filter(x => x === 'mis_pedidos_recientes').length === 1 &&
    texto(e2.item()) === '📋 Mis pedidos', JSON.stringify(e2.items()));
}
{
  // Cliente sin token: no consulta; cuando llega el token, si
  const e = await escenario({ token: false });
  ver('menu: cliente sin token, no consulta ni aparece', e.llamadas.length === 0 && !e.item());
  sessionStorage.setItem('authToken', 'tok');
  document.dispatchEvent(new CustomEvent('auth:token-listo')); await tick();
  ver('menu: llega el token, consulta y aparece', e.consultas().length === 1 && !!e.item());
}
{
  // Una consulta por sesion: otra pagina de la misma sesion usa lo guardado
  const e = await escenario({ guardado: { misPedidosHabilitado: '{"cuenta":"100","habilitado":true}' } });
  ver('menu: guardado si en la sesion, aparece sin consultar', !!e.item() && e.llamadas.length === 0, JSON.stringify(e.llamadas));
  const e2 = await escenario({ guardado: { misPedidosHabilitado: '{"cuenta":"100","habilitado":false}' } });
  ver('menu: guardado no en la sesion, no aparece y no consulta', !e2.item() && e2.llamadas.length === 0);
  const e3 = await escenario({ guardado: { misPedidosHabilitado: '{"cuenta":"200","habilitado":true}' } });
  ver('menu: guardado de otra cuenta, vuelve a consultar', e3.consultas().length === 1 && !!e3.item());
  const e4 = await escenario({ guardado: { misPedidosHabilitado: 'roto{' } });
  ver('menu: guardado ilegible, vuelve a consultar', e4.consultas().length === 1 && !!e4.item());
}

// ============ la hoja ============
const L = (sku, nombre, cantidad) => ({ sku, nombre, cantidad });
const DOS = [
  { numero: 'CLI-15', fecha: '2026-12-22T17:49:00.000Z', lineas: [L('ROT123', 'TORNILLO AUTOPERF 8X1', 3), L('BM6911', 'LLAVE TERMICA 2X20', 1.5)] },
  { numero: 'CLI-14', fecha: '2026-12-01T12:05:00.000Z', lineas: [L('ROT9', 'ARANDELA PLANA 1/4', 10)] }
];
{
  const e = await escenario({ lista: () => ({ ok: true, habilitado: true, horas: 72, pedidos: DOS }) });
  await e.mod.abrir(); await tick();
  const h = e.hoja();
  const cabs = [...h.querySelectorAll('.mpc-cab')].map(texto);
  ver('hoja: el titulo', texto(h.querySelector('.hj-titulo')) === 'Mis pedidos de las últimas 72 horas');
  ver('hoja: los pedidos en el orden del servidor, con numero, fecha y "N artículos"',
    JSON.stringify(cabs) === '["Pedido N° CLI-15 · mar 22/12 14:49 · 2 artículos","Pedido N° CLI-14 · mar 01/12 09:05 · 1 artículo"]', JSON.stringify(cabs));
  const lins = [...h.querySelectorAll('.mpc-linea')].map(texto);
  ver('hoja: cada linea "cantidad × NOMBRE" y el codigo', JSON.stringify(lins) ===
    '["3 × TORNILLO AUTOPERF 8X1 ROT123","1,5 × LLAVE TERMICA 2X20 BM6911","10 × ARANDELA PLANA 1/4 ROT9"]', JSON.stringify(lins));
  ver('hoja: el codigo aparte, en gris', texto(h.querySelector('.mpc-cod')) === 'ROT123' && /mpc-cod[^}]*color: #888/.test(document.getElementById('mpc-estilos')?.textContent || ''));
  ver('hoja: la lista se pide con el token, 1 reintento y 12 s', JSON.stringify(e.pedidasLista()[0].b) === '{"accion":"mis_pedidos_recientes","token":"tok"}' &&
    e.pedidasLista()[0].reintentos === 1 && e.pedidasLista()[0].margen === 12000, JSON.stringify(e.pedidasLista()));
  ver('hoja: sin precios ni totales en la pantalla', !/\$/.test(h.textContent));
  ver('hoja: un boton Cerrar que la cierra', [...h.querySelectorAll('.hj-pie button')].map(b => b.textContent).join() === 'Cerrar' &&
    (h.querySelector('.mpc-cerrar').click(), !e.hoja()));
  await e.mod.abrir(); await tick();
  ver('hoja: cada apertura vuelve a pedir la lista', e.pedidasLista().length === 2);
}
{
  // fechaCorta: zona de Argentina, cero adelante, medianoche como 00
  const e = await escenario();
  const f = e.mod.fechaCorta;
  ver('fecha: "mar 01/12 09:05" (cero adelante en dia, mes y hora)', f('2026-12-01T12:05:00.000Z') === 'mar 01/12 09:05', f('2026-12-01T12:05:00.000Z'));
  ver('fecha: la medianoche de Argentina es 00:00 del dia', f('2026-12-03T03:00:00.000Z') === 'jue 03/12 00:00', f('2026-12-03T03:00:00.000Z'));
  ver('fecha: ilegible o vacia, nada', f('escrito a mano') === '' && f('') === '' && f(undefined) === '');
}
{
  // LISTA BLANCA: el servidor manda de mas y la pantalla no lo muestra
  const sucio = [{ numero: 'CLI-20', fecha: '2026-12-22T17:49:00.000Z', estado: 'anulado', anulado: true, impreso: 'si', total: 987654,
    precio: 12345, revision: 'APP-99', revisadoEn: 'APP-99', pendiente: true, observaciones: ['PAGA TOTAL'],
    lineas: [{ sku: 'X1', nombre: 'COSA', cantidad: 2, precio: 12345, subtotal: 24690, estado: 'ANULADO por oficina', mecanismo: 'otra_lista' }] },
  { numero: 'CLI-19', fecha: '2026-12-22T15:00:00.000Z', estado: 'Anulado: incompleto', lineas: [L('X2', 'OTRA', 1)] }];
  const e = await escenario({ lista: () => ({ ok: true, habilitado: true, horas: 72, pedidos: sucio, estado: 'anulado', total: 1 }) });
  await e.mod.abrir(); await tick();
  const h = e.hoja();
  const html = h.innerHTML, tx = h.textContent;
  ver('lista blanca: nunca "anul", ni en el texto ni en el HTML', !/anul/i.test(html) && !/anul/i.test(tx), tx.slice(0, 200));
  ver('lista blanca: ni "estado", ni "pendiente", ni "revis", ni "impres"', !/estado|pendiente|revis|impres/i.test(html), tx.slice(0, 200));
  ver('lista blanca: ni "$", ni el precio, ni el total, ni el subtotal', !/\$/.test(tx) && !/12345|12\.345|987654|987\.654|24690|24\.690/.test(html), tx);
  ver('lista blanca: ni observaciones ni el mecanismo', !/PAGA|otra_lista/i.test(html));
  ver('lista blanca: los dos pedidos se muestran igual que cualquier otro',
    [...h.querySelectorAll('.mpc-cab')].map(texto).join(' | ') === 'Pedido N° CLI-20 · mar 22/12 14:49 · 1 artículo | Pedido N° CLI-19 · mar 22/12 12:00 · 1 artículo' &&
    texto(h.querySelector('.mpc-linea')) === '2 × COSA X1', [...h.querySelectorAll('.mpc-cab')].map(texto).join(' | '));
}
{
  // Escape: lo que viene del servidor se muestra como texto
  const e = await escenario({ lista: () => ({ ok: true, pedidos: [{ numero: 'CLI-<i>1</i>', fecha: '', lineas: [L('<b>C</b>', 'Llave <b>200W</b> & "x"', 1)] }] }) });
  await e.mod.abrir(); await tick();
  const h = e.hoja();
  ver('escape: nombre, codigo y numero como texto, sin etiquetas', texto(h.querySelector('.mpc-nom')) === 'Llave <b>200W</b> & "x"' &&
    texto(h.querySelector('.mpc-cod')) === '<b>C</b>' && texto(h.querySelector('.mpc-cab')) === 'Pedido N° CLI-<i>1</i> · 1 artículo' &&
    !h.querySelector('.hj-cuerpo b:not(.mpc-cant), .hj-cuerpo i'), h.querySelector('.hj-cuerpo').innerHTML.slice(0, 300));
}
{
  const e = await escenario({ lista: () => ({ ok: true, habilitado: true, horas: 72, pedidos: [] }) });
  await e.mod.abrir(); await tick();
  ver('hoja: sin pedidos, su texto', texto(e.hoja().querySelector('.hj-cuerpo')) === 'No cargaste pedidos en las últimas 72 horas.');
}
for (const [caso, f] of [['ok:false', () => ({ ok: false, error: 'no_habilitado' })], ['sin conexion', () => { throw new Error('x'); }],
  ['sin la lista', () => ({ ok: true })], ['la lista no es una lista', () => ({ ok: true, pedidos: 'x' })]]) {
  const e = await escenario({ lista: f });
  await e.mod.abrir(); await tick();
  ver('hoja: ' + caso + ', el texto de error', texto(e.hoja().querySelector('.hj-cuerpo')) === 'No se pudieron traer tus pedidos. Probá de nuevo en unos minutos.');
}
{
  // Cerrada mientras esperaba: no pinta nada ni se rompe
  let soltar;
  const e = await escenario({ lista: () => new Promise(r => { soltar = () => r({ ok: true, pedidos: DOS }); }) });
  const pendiente = e.mod.abrir(); await tick();
  ver('hoja: mientras espera, "Buscando tus pedidos…"', texto(e.hoja().querySelector('.hj-cuerpo')) === 'Buscando tus pedidos…');
  e.hoja().querySelector('.mpc-cerrar').click();
  soltar(); await pendiente; await tick();
  ver('hoja: cerrada antes de la respuesta, no reaparece', !e.hoja() && !document.querySelector('.mpc-pedido'));
}

// ============ el buscador (tanda 5b) ============
const SEIS = [
  { numero: 'CLI-15', fecha: '2026-12-22T17:49:00.000Z', lineas: [L('ROT123', 'TORNILLO AUTOPERF 8X1', 3), L('ROT10', 'ARANDELA PLANA 1/4', 50),
    L('BM6911', 'LLAVE TÉRMICA 2X20', 1), L('CA20', 'CINTA AISLADORA NEGRA', 12)] },
  { numero: 'CLI-14', fecha: '2026-12-21T15:56:00.000Z', lineas: [L('ROT14', 'TUERCA 1/4', 100), L('PVC12', 'CAÑO PVC 1/2 X 4 M', 6),
    L('CA21', 'CINTA AISLADORA ROJA', 2)] }
];
const escribir = (el, v) => { el.value = v; el.dispatchEvent(new window.Event('input', { bubbles: true })); };
{
  const e = await escenario({ lista: () => ({ ok: true, habilitado: true, horas: 72, pedidos: SEIS }) });
  await e.mod.abrir(); await tick();
  const h = e.hoja();
  const inp = h.querySelector('.mpc-buscar');
  const visibles = () => [...h.querySelectorAll('.mpc-pedido')].filter(x => !x.hidden).map(x => x.dataset.numero);
  const lineasVis = () => [...h.querySelectorAll('.mpc-linea')].filter(x => !x.hidden && !x.closest('.mpc-pedido').hidden)
    .map(x => texto(x.querySelector('.mpc-cod')));
  const resumen = () => { const r = h.querySelector('.mpc-resumen'); return r && !r.hidden ? texto(r) : ''; };
  const ninguna = () => !h.querySelector('.mpc-ninguna').hidden;
  ver('buscador: con 7 lineas entre los dos pedidos, aparece arriba, como el de "Ver pedido"', !!inp &&
    inp.classList.contains('cc-buscar') && inp.classList.contains('vp-buscar') && inp.type === 'search' &&
    inp.placeholder === 'Buscar en tus pedidos (código o nombre)' && h.querySelector('.hj-cuerpo').firstElementChild === inp);
  ver('buscador: vacio, todo a la vista y sin resumen', JSON.stringify(visibles()) === '["CLI-15","CLI-14"]' && lineasVis().length === 7 &&
    resumen() === '' && !ninguna());
  escribir(inp, 'rot1');
  ver('buscador: por codigo, en los dos pedidos a la vez', JSON.stringify(lineasVis()) === '["ROT123","ROT10","ROT14"]' &&
    JSON.stringify(visibles()) === '["CLI-15","CLI-14"]', JSON.stringify(lineasVis()));
  ver('buscador: cuantas y en cuales', resumen() === '3 líneas coinciden, en 2 pedidos: N° CLI-15 (2) y CLI-14 (1).', resumen());
  ver('buscador: el encabezado de cada pedido no cambia', texto(h.querySelector('.mpc-cab')) === 'Pedido N° CLI-15 · mar 22/12 14:49 · 4 artículos');
  escribir(inp, 'cano');
  ver('buscador: "cano" encuentra "CAÑO" y oculta entero el pedido sin coincidencias', JSON.stringify(visibles()) === '["CLI-14"]' &&
    JSON.stringify(lineasVis()) === '["PVC12"]' && h.querySelector('.mpc-pedido[data-numero="CLI-15"]').hidden, JSON.stringify(visibles()));
  ver('buscador: con una sola, en singular', resumen() === '1 línea coincide, en el pedido N° CLI-14.', resumen());
  escribir(inp, 'TERMICA');
  ver('buscador: "TERMICA" encuentra "TÉRMICA" (sin acentos ni mayusculas)', JSON.stringify(lineasVis()) === '["BM6911"]' &&
    resumen() === '1 línea coincide, en el pedido N° CLI-15.', resumen());
  // Escrito con acento tambien encuentra (la busqueda se compara sin acentos, como en "Ver pedido")
  escribir(inp, 'térmica');
  ver('buscador: "térmica" (con acento) encuentra "TÉRMICA"', JSON.stringify(lineasVis()) === '["BM6911"]', JSON.stringify(lineasVis()));
  escribir(inp, 'CAÑO');
  ver('buscador: "CAÑO" (con eñe) encuentra "CAÑO PVC"', JSON.stringify(lineasVis()) === '["PVC12"]', JSON.stringify(lineasVis()));
  escribir(inp, 'cinta');
  ver('buscador: por nombre, una en cada pedido', resumen() === '2 líneas coinciden, en 2 pedidos: N° CLI-15 (1) y CLI-14 (1).', resumen());
  escribir(inp, 'zzz');
  ver('buscador: sin coincidencias, los pedidos ocultos y "Ninguna línea coincide."', visibles().length === 0 && ninguna() && resumen() === '' &&
    texto(h.querySelector('.mpc-ninguna')) === 'Ninguna línea coincide.');
  escribir(inp, '   ');
  ver('buscador: borrar el texto (o solo espacios) vuelve todo y saca el resumen', visibles().length === 2 && lineasVis().length === 7 &&
    resumen() === '' && !ninguna());
  escribir(inp, 'rot');
  ver('buscador: sin precios ni nada mas mientras busca', !/\$|anul|estado|pendiente|revis|impres/i.test(h.textContent), h.textContent.slice(0, 200));
  h.querySelector('.mpc-cerrar').click();
  await e.mod.abrir(); await tick();
  ver('buscador: al reabrir empieza vacio, con todo a la vista', e.hoja().querySelector('.mpc-buscar').value === '' &&
    [...e.hoja().querySelectorAll('.mpc-pedido')].every(x => !x.hidden));
}
{
  // Pocas lineas: sin buscador (como "Ver pedido")
  const cinco = [{ ...SEIS[0] }, { ...SEIS[1], lineas: SEIS[1].lineas.slice(0, 1) }];
  const e = await escenario({ lista: () => ({ ok: true, pedidos: cinco }) });
  await e.mod.abrir(); await tick();
  ver('buscador: con 5 lineas entre todos, no aparece', !e.hoja().querySelector('.mpc-buscar') && !e.hoja().querySelector('.mpc-resumen') &&
    e.hoja().querySelectorAll('.mpc-linea').length === 5);
  const e6 = await escenario({ lista: () => ({ ok: true, pedidos: [{ ...SEIS[0] }, { ...SEIS[1], lineas: SEIS[1].lineas.slice(0, 2) }] }) });
  await e6.mod.abrir(); await tick();
  ver('buscador: con 6, aparece', !!e6.hoja().querySelector('.mpc-buscar'));
}
{
  // La lista blanca con el buscador: el servidor manda de mas y nada aparece, ni en el resumen
  const sucio = SEIS.map((p, k) => ({ ...p, estado: k ? 'anulado' : 'ANULADO por oficina', total: 987654, impreso: 'si', revision: 'APP-9',
    lineas: p.lineas.map(l => ({ ...l, precio: 12345, subtotal: 24690, estado: 'anulado' })) }));
  const e = await escenario({ lista: () => ({ ok: true, pedidos: sucio }) });
  await e.mod.abrir(); await tick();
  const h = e.hoja();
  escribir(h.querySelector('.mpc-buscar'), 'cinta');
  ver('lista blanca con el buscador: nunca "anul", "$", precios ni estados', !/anul|estado|pendiente|revis|impres|\$|12345|12\.345|987654|24690/i.test(h.innerHTML) &&
    texto(h.querySelector('.mpc-resumen')) === '2 líneas coinciden, en 2 pedidos: N° CLI-15 (1) y CLI-14 (1).', texto(h.querySelector('.mpc-resumen')));
  escribir(h.querySelector('.mpc-buscar'), 'anulado');
  ver('lista blanca con el buscador: buscar "anulado" no encuentra nada (el estado no esta en las lineas)',
    !h.querySelector('.mpc-ninguna').hidden && [...h.querySelectorAll('.mpc-pedido')].every(x => x.hidden));
}
{
  // Escape en el resumen
  const raros = [{ numero: 'CLI-<i>1</i>', fecha: '', lineas: SEIS[0].lineas }, { numero: 'CLI-2 & "x"', fecha: '', lineas: SEIS[1].lineas }];
  const e = await escenario({ lista: () => ({ ok: true, pedidos: raros }) });
  await e.mod.abrir(); await tick();
  const h = e.hoja();
  escribir(h.querySelector('.mpc-buscar'), 'cinta');
  ver('escape: el resumen muestra los numeros como texto', texto(h.querySelector('.mpc-resumen')) === '2 líneas coinciden, en 2 pedidos: N° CLI-<i>1</i> (1) y CLI-2 & "x" (1).' &&
    !h.querySelector('.mpc-resumen i'), texto(h.querySelector('.mpc-resumen')));
}

console.log(`\n${ok}/${ok + fallas} pruebas bien`);
process.exit(fallas ? 1 : 0);
