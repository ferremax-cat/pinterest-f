// PRUEBA DE LA BANDEJA DE IMPRESION (js/imprimir.js, js/imprimir-hojas.js) con
// jsdom: pedidos incompletos, impresion sin confirmar, lineas sin cabecera, altas
// el origen del precio anterior y los totales de observaciones con articulos a
// verificar en la hoja de facturacion, y el cambio de cliente (recuadro de
// reemplazo, barrido del paginado con el recuadro, distintivo y marcado), y la linea
// de origen de una revision (tanda 2c: "Pedido del cliente", con barrido del paginado).
// Servidor simulado. Uso, desde la raiz del proyecto:
//   node test/pedidos/prueba_bandeja.mjs
import { readFileSync } from 'fs';
import { join } from 'path';
import { RAIZ, JSDOM, prepararModulos } from './preparar.mjs';
const importar = prepararModulos(['imprimir.js', 'imprimir-hojas.js'],
  { 'sesion.js': 'export async function pedirToken() { return true; }\n' });

let ok = 0, fallas = 0;
const ver = (nombre, cond, extra = '') => { if (cond) ok++; else { fallas++; console.log('FALLA:', nombre, extra); } };
const tick = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };

const html = readFileSync(join(RAIZ, 'imprimir.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
const dom = new JSDOM(html, { url: 'https://ferremax.test/imprimir.html', pretendToBeVisual: true });
const w = dom.window;
for (const k of ['window', 'document', 'sessionStorage', 'localStorage', 'CustomEvent', 'Event', 'HTMLElement', 'Node', 'getComputedStyle', 'requestAnimationFrame'])
  globalThis[k] = k === 'window' ? w : w[k];
// El padron (clientes_permisos.json) con una cuenta, para el aviso de cuenta existente
globalThis.fetch = async url => ({ ok: true, json: async () => (String(url).includes('clientes_permisos')
  ? { 5555: { name: 'Ferretería Vieja' } } : {}) });
sessionStorage.setItem('authToken', 't');
sessionStorage.setItem('authVence', String(Date.now() + 3600e3));
sessionStorage.setItem('authRol', 'oficina');

const linea = n => Array.from({ length: n }, (_, i) => ({ orden: i + 1, sku: 'S' + (i + 1), nombre: 'Art', cantidad: 1, subtotal: 10 }));
const ped = (id, numero, cant, llegan, extra = {}) => ({ id, numero, cliente: '100', nombreCliente: 'Cliente ' + id, vendedor: 'V1',
  fecha: '2026-11-09T12:00:00Z', cantLineas: cant, totalNeto: 100, lineas: linea(llegan), observaciones: [], ...extra });
const PEND = [
  ped('A', 'APP-1', 2, 2),
  ped('B', 'APP-2', 12, 0),                                            // el caso real
  ped('C', 'APP-3', 12, 3),
  ped('D', 'APP-4', 0, 0, { observaciones: [{ clave: 'PAGA', items: [] }] }),   // solo observaciones
  ped('E', 'APP-5', 1, 1, { intentoImpresion: '2026-11-09T13:00:00Z', intentoPor: 'Ofi' }),
  ped('F', 'APP-6', 4, 1, { intentoImpresion: '2026-11-09T13:00:00Z' })        // incompleto con intento
];
const IMPR = [ped('G', 'APP-7', 5, 5, { fechaImpresion: '2026-11-09T14:00:00Z' }), ped('H', 'APP-8', 12, 0, { fechaImpresion: '2026-11-09T14:00:00Z' })];
let respuesta = { pendientes: PEND, impresos: IMPR };
let huerf = null;   // lineasSinCabecera que manda el servidor (null: no lo manda)
w.Api = { llamar: async b => (b.accion === 'pedidos_para_imprimir' ? { ok: true, modo: b.modo, pedidos: respuesta[b.modo], ...(huerf ? { lineasSinCabecera: huerf } : {}) } : { ok: true }) };

await importar('imprimir.js');
const Hojas = await importar('imprimir-hojas.js');
await tick(20);
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const filas = () => $$('#im-tbody tr').map(tr => tr.dataset.id);
const incomp = () => $$('#im-incompletos .im-sc-tarjeta').map(t => t.dataset.id);
const sinconf = () => $$('#im-sinconf .im-sc-tarjeta').map(t => t.dataset.id);

// Pendientes
ver('tabla: solo los completos (A y el de solo obs D)', JSON.stringify(filas()) === '["A","D"]', JSON.stringify(filas()));
ver('bloque incompletos: B, C y F (F aunque tenga intento)', JSON.stringify(incomp()) === '["B","C","F"]', JSON.stringify(incomp()));
ver('bloque sin confirmar: solo E', JSON.stringify(sinconf()) === '["E"]', JSON.stringify(sinconf()));
ver('bloque incompletos visible, arriba del de sin confirmar', !$('#im-incompletos').hidden &&
  !!($('#im-incompletos').compareDocumentPosition($('#im-sinconf')) & 4));
ver('titulo con la cantidad', $('#im-incompletos h2').textContent === 'Pedidos incompletos (3)');
ver('texto: avisar al vendedor', $('#im-incompletos .im-sc-texto').textContent.includes('Avisale al vendedor'));
const tB = $('#im-incompletos [data-id="B"]').textContent;
ver('tarjeta: N°, cliente y "llegaron 0 de 12 líneas"', tB.includes('N° APP-2') && tB.includes('Cliente B') && tB.includes('llegaron 0 de 12 líneas'), tB);
ver('tarjeta C: 3 de 12', $('#im-incompletos [data-id="C"]').textContent.includes('llegaron 3 de 12 líneas'));
ver('incompletos sin casillas ni botones', !$('#im-incompletos input, #im-incompletos button'));
ver('solo obs no es incompleto', !incomp().includes('D'));

// Seleccion
$('#im-todos').click();
ver('seleccionar todos: 2 (A y D)', $('#im-contador').textContent === '2 seleccionados', $('#im-contador').textContent);
$('#im-incompletos [data-id="B"]').click();
ver('tocar un incompleto no lo selecciona', $('#im-contador').textContent === '2 seleccionados');

// Filtro que no coincide: el bloque sigue a la vista
$('#im-buscar').value = 'zzz'; $('#im-buscar').dispatchEvent(new w.Event('input'));
ver('filtro: tabla vacia, incompletos a la vista', filas().length === 0 && incomp().length === 3 && !$('#im-incompletos').hidden);
$('#im-limpiar').click();

// Resguardo en imprimir-hojas: nunca imprime un incompleto
ver('esIncompleto', Hojas.esIncompleto(PEND[1]) && Hojas.esIncompleto(PEND[2]) && !Hojas.esIncompleto(PEND[0]) && !Hojas.esIncompleto(PEND[3]));
Hojas.imprimir([PEND[0], PEND[1]]);
await tick();
const aviso = $('#ih-aviso .ih-aviso-texto')?.textContent || '';
ver('imprimir con un incompleto: aviso y no imprime ninguno', aviso.includes('No se imprimió: el pedido N° APP-2 está incompleto') && !$('#ih-hojas')?.children.length, aviso);
$$('#ih-aviso button').find(b => b.textContent === 'Cerrar').click();
ver('Cerrar: aviso oculto', $('#ih-aviso').hidden);
Hojas.confirmarExistentes(PEND[5]);
ver('confirmarExistentes con incompleto: no hace nada', $('#ih-aviso').hidden);

// Impresos: el ya impreso incompleto (como el caso real)
$$('.im-pestana').find(b => b.dataset.modo === 'impresos').click();
await tick(20);
ver('impresos: tabla con G, bloque con H', JSON.stringify(filas()) === '["G"]' && JSON.stringify(incomp()) === '["H"]', JSON.stringify([filas(), incomp()]));
ver('impresos: "Figura como impreso"', $('#im-incompletos [data-id="H"]').textContent.includes('Figura como impreso'));

// Solo incompletos: mensaje de la lista
respuesta = { pendientes: [PEND[1]], impresos: [] };
$$('.im-pestana').find(b => b.dataset.modo === 'pendientes').click();
await tick(20);
$('#im-actualizar').click(); await tick(20);
ver('solo incompletos: "No hay otros pedidos para imprimir."', $('#im-estado').textContent.includes('No hay otros pedidos para imprimir.'), $('#im-estado').textContent);
ver('solo incompletos: imprimir deshabilitado', $('#im-imprimir').disabled);

// Sin incompletos: el bloque desaparece
respuesta = { pendientes: [PEND[0]], impresos: [] };
$('#im-actualizar').click(); await tick(20);
ver('sin incompletos: bloque oculto y vacio', $('#im-incompletos').hidden && !incomp().length);

// V9. Aviso de lineas sin cabecera (admin y oficina)
const huerfanos = n => ({ total: n, pedidos: Array.from({ length: Math.min(n, 20) }, (_, k) => ({ id: 'id-huerfano-' + (k + 1), lineas: k === 0 ? 13 : 1 })) });
ver('V9 sin el dato (vendedor o servidor viejo): bloque oculto', $('#im-huerfanas').hidden && !$('#im-huerfanas').innerHTML);
huerf = huerfanos(2);
$('#im-actualizar').click(); await tick(20);
const tH = $('#im-huerfanas').textContent;
ver('V9 bloque visible con titulo y cantidad', !$('#im-huerfanas').hidden && $('#im-huerfanas h2').textContent === 'Líneas guardadas sin cabecera (2 pedidos)', $('#im-huerfanas h2')?.textContent);
ver('V9 los ids con sus lineas', tH.includes('id-huerfano-1 (13 líneas)') && tH.includes('id-huerfano-2 (1 línea)'), tH);
ver('V9 texto: actualizar si acabás de guardar y avisar a sistemas', tH.includes('Si acabás de guardar un pedido, actualizá') && tH.includes('avisá a sistemas'));
ver('V9 arriba de todo, antes de incompletos', $('#im-huerfanas').nextElementSibling === $('#im-incompletos'));
ver('V9 sin casillas ni botones', !$('#im-huerfanas input, #im-huerfanas button'));
ver('V9 la tabla sigue igual', JSON.stringify(filas()) === '["A"]', JSON.stringify(filas()));
$('#im-buscar').value = 'zzz'; $('#im-buscar').dispatchEvent(new w.Event('input'));
ver('V9 un filtro no lo oculta', !$('#im-huerfanas').hidden);
$('#im-limpiar').click();
huerf = huerfanos(25);
$('#im-actualizar').click(); await tick(20);
ver('V9 con 25: muestra 20 ids y "y 5 más"', $$('#im-huerfanas li').length === 20 && $('#im-huerfanas').textContent.includes('y 5 más') &&
  $('#im-huerfanas h2').textContent.includes('(25 pedidos)'));
huerf = { total: 1, pedidos: [{ id: '<b>x</b>', lineas: 1 }] };
$('#im-actualizar').click(); await tick(20);
ver('V9 un pedido: "1 pedido" y el id escapado', $('#im-huerfanas h2').textContent.includes('(1 pedido)') && !$('#im-huerfanas b'));
huerf = { total: 0, pedidos: [] };
$('#im-actualizar').click(); await tick(20);
ver('V9 total 0: bloque oculto', $('#im-huerfanas').hidden && !$('#im-huerfanas').innerHTML);

// B. Clientes nuevos sin numero de cuenta (bloque "Falta número de cuenta")
{
  const antesB = ok + fallas;
  const llamadasB = [];
  let respAsignar = null;
  const apiAntes = w.Api.llamar;
  w.Api.llamar = async b => {
    llamadasB.push(b);
    if (b.accion === 'asignar_cuenta') return respAsignar;
    if (b.accion === 'marcar_alta_impresa') return { ok: true, marcados: 1 };
    return apiAntes(b);
  };
  let impresiones = 0;
  w.print = () => { impresiones++; };
  const datosAlta = { alta: 'ALTA-1', comercio: 'Ferretería <El> Tornillo', apellido: 'Gómez', contacto: 'Juan', domicilio: 'San Martín 123',
    localidad: 'Rafaela', telefono: '3492 555555', horario: '8 a 12', formula: 'E', cuentaPuente: '157', vendedor: 'V1',
    impresa: false, fechaImpresion: '', impresoPor: '' };
  const pAlta = ped('AL1', 'ALTA-1', 2, 2, { cliente: '157', faltaCuenta: true, alta: 'ALTA-1', datosAlta, totalNeto: 1234.5 });
  respuesta = { pendientes: [PEND[0], pAlta], impresos: [] };
  huerf = null;
  $('#im-actualizar').click(); await tick(20);
  const altasT = () => $$('#im-altas .im-sc-tarjeta').map(t => t.dataset.id);
  const tA = () => $('#im-altas [data-id="AL1"]');

  ver('B1 bloque "Falta número de cuenta (1)" con la tarjeta', !$('#im-altas').hidden && $('#im-altas h2').textContent === 'Falta número de cuenta (1)' &&
    JSON.stringify(altasT()) === '["AL1"]');
  ver('B1 el alta no esta en la tabla ni en incompletos', JSON.stringify(filas()) === '["A"]' && !incomp().includes('AL1'));
  const txt = tA().textContent;
  ver('B1 tarjeta: ALTA-1, comercio (escapado), localidad, vendedor, formula y total', txt.includes('ALTA-1') && txt.includes('Ferretería <El> Tornillo') &&
    !tA().querySelector('el') && txt.includes('Rafaela') && txt.includes('Vendedor V1') && txt.includes('Fórmula E') && txt.includes('1.234,50'), txt);
  ver('B1 "Hoja de alta sin imprimir" y botones: imprimir y cargar (oficina)', txt.includes('Hoja de alta sin imprimir') &&
    !!tA().querySelector('.im-alta-imprimir') && !!tA().querySelector('.im-alta-cargar'));
  ver('B1 orden: incompletos y altas antes de "sin confirmar"', !!($('#im-altas').compareDocumentPosition($('#im-sinconf')) & 4));
  $('#im-todos').click();
  ver('B1 "Seleccionar todos" no toma el alta', $('#im-contador').textContent === '1 seleccionado', $('#im-contador').textContent);
  $('#im-todos').click();

  // Hoja de alta
  tA().querySelector('.im-alta-imprimir').click(); await tick();
  const hoja = $('#ih-hojas').textContent;
  ver('B2 hoja de alta: titulo, ALTA-1, los datos, la formula y el total', hoja.includes('ALTA DE CLIENTE') && hoja.includes('ALTA-1') &&
    hoja.includes('Ferretería <El> Tornillo') && hoja.includes('3492 555555') && hoja.includes('8 a 12') && hoja.includes('Fórmula') &&
    hoja.includes('1.234,50') && hoja.includes('N° de cuenta asignado') && !$('#ih-hojas el'), hoja.slice(0, 200));
  ver('B2 se abrio el dialogo de impresion y pregunta si salio', impresiones === 1 && $('#ih-aviso .ih-aviso-texto').textContent === '¿Salió la hoja de alta ALTA-1?');
  const consultasAntes = llamadasB.filter(b => b.accion === 'pedidos_para_imprimir').length;
  $$('#ih-aviso button').find(b => b.textContent === 'Sí, salió').click(); await tick(20);
  const marca = llamadasB.find(b => b.accion === 'marcar_alta_impresa');
  ver('B2 "Sí, salió": registra la impresion de la hoja (marcar_alta_impresa con su id)', JSON.stringify(marca?.ids) === '["AL1"]');
  ver('B2 al cerrar: aviso oculto y la bandeja se actualiza', $('#ih-aviso').hidden &&
    llamadasB.filter(b => b.accion === 'pedidos_para_imprimir').length > consultasAntes);

  // Hoja impresa: la tarjeta lo dice
  pAlta.datosAlta = { ...datosAlta, impresa: true, fechaImpresion: '2026-11-10T13:05:00Z', impresoPor: 'Ana' };
  $('#im-actualizar').click(); await tick(20);
  ver('B2 tarjeta: "Hoja de alta impresa el ... (Ana)" y "Reimprimir"', /Hoja de alta impresa el 10\/11\/2026 a las 10:05 \(Ana\)/.test(tA().textContent) &&
    tA().querySelector('.im-alta-imprimir').textContent === 'Reimprimir hoja de alta', tA().textContent);

  // Cargar el numero de cuenta
  tA().querySelector('.im-alta-cargar').click();
  ver('B3 cargar: aparece el campo y desaparece el boton', !!tA().querySelector('.im-alta-cuenta') && !tA().querySelector('.im-alta-cargar'));
  tA().querySelector('.im-alta-cuenta').value = '43a';
  tA().querySelector('.im-alta-seguir').click();
  ver('B3 con letras: error y no avanza', tA().querySelector('.im-alta-error')?.textContent.includes('solo dígitos') && !!tA().querySelector('.im-alta-cuenta'));
  tA().querySelector('.im-alta-cuenta').value = '4321';
  tA().querySelector('.im-alta-seguir').click();
  ver('B3 confirmar: "¿Asignar la cuenta 4321 a Ferretería <El> Tornillo (ALTA-1)?" sin advertencia', tA().querySelector('.im-alta-pregunta')?.textContent ===
    '¿Asignar la cuenta 4321 a Ferretería <El> Tornillo (ALTA-1)?' && !tA().querySelector('.im-alta-error'), tA().querySelector('.im-alta-pregunta')?.textContent);
  tA().querySelector('.im-alta-volver').click();
  ver('B3 volver: el campo conserva 4321', tA().querySelector('.im-alta-cuenta')?.value === '4321');
  tA().querySelector('.im-alta-cuenta').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  ver('B3 Enter en el campo equivale a Seguir', !!tA().querySelector('.im-alta-confirmar'));
  // Error del servidor
  respAsignar = { ok: false, error: 'ya_asignada' };
  tA().querySelector('.im-alta-confirmar').click(); await tick(10);
  ver('B3 error del servidor: mensaje en la tarjeta y sigue en confirmar', tA().querySelector('.im-alta-error')?.textContent.includes('ya tiene cuenta') &&
    !!tA().querySelector('.im-alta-confirmar'));
  // Exito: el pedido pasa a la tabla
  respAsignar = { ok: true, id: 'AL1', cuenta: '4321', numero: 'APP-9', alta: 'ALTA-1' };
  const asignado = ped('AL1', 'APP-9', 2, 2, { cliente: '4321', nombreCliente: 'Ferretería <El> Tornillo', faltaCuenta: false, alta: 'ALTA-1' });
  respuesta = { pendientes: [PEND[0], asignado], impresos: [] };
  tA().querySelector('.im-alta-confirmar').click(); await tick(20);
  const ult = llamadasB.filter(b => b.accion === 'asignar_cuenta').at(-1);
  ver('B3 asignar_cuenta con el id y la cuenta', ult?.id === 'AL1' && ult?.cuenta === '4321');
  ver('B3 aviso: "ALTA-1 quedó como pedido N° APP-9 (cuenta 4321)"', $('.im-aviso-breve')?.textContent.startsWith('ALTA-1 quedó como pedido N° APP-9 (cuenta 4321)'));
  ver('B3 la bandeja se actualiza: el pedido ya esta en la tabla y el bloque se va', filas().includes('AL1') && $('#im-altas').hidden);

  // Cuenta que ya existe en el padron
  respuesta = { pendientes: [PEND[0], pAlta], impresos: [] };
  $('#im-actualizar').click(); await tick(20);
  tA().querySelector('.im-alta-cargar').click();
  tA().querySelector('.im-alta-cuenta').value = '5555';
  tA().querySelector('.im-alta-seguir').click();
  ver('B4 cuenta que ya figura en el padron: advertencia con su nombre', tA().querySelector('.im-alta-error')?.textContent.includes('ya figura en el padrón como') &&
    tA().textContent.includes('«Ferretería Vieja»'), tA().textContent);
  tA().querySelector('.im-alta-volver').click();
  tA().querySelector('.im-alta-cancelar').click();
  ver('B4 cancelar: vuelve el boton', !!tA().querySelector('.im-alta-cargar') && !tA().querySelector('.im-alta-cuenta'));

  // Resguardo: el pedido sin cuenta no se imprime
  Hojas.imprimir([pAlta]); await tick();
  ver('B5 imprimir() con un alta sin cuenta: avisa y no imprime', $('#ih-aviso .ih-aviso-texto').textContent.includes('no tiene número de cuenta') && impresiones === 1);
  $$('#ih-aviso button').find(b => b.textContent === 'Cerrar').click();

  // Vendedor: imprime la hoja, no carga la cuenta
  sessionStorage.setItem('authRol', 'vendedor_estandar');
  $('#im-actualizar').click(); await tick(20);
  ver('B6 vendedor: ve el alta y la hoja, sin "Cargar número de cuenta"', !!tA()?.querySelector('.im-alta-imprimir') && !tA().querySelector('.im-alta-cargar') &&
    $('#im-altas .im-sc-texto').textContent.includes('oficina carga el número'));
  sessionStorage.setItem('authRol', 'oficina');

  w.Api.llamar = apiAntes;
  respuesta = { pendientes: PEND, impresos: IMPR };
  console.log(`Casos de altas en la bandeja: ${ok + fallas - antesB}`);
}

// =====================================================================
// PRECIO ANTERIOR EN LA HOJA DE FACTURACION (v38): de donde salio el precio
// (comprobante del sistema de gestion o pedido de la app), su aclaracion y
// VERIFICAR PRECIO. Datos sinteticos.
{
  const antesP = ok + fallas;
  w.print = () => {};
  // Fecha como la manda el servidor: el dia del DBF al mediodia de Argentina
  const hist = (numero, fecha, sinIva, desc = []) => ({ tipo: 'anterior', fuente: 'historial', numero, fecha: fecha + 'T12:00:00-03:00', sinIva, desc });
  const app = (numero, desc = []) => ({ tipo: 'anterior', fuente: 'app', numero, fecha: '2026-11-08T15:00:00Z', desc });
  const itm = (sku, cantidad, precio, origen, extra = {}) => ({ sku, nombre: 'Art ' + sku, cantidad, precio,
    importe: precio === null ? null : -precio * cantidad, origen, ...extra });
  // Como lo manda el servidor v40: el precio con el descuento aplicado y el del renglon aparte
  const v40 = (o, renglon, parcial = false) => ({ ...o, precioRenglon: renglon, descAplicado: o.desc.length > 0, descParcial: parcial });
  const o116 = { clave: '116', codigo: '116', texto: 'DEVUELVE', grupo: 'mercaderia', efecto: 'descuenta', importe: -1, verificar: false, items: [
    itm('EVO115TF', 2, 10327.53, v40(hist('PRa000000012345', '2026-11-05', 9177.58, [[7, 'contado']]), 11104.87)),
    itm('CAS1', 1, 53.46, v40(hist('FCa000000000500', '2026-09-10', 50, [[5, ''], [7, 'contado']]), 60.5)),
    itm('SKU1', 1, 181.5, v40(hist('PRb000000001033', '2026-10-01', 150), 181.5)),
    itm('SKU2', 1, 84.38, v40(app('APP-1', [[7, ''], [5, '']]), 95.5)),
    itm('SKU3', 1, 33, v40(app('APP-1'), 33))] };
  const o119 = { clave: '119', codigo: '119', texto: 'FALTANTE', grupo: 'mercaderia', efecto: 'descuenta', importe: null, verificar: true,
    items: [itm('NADA', 1, null, null)] };
  const o126 = { clave: '126', codigo: '126', texto: 'FACTURADO DISTINTO', grupo: 'mercaderia', efecto: 'ajuste', importe: 10327.53, verificar: true, items: [
    itm('EVO115TF', 1, 10327.53, v40(hist('PRa000000012345', '2026-11-05', 9177.58, [[7, 'contado']]), 11104.87), { lado: 'facturado' }),
    { ...itm('EVO115TF', 2, 10327.53, v40(hist('PRa000000012345', '2026-11-05', 9177.58, [[7, 'contado']]), 11104.87), { lado: 'correspondia' }), importe: 20655.06 }] };
  // Un servidor anterior: origen sin fuente ni aclaracion
  const oViejo = { clave: '116', codigo: '116', texto: 'DEVUELVE', grupo: 'mercaderia', efecto: 'descuenta', importe: -100, verificar: false,
    items: [itm('VIEJO', 1, 100, { tipo: 'anterior', numero: 'APP-3', fecha: '2026-11-01T15:00:00Z' })] };
  const P1 = ped('PA1', 'APP-21', 1, 1, { observaciones: [o116, o119, o126] });
  const P2 = ped('PA2', 'APP-22', 1, 1, { observaciones: [oViejo] });
  // Paginado: 60 articulos con aclaracion contra los mismos sin ella
  const muchos = conFuente => Array.from({ length: 60 }, (_, i) => itm('M' + i, 1, 10,
    conFuente ? hist('PRa000000000' + (100 + i), '2026-10-01', 8.26) : { tipo: 'anterior', numero: 'APP-3', fecha: '2026-11-01T15:00:00Z' }));
  const P3 = ped('PA3', 'APP-23', 1, 1, { observaciones: [{ ...oViejo, items: muchos(true) }] });
  const P4 = ped('PA4', 'APP-24', 1, 1, { observaciones: [{ ...oViejo, items: muchos(false) }] });
  // Un servidor v38: el precio del renglon y el descuento "no aplicado" (la app nueva lo muestra como antes)
  const P5 = ped('PA5', 'APP-25', 1, 1, { observaciones: [{ ...oViejo, importe: -11200.37, items: [
    itm('V38H', 1, 11104.87, hist('PRa000000012346', '2026-11-05', 9177.58, [[7, 'contado']])),
    itm('V38A', 1, 95.5, app('APP-2', [[7, ''], [5, '']]))] }] });
  // v40: descuento parcial en el comprobante y un pedido de la app con un solo descuento
  const P6 = ped('PA6', 'APP-26', 1, 1, { observaciones: [{ ...oViejo, importe: -159.03, verificar: true, items: [
    itm('PARC', 1, 112.53, v40(hist('PRa000000066666', '2026-11-02', 100, [[7, 'contado']]), 121, true)),
    itm('SKU4', 1, 46.5, v40(app('APP-3', [[7, '']]), 50))] }] });
  // v40 con los totales parciales (v39): un articulo con descuento y otro a verificar
  const P7 = ped('PA7', 'APP-27', 1, 1, { totalBruto: 100, totalNeto: 100, observaciones: [{ ...oViejo, importe: null, verificar: true, items: [
    itm('EVO115TF', 1, 10327.53, v40(hist('PRa000000012347', '2026-11-05', 9177.58, [[7, 'contado']]), 11104.87)),
    itm('NADA2', 1, null, null)] }] });

  Hojas.imprimir([P1, P2, P3, P4, P5, P6, P7]);
  await tick(60);
  const cont = document.getElementById('ih-hojas');
  const hojasDe = numero => [...cont.querySelectorAll('.ih-hoja, section, article')].filter(h => h.textContent.includes('N° ' + numero));
  const notas = [...cont.querySelectorAll('tr.ih-obs-nota-fact')].map(tr => tr.textContent.trim());
  const filaDe = (sku, n = 0) => [...cont.querySelectorAll('tr.ih-obs-item-fact')].filter(tr => tr.querySelector('.ih-tcod')?.textContent === sku)[n];
  const tipoDe = (sku, n) => filaDe(sku, n)?.lastElementChild.textContent.trim();
  ver('PA hojas armadas', !!cont && cont.querySelectorAll('tr.ih-obs-item-fact').length > 0, cont?.innerHTML.slice(0, 200));
  ver('PA1 historial: Tipo con el comprobante corto y el dia', tipoDe('EVO115TF') === 'PRa12345 05/11/26', tipoDe('EVO115TF'));
  ver('PA1 historial: P. unit. con el descuento aplicado y su importe', filaDe('EVO115TF')?.children[4].textContent === '$10.327,53' &&
    filaDe('EVO115TF')?.children[5].textContent === '−$20.655,06', filaDe('EVO115TF')?.textContent);
  ver('PA1 aclaracion en el orden de la cuenta: s/IVA -> c/IVA - 7 % = precio de la linea',
    notas.includes('Comprobante PRa000000012345 del 05/11/2026 · renglón $9.177,58 s/IVA → $11.104,87 c/IVA − 7 % del comprobante = $10.327,53'), JSON.stringify(notas));
  ver('PA1 aclaracion en cascada: - 5 % y - 7 % del comprobante',
    notas.includes('Comprobante FCa000000000500 del 10/09/2026 · renglón $50,00 s/IVA → $60,50 c/IVA − 5 % y − 7 % del comprobante = $53,46'), JSON.stringify(notas));
  ver('PA1 cascada: P. unit. 53,46', filaDe('CAS1')?.children[4].textContent === '$53,46');
  ver('PA1 comprobante sin descuento: s/IVA -> c/IVA',
    notas.includes('Comprobante PRb000000001033 del 01/10/2026 · renglón $150,00 s/IVA → $181,50 c/IVA'), JSON.stringify(notas));
  ver('PA1 de la app con descuento: Tipo con el pedido y aclaracion del descuento aplicado',
    tipoDe('SKU2') === 'APP-1 08/11/26' && notas.includes('Pedido APP-1 · precio de la línea $95,50 − 7 % y − 5 % sobre el total = $84,38') &&
    filaDe('SKU2')?.children[4].textContent === '$84,38', tipoDe('SKU2'));
  ver('PA1 ya no dice "(no aplicado)" con un servidor v40', !notas.some(t => t.includes('no aplicado') && !t.includes('12346') && !t.startsWith('Pedido APP-2')),
    JSON.stringify(notas));
  ver('PA1 de la app sin descuento: sin aclaracion', tipoDe('SKU3') === 'APP-1 08/11/26' &&
    filaDe('SKU3').nextElementSibling?.className !== 'ih-obs-nota-fact');
  ver('PA1 la aclaracion va justo debajo de su articulo', filaDe('EVO115TF').nextElementSibling?.textContent.includes('PRa000000012345'));
  ver('PA1 sin ninguna fuente: VERIFICAR PRECIO', tipoDe('NADA') === 'VERIFICAR PRECIO');
  const notasEvo = notas.filter(t => t.startsWith('Comprobante PRa000000012345')).length;
  ver('PA1 126: aclaracion solo en lo facturado (una en la 116 y una en la 126)', notasEvo === 2 &&
    tipoDe('EVO115TF', 1) === 'PRa12345 05/11/26' && tipoDe('EVO115TF', 2) === 'PRa12345 05/11/26' &&
    filaDe('EVO115TF', 2).nextElementSibling?.textContent.startsWith('Lo que correspondía'), notasEvo);
  ver('PA2 servidor anterior (sin fuente): como antes, sin aclaracion', tipoDe('VIEJO') === 'APP-3 01/11/26' &&
    filaDe('VIEJO').nextElementSibling?.className !== 'ih-obs-nota-fact');
  ver('PA5 servidor v38: el renglon y "(no aplicado)", como antes',
    notas.includes('Comprobante PRa000000012346 del 05/11/2026 · s/IVA $9.177,58 · con −7 % pago contado (no aplicado)') &&
    notas.includes('Pedido APP-2 con −7 % y −5 % sobre el total (no aplicado)') && filaDe('V38H')?.children[4].textContent === '$11.104,87', JSON.stringify(notas));
  ver('PA6 descuento parcial: la cuenta y "descuento parcial: verificar" al final',
    notas.includes('Comprobante PRa000000066666 del 02/11/2026 · renglón $100,00 s/IVA → $121,00 c/IVA − 7 % del comprobante = $112,53 · descuento parcial: verificar'),
    JSON.stringify(notas));
  ver('PA6 de la app con un descuento',
    notas.includes('Pedido APP-3 · precio de la línea $50,00 − 7 % sobre el total = $46,50'), JSON.stringify(notas));
  // Las notas del servidor v40: ninguna con el texto anterior, y el "= $Z" igual al P. unit. de su fila
  const notasV40 = notas.filter(t => !t.includes('no aplicado') && (t.startsWith('Comprobante') || t.startsWith('Pedido')));
  ver('PA las notas v40 ya no dicen "(renglón" ni "aplicado", y llevan la flecha', notasV40.length >= 6 &&
    notasV40.every(t => !t.includes('(renglón') && !t.includes('aplicad')) && notasV40.filter(t => t.startsWith('Comprobante')).every(t => t.includes(' → ')),
    JSON.stringify(notasV40));
  const igualPUnit = [...cont.querySelectorAll('tr.ih-obs-nota-fact')].filter(tr => tr.textContent.includes(' = $')).every(tr => {
    let fila = tr.previousElementSibling;
    while (fila && !fila.classList.contains('ih-obs-item-fact')) fila = fila.previousElementSibling;
    return fila && tr.textContent.trim().split(' = ')[1].split(' ·')[0] === fila.children[4].textContent;
  });
  ver('PA el "= $Z" de cada nota es el P. unit. de su fila', igualPUnit);
  const t7 = hojasDe('APP-27').map(h => h.querySelector('.ih-totales')).find(Boolean)?.textContent.replace(/\s+/g, ' ') || '';
  ver('PA7 totales parciales: lo confirmado ya con el descuento y el pendiente aparte', t7.includes('−$10.327,53') &&
    t7.includes('+ 1 artículo a verificar') && t7.includes('NETO PARCIAL'), t7);
  ver('PA la hoja de preparacion no lleva aclaraciones', ![...cont.querySelectorAll('.ih-obs-caja')].some(x => x.textContent.includes('Comprobante')));
  const cabFact = numero => [...cont.querySelectorAll('.ih-cab-fact, .ih-cab-cont')].filter(h => h.textContent.includes('Facturación') && h.textContent.includes('N° ' + numero)).length;
  ver('PA paginado: las aclaraciones ocupan lugar (mas hojas con aclaracion que sin)', cabFact('APP-23') > cabFact('APP-24') && cabFact('APP-24') >= 1,
    `${cabFact('APP-23')} vs ${cabFact('APP-24')}`);
  console.log(`Casos de precio anterior en la hoja: ${ok + fallas - antesP}`);
}

// =====================================================================
// CANTIDAD FACTURADA Y EXCESO (servidor v50): la cantidad al lado del
// comprobante, y VERIFICAR CANTIDAD cuando se devuelve mas. Datos sinteticos.
{
  const antesDA = ok + fallas;
  w.print = () => {};
  const espera = ms => new Promise(r => setTimeout(r, ms));
  for (let k = 0; k < 60 && !$('#ih-aviso')?.hidden; k++) {
    const bs = $$('#ih-aviso button');
    if (bs.length) bs[bs.length - 1].click();
    await espera(50); await tick(10);
  }
  const hist = (numero, fecha, sinIva, desc, renglon, extra = {}) => ({ tipo: 'anterior', fuente: 'historial', numero,
    fecha: fecha + 'T12:00:00-03:00', sinIva, desc, precioRenglon: renglon, descAplicado: desc.length > 0, descParcial: false, ...extra });
  const app = (numero, desc, renglon, extra = {}) => ({ tipo: 'anterior', fuente: 'app', numero, fecha: '2026-11-08T15:00:00Z', desc,
    precioRenglon: renglon, descAplicado: desc.length > 0, descParcial: false, ...extra });
  const itm = (sku, cantidad, precio, origen, extra = {}) => ({ sku, nombre: 'Art ' + sku, cantidad, precio,
    importe: precio === null ? null : -precio * cantidad, origen, ...extra });
  const items = [
    itm('DAH', 2, 10327.53, hist('PRa000000012345', '2026-11-05', 9177.58, [[7, 'contado']], 11104.87, { cantidadFacturada: 2 })),
    itm('DAP', 1, 95.5, app('APP-1', [], 95.5, { cantidadPedido: 3 })),
    itm('DAPD', 1, 84.38, app('APP-2', [[7, ''], [5, '']], 95.5, { cantidadPedido: 4 })),
    itm('DAX', 21, null, hist('PRa000000073072', '2026-11-24', 26886.71, [], 32533.12, { cantidadFacturada: 1 }),
      { excede: { cantidad: 21, disponible: 1 } }),
    itm('DAXA', 5, null, app('APP-9', [], 50, { cantidadPedido: 2 }), { excede: { cantidad: 5, disponible: 2 } }),
    itm('DANADA', 1, null, null)];
  const obs = { clave: '116', codigo: '116', texto: 'DEVUELVE', grupo: 'mercaderia', efecto: 'descuenta', importe: null, verificar: true, items };
  Hojas.imprimir([ped('DA1', 'APP-51', 1, 1, { totalBruto: 100000, totalNeto: 100000, observaciones: [obs] })], { reimpresion: true });
  await tick(80);
  const cont = document.getElementById('ih-hojas');
  const notas = [...cont.querySelectorAll('tr.ih-obs-nota-fact')].map(tr => tr.textContent.trim());
  const filaDe = sku => [...cont.querySelectorAll('tr.ih-obs-item-fact')].find(tr => tr.querySelector('.ih-tcod')?.textContent === sku);
  const tipoDe = sku => filaDe(sku)?.lastElementChild.textContent.trim();
  const notaDe = sku => { const n = filaDe(sku)?.nextElementSibling; return n?.className === 'ih-obs-nota-fact' ? n.textContent.trim() : ''; };
  ver('DA hoja armada', !!filaDe('DAH'), cont?.innerHTML.slice(0, 200));
  ver('DA1 historial: la cantidad facturada al lado del comprobante, el resto de la nota igual', notaDe('DAH') ===
    'Comprobante PRa000000012345 del 05/11/2026 (facturado: 2 u.) · renglón $9.177,58 s/IVA → $11.104,87 c/IVA − 7 % del comprobante = $10.327,53', notaDe('DAH'));
  ver('DA1 historial: Tipo y P. unit. como antes', tipoDe('DAH') === 'PRa12345 05/11/26' && filaDe('DAH')?.children[4].textContent === '$10.327,53', tipoDe('DAH'));
  ver('DA2 de la app sin descuento: una nota con la cantidad del pedido', notaDe('DAP') === 'Pedido APP-1 (pedido: 3 u.)', notaDe('DAP'));
  ver('DA2 de la app con descuento: la cantidad y la cuenta', notaDe('DAPD') ===
    'Pedido APP-2 (pedido: 4 u.) · precio de la línea $95,50 − 7 % y − 5 % sobre el total = $84,38', notaDe('DAPD'));
  ver('DA3 21 contra 1 facturada: VERIFICAR CANTIDAD, sin P. unit. ni importe', tipoDe('DAX') === 'VERIFICAR CANTIDAD' &&
    filaDe('DAX')?.children[4].textContent === '' && filaDe('DAX')?.children[5].textContent === '' && filaDe('DAX')?.children[2].textContent === '21',
    filaDe('DAX')?.textContent);
  ver('DA3 la nota: comprobante, lo facturado y lo que se devuelve, sin "= $"', notaDe('DAX') ===
    'Comprobante PRa000000073072 del 24/11/2026 (facturado: 1 u.) · se devuelven 21 u.: más de lo facturado, verificar', notaDe('DAX'));
  ver('DA4 de la app, 5 contra 2: VERIFICAR CANTIDAD y su nota', tipoDe('DAXA') === 'VERIFICAR CANTIDAD' && notaDe('DAXA') ===
    'Pedido APP-9 (pedido: 2 u.) · se devuelven 5 u.: más de lo que llevó ese pedido, verificar', notaDe('DAXA'));
  ver('DA5 sin compra: VERIFICAR PRECIO como hoy, sin nota y sin "CANTIDAD"', tipoDe('DANADA') === 'VERIFICAR PRECIO' && notaDe('DANADA') === '');
  const tit = [...cont.querySelectorAll('tr.ih-obs-tit-fact')].find(tr => tr.firstElementChild.textContent.startsWith('116 '));
  ver('DA6 titulo: lo confirmado y "+ 3 A VERIFICAR" (2 de mas y 1 sin compra)', tit?.children[2].textContent.trim() === '+ 3 A VERIFICAR',
    tit?.textContent);
  const caja = [...cont.querySelectorAll('.ih-totales')].map(x => x.textContent.replace(/\s+/g, ' ')).find(t => t.includes('NETO')) || '';
  ver('DA6 NETO PARCIAL con 3 articulos a verificar', caja.includes('NETO PARCIAL') && caja.includes('falta verificar 3 artículos'), caja);
  console.log(`Casos de cantidad facturada: ${ok + fallas - antesDA}`);
}

// =====================================================================
// TOTALES DE OBSERVACIONES CON ARTICULOS A VERIFICAR (v39): lo confirmado por
// grupo, la aclaracion de los pendientes, el neto parcial y el parcial en el
// titulo de cada observacion. Datos sinteticos.
{
  const antesT = ok + fallas;
  w.print = () => {};
  // La impresion anterior termina de armarse y pregunta si salio: se espera
  // (hasta 3 s) y se cierra con la ultima opcion ("No se imprimió nada")
  const espera = ms => new Promise(r => setTimeout(r, ms));
  const cerrarAvisos = async () => {
    for (let k = 0; k < 60 && !$('#ih-aviso')?.hidden; k++) {
      const bs = $$('#ih-aviso button');
      if (bs.length) bs[bs.length - 1].click();
      await espera(50); await tick(10);
    }
  };
  const it = (sku, importe, extra = {}) => ({ sku, nombre: 'Art ' + sku, cantidad: 1, precio: importe === null ? null : Math.abs(importe),
    importe, origen: importe === null ? null : { tipo: 'lista' }, ...extra });
  // importe de la observacion como lo arma el servidor: null si falta algun precio
  const obsDe = (clave, efecto, items, extra = {}) => ({ clave, codigo: clave, texto: 'OBS ' + clave, grupo: 'mercaderia', efecto,
    importe: items.some(x => x.importe === null) ? null : Math.round(items.reduce((a, x) => a + x.importe, 0) * 100) / 100,
    verificar: efecto === 'ajuste' || items.some(x => x.importe === null), items, ...extra });
  const conObs = (id, numero, observaciones, extra = {}) => ped(id, numero, 1, 1, { totalBruto: 100, totalNeto: 100, observaciones, ...extra });
  const soloObs = (id, numero, observaciones) => ped(id, numero, 0, 0, { totalBruto: 0, totalNeto: 0, observaciones });

  // Primera tanda (se imprime de a 10)
  const casos = [
    // Todo confirmado en los tres grupos (la 126 con VERIFICAR PRECIOS en su titulo)
    conObs('T1', 'APP-31', [obsDe('116', 'descuenta', [it('A', -200)]), obsDe('117', 'suma', [it('B', 50)]),
      obsDe('126', 'ajuste', [it('C', -70, { lado: 'facturado' }), it('D', 100, { lado: 'correspondia' })])]),
    // El ejemplo real: una 116 con un articulo del historial y otro a verificar
    conObs('T2', 'APP-32', [obsDe('116', 'descuenta', [it('EVO115TF', -11104.87), it('NADA', null)])]),
    // Devoluciones todo a verificar
    conObs('T3', 'APP-33', [obsDe('116', 'descuenta', [it('N1', null), it('N2', null)])]),
    // Sumas parte a verificar
    conObs('T4', 'APP-34', [obsDe('117', 'suma', [it('B', 50), it('N3', null)])]),
    // Ajustes parte a verificar (lo facturado sin precio; lo que correspondia, a lista)
    conObs('T5', 'APP-35', [obsDe('126', 'ajuste', [it('N4', null, { lado: 'facturado' }), it('E', 300, { lado: 'correspondia' })])]),
    // Ajustes todo a verificar
    conObs('T6', 'APP-36', [obsDe('126', 'ajuste', [it('N5', null, { lado: 'facturado' }), it('N5', null, { lado: 'correspondia' })])]),
    // Varios grupos a la vez
    conObs('T7', 'APP-37', [obsDe('116', 'descuenta', [it('A', -100), it('N6', null)]), obsDe('117', 'suma', [it('B', 50), it('N7', null)]),
      obsDe('126', 'ajuste', [it('C', -70, { lado: 'facturado' }), it('D', 100, { lado: 'correspondia' })])]),
    // Solo observaciones: parte a verificar y todo a verificar
    soloObs('T8', 'APP-38', [obsDe('116', 'descuenta', [it('A', -100), it('N8', null)])]),
    soloObs('T9', 'APP-39', [obsDe('116', 'descuenta', [it('N9', null)])]),
    // Bonificado (precio 0): a verificar en su titulo, pero no es un articulo sin precio
    conObs('T10', 'APP-40', [obsDe('119', 'descuenta', [it('BON', 0)], { verificar: true })])
  ];
  // Segunda tanda
  const casos2 = [
    // Sin observaciones: -7% y ademas -5%, con una linea en promocion
    ped('T11', 'APP-41', 2, 2, { totalBruto: 1000, totalNeto: 883.5, descTotalPct: 7, descTotalExtraPct: 5,
      lineas: [{ orden: 1, sku: 'S1', nombre: 'Art', cantidad: 1, subtotal: 900 }, { orden: 2, sku: 'S2', nombre: 'Art', cantidad: 1, subtotal: 100, mecanismo: 'promocion' }] }),
    // De prueba, con articulos a verificar
    conObs('T12', 'PRU-5', [obsDe('116', 'descuenta', [it('A', -100), it('N10', null)])], { prueba: true }),
    // Paginado: 60 lineas, con articulos a verificar y sin
    ped('T13', 'APP-43', 60, 60, { totalBruto: 600, totalNeto: 600, observaciones: [obsDe('116', 'descuenta', [it('A', -100), it('N11', null)])] }),
    ped('T14', 'APP-44', 60, 60, { totalBruto: 600, totalNeto: 600, observaciones: [obsDe('116', 'descuenta', [it('A', -100), it('Z', -5)])] })
  ];

  let cont = null;
  const hojas = numero => [...cont.querySelectorAll('section.ih-hoja')].filter(s => s.textContent.includes('N° ' + numero));
  const caja = numero => hojas(numero).map(s => s.querySelector('.ih-totales')).find(Boolean);
  const renglon = (numero, rotulo) => [...(caja(numero)?.children || [])].find(d => d.querySelector('span')?.textContent.startsWith(rotulo));
  const imp = (numero, rotulo) => renglon(numero, rotulo)?.querySelector('b')?.textContent.trim();
  const acl = (numero, rotulo) => renglon(numero, rotulo)?.querySelector('small')?.textContent.trim() || '';
  // Rotulo e importe del neto, separados por " | "
  const neto = numero => {
    const n = caja(numero)?.querySelector('.ih-neto');
    return n ? n.querySelector('span').textContent.replace(/\s+/g, ' ').trim() + ' | ' + n.querySelector('b').textContent.trim() : '';
  };
  const titulo = (numero, clave) => [...cont.querySelectorAll('tr.ih-obs-tit-fact')].filter(tr => hojas(numero).some(s => s.contains(tr)))
    .find(tr => tr.firstElementChild.textContent.startsWith(clave + ' '));
  const titImp = (numero, clave) => titulo(numero, clave)?.children[1].textContent.trim();
  const titAlerta = (numero, clave) => titulo(numero, clave)?.children[2].textContent.trim();

  await cerrarAvisos();
  Hojas.imprimir(casos, { reimpresion: true });
  await tick(80);
  cont = document.getElementById('ih-hojas');
  ver('T hojas armadas', !!caja('APP-31'), cont?.innerHTML.slice(0, 200));
  // T1: todo confirmado, como hoy
  ver('T1 todo confirmado: los tres grupos con su importe, sin aclaracion', imp('APP-31', 'Devoluciones') === '−$200,00' &&
    imp('APP-31', 'Sumas') === '$50,00' && imp('APP-31', 'Ajustes') === '$30,00' && !caja('APP-31').textContent.includes('verificar'),
    caja('APP-31')?.textContent);
  ver('T1 NETO CON OBSERVACIONES con el total (100 - 200 + 50 + 30)', neto('APP-31') === 'NETO CON OBSERVACIONES | −$20,00', neto('APP-31'));
  ver('T1 titulos: importe de cada uno; la 126 sigue con VERIFICAR PRECIOS', titImp('APP-31', '116') === '−$200,00' && titAlerta('APP-31', '116') === '' &&
    titImp('APP-31', '126') === '$30,00' && titAlerta('APP-31', '126') === 'VERIFICAR PRECIOS');
  // T2: el ejemplo real
  ver('T2 Devoluciones: lo confirmado y "+ 1 artículo a verificar"', imp('APP-32', 'Devoluciones') === '−$11.104,87' &&
    acl('APP-32', 'Devoluciones') === '· + 1 artículo a verificar', `${imp('APP-32', 'Devoluciones')} | ${acl('APP-32', 'Devoluciones')}`);
  ver('T2 Sumas y Ajustes sin aclaracion', imp('APP-32', 'Sumas') === '—' && acl('APP-32', 'Sumas') === '' && acl('APP-32', 'Ajustes') === '');
  ver('T2 NETO PARCIAL (falta verificar 1 artículo) = 100 - 11.104,87', neto('APP-32') === 'NETO PARCIAL (falta verificar 1 artículo) | −$11.004,87', neto('APP-32'));
  ver('T2 ya no dice A VERIFICAR ni NETO CON OBSERVACIONES', !caja('APP-32').textContent.includes('A VERIFICAR') && !caja('APP-32').textContent.includes('NETO CON'));
  ver('T2 titulo de la 116: el parcial y "+ 1 A VERIFICAR"', titImp('APP-32', '116') === '−$11.104,87' && titAlerta('APP-32', '116') === '+ 1 A VERIFICAR',
    `${titImp('APP-32', '116')} | ${titAlerta('APP-32', '116')}`);
  ver('T2 la linea sin precio sigue con VERIFICAR PRECIO', hojas('APP-32').some(s => [...s.querySelectorAll('tr.ih-obs-item-fact')]
    .some(tr => tr.textContent.includes('NADA') && tr.lastElementChild.textContent.trim() === 'VERIFICAR PRECIO')));
  // T3: todo a verificar en un grupo
  ver('T3 Devoluciones todo a verificar: "—" y "+ 2 artículos a verificar"', imp('APP-33', 'Devoluciones') === '—' &&
    acl('APP-33', 'Devoluciones') === '· + 2 artículos a verificar');
  ver('T3 NETO PARCIAL con lo confirmado (los articulos: $100,00)', neto('APP-33') === 'NETO PARCIAL (falta verificar 2 artículos) | $100,00', neto('APP-33'));
  ver('T3 titulo sin nada confirmado: vacio y VERIFICAR PRECIOS', titImp('APP-33', '116') === '' && titAlerta('APP-33', '116') === 'VERIFICAR PRECIOS');
  // T4, T5, T6: sumas y ajustes
  ver('T4 Sumas parte a verificar', imp('APP-34', 'Sumas') === '$50,00' && acl('APP-34', 'Sumas') === '· + 1 artículo a verificar' &&
    titImp('APP-34', '117') === '$50,00' && titAlerta('APP-34', '117') === '+ 1 A VERIFICAR');
  ver('T5 Ajustes parte a verificar', imp('APP-35', 'Ajustes') === '$300,00' && acl('APP-35', 'Ajustes') === '· + 1 artículo a verificar' &&
    titImp('APP-35', '126') === '$300,00' && titAlerta('APP-35', '126') === '+ 1 A VERIFICAR');
  ver('T6 Ajustes todo a verificar', imp('APP-36', 'Ajustes') === '—' && acl('APP-36', 'Ajustes') === '· + 2 artículos a verificar' &&
    titAlerta('APP-36', '126') === 'VERIFICAR PRECIOS');
  // T7: varios grupos
  ver('T7 varios grupos: cada uno con lo suyo', imp('APP-37', 'Devoluciones') === '−$100,00' && acl('APP-37', 'Devoluciones').includes('1 artículo') &&
    imp('APP-37', 'Sumas') === '$50,00' && acl('APP-37', 'Sumas').includes('1 artículo') && imp('APP-37', 'Ajustes') === '$30,00' && acl('APP-37', 'Ajustes') === '');
  ver('T7 NETO PARCIAL: 100 - 100 + 50 + 30, falta verificar 2', neto('APP-37') === 'NETO PARCIAL (falta verificar 2 artículos) | $80,00', neto('APP-37'));
  // T8, T9: solo observaciones
  ver('T8 solo observaciones, parte a verificar: el recuadro y el neto parcial', caja('APP-38')?.textContent.includes('PEDIDO SOLO DE OBSERVACIONES') &&
    imp('APP-38', 'Devoluciones') === '−$100,00' && neto('APP-38') === 'NETO PARCIAL (falta verificar 1 artículo) | −$100,00', neto('APP-38'));
  ver('T9 solo observaciones, todo a verificar: A VERIFICAR con la aclaracion', imp('APP-39', 'Devoluciones') === '—' &&
    neto('APP-39') === 'NETO PARCIAL (falta verificar 1 artículo) | A VERIFICAR', neto('APP-39'));
  // T10: bonificado
  ver('T10 bonificado: no es un articulo a verificar (NETO CON OBSERVACIONES)', neto('APP-40').startsWith('NETO CON OBSERVACIONES') &&
    !caja('APP-40').textContent.includes('a verificar') && titAlerta('APP-40', '119') === 'VERIFICAR PRECIOS');
  // Reimpresion y hoja unica
  ver('T12 reimpresion: el renglon de reimpresion sigue en la preparacion', hojas('APP-32')[0]?.textContent.toLowerCase().includes('reimpres'));
  ver('T13 hoja unica: se decide igual con y sin pendientes', hojas('APP-32').length === hojas('APP-31').length);

  await cerrarAvisos();
  Hojas.imprimir(casos2, { reimpresion: true });
  await tick(80);
  cont = document.getElementById('ih-hojas');
  // T11: sin observaciones, como hoy
  const t11 = caja('APP-41')?.textContent.replace(/\s+/g, ' ');
  ver('T11 sin observaciones: bruto, promocion, descuento en cascada y TOTAL NETO', t11?.includes('Total bruto$1.000,00') &&
    t11.includes('Líneas en promoción$100,00') && t11.includes('Descuento sobre el total (7 % y además 5 %, no alcanza a las promociones)−$116,50') &&
    t11.includes('TOTAL NETO$883,50') && !t11.includes('observaciones') && !t11.includes('verificar'), t11);
  // T12: prueba
  ver('T12 de prueba: marca de agua y el mismo neto parcial', hojas('PRU-5').length > 0 && hojas('PRU-5').every(s => s.querySelector('.ih-marca-prueba')) &&
    neto('PRU-5') === 'NETO PARCIAL (falta verificar 1 artículo) | $0,00', neto('PRU-5'));
  // T13, T14: el paginado no cambia con los articulos a verificar
  const nFact = numero => [...cont.querySelectorAll('.ih-cab-fact, .ih-cab-cont')].filter(h => h.textContent.includes('Facturación') && h.textContent.includes('N° ' + numero)).length;
  ver('T13 paginado: las mismas hojas de facturacion con y sin articulos a verificar', nFact('APP-43') === nFact('APP-44') && nFact('APP-43') >= 1,
    `${nFact('APP-43')} vs ${nFact('APP-44')}`);
  console.log(`Casos de totales de observaciones: ${ok + fallas - antesT}`);
}

// =====================================================================
// DETALLE DE PROMOCIONES (v41-promo-tramos): el bloque al final de la
// facturacion, la columna Aplicacion, el orden (el de la tabla, no por N°),
// Tipo "Promo -5%" y los pedidos anteriores. Datos sinteticos.
{
  const antesD = ok + fallas;
  const espera = ms => new Promise(r => setTimeout(r, ms));
  const cerrarAvisos = async () => {
    for (let k = 0; k < 60 && !$('#ih-aviso')?.hidden; k++) {
      const bs = $$('#ih-aviso button');
      if (bs.length) bs[bs.length - 1].click();
      await espera(50); await tick(10);
    }
  };
  const lp = (orden, sku, cantidad, precioUnitario, descLinea, precioPromo, promoDesde) => ({ orden, sku, nombre: 'Art ' + sku, cantidad,
    mecanismo: 'promocion', listaCliente: 'D', listaAplicada: 'D', precioUnitario, subtotal: Math.round(precioUnitario * cantidad * 100) / 100,
    descLinea, precioPromo, promoDesde });
  const normal = (orden, sku) => ({ orden, sku, nombre: 'Art ' + sku, cantidad: 1, mecanismo: 'lista_cliente', listaCliente: 'D',
    listaAplicada: 'D', precioUnitario: 100, subtotal: 100, descLinea: 0 });
  // En el pedido, el orden 1..6 no es el de la tabla (piso, prefijo y codigo)
  const conPromo = [
    lp(1, 'SF08003', 30, 14372.01, 0, 14372.01, null),     // sin tramo
    lp(2, 'ROD125', 6, 14968.11, 5, 15755.9, 5),            // por cantidad (5+)
    lp(3, 'EA5305AZ', 3, 28025.86, 5, 29500.9, 5),          // otorgado (tramo 5+)
    lp(4, 'SF08000', 20, 7186, 0, 7186, 30),                // otorgado (min. 30)
    lp(5, 'ROD127', 3, 15755.9, 0, 15755.9, 1),             // por cantidad (min. 1): con tramos, por debajo del primero
    normal(6, 'ZZ1')
  ];
  const sumaDe = ls => Math.round(ls.reduce((a, l) => a + l.subtotal, 0) * 100) / 100;
  const casos = [
    ped('D1', 'APP-51', 6, 6, { totalBruto: sumaDe(conPromo), totalNeto: sumaDe(conPromo), lineas: conPromo }),
    // Pedido anterior a los tramos: promocion sin precio_promo ni promo_desde
    ped('D2', 'APP-52', 2, 2, { totalBruto: 200, totalNeto: 200, lineas: [
      { ...normal(1, 'VIEJA'), mecanismo: 'promocion', descLinea: 0 }, normal(2, 'ZZ2')] }),
    // Sin promociones
    ped('D3', 'APP-53', 1, 1, { totalBruto: 100, totalNeto: 100, lineas: [normal(1, 'ZZ3')] }),
    // App vieja en cache: una linea en promocion sin precio_promo, junto a una nueva
    ped('D4', 'APP-54', 2, 2, { totalBruto: 300, totalNeto: 300, lineas: [
      lp(1, 'ROD125', 6, 14968.11, 5, 15755.9, 5), { ...normal(2, 'VIEJA'), mecanismo: 'promocion', descLinea: 0 }] }),
    // Paginado: 70 lineas normales y 3 en promocion; el mismo pedido sin los datos de promocion
    ped('D5', 'APP-55', 73, 73, { totalBruto: 7300, totalNeto: 7300, lineas: [
      ...Array.from({ length: 70 }, (_, i) => normal(i + 1, 'N' + String(i + 1).padStart(3, '0'))),
      lp(71, 'ROD125', 6, 14968.11, 5, 15755.9, 5), lp(72, 'EA5305AZ', 3, 28025.86, 5, 29500.9, 5), lp(73, 'SF08000', 20, 7186, 0, 7186, 30)] }),
    ped('D6', 'APP-56', 73, 73, { totalBruto: 7300, totalNeto: 7300, lineas: [
      ...Array.from({ length: 70 }, (_, i) => normal(i + 1, 'N' + String(i + 1).padStart(3, '0'))),
      ...[71, 72, 73].map(n => ({ ...normal(n, 'P' + n), mecanismo: 'promocion', descLinea: 0 }))] })
  ];

  await cerrarAvisos();
  Hojas.imprimir(casos, {});
  await tick(80);
  const cont = document.getElementById('ih-hojas');
  const hojasN = numero => [...cont.querySelectorAll('section.ih-hoja')].filter(s => s.textContent.includes('N° ' + numero));
  const filasDe = (numero, sel) => hojasN(numero).flatMap(s => [...s.querySelectorAll(sel)]);
  const items = numero => filasDe(numero, 'tr.ih-promo-item-fact').map(tr => [...tr.children].map(td => td.textContent.trim()));
  const det = items('APP-51');
  const deSku = sku => det.find(c => c[1] === sku) || [];

  ver('D1 el bloque: titulo y encabezado', filasDe('APP-51', 'tr.ih-promo-cab-fact').length === 1 &&
    filasDe('APP-51', 'tr.ih-promo-cab-fact')[0].textContent.includes('DETALLE DE PROMOCIONES') &&
    filasDe('APP-51', 'tr.ih-promo-enc-fact')[0]?.textContent.replace(/\s+/g, ' ').includes('P. especial · Desc.'));
  ver('D1 un renglon por linea en promocion (no la normal)', det.length === 5 && !deSku('ZZ1').length, JSON.stringify(det));
  ver('D1 por cantidad: ROD125 x6, P. especial y -5 %, P. unit. y Aplicacion', JSON.stringify(deSku('ROD125')) ===
    JSON.stringify(['2', 'ROD125', '6', 'P. especial $15.755,90 · −5 %', '$14.968,11', '$89.808,66', 'por cantidad (5+)']), JSON.stringify(deSku('ROD125')));
  ver('D1 otorgado un tramo: EA5305AZ x3', deSku('EA5305AZ')[6] === 'otorgado (tramo 5+)' && deSku('EA5305AZ')[3] === 'P. especial $29.500,90 · −5 %',
    JSON.stringify(deSku('EA5305AZ')));
  ver('D1 otorgado el precio especial por debajo del minimo: SF08000 x20', deSku('SF08000')[6] === 'otorgado (mín. 30)' &&
    deSku('SF08000')[3] === 'P. especial $7.186,00 · —', JSON.stringify(deSku('SF08000')));
  ver('D1 promocion sin tramos: SF08003', deSku('SF08003')[6] === 'sin tramo', JSON.stringify(deSku('SF08003')));
  ver('D1 con tramos, por debajo del primero: por cantidad (mín. 1)', deSku('ROD127')[6] === 'por cantidad (mín. 1)', JSON.stringify(deSku('ROD127')));
  // El orden del bloque es el de la tabla de articulos de arriba, NO por N°
  const ordenTabla = filasDe('APP-51', '.ih-tabla tbody tr').filter(tr => !tr.className && tr.querySelector('.ih-tcod'))
    .map(tr => tr.querySelector('.ih-tcod').textContent.trim()).filter(s => s !== 'ZZ1');
  ver('D1 orden del bloque = orden de la tabla de arriba (piso, prefijo y codigo)', JSON.stringify(det.map(c => c[1])) === JSON.stringify(ordenTabla),
    `${det.map(c => c[1])} | ${ordenTabla}`);
  ver('D1 el N° no va ordenado (va salteado, como en la tabla)', JSON.stringify(det.map(c => Number(c[0]))) !==
    JSON.stringify(det.map(c => Number(c[0])).sort((a, b) => a - b)), det.map(c => c[0]).join());
  ver('D1 el bloque va despues de los articulos', (() => {
    const tr = filasDe('APP-51', 'tr');
    const iCab = tr.findIndex(x => x.classList.contains('ih-promo-cab-fact'));
    return iCab > 0 && tr.slice(iCab).every(x => !x.querySelector('.ih-tipo'));
  })());
  // Tipo en la tabla de articulos
  const tipoDeSku = (numero, sku) => filasDe(numero, '.ih-tabla tbody tr').find(tr => !tr.className && tr.querySelector('.ih-tcod')?.textContent.trim() === sku)
    ?.lastElementChild.textContent.trim();
  ver('D1 Tipo: "Promo -5%" con tramo y "Promo" sin tramo', tipoDeSku('APP-51', 'ROD125') === 'Promo -5%' && tipoDeSku('APP-51', 'SF08000') === 'Promo',
    `${tipoDeSku('APP-51', 'ROD125')} | ${tipoDeSku('APP-51', 'SF08000')}`);
  ver('D2 pedido anterior a los tramos: sin bloque y Tipo "Promo"', !filasDe('APP-52', 'tr.ih-promo-cab-fact').length &&
    tipoDeSku('APP-52', 'VIEJA') === 'Promo');
  ver('D3 sin promociones: sin bloque', !filasDe('APP-53', 'tr.ih-promo-cab-fact').length);
  ver('D4 linea en promocion sin precio_promo en un pedido nuevo: "—" y "sin datos"',
    JSON.stringify(items('APP-54').find(c => c[1] === 'VIEJA')?.slice(3)) === JSON.stringify(['—', '$100,00', '$100,00', 'sin datos']),
    JSON.stringify(items('APP-54')));
  ver('D4 la otra linea sigue con su detalle', items('APP-54').find(c => c[1] === 'ROD125')?.[6] === 'por cantidad (5+)');
  // Paginado: el titulo nunca queda solo al pie, el bloque entra entero y cuenta en las hojas
  const secD5 = hojasN('APP-55');
  const conTitulo = secD5.find(s => s.querySelector('tr.ih-promo-cab-fact'));
  ver('D5 el titulo del bloque baja con su primer renglon', !!conTitulo && !!conTitulo.querySelector('tr.ih-promo-item-fact'));
  const tablaD5 = filasDe('APP-55', '.ih-tabla tbody tr').filter(tr => !tr.className && tr.querySelector('.ih-tcod'))
    .map(tr => tr.querySelector('.ih-tcod').textContent.trim()).filter(s => ['ROD125', 'EA5305AZ', 'SF08000'].includes(s));
  ver('D5 los 3 renglones del bloque, en el orden de la tabla (aunque el bloque cambie de hoja)', items('APP-55').length === 3 &&
    JSON.stringify(items('APP-55').map(c => c[1])) === JSON.stringify(tablaD5), `${items('APP-55').map(c => c[1])} | ${tablaD5}`);
  const nFact = numero => hojasN(numero).filter(s => s.textContent.includes('Facturación')).length;
  ver('D5 el bloque ocupa lugar en el paginado (no menos hojas que sin el)', nFact('APP-55') >= nFact('APP-56') && nFact('APP-56') >= 1,
    `${nFact('APP-55')} vs ${nFact('APP-56')}`);
  ver('D6 mismo pedido sin datos de promocion: sin bloque', !filasDe('APP-56', 'tr.ih-promo-cab-fact').length);
  console.log(`Casos de detalle de promociones: ${ok + fallas - antesD}`);
}

// =====================================================================
// ENTREGA ESPECIAL (v42): el detalle de la observacion ("jueves 20/11 · RF")
// va en su propio renglon debajo del titulo, en las dos hojas, y el
// paginado nunca separa el titulo de su detalle. Datos sinteticos
{
  const antesE = ok + fallas;
  const espera = ms => new Promise(r => setTimeout(r, ms));
  const cerrarAvisos = async () => {
    for (let k = 0; k < 60 && !$('#ih-aviso')?.hidden; k++) {
      const bs = $$('#ih-aviso button');
      if (bs.length) bs[bs.length - 1].click();
      await espera(50); await tick(10);
    }
  };
  // TEXTO_REAL: el mas largo de la hoja observaciones hoy (33 caracteres).
  // TEXTO_LARGO: caso exigente (95), por si algun dia se carga uno asi
  const TEXTO_REAL = 'DEVOLUCION DE MERCAD. A/DESCONTAR';
  const TEXTO_LARGO = 'MERCADERIA ENTREGADA EN OTRA SUCURSAL POR PEDIDO DEL CLIENTE CON DIFERENCIA DE PRECIO A REVISAR';
  const DET = 'miércoles 20/11 · RF';
  const ent = (texto = 'ENTREGA ESPECIAL') => ({ clave: '170', codigo: '170', texto, grupo: 'condiciones', efecto: 'entrega',
    detalle: DET, importe: null, verificar: false, items: [] });
  const o116 = n => ({ clave: '116', codigo: '116', texto: 'DEVUELVE', grupo: 'mercaderia', efecto: 'descuenta', importe: null, verificar: true,
    detalle: '', items: Array.from({ length: n }, (_, i) => ({ sku: 'D' + i, nombre: 'Art D' + i, cantidad: 1, precio: null, importe: null, origen: null })) });
  const paga = { clave: 'PAGA', codigo: '', texto: 'PAGA TOTAL DE BOLETA', grupo: 'condiciones', efecto: 'informativa', detalle: '', items: [] };

  // E1-E4: una entrega con el texto largo, junto a otras dos (sin detalle)
  const casos = [ped('E1', 'APP-61', 1, 1, { observaciones: [paga, ent(TEXTO_LARGO), o116(2)] })];
  // E5: barrido para el paginado: 116 con 25 a 90 articulos y despues la entrega,
  // asi el corte de hoja cae alguna vez justo en el titulo de la entrega
  for (let n = 25; n <= 90; n++) casos.push(ped('EB' + n, 'APP-' + (700 + n), 1, 1, { observaciones: [o116(n), ent()] }));
  await cerrarAvisos();
  Hojas.imprimir(casos, { reimpresion: true });
  await tick(120);
  const cont = document.getElementById('ih-hojas');
  const hojas = numero => [...cont.querySelectorAll('section.ih-hoja')].filter(s => s.textContent.includes('N° ' + numero));
  const enHojas = (numero, sel) => hojas(numero).flatMap(s => [...s.querySelectorAll(sel)]);

  // Preparacion
  const titPrep = enHojas('APP-61', '.ih-obs-tit');
  const t170 = titPrep.find(d => d.textContent.trim().startsWith('170 '));
  ver('E1 prep: el titulo con el texto largo, sin el detalle en el mismo renglon', !!t170 &&
    t170.textContent.replace(/\s+/g, ' ').trim() === '170 ' + TEXTO_LARGO, t170?.textContent);
  ver('E1 prep: el detalle en el renglon de abajo', t170?.nextElementSibling?.classList.contains('ih-obs-det') &&
    t170.nextElementSibling.textContent === DET, t170?.nextElementSibling?.outerHTML);
  ver('E1 prep: solo la entrega lleva renglon de detalle', enHojas('APP-61', '.ih-obs-det').length === 1);

  // Facturacion
  const titFact = enHojas('APP-61', 'tr.ih-obs-tit-fact').find(tr => tr.firstElementChild.textContent.startsWith('170 '));
  ver('E2 fact: el titulo con el texto largo, sin el detalle', !!titFact &&
    titFact.firstElementChild.textContent.replace(/\s+/g, ' ').trim() === '170 ' + TEXTO_LARGO, titFact?.textContent);
  ver('E2 fact: el detalle en la fila de abajo', titFact?.nextElementSibling?.classList.contains('ih-obs-det-fact') &&
    titFact.nextElementSibling.textContent.trim() === DET, titFact?.nextElementSibling?.outerHTML);
  ver('E2 fact: solo la entrega lleva fila de detalle', enHojas('APP-61', 'tr.ih-obs-det-fact').length === 1);

  // E3: el alto del recuadro de preparacion cuenta el renglon del detalle (5 mm, como los demas)
  const caja = enHojas('APP-61', '.ih-obs-caja')[0];
  const altoCaja = Number(/\+ ([\d.]+)mm\)/.exec(caja?.getAttribute('style') || '')?.[1]);
  const renglones = caja ? caja.querySelectorAll('.ih-obs-tit, .ih-obs-lado, .ih-obs-det, .ih-obs-item:not(.ih-obs-item-foto)').length : 0;
  ver('E3 prep: alto del recuadro = renglones x 5 mm, con el del detalle', altoCaja === renglones * 5 && renglones === 6,
    `${altoCaja} mm, ${renglones} renglones`);

  // E3b: con el texto mas largo real, en las dos hojas: titulo solo y detalle abajo
  const real = ped('E3', 'APP-63', 1, 1, { observaciones: [ent(TEXTO_REAL)] });
  await cerrarAvisos();
  Hojas.imprimir([real], { reimpresion: true });
  await tick(60);
  const tReal = enHojas('APP-63', '.ih-obs-tit')[0];
  const fReal = enHojas('APP-63', 'tr.ih-obs-tit-fact')[0];
  ver('E3b texto real, prep: "170 DEVOLUCION DE MERCAD. A/DESCONTAR" y el detalle abajo',
    tReal?.textContent.replace(/\s+/g, ' ').trim() === '170 ' + TEXTO_REAL &&
    tReal.nextElementSibling?.classList.contains('ih-obs-det') && tReal.nextElementSibling.textContent === DET, tReal?.parentElement?.innerHTML);
  ver('E3b texto real, fact: el titulo y el detalle abajo',
    fReal?.firstElementChild.textContent.replace(/\s+/g, ' ').trim() === '170 ' + TEXTO_REAL &&
    fReal.nextElementSibling?.classList.contains('ih-obs-det-fact') && fReal.nextElementSibling.textContent.trim() === DET);

  // E4: sin detalle (los pedidos de antes): ningun renglon de mas
  const sinDet = ped('E4', 'APP-64', 1, 1, { observaciones: [paga, { ...o116(1), detalle: undefined }] });
  await cerrarAvisos();
  Hojas.imprimir([sinDet], { reimpresion: true });
  await tick(60);
  ver('E4 sin detalle: ni renglon ni fila de detalle', !document.querySelector('#ih-hojas .ih-obs-det, #ih-hojas tr.ih-obs-det-fact') &&
    !!document.querySelector('#ih-hojas .ih-obs-tit'));

  // E5: barrido del paginado. Se imprime de a 10 pedidos (una tanda) y se revisa cada tanda
  let separadosPrep = 0, separadosFact = 0, cortePrep = 0, corteFact = 0, malMedidos = 0;
  for (let desde = 25; desde <= 90; desde += 10) {
    await cerrarAvisos();
    Hojas.imprimir(casos.filter(c => /^EB/.test(c.id) && Number(c.id.slice(2)) >= desde && Number(c.id.slice(2)) < desde + 10),
      { reimpresion: true });
    await tick(120);
    for (let n = desde; n < Math.min(desde + 10, 91); n++) {
      const num = 'APP-' + (700 + n);
      enHojas(num, '.ih-obs-tit').filter(d => d.textContent.trim().startsWith('170 ')).forEach(d => {
        if (!d.nextElementSibling?.classList.contains('ih-obs-det')) separadosPrep++;
        // La entrega abre el recuadro de una hoja que continua: el corte cayo justo antes
        if (d.previousElementSibling?.classList.contains('ih-obs-caja-tit')) cortePrep++;
      });
      enHojas(num, 'tr.ih-obs-tit-fact').filter(tr => tr.firstElementChild.textContent.startsWith('170 ')).forEach(tr => {
        if (!tr.nextElementSibling?.classList.contains('ih-obs-det-fact')) separadosFact++;
        if (!tr.previousElementSibling) corteFact++;
      });
      // Ningun detalle sin su titulo arriba
      enHojas(num, '.ih-obs-det').forEach(d => { if (!d.previousElementSibling?.classList.contains('ih-obs-tit')) separadosPrep++; });
      enHojas(num, 'tr.ih-obs-det-fact').forEach(tr => { if (!tr.previousElementSibling?.classList.contains('ih-obs-tit-fact')) separadosFact++; });
    }
    // Cada recuadro de la tanda mide lo que suma su contenido (el paginado no se corre)
    malMedidos += [...document.querySelectorAll('#ih-hojas .ih-obs-caja')].filter(c => {
      const a = Number(/\+ ([\d.]+)mm\)/.exec(c.getAttribute('style') || '')?.[1]);
      const r = c.querySelectorAll('.ih-obs-tit, .ih-obs-lado, .ih-obs-det, .ih-obs-item:not(.ih-obs-item-foto)').length * 5 +
        c.querySelectorAll('.ih-obs-item-foto').length * 12;
      return Math.abs(a - r) > 0.001;
    }).length;
  }
  ver('E5 prep: el titulo de la entrega y su detalle nunca quedan en hojas distintas', separadosPrep === 0, separadosPrep);
  ver('E5 fact: el titulo de la entrega y su detalle nunca quedan en hojas distintas', separadosFact === 0, separadosFact);
  ver('E5 el barrido llega al corte: la entrega abre una hoja en prep y en fact', cortePrep > 0 && corteFact > 0, `${cortePrep} ${corteFact}`);
  ver('E5 todos los recuadros miden lo que suman sus renglones', malMedidos === 0, malMedidos);

  // ----- v43: detalle de dos renglones ("despues de quien") -----
  const DET1 = 'miércoles 20/11 · IS', DET2 = 'después de: 949 FERRETERIA X';
  const ent2 = (texto = 'ENTREGA ESPECIAL') => ({ ...ent(texto), detalle: DET1 + '\n' + DET2 });

  // E6: un renglon por linea, en las dos hojas, en orden y debajo del titulo
  const dos = ped('E6', 'APP-66', 1, 1, { observaciones: [paga, ent2(TEXTO_REAL), o116(2)] });
  await cerrarAvisos();
  Hojas.imprimir([dos], { reimpresion: true });
  await tick(60);
  const t6 = enHojas('APP-66', '.ih-obs-tit').find(d => d.textContent.trim().startsWith('170 '));
  ver('E6 prep: titulo solo y los dos renglones abajo, en orden',
    t6?.textContent.replace(/\s+/g, ' ').trim() === '170 ' + TEXTO_REAL &&
    t6.nextElementSibling?.classList.contains('ih-obs-det') && t6.nextElementSibling.textContent === DET1 &&
    t6.nextElementSibling.nextElementSibling?.classList.contains('ih-obs-det') &&
    t6.nextElementSibling.nextElementSibling.textContent === DET2, t6?.parentElement?.innerHTML);
  ver('E6 prep: dos renglones de detalle, ninguno con el salto de linea', enHojas('APP-66', '.ih-obs-det').length === 2 &&
    enHojas('APP-66', '.ih-obs-det').every(d => !d.textContent.includes('\n')));
  const f6 = enHojas('APP-66', 'tr.ih-obs-tit-fact').find(tr => tr.firstElementChild.textContent.startsWith('170 '));
  ver('E6 fact: el titulo y las dos filas abajo, en orden',
    f6?.nextElementSibling?.classList.contains('ih-obs-det-fact') && f6.nextElementSibling.textContent.trim() === DET1 &&
    f6.nextElementSibling.nextElementSibling?.classList.contains('ih-obs-det-fact') &&
    f6.nextElementSibling.nextElementSibling.textContent.trim() === DET2, f6?.parentElement?.innerHTML);
  ver('E6 fact: dos filas de detalle', enHojas('APP-66', 'tr.ih-obs-det-fact').length === 2);
  // E7: el alto del recuadro cuenta los dos renglones (5 mm cada uno)
  const caja6 = enHojas('APP-66', '.ih-obs-caja')[0];
  const alto6 = Number(/\+ ([\d.]+)mm\)/.exec(caja6?.getAttribute('style') || '')?.[1]);
  const ren6 = caja6 ? caja6.querySelectorAll('.ih-obs-tit, .ih-obs-lado, .ih-obs-det, .ih-obs-item:not(.ih-obs-item-foto)').length : 0;
  ver('E7 prep: alto del recuadro = renglones x 5 mm, con los dos del detalle', alto6 === ren6 * 5 && ren6 === 7, `${alto6} mm, ${ren6} renglones`);

  // E8: barrido del paginado con dos renglones: el titulo y sus dos renglones
  // nunca quedan en hojas distintas (ni el titulo solo, ni el segundo renglon solo)
  const casos2 = [];
  for (let n = 25; n <= 90; n++) casos2.push(ped('EC' + n, 'APP-' + (800 + n), 1, 1, { observaciones: [o116(n), ent2()] }));
  let sep2Prep = 0, sep2Fact = 0, corte2Prep = 0, corte2Fact = 0, malMedidos2 = 0, vistos2 = 0;
  for (let desde = 25; desde <= 90; desde += 10) {
    await cerrarAvisos();
    Hojas.imprimir(casos2.filter(c => Number(c.id.slice(2)) >= desde && Number(c.id.slice(2)) < desde + 10), { reimpresion: true });
    await tick(120);
    for (let n = desde; n < Math.min(desde + 10, 91); n++) {
      const num = 'APP-' + (800 + n);
      enHojas(num, '.ih-obs-tit').filter(d => d.textContent.trim().startsWith('170 ')).forEach(d => {
        vistos2++;
        const d1 = d.nextElementSibling, d2 = d1?.nextElementSibling;
        if (!d1?.classList.contains('ih-obs-det') || d1.textContent !== DET1 ||
          !d2?.classList.contains('ih-obs-det') || d2.textContent !== DET2) sep2Prep++;
        if (d.previousElementSibling?.classList.contains('ih-obs-caja-tit')) corte2Prep++;
      });
      enHojas(num, 'tr.ih-obs-tit-fact').filter(tr => tr.firstElementChild.textContent.startsWith('170 ')).forEach(tr => {
        const d1 = tr.nextElementSibling, d2 = d1?.nextElementSibling;
        if (!d1?.classList.contains('ih-obs-det-fact') || d1.textContent.trim() !== DET1 ||
          !d2?.classList.contains('ih-obs-det-fact') || d2.textContent.trim() !== DET2) sep2Fact++;
        if (!tr.previousElementSibling) corte2Fact++;
      });
      // Ningun renglon de detalle abre una hoja: arriba, su titulo o el otro renglon
      enHojas(num, '.ih-obs-det').forEach(d => {
        if (!d.previousElementSibling?.classList.contains('ih-obs-tit') && !d.previousElementSibling?.classList.contains('ih-obs-det')) sep2Prep++;
      });
      enHojas(num, 'tr.ih-obs-det-fact').forEach(tr => {
        if (!tr.previousElementSibling?.classList.contains('ih-obs-tit-fact') && !tr.previousElementSibling?.classList.contains('ih-obs-det-fact')) sep2Fact++;
      });
    }
    malMedidos2 += [...document.querySelectorAll('#ih-hojas .ih-obs-caja')].filter(c => {
      const a = Number(/\+ ([\d.]+)mm\)/.exec(c.getAttribute('style') || '')?.[1]);
      const r = c.querySelectorAll('.ih-obs-tit, .ih-obs-lado, .ih-obs-det, .ih-obs-item:not(.ih-obs-item-foto)').length * 5 +
        c.querySelectorAll('.ih-obs-item-foto').length * 12;
      return Math.abs(a - r) > 0.001;
    }).length;
  }
  ver('E8 el barrido imprimio la entrega de los 66 pedidos', vistos2 === 66, vistos2);
  ver('E8 prep: el titulo y sus dos renglones nunca quedan en hojas distintas', sep2Prep === 0, sep2Prep);
  ver('E8 fact: el titulo y sus dos renglones nunca quedan en hojas distintas', sep2Fact === 0, sep2Fact);
  ver('E8 el barrido llega al corte: la entrega abre una hoja en prep y en fact', corte2Prep > 0 && corte2Fact > 0, `${corte2Prep} ${corte2Fact}`);
  ver('E8 todos los recuadros miden lo que suman sus renglones', malMedidos2 === 0, malMedidos2);
  console.log(`Casos de la entrega especial: ${ok + fallas - antesE}`);
}

// =====================================================================
// CAMBIO DE CLIENTE (v45): el pedido cambio de cuenta despues de imprimirse.
// La hoja nueva lleva el recuadro "CAMBIO DE CLIENTE" (a quien NO y a quien
// si se le entrega) solo en la primera hoja de preparacion y en la primera de
// facturacion, pegado al encabezado, y el N° dice CORREGIDA. Barrido del
// paginado: ninguna hoja se pasa del alto (medida con los altos de cada
// elemento impreso, no con la cuenta del paginador). La bandeja: distintivo,
// "antes ...", el enlace "Cambiar cliente" y el marcado con la cuenta
{
  const antesR = ok + fallas;
  const espera = ms => new Promise(r => setTimeout(r, ms));
  const cerrarAvisos = async () => {
    for (let k = 0; k < 60 && !$('#ih-aviso')?.hidden; k++) {
      const bs = $$('#ih-aviso button');
      if (bs.length) bs[bs.length - 1].click();
      await espera(50); await tick(10);
    }
  };
  const cont = () => document.getElementById('ih-hojas');
  const hojas = numero => [...cont().querySelectorAll('section.ih-hoja')].filter(s => s.textContent.includes('N° ' + numero));
  const REEMP = { cuenta: '40147', nombre: 'FERRETERIA VIEJA', fechaImpresion: '2026-11-25T13:42:00Z' };
  const conCambio = (id, numero, n, extra = {}) => ped(id, numero, n, n,
    { cliente: '20271', nombreCliente: 'FERRETERIA NUEVA', reemplaza: REEMP, ...extra });
  const esFact = s => !!s.querySelector('header.ih-cab-fact, .ih-cab-cont') && s.textContent.includes('Facturación') && !s.querySelector('.ih-franja, .ih-firmas');

  // Alto de una hoja, sumando lo que tiene impreso con los altos del CSS
  // (--ih-*: los mismos MM). Independiente de la cuenta del paginador
  const mm = k => parseFloat(cont().style.getPropertyValue('--ih-' + k));
  const ALTO_TR = { 'ih-piso-fact': 'piso-fact', 'ih-obs-lado-fact': 'piso-fact', 'ih-obs-nota-fact': 'piso-fact', 'ih-promo-enc-fact': 'piso-fact',
    'ih-obs-tit-fact': 'obs-tit-fact', 'ih-obs-det-fact': 'obs-tit-fact', 'ih-obs-cab-fact': 'obs-tit-fact', 'ih-promo-cab-fact': 'obs-tit-fact' };
  const altoHoja = s => {
    let h = 0;
    const n = sel => s.querySelectorAll(sel).length;
    h += n('footer.ih-pie') * mm('pie');
    h += n('header.ih-cab-prep') * mm('cab-prep') + n('header.ih-cab-cont') * mm('cab-cont') + n('header.ih-cab-fact') * mm('cab-fact');
    h += n('div[class="ih-obs"]') * mm('obs') + n('.ih-reimp') * mm('reimp') + n('.ih-reemplazo') * mm('reemplazo');
    s.querySelectorAll('.ih-obs-caja').forEach(c => { h += mm('obs-cab') + Number(/\+ ([\d.]+)mm\)/.exec(c.getAttribute('style') || '')?.[1] || 0); });
    h += n('.ih-franja') * mm('franja');
    s.querySelectorAll('.ih-grilla').forEach(g => { h += Number(/repeat\((\d+),/.exec(g.getAttribute('style') || '')?.[1] || 0) * mm('fila'); });
    h += n('.ih-firmas') * mm('firmas') + n('.ih-separador') * mm('separador');
    s.querySelectorAll('table.ih-tabla').forEach(t => {
      h += mm('fila-fact');   // encabezado de la tabla
      t.querySelectorAll('tbody tr').forEach(tr => {
        const clase = ALTO_TR[tr.className];
        const veces = Number(/\* (\d+)\)/.exec(tr.getAttribute('style') || '')?.[1] || 1);
        h += clase ? mm(clase) : veces * mm('fila-fact');
      });
    });
    h += n('.ih-firmas-fact') * (mm('totales') + mm('firmas-fact'));
    return h;
  };

  // R1: pedido de una linea (hoja unica, con facturacion abajo): un solo recuadro, pegado al encabezado.
  // Con el recuadro y la REIMPRESION, desde 3 lineas la facturacion ya va aparte
  await cerrarAvisos();
  Hojas.imprimir([conCambio('R1', 'APP-91', 1)], { reimpresion: true });
  await tick(60);
  const s1 = hojas('APP-91');
  const rec1 = s1.flatMap(s => [...s.querySelectorAll('.ih-reemplazo')]);
  ver('R1 hoja unica: un solo recuadro', s1.length === 1 && rec1.length === 1 && !!s1[0].querySelector('.ih-separador'), `${s1.length} hojas, ${rec1.length}`);
  ver('R1 pegado al encabezado de preparacion', rec1[0]?.previousElementSibling?.matches('header.ih-cab-prep'));
  const txt1 = rec1[0]?.textContent.replace(/\s+/g, ' ').trim() || '';
  ver('R1 titulo, a que hoja reemplaza y cuando', txt1.startsWith('CAMBIO DE CLIENTE · ESTA HOJA REEMPLAZA A OTRA') &&
    txt1.includes('Reemplaza a la hoja del mismo N° APP-91 impresa el 25/11 a las 10:42'), txt1);
  ver('R1 NO ENTREGAR A: la cuenta vieja, tachada', rec1[0]?.querySelector('.ih-reemplazo-no')?.textContent.replace(/\s+/g, ' ').trim() ===
    'NO ENTREGAR A: 40147 · FERRETERIA VIEJA' && rec1[0].querySelector('.ih-reemplazo-no s')?.textContent === '40147 · FERRETERIA VIEJA');
  ver('R1 ENTREGAR A: la cuenta nueva', rec1[0]?.querySelector('.ih-reemplazo-si')?.textContent.replace(/\s+/g, ' ').trim() ===
    'ENTREGAR A: 20271 · FERRETERIA NUEVA');
  ver('R1 retirar la hoja anterior', txt1.endsWith('Retirar y destruir la hoja anterior.'));
  ver('R1 N° CORREGIDA en preparacion y en facturacion', s1[0].querySelector('.ih-cab-prep .ih-numero')?.textContent === 'N° APP-91 · CORREGIDA' &&
    s1[0].querySelector('.ih-cab-fact .ih-numero')?.textContent === 'N° APP-91 · CORREGIDA');
  ver('R1 con la REIMPRESION tambien: los dos', !!s1[0].querySelector('.ih-reimp'));

  // R2: pedido largo: el recuadro solo en la primera hoja de preparacion y en la primera de facturacion
  await cerrarAvisos();
  Hojas.imprimir([conCambio('R2', 'APP-92', 120)], { reimpresion: true });
  await tick(80);
  const s2 = hojas('APP-92');
  const prep2 = s2.filter(s => !esFact(s)), fact2 = s2.filter(esFact);
  ver('R2 varias hojas de cada una', prep2.length >= 2 && fact2.length >= 2, `${prep2.length} prep, ${fact2.length} fact`);
  ver('R2 recuadro solo en la primera de preparacion', prep2.map(s => s.querySelectorAll('.ih-reemplazo').length).join() ===
    ['1'].concat(Array(prep2.length - 1).fill('0')).join(), prep2.map(s => s.querySelectorAll('.ih-reemplazo').length).join());
  ver('R2 recuadro solo en la primera de facturacion', fact2.map(s => s.querySelectorAll('.ih-reemplazo').length).join() ===
    ['1'].concat(Array(fact2.length - 1).fill('0')).join(), fact2.map(s => s.querySelectorAll('.ih-reemplazo').length).join());
  ver('R2 en facturacion, pegado a su encabezado', fact2[0]?.querySelector('.ih-reemplazo')?.previousElementSibling?.matches('header.ih-cab-fact'));
  ver('R2 las hojas que siguen, sin CORREGIDA ni recuadro (encabezado de continuacion)',
    s2.slice(1).filter(s => s !== fact2[0]).every(s => !!s.querySelector('header.ih-cab-cont') && !s.querySelector('.ih-reemplazo')));

  // R3: sin cambio de cliente: nada
  await cerrarAvisos();
  Hojas.imprimir([ped('R3', 'APP-93', 3, 3)], { reimpresion: true });
  await tick(60);
  ver('R3 sin reemplaza: ni recuadro ni CORREGIDA', !hojas('APP-93').some(s => s.querySelector('.ih-reemplazo')) &&
    !hojas('APP-93').some(s => s.textContent.includes('CORREGIDA')));
  // R3b: sin fecha de la impresion anterior
  await cerrarAvisos();
  Hojas.imprimir([conCambio('R3b', 'APP-94', 2, { reemplaza: { ...REEMP, fechaImpresion: '' } })], { reimpresion: true });
  await tick(60);
  ver('R3b sin fecha: "impresa antes del cambio"', (hojas('APP-94')[0]?.querySelector('.ih-reemplazo')?.textContent || '')
    .includes('Reemplaza a la hoja del mismo N° APP-94 impresa antes del cambio'));

  // R4: barrido del paginado con el recuadro: pedidos de 1 a 110 lineas, con y
  // sin el renglon viejo de observaciones (motivo). Ninguna hoja se pasa del
  // alto, el recuadro va solo en las primeras y siempre pegado al encabezado
  const casos = [];
  for (let n = 1; n <= 110; n++) casos.push(conCambio('RB' + n, 'APP-' + (1000 + n), n, n % 3 === 0 ? { motivo: 'PAGA TOTAL DE BOLETA' } : {}));
  let desbordes = [], malUbicados = 0, sueltos = 0, vistos = 0, primeraLlena = 0, factAparte = 0, maxAlto = 0;
  for (let desde = 1; desde <= 110; desde += 10) {
    await cerrarAvisos();
    Hojas.imprimir(casos.slice(desde - 1, desde + 9), { reimpresion: true });
    await tick(120);
    for (let n = desde; n < Math.min(desde + 10, 111); n++) {
      const num = 'APP-' + (1000 + n);
      const ss = hojas(num);
      if (ss.length) vistos++;
      const prep = ss.filter(s => !esFact(s)), fact = ss.filter(esFact);
      ss.forEach((s, k) => {
        const a = altoHoja(s);
        maxAlto = Math.max(maxAlto, a);
        if (a > mm('hoja') + 0.001) desbordes.push(`${num} hoja ${k + 1}: ${a.toFixed(1)} mm`);
      });
      // El recuadro: uno en la primera de preparacion y uno en la primera de facturacion (si va aparte)
      const esperado = s => s === prep[0] || s === fact[0] ? 1 : 0;
      ss.forEach(s => { if (s.querySelectorAll('.ih-reemplazo').length !== esperado(s)) malUbicados++; });
      ss.flatMap(s => [...s.querySelectorAll('.ih-reemplazo')]).forEach(r => {
        if (!r.previousElementSibling?.matches('header.ih-cab-prep, header.ih-cab-fact')) sueltos++;
      });
      if (fact.length) factAparte++;
      // La primera hoja de preparacion quedo llena (el siguiente renglon no entraba): el caso que exige la reserva
      if (prep.length > 1 && mm('hoja') - altoHoja(prep[0]) < mm('fila') + mm('firmas')) primeraLlena++;
    }
  }
  ver('R4 el barrido imprimio los 110 pedidos', vistos === 110, vistos);
  ver('R4 ninguna hoja se pasa del alto (280 mm)', desbordes.length === 0, desbordes.slice(0, 5).join(' | '));
  ver('R4 el recuadro solo en la primera de preparacion y en la primera de facturacion', malUbicados === 0, malUbicados);
  ver('R4 el recuadro nunca queda separado del encabezado', sueltos === 0, sueltos);
  ver('R4 el barrido llega a los casos exigentes: primera hoja llena y facturacion aparte', primeraLlena > 0 && factAparte > 0,
    `${primeraLlena} llenas, ${factAparte} con facturacion aparte, alto maximo ${maxAlto.toFixed(1)} mm`);

  console.log(`Barrido del recuadro: 110 pedidos, ${primeraLlena} con la primera hoja de preparacion llena, ` +
    `${factAparte} con facturacion aparte, hoja mas alta ${maxAlto.toFixed(1)} de ${mm('hoja')} mm`);

  // R5: la bandeja: distintivo, de que cuenta venia y el enlace para cambiar el cliente
  respuesta = { pendientes: [conCambio('R5', 'APP-95', 2), ped('R6', 'APP-96', 1, 1), ped('R7', 'APP-97', 1, 1, { prueba: true })], impresos: [] };
  $('#im-actualizar').click(); await tick(30);
  const tr5 = $('#im-tbody tr[data-id="R5"]'), tr6 = $('#im-tbody tr[data-id="R6"]');
  ver('R5 distintivo CAMBIO DE CLIENTE y "antes 40147, impreso el 25/11/2026"', tr5?.querySelector('.im-marca-cambio')?.textContent === 'CAMBIO DE CLIENTE' &&
    tr5.querySelector('.im-antes')?.textContent.startsWith('antes 40147, impreso el 25/11'), tr5?.innerHTML);
  ver('R5 un pedido sin cambio: sin distintivo', !!tr6 && !tr6.querySelector('.im-marca-cambio, .im-antes'));
  ver('R5 oficina: el enlace al catalogo con el pedido', tr6?.querySelector('a.im-cambiar')?.getAttribute('href') === 'catalogo.html?cambiar=R6' &&
    tr5?.querySelector('a.im-cambiar')?.getAttribute('href') === 'catalogo.html?cambiar=R5');
  ver('R5 un pedido de prueba: sin enlace', !$('#im-tbody tr[data-id="R7"] a.im-cambiar'));
  const selAntes = $('#im-contador')?.textContent;
  const clic = new w.MouseEvent('click', { bubbles: true, cancelable: true });
  tr6.querySelector('a.im-cambiar').addEventListener('click', e => e.preventDefault(), { once: true });   // jsdom no navega
  tr6.querySelector('a.im-cambiar').dispatchEvent(clic);
  ver('R5 tocar el enlace no selecciona la fila', $('#im-contador')?.textContent === selAntes && !tr6.querySelector('.im-check').checked);
  sessionStorage.setItem('authRol', 'vendedor_estandar'); sessionStorage.setItem('authCodigo', 'V1');
  respuesta = { pendientes: [ped('R8', 'APP-98', 1, 1), ped('R9', 'APP-99', 1, 1, { vendedor: 'V2' })], impresos: [] };
  $('#im-actualizar').click(); await tick(30);
  ver('R5 vendedor: el enlace solo en los pedidos que cargo', !!$('#im-tbody tr[data-id="R8"] a.im-cambiar') &&
    !$('#im-tbody tr[data-id="R9"] a.im-cambiar'));
  sessionStorage.setItem('authRol', 'oficina');

  // R6: al marcar se manda la cuenta con que se imprimio; si cambio en el medio, no se cuenta y se avisa
  const apiAntes = w.Api.llamar;
  let marcado = null, respMarcar = null;
  w.Api.llamar = async b => (b.accion === 'marcar_impresos' ? (marcado = b, respMarcar) : apiAntes(b));
  const p10 = ped('R10', 'APP-100', 1, 1, { cliente: '300' });
  respMarcar = { ok: true, marcados: 0, yaMarcados: 0, yaPropios: 0, cambioCliente: ['R10'], noEncontrados: [] };
  await cerrarAvisos();
  Hojas.confirmarExistentes(p10); await tick(10);
  $$('#ih-aviso button').find(b => b.textContent === 'Sí, las hojas existen')?.click(); await tick(30);
  ver('R6 marcar manda la cuenta de cada pedido', JSON.stringify(marcado?.cuentas) === JSON.stringify({ R10: '300' }) &&
    JSON.stringify(marcado?.ids) === '["R10"]', JSON.stringify(marcado));
  const av = $('#ih-aviso')?.textContent.replace(/\s+/g, ' ') || '';
  ver('R6 cambio de cliente mientras se imprimia: ATENCIÓN, la hoja no vale', av.includes('ATENCIÓN') &&
    av.includes('El pedido N° APP-100 cambió de cliente mientras se imprimía: esa hoja no vale') && av.includes('0 pedidos marcados'), av);
  w.Api.llamar = apiAntes;
  await cerrarAvisos();
  console.log(`Casos del cambio de cliente: ${ok + fallas - antesR}`);
}


// =====================================================================
// LINEA DE ORIGEN (tanda 2c): una revision de pedidos del cliente dice de cuales
// sale ("Pedido del cliente: CLI-13 (01/12)"), pegada debajo del encabezado de la
// primera hoja de preparacion y de la primera de facturacion (en la hoja unica,
// una sola vez arriba). Un pedido sin origen, como hoy. Las diferencias con lo
// que pidio el cliente no se imprimen. Barrido del paginado con la linea: ninguna
// hoja se pasa del alto. Datos sinteticos
{
  const antesO = ok + fallas;
  const espera = ms => new Promise(r => setTimeout(r, ms));
  const cerrarAvisos = async () => {
    for (let k = 0; k < 60 && !$('#ih-aviso')?.hidden; k++) {
      const bs = $$('#ih-aviso button');
      if (bs.length) bs[bs.length - 1].click();
      await espera(50); await tick(10);
    }
  };
  const cont = () => document.getElementById('ih-hojas');
  const hojas = numero => [...cont().querySelectorAll('section.ih-hoja')].filter(s => s.textContent.includes('N° ' + numero));
  const esFact = s => !!s.querySelector('header.ih-cab-fact, .ih-cab-cont') && s.textContent.includes('Facturación') && !s.querySelector('.ih-franja, .ih-firmas');
  const mm = k => parseFloat(cont().style.getPropertyValue('--ih-' + k));
  const ALTO_TR = { 'ih-piso-fact': 'piso-fact', 'ih-obs-lado-fact': 'piso-fact', 'ih-obs-nota-fact': 'piso-fact', 'ih-promo-enc-fact': 'piso-fact',
    'ih-obs-tit-fact': 'obs-tit-fact', 'ih-obs-det-fact': 'obs-tit-fact', 'ih-obs-cab-fact': 'obs-tit-fact', 'ih-promo-cab-fact': 'obs-tit-fact' };
  // Alto de una hoja sumando lo impreso con los altos del CSS (--ih-*), con la linea de origen
  const altoHoja = s => {
    let h = 0;
    const n = sel => s.querySelectorAll(sel).length;
    h += n('footer.ih-pie') * mm('pie');
    h += n('header.ih-cab-prep') * mm('cab-prep') + n('header.ih-cab-cont') * mm('cab-cont') + n('header.ih-cab-fact') * mm('cab-fact');
    h += n('div[class="ih-obs"]') * mm('obs') + n('.ih-reimp') * mm('reimp') + n('.ih-reemplazo') * mm('reemplazo');
    h += n('.ih-origen') * mm('origen');
    s.querySelectorAll('.ih-obs-caja').forEach(c => { h += mm('obs-cab') + Number(/\+ ([\d.]+)mm\)/.exec(c.getAttribute('style') || '')?.[1] || 0); });
    h += n('.ih-franja') * mm('franja');
    s.querySelectorAll('.ih-grilla').forEach(g => { h += Number(/repeat\((\d+),/.exec(g.getAttribute('style') || '')?.[1] || 0) * mm('fila'); });
    h += n('.ih-firmas') * mm('firmas') + n('.ih-separador') * mm('separador');
    s.querySelectorAll('table.ih-tabla').forEach(t => {
      h += mm('fila-fact');
      t.querySelectorAll('tbody tr').forEach(tr => {
        const clase = ALTO_TR[tr.className];
        const veces = Number(/\* (\d+)\)/.exec(tr.getAttribute('style') || '')?.[1] || 1);
        h += clase ? mm(clase) : veces * mm('fila-fact');
      });
    });
    h += n('.ih-firmas-fact') * (mm('totales') + mm('firmas-fact'));
    return h;
  };
  // Las fechas: el 03/12 a las 02:30 UTC es el 02/12 en Argentina
  const O13 = { numero: 'CLI-13', fecha: '2026-12-01T13:00:00Z' }, O15 = { numero: 'CLI-15', fecha: '2026-12-03T02:30:00Z' };
  const conOrigen = (id, numero, n, origenes, extra = {}) => ped(id, numero, n, n, { origenes, ...extra });
  const lineasOrigen = ss => ss.flatMap(s => [...s.querySelectorAll('.ih-origen')]);
  const textoO = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();
  const imprimirYEsperar = async (peds, t = 60) => { await cerrarAvisos(); Hojas.imprimir(peds, { reimpresion: true }); await tick(t); };

  // O1: un pedido del cliente, hoja unica: una sola linea, arriba, pegada al encabezado de preparacion
  await imprimirYEsperar([conOrigen('O1', 'APP-201', 1, [O13])]);
  const s1 = hojas('APP-201'), l1 = lineasOrigen(s1);
  ver('O1 hoja unica con la facturacion abajo: una sola linea de origen', s1.length === 1 && !!s1[0].querySelector('.ih-separador') && l1.length === 1,
    `${s1.length} hojas, ${l1.length} lineas`);
  ver('O1 el texto: "Pedido del cliente: CLI-13 (01/12)"', textoO(l1[0]) === 'Pedido del cliente: CLI-13 (01/12)', textoO(l1[0]));
  ver('O1 pegada al encabezado de preparacion', !!l1[0]?.previousElementSibling?.matches('header.ih-cab-prep'));

  // O2: dos pedidos del cliente, pedido largo: en la primera de preparacion y en la primera de facturacion
  await imprimirYEsperar([conOrigen('O2', 'APP-202', 120, [O13, O15])], 80);
  const s2 = hojas('APP-202'), prep2 = s2.filter(s => !esFact(s)), fact2 = s2.filter(esFact);
  ver('O2 varias hojas de cada una', prep2.length >= 2 && fact2.length >= 2, `${prep2.length} prep, ${fact2.length} fact`);
  const DOS = 'Pedidos del cliente: CLI-13 (01/12) · CLI-15 (02/12)';
  ver('O2 en la primera de preparacion, con los dos y la fecha de Argentina', textoO(prep2[0]?.querySelector('.ih-origen')) === DOS,
    textoO(prep2[0]?.querySelector('.ih-origen')));
  ver('O2 en la primera de facturacion, pegada a su encabezado', textoO(fact2[0]?.querySelector('.ih-origen')) === DOS &&
    !!fact2[0]?.querySelector('.ih-origen')?.previousElementSibling?.matches('header.ih-cab-fact'));
  ver('O2 solo en esas dos: las de continuacion no la llevan', s2.map(s => s.querySelectorAll('.ih-origen').length).join() ===
    s2.map(s => (s === prep2[0] || s === fact2[0] ? 1 : 0)).join(), s2.map(s => s.querySelectorAll('.ih-origen').length).join());

  // O3: un pedido que no viene de ningun pedido del cliente: ni linea ni lugar reservado (igual que hoy)
  await imprimirYEsperar([conOrigen('O3a', 'APP-203', 40, []), ped('O3b', 'APP-204', 40, 40)], 80);
  const sinA = hojas('APP-203'), sinB = hojas('APP-204');
  ver('O3 sin origen (vacio o sin el campo): ninguna linea', !lineasOrigen(sinA).length && !lineasOrigen(sinB).length &&
    !/Pedidos? del cliente/.test(sinA.concat(sinB).map(s => s.textContent).join(' ')));
  ver('O3 sin origen: las mismas hojas y el mismo alto con origenes vacio que sin el campo',
    sinA.length === sinB.length && sinA.map(altoHoja).join() === sinB.map(altoHoja).join(), `${sinA.map(altoHoja)} | ${sinB.map(altoHoja)}`);

  // O4: sin numero, sin fecha, escapado y mas de 6
  const ocho = Array.from({ length: 8 }, (_, k) => ({ numero: 'CLI-' + (20 + k), fecha: '' }));
  await imprimirYEsperar([
    conOrigen('O4a', 'APP-205', 1, [{ numero: '', fecha: '' }]),
    conOrigen('O4b', 'APP-206', 1, [{ numero: 'CLI-9', fecha: '' }]),
    conOrigen('O4c', 'APP-207', 1, [{ numero: '<b class="iny2c">X</b>', fecha: 'no es fecha' }]),
    conOrigen('O4d', 'APP-208', 1, ocho)]);
  ver('O4 un id que no esta: "sin número"', textoO(lineasOrigen(hojas('APP-205'))[0]) === 'Pedido del cliente: sin número',
    textoO(lineasOrigen(hojas('APP-205'))[0]));
  ver('O4 sin fecha: solo el numero', textoO(lineasOrigen(hojas('APP-206'))[0]) === 'Pedido del cliente: CLI-9');
  ver('O4 el numero se escapa y una fecha invalida no se muestra', !cont().querySelector('b.iny2c') &&
    textoO(lineasOrigen(hojas('APP-207'))[0]) === 'Pedido del cliente: <b class="iny2c">X</b>', textoO(lineasOrigen(hojas('APP-207'))[0]));
  ver('O4 mas de 6: los 6 primeros y "y 2 más"', textoO(lineasOrigen(hojas('APP-208'))[0]) ===
    'Pedidos del cliente: CLI-20 · CLI-21 · CLI-22 · CLI-23 · CLI-24 · CLI-25 y 2 más', textoO(lineasOrigen(hojas('APP-208'))[0]));

  // O5: las diferencias con lo que pidio el cliente nunca se imprimen, aunque lleguen en el pedido
  await imprimirYEsperar([conOrigen('O5', 'APP-209', 3, [O13], {
    diferencias: { texto: 'v1 · CLI-13\nS1 · pidió 9 · va 1 · NOMBRE-DIF', legible: true, items: [{ sku: 'S1', nombre: 'NOMBRE-DIF', pidio: 9, va: 1 }] },
    diferenciasCliente: 'v1 · CLI-13\nS1 · pidió 9 · va 1 · NOMBRE-DIF' })]);
  const t5 = hojas('APP-209').map(s => s.textContent).join(' ');
  ver('O5 las diferencias no aparecen en ninguna hoja', t5.length > 0 && !t5.includes('NOMBRE-DIF') && !t5.includes('pidió') &&
    !t5.includes('Cambios respecto'), t5.slice(0, 120));

  // O6: barrido del paginado con la linea (y con el recuadro de cambio de cliente y el
  // renglon viejo de observaciones en parte de los casos): pedidos de 1 a 110 lineas
  const REEMP = { cuenta: '40147', nombre: 'FERRETERIA VIEJA', fechaImpresion: '2026-11-25T13:42:00Z' };
  const casos = [];
  for (let n = 1; n <= 110; n++) {
    casos.push(conOrigen('OB' + n, 'APP-' + (2000 + n), n, n % 2 ? [O13] : [O13, O15],
      { ...(n % 3 === 0 ? { motivo: 'PAGA TOTAL DE BOLETA' } : {}), ...(n % 4 === 0 ? { reemplaza: REEMP, cliente: '20271' } : {}) }));
  }
  let desbordes = [], malUbicados = 0, sueltos = 0, vistos = 0, primeraLlena = 0, factAparte = 0, maxAlto = 0;
  for (let desde = 1; desde <= 110; desde += 10) {
    await imprimirYEsperar(casos.slice(desde - 1, desde + 9), 120);
    for (let n = desde; n < Math.min(desde + 10, 111); n++) {
      const num = 'APP-' + (2000 + n);
      const ss = hojas(num);
      if (ss.length) vistos++;
      const prep = ss.filter(s => !esFact(s)), fact = ss.filter(esFact);
      ss.forEach((s, k) => {
        const a = altoHoja(s);
        maxAlto = Math.max(maxAlto, a);
        if (a > mm('hoja') + 0.001) desbordes.push(`${num} hoja ${k + 1}: ${a.toFixed(1)} mm`);
      });
      const esperado = s => (s === prep[0] || s === fact[0] ? 1 : 0);
      ss.forEach(s => { if (s.querySelectorAll('.ih-origen').length !== esperado(s)) malUbicados++; });
      // Pegada al encabezado, o al recuadro de cambio de cliente que va pegado al encabezado
      lineasOrigen(ss).forEach(o => { if (!o.previousElementSibling?.matches('header.ih-cab-prep, header.ih-cab-fact, .ih-reemplazo')) sueltos++; });
      if (fact.length) factAparte++;
      if (prep.length > 1 && mm('hoja') - altoHoja(prep[0]) < mm('fila') + mm('firmas')) primeraLlena++;
    }
  }
  ver('O6 el barrido imprimio los 110 pedidos', vistos === 110, vistos);
  ver('O6 ninguna hoja se pasa del alto (280 mm) con la linea de origen', desbordes.length === 0, desbordes.slice(0, 5).join(' | '));
  ver('O6 la linea solo en la primera de preparacion y en la primera de facturacion', malUbicados === 0, malUbicados);
  ver('O6 la linea nunca queda separada del encabezado', sueltos === 0, sueltos);
  ver('O6 el barrido llega a los casos exigentes: primera hoja llena y facturacion aparte', primeraLlena > 0 && factAparte > 0,
    `${primeraLlena} llenas, ${factAparte} con facturacion aparte, alto maximo ${maxAlto.toFixed(1)} mm`);
  console.log(`Barrido de la linea de origen: 110 pedidos, ${primeraLlena} con la primera hoja de preparacion llena, ` +
    `${factAparte} con facturacion aparte, hoja mas alta ${maxAlto.toFixed(1)} de ${mm('hoja')} mm`);
  await cerrarAvisos();
  console.log(`Casos de la linea de origen: ${ok + fallas - antesO}`);
}

console.log(`\n${ok}/${ok + fallas} pruebas bien`);
process.exit(fallas ? 1 : 0);
