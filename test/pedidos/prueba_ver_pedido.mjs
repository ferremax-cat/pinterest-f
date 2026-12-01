// PRUEBA DE LA VISTA DEL PEDIDO ENTERO Y DE "POR CLIENTE" (js/ver-pedido.js)
// con jsdom. La vista: cabecera, 90 lineas, totales, escape de HTML, marcas de
// promo y descuento, el buscador dentro del pedido (con acentos), el resaltado
// de una linea, las tres situaciones de las observaciones (sin, con, no se
// pudieron leer, con o sin nota libre), el formato que nunca rompe la pantalla,
// los textos de error para el vendedor (sin codigos tecnicos, el de armado sin
// "probá de nuevo"), Volver disponible mientras carga, el aviso de "tarda"
// (con el plazo en 0, sin esperar de verdad) y que una respuesta tardia no
// pinte una hoja cerrada. "Por cliente": elegir el cliente, el periodo, una
// respuesta tardia de otro periodo, "hay mas", el estado para volver, y que
// pintar dos veces sobre el mismo contenedor no duplique los clics. Las
// llamadas: 1 reintento y 12 s. Datos sinteticos; no conecta a nada.
// Uso, desde la raiz del proyecto:
//   node test/pedidos/prueba_ver_pedido.mjs
import { JSDOM, prepararModulos } from './preparar.mjs';
const importar = prepararModulos(['hoja.js', 'ver-pedido.js']);

let ok = 0, fallas = 0;
const ver = (nombre, cond, extra = '') => { if (cond) ok++; else { fallas++; console.log('FALLA:', nombre, extra); } };
// Un error de JavaScript (un elemento que no aparecio, por ejemplo) no corta en silencio: FALLA con su mensaje
const cortada = e => { console.log('FALLA: la prueba se corto con un error de JavaScript:', String((e && e.message) || e).slice(0, 160));
  console.log(`
${ok}/${ok + fallas + 1} pruebas bien`); process.exit(1); };
process.on('uncaughtException', cortada);
process.on('unhandledRejection', cortada);

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://ferremax.test/catalogo.html' });
const w = dom.window;
for (const k of ['window', 'document', 'sessionStorage', 'localStorage', 'CustomEvent', 'Event'])
  globalThis[k] = k === 'window' ? w : w[k];
w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
sessionStorage.setItem('authToken', 'tok');

const tick = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const boton = t => $$('.hj-pie button').find(b => b.textContent === t);
const escribir = (el, v) => { el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
const texto = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();

// ---------- servidor falso: responde por accion; anota cada llamada con sus reintentos y su tope ----------
const llamadas = [];
const respuestas = {};
w.Api = { llamar: (b, reintentos, margen) => {
  llamadas.push({ b: JSON.parse(JSON.stringify(b)), reintentos, margen });
  const f = respuestas[b.accion];
  return f ? f(b) : Promise.resolve({ ok: false, error: 'accion_desconocida' });
} };

const VP = await importar('ver-pedido.js');

// ---------- un pedido de 90 lineas ----------
const linea = (o, sku, nombre, cant, precio, mas = {}) => ({ orden: o, sku, nombre, cantidad: cant, precio,
  subtotal: Math.round(cant * precio * 100) / 100, promo: false, descLinea: null, ...mas });
const LINEAS = [
  linea(1, 'SIC-T10', 'Llave térmica 2x10', 2, 100),
  linea(2, 'CAN-12', 'Cañería PVC 1/2', 10, 50, { promo: true }),
  linea(3, 'BOR-200', 'Bordeadora <b>200W</b>', 1, 300, { descLinea: 10 })
].concat(Array.from({ length: 87 }, (_, k) => linea(k + 4, 'ART-' + (k + 4), 'Artículo ' + (k + 4), 1, 1)));
const pedidoBase = (mas = {}) => ({ ok: true, id: 'p-1', numero: 'APP-7', fecha: '2026-11-25T13:30:00.000Z', cliente: '100',
  nombre: 'FERRETERIA CIEN', cargadoPor: 'Vendedor Uno', delCliente: false, revisadoEn: '', prueba: false, impreso: 'si',
  fechaImpresion: '2026-11-25T15:00:00.000Z', cambiado: false, lista: 'D', totalBruto: 1000, descTotalPct: 7, descExtraPct: 0,
  totalNeto: 930, obsLibre: '', sePuedeCambiar: true, lineas: LINEAS, obsLeidas: true, observaciones: [], ...mas });
const armar = d => { const c = document.createElement('div'); c.innerHTML = VP.htmlPedido(d); return c; };

// ---------- la vista ----------
const cont = armar(pedidoBase());
document.body.appendChild(cont);
ver('vista: las 90 lineas', cont.querySelectorAll('.vp-linea').length === 90);
const cab = texto(cont.querySelector('.vp-cab'));
ver('vista: cabecera con numero, cliente, quien lo cargo, cantidad de lineas y total', cab.includes('N° APP-7') &&
  cab.includes('100 · FERRETERIA CIEN') && cab.includes('Cargado por: Vendedor Uno') && cab.includes('90 líneas') &&
  texto(cont.querySelector('.vp-total')) === '$930', cab);
ver('vista: chip Impreso y la fecha de impresion', cont.querySelector('.cc-chip-imp')?.textContent === 'Impreso' && cab.includes('impreso el'), cab);
const tot = [...cont.querySelectorAll('.vp-totales dt')].map(dt => texto(dt) + ' ' + texto(dt.nextElementSibling)).join(' | ');
ver('vista: totales (subtotal, descuento 7% y total)', tot === 'Subtotal $1.000 | Descuento 7% −$70 | Total $930', tot);
const bor = cont.querySelector('[data-sku="BOR-200"]');
ver('vista: el HTML de un nombre se muestra como texto', bor.querySelector('.vp-lin-nom').textContent === 'Bordeadora <b>200W</b>' &&
  !bor.querySelector('.vp-lin-nom b'));
ver('vista: marcas de promocion y de descuento de linea', texto(cont.querySelector('[data-sku="CAN-12"]')).includes('promo') &&
  texto(bor).includes('−10%'));
ver('vista: renglon de la linea (codigo, cantidad x precio y subtotal)', texto(cont.querySelector('[data-sku="SIC-T10"] .vp-lin-det')) ===
  'SIC-T10 2 u. × $100 $200', texto(cont.querySelector('[data-sku="SIC-T10"] .vp-lin-det')));
ver('vista: con 90 lineas hay buscador; con 3, no', !!cont.querySelector('.vp-buscar') &&
  !armar(pedidoBase({ lineas: LINEAS.slice(0, 3) })).querySelector('.vp-buscar'));
ver('vista: pedido del cliente revisado / sin revisar', texto(armar(pedidoBase({ delCliente: true, revisadoEn: 'APP-9' }))).includes('la revisión es el N° APP-9') &&
  texto(armar(pedidoBase({ delCliente: true }))).includes('todavía no se revisó'));

// ---------- buscador dentro del pedido ----------
const visibles = () => [...cont.querySelectorAll('.vp-linea')].filter(li => !li.hidden).map(li => li.dataset.sku);
ver('buscar: por codigo, sin importar mayusculas', VP.filtrarLineas(cont, 'can-12') === 1 && visibles()[0] === 'CAN-12');
ver('buscar: "termica" y "térmica" encuentran "Llave térmica"', VP.filtrarLineas(cont, 'termica') === 1 && visibles()[0] === 'SIC-T10' &&
  VP.filtrarLineas(cont, 'térmica') === 1 && visibles()[0] === 'SIC-T10');
ver('buscar: "CANERIA" encuentra "Cañería"', VP.filtrarLineas(cont, 'CANERIA') === 1 && visibles()[0] === 'CAN-12');
ver('buscar: sin resultados, todas ocultas y "Ninguna línea coincide"', VP.filtrarLineas(cont, 'zzz') === 0 &&
  visibles().length === 0 && !cont.querySelector('.vp-sin').hidden);
ver('buscar: vacio, vuelven todas', VP.filtrarLineas(cont, '') === 90 && cont.querySelector('.vp-sin').hidden);
ver('sinAcentos: saca los acentos y la eñe', VP.sinAcentos('ÁÉÍÓÚ Ñandú ü') === 'aeiou nandu u', VP.sinAcentos('ÁÉÍÓÚ Ñandú ü'));

// ---------- resaltar una linea ----------
const res = VP.resaltar(cont, 'sic-t10');
ver('resaltar: la linea de ese codigo, sin importar mayusculas', res?.dataset.sku === 'SIC-T10' && res.classList.contains('vp-resaltada'));
ver('resaltar: un codigo que no esta o vacio: nada', VP.resaltar(cont, 'NO-ESTA') === null && VP.resaltar(cont, '') === null);
cont.remove();

// ---------- observaciones: tres situaciones distintas ----------
const sin = armar(pedidoBase());
ver('observaciones: sin ninguna, "Sin observaciones."', texto(sin.querySelector('.vp-obs-sin')) === 'Sin observaciones.' &&
  !sin.querySelector('.vp-obs-ilegible') && !sin.querySelector('.vp-obs'));
const con = armar(pedidoBase({ observaciones: [{ codigo: '170', texto: 'ENTREGA ESPECIAL', detalle: 'jueves 27/11 · RF\nV1',
  efecto: 'entrega', items: [] }, { codigo: '116', texto: 'DEVOLUCION', detalle: '', efecto: 'descuenta',
  items: [{ lado: '', sku: 'SIC-T10', nombre: 'Llave térmica 2x10', cantidad: 1 }] }] }));
ver('observaciones: con dos, plegadas, con detalle y articulos', texto(con.querySelector('.vp-obs summary')) === 'Observaciones (2)' &&
  texto(con).includes('170 ENTREGA ESPECIAL') && con.querySelector('.vp-obs-det')?.innerHTML.includes('<br>') &&
  texto(con.querySelector('.vp-obs-items')).includes('SIC-T10 · Llave térmica 2x10 × 1') && !con.querySelector('.vp-obs-ilegible'));
const ileg = armar(pedidoBase({ obsLeidas: false }));
ver('observaciones: no se pudieron leer, aviso fuerte (no se ve como "sin")', texto(ileg.querySelector('.vp-obs-ilegible'))
  .includes('No se pudieron leer las observaciones de este pedido') && !ileg.querySelector('.vp-obs-sin'));
const ilegNota = armar(pedidoBase({ obsLeidas: false, obsLibre: 'Llamar antes de ir' }));
ver('observaciones: no se pudieron leer, con nota libre: el aviso dice "las demás" y la nota se ve',
  texto(ilegNota.querySelector('.vp-obs-ilegible')).includes('No se pudieron leer las demás observaciones') &&
  texto(ilegNota.querySelector('.vp-obs-libre')) === 'Nota: Llamar antes de ir');
const sinCampo = pedidoBase(); delete sinCampo.obsLeidas;
ver('observaciones: un servidor sin el dato obsLeidas tambien avisa', !!armar(sinCampo).querySelector('.vp-obs-ilegible'));

// ---------- textos de error para el vendedor ----------
ver('error: columnas corridas, entendible y sin el codigo', VP.textoErrorVer('columnas_corridas').includes('Avisá a la oficina') &&
  !VP.textoErrorVer('columnas_corridas').includes('columnas_corridas'));
ver('error: uno desconocido, texto general sin el codigo', !VP.textoErrorVer('algo_raro_123').includes('algo_raro_123') &&
  VP.textoErrorVer('algo_raro_123').includes('avisá a la oficina'));
ver('error de armado: con el numero y sin "probá de nuevo"', VP.textoErrorArmado('APP-7') ===
  'Hubo un problema al mostrar el pedido N° APP-7. Avisá a la oficina.' && !/prob[aá] de nuevo/i.test(VP.textoErrorArmado('APP-7')));

// ---------- formato que nunca rompe la pantalla ----------
const nOrig = Number.prototype.toLocaleString, dOrig = Date.prototype.toLocaleString;
let htmlSinFormato;
Number.prototype.toLocaleString = function () { throw new RangeError('opcion no soportada'); };
Date.prototype.toLocaleString = function () { throw new RangeError('opcion no soportada'); };
try { htmlSinFormato = VP.htmlPedido(pedidoBase()); } catch (e) { htmlSinFormato = 'ROTO: ' + e.message; }
finally { Number.prototype.toLocaleString = nOrig; Date.prototype.toLocaleString = dOrig; }
ver('formato: si toLocaleString falla, la vista se arma igual (numeros y fechas sin formato)', !htmlSinFormato.startsWith('ROTO') &&
  htmlSinFormato.includes('$930') && /\d\d\/\d\d \d\d:\d\d/.test(htmlSinFormato), htmlSinFormato.slice(0, 80));

// ---------- abrir la vista ----------
respuestas.ver_pedido = b => Promise.resolve({ ...pedidoBase(), id: b.id });
let volvio = 0, cambio = null;
await VP.abrirVista('p-1', { alVolver: () => { volvio++; }, alCambiar: id => { cambio = id; }, sku: 'CAN-12' });
await tick();
let ll = llamadas.at(-1);
ver('abrir: pide ver_pedido con el id y el token, con 1 reintento y 12 s', ll.b.accion === 'ver_pedido' && ll.b.id === 'p-1' &&
  ll.b.token === 'tok' && ll.reintentos === 1 && ll.margen === 12000, JSON.stringify(ll));
ver('abrir: el titulo con el numero', $('.hj-titulo')?.textContent === 'Pedido N° APP-7');
ver('abrir: la linea pedida, resaltada', $('.vp-resaltada')?.dataset.sku === 'CAN-12');
escribir($('.vp-buscar'), 'termica');
ver('abrir: el buscador filtra', $$('.vp-linea').filter(li => !li.hidden).length === 1);
ver('abrir: Volver y Cambiar el cliente', !!boton('Volver') && !!boton('Cambiar el cliente'));
boton('Cambiar el cliente').click();
ver('abrir: "Cambiar el cliente" avisa con el id', cambio === 'p-1');
boton('Volver').click();
ver('abrir: Volver avisa', volvio === 1);
respuestas.ver_pedido = b => Promise.resolve({ ...pedidoBase({ sePuedeCambiar: false }), id: b.id });
await VP.abrirVista('p-1', { alVolver: () => {}, alCambiar: () => {} }); await tick();
ver('abrir: si no se puede cambiar, sin el boton', !!boton('Volver') && !boton('Cambiar el cliente'));
$('.hj-volver').click();

// Mientras carga: Volver ya esta y, con el plazo en 0, el aviso de "tarda"
VP.TIEMPOS.avisoTardaMs = 0;
let soltar;
respuestas.ver_pedido = () => new Promise(r => { soltar = r; });
volvio = 0;
const pendiente = VP.abrirVista('p-2', { alVolver: () => { volvio++; } });
await tick();
ver('mientras carga: Volver ya esta', !!boton('Volver'));
ver('mientras carga: avisa que tarda', texto($('.cc-cargando')).includes('Está tardando más de lo normal'));
boton('Volver').click();
ver('mientras carga: Volver funciona', volvio === 1);
$('.hj-volver').click();   // la hoja se cierra
soltar({ ...pedidoBase(), id: 'p-2' }); await pendiente; await tick();
ver('respuesta tardia con la hoja cerrada: no pinta nada', !$('.hj-fondo') && !$('.vp-cab'));
VP.TIEMPOS.avisoTardaMs = 6000;
ver('avisarSiTarda tolera null', (() => { try { VP.avisarSiTarda(null); return true; } catch (e) { return false; } })());

// Errores al abrir
respuestas.ver_pedido = () => Promise.resolve({ ok: false, error: 'columnas_corridas' });
await VP.abrirVista('p-3', { alVolver: () => {} }); await tick();
ver('abrir con error: texto para el vendedor, sin el codigo, con Volver', texto($('.cc-error')).includes('Avisá a la oficina') &&
  !texto($('.cc-error')).includes('columnas_corridas') && !!boton('Volver'));
respuestas.ver_pedido = () => Promise.reject(new Error('tiempo_agotado'));
await VP.abrirVista('p-3', { alVolver: () => {} }); await tick();
ver('abrir sin respuesta: "No hay conexión"', texto($('.cc-error')).includes('No hay conexión'));
const warnOrig = console.warn; console.warn = () => {};
respuestas.ver_pedido = () => Promise.resolve({ ...pedidoBase(), lineas: { length: 1, map() { throw new Error('dato raro'); } } });
await VP.abrirVista('p-3', { alVolver: () => {} }); await tick();
console.warn = warnOrig;
ver('abrir con un dato que rompe el armado: texto propio, con el numero, sin "probá de nuevo"',
  texto($('.cc-error')) === 'Hubo un problema al mostrar el pedido N° APP-7. Avisá a la oficina.', texto($('.cc-error')));
$('.hj-volver').click();

// ---------- por cliente ----------
const CLIS = [{ cuenta: '100', nombre: 'FERRETERIA CIEN' }, { cuenta: '200', nombre: 'CORRALON DOSCIENTOS' }];
const buscar = (l, t) => { const q = VP.sinAcentos(t); return q ? l.filter(c => c.cuenta.startsWith(q) || VP.sinAcentos(c.nombre).includes(q)) : []; };
const PEDS = [{ id: 'p-1', numero: 'APP-7', fecha: '2026-11-25T13:30:00.000Z', cliente: '100', nombre: 'FERRETERIA CIEN', total: 930,
  lineas: 90, impreso: 'si', delCliente: false, prueba: false },
  { id: 'p-9', numero: 'APP-9', fecha: '2026-11-24T13:30:00.000Z', cliente: '100', nombre: 'FERRETERIA CIEN', total: 50,
  lineas: 1, impreso: 'no', delCliente: true, prueba: false }];
const resp = (periodo, mas = {}) => Promise.resolve({ ok: true, periodo, pedidos: PEDS, total: 2, hayMas: false, ...mas });
respuestas.pedidos_de_cliente = b => resp(b.periodo);
const activo = c => c.querySelector('.vp-per-act');
let abiertos = [];
const cont2 = document.createElement('div'); document.body.appendChild(cont2);
const pc = VP.pintarPorCliente(cont2, { clientes: async () => CLIS, buscar, alAbrir: (id, estado) => abiertos.push([id, estado]) });
await tick();
escribir(cont2.querySelector('.vp-cli-buscar'), 'ferreteria');
ver('por cliente: el buscador encuentra el cliente', cont2.querySelectorAll('.cc-cli').length === 1, String(cont2.querySelectorAll('.cc-cli').length));
cont2.querySelector('.cc-cli').click(); await tick();
ll = llamadas.at(-1);
ver('por cliente: pide pedidos_de_cliente de esta semana, con 1 reintento y 12 s', ll.b.accion === 'pedidos_de_cliente' &&
  ll.b.cuenta === '100' && ll.b.periodo === 'semana' && ll.reintentos === 1 && ll.margen === 12000, JSON.stringify(ll));
ver('por cliente: una tarjeta por pedido, con sus chips', cont2.querySelectorAll('.cc-pedido').length === 2 &&
  texto(cont2.querySelectorAll('.cc-pedido')[1]).includes('Del cliente') && texto(cont2.querySelectorAll('.cc-pedido')[1]).includes('Pendiente'));
ver('por cliente: "Esta semana" marcada', texto(activo(cont2)) === 'Esta semana' && activo(cont2).getAttribute('aria-pressed') === 'true');
cont2.querySelector('.vp-per[data-p="mes"]').click(); await tick();
ver('por cliente: otro periodo, otra consulta', llamadas.at(-1).b.periodo === 'mes' && texto(activo(cont2)) === 'Este mes');
let soltarSemana;
respuestas.pedidos_de_cliente = b => (b.periodo === 'semana_pasada' ? new Promise(r => { soltarSemana = r; }) : resp(b.periodo));
cont2.querySelector('.vp-per[data-p="semana_pasada"]').click(); await tick();
cont2.querySelector('.vp-per[data-p="3meses"]').click(); await tick();
soltarSemana({ ok: true, periodo: 'semana_pasada', pedidos: [], total: 0, hayMas: false }); await tick();
ver('por cliente: una respuesta tardia de otro periodo no pisa la vigente', cont2.querySelectorAll('.cc-pedido').length === 2 &&
  texto(activo(cont2)) === 'Últimos 3 meses');
respuestas.pedidos_de_cliente = b => resp(b.periodo, { total: 134, hayMas: true });
cont2.querySelector('.vp-per[data-p="semana"]').click(); await tick();
ver('por cliente: si hay mas, lo dice', texto(cont2).includes('Se muestran los 2 más recientes de 134.'));
respuestas.pedidos_de_cliente = b => resp(b.periodo, { pedidos: [], total: 0 });
cont2.querySelector('.vp-per[data-p="mes"]').click(); await tick();
ver('por cliente: sin pedidos, lo dice con el periodo', texto(cont2).includes('No hay pedidos de este cliente en el período elegido (este mes).'));
ver('por cliente: estado() devuelve cliente y periodo', pc.estado().elegido.cuenta === '100' && pc.estado().periodo === 'mes');
respuestas.pedidos_de_cliente = b => resp(b.periodo);
cont2.querySelector('.vp-per[data-p="semana"]').click(); await tick();
abiertos = [];
cont2.querySelector('.cc-pedido').click();
ver('por cliente: tocar un pedido lo abre una vez, con el estado para volver', abiertos.length === 1 && abiertos[0][0] === 'p-1' &&
  abiertos[0][1].elegido.cuenta === '100' && abiertos[0][1].periodo === 'semana', JSON.stringify(abiertos));

// Pintar dos veces sobre el mismo contenedor: un toque abre una sola vez
VP.pintarPorCliente(cont2, { clientes: async () => CLIS, buscar, inicial: { elegido: { cuenta: '100', nombre: 'FERRETERIA CIEN' },
  periodo: 'semana' }, alAbrir: id => abiertos.push([id]) });
await tick();
ver('inicial: arranca con el cliente y el periodo, sin elegir', !cont2.querySelector('.vp-cli-buscar') &&
  texto(activo(cont2)) === 'Esta semana' && cont2.querySelectorAll('.cc-pedido').length === 2);
abiertos = [];
cont2.querySelector('.cc-pedido').click();
ver('pintar dos veces sobre el mismo contenedor: un toque abre una sola vez', abiertos.length === 1, String(abiertos.length));
cont2.querySelector('.vp-otro').click(); await tick();
ver('por cliente: "Otro cliente" vuelve a elegir', !!cont2.querySelector('.vp-cli-buscar'));
respuestas.pedidos_de_cliente = () => Promise.resolve({ ok: false, error: 'rol_sin_permiso' });
escribir(cont2.querySelector('.vp-cli-buscar'), '200');
cont2.querySelector('.cc-cli').click(); await tick();
ver('por cliente: error del servidor, texto para el vendedor', texto(cont2.querySelector('.cc-error')) === 'Tu usuario no puede ver pedidos.');
const cont3 = document.createElement('div'); document.body.appendChild(cont3);
VP.pintarPorCliente(cont3, { clientes: async () => { throw new Error('sin red'); }, buscar, alAbrir() {} });
await tick();
escribir(cont3.querySelector('.vp-cli-buscar'), 'cien');
ver('por cliente: si la lista de clientes no carga, no se cae', texto(cont3).includes('Ningún cliente coincide.'));

// Serie CLI: desde una revision se abre el pedido del cliente, y se vuelve por el mismo camino
{
  respuestas.ver_pedido = b => Promise.resolve(b.id === 'orig-1'
    ? { ...pedidoBase({ numero: 'CLI-3', delCliente: true, revisadoEn: 'APP-7' }), id: b.id }
    : { ...pedidoBase({ revisionDe: 'CLI-3', revisionDeId: 'orig-1' }), id: b.id });
  let volvioLista = 0;
  await VP.abrirVista('p-rev', { alVolver: () => { volvioLista++; } }); await tick();
  ver('revision: el boton "Ver el pedido del cliente"', !!boton('Ver el pedido del cliente') && !!boton('Volver'));
  boton('Ver el pedido del cliente').click(); await tick();
  ver('revision: el boton abre el original (ver_pedido con su id) en la misma hoja',
    llamadas.at(-1).b.id === 'orig-1' && $('.hj-titulo')?.textContent === 'Pedido N° CLI-3' && $$('.hj-titulo').length === 1);
  ver('el original: sin el boton (no es una revision) y con Volver', !boton('Ver el pedido del cliente') && !!boton('Volver'));
  boton('Volver').click(); await tick();
  ver('Volver desde el original vuelve a la revision, no a la lista', llamadas.at(-1).b.id === 'p-rev' && volvioLista === 0 &&
    $('.hj-titulo')?.textContent === 'Pedido N° APP-7' && !!boton('Ver el pedido del cliente'));
  boton('Volver').click();
  ver('Volver desde la revision vuelve a la lista de donde se vino', volvioLista === 1);
  respuestas.ver_pedido = b => Promise.resolve({ ...pedidoBase(), id: b.id });
  await VP.abrirVista('p-normal', { alVolver: () => {} }); await tick();
  ver('un pedido normal: sin el boton "Ver el pedido del cliente"', !boton('Ver el pedido del cliente') && !!boton('Volver'));
  respuestas.ver_pedido = b => Promise.resolve({ ...pedidoBase({ revisionDe: '' , revisionDeId: '' }), id: b.id });
  await VP.abrirVista('p-sin', { alVolver: () => {} }); await tick();
  ver('una revision sin permiso para ver el original (sin id): sin el boton', !boton('Ver el pedido del cliente'));
}

// Serie CLI: la vista de una revision dice de que pedido del cliente viene; los demas, nada
{
  const conRev = texto(armar(pedidoBase({ revisionDe: 'CLI-3' })));
  ver('vista: una revision dice "Revisión del pedido que cargó el cliente: N° CLI-3."',
    conRev.includes('Revisión del pedido que cargó el cliente: N° CLI-3.'), conRev.slice(0, 300));
  const normal = armar(pedidoBase());
  ver('vista: un pedido normal no dice nada de revision (ni linea vacia ni guion)',
    !texto(normal).includes('Revisión') && !texto(normal).includes('—') &&
    [...normal.querySelectorAll('.cc-aviso')].every(p => p.textContent.trim() !== ''), texto(normal).slice(0, 300));
  const esc11 = armar(pedidoBase({ revisionDe: '<i class="zz-marca">X</i>' }));
  ver('vista: el numero se escapa', esc11.querySelector('.zz-marca') === null && texto(esc11).includes('<i class="zz-marca">X</i>'));
}

console.log(`\n${ok}/${ok + fallas} pruebas bien`);
process.exit(fallas ? 1 : 0);
