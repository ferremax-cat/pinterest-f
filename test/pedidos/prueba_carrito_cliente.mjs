// PRUEBA DE PUNTA A PUNTA DEL CARRITO DE CLIENTES (v48), con jsdom y la app real
// (api.js, sesion.js, registro-fallos.js, config.js, carrito.js, carrito-panel.js,
// revision.js y lo que importan). Cada llamada al servidor va al Codigo.gs real,
// cargado con servidor_simulado.cjs (hojas en memoria, login real con token).
// - un cliente de la lista clientes_carrito entra sin token, pregunta, pide el
//   token, ve el carrito, agrega y confirma; el vendedor lo ve en pendientes, lo
//   revisa y confirma la revision;
// - una cuenta fuera de la lista, la lista vacia y un servidor viejo: como hoy;
// - el token rechazado: sin carrito, sin franja, y queda registrado;
// - una sola consulta de pendientes al arrancar.
// Uso, desde la raiz del proyecto: node test/pedidos/prueba_carrito_cliente.mjs
import { createRequire } from 'module';
import { join } from 'path';
import { RAIZ, JSDOM, prepararModulos } from './preparar.mjs';

const require = createRequire(import.meta.url);
const { crearServidor } = require('./servidor_simulado.cjs');

let ok = 0, fallas = 0;
const ver = (nombre, cond, extra = '') => { if (cond) ok++; else { fallas++; console.log('FALLA:', nombre, extra); } };
process.on('uncaughtException', e => { console.log('FALLA: la prueba se corto con un error de JavaScript:', e?.stack || e); console.log(`${ok}/${ok + fallas + 1} pruebas bien`); process.exit(1); });
process.on('unhandledRejection', e => { console.log('FALLA: promesa rechazada sin atender:', e?.stack || e); console.log(`${ok}/${ok + fallas + 1} pruebas bien`); process.exit(1); });

const MODULOS = ['api.js', 'registro-fallos.js', 'sesion.js', 'config.js', 'carrito.js', 'datos-catalogo.js', 'carrito-panel.js',
  'observaciones.js', 'hoja.js', 'habituales.js', 'historial-cliente.js', 'alta-cliente.js', 'revision.js', 'promo-panel.js'];
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };
const dormir = ms => new Promise(r => setTimeout(r, ms));
// Espera hasta que cond() sea verdadera, con un tope; devuelve si se cumplio
const esperar = async (cond, topeMs = 6000) => {
  const desde = Date.now();
  while (Date.now() - desde < topeMs) { if (cond()) return true; await dormir(20); }
  return !!cond();
};

// ---------- servidor ----------
const srv = crearServidor();
const USUARIOS = [['codigo', 'clave', 'nombre', 'rol', 'activo'],
  ['100', '100', 'Ferreteria Cien', 'cliente_estandar', 'SI'], ['200', '200', 'Ferreteria Doscientos', 'cliente_estandar', 'SI'],
  ['V1', 'V1', 'Vendedor Uno', 'vendedor_estandar', 'SI']];
const FINANZAS = [['cuenta', 'nombre', 'vendedor', 'saldo', 'compro_mes', 'pg_prom_3m', 'pago_mes', 'cupo_mes', 'ult_operacion', 'revendedor'],
  ['100', 'Ferreteria Cien', 'V1', 0, 0, 0, 0, 1000000, '', 'NO'], ['200', 'Ferreteria Doscientos', 'V1', 0, 0, 0, 0, 1000000, '', 'NO']];
const prepararServidor = ({ lista = '100', usuarios = USUARIOS } = {}) => srv.reiniciar({
  usuarios: JSON.parse(JSON.stringify(usuarios)), finanzas: JSON.parse(JSON.stringify(FINANZAS)),
  config: [['clave', 'valor'], ['cuenta_prueba', '999'], ['cuentas_alta', '157,158,159'], ['descuentos_total', '5,7'],
    ...(lista === null ? [] : [['clientes_carrito', lista]])]
});

// ---------- catalogo ----------
const codigos = ['P001', 'P002', 'P003'];
const catalogo = Object.fromEntries(codigos.map(c => [c, { name: 'Articulo ' + c, category: 'x', bulk: 1, prices: { D: 100, E: 90, F: 80 } }]));

// ---------- una pagina nueva (modulos nuevos, ventana nueva) ----------
// quien: 'cliente' (cuenta) o 'vendedor'. opc.servidorViejo: el doGet responde como la v47.
// opc.loginFalla: el login no responde. opc.demoraLoginMs: el login tarda
async function pagina(quien, cuenta, opc = {}) {
  const importar = prepararModulos(MODULOS);
  const dom = new JSDOM(`<!doctype html><html><body>
    <nav><input type="text" placeholder="Buscar"><div class="iconos"></div></nav>
    <div class="tarjeta"><div class="precio"></div></div>
  </body></html>`, { url: 'https://ferremax.test/catalogo.html', pretendToBeVisual: true });
  const w = dom.window;
  for (const k of ['window', 'document', 'sessionStorage', 'localStorage', 'CustomEvent', 'Event', 'HTMLElement', 'Node',
    'getComputedStyle', 'requestAnimationFrame', 'FormData'])
    globalThis[k] = k === 'window' ? w : w[k];
  w.CSS = w.CSS || {}; w.CSS.escape = w.CSS.escape || (s => String(s).replace(/["\\]/g, '\\$&')); globalThis.CSS = w.CSS;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

  // Lo que dejaria el login: cliente sin token; vendedor con su token (lo pide la pagina)
  const llamadas = [], registros = [];
  // Para los casos del toque: demorar o hacer fallar pedidos_pendientes
  const ctl = { demoraPendientesMs: 0, fallarPendientes: false };
  if (quien === 'cliente') {
    localStorage.setItem('clientData', JSON.stringify({ account: cuenta, priceList: 'D' }));
    w.menuFuncionalidades = { usuarioActual: { clave: cuenta, rol: 'cliente_estandar' } };
  } else {
    localStorage.setItem('clientData', JSON.stringify({ account: 'V1', priceList: 'D' }));
    w.menuFuncionalidades = { usuarioActual: { clave: 'V1', rol: 'vendedor_estandar' } };
    sessionStorage.setItem('authRol', 'vendedor_estandar');
    if (opc.tokenYa) {
      const l = srv.post({ accion: 'login', clave: 'V1' });
      sessionStorage.setItem('authToken', l.token); sessionStorage.setItem('authVence', String(l.vence));
      sessionStorage.setItem('authCodigo', l.codigo);
    } else {
      sessionStorage.setItem('authDegradado', '1'); sessionStorage.setItem('authMotivo', 'token_pendiente');
    }
  }

  // Servidor, formulario de fallos y archivos del catalogo
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('script.google.com')) {
      if ((init.method || 'GET') === 'POST') {
        const body = JSON.parse(init.body);
        llamadas.push(body.accion);
        if (body.accion === 'login' && opc.loginFalla) throw new Error('sin conexion (simulada)');
        if (body.accion === 'login' && opc.demoraLoginMs) await dormir(opc.demoraLoginMs);
        if (body.accion === 'pedidos_pendientes' && ctl.demoraPendientesMs) await dormir(ctl.demoraPendientesMs);
        if (body.accion === 'pedidos_pendientes' && ctl.fallarPendientes) {
          return { ok: true, text: async () => '{"ok":false,"error":"falla_simulada"}' };
        }
        const resp = srv.post(body);
        return { ok: true, text: async () => JSON.stringify(resp), json: async () => resp };
      }
      const p = Object.fromEntries(new URL(u).searchParams);
      llamadas.push('GET ' + p.accion);
      const resp = opc.servidorViejo ? { ok: false, error: 'usar POST para acciones con datos' } : srv.get(p);
      return { ok: true, json: async () => resp, text: async () => JSON.stringify(resp) };
    }
    if (u.includes('formResponse')) {
      registros.push({ usuario: init.body.get('entry.1626397435'), motivo: init.body.get('entry.2068454387'),
        detalle: init.body.get('entry.1115975132') });
      return { ok: true };
    }
    return { ok: true, json: async () => (u.includes('imagenes') ? { images: {} } : catalogo) };
  };

  // Precios, cliente elegido, productos y busqueda de clientes (simulados)
  let cuentaVista = null, repintados = 0;
  w.Precios = { getClienteVista: () => (cuentaVista ? { cuenta: cuentaVista, lista: 'D', nombre: 'Cliente ' + cuentaVista } : null),
    precioLista: s => (catalogo[s] ? 100 : null), repintarTodos: () => { repintados++; }, pintarCinta() {} };
  w.productManager = { getProduct: s => (catalogo[s] ? { nombre: catalogo[s].name, bulto: 1, precios: catalogo[s].prices, precio: 100 } : null),
    loadSpecificProducts: async () => ({}) };
  w.productManagerInstance = { loadSpecificProducts: async () => ({}) };
  w.busquedaClientes = { seleccionarCliente: async c => { cuentaVista = String(c); document.dispatchEvent(new CustomEvent('cliente:cambio')); } };

  for (const m of ['api.js', 'registro-fallos.js', 'sesion.js', 'carrito.js', 'carrito-panel.js', 'revision.js', 'promo-panel.js']) await importar(m);
  await tick();
  const $ = s => document.querySelector(s);
  const iconoEnTarjeta = () => { const t = $('.tarjeta .precio'); w.Carrito.ponerIcono(t, 'P001'); return !!$('.tarjeta .btn-carrito'); };
  return { w, $, llamadas, registros, iconoEnTarjeta, repintados: () => repintados, creada: Date.now(), ctl,
    Q: s => document.querySelector(s), QQ: s => [...document.querySelectorAll(s)],
    pendientesPedidos: () => llamadas.filter(a => a === 'pedidos_pendientes').length };
}

// Antes de la pagina siguiente: que corran los temporizadores del arranque de esta (los de
// 3 s de revision.js, entre otros) mientras sus globales siguen siendo los suyos
const terminar = async pg => { const falta = 3800 - (Date.now() - pg.creada); if (falta > 0) await dormir(falta); await tick(10); };

const cab = () => srv.estado.hojas.pedidos_cabecera.slice(1);
const ENC = srv.estado.hojas.pedidos_cabecera[0];
const col = (fila, n) => fila[ENC.indexOf(n)];

// 1. Cliente de la lista: entra sin token, pregunta, pide el token y ve el carrito; agrega y confirma
prepararServidor({ lista: '100' });
let p = await pagina('cliente', '100', { demoraLoginMs: 400 });
ver('1 al entrar, sin token: sin carrito, como hoy', !p.w.Carrito.carritoHabilitado() && !p.$('#fab-carrito'));
ver('1 llega el token', await esperar(() => !!sessionStorage.getItem('authToken')));
await tick(10);
ver('1 primero pregunta por la cuenta y despues pide el token', JSON.stringify(p.llamadas.slice(0, 2)) === '["GET carrito_cliente","login"]', JSON.stringify(p.llamadas));
ver('1 la cuenta queda marcada: carritoCliente si', sessionStorage.getItem('carritoCliente') === 'si');
ver('1 sin franja de reconexion ni sesion degradada', !p.$('#franja-sin-servicio') && !sessionStorage.getItem('authDegradado'));
ver('1 con el token: carrito habilitado, boton flotante y boton de agregar', p.w.Carrito.carritoHabilitado() && !!p.$('#fab-carrito') && p.iconoEnTarjeta());
ver('1 con el token se repintan las tarjetas', p.repintados() > 0);
p.w.Carrito.agregar('P001', 2);
p.w.Carrito.agregar('P002', 1);
p.w.CarritoPanel.abrir();
await tick(10);
ver('1 el panel muestra la vista del cliente', p.$('#carrito-panel .cp-fila-cli') && p.$('#carrito-panel').textContent.includes('Mi pedido'));
p.$('#carrito-panel .cp-confirmar').click();
ver('1 confirma: pantalla de exito', await esperar(() => !!p.$('#carrito-panel .cp-exito')), p.$('#carrito-panel')?.textContent.slice(0, 200));
const delCliente = cab().find(f => col(f, 'rol_creador') === 'cliente_estandar');
ver('1 el pedido queda con el rol y la cuenta del cliente', !!delCliente && col(delCliente, 'cliente') === '100' &&
  col(delCliente, 'usuario') === '100' && col(delCliente, 'cant_lineas') === 2, JSON.stringify(delCliente));
ver('1 sus lineas', srv.estado.hojas.pedidos_lineas.slice(1).filter(l => l[0] === delCliente?.[0]).length === 2);
ver('1 serie CLI: el pedido del cliente queda CLI-1 y la pantalla lo dice', col(delCliente, 'numero') === 'CLI-1' &&
  p.$('#carrito-panel .cp-exito-num')?.textContent.includes('N° CLI-1'), p.$('#carrito-panel .cp-exito-num')?.textContent);
ver('1 sin registros de fallos', p.registros.length === 0, JSON.stringify(p.registros));
await dormir(3200);
ver('1 el cliente no tiene el icono de revision', !p.Q('#btn-revision'));

await terminar(p);

// 2. El vendedor lo ve en pendientes, lo revisa y confirma la revision (y una sola consulta al arrancar)
p = await pagina('vendedor', null, { tokenYa: true });
document.dispatchEvent(new CustomEvent('auth:token-listo'));   // token y evento: antes eran dos consultas
await dormir(3300);
await tick(10);
ver('2 al arrancar, una sola consulta de pendientes (token ya presente y el evento)',
  p.llamadas.filter(a => a === 'pedidos_pendientes').length === 1, JSON.stringify(p.llamadas));
ver('2 el icono aparece destacado con el 1', await esperar(() => p.Q('#btn-revision')?.dataset.estado === 'hay') &&
  p.Q('#btn-revision .rv-numero')?.textContent === '1');
p.Q('#btn-revision').click();
ver('2 el toque en el icono consulta y abre el panel', await esperar(() => p.Q('#panel-revision')?.dataset.estado === 'listo') &&
  p.pendientesPedidos() === 2, JSON.stringify(p.llamadas));
ver('2 el pedido del cliente esta en la lista', p.$('#panel-revision').textContent.includes('100'));
ver('2 la fila de revisar muestra su numero: N° CLI-1', p.$('#panel-revision .pp-numero')?.textContent === 'N° CLI-1',
  p.$('#panel-revision .pp-meta')?.textContent);
p.$('#panel-revision .rv-abrir').click();
ver('2 "Revisar" carga el pedido en el carrito del vendedor', await esperar(() => p.w.Carrito.cantidadDe('P001') === 2 && p.w.Carrito.cantidadDe('P002') === 1));
ver('2 con el origen del pedido del cliente', p.w.Carrito.getOrigen() === delCliente?.[0]);
await esperar(() => !!p.$('#carrito-panel .cp-confirmar'));
await dormir(300);
p.$('#carrito-panel .cp-confirmar').click();
ver('2 confirma la revision', await esperar(() => !!p.$('#carrito-panel .cp-exito'), 8000), p.$('#carrito-panel')?.textContent.slice(0, 300));
const revision = cab().find(f => col(f, 'id_pedido_origen') === delCliente?.[0]);
ver('2 la revision toma el numero normal (1), no un CLI', col(revision, 'numero') === 1, JSON.stringify(revision && col(revision, 'numero')));
ver('2 la revision queda vinculada al pedido del cliente, como del vendedor', !!revision &&
  col(revision, 'rol_creador') === 'vendedor_estandar' && col(revision, 'cliente') === '100', JSON.stringify(revision));
await esperar(() => p.pendientesPedidos() >= 3);
ver('2 confirmar vuelve a consultar: el icono queda, gris y sin numero', p.pendientesPedidos() === 3 &&
  await esperar(() => p.Q('#btn-revision')?.dataset.estado === 'vacio') && !p.Q('#btn-revision .rv-numero'), JSON.stringify(p.llamadas));

await terminar(p);

// 2b. El token del vendedor llega despues de los 3 s: tambien una sola consulta (la del evento)
p = await pagina('vendedor', null, { demoraLoginMs: 3600 });
await dormir(4200);
await tick(10);
ver('2b token tarde: una sola consulta al arrancar', sessionStorage.getItem('authToken') &&
  p.llamadas.filter(a => a === 'pedidos_pendientes').length === 1, JSON.stringify(p.llamadas));

await terminar(p);

// 2c. El toque en el icono: a las 9 cero pendientes, a las 10 entra un pedido de cliente, a las 11 toca
prepararServidor({ lista: '100' });
p = await pagina('vendedor', null, { tokenYa: true });
await dormir(3300);
await tick(10);
const icono = () => p.Q('#btn-revision');
const gris = el => /229,\s*231,\s*235|#e5e7eb/i.test(el?.style.background || '');
const azul = el => /37,\s*99,\s*235|#2563eb/i.test(el?.style.background || '');
ver('2c con cero pendientes el icono esta, apagado (gris) y sin numero', icono()?.dataset.estado === 'vacio' &&
  !icono().querySelector('.rv-numero') && gris(icono()), icono()?.outerHTML.slice(0, 300));
icono().click();
ver('2c tocar con cero: el panel dice "No hay pedidos para revisar"', await esperar(() => p.Q('#panel-revision')?.dataset.estado === 'listo') &&
  p.Q('#panel-revision').textContent.includes('No hay pedidos para revisar') && p.pendientesPedidos() === 2, JSON.stringify(p.llamadas));
p.Q('#panel-revision .pp-cerrar').click();
const pedidoDe = (id, n) => ({ id, cliente: '100', lista: 'D', canal: 'app', totalBruto: 100 * n, totalNeto: 100 * n,
  lineas: Array.from({ length: n }, (_, i) => ({ sku: 'P00' + (i + 1), nombre: 'x', cantidad: 1, listaAplicada: 'D',
    mecanismo: 'lista_cliente', precioBase: 100, precio: 100, subtotal: 100 })) });
const tCli = srv.post({ accion: 'login', clave: '100' }).token;
srv.post({ accion: 'guardar_pedido', token: tCli, pedido: pedidoDe('las-10', 1) });   // entra un pedido de cliente
ver('2c el pedido nuevo no aparece solo (sin consulta periodica)', icono().dataset.estado === 'vacio');
p.ctl.demoraPendientesMs = 400;
icono().click();
icono().click();   // dos toques seguidos
await tick(10);
ver('2c mientras consulta, el panel dice que esta buscando', p.Q('#panel-revision')?.dataset.estado === 'buscando' &&
  p.Q('#panel-revision').textContent.includes('Buscando'));
ver('2c al llegar: el pedido nuevo en el panel y el icono destacado (azul) con el 1',
  await esperar(() => p.Q('#panel-revision')?.dataset.estado === 'listo') && p.QQ('#panel-revision .rv-abrir').length === 1 &&
  icono().dataset.estado === 'hay' && azul(icono()) && icono().querySelector('.rv-numero')?.textContent === '1');
ver('2c dos toques seguidos: una sola consulta', p.pendientesPedidos() === 3, JSON.stringify(p.llamadas));
srv.post({ accion: 'guardar_pedido', token: tCli, pedido: pedidoDe('las-11', 2) });
p.ctl.demoraPendientesMs = 0;
icono().click();
ver('2c con dos pendientes: destacado (azul) y con el 2', await esperar(() => icono().querySelector('.rv-numero')?.textContent === '2') &&
  icono().dataset.estado === 'hay' && azul(icono()) && p.QQ('#panel-revision .rv-abrir').length === 2);
p.ctl.fallarPendientes = true;
icono().click();
ver('2c si la consulta falla: la lista de antes y un aviso, no una pantalla vacia',
  await esperar(() => p.Q('#panel-revision')?.dataset.estado === 'error') && p.QQ('#panel-revision .rv-abrir').length === 2 &&
  !!p.Q('#panel-revision .pp-aviso')?.textContent.includes('lista de antes') && !p.Q('#panel-revision .pp-vacio'));
ver('2c despues de la falla el icono sigue con el 2', icono().querySelector('.rv-numero')?.textContent === '2');
p.Q('#panel-revision .pp-cerrar').click();
p.ctl.fallarPendientes = false;
p.ctl.demoraPendientesMs = 300;
icono().click();
await tick(4);
p.Q('#panel-revision .pp-cerrar').click();   // lo cierra mientras busca
await dormir(500);
ver('2c cerrado mientras buscaba: no se vuelve a abrir solo', !p.Q('#panel-revision'));

await terminar(p);

// 3. Cuenta fuera de la lista: como hoy (en la app y en el servidor)
prepararServidor({ lista: '100' });
p = await pagina('cliente', '200');
ver('3 la respuesta llega: carritoCliente no', await esperar(() => sessionStorage.getItem('carritoCliente') === 'no'));
await dormir(400);
ver('3 no pide token: la unica llamada es la pregunta', JSON.stringify(p.llamadas) === '["GET carrito_cliente"]', JSON.stringify(p.llamadas));
ver('3 sin carrito, sin boton flotante, sin boton de agregar, sin token', !p.w.Carrito.carritoHabilitado() && !p.$('#fab-carrito') &&
  !p.iconoEnTarjeta() && !sessionStorage.getItem('authToken'));
const t200 = srv.post({ accion: 'login', clave: '200' }).token;
const escrituras = srv.estado.registro.length, filas = cab().length;
const r200 = srv.post({ accion: 'guardar_pedido', token: t200, pedido: { id: 'fuera-1', cliente: '200', lista: 'D', canal: 'app',
  lineas: [{ sku: 'P001', nombre: 'x', cantidad: 1, listaAplicada: 'D', mecanismo: 'lista_cliente', precioBase: 100, precio: 100, subtotal: 100 }],
  totalBruto: 100, totalNeto: 100 } });
ver('3 en el servidor, con un token valido de esa cuenta: carrito_no_habilitado', !r200.ok && r200.error === 'carrito_no_habilitado', JSON.stringify(r200));
ver('3 y no escribe nada', srv.estado.registro.length === escrituras && cab().length === filas);

await terminar(p);

// 4. Lista vacia (sin la fila) y servidor viejo: como hoy
prepararServidor({ lista: null });
p = await pagina('cliente', '100');
ver('4 sin la fila: no', await esperar(() => sessionStorage.getItem('carritoCliente') === 'no'));
await dormir(400);
ver('4 sin la fila: solo la pregunta, sin carrito', JSON.stringify(p.llamadas) === '["GET carrito_cliente"]' && !p.w.Carrito.carritoHabilitado(), JSON.stringify(p.llamadas));
prepararServidor({ lista: '100' });
await terminar(p);
p = await pagina('cliente', '100', { servidorViejo: true });
ver('4 servidor viejo (v47): no', await esperar(() => sessionStorage.getItem('carritoCliente') === 'no'));
await dormir(400);
ver('4 servidor viejo: solo la pregunta, sin carrito', JSON.stringify(p.llamadas) === '["GET carrito_cliente"]' && !p.w.Carrito.carritoHabilitado());

await terminar(p);

// 4b. Token rechazado: la cuenta esta en la lista pero no en la hoja usuarios
prepararServidor({ lista: '100', usuarios: USUARIOS.filter(u => u[1] !== '100') });
p = await pagina('cliente', '100');
ver('4b el login se intenta y queda registrado', await esperar(() => p.registros.some(x => x.motivo === 'carrito_cliente_sin_token')), JSON.stringify(p.registros));
await dormir(2300);   // la franja de reconexion aparece a los 2 s si la sesion quedo degradada
ver('4b el cliente no ve el boton ni el carrito', !p.w.Carrito.carritoHabilitado() && !p.$('#fab-carrito') && !p.iconoEnTarjeta());
ver('4b sin franja ni sesion degradada: lo de hoy', !p.$('#franja-sin-servicio') && !sessionStorage.getItem('authDegradado') && !sessionStorage.getItem('authMotivo'));
const reg = p.registros.find(x => x.motivo === 'carrito_cliente_sin_token') || {};
ver('4b el registro dice la cuenta y el motivo, sin la clave en el usuario', reg.detalle === 'cuenta 100 · rechazado' &&
  reg.usuario === 'sin clave · (cliente_estandar)', JSON.stringify(reg));
await terminar(p);
prepararServidor({ lista: '100' });
p = await pagina('cliente', '100', { loginFalla: true });
ver('4b sin respuesta del login: registrado como sin_servicio', await esperar(() => p.registros.some(x => x.motivo === 'carrito_cliente_sin_token' &&
  x.detalle === 'cuenta 100 · sin_servicio'), 8000), JSON.stringify(p.registros));
ver('4b sin respuesta: sin carrito', !p.w.Carrito.carritoHabilitado() && !p.$('#fab-carrito'));

console.log(`${ok}/${ok + fallas} pruebas bien`);
process.exit(fallas ? 1 : 0);
