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
//   nombra los pedidos que vuelven a la bandeja (o queda neutra) y la accion es la de hoy.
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
  // cuerpos: cada llamada POST tal como sale. cambiarDetalle(resp): cambia la respuesta de
  // pedido_detalle (2f: un servidor sin las listas, o un numero con HTML)
  const ctl = { demoraPendientesMs: 0, fallarPendientes: false, numeroDe: null, respuestaGuardar: null,
    cuerpos: [], cambiarDetalle: null };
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
  const UNO = q => `${q} vuelve a la bandeja sin revisar. Se borra lo que cargaste en el carrito.`;
  const VARIOS = q => `${q} vuelven a la bandeja sin revisar. Se borra lo que cargaste en el carrito.`;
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
