// PRUEBA DE PUNTA A PUNTA DEL CARRITO DE CLIENTES (v48), con jsdom y la app real
// (api.js, sesion.js, registro-fallos.js, config.js, carrito.js, carrito-panel.js,
// revision.js y lo que importan). Cada llamada al servidor va al Codigo.gs real,
// cargado con servidor_simulado.cjs (hojas en memoria, login real con token).
// - un cliente de la lista clientes_carrito entra sin token, pregunta, pide el
//   token, ve el carrito, agrega y confirma; el vendedor lo ve en pendientes, lo
//   revisa y confirma la revision;
// - una cuenta fuera de la lista, la lista vacia y un servidor viejo: como hoy;
// - el token rechazado: sin carrito, sin franja, y queda registrado;
// - una sola consulta de pendientes al arrancar;
// - la guarda del origen (2d): abrir un segundo pedido del mismo cliente con el
//   primero abierto y cargado avisa y no pisa nada; el carrito vacio no bloquea;
// - los errores nuevos del servidor (2e, tanda 0): origen_ya_revisado deja el pedido
//   bloqueado con su texto y sin borrar nada, y "Volver al carrito" lo saca sin
//   borrar lineas; cantidad_invalida y diferencias_invalidas se rechazan antes de
//   escribir y el carrito sigue entero; el N° de id_con_otro_contenido se escapa.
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
  // Para los casos del toque: demorar o hacer fallar pedidos_pendientes. numeroDe(pedido):
  // cambia el numero de cada pedido de la respuesta (2d: en la bandeja pero sin numero).
  // respuestaGuardar(body): responde guardar_pedido sin pasar por el servidor (2e: un
  // servidor nuevo que rechaza antes de escribir)
  const ctl = { demoraPendientesMs: 0, fallarPendientes: false, numeroDe: null, respuestaGuardar: null };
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
        if (body.accion === 'guardar_pedido' && ctl.respuestaGuardar) {
          const r = ctl.respuestaGuardar(body);
          return { ok: true, text: async () => JSON.stringify(r), json: async () => r };
        }
        const resp = srv.post(body);
        if (body.accion === 'pedidos_pendientes' && ctl.numeroDe) (resp.pedidos || []).forEach(ctl.numeroDe);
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

// 2d. La guarda del origen: el carrito de una cuenta recuerda un solo pedido del
// cliente. Abrir otro encima lo pisaba y el primero quedaba en la bandeja
prepararServidor({ lista: '100,200' });
{
  const pedCli = (id, cuenta, lineas) => ({ id, cliente: cuenta, lista: 'D', canal: 'app',
    totalBruto: 100 * lineas.length, totalNeto: 100 * lineas.length,
    lineas: lineas.map(([sku, cantidad]) => ({ sku, nombre: 'x', cantidad, listaAplicada: 'D',
      mecanismo: 'lista_cliente', precioBase: 100, precio: 100, subtotal: 100 * cantidad })) });
  const t100 = srv.post({ accion: 'login', clave: '100' }).token;
  const t200 = srv.post({ accion: 'login', clave: '200' }).token;
  const g1 = srv.post({ accion: 'guardar_pedido', token: t100, pedido: pedCli('a-1', '100', [['P001', 2]]) });
  const g2 = srv.post({ accion: 'guardar_pedido', token: t100, pedido: pedCli('a-2', '100', [['P002', 1], ['P003', 1]]) });
  const g3 = srv.post({ accion: 'guardar_pedido', token: t200, pedido: pedCli('b-1', '200', [['P003', 4]]) });
  // Un CLI de tres lineas, para comprobar que vuelven completas
  const g4 = srv.post({ accion: 'guardar_pedido', token: t100, pedido: pedCli('a-3', '100', [['P001', 3], ['P002', 2], ['P003', 1]]) });
  ver('2d tres pedidos de clientes: CLI-1 y CLI-2 de la 100, CLI-3 de la 200',
    g1.numero === 'CLI-1' && g2.numero === 'CLI-2' && g3.numero === 'CLI-3', JSON.stringify([g1, g2, g3]));

  p = await pagina('vendedor', null, { tokenYa: true });
  await dormir(3300);
  await tick(10);
  const C = p.w.Carrito;
  const detalles = () => p.llamadas.filter(a => a === 'pedido_detalle').length;
  const bandeja = async () => { p.Q('#panel-revision')?.remove(); p.Q('#btn-revision').click();
    return esperar(() => p.Q('#panel-revision')?.dataset.estado === 'listo'); };
  const fila = id => p.Q(`#panel-revision .rv-abrir[data-id="${id}"]`);
  const bloqueo = () => p.Q('#panel-revision .rv-bloqueo');
  const vista = () => p.w.Precios.getClienteVista()?.cuenta;
  const carritoAbierto = () => p.Q('#carrito-panel')?.style.display === 'flex';
  const cerrarCarrito = () => { p.Q('#carrito-panel .cp-cerrar')?.click(); return !carritoAbierto(); };
  // Los dos textos del aviso "otro pedido": el abierto esta en la bandeja con su numero, o no
  // (fuera de la bandeja, o en la bandeja sin numero)
  const TEXTO_EN_BANDEJA = n => `Ya estás revisando el pedido N° ${n} de este cliente. Confirmalo o vacialo antes de abrir otro.`;
  const TEXTO_FUERA_DE_BANDEJA = 'Ya estás revisando otro pedido de este cliente. Andá al carrito, revisalo y decidí antes de abrir otro.';

  ver('2d la bandeja muestra los tres', await bandeja() && !!fila('a-1') && !!fila('a-2') && !!fila('b-1'));
  fila('a-1')?.click();
  ver('2d abre el CLI-1: su linea y su origen en el carrito de la 100',
    await esperar(() => C.getOrigen('100') === 'a-1' && C.cantidadDe('P001', '100') === 2), JSON.stringify(C.leer('100')));

  // Otro cliente mientras tanto: sin problema, cada cuenta tiene su carrito
  await bandeja();
  fila('b-1')?.click();
  ver('2d el CLI-3 de otro cliente abre igual que hoy', await esperar(() => C.getOrigen('200') === 'b-1' &&
    C.cantidadDe('P003', '200') === 4) && vista() === '200' && C.getOrigen('100') === 'a-1');

  // El segundo pedido de la 100, con el CLI-1 abierto y cargado: aviso, sin tocar nada
  ver('2d (premisa) carrito cerrado', cerrarCarrito());
  await bandeja();
  let antes = detalles();
  fila('a-2')?.click();
  ver('2d el CLI-2 con el CLI-1 abierto: aviso con el numero del abierto',
    await esperar(() => !!bloqueo()) && bloqueo()?.dataset.motivo === 'otro' &&
    bloqueo()?.querySelector('p')?.textContent === TEXTO_EN_BANDEJA('CLI-1') && !!bloqueo()?.querySelector('.rv-ir-carrito'),
    bloqueo()?.textContent);
  await tick(10);
  ver('2d ... el origen sigue siendo el CLI-1 y el carrito no cambio', C.getOrigen('100') === 'a-1' &&
    C.cantidadDe('P001', '100') === 2 && C.cantidadDe('P002', '100') === 0, JSON.stringify(C.leer('100')));
  ver('2d ... sin pedir el detalle al servidor, sin abrir el carrito, y el boton sigue disponible', detalles() === antes &&
    !carritoAbierto() && fila('a-2')?.disabled === false && fila('a-2')?.textContent === 'Revisar');
  ver('2d ... el aviso queda debajo de su fila', !!bloqueo() && bloqueo().previousElementSibling === fila('a-2')?.closest('.pp-fila'));

  // En la bandeja pero sin numero (vacio o sin la propiedad: el servidor de hoy siempre lo
  // manda, uno anterior a la v49 no): el texto neutro, igual que fuera de la bandeja
  for (const [modo, quitarNumero] of [['vacio', x => { x.numero = ''; }], ['sin la propiedad', x => { delete x.numero; }]]) {
    p.ctl.numeroDe = x => { if (x.id === 'a-1') quitarNumero(x); };
    await bandeja();
    ver(`2d (premisa) numero ${modo}: el CLI-1 esta en la bandeja y su fila no muestra numero`,
      !!fila('a-1') && !fila('a-1').closest('.pp-fila')?.querySelector('.pp-numero'));
    antes = detalles();
    fila('a-2')?.click();
    ver(`2d en la bandeja con el numero ${modo}: texto neutro, sin "N°" ni "undefined", con "Ir al carrito"`,
      await esperar(() => !!bloqueo()) && bloqueo()?.dataset.motivo === 'otro' &&
      bloqueo()?.querySelector('p')?.textContent === TEXTO_FUERA_DE_BANDEJA &&
      !/N°|Confirmalo|undefined|null/.test(bloqueo()?.textContent || '') && !!bloqueo()?.querySelector('.rv-ir-carrito'),
      bloqueo()?.textContent);
    ver(`2d ... numero ${modo}: el origen sigue en el CLI-1, el carrito no cambio y sin pedir el detalle`,
      C.getOrigen('100') === 'a-1' && C.cantidadDe('P001', '100') === 2 && C.cantidadDe('P002', '100') === 0 &&
      detalles() === antes);
  }
  // De vuelta al caso normal: el aviso se regenera con el numero del CLI-1, y de ese sale
  // el clic de "Ir al carrito" (el recorrido que ya estaba probado no cambia)
  p.ctl.numeroDe = null;
  await bandeja();
  fila('a-2')?.click();
  ver('2d con el numero de vuelta: el aviso vuelve a decir N° CLI-1', await esperar(() => !!bloqueo()) &&
    bloqueo()?.querySelector('p')?.textContent === TEXTO_EN_BANDEJA('CLI-1'), bloqueo()?.textContent);
  p.Q('#panel-revision .rv-ir-carrito')?.click();
  ver('2d "Ir al carrito" elige la 100 y abre su carrito', await esperar(() => vista() === '100' && carritoAbierto()) &&
    !p.Q('#panel-revision'), String(vista()));

  // El mismo pedido otra vez, con una cantidad cambiada por el vendedor: no se pisa
  C.agregar('P001', 5, '100');
  ver('2d (premisa) carrito cerrado otra vez', cerrarCarrito());
  await bandeja();
  antes = detalles();
  fila('a-1')?.click();
  ver('2d reabrir el CLI-1: abre el carrito sin recargar (queda el 5 del vendedor)',
    await esperar(() => carritoAbierto() && !p.Q('#panel-revision')) && C.cantidadDe('P001', '100') === 5 &&
    detalles() === antes && C.getOrigen('100') === 'a-1', JSON.stringify(C.leer('100')));

  // Un pedido esperando confirmacion en la 100: aviso propio, el origen no se toca
  // (con el carrito cerrado: lo que sigue toca el carrito por debajo)
  cerrarCarrito();
  C.setPendiente({ id: 'en-vuelo', lineas: [] }, '100');
  await bandeja();
  antes = detalles();
  fila('a-2')?.click();
  ver('2d con un pedido esperando confirmacion: aviso y nada cambia', await esperar(() => !!bloqueo()) &&
    bloqueo()?.dataset.motivo === 'pendiente' && bloqueo()?.textContent.includes('esperando confirmación') &&
    C.getOrigen('100') === 'a-1' && detalles() === antes, bloqueo()?.textContent);
  C.borrarPendiente('100');

  // Solo observaciones (sin articulos): tambien es algo cargado
  C.quitar('P001', '100');
  C.setAjustePedido({ observaciones: [{ clave: 'x', items: [] }] }, '100');
  await bandeja();
  fila('a-2')?.click();
  ver('2d sin articulos pero con una observacion: aviso', await esperar(() => !!bloqueo()) &&
    bloqueo()?.dataset.motivo === 'otro' && C.getOrigen('100') === 'a-1');
  C.setAjustePedido({ observaciones: [] }, '100');

  // El hueco: el vendedor quito todo con la X. quitar no borra el origen y la caja
  // vacia no tiene Vaciar: si la guarda bloqueara, no tendria salida
  ver('2d (premisa) sin articulos el origen sigue anotado', C.leer('100').length === 0 && C.getOrigen('100') === 'a-1');
  await bandeja();
  fila('a-2')?.click();
  ver('2d con el carrito vacio el CLI-2 abre: se toma el CLI-1 como abandonado',
    await esperar(() => C.getOrigen('100') === 'a-2' && C.cantidadDe('P002', '100') === 1) && !bloqueo(),
    JSON.stringify([C.getOrigen('100'), C.leer('100')]));

  // Salir con Vaciar (el boton del carrito, con su confirmacion) y abrir el otro
  await esperar(() => !!p.Q('#carrito-panel .cp-vaciar'));
  p.Q('#carrito-panel .cp-vaciar')?.click();
  await esperar(() => !!p.Q('#carrito-panel .cp-confirma-vaciar'));
  p.Q('#carrito-panel .cp-confirma-vaciar')?.click();
  ver('2d Vaciar borra el origen', await esperar(() => C.getOrigen('100') === '' && C.leer('100').length === 0));
  await bandeja();
  fila('a-1')?.click();
  ver('2d despues de vaciar, el CLI-1 abre', await esperar(() => C.getOrigen('100') === 'a-1' &&
    C.cantidadDe('P001', '100') === 2) && !bloqueo());

  // La lista se actualizo con el panel abierto: el CLI-2 ya se reviso en otra parte y
  // su fila quedo vieja. La guarda se aplica con la cuenta del detalle
  await bandeja();
  const tV = sessionStorage.getItem('authToken');
  srv.post({ accion: 'guardar_pedido', token: tV, pedido: { ...pedCli('rev-a2', '100', [['P002', 1]]), idOrigen: 'a-2', revision: 1 } });
  await p.w.Revision.consultarPendientes();
  ver('2d (premisa) el panel sigue mostrando la fila vieja del CLI-2', !!fila('a-2'));
  fila('a-2')?.click();
  ver('2d fila vieja: la guarda igual avisa y el origen sigue en el CLI-1', await esperar(() => !!bloqueo()) &&
    C.getOrigen('100') === 'a-1' && C.cantidadDe('P002', '100') === 0 && fila('a-2')?.textContent === 'Revisar',
    JSON.stringify([C.getOrigen('100'), bloqueo()?.textContent]));

  // ---- Volver a las lineas originales del CLI. Antes de la guarda, tocar Revisar otra
  // vez recargaba; ahora no (para no pisar lo cambiado). El camino es Vaciar y Revisar
  const vaciarUI = async () => {
    if (!carritoAbierto()) p.w.CarritoPanel.abrir();
    await esperar(() => !!p.Q('#carrito-panel .cp-vaciar'));
    p.Q('#carrito-panel .cp-vaciar')?.click();
    await esperar(() => !!p.Q('#carrito-panel .cp-confirma-vaciar'));
    p.Q('#carrito-panel .cp-confirma-vaciar')?.click();
    return esperar(() => C.getOrigen('100') === '' && C.leer('100').length === 0);
  };
  const lineasDe = c => C.leer(c).sort((x, y) => x.orden - y.orden).map(l => [l.sku, l.cantidad]);
  const ORIGINAL_A3 = JSON.stringify([['P001', 3], ['P002', 2], ['P003', 1]]);
  ver('2d (premisa) el CLI-4 de tres lineas', g4.numero === 'CLI-4', JSON.stringify(g4));
  ver('2d (premisa) se vacia el CLI-1 con Vaciar', await vaciarUI());
  cerrarCarrito();
  await bandeja();
  fila('a-3')?.click();
  ver('2d abre el CLI-4 con sus tres lineas', await esperar(() => C.getOrigen('100') === 'a-3' &&
    JSON.stringify(lineasDe('100')) === ORIGINAL_A3), JSON.stringify(lineasDe('100')));
  C.quitar('P002', '100');                 // borra una linea por error
  C.agregar('P001', 7, '100');             // y cambia otra cantidad
  cerrarCarrito();
  await bandeja();
  antes = detalles();
  fila('a-3')?.click();
  ver('2d tocar Revisar otra vez ya no recarga (queda lo cambiado)', await esperar(() => carritoAbierto()) &&
    detalles() === antes && JSON.stringify(lineasDe('100')) === JSON.stringify([['P001', 7], ['P003', 1]]),
    JSON.stringify(lineasDe('100')));
  ver('2d Vaciar', await vaciarUI());
  cerrarCarrito();
  await bandeja();
  fila('a-3')?.click();
  ver('2d Vaciar y Revisar el mismo CLI: vuelven las tres lineas originales, con sus cantidades y su orden',
    await esperar(() => C.getOrigen('100') === 'a-3' && JSON.stringify(lineasDe('100')) === ORIGINAL_A3) && !bloqueo(),
    JSON.stringify(lineasDe('100')));
  ver('2d ... sin marcas de "vos tenias" y con los tres articulos como del cliente',
    C.leer('100').every(l => !l.cantVendedor) &&
    JSON.stringify(C.getOrigenSkus('100').slice().sort()) === JSON.stringify(['P001', 'P002', 'P003']),
    JSON.stringify([C.leer('100'), C.getOrigenSkus('100')]));

  // ---- El origen fantasma: el carrito apunta al CLI-4 y tiene articulos, pero el CLI-4
  // ya no esta en la bandeja (otro lo confirmo desde otra maquina). Queda el CLI-1 pendiente
  srv.post({ accion: 'guardar_pedido', token: tV, pedido: { ...pedCli('rev-a3', '100', [['P001', 3]]), idOrigen: 'a-3', revision: 1 } });
  cerrarCarrito();
  await bandeja();
  ver('2d (premisa) el CLI-4 ya no esta en la bandeja, el CLI-1 si, y el carrito sigue apuntando al CLI-4 con articulos',
    !fila('a-3') && !!fila('a-1') && C.getOrigen('100') === 'a-3' && C.leer('100').length === 3);
  antes = detalles();
  fila('a-1')?.click();
  ver('2d origen fuera de la bandeja: bloquea el CLI-1 con el otro texto (sin numero y sin "Confirmalo"), con "Ir al carrito"',
    await esperar(() => !!bloqueo()) && bloqueo()?.dataset.motivo === 'otro' &&
    bloqueo()?.querySelector('p')?.textContent === TEXTO_FUERA_DE_BANDEJA &&
    !/N°|Confirmalo|undefined|null/.test(bloqueo()?.textContent || '') && !!bloqueo()?.querySelector('.rv-ir-carrito'),
    bloqueo()?.textContent);
  ver('2d ... sin pedir el detalle, y el carrito no cambio', detalles() === antes && C.getOrigen('100') === 'a-3' &&
    JSON.stringify(lineasDe('100')) === ORIGINAL_A3);
  p.Q('#panel-revision .rv-ir-carrito')?.click();
  ver('2d ... "Ir al carrito" lleva al carrito de la 100', await esperar(() => vista() === '100' && carritoAbierto()));
  ver('2d ... Vaciar sigue siendo la salida', await vaciarUI());
  cerrarCarrito();
  await bandeja();
  fila('a-1')?.click();
  ver('2d ... despues de vaciar, el CLI-1 abre', await esperar(() => C.getOrigen('100') === 'a-1' &&
    JSON.stringify(lineasDe('100')) === JSON.stringify([['P001', 2]])) && !bloqueo(), JSON.stringify(lineasDe('100')));
}
await terminar(p);

// 2e. Errores nuevos del servidor (tanda 0). Codigo.gs todavia no los da: la respuesta
// la arma ctl.respuestaGuardar, como la daria un servidor nuevo que rechaza antes de escribir
prepararServidor({ lista: '100' });
{
  const t100 = srv.post({ accion: 'login', clave: '100' }).token;
  srv.post({ accion: 'guardar_pedido', token: t100, pedido: { id: 'e-1', cliente: '100', lista: 'D', canal: 'app',
    totalBruto: 300, totalNeto: 300, lineas: [['P001', 2], ['P002', 1]].map(([sku, cantidad]) => ({ sku, nombre: 'x', cantidad,
      listaAplicada: 'D', mecanismo: 'lista_cliente', precioBase: 100, precio: 100, subtotal: 100 * cantidad })) } });

  p = await pagina('vendedor', null, { tokenYa: true });
  await dormir(3300);
  await tick(10);
  const C = p.w.Carrito;
  const panel = () => p.Q('#carrito-panel');
  const enPendiente = () => !!p.Q('#carrito-panel .cp-reintentar');
  const textoPendiente = () => p.QQ('#carrito-panel .cp-exito-det')[0]?.textContent ?? '';
  const avisoError = () => p.Q('#carrito-panel .cp-aviso-error')?.childNodes[0]?.textContent ?? '';
  const guardados = () => p.llamadas.filter(a => a === 'guardar_pedido').length;
  const lineas = () => JSON.stringify(C.leer('100').map(l => [l.sku, l.cantidad]).sort());
  const ORIGINAL = JSON.stringify([['P001', 2], ['P002', 1]]);
  const escrito = () => [cab().length, srv.estado.hojas.pedidos_lineas.length].join('/');
  const confirmar = async () => {
    if (panel()?.style.display !== 'flex') p.w.CarritoPanel.abrir();
    await esperar(() => !!p.Q('#carrito-panel .cp-confirmar'));
    await dormir(300);
    p.Q('#carrito-panel .cp-confirmar')?.click();
  };
  // Los textos, escritos aca y no tomados de la app: si la app los cambia, la prueba lo ve
  const TEXTO_REVISADO = n => `Este pedido del cliente ya fue revisado en el N° ${n} y esta revisión no se guardó. Consultá con la oficina antes de continuar.`;
  const TEXTO_REVISADO_SIN_NUMERO = 'Este pedido del cliente ya tiene otra revisión y esta no se guardó. Consultá con la oficina antes de continuar.';
  const TEXTO_CANTIDAD = 'Hay un artículo con una cantidad que no vale y el pedido no se guardó. Revisá las cantidades y confirmá de nuevo.';
  const TEXTO_DIFERENCIAS = 'No se pudo registrar lo que cambió respecto del pedido del cliente y el pedido no se guardó. Confirmá de nuevo; si se repite, consultá con la oficina.';

  p.Q('#btn-revision').click();
  await esperar(() => p.Q('#panel-revision')?.dataset.estado === 'listo');
  p.Q('#panel-revision .rv-abrir[data-id="e-1"]')?.click();
  ver('2e (premisa) el CLI cargado en el carrito de la 100, con su origen',
    await esperar(() => C.getOrigen('100') === 'e-1' && lineas() === ORIGINAL), lineas());
  // Trabajo del vendedor ademas de lo del cliente (una observacion libre): tiene que
  // sobrevivir a "Volver al carrito". Va antes del rechazo: con un pendiente no se puede editar
  C.setAjustePedido({ ...C.getAjustePedido('100'), obsLibre: 'trabajo del vendedor' }, '100');

  // ---- origen_ya_revisado, con el N° de la revision que ya existe
  p.ctl.respuestaGuardar = () => ({ ok: false, error: 'origen_ya_revisado', numero: 7 });
  const antes = escrito();
  await confirmar();
  ver('2e origen_ya_revisado: queda la confirmacion pendiente, con el texto y el N° de la otra revision',
    await esperar(() => enPendiente() && textoPendiente() === TEXTO_REVISADO(7)), textoPendiente());
  ver('2e ... sin el codigo crudo, sin "Vaciá" (la vista no tiene ese boton) y sin "undefined"',
    !/origen_ya_revisado|Vaci|undefined/.test(panel()?.textContent || ''), panel()?.textContent);
  ver('2e ... el pedido sigue en ::pendiente, con su origen, y el carrito no se vacio',
    C.getPendiente('100')?.pedido?.idOrigen === 'e-1' && lineas() === ORIGINAL && C.getOrigen('100') === 'e-1',
    JSON.stringify([C.getPendiente('100'), C.leer('100')]));
  ver('2e ... en el servidor no se escribio nada', escrito() === antes, escrito());
  const idPendiente = C.getPendiente('100')?.pedido?.id;
  let g = guardados();
  p.Q('#carrito-panel .cp-reintentar')?.click();
  ver('2e Reintentar manda el mismo pedido y vuelve el mismo texto, sin borrar nada',
    await esperar(() => guardados() === g + 1) && await esperar(() => enPendiente() && textoPendiente() === TEXTO_REVISADO(7)) &&
    C.getPendiente('100')?.pedido?.id === idPendiente && lineas() === ORIGINAL, textoPendiente());

  // Sin N° en la respuesta: el texto no lo menciona
  p.ctl.respuestaGuardar = () => ({ ok: false, error: 'origen_ya_revisado' });
  g = guardados();
  p.Q('#carrito-panel .cp-reintentar')?.click();
  ver('2e origen_ya_revisado sin N°: el texto sin numero, sin "N°" ni "undefined"',
    await esperar(() => guardados() === g + 1) && await esperar(() => enPendiente() && textoPendiente() === TEXTO_REVISADO_SIN_NUMERO) &&
    !/N°|undefined|null/.test(textoPendiente()), textoPendiente());

  // Un N° con caracteres de HTML: se ve como texto, no se interpreta
  p.ctl.respuestaGuardar = () => ({ ok: false, error: 'origen_ya_revisado', numero: '<img src="x" class="inyectada">' });
  g = guardados();
  p.Q('#carrito-panel .cp-reintentar')?.click();
  ver('2e el N° se escapa: se lee tal cual y no se crea ningun elemento',
    await esperar(() => guardados() === g + 1) && await esperar(() => textoPendiente() === TEXTO_REVISADO('<img src="x" class="inyectada">')) &&
    !p.Q('#carrito-panel img.inyectada'), textoPendiente());

  // ---- "Volver al carrito": saca el pendiente sin borrar ninguna linea
  const volver = () => p.Q('#carrito-panel .cp-volver-carrito');
  ver('2e con origen_ya_revisado esta el boton "Volver al carrito"', !!volver() && volver().textContent === 'Volver al carrito',
    panel()?.innerHTML.slice(0, 300));
  volver()?.click();
  ver('2e "Volver al carrito" saca el pendiente y muestra el carrito para editar',
    await esperar(() => !C.getPendiente('100') && !enPendiente() && !!p.Q('#carrito-panel .cp-confirmar')), panel()?.textContent.slice(0, 200));
  ver('2e ... no borra ninguna linea, ni el origen, ni el ajuste del vendedor',
    lineas() === ORIGINAL && C.getOrigen('100') === 'e-1' && C.getAjustePedido('100').obsLibre === 'trabajo del vendedor',
    JSON.stringify([C.leer('100'), C.getOrigen('100'), C.getAjustePedido('100')]));

  // ---- id_con_otro_contenido: el mismo criterio para el N° (escapado), y sin "Volver al carrito"
  p.ctl.respuestaGuardar = () => ({ ok: false, error: 'id_con_otro_contenido', numero: '<img src="x" class="inyectada2">' });
  await confirmar();
  ver('2e id_con_otro_contenido: el N° se escapa, se lee tal cual y no se crea ningun elemento',
    await esperar(() => enPendiente() && textoPendiente() ===
      'Este pedido figura guardado (N° <img src="x" class="inyectada2">) con otro contenido. Consultá con la oficina antes de continuar.') &&
    !p.Q('#carrito-panel img.inyectada2'), textoPendiente());
  ver('2e ... con ese error no esta "Volver al carrito" (puede estar guardado: volver invitaria a duplicarlo)', !volver());
  p.ctl.respuestaGuardar = () => ({ ok: false, error: 'id_con_otro_contenido' });
  g = guardados();
  p.Q('#carrito-panel .cp-reintentar')?.click();
  ver('2e id_con_otro_contenido sin N°: sin "N°", sin "undefined" y sin parentesis vacios',
    await esperar(() => guardados() === g + 1) && await esperar(() => textoPendiente() ===
      'Este pedido figura guardado con otro contenido. Consultá con la oficina antes de continuar.'), textoPendiente());

  // Para seguir: la oficina resolvio y se saca el pendiente
  C.borrarPendiente('100');
  p.Q('#carrito-panel .cp-pend-cerrar')?.click();
  ver('2e (premisa) sin pendiente, el carrito y su origen siguen enteros',
    !C.getPendiente('100') && lineas() === ORIGINAL && C.getOrigen('100') === 'e-1');

  // ---- cantidad_invalida y diferencias_invalidas: rechazados antes de escribir, en el primer intento
  for (const [codigo, texto] of [['cantidad_invalida', TEXTO_CANTIDAD], ['diferencias_invalidas', TEXTO_DIFERENCIAS]]) {
    p.ctl.respuestaGuardar = () => ({ ok: false, error: codigo });
    const antesE = escrito();
    g = guardados();
    await confirmar();
    ver(`2e ${codigo}: aviso con su texto, sin pendiente y sin la vista de confirmacion pendiente`,
      await esperar(() => guardados() === g + 1) && await esperar(() => avisoError() === texto) &&
      !C.getPendiente('100') && !enPendiente(), JSON.stringify([avisoError(), panel()?.textContent.slice(0, 200)]));
    ver(`2e ... ${codigo}: el carrito sigue entero, con su origen, y en el servidor no se escribio nada`,
      lineas() === ORIGINAL && C.getOrigen('100') === 'e-1' && escrito() === antesE, JSON.stringify([C.leer('100'), escrito()]));
  }

  // ---- Sin error: el mismo carrito se confirma como siempre y la revision queda con su origen
  p.ctl.respuestaGuardar = null;
  await confirmar();
  ver('2e despues de los rechazos, el mismo carrito se confirma y la revision queda vinculada al CLI',
    await esperar(() => !!p.Q('#carrito-panel .cp-exito-num'), 8000) && cab().some(f => col(f, 'id_pedido_origen') === 'e-1'),
    panel()?.textContent.slice(0, 200));

  // ---- "Volver al carrito" y despues Vaciar: la otra salida normal
  srv.post({ accion: 'guardar_pedido', token: t100, pedido: { id: 'e-2', cliente: '100', lista: 'D', canal: 'app',
    totalBruto: 400, totalNeto: 400, lineas: [{ sku: 'P003', nombre: 'x', cantidad: 4, listaAplicada: 'D',
      mecanismo: 'lista_cliente', precioBase: 100, precio: 100, subtotal: 400 }] } });
  p.Q('#panel-revision')?.remove();
  p.Q('#btn-revision').click();
  await esperar(() => p.Q('#panel-revision')?.dataset.estado === 'listo');
  p.Q('#panel-revision .rv-abrir[data-id="e-2"]')?.click();
  ver('2e (premisa) el segundo CLI cargado', await esperar(() => C.getOrigen('100') === 'e-2' && lineas() === '[["P003",4]]'), lineas());
  p.ctl.respuestaGuardar = () => ({ ok: false, error: 'origen_ya_revisado', numero: 9 });
  await confirmar();
  ver('2e (premisa) origen_ya_revisado con el boton', await esperar(() => !!volver()));
  volver()?.click();
  ver('2e ... "Volver al carrito" deja las lineas', await esperar(() => !C.getPendiente('100') && !!p.Q('#carrito-panel .cp-vaciar')) &&
    lineas() === '[["P003",4]]');
  p.Q('#carrito-panel .cp-vaciar')?.click();
  await esperar(() => !!p.Q('#carrito-panel .cp-confirma-vaciar'));
  p.Q('#carrito-panel .cp-confirma-vaciar')?.click();
  ver('2e ... y despues Vaciar funciona como siempre: sin lineas, sin origen y sin pendiente',
    await esperar(() => lineas() === '[]' && C.getOrigen('100') === '' && !C.getPendiente('100')), lineas());
  p.ctl.respuestaGuardar = null;
}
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
