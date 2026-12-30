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
//   escribir y el carrito sigue entero; el N° de id_con_otro_contenido se escapa;
// - los otros pedidos del cliente (2f y 2g, tanda 3a): la marca en cada linea, el
//   detalle agrupado en el menu con el total entre todos (solo informativo, se
//   recalcula), una linea corta en el campo de cantidad del catalogo (control
//   estructural: va despues del campo y del OK, acotada y sin relleno, y los controles
//   siguen andando; jsdom no calcula el layout), y nada se suma, se cambia ni viaja
//   en el pedido;
// - "Vaciar" con una revision abierta (2h): dice "Dejar sin revisar", la confirmacion
//   nombra los pedidos que siguen en la bandeja (o queda neutra) y la accion es la de hoy.
// - "Ya lo pediste" (tanda 6, con mis-pedidos-cliente.js): el aviso en el campo de cantidad
//   y la marca en el carrito muestran solo lo que cargo el cliente (no la revision, y un
//   anulado como cualquiera), el campo con su estilo propio, y despues de guardar se
//   vuelven a traer; con un rechazo, no. El vendedor no ve nada.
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
  'observaciones.js', 'hoja.js', 'habituales.js', 'historial-cliente.js', 'alta-cliente.js', 'revision.js', 'promo-panel.js',
  'mis-pedidos-cliente.js', 'ver-pedido.js'];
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
const prepararServidor = ({ lista = '100', usuarios = USUARIOS, extra = [] } = {}) => srv.reiniciar({
  usuarios: JSON.parse(JSON.stringify(usuarios)), finanzas: JSON.parse(JSON.stringify(FINANZAS)),
  config: [['clave', 'valor'], ['cuenta_prueba', '999'], ['cuentas_alta', '157,158,159'], ['descuentos_total', '5,7'],
    ...(lista === null ? [] : [['clientes_carrito', lista]]), ...extra]
});

// ---------- catalogo ----------
const codigos = ['P001', 'P002', 'P003'];
const catalogo = Object.fromEntries(codigos.map(c => [c, { name: 'Articulo ' + c, category: 'x', bulk: 1, prices: { D: 100, E: 90, F: 80 } }]));

// ---------- una pagina nueva (modulos nuevos, ventana nueva) ----------
// quien: 'cliente' (cuenta) o 'vendedor'. opc.servidorViejo: el doGet responde como la v47.
// opc.loginFalla: el login no responde. opc.demoraLoginMs: el login tarda.
// opc.misPedidos: tambien carga mis-pedidos-cliente.js (tanda 6)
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
  // cuerpos: cada llamada POST tal como sale. cambiarDetalle(resp): cambia la respuesta de
  // pedido_detalle (2f: un servidor sin las listas, o un numero con HTML)
  // cambiarPendientes(resp): cambia la respuesta de pedidos_pendientes (2j: un servidor
  // sin unificar ni diasGrupo, el interruptor apagado o otro dias_grupo)
  const ctl = { demoraPendientesMs: 0, fallarPendientes: false, numeroDe: null, respuestaGuardar: null,
    cuerpos: [], cambiarDetalle: null, cambiarPendientes: null };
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
        ctl.cuerpos.push(body);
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
        if (body.accion === 'pedidos_pendientes' && ctl.cambiarPendientes && resp.ok) ctl.cambiarPendientes(resp);
        if (body.accion === 'pedido_detalle' && ctl.cambiarDetalle && resp.ok) ctl.cambiarDetalle(resp);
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
  if (opc.misPedidos) await importar('mis-pedidos-cliente.js');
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
  const TEXTO_EN_BANDEJA = n => `Ya estás revisando el pedido N° ${n} de este cliente. Confirmalo o dejalo sin revisar antes de abrir otro.`;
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

  // Solo observaciones (sin articulos): tambien es algo cargado. La observacion va
  // antes de sacar el articulo: un carrito que queda vacio suelta su origen (tanda 15)
  C.setAjustePedido({ observaciones: [{ clave: 'x', items: [] }] }, '100');
  C.quitar('P001', '100');
  await bandeja();
  fila('a-2')?.click();
  ver('2d sin articulos pero con una observacion: aviso', await esperar(() => !!bloqueo()) &&
    bloqueo()?.dataset.motivo === 'otro' && C.getOrigen('100') === 'a-1');
  C.setAjustePedido({ observaciones: [] }, '100');

  // Tanda 15: se fue lo ultimo que tenia (antes quedaba el origen anotado en una caja
  // vacia, sin Vaciar, y no vencia nunca): el carrito suelta su origen
  ver('2d sin nada cargado el origen se suelta (tanda 15)', C.leer('100').length === 0 && C.getOrigen('100') === '');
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
  // su fila quedo vieja. Antes la guarda avisaba con la cuenta del detalle ("ya estas
  // revisando otro"); desde la tanda 16 (servidor v59) pedido_detalle lo rechaza antes
  // (ya_revisado) y el aviso dice lo que paso. El carrito no se toca en ningun caso
  await bandeja();
  const tV = sessionStorage.getItem('authToken');
  srv.post({ accion: 'guardar_pedido', token: tV, pedido: { ...pedCli('rev-a2', '100', [['P002', 1]]), idOrigen: 'a-2', revision: 1 } });
  await p.w.Revision.consultarPendientes();
  ver('2d (premisa) el panel sigue mostrando la fila vieja del CLI-2', !!fila('a-2'));
  fila('a-2')?.click();
  const avisoRev = () => p.Q('#panel-revision .rv-aviso-descarte');
  ver('2d fila vieja de uno ya revisado: avisa que ya se reviso, la bandeja al dia y el origen sigue en el CLI-1',
    await esperar(() => avisoRev()?.dataset.tipo === 'error') && /^Este pedido ya se revisó en el N° APP-\d+: salió de la bandeja\.$/.test(avisoRev().textContent) &&
    C.getOrigen('100') === 'a-1' && C.cantidadDe('P002', '100') === 0 && !fila('a-2') && !bloqueo(),
    JSON.stringify([C.getOrigen('100'), avisoRev()?.textContent, bloqueo()?.textContent]));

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

// 2f. Otros pedidos del cliente en el carrito (tanda 3a; servidor 2d con avisos_pedidos=si).
// La marca en cada linea, el detalle agrupado (sin revisar, ya confirmados, ya impresos) en
// el menu y en el campo de cantidad, y al final el total entre todos, solo informativo.
// La app avisa y no decide: no suma, no cambia cantidades y no manda nada nuevo
prepararServidor({ lista: '100', extra: [['avisos_pedidos', 'si']] });
{
  const pedF = (id, lineas, extra = {}) => ({ id, cliente: '100', lista: 'D', canal: 'app',
    totalBruto: 100 * lineas.length, totalNeto: 100 * lineas.length,
    lineas: lineas.map(([sku, cantidad]) => ({ sku, nombre: 'x', cantidad, listaAplicada: 'D',
      mecanismo: 'lista_cliente', precioBase: 100, precio: 100, subtotal: 100 * cantidad })), ...extra });
  const t100 = srv.post({ accion: 'login', clave: '100' }).token;
  const tV1 = srv.post({ accion: 'login', clave: 'V1' }).token;
  const g = [
    srv.post({ accion: 'guardar_pedido', token: t100, pedido: pedF('f-0', [['P003', 1]]) }),                     // CLI-1
    srv.post({ accion: 'guardar_pedido', token: t100, pedido: pedF('f-1', [['P001', 2]]) }),                     // CLI-2 (el que se abre)
    srv.post({ accion: 'guardar_pedido', token: t100, pedido: pedF('f-2', [['P001', 3], ['P002', 1]]) }),        // CLI-3 (sin revisar)
    srv.post({ accion: 'guardar_pedido', token: t100, pedido: pedF('f-3', [['P002', 1]]) }),                     // CLI-4
    srv.post({ accion: 'guardar_pedido', token: tV1, pedido: pedF('rev-f0', [['P003', 4]], { idOrigen: 'f-0', revision: 1 }) }),   // APP-1, se imprime
    srv.post({ accion: 'guardar_pedido', token: tV1, pedido: pedF('casa-1', [['P002', 5]]) }),                   // APP-2, de la casa
    srv.post({ accion: 'guardar_pedido', token: tV1, pedido: pedF('casa-2', [['P003', 2]]) }),                   // APP-3, de la casa, se imprime
    srv.post({ accion: 'guardar_pedido', token: tV1, pedido: pedF('rev-f3', [['P002', 1]], { idOrigen: 'f-3', revision: 1 }) })    // APP-4
  ];
  ver('2f (premisa) los ocho pedidos: CLI-1 a CLI-4 y APP-1 a APP-4',
    JSON.stringify(g.map(x => x.numero)) === JSON.stringify(['CLI-1', 'CLI-2', 'CLI-3', 'CLI-4', 'APP-1', 'APP-2', 'APP-3', 'APP-4']), JSON.stringify(g));
  // Impresos: la revision APP-1 y el pedido de la casa APP-3 (la oficina marca la columna)
  for (const id of ['rev-f0', 'casa-2']) {
    const f = srv.estado.hojas.pedidos_cabecera.find(x => x[0] === id);
    f[ENC.indexOf('impreso')] = 'SI';
  }

  p = await pagina('vendedor', null, { tokenYa: true });
  await dormir(3300);
  await tick(10);
  // jsdom no tiene scrollIntoView (el menu y el campo de cantidad lo usan): se anota a
  // quien se llevo a la vista
  const llevadosALaVista = [];
  for (const k of ['Element', 'HTMLElement']) p.w[k].prototype.scrollIntoView = function () { llevadosALaVista.push(this); };
  const C = p.w.Carrito;
  const carritoAbierto = () => p.Q('#carrito-panel')?.style.display === 'flex';
  const bandeja = async () => { p.Q('#panel-revision')?.remove(); p.Q('#btn-revision').click();
    return esperar(() => p.Q('#panel-revision')?.dataset.estado === 'listo'); };
  const abrirCli = async id => { await bandeja(); p.Q(`#panel-revision .rv-abrir[data-id="${id}"]`)?.click();
    return esperar(() => C.getOrigen('100') === id && carritoAbierto()); };
  const vaciarUI = async () => {
    if (!carritoAbierto()) p.w.CarritoPanel.abrir();
    await esperar(() => !!p.Q('#carrito-panel .cp-vaciar'));
    p.Q('#carrito-panel .cp-vaciar')?.click();
    await esperar(() => !!p.Q('#carrito-panel .cp-confirma-vaciar'));
    p.Q('#carrito-panel .cp-confirma-vaciar')?.click();
    return esperar(() => C.getOrigen('100') === '' && C.leer('100').length === 0);
  };
  const redibujar = async () => { p.w.CarritoPanel.abrir(); await tick(4); };
  const marcas = sku => p.QQ(`#carrito-panel .cp-fila[data-sku="${sku}"] .cp-meta .cp-otros`).map(x => x.textContent);
  const abrirMenuDe = async sku => {
    p.QQ('.cp-panel-menu').forEach(x => x.remove());
    p.Q(`#carrito-panel .cp-menu[data-sku="${sku}"]`)?.click();
    await tick(2);
    return p.Q('.cp-panel-menu .otros-pedidos');
  };
  const grupos = el => [...(el?.querySelectorAll('.op-grupo') || [])].map(gr => ({
    grupo: gr.dataset.grupo, titulo: gr.querySelector('.op-grupo-tit')?.textContent,
    items: [...gr.querySelectorAll('.op-item')].map(x => x.textContent), nota: gr.querySelector('.op-nota')?.textContent || '' }));
  const claveOtros = () => Object.keys(localStorage).filter(k => k.endsWith('::otrosPedidos'));
  const lineas = () => JSON.stringify(C.leer('100').map(l => [l.sku, l.cantidad]).sort());
  // La fecha de hoy como la muestra la app ("mié 16/12"), con Intl y en hora de Argentina
  const partes = Object.fromEntries(new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires',
    weekday: 'short', day: '2-digit', month: '2-digit' }).formatToParts(new Date()).map(x => [x.type, x.value]));
  const HOY = `${partes.weekday.replace('.', '').toLowerCase()} ${partes.day}/${partes.month}`;
  // Los textos, escritos aca y no tomados de la app
  const OFICINA = 'No se cambian desde acá: si hay que corregir algo, avisale a la oficina.';
  // La nota de la oficina va una sola vez: en los impresos solo si no hay confirmados
  const NOTA_IMPRESOS = 'Pueden estar preparados o facturados. ' + OFICINA;
  const NOTA_IMPRESOS_CON_CONFIRMADOS = 'Pueden estar preparados o facturados.';
  const TOTAL = (c, o) => `Total entre todos: ${c + o} u. (este carrito ${c} + otros pedidos ${o}). Es solo informativo.`;

  ver('2f abre el CLI-2', await abrirCli('f-1'), JSON.stringify([C.getOrigen('100'), lineas()]));
  const cuerpo = p.ctl.cuerpos.filter(b => b.accion === 'pedido_detalle').pop();
  ver('2f pedido_detalle lleva avisos: true', cuerpo?.avisos === true && cuerpo?.id === 'f-1', JSON.stringify(cuerpo));
  ver('2f el carrito tiene solo lo del CLI-2, con su cantidad: nada se suma', lineas() === '[["P001",2]]', lineas());
  ver('2f queda la clave de los otros pedidos de esa revision', claveOtros().length === 1, JSON.stringify(claveOtros()));

  // El vendedor agrega P002 y P003 (que el cliente tiene en otros pedidos)
  C.agregar('P002', 1, '100');
  C.agregar('P003', 1, '100');
  await redibujar();
  ver('2f P001: tambien en CLI-3 (sin revisar)', JSON.stringify(marcas('P001')) === JSON.stringify(['también en CLI-3 (sin revisar)']),
    JSON.stringify(marcas('P001')));
  ver('2f P002: sin revisar, despues la revision y el pedido de la casa',
    JSON.stringify(marcas('P002')) === JSON.stringify(['también en CLI-3 (sin revisar)', 'ya va en APP-4', 'ya está en APP-2 (no lo pidió el cliente)']),
    JSON.stringify(marcas('P002')));
  ver('2f P003: la revision impresa y el pedido de la casa impreso, juntos en una marca de impresos',
    JSON.stringify(marcas('P003')) === JSON.stringify(['ya impreso en APP-1 y 1 más']),
    JSON.stringify(marcas('P003')));
  const colores = p.QQ('#carrito-panel .cp-otros').map(x => x.style.color);
  ver('2f las cuatro situaciones en el mismo color', colores.length === 5 && new Set(colores).size === 1, JSON.stringify(colores));
  ver('2f las cantidades del carrito siguen igual', lineas() === '[["P001",2],["P002",1],["P003",1]]', lineas());

  // El detalle en el menu de tres puntos
  let det = await abrirMenuDe('P002');
  ver('2f menu de P002: dos grupos, primero sin revisar y despues los confirmados',
    JSON.stringify(grupos(det)) === JSON.stringify([
      { grupo: '0', titulo: 'Sin revisar', items: [`CLI-3 · ${HOY} · 1 u.`], nota: '' },
      { grupo: '1', titulo: 'Ya confirmados', items: [`APP-4 · ${HOY} · 1 u. (de CLI-4)`, `APP-2 · ${HOY} · 5 u. (no lo pidió el cliente)`], nota: OFICINA }]),
    JSON.stringify(grupos(det)));
  ver('2f ... el total entre todos va ultimo, informativo', det?.lastElementChild?.classList.contains('op-total') &&
    det.lastElementChild.textContent === TOTAL(1, 7), det?.lastElementChild?.textContent);
  det = await abrirMenuDe('P003');
  ver('2f menu de P003: los impresos con su nota, el de la casa con su aclaracion',
    JSON.stringify(grupos(det)) === JSON.stringify([
      { grupo: '2', titulo: 'Ya impresos', items: [`APP-1 · ${HOY} · 4 u. (de CLI-1)`, `APP-3 · ${HOY} · 2 u. (no lo pidió el cliente)`], nota: NOTA_IMPRESOS }]),
    JSON.stringify(grupos(det)));
  ver('2f ... total de P003', det?.lastElementChild?.textContent === TOTAL(1, 6), det?.lastElementChild?.textContent);
  det = await abrirMenuDe('P001');
  ver('2f menu de P001: un grupo y el total', grupos(det).length === 1 && det?.lastElementChild?.textContent === TOTAL(2, 3),
    JSON.stringify([grupos(det), det?.lastElementChild?.textContent]));

  // Con los tres grupos: el orden es sin revisar, confirmados, impresos, y el total al final
  const crudo = JSON.parse(localStorage.getItem(claveOtros()[0]));
  const todos = { ...crudo, skus: { ...crudo.skus, P001: [...crudo.skus.P003, ...crudo.skus.P002] } };
  localStorage.setItem(claveOtros()[0], JSON.stringify(todos));
  await redibujar();
  det = await abrirMenuDe('P001');
  ver('2f con los tres grupos: sin revisar, confirmados, impresos (aunque lleguen en otro orden), y el total ultimo',
    JSON.stringify(grupos(det).map(x => x.grupo)) === '["0","1","2"]' && det?.lastElementChild?.classList.contains('op-total'),
    JSON.stringify(grupos(det)));
  ver('2f ... y las marcas en el mismo orden, una por situacion', JSON.stringify(marcas('P001')) === JSON.stringify(['también en CLI-3 (sin revisar)',
    'ya va en APP-4', 'ya está en APP-2 (no lo pidió el cliente)', 'ya impreso en APP-1 y 1 más']),
    JSON.stringify(marcas('P001')));
  ver('2f ... con confirmados e impresos, la nota de la oficina una sola vez',
    JSON.stringify(grupos(det).map(x => x.nota)) === JSON.stringify(['', OFICINA, NOTA_IMPRESOS_CON_CONFIRMADOS]) &&
    det.textContent.split(OFICINA).length === 2, JSON.stringify(grupos(det).map(x => x.nota)));

  // Varios pedidos en la misma situacion: una marca por situacion, con el primero y
  // "y N mas", en el orden de los grupos aunque lleguen en otro orden. Nunca mas de
  // cuatro (los de la casa impresos van con los impresos)
  const muchos = { ...crudo, skus: { ...crudo.skus, P001: [
    { tipo: 'impresa', numero: 'APP-1850', fecha: '', cantidad: 4, origenes: [] },
    { tipo: 'casa', numero: 'APP-1851', fecha: '', cantidad: 2, impreso: true },
    { tipo: 'pendiente', numero: 'CLI-83', fecha: '', cantidad: 3 },
    { tipo: 'revisada', numero: 'APP-1859', fecha: '', cantidad: 2, origenes: ['CLI-80'] },
    { tipo: 'pendiente', numero: 'CLI-85', fecha: '', cantidad: 1 },
    { tipo: 'casa', numero: 'APP-1862', fecha: '', cantidad: 6, impreso: false },
    { tipo: 'revisada', numero: 'APP-1860', fecha: '', cantidad: 1, origenes: [] },
    { tipo: 'pendiente', numero: 'CLI-86', fecha: '', cantidad: 2 },
    { tipo: 'impresa', numero: 'APP-1852', fecha: '', cantidad: 1, origenes: [] }] } };
  localStorage.setItem(claveOtros()[0], JSON.stringify(muchos));
  await redibujar();
  ver('2f nueve pedidos: cuatro marcas, una por situacion, con el primero y "y N mas"',
    JSON.stringify(marcas('P001')) === JSON.stringify(['también en CLI-83 y 2 más (sin revisar)', 'ya va en APP-1859 y 1 más',
      'ya está en APP-1862 (no lo pidió el cliente)', 'ya impreso en APP-1850 y 2 más']), JSON.stringify(marcas('P001')));

  // El menu con el detalle de los nueve: los controles (lista, descuento, Mover) siguen
  // en el menu, despues del detalle y fuera de el; el menu esta dentro de la lista con
  // desplazamiento del panel (se llega bajando) y al abrirlo se lleva a la vista.
  // jsdom no calcula el layout: el control es estructural
  llevadosALaVista.length = 0;
  det = await abrirMenuDe('P001');
  const menu = p.Q('#carrito-panel .cp-panel-menu');
  const hijosMenu = [...(menu?.children || [])].map(x => x.tagName.toLowerCase() + '.' + x.className);
  ver('2f menu con nueve pedidos: primero el detalle y despues los controles, hijos directos del menu',
    hijosMenu[0] === 'div.otros-pedidos' && !!menu?.querySelector(':scope > select.cp-lista') &&
    !!menu?.querySelector(':scope > select.cp-desc-linea') && !!menu?.querySelector(':scope > button.cp-mover') &&
    !det?.querySelector('select, input, button'), JSON.stringify(hijosMenu));
  ver('2f ... el menu esta dentro de la lista con desplazamiento del panel, debajo de su linea',
    !!menu && menu.parentElement === menu.closest('div.cp-lista') &&
    menu.previousElementSibling === p.Q('#carrito-panel .cp-fila[data-sku="P001"]'), menu?.parentElement?.className);
  ver('2f ... al abrirlo, el menu se lleva a la vista', llevadosALaVista.includes(menu), String(llevadosALaVista.length));
  ver('2f ... los controles siguen visibles y habilitados',
    ['select.cp-lista', 'select.cp-desc-linea', 'button.cp-mover'].every(s => { const el = menu?.querySelector(':scope > ' + s);
      return !!el && el.style.display !== 'none' && !el.hidden && !el.disabled; }));
  localStorage.setItem(claveOtros()[0], JSON.stringify(crudo));
  await redibujar();

  // Cambiar la cantidad en el carrito: el total se recalcula, nada mas cambia
  const inp = p.Q('#carrito-panel .cp-cant[data-sku="P001"]');
  inp.value = '4';
  inp.dispatchEvent(new p.w.Event('change'));
  await tick(4);
  det = await abrirMenuDe('P001');
  ver('2f al cambiar la cantidad a 4, el total pasa a 7 (4 + 3)', det?.lastElementChild?.textContent === TOTAL(4, 3),
    det?.lastElementChild?.textContent);
  ver('2f ... el carrito tiene el 4 del vendedor y las marcas siguen', lineas() === '[["P001",4],["P002",1],["P003",1]]' &&
    marcas('P001').length === 1, lineas());

  // El campo de cantidad del catalogo: UNA linea (el detalle va en el menu del carrito).
  // En produccion el detalle largo empujaba el campo y el OK fuera de la tarjeta. jsdom
  // no calcula el layout: el control es estructural. El aviso va despues del campo y del
  // OK, es solo texto, sin cortes de linea, y los controles siguen ahi y andan
  p.QQ('.cp-panel-menu').forEach(x => x.remove());
  const tarjeta = p.Q('.tarjeta .precio');
  const popover = () => p.Q('.popover-cantidad');
  const aviso = () => p.Q('.popover-cantidad .aviso-otros');
  const abrirCampo = async sku => {
    popover()?.remove();
    C.ponerIcono(tarjeta, sku);
    p.Q('.tarjeta .btn-carrito')?.click();
    await tick(2);
    return !!popover();
  };
  const hijos = () => [...(popover()?.children || [])].map(x => x.className);
  // Acotado: dos renglones como mucho, y sin el relleno de 15 px que la regla
  // '.container-img div' de estilos-copia.css le pone a todo div de la tarjeta
  const enUnaLinea = el => !!el && el.style.overflow === 'hidden' && el.style.maxHeight === '2.6em' &&
    el.style.whiteSpace !== 'nowrap' && /^0(px)?$/.test(el.style.padding) && /^0(px)?$/.test(el.style.margin);
  const visible = el => !!el && el.style.display !== 'none' && el.style.visibility !== 'hidden' && !el.hidden;
  const comoLinea = (sku, texto) => {
    const h = hijos();
    ver(`2f campo de cantidad de ${sku}: el campo y el OK primero, despues el aviso de la promo y el de otros pedidos`,
      h[0] === 'input-cantidad' && h[1] === 'btn-ok-cantidad' && /^aviso-promo/.test(h[2] || '') && h[3] === 'aviso-otros' &&
      p.QQ('.popover-cantidad .aviso-otros').length === 1 && aviso()?.parentElement === popover(), JSON.stringify(h));
    ver(`2f ... ${sku}: el campo y el OK siguen visibles, fuera del aviso`,
      visible(p.Q('.popover-cantidad > .input-cantidad')) && visible(p.Q('.popover-cantidad > .btn-ok-cantidad')) &&
      !aviso()?.querySelector('input, button'));
    ver(`2f ... ${sku}: una linea corta de texto (dos renglones como mucho), sin el detalle largo`, aviso()?.textContent === texto &&
      aviso()?.childElementCount === 0 && !popover()?.querySelector('.otros-pedidos, .op-grupo, .op-total') &&
      enUnaLinea(aviso()) && visible(aviso()) && aviso()?.title === texto,
      JSON.stringify([aviso()?.textContent, aviso()?.getAttribute('style')]));
  };

  ver('2f (premisa) se abre el campo de cantidad de P001', await abrirCampo('P001'));
  comoLinea('P001', 'también en CLI-3 (sin revisar) · 3 u.');
  // Los controles andan con el aviso puesto: escribir no toca el carrito, OK si
  const campo = p.Q('.popover-cantidad .input-cantidad');
  campo.value = '6';
  campo.dispatchEvent(new p.w.Event('input'));
  ver('2f ... escribir 6 no cambia el carrito ni el aviso', C.cantidadDe('P001', '100') === 4 &&
    aviso()?.textContent === 'también en CLI-3 (sin revisar) · 3 u.');
  p.Q('.popover-cantidad .btn-ok-cantidad')?.click();
  ver('2f ... OK con el aviso puesto deja 6 en el carrito y cierra el campo', C.cantidadDe('P001', '100') === 6 && !popover(),
    String(C.cantidadDe('P001', '100')));
  C.agregar('P001', 4, '100');   // de vuelta al 4 (lo que sigue lo espera)

  ver('2f (premisa) se abre el campo de cantidad de P003', await abrirCampo('P003'));
  comoLinea('P003', 'ya impreso en APP-1 · 4 u. · y 1 más');

  // El orden de los grupos vale aunque lo otrosGuardados venga en otro orden, y el numero
  // (viene del servidor) se muestra como texto
  const otrosGuardados = JSON.parse(localStorage.getItem(claveOtros()[0]));
  const cambiado = JSON.parse(JSON.stringify(otrosGuardados));
  cambiado.skus.P003 = [{ tipo: 'casa', numero: 'APP-9', fecha: '', cantidad: 2, impreso: true },
    { tipo: 'revisada', numero: 'APP-8', fecha: '', cantidad: 1, origenes: [] },
    { tipo: 'pendiente', numero: '<b>CLI-9</b>', fecha: '', cantidad: 5 }];
  localStorage.setItem(claveOtros()[0], JSON.stringify(cambiado));
  await abrirCampo('P003');
  ver('2f campo de cantidad: primero el sin revisar aunque venga ultimo, y el numero con HTML como texto',
    aviso()?.textContent === 'también en <b>CLI-9</b> (sin revisar) · 5 u. · y 2 más' && !aviso()?.querySelector('b'),
    aviso()?.innerHTML);
  localStorage.setItem(claveOtros()[0], JSON.stringify(otrosGuardados));

  // Un articulo sin otros pedidos: el aviso queda oculto y vacio
  const sinP002 = JSON.parse(JSON.stringify(otrosGuardados));
  delete sinP002.skus.P002;
  localStorage.setItem(claveOtros()[0], JSON.stringify(sinP002));
  await abrirCampo('P002');
  ver('2f campo de cantidad de un articulo sin otros pedidos: aviso oculto y vacio',
    aviso()?.style.display === 'none' && aviso()?.textContent === '' && hijos()[0] === 'input-cantidad', aviso()?.outerHTML);
  localStorage.setItem(claveOtros()[0], JSON.stringify(otrosGuardados));
  p.Q('.popover-cantidad .input-cantidad')?.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Escape' }));
  ver('2f (premisa) el campo de cantidad se cerro', !p.Q('.popover-cantidad'));

  // Un cliente no ve nada, aunque hubiera datos guardados
  sessionStorage.setItem('authRol', 'cliente_estandar');
  ver('2f como cliente: ninguna entrada y ningun texto', C.getOtrosPedidos('P001', '100').length === 0 &&
    C.htmlMarcasOtros('P001', '100') === '' && C.htmlDetalleOtros('P001', 1, '100') === '' &&
    C.textoResumenOtros('P001', '100') === '');
  sessionStorage.setItem('authRol', 'vendedor_estandar');
  await redibujar();

  // Un resto de otra revision se ignora
  localStorage.setItem(claveOtros()[0], JSON.stringify({ ...crudo, origen: 'otro-pedido' }));
  await redibujar();
  ver('2f lo guardado de otro pedido del cliente se ignora: sin marcas', p.QQ('#carrito-panel .cp-otros').length === 0 &&
    C.getOtrosPedidos('P001', '100').length === 0, JSON.stringify(marcas('P001')));
  localStorage.setItem(claveOtros()[0], JSON.stringify(crudo));
  await redibujar();

  // Confirmar: el pedido lleva lo de siempre y la clave se borra
  await esperar(() => !!p.Q('#carrito-panel .cp-confirmar'));
  await dormir(300);
  p.Q('#carrito-panel .cp-confirmar')?.click();
  ver('2f confirma la revision', await esperar(() => !!p.Q('#carrito-panel .cp-exito'), 8000), p.Q('#carrito-panel')?.textContent.slice(0, 200));
  const guardado = p.ctl.cuerpos.filter(b => b.accion === 'guardar_pedido').pop()?.pedido || {};
  ver('2f el pedido no lleva nada de los otros pedidos y va con las cantidades del carrito',
    !/otros|aviso|revisadas|cargados/i.test(Object.keys(guardado).join(',')) && guardado.idOrigen === 'f-1' &&
    JSON.stringify((guardado.lineas || []).map(l => [l.sku, l.cantidad]).sort()) === '[["P001",4],["P002",1],["P003",1]]',
    JSON.stringify(Object.keys(guardado)));
  ver('2f al confirmar se borra la clave', claveOtros().length === 0, JSON.stringify(claveOtros()));

  // Vaciar borra la clave
  p.Q('#carrito-panel .cp-cerrar')?.click();
  ver('2f (premisa) se abre el CLI-3 con sus marcas', await abrirCli('f-2') && claveOtros().length === 1);
  await redibujar();
  ver('2f ... el CLI-2 ya revisado aparece como confirmado', marcas('P001').includes('ya va en APP-5'), JSON.stringify(marcas('P001')));
  ver('2f Vaciar borra la clave', await vaciarUI() && claveOtros().length === 0, JSON.stringify(claveOtros()));

  // Sin las listas (servidor anterior a la 2d): nada guardado y ninguna marca
  p.ctl.cambiarDetalle = r => { delete r.otrosPendientes; delete r.revisadas; delete r.cargadosCasa; };
  p.Q('#carrito-panel .cp-cerrar')?.click();
  ver('2f servidor sin las listas: abre el CLI-3', await abrirCli('f-2'));
  await redibujar();
  ver('2f ... sin clave y sin marcas, y el carrito como siempre', claveOtros().length === 0 &&
    p.QQ('#carrito-panel .cp-otros').length === 0 && lineas() === '[["P001",3],["P002",1]]', lineas());
  ver('2f ... el menu sin detalle', !(await abrirMenuDe('P001')));
  await vaciarUI();

  // Un numero con caracteres de HTML: se ve como texto
  p.ctl.cambiarDetalle = r => { (r.revisadas || []).forEach(x => { x.numero = '<img src="x" class="iny3a">'; x.origenes = ['<b class="iny3b">o</b>']; }); };
  p.Q('#carrito-panel .cp-cerrar')?.click();
  await abrirCli('f-2');
  await redibujar();
  det = await abrirMenuDe('P002');
  ver('2f el numero y los origenes se escapan: se leen tal cual y no se crea ningun elemento',
    marcas('P002').includes('ya va en <img src="x" class="iny3a"> y 1 más') && !p.Q('img.iny3a') && !p.Q('b.iny3b') &&
    (det?.textContent || '').includes('(de <b class="iny3b">o</b>)'), JSON.stringify(marcas('P002')));
  p.ctl.cambiarDetalle = null;
  await vaciarUI();
}
await terminar(p);

// 2g. Con el interruptor apagado (sin avisos_pedidos): la app pide igual y no marca nada
prepararServidor({ lista: '100' });
{
  const t100 = srv.post({ accion: 'login', clave: '100' }).token;
  const ped = (id, sku, n) => ({ id, cliente: '100', lista: 'D', canal: 'app', totalBruto: 100, totalNeto: 100,
    lineas: [{ sku, nombre: 'x', cantidad: n, listaAplicada: 'D', mecanismo: 'lista_cliente', precioBase: 100, precio: 100, subtotal: 100 * n }] });
  srv.post({ accion: 'guardar_pedido', token: t100, pedido: ped('g-1', 'P001', 2) });
  srv.post({ accion: 'guardar_pedido', token: t100, pedido: ped('g-2', 'P001', 3) });
  p = await pagina('vendedor', null, { tokenYa: true });
  await dormir(3300);
  await tick(10);
  const C = p.w.Carrito;
  p.Q('#btn-revision').click();
  await esperar(() => p.Q('#panel-revision')?.dataset.estado === 'listo');
  p.Q('#panel-revision .rv-abrir[data-id="g-1"]')?.click();
  ver('2g interruptor apagado: abre el CLI', await esperar(() => C.getOrigen('100') === 'g-1' && C.cantidadDe('P001', '100') === 2));
  await tick(6);
  ver('2g ... la llamada lleva avisos y el servidor no manda las listas',
    p.ctl.cuerpos.some(b => b.accion === 'pedido_detalle' && b.avisos === true));
  ver('2g ... sin clave y sin marcas', !Object.keys(localStorage).some(k => k.endsWith('::otrosPedidos')) &&
    p.QQ('#carrito-panel .cp-otros').length === 0 && C.getOtrosPedidos('P001', '100').length === 0);
}
await terminar(p);

// 2h. "Vaciar" con una revision abierta: el pedido del cliente no se borra, vuelve a la
// bandeja sin revisar. El boton dice "Dejar sin revisar" y la confirmacion nombra los
// pedidos (o queda neutra si alguno no tiene numero en la bandeja). La accion es la de
// hoy. Sin origen, todo como hoy
prepararServidor({ lista: '100', extra: [['avisos_pedidos', 'si']] });
{
  const pedH = (id, lineas) => ({ id, cliente: '100', lista: 'D', canal: 'app',
    totalBruto: 100 * lineas.length, totalNeto: 100 * lineas.length,
    lineas: lineas.map(([sku, cantidad]) => ({ sku, nombre: 'x', cantidad, listaAplicada: 'D',
      mecanismo: 'lista_cliente', precioBase: 100, precio: 100, subtotal: 100 * cantidad })) });
  const t100 = srv.post({ accion: 'login', clave: '100' }).token;
  const g = [
    srv.post({ accion: 'guardar_pedido', token: t100, pedido: pedH('h-1', [['P001', 2]]) }),
    srv.post({ accion: 'guardar_pedido', token: t100, pedido: pedH('h-2', [['P001', 1], ['P002', 1]]) }),
    srv.post({ accion: 'guardar_pedido', token: t100, pedido: pedH('h-3', [['P003', 1]]) })
  ];
  ver('2h (premisa) tres pedidos del cliente: CLI-1, CLI-2 y CLI-3',
    JSON.stringify(g.map(x => x.numero)) === '["CLI-1","CLI-2","CLI-3"]', JSON.stringify(g));

  p = await pagina('vendedor', null, { tokenYa: true });
  await dormir(3300);
  await tick(10);
  for (const k of ['Element', 'HTMLElement']) if (!p.w[k].prototype.scrollIntoView) p.w[k].prototype.scrollIntoView = function () {};
  const C = p.w.Carrito;
  const carritoAbierto = () => p.Q('#carrito-panel')?.style.display === 'flex';
  const bandeja = async () => { p.Q('#panel-revision')?.remove(); p.Q('#btn-revision').click();
    return esperar(() => p.Q('#panel-revision')?.dataset.estado === 'listo'); };
  const fila = id => p.Q(`#panel-revision .rv-abrir[data-id="${id}"]`);
  const abrirCli = async id => { await bandeja(); fila(id)?.click();
    return esperar(() => C.getOrigen('100') === id && carritoAbierto()); };
  const boton = () => p.Q('#carrito-panel .cp-vaciar');
  const capa = () => p.Q('#carrito-panel .cp-confirma');
  const redibujar = async () => { p.w.CarritoPanel.abrir(); await tick(4); };
  const abrirConfirma = async () => {
    p.Q('#carrito-panel .cp-confirma')?.remove();
    await redibujar();
    await esperar(() => !!boton());
    boton()?.click();
    return esperar(() => !!capa());
  };
  const confirma = () => ({
    tit: capa()?.querySelector('.cp-confirma-tit')?.textContent,
    det: capa()?.querySelector('.cp-confirma-det')?.textContent,
    si: capa()?.querySelector('.cp-confirma-vaciar')?.textContent,
    no: capa()?.querySelector('.cp-confirma-cancelar')?.textContent
  });
  const claveOtros = () => Object.keys(localStorage).find(k => k.endsWith('::otrosPedidos'));
  const foto = () => JSON.stringify([C.getOrigen('100'), C.getOrigenSkus('100'),
    claveOtros() ? localStorage.getItem(claveOtros()) : null, C.leer('100').map(l => [l.sku, l.cantidad]).sort()]);
  // Los textos, escritos aca y no tomados de la app
  const UNO = q => `${q} sigue en la bandeja, sin revisar. Se borra lo que cargaste en el carrito.`;
  const VARIOS = q => `${q} siguen en la bandeja, sin revisar. Se borra lo que cargaste en el carrito.`;
  const conOrigen = (tit, det) => JSON.stringify(confirma()) ===
    JSON.stringify({ tit: '¿Dejar sin revisar?', det, si: 'Dejar sin revisar', no: 'Cancelar' });

  // A. Sin origen: como hoy
  await p.w.busquedaClientes.seleccionarCliente('100');
  C.agregar('P001', 1);
  C.agregar('P002', 1);
  ver('2h (premisa) carrito sin origen con dos articulos', C.getOrigen('100') === '' && C.leer('100').length === 2);
  ver('2h sin origen: la confirmacion es la de hoy', await abrirConfirma() && JSON.stringify(confirma()) === JSON.stringify({
    tit: '¿Vaciar el pedido?', det: 'Se van a quitar 2 artículos del pedido de Cliente 100. No se puede deshacer.',
    si: 'Vaciar pedido', no: 'Cancelar' }), JSON.stringify(confirma()));
  ver('2h sin origen: el boton dice "Vaciar"', boton()?.textContent === 'Vaciar', boton()?.textContent);
  capa()?.querySelector('.cp-confirma-vaciar')?.click();
  ver('2h sin origen: vacia como hoy', await esperar(() => C.leer('100').length === 0));

  // B. Un pedido del cliente abierto, con su numero en la bandeja
  ver('2h abre el CLI-1', await abrirCli('h-1'), foto());
  C.agregar('P003', 2);   // lo que carga el vendedor
  ver('2h (premisa) con la clave de los otros pedidos (el CLI-2 tambien tiene P001)', !!claveOtros());
  await redibujar();
  ver('2h con origen: el boton dice "Dejar sin revisar"', boton()?.textContent === 'Dejar sin revisar', boton()?.textContent);
  ver('2h la confirmacion nombra el pedido y dice que pasa', await abrirConfirma() &&
    conOrigen('¿Dejar sin revisar?', UNO('El pedido N° CLI-1')), JSON.stringify(confirma()));
  ver('2h ... el foco queda en Cancelar', p.w.document.activeElement === capa()?.querySelector('.cp-confirma-cancelar'),
    p.w.document.activeElement?.className);
  const antes = foto();
  capa()?.querySelector('.cp-confirma-cancelar')?.click();
  ver('2h Cancelar no cambia nada', !capa() && foto() === antes, foto());
  await abrirConfirma();
  p.w.document.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  ver('2h Escape no cambia nada', !capa() && foto() === antes, foto());
  await abrirConfirma();
  capa()?.dispatchEvent(new p.w.MouseEvent('click', { bubbles: true }));
  ver('2h tocar afuera no cambia nada', !capa() && foto() === antes, foto());

  // Confirmar: la misma accion de hoy
  await abrirConfirma();
  const llamadasAntes = p.ctl.cuerpos.length;
  capa()?.querySelector('.cp-confirma-vaciar')?.click();
  ver('2h "Dejar sin revisar" vacia el carrito y borra el origen, sus articulos y los otros pedidos',
    await esperar(() => C.getOrigen('100') === '' && C.leer('100').length === 0) &&
    C.getOrigenSkus('100').length === 0 && !claveOtros(), foto());
  await tick(6);
  ver('2h ... sin llamar al servidor', p.ctl.cuerpos.length === llamadasAntes,
    JSON.stringify(p.ctl.cuerpos.slice(llamadasAntes).map(b => b.accion)));
  ver('2h ... el CLI-1 sigue en la bandeja, sin revision', await bandeja() && !!fila('h-1') &&
    !cab().some(f => col(f, 'id_pedido_origen') === 'h-1'));
  p.Q('#panel-revision')?.remove();

  // C. Varios origenes (la app de hoy abre uno solo; desde la 3b la clave es una lista)
  await p.w.busquedaClientes.seleccionarCliente('100');
  C.agregar('P001', 1);
  const conOrigenes = async (lista, det, nombre) => {
    C.setOrigen(lista, ['P001']);
    ver(nombre, await abrirConfirma() && conOrigen('¿Dejar sin revisar?', det) &&
      boton()?.textContent === 'Dejar sin revisar', JSON.stringify(confirma()));
    capa()?.querySelector('.cp-confirma-cancelar')?.click();
  };
  await conOrigenes('h-1,h-2', VARIOS('Los pedidos N° CLI-1 y CLI-2'), '2h dos origenes: "los pedidos N° CLI-1 y CLI-2"');
  await conOrigenes('h-1,h-2,h-3', VARIOS('Los pedidos N° CLI-1, CLI-2 y CLI-3'), '2h tres origenes: "CLI-1, CLI-2 y CLI-3"');
  await conOrigenes(' h-2 , h-1,h-2,, ', VARIOS('Los pedidos N° CLI-2 y CLI-1'), '2h con espacios y repetidos: los dos, una vez cada uno');

  // D. Texto neutro: si algun pedido abierto no tiene numero en la bandeja
  await conOrigenes('no-esta', UNO('El pedido del cliente'), '2h el pedido abierto no esta en la bandeja: texto neutro');
  await conOrigenes('h-1,no-esta', VARIOS('Los pedidos del cliente'), '2h uno de dos fuera de la bandeja: texto neutro, sin numeros parciales');
  for (const [modo, quitar] of [['vacio', x => { x.numero = ''; }], ['sin la propiedad', x => { delete x.numero; }]]) {
    p.ctl.numeroDe = x => { if (x.id === 'h-1') quitar(x); };
    await p.w.Revision.consultarPendientes();
    await conOrigenes('h-1', UNO('El pedido del cliente'), `2h en la bandeja con el numero ${modo}: texto neutro`);
    await conOrigenes('h-1,h-2', VARIOS('Los pedidos del cliente'), `2h de dos, uno con el numero ${modo}: texto neutro`);
  }
  // La bandeja todavia no cargo (sin token la consulta deja la lista vacia)
  p.ctl.numeroDe = null;
  const token = sessionStorage.getItem('authToken');
  sessionStorage.removeItem('authToken');
  await p.w.Revision.consultarPendientes();
  sessionStorage.setItem('authToken', token);
  await conOrigenes('h-1', UNO('El pedido del cliente'), '2h con la bandeja vacia: texto neutro');
  await p.w.Revision.consultarPendientes();
  await conOrigenes('h-1', UNO('El pedido N° CLI-1'), '2h con la bandeja de vuelta: el numero otra vez');

  // E. Un numero con HTML se muestra como texto
  p.ctl.numeroDe = x => { if (x.id === 'h-1') x.numero = '<b>CLI-1</b>'; };
  await p.w.Revision.consultarPendientes();
  C.setOrigen('h-1', ['P001']);
  ver('2h un numero con HTML se muestra como texto', await abrirConfirma() &&
    confirma().det === UNO('El pedido N° <b>CLI-1</b>') && !capa()?.querySelector('b'), capa()?.innerHTML);
  capa()?.querySelector('.cp-confirma-cancelar')?.click();
  p.ctl.numeroDe = null;
  await p.w.Revision.consultarPendientes();

  // F. Varios origenes: confirmar hace lo mismo (vacia y borra la lista entera)
  C.setOrigen('h-1,h-2', ['P001']);
  await abrirConfirma();
  capa()?.querySelector('.cp-confirma-vaciar')?.click();
  ver('2h con dos origenes, "Dejar sin revisar" vacia y borra el origen', await esperar(() =>
    C.getOrigen('100') === '' && C.leer('100').length === 0), foto());

  // G. Despues de confirmar la revision, el carrito ya no tiene origen: vuelve a "Vaciar"
  p.Q('#carrito-panel .cp-cerrar')?.click();
  ver('2h abre el CLI-3', await abrirCli('h-3'));
  await esperar(() => !!p.Q('#carrito-panel .cp-confirmar'));
  await dormir(300);
  p.Q('#carrito-panel .cp-confirmar')?.click();
  ver('2h confirma la revision del CLI-3', await esperar(() => !!p.Q('#carrito-panel .cp-exito'), 8000),
    p.Q('#carrito-panel')?.textContent.slice(0, 200));
  p.Q('#carrito-panel .cp-cerrar')?.click();
  await p.w.busquedaClientes.seleccionarCliente('100');
  C.agregar('P002', 1);
  await redibujar();
  ver('2h despues de confirmar la revision: sin origen y el boton vuelve a decir "Vaciar"',
    C.getOrigen('100') === '' && boton()?.textContent === 'Vaciar', boton()?.textContent);
}
await terminar(p);

// 2i. Revision unificada (tanda 3b-1; servidor con unificar_pedidos y avisos_pedidos en si).
// Los pedidos pendientes del cliente se abren juntos: se unen los PEDIDOS, no las
// cantidades. Un articulo en un solo pedido entra como siempre; uno en dos o mas queda
// por decidir (fuera del carrito) aunque las cantidades sean iguales, con botones por
// articulo y el resumen en plata. No se confirma con algo por decidir (tres capas) ni
// con el detalle perdido (D3), los hermanos del grupo no marcan como "otros pedidos"
// (D2) y P queda con la lista de ids
prepararServidor({ lista: '100,200', extra: [['unificar_pedidos', 'si'], ['avisos_pedidos', 'si']] });
{
  const linea = ([sku, cantidad]) => ({ sku, nombre: 'Articulo ' + sku, cantidad, listaAplicada: 'D',
    mecanismo: 'lista_cliente', precioBase: 100, precio: 100, subtotal: 100 * cantidad });
  const cli = (token, id, cuenta, ls) => srv.post({ accion: 'guardar_pedido', token, pedido: { id, cliente: cuenta, lista: 'D',
    canal: 'app', totalBruto: 100 * ls.reduce((a, x) => a + x[1], 0), totalNeto: 100 * ls.reduce((a, x) => a + x[1], 0), lineas: ls.map(linea) } });
  const t100 = srv.post({ accion: 'login', clave: '100' }).token;
  const t200 = srv.post({ accion: 'login', clave: '200' }).token;
  const gU = [cli(t100, 'u-1', '100', [['P001', 2]]), cli(t100, 'u-2', '100', [['P002', 1]]), cli(t100, 'u-3', '100', [['P003', 4]])];
  const [nU1, nU2, nU3] = gU.map(g => g.numero);
  ver('2i (premisa) tres pedidos de la 100, con numero', gU.every(g => g.ok && /^CLI-\d+$/.test(g.numero)), JSON.stringify(gU));

  p = await pagina('vendedor', null, { tokenYa: true });
  await dormir(3300);
  await tick(10);
  const C = p.w.Carrito;
  const detalles = () => p.llamadas.filter(a => a === 'pedido_detalle').length;
  const guardados = () => p.llamadas.filter(a => a === 'guardar_pedido').length;
  const ultimoDetalle = () => p.ctl.cuerpos.filter(b => b.accion === 'pedido_detalle').pop();
  const ultimoGuardar = () => p.ctl.cuerpos.filter(b => b.accion === 'guardar_pedido').pop();
  const bandeja = async () => { p.Q('#panel-revision')?.remove(); p.Q('#btn-revision').click();
    return esperar(() => p.Q('#panel-revision')?.dataset.estado === 'listo'); };
  // 3b-2: con unificar, los pedidos de un cliente van en una sola fila: el
  // Revisar de ese pedido es el de su fila (data-ids los tiene a todos)
  const fila = id => p.QQ('#panel-revision .rv-abrir').find(b => (b.dataset.ids || b.dataset.id).split(',').includes(id)) || null;
  const bloqueo = () => p.Q('#panel-revision .rv-bloqueo');
  const panel = () => p.Q('#carrito-panel');
  const carritoAbierto = () => panel()?.style.display === 'flex';
  const cerrarCarrito = () => { p.Q('#carrito-panel .cp-cerrar')?.click(); return !carritoAbierto(); };
  const lineasDe = c => JSON.stringify(C.leer(c).sort((x, y) => x.orden - y.orden).map(l => [l.sku, l.cantidad]));
  const conf = () => p.Q('#carrito-panel .cp-confirmar');
  const falta = () => p.Q('#carrito-panel .cp-falta-elegir')?.textContent ?? '';
  const item = sku => p.Q(`#carrito-panel .cp-decidir[data-sku="${sku}"]`);
  const botones = sku => [...(item(sku)?.querySelectorAll('.cp-dec-botones button') || [])].map(b => b.textContent.trim());
  const meta = sku => p.Q(`#carrito-panel .cp-fila[data-sku="${sku}"] .cp-meta`)?.textContent || '';
  const dec = c => C.porDecidir(c);
  const decDe = (c, sku) => dec(c).find(s => s.sku === sku);
  const avisoError = () => p.Q('#carrito-panel .cp-aviso-error')?.childNodes[0]?.textContent ?? '';
  const enPendiente = () => !!p.Q('#carrito-panel .cp-reintentar');
  const textoPendiente = () => p.QQ('#carrito-panel .cp-exito-det')[0]?.textContent ?? '';
  const volver = () => p.Q('#carrito-panel .cp-volver-carrito');
  const confirmar = async () => {
    if (!carritoAbierto()) p.w.CarritoPanel.abrir();
    await esperar(() => !!conf());
    await dormir(300);
    conf()?.click();
  };
  const ENC_L = srv.estado.hojas.pedidos_lineas[0];
  const lineasGuardadas = id => JSON.stringify(srv.estado.hojas.pedidos_lineas.slice(1).filter(l => l[0] === id)
    .sort((a, b) => a[ENC_L.indexOf('orden')] - b[ENC_L.indexOf('orden')])
    .map(l => [l[ENC_L.indexOf('sku')], l[ENC_L.indexOf('cantidad')], l[ENC_L.indexOf('origen_linea')]]));
  // Los textos, escritos aca y no tomados de la app: si la app los cambia, la prueba lo ve
  const TEXTO_PERDIDO = 'No se encontró lo que había que elegir de los pedidos del cliente. Dejalos sin revisar y volvé a abrirlos.';
  const TEXTO_VARIOS = n => `Uno de estos pedidos del cliente ya fue revisado en el N° ${n} y esta revisión no se guardó. Para seguir, ` +
    'tocá «Volver al carrito», después «Dejar sin revisar», y abrí de nuevo los pedidos: se cargan sin el que ya se revisó. ' +
    'Si tenés dudas, consultá con la oficina.';
  const FECHA = '\\((dom|lun|mar|mié|jue|vie|sáb) \\d{2}/\\d{2}\\)';

  // ---- A. Tres pedidos sin articulos repetidos (el caso de siempre: 18 grupos en 60 dias, ninguno con repetidos)
  let respDetalle = null;
  p.ctl.cambiarDetalle = r => { respDetalle = JSON.parse(JSON.stringify(r)); };
  ver('2i A la bandeja muestra los tres en una sola fila, con un solo Revisar (3b-2)', await bandeja() &&
    !!fila('u-1') && fila('u-1') === fila('u-2') && fila('u-2') === fila('u-3') && fila('u-1').dataset.id === 'u-1');
  fila('u-2')?.click();
  ver('2i A Revisar en el del medio abre los tres: todas las lineas, del mas viejo al mas nuevo',
    await esperar(() => C.getOrigen('100') === 'u-1,u-2,u-3') && lineasDe('100') === '[["P001",2],["P002",1],["P003",4]]',
    JSON.stringify([C.getOrigen('100'), lineasDe('100')]));
  ver('2i A pedido_detalle se pide con grupo y con avisos', ultimoDetalle()?.grupo === true && ultimoDetalle()?.avisos === true,
    JSON.stringify(ultimoDetalle()));
  ver('2i A (premisa H1) el servidor manda a los hermanos del grupo en otrosPendientes',
    (respDetalle?.otrosPendientes || []).some(x => x.id === 'u-1' || x.id === 'u-3'), JSON.stringify(respDetalle?.otrosPendientes));
  p.ctl.cambiarDetalle = null;
  ver('2i A D2: los hermanos del grupo no marcan como "otros pedidos"',
    ['P001', 'P002', 'P003'].every(s => C.getOtrosPedidos(s, '100').length === 0), JSON.stringify(C.getOtrosPedidos('P001', '100')));
  await esperar(() => !!conf());
  ver('2i A ... ni en el panel', !p.Q('#carrito-panel .cp-otros'), panel()?.textContent.slice(0, 300));
  ver('2i A sin articulos repetidos: sin bloque, sin resumen y Confirmar habilitado',
    !p.Q('#carrito-panel .cp-por-decidir') && !falta() && conf()?.disabled === false && dec('100').length === 0);
  ver('2i A el encabezado nombra los tres pedidos', p.Q('#carrito-panel .cp-revision-de')?.textContent ===
    `Revisión de los pedidos N° ${nU1}, ${nU2} y ${nU3}`, p.Q('#carrito-panel .cp-revision-de')?.textContent);
  ver('2i A las tres lineas cuentan como del cliente (sin "agregado por vos")', !/agregado por vos/.test(panel()?.textContent || ''));
  ver('2i A (premisa) carrito cerrado', cerrarCarrito());
  await bandeja();
  let antes = detalles();
  fila('u-3')?.click();
  ver('2i A Revisar en otro del grupo abierto: solo abre el carrito, sin pedir el detalle',
    await esperar(() => carritoAbierto()) && detalles() === antes && C.getOrigen('100') === 'u-1,u-2,u-3');
  ver('2i A "Dejar sin revisar" nombra los tres', (() => { p.Q('#carrito-panel .cp-vaciar')?.click();
    const t = p.Q('#carrito-panel .cp-confirma')?.textContent || '';
    p.Q('#carrito-panel .cp-confirma-cancelar')?.click();
    return t.includes(`Los pedidos N° ${nU1}, ${nU2} y ${nU3} siguen en la bandeja, sin revisar.`); })());
  await confirmar();
  ver('2i A confirma: una sola revision, con P = la lista de los tres',
    await esperar(() => !!p.Q('#carrito-panel .cp-exito-num'), 8000) && cab().filter(f => col(f, 'id_pedido_origen') === 'u-1,u-2,u-3').length === 1,
    panel()?.textContent.slice(0, 200));
  ver('2i A y lo que viajo: idOrigen con la lista', ultimoGuardar()?.pedido?.idOrigen === 'u-1,u-2,u-3', JSON.stringify(ultimoGuardar()?.pedido?.idOrigen));
  ver('2i A los tres salen de la bandeja', await bandeja() && !fila('u-1') && !fila('u-2') && !fila('u-3'));
  cerrarCarrito();

  // ---- B. Dos pedidos con articulos repetidos: P001 con la misma cantidad (2 y 2), P002 con distintas (3 y 5)
  const gR = [cli(t100, 'r-1', '100', [['P001', 2], ['P002', 3]]), cli(t100, 'r-2', '100', [['P001', 2], ['P003', 1], ['P002', 5]])];
  const [nR1, nR2] = gR.map(g => g.numero);
  // Confirmar una revision deja la app sin cliente elegido: el vendedor elige la 100 y carga P002 x 4
  await p.w.busquedaClientes.seleccionarCliente('100');
  C.agregar('P002', 4, '100');   // el vendedor ya tenia P002 x 4, sin revision abierta
  ver('2i B (premisa) el vendedor tenia P002 x 4, sin origen', C.cantidadDe('P002', '100') === 4 && C.getOrigen('100') === '');
  await bandeja();
  fila('r-1')?.click();
  ver('2i B abre los dos: solo P003 (de un solo pedido) entra al carrito; P001 y P002 quedan afuera',
    await esperar(() => C.getOrigen('100') === 'r-1,r-2') && lineasDe('100') === '[["P003",1]]', JSON.stringify([C.getOrigen('100'), lineasDe('100')]));
  ver('2i B el detalle: P001 2 y 2, P002 3 y 5, con "vos tenías 4", los dos sin elegir',
    JSON.stringify(dec('100').map(s => [s.sku, s.pedidos.map(x => x.cantidad), s.decidida, s.previa || 0])) ===
    '[["P001",[2,2],null,0],["P002",[3,5],null,4]]', JSON.stringify(dec('100')));
  ver('2i B ... con el numero y la fecha de cada pedido', dec('100')[0]?.pedidos.map(x => x.numero).join(',') === `${nR1},${nR2}` &&
    dec('100')[0]?.pedidos.every(x => !isNaN(Date.parse(x.fecha))));
  ver('2i B el origen sigue contando todos los articulos del cliente', JSON.stringify(C.getOrigenSkus('100')) === '["P001","P002","P003"]',
    JSON.stringify(C.getOrigenSkus('100')));
  await esperar(() => !!p.Q('#carrito-panel .cp-por-decidir'));
  ver('2i B el bloque va arriba de las lineas, con su titulo',
    !!p.Q('#carrito-panel .cp-lista')?.firstElementChild?.classList.contains('cp-por-decidir') &&
    p.Q('#carrito-panel .cp-dec-titulo')?.textContent === 'Pedidos más de una vez: elegí la cantidad');
  // Un boton por pedido aunque la cantidad se repita: "2 (CLI-4 y CLI-5)" se leia como
  // una unidad de cada uno (21/12)
  ver('2i B iguales (2 y 2): un boton por pedido, nunca fusionados, y la suma aparte', JSON.stringify(botones('P001')) ===
    JSON.stringify([`2 (${nR1})`, `2 (${nR2})`, '4 (los dos)', 'Otra', 'No llevar']), JSON.stringify(botones('P001')));
  ver('2i B ... ningun boton nombra dos pedidos', !botones('P001').concat(botones('P002')).some(t => / y CLI-/.test(t)));
  ver('2i B distintas (3 y 5): 3, 5 y la suma 8', JSON.stringify(botones('P002')) ===
    JSON.stringify([`3 (${nR1})`, `5 (${nR2})`, '8 (los dos)', 'Otra', 'No llevar']), JSON.stringify(botones('P002')));
  ver('2i B el desglose con la fecha de cada pedido y lo que tenia el vendedor',
    new RegExp(`^${nR1} ${FECHA} × 3 · ${nR2} ${FECHA} × 5 · vos tenías 4$`).test(item('P002')?.querySelector('.cp-dec-desglose')?.textContent || ''),
    item('P002')?.querySelector('.cp-dec-desglose')?.textContent);
  ver('2i B Confirmar deshabilitado, con el motivo', conf()?.disabled === true && conf()?.title === 'Faltan elegir 2 cantidades', conf()?.outerHTML);
  ver('2i B el resumen en plata: el minimo y el maximo de lo que falta elegir', falta() === 'Faltan elegir 2 · entre $500 y $1.200', falta());
  // Forzar el boton: la segunda capa no arma el pendiente ni llama al servidor
  let g = guardados();
  conf().disabled = false;
  conf().click();
  await dormir(500);
  await tick(10);
  ver('2i B forzar Confirmar con algo por elegir: sin pendiente y sin guardar_pedido', !C.getPendiente('100') && guardados() === g,
    JSON.stringify([C.getPendiente('100'), guardados(), g]));
  ver('2i B ... con el aviso', avisoError() === 'Faltan elegir 2 cantidades antes de confirmar.', avisoError());
  p.w.CarritoPanel.abrir();
  await esperar(() => !!item('P001'));
  // Elegir con un boton: el del primer pedido deja 2, y el del segundo tambien (mas abajo)
  item('P001')?.querySelectorAll('.cp-dec-elegir[data-cant="2"]')[0]?.click();
  ver('2i B elegir 2 (el del primer pedido): entra al carrito con 2 y sale del bloque', await esperar(() => C.cantidadDe('P001', '100') === 2 && !item('P001')) &&
    decDe('100', 'P001')?.decidida === 2, JSON.stringify(decDe('100', 'P001')));
  ver('2i B la linea dice lo elegido y lo que pidio el cliente, con "cambiar"',
    meta('P001').includes(`Elegiste 2 · el cliente pidió 2 (${nR1}) + 2 (${nR2}) cambiar`), meta('P001'));
  ver('2i B queda uno: el resumen y el motivo se actualizan', falta() === 'Faltan elegir 1 · entre $300 y $800' &&
    conf()?.disabled === true && conf()?.title === 'Falta elegir 1 cantidad', falta());
  p.Q('#carrito-panel .cp-dec-cambiar[data-sku="P001"]')?.click();
  ver('2i B "cambiar": sale del carrito y vuelve al bloque, sin elegir', await esperar(() => !!item('P001')) &&
    C.cantidadDe('P001', '100') === 0 && decDe('100', 'P001')?.decidida === null);
  const dosBotones = item('P001')?.querySelectorAll('.cp-dec-elegir[data-cant="2"]') || [];
  ver('2i B (premisa) hay dos botones "2", uno por pedido', dosBotones.length === 2);
  dosBotones[1]?.click();
  ver('2i B el "2" del segundo pedido tambien deja 2 (no 4)', await esperar(() => C.cantidadDe('P001', '100') === 2 && !item('P001')) &&
    decDe('100', 'P001')?.decidida === 2);
  p.Q('#carrito-panel .cp-dec-cambiar[data-sku="P001"]')?.click();
  await esperar(() => !!item('P001'));
  item('P001')?.querySelector('.cp-dec-suma')?.click();
  ver('2i B la suma: 4', await esperar(() => C.cantidadDe('P001', '100') === 4) && decDe('100', 'P001')?.decidida === 4);
  // Desde el campo del catalogo (agregar): tambien es una decision. Y el campo en 0 sobre uno por elegir no decide nada
  C.deshacer('P001', '100');
  C.quitar('P001', '100');
  ver('2i B el campo en 0 sobre uno por elegir no lo deja en "No llevar"', decDe('100', 'P001')?.decidida === null);
  C.agregar('P001', 3, '100');
  ver('2i B poner la cantidad desde el catalogo cuenta como decision', decDe('100', 'P001')?.decidida === 3 && C.cantidadDe('P001', '100') === 3);
  // No llevar y Deshacer
  item('P002')?.querySelector('.cp-dec-no')?.click();
  ver('2i B "No llevar": tachado, con Deshacer, fuera del carrito, y Confirmar se habilita',
    await esperar(() => !!p.Q('#carrito-panel .cp-dec-nollevar[data-sku="P002"]')) &&
    /line-through/.test(item('P002')?.querySelector('.cp-dec-nombre')?.getAttribute('style') || '') &&
    !!item('P002')?.querySelector('.cp-dec-deshacer') && C.cantidadDe('P002', '100') === 0 && conf()?.disabled === false && !falta(),
    item('P002')?.outerHTML.slice(0, 300));
  item('P002')?.querySelector('.cp-dec-deshacer')?.click();
  ver('2i B Deshacer: vuelve a quedar por elegir', await esperar(() => !!item('P002')?.querySelector('.cp-dec-otra')) &&
    conf()?.disabled === true && decDe('100', 'P002')?.decidida === null);
  // Otra
  item('P002')?.querySelector('.cp-dec-otra')?.click();
  const otra = item('P002')?.querySelector('.cp-dec-otra-n');
  ver('2i B "Otra" muestra el campo', item('P002')?.querySelector('.cp-dec-otra-campo')?.style.display === 'flex');
  otra.value = '0';
  item('P002')?.querySelector('.cp-dec-otra-ok')?.click();
  ver('2i B "Otra" con 0 no decide nada', decDe('100', 'P002')?.decidida === null && C.cantidadDe('P002', '100') === 0);
  otra.value = '6';
  item('P002')?.querySelector('.cp-dec-otra-ok')?.click();
  ver('2i B "Otra" 6: entra con 6 y recuerda que el vendedor tenia 4', await esperar(() => C.cantidadDe('P002', '100') === 6) &&
    C.leer('100').find(l => l.sku === 'P002')?.cantVendedor === 4 && decDe('100', 'P002')?.decidida === 6);
  // La X sobre uno elegido: queda en "No llevar", nunca sin estado
  p.Q('#carrito-panel .cp-quitar[data-sku="P002"]')?.click();
  ver('2i B quitar con la X uno elegido: queda en "No llevar", a la vista', await esperar(() => decDe('100', 'P002')?.decidida === 0) &&
    !!p.Q('#carrito-panel .cp-dec-nollevar[data-sku="P002"]'));
  C.agregar('P002', 7, '100');
  ver('2i B volver a ponerlo desde el catalogo lo decide', decDe('100', 'P002')?.decidida === 7 && C.cantidadDe('P002', '100') === 7);

  // La guarda con la lista (3b-2): un pedido que llega despues de abrir el
  // grupo va en la misma fila; la fila lo dice y Revisar avisa, sin cargar
  const gR3 = cli(t100, 'r-3', '100', [['P001', 9]]);
  const nR3 = gR3.numero;
  cerrarCarrito();
  await bandeja();
  antes = detalles();
  const notaR = () => fila('r-3')?.closest('.pp-fila')?.querySelector('.pp-abierto')?.textContent ?? '';
  ver('2i B el que llego despues va en la fila del grupo abierto', fila('r-3') === fila('r-1') && fila('r-1')?.dataset.ids === 'r-1,r-2,r-3',
    fila('r-3')?.dataset.ids);
  ver('2i B la fila dice cuales estan abiertos y cual llego despues, antes de tocar nada',
    notaR() === `Abierto en tu carrito: ${nR1} y ${nR2} · ${nR3} llegó después`, notaR());
  fila('r-3')?.click();
  ver('2i B Revisar en esa fila: bloquea con el texto de "llegó después", sin pedir el detalle ni tocar el carrito',
    await esperar(() => !!bloqueo()) && bloqueo()?.dataset.motivo === 'llegoOtro' && bloqueo()?.querySelector('p')?.textContent ===
    `El pedido N° ${nR3} llegó después de que abriste ${nR1} y ${nR2}. Confirmá la revisión abierta y ${nR3} queda en la bandeja ` +
    'para revisarlo después, o dejala sin revisar y volvé a abrir para revisarlos todos juntos.' &&
    detalles() === antes && C.getOrigen('100') === 'r-1,r-2' && lineasDe('100') === '[["P003",1],["P001",3],["P002",7]]', bloqueo()?.textContent);
  bloqueo()?.querySelector('.rv-ir-carrito')?.click();
  ver('2i B "Ir al carrito" abre el carrito sin cargar nada', await esperar(() => carritoAbierto()) && detalles() === antes &&
    lineasDe('100') === '[["P003",1],["P001",3],["P002",7]]', lineasDe('100'));

  // origen_ya_revisado con la lista, y el reintento con la misma lista
  p.ctl.respuestaGuardar = () => ({ ok: false, error: 'origen_ya_revisado', numero: 7 });
  g = guardados();
  await confirmar();
  ver('2i B origen_ya_revisado con varios pedidos: el texto con la salida',
    await esperar(() => enPendiente() && textoPendiente() === TEXTO_VARIOS(7)) && C.getPendiente('100')?.pedido?.idOrigen === 'r-1,r-2',
    textoPendiente());
  const idPend = C.getPendiente('100')?.pedido?.id;
  p.Q('#carrito-panel .cp-reintentar')?.click();
  ver('2i B Reintentar manda el mismo pedido con la misma lista', await esperar(() => guardados() === g + 2) &&
    ultimoGuardar()?.pedido?.idOrigen === 'r-1,r-2' && ultimoGuardar()?.pedido?.id === idPend, JSON.stringify(ultimoGuardar()?.pedido?.idOrigen));
  await esperar(() => enPendiente() && !!volver());
  volver()?.click();
  ver('2i B "Volver al carrito": el detalle y las lineas siguen', await esperar(() => !C.getPendiente('100') && !!conf()) &&
    lineasDe('100') === '[["P003",1],["P001",3],["P002",7]]' && decDe('100', 'P002')?.decidida === 7);
  p.ctl.respuestaGuardar = null;
  await confirmar();
  ver('2i B confirma: una revision con P = "r-1,r-2"', await esperar(() => !!p.Q('#carrito-panel .cp-exito-num'), 8000) &&
    cab().filter(f => col(f, 'id_pedido_origen') === 'r-1,r-2').length === 1, panel()?.textContent.slice(0, 200));
  const revB = cab().find(f => col(f, 'id_pedido_origen') === 'r-1,r-2');
  ver('2i B lo que se guardo: P003 1 y lo elegido (P001 3, P002 7), del cliente y "ambos" donde el vendedor tenia',
    lineasGuardadas(revB?.[0]) === '[["P003",1,"cliente"],["P001",3,"cliente"],["P002",7,"ambos"]]', lineasGuardadas(revB?.[0]));
  ver('2i B despues de confirmar no queda detalle', C.getOrigen('100') === '' && dec('100').length === 0 &&
    localStorage.getItem('carrito::V1::100::origenDetalle') === null);
  ver('2i B los dos salen de la bandeja; el que llego despues sigue', await bandeja() && !fila('r-1') && !fila('r-2') && !!fila('r-3'));
  cerrarCarrito();

  // ---- D3: varios ids y el detalle perdido o de otros pedidos: no se confirma. Uno solo sin detalle: como siempre
  await p.w.busquedaClientes.seleccionarCliente('100');
  C.agregar('P001', 1, '100');
  C.setOrigen('x-1,x-2', ['P001'], '100');
  p.w.CarritoPanel.abrir();
  await esperar(() => !!conf());
  ver('2i D3 varios ids sin detalle: Confirmar bloqueado, con el texto', C.faltanDecidir('100').perdido === true &&
    conf()?.disabled === true && falta() === TEXTO_PERDIDO, falta());
  g = guardados();
  conf().disabled = false;
  conf().click();
  await dormir(500);
  await tick(10);
  ver('2i D3 forzado: sin pendiente, sin guardar_pedido y con el aviso', !C.getPendiente('100') && guardados() === g &&
    avisoError() === TEXTO_PERDIDO, avisoError());
  localStorage.setItem('carrito::V1::100::origenDetalle', JSON.stringify({ origen: 'x-1,x-9', pedidos: [], skus: {} }));
  ver('2i D3 un detalle de otros pedidos tambien bloquea', C.getOrigenDetalle('100') === null && C.faltanDecidir('100').perdido === true);
  localStorage.setItem('carrito::V1::100::origenDetalle', '{roto');
  ver('2i D3 un detalle que no se puede leer tambien bloquea', C.getOrigenDetalle('100') === null && C.faltanDecidir('100').perdido === true);
  C.setOrigen('x-1', ['P001'], '100');
  p.w.CarritoPanel.abrir();
  await esperar(() => !!conf());
  ver('2i D3 un solo id sin detalle: como siempre, Confirmar habilitado', C.faltanDecidir('100').perdido === false &&
    conf()?.disabled === false && !falta());
  localStorage.setItem('carrito::V1::100::origenDetalle', JSON.stringify({ origen: 'x-1', pedidos: [], skus: {} }));
  C.vaciar('100');
  ver('2i vaciar borra el detalle', localStorage.getItem('carrito::V1::100::origenDetalle') === null && C.getOrigen('100') === '');
  cerrarCarrito();

  // ---- El rango en plata: con una promocion por cantidad y un articulo sin precio
  const gS = [cli(t200, 's-1', '200', [['P002', 2], ['P999', 1]]), cli(t200, 's-2', '200', [['P002', 5], ['P999', 2]])];
  const [nS1, nS2] = gS.map(g => g.numero);
  p.w.Promos = { precioSegunCantidad: (s, n) => (s === 'P002' && n >= 5 ? { precio: 80, pct: 20, desde: 5, conTramos: true,
    precioEspecial: 80, cantidadMinima: 5 } : null), precioDeEscalon: () => null, promoDe: () => null, siguienteTramo: () => null };
  await bandeja();
  fila('s-1')?.click();
  ver('2i rango (premisa) los dos de la 200 abiertos, P002 y P999 por elegir', await esperar(() => C.getOrigen('200') === 's-1,s-2') &&
    dec('200').length === 2 && lineasDe('200') === '[]');
  ver('2i rango: todo por elegir y el carrito vacio no es una caja vacia: el bloque se ve', await esperar(() => !!item('P002') && !!item('P999')) &&
    !p.Q('#carrito-panel .cp-vacio') && conf()?.disabled === true);
  ver('2i rango: la promocion por cantidad cuenta (2 = $200, 5 = $400, 7 = $560) y el sin precio se nombra',
    falta() === 'Faltan elegir 2 · entre $200 y $560 · sin precio: P999', falta());
  ver('2i rango: lo mismo por dentro', JSON.stringify(C.rangoPorDecidir('200')) === '{"faltan":2,"min":200,"max":560,"sinPrecio":["P999"]}',
    JSON.stringify(C.rangoPorDecidir('200')));
  ver('2i rango: el nombre del articulo sin catalogo sale del pedido', item('P999')?.querySelector('.cp-dec-nombre')?.textContent.startsWith('Articulo P999'));
  C.decidir('P999', 0, '200');
  ver('2i rango: lo que esta en "No llevar" no cuenta y el minimo no baja a cero',
    JSON.stringify(C.rangoPorDecidir('200')) === '{"faltan":1,"min":200,"max":560,"sinPrecio":[]}', JSON.stringify(C.rangoPorDecidir('200')));
  ver('2i rango: ... y el resumen lo dice', await esperar(() => falta() === 'Faltan elegir 1 · entre $200 y $560'), falta());
  delete p.w.Promos;
  // Dejar sin revisar con dos: nombra los dos y los deja en la bandeja
  p.Q('#carrito-panel .cp-vaciar')?.click();
  await esperar(() => !!p.Q('#carrito-panel .cp-confirma-vaciar'));
  ver('2i "Dejar sin revisar" con dos pedidos los nombra', (p.Q('#carrito-panel .cp-confirma')?.textContent || '')
    .includes(`Los pedidos N° ${nS1} y ${nS2} siguen en la bandeja, sin revisar.`), p.Q('#carrito-panel .cp-confirma')?.textContent);
  p.Q('#carrito-panel .cp-confirma-vaciar')?.click();
  ver('2i ... y al aceptar: sin origen, sin detalle, y los dos siguen en la bandeja', await esperar(() => C.getOrigen('200') === '') &&
    localStorage.getItem('carrito::V1::200::origenDetalle') === null && await bandeja() && !!fila('s-1') && !!fila('s-2'));

  // ---- El servidor sin pedidos en la respuesta (servidor viejo o interruptor apagado): uno solo, como hoy.
  // La fila agrupada manda el mas viejo (s-1): se abre ese solo
  p.ctl.cambiarDetalle = r => { delete r.pedidos; };
  fila('s-2')?.click();
  ver('2i sin pedidos en la respuesta: abre uno solo (el mas viejo de la fila), con sus lineas y sin detalle',
    await esperar(() => C.getOrigen('200') === 's-1') &&
    lineasDe('200') === '[["P002",2],["P999",1]]' && C.getOrigenDetalle('200') === null && C.faltanDecidir('200').perdido === false,
    JSON.stringify([C.getOrigen('200'), lineasDe('200')]));
  p.ctl.cambiarDetalle = null;
  C.vaciar('200');
  cerrarCarrito();

  // ---- Seis pedidos: ningun articulo queda sin estado (en el pedido, elegido o en "No llevar")
  const gF = [cli(t100, 'f-2', '100', [['P002', 2]]), cli(t100, 'f-3', '100', [['P001', 3]]), cli(t100, 'f-4', '100', [['P003', 1]]),
    cli(t100, 'f-5', '100', [['P003', 1]]), cli(t100, 'f-6', '100', [['P003', 2]])];
  const [, nF3, nF4, nF5, nF6] = gF.map(g => g.numero);
  await bandeja();
  fila('f-4')?.click();
  const SEIS = 'r-3,f-2,f-3,f-4,f-5,f-6';
  ver('2i seis: el que quedo pendiente y los cinco nuevos, del mas viejo al mas nuevo', await esperar(() => C.getOrigen('100') === SEIS),
    C.getOrigen('100'));
  const sinEstado = () => C.getOrigenSkus('100').filter(s => !C.cantidadDe(s, '100') && !dec('100').some(x => x.sku === s));
  ver('2i seis: cada articulo esta en el carrito o por elegir (ninguno se pierde)', sinEstado().length === 0 &&
    lineasDe('100') === '[["P002",2]]' && JSON.stringify(dec('100').map(s => s.sku)) === '["P001","P003"]', JSON.stringify([sinEstado(), lineasDe('100'), dec('100')]));
  await esperar(() => !!item('P003'));
  ver('2i seis: P003 en tres pedidos (1, 1 y 2): un boton por pedido y "4 (los tres)"', JSON.stringify(botones('P003')) ===
    JSON.stringify([`1 (${nF4})`, `1 (${nF5})`, `2 (${nF6})`, '4 (los tres)', 'Otra', 'No llevar']), JSON.stringify(botones('P003')));
  ver('2i seis: P001 en dos (9 y 3)', JSON.stringify(botones('P001')) === JSON.stringify([`9 (${gR3.numero})`, `3 (${nF3})`, '12 (los dos)', 'Otra', 'No llevar']),
    JSON.stringify(botones('P001')));
  item('P001')?.querySelector('.cp-dec-suma')?.click();
  await esperar(() => C.cantidadDe('P001', '100') === 12);
  item('P003')?.querySelector('.cp-dec-no')?.click();
  await esperar(() => decDe('100', 'P003')?.decidida === 0);
  ver('2i seis: todos con estado: P002 en el pedido, P001 elegido (12), P003 en "No llevar"', sinEstado().filter(s => s !== 'P003').length === 0 &&
    decDe('100', 'P001')?.decidida === 12 && decDe('100', 'P003')?.decidida === 0 && C.faltanDecidir('100').faltan === 0);
  await confirmar();
  ver('2i seis: confirma con P = los seis ids, y sin P003', await esperar(() => !!p.Q('#carrito-panel .cp-exito-num'), 8000) &&
    lineasGuardadas(cab().find(f => col(f, 'id_pedido_origen') === SEIS)?.[0]) === '[["P002",2,"cliente"],["P001",12,"cliente"]]',
    lineasGuardadas(cab().find(f => col(f, 'id_pedido_origen') === SEIS)?.[0]));
  ver('2i seis: los seis salen de la bandeja', await bandeja() && ['r-3', 'f-2', 'f-3', 'f-4', 'f-5', 'f-6'].every(id => !fila(id)));
  cerrarCarrito();

  // ---- Cuatro pedidos: todos con la misma cantidad, un solo boton "(cada uno)"; mezclados, uno por pedido
  const gC = ['c-1', 'c-2', 'c-3', 'c-4'].map((id, k) => cli(t100, id, '100', [['P001', 2], ['P002', k === 3 ? 3 : 1]]));
  const nC = gC.map(g => g.numero);
  await bandeja();
  fila('c-1')?.click();
  ver('2i cuatro (premisa) los cuatro abiertos, P001 y P002 por elegir', await esperar(() => C.getOrigen('100') === 'c-1,c-2,c-3,c-4') &&
    JSON.stringify(dec('100').map(s => s.sku)) === '["P001","P002"]', C.getOrigen('100'));
  await esperar(() => !!item('P001') && !!item('P002'));
  ver('2i cuatro: todos piden 2: un solo boton "2 (cada uno)" y la suma "8 (los cuatro)"', JSON.stringify(botones('P001')) ===
    JSON.stringify(['2 (cada uno)', '8 (los cuatro)', 'Otra', 'No llevar']), JSON.stringify(botones('P001')));
  ver('2i cuatro: mezclados (1, 1, 1 y 3): un boton por pedido y "6 (los cuatro)"', JSON.stringify(botones('P002')) ===
    JSON.stringify([`1 (${nC[0]})`, `1 (${nC[1]})`, `1 (${nC[2]})`, `3 (${nC[3]})`, '6 (los cuatro)', 'Otra', 'No llevar']),
    JSON.stringify(botones('P002')));
  item('P001')?.querySelector('.cp-dec-elegir')?.click();
  ver('2i cuatro: "2 (cada uno)" deja 2', await esperar(() => C.cantidadDe('P001', '100') === 2) && decDe('100', 'P001')?.decidida === 2);
  // Once pedidos, sin armarlos en el servidor: el detalle a mano. Cantidades mezcladas (1 a 11)
  const once = Array.from({ length: 11 }, (_, k) => ({ id: 'o-' + k, numero: 'CLI-9' + k, fecha: new Date().toISOString(), cantidad: k + 1 }));
  C.setOrigen(once.map(x => x.id).join(','), ['P003'], '100', { origen: once.map(x => x.id).join(','),
    pedidos: once.map(({ id, numero, fecha }) => ({ id, numero, fecha })), skus: { P003: { nombre: 'Articulo P003', pedidos: once, decidida: null } } });
  p.w.CarritoPanel.abrir();
  await esperar(() => !!item('P003'));
  ver('2i once: un boton por pedido y la suma con numero, "66 (los 11)"', botones('P003').length === 14 &&
    botones('P003')[0] === '1 (CLI-90)' && botones('P003')[10] === '11 (CLI-910)' && botones('P003')[11] === '66 (los 11)',
    JSON.stringify(botones('P003')));
  C.vaciar('100');
  cerrarCarrito();

  ver('2i sin registros de fallos', p.registros.length === 0, JSON.stringify(p.registros));
}
await terminar(p);

// 2j. La bandeja en dos secciones (tanda 3b-2; servidor v55, que manda unificar y
// diasGrupo). Arriba "Para revisar": con unificar, una fila por cliente con todos sus
// pedidos y un solo Revisar; sin unificar (apagado o servidor viejo), uno por fila.
// Abajo, aparte, los de mas de diasGrupo dias, uno por fila con "hace N dias". El orden
// de arriba no cambia (del mas nuevo al mas viejo). Un pedido que llega con el grupo
// abierto: la fila lo dice y Revisar avisa ('llegoOtro'), sin pisar el carrito
prepararServidor({ lista: '100,200', extra: [['unificar_pedidos', 'si'], ['avisos_pedidos', 'si']] });
{
  const linea = ([sku, cantidad]) => ({ sku, nombre: 'Articulo ' + sku, cantidad, listaAplicada: 'D',
    mecanismo: 'lista_cliente', precioBase: 100, precio: 100, subtotal: 100 * cantidad });
  const cli = (token, id, cuenta, ls) => srv.post({ accion: 'guardar_pedido', token, pedido: { id, cliente: cuenta, lista: 'D',
    canal: 'app', totalBruto: 100 * ls.reduce((a, x) => a + x[1], 0), totalNeto: 100 * ls.reduce((a, x) => a + x[1], 0), lineas: ls.map(linea) } });
  const t100 = srv.post({ accion: 'login', clave: '100' }).token;
  const t200 = srv.post({ accion: 'login', clave: '200' }).token;
  const tV1 = srv.post({ accion: 'login', clave: 'V1' }).token;
  const fechar = (id, v) => { srv.estado.hojas.pedidos_cabecera.find(r => r[0] === id)[1] = v; };
  const hace = ms => new Date(Date.now() - ms);
  const H = 3600000, D = 24 * H;
  const num = {};
  // 100: tres recientes (uno de hace 3 dias) y uno de hace 10; 200: uno reciente y uno con la fecha ilegible
  [['j-1', '100', [['P001', 1]], hace(2 * H)], ['j-2', '100', [['P002', 2]], hace(1 * H)], ['j-3', '100', [['P003', 3]], hace(3 * D)],
    ['j-viejo', '100', [['P001', 5]], hace(10 * D)], ['k-1', '200', [['P002', 1]], hace(H / 2)], ['k-ilegible', '200', [['P003', 1]], 'escrito a mano']]
    .forEach(([id, cuenta, ls, fecha]) => { num[id] = cli(cuenta === '100' ? t100 : t200, id, cuenta, ls).numero; fechar(id, fecha); });
  // Lo que manda el servidor, para comparar (los dias los calcula el, en la zona de Argentina)
  const delServidor = srv.post({ accion: 'pedidos_pendientes', token: tV1 });
  const srvDe = id => delServidor.pedidos.find(x => x.id === id) || {};
  ver('2j (premisa) el servidor manda unificar, diasGrupo 7, y los antiguos marcados',
    delServidor.unificar === true && delServidor.diasGrupo === 7 && srvDe('j-viejo').antiguo === true && srvDe('k-ilegible').antiguo === true &&
    srvDe('k-ilegible').dias === null && srvDe('j-3').antiguo === false && srvDe('j-3').dias >= 2 && srvDe('j-viejo').dias >= 9,
    JSON.stringify(delServidor.pedidos.map(x => [x.id, x.antiguo, x.dias])));

  p = await pagina('vendedor', null, { tokenYa: true });
  await dormir(3300);
  await tick(10);
  const C = p.w.Carrito;
  const detalles = () => p.llamadas.filter(a => a === 'pedido_detalle').length;
  const bandeja = async () => { p.Q('#panel-revision')?.remove(); p.Q('#btn-revision').click();
    return esperar(() => p.Q('#panel-revision')?.dataset.estado === 'listo'); };
  const fila = id => p.QQ('#panel-revision .rv-abrir').find(b => (b.dataset.ids || b.dataset.id).split(',').includes(id)) || null;
  const filaDe = id => fila(id)?.closest('.pp-fila') || null;
  const idsArriba = () => p.QQ('#panel-revision .pp-sec-recientes .rv-abrir').map(b => b.dataset.ids);
  const idsAbajo = () => p.QQ('#panel-revision .pp-sec-viejos .rv-abrir').map(b => b.dataset.ids);
  const titulos = () => p.QQ('#panel-revision .pp-seccion').map(x => x.textContent);
  const bloqueo = () => p.Q('#panel-revision .rv-bloqueo');
  const panel = () => p.Q('#carrito-panel');
  const carritoAbierto = () => panel()?.style.display === 'flex';
  const cerrarCarrito = () => { p.Q('#carrito-panel .cp-cerrar')?.click(); return !carritoAbierto(); };
  const conf = () => p.Q('#carrito-panel .cp-confirmar');
  const icono = () => p.Q('#btn-revision');

  // ---- Con unificar: dos secciones, arriba agrupada por cliente
  ver('2j las dos secciones, con sus titulos', await bandeja() && JSON.stringify(titulos()) === '["Para revisar","Pendientes de más de 7 días"]',
    JSON.stringify(titulos()));
  ver('2j arriba: una fila por cliente, del mas nuevo al mas viejo (200 primero: su pedido es el mas nuevo)',
    JSON.stringify(idsArriba()) === '["k-1","j-3,j-1,j-2"]', JSON.stringify(idsArriba()));
  ver('2j la fila de la 100: sus tres pedidos del mas viejo al mas nuevo, un solo Revisar que manda el mas viejo',
    filaDe('j-1')?.classList.contains('pp-grupo') && fila('j-1').dataset.id === 'j-3' && fila('j-1') === fila('j-2') &&
    JSON.stringify(p.QQ('#panel-revision .pp-grupo .pp-cli').map(x => x.dataset.id)) === '["j-3","j-1","j-2"]' &&
    filaDe('j-1').querySelectorAll('.rv-abrir').length === 1);
  const metaDe0 = id => filaDe(id)?.querySelector('.pp-meta')?.textContent ?? '';
  // El texto del renglon, sin el boton Descartar de la tanda 10 (va al final del renglon)
  const cliTexto = id => { const li = p.Q(`#panel-revision .pp-cli[data-id="${id}"]`)?.cloneNode(true);
    li?.querySelectorAll('.rv-descartar, .rv-descartar-no').forEach(x => x.remove());
    return li?.textContent.replace(/\s+/g, ' ').trim() ?? ''; };
  // "artículos" cuenta renglones (columna H), no unidades: j-3 es un renglon de 3
  ver('2j cada pedido de la fila con su numero, artículos y total',
    cliTexto('j-3').startsWith(`N° ${num['j-3']} · `) && /1 artículo · \$300/.test(cliTexto('j-3')) && /1 artículo · \$100/.test(cliTexto('j-1')),
    cliTexto('j-3'));
  ver('2j "hace N días" en el de hace 3 dias (con los dias del servidor), no en los de hoy',
    cliTexto('j-3').endsWith(`hace ${srvDe('j-3').dias} días`) && !/hace/.test(cliTexto('j-1')) && !/hace/.test(cliTexto('j-2')), cliTexto('j-3'));
  // El total de la fila agrupada: la suma de sus pedidos (300 + 100 + 200), con el formato
  // de moneda de la bandeja
  ver('2j la fila dice cuantos se revisan juntos y el total de los tres', filaDe('j-1')?.querySelector('.pp-meta')?.textContent === '100 · 3 pedidos, se revisan juntos · $600',
    filaDe('j-1')?.querySelector('.pp-meta')?.textContent);
  ver('2j el total de la fila en negrita, como el de cada pedido', filaDe('j-1')?.querySelector('.pp-meta .pp-total-grupo')?.tagName === 'B' &&
    filaDe('j-1')?.querySelector('.pp-meta .pp-total-grupo')?.textContent === '$600');
  ver('2j las filas de un pedido no llevan total en el subtitulo (el importe va abajo, como siempre)',
    !/\$/.test(metaDe0('k-1')) && !/\$/.test(metaDe0('j-viejo')) && !/\$/.test(metaDe0('k-ilegible')) &&
    filaDe('k-1')?.querySelector('.pp-precio')?.textContent === '$100' && !p.Q('#panel-revision .pp-fila:not(.pp-grupo) .pp-total-grupo'),
    JSON.stringify([metaDe0('k-1'), metaDe0('j-viejo')]));
  // Con centavos y numeros grandes: se suman todos, no solo el primero ni sin el ultimo
  p.ctl.cambiarPendientes = r => { r.pedidos.forEach(x => { if (x.id === 'j-3') x.total = 1000000.1; if (x.id === 'j-1') x.total = 500000.2;
    if (x.id === 'j-2') x.total = 13295; }); };
  await bandeja();
  ver('2j total con centavos: 1.000.000,10 + 500.000,20 + 13.295 = $1.513.295,3',
    metaDe0('j-1') === '100 · 3 pedidos, se revisan juntos · $1.513.295,3', metaDe0('j-1'));
  p.ctl.cambiarPendientes = r => { r.pedidos.forEach(x => { if (x.id === 'j-3') x.total = 0.1; if (x.id === 'j-1') x.total = 0.2;
    if (x.id === 'j-2') x.total = 0; }); };
  await bandeja();
  ver('2j total 0,1 + 0,2 + 0: "$0,3"', metaDe0('j-1') === '100 · 3 pedidos, se revisan juntos · $0,3', metaDe0('j-1'));
  // Un pedido de la fila sin total numerico: no se muestra un total mal sumado
  for (const malo of [undefined, null, '200', NaN]) {
    p.ctl.cambiarPendientes = r => { r.pedidos.forEach(x => { if (x.id === 'j-2') x.total = malo; }); };
    await bandeja();
    ver('2j un pedido de la fila con total ' + String(malo === undefined ? 'ausente' : JSON.stringify(malo)) + ': el subtitulo sin total',
      metaDe0('j-1') === '100 · 3 pedidos, se revisan juntos' && !p.Q('#panel-revision .pp-total-grupo'), metaDe0('j-1'));
  }
  // Sin unificar: uno por fila, ninguna lleva total en el subtitulo
  p.ctl.cambiarPendientes = r => { r.unificar = false; };
  await bandeja();
  ver('2j sin unificar: ningun subtitulo con total', p.QQ('#panel-revision .pp-meta').length === 6 &&
    p.QQ('#panel-revision .pp-meta').every(x => !/\$/.test(x.textContent)) && !p.Q('#panel-revision .pp-total-grupo'));
  p.ctl.cambiarPendientes = null;
  await bandeja();
  ver('2j la 200 con un solo pedido: la fila de siempre', !filaDe('k-1')?.classList.contains('pp-grupo') &&
    filaDe('k-1')?.querySelector('.pp-meta')?.textContent.startsWith(`N° ${num['k-1']} · 200 · `));
  ver('2j abajo: los antiguos, uno por fila, del mas viejo al mas nuevo (la fecha ilegible al final)',
    JSON.stringify(idsAbajo()) === '["j-viejo","k-ilegible"]', JSON.stringify(idsAbajo()));
  const metaDe = id => filaDe(id)?.querySelector('.pp-meta')?.textContent ?? '';
  ver('2j el antiguo con la fecha y "hace N días" en negrita', metaDe('j-viejo').endsWith(`hace ${srvDe('j-viejo').dias} días`) &&
    /\d{2}\/\d{2}/.test(metaDe('j-viejo')) && filaDe('j-viejo')?.querySelector('.pp-hace')?.style.fontWeight === '700', metaDe('j-viejo'));
  ver('2j el de fecha ilegible lo dice, sin "hace"', /fecha ilegible/.test(metaDe('k-ilegible')) && !/hace/.test(metaDe('k-ilegible')), metaDe('k-ilegible'));
  ver('2j el antiguo de la 100 NO entra en la fila de la 100', fila('j-viejo') !== fila('j-1') && !fila('j-1').dataset.ids.includes('j-viejo'));
  ver('2j el icono sigue contando todos los pedidos (6) y el titulo dice cuantos son antiguos',
    icono()?.querySelector('.rv-numero')?.textContent === '6' && icono()?.title === '6 pedidos de clientes para revisar (2 de más de 7 días)',
    icono()?.title);

  // ---- Revisar en un antiguo: abre solo ese
  let antes = detalles();
  fila('j-viejo')?.click();
  ver('2j Revisar en el antiguo abre solo ese pedido', await esperar(() => C.getOrigen('100') === 'j-viejo') &&
    detalles() === antes + 1 && C.getOrigenDetalle('100') === null && JSON.stringify(C.leer('100').map(l => [l.sku, l.cantidad])) === '[["P001",5]]',
    C.getOrigen('100'));
  C.vaciar('100');
  cerrarCarrito();

  // ---- Revisar en la fila agrupada: los tres juntos; despues, la fila dice que esta abierta y solo abre el carrito
  await bandeja();
  fila('j-2')?.click();
  ver('2j Revisar en la fila de la 100 abre los tres juntos', await esperar(() => C.getOrigen('100') === 'j-3,j-1,j-2'), C.getOrigen('100'));
  cerrarCarrito();
  await bandeja();
  const nota = id => filaDe(id)?.querySelector('.pp-abierto')?.textContent ?? '';
  ver('2j con el grupo abierto, la fila lo dice (sin "llegó después")',
    nota('j-1') === `Abierto en tu carrito: ${num['j-3']}, ${num['j-1']} y ${num['j-2']}`, nota('j-1'));
  ver('2j ... y las demas filas no dicen nada', !nota('k-1') && !nota('j-viejo'));
  antes = detalles();
  fila('j-1')?.click();
  ver('2j todos abiertos: Revisar solo abre el carrito, sin pedir el detalle', await esperar(() => carritoAbierto()) && detalles() === antes && !bloqueo());
  cerrarCarrito();

  // ---- Llega otro pedido con el grupo abierto ('llegoOtro')
  // Fechas como las de la planilla (Date): el simulador las guarda como texto
  num['j-4'] = cli(t100, 'j-4', '100', [['P002', 4]]).numero;
  fechar('j-4', hace(10 * 60000));
  await bandeja();
  ver('2j el que llego despues va en la misma fila', fila('j-4') === fila('j-1') && fila('j-1')?.dataset.ids === 'j-3,j-1,j-2,j-4',
    fila('j-1')?.dataset.ids);
  ver('2j la fila dice cual llego despues, antes de tocar Revisar',
    nota('j-4') === `Abierto en tu carrito: ${num['j-3']}, ${num['j-1']} y ${num['j-2']} · ${num['j-4']} llegó después`, nota('j-4'));
  antes = detalles();
  const lineasAntes = JSON.stringify(C.leer('100'));
  fila('j-4')?.click();
  ver('2j Revisar avisa que llego despues, debajo de su fila, sin pedir el detalle ni tocar el carrito',
    await esperar(() => !!bloqueo()) && bloqueo()?.dataset.motivo === 'llegoOtro' && bloqueo()?.previousElementSibling === filaDe('j-4') &&
    bloqueo()?.querySelector('p')?.textContent === `El pedido N° ${num['j-4']} llegó después de que abriste ${num['j-3']}, ${num['j-1']} y ${num['j-2']}. ` +
    `Confirmá la revisión abierta y ${num['j-4']} queda en la bandeja para revisarlo después, o dejala sin revisar y volvé a abrir para revisarlos todos juntos.` &&
    detalles() === antes && C.getOrigen('100') === 'j-3,j-1,j-2' && JSON.stringify(C.leer('100')) === lineasAntes, bloqueo()?.textContent);
  // Dos que llegan despues: el texto en plural
  num['j-5'] = cli(t100, 'j-5', '100', [['P003', 1]]).numero;
  fechar('j-5', hace(5 * 60000));
  await bandeja();
  fila('j-5')?.click();
  ver('2j dos que llegaron despues: el texto en plural', await esperar(() => !!bloqueo()) && (bloqueo()?.querySelector('p')?.textContent || '')
    .startsWith(`Los pedidos N° ${num['j-4']} y ${num['j-5']} llegaron después de que abriste`) &&
    (bloqueo()?.querySelector('p')?.textContent || '').includes(`${num['j-4']} y ${num['j-5']} quedan en la bandeja para revisarlos después`),
    bloqueo()?.textContent);
  // Confirmar la revision abierta: los que llegaron despues quedan solos, en su fila
  p.w.CarritoPanel.abrir();
  await esperar(() => !!conf());
  await dormir(300);
  conf()?.click();
  ver('2j confirmar la revision abierta: P con los tres que estaban abiertos',
    await esperar(() => !!p.Q('#carrito-panel .cp-exito-num'), 8000) && cab().filter(f => col(f, 'id_pedido_origen') === 'j-3,j-1,j-2').length === 1,
    panel()?.textContent.slice(0, 200));
  cerrarCarrito();
  await bandeja();
  ver('2j ... y los que llegaron despues quedan en su fila, sin aviso de abierto',
    fila('j-4') === fila('j-5') && fila('j-4')?.dataset.ids === 'j-4,j-5' && !nota('j-4') && !fila('j-1'), fila('j-4')?.dataset.ids);

  // ---- Otro dias_grupo: el titulo usa el que manda el servidor
  p.ctl.cambiarPendientes = r => { r.diasGrupo = 10; };
  await bandeja();
  ver('2j con diasGrupo 10: "Pendientes de más de 10 días"', titulos()[1] === 'Pendientes de más de 10 días' &&
    icono()?.title.endsWith('(2 de más de 10 días)'), JSON.stringify([titulos(), icono()?.title]));

  // ---- Interruptor apagado: uno por fila, como antes de la 3b; los antiguos igual abajo
  p.ctl.cambiarPendientes = r => { r.unificar = false; };
  await bandeja();
  ver('2j sin unificar: uno por fila (del mas nuevo al mas viejo) y los antiguos abajo',
    JSON.stringify(idsArriba()) === '["j-5","j-4","k-1"]' && JSON.stringify(idsAbajo()) === '["j-viejo","k-ilegible"]' &&
    !p.Q('#panel-revision .pp-grupo'), JSON.stringify([idsArriba(), idsAbajo()]));

  // ---- Servidor viejo (sin los dos campos): uno por fila, titulo sin numero
  p.ctl.cambiarPendientes = r => { delete r.unificar; delete r.diasGrupo; };
  await bandeja();
  ver('2j servidor sin unificar ni diasGrupo: uno por fila y "Pendientes más viejos"',
    JSON.stringify(idsArriba()) === '["j-5","j-4","k-1"]' && titulos()[1] === 'Pendientes más viejos' &&
    icono()?.title === '5 pedidos de clientes para revisar (2 más viejos)', JSON.stringify([idsArriba(), titulos(), icono()?.title]));
  for (const malo of ['7', 0, -3, 2.5, null]) {
    p.ctl.cambiarPendientes = r => { r.diasGrupo = malo; };
    await bandeja();
    ver('2j diasGrupo que no vale (' + JSON.stringify(malo) + '): "Pendientes más viejos"', titulos()[1] === 'Pendientes más viejos', JSON.stringify(titulos()));
  }

  // ---- Sin antiguos: sin titulos, como antes; solo antiguos: solo su seccion
  p.ctl.cambiarPendientes = r => { r.pedidos = r.pedidos.filter(x => !x.antiguo); };
  await bandeja();
  ver('2j sin antiguos: sin titulos ni seccion de abajo', titulos().length === 0 && !p.Q('#panel-revision .pp-sec-viejos') &&
    JSON.stringify(idsArriba()) === '["j-4,j-5","k-1"]', JSON.stringify([titulos(), idsArriba()]));
  p.ctl.cambiarPendientes = r => { r.pedidos = r.pedidos.filter(x => x.antiguo); };
  await bandeja();
  ver('2j solo antiguos: solo su seccion', JSON.stringify(titulos()) === '["Pendientes de más de 7 días"]' && idsArriba().length === 0 &&
    JSON.stringify(idsAbajo()) === '["j-viejo","k-ilegible"]', JSON.stringify(titulos()));
  p.ctl.cambiarPendientes = null;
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

// 6. "Ya lo pediste" (tanda 6), de punta a punta con el Codigo.gs real: el cliente cargo
// el CLI-1 (P001 x 2) y el CLI-2 (P002 x 1); el vendedor reviso el CLI-1 con 5 y el
// CLI-2 quedo anulado. El cliente ve, en el campo de cantidad y en el carrito, solo lo
// que cargo el y cuando (2 u., no 5; el anulado como cualquiera). El aviso del campo va
// en un div propio con el estilo de la 3a (sin el relleno de '.container-img div').
// Despues de guardar un pedido, el aviso de lo recien pedido sale; con un rechazo, no
prepararServidor({ lista: '100', extra: [['clientes_mis_pedidos', 'carrito']] });
{
  const ped6 = (id, lineas, extra = {}) => ({ id, cliente: '100', lista: 'D', canal: 'app',
    totalBruto: 100 * lineas.length, totalNeto: 100 * lineas.length,
    lineas: lineas.map(([sku, cantidad]) => ({ sku, nombre: 'x', cantidad, listaAplicada: 'D',
      mecanismo: 'lista_cliente', precioBase: 100, precio: 100, subtotal: 100 * cantidad })), ...extra });
  const t100 = srv.post({ accion: 'login', clave: '100' }).token;
  const tV = srv.post({ accion: 'login', clave: 'V1' }).token;
  const g1 = srv.post({ accion: 'guardar_pedido', token: t100, pedido: ped6('y-1', [['P001', 2]]) });
  const g2 = srv.post({ accion: 'guardar_pedido', token: t100, pedido: ped6('y-2', [['P002', 1]]) });
  const rv = srv.post({ accion: 'guardar_pedido', token: tV, pedido: ped6('rev-y1', [['P001', 5]], { idOrigen: 'y-1', revision: 1 }) });
  srv.estado.hojas.pedidos_cabecera.find(f => f[0] === 'y-2')[ENC.indexOf('estado')] = 'anulado';
  ver('6 (premisa) CLI-1 revisado con 5 y CLI-2 anulado', g1.numero === 'CLI-1' && g2.numero === 'CLI-2' && rv.ok &&
    col(cab().find(f => f[0] === 'y-2'), 'estado') === 'anulado', JSON.stringify([g1, g2, rv]));

  p = await pagina('cliente', '100', { misPedidos: true });
  for (const k of ['Element', 'HTMLElement']) if (!p.w[k].prototype.scrollIntoView) p.w[k].prototype.scrollIntoView = function () {};
  const M = () => p.w.MisPedidosCliente;
  ver('6 llegan el token y los pedidos recientes, en segundo plano', await esperar(() => !!sessionStorage.getItem('misPedidosRecientes'), 8000) &&
    p.llamadas.filter(a => a === 'mis_pedidos_recientes').length === 2, JSON.stringify(p.llamadas));
  const C = p.w.Carrito;
  const tarjeta = p.Q('.tarjeta .precio');
  const popover = () => p.Q('.popover-cantidad');
  const avisoYa = () => p.Q('.popover-cantidad .aviso-ya-pediste');
  const abrirCampo = async sku => { popover()?.remove(); C.ponerIcono(tarjeta, sku); p.Q('.tarjeta .btn-carrito')?.click(); await tick(2); return !!popover(); };
  const FECHA = '[a-zé]{3} \\d{2}/\\d{2}';
  const visible = el => !!el && el.style.display !== 'none' && !el.hidden;

  ver('6 (premisa) se abre el campo de cantidad de P001', await abrirCampo('P001'));
  const h = [...popover().children].map(x => x.className);
  ver('6 campo: el campo y el OK primero, despues los avisos de promo, de otros pedidos y el de "ya lo pediste"',
    h[0] === 'input-cantidad' && h[1] === 'btn-ok-cantidad' && /^aviso-promo/.test(h[2] || '') && h[3] === 'aviso-otros' && h[4] === 'aviso-ya-pediste' &&
    p.QQ('.popover-cantidad .aviso-ya-pediste').length === 1, JSON.stringify(h));
  ver('6 campo de P001: "Ya lo pediste el lun 21/12: 2 u." (lo que cargo el cliente, no el 5 de la revision)',
    new RegExp(`^Ya lo pediste el ${FECHA}: 2 u\\.$`).test(avisoYa()?.textContent || '') && visible(avisoYa()), avisoYa()?.textContent);
  ver('6 campo de P001: el numero va en el title', new RegExp(`^Ya lo pediste el ${FECHA}: 2 u\\. \\(CLI-1\\)$`).test(avisoYa()?.title || ''), avisoYa()?.title);
  const st = avisoYa()?.style;
  ver('6 campo: estilo propio contra ".container-img div" (sin relleno ni margen, ancho completo, dos renglones como mucho)',
    !!st && /^0(px)?$/.test(st.padding) && /^0(px)?$/.test(st.margin) && st.maxWidth === '100%' && st.boxSizing === 'border-box' &&
    st.overflow === 'hidden' && st.maxHeight === '2.6em' && st.whiteSpace !== 'nowrap' && st.display === '-webkit-box',
    avisoYa()?.getAttribute('style'));
  ver('6 campo: rojo de los avisos de compra (#b91c1c), solo texto, y el campo y el OK siguen visibles', /rgb\(185,\s*28,\s*28\)|#b91c1c/i.test(st?.color || '') &&
    avisoYa()?.childElementCount === 0 && visible(p.Q('.popover-cantidad > .input-cantidad')) && visible(p.Q('.popover-cantidad > .btn-ok-cantidad')), st?.color);
  ver('6 campo: nada de la revision', !/anul|impres|revis|estado|va en|factur|5 u\./i.test(popover().textContent + popover().innerHTML), popover().textContent);
  const campo = p.Q('.popover-cantidad .input-cantidad');
  campo.value = '1'; p.Q('.popover-cantidad .btn-ok-cantidad').click();
  ver('6 campo: OK con el aviso puesto carga el articulo', C.cantidadDe('P001') === 1 && !popover());

  await abrirCampo('P002');
  ver('6 campo de P002: el pedido anulado da el aviso como cualquiera', new RegExp(`^Ya lo pediste el ${FECHA}: 1 u\\.$`).test(avisoYa()?.textContent || ''),
    avisoYa()?.textContent);
  await abrirCampo('P003');
  ver('6 campo de P003 (no lo pidio): el aviso oculto y vacio', avisoYa()?.style.display === 'none' && avisoYa()?.textContent === '', avisoYa()?.outerHTML);
  p.Q('.popover-cantidad .input-cantidad').value = '1'; p.Q('.popover-cantidad .btn-ok-cantidad').click();

  // El carrito: la marca en la linea de P001, nada en P003
  p.w.CarritoPanel.abrir();
  await tick(10);
  const marca = sku => p.Q(`#carrito-panel .cp-fila-cli[data-sku="${sku}"] .cp-ya-pediste`);
  ver('6 carrito: la marca "ya lo pediste el lun 21/12 (2 u., CLI-1)" en la linea de P001',
    new RegExp(`^ya lo pediste el ${FECHA} \\(2 u\\., CLI-1\\)$`).test(marca('P001')?.textContent || '') && !marca('P003'),
    p.Q('#carrito-panel .cp-fila-cli[data-sku="P001"] .cp-meta')?.textContent);
  ver('6 carrito: la marca en el mismo rojo que el campo (#b91c1c)', /rgb\(185,\s*28,\s*28\)|#b91c1c/i.test(marca('P001')?.style.color || ''),
    marca('P001')?.style.color);
  ver('6 carrito: nada de la revision', !/anul|impres|revis|va en|5 u\./i.test(p.Q('#carrito-panel .cp-lista')?.textContent || ''));

  // Confirmar: pedido:guardado, se vuelven a traer y lo recien pedido da aviso
  let guardados = 0;
  document.addEventListener('pedido:guardado', () => guardados++);
  const recientesAntes = p.llamadas.filter(a => a === 'mis_pedidos_recientes').length;
  p.Q('#carrito-panel .cp-confirmar').click();
  ver('6 confirma: pantalla de exito, CLI-3', await esperar(() => !!p.Q('#carrito-panel .cp-exito')) &&
    p.Q('#carrito-panel .cp-exito-num')?.textContent.includes('CLI-3'), p.Q('#carrito-panel')?.textContent.slice(0, 200));
  ver('6 confirmar avisa pedido:guardado una vez', guardados === 1);
  ver('6 y se vuelven a traer: P003 da aviso enseguida', await esperar(() => /: 1 u\.$/.test(M().textoYaPediste('P003'))) &&
    p.llamadas.filter(a => a === 'mis_pedidos_recientes').length === recientesAntes + 1, M().textoYaPediste('P003'));
  ver('6 los pedidos nuevos no tapan la pantalla de exito', !!p.Q('#carrito-panel .cp-exito'));
  ver('6 P001: el mas reciente es el CLI-3 y "(y 1 vez más)"', new RegExp(`^Ya lo pediste el ${FECHA}: 1 u\\. \\(y 1 vez más\\)$`).test(M().textoYaPediste('P001')),
    M().textoYaPediste('P001'));
  p.Q('#carrito-panel .cp-cerrar-exito')?.click();

  // Un rechazo del servidor: no hay pedido:guardado
  p.ctl.respuestaGuardar = () => ({ ok: false, error: 'cantidad_invalida' });
  C.agregar('P002', 1);
  p.w.CarritoPanel.abrir();
  await esperar(() => !!p.Q('#carrito-panel .cp-confirmar'));
  p.Q('#carrito-panel .cp-confirmar').click();
  await esperar(() => p.ctl.cuerpos.filter(b => b.accion === 'guardar_pedido').length >= 2);
  await dormir(300);
  ver('6 con un rechazo, sin pedido:guardado ni pantalla de exito', guardados === 1 && !p.Q('#carrito-panel .cp-exito'));
  p.ctl.respuestaGuardar = null;
}
await terminar(p);
{
  // El vendedor, con el modulo cargado: ni aviso ni consulta
  p = await pagina('vendedor', null, { tokenYa: true, misPedidos: true });
  document.dispatchEvent(new CustomEvent('auth:token-listo'));
  await dormir(600);
  ver('6 vendedor: no ve "ya lo pediste" ni consulta los pedidos del cliente', p.w.MisPedidosCliente.textoYaPediste('P001') === '' &&
    p.w.MisPedidosCliente.htmlYaPediste('P001') === '' && !p.llamadas.includes('mis_pedidos_recientes'), JSON.stringify(p.llamadas));
}
await terminar(p);

console.log(`${ok}/${ok + fallas} pruebas bien`);
process.exit(fallas ? 1 : 0);
