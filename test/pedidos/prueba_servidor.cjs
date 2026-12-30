// PRUEBA OFFLINE DEL SERVIDOR (apps-script/Codigo.gs): guardar_pedido,
// (Tanda 1: la seccion "T1" al final prueba P como lista, origen_ya_revisado,
// origen_no_permitido y cantidad_invalida)
// (Tanda 2: la seccion "T2" prueba pedido_detalle con grupo, la lectura
// acotada de lineas, la antiguedad en la bandeja y conObservaciones)
// (Tanda 2b: la seccion "T2b" prueba diferencias_cliente, los origenes en
// pedidos_para_imprimir y comprobarEncabezados)
// (Tanda 2d: la seccion "T2d" prueba los avisos de pedido_detalle: otros
// pendientes, revisiones recientes y pedidos cargados por el personal)
// pedidos_para_imprimir y pedidos_pendientes, con las hojas simuladas en
// memoria y fallas de Google inyectadas (transitorias, ambiguas y "fantasma":
// Google acepta la escritura sin error pero no la guarda). No conecta a nada.
//
// Uso, desde la raiz del proyecto:
//   node test/pedidos/prueba_servidor.cjs                    prueba apps-script/Codigo.gs
//   node test/pedidos/prueba_servidor.cjs otra/copia.gs      prueba otra copia del servidor
//   node test/pedidos/prueba_servidor.cjs --contar           llamadas a la planilla de un guardado
// Tambien el precio anterior de las observaciones (116, 119, 126): historial del
// sistema de gestion (hoja historial, columna compras, con datos sinteticos) y
// pedidos impresos de la app.
// Termina con codigo 1 si alguna prueba falla.
const fs = require('fs');
const vm = require('vm');

const path = require('path');
const archivo = process.argv.slice(2).find(a => !a.startsWith('--')) ||
  path.join(__dirname, '..', '..', 'apps-script', 'Codigo.gs');
const SOLO_CASO_REAL = process.argv.includes('--caso-real');
const CONTAR = process.argv.includes('--contar');
let ok = 0, fallas = 0;
const ver = (nombre, cond, extra = '') => { if (cond) ok++; else { fallas++; console.log('FALLA:', nombre, extra); } };

// ---------- hojas simuladas ----------
// Los encabezados los comparte con servidor_simulado.cjs (prueba de punta a punta)
const { ENC_CAB, ENC_ALTAS, ENC_LIN, ENC_OBS, ENC_REG } = require('./hojas_encabezados.cjs');
let hojas, registro, inyectar, pausas, props, falloProp, llamadas = 0, lecturas = [];
function reiniciar() {
  hojas = {
    pedidos_cabecera: [ENC_CAB.slice()],
    pedidos_lineas: [ENC_LIN.slice()],
    pedidos_observaciones: [ENC_OBS.slice()],
    registro_guardados: [ENC_REG.slice()],
    altas_clientes: [ENC_ALTAS.slice()],
    finanzas: [['cuenta', 'nombre', 'vendedor'], ['100', 'Cliente 100', 'V1'], ['200', 'Cliente 200', 'V1'], ['999', 'Prueba', 'V1']]
  };
  registro = [];      // [hoja, operacion] de cada escritura que se hizo
  inyectar = [];      // { hoja, op, veces, escribe, msg }
  pausas = [];
  props = {};
  falloProp = false;
  lecturas = [];      // [hoja, 'getValues', celdas] | [hoja, 'getDataRange'] | [hoja, 'textFinder', rango]
}
// Una falla inyectada: escribe=true escribe y despues falla (Google informa error aunque escribio)
function falla(hoja, op, opc = {}) {
  inyectar.push({ hoja, op, veces: opc.veces ?? 1, escribe: !!opc.escribe, fantasma: !!opc.fantasma, saltar: opc.saltar ?? 0,
    msg: opc.msg ?? 'Exception: El servicio Hojas de cálculo falló al acceder al documento con el ID 1U91v6.' });
}
function revisarFalla(hoja, op, escribir, largo) {
  const f = inyectar.find(x => x.hoja === hoja && x.op === op && x.veces > 0);
  if (f && f.saltar > 0) { f.saltar--; escribir(); registro.push([hoja, op, largo]); return; }
  if (!f) { escribir(); registro.push([hoja, op, largo]); return; }
  f.veces--;
  // Google acepta la escritura sin error, pero no la guarda
  if (f.fantasma) { registro.push([hoja, op + ' (fantasma)', largo]); return; }
  if (f.escribe) { escribir(); registro.push([hoja, op]); }
  throw new Error(f.msg);
}

// Llamadas que van a la planilla (leen o escriben valores, buscan, confirman) y
// las que solo arman objetos en el script (no viajan)
const A_LA_PLANILLA = ['getValues', 'getValue', 'setValues', 'setValue', 'appendRow', 'findAll', 'findNext',
  'flush', 'getLastRow', 'getLastColumn', 'getDataRange'];
let porOp = {};
const cuenta = op => { llamadas++; porOp[op] = (porOp[op] || 0) + 1; };
// Hojas abiertas (getSheetByName) y una que falla al abrirse, para el precio anterior
const hojasPedidas = [];
let hojaQueFalla = null;
// Cache del script: apagada salvo en los casos del precio anterior (los demas
// casos la usaban vacia, como antes)
const cacheSim = { activa: false, datos: {}, getAll: null };

function hoja(nombre) {
  const filas = () => hojas[nombre];
  const ancho = () => Math.max(...filas().map(r => r.length));
  const escribirCelda = (r, c, v) => {
    while (filas().length < r) filas().push([]);
    const fila = filas()[r - 1];
    while (fila.length < c - 1) fila.push('');
    fila[c - 1] = v;
  };
  // r, c, nr, nc; o un rango abierto en A1 ("A2:A": de la fila 2 al final, columna A)
  const rango = (r, c, nr = 1, nc = 1) => {
    let abierto = false;
    if (typeof r === 'string') {
      const m = /^A(\d+):A$/.exec(r);
      if (!m) throw new Error('rango A1 no simulado: ' + r);
      abierto = true; r = Number(m[1]); c = 1; nc = 1;
    }
    const filasDe = () => (abierto ? Math.max(filas().length - r + 1, 0) : nr);
    return {
      getValues: () => { cuenta('getValues'); lecturas.push([nombre, 'getValues', filasDe() * nc]);
        return Array.from({ length: filasDe() }, (_, i) => Array.from({ length: nc }, (_, j) => {
          const v = filas()[r - 1 + i]?.[c - 1 + j]; return v === undefined ? '' : v;
        })); },
      getValue: () => { cuenta('getValue'); const v = filas()[r - 1]?.[c - 1]; return v === undefined ? '' : v; },
      setValues: vals => { cuenta('setValues'); revisarFalla(nombre, 'setValues', () =>
        vals.forEach((fila, i) => fila.forEach((v, j) => escribirCelda(r + i, c + j, v)))); },
      setValue: v => { cuenta('setValue'); revisarFalla(nombre, 'setValue', () => escribirCelda(r, c, v)); },
      createTextFinder: txt => {
        cuenta('createTextFinder');
        lecturas.push([nombre, 'textFinder', abierto ? 'A' + r + ':A' : r + ',' + c]);
        // useRegularExpression(true): txt es una expresion regular (la que
        // arma filasDeIds ya trae ^ y $)
        let regex = false;
        const buscar = () => {
          const res = [];
          const re = regex ? new RegExp(String(txt)) : null;
          for (let i = 0; i < filasDe(); i++) {
            const v = filas()[r - 1 + i]?.[c - 1];
            if (v !== undefined && (re ? re.test(String(v)) : String(v) === String(txt))) res.push({ getRow: () => r + i });
          }
          return res;
        };
        const tf = {
          matchEntireCell: () => tf, matchCase: () => tf,
          useRegularExpression: b => { regex = b !== false; return tf; },
          findAll: () => { cuenta('findAll'); return buscar(); },
          findNext: () => { cuenta('findNext'); return buscar()[0] || null; }
        };
        return tf;
      }
    };
  };
  return {
    getLastRow: () => { cuenta('getLastRow'); return filas().length; },
    getLastColumn: () => { cuenta('getLastColumn'); return ancho(); },
    getMaxRows: () => filas().length,
    getMaxColumns: () => ancho(),
    getRange: (...a) => { cuenta('getRange'); return rango(...a); },
    getDataRange: () => { cuenta('getDataRange'); lecturas.push([nombre, 'getDataRange']); return rango(1, 1, filas().length, ancho()); },
    appendRow: fila => { cuenta('appendRow'); revisarFalla(nombre, 'appendRow', () => filas().push(fila.slice()), fila.length); }
  };
}

const ctx = {
  console: { log() {}, warn() {}, error: console.error },
  Logger: { log() {} },
  SpreadsheetApp: {
    openById: () => { cuenta('openById'); return { getSheets: () => Object.keys(hojas).map(n => hoja(n)), getSheetByName: n => {
      cuenta('getSheetByName'); hojasPedidas.push(n);
      if (n === hojaQueFalla) throw new Error('Exception: Service Spreadsheets failed');
      return hojas[n] ? hoja(n) : null;
    } }; },
    flush: () => { cuenta('flush'); revisarFalla('*', 'flush', () => {}); }
  },
  // El bloqueo queda anotado en lecturas (['*', 'waitLock'] y ['*', 'releaseLock']),
  // en orden con las lecturas: asi se prueba que algo se lee antes o dentro del bloqueo
  LockService: { getScriptLock: () => ({ waitLock() { lecturas.push(['*', 'waitLock']); },
    releaseLock() { lecturas.push(['*', 'releaseLock']); } }) },
  PropertiesService: { getScriptProperties: () => ({
    getProperty: k => (k in props ? props[k] : null),
    setProperty: (k, v) => { if (falloProp) throw new Error('Exception: Service error: Properties'); props[k] = v; }
  }) },
  Utilities: {
    sleep: ms => pausas.push(ms),
    base64Decode: t => Buffer.from(String(t), 'base64'),
    newBlob: bytes => ({ bytes }),
    ungzip: blob => ({ getDataAsString: () => require('zlib').gunzipSync(blob.bytes).toString('utf8') }),
    formatDate: (d, zona, formato) => {
      if (formato === 'yyyy-MM-dd') return new Intl.DateTimeFormat('en-CA', { timeZone: zona }).format(d);
      if (formato === 'yyyy-MM') return new Intl.DateTimeFormat('en-CA', { timeZone: zona }).format(d).slice(0, 7);
      // Como Java: 'u' dia de la semana (1 lunes .. 7 domingo), 'd' dia del mes
      if (formato === 'u') return String(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
        .indexOf(new Intl.DateTimeFormat('en-US', { timeZone: zona, weekday: 'short' }).format(d)) + 1);
      if (formato === 'd') return String(Number(new Intl.DateTimeFormat('en-US', { timeZone: zona, day: 'numeric' }).format(d)));
      // Como Java: 'Z' el desplazamiento de la zona en ese instante ("-0300")
      if (formato === 'Z') {
        const nom = new Intl.DateTimeFormat('en-US', { timeZone: zona, timeZoneName: 'longOffset' }).formatToParts(d)
          .find(x => x.type === 'timeZoneName').value;
        const m = /([+-])(\d{2}):(\d{2})/.exec(nom);
        return m ? m[1] + m[2] + m[3] : '+0000';
      }
      // dd/MM/yyyy HH:mm (el texto del descarte, tanda 10)
      if (formato === 'dd/MM/yyyy HH:mm') {
        const pz = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: zona, day: '2-digit', month: '2-digit',
          year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(x => [x.type, x.value]));
        return `${pz.day}/${pz.month}/${pz.year} ${pz.hour}:${pz.minute}`;
      }
      throw new Error('formato no simulado: ' + formato);
    }
  },
  CacheService: { getScriptCache: () => ({
    get: k => (cacheSim.activa && k in cacheSim.datos ? cacheSim.datos[k] : null),
    getAll: ks => { if (cacheSim.getAll) cacheSim.getAll(ks);
      const r = {}; if (cacheSim.activa) ks.forEach(k => { if (k in cacheSim.datos) r[k] = cacheSim.datos[k]; }); return r; },
    put: (k, v) => { if (cacheSim.activa) cacheSim.datos[k] = v; },
    putAll: o => { if (cacheSim.activa) Object.assign(cacheSim.datos, o); },
    remove: k => { delete cacheSim.datos[k]; },
    removeAll: ks => { ks.forEach(k => { delete cacheSim.datos[k]; }); } }) },
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ setMimeType: () => JSON.parse(t) }) }
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(archivo, 'utf8'), ctx);

// ---------- usuarios, clientes, observaciones ----------
const tokens = { vend: { rol: 'vendedor_estandar', cod: 'V1', usr: 'V1' }, vend2: { rol: 'vendedor_estandar', cod: 'V2', usr: 'V2' }, admin: { rol: 'admin', cod: 'ADM', usr: 'ADM' },
  cli: { rol: 'cliente_estandar', cod: '100', usr: '100' }, ofi: { rol: 'oficina', cod: 'OF', usr: 'OF' } };
ctx.verificarToken = t => tokens[t] || null;
ctx.getFinanzasCliente = c => ({ 100: { vendedor: 'V1', nombre: 'Cliente 100', cupoMes: 1000, pgProm3M: 5 },
  200: { vendedor: 'V1', nombre: 'Cliente 200', cupoMes: 0, pgProm3M: 0 },
  999: { vendedor: 'V1', nombre: 'Prueba', cupoMes: 500, pgProm3M: 0 },
  157: { vendedor: 'V1', nombre: 'NUEVO CLIENTE RF', cupoMes: 0, pgProm3M: 0 },
  158: { vendedor: 'V2', nombre: 'NUEVO CLIENTE JG', cupoMes: 0, pgProm3M: 0 } }[c] || null);
// clientes_carrito: el cliente 100 arma pedidos (v48); las pruebas que guardan como cliente usan esa cuenta
ctx.getConfig = () => ({ cuenta_prueba: '999', cuentas_alta: '157,158,159', clientes_carrito: '100' });
ctx.buscarUsuario = c => ({ nombre: 'Usuario ' + c });
// La lectura real de la hoja, para la prueba de la entrega (dejarUnaEntrega)
const getObservacionesReal = ctx.getObservaciones;
ctx.getObservaciones = () => [
  { clave: '113', codigo: '113', texto: 'MERCADERIA EN MAL ESTADO', grupo: 'mercaderia', efecto: 'informativa', activa: true },
  { clave: 'PAGA', codigo: '', texto: 'PAGA TOTAL DE BOLETA', grupo: 'condiciones', efecto: 'informativa', activa: true }];

let nId = 0;
function pedido(n = 3, extra = {}) {
  const lineas = Array.from({ length: n }, (_, i) => ({ sku: 'SKU' + (i + 1), nombre: 'Art ' + (i + 1), cantidad: i + 1,
    listaAplicada: 'D', mecanismo: 'lista_cliente', precioBase: 100, precio: 100, descEfectivo: 0,
    subtotal: 400, origenLinea: '', descuentoLinea: 0 }));
  const bruto = lineas.reduce((a, l) => a + l.subtotal, 0);
  return { id: 'ped-' + (++nId), cliente: '100', lista: 'D', canal: 'app', idOrigen: '', revision: 0,
    totalBruto: bruto, descuentoTotal: 0, descuentoExtra: 0, totalNeto: bruto, descEfectivoGlobal: 0,
    motivo: '', obsLibre: '', observaciones: [], lineas, ...extra };
}
const guardar = (ped, token = 'vend') => ctx.accionGuardarPedido({ token, pedido: JSON.parse(JSON.stringify(ped)) });
const cab = () => hojas.pedidos_cabecera.slice(1);
const lin = id => hojas.pedidos_lineas.slice(1).filter(r => r[0] === id);
const obsDe = id => hojas.pedidos_observaciones.slice(1).filter(r => r[0] === id);
const cabDe = id => cab().filter(r => r[0] === id);
const C = n => ENC_CAB.indexOf(n);

// =====================================================================
if (SOLO_CASO_REAL) {
  // El caso real con el servidor de hoy: cabecera escrita, lineas fallan
  reiniciar();
  const p = pedido(12);
  falla('pedidos_lineas', 'setValues');
  const r1 = guardar(p);
  const r2 = guardar(p);
  console.log('SERVIDOR ACTUAL, caso real:');
  console.log('  1er envío:', JSON.stringify(r1).slice(0, 140));
  console.log('  reintento:', JSON.stringify(r2));
  console.log(`  quedó: ${cabDe(p.id).length} cabecera con cant_lineas ${cabDe(p.id)[0]?.[C('cant_lineas')]}, ${lin(p.id).length} líneas`);
  process.exit(0);
}


// V11. Llamadas a Sheets de un guardado normal (3 lineas) y uno con observaciones
if (CONTAR) {
  for (const [nom, ped0] of [['3 lineas', pedido(3)], ['2 lineas + 1 obs con 2 articulos', pedido(2, { observaciones: [{ clave: '113', items: [{ sku: 'A1', cantidad: 2 }, { sku: 'A2', cantidad: 1 }] }] })]]) {
    reiniciar();
    for (let k = 0; k < 5; k++) guardar(pedido(2));
    llamadas = 0; porOp = {};
    const rr = guardar(ped0);
    const plan = Object.entries(porOp).filter(([k]) => A_LA_PLANILLA.includes(k));
    const loc = Object.entries(porOp).filter(([k]) => !A_LA_PLANILLA.includes(k));
    const suma = l => l.reduce((s, [, n]) => s + n, 0);
    const det = l => l.sort().map(([k, n]) => k + ' ' + n).join(', ');
    console.log(`${archivo} | ${nom} (${rr.ok ? 'ok' : rr.error}): ${llamadas} en total`);
    console.log(`   a la planilla: ${suma(plan)}  [${det(plan)}]`);
    console.log(`   locales:       ${suma(loc)}  [${det(loc)}]`);
    // El reenvio identico (la respuesta se perdio): duplicado sin nada que completar
    llamadas = 0; porOp = {};
    const rd = guardar(ped0);
    const planD = Object.entries(porOp).filter(([k]) => A_LA_PLANILLA.includes(k));
    console.log(`   reenvío (${rd.duplicado ? 'duplicado' : rd.error}): a la planilla ${suma(planD)}  [${det(planD)}]`);
  }
  process.exit(0);
}

// 1. Pedido normal
reiniciar();
let p = pedido(3);
let r = guardar(p);
ver('normal: ok y APP-1', r.ok && r.numero === 'APP-1' && !r.duplicado, JSON.stringify(r));
ver('normal: 3 lineas, orden 1..3', lin(p.id).map(x => x[1]).join() === '1,2,3');
ver('normal: 1 cabecera con 3 lineas', cabDe(p.id).length === 1 && cabDe(p.id)[0][C('cant_lineas')] === 3);
ver('normal: la cabecera se escribe despues de las lineas',
  registro.findIndex(x => x[0] === 'pedidos_cabecera') > registro.findIndex(x => x[0] === 'pedidos_lineas'), JSON.stringify(registro));
ver('normal: la cabecera como el v34: appendRow de 30 y semaforo_base por nombre',
  registro.filter(x => x[0] === 'pedidos_cabecera').map(x => x[1] + (x[2] ? ':' + x[2] : '')).join() === 'appendRow:30,setValue', JSON.stringify(registro));
const f1 = cabDe(p.id)[0];
ver('normal: rol_creador y numero', f1[C('rol_creador')] === 'vendedor_estandar' && f1[C('numero')] === 1);
ver('normal: semaforo_base neto y columnas nuevas vacias', f1[C('semaforo_base')] === 'neto' &&
  (f1[C('desc_total_extra_pct')] ?? '') === '' && (f1[C('intento_impresion')] ?? '') === '');
ver('normal: estado recibido', f1[C('estado')] === 'recibido');
ver('normal: contador guardado', props.ultimo_numero_pedido === '1');
// Semaforo: cupo 1000, lineas de 400: verde, amarillo (800 <= 1000 verde; 1200 <= 1300 amarillo)
ver('semaforo: colores por linea', lin(p.id).map(x => x[13]).join() === 'verde,verde,amarillo', lin(p.id).map(x => x[13]).join());
ver('semaforo: cabecera (peor, verde, amarillo, excedente)', f1[C('semaforo')] === 'amarillo' && f1[C('verde')] === 800 &&
  f1[C('amarillo')] === 400 && f1[C('excedente')] === 200 && f1[C('cupo')] === 1000);
ver('totales: bruto y neto', f1[C('total_bruto')] === 1200 && f1[C('total_neto')] === 1200);

// 2. Descuento extra, en su columna por nombre
p = pedido(2, { descuentoTotal: 7, descuentoExtra: 5, totalNeto: 700 });
r = guardar(p);
ver('desc extra: APP-2 y desc_total_extra_pct = 5', r.numero === 'APP-2' && cabDe(p.id)[0][C('desc_total_extra_pct')] === 5);

// 3. Reenvio identico (respuesta perdida): duplicado, sin escribir nada
const escrituras = () => registro.filter(x => x[1] !== 'flush' && x[0] !== 'registro_guardados').length;
const antes = escrituras();
r = guardar(p);
ver('duplicado completo: duplicado true, mismo numero, sin completadas', r.ok && r.duplicado && r.numero === 'APP-2' && !r.completadas, JSON.stringify(r));
ver('duplicado completo: no escribe nada', escrituras() === antes);

// 4. Total distinto con el mismo id
r = guardar({ ...p, totalNeto: 999 });
ver('id_con_otro_contenido como hoy', !r.ok && r.error === 'id_con_otro_contenido' && r.numero === 'APP-2');

// 5. Falla transitoria en las lineas (antes de escribir): reintenta y sale bien
reiniciar();
p = pedido(3);
falla('pedidos_lineas', 'setValues');
r = guardar(p);
ver('falla transitoria: ok', r.ok && r.numero === 'APP-1', JSON.stringify(r));
ver('falla transitoria: 3 lineas, sin duplicar', lin(p.id).length === 3);
ver('falla transitoria: una pausa de 1 s', JSON.stringify(pausas) === '[1000]');

// 6. Google informa falla aunque escribio (lineas): el reintento no duplica
reiniciar();
p = pedido(3);
falla('pedidos_lineas', 'setValues', { escribe: true });
r = guardar(p);
ver('falla ambigua en lineas: ok y 3 lineas (no 6)', r.ok && lin(p.id).length === 3, lin(p.id).length);

// 7. Falla ambigua al confirmar la cabecera (flush): una sola cabecera
reiniciar();
p = pedido(3);
falla('pedidos_cabecera', 'appendRow', { escribe: true });
r = guardar(p);
ver('falla ambigua en cabecera: ok y 1 cabecera', r.ok && cabDe(p.id).length === 1, JSON.stringify(r));
reiniciar();
p = pedido(2);
falla('*', 'flush', { veces: 1 });
r = guardar(p);
ver('falla en flush: ok, 2 lineas y 1 cabecera', r.ok && lin(p.id).length === 2 && cabDe(p.id).length === 1);

// 8. Falla persistente en la cabecera: error, sin cabecera, sin consumir numero
reiniciar();
const previo = pedido(1);
guardar(previo);                                   // APP-1
p = pedido(3);
falla('pedidos_cabecera', 'appendRow', { veces: 3 });
r = guardar(p);
ver('falla persistente: responde error con el mensaje de Google', !r.ok && /falló al acceder/.test(r.error), JSON.stringify(r));
ver('falla persistente: 3 intentos (pausas 1 s y 2 s)', JSON.stringify(pausas) === '[1000,2000]', JSON.stringify(pausas));
ver('falla persistente: sin cabecera, lineas escritas', cabDe(p.id).length === 0 && lin(p.id).length === 3);
ver('falla persistente: el contador no avanza', props.ultimo_numero_pedido === '1');
r = guardar(p);
ver('reintento de la app: ok, no duplicado, APP-2', r.ok && !r.duplicado && r.numero === 'APP-2', JSON.stringify(r));
ver('reintento de la app: 3 lineas (no 6) y 1 cabecera', lin(p.id).length === 3 && cabDe(p.id).length === 1);

// 9. Error que no es transitorio: no se reintenta
reiniciar();
p = pedido(2);
falla('pedidos_lineas', 'setValues', { msg: 'Exception: Las coordenadas del rango están fuera de las dimensiones de la hoja.' });
r = guardar(p);
ver('error no transitorio: sin pausas, error y sin cabecera', !r.ok && pausas.length === 0 && cabDe(p.id).length === 0, JSON.stringify(r));

// 10. EL CASO REAL: cabecera escrita por el servidor viejo, 0 de 12 lineas
reiniciar();
p = pedido(12);
guardar(pedido(1));                                // APP-1, para tener numeracion
hojas.pedidos_lineas = hojas.pedidos_lineas.filter((x, i) => i === 0 || true);
const filaVieja = Array(30).fill('');
Object.assign(filaVieja, { [C('id_pedido')]: p.id, [C('cliente')]: '100', [C('cant_lineas')]: 12,
  [C('total_neto')]: p.totalNeto, [C('estado')]: 'recibido', [C('rol_creador')]: 'vendedor_estandar', [C('numero')]: 2 });
hojas.pedidos_cabecera.push(filaVieja);
props.ultimo_numero_pedido = '2';
r = guardar(p);
ver('caso real: ok, duplicado, APP-2 y completadas 12', r.ok && r.duplicado && r.numero === 'APP-2' && r.completadas === 12, JSON.stringify(r));
ver('caso real: 12 lineas, orden 1..12', lin(p.id).length === 12 && lin(p.id).map(x => x[1]).join() === Array.from({ length: 12 }, (_, i) => i + 1).join());
r = guardar(p);
ver('caso real: otro reintento ya no completa nada', r.ok && r.duplicado && !r.completadas && lin(p.id).length === 12);

// 11. Cabecera con 1 de 3 lineas: completa las 2 que faltan
reiniciar();
p = pedido(3);
guardar(p);
hojas.pedidos_lineas.splice(2, 2);                 // quedan la 1 sola
r = guardar(p);
ver('parcial: completadas 2 y lineas 1..3 sin repetir', r.completadas === 2 && lin(p.id).map(x => x[1]).sort().join() === '1,2,3', JSON.stringify(r));

// 12. Lineas huerfanas con otro contenido: no escribe nada
reiniciar();
p = pedido(3);
hojas.pedidos_lineas.push([p.id, 1, 'OTRO', 'x', 1]);
const antesL = hojas.pedidos_lineas.length;
r = guardar(p);
ver('huerfanas con otro articulo: lineas_con_otro_contenido', !r.ok && r.error === 'lineas_con_otro_contenido', JSON.stringify(r));
ver('huerfanas con otro articulo: sin cabecera ni lineas nuevas', cabDe(p.id).length === 0 && hojas.pedidos_lineas.length === antesL);
hojas.pedidos_lineas.push([p.id + 'x', 1, 'SKU1', 'x', 1]);   // id parecido no cuenta
reiniciar(); p = pedido(2); hojas.pedidos_lineas.push([p.id + '0', 1, 'OTRO', 'x', 9]);
r = guardar(p);
ver('otro id que empieza igual no se toma como del pedido', r.ok && lin(p.id).length === 2);

// 13. Cliente de prueba: numeracion PRU aparte
reiniciar();
guardar(pedido(1));                                // APP-1
r = guardar(pedido(1, { cliente: '999' }));
ver('prueba: PRU-1 y no toca el contador real', r.ok && r.prueba && r.numero === 'PRU-1' && props.ultimo_numero_pedido === '1' && props.ultimo_numero_prueba === '1', JSON.stringify(r));
r = guardar(pedido(1));
ver('real despues de prueba: APP-2', r.numero === 'APP-2');
const pp = pedido(1, { cliente: '999' });
falla('pedidos_cabecera', 'appendRow', { veces: 3 });
guardar(pp);
ver('prueba con falla: no consume PRU', props.ultimo_numero_prueba === '1');
r = guardar(pp);
ver('prueba reintento: PRU-2', r.numero === 'PRU-2', JSON.stringify(r));

// 14. Solo observaciones (sin lineas)
reiniciar();
p = pedido(0, { observaciones: [{ clave: 'PAGA', items: [] }], totalBruto: 0, totalNeto: 0 });
r = guardar(p);
ver('solo obs: ok, 0 lineas, 1 fila de obs, cant_lineas 0', r.ok && lin(p.id).length === 0 && obsDe(p.id).length === 1 &&
  cabDe(p.id)[0][C('cant_lineas')] === 0, JSON.stringify(r));
ver('solo obs: motivo_obs con el resumen', cabDe(p.id)[0][C('motivo_obs')] === 'PAGA TOTAL DE BOLETA');
r = guardar(p);
ver('solo obs: reenvio duplicado sin filas de mas', r.duplicado && obsDe(p.id).length === 1);

// 15. Observacion con articulos y falla ambigua al escribirlas: sin duplicar
reiniciar();
p = pedido(2, { observaciones: [{ clave: '113', items: [{ sku: 'A1', cantidad: 2 }, { sku: 'A2', cantidad: 1 }] }] });
falla('pedidos_observaciones', 'setValues', { escribe: true });
r = guardar(p);
ver('obs con articulos y falla ambigua: 2 filas (no 4)', r.ok && obsDe(p.id).length === 2, obsDe(p.id).length);
ver('obs: numero APP-1 en la fila', obsDe(p.id).every(x => x[3] === 'APP-1'));

// 16. Obs escritas, cabecera falla, otro pedido toma el numero: se corrige el numero de las obs
reiniciar();
p = pedido(1, { observaciones: [{ clave: 'PAGA', items: [] }] });
falla('pedidos_cabecera', 'appendRow', { veces: 3 });
guardar(p);                                        // obs escritas con APP-1, sin cabecera
ver('obs huerfanas con APP-1', obsDe(p.id)[0][3] === 'APP-1');
guardar(pedido(1));                                // otro pedido toma APP-1
r = guardar(p);
ver('reintento: APP-2 y las obs corregidas a APP-2, sin duplicar', r.numero === 'APP-2' && obsDe(p.id).length === 1 && obsDe(p.id)[0][3] === 'APP-2', JSON.stringify(obsDe(p.id)));

// 17. Falla al guardar el contador: el pedido ya esta, se responde ok
reiniciar();
falloProp = true;
p = pedido(1);
r = guardar(p);
ver('contador que falla: ok igual', r.ok && r.numero === 'APP-1' && cabDe(p.id).length === 1);
falloProp = false;
r = guardar(pedido(1));
ver('el resguardo por la hoja evita repetir el numero', r.numero === 'APP-2');

// 18. Pedido del cliente: rol_creador cliente_estandar
reiniciar();
p = pedido(2);
r = guardar(p, 'cli');
ver('cliente: rol_creador cliente_estandar y usuario = cuenta', r.ok && cabDe(p.id)[0][C('rol_creador')] === 'cliente_estandar' && cabDe(p.id)[0][C('usuario')] === '100');

// 19. Rechazos de antes de escribir: igual que hoy, sin escribir nada
reiniciar();
ver('rechazo: pedido vacio', guardar(pedido(0)).error === 'pedido_vacio');
ver('rechazo: cliente de otro vendedor', ctx.accionGuardarPedido({ token: 'vend', pedido: { ...pedido(1), cliente: '555' } }).error === 'cliente_no_encontrado');
ver('rechazo: nada escrito', registro.filter(x => x[1] !== 'flush').length === 0);

// 20. pedidos_para_imprimir: anulados fuera, en cualquier forma de escribirlo
reiniciar();
const pedidosImp = ['recibido', 'anulado', 'Anulado: incompleto', '  ANULADO por oficina', 'anulación pedida'].map(est => {
  const x = pedido(1); guardar(x); cabDe(x.id)[0][C('estado')] = est; return x.id;
});
const imp = ctx.accionPedidosParaImprimir({ token: 'ofi', modo: 'pendientes' });
const vistos = new Set(imp.pedidos.map(x => x.id));
ver('imprimir: se ven "recibido" y "anulación pedida"', vistos.has(pedidosImp[0]) && vistos.has(pedidosImp[4]), JSON.stringify(imp.error));
ver('imprimir: no se ven anulado / Anulado: / ANULADO', !vistos.has(pedidosImp[1]) && !vistos.has(pedidosImp[2]) && !vistos.has(pedidosImp[3]));
ver('imprimir: trae las lineas', imp.pedidos.find(x => x.id === pedidosImp[0]).lineas.length === 1);
cabDe(pedidosImp[2])[0][C('impreso')] = 'SI';
const impr = ctx.accionPedidosParaImprimir({ token: 'ofi', modo: 'impresos' });
ver('imprimir: un anulado impreso tampoco sale en Impresos', !impr.pedidos.some(x => x.id === pedidosImp[2]));

// 21. pedidos_pendientes: anulados fuera; una revision anulada libera al original
reiniciar();
const delCli = pedido(1); guardar(delCli, 'cli');
const delCli2 = pedido(1); guardar(delCli2, 'cli');
const delCli3 = pedido(1); guardar(delCli3, 'cli');
const rev = pedido(1, { idOrigen: delCli.id, revision: 1 }); guardar(rev);
const rev2 = pedido(1, { idOrigen: delCli2.id, revision: 1 }); guardar(rev2);
cabDe(rev2.id)[0][C('estado')] = 'Anulado - incompleto';
cabDe(delCli3.id)[0][C('estado')] = 'anulado';
const pend = ctx.accionPedidosPendientes({ token: 'vend' });
const ids = pend.pedidos.map(x => x.id);
ver('pendientes: el revisado no aparece', !ids.includes(delCli.id), JSON.stringify(ids));
ver('pendientes: con la revision anulada vuelve a aparecer', ids.includes(delCli2.id));
ver('pendientes: el del cliente anulado no aparece', !ids.includes(delCli3.id));

// ===================== casos nuevos del v36 =====================
const reg = () => hojas.registro_guardados.slice(1);
const regDe = id => reg().filter(r => r[1] === id);
const filaDe = id => hojas.pedidos_cabecera.findIndex(r => r[0] === id) + 1;   // fila de la hoja (1 = encabezado)
const antesNuevos = ok + fallas;

// V1. Cabecera fantasma una vez: la segunda pasada la escribe
reiniciar();
p = pedido(3);
falla('pedidos_cabecera', 'appendRow', { fantasma: true });
r = guardar(p);
ver('V1 cabecera fantasma una vez: ok APP-1, 1 cabecera, 3 lineas', r.ok && r.numero === 'APP-1' && cabDe(p.id).length === 1 && lin(p.id).length === 3, JSON.stringify(r));
ver('V1 numero consumido y registro ok', props.ultimo_numero_pedido === '1' && regDe(p.id)[0]?.[7] === 'ok', JSON.stringify(regDe(p.id)));

// V2. Cabecera fantasma siempre: error, sin numero; el reintento de la app lo guarda
reiniciar();
guardar(pedido(1));                                 // APP-1
p = pedido(3);
falla('pedidos_cabecera', 'appendRow', { fantasma: true, veces: 99 });
r = guardar(p);
ver('V2 cabecera fantasma siempre: verificacion_fallida', !r.ok && r.error === 'verificacion_fallida', JSON.stringify(r));
ver('V2 no consume el numero', props.ultimo_numero_pedido === '1');
ver('V2 sin cabecera y las lineas quedan (3, sin duplicar)', cabDe(p.id).length === 0 && lin(p.id).length === 3);
ver('V2 registro: error sin cabecera, con APP-2 calculado', regDe(p.id)[0]?.[7] === 'error: sin cabecera' && regDe(p.id)[0]?.[2] === 'APP-2', JSON.stringify(regDe(p.id)));
inyectar = [];
r = guardar(p);
ver('V2 reintento de la app: ok APP-2, 1 cabecera, 3 lineas', r.ok && !r.duplicado && r.numero === 'APP-2' && cabDe(p.id).length === 1 && lin(p.id).length === 3, JSON.stringify(r));
ver('V2 ahora si consume el numero', props.ultimo_numero_pedido === '2');

// V3. Lineas fantasma
reiniciar();
p = pedido(3);
falla('pedidos_lineas', 'setValues', { fantasma: true });
r = guardar(p);
ver('V3 lineas fantasma una vez: ok y 3 lineas', r.ok && lin(p.id).length === 3, JSON.stringify(r));
reiniciar();
p = pedido(3);
falla('pedidos_lineas', 'setValues', { fantasma: true, veces: 99 });
r = guardar(p);
ver('V3 lineas fantasma siempre: verificacion_fallida, sin numero', !r.ok && r.error === 'verificacion_fallida' && !props.ultimo_numero_pedido, JSON.stringify(r));
ver('V3 registro: lineas 0 de 3', regDe(p.id)[0]?.[7] === 'error: lineas 0 de 3', JSON.stringify(regDe(p.id)));
ver('V3 la cabecera quedo escrita (el reintento la reconoce)', cabDe(p.id).length === 1);
inyectar = [];
r = guardar(p);
ver('V3 reintento: duplicado que completa las 3 lineas', r.ok && r.duplicado && r.completadas === 3 && lin(p.id).length === 3, JSON.stringify(r));

// V4. Observaciones fantasma
reiniciar();
p = pedido(1, { observaciones: [{ clave: '113', items: [{ sku: 'A1', cantidad: 2 }, { sku: 'A2', cantidad: 1 }] }] });
falla('pedidos_observaciones', 'setValues', { fantasma: true });
r = guardar(p);
ver('V4 obs fantasma una vez: ok y 2 filas de obs', r.ok && obsDe(p.id).length === 2, JSON.stringify(r));
reiniciar();
p = pedido(0, { observaciones: [{ clave: 'PAGA', items: [] }], totalBruto: 0, totalNeto: 0 });
falla('pedidos_observaciones', 'setValues', { fantasma: true, veces: 99 });
r = guardar(p);
ver('V4 solo obs, obs fantasma siempre: error y registro obs 0 de 1', !r.ok && r.error === 'verificacion_fallida' && regDe(p.id)[0]?.[7] === 'error: obs 0 de 1', JSON.stringify(regDe(p.id)));
reiniciar();
p = pedido(0, { observaciones: [{ clave: 'PAGA', items: [] }], totalBruto: 0, totalNeto: 0 });
r = guardar(p);
ver('V4 solo obs normal: ok, 0 lineas, 1 obs, registro ok', r.ok && lin(p.id).length === 0 && obsDe(p.id).length === 1 && regDe(p.id)[0]?.[7] === 'ok');

// V5. Duplicado con lineas que no se pueden completar
reiniciar();
p = pedido(3);
guardar(p);
hojas.pedidos_lineas.splice(1, 3);                 // se pierden las 3
falla('pedidos_lineas', 'setValues', { fantasma: true, veces: 99 });
r = guardar(p);
ver('V5 duplicado sin poder completar: verificacion_fallida', !r.ok && r.error === 'verificacion_fallida', JSON.stringify(r));
ver('V5 registro: lineas 0 de 3 con el numero guardado', regDe(p.id).at(-1)?.[7] === 'error: lineas 0 de 3' && regDe(p.id).at(-1)?.[2] === 'APP-1');

// V6. Forma de la cabecera y fila correcta aunque haya contenido mas abajo
reiniciar();
p = pedido(2, { descuentoTotal: 7, descuentoExtra: 5, totalNeto: 700 });
hojas.pedidos_cabecera.push(Array(32).fill('').concat(['nota suelta']));
r = guardar(p);
const fc = hojas.pedidos_cabecera[filaDe(p.id) - 1];
ver('V6 appendRow de 30 valores', registro.some(x => x[0] === 'pedidos_cabecera' && x[1] === 'appendRow' && x[2] === 30));
ver('V6 semaforo_base y desc_total_extra_pct en la fila del pedido', fc[C('semaforo_base')] === 'neto' && fc[C('desc_total_extra_pct')] === 5);
ver('V6 la fila de la nota suelta no se toca', hojas.pedidos_cabecera[1][C('semaforo_base')] === '' && hojas.pedidos_cabecera[1][32] === 'nota suelta');
ver('V6 registro: fila_cabecera = la fila real del pedido', regDe(p.id)[0]?.[6] === filaDe(p.id) && filaDe(p.id) === 3, JSON.stringify([regDe(p.id)[0]?.[6], filaDe(p.id)]));

// V7. Registro de guardados
reiniciar();
p = pedido(3);
r = guardar(p);
const g = regDe(p.id)[0] || [];
ver('V7 una fila con las 10 columnas', regDe(p.id).length === 1 && g.length === 10);
ver('V7 valores: fecha, id, numero, cuenta, lineas, neto, fila, ok, version, duracion', Object.prototype.toString.call(g[0]) === '[object Date]' && g[1] === p.id && g[2] === 'APP-1' && g[3] === '100' &&
  g[4] === 3 && g[5] === 1200 && g[6] === filaDe(p.id) && g[7] === 'ok' && /^v\d+-/.test(g[8]) && typeof g[9] === 'number' && g[9] >= 0, JSON.stringify(g));
guardar(p);
ver('V7 reenvio: "duplicado"', regDe(p.id).at(-1)?.[7] === 'duplicado');
guardar({ ...p, totalNeto: 1 });
ver('V7 otro contenido: "id_con_otro_contenido"', regDe(p.id).at(-1)?.[7] === 'id_con_otro_contenido');
const pe = pedido(1);
falla('pedidos_cabecera', 'appendRow', { veces: 3 });
guardar(pe);
ver('V7 error de Google: "error: ..." con el mensaje', /^error: .*falló al acceder/.test(regDe(pe.id)[0]?.[7] || ''), JSON.stringify(regDe(pe.id)));
const ph = pedido(2);
hojas.pedidos_lineas.push([ph.id, 1, 'OTRO', 'x', 1]);
guardar(ph);
ver('V7 lineas_con_otro_contenido registrado', regDe(ph.id)[0]?.[7] === 'lineas_con_otro_contenido');
const filasReg = reg().length;
guardar(pedido(0));
ver('V7 rechazo antes del bloqueo (pedido vacio): sin registro', reg().length === filasReg);
// Sin la hoja
reiniciar();
delete hojas.registro_guardados;
p = pedido(2);
r = guardar(p);
ver('V7 sin la hoja: ok y sin errores', r.ok && r.numero === 'APP-1' && cabDe(p.id).length === 1);
// La escritura del registro falla
reiniciar();
falla('registro_guardados', 'appendRow', { veces: 99 });
p = pedido(2);
r = guardar(p);
ver('V7 registro que falla al escribir: ok igual', r.ok && r.numero === 'APP-1' && cabDe(p.id).length === 1 && props.ultimo_numero_pedido === '1');
// Falla el flush del registro (el ultimo flush del guardado)
reiniciar();
let flushes = 0;
{ const f0 = ctx.SpreadsheetApp.flush; ctx.SpreadsheetApp.flush = () => { flushes++; f0(); }; guardar(pedido(1)); ctx.SpreadsheetApp.flush = f0; }
reiniciar();
falla('*', 'flush', { saltar: flushes - 1, msg: 'Exception: Service error: Spreadsheets' });
p = pedido(1);
r = guardar(p);
ver('V7 flush del registro que falla: ok igual, con cabecera', r.ok && cabDe(p.id).length === 1 && inyectar[0].veces === 0, JSON.stringify([r, flushes]));

// V8. pedidos_para_imprimir: lineas sin cabecera
reiniciar();
const conCab = pedido(1); guardar(conCab);
const anul = pedido(1); guardar(anul); cabDe(anul.id)[0][C('estado')] = 'anulado';
const deCli = pedido(1); guardar(deCli, 'cli');
const prue = pedido(1, { cliente: '999' }); guardar(prue);
hojas.pedidos_lineas.push(['huerf-1', 1, 'S', 'x', 1], ['huerf-1', 2, 'S', 'x', 1], ['huerf-2', 1, 'S', 'x', 1]);
const sc = t => ctx.accionPedidosParaImprimir({ token: t, modo: 'pendientes' });
const so = sc('ofi'), sa = sc('admin'), sv = sc('vend');
ver('V8 oficina: 2 pedidos sin cabecera con su cantidad de lineas', so.lineasSinCabecera?.total === 2 &&
  JSON.stringify(so.lineasSinCabecera.pedidos) === '[{"id":"huerf-1","lineas":2},{"id":"huerf-2","lineas":1}]', JSON.stringify(so.lineasSinCabecera));
ver('V8 admin tambien', sa.lineasSinCabecera?.total === 2);
ver('V8 vendedor no lo recibe', sv.ok && !('lineasSinCabecera' in sv));
ver('V8 con cabecera (anulado, del cliente, prueba) no cuentan', !so.lineasSinCabecera.pedidos.some(x => [conCab.id, anul.id, deCli.id, prue.id].includes(x.id)));
ver('V8 tambien en Impresos', ctx.accionPedidosParaImprimir({ token: 'ofi', modo: 'impresos' }).lineasSinCabecera?.total === 2);
for (let k = 3; k <= 25; k++) hojas.pedidos_lineas.push(['huerf-' + k, 1, 'S', 'x', 1]);
const tope = sc('ofi').lineasSinCabecera;
ver('V8 tope de 20 ids, total real 25', tope.total === 25 && tope.pedidos.length === 20);
reiniciar();
guardar(pedido(2));
ver('V8 sin huerfanas: total 0', sc('ofi').lineasSinCabecera?.total === 0 && sc('ofi').lineasSinCabecera.pedidos.length === 0);
console.log(`Casos nuevos del v36: ${ok + fallas - antesNuevos}`);

// V12. Optimizaciones del v36b (solo si el servidor las tiene)
if (typeof ctx.guardarFaltantes === 'function') {
  const antes12 = ok + fallas;
  const medir = f => { llamadas = 0; porOp = {}; const res = f(); const plan = Object.entries(porOp)
    .filter(([k]) => A_LA_PLANILLA.includes(k)).reduce((s, [, n]) => s + n, 0); return { res, plan, op: { ...porOp } }; };
  reiniciar();
  for (let k = 0; k < 3; k++) guardar(pedido(2));
  p = pedido(3);
  let m = medir(() => guardar(p));
  ver('V12 pedido de 3 lineas: 13 llamadas a la planilla o menos', m.res.ok && m.plan <= 13, JSON.stringify(m.op));
  ver('V12 dos flush: uno antes de verificar y uno antes de responder', m.op.flush === 2, JSON.stringify(m.op));
  ver('V12 la cabecera se lee una sola vez de entrada (getDataRange), sin getLastColumn', m.op.getDataRange === 1 && !m.op.getLastColumn);
  ver('V12 el numero sale de esa lectura: sin leer la columna numero aparte', (m.op.getValues || 0) <= 2);
  ver('V12 la verificacion relee cabecera y lineas despues del flush',
    registro.map(x => x[1]).lastIndexOf('flush') > registro.findIndex(x => x[0] === 'pedidos_cabecera' && x[1] === 'appendRow'));
  m = medir(() => guardar(p));
  ver('V12 reenvio identico: duplicado con 6 llamadas o menos y un solo flush (el final)', m.res.duplicado && m.plan <= 6 && m.op.flush === 1, JSON.stringify(m.op));
  // Falla transitoria en el flush despues de escribir todo: el reintento relee
  // (incluida la cabecera) y no duplica nada
  reiniciar();
  p = pedido(3);
  falla('*', 'flush', { msg: 'Exception: Service error: Spreadsheets' });
  r = guardar(p);
  ver('V12 falla en el flush unico: ok, 1 cabecera y 3 lineas', r.ok && cabDe(p.id).length === 1 && lin(p.id).length === 3, JSON.stringify(r));
  // Las columnas por nombre que fallan despues de verificar no cambian la respuesta
  reiniciar();
  p = pedido(2);
  falla('pedidos_cabecera', 'setValue', { msg: 'Exception: Las coordenadas del rango no son validas' });
  r = guardar(p);
  ver('V12 columnas por nombre que fallan: ok igual, numero consumido, registro ok', r.ok && props.ultimo_numero_pedido === '1' && regDe(p.id)[0]?.[7] === 'ok', JSON.stringify(r));
  // El flush final que falla no cambia la respuesta
  reiniciar();
  let fl = 0;
  { const f0 = ctx.SpreadsheetApp.flush; ctx.SpreadsheetApp.flush = () => { fl++; f0(); }; guardar(pedido(1)); ctx.SpreadsheetApp.flush = f0; }
  reiniciar();
  falla('*', 'flush', { saltar: fl - 1, veces: 1, msg: 'Exception: Service error: Spreadsheets' });
  p = pedido(1);
  r = guardar(p);
  ver('V12 flush final que falla: ok igual', r.ok && cabDe(p.id).length === 1 && inyectar[0].veces === 0, JSON.stringify(r));
  console.log(`Casos de optimizacion (v36b): ${ok + fallas - antes12}`);
}

// V13. Clientes nuevos (altas): cuenta puente, ALTA-n, bandeja, hoja de alta y asignacion de cuenta
{
  const antes13 = ok + fallas;
  const COLA = ENC_ALTAS;
  const A = n => COLA.indexOf(n);
  const altaDe = id => hojas.altas_clientes.slice(1).filter(r => r[0] === id);
  const datos = (formula = 'E', extra = {}) => ({ comercio: 'Ferretería El Tornillo', apellido: 'Gómez', contacto: 'Juan',
    domicilio: 'San Martín 123', localidad: 'Rafaela', telefono: '3492 555555', horario: '8 a 12 y 16 a 20', formula, ...extra });
  const pedAlta = (n = 2, extra = {}) => pedido(n, { cliente: '157', lista: 'E', alta: datos('E'), ...extra });
  const escr = () => registro.filter(x => x[1] !== 'flush' && x[0] !== 'registro_guardados').length;

  // Rechazos antes de escribir
  reiniciar();
  ver('A1 cuenta puente sin datos del comercio: faltan_datos_alta', guardar(pedido(1, { cliente: '157', lista: 'E' })).error === 'faltan_datos_alta');
  ver('A1 datos incompletos (sin telefono): datos_alta_incompletos', guardar(pedAlta(1, { alta: datos('E', { telefono: '  ' }) })).error === 'datos_alta_incompletos');
  ver('A1 formula distinta de la lista del pedido: formula_alta_invalida', guardar(pedAlta(1, { alta: datos('D') })).error === 'formula_alta_invalida');
  ver('A1 formula que no existe: formula_alta_invalida', guardar(pedAlta(1, { lista: 'Z', alta: datos('Z') })).error === 'formula_alta_invalida');
  ver('A1 datos de alta en una cuenta normal: alta_no_permitida', guardar(pedido(1, { alta: datos('D'), lista: 'D' })).error === 'alta_no_permitida');
  ver('A1 cuenta puente de otro vendedor: cliente_de_otro_vendedor', guardar(pedAlta(1, { cliente: '158' })).error === 'cliente_de_otro_vendedor');
  ver('A1 rechazos: nada escrito', escr() === 0);

  // Alta valida
  reiniciar();
  let pa = pedAlta(3, { observaciones: [{ clave: 'PAGA', items: [] }] });
  let r = guardar(pa);
  const fa = cabDe(pa.id)[0] || [];
  ver('A2 alta: ok, ALTA-1 y alta true', r.ok && r.numero === 'ALTA-1' && r.alta === true && !r.duplicado, JSON.stringify(r));
  ver('A2 cabecera: cuenta puente, comercio, falta_cuenta, numero = ALTA-1 (sin APP)', fa[C('cliente')] === '157' && fa[C('nombre_cliente')] === 'Ferretería El Tornillo' &&
    fa[C('estado')] === 'falta_cuenta' && fa[C('numero')] === 'ALTA-1' && fa[C('alta')] === 'ALTA-1', JSON.stringify(fa));
  ver('A2 semaforo rojo (sin cupo) y lista E', fa[C('semaforo')] === 'rojo' && fa[C('cupo')] === 0 && fa[C('lista')] === 'E' &&
    lin(pa.id).every(x => x[13] === 'rojo'));
  ver('A2 lineas y observacion escritas (obs con ALTA-1)', lin(pa.id).length === 3 && obsDe(pa.id).length === 1 && obsDe(pa.id)[0][3] === 'ALTA-1');
  const fal = altaDe(pa.id)[0] || [];
  ver('A2 fila de altas_clientes con los datos del comercio', fal[A('alta')] === 'ALTA-1' && fal[A('vendedor')] === 'V1' && fal[A('cuenta_puente')] === '157' &&
    fal[A('comercio')] === 'Ferretería El Tornillo' && fal[A('telefono')] === '3492 555555' && fal[A('formula')] === 'E' && fal[A('total_neto')] === 1200 &&
    fal[A('cuenta_asignada')] === '' && fal.length === COLA.length, JSON.stringify(fal));
  ver('A2 la fila del alta va antes que la cabecera', registro.findIndex(x => x[0] === 'altas_clientes') < registro.findIndex(x => x[0] === 'pedidos_cabecera'));
  ver('A2 no consume numero APP; si el de altas', !props.ultimo_numero_pedido && props.ultimo_numero_alta === '1');
  ver('A2 registro: ALTA-1, "ok, alta sin cuenta"', regDe(pa.id)[0]?.[2] === 'ALTA-1' && regDe(pa.id)[0]?.[7] === 'ok, alta sin cuenta');
  r = guardar(pa);
  ver('A2 reenvio: duplicado con ALTA-1 y alta true, sin escribir', r.ok && r.duplicado && r.numero === 'ALTA-1' && r.alta === true && altaDe(pa.id).length === 1);
  ver('A2 un pedido normal despues: APP-1 (la numeracion no se movio)', guardar(pedido(1)).numero === 'APP-1');
  ver('A2 la segunda alta: ALTA-2', guardar(pedAlta(1)).numero === 'ALTA-2');

  // Texto que empieza con = + - @: queda como texto
  reiniciar();
  const ps = pedAlta(1, { alta: datos('E', { comercio: '=HIPERVINCULO("x")', telefono: '+54 9 3492 555555' }) });
  guardar(ps);
  ver('A3 comercio y telefono que empiezan con = o +: con apostrofo (texto)', altaDe(ps.id)[0]?.[A('comercio')] === "'=HIPERVINCULO(\"x\")" &&
    altaDe(ps.id)[0]?.[A('telefono')] === "'+54 9 3492 555555" && cabDe(ps.id)[0][C('nombre_cliente')] === "'=HIPERVINCULO(\"x\")");

  // Fila del alta "fantasma"
  reiniciar();
  pa = pedAlta(2);
  falla('altas_clientes', 'appendRow', { fantasma: true });
  r = guardar(pa);
  ver('A4 fila del alta fantasma una vez: ok y 1 fila', r.ok && altaDe(pa.id).length === 1 && cabDe(pa.id).length === 1, JSON.stringify(r));
  reiniciar();
  pa = pedAlta(2);
  falla('altas_clientes', 'appendRow', { fantasma: true, veces: 99 });
  r = guardar(pa);
  ver('A4 siempre: verificacion_fallida, sin consumir ALTA, registro "sin datos del alta"', !r.ok && r.error === 'verificacion_fallida' &&
    !props.ultimo_numero_alta && /sin datos del alta/.test(regDe(pa.id)[0]?.[7] || ''), JSON.stringify([r, regDe(pa.id)[0]?.[7]]));
  inyectar = [];
  r = guardar(pa);
  ver('A4 reintento de la app: duplicado que completa la fila del alta', r.ok && r.duplicado && r.numero === 'ALTA-1' && altaDe(pa.id).length === 1, JSON.stringify(r));
  reiniciar();
  const pfa = pedAlta(1);
  falla('altas_clientes', 'appendRow', { fantasma: true, veces: 99 });
  guardar(pfa);
  inyectar = [];
  ver('A4 otra alta mientras la fallida espera su reintento: ALTA-2 (no repite el numero)', guardar(pedAlta(1)).numero === 'ALTA-2');
  ver('A4 la fallida reintenta y conserva su ALTA-1', guardar(pfa).numero === 'ALTA-1' && altaDe(pfa.id)[0]?.[A('alta')] === 'ALTA-1');
  reiniciar();
  delete hojas.altas_clientes;
  ver('A4 sin la hoja altas_clientes: faltan_columnas_alta, sin escribir', guardar(pedAlta(1)).error === 'faltan_columnas_alta' && escr() === 0);

  // Bandeja
  reiniciar();
  const pAlta = pedAlta(2, { observaciones: [{ clave: 'PAGA', items: [] }] }); guardar(pAlta);
  const pNorm = pedido(1); guardar(pNorm);
  const imp = t => ctx.accionPedidosParaImprimir({ token: t, modo: 'pendientes' });
  let bo = imp('ofi').pedidos.find(x => x.id === pAlta.id);
  ver('A5 bandeja: falta cuenta, numero ALTA-1, alta ALTA-1', bo?.faltaCuenta === true && bo.numero === 'ALTA-1' && bo.alta === 'ALTA-1', JSON.stringify(bo && { n: bo.numero, f: bo.faltaCuenta }));
  ver('A5 bandeja: datos del comercio y hoja sin imprimir', bo?.datosAlta?.comercio === 'Ferretería El Tornillo' && bo.datosAlta.formula === 'E' &&
    bo.datosAlta.horario === '8 a 12 y 16 a 20' && bo.datosAlta.impresa === false && bo.datosAlta.cuentaPuente === '157', JSON.stringify(bo?.datosAlta));
  ver('A5 bandeja: trae sus lineas', bo?.lineas.length === 2);
  ver('A5 el normal no tiene datos de alta', imp('ofi').pedidos.find(x => x.id === pNorm.id)?.faltaCuenta === false);
  ver('A5 su vendedor lo ve; otro vendedor no', imp('vend').pedidos.some(x => x.id === pAlta.id) && !imp('vend2').pedidos.some(x => x.id === pAlta.id));
  ver('A5 pedidos de clientes para revisar: no aparece', !ctx.accionPedidosPendientes({ token: 'vend' }).pedidos.some(x => x.id === pAlta.id));

  // No se imprime el pedido
  r = ctx.accionMarcarImpresos({ token: 'ofi', ids: [pAlta.id] });
  ver('A6 marcar impresos: no lo marca (faltaCuenta 1)', r.ok && r.marcados === 0 && r.faltaCuenta === 1 && cabDe(pAlta.id)[0][C('impreso')] === '');
  r = ctx.accionIntentoImpresion({ token: 'ofi', ids: [pAlta.id] });
  ver('A6 intento de impresion: no lo registra (faltaCuenta 1)', r.ok && r.registrados === 0 && r.faltaCuenta === 1);

  // Hoja de alta impresa
  ver('A7 otro vendedor no marca la hoja de alta ajena', ctx.accionMarcarAltaImpresa({ token: 'vend2', ids: [pAlta.id] }).marcados === 0);
  r = ctx.accionMarcarAltaImpresa({ token: 'ofi', ids: [pAlta.id] });
  const fai = altaDe(pAlta.id)[0];
  ver('A7 oficina marca la hoja de alta: SI, fecha y quien', r.ok && r.marcados === 1 && fai[A('impreso')] === 'SI' &&
    Object.prototype.toString.call(fai[A('fecha_impresion')]) === '[object Date]' && fai[A('impreso_por')] === 'OF');
  const primera = fai[A('fecha_impresion')];
  r = ctx.accionMarcarAltaImpresa({ token: 'admin', ids: [pAlta.id] });
  ver('A7 reimprimir: conserva la primera fecha y quien', r.yaMarcados === 1 && altaDe(pAlta.id)[0][A('fecha_impresion')] === primera && altaDe(pAlta.id)[0][A('impreso_por')] === 'OF');
  bo = imp('ofi').pedidos.find(x => x.id === pAlta.id);
  ver('A7 la bandeja muestra quien y cuando imprimio la hoja', bo.datosAlta.impresa === true && bo.datosAlta.impresoPor === 'Usuario OF' && !!bo.datosAlta.fechaImpresion);

  // Asignar la cuenta
  const asig = (t, cuenta, id = pAlta.id) => ctx.accionAsignarCuenta({ token: t, id, cuenta });
  ver('A8 el vendedor no asigna cuentas', asig('vend', '4321').error === 'rol_sin_permiso');
  ver('A8 cuenta con letras: cuenta_invalida', asig('ofi', '43a1').error === 'cuenta_invalida');
  ver('A8 otra cuenta puente: cuenta_puente', asig('ofi', '158').error === 'cuenta_puente');
  ver('A8 la cuenta de prueba: cuenta_prueba', asig('ofi', '999').error === 'cuenta_prueba');
  ver('A8 un id que no existe: no_encontrado', asig('ofi', '4321', 'nada').error === 'no_encontrado');
  ver('A8 un pedido normal (ya tiene cuenta): ya_asignada', asig('ofi', '4321', pNorm.id).error === 'ya_asignada');
  r = asig('ofi', '4321');
  const fc2 = cabDe(pAlta.id)[0];
  ver('A8 asignada: ok, APP-2 (el siguiente) y ALTA-1', r.ok && r.numero === 'APP-2' && r.alta === 'ALTA-1' && r.cuenta === '4321', JSON.stringify(r));
  ver('A8 cabecera: cuenta 4321, nombre del comercio, recibido, numero 2, alta sigue', fc2[C('cliente')] === '4321' &&
    fc2[C('nombre_cliente')] === 'Ferretería El Tornillo' && fc2[C('estado')] === 'recibido' && fc2[C('numero')] === 2 && fc2[C('alta')] === 'ALTA-1');
  ver('A8 semaforo sigue rojo y el alta lo distingue', fc2[C('semaforo')] === 'rojo' && fc2[C('alta')] === 'ALTA-1');
  const fa2 = altaDe(pAlta.id)[0];
  ver('A8 altas_clientes: cuenta asignada, fecha, quien y numero de pedido', fa2[A('cuenta_asignada')] === '4321' && fa2[A('asignada_por')] === 'OF' &&
    fa2[A('numero_pedido')] === 'APP-2' && Object.prototype.toString.call(fa2[A('fecha_asignacion')]) === '[object Date]');
  ver('A8 observaciones: cliente 4321 y numero APP-2', obsDe(pAlta.id).every(o => o[2] === '4321' && o[3] === 'APP-2'));
  ver('A8 lineas sin cambios', lin(pAlta.id).length === 2);
  ver('A8 consume el numero APP y registra', props.ultimo_numero_pedido === '2' && regDe(pAlta.id).at(-1)?.[7] === 'cuenta asignada (ALTA-1, antes 157)');
  ver('A8 repetir con la misma cuenta: ok, mismo numero, yaAsignada', (() => { const x = asig('ofi', '4321'); return x.ok && x.yaAsignada && x.numero === 'APP-2'; })());
  ver('A8 otra cuenta despues: ya_asignada', asig('ofi', '5555').error === 'ya_asignada');
  bo = imp('ofi').pedidos.find(x => x.id === pAlta.id);
  ver('A8 bandeja: ahora es un pedido normal, APP-2, cuenta 4321', bo && !bo.faltaCuenta && bo.numero === 'APP-2' && bo.cliente === '4321');
  ver('A8 su vendedor lo sigue viendo aunque 4321 no este en finanzas', imp('vend').pedidos.some(x => x.id === pAlta.id));
  r = ctx.accionMarcarImpresos({ token: 'ofi', ids: [pAlta.id] });
  ver('A8 ahora si se marca impreso', r.marcados === 1);
  r = guardar(pAlta);
  ver('A8 reenvio tardio de la app: duplicado con APP-2', r.ok && r.duplicado && r.numero === 'APP-2' && !r.alta, JSON.stringify(r));

  // Asignar con la cabecera "fantasma": no se confirma, no consume numero
  reiniciar();
  const pf = pedAlta(1); guardar(pf);
  falla('pedidos_cabecera', 'setValue', { fantasma: true, veces: 99 });
  r = asig('ofi', '4321', pf.id);
  ver('A9 asignar sin poder verificar: verificacion_fallida, sin consumir numero', !r.ok && r.error === 'verificacion_fallida' && !props.ultimo_numero_pedido, JSON.stringify(r));
  inyectar = [];
  r = asig('ofi', '4321', pf.id);
  ver('A9 reintento: ok APP-1', r.ok && r.numero === 'APP-1', JSON.stringify(r));

  console.log(`Casos de altas: ${ok + fallas - antes13}`);
}

// =====================================================================
// PRECIO ANTERIOR (v38): historial del sistema de gestion (columna compras de
// la hoja historial) y, de respaldo, los pedidos impresos de la app. Datos
// sinteticos: ninguna cuenta ni comprobante real.
if (!SOLO_CASO_REAL) {
  const antesH = ok + fallas;
  const zlib = require('zlib');
  // Dia de Argentina, n dias atras (negativo: adelante)
  const dia = n => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
    .format(new Date(Date.now() - n * 86400000));
  const celda = obj => zlib.gzipSync(Buffer.from(JSON.stringify(obj), 'utf8')).toString('base64');
  const COMPRAS_100 = { v: 1, act: dia(0),
    k: [['PRa12345', dia(5), [[7, 'contado']]], ['PRb1033', dia(40)], ['FCa500', dia(60), [[5, ''], [7, 'contado']]],
        ['PRa80000', dia(0)], ['PRa90000', dia(-1)], ['PRa1', dia(100)],
        ['PRa55555', dia(12), [[5, '']]],                           // 6: el ejemplo, con -5 %
        ['PRa66666', dia(8), [[7, 'contado']], 1]],                 // 7: descuento parcial en el comprobante
    c: { EVO115TF: [[3, 1, 9999], [0, 2, 9177.58], [1, 1, 8000]],   // la de hoy no cuenta: queda la del dia 5
         SKU1: [[1, 1, 150]],                                         // tambien esta en un pedido impreso de la app
         CAS1: [[2, 3, 50]],                                          // comprobante con -5% y -7% en cascada
         BONIF: [[1, 2, 0]],                                          // bonificado
         FUT: [[4, 1, 1], [5, 1, 20]],                                // la de manana no cuenta
         'tyro41f-16-5662': [[1, 1, 10]],                             // clave en minusculas
         IVA105: [[1, 1, 100, 10.5]],                                 // IVA distinto de 21
         SOLOHOY: [[3, 1, 5]],                                        // solo del dia del pedido: va a la app o a verificar
         EJEMPLO: [[6, 1, 257347.11]],                                // renglon 311.390,00 con -5 %: 295.820,50
         PARC: [[7, 1, 100]],                                         // renglon 121,00 con -7 % parcial
         MEDIO: [[1, 2.5, 0.124]] } };                                // 0,15 por 2,5: 0,375 redondea a 0,38 (facturadas 2,5)
  const ENC_HIST = ['cuenta', 'actualizado', 'articulos', 'historial', 'compras'];
  const filaD = celda({ v: 3, act: dia(0), a: [['EVO115TF', dia(5), 2, 10327.2, 3, 20, 2]], hab: [], dej: [] });
  const ponerHistorial = (compras = celda(COMPRAS_100), enc = ENC_HIST) => {
    hojas.historial = [enc.slice(), ['100', dia(0), 8, filaD, compras], ['200', dia(0), 1, filaD, celda({ v: 1, act: dia(0), k: [['PRa5', dia(3)]], c: { SKU1: [[0, 1, 77]] } })]]
      .map(f => f.slice(0, enc.length));
  };
  ctx.getObservaciones = () => [
    { clave: '116', codigo: '116', texto: 'DEVUELVE', grupo: 'mercaderia', efecto: 'descuenta', activa: true },
    { clave: '119', codigo: '119', texto: 'FALTANTE', grupo: 'mercaderia', efecto: 'descuenta', activa: true },
    { clave: '126', codigo: '126', texto: 'FACTURADO DISTINTO', grupo: 'mercaderia', efecto: 'ajuste', activa: true },
    { clave: '113', codigo: '113', texto: 'MERCADERIA EN MAL ESTADO', grupo: 'mercaderia', efecto: 'informativa', activa: true },
    { clave: 'PAGA', codigo: '', texto: 'PAGA TOTAL DE BOLETA', grupo: 'condiciones', efecto: 'informativa', activa: true }];
  const configAntes = ctx.getConfig;
  ctx.getConfig = () => ({ cuenta_prueba: '999', cuentas_alta: '157,158,159', historial_prueba: '100' });
  const bandeja = (t = 'ofi', extra = {}) => ctx.accionPedidosParaImprimir({ token: t, modo: 'pendientes', ...extra });
  const obsDePedido = (r, id) => (r.pedidos.find(x => x.id === id) || {}).observaciones || [];
  const item = (o, sku, lado) => o.items.find(x => x.sku === sku && (!lado || x.lado === lado));
  const ayer = () => new Date(Date.now() - 86400000);

  // Un pedido impreso de la app de ayer, con -7% y ademas -5%, y una linea en promocion
  reiniciar(); ponerHistorial();
  const pApp = pedido(3, { descuentoTotal: 7, descuentoExtra: 5 });
  pApp.lineas[0].precio = 120;               // SKU1: la app dice 120, el historial 150
  pApp.lineas[1].precio = 95.5;              // SKU2: solo en la app
  pApp.lineas[2].mecanismo = 'promocion';    // SKU3: en promocion, sin descuento sobre el total
  pApp.lineas[2].precio = 33;
  let r = guardar(pApp);
  ver('H0 pedido de la app guardado', r.ok, JSON.stringify(r));
  hojas.pedidos_cabecera.find(f => f[0] === pApp.id)[C('timestamp')] = ayer();
  ctx.accionMarcarImpresos({ token: 'ofi', ids: [pApp.id] });

  // El pedido que se imprime: 116 con varios articulos
  const p1 = pedido(1, { observaciones: [{ clave: '116', items: ['EVO115TF', 'SKU1', 'SKU2', 'SKU3', 'CAS1', 'TYRO41F-16-5662', 'FUT', 'IVA105']
    .map((sku, i) => ({ sku, cantidad: sku === 'EVO115TF' ? 2 : 1 })) }] });
  r = guardar(p1);
  ver('H0 pedido con la 116 guardado', r.ok, JSON.stringify(r));
  const p2 = pedido(1, { observaciones: [{ clave: '116', items: [{ sku: 'NADA', cantidad: 1 }, { sku: 'SOLOHOY', cantidad: 1 }] }] });
  guardar(p2);
  const p3 = pedido(1, { observaciones: [{ clave: '119', items: [{ sku: 'BONIF', cantidad: 2 }] }] });
  guardar(p3);
  const p4 = pedido(1, { observaciones: [{ clave: '126', items: [{ sku: 'EVO115TF', cantidad: 1, lado: 'facturado' },
    { sku: 'EVO115TF', cantidad: 2, lado: 'correspondia', precioLista: 12000 }] }] });
  guardar(p4);
  const p5 = pedido(2, { cliente: '200' });   // sin observaciones
  guardar(p5);
  const p6 = pedido(1, { observaciones: [{ clave: '119', items: [{ sku: 'EVO115TF', cantidad: 1 }, { sku: 'EJEMPLO', cantidad: 1 }] }] });
  guardar(p6);
  const p7 = pedido(1, { observaciones: [{ clave: '119', items: [{ sku: 'PARC', cantidad: 1 }] }] });
  guardar(p7);
  const p8 = pedido(1, { observaciones: [{ clave: '126', items: [{ sku: 'EVO115TF', cantidad: 1, lado: 'facturado' },
    { sku: 'OTRO', cantidad: 1, lado: 'correspondia', precioLista: 500 }] }] });
  guardar(p8);
  const p9 = pedido(1, { observaciones: [{ clave: '116', items: [{ sku: 'MEDIO', cantidad: 2.5 }] }] });
  guardar(p9);
  // v50: mas de lo facturado (EVO115TF: 2 en el comprobante del dia 5; SKU2: 2 en el pedido de la app)
  const pX = pedido(1, { observaciones: [{ clave: '116', items: [{ sku: 'EVO115TF', cantidad: 3 }, { sku: 'SKU2', cantidad: 5 },
    { sku: 'CAS1', cantidad: 3 }, { sku: 'NADA', cantidad: 1 }] }] });
  guardar(pX);
  const pX126 = pedido(1, { observaciones: [{ clave: '126', items: [{ sku: 'EVO115TF', cantidad: 3, lado: 'facturado' },
    { sku: 'EVO115TF', cantidad: 2, lado: 'correspondia', precioLista: 12000 }] }] });
  guardar(pX126);
  const pXB = pedido(1, { observaciones: [{ clave: '119', items: [{ sku: 'BONIF', cantidad: 3 }] }] });
  guardar(pXB);

  const pedidasCache = [];
  cacheSim.activa = true; cacheSim.datos = {}; cacheSim.getAll = keys => pedidasCache.push(...keys);
  hojasPedidas.length = 0;
  let b = bandeja();
  let o = obsDePedido(b, p1.id)[0];
  let it = item(o, 'EVO115TF');
  ver('H1 del historial con el -7 % del comprobante aplicado: 11.104,87 x 0,93 = 10.327,53', it?.precio === 10327.53, JSON.stringify(it));
  ver('H1 importe negativo de 2 unidades: -20.655,06', it?.importe === -20655.06, it?.importe);
  ver('H1 renglon sin el descuento: 11.104,87, descuento aplicado', it?.origen?.precioRenglon === 11104.87 && it.origen.descAplicado === true &&
    it.origen.descParcial === false, JSON.stringify(it?.origen));
  ver('H1 origen: historial, comprobante de 15, fecha, s/IVA', it?.origen?.tipo === 'anterior' && it.origen.fuente === 'historial' &&
    it.origen.numero === 'PRa000000012345' && it.origen.fecha === dia(5) + 'T12:00:00-03:00' && it.origen.sinIva === 9177.58, JSON.stringify(it?.origen));
  ver('H2 la compra del mismo dia del pedido no cuenta (factura de este pedido)', it?.origen?.numero !== 'PRa000000080000');
  ver('H3 el -7% pago contado del comprobante, aplicado', JSON.stringify(it?.origen?.desc) === '[[7,"contado"]]' && it.precio === 10327.53);
  it = item(o, 'SKU1');
  ver('H4 el historial manda sobre el pedido impreso de la app', it?.precio === 181.5 && it.origen.fuente === 'historial' && it.origen.numero === 'PRb000000001033', JSON.stringify(it));
  ver('H4 comprobante sin descuento: desc vacio', Array.isArray(it?.origen?.desc) && it.origen.desc.length === 0);
  ver('H4 sin descuento: el precio es el del renglon, sin descuento aplicado', it?.origen?.precioRenglon === 181.5 && it.origen.descAplicado === false);
  it = item(o, 'SKU2');
  ver('H5 de la app con -7 % y -5 % en cascada: 95,50 -> 88,82 -> 84,38', it?.precio === 84.38 && it.origen.fuente === 'app' && it.origen.numero === 'APP-1' &&
    it.origen.precioRenglon === 95.5 && it.origen.descAplicado === true, JSON.stringify(it));
  ver('H5 de la app: aclaracion -7% y -5% del pedido', JSON.stringify(it?.origen?.desc) === '[[7,""],[5,""]]', JSON.stringify(it?.origen?.desc));
  ver('H5 de la app: sin s/IVA', it?.origen && !('sinIva' in it.origen));
  it = item(o, 'SKU3');
  ver('H6 de la app en promocion: sin descuento', it?.precio === 33 && it.origen.fuente === 'app' && it.origen.desc.length === 0 &&
    it.origen.descAplicado === false, JSON.stringify(it));
  it = item(o, 'CAS1');
  ver('H7 en cascada, redondeando cada paso: 60,50 -> 57,48 (57,475) -> 53,46', it?.precio === 53.46 && it.origen.precioRenglon === 60.5 &&
    JSON.stringify(it.origen.desc) === '[[5,""],[7,"contado"]]', JSON.stringify(it));
  it = item(o, 'TYRO41F-16-5662');
  ver('H8 codigo en minusculas en la celda: se encuentra igual', it?.precio === 12.1 && it.origen.fuente === 'historial', JSON.stringify(it));
  it = item(o, 'FUT');
  ver('H9 la compra de manana no cuenta: la anterior', it?.precio === 24.2 && it.origen.numero === 'PRa000000000001' && it.origen.fecha === dia(100) + 'T12:00:00-03:00', JSON.stringify(it));
  it = item(o, 'IVA105');
  ver('H10 IVA 10,5: 110,50', it?.precio === 110.5, JSON.stringify(it));
  ver('H11 la observacion: importe completo (con los descuentos) y sin verificar', o.importe === -21154.2 && o.verificar === false, `${o.importe} ${o.verificar}`);

  o = obsDePedido(b, p2.id)[0];
  ver('H12 sin ninguna fuente: precio null, origen null, importe null, a verificar', item(o, 'NADA')?.precio === null &&
    item(o, 'NADA').origen === null && o.importe === null && o.verificar === true, JSON.stringify(o));
  ver('H12 solo comprado el mismo dia: tampoco (VERIFICAR PRECIO)', item(o, 'SOLOHOY')?.origen === null);
  o = obsDePedido(b, p3.id)[0];
  ver('H13 119 bonificado (precio 0): a verificar', item(o, 'BONIF')?.precio === 0 && item(o, 'BONIF').origen.fuente === 'historial' && o.verificar === true, JSON.stringify(o));
  o = obsDePedido(b, p4.id)[0];
  ver('H14 126: lo facturado y lo que correspondia, del mismo comprobante y con el mismo descuento', item(o, 'EVO115TF', 'facturado')?.precio === 10327.53 &&
    item(o, 'EVO115TF', 'correspondia')?.precio === 10327.53 && item(o, 'EVO115TF', 'correspondia').origen.numero === 'PRa000000012345' &&
    o.importe === 10327.53 && o.verificar === true, JSON.stringify(o));
  // v40: descuento del comprobante aplicado
  o = obsDePedido(b, p6.id)[0];
  ver('D1 119 con el descuento del comprobante: -10.327,53', item(o, 'EVO115TF')?.importe === -10327.53, JSON.stringify(item(o, 'EVO115TF')));
  it = item(o, 'EJEMPLO');
  ver('D2 el ejemplo: renglon 311.390,00 con -5 % = 295.820,50, s/IVA del renglon', it?.precio === 295820.5 && it.origen.precioRenglon === 311390 &&
    it.origen.sinIva === 257347.11 && it.importe === -295820.5, JSON.stringify(it));
  ver('D2 sin descuento parcial: la 119 no queda a verificar', o.verificar === false && item(o, 'EJEMPLO').origen.descParcial === false);
  o = obsDePedido(b, p7.id)[0];
  it = item(o, 'PARC');
  ver('D3 descuento parcial: se aplica igual (121 x 0,93 = 112,53), marcado y a verificar', it?.precio === 112.53 && it.origen.descParcial === true &&
    o.verificar === true && o.importe === -112.53, JSON.stringify(o));
  o = obsDePedido(b, p8.id)[0];
  ver('D4 126 con otro articulo: lo facturado con descuento, lo que correspondia a lista actual sin descuento',
    item(o, 'EVO115TF', 'facturado')?.precio === 10327.53 && item(o, 'OTRO', 'correspondia')?.precio === 500 &&
    item(o, 'OTRO', 'correspondia').origen?.tipo === 'lista' && o.importe === Math.round((500 - 10327.53) * 100) / 100, JSON.stringify(o));
  o = obsDePedido(b, p9.id)[0];
  ver('D5 redondeo de un importe negativo con ,5: 0,15 x 2,5 = 0,375 -> -0,38 (no -0,37)', item(o, 'MEDIO')?.importe === -0.38 && item(o, 'MEDIO').precio === 0.15,
    JSON.stringify(item(o, 'MEDIO')));
  // DV0 (v50): la linea SIN ninguna compra queda exactamente como hoy: mismas
  // claves que una linea con precio (sin excede), precio, importe y origen null,
  // y la observacion sin importe y a verificar (VERIFICAR PRECIO en la hoja)
  o = obsDePedido(b, p2.id)[0];
  it = item(o, 'NADA');
  const clavesConPrecio = Object.keys(item(obsDePedido(b, p1.id)[0], 'SKU1') || {}).sort().join(',');
  ver('DV0 sin compra: las mismas claves que una linea con precio, sin excede', !!it && !('excede' in it) &&
    Object.keys(it).sort().join(',') === clavesConPrecio, JSON.stringify(it) + ' | ' + clavesConPrecio);
  ver('DV0 sin compra: precio, importe y origen null; la observacion sin importe y a verificar', it?.precio === null &&
    it.importe === null && it.origen === null && o.importe === null && o.verificar === true, JSON.stringify(o));
  // DV1 (v50): el origen lleva la cantidad facturada (historial) o la del pedido de la app
  o = obsDePedido(b, p1.id)[0];
  ver('DV1 historial: cantidadFacturada del comprobante elegido', item(o, 'EVO115TF')?.origen?.cantidadFacturada === 2 &&
    item(o, 'CAS1')?.origen?.cantidadFacturada === 3 && item(o, 'SKU1')?.origen?.cantidadFacturada === 1, JSON.stringify(o.items.map(x => x.origen)));
  ver('DV1 de la app: cantidadPedido de la linea de ese pedido, sin cantidadFacturada', item(o, 'SKU2')?.origen?.cantidadPedido === 2 &&
    !('cantidadFacturada' in item(o, 'SKU2').origen) && item(o, 'SKU3')?.origen?.cantidadPedido === 3, JSON.stringify(item(o, 'SKU2')?.origen));
  ver('DV1 el historial no lleva cantidadPedido', !('cantidadPedido' in (item(o, 'EVO115TF')?.origen || {})));
  ver('DV1 igual a lo facturado o menos: con precio, sin excede (2 de 2, 1 de 3)', item(o, 'EVO115TF')?.precio === 10327.53 &&
    !('excede' in item(o, 'EVO115TF')) && item(o, 'CAS1')?.precio === 53.46 && !('excede' in item(o, 'CAS1')));
  // DV2 (v50): mas de lo facturado: a verificar, sin precio ni importe, con el origen a la vista
  o = obsDePedido(b, pX.id)[0];
  it = item(o, 'EVO115TF');
  ver('DV2 3 contra 2 facturadas: precio e importe null', it?.precio === null && it.importe === null, JSON.stringify(it));
  ver('DV2 el origen se conserva (comprobante, fecha, cantidad facturada)', it?.origen?.fuente === 'historial' &&
    it.origen.numero === 'PRa000000012345' && it.origen.fecha === dia(5) + 'T12:00:00-03:00' && it.origen.cantidadFacturada === 2,
    JSON.stringify(it?.origen));
  ver('DV2 excede: cantidad y disponible', JSON.stringify(it?.excede) === '{"cantidad":3,"disponible":2}', JSON.stringify(it?.excede));
  it = item(o, 'SKU2');
  ver('DV2 de la app: 5 contra 2 del pedido, a verificar con el pedido como origen', it?.precio === null && it.importe === null &&
    it.origen?.fuente === 'app' && it.origen.numero === 'APP-1' && JSON.stringify(it.excede) === '{"cantidad":5,"disponible":2}', JSON.stringify(it));
  ver('DV2 la que entra (3 de 3) sigue con precio, y la sin compra sigue con VERIFICAR PRECIO (origen null, sin excede)',
    item(o, 'CAS1')?.importe === -160.38 && item(o, 'NADA')?.origen === null && !('excede' in item(o, 'NADA')), JSON.stringify(o.items));
  ver('DV2 la observacion: sin importe y a verificar', o.importe === null && o.verificar === true, `${o.importe} ${o.verificar}`);
  o = obsDePedido(b, pX126.id)[0];
  ver('DV2 126: lo facturado (3 contra 2) a verificar, con su origen', item(o, 'EVO115TF', 'facturado')?.precio === null &&
    item(o, 'EVO115TF', 'facturado').origen?.cantidadFacturada === 2 && item(o, 'EVO115TF', 'facturado').excede?.disponible === 2 &&
    o.importe === null && o.verificar === true, JSON.stringify(o));
  ver('DV2 126: lo que correspondia no se mide contra lo facturado', !('excede' in (item(o, 'EVO115TF', 'correspondia') || {})) &&
    item(o, 'EVO115TF', 'correspondia')?.precio === 10327.53, JSON.stringify(item(o, 'EVO115TF', 'correspondia')));
  o = obsDePedido(b, pXB.id)[0];
  ver('DV2 bonificado (precio 0) que supera lo facturado: tambien a verificar', item(o, 'BONIF')?.precio === null &&
    item(o, 'BONIF').excede?.disponible === 2 && o.verificar === true, JSON.stringify(o));
  ver('H15 solo se piden las compras de los clientes que lo necesitan', JSON.stringify(pedidasCache) === '["comp_100"]', JSON.stringify(pedidasCache));
  ver('H15 y quedan en la cache', typeof cacheSim.datos.comp_100 === 'string' && !('comp_200' in cacheSim.datos));
  const lecturas1 = hojasPedidas.filter(n => n === 'historial').length;
  ver('H15 la hoja historial se abre una vez', lecturas1 === 1, lecturas1);

  hojasPedidas.length = 0;
  const b2 = bandeja();
  ver('H16 segunda consulta desde la cache: sin abrir la hoja historial, mismos precios', !hojasPedidas.includes('historial') &&
    JSON.stringify(obsDePedido(b2, p1.id)) === JSON.stringify(obsDePedido(b, p1.id)));

  // El vendedor ve lo mismo de su cliente
  const bv = bandeja('vend');
  ver('H17 el vendedor del cliente ve el mismo origen', item(obsDePedido(bv, p1.id)[0], 'EVO115TF')?.origen?.numero === 'PRa000000012345');

  // historial_cliente no devuelve nada de la columna compras
  const hc = ctx.accionHistorialCliente({ token: 'admin', cuenta: '100' });
  ver('H18 historial_cliente: los mismos campos, sin compras ni comprobantes', hc.ok && JSON.stringify(Object.keys(hc)) ===
    '["ok","cuenta","actualizado","articulos","habituales","dejo"]' && !JSON.stringify(hc).includes('PRa') && JSON.stringify(hc.articulos) === `[["EVO115TF","${dia(5)}",2]]`, JSON.stringify(hc));

  // Sin observaciones de precio anterior: ningun acceso nuevo
  reiniciar(); ponerHistorial();
  guardar(pedido(2)); guardar(pedido(1, { observaciones: [{ clave: '113', items: [{ sku: 'A1', cantidad: 1 }] }] }));
  cacheSim.datos = {}; pedidasCache.length = 0; hojasPedidas.length = 0;
  llamadas = 0; bandeja(); const conHist = llamadas;
  ver('H19 sin 116/119/126: ni la hoja historial ni la cache', !hojasPedidas.includes('historial') && pedidasCache.length === 0);
  delete hojas.historial;
  llamadas = 0; bandeja();
  ver('H19 y las mismas llamadas a la planilla que sin historial', llamadas === conHist, `${llamadas} vs ${conHist}`);

  // Celda danada, columna compras que todavia no existe, hoja que falla: cae a la app sin error
  for (const [nombre, preparar] of [['celda dañada', () => ponerHistorial('esto no es gzip')],
    ['rutina anterior (sin columna compras)', () => ponerHistorial(undefined, ENC_HIST.slice(0, 4))],
    ['sin hoja historial', () => { delete hojas.historial; }]]) {
    reiniciar(); preparar(); cacheSim.datos = {};
    const pa = pedido(1); pa.lineas[0].sku = 'EVO115TF'; pa.lineas[0].precio = 11000;
    guardar(pa); hojas.pedidos_cabecera.find(f => f[0] === pa.id)[C('timestamp')] = ayer();
    ctx.accionMarcarImpresos({ token: 'ofi', ids: [pa.id] });
    const pb = pedido(1, { observaciones: [{ clave: '116', items: [{ sku: 'EVO115TF', cantidad: 1 }] }] });
    guardar(pb);
    let rb;
    try { rb = bandeja(); } catch (e) { rb = { ok: false, error: String(e) }; }
    const x = rb.ok && item(obsDePedido(rb, pb.id)[0], 'EVO115TF');
    ver(`H20 ${nombre}: sin error, precio de la app`, x && x.precio === 11000 && x.origen.fuente === 'app', JSON.stringify(rb.ok ? x : rb));
  }
  // La hoja falla al leer: tampoco queda guardado "sin historial" en la cache
  reiniciar(); ponerHistorial(); cacheSim.datos = {};
  hojaQueFalla = 'historial';
  const pc = pedido(1, { observaciones: [{ clave: '116', items: [{ sku: 'EVO115TF', cantidad: 1 }] }] });
  guardar(pc);
  r = bandeja();
  ver('H21 la hoja historial falla: VERIFICAR PRECIO, sin error y sin guardar en la cache', r.ok &&
    item(obsDePedido(r, pc.id)[0], 'EVO115TF').origen === null && !('comp_100' in cacheSim.datos), JSON.stringify(cacheSim.datos));
  hojaQueFalla = null;
  r = bandeja();
  ver('H21 cuando vuelve: del historial', item(obsDePedido(r, pc.id)[0], 'EVO115TF')?.origen?.fuente === 'historial');

  // Pedido de prueba: el historial de la cuenta de historial_prueba (config)
  reiniciar(); ponerHistorial(); cacheSim.datos = {};
  const pp = pedido(1, { cliente: '999', observaciones: [{ clave: '116', items: [{ sku: 'EVO115TF', cantidad: 1 }] }] });
  r = guardar(pp, 'admin');
  r = bandeja('admin', { verPruebas: true });
  ver('H22 pedido de prueba: usa el historial de historial_prueba', item(obsDePedido(r, pp.id)[0], 'EVO115TF')?.origen?.numero === 'PRa000000012345', JSON.stringify(obsDePedido(r, pp.id)));
  ctx.getConfig = () => ({ cuenta_prueba: '999', cuentas_alta: '157,158,159' });
  cacheSim.datos = {};
  r = bandeja('admin', { verPruebas: true });
  ver('H22 sin historial_prueba: VERIFICAR PRECIO', item(obsDePedido(r, pp.id)[0], 'EVO115TF')?.origen === null);
  ctx.getConfig = () => ({ cuenta_prueba: '999', cuentas_alta: '157,158,159', historial_prueba: '100' });

  // Alta sin cuenta: no busca en el historial de la cuenta puente
  reiniciar(); ponerHistorial(); cacheSim.datos = {}; pedidasCache.length = 0;
  hojas.historial.push(['157', dia(0), 1, filaD, celda(COMPRAS_100)]);
  const datosAlta = { comercio: 'Ferretería El Tornillo', apellido: 'Gómez', contacto: 'Juan', domicilio: 'San Martín 123',
    localidad: 'Rafaela', telefono: '3492 555555', horario: '8 a 12', formula: 'E' };
  const pAl = pedido(1, { cliente: '157', lista: 'E', alta: datosAlta, observaciones: [{ clave: '116', items: [{ sku: 'EVO115TF', cantidad: 1 }] }] });
  r = guardar(pAl);
  ver('H23 alta guardada', r.ok && r.alta, JSON.stringify(r));
  r = bandeja();
  ver('H23 alta sin cuenta: no lee el historial de la cuenta puente', item(obsDePedido(r, pAl.id)[0], 'EVO115TF')?.origen === null && pedidasCache.length === 0, JSON.stringify(pedidasCache));

  // limpiar_cache_hist borra tambien las compras
  cacheSim.datos = { comp_100: 'x', hist_100: 'y' };
  ponerHistorial();
  ctx.limpiarCacheHistorial();
  ver('H24 limpiar la cache del historial borra tambien las compras', !('comp_100' in cacheSim.datos) && !('hist_100' in cacheSim.datos));

  cacheSim.activa = false; cacheSim.datos = {}; cacheSim.getAll = null;
  ctx.getConfig = configAntes;
  console.log(`Casos de precio anterior: ${ok + fallas - antesH}`);
}

// =====================================================================
// v41-promo-tramos: columnas P (precio_promo) y Q (promo_desde) de pedidos_lineas
{
  const antesP = ok + fallas;
  reiniciar();
  const pp = pedido(3, { descuentoTotal: 10 });
  // SKU1: tramo de 5 otorgado con 1 unidad (precio especial 100, -5 %)
  Object.assign(pp.lineas[0], { mecanismo: 'promocion', cantidad: 1, precio: 95, subtotal: 95,
    descuentoLinea: 5, precioPromo: 100, promoDesde: 5 });
  // SKU2: promocion sin tramos que corresponde por cantidad
  Object.assign(pp.lineas[1], { mecanismo: 'promocion', cantidad: 2, precio: 100, subtotal: 200,
    descuentoLinea: 0, precioPromo: 100, promoDesde: null });
  // SKU3: linea normal; aunque lleguen datos de promocion, P y Q quedan vacias
  Object.assign(pp.lineas[2], { precioPromo: 50, promoDesde: 3 });
  pp.totalBruto = 695;
  pp.totalNeto = 655;   // solo SKU3 lleva el -10 %: 95 + 200 + 400 x 0,9
  const rp = guardar(pp);
  ver('P0 pedido con lineas en promocion guardado', rp.ok, JSON.stringify(rp));
  const fl = lin(pp.id);
  ver('P1 cada fila tiene 17 columnas (A a Q)', fl.length === 3 && fl.every(f => f.length === 17), JSON.stringify(fl));
  ver('P2 promocion con tramo: O = 5 (% del tramo), P = 100, Q = 5', fl[0][7] === 'promocion' && fl[0][14] === 5 &&
    fl[0][15] === 100 && fl[0][16] === 5, JSON.stringify(fl[0]));
  ver('P3 promocion sin tramo: P = 100 y Q vacia', fl[1][14] === 0 && fl[1][15] === 100 && fl[1][16] === '', JSON.stringify(fl[1]));
  ver('P4 linea normal: P y Q vacias aunque lleguen datos', fl[2][15] === '' && fl[2][16] === '', JSON.stringify(fl[2]));
  ver('P5 las columnas A a O no se movieron', JSON.stringify(fl[2].slice(0, 15)) ===
    JSON.stringify([pp.id, 3, 'SKU3', 'Art 3', 3, 'D', 'D', 'lista_cliente', 100, 100, 0, 400, '', fl[2][13], 0]) &&
    ['verde', 'amarillo', 'rojo'].includes(fl[2][13]), JSON.stringify(fl[2]));
  // Semaforo sobre el neto: las lineas en promocion (tambien la otorgada) sin el factor del -10 %
  const fc = cabDe(pp.id)[0];
  ver('P6 semaforo: la promocion queda fuera del descuento sobre el total (655 en verde)', fc[C('verde')] === 655 &&
    fc[C('total_neto')] === 655, `${fc[C('verde')]} ${fc[C('total_neto')]}`);
  const regPP = hojas.registro_guardados.slice(1).find(f => f[1] === pp.id);
  ver('P7 version del servidor: v59-bandeja-vieja', regPP?.[8] === 'v59-bandeja-vieja', regPP?.[8]);

  const bp = ctx.accionPedidosParaImprimir({ token: 'ofi', modo: 'pendientes' });
  const lp = (bp.pedidos.find(x => x.id === pp.id) || {}).lineas || [];
  const de = s => lp.find(x => x.sku === s) || {};
  ver('P8 a la impresion: precioPromo, promoDesde y el % del tramo', de('SKU1').precioPromo === 100 && de('SKU1').promoDesde === 5 &&
    de('SKU1').descLinea === 5 && de('SKU1').precioUnitario === 95, JSON.stringify(de('SKU1')));
  ver('P9 sin tramo: promoDesde null', de('SKU2').precioPromo === 100 && de('SKU2').promoDesde === null, JSON.stringify(de('SKU2')));
  ver('P10 linea normal: precioPromo y promoDesde null', de('SKU3').precioPromo === null && de('SKU3').promoDesde === null, JSON.stringify(de('SKU3')));

  // Una fila vieja (15 columnas, sin P ni Q) y una hoja sin esos encabezados: null, sin error
  const vieja = fl[0].slice(0, 15);
  vieja[0] = 'viejo';
  hojas.pedidos_lineas.push(vieja);
  hojas.pedidos_lineas[0] = ENC_LIN.slice(0, 15);
  const bv = ctx.accionPedidosParaImprimir({ token: 'ofi', modo: 'pendientes' });
  const lv = (bv.pedidos.find(x => x.id === pp.id) || {}).lineas || [];
  ver('P11 hoja sin los encabezados P y Q: precioPromo y promoDesde null, sin error', bv.ok !== false && lv.length === 3 &&
    lv.every(x => x.precioPromo === null && x.promoDesde === null), JSON.stringify(lv));
  hojas.pedidos_lineas[0] = ENC_LIN.slice();
  console.log(`Casos de promociones con tramos: ${ok + fallas - antesP}`);
}

// ---------- entrega especial (efecto entrega, v42) ----------
{
  const antesE = ok + fallas;
  reiniciar();
  const obsAntes = ctx.getObservaciones;
  ctx.getObservaciones = () => [
    { clave: '113', codigo: '113', texto: 'MERCADERIA EN MAL ESTADO', grupo: 'mercaderia', efecto: 'informativa', activa: true },
    { clave: '170', codigo: '170', texto: 'ENTREGA ESPECIAL', grupo: 'condiciones', efecto: 'entrega', activa: true }];

  // Fechas relativas a hoy en Argentina (la misma cuenta que el servidor)
  const hoyAR = ctx.Utilities.formatDate(new Date(), 'America/Argentina/Buenos_Aires', 'yyyy-MM-dd');
  const masDias = n => { const [y, m, d] = hoyAR.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
  const diaSem = iso => new Date(iso + 'T00:00:00Z').getUTCDay();
  const COD = ['do', 'lu', 'ma', 'mi', 'ju', 'vi', 'sa'];
  const NOM = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  // El primer dia que no es domingo desde hoy + k (hacia adelante o hacia atras)
  const habil = (k, paso = 1) => { let n = k; while (diaSem(masDias(n)) === 0) n += paso; return masDias(n); };
  const detalleDe = (iso, quien) => `${NOM[diaSem(iso)]} ${iso.slice(8, 10)}/${iso.slice(5, 7)} · ${quien}`;
  const conEntrega = (...ents) => pedido(1, { observaciones: ents.map(e => ({ clave: '170', items: [], entrega: e })) });
  const COL_DET = ENC_OBS.indexOf('detalle');
  const rechazo = (nombre, ped, error) => {
    const res = guardar(ped);
    ver(nombre, !res.ok && res.error === error && obsDe(ped.id).length === 0 && cabDe(ped.id).length === 0, JSON.stringify(res));
  };

  // E1. Valida, con dia: fila con el detalle y resumen en motivo_obs
  const f = habil(3);
  p = conEntrega({ fecha: f, dia: COD[diaSem(f)], quien: 'rf' });
  r = guardar(p);
  ver('E1 entrega valida: ok y una fila de obs', r.ok && obsDe(p.id).length === 1, JSON.stringify(r));
  ver('E1 detalle en la columna detalle (sigla en mayusculas)', obsDe(p.id)[0]?.[COL_DET] === detalleDe(f, 'RF'), obsDe(p.id)[0]?.[COL_DET]);
  ver('E1 efecto y grupo de la planilla', obsDe(p.id)[0]?.[ENC_OBS.indexOf('efecto')] === 'entrega' &&
    obsDe(p.id)[0]?.[ENC_OBS.indexOf('grupo')] === 'condiciones');
  ver('E1 motivo_obs con el detalle', cabDe(p.id)[0]?.[C('motivo_obs')] === `170 ENTREGA ESPECIAL (${detalleDe(f, 'RF')})`,
    cabDe(p.id)[0]?.[C('motivo_obs')]);
  const idE1 = p.id;

  // E2. Otra fecha (dia vacio), junto a otra observacion: la otra sin detalle
  const f2 = habil(20);
  p = pedido(1, { observaciones: [{ clave: '113', items: [{ sku: 'A1', cantidad: 1 }] },
    { clave: '170', items: [], entrega: { fecha: f2, dia: '', quien: 'JG' } }] });
  r = guardar(p);
  ver('E2 otra fecha: ok, detalle solo en la entrega', r.ok && obsDe(p.id).length === 2 &&
    obsDe(p.id)[0][COL_DET] === '' && obsDe(p.id)[1][COL_DET] === detalleDe(f2, 'JG'), JSON.stringify(obsDe(p.id)));
  ver('E2 motivo_obs con las dos', cabDe(p.id)[0]?.[C('motivo_obs')] ===
    `113 MERCADERIA EN MAL ESTADO (1 art.) · 170 ENTREGA ESPECIAL (${detalleDe(f2, 'JG')})`, cabDe(p.id)[0]?.[C('motivo_obs')]);

  // E3. Incompleta
  rechazo('E3 sin datos de entrega: entrega_incompleta', pedido(1, { observaciones: [{ clave: '170', items: [] }] }), 'entrega_incompleta');
  rechazo('E3 sin fecha: entrega_incompleta', conEntrega({ fecha: '', dia: '', quien: 'RF' }), 'entrega_incompleta');
  rechazo('E3 sin quien: entrega_incompleta', conEntrega({ fecha: f, dia: '', quien: '' }), 'entrega_incompleta');
  rechazo('E3 quien con numeros: entrega_incompleta', conEntrega({ fecha: f, dia: '', quien: 'R1' }), 'entrega_incompleta');
  rechazo('E3 quien de 5 letras: entrega_incompleta', conEntrega({ fecha: f, dia: '', quien: 'ABCDE' }), 'entrega_incompleta');

  // E4. Fecha mal escrita o inexistente; dia que no es el de la fecha
  rechazo('E4 fecha dd/mm/aaaa: entrega_fecha_invalida', conEntrega({ fecha: '20/11/2026', dia: '', quien: 'RF' }), 'entrega_fecha_invalida');
  rechazo('E4 30 de febrero: entrega_fecha_invalida', conEntrega({ fecha: hoyAR.slice(0, 4) + '-02-30', dia: '', quien: 'RF' }), 'entrega_fecha_invalida');
  const otroDia = COD[(diaSem(f) % 6) + 1];   // otro de lu..sa
  rechazo('E4 dia que no coincide: entrega_fecha_invalida', conEntrega({ fecha: f, dia: otroDia, quien: 'RF' }), 'entrega_fecha_invalida');

  // E5. Rango: de ayer a hoy + 180
  // anteayer: el primero que no es domingo de anteayer hacia atras (un domingo
  // se rechaza antes, con entrega_fecha_invalida); d181, de ahi hacia adelante
  const ayer = masDias(-1), anteayer = habil(-2, -1), d180 = masDias(180), d181 = habil(181);
  if (diaSem(ayer) !== 0) {
    p = conEntrega({ fecha: ayer, dia: '', quien: 'RF' });
    ver('E5 ayer: se acepta (margen por la hora del celular)', guardar(p).ok);
  }
  rechazo('E5 anteayer, pedido nuevo: entrega_vencida', conEntrega({ fecha: anteayer, dia: '', quien: 'RF' }), 'entrega_vencida');
  if (diaSem(d180) !== 0) {
    p = conEntrega({ fecha: d180, dia: '', quien: 'RF' });
    ver('E5 hoy + 180: se acepta', guardar(p).ok);
  }
  rechazo('E5 hoy + 181, pedido nuevo: entrega_vencida', conEntrega({ fecha: d181, dia: '', quien: 'RF' }), 'entrega_vencida');

  // E6. Domingo: nunca (tambien con dia vacio, desde otra fecha)
  let dom = 1; while (diaSem(masDias(dom)) !== 0) dom++;
  rechazo('E6 domingo: entrega_fecha_invalida', conEntrega({ fecha: masDias(dom), dia: '', quien: 'RF' }), 'entrega_fecha_invalida');
  rechazo('E6 domingo con dia do: entrega_fecha_invalida', conEntrega({ fecha: masDias(dom), dia: 'do', quien: 'RF' }), 'entrega_fecha_invalida');

  // E7. Una sola por pedido
  rechazo('E7 dos entregas: entrega_repetida', conEntrega({ fecha: f, dia: '', quien: 'RF' }, { fecha: f2, dia: '', quien: 'JG' }), 'entrega_repetida');

  // E8. A la impresion: el detalle; una fila vieja (sin la columna) da ''
  const viejo = pedido(1, { observaciones: [{ clave: '113', items: [{ sku: 'A1', cantidad: 1 }] }] });
  guardar(viejo);
  obsDe(viejo.id).forEach(fila => { fila.length = 20; });
  const bi = ctx.accionPedidosParaImprimir({ token: 'ofi', modo: 'pendientes' });
  const obsImp = id => (bi.pedidos.find(x => x.id === id) || {}).observaciones || [];
  ver('E8 a la impresion: detalle de la entrega', obsImp(idE1)[0]?.detalle === detalleDe(f, 'RF'), JSON.stringify(obsImp(idE1)));
  ver('E8 fila vieja sin la columna: detalle vacio', obsImp(viejo.id)[0]?.detalle === '', JSON.stringify(obsImp(viejo.id)));

  // E9. Hoja con el encabezado viejo (20 columnas): con observaciones se rechaza; sin, se guarda
  hojas.pedidos_observaciones[0] = ENC_OBS.slice(0, 20);
  rechazo('E9 encabezado sin detalle: faltan_columnas_obs', conEntrega({ fecha: f, dia: '', quien: 'RF' }), 'faltan_columnas_obs');
  p = pedido(1);
  ver('E9 encabezado sin detalle: un pedido sin observaciones se guarda', guardar(p).ok);
  hojas.pedidos_observaciones[0] = ENC_OBS.slice();

  // E10. La lectura real de la hoja: una sola entrega activa, siempre Condiciones
  hojas.observaciones = [['codigo', 'texto', 'grupo', 'efecto', 'activa'],
    ['113', 'MERCADERIA EN MAL ESTADO', 'Mercadería', 'informativa', 'SI'],
    ['170', 'ENTREGA ESPECIAL', 'mercaderia', 'Entrega', 'SI'],
    ['171', 'ENTREGA OTRA', 'condiciones', 'entrega', 'SI'],
    ['172', 'ENTREGA VIEJA', 'condiciones', 'entrega', 'NO']];
  const lr = getObservacionesReal();
  const de = c => lr.find(x => x.clave === c) || {};
  ver('E10 la primera entrega activa queda activa, como Condiciones', de('170').activa === true &&
    de('170').efecto === 'entrega' && de('170').grupo === 'condiciones', JSON.stringify(de('170')));
  ver('E10 la segunda entrega activa pasa a inactiva', de('171').activa === false, JSON.stringify(de('171')));
  ver('E10 una inactiva sigue inactiva y las demas no cambian', de('172').activa === false &&
    de('113').activa === true && de('113').grupo === 'mercaderia' && de('113').efecto === 'informativa');
  hojas.observaciones = [['codigo', 'texto', 'grupo', 'efecto', 'activa'], ['113', 'MERCADERIA', 'mercaderia', 'informativa', 'SI']];
  ver('E10 sin fila de entrega: ninguna con ese efecto', getObservacionesReal().every(x => x.efecto !== 'entrega'));
  ver('E10 dejarUnaEntrega sin entregas: no cambia nada', JSON.stringify(ctx.dejarUnaEntrega([{ efecto: 'suma', activa: true }])) ===
    JSON.stringify([{ efecto: 'suma', activa: true }]));
  delete hojas.observaciones;

  // E11. Reintento de un pendiente con la fecha ya vencida: el servidor "vive" 10 dias despues
  const fdReal = ctx.Utilities.formatDate;
  const hoyMas10 = masDias(10);
  const conHoy = (iso, fn) => { ctx.Utilities.formatDate = () => iso; try { return fn(); } finally { ctx.Utilities.formatDate = fdReal; } };
  reiniciar();
  const fV = habil(2);
  // a) Ya guardado (se perdio la respuesta): duplicado ok, sin filas de mas
  const pg = conEntrega({ fecha: fV, dia: '', quien: 'RF' });
  ver('E11 guardado con su fecha', guardar(pg).ok);
  r = conHoy(hoyMas10, () => guardar(pg));
  ver('E11 ya guardado, reintento con la fecha vencida: duplicado ok', r.ok && r.duplicado === true, JSON.stringify(r));
  ver('E11 ya guardado: una cabecera y una fila de obs', cabDe(pg.id).length === 1 && obsDe(pg.id).length === 1);
  // b) A medias (lineas y obs escritas, sin cabecera): se completa
  const pm = conEntrega({ fecha: fV, dia: '', quien: 'RF' });
  falla('pedidos_cabecera', 'appendRow', { veces: 3 });
  r = guardar(pm);
  ver('E11 a medias: primer intento falla, lineas y obs escritas sin cabecera', !r.ok && cabDe(pm.id).length === 0 &&
    lin(pm.id).length === 1 && obsDe(pm.id).length === 1, JSON.stringify(r));
  r = conHoy(hoyMas10, () => guardar(pm));
  ver('E11 a medias, reintento con la fecha vencida: se completa', r.ok && !r.duplicado && cabDe(pm.id).length === 1 &&
    lin(pm.id).length === 1 && obsDe(pm.id).length === 1, JSON.stringify(r));
  ver('E11 a medias: el detalle es el de su fecha', obsDe(pm.id)[0][COL_DET] === detalleDe(fV, 'RF'));
  // c) Nada escrito: entrega_vencida, sin escribir nada
  const pn = conEntrega({ fecha: fV, dia: '', quien: 'RF' });
  r = conHoy(hoyMas10, () => guardar(pn));
  ver('E11 nada escrito: entrega_vencida y nada en las hojas', !r.ok && r.error === 'entrega_vencida' &&
    cabDe(pn.id).length === 0 && lin(pn.id).length === 0 && obsDe(pn.id).length === 0, JSON.stringify(r));
  // d) En fecha: ninguna lectura de mas para buscar el id
  const pf = conEntrega({ fecha: habil(3), dia: '', quien: 'RF' });
  const buscadasAntes = porOp.findAll || 0;
  guardar(pf);
  const pSin = pedido(1, { observaciones: [{ clave: '113', items: [{ sku: 'A1', cantidad: 1 }] }] });
  const buscadasSin0 = porOp.findAll || 0; guardar(pSin);
  ver('E11 en fecha: las mismas busquedas que un pedido con otra observacion de una fila',
    (porOp.findAll || 0) - buscadasSin0 === buscadasSin0 - buscadasAntes, `${buscadasSin0 - buscadasAntes} vs ${(porOp.findAll || 0) - buscadasSin0}`);

  ctx.getObservaciones = obsAntes;
  console.log(`Casos de la entrega especial: ${ok + fallas - antesE}`);
}

// ---------- entrega especial: repartidores de config y "despues de quien" (v43) ----------
{
  const antesR = ok + fallas;
  const configAntes = ctx.getConfig;
  const obsAntesR = ctx.getObservaciones;
  ctx.getObservaciones = () => [
    { clave: '170', codigo: '170', texto: 'ENTREGA ESPECIAL', grupo: 'condiciones', efecto: 'entrega', activa: true }];
  const BASE = { cuenta_prueba: '999', cuentas_alta: '157,158,159' };
  const conConfig = extra => { ctx.getConfig = () => ({ ...BASE, ...extra }); };
  const FILAS = { repartidores: 'RF, cs,JG|IS,IS,R1', repartidores_recorrido: 'IS' };

  const hoyAR = ctx.Utilities.formatDate(new Date(), 'America/Argentina/Buenos_Aires', 'yyyy-MM-dd');
  const masDias = n => { const [y, m, d] = hoyAR.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
  const diaSem = iso => new Date(iso + 'T00:00:00Z').getUTCDay();
  const NOM = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  let k = 3; while (diaSem(masDias(k)) === 0) k++;
  const f = masDias(k);
  const linea1 = quien => `${NOM[diaSem(f)]} ${f.slice(8, 10)}/${f.slice(5, 7)} · ${quien}`;
  const DESPUES_200 = 'después de: 200 Cliente 200';
  const COL_DET = ENC_OBS.indexOf('detalle');
  const datosAlta = { comercio: 'Ferretería El Tornillo', apellido: 'Gómez', contacto: 'Juan', domicilio: 'San Martín 123',
    localidad: 'Rafaela', telefono: '3492 555555', horario: '8 a 12', formula: 'E' };
  const entrega = (quien, despuesDe) => ({ fecha: f, dia: '', quien, ...(despuesDe !== undefined ? { despuesDe } : {}) });
  const deCliente = (quien, despuesDe) => pedido(1, { observaciones: [{ clave: '170', items: [], entrega: entrega(quien, despuesDe) }] });
  const deAlta = (quien, despuesDe) => pedido(1, { cliente: '157', lista: 'E', alta: datosAlta,
    observaciones: [{ clave: '170', items: [], entrega: entrega(quien, despuesDe) }] });
  const rechazo = (nombre, ped, error) => {
    const res = guardar(ped);
    ver(nombre, !res.ok && res.error === error && obsDe(ped.id).length === 0 && cabDe(ped.id).length === 0 &&
      lin(ped.id).length === 0 && hojas.altas_clientes.slice(1).every(a => a[0] !== ped.id), JSON.stringify(res));
  };
  const detalleDe = ped => obsDe(ped.id)[0]?.[COL_DET];

  // R1. accionConfig: las dos listas y las cuentas no elegibles
  reiniciar();
  conConfig(FILAS);
  let c = ctx.accionConfig({ token: 'vend' });
  ver('R1 config: repartidores en mayusculas, sin repetir ni siglas invalidas, en el orden de la celda',
    JSON.stringify(c.repartidores) === '["RF","CS","JG","IS"]', JSON.stringify(c.repartidores));
  ver('R1 config: repartidores_recorrido', JSON.stringify(c.repartidoresRecorrido) === '["IS"]');
  ver('R1 config: cuentas no elegibles = puentes y prueba', JSON.stringify(c.cuentasNoElegibles) === '["157","158","159","999"]',
    JSON.stringify(c.cuentasNoElegibles));
  conConfig({});
  c = ctx.accionConfig({ token: 'vend' });
  ver('R1 config sin las filas: listas vacias (la app usa los vendedores, como antes)',
    JSON.stringify(c.repartidores) === '[]' && JSON.stringify(c.repartidoresRecorrido) === '[]' && c.ok === true);

  // R2. La sigla contra la lista
  conConfig(FILAS);
  let p = deCliente('IS');
  ver('R2 sigla de la lista (IS) a un cliente existente: se guarda, sin "despues de"', guardar(p).ok && detalleDe(p) === linea1('IS'), detalleDe(p));
  rechazo('R2 sigla que no esta en la lista: entrega_quien_invalido', deCliente('ZZ'), 'entrega_quien_invalido');
  conConfig({});
  p = deCliente('ZZ');
  ver('R2 sin la fila repartidores: solo el formato, como antes', guardar(p).ok);

  // R3. "Despues de quien": cliente nuevo y quien hace el recorrido
  conConfig(FILAS);
  rechazo('R3 alta + IS sin "despues de": entrega_falta_despues', deAlta('IS'), 'entrega_falta_despues');
  rechazo('R3 alta + IS con una cuenta que no existe: entrega_despues_invalido', deAlta('IS', '555'), 'entrega_despues_invalido');
  rechazo('R3 alta + IS con una cuenta puente: entrega_despues_invalido', deAlta('IS', '158'), 'entrega_despues_invalido');
  rechazo('R3 alta + IS con la cuenta de prueba: entrega_despues_invalido', deAlta('IS', '999'), 'entrega_despues_invalido');
  rechazo('R3 alta + IS con texto en vez de cuenta: entrega_despues_invalido', deAlta('IS', 'FERRETERIA'), 'entrega_despues_invalido');
  p = deAlta('IS', '200');
  r = guardar(p);
  ver('R3 alta + IS con un cliente: se guarda', r.ok && r.alta === true, JSON.stringify(r));
  ver('R3 detalle de dos renglones: la entrega y "despues de" con cuenta y nombre de la hoja',
    detalleDe(p) === linea1('IS') + '\n' + DESPUES_200, JSON.stringify(detalleDe(p)));
  ver('R3 motivo_obs con los dos renglones separados por " · "',
    cabDe(p.id)[0]?.[C('motivo_obs')] === `170 ENTREGA ESPECIAL (${linea1('IS')} · ${DESPUES_200})`, cabDe(p.id)[0]?.[C('motivo_obs')]);
  const idDespues = p.id;
  p = deAlta('RF', '200');
  ver('R3 alta + RF: no se pide, y lo que venga se ignora', guardar(p).ok && detalleDe(p) === linea1('RF'), detalleDe(p));
  p = deCliente('IS', '200');
  ver('R3 cliente existente + IS: no se pide, y lo que venga se ignora', guardar(p).ok && detalleDe(p) === linea1('IS'), detalleDe(p));
  conConfig({ repartidores: 'RF,CS,JG,IS' });
  p = deAlta('IS');
  ver('R3 sin la fila repartidores_recorrido: alta + IS no pide "despues de"', guardar(p).ok && detalleDe(p) === linea1('IS'), detalleDe(p));

  // R4. A la impresion (leerObservacionesDe, la lectura de la bandeja): el detalle con sus dos renglones
  const leidas = ctx.leerObservacionesDe(ctx.SpreadsheetApp.openById(), new Set([idDespues]))[idDespues] || [];
  ver('R4 a la impresion: el detalle con el salto de renglon', leidas[0]?.detalle === linea1('IS') + '\n' + DESPUES_200,
    JSON.stringify(leidas));

  // R5. Reintentos con la config cambiada: nunca se rechaza lo ya escrito
  conConfig(FILAS);
  const pg = deAlta('IS', '200');
  ver('R5 guardado con IS', guardar(pg).ok);
  conConfig({ repartidores: 'RF', repartidores_recorrido: 'IS' });
  r = guardar(pg);
  ver('R5 ya guardado, reintento con IS fuera de la lista: duplicado ok', r.ok && r.duplicado === true, JSON.stringify(r));
  conConfig(FILAS);
  const pm = deAlta('IS', '200');
  falla('pedidos_cabecera', 'appendRow', { veces: 3 });
  r = guardar(pm);
  ver('R5 a medias: primer intento sin cabecera, con la fila de la entrega', !r.ok && cabDe(pm.id).length === 0 && obsDe(pm.id).length === 1,
    JSON.stringify(r));
  conConfig({ repartidores: 'RF', repartidores_recorrido: 'IS' });
  r = guardar(pm);
  ver('R5 a medias, reintento con IS fuera de la lista: se completa', r.ok && cabDe(pm.id).length === 1 && obsDe(pm.id).length === 1,
    JSON.stringify(r));
  ver('R5 a medias: el detalle con su "despues de"', detalleDe(pm) === linea1('IS') + '\n' + DESPUES_200, JSON.stringify(detalleDe(pm)));

  ctx.getConfig = configAntes;
  ctx.getObservaciones = obsAntesR;
  console.log(`Casos de repartidores y "despues de quien": ${ok + fallas - antesR}`);
}

// ---------- entrega especial: viaje 1 o 2 en los dias de dos viajes (v44) ----------
{
  const antesV = ok + fallas;
  const configAntes = ctx.getConfig;
  const obsAntesV = ctx.getObservaciones;
  ctx.getObservaciones = () => [
    { clave: '170', codigo: '170', texto: 'ENTREGA ESPECIAL', grupo: 'condiciones', efecto: 'entrega', activa: true }];
  const BASE = { cuenta_prueba: '999', cuentas_alta: '157,158,159', repartidores: 'RF,CS,JG,IS', repartidores_recorrido: 'IS' };
  const conConfig = extra => { ctx.getConfig = () => ({ ...BASE, ...extra }); };
  const DIAS2 = { dias_dos_viajes: 'lu,ju,sa' };

  const hoyAR = ctx.Utilities.formatDate(new Date(), 'America/Argentina/Buenos_Aires', 'yyyy-MM-dd');
  const masDias = n => { const [y, m, d] = hoyAR.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
  const diaSem = iso => new Date(iso + 'T00:00:00Z').getUTCDay();
  const NOM = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  // El proximo lunes y el proximo martes desde mañana
  const proximo = n => { let k = 1; while (diaSem(masDias(k)) !== n) k++; return masDias(k); };
  const lunes = proximo(1), martes = proximo(2);
  const linea1 = (f, quien) => `${NOM[diaSem(f)]} ${f.slice(8, 10)}/${f.slice(5, 7)} · ${quien}`;
  const DESPUES_200 = 'después de: 200 Cliente 200';
  const COL_DET = ENC_OBS.indexOf('detalle');
  const datosAlta = { comercio: 'Ferretería El Tornillo', apellido: 'Gómez', contacto: 'Juan', domicilio: 'San Martín 123',
    localidad: 'Rafaela', telefono: '3492 555555', horario: '8 a 12', formula: 'E' };
  // dia: el boton tocado ('lu'), o '' si la fecha salio del calendario ("otra fecha")
  const entrega = (fecha, quien, viaje, extra = {}) => ({ fecha, dia: extra.dia ?? '', quien,
    ...(viaje !== undefined ? { viaje } : {}), ...(extra.despuesDe ? { despuesDe: extra.despuesDe } : {}) });
  const deCliente = (...a) => pedido(1, { observaciones: [{ clave: '170', items: [], entrega: entrega(...a) }] });
  const deAlta = (...a) => pedido(1, { cliente: '157', lista: 'E', alta: datosAlta,
    observaciones: [{ clave: '170', items: [], entrega: entrega(...a) }] });
  const rechazo = (nombre, ped, error) => {
    const res = guardar(ped);
    ver(nombre, !res.ok && res.error === error && obsDe(ped.id).length === 0 && cabDe(ped.id).length === 0 &&
      lin(ped.id).length === 0 && hojas.altas_clientes.slice(1).every(a => a[0] !== ped.id), JSON.stringify(res));
  };
  const detalleDe = ped => obsDe(ped.id)[0]?.[COL_DET];

  // V1. accionConfig: los dias de dos viajes
  reiniciar();
  conConfig({ dias_dos_viajes: 'lu, JU|sa,do,xx,lu' });
  let c = ctx.accionConfig({ token: 'vend' });
  ver('V1 config: dias en minusculas, sin repetir, sin domingo ni lo que no es un dia',
    JSON.stringify(c.diasDosViajes) === '["lu","ju","sa"]', JSON.stringify(c.diasDosViajes));
  conConfig({});
  c = ctx.accionConfig({ token: 'vend' });
  ver('V1 config sin la fila: lista vacia', JSON.stringify(c.diasDosViajes) === '[]', JSON.stringify(c.diasDosViajes));

  // V2. Cliente existente, lunes con IS
  conConfig(DIAS2);
  rechazo('V2 lunes + IS sin viaje: entrega_falta_viaje', deCliente(lunes, 'IS', undefined, { dia: 'lu' }), 'entrega_falta_viaje');
  let p = deCliente(lunes, 'IS', 1, { dia: 'lu' });
  let r = guardar(p);
  ver('V2 lunes + IS con viaje 1: se guarda', r.ok, JSON.stringify(r));
  ver('V2 detalle: el viaje junto a la sigla', detalleDe(p) === linea1(lunes, 'IS') + ' · V1', JSON.stringify(detalleDe(p)));
  ver('V2 motivo_obs con el viaje', cabDe(p.id)[0]?.[C('motivo_obs')] === `170 ENTREGA ESPECIAL (${linea1(lunes, 'IS')} · V1)`,
    cabDe(p.id)[0]?.[C('motivo_obs')]);

  // V3. "Otra fecha" (sin dia) que cae en lunes: se mira la fecha, no el boton
  rechazo('V3 otra fecha en lunes + IS sin viaje: entrega_falta_viaje', deCliente(lunes, 'IS'), 'entrega_falta_viaje');
  p = deCliente(lunes, 'IS', 2);
  ver('V3 otra fecha en lunes + IS con viaje 2: se guarda con V2', guardar(p).ok && detalleDe(p) === linea1(lunes, 'IS') + ' · V2',
    JSON.stringify(detalleDe(p)));

  // V4. Cuando no se pide: lo que venga se ignora
  p = deCliente(martes, 'IS', 1, { dia: 'ma' });
  ver('V4 martes + IS con viaje: se ignora, sin V', guardar(p).ok && detalleDe(p) === linea1(martes, 'IS'), JSON.stringify(detalleDe(p)));
  p = deCliente(lunes, 'RF', undefined, { dia: 'lu' });
  ver('V4 lunes + RF (no hace el recorrido): no se pide', guardar(p).ok && detalleDe(p) === linea1(lunes, 'RF'), JSON.stringify(detalleDe(p)));
  p = deCliente(lunes, 'RF', 2, { dia: 'lu' });
  ver('V4 lunes + RF con viaje: se ignora', guardar(p).ok && detalleDe(p) === linea1(lunes, 'RF'), JSON.stringify(detalleDe(p)));
  conConfig({});
  p = deCliente(lunes, 'IS', undefined, { dia: 'lu' });
  ver('V4 sin la fila dias_dos_viajes: no se pide, como antes', guardar(p).ok && detalleDe(p) === linea1(lunes, 'IS'), JSON.stringify(detalleDe(p)));
  conConfig({ dias_dos_viajes: '' });
  p = deCliente(lunes, 'IS', undefined, { dia: 'lu' });
  ver('V4 con la fila vacia: no se pide', guardar(p).ok, detalleDe(p));

  // V5. Formato (antes de buscar el id): solo 1 o 2
  conConfig(DIAS2);
  rechazo('V5 viaje 3: entrega_viaje_invalido', deCliente(lunes, 'IS', 3, { dia: 'lu' }), 'entrega_viaje_invalido');
  rechazo('V5 viaje "x": entrega_viaje_invalido', deCliente(lunes, 'IS', 'x', { dia: 'lu' }), 'entrega_viaje_invalido');
  rechazo('V5 viaje -1: entrega_viaje_invalido', deCliente(lunes, 'IS', -1, { dia: 'lu' }), 'entrega_viaje_invalido');
  rechazo('V5 viaje 1.5: entrega_viaje_invalido', deCliente(martes, 'IS', 1.5, { dia: 'ma' }), 'entrega_viaje_invalido');
  p = deCliente(lunes, 'IS', '2', { dia: 'lu' });
  ver('V5 viaje "2" (texto): vale como 2', guardar(p).ok && detalleDe(p) === linea1(lunes, 'IS') + ' · V2', JSON.stringify(detalleDe(p)));

  // V6. Cliente nuevo, lunes con IS: el viaje y "despues de quien"
  rechazo('V6 alta + lunes + IS con "despues de" y sin viaje: entrega_falta_viaje',
    deAlta(lunes, 'IS', undefined, { dia: 'lu', despuesDe: '200' }), 'entrega_falta_viaje');
  rechazo('V6 alta + lunes + IS con viaje y sin "despues de": entrega_falta_despues',
    deAlta(lunes, 'IS', 2, { dia: 'lu' }), 'entrega_falta_despues');
  p = deAlta(lunes, 'IS', 2, { dia: 'lu', despuesDe: '200' });
  r = guardar(p);
  ver('V6 alta + lunes + IS con las dos cosas: se guarda', r.ok && r.alta === true, JSON.stringify(r));
  ver('V6 detalle de dos renglones: el viaje en el primero, "despues de" en el segundo',
    detalleDe(p) === linea1(lunes, 'IS') + ' · V2\n' + DESPUES_200, JSON.stringify(detalleDe(p)));
  const idAlta = p.id;
  const leidas = ctx.leerObservacionesDe(ctx.SpreadsheetApp.openById(), new Set([idAlta]))[idAlta] || [];
  ver('V6 a la impresion: el detalle tal cual', leidas[0]?.detalle === linea1(lunes, 'IS') + ' · V2\n' + DESPUES_200,
    JSON.stringify(leidas));

  // V7. Reintentos con la config cambiada: nunca se rechaza lo ya escrito
  conConfig({});
  const pg = deCliente(lunes, 'IS', undefined, { dia: 'lu' });
  ver('V7 guardado sin la fila (no se pidio el viaje)', guardar(pg).ok);
  conConfig(DIAS2);
  r = guardar(pg);
  ver('V7 ya guardado, reintento con la fila agregada: duplicado ok', r.ok && r.duplicado === true, JSON.stringify(r));
  conConfig({});
  const pm = deCliente(lunes, 'IS', undefined, { dia: 'lu' });
  falla('pedidos_cabecera', 'appendRow', { veces: 3 });
  r = guardar(pm);
  ver('V7 a medias: primer intento sin cabecera, con la fila de la entrega', !r.ok && cabDe(pm.id).length === 0 && obsDe(pm.id).length === 1,
    JSON.stringify(r));
  conConfig(DIAS2);
  r = guardar(pm);
  ver('V7 a medias, reintento con la fila agregada: se completa', r.ok && cabDe(pm.id).length === 1 && obsDe(pm.id).length === 1,
    JSON.stringify(r));
  // Duplicado al que le falta la fila de la observacion: se escribe con su viaje
  conConfig(DIAS2);
  const pd = deCliente(lunes, 'IS', 1, { dia: 'lu' });
  ver('V7 guardado con viaje 1', guardar(pd).ok);
  hojas.pedidos_observaciones = hojas.pedidos_observaciones.filter(f => f[0] !== pd.id);
  r = guardar(pd);
  ver('V7 duplicado sin la fila de la observacion: se completa con el viaje', r.ok && r.duplicado === true &&
    detalleDe(pd) === linea1(lunes, 'IS') + ' · V1', JSON.stringify(detalleDe(pd)));

  ctx.getConfig = configAntes;
  ctx.getObservaciones = obsAntesV;
  console.log(`Casos del viaje 1 o 2: ${ok + fallas - antesV}`);
}

// ---------- cambio de cuenta de un pedido confirmado (v45) ----------
{
  const antesC = ok + fallas;
  const finAntes = ctx.getFinanzasCliente;
  ctx.getFinanzasCliente = c => ({ 100: { vendedor: 'V1', nombre: 'Cliente 100', cupoMes: 1000, pgProm3M: 5 },
    200: { vendedor: 'V1', nombre: 'Cliente 200', cupoMes: 0, pgProm3M: 0 },
    300: { vendedor: 'V2', nombre: 'Cliente 300', cupoMes: 5000, pgProm3M: 2 },
    400: { vendedor: 'V1', nombre: 'Cliente 400', cupoMes: 100000, pgProm3M: 9 },
    999: { vendedor: 'V1', nombre: 'Prueba', cupoMes: 500, pgProm3M: 0 },
    157: { vendedor: 'V1', nombre: 'NUEVO CLIENTE RF', cupoMes: 0, pgProm3M: 0 } }[c] || null);
  const ENC_CAMBIOS = ['fecha_hora', 'id_pedido', 'numero', 'cuenta_anterior', 'nombre_anterior', 'cuenta_nueva',
    'nombre_nueva', 'lista_anterior', 'lista_nueva', 'quien', 'rol', 'estaba_impreso', 'fecha_impresion_anterior',
    'impreso_por_anterior', 'total_anterior', 'total_nuevo', 'lineas_cambiadas', 'detalle_lineas', 'version'];
  const COLS_NUEVAS = ['cuenta_anterior', 'nombre_anterior', 'impresion_anterior', 'cambio_cuenta', 'cambio_cuenta_por'];
  const ENC_CAB_C = ENC_CAB.concat(COLS_NUEVAS);
  const CC = n => ENC_CAB_C.indexOf(n);
  const preparar = () => {
    reiniciar();
    hojas.pedidos_cabecera[0] = ENC_CAB_C.slice();
    hojas.cambios_cuenta = [ENC_CAMBIOS.slice()];
  };
  const cambios = () => (hojas.cambios_cuenta || [[]]).slice(1);
  const CB = n => ENC_CAMBIOS.indexOf(n);
  const fila = id => cabDe(id)[0] || [];
  const L = (o, mec, lista, base, precio, cant, mas = {}) => ({ sku: 'SKU' + o, nombre: 'Art ' + o, cantidad: cant,
    listaAplicada: lista, mecanismo: mec, precioBase: base, precio, descEfectivo: 0,
    subtotal: Math.round(precio * cant * 100) / 100, origenLinea: '', descuentoLinea: 0, ...mas });
  // Una linea de cada mecanismo: lista del cliente, otra lista, precio especial y promocion
  const pedC = (extra = {}) => pedido(4, { lineas: [L(1, 'lista_cliente', 'D', 100, 100, 1), L(2, 'otra_lista', 'F', 100, 90, 2),
    L(3, 'precio_libre', 'D', 100, 80, 3), L(4, 'promocion', 'D', 100, 70, 4, { precioPromo: 70, promoDesde: 4 })],
    totalBruto: 800, totalNeto: 800, observaciones: [{ clave: 'PAGA', items: [] }], ...extra });
  // Lo que manda el navegador: las lineas guardadas, recalculadas (mod)
  const guardadas = id => lin(id).sort((a, b) => a[1] - b[1]).map(r => ({ orden: r[1], sku: r[2], cantidad: r[4],
    mecanismo: r[7], listaAplicada: r[6], precioBase: r[8], precio: r[9], descuentoLinea: r[14] === '' ? 0 : r[14],
    precioPromo: r[15] === '' ? null : r[15], promoDesde: r[16] === '' ? null : r[16] }));
  const cambiar = (t, id, cuentaNueva, lista, mod = x => x, extra = {}) => ctx.accionCambiarCuenta({ token: t, id, cuentaNueva,
    lista, lineas: mod(guardadas(id)), totalAnterior: fila(id)[C('total_neto')], ...extra });
  // De la lista D a la E: la linea 1 sube a 110 y la 4 sale de la promocion (lista E, 120)
  const aE = ls => ls.map(l => (l.orden === 1 ? { ...l, listaAplicada: 'E', precioBase: 110, precio: 110 }
    : l.orden === 4 ? { ...l, mecanismo: 'lista_cliente', listaAplicada: 'E', precioBase: 120, precio: 120,
      descuentoLinea: 0, precioPromo: null, promoDesde: null } : l));
  const sinCambio = (nombre, id, res, error) => ver(nombre, !res.ok && res.error === error && fila(id)[C('cliente')] === '100' &&
    cambios().length === 0, JSON.stringify(res));
  // Fechas del contexto del servidor (las de aca no son instanceof Date alla)
  const haceDias = n => vm.runInContext(`new Date(${Date.now() - n * 86400000})`, ctx);
  const esFecha = x => Object.prototype.toString.call(x) === '[object Date]';

  // C1. mis_pedidos
  preparar();
  const m1 = pedC(); guardar(m1);
  const m2 = pedC(); guardar(m2);
  const deV2 = pedC({ cliente: '300' }); guardar(deV2, 'vend2');
  const viejo = pedC(); guardar(viejo); fila(viejo.id)[1] = haceDias(20);
  const anulC = pedC(); guardar(anulC); fila(anulC.id)[C('estado')] = 'anulado';
  const deCliC = pedido(1); guardar(deCliC, 'cli');
  const prueC = pedC({ cliente: '999' }); guardar(prueC);
  const datosAltaC = { comercio: 'Ferretería El Tornillo', apellido: 'Gómez', contacto: 'Juan', domicilio: 'San Martín 123',
    localidad: 'Rafaela', telefono: '3492 555555', horario: '8 a 12', formula: 'E' };
  const altaC = pedido(1, { cliente: '157', lista: 'E', alta: datosAltaC }); guardar(altaC);
  fila(m1.id)[1] = haceDias(1);
  let r = ctx.accionMisPedidos({ token: 'vend' });
  let idsC = (r.pedidos || []).map(x => x.id);
  ver('C1 vendedor: sus pedidos de los ultimos 14 dias, el mas nuevo primero',
    r.ok && JSON.stringify(idsC) === JSON.stringify([m2.id, m1.id]), JSON.stringify(idsC));
  const unoC = (r.pedidos || []).find(x => x.id === m2.id) || {};
  ver('C1 campos: numero, cuenta, nombre, fecha, total, lineas, impreso, cambiado',
    /^APP-\d+$/.test(unoC.numero) && unoC.cliente === '100' && unoC.nombre === 'Cliente 100' && !!unoC.fecha &&
    unoC.total === 800 && unoC.lineas === 4 && unoC.impreso === 'no' && unoC.cambiado === false, JSON.stringify(unoC));
  ver('C1 sin semaforo ni cupo en la respuesta', !('cupo' in unoC) && !('semaforo' in unoC), JSON.stringify(unoC));
  r = ctx.accionMisPedidos({ token: 'cli' });
  ver('C1 un cliente: rol_sin_permiso', !r.ok && r.error === 'rol_sin_permiso', JSON.stringify(r));
  r = ctx.accionMisPedidos({ token: 'ofi' });
  idsC = (r.pedidos || []).map(x => x.id);
  ver('C1 oficina: todos los vendedores, sin anulados, de clientes, pruebas, altas sin cuenta ni viejos',
    r.ok && idsC.includes(m1.id) && idsC.includes(deV2.id) && !idsC.includes(anulC.id) && !idsC.includes(deCliC.id) &&
    !idsC.includes(prueC.id) && !idsC.includes(altaC.id) && !idsC.includes(viejo.id), JSON.stringify(idsC));
  r = ctx.accionMisPedidos({ token: 'ofi', vendedor: 'V2' });
  ver('C1 oficina con filtro de vendedor', r.ok && JSON.stringify(r.pedidos.map(x => x.id)) === JSON.stringify([deV2.id]),
    JSON.stringify(r.pedidos && r.pedidos.map(x => x.id)));
  r = ctx.accionMisPedidos({ token: 'admin' });
  const pruV = (r.pedidos || []).find(x => x.id === prueC.id);
  ver('C1 admin: ve las pruebas, marcadas', r.ok && pruV && pruV.prueba === true, JSON.stringify(pruV));
  ctx.accionIntentoImpresion({ token: 'ofi', ids: [m1.id] });
  ctx.accionMarcarImpresos({ token: 'ofi', ids: [m2.id] });
  r = ctx.accionMisPedidos({ token: 'vend' });
  const est = id => ((r.pedidos || []).find(x => x.id === id) || {}).impreso;
  ver('C1 impreso: si / sin confirmar (intento)', est(m2.id) === 'si' && est(m1.id) === 'intento', est(m2.id) + ' ' + est(m1.id));

  // C2. pedido_para_cambio
  preparar();
  const q = pedC(); guardar(q);
  r = ctx.accionPedidoParaCambio({ token: 'vend', id: q.id });
  const l4 = (r.lineas || [])[3] || {};
  ver('C2 lineas con todo lo del precio, en orden', r.ok && r.lineas.length === 4 && r.lineas[1].mecanismo === 'otra_lista' &&
    r.lineas[1].listaAplicada === 'F' && l4.mecanismo === 'promocion' && l4.precioPromo === 70 && l4.promoDesde === 4 &&
    l4.precio === 70 && l4.precioBase === 100, JSON.stringify(r.lineas));
  ver('C2 cabecera: lista, total, descuentos, impreso y dias', r.lista === 'D' && r.totalNeto === 800 && r.descTotalPct === 0 &&
    r.descExtraPct === 0 && r.impreso === 'no' && r.cliente === '100' && r.dias === 0, JSON.stringify({ ...r, lineas: undefined }));
  r = ctx.accionPedidoParaCambio({ token: 'vend2', id: q.id });
  ver('C2 otro vendedor: pedido_de_otro_vendedor', !r.ok && r.error === 'pedido_de_otro_vendedor', JSON.stringify(r));
  r = ctx.accionPedidoParaCambio({ token: 'ofi', id: q.id });
  ver('C2 oficina: puede', r.ok, JSON.stringify(r.error));
  r = ctx.accionPedidoParaCambio({ token: 'cli', id: q.id });
  ver('C2 cliente: rol_sin_permiso', !r.ok && r.error === 'rol_sin_permiso', JSON.stringify(r));

  // C3. Rechazos: no se escribe nada
  preparar();
  const p3 = pedC(); guardar(p3);
  sinCambio('C3 cliente: rol_sin_permiso', p3.id, cambiar('cli', p3.id, '200', 'E', aE), 'rol_sin_permiso');
  sinCambio('C3 otro vendedor: pedido_de_otro_vendedor', p3.id, cambiar('vend2', p3.id, '300', 'E', aE), 'pedido_de_otro_vendedor');
  sinCambio('C3 cuenta nueva de otro vendedor: cuenta_de_otro_vendedor', p3.id, cambiar('vend', p3.id, '300', 'E', aE), 'cuenta_de_otro_vendedor');
  sinCambio('C3 misma cuenta: misma_cuenta', p3.id, cambiar('vend', p3.id, '100', 'D'), 'misma_cuenta');
  sinCambio('C3 cuenta que no existe: cliente_no_encontrado', p3.id, cambiar('vend', p3.id, '555', 'E', aE), 'cliente_no_encontrado');
  sinCambio('C3 cuenta invalida', p3.id, cambiar('vend', p3.id, 'abc', 'E', aE), 'cuenta_invalida');
  sinCambio('C3 a una cuenta puente: cuenta_puente', p3.id, cambiar('admin', p3.id, '157', 'E', aE), 'cuenta_puente');
  sinCambio('C3 a la cuenta de prueba: cuenta_prueba', p3.id, cambiar('admin', p3.id, '999', 'E', aE), 'cuenta_prueba');
  sinCambio('C3 lista invalida', p3.id, cambiar('vend', p3.id, '200', 'e1x', aE), 'lista_invalida');
  sinCambio('C3 total que no coincide: pedido_cambiado', p3.id, cambiar('vend', p3.id, '200', 'E', aE, { totalAnterior: 799 }), 'pedido_cambiado');
  sinCambio('C3 otro sku: lineas_distintas', p3.id,
    cambiar('vend', p3.id, '200', 'E', ls => aE(ls).map(l => (l.orden === 1 ? { ...l, sku: 'OTRO' } : l))), 'lineas_distintas');
  sinCambio('C3 otra cantidad: lineas_distintas', p3.id,
    cambiar('vend', p3.id, '200', 'E', ls => aE(ls).map(l => (l.orden === 1 ? { ...l, cantidad: 9 } : l))), 'lineas_distintas');
  sinCambio('C3 otra_lista con otro precio: lineas_distintas', p3.id,
    cambiar('vend', p3.id, '200', 'E', ls => aE(ls).map(l => (l.orden === 2 ? { ...l, precio: 95 } : l))), 'lineas_distintas');
  sinCambio('C3 otra_lista con otra lista: lineas_distintas', p3.id,
    cambiar('vend', p3.id, '200', 'E', ls => aE(ls).map(l => (l.orden === 2 ? { ...l, listaAplicada: 'E' } : l))), 'lineas_distintas');
  sinCambio('C3 precio_libre que pasa a lista: lineas_distintas', p3.id,
    cambiar('vend', p3.id, '200', 'E', ls => aE(ls).map(l => (l.orden === 3 ? { ...l, mecanismo: 'lista_cliente' } : l))), 'lineas_distintas');
  sinCambio('C3 lista del cliente que pasa a precio especial: lineas_distintas', p3.id,
    cambiar('vend', p3.id, '200', 'E', ls => aE(ls).map(l => (l.orden === 1 ? { ...l, mecanismo: 'precio_libre' } : l))), 'lineas_distintas');
  sinCambio('C3 falta una linea: lineas_distintas', p3.id, cambiar('vend', p3.id, '200', 'E', ls => aE(ls).slice(0, 3)), 'lineas_distintas');
  sinCambio('C3 precio negativo: lineas_distintas', p3.id,
    cambiar('vend', p3.id, '200', 'E', ls => aE(ls).map(l => (l.orden === 1 ? { ...l, precio: -5 } : l))), 'lineas_distintas');
  sinCambio('C3 no encontrado', p3.id, ctx.accionCambiarCuenta({ token: 'admin', id: 'nada', cuentaNueva: '200', lista: 'E',
    lineas: [], totalAnterior: 0 }), 'no_encontrado');
  fila(p3.id)[1] = haceDias(20);
  sinCambio('C3 vendedor, pedido de hace 20 dias: fuera_de_plazo', p3.id, cambiar('vend', p3.id, '200', 'E', aE), 'fuera_de_plazo');
  fila(p3.id)[1] = haceDias(0);
  const anul3 = pedC(); guardar(anul3); fila(anul3.id)[C('estado')] = 'anulado';
  r = cambiar('admin', anul3.id, '200', 'E', aE);
  ver('C3 anulado', !r.ok && r.error === 'anulado' && cambios().length === 0, JSON.stringify(r));
  const cli3 = pedido(1); guardar(cli3, 'cli');
  r = cambiar('admin', cli3.id, '200', 'D');
  ver('C3 cargado por un cliente: pedido_de_cliente', !r.ok && r.error === 'pedido_de_cliente' && cambios().length === 0, JSON.stringify(r));
  const pru3 = pedC({ cliente: '999' }); guardar(pru3);
  r = cambiar('admin', pru3.id, '200', 'E', aE);
  ver('C3 desde la cuenta de prueba: cuenta_prueba', !r.ok && r.error === 'cuenta_prueba' && fila(pru3.id)[C('cliente')] === '999',
    JSON.stringify(r));
  const alta3 = pedido(1, { cliente: '157', lista: 'E', alta: datosAltaC }); guardar(alta3);
  r = cambiar('admin', alta3.id, '200', 'E');
  ver('C3 alta sin cuenta: cuenta_puente', !r.ok && r.error === 'cuenta_puente' && fila(alta3.id)[C('cliente')] === '157',
    JSON.stringify(r));
  // Sin las columnas nuevas o sin la hoja cambios_cuenta: no se escribe nada
  hojas.cambios_cuenta = null; delete hojas.cambios_cuenta;
  sinCambio('C3 sin la hoja cambios_cuenta: faltan_columnas_cambio', p3.id, cambiar('vend', p3.id, '200', 'E', aE), 'faltan_columnas_cambio');
  hojas.cambios_cuenta = [ENC_CAMBIOS.slice()];
  hojas.pedidos_cabecera[0] = ENC_CAB.slice();
  sinCambio('C3 sin las columnas nuevas en la cabecera: faltan_columnas_cambio', p3.id, cambiar('vend', p3.id, '200', 'E', aE),
    'faltan_columnas_cambio');

  // C4. Cambio sin imprimir: 100 -> 200, lista D -> E
  preparar();
  const p4 = pedC(); guardar(p4);
  r = cambiar('vend', p4.id, '200', 'E', aE);
  ver('C4 se cambia', r.ok && r.cuenta === '200' && r.totalNeto === 1010 && r.estabaImpreso === false && r.lineasCambiadas === 2 &&
    /^APP-\d+$/.test(r.numero), JSON.stringify(r));
  const f4 = fila(p4.id);
  ver('C4 cabecera: cuenta, nombre y lista', f4[C('cliente')] === '200' && f4[C('nombre_cliente')] === 'Cliente 200' &&
    f4[C('lista')] === 'E', JSON.stringify(f4.slice(2, 4)));
  ver('C4 cabecera: totales recalculados en el servidor', f4[C('total_bruto')] === 1010 && f4[C('total_neto')] === 1010 &&
    f4[C('desc_efectivo_global')] === 7.3 && f4[C('desc_total_pct')] === 0,
    JSON.stringify([f4[C('total_bruto')], f4[C('total_neto')], f4[C('desc_efectivo_global')]]));
  ver('C4 cabecera: semaforo con el cupo del cliente nuevo', f4[C('cupo')] === 0 && f4[C('excedente')] === 1010 &&
    f4[C('semaforo')] === 'rojo' && f4[C('rojo')] === 1010 && f4[C('verde')] === 0 && f4[C('pg_prom_3m')] === 0,
    JSON.stringify(f4.slice(18, 25)));
  ver('C4 cabecera: sin aviso de reemplazo (no estaba impreso); quien y cuando',
    f4[CC('cuenta_anterior')] === '' && esFecha(f4[CC('cambio_cuenta')]) && f4[CC('cambio_cuenta_por')] === 'V1',
    JSON.stringify(f4.slice(35)));
  ver('C4 no cambian numero, vendedor ni estado', f4[C('vendedor')] === 'V1' && f4[C('estado')] === 'recibido' &&
    f4[C('cant_lineas')] === 4);
  const l = lin(p4.id).sort((a, b) => a[1] - b[1]);
  const LC = n => ENC_LIN.indexOf(n);
  ver('C4 lineas: la lista del cliente en todas', l.every(x => x[LC('lista_cliente')] === 'E'), JSON.stringify(l.map(x => x[5])));
  ver('C4 linea 1 (lista del cliente): lista E, 110', l[0][LC('lista_aplicada')] === 'E' && l[0][LC('precio_unitario')] === 110 &&
    l[0][LC('subtotal')] === 110 && l[0][LC('mecanismo')] === 'lista_cliente', JSON.stringify(l[0]));
  ver('C4 linea 2 (otra lista): intacta', l[1][LC('lista_aplicada')] === 'F' && l[1][LC('precio_unitario')] === 90 &&
    l[1][LC('mecanismo')] === 'otra_lista' && l[1][LC('subtotal')] === 180, JSON.stringify(l[1]));
  ver('C4 linea 3 (precio especial): intacta', l[2][LC('precio_unitario')] === 80 && l[2][LC('mecanismo')] === 'precio_libre' &&
    l[2][LC('subtotal')] === 240, JSON.stringify(l[2]));
  ver('C4 linea 4 (sale de la promocion): lista E, sin precio_promo ni promo_desde', l[3][LC('mecanismo')] === 'lista_cliente' &&
    l[3][LC('precio_unitario')] === 120 && l[3][LC('subtotal')] === 480 && l[3][LC('precio_promo')] === '' &&
    l[3][LC('promo_desde')] === '', JSON.stringify(l[3]));
  ver('C4 lineas: colores con el cupo nuevo (todo rojo)', l.every(x => x[LC('color')] === 'rojo'), JSON.stringify(l.map(x => x[13])));
  ver('C4 lineas: desc_efectivo recalculado', l[1][LC('desc_efectivo_linea')] === 10 && l[0][LC('desc_efectivo_linea')] === 0,
    JSON.stringify(l.map(x => x[10])));
  ver('C4 observaciones: la cuenta nueva', obsDe(p4.id).length === 1 && obsDe(p4.id)[0][2] === '200', JSON.stringify(obsDe(p4.id)));
  const cb = cambios()[0] || [];
  ver('C4 cambios_cuenta: una fila con quien, cuentas, listas, totales', cambios().length === 1 && cb[CB('id_pedido')] === p4.id &&
    cb[CB('cuenta_anterior')] === '100' && cb[CB('nombre_anterior')] === 'Cliente 100' && cb[CB('cuenta_nueva')] === '200' &&
    cb[CB('nombre_nueva')] === 'Cliente 200' && cb[CB('lista_anterior')] === 'D' && cb[CB('lista_nueva')] === 'E' &&
    cb[CB('quien')] === 'V1' && cb[CB('rol')] === 'vendedor_estandar' && cb[CB('estaba_impreso')] === 'NO' &&
    cb[CB('total_anterior')] === 800 && cb[CB('total_nuevo')] === 1010 && cb[CB('lineas_cambiadas')] === 2 &&
    cb[CB('version')] === 'v59-bandeja-vieja' && esFecha(cb[CB('fecha_hora')]), JSON.stringify(cb));
  let det = [];
  try { det = JSON.parse(cb[CB('detalle_lineas')]); } catch (e) {}
  ver('C4 cambios_cuenta: detalle de las lineas que cambiaron (antes -> despues)', det.length === 2 &&
    JSON.stringify(det[0]) === JSON.stringify([1, 'SKU1', 'lista_cliente', 100, 'lista_cliente', 110]) &&
    JSON.stringify(det[1]) === JSON.stringify([4, 'SKU4', 'promocion', 70, 'lista_cliente', 120]), cb[CB('detalle_lineas')]);
  ver('C4 registro_guardados: cuenta cambiada', regDe(p4.id).some(x => String(x[7]).indexOf('cuenta cambiada 100→200') === 0),
    JSON.stringify(regDe(p4.id).map(x => x[7])));
  // Reintento (la respuesta se perdio): mismo pedido, misma cuenta y mismos precios
  r = ctx.accionCambiarCuenta({ token: 'vend', id: p4.id, cuentaNueva: '200', lista: 'E', lineas: guardadas(p4.id), totalAnterior: 800 });
  ver('C4 reintento: ok yaCambiada, sin otra fila en cambios_cuenta', r.ok && r.yaCambiada === true && cambios().length === 1,
    JSON.stringify(r));
  // Cambio sin diferencias de precio: igual se registra, con 0 lineas cambiadas
  const p4b = pedC(); guardar(p4b);
  r = cambiar('vend', p4b.id, '400', 'D');
  ver('C4 sin diferencias de precio: se cambia, 0 lineas', r.ok && r.lineasCambiadas === 0 && fila(p4b.id)[C('total_neto')] === 800 &&
    fila(p4b.id)[C('semaforo')] === 'verde', JSON.stringify(r));

  // C5. Impreso: vuelve a pendientes con el aviso de reemplazo
  preparar();
  const p5 = pedC(); guardar(p5);
  ctx.accionMarcarImpresos({ token: 'ofi', ids: [p5.id] });
  const fechaImp = fila(p5.id)[C('fecha_impresion')];
  r = cambiar('vend', p5.id, '200', 'E', aE);
  const f5 = fila(p5.id);
  ver('C5 impreso: vuelve a pendientes', r.ok && r.estabaImpreso === true && f5[C('impreso')] === '' &&
    f5[C('fecha_impresion')] === '' && f5[C('impreso_por')] === '', JSON.stringify(f5.slice(25, 28)));
  ver('C5 cabecera: la cuenta de la hoja del deposito', f5[CC('cuenta_anterior')] === '100' &&
    f5[CC('nombre_anterior')] === 'Cliente 100' && f5[CC('impresion_anterior')] === fechaImp, JSON.stringify(f5.slice(35)));
  const cb5 = cambios()[0] || [];
  ver('C5 cambios_cuenta: estaba impreso, cuando y por quien', cb5[CB('estaba_impreso')] === 'SI' &&
    cb5[CB('fecha_impresion_anterior')] === fechaImp && cb5[CB('impreso_por_anterior')] === 'OF', JSON.stringify(cb5));
  let imp = ctx.accionPedidosParaImprimir({ token: 'ofi', modo: 'pendientes' });
  let ped5 = (imp.pedidos || []).find(x => x.id === p5.id) || {};
  ver('C5 bandeja: en pendientes, con reemplaza', ped5.cliente === '200' && ped5.reemplaza && ped5.reemplaza.cuenta === '100' &&
    ped5.reemplaza.nombre === 'Cliente 100' && ped5.reemplaza.fechaImpresion === fechaImp.toISOString(), JSON.stringify(ped5.reemplaza));
  const otro5 = (imp.pedidos || []).find(x => x.id !== p5.id);
  ver('C5 bandeja: un pedido sin cambio no trae reemplaza', !otro5 || !otro5.reemplaza);
  // A (impreso) -> B -> C sin reimprimir: la hoja del deposito sigue siendo la de A
  r = cambiar('vend', p5.id, '400', 'E');
  ver('C5 A -> B -> C: cuenta_anterior sigue en A', r.ok && r.estabaImpreso === false && fila(p5.id)[CC('cuenta_anterior')] === '100' &&
    fila(p5.id)[CC('impresion_anterior')] === fechaImp, JSON.stringify(fila(p5.id).slice(35)));
  // Vuelve a A antes de reimprimir: la hoja del deposito es la correcta, sin aviso
  r = cambiar('vend', p5.id, '100', 'E');
  ver('C5 vuelve a A: sin aviso de reemplazo', r.ok && fila(p5.id)[CC('cuenta_anterior')] === '' &&
    fila(p5.id)[CC('impresion_anterior')] === '', JSON.stringify(fila(p5.id).slice(35)));
  imp = ctx.accionPedidosParaImprimir({ token: 'ofi', modo: 'pendientes' });
  ped5 = (imp.pedidos || []).find(x => x.id === p5.id) || {};
  ver('C5 bandeja: sin reemplaza, sigue en pendientes', ped5.id === p5.id && !ped5.reemplaza, JSON.stringify(ped5.reemplaza));
  ver('C5 tres filas en cambios_cuenta', cambios().length === 3);

  // C6. Intento sin confirmar: se trata como impreso
  preparar();
  const p6 = pedC(); guardar(p6);
  ctx.accionIntentoImpresion({ token: 'ofi', ids: [p6.id] });
  const fechaInt = fila(p6.id)[C('intento_impresion')];
  r = cambiar('vend', p6.id, '200', 'E', aE);
  const f6 = fila(p6.id);
  ver('C6 intento: se vacia y queda el aviso con la fecha del intento', r.ok && r.estabaImpreso === true &&
    f6[C('intento_impresion')] === '' && f6[C('intento_por')] === '' && f6[CC('cuenta_anterior')] === '100' &&
    f6[CC('impresion_anterior')] === fechaInt, JSON.stringify(f6.slice(32, 40)));
  ver('C6 cambios_cuenta: estaba_impreso intento', (cambios()[0] || [])[CB('estaba_impreso')] === 'intento' &&
    (cambios()[0] || [])[CB('impreso_por_anterior')] === 'OF', JSON.stringify(cambios()[0]));

  // C7. marcar_impresos con la cuenta que tenia la bandeja al imprimir
  r = ctx.accionMarcarImpresos({ token: 'ofi', ids: [p6.id], cuentas: { [p6.id]: '100' } });
  ver('C7 la cuenta cambio mientras se imprimia: no marca, cambioCliente', r.ok && r.marcados === 0 &&
    JSON.stringify(r.cambioCliente) === JSON.stringify([p6.id]) && fila(p6.id)[C('impreso')] === '', JSON.stringify(r));
  r = ctx.accionMarcarImpresos({ token: 'ofi', ids: [p6.id], cuentas: { [p6.id]: '200' } });
  ver('C7 con la cuenta actual: marca', r.ok && r.marcados === 1 && r.cambioCliente.length === 0 && fila(p6.id)[C('impreso')] === 'SI',
    JSON.stringify(r));
  const p7 = pedC(); guardar(p7);
  r = ctx.accionMarcarImpresos({ token: 'ofi', ids: [p7.id] });
  ver('C7 sin cuentas (navegador anterior): marca como antes', r.ok && r.marcados === 1, JSON.stringify(r));

  // C8. Admin y oficina: sin plazo y a clientes de cualquier vendedor
  preparar();
  const p8 = pedC(); guardar(p8);
  fila(p8.id)[1] = haceDias(40);
  r = cambiar('admin', p8.id, '200', 'E', aE);
  ver('C8 admin, pedido de hace 40 dias: puede', r.ok, JSON.stringify(r));
  const p8b = pedC(); guardar(p8b);
  r = cambiar('ofi', p8b.id, '300', 'E', aE);
  ver('C8 oficina, a un cliente de otro vendedor: puede', r.ok && fila(p8b.id)[C('cliente')] === '300' &&
    fila(p8b.id)[C('vendedor')] === 'V1' && (cambios()[1] || [])[CB('rol')] === 'oficina', JSON.stringify(r));

  // C9. Descuento sobre el total: en cascada, sin las lineas en promocion
  preparar();
  const p9 = pedido(2, { lineas: [L(1, 'lista_cliente', 'D', 100, 100, 1), L(2, 'promocion', 'D', 100, 50, 2, { precioPromo: 50, promoDesde: 2 })],
    totalBruto: 200, descuentoTotal: 7, descuentoExtra: 5, totalNeto: Math.round((100 + 100 * 0.93 * 0.95) * 100) / 100 });
  guardar(p9);
  // La linea 1 pasa a 110; la 2 sigue en promocion (el grupo nuevo la tiene)
  r = cambiar('vend', p9.id, '200', 'E', ls => ls.map(x => (x.orden === 1 ? { ...x, listaAplicada: 'E', precioBase: 110, precio: 110 } : x)));
  const neto9 = Math.round((100 + 110 * ((1 - 7 / 100) * (1 - 5 / 100))) * 100) / 100;   // la cuenta del carrito
  ver('C9 cascada 7 y 5 solo sobre lo que no esta en promocion', r.ok && fila(p9.id)[C('total_neto')] === neto9 &&
    fila(p9.id)[C('total_bruto')] === 210, JSON.stringify([fila(p9.id)[C('total_bruto')], fila(p9.id)[C('total_neto')], neto9]));
  const l9 = lin(p9.id).sort((a, b) => a[1] - b[1]);
  ver('C9 la promocion que sigue: precio_promo y promo_desde', l9[1][LC('mecanismo')] === 'promocion' && l9[1][LC('precio_promo')] === 50 &&
    l9[1][LC('promo_desde')] === 2 && l9[1][LC('lista_aplicada')] === 'E', JSON.stringify(l9[1]));

  // C10. Falla la fila de cambios_cuenta (despues de verificar): el cambio queda
  // hecho y la falta, a la vista en registro_guardados
  preparar();
  const p10 = pedC(); guardar(p10);
  falla('cambios_cuenta', 'appendRow', { veces: 5 });
  r = cambiar('vend', p10.id, '200', 'E', aE);
  ver('C10 sin la fila de cambios_cuenta: el cambio queda hecho', r.ok && fila(p10.id)[C('cliente')] === '200' &&
    cambios().length === 0, JSON.stringify(r));
  ver('C10 registro_guardados lo dice', regDe(p10.id).some(x =>
    x[7] === 'cuenta cambiada 100→200 · NO SE PUDO REGISTRAR EN cambios_cuenta'), JSON.stringify(regDe(p10.id).map(x => x[7])));
  inyectar = [];

  ctx.getFinanzasCliente = finAntes;
  console.log(`Casos del cambio de cuenta: ${ok + fallas - antesC}`);
}

// ---------- ver pedidos: el pedido entero y los pedidos de un cliente (v46) ----------
{
  const antesV = ok + fallas;
  if (typeof ctx.accionVerPedido !== 'function' || typeof ctx.accionPedidosDeCliente !== 'function') {
    ver('v46: el servidor tiene ver_pedido y pedidos_de_cliente', false);
  } else {
  const finAntes = ctx.getFinanzasCliente, usrAntes = ctx.buscarUsuario, logOrig = ctx.console.log;
  // 500: cliente nuevo que todavia no esta en finanzas; 600: vendedor vacio en finanzas
  ctx.getFinanzasCliente = c => ({ 100: { vendedor: 'V1', nombre: 'Cliente 100', cupoMes: 1000, pgProm3M: 5 },
    200: { vendedor: 'V1', nombre: 'Cliente 200', cupoMes: 0, pgProm3M: 0 },
    300: { vendedor: 'V2', nombre: 'Cliente 300', cupoMes: 5000, pgProm3M: 2 },
    600: { vendedor: '', nombre: 'Sin vendedor', cupoMes: 0, pgProm3M: 0 },
    999: { vendedor: 'V1', nombre: 'Prueba', cupoMes: 500, pgProm3M: 0 },
    157: { vendedor: 'V1', nombre: 'NUEVO CLIENTE RF', cupoMes: 0, pgProm3M: 0 },
    158: { vendedor: 'V2', nombre: 'NUEVO CLIENTE JG', cupoMes: 0, pgProm3M: 0 } }[c] || null);
  tokens.vsc = { rol: 'vendedor_estandar', cod: '', usr: 'VSC' };   // vendedor sin codigo
  const COLS_V45 = ['cuenta_anterior', 'nombre_anterior', 'impresion_anterior', 'cambio_cuenta', 'cambio_cuenta_por'];
  const ENC_CAB_V = ENC_CAB.concat(COLS_V45);
  const preparar = () => { reiniciar(); hojas.pedidos_cabecera[0] = ENC_CAB_V.slice(); };
  const fila = id => cabDe(id)[0] || [];
  const haceDias = n => vm.runInContext(`new Date(${Date.now() - n * 86400000})`, ctx);
  const haceMin = n => vm.runInContext(`new Date(${Date.now() - n * 60000})`, ctx);
  const L = (o, mec, lista, base, precio, cant, mas = {}) => ({ sku: 'SKU' + o, nombre: 'Art ' + o, cantidad: cant,
    listaAplicada: lista, mecanismo: mec, precioBase: base, precio, descEfectivo: 0,
    subtotal: Math.round(precio * cant * 100) / 100, origenLinea: '', descuentoLinea: 0, ...mas });
  const pedC = (extra = {}) => pedido(4, { lineas: [L(1, 'lista_cliente', 'D', 100, 100, 1), L(2, 'otra_lista', 'F', 100, 90, 2),
    L(3, 'precio_libre', 'D', 100, 80, 3), L(4, 'promocion', 'D', 100, 70, 4, { precioPromo: 70, promoDesde: 4 })],
    totalBruto: 800, totalNeto: 800, observaciones: [{ clave: 'PAGA', items: [] }], ...extra });
  const datosAlta = { comercio: 'Ferretería El Tornillo', apellido: 'Gómez', contacto: 'Juan', domicilio: 'San Martín 123',
    localidad: 'Rafaela', telefono: '3492 555555', horario: '8 a 12', formula: 'E' };
  const lista = (t, cuenta, periodo = '3meses') => ctx.accionPedidosDeCliente({ token: t, cuenta, periodo });
  const verP = (t, id) => ctx.accionVerPedido({ token: t, id });
  const ids = r => (r.pedidos || []).map(x => x.id);
  const mismos = (a, b) => JSON.stringify(a.slice().sort()) === JSON.stringify(b.slice().sort());
  let r;
  // Un error de JavaScript en el medio no corta todas las pruebas: queda como una FALLA con su mensaje
  try {

  // VP1. Permisos de la lista: el vendedor ve todo lo de su cliente, lo cargue quien lo cargue
  preparar();
  const a1 = pedC(); guardar(a1);                                           // lo cargo V1
  const a2 = pedC(); guardar(a2, 'admin');                                  // un admin
  const a3 = pedido(1); guardar(a3, 'cli');                                 // el cliente
  const a4 = pedC(); guardar(a4); fila(a4.id)[C('vendedor')] = 'V2';        // otro vendedor
  r = lista('vend', '100');
  ver('VP1 vendedor del cliente: los cuatro (suyo, del admin, del cliente, de otro vendedor)',
    r.ok && mismos(ids(r), [a1.id, a2.id, a3.id, a4.id]), JSON.stringify(ids(r)));
  r = lista('vend2', '100');
  ver('VP1 otro vendedor: solo el que cargo el', r.ok && mismos(ids(r), [a4.id]), JSON.stringify(ids(r)));
  ver('VP1 oficina y admin: todos', mismos(ids(lista('ofi', '100')), [a1.id, a2.id, a3.id, a4.id]) &&
    mismos(ids(lista('admin', '100')), [a1.id, a2.id, a3.id, a4.id]));
  r = lista('cli', '100');
  ver('VP1 un cliente: rol_sin_permiso', !r.ok && r.error === 'rol_sin_permiso' && !r.pedidos, JSON.stringify(r));
  r = lista('vend', '100');
  ver('VP1 pedido del cliente marcado delCliente', r.pedidos.find(x => x.id === a3.id).delCliente === true &&
    r.pedidos.find(x => x.id === a1.id).delCliente === false);

  // VP2. Cliente que todavia no esta en finanzas: solo lo que cargo cada uno
  preparar();
  const n1 = pedC(); guardar(n1); fila(n1.id)[C('cliente')] = '500';
  const n2 = pedC(); guardar(n2); fila(n2.id)[C('cliente')] = '500'; fila(n2.id)[C('vendedor')] = 'V2';
  ver('VP2 sin finanzas: V1 ve el suyo, V2 el suyo, oficina los dos',
    mismos(ids(lista('vend', '500')), [n1.id]) && mismos(ids(lista('vend2', '500')), [n2.id]) &&
    mismos(ids(lista('ofi', '500')), [n1.id, n2.id]));
  ver('VP2 ver_pedido igual: el de otro vendedor, no_autorizado', verP('vend', n1.id).ok && verP('vend', n2.id).error === 'no_autorizado');

  // VP3. Vendedor sin codigo: nada, ni con la columna E vacia ni con el vendedor vacio en finanzas
  preparar();
  const s1 = pedC(); guardar(s1); fila(s1.id)[C('cliente')] = '600'; fila(s1.id)[C('vendedor')] = '';
  r = lista('vsc', '600');
  ver('VP3 vendedor sin codigo: lista vacia', r.ok && r.pedidos.length === 0, JSON.stringify(ids(r)));
  ver('VP3 vendedor sin codigo: ver_pedido no_autorizado', verP('vsc', s1.id).error === 'no_autorizado');
  ver('VP3 vendedor con codigo y vendedor vacio en finanzas: tampoco', lista('vend', '600').pedidos.length === 0);

  // VP4. Pedidos de prueba: solo el admin
  preparar();
  const pr = pedC({ cliente: '999' }); guardar(pr);
  ver('VP4 prueba: ni el vendedor ni la oficina', lista('vend', '999').pedidos.length === 0 && lista('ofi', '999').pedidos.length === 0 &&
    verP('vend', pr.id).error === 'no_autorizado' && verP('ofi', pr.id).error === 'no_autorizado');
  r = lista('admin', '999');
  ver('VP4 admin: la ve, marcada', r.ok && r.pedidos.length === 1 && r.pedidos[0].prueba === true && verP('admin', pr.id).prueba === true,
    JSON.stringify(r.pedidos));

  // VP5. Anulado, alta sin cuenta y revision (columna P)
  preparar();
  const f1 = pedC(); guardar(f1);
  const f2 = pedC(); guardar(f2); fila(f2.id)[C('estado')] = 'Anulado: repetido';
  const orig = pedido(1); guardar(orig, 'cli');
  const rev = pedC({ idOrigen: orig.id, revision: 1 }); guardar(rev);
  r = lista('vend', '100');
  ver('VP5 sin el anulado ni el original revisado: va la revision', r.ok && mismos(ids(r), [f1.id, rev.id]), JSON.stringify(ids(r)));
  const vRev = verP('vend', rev.id), vOrig = verP('vend', orig.id);
  ver('VP5 el original, por id: dice cual es su revision', vOrig.ok && vOrig.revisadoEn === vRev.numero && /^APP-\d+$/.test(vRev.numero),
    JSON.stringify([vOrig.revisadoEn, vRev.numero]));
  ver('VP5 el anulado, por id: anulado', verP('vend', f2.id).error === 'anulado');
  fila(rev.id)[C('estado')] = 'anulado';
  r = lista('vend', '100');
  ver('VP5 revision anulada: vuelve el original, marcado del cliente', mismos(ids(r), [f1.id, orig.id]) &&
    r.pedidos.find(x => x.id === orig.id).delCliente === true, JSON.stringify(ids(r)));
  // Un alta en la cuenta puente 157 (en finanzas, de V1) que cargo otro vendedor: se guarda con V1 y
  // la columna vendedor pasa a V2, como en VP2 (guardar_pedido no deja a V2 usar esa cuenta puente)
  const al = pedido(1, { cliente: '157', lista: 'E', alta: datosAlta });
  ver('VP5 (se guarda un alta en la cuenta puente 157)', guardar(al).ok);
  fila(al.id)[C('vendedor')] = 'V2';
  ver('VP5 la lista de la cuenta puente no trae el alta', lista('ofi', '157').pedidos.length === 0);

  // VP6. Alta sin cuenta por id: el vendedor de la cuenta puente en finanzas (V1) no la ve
  ver('VP6 alta de V2: V1 (vendedor de la 157 en finanzas) no_autorizado', verP('vend', al.id).error === 'no_autorizado');
  ver('VP6 alta de V2: V2, oficina y admin si', verP('vend2', al.id).ok && verP('ofi', al.id).ok && verP('admin', al.id).ok);

  // VP7. Periodos, con la fecha de hoy en Argentina (sirven cualquier dia que se corran)
  preparar();
  const ar = o => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Argentina/Buenos_Aires', ...o }).format(new Date());
  const dowHoy = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(ar({ weekday: 'short' })) + 1;
  const domHoy = Number(ar({ day: 'numeric' }));
  const mk = dias => { const x = pedC(); guardar(x); fila(x.id)[1] = haceDias(dias); return x.id; };
  const hoy = mk(0), lunes = mk(dowHoy - 1), domPas = mk(dowHoy), lunPas = mk(dowHoy + 6), antes = mk(dowHoy + 7),
    primero = mk(domHoy - 1), finAnt = mk(domHoy), d92 = mk(92), d93 = mk(93);
  const en = (periodo, id) => ids(lista('vend', '100', periodo)).includes(id);
  ver('VP7 semana: de este lunes a hoy', en('semana', hoy) && en('semana', lunes) && !en('semana', domPas) && !en('semana', antes));
  r = ctx.accionPedidosDeCliente({ token: 'vend', cuenta: '100' });
  ver('VP7 sin periodo: esta semana', r.periodo === 'semana' && ids(r).includes(hoy) && !ids(r).includes(domPas));
  ver('VP7 semana pasada: de lunes a domingo', en('semana_pasada', domPas) && en('semana_pasada', lunPas) &&
    !en('semana_pasada', antes) && !en('semana_pasada', hoy) && (dowHoy === 1 || !en('semana_pasada', lunes)));
  ver('VP7 mes: desde el 1', en('mes', primero) && en('mes', hoy) && !en('mes', finAnt));
  ver('VP7 3 meses: 92 dias si, 93 no', en('3meses', d92) && !en('3meses', d93) && en('3meses', antes));
  ver('VP7 periodo desconocido: periodo_invalido', lista('vend', '100', 'año').error === 'periodo_invalido');
  ver('VP7 sin cuenta: falta_cuenta', ctx.accionPedidosDeCliente({ token: 'vend' }).error === 'falta_cuenta');

  // VP8. Tope de 100: los mas recientes, con total y hayMas
  preparar();
  const b0 = pedC(); guardar(b0);
  const base = fila(b0.id);
  for (let k = 1; k <= 104; k++) { const c = base.slice(); c[0] = 'cop-' + k; c[1] = haceMin(k); hojas.pedidos_cabecera.push(c); }
  r = lista('vend', '100');
  const esperado = [b0.id].concat(Array.from({ length: 99 }, (_, k) => 'cop-' + (k + 1)));
  ver('VP8 105 pedidos: los 100 mas recientes, en orden', r.ok && JSON.stringify(ids(r)) === JSON.stringify(esperado),
    JSON.stringify(ids(r).slice(-3)));
  ver('VP8 marca de que hay mas', r.total === 105 && r.hayMas === true, JSON.stringify([r.total, r.hayMas]));
  r = lista('vend', '200');
  ver('VP8 con menos de 100: hayMas false', r.hayMas === false && r.total === 0);

  // VP9. Fechas escritas a mano como texto: nunca llegan al orden con NaN
  preparar();
  const t1 = pedC(); guardar(t1); fila(t1.id)[1] = haceDias(0);
  const t2 = pedC(); guardar(t2); fila(t2.id)[1] = 'escrita a mano';
  const t3 = pedC(); guardar(t3); fila(t3.id)[1] = '25/11/2026';
  const t4 = pedC(); guardar(t4); fila(t4.id)[1] = new Date(Date.now() - 3600000).toISOString();   // texto legible
  const t5 = pedC(); guardar(t5); fila(t5.id)[1] = haceDias(2);
  const t6 = pedC(); guardar(t6); fila(t6.id)[1] = '';
  r = lista('vend', '100');
  ver('VP9 fechas a mano: las ilegibles afuera, el texto legible en su lugar, orden por instante',
    r.ok && JSON.stringify(ids(r)) === JSON.stringify([t1.id, t4.id, t5.id]) && r.total === 3, JSON.stringify(ids(r)));

  // VP10. Campos de la lista, uno por uno
  preparar();
  const c1 = pedC(); guardar(c1);
  r = lista('vend', '100');
  ver('VP10 lista: arriba ok, periodo, pedidos, total, hayMas', JSON.stringify(Object.keys(r)) ===
    JSON.stringify(['ok', 'periodo', 'pedidos', 'total', 'hayMas']), JSON.stringify(Object.keys(r)));
  ver('VP10 lista: por pedido, solo estos campos', JSON.stringify(Object.keys(r.pedidos[0])) ===
    JSON.stringify(['id', 'numero', 'fecha', 'cliente', 'nombre', 'total', 'lineas', 'impreso', 'delCliente', 'prueba']),
    JSON.stringify(Object.keys(r.pedidos[0])));

  // VP11. ver_pedido: campos, lineas y observaciones, nada de finanzas
  r = verP('vend', c1.id);
  ver('VP11 cabecera: solo estos campos', JSON.stringify(Object.keys(r)) === JSON.stringify(['ok', 'id', 'numero', 'fecha',
    'cliente', 'nombre', 'cargadoPor', 'delCliente', 'revisadoEn', 'revisionDe', 'revisionDeId', 'revisionesDe', 'diferencias', 'prueba', 'impreso', 'fechaImpresion', 'cambiado', 'lista',
    'totalBruto', 'descTotalPct', 'descExtraPct', 'totalNeto', 'obsLibre', 'sePuedeCambiar', 'lineas', 'obsLeidas', 'observaciones']),
    JSON.stringify(Object.keys(r)));
  ver('VP11 lineas: en orden, solo estos campos', r.lineas.length === 4 && r.lineas.every((l, k) => l.orden === k + 1 &&
    JSON.stringify(Object.keys(l)) === JSON.stringify(['orden', 'sku', 'nombre', 'cantidad', 'precio', 'subtotal', 'promo', 'descLinea'])),
    JSON.stringify(r.lineas));
  ver('VP11 precio, subtotal y promocion', r.lineas[1].precio === 90 && r.lineas[1].subtotal === 180 && r.lineas[1].promo === false &&
    r.lineas[3].promo === true && r.lineas[3].descLinea === null, JSON.stringify([r.lineas[1], r.lineas[3]]));
  ver('VP11 observaciones: texto, sin importes', r.obsLeidas === true && r.observaciones.length === 1 &&
    r.observaciones[0].texto === 'PAGA TOTAL DE BOLETA' &&
    JSON.stringify(Object.keys(r.observaciones[0])) === JSON.stringify(['codigo', 'texto', 'detalle', 'efecto', 'items']),
    JSON.stringify(r.observaciones));
  ver('VP11 nada de finanzas ni del semaforo', !/cupo|semaforo|excedente|pg_?prom|color|precioBase|precioLista|importe/i.test(JSON.stringify(r)));
  ver('VP11 totales y "se puede cambiar"', r.totalNeto === 800 && r.totalBruto === 800 && r.lista === 'D' && r.sePuedeCambiar === true);
  ver('VP11 otro vendedor, cliente ajeno cargado por V1: no_autorizado', verP('vend2', c1.id).error === 'no_autorizado');
  ver('VP11 id inexistente / sin id', verP('vend', 'no-existe').error === 'no_encontrado' && verP('vend', '').error === 'sin_ids');
  ver('VP11 un cliente: rol_sin_permiso', verP('cli', c1.id).error === 'rol_sin_permiso');

  // VP12. Quien lo cargo: solo un nombre, nunca la columna F
  ctx.buscarUsuario = c => (c === 'V1' ? { nombre: 'Vendedor Uno' } : null);
  ver('VP12 usuario activo: su nombre', verP('vend', c1.id).cargadoPor === 'Vendedor Uno');
  fila(c1.id)[C('usuario')] = 'CLAVE-BORRADA-77';
  r = verP('vend', c1.id);
  ver('VP12 usuario borrado o inactivo: texto neutro, sin la clave', r.cargadoPor === 'usuario que ya no está activo' &&
    !JSON.stringify(r).includes('CLAVE-BORRADA-77'), r.cargadoPor);
  fila(c1.id)[C('usuario')] = '';
  ver('VP12 columna F vacia: sin dato', verP('vend', c1.id).cargadoPor === 'sin dato');
  const dc = pedido(1); guardar(dc, 'cli');
  ver('VP12 pedido del cliente: el cliente', verP('vend', dc.id).cargadoPor === 'el cliente');
  ctx.buscarUsuario = usrAntes;

  // VP13. Lectura acotada: con una historia vieja grande, ver_pedido lee lo mismo
  preparar();
  const g1 = pedC(); guardar(g1);
  const medir = fn => { lecturas = []; const rr = fn(); return { rr, l: lecturas.slice() }; };
  const celdas = (l, h) => l.filter(x => x[0] === h && x[1] === 'getValues').reduce((a, x) => a + x[2], 0);
  const m0 = medir(() => verP('vend', g1.id));
  hojas.pedidos_lineas.splice(1, 0, ...Array.from({ length: 3000 }, (_, k) =>
    ['viejo-' + (k % 300), k % 10 + 1, 'SKU', 'Art', 1, 'D', 'D', 'lista_cliente', 100, 100, 0, 100, '', '', 0, '', '']));
  hojas.pedidos_observaciones.splice(1, 0, ...Array.from({ length: 300 }, (_, k) =>
    ENC_OBS.map((n, j) => (j === 0 ? 'viejo-' + k : ''))));
  const m1 = medir(() => verP('vend', g1.id));
  ver('VP13 historia grande: las mismas celdas de lineas y observaciones', m1.rr.ok &&
    celdas(m1.l, 'pedidos_lineas') === celdas(m0.l, 'pedidos_lineas') &&
    celdas(m1.l, 'pedidos_observaciones') === celdas(m0.l, 'pedidos_observaciones'),
    JSON.stringify([celdas(m0.l, 'pedidos_lineas'), celdas(m1.l, 'pedidos_lineas')]));
  ver('VP13 ninguna hoja entera salvo la cabecera', m1.l.filter(x => x[1] === 'getDataRange').every(x => x[0] === 'pedidos_cabecera'),
    JSON.stringify(m1.l.filter(x => x[1] === 'getDataRange')));
  const tfs = m1.l.filter(x => x[1] === 'textFinder');
  ver('VP13 dos busquedas por id: lineas y observaciones, columna A', tfs.length === 2 &&
    mismos(tfs.map(x => x[0] + ' ' + x[2]), ['pedidos_lineas A2:A', 'pedidos_observaciones A2:A']), JSON.stringify(tfs));
  const m2 = medir(() => lista('vend', '100'));
  ver('VP13 pedidos_de_cliente: solo la cabecera, sin busquedas', m2.rr.ok && m2.l.every(x => x[0] === 'pedidos_cabecera') &&
    !m2.l.some(x => x[1] === 'textFinder'), JSON.stringify(m2.l));

  // VP14. Columnas corridas: se detectan y no se devuelve nada
  ver('VP14 la cabecera simulada esta en el orden que lee Codigo.gs', ctx.cabeceraCorrida(ENC_CAB_V) === '' &&
    ctx.lineasCorridas(ENC_LIN) === '', ctx.cabeceraCorrida(ENC_CAB_V) + ' | ' + ctx.lineasCorridas(ENC_LIN));
  const insertar = (h, k) => hojas[h].forEach((f, i) => f.splice(k, 0, i === 0 ? 'columna_nueva' : ''));
  preparar();
  const h1 = pedC(); guardar(h1);
  insertar('pedidos_cabecera', 3);
  ver('VP14 una columna insertada en la cabecera: nombra las corridas',
    ctx.cabeceraCorrida(hojas.pedidos_cabecera[0]).startsWith('nombre_cliente, vendedor'), ctx.cabeceraCorrida(hojas.pedidos_cabecera[0]));
  r = lista('vend', '100');
  ver('VP14 pedidos_de_cliente con la cabecera corrida: columnas_corridas, sin pedidos', !r.ok && r.error === 'columnas_corridas' &&
    !('pedidos' in r), JSON.stringify(r).slice(0, 200));
  r = verP('vend', h1.id);
  ver('VP14 ver_pedido con la cabecera corrida: columnas_corridas, sin datos', !r.ok && r.error === 'columnas_corridas' &&
    !('lineas' in r), JSON.stringify(r).slice(0, 200));
  preparar();
  const h2 = pedC(); guardar(h2);
  insertar('pedidos_lineas', 5);
  r = verP('vend', h2.id);
  ver('VP14 ver_pedido con las lineas corridas: columnas_corridas', !r.ok && r.error === 'columnas_corridas', JSON.stringify(r).slice(0, 200));

  // VP15. Columnas que se leen por nombre: si el nombre no esta, no se lee la posicion a ciegas
  const soloError = x => JSON.stringify(Object.keys(x)) === JSON.stringify(['ok', 'error']) && x.error === 'columnas_corridas';
  ['estado', 'rol_creador', 'impreso', 'fecha_impresion'].forEach(n => {
    preparar();
    const e1 = pedC(); guardar(e1);
    hojas.pedidos_cabecera[0][ENC_CAB_V.indexOf(n)] = n.toUpperCase();   // renombrado
    const rl = lista('vend', '100'), rv = verP('vend', e1.id);
    ver(`VP15 ${n} renombrado: las dos acciones columnas_corridas, solo { ok, error }`, soloError(rl) && soloError(rv),
      JSON.stringify([rl, rv]).slice(0, 200));
    ver(`VP15 ${n} renombrado: la guarda lo nombra`, ctx.cabeceraCorrida(hojas.pedidos_cabecera[0]).includes(n + ' (no esta)'));
  });

  // VP16. Los numeros escritos a mano en la guarda, contra las constantes de Codigo.gs
  const enCtx = x => vm.runInContext(x, ctx);
  ver('VP16 la columna numero de la guarda es COL_NUMERO - 1', enCtx("CAB_POR_POSICION.find(x => x[1] === 'numero')[0] === COL_NUMERO - 1"));
  ver('VP16 la guarda de la cabecera no pasa de COL_NUMERO (A a AD, lo que escribe guardar_pedido)', enCtx('CAB_POR_POSICION.every(x => x[0] < COL_NUMERO)'));
  ver('VP16 la guarda de las lineas entra en N_COLS_LIN (el ancho del encabezado que se lee)', enCtx('LIN_POR_POSICION.every(x => x[0] < N_COLS_LIN)'));
  ver('VP16 usuario en la posicion 5, la que lee el bloque', enCtx("CAB_POR_POSICION.some(x => x[0] === 5 && x[1] === 'usuario')"));

  // VP17. comprobarEncabezados: solo lee la fila 1 y marca cada diferencia
  preparar();
  const salida = [], logAntes = ctx.console.log;
  ctx.console.log = (...a) => salida.push(a.join(' '));
  const escr0 = registro.length;
  lecturas = [];
  ctx.comprobarEncabezados();
  ver('VP17 planilla en orden: todo coincide', /^Todo coincide/.test(salida[salida.length - 1]), salida.slice(-1)[0]);
  ver('VP17 solo lee la fila 1: sin escrituras ni hojas enteras', registro.length === escr0 &&
    !lecturas.some(x => x[1] === 'getDataRange' || x[1] === 'textFinder') &&
    lecturas.filter(x => x[1] === 'getValues').length === 3, JSON.stringify(lecturas));
  salida.length = 0;
  hojas.pedidos_cabecera[0][C('vendedor')] = 'Vendedor';
  hojas.pedidos_cabecera[0][ENC_CAB_V.indexOf('estado')] = 'estado_';
  hojas.pedidos_observaciones[0][7] = 'Texto';
  ctx.comprobarEncabezados();
  ver('VP17 tres diferencias: la columna E, la que falta por nombre y la H de observaciones',
    salida.some(l => l.startsWith('DISTINTO E1') && l.includes('"Vendedor"')) &&
    salida.some(l => l.startsWith('NO ESTA') && l.includes('"estado"')) &&
    salida.some(l => l.startsWith('DISTINTO H1') && l.includes('"Texto"')) &&
    /^HAY 3 DIFERENCIAS/.test(salida[salida.length - 1]), JSON.stringify(salida));
  ctx.console.log = logAntes;

  // VP18. Observaciones: sin, con, o la hoja no se pudo leer (nunca igual que "sin")
  preparar();
  const o0 = pedC({ observaciones: [] }); guardar(o0);
  const o1 = pedC(); guardar(o1);
  r = verP('vend', o0.id);
  ver('VP18 sin observaciones: obsLeidas true y lista vacia', r.ok && r.obsLeidas === true && r.observaciones.length === 0, JSON.stringify(r.observaciones));
  r = verP('vend', o1.id);
  ver('VP18 con observaciones: obsLeidas true y la lista', r.ok && r.obsLeidas === true && r.observaciones.length === 1);
  hojas.pedidos_observaciones[0][7] = 'TEXTO';   // encabezado renombrado
  r = verP('vend', o1.id);
  ver('VP18 encabezado de observaciones renombrado: obsLeidas false, el pedido igual se ve', r.ok && r.obsLeidas === false &&
    r.observaciones.length === 0 && r.lineas.length === 4, JSON.stringify({ obsLeidas: r.obsLeidas, n: r.observaciones && r.observaciones.length }));
  hojas.pedidos_observaciones[0][7] = 'texto';
  hojaQueFalla = 'pedidos_observaciones';
  r = verP('vend', o1.id);
  ver('VP18 Google falla al abrir la hoja de observaciones: obsLeidas false, sin caerse', r.ok && r.obsLeidas === false, JSON.stringify(r).slice(0, 200));
  hojaQueFalla = null;
  delete hojas.pedidos_observaciones;
  r = verP('vend', o1.id);
  ver('VP18 sin la hoja de observaciones: obsLeidas false', r.ok && r.obsLeidas === false);

  // VP19. medirLecturasPedidos (el paso 0): solo lee, y cada medicion va por separado
  preparar();
  for (let k = 0; k < 3; k++) { const x = pedC(); guardar(x); }
  const sal19 = [], log19 = ctx.console.log;
  const correr19 = () => { sal19.length = 0; ctx.console.log = (...a) => sal19.push(a.join(' ')); try { ctx.medirLecturasPedidos(); } finally { ctx.console.log = log19; } };
  const linea19 = p => sal19.find(l => l.startsWith(p)) || '';
  const escr19 = registro.length, props19 = JSON.stringify(props);
  correr19();
  ver('VP19 cada medicion dice su resultado, sin fallas', ['Tamanos', 'M1', 'Crecimiento', 'M2', 'M3', 'M4', 'M5', 'M6', 'M0', 'Total']
    .every(p => linea19(p)) && !sal19.some(l => l.includes('FALLO')), JSON.stringify(sal19));
  ver('VP19 solo lee: ninguna escritura ni propiedad', registro.length === escr19 && JSON.stringify(props) === props19);
  ver('VP19 no muestra nombres de clientes', !sal19.some(l => l.includes('Cliente 100')));
  delete hojas.pedidos_observaciones;
  correr19();
  ver('VP19 una medicion que falla lo dice y las demas siguen', linea19('M6').includes('FALLO') && linea19('M5') &&
    !linea19('M5').includes('FALLO') && !!linea19('Total'), JSON.stringify(sal19));

  } catch (e) {
    ver('ver pedidos: la seccion se corto con un error de JavaScript: ' + String((e && e.message) || e).slice(0, 160), false);
  } finally {
    delete tokens.vsc;
    ctx.getFinanzasCliente = finAntes;
    ctx.buscarUsuario = usrAntes;
    ctx.console.log = logOrig;
    hojaQueFalla = null;
  }
  }
  console.log(`Casos de ver pedidos: ${ok + fallas - antesV}`);
}

// ---------- filtro de fechas por instante (v47) ----------
{
  const antesF = ok + fallas;
  const fdReal = ctx.Utilities.formatDate, logF = ctx.console.log;
  try {
  if (typeof ctx.medianocheAR !== 'function' || typeof ctx.inicioDelDia !== 'function' ||
      typeof ctx.comprobarFiltroFechas !== 'function') {
    ver('v47: el servidor tiene medianocheAR, inicioDelDia y comprobarFiltroFechas', false);
  } else {
  const ZONA = 'America/Argentina/Buenos_Aires', DIA = 86400000;
  const enCtx = ms => vm.runInContext(`new Date(${ms})`, ctx);
  const hoyAR = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(new Date());
  const isoMenos = k => { const [y, m, d] = hoyAR.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d - k)).toISOString().slice(0, 10); };
  // El inicio del dia calculado aca, sin el codigo del servidor: el primer minuto cuyo dia, en esa zona, es iso
  const primerMinuto = (iso, zona) => {
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: zona });
    const base = Date.parse(iso + 'T00:00:00Z');
    for (let t = base - 16 * 3600000; t <= base + 16 * 3600000; t += 60000) if (fmt.format(new Date(t)) === iso) return t;
    return NaN;
  };
  const M = k => primerMinuto(isoMenos(k), ZONA);
  const rangos = ['semana', 'semana_pasada', 'mes', '3meses'].map(p => [p, ctx.rangoPeriodo(p)]);
  const K = new Set([0, -1, 14, 15]);
  rangos.forEach(([, r]) => { K.add(r[0] - 1); K.add(r[1]); });

  // FF1. Tabla de bordes: el corte por instante da lo mismo que diasDesde
  const casos = [];
  K.forEach(k => {
    const m = M(k);
    [[0, 'medianoche'], [-1, 'menos 1 ms'], [-60000, '23:59 del dia anterior'], [DIA - 60000, '23:59 del mismo dia'],
     [-DIA, 'un dia antes']].forEach(([d, q]) => casos.push([`M(${k}) ${q}`, enCtx(m + d)]));
  });
  casos.push(['ahora', enCtx(Date.now())], ['texto a mano ilegible', 'a mano'], ['celda vacia', ''],
    ['Date invalido', enCtx(NaN)], ['texto legible', '2026-11-20'], ['texto con el dia limite', isoMenos(14)],
    ['futura (mañana a la 1)', enCtx(M(-1) + 3600000)]);
  ver('FF1 medianocheAR(k) es el inicio del dia de Argentina calculado aparte',
    [...K].every(k => ctx.medianocheAR(k) === M(k)), [...K].map(k => k + ': ' + ctx.medianocheAR(k) + '/' + M(k)).join(', '));
  [14, 15].forEach(n => {
    const desde = ctx.medianocheAR(n), mal = [];
    let dentro = 0;
    casos.forEach(([q, v]) => {
      const viejo = ctx.diasDesde(v) <= n;
      const t = ctx.instanteDe(v);
      const nuevo = Number.isFinite(t) && t >= desde;
      if (viejo) dentro++;
      if (viejo !== nuevo) mal.push(q);
    });
    ver(`FF1 hasta ${n} dias: igual que diasDesde en las ${casos.length} fechas de borde`, mal.length === 0, mal.join(' | '));
    ver(`FF1 hasta ${n} dias: hay fechas de los dos lados del limite`, dentro > 0 && dentro < casos.length, String(dentro));
  });
  rangos.forEach(([p, r]) => {
    const hoy = fdReal(new Date(), ZONA, 'yyyy-MM-dd');
    const desde = ctx.medianocheAR(r[1], hoy), hasta = ctx.medianocheAR(r[0] - 1, hoy), mal = [];
    let dentro = 0;
    casos.forEach(([q, v]) => {
      const t = ctx.instanteDe(v), d = ctx.diasDesde(v);
      const viejo = Number.isFinite(t) && d >= r[0] && d <= r[1];
      const nuevo = Number.isFinite(t) && t >= desde && t < hasta;
      if (viejo) dentro++;
      if (viejo !== nuevo) mal.push(q);
    });
    ver(`FF1 periodo ${p} [${r}]: igual que diasDesde en las fechas de borde`, mal.length === 0, mal.join(' | '));
    ver(`FF1 periodo ${p}: hay fechas de los dos lados`, dentro > 0 && dentro < casos.length, String(dentro));
  });

  // FF1b. El desplazamiento se pregunta, no se supone: dias con cambio de hora
  [['America/Argentina/Buenos_Aires', '2009-01-10', 'en pleno horario de verano, -02:00'],
   ['America/Argentina/Buenos_Aires', '2008-10-19', 'el reloj se adelanto a la medianoche'],
   ['America/Argentina/Buenos_Aires', '2009-03-15', 'el reloj se atraso a la medianoche'],
   ['America/Sao_Paulo', '2018-11-04', 'se adelanto a la medianoche'],
   ['America/Sao_Paulo', '2019-02-17', 'se atraso a la medianoche'],
   ['America/New_York', '2026-03-08', 'se adelanta a las 2'],
   ['America/New_York', '2026-11-01', 'se atrasa a las 2']].forEach(([z, iso, q]) => {
    const e = primerMinuto(iso, z), g = ctx.inicioDelDia(iso, z);
    ver(`FF1b inicioDelDia ${z} ${iso} (${q})`, g === e, new Date(g).toISOString() + ' contra ' + new Date(e).toISOString());
  });
  ver('FF1b la tabla distingue: con -03:00 fijo, el 10/01/2009 habria empezado una hora tarde',
    primerMinuto('2009-01-10', ZONA) === Date.parse('2009-01-10T02:00:00Z'));

  // FF1c. Un desplazamiento que no se puede leer corta con error: no se supone
  ctx.Utilities.formatDate = (d, z, f) => (f === 'Z' ? 'GMT' : fdReal(d, z, f));
  let err = '';
  try { ctx.medianocheAR(0); } catch (e) { err = String((e && e.message) || e); }
  ctx.Utilities.formatDate = fdReal;
  ver('FF1c desplazamiento ilegible: error zona_ilegible', err.includes('zona_ilegible'), err);

  // FF2. De punta a punta: mis_pedidos y pedidos_de_cliente devuelven lo mismo que con el filtro viejo
  const COLS_V45 = ['cuenta_anterior', 'nombre_anterior', 'impresion_anterior', 'cambio_cuenta', 'cambio_cuenta_por'];
  // Una cabecera con una fila por fecha: copias de un pedido real de V1 al cliente 100, con otro id y otra fecha
  const armar = valores => {
    reiniciar();
    hojas.pedidos_cabecera[0] = ENC_CAB.concat(COLS_V45);
    const base = pedido(1); guardar(base);
    const modelo = cabDe(base.id)[0].slice();
    hojas.pedidos_cabecera.length = 1;
    valores.forEach((v, k) => { const f = modelo.slice(); f[0] = 'ff-' + k; f[1] = v; hojas.pedidos_cabecera.push(f); });
  };
  const idsDe = r => (r.pedidos || []).map(x => x.id).sort();
  const esperados = cumple => casos.map((c, k) => (cumple(c[1]) ? 'ff-' + k : null)).filter(Boolean).sort();
  armar(casos.map(c => c[1]));
  const espMis = esperados(v => ctx.diasDesde(v) <= 14);
  ['ofi', 'vend'].forEach(t => {
    const r = ctx.accionMisPedidos({ token: t });
    ver(`FF2 mis_pedidos (${t}): los mismos pedidos que con diasDesde`,
      r.ok && JSON.stringify(idsDe(r)) === JSON.stringify(espMis), JSON.stringify(idsDe(r)) + ' contra ' + JSON.stringify(espMis));
  });
  rangos.forEach(([p, rg]) => {
    const r = ctx.accionPedidosDeCliente({ token: 'ofi', cuenta: '100', periodo: p });
    const esp = esperados(v => Number.isFinite(ctx.instanteDe(v)) && ctx.diasDesde(v) >= rg[0] && ctx.diasDesde(v) <= rg[1]);
    ver(`FF2 pedidos_de_cliente ${p}: los mismos pedidos que con diasDesde`,
      r.ok && JSON.stringify(idsDe(r)) === JSON.stringify(esp), JSON.stringify(idsDe(r)) + ' contra ' + JSON.stringify(esp));
  });

  // FF4. comprobarFiltroFechas (para el editor): con esta cabecera, todo coincide, y solo lee
  const sal = [], escr = registro.length;
  ctx.console.log = (...a) => sal.push(a.join(' '));
  try { ctx.comprobarFiltroFechas(); } finally { ctx.console.log = logF; }
  ver('FF4 comprobarFiltroFechas: seis comparaciones ok y "Todo coincide"',
    sal.filter(l => l.startsWith('ok')).length === 6 && !sal.some(l => l.startsWith('DISTINTO')) &&
    /Todo coincide/.test(sal[sal.length - 1] || ''), JSON.stringify(sal));
  ver('FF4 comprobarFiltroFechas solo lee', registro.length === escr);

  // FF3. Costo: formatDate se llama una cantidad fija de veces, no una por fila
  let nFD = 0;
  const llamadasFD = n => {
    ctx.Utilities.formatDate = fdReal;
    armar(Array.from({ length: n }, (_, k) => enCtx(Date.now() - (k % 10) * DIA)));
    ctx.Utilities.formatDate = (...a) => { nFD++; return fdReal(...a); };
    nFD = 0; ctx.accionMisPedidos({ token: 'ofi' });
    const a = nFD;
    nFD = 0; ctx.accionPedidosDeCliente({ token: 'ofi', cuenta: '100', periodo: '3meses' });
    return [a, nFD];
  };
  const chico = llamadasFD(20), grande = llamadasFD(400);
  ctx.Utilities.formatDate = fdReal;
  ver('FF3 mis_pedidos: las mismas llamadas a formatDate con 20 y con 400 filas, como mucho 4',
    chico[0] === grande[0] && grande[0] <= 4, chico[0] + ' y ' + grande[0]);
  ver('FF3 pedidos_de_cliente: las mismas con 20 y con 400 filas, como mucho 8',
    chico[1] === grande[1] && grande[1] <= 8, chico[1] + ' y ' + grande[1]);
  }
  } catch (e) {
    ver('filtro de fechas: la seccion se corto con un error de JavaScript: ' + String((e && e.message) || e).slice(0, 160), false);
  } finally {
    ctx.Utilities.formatDate = fdReal;
    ctx.console.log = logF;
  }
  console.log(`Casos del filtro de fechas: ${ok + fallas - antesF}`);
}

// ---------- carrito por cliente: la lista clientes_carrito (v48) ----------
{
  const antesC = ok + fallas;
  const configAntes = ctx.getConfig;
  try {
  const conLista = valor => {
    ctx.getConfig = () => ({ cuenta_prueba: '999', cuentas_alta: '157,158,159', ...(valor === undefined ? {} : { clientes_carrito: valor }) });
  };
  const get = parametros => ctx.doGet({ parameter: parametros });

  // CC1. La lista de la fila clientes_carrito
  conLista(undefined);
  ver('CC1 sin la fila: lista vacia', JSON.stringify(ctx.cuentasCarrito()) === '[]');
  conLista('');
  ver('CC1 fila vacia: lista vacia', JSON.stringify(ctx.cuentasCarrito()) === '[]');
  conLista(' 7, 100 |20271  300 ');
  ver('CC1 con comas, barras y espacios', JSON.stringify(ctx.cuentasCarrito()) === '["7","100","20271","300"]', JSON.stringify(ctx.cuentasCarrito()));

  // CC2. doGet carrito_cliente: solo si o no
  conLista('7,100');
  ver('CC2 cuenta en la lista: habilitado', JSON.stringify(get({ accion: 'carrito_cliente', cuenta: '100' })) === '{"ok":true,"habilitado":true}');
  ver('CC2 cuenta fuera de la lista: no', JSON.stringify(get({ accion: 'carrito_cliente', cuenta: '200' })) === '{"ok":true,"habilitado":false}');
  ver('CC2 sin cuenta: no', get({ accion: 'carrito_cliente' }).habilitado === false);
  ver('CC2 cuentas que contienen a una de la lista (10, 1000, 70): no',
    ['10', '1000', '70'].every(c => get({ accion: 'carrito_cliente', cuenta: c }).habilitado === false));
  ver('CC2 con espacios alrededor: la misma cuenta', get({ accion: 'carrito_cliente', cuenta: ' 100 ' }).habilitado === true);
  conLista(undefined);
  ver('CC2 sin la fila: nadie', get({ accion: 'carrito_cliente', cuenta: '100' }).habilitado === false);

  // CC3. guardar_pedido: el servidor rechaza una cuenta que no esta en la lista
  reiniciar(); conLista('100');
  const pc = pedido(1);
  let r = guardar(pc, 'cli');
  ver('CC3 cliente en la lista: guarda', r.ok && cabDe(pc.id).length === 1, JSON.stringify(r));
  reiniciar(); conLista('7');
  const escr = registro.length;
  const pf = pedido(1);
  r = guardar(pf, 'cli');
  ver('CC3 cliente fuera de la lista: carrito_no_habilitado', !r.ok && r.error === 'carrito_no_habilitado', JSON.stringify(r));
  ver('CC3 fuera de la lista: no escribe nada (ni lineas, ni cabecera, ni registro)', registro.length === escr && cab().length === 0 &&
    hojas.pedidos_lineas.length === 1 && hojas.registro_guardados.length === 1, JSON.stringify(registro.slice(escr)));
  conLista(undefined);
  r = guardar(pedido(1), 'cli');
  ver('CC3 sin la fila: el cliente se rechaza', !r.ok && r.error === 'carrito_no_habilitado');
  ver('CC3 sin la fila: el vendedor guarda igual', guardar(pedido(1), 'vend').ok);
  ver('CC3 sin la fila: el admin guarda igual', guardar(pedido(1), 'admin').ok);

  // CC4. Un reintento de un pedido ya guardado, con la cuenta sacada de la lista en el medio
  reiniciar(); conLista('100');
  const pd = pedido(2);
  guardar(pd, 'cli');
  conLista('7');
  r = guardar(pd, 'cli');
  ver('CC4 reintento de un pedido ya guardado con la cuenta fuera de la lista: duplicado ok', r.ok && r.duplicado === true, JSON.stringify(r));
  ver('CC4 y no duplica nada', cabDe(pd.id).length === 1 && lin(pd.id).length === 2);

  // CC5. Version
  ver('CC5 version del servidor: v59-bandeja-vieja', get({ accion: 'version' }).version === 'v59-bandeja-vieja');
  } catch (e) {
    ver('carrito por cliente: la seccion se corto con un error de JavaScript: ' + String((e && e.message) || e).slice(0, 160), false);
  } finally {
    ctx.getConfig = configAntes;
  }
  console.log(`Casos del carrito por cliente: ${ok + fallas - antesC}`);
}

// ---------- contrato con servidor_simulado.cjs (el de prueba_carrito_cliente.mjs) ----------
// Los dos simuladores corren la misma secuencia y tienen que dar las mismas hojas y
// respuestas. Cubre solo los caminos de la prueba de punta a punta: guardar como
// vendedor y como cliente (nuevo, repetido, otra cuenta y la revision),
// pedidos_pendientes, pedido_detalle, doGet carrito_cliente, el TextFinder sobre A2:A
// y Utilities.formatDate en los formatos que usa el servidor. Queda afuera lo que no
// usa esa prueba (la bandeja, el cambio de cuenta, las altas, las observaciones, la
// cache, las fallas inyectadas) y el login: este simulador no firma tokens (usa
// tokens fijos); el login real lo prueba la de punta a punta (si la firma fallara, no
// habria token y sus casos fallarian)
{
  const antesK = ok + fallas;
  const configAntes = ctx.getConfig;
  try {
  const { crearServidor } = require('./servidor_simulado.cjs');
  const sim = crearServidor({ codigo: archivo });
  const CONFIG = () => ({ cuenta_prueba: '999', cuentas_alta: '157,158,159', clientes_carrito: '100' });
  // Lo de afuera de las hojas, igual en los dos: tokens, finanzas, config, usuarios y observaciones
  for (const c of [ctx, sim.ctx]) {
    c.getConfig = CONFIG;
    if (c !== ctx) {
      c.verificarToken = ctx.verificarToken; c.getFinanzasCliente = ctx.getFinanzasCliente;
      c.buscarUsuario = ctx.buscarUsuario; c.getObservaciones = ctx.getObservaciones;
    }
  }
  const lados = {
    'prueba_servidor': {
      reset: () => reiniciar(),
      llamar: (accion, body) => JSON.parse(JSON.stringify(ctx[accion](body))),
      get: pm => JSON.parse(JSON.stringify(ctx.doGet({ parameter: pm }))),
      hojas: () => hojas, utilidades: ctx.Utilities, hoja: n => ctx.SpreadsheetApp.openById().getSheetByName(n)
    },
    'servidor_simulado': {
      // Las mismas hojas iniciales (finanzas incluida, que lee pedidos_pendientes)
      reset: () => { reiniciar(); sim.reiniciar({ finanzas: JSON.parse(JSON.stringify(hojas.finanzas)) }); },
      llamar: (accion, body) => JSON.parse(sim.ctx[accion](body).texto),
      get: pm => sim.get(pm),
      hojas: () => sim.estado.hojas, utilidades: sim.ctx.Utilities, hoja: n => sim.hoja(n)
    }
  };
  const P = (id, n, extra = {}) => {
    const lineas = Array.from({ length: n }, (_, i) => ({ sku: 'SKU' + (i + 1), nombre: 'Art ' + (i + 1), cantidad: i + 1,
      listaAplicada: 'D', mecanismo: 'lista_cliente', precioBase: 100, precio: 100, descEfectivo: 0, subtotal: 100 * (i + 1),
      origenLinea: '', descuentoLinea: 0 }));
    const bruto = lineas.reduce((a, l) => a + l.subtotal, 0);
    return { id, cliente: '100', lista: 'D', canal: 'app', idOrigen: '', revision: 0, totalBruto: bruto, descuentoTotal: 0,
      descuentoExtra: 0, totalNeto: bruto, descEfectivoGlobal: 0, motivo: '', obsLibre: '', observaciones: [], lineas, ...extra };
  };
  const esFecha = x => Object.prototype.toString.call(x) === '[object Date]';
  const ENC_DUR = ENC_REG.indexOf('duracion_ms');
  // Fechas y milisegundos cambian entre corridas: se comparan como marcas
  const normalizar = (x, enRegistro) => {
    if (esFecha(x)) return 'FECHA';
    if (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(x)) return 'FECHA';
    if (Array.isArray(x)) return x.map((v, k) => (enRegistro && k === ENC_DUR && typeof v === 'number' ? 'MS' : normalizar(v, false)));
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, normalizar(v, false)]));
    return x;
  };
  const secuencia = lado => {
    lado.reset();
    const r = [];
    r.push(['guardar vendedor', lado.llamar('accionGuardarPedido', { token: 'vend', pedido: P('k-1', 2) })]);
    r.push(['guardar cliente', lado.llamar('accionGuardarPedido', { token: 'cli', pedido: P('k-2', 3) })]);
    r.push(['guardar cliente repetido', lado.llamar('accionGuardarPedido', { token: 'cli', pedido: P('k-2', 3) })]);
    r.push(['guardar cliente otra cuenta', lado.llamar('accionGuardarPedido', { token: 'cli', pedido: P('k-3', 1, { cliente: '200' }) })]);
    r.push(['pendientes vendedor', lado.llamar('accionPedidosPendientes', { token: 'vend' })]);
    r.push(['pendientes admin', lado.llamar('accionPedidosPendientes', { token: 'admin' })]);
    r.push(['pedido_detalle', lado.llamar('accionPedidoDetalle', { token: 'vend', id: 'k-2' })]);
    r.push(['guardar revision', lado.llamar('accionGuardarPedido', { token: 'vend', pedido: P('k-4', 3, { idOrigen: 'k-2', revision: 1 }) })]);
    r.push(['pendientes despues', lado.llamar('accionPedidosPendientes', { token: 'vend' })]);
    r.push(['carrito_cliente 100', lado.get({ accion: 'carrito_cliente', cuenta: '100' })]);
    r.push(['carrito_cliente 200', lado.get({ accion: 'carrito_cliente', cuenta: '200' })]);
    const h = lado.hojas();
    const estadoHojas = { pedidos_cabecera: h.pedidos_cabecera, pedidos_lineas: h.pedidos_lineas,
      registro_guardados: normalizar(h.registro_guardados, false).map((f, k) => (k ? normalizar(f, true) : f)) };
    // TextFinder sobre A2:A, con ids parecidos, mayusculas, espacios y un numero
    h.pedidos_lineas.push(['k-10'], ['K-1'], [' k-1'], [12], ['12'], ['k-1 ']);
    const buscar = txt => lado.hoja('pedidos_lineas').getRange('A2:A').createTextFinder(txt).matchEntireCell(true).matchCase(true)
      .findAll().map(c => c.getRow());
    const textFinder = { 'k-1': buscar('k-1'), '12': buscar('12'), 'k-2': buscar('k-2'), 'no esta': buscar('zz') };
    // formatDate en los formatos que usa el servidor, en bordes de dia y con cambio de hora
    const instantes = ['2026-11-30T02:59:59.999Z', '2026-11-30T03:00:00Z', '2009-01-10T02:30:00Z', '2018-11-04T02:59:00Z',
      '2018-11-04T03:00:00Z', '2026-03-08T07:30:00Z'];
    const fechas = {};
    for (const z of ['America/Argentina/Buenos_Aires', 'America/Sao_Paulo', 'America/New_York'])
      for (const i of instantes)
        for (const f of ['yyyy-MM-dd', 'yyyy-MM', 'u', 'd', 'Z']) fechas[z + ' ' + i + ' ' + f] = lado.utilidades.formatDate(new Date(i), z, f);
    return { respuestas: normalizar(r, false), hojas: normalizar(estadoHojas, false), textFinder, fechas };
  };
  // Donde difieren: el primer camino distinto, con lo que da cada uno
  const diferencia = (a, b, camino = '') => {
    if (JSON.stringify(a) === JSON.stringify(b)) return null;
    if (a && b && typeof a === 'object' && typeof b === 'object') {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const d = diferencia(a[k], b[k], camino + '/' + k);
        if (d) return d;
      }
    }
    return camino + ': prueba_servidor da ' + JSON.stringify(a)?.slice(0, 120) + ' y servidor_simulado da ' + JSON.stringify(b)?.slice(0, 120);
  };
  const A = secuencia(lados.prueba_servidor);
  const B = secuencia(lados.servidor_simulado);
  ver('CO1 la secuencia hace lo esperado (cliente guardado, revisado y sin pendientes)',
    A.respuestas[1][1].ok === true && A.respuestas[3][1].error === 'no_autorizado' &&
    A.respuestas[4][1].pedidos.length === 1 && A.respuestas[8][1].pedidos.length === 0, JSON.stringify(A.respuestas).slice(0, 300));
  for (const parte of ['respuestas', 'hojas', 'textFinder', 'fechas']) {
    const d = diferencia(A[parte], B[parte]);
    ver(`CO2 contrato: ${parte} iguales en los dos simuladores`, !d, d || '');
  }
  } catch (e) {
    ver('contrato de simuladores: la seccion se corto con un error de JavaScript: ' + String((e && e.message) || e).slice(0, 160), false);
  } finally {
    ctx.getConfig = configAntes;
  }
  console.log(`Casos del contrato entre simuladores: ${ok + fallas - antesK}`);
}

// ---------- serie CLI para los pedidos de clientes (v49) ----------
{
  const antesL = ok + fallas;
  const configAntes = ctx.getConfig, lockAntes = ctx.LockService, propsAntes = ctx.PropertiesService;
  try {
  ctx.getConfig = () => ({ cuenta_prueba: '999', cuentas_alta: '157,158,159', clientes_carrito: '100,200,999' });
  tokens.cli200 = { rol: 'cliente_estandar', cod: '200', usr: '200' };
  tokens.cli999 = { rol: 'cliente_estandar', cod: '999', usr: '999' };
  const num = id => cabDe(id)[0]?.[C('numero')];

  // CL1. Un cliente guarda: CLI-1, y el siguiente CLI-2 (texto en la celda, contador propio)
  reiniciar();
  const c1 = pedido(1), c2 = pedido(2);
  let r1 = guardar(c1, 'cli'), r2 = guardar(c2, 'cli');
  ver('CL1 el pedido del cliente sale CLI-1', r1.ok && r1.numero === 'CLI-1' && num(c1.id) === 'CLI-1', JSON.stringify(r1));
  ver('CL1 el siguiente sale CLI-2', r2.ok && r2.numero === 'CLI-2' && num(c2.id) === 'CLI-2', JSON.stringify(r2));
  ver('CL1 contador propio en 2; el normal sin tocar', props.ultimo_numero_cliente === '2' && !('ultimo_numero_pedido' in props),
    JSON.stringify(props));
  ver('CL1 registro_guardados con el CLI', hojas.registro_guardados.slice(1).map(f => f[2]).join() === 'CLI-1,CLI-2');

  // CL2. Vendedor, cliente, vendedor: la serie normal sin salto
  reiniciar();
  const v1 = pedido(1), cc = pedido(1), v2 = pedido(1);
  const nums = [guardar(v1).numero, guardar(cc, 'cli').numero, guardar(v2).numero];
  ver('CL2 vendedor APP-1, cliente CLI-1, vendedor APP-2: sin hueco', JSON.stringify(nums) === '["APP-1","CLI-1","APP-2"]', JSON.stringify(nums));

  // CL3. La revision de un CLI toma el numero normal y el CLI deja de estar pendiente
  reiniciar();
  const orig = pedido(2); guardar(orig, 'cli');
  let pend = ctx.accionPedidosPendientes({ token: 'vend' });
  ver('CL3 pendientes: el CLI con su numero', pend.ok && pend.pedidos.length === 1 && pend.pedidos[0].numero === 'CLI-1', JSON.stringify(pend));
  const rev = pedido(2, { idOrigen: orig.id, revision: 1 });
  const rr = guardar(rev);
  ver('CL3 la revision sale APP-1', rr.ok && rr.numero === 'APP-1', JSON.stringify(rr));
  pend = ctx.accionPedidosPendientes({ token: 'vend' });
  ver('CL3 revisado: ya no esta pendiente', pend.ok && pend.pedidos.length === 0);

  // CL4. La cuenta de prueba sigue con PRU, la cargue un cliente o un vendedor
  reiniciar();
  const p9c = pedido(1, { cliente: '999' }), p9v = pedido(1, { cliente: '999' });
  const r9c = guardar(p9c, 'cli999'), r9v = guardar(p9v);
  ver('CL4 cliente de la cuenta de prueba: PRU-1, no CLI', r9c.ok && r9c.numero === 'PRU-1' && r9c.prueba === true, JSON.stringify(r9c));
  ver('CL4 vendedor en la cuenta de prueba: PRU-2', r9v.ok && r9v.numero === 'PRU-2', JSON.stringify(r9v));
  ver('CL4 ni CLI ni APP consumidos', !('ultimo_numero_cliente' in props) && !('ultimo_numero_pedido' in props), JSON.stringify(props));

  // CL5. Dos clientes seguidos no repiten; el contador se lee y se graba dentro del bloqueo
  reiniciar();
  const eventos = [];
  ctx.LockService = { getScriptLock: () => ({ waitLock: () => eventos.push('waitLock'), releaseLock: () => eventos.push('releaseLock') }) };
  ctx.PropertiesService = { getScriptProperties: () => ({
    getProperty: k => { if (k === 'ultimo_numero_cliente') eventos.push('lee'); return k in props ? props[k] : null; },
    setProperty: (k, v) => { if (k === 'ultimo_numero_cliente') eventos.push('graba'); props[k] = v; }
  }) };
  const a100 = guardar(pedido(1), 'cli'), a200 = guardar(pedido(1, { cliente: '200' }), 'cli200');
  ctx.LockService = lockAntes; ctx.PropertiesService = propsAntes;
  ver('CL5 dos clientes seguidos: CLI-1 y CLI-2', a100.numero === 'CLI-1' && a200.numero === 'CLI-2', JSON.stringify([a100, a200]));
  // En cada guardado: waitLock, lee, graba, releaseLock, en ese orden
  const dentro = eventos.join(',') === 'waitLock,lee,graba,releaseLock,waitLock,lee,graba,releaseLock';
  ver('CL5 el contador CLI se lee y se graba dentro del bloqueo', dentro, eventos.join(','));

  // CL6. El reintento de un CLI ya guardado: duplicado ok, el mismo numero, sin consumir otro
  reiniciar();
  const d1 = pedido(2); guardar(d1, 'cli');
  const propsD = JSON.stringify(props), filasD = cab().length, linD = hojas.pedidos_lineas.length;
  const rd = guardar(d1, 'cli');
  ver('CL6 reintento: duplicado ok con CLI-1', rd.ok && rd.duplicado === true && rd.numero === 'CLI-1', JSON.stringify(rd));
  ver('CL6 sin consumir numero ni escribir filas', JSON.stringify(props) === propsD && cab().length === filasD &&
    hojas.pedidos_lineas.length === linD, JSON.stringify(props));
  ver('CL6 el siguiente sigue siendo CLI-2', guardar(pedido(1), 'cli').numero === 'CLI-2');

  // CL7. El resguardo: sin la propiedad sigue desde el mayor CLI de la hoja; un CLI no mueve la serie normal
  reiniciar();
  guardar(pedido(1), 'cli'); guardar(pedido(1), 'cli'); guardar(pedido(1), 'cli');   // CLI-1..3
  props.ultimo_numero_cliente = '0';
  ver('CL7 contador perdido: sigue desde el mayor de la hoja (CLI-4)', guardar(pedido(1), 'cli').numero === 'CLI-4');
  reiniciar();
  guardar(pedido(1));                                   // APP-1
  const grande = pedido(1); guardar(grande, 'cli');
  cabDe(grande.id)[0][C('numero')] = 'CLI-9999';
  delete props.ultimo_numero_pedido;
  ver('CL7 un CLI-9999 en la hoja no cambia la serie normal (APP-2)', guardar(pedido(1)).numero === 'APP-2');

  // CL8. Un rechazo o una verificacion fallida no consumen numero
  reiniciar();
  ctx.getConfig = () => ({ cuenta_prueba: '999', cuentas_alta: '157,158,159', clientes_carrito: '7' });
  const rx = guardar(pedido(1), 'cli');
  ctx.getConfig = () => ({ cuenta_prueba: '999', cuentas_alta: '157,158,159', clientes_carrito: '100,200,999' });
  ver('CL8 rechazado (fuera de la lista): sin contador', rx.error === 'carrito_no_habilitado' && !('ultimo_numero_cliente' in props));
  falla('pedidos_cabecera', 'appendRow', { veces: 2, fantasma: true });
  const rf = guardar(pedido(1), 'cli');
  ver('CL8 verificacion fallida: error y sin contador', !rf.ok && rf.error === 'verificacion_fallida' && !('ultimo_numero_cliente' in props),
    JSON.stringify(rf) + ' ' + JSON.stringify(props));
  ver('CL8 el siguiente bueno sale CLI-1', guardar(pedido(1), 'cli').numero === 'CLI-1');

  // CL9. Lo que muestran ver_pedido, "Por cliente" y la etiqueta
  reiniciar();
  hojas.pedidos_cabecera[0] = ENC_CAB.concat(['cuenta_anterior', 'nombre_anterior', 'impresion_anterior', 'cambio_cuenta', 'cambio_cuenta_por']);
  const o9 = pedido(1); guardar(o9, 'cli');
  ver('CL9 etiquetaGuardada("CLI-3") es CLI-3, no APP-<fila>', ctx.etiquetaGuardada('CLI-3', 7) === 'CLI-3' &&
    ctx.etiquetaGuardada('PRU-2', 7) === 'PRU-2' && ctx.etiquetaGuardada(5, 7) === 'APP-5');
  let vp = ctx.accionVerPedido({ token: 'vend', id: o9.id });
  ver('CL9 ver_pedido del pedido del cliente: N° CLI-1', vp.ok && vp.numero === 'CLI-1', JSON.stringify(vp).slice(0, 200));
  const lc = ctx.accionPedidosDeCliente({ token: 'vend', cuenta: '100', periodo: '3meses' });
  ver('CL9 "Por cliente": CLI-1, del cliente', lc.ok && lc.pedidos[0]?.numero === 'CLI-1' && lc.pedidos[0]?.delCliente === true, JSON.stringify(lc));
  const r9 = pedido(1, { idOrigen: o9.id, revision: 1 }); guardar(r9);
  vp = ctx.accionVerPedido({ token: 'vend', id: o9.id });
  ver('CL9 el original revisado dice "revisado en" APP-1', vp.ok && vp.revisadoEn === 'APP-1', JSON.stringify(vp).slice(0, 200));

  // CL10. Si falla grabar el contador, el pedido se guarda igual y el resguardo evita repetir
  reiniciar();
  falloProp = true;
  const rp = guardar(pedido(1), 'cli');
  falloProp = false;
  ver('CL10 contador que falla: el pedido se guarda igual (CLI-1)', rp.ok && rp.numero === 'CLI-1' && !('ultimo_numero_cliente' in props), JSON.stringify(rp));
  ver('CL10 el resguardo evita repetir: CLI-2', guardar(pedido(1), 'cli').numero === 'CLI-2');

  // CL11. La vista de una revision dice de que pedido del cliente viene; un pedido normal, nada
  reiniciar();
  hojas.pedidos_cabecera[0] = ENC_CAB.concat(['cuenta_anterior', 'nombre_anterior', 'impresion_anterior', 'cambio_cuenta', 'cambio_cuenta_por']);
  const o11 = pedido(1); guardar(o11, 'cli');
  const r11 = pedido(1, { idOrigen: o11.id, revision: 1 }); guardar(r11);
  const n11 = pedido(1); guardar(n11);
  const vr = ctx.accionVerPedido({ token: 'vend', id: r11.id });
  ver('CL11 la revision dice de que pedido del cliente viene: CLI-1', vr.ok && vr.revisionDe === 'CLI-1', JSON.stringify(vr).slice(0, 200));
  const vn = ctx.accionVerPedido({ token: 'vend', id: n11.id });
  ver('CL11 un pedido normal: revisionDe vacio', vn.ok && vn.revisionDe === '', JSON.stringify(vn.revisionDe));
  const vo = ctx.accionVerPedido({ token: 'vend', id: o11.id });
  ver('CL11 el original del cliente: sin revisionDe y con revisadoEn', vo.ok && vo.revisionDe === '' && vo.revisadoEn === 'APP-1');

  // CL12. El id del original, para abrirlo: solo si quien mira puede verlo (puedeVerPedidosDe)
  ver('CL12 la revision manda el id del original', vr.revisionDeId === o11.id, JSON.stringify(vr.revisionDeId));
  ver('CL12 un pedido normal: sin id de original', vn.revisionDeId === '');
  ver('CL12 el vendedor del cliente (V1) abre el original', ctx.accionVerPedido({ token: 'vend', id: o11.id }).ok === true);
  ver('CL12 un vendedor ajeno (V2) no abre el original: no_autorizado',
    ctx.accionVerPedido({ token: 'vend2', id: o11.id }).error === 'no_autorizado');
  // La revision paso a una cuenta de V2 (cambio de cuenta): V2 ve la revision pero no el original de V1
  const finAntes12 = ctx.getFinanzasCliente;
  ctx.getFinanzasCliente = c => (String(c) === '300' ? { vendedor: 'V2', nombre: 'Cliente 300', cupoMes: 0, pgProm3M: 0 } : finAntes12(c));
  cabDe(r11.id)[0][C('cliente')] = '300';
  const v2r = ctx.accionVerPedido({ token: 'vend2', id: r11.id });
  ver('CL12 quien ve la revision pero no el original: ni numero ni id ni boton', v2r.ok && v2r.revisionDe === '' && v2r.revisionDeId === '',
    JSON.stringify([v2r.ok, v2r.error, v2r.revisionDe, v2r.revisionDeId]));
  ctx.getFinanzasCliente = finAntes12;
  cabDe(r11.id)[0][C('cliente')] = '100';
  cabDe(o11.id)[0][C('estado')] = 'anulado';
  const vAn = ctx.accionVerPedido({ token: 'vend', id: r11.id });
  ver('CL12 original anulado: sin id (no se ofrece abrirlo)', vAn.ok && vAn.revisionDeId === '');
  } catch (e) {
    ver('serie CLI: la seccion se corto con un error de JavaScript: ' + String((e && e.message) || e).slice(0, 160), false);
  } finally {
    ctx.getConfig = configAntes; ctx.LockService = lockAntes; ctx.PropertiesService = propsAntes;
    falloProp = false;
    delete tokens.cli200; delete tokens.cli999;
  }
  console.log(`Casos de la serie CLI: ${ok + fallas - antesL}`);
}

// ===================== Tanda 1: P como lista y controles de origen =====================
{
  const antesT1 = ok + fallas;
  const configT1 = ctx.getConfig;
  try {
    // origenesDe
    const od = v => JSON.stringify(ctx.origenesDe(v));
    ver('T1 origenesDe: vacio, null, undefined y solo comas dan []',
      od('') === '[]' && od(null) === '[]' && od(undefined) === '[]' && od(' , ,') === '[]');
    ver('T1 origenesDe: un id suelto es una lista de uno, recortado', od('abc') === '["abc"]' && od('  abc ') === '["abc"]');
    ver('T1 origenesDe: lista con espacios, vacios y repetidos', od('a, b,,a , c') === '["a","b","c"]', od('a, b,,a , c'));

    const filaCab = id => hojas.pedidos_cabecera.find(r => r[0] === id);
    const nCab = () => hojas.pedidos_cabecera.length, nLin = () => hojas.pedidos_lineas.length;
    const pendIds = () => ctx.accionPedidosPendientes({ token: 'vend' }).pedidos.map(x => x.id);

    // Bandeja: una revision con P = lista saca a todos sus origenes
    reiniciar();
    hojas.pedidos_cabecera[0] = ENC_CAB.concat(['cuenta_anterior', 'nombre_anterior', 'impresion_anterior', 'cambio_cuenta', 'cambio_cuenta_por']);
    const c1 = pedido(1), c2 = pedido(2), c3 = pedido(1), c4 = pedido(1);
    [c1, c2, c3, c4].forEach(x => guardar(x, 'cli'));
    const rL = pedido(2, { idOrigen: ' ' + c1.id + ' , ' + c2.id + ',' + c1.id, revision: 1 });
    let r1 = guardar(rL);
    ver('T1 una revision de dos pedidos del cliente se guarda', r1.ok && /^APP-/.test(r1.numero), JSON.stringify(r1));
    ver('T1 P se escribe normalizada: sin espacios ni repetidos', filaCab(rL.id)[C('id_pedido_origen')] === c1.id + ',' + c2.id,
      JSON.stringify(filaCab(rL.id)[C('id_pedido_origen')]));
    let ids = pendIds();
    ver('T1 bandeja: la lista saca a los dos de la bandeja', !ids.includes(c1.id) && !ids.includes(c2.id), JSON.stringify(ids));
    ver('T1 bandeja: los otros siguen', ids.includes(c3.id) && ids.includes(c4.id));
    // Un id suelto, como hoy
    const rS = pedido(1, { idOrigen: c3.id, revision: 1 });
    guardar(rS);
    ver('T1 un id suelto se escribe igual que antes', filaCab(rS.id)[C('id_pedido_origen')] === c3.id);
    ids = pendIds();
    ver('T1 bandeja: un id suelto saca a ese pedido, como hoy', !ids.includes(c3.id) && ids.includes(c4.id), JSON.stringify(ids));
    // P editada a mano con espacios
    filaCab(rL.id)[C('id_pedido_origen')] = c1.id + ', ' + c2.id + ' ';
    ids = pendIds();
    ver('T1 bandeja: "a, b" con espacios (edicion a mano) tambien funciona', !ids.includes(c1.id) && !ids.includes(c2.id), JSON.stringify(ids));

    // "Por cliente": los originales de la lista no aparecen, la revision si
    const pc = ctx.accionPedidosDeCliente({ token: 'vend', cuenta: '100', periodo: '3meses' });
    const pcIds = (pc.pedidos || []).map(x => x.id);
    ver('T1 "Por cliente": la revision aparece y sus dos originales no',
      pc.ok && pcIds.includes(rL.id) && !pcIds.includes(c1.id) && !pcIds.includes(c2.id) && pcIds.includes(c4.id), JSON.stringify(pcIds));

    // ver_pedido: revisadoEn en cada original, revisionesDe en la revision
    const vp = id => ctx.accionVerPedido({ token: 'vend', id });
    const v1 = vp(c1.id), v2 = vp(c2.id), vR = vp(rL.id);
    ver('T1 ver_pedido: cada original de la lista dice "revisado en" la revision',
      v1.ok && v2.ok && v1.revisadoEn === r1.numero && v2.revisadoEn === r1.numero, JSON.stringify([v1.revisadoEn, v2.revisadoEn, v1.error]));
    ver('T1 ver_pedido: revisionesDe con los dos, en el orden de P, numero e id',
      vR.ok && JSON.stringify(vR.revisionesDe) === JSON.stringify([{ numero: 'CLI-1', id: c1.id }, { numero: 'CLI-2', id: c2.id }]),
      JSON.stringify(vR.revisionesDe));
    ver('T1 ver_pedido: revisionDe y revisionDeId siguen siendo el primero (app vieja)',
      vR.revisionDe === 'CLI-1' && vR.revisionDeId === c1.id, JSON.stringify([vR.revisionDe, vR.revisionDeId]));
    const vS = vp(rS.id);
    ver('T1 ver_pedido: revision de un id suelto, como hoy', vS.ok && vS.revisionDe === 'CLI-3' && vS.revisionDeId === c3.id &&
      JSON.stringify(vS.revisionesDe) === JSON.stringify([{ numero: 'CLI-3', id: c3.id }]), JSON.stringify(vS.revisionesDe));
    const vN = vp(c4.id);
    ver('T1 ver_pedido: un pedido que no es revision trae revisionesDe vacio', vN.ok && vN.revisionDe === '' &&
      JSON.stringify(vN.revisionesDe) === '[]');
    // Uno de los originales anulado: queda afuera, el otro sigue
    filaCab(c1.id)[C('estado')] = 'anulado';
    const vRa = vp(rL.id);
    ver('T1 ver_pedido: un original anulado queda afuera de revisionesDe; revisionDe pasa al siguiente',
      vRa.ok && JSON.stringify(vRa.revisionesDe) === JSON.stringify([{ numero: 'CLI-2', id: c2.id }]) && vRa.revisionDe === 'CLI-2' &&
      vRa.revisionDeId === c2.id, JSON.stringify(vRa.revisionesDe));
    filaCab(c1.id)[C('estado')] = 'recibido';
    // Quien ve la revision pero no los originales: ninguno
    const finT1 = ctx.getFinanzasCliente;
    ctx.getFinanzasCliente = c => (String(c) === '300' ? { vendedor: 'V2', nombre: 'Cliente 300', cupoMes: 0, pgProm3M: 0 } : finT1(c));
    filaCab(rL.id)[C('cliente')] = '300';
    const vV2 = ctx.accionVerPedido({ token: 'vend2', id: rL.id });
    ver('T1 ver_pedido: quien no puede ver los originales no recibe ninguno', vV2.ok && JSON.stringify(vV2.revisionesDe) === '[]' &&
      vV2.revisionDe === '' && vV2.revisionDeId === '', JSON.stringify([vV2.ok, vV2.error, vV2.revisionesDe]));
    ctx.getFinanzasCliente = finT1;
    filaCab(rL.id)[C('cliente')] = '100';

    // Revision anulada con lista: los dos vuelven a la bandeja
    filaCab(rL.id)[C('estado')] = 'Anulado - mal cargado';
    ids = pendIds();
    ver('T1 bandeja: una revision con lista anulada devuelve los dos originales', ids.includes(c1.id) && ids.includes(c2.id), JSON.stringify(ids));
    filaCab(rL.id)[C('estado')] = 'recibido';

    // origen_ya_revisado
    reiniciar();
    const o1 = pedido(1), o2 = pedido(1), o3 = pedido(1);
    [o1, o2, o3].forEach(x => guardar(x, 'cli'));
    const revA = pedido(1, { idOrigen: o1.id, revision: 1 });
    const rA = guardar(revA);
    ver('T1 primera revision de un pedido del cliente: ok', rA.ok, JSON.stringify(rA));
    let c0 = nCab(), l0 = nLin();
    const revB = pedido(2, { idOrigen: o1.id, revision: 1 });
    let rB = guardar(revB);
    ver('T1 origen_ya_revisado: segunda revision del mismo pedido rechazada, con el numero de la primera',
      !rB.ok && rB.error === 'origen_ya_revisado' && rB.numero === rA.numero && rB.id === revB.id, JSON.stringify(rB));
    ver('T1 origen_ya_revisado: no escribe ninguna fila de cabecera ni de lineas', nCab() === c0 && nLin() === l0 && !filaCab(revB.id));
    const regB = hojas.registro_guardados.slice(1).filter(r => r[1] === revB.id);
    ver('T1 origen_ya_revisado: queda en el registro de guardados', regB.length === 1 && String(regB[0][7]).indexOf('origen_ya_revisado') === 0,
      JSON.stringify(regB));
    // Parcial: una lista donde uno ya esta revisado
    const revC = pedido(1, { idOrigen: o2.id + ',' + o1.id, revision: 1 });
    const rC = guardar(revC);
    ver('T1 origen_ya_revisado: una lista con uno ya revisado se rechaza entera', !rC.ok && rC.error === 'origen_ya_revisado' &&
      rC.numero === rA.numero && !filaCab(revC.id), JSON.stringify(rC));
    ver('T1 origen_ya_revisado: el otro de la lista sigue en la bandeja', pendIds().includes(o2.id));
    // Un origen que ya esta dentro de una lista de otra revision
    const revL = pedido(1, { idOrigen: o2.id + ',' + o3.id, revision: 1 });
    const rLl = guardar(revL);
    const revD = pedido(1, { idOrigen: o3.id, revision: 1 });
    const rD = guardar(revD);
    ver('T1 origen_ya_revisado: tambien si el origen ya esta dentro de una lista', rLl.ok && !rD.ok && rD.error === 'origen_ya_revisado' &&
      rD.numero === rLl.numero, JSON.stringify([rLl, rD]));
    // El reintento de la misma revision responde duplicado, no el rechazo
    const rA2 = guardar(revA);
    ver('T1 reintento de la misma revision: duplicado ok, no origen_ya_revisado', rA2.ok && rA2.duplicado === true && rA2.numero === rA.numero,
      JSON.stringify(rA2));
    // Anulada la primera, la nueva revision se guarda
    filaCab(revA.id)[C('estado')] = 'anulado';
    rB = guardar(revB);
    ver('T1 anulada la primera revision, la segunda se guarda', rB.ok && filaCab(revB.id) && filaCab(revB.id)[C('id_pedido_origen')] === o1.id,
      JSON.stringify(rB));
    // Un pedido sin origen no se controla
    ver('T1 un pedido sin origen se guarda como siempre', guardar(pedido(1)).ok);

    // origen_no_permitido
    reiniciar();
    const k1 = pedido(1), k2 = pedido(1);
    guardar(k1, 'cli');
    c0 = nCab(); l0 = nLin();
    const rk = guardar({ ...k2, idOrigen: k1.id }, 'cli');
    ver('T1 origen_no_permitido: un cliente que manda idOrigen es rechazado', !rk.ok && rk.error === 'origen_no_permitido', JSON.stringify(rk));
    ver('T1 origen_no_permitido: no escribe ninguna fila', nCab() === c0 && nLin() === l0);
    ver('T1 origen_no_permitido: su otro pedido sigue en la bandeja', pendIds().includes(k1.id));
    const rkd = guardar({ ...k2, diferencias: { v: 1, items: [] } }, 'cli');
    ver('T1 origen_no_permitido: tambien si manda diferencias', !rkd.ok && rkd.error === 'origen_no_permitido', JSON.stringify(rkd));
    const rk2 = guardar(k2, 'cli');
    ver('T1 un cliente sin idOrigen guarda igual que hoy', rk2.ok && /^CLI-/.test(rk2.numero), JSON.stringify(rk2));
    const rkv = guardar(pedido(1, { idOrigen: k1.id, revision: 1 }));
    ver('T1 el vendedor si revisa ese pedido', rkv.ok, JSON.stringify(rkv));

    // cantidad_invalida
    reiniciar();
    const conCant = c => { const x = pedido(2); x.lineas[1].cantidad = c; return x; };
    c0 = nCab(); l0 = nLin();
    const malas = [0, -1, 'abc', '', null, undefined, NaN, Infinity, true];
    const rm = malas.map(c => guardar(conCant(c)).error);
    ver('T1 cantidad_invalida: 0, negativa, texto, vacia, null, sin dato, NaN, infinita y booleano',
      rm.every(e => e === 'cantidad_invalida'), JSON.stringify(rm));
    ver('T1 cantidad_invalida: no escribe ninguna fila', nCab() === c0 && nLin() === l0);
    const rcl = guardar(conCant(0), 'cli');
    ver('T1 cantidad_invalida: tambien para un cliente', rcl.error === 'cantidad_invalida', JSON.stringify(rcl));
    const buenas = [1, 2.5, '3'].map(c => guardar(conCant(c)));
    ver('T1 cantidades validas (entera, decimal, numero como texto) se guardan', buenas.every(x => x.ok), JSON.stringify(buenas.map(x => x.error)));
    // El control de cantidad va despues del de duplicado: un reintento sigue respondiendo duplicado
    const yaG = pedido(1); guardar(yaG);
    ver('T1 el reintento de un pedido guardado sigue respondiendo duplicado', guardar(yaG).duplicado === true);
  } catch (e) {
    ver('T1: la seccion se corto con un error de JavaScript: ' + String((e && e.stack) || e).slice(0, 300), false);
  } finally {
    ctx.getConfig = configT1;
  }
  console.log(`Casos de la tanda 1: ${ok + fallas - antesT1}`);
}

// ===================== Tanda 2: grupo, lectura acotada y antiguedad =====================
{
  const antesT2 = ok + fallas;
  const configT2 = ctx.getConfig;
  const base = configT2();
  const conCfg = extra => { ctx.getConfig = () => ({ ...base, clientes_carrito: '100,200,999', ...extra }); };
  tokens.cli200 = { rol: 'cliente_estandar', cod: '200', usr: '200' };
  tokens.cli999 = { rol: 'cliente_estandar', cod: '999', usr: '999' };
  try {
    const det = (id, t = 'vend', extra = {}) => ctx.accionPedidoDetalle({ token: t, id, ...extra });
    const pendDe = (t = 'vend') => ctx.accionPedidosPendientes({ token: t }).pedidos;
    const filaCab = id => hojas.pedidos_cabecera.find(r => r[0] === id);
    const ponerFecha = (id, d) => { filaCab(id)[C('timestamp')] = d; };
    // Mediodia de hace n dias, en Argentina
    const haceDias = n => new Date(ctx.medianocheAR(n) + 12 * 3600000);
    // Las lineas de un pedido leyendo la hoja entera, como lo hacia pedido_detalle antes
    const ref = id => hojas.pedidos_lineas.slice(1).filter(r => String(r[0]).trim() === id)
      .map(r => ({ orden: Number(r[1]), sku: String(r[2]).trim(), nombre: String(r[3]), cantidad: Number(r[4]) }))
      .sort((a, b) => a.orden - b.orden);
    const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const idsDe = r => (r.pedidos || []).map(x => x.id);

    // Escenario: cliente 100 con tres pendientes (uno de hace 6 dias), uno
    // revisado, uno anulado, uno cargado por el vendedor y uno de hace 8 dias;
    // el cliente 200 con uno pendiente
    reiniciar();
    conCfg({ unificar_pedidos: 'si' });
    const a1 = pedido(2), a2 = pedido(3), a3 = pedido(1), a4 = pedido(1), a5 = pedido(2), a6 = pedido(1);
    [a1, a2, a3, a4, a5, a6].forEach(x => guardar(x, 'cli'));
    guardar(pedido(1, { idOrigen: a4.id, revision: 1 }));
    filaCab(a5.id)[C('estado')] = 'anulado';
    const v1 = pedido(2); guardar(v1);
    const b1 = pedido(1, { cliente: '200' }); guardar(b1, 'cli200');
    ponerFecha(a3.id, haceDias(6));
    ponerFecha(a6.id, haceDias(8));

    let r = det(a1.id, 'vend', { grupo: true });
    ver('T2 grupo: trae los pendientes del cliente que no son antiguos', r.ok && igual(idsDe(r).slice().sort(), [a1.id, a2.id, a3.id].sort()),
      JSON.stringify(idsDe(r)));
    const enBandeja = pendDe().filter(x => x.cliente === '100' && !x.antiguo).map(x => x.id).sort();
    ver('T2 grupo: los mismos que la bandeja para ese cliente (sin los antiguos)', igual(idsDe(r).slice().sort(), enBandeja),
      JSON.stringify([idsDe(r), enBandeja]));
    ver('T2 grupo: del mas viejo al mas nuevo', idsDe(r)[0] === a3.id, JSON.stringify(idsDe(r)));
    ver('T2 grupo: sin el revisado, el anulado, el del vendedor, otro cliente ni el antiguo',
      ![a4.id, a5.id, v1.id, b1.id, a6.id].some(k => idsDe(r).includes(k)));
    ver('T2 grupo: cada pedido con numero CLI, fecha y sus lineas, iguales a leer la hoja entera',
      (r.pedidos || []).every(x => /^CLI-\d+$/.test(x.numero) && x.fecha && igual(x.lineas, ref(x.id))) && r.pedidos.length === 3,
      JSON.stringify(r.pedidos));
    ver('T2 grupo: siguen id, cliente, nombre y lineas del pedido pedido (app vieja)',
      r.id === a1.id && r.cliente === '100' && r.nombre === 'Cliente 100' && igual(r.lineas, ref(a1.id)));
    const r2 = det(a2.id, 'vend', { grupo: true });
    ver('T2 grupo: desde cualquier pedido del grupo, el mismo grupo', igual(idsDe(r2), idsDe(r)), JSON.stringify(idsDe(r2)));

    // Antiguedad en la bandeja
    const bp = pendDe();
    const de = k => bp.find(x => x.id === k) || {};
    ver('T2 bandeja: el de hace 8 dias sigue, marcado antiguo, con dias 8', de(a6.id).antiguo === true && de(a6.id).dias === 8,
      JSON.stringify(de(a6.id)));
    ver('T2 bandeja: el de hace 6 dias no es antiguo (dias 6) y el de hoy tampoco (dias 0)',
      de(a3.id).antiguo === false && de(a3.id).dias === 6 && de(a1.id).antiguo === false && de(a1.id).dias === 0,
      JSON.stringify([de(a3.id), de(a1.id)]));
    ver('T2 bandeja: ningun pendiente desaparece por antiguedad (los 4 del cliente 100 y el del 200)',
      [a1.id, a2.id, a3.id, a6.id, b1.id].every(k => bp.some(x => x.id === k)) && bp.length === 5, JSON.stringify(bp.map(x => x.id)));
    ver('T2 bandeja: los campos de antes siguen, mas antiguo y dias',
      igual(Object.keys(bp[0]), ['id', 'numero', 'prueba', 'fecha', 'cliente', 'nombre', 'lineas', 'total', 'antiguo', 'dias']),
      JSON.stringify(Object.keys(bp[0])));
    const r6 = det(a6.id, 'vend', { grupo: true });
    ver('T2 el detalle de un antiguo trae solo ese pedido', r6.ok && igual(idsDe(r6), [a6.id]) && igual(r6.pedidos[0].lineas, ref(a6.id)),
      JSON.stringify(idsDe(r6)));
    // Tanda 16 (v59): antes lo entregaba (con solo ese pedido) y era el hueco de la
    // bandeja vieja: el carrito quedaba atado a un pedido ya revisado
    const r4 = det(a4.id, 'vend', { grupo: true });
    ver('T2 el detalle de uno ya revisado: ya_revisado (tanda 16)', r4.ok === false && r4.error === 'ya_revisado' && !r4.pedidos,
      JSON.stringify(r4));

    // El limite exacto, en la zona de Argentina
    ponerFecha(a2.id, new Date(ctx.medianocheAR(7)));
    ver('T2 limite: a las 0:00 de hace 7 dias no es antiguo (dias 7) y entra al grupo',
      pendDe().find(x => x.id === a2.id).antiguo === false && pendDe().find(x => x.id === a2.id).dias === 7 &&
      idsDe(det(a1.id, 'vend', { grupo: true })).includes(a2.id));
    ponerFecha(a2.id, new Date(ctx.medianocheAR(7) - 1));
    ver('T2 limite: un milisegundo antes es antiguo (dias 8) y no entra al grupo',
      pendDe().find(x => x.id === a2.id).antiguo === true && pendDe().find(x => x.id === a2.id).dias === 8 &&
      !idsDe(det(a1.id, 'vend', { grupo: true })).includes(a2.id));
    ponerFecha(a2.id, 'fecha escrita a mano');
    ver('T2 fecha ilegible: antiguo, sin dias, sigue en la bandeja y no entra al grupo',
      pendDe().find(x => x.id === a2.id)?.antiguo === true && pendDe().find(x => x.id === a2.id)?.dias === null &&
      !idsDe(det(a1.id, 'vend', { grupo: true })).includes(a2.id));
    ponerFecha(a2.id, new Date());

    // dias_grupo
    conCfg({ unificar_pedidos: 'si', dias_grupo: '3' });
    ver('T2 dias_grupo 3: el de hace 6 dias pasa a antiguo y sale del grupo',
      pendDe().find(x => x.id === a3.id).antiguo === true && !idsDe(det(a1.id, 'vend', { grupo: true })).includes(a3.id));
    for (const malo of ['', 'x', '0', '-2', '2.5', '9999']) {
      conCfg({ unificar_pedidos: 'si', dias_grupo: malo });
      ver('T2 dias_grupo invalido (' + JSON.stringify(malo) + '): 7', ctx.diasGrupo() === 7, String(ctx.diasGrupo()));
    }
    conCfg({ unificar_pedidos: 'si' });

    // Interruptor apagado (sin la fila o con otro valor): sin pedidos
    for (const apagado of [undefined, 'no', '']) {
      conCfg(apagado === undefined ? {} : { unificar_pedidos: apagado });
      const ra = det(a1.id, 'vend', { grupo: true });
      ver('T2 interruptor apagado (' + JSON.stringify(apagado) + '): sin pedidos, con las lineas de siempre',
        ra.ok && !('pedidos' in ra) && igual(ra.lineas, ref(a1.id)), JSON.stringify(Object.keys(ra)));
    }
    conCfg({ unificar_pedidos: 'SI' });
    ver('T2 interruptor "SI" en mayusculas: encendido', 'pedidos' in det(a1.id, 'vend', { grupo: true }));
    conCfg({ unificar_pedidos: 'si' });

    // Tanda 3b-2: la bandeja recibe unificar y diasGrupo (agregados al final:
    // ok y pedidos siguen igual para la app vieja)
    {
      const bandeja = () => ctx.accionPedidosPendientes({ token: 'vend' });
      let b = bandeja();
      ver('3b-2 bandeja: ok, pedidos, unificar, diasGrupo y descartar (tanda 10), en ese orden', igual(Object.keys(b), ['ok', 'pedidos', 'unificar', 'diasGrupo', 'descartar']),
        JSON.stringify(Object.keys(b)));
      ver('3b-2 bandeja: con unificar_pedidos si, unificar true (booleano)', b.unificar === true, JSON.stringify(b.unificar));
      ver('3b-2 bandeja: sin dias_grupo, diasGrupo 7 (numero)', b.diasGrupo === 7, JSON.stringify(b.diasGrupo));
      ver('3b-2 bandeja: los pedidos no cambian (los mismos ids y campos)',
        igual(b.pedidos.map(x => x.id), pendDe().map(x => x.id)) &&
        igual(Object.keys(b.pedidos[0]), ['id', 'numero', 'prueba', 'fecha', 'cliente', 'nombre', 'lineas', 'total', 'antiguo', 'dias']));
      conCfg({ unificar_pedidos: 'SI' });
      ver('3b-2 bandeja: "SI" en mayusculas, unificar true', bandeja().unificar === true);
      for (const apagado of [undefined, 'no', '', 'sí', 'si no']) {
        conCfg(apagado === undefined ? {} : { unificar_pedidos: apagado });
        b = bandeja();
        ver('3b-2 bandeja: interruptor ' + JSON.stringify(apagado) + ', unificar false', b.unificar === false && b.ok && b.pedidos.length === 5,
          JSON.stringify(b.unificar));
      }
      conCfg({ unificar_pedidos: 'si', dias_grupo: '10' });
      ver('3b-2 bandeja: dias_grupo 10, diasGrupo 10', bandeja().diasGrupo === 10);
      conCfg({ unificar_pedidos: 'si', dias_grupo: ' 3 ' });
      b = bandeja();
      ver('3b-2 bandeja: dias_grupo 3, diasGrupo 3 y el de hace 6 dias antiguo', b.diasGrupo === 3 && b.pedidos.find(x => x.id === a3.id).antiguo === true);
      for (const malo of ['', 'abc', '0', '400', '2.5']) {
        conCfg({ unificar_pedidos: 'si', dias_grupo: malo });
        ver('3b-2 bandeja: dias_grupo invalido (' + JSON.stringify(malo) + '), diasGrupo 7', bandeja().diasGrupo === 7, String(bandeja().diasGrupo));
      }
      conCfg({ unificar_pedidos: 'si' });
      ver('3b-2 bandeja: el cliente sigue sin acceso (sin los campos nuevos)',
        igual(ctx.accionPedidosPendientes({ token: 'cli' }), { ok: false, error: 'no_autorizado' }));
    }
    // Sin grupo: como antes, sin pedidos y sin leer la hoja de lineas entera
    lecturas.length = 0;
    const rs = det(a1.id);
    ver('T2 sin grupo: sin pedidos, con las mismas lineas que leer la hoja entera', rs.ok && !('pedidos' in rs) && igual(rs.lineas, ref(a1.id)),
      JSON.stringify(rs));
    ver('T2 sin grupo: no lee pedidos_lineas entera', !lecturas.some(x => x[0] === 'pedidos_lineas' && x[1] === 'getDataRange'),
      JSON.stringify(lecturas.filter(x => x[0] === 'pedidos_lineas')));
    lecturas.length = 0;
    det(a1.id, 'vend', { grupo: true });
    ver('T2 con grupo: no lee pedidos_lineas entera', !lecturas.some(x => x[0] === 'pedidos_lineas' && x[1] === 'getDataRange'));
    ver('T2 un pedido sin lineas: lista vacia, sin error', det(pedido(0).id).error === 'no_encontrado' &&
      (() => { const s = pedido(1); guardar(s, 'cli'); hojas.pedidos_lineas = hojas.pedidos_lineas.filter(x => x[0] !== s.id);
        const q = det(s.id); return q.ok && igual(q.lineas, []); })());

    // Permisos y prueba
    ver('T2 otro vendedor: no_autorizado, tambien con grupo', det(a1.id, 'vend2', { grupo: true }).error === 'no_autorizado');
    ver('T2 un cliente: no_autorizado', det(a1.id, 'cli', { grupo: true }).error === 'no_autorizado');
    const pr1 = pedido(1, { cliente: '999' }), pr2 = pedido(2, { cliente: '999' });
    guardar(pr1, 'cli999'); guardar(pr2, 'cli999');
    const radm = det(pr1.id, 'admin', { grupo: true });
    ver('T2 prueba: un admin ve el grupo de la cuenta de prueba, igual que en su bandeja',
      igual(idsDe(radm).slice().sort(), [pr1.id, pr2.id].sort()) &&
      igual(pendDe('admin').filter(x => x.cliente === '999').map(x => x.id).sort(), [pr1.id, pr2.id].sort()), JSON.stringify(idsDe(radm)));
    ver('T2 prueba: el vendedor no los ve en la bandeja ni los recibe agrupados',
      !pendDe().some(x => x.cliente === '999') && idsDe(det(pr1.id, 'vend', { grupo: true })).length === 1);

    // conObservaciones
    hojas.pedidos_observaciones.push([a2.id, new Date(), '100', 'CLI-2', 1, '113', '113', 'MERCADERIA EN MAL ESTADO', 'mercaderia', 'informativa']);
    ver('T2 conObservaciones: true en el que tiene, false en el que no', det(a2.id).conObservaciones === true && det(a1.id).conObservaciones === false);
    const rg = det(a1.id, 'vend', { grupo: true });
    ver('T2 conObservaciones en el grupo: por pedido, y arriba si alguno tiene',
      rg.conObservaciones === true && rg.pedidos.find(x => x.id === a2.id).conObservaciones === true &&
      rg.pedidos.find(x => x.id === a1.id).conObservaciones === false, JSON.stringify(rg.pedidos.map(x => [x.id, x.conObservaciones])));
    const obsGuardadas = hojas.pedidos_observaciones;
    delete hojas.pedidos_observaciones;
    const sinHoja = det(a2.id);
    ver('T2 conObservaciones sin la hoja: false, y el detalle sale igual', sinHoja.ok && sinHoja.conObservaciones === false && igual(sinHoja.lineas, ref(a2.id)));
    hojas.pedidos_observaciones = obsGuardadas;

    // Ids con caracteres especiales y prefijos: la expresion va anclada y escapada
    reiniciar();
    conCfg({ unificar_pedidos: 'si' });
    const x1 = pedido(1, { id: 'x.1' }), xa = pedido(2, { id: 'xa1' }), q1 = pedido(1, { id: 'p-1' }), q10 = pedido(3, { id: 'p-10' });
    [x1, xa, q1, q10].forEach(x => guardar(x, 'vend'));
    // El bloque filtra por id exacto, asi que las lineas salen bien igual: lo
    // que cambia es cuanto se lee. Una expresion sin escapar o sin anclas
    // encuentra filas de otros pedidos y agranda el bloque (y puede pasar el tope)
    const filasLeidas = id => { lecturas.length = 0; const q = det(id);
      return [q, lecturas.filter(x => x[0] === 'pedidos_lineas' && x[1] === 'getValues').map(x => x[2] / 5)]; };
    let [qx, lx] = filasLeidas('x.1');
    ver('T2 id con un punto: solo sus lineas, y lee solo su fila (expresion escapada)', igual(qx.lineas, ref('x.1')) &&
      igual(lx, [1]), JSON.stringify([qx.lineas, lx]));
    [qx, lx] = filasLeidas('p-1');
    ver('T2 id prefijo de otro (p-1 y p-10): solo sus lineas, y lee solo su fila (expresion anclada)', igual(qx.lineas, ref('p-1')) &&
      qx.lineas.length === 1 && igual(lx, [1]), JSON.stringify([qx.lineas, lx]));

    // Tope del bloque: pedidos muy separados en la hoja de lineas
    reiniciar();
    conCfg({ unificar_pedidos: 'si' });
    const s1 = pedido(2); guardar(s1, 'cli');
    for (let k = 0; k < 6000; k++) hojas.pedidos_lineas.push(['relleno-' + k, 1, 'R', 'Relleno', 1]);
    const s2 = pedido(3); guardar(s2, 'cli');
    lecturas.length = 0;
    const rt = det(s1.id, 'vend', { grupo: true });
    const leidas = lecturas.filter(x => x[0] === 'pedidos_lineas' && x[1] === 'getValues').map(x => x[2]);
    ver('T2 tope: con los pedidos a mas de 5000 filas, las lineas igual de completas',
      rt.ok && rt.pedidos.length === 2 && rt.pedidos.every(x => igual(x.lineas, ref(x.id))), JSON.stringify(rt.pedidos && rt.pedidos.map(x => x.lineas.length)));
    ver('T2 tope: no lee el bloque de mas de 5000 filas, lee por id', leidas.length >= 2 && Math.max(...leidas) <= 5000 * 5,
      JSON.stringify(leidas));
    // Sin tope: un solo bloque
    reiniciar();
    conCfg({ unificar_pedidos: 'si' });
    const u1 = pedido(2), u2 = pedido(1);
    guardar(u1, 'cli'); guardar(u2, 'cli');
    lecturas.length = 0;
    det(u1.id, 'vend', { grupo: true });
    const leidasU = lecturas.filter(x => x[0] === 'pedidos_lineas' && x[1] === 'getValues').map(x => x[2]);
    ver('T2 juntos: un solo TextFinder y un solo bloque de lineas',
      leidasU.length === 1 && leidasU[0] === 3 * 5 &&
      lecturas.filter(x => x[0] === 'pedidos_lineas' && x[1] === 'textFinder').length === 1, JSON.stringify(lecturas));
  } catch (e) {
    ver('T2: la seccion se corto con un error de JavaScript: ' + String((e && e.stack) || e).slice(0, 300), false);
  } finally {
    ctx.getConfig = configT2;
    delete tokens.cli200; delete tokens.cli999;
  }
  console.log(`Casos de la tanda 2: ${ok + fallas - antesT2}`);
}

// ===================== Tanda 2b: diferencias con lo que pidio el cliente =====================
{
  const antesT2b = ok + fallas;
  const filasDeIdsT2b = ctx.filasDeIds;
  const logT2b = ctx.console.log;
  try {
    const J = x => JSON.stringify(x);
    const filaCab = id => hojas.pedidos_cabecera.find(r => r[0] === id);
    const colDif = () => hojas.pedidos_cabecera[0].indexOf('diferencias_cliente');
    const dif = id => { const f = filaCab(id); const v = f ? f[colDif()] : undefined; return v === undefined || v === null ? '' : v; };
    const regDe = id => hojas.registro_guardados.slice(1).filter(r => r[1] === id).map(r => String(r[7]));
    const L2 = (sku, cantidad, nombre) => ({ sku, nombre: nombre === undefined ? 'Art ' + sku : nombre, cantidad,
      listaAplicada: 'D', mecanismo: 'lista_cliente', precioBase: 100, precio: 100, descEfectivo: 0,
      subtotal: 100 * Number(cantidad), origenLinea: '', descuentoLinea: 0 });
    const conLineas = (ls, extra = {}) => { const x = pedido(1, extra); x.lineas = ls;
      x.totalBruto = x.totalNeto = ls.reduce((a, l) => a + l.subtotal, 0); return x; };
    // Un pedido del cliente (CLI) y una revision de uno o varios
    const cli = ls => { const x = conLineas(ls); const r = guardar(x, 'cli'); return { ped: x, numero: r.numero, r }; };
    const rev = (origenes, ls, extra = {}) => {
      const x = conLineas(ls, { idOrigen: origenes.map(o => o.ped.id).join(','), revision: 1, ...extra });
      return { ped: x, r: guardar(x) };
    };
    const vp = id => ctx.accionVerPedido({ token: 'vend', id });
    const preparar2b = () => { reiniciar();
      hojas.pedidos_cabecera[0] = ENC_CAB.concat(['cuenta_anterior', 'nombre_anterior', 'impresion_anterior', 'cambio_cuenta', 'cambio_cuenta_por']); };

    // 1. Un CLI: cantidad distinta, linea sacada y linea agregada
    preparar2b();
    const c1 = cli([L2('A1', 10, 'TORNILLO'), L2('A2', 2, 'ARANDELA'), L2('A3', 1)]);
    const r1 = rev([c1], [L2('A1', 4, 'TORNILLO'), L2('A3', 1), L2('A4', 3, 'CINTA')]);
    const esp1 = 'v1 · ' + c1.numero + '\nA1 · pidió 10 · va 4 · TORNILLO\nA2 · pidió 2 · no va · ARANDELA\nA4 · no pidió · va 3 · CINTA';
    ver('T2b un CLI: cantidad distinta, sacada y agregada, texto exacto', r1.r.ok && dif(r1.ped.id) === esp1, J([r1.r, dif(r1.ped.id)]));
    ver('T2b la cantidad distinta queda', /\nA1 · pidió 10 · va 4 · /.test(dif(r1.ped.id)));
    ver('T2b la linea sacada queda', /\nA2 · pidió 2 · no va · /.test(dif(r1.ped.id)));
    ver('T2b la linea agregada queda', /\nA4 · no pidió · va 3 · /.test(dif(r1.ped.id)));
    ver('T2b una linea sin cambios no aparece', !/\nA3 · /.test(dif(r1.ped.id)));
    ver('T2b la celda empieza con v1 (nunca como formula)', /^v1 · /.test(dif(r1.ped.id)));
    ver('T2b el registro de guardados dice ok, sin notas', J(regDe(r1.ped.id)) === J(['ok']), J(regDe(r1.ped.id)));
    const v1 = vp(r1.ped.id);
    ver('T2b ver_pedido de la revision: las diferencias ya leidas', v1.ok && v1.diferencias && v1.diferencias.legible === true &&
      v1.diferencias.medido === true && v1.diferencias.sinDiferencias === false && J(v1.diferencias.pedidos) === J([c1.numero]) &&
      J(v1.diferencias.items) === J([
        { sku: 'A1', nombre: 'TORNILLO', pidio: 10, porOrigen: [{ numero: c1.numero, cantidad: 10 }], va: 4 },
        { sku: 'A2', nombre: 'ARANDELA', pidio: 2, porOrigen: [{ numero: c1.numero, cantidad: 2 }], va: 0 },
        { sku: 'A4', nombre: 'CINTA', pidio: 0, porOrigen: [], va: 3 }]), J(v1.diferencias || v1));
    ver('T2b ver_pedido devuelve tambien el texto crudo', v1.diferencias && v1.diferencias.texto === esp1);
    const vc1 = vp(c1.ped.id);
    ver('T2b ver_pedido de un CLI (no es revision): diferencias null', vc1.ok && vc1.diferencias === null, J([vc1.ok, vc1.diferencias]));

    // 2. Medido y sin diferencias: la celda lo dice, no queda vacia
    const c2 = cli([L2('B1', 2), L2('B2', 5)]);
    const r2 = rev([c2], [L2('B2', 5), L2('B1', 2)]);
    const esp2 = dif(r2.ped.id);
    ver('T2b medido sin diferencias: la celda lo dice (no vacia)', r2.r.ok && esp2 === 'v1 · ' + c2.numero + ' · sin diferencias', J(esp2));
    const v2 = vp(r2.ped.id);
    ver('T2b ver_pedido: medido y sin diferencias, no null', v2.ok && v2.diferencias !== null && v2.diferencias.legible === true &&
      v2.diferencias.medido === true && v2.diferencias.sinDiferencias === true && v2.diferencias.items.length === 0, J(v2.diferencias));

    // 3. Pedido sin origen: celda vacia, null, y no lee lineas antes del bloqueo
    lecturas.length = 0;
    const s3 = conLineas([L2('C1', 1)]);
    const r3 = guardar(s3);
    const iLock3 = lecturas.findIndex(x => x[1] === 'waitLock');
    ver('T2b pedido sin origen: celda vacia', r3.ok && dif(s3.id) === '', J(dif(s3.id)));
    ver('T2b pedido sin origen: no lee lineas antes del bloqueo', iLock3 >= 0 &&
      !lecturas.slice(0, iLock3).some(x => x[0] === 'pedidos_lineas'), J(lecturas.slice(0, iLock3 + 1)));
    ver('T2b pedido sin origen: ver_pedido da diferencias null', vp(s3.id).ok && vp(s3.id).diferencias === null);
    ver('T2b pedido sin origen: el registro dice ok', J(regDe(s3.id)) === J(['ok']), J(regDe(s3.id)));

    // 4. Orden: las lineas de los CLI se leen antes del bloqueo
    const c4 = cli([L2('D1', 3)]);
    lecturas.length = 0;
    const r4 = rev([c4], [L2('D1', 2)]);
    const iLock4 = lecturas.findIndex(x => x[1] === 'waitLock');
    const iTf4 = lecturas.findIndex(x => x[0] === 'pedidos_lineas' && x[1] === 'textFinder');
    ver('T2b el simulado anota el bloqueo en orden con las lecturas', iLock4 >= 0 &&
      lecturas.findIndex(x => x[1] === 'releaseLock') > iLock4, J(lecturas.filter(x => x[0] === '*')));
    ver('T2b las lineas de los CLI se leen antes del bloqueo', r4.r.ok && iTf4 >= 0 && iTf4 < iLock4,
      J(lecturas.slice(0, Math.max(iLock4, iTf4) + 1)));
    ver('T2b antes del bloqueo, una sola busqueda de lineas', lecturas.slice(0, iLock4)
      .filter(x => x[0] === 'pedidos_lineas' && x[1] === 'textFinder').length === 1, J(lecturas.slice(0, iLock4)));

    // 5. Dos CLI con el mismo codigo
    preparar2b();
    const a = cli([L2('E1', 2), L2('E2', 1)]), b = cli([L2('E1', 3), L2('E3', 4)]);
    const r5 = rev([a, b], [L2('E1', 5), L2('E2', 1), L2('E3', 4)]);
    ver('T2b dos CLI: si va la suma, sin diferencias', r5.r.ok && dif(r5.ped.id) === 'v1 · ' + a.numero + ' + ' + b.numero + ' · sin diferencias',
      J(dif(r5.ped.id)));
    const a2 = cli([L2('E1', 2), L2('E2', 1)]), b2 = cli([L2('E1', 3), L2('E3', 4)]);
    const r6 = rev([a2, b2], [L2('E1', 3), L2('E2', 1)]);
    const esp6 = 'v1 · ' + a2.numero + ' + ' + b2.numero + '\nE1 · pidió 5 (' + a2.numero + ': 2, ' + b2.numero + ': 3) · va 3 · Art E1\n' +
      'E3 · pidió 4 (' + b2.numero + ': 4) · no va · Art E3';
    ver('T2b dos CLI: la suma con el desglose, y un codigo que esta en uno solo', r6.r.ok && dif(r6.ped.id) === esp6, J(dif(r6.ped.id)));
    const v6 = vp(r6.ped.id);
    ver('T2b ver_pedido de dos CLI: pedidos y porOrigen', v6.ok && J(v6.diferencias.pedidos) === J([a2.numero, b2.numero]) &&
      J(v6.diferencias.items[0].porOrigen) === J([{ numero: a2.numero, cantidad: 2 }, { numero: b2.numero, cantidad: 3 }]) &&
      J(v6.diferencias.items[1].porOrigen) === J([{ numero: b2.numero, cantidad: 4 }]), J(v6.diferencias));

    // 6. Codigo repetido dentro de un pedido: se suma
    const c7 = cli([L2('F1', 2), L2('F1', 3)]);
    const r7 = rev([c7], [L2('F1', 1), L2('F1', 4)]);
    ver('T2b codigo repetido: se suma en el CLI y en la revision', r7.r.ok && dif(r7.ped.id) === 'v1 · ' + c7.numero + ' · sin diferencias',
      J(dif(r7.ped.id)));

    // 7. Decimales; mayusculas y espacios en el codigo
    const c8 = cli([L2('G1', 2.5), L2(' ab12 ', 3)]);
    const r8 = rev([c8], [L2('G1', 1.25), L2('AB12', 3)]);
    ver('T2b decimales, y el codigo se compara sin mayusculas ni espacios',
      r8.r.ok && dif(r8.ped.id) === 'v1 · ' + c8.numero + '\nG1 · pidió 2.5 · va 1.25 · Art G1', J(dif(r8.ped.id)));

    // 8. Nombre con salto de linea y con el separador; codigo con espacios
    const c9 = cli([L2('H1', 2, 'CAJA\nROJA'), L2('EGFO 10', 1, 'PAR (X) 3, 4 · AZUL')]);
    const r9 = rev([c9], [L2('H1', 1, 'CAJA\nROJA')]);
    const esp9 = 'v1 · ' + c9.numero + '\nH1 · pidió 2 · va 1 · CAJA ROJA\nEGFO 10 · pidió 1 · no va · PAR (X) 3, 4 · AZUL';
    ver('T2b el salto de linea del nombre se cambia por un espacio', r9.r.ok && dif(r9.ped.id) === esp9, J(dif(r9.ped.id)));
    const v9 = vp(r9.ped.id);
    ver('T2b lectura: codigo con espacios, y el nombre es todo lo que sigue al tercer separador',
      v9.ok && v9.diferencias.legible && v9.diferencias.items.length === 2 &&
      v9.diferencias.items[1].sku === 'EGFO 10' && v9.diferencias.items[1].nombre === 'PAR (X) 3, 4 · AZUL' &&
      v9.diferencias.items[0].nombre === 'CAJA ROJA', J(v9.diferencias));

    // 9. Ida y vuelta: todo lo que se escribe se lee
    const escritos = [esp1, esp2, esp6, esp9, dif(r5.ped.id), dif(r8.ped.id)];
    ver('T2b ida y vuelta: todo lo escrito se lee legible y con el mismo texto', escritos.every(t => {
      const x = ctx.leerDiferencias(t); return x && x.legible === true && x.texto === t; }),
      J(escritos.map(t => (ctx.leerDiferencias(t) || {}).legible)));
    const ts = ctx.textoDiferencias([{ numero: 'CLI-9', lineas: [['x', 1, 'K · 1', 'N', 2]] }], [], '');
    ver('T2b un codigo con el separador se escribe con guion y se lee', ts.texto === 'v1 · CLI-9\nK - 1 · pidió 2 · no va · N' &&
      ctx.leerDiferencias(ts.texto).items[0].sku === 'K - 1', J(ts));

    // 10. Celda editada a mano: legible false con el texto tal cual; ver_pedido no se rompe
    const malos = ['nota a mano', 'v1 · ' + c1.numero + '\nA1 · pidió 3 · va 3 · IGUAL', 'v1 · ' + c1.numero + '\nlinea rota',
      'v1 · ' + c1.numero + ' · sin diferencias\nA1 · pidió 1 · no va', 'v2 · algo', 'v1 · \nA1 · pidió 1 · no va',
      'v1 · CLI-1 + CLI-2\nA1 · pidió 1 · no va', 'v1 · ' + c1.numero, 'v1 · ' + c1.numero + '\nA1 · pidió muchos · va 4'];
    preparar2b();
    const c10 = cli([L2('R1', 3), L2('R2', 1)]);
    const r10 = rev([c10], [L2('R1', 1), L2('R2', 1)]);
    malos.forEach((m, k) => {
      filaCab(r10.ped.id)[colDif()] = m;
      const x = vp(r10.ped.id);
      ver('T2b celda editada a mano (' + k + '): ver_pedido ok, legible false, el texto tal cual',
        x.ok && x.diferencias && x.diferencias.legible === false && x.diferencias.texto === m && x.diferencias.items.length === 0 &&
        x.lineas.length === 2, J(x.diferencias || x.error));
    });
    filaCab(r10.ped.id)[colDif()] = 5;
    const x10 = vp(r10.ped.id);
    ver('T2b celda con un numero: legible false, el numero como texto', x10.ok && x10.diferencias && x10.diferencias.legible === false &&
      x10.diferencias.texto === '5', J(x10.diferencias));
    filaCab(r10.ped.id)[colDif()] = '';
    ver('T2b celda vaciada a mano: null', vp(r10.ped.id).ok && vp(r10.ped.id).diferencias === null);

    // 11. Limite de la celda: sin nombres, y recortado
    const mucho = (n, largoNombre) => ctx.textoDiferencias([{ numero: 'CLI-1',
      lineas: Array.from({ length: n }, (_, k) => ['x', k + 1, 'SKU-' + k, 'N'.repeat(largoNombre), 1]) }], [], '');
    const m400 = mucho(400, 120);
    const l400 = ctx.leerDiferencias(m400.texto);
    ver('T2b 400 diferencias con nombres largos: sin nombres, dentro del tope', m400.texto.length <= 45000 &&
      m400.nota === 'diferencias sin nombres' && m400.texto.split('\n')[0] === 'v1 · CLI-1 · sin nombres (no entraban)',
      J([m400.texto.length, m400.nota, m400.texto.split('\n')[0]]));
    ver('T2b ... se lee: sinNombres, las 400, sin recorte', l400 && l400.legible && l400.sinNombres && l400.items.length === 400 &&
      !l400.recortado, J(l400 && [l400.legible, l400.items.length, l400.recortado]));
    const m2000 = mucho(2000, 120);
    const l2000 = ctx.leerDiferencias(m2000.texto);
    const ult = m2000.texto.split('\n').pop();
    ver('T2b 2000 diferencias: recortado, dentro del tope', m2000.texto.length <= 45000 && m2000.nota === 'diferencias recortadas' &&
      /^… y \d+ diferencias más que no entran en la celda$/.test(ult), J([m2000.texto.length, m2000.nota, ult]));
    ver('T2b ... la lectura reconoce el recorte y entre las leidas y las que faltan estan todas',
      l2000 && l2000.legible && l2000.recortado && l2000.items.length > 0 && l2000.items.length + l2000.faltan === 2000,
      J(l2000 && [l2000.legible, l2000.recortado, l2000.items.length, l2000.faltan]));
    ver('T2b el tope deja margen bajo el limite de 50000 de una celda', vm.runInContext('TOPE_DIFERENCIAS', ctx) <= 45000);
    preparar2b();
    const big = cli(Array.from({ length: 2000 }, (_, k) => L2('Z' + k, 1, 'NOMBRE LARGO '.repeat(8))));
    const rBig = rev([big], [L2('Z0', 1)]);
    ver('T2b una revision enorme se guarda y el registro dice recortadas', rBig.r.ok && dif(rBig.ped.id).length <= 45000 &&
      J(regDe(rBig.ped.id)) === J(['ok, diferencias recortadas']), J([rBig.r, dif(rBig.ped.id).length, regDe(rBig.ped.id)]));

    // 12. Falla la lectura de las lineas de los CLI
    preparar2b();
    const c12 = cli([L2('J1', 2)]);
    ctx.filasDeIds = () => { throw new Error('Exception: Service Spreadsheets failed'); };
    const r12 = rev([c12], [L2('J1', 1)]);
    ctx.filasDeIds = filasDeIdsT2b;
    ver('T2b falla la lectura del CLI: el pedido se guarda', r12.r.ok && !!filaCab(r12.ped.id) && lin(r12.ped.id).length === 1, J(r12.r));
    ver('T2b ... la celda dice sin calcular (no queda vacia)',
      dif(r12.ped.id) === 'v1 · ' + c12.numero + ' · sin calcular: no se pudieron leer las líneas', J(dif(r12.ped.id)));
    ver('T2b ... el registro lo anota', J(regDe(r12.ped.id)) === J(['ok, diferencias sin calcular']), J(regDe(r12.ped.id)));
    const v12 = vp(r12.ped.id);
    ver('T2b ... ver_pedido: legible, medido false, con el motivo', v12.ok && v12.diferencias && v12.diferencias.legible &&
      v12.diferencias.medido === false && v12.diferencias.sinCalcular === 'no se pudieron leer las líneas', J(v12.diferencias));

    // 13. Un CLI sin lineas
    const c13 = cli([L2('K1', 2)]);
    hojas.pedidos_lineas = hojas.pedidos_lineas.filter(r => r[0] !== c13.ped.id);
    const r13 = rev([c13], [L2('K1', 2)]);
    ver('T2b un CLI sin lineas: sin calcular, con su numero', r13.r.ok &&
      dif(r13.ped.id) === 'v1 · ' + c13.numero + ' · sin calcular: ' + c13.numero + ' sin líneas', J(dif(r13.ped.id)));

    // 14. Falta la columna
    preparar2b();
    const k14 = colDif();
    hojas.pedidos_cabecera[0][k14] = 'otra_cosa';
    const c14 = cli([L2('M1', 2)]);
    const r14 = rev([c14], [L2('M1', 1)]);
    ver('T2b sin la columna: el pedido se guarda', r14.r.ok && !!filaCab(r14.ped.id), J(r14.r));
    ver('T2b sin la columna: el registro lo anota', J(regDe(r14.ped.id)) === J(['ok, sin columna diferencias_cliente']), J(regDe(r14.ped.id)));
    ver('T2b sin la columna: el texto no se escribe en ninguna celda', !filaCab(r14.ped.id).some(v => /^v1 · /.test(String(v))));
    const v14 = vp(r14.ped.id);
    ver('T2b sin la columna: ver_pedido ok con diferencias null (no columnas_corridas)', v14.ok && v14.diferencias === null, J([v14.ok, v14.error]));

    // 15. Reintento: completa una celda vacia, no pisa una escrita
    preparar2b();
    const c15 = cli([L2('N1', 4)]);
    const p15 = conLineas([L2('N1', 1)], { idOrigen: c15.ped.id, revision: 1 });
    falla('pedidos_cabecera', 'setValue');
    const r15 = guardar(p15);
    ver('T2b falla la escritura por nombre: el pedido se guarda y la celda queda vacia', r15.ok && dif(p15.id) === '',
      J([r15, dif(p15.id)]));
    const r15b = guardar(p15);
    const esp15 = 'v1 · ' + c15.numero + '\nN1 · pidió 4 · va 1 · Art N1';
    ver('T2b el reintento completa la celda vacia', r15b.ok && r15b.duplicado === true && dif(p15.id) === esp15, J([r15b, dif(p15.id)]));
    ver('T2b ... y el registro lo dice', regDe(p15.id).slice(-1)[0] === 'duplicado, diferencias completadas', J(regDe(p15.id)));
    const aMano = 'v1 · ' + c15.numero + ' · sin diferencias';
    filaCab(p15.id)[colDif()] = aMano;
    const r15c = guardar(p15);
    ver('T2b un reintento no pisa una celda ya escrita', r15c.ok && r15c.duplicado === true && dif(p15.id) === aMano &&
      regDe(p15.id).slice(-1)[0] === 'duplicado', J([dif(p15.id), regDe(p15.id)]));

    // 16. Lo que manda la app en diferencias no se usa
    preparar2b();
    const c16 = cli([L2('P1', 3)]);
    const r16 = rev([c16], [L2('P1', 3)], { diferencias: 'v1 · CLI-99\nP1 · pidió 1 · va 3 · FALSO' });
    ver('T2b el campo diferencias de la app se ignora: lo calcula el servidor',
      r16.r.ok && dif(r16.ped.id) === 'v1 · ' + c16.numero + ' · sin diferencias', J(dif(r16.ped.id)));
    const rk = guardar(conLineas([L2('P2', 1)], { diferencias: 'v1 · x' }), 'cli');
    ver('T2b un cliente que manda diferencias sigue rechazado', !rk.ok && rk.error === 'origen_no_permitido', J(rk));

    // 17. pedidos_para_imprimir: origenes, y sin diferencias
    preparar2b();
    const i1 = cli([L2('Q1', 2)]), i2 = cli([L2('Q2', 1)]), i3 = cli([L2('Q3', 1)]);
    const ri1 = rev([i1], [L2('Q1', 1)]);
    const ri2 = rev([i2, i3], [L2('Q2', 1)]);
    const sinO = conLineas([L2('Q4', 1)]); guardar(sinO);
    const fantasma = conLineas([L2('Q5', 1)], { idOrigen: 'no-existe-123', revision: 1 }); guardar(fantasma);
    const imp = ctx.accionPedidosParaImprimir({ token: 'ofi', modo: 'pendientes' });
    const de = id => (imp.pedidos || []).find(x => x.id === id) || {};
    const fechaDe = id => filaCab(id)[C('timestamp')].toISOString();
    ver('T2b imprimir: una revision de un CLI trae su numero y su fecha',
      imp.ok && J(de(ri1.ped.id).origenes) === J([{ numero: i1.numero, fecha: fechaDe(i1.ped.id) }]), J(de(ri1.ped.id).origenes));
    ver('T2b imprimir: una revision de dos CLI, en el orden de P', J(de(ri2.ped.id).origenes) ===
      J([{ numero: i2.numero, fecha: fechaDe(i2.ped.id) }, { numero: i3.numero, fecha: fechaDe(i3.ped.id) }]), J(de(ri2.ped.id).origenes));
    ver('T2b imprimir: un pedido que no es revision trae origenes vacio', J(de(sinO.id).origenes) === '[]', J(de(sinO.id).origenes));
    ver('T2b imprimir: un origen que no esta, numero y fecha vacios', J(de(fantasma.id).origenes) === J([{ numero: '', fecha: '' }]),
      J(de(fantasma.id).origenes));
    ver('T2b imprimir: idOrigen sigue igual', de(ri1.ped.id).idOrigen === i1.ped.id);
    ver('T2b imprimir: las diferencias no van en la respuesta', !/diferencias|pidió|no va ·/.test(J(imp)) &&
      (imp.pedidos || []).every(x => !('diferencias' in x)), J(imp).match(/.{40}(diferencias|pidió).{40}/));

    // 18. comprobarEncabezados
    preparar2b();
    const sal = [];
    ctx.console.log = (...x) => sal.push(x.join(' '));
    ctx.comprobarEncabezados();
    ver('T2b comprobarEncabezados informa la columna y donde esta',
      sal.some(l => /^ok +por nombre "diferencias_cliente" +en [A-Z]+1$/.test(l)) && /^Todo coincide/.test(sal[sal.length - 1]),
      J(sal.filter(l => /diferencias/.test(l)).concat(sal.slice(-1))));
    sal.length = 0;
    hojas.pedidos_cabecera[0][colDif()] = 'otra_cosa';
    ctx.comprobarEncabezados();
    ver('T2b comprobarEncabezados avisa si falta la columna', sal.some(l => /^NO ESTA +por nombre "diferencias_cliente"/.test(l)) &&
      /^HAY /.test(sal[sal.length - 1]), J(sal.filter(l => /diferencias|HAY/.test(l))));
    ctx.console.log = logT2b;
  } catch (e) {
    ver('T2b: la seccion se corto con un error de JavaScript: ' + String((e && e.stack) || e).slice(0, 300), false);
  } finally {
    ctx.filasDeIds = filasDeIdsT2b;
    ctx.console.log = logT2b;
  }
  console.log(`Casos de la tanda 2b: ${ok + fallas - antesT2b}`);
}

// ===================== Tanda 2d: avisos de la revision en pedido_detalle =====================
{
  const antesT2d = ok + fallas;
  const configT2d = ctx.getConfig;
  const base = configT2d();
  const conCfg = extra => { ctx.getConfig = () => ({ ...base, clientes_carrito: '100,200,999', ...extra }); };
  tokens.cli200 = { rol: 'cliente_estandar', cod: '200', usr: '200' };
  tokens.cli999 = { rol: 'cliente_estandar', cod: '999', usr: '999' };
  try {
    const det = (id, t = 'vend', extra = {}) => ctx.accionPedidoDetalle({ token: t, id, ...extra });
    const av = (id, t = 'vend', extra = {}) => det(id, t, { avisos: true, ...extra });
    const filaCab = id => hojas.pedidos_cabecera.find(r => r[0] === id);
    const ponerFecha = (id, d) => { filaCab(id)[C('timestamp')] = d; };
    const haceDias = n => new Date(ctx.medianocheAR(n) + 12 * 3600000);
    const ref = id => hojas.pedidos_lineas.slice(1).filter(r => String(r[0]).trim() === id)
      .map(r => ({ orden: Number(r[1]), sku: String(r[2]).trim(), nombre: String(r[3]), cantidad: Number(r[4]) }))
      .sort((a, b) => a.orden - b.orden);
    const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const ids = l => (l || []).map(x => x.id);
    const numDe = id => filaCab(id)[C('numero')];
    const CLAVES_HOY = ['ok', 'id', 'cliente', 'nombre', 'lineas', 'conObservaciones'];
    const lineasLeidas = () => lecturas.filter(x => x[0] === 'pedidos_lineas');

    // ---------- el caso de Latina, de punta a punta ----------
    reiniciar();
    conCfg({ avisos_pedidos: 'si' });
    const c1 = pedido(3), c2 = pedido(3);
    guardar(c1, 'cli'); guardar(c2, 'cli');
    let r = av(c1.id);
    ver('T2d Latina: al abrir CLI-1, el otro pendiente con sus lineas', r.ok && igual(ids(r.otrosPendientes), [c2.id]) &&
      igual(r.otrosPendientes[0].lineas, ref(c2.id)) && r.otrosPendientes[0].numero === numDe(c2.id) && !!r.otrosPendientes[0].fecha,
      JSON.stringify(r.otrosPendientes));
    ver('T2d Latina: todavia sin revisadas ni cargados por el personal', igual(r.revisadas, []) && igual(r.cargadosCasa, []));
    ver('T2d otrosPendientes: los campos', igual(Object.keys(r.otrosPendientes[0] || {}), ['id', 'numero', 'fecha', 'lineas']),
      JSON.stringify(r.otrosPendientes[0]));
    // El vendedor revisa CLI-1 con dos articulos (saca uno) y confirma
    const rv1 = pedido(2, { idOrigen: c1.id, revision: 1 });
    ver('T2d Latina: la revision se guarda', guardar(rv1).ok);
    r = av(c2.id);
    ver('T2d Latina: al abrir CLI-2, CLI-1 ya no es pendiente', r.ok && igual(r.otrosPendientes, []), JSON.stringify(r.otrosPendientes));
    ver('T2d Latina: la revision de CLI-1 viene en revisadas, con su numero APP y su origen',
      igual(ids(r.revisadas), [rv1.id]) && /^APP-\d+$/.test(r.revisadas[0].numero) && igual(r.revisadas[0].origenes, [numDe(c1.id)]),
      JSON.stringify(r.revisadas));
    ver('T2d Latina: las lineas son las de la revision (lo que se prepara), no las del CLI',
      igual(r.revisadas[0].lineas, ref(rv1.id)) && r.revisadas[0].lineas.length === 2, JSON.stringify(r.revisadas[0].lineas));
    ver('T2d Latina: sin imprimir todavia', r.revisadas[0].impreso === false && r.revisadas[0].fechaImpresion === '');
    ver('T2d revisadas: los campos', igual(Object.keys(r.revisadas[0]), ['id', 'numero', 'fecha', 'origenes', 'impreso', 'fechaImpresion', 'lineas']),
      JSON.stringify(Object.keys(r.revisadas[0])));
    // Impresa
    // Una fecha del mismo contexto que el servidor (como las de la planilla en Apps Script)
    const fImp = vm.runInContext('new Date()', ctx);
    filaCab(rv1.id)[C('impreso')] = 'SI';
    filaCab(rv1.id)[C('fecha_impresion')] = fImp;
    r = av(c2.id);
    ver('T2d impresa: impreso true con la fecha de impresion', r.revisadas[0].impreso === true && r.revisadas[0].fechaImpresion === fImp.toISOString(),
      JSON.stringify(r.revisadas[0]));
    // Un CLI ya revisado no se abre (tanda 16, v59): antes venia con su propia
    // revision entre las revisadas, y era el hueco de la bandeja vieja
    r = av(c1.id);
    ver('T2d el detalle de un CLI ya revisado: ya_revisado (tanda 16)', r.ok === false && r.error === 'ya_revisado' && !r.revisadas,
      JSON.stringify(r));

    // ---------- interruptores ----------
    for (const [cfg, conAvisos, conGrupo] of [[{ avisos_pedidos: 'si' }, true, false], [{ unificar_pedidos: 'si' }, false, true],
      [{ avisos_pedidos: 'si', unificar_pedidos: 'si' }, true, true], [{}, false, false]]) {
      conCfg(cfg);
      const q = det(c2.id, 'vend', { avisos: true, grupo: true });
      ver('T2d interruptores ' + JSON.stringify(cfg) + ': avisos ' + conAvisos + ', grupo ' + conGrupo,
        q.ok && ('revisadas' in q) === conAvisos && ('otrosPendientes' in q) === conAvisos && ('cargadosCasa' in q) === conAvisos &&
        ('pedidos' in q) === conGrupo, JSON.stringify(Object.keys(q)));
    }
    for (const apagado of ['no', '', 'avisos']) {
      conCfg({ avisos_pedidos: apagado });
      ver('T2d interruptor ' + JSON.stringify(apagado) + ': apagado', !('revisadas' in av(c2.id)));
    }
    conCfg({ avisos_pedidos: 'SI' });
    ver('T2d interruptor "SI" en mayusculas: encendido', 'revisadas' in av(c2.id));
    conCfg({ avisos_pedidos: 'si' });
    ver('T2d sin avisos en la llamada (app vieja): las mismas claves que hoy', igual(Object.keys(det(c2.id)), CLAVES_HOY),
      JSON.stringify(Object.keys(det(c2.id))));
    ver('T2d avisos distinto de true: como hoy', igual(Object.keys(det(c2.id, 'vend', { avisos: 'si' })), CLAVES_HOY));
    ver('T2d con avisos, lo de siempre sigue igual', (() => { const a = av(c2.id), b = det(c2.id);
      return CLAVES_HOY.every(k => igual(a[k], b[k])); })());

    // ---------- escenario completo del cliente 100 ----------
    reiniciar();
    conCfg({ avisos_pedidos: 'si' });
    const p1 = pedido(2), p2 = pedido(3), p3 = pedido(1), pViejo = pedido(1), pAnul = pedido(1), pRevAnul = pedido(1);
    [p1, p2, p3, pViejo, pAnul, pRevAnul].forEach(x => guardar(x, 'cli'));
    ponerFecha(pViejo.id, haceDias(8));
    filaCab(pAnul.id)[C('estado')] = 'anulado';
    const revA = pedido(1, { idOrigen: pRevAnul.id, revision: 1 }); guardar(revA);
    filaCab(revA.id)[C('estado')] = 'anulado';                // su CLI vuelve a pendiente
    const casa = pedido(2); guardar(casa);                     // lo cargo el vendedor, sin CLI
    const casaAdm = pedido(1); guardar(casaAdm, 'admin');
    const otroCli = pedido(1, { cliente: '200' }); guardar(otroCli, 'cli200');
    const revOtro = pedido(1, { cliente: '200', idOrigen: otroCli.id, revision: 1 }); guardar(revOtro);
    const casaOtro = pedido(1, { cliente: '200' }); guardar(casaOtro);
    r = av(p1.id);
    ver('T2d otrosPendientes: los demas pendientes del cliente, del mas viejo al mas nuevo, sin el que se abre',
      igual(ids(r.otrosPendientes), [p2.id, p3.id, pRevAnul.id]), JSON.stringify(ids(r.otrosPendientes)));
    ver('T2d otrosPendientes: sin el de hace 8 dias, el anulado ni otro cliente',
      ![pViejo.id, pAnul.id, otroCli.id, p1.id].some(k => ids(r.otrosPendientes).includes(k)));
    ver('T2d cargadosCasa: los que cargo el personal sin CLI (vendedor y admin), sin otro cliente',
      igual(ids(r.cargadosCasa), [casa.id, casaAdm.id]), JSON.stringify(ids(r.cargadosCasa)));
    // Orden por fecha, no por fila: el mas viejo primero
    ponerFecha(p3.id, haceDias(1)); ponerFecha(casaAdm.id, haceDias(1));
    const ro = av(p1.id);
    ver('T2d orden: los pendientes del mas viejo al mas nuevo por fecha', igual(ids(ro.otrosPendientes), [p3.id, p2.id, pRevAnul.id]),
      JSON.stringify(ids(ro.otrosPendientes)));
    ver('T2d orden: los cargados por el personal del mas viejo al mas nuevo por fecha', igual(ids(ro.cargadosCasa), [casaAdm.id, casa.id]),
      JSON.stringify(ids(ro.cargadosCasa)));
    ponerFecha(p3.id, new Date()); ponerFecha(casaAdm.id, new Date());
    ver('T2d cargadosCasa: los campos, sin origenes', igual(Object.keys(r.cargadosCasa[0]), ['id', 'numero', 'fecha', 'impreso', 'fechaImpresion', 'lineas']),
      JSON.stringify(Object.keys(r.cargadosCasa[0])));
    ver('T2d cargadosCasa: numero y lineas', /^APP-\d+$/.test(r.cargadosCasa[0].numero) && igual(r.cargadosCasa[0].lineas, ref(casa.id)));
    ver('T2d revisadas: sin la anulada ni la de otro cliente', igual(r.revisadas, []), JSON.stringify(ids(r.revisadas)));
    ver('T2d ningun pedido del cliente (CLI) en las listas de confirmados',
      ![p1.id, p2.id, p3.id, pViejo.id, pRevAnul.id].some(k => ids(r.revisadas).concat(ids(r.cargadosCasa)).includes(k)));
    ver('T2d cada pendiente con sus lineas, iguales a leer la hoja entera',
      r.otrosPendientes.every(x => igual(x.lineas, ref(x.id)) && /^CLI-\d+$/.test(x.numero)));
    // Un antiguo que se abre: sin otros pendientes, pero si con los confirmados
    r = av(pViejo.id);
    ver('T2d el que se abre es de mas de dias_grupo dias: sin otrosPendientes, con los confirmados',
      igual(r.otrosPendientes, []) && igual(ids(r.cargadosCasa), [casa.id, casaAdm.id]), JSON.stringify([ids(r.otrosPendientes), ids(r.cargadosCasa)]));
    // conObservaciones no se mezcla con los avisos
    hojas.pedidos_observaciones.push([casa.id, new Date(), '100', 'APP-1', 1, '113', '113', 'MERCADERIA EN MAL ESTADO', 'mercaderia', 'informativa']);
    ver('T2d conObservaciones: solo del pedido que se abre, no de los avisos', av(p1.id).conObservaciones === false);
    // Cuenta del otro vendedor: no_autorizado igual
    ver('T2d otro vendedor: no_autorizado, tambien con avisos', av(p1.id, 'vend2').error === 'no_autorizado');
    ver('T2d un cliente: no_autorizado', av(p1.id, 'cli').error === 'no_autorizado');

    // ---------- ventana de los confirmados ----------
    ponerFecha(casa.id, new Date(ctx.medianocheAR(3)));
    ver('T2d ventana: a las 0:00 de hace 3 dias (Argentina) entra', ids(av(p1.id).cargadosCasa).includes(casa.id));
    ponerFecha(casa.id, new Date(ctx.medianocheAR(3) - 1));
    ver('T2d ventana: un milisegundo antes no entra', !ids(av(p1.id).cargadosCasa).includes(casa.id));
    ponerFecha(casa.id, 'fecha escrita a mano');
    ver('T2d ventana: una fecha ilegible no entra, y el detalle sale igual', (() => { const q = av(p1.id);
      return q.ok && !ids(q.cargadosCasa).includes(casa.id); })());
    ponerFecha(casa.id, haceDias(2));
    conCfg({ avisos_pedidos: 'si', dias_revisadas: '1' });
    ver('T2d dias_revisadas 1: uno de hace 2 dias no entra', !ids(av(p1.id).cargadosCasa).includes(casa.id));
    conCfg({ avisos_pedidos: 'si', dias_revisadas: '30' });
    ponerFecha(casa.id, haceDias(20));
    ver('T2d dias_revisadas 30: uno de hace 20 dias entra', ids(av(p1.id).cargadosCasa).includes(casa.id));
    for (const malo of ['', 'x', '0', '-1', '2.5', '31', '365']) {
      conCfg({ avisos_pedidos: 'si', dias_revisadas: malo });
      ver('T2d dias_revisadas invalido (' + JSON.stringify(malo) + '): 3', ctx.diasRevisadas() === 3, String(ctx.diasRevisadas()));
    }
    conCfg({ avisos_pedidos: 'si' });
    ponerFecha(casa.id, new Date());
    ver('T2d dias_grupo sigue mandando en los pendientes: con 3, el de hace 8 sigue afuera', (() => {
      conCfg({ avisos_pedidos: 'si', dias_grupo: '3' }); ponerFecha(p3.id, haceDias(5));
      const q = av(p1.id); conCfg({ avisos_pedidos: 'si' }); ponerFecha(p3.id, new Date());
      return !ids(q.otrosPendientes).includes(p3.id) && !ids(q.otrosPendientes).includes(pViejo.id); })());

    // ---------- revisiones con lista y orígenes desconocidos ----------
    reiniciar();
    conCfg({ avisos_pedidos: 'si' });
    const l1 = pedido(1), l2 = pedido(2), l3 = pedido(1);
    [l1, l2, l3].forEach(x => guardar(x, 'cli'));
    const revL = pedido(2, { idOrigen: l1.id + ',' + l2.id, revision: 1 });
    ver('T2d revision de dos pedidos del cliente: se guarda', guardar(revL).ok);
    r = av(l3.id);
    ver('T2d revision con P = a,b: los dos numeros de origen, en orden', igual(r.revisadas[0]?.origenes, [numDe(l1.id), numDe(l2.id)]),
      JSON.stringify(r.revisadas));
    filaCab(revL.id)[C('id_pedido_origen')] = 'no-existe';
    r = av(l3.id);
    ver('T2d origen que no esta en la cabecera: numero vacio, sin error', r.ok && igual(r.revisadas[0]?.origenes, ['']), JSON.stringify(r.revisadas));
    ver('T2d con P a un id que no existe, sus pedidos vuelven a ser pendientes', igual(ids(r.otrosPendientes), [l1.id, l2.id]),
      JSON.stringify(ids(r.otrosPendientes)));
    // Sin la columna impreso
    hojas.pedidos_cabecera[0][C('impreso')] = 'impreso_movida';
    r = av(l3.id);
    ver('T2d sin la columna impreso: impreso null, sin error', r.ok && r.revisadas[0].impreso === null && r.revisadas[0].fechaImpresion === '',
      JSON.stringify(r.revisadas[0]));
    hojas.pedidos_cabecera[0][C('impreso')] = 'impreso';

    // ---------- cuenta de prueba ----------
    reiniciar();
    conCfg({ avisos_pedidos: 'si' });
    const pr1 = pedido(1, { cliente: '999' }), pr2 = pedido(1, { cliente: '999' });
    guardar(pr1, 'cli999'); guardar(pr2, 'cli999');
    const prRev = pedido(1, { cliente: '999', idOrigen: pr2.id, revision: 1 }); guardar(prRev, 'admin');
    const prCasa = pedido(1, { cliente: '999' }); guardar(prCasa, 'admin');
    const ra = av(pr1.id, 'admin');
    ver('T2d prueba: un admin ve la revision y el cargado de la cuenta de prueba',
      igual(ids(ra.revisadas), [prRev.id]) && igual(ids(ra.cargadosCasa), [prCasa.id]), JSON.stringify([ids(ra.revisadas), ids(ra.cargadosCasa)]));
    const rvp = av(pr1.id, 'vend');
    ver('T2d prueba: el vendedor no recibe nada de la cuenta de prueba',
      rvp.ok && igual(rvp.revisadas, []) && igual(rvp.cargadosCasa, []) && igual(rvp.otrosPendientes, []), JSON.stringify(rvp));

    // ---------- costo: una sola lectura de lineas ----------
    reiniciar();
    conCfg({ avisos_pedidos: 'si' });
    const k1 = pedido(2), k2 = pedido(1);
    guardar(k1, 'cli'); guardar(k2, 'cli');
    const kRev = pedido(1, { idOrigen: k2.id, revision: 1 }); guardar(kRev);
    const kCasa = pedido(2); guardar(kCasa);
    const kSolo = pedido(1, { cliente: '200' }); guardar(kSolo, 'cli200');
    lecturas.length = 0;
    r = av(k1.id);
    ver('T2d costo: con pendientes, revisadas y cargados, un solo TextFinder y un solo bloque de lineas',
      lineasLeidas().filter(x => x[1] === 'textFinder').length === 1 && lineasLeidas().filter(x => x[1] === 'getValues').length === 1,
      JSON.stringify(lineasLeidas()));
    ver('T2d costo: no lee pedidos_lineas entera', !lineasLeidas().some(x => x[1] === 'getDataRange'));
    ver('T2d costo: la cabecera una sola vez', lecturas.filter(x => x[0] === 'pedidos_cabecera' && x[1] === 'getDataRange').length === 1 &&
      lecturas.filter(x => x[0] === 'pedidos_cabecera').length === 2,
      JSON.stringify(lecturas.filter(x => x[0] === 'pedidos_cabecera')));
    ver('T2d costo: las lineas de todos completas', igual(r.lineas, ref(k1.id)) && igual(r.revisadas[0].lineas, ref(kRev.id)) &&
      igual(r.cargadosCasa[0].lineas, ref(kCasa.id)));
    // Con grupo y avisos a la vez: igual una sola lectura
    conCfg({ avisos_pedidos: 'si', unificar_pedidos: 'si' });
    lecturas.length = 0;
    r = det(k1.id, 'vend', { avisos: true, grupo: true });
    ver('T2d grupo y avisos juntos: una sola lectura de lineas, y los dos completos',
      // k2 ya tiene revision: el grupo es solo k1, y su revision viene en revisadas
      lineasLeidas().filter(x => x[1] === 'textFinder').length === 1 && igual(ids(r.pedidos), [k1.id]) &&
      igual(ids(r.otrosPendientes), []) && igual(ids(r.revisadas), [kRev.id]) && igual(ids(r.cargadosCasa), [kCasa.id]) &&
      r.pedidos[0].lineas.length === 2,
      JSON.stringify(lineasLeidas()));
    conCfg({ avisos_pedidos: 'si' });
    // Sin otros pedidos: las mismas lecturas que sin avisos
    lecturas.length = 0; det(kSolo.id); const sinAv = JSON.stringify(lecturas);
    lecturas.length = 0; r = av(kSolo.id); const conAv = JSON.stringify(lecturas);
    ver('T2d sin otros pedidos del cliente: las mismas lecturas que hoy', sinAv === conAv, sinAv + ' / ' + conAv);
    ver('T2d sin otros pedidos: las tres listas vacias', igual(r.otrosPendientes, []) && igual(r.revisadas, []) && igual(r.cargadosCasa, []));
  } catch (e) {
    ver('T2d: la seccion se corto con un error de JavaScript: ' + String((e && e.stack) || e).slice(0, 300), false);
  } finally {
    ctx.getConfig = configT2d;
    delete tokens.cli200; delete tokens.cli999;
  }
  console.log(`Casos de la tanda 2d: ${ok + fallas - antesT2d}`);
}

// ===================== Tanda 5: el cliente ve sus pedidos de las ultimas 72 h =====================
// mis_pedidos_recientes: solo el rol cliente, la cuenta del token, solo lo que cargo el,
// sin estado, sin precios y sin nada de la revision. Un anulado sale como cualquier otro:
// el cliente nunca ve "anulado" ni nada que lo sugiera
{
  const antesT5 = ok + fallas;
  const configT5 = ctx.getConfig;
  const base = configT5();
  const conCfg = extra => { ctx.getConfig = () => ({ ...base, clientes_carrito: '100,200,999', ...extra }); };
  tokens.cli200 = { rol: 'cliente_estandar', cod: '200', usr: '200' };
  try {
    const mis = (t = 'cli', extra = {}) => ctx.accionMisPedidosRecientes({ token: t, ...extra });
    const filaCab = id => hojas.pedidos_cabecera.find(r => r[0] === id);
    const ponerFecha = (id, d) => { filaCab(id)[C('timestamp')] = d; };
    const haceH = h => new Date(Date.now() - h * 3600000);
    const numDe = id => filaCab(id)[C('numero')];
    const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const lineasCli = id => hojas.pedidos_lineas.slice(1).filter(r => String(r[0]).trim() === id)
      .sort((a, b) => Number(a[1]) - Number(b[1])).map(r => ({ sku: String(r[2]).trim(), nombre: String(r[3]), cantidad: Number(r[4]) }));

    reiniciar();
    conCfg({ clientes_mis_pedidos: '100' });
    // Del cliente 100: tres recientes (uno anulado y otro "ANULADO por ..."), uno de 73 h, uno con fecha ilegible
    const a = pedido(3), b = pedido(2), c = pedido(1), viejo = pedido(1), ilegible = pedido(1);
    [a, b, c, viejo, ilegible].forEach(x => guardar(x, 'cli'));
    ponerFecha(a.id, haceH(71)); ponerFecha(b.id, haceH(5)); ponerFecha(c.id, haceH(1));
    ponerFecha(viejo.id, haceH(73)); ponerFecha(ilegible.id, 'escrito a mano');
    filaCab(b.id)[C('estado')] = 'anulado';
    filaCab(c.id)[C('estado')] = '  ANULADO por oficina';
    // La casa: la revision de a (con otras cantidades) y un pedido cargado en la cuenta 100
    const rev = pedido(2, { idOrigen: a.id, revision: 1 });
    rev.lineas.forEach(l => { l.cantidad = 9; });
    ver('T5 (premisa) la revision de a se guarda', guardar(rev).ok);
    const casa = pedido(1); guardar(casa);
    ponerFecha(rev.id, haceH(2)); ponerFecha(casa.id, haceH(3));
    // Otro cliente con carrito
    const otro = pedido(1, { cliente: '200' }); guardar(otro, 'cli200'); ponerFecha(otro.id, haceH(1));

    // ---------- permisos ----------
    ver('T5 sin token: token_invalido', igual(mis('nadie'), { ok: false, error: 'token_invalido' }));
    for (const t of ['vend', 'admin', 'ofi'])
      ver('T5 ' + t + ': rol_sin_permiso (solo el rol cliente)', igual(mis(t), { ok: false, error: 'rol_sin_permiso' }) &&
        igual(mis(t, { soloHabilitado: true }), { ok: false, error: 'rol_sin_permiso' }));
    ver('T5 cliente no habilitado: no_habilitado', igual(mis('cli200'), { ok: false, error: 'no_habilitado' }));
    lecturas.length = 0; hojasPedidas.length = 0;
    ver('T5 soloHabilitado, habilitado: {ok, habilitado:true}', igual(mis('cli', { soloHabilitado: true }), { ok: true, habilitado: true }));
    ver('T5 soloHabilitado, no habilitado: {ok, habilitado:false}', igual(mis('cli200', { soloHabilitado: true }), { ok: true, habilitado: false }));
    ver('T5 soloHabilitado no abre hojas', lecturas.length === 0 && hojasPedidas.length === 0, JSON.stringify([lecturas, hojasPedidas]));
    ver('T5 soloHabilitado solo con true (otro valor trae la lista)', Array.isArray(mis('cli', { soloHabilitado: 'si' }).pedidos));

    // ---------- que entra ----------
    let r = mis();
    ver('T5 ok, con la forma exacta arriba', r.ok === true && igual(Object.keys(r), ['ok', 'habilitado', 'horas', 'pedidos']) &&
      r.habilitado === true && r.horas === 72, JSON.stringify(Object.keys(r)));
    ver('T5 entran los tres de las ultimas 72 h, del mas nuevo al mas viejo (anulados incluidos)',
      igual(r.pedidos.map(x => x.numero), [numDe(c.id), numDe(b.id), numDe(a.id)]), JSON.stringify(r.pedidos.map(x => x.numero)));
    ver('T5 los numeros son los CLI-n del cliente', r.pedidos.every(x => /^CLI-\d+$/.test(x.numero)), JSON.stringify(r.pedidos.map(x => x.numero)));
    ver('T5 el de 73 h no entra; el de fecha ilegible tampoco', !r.pedidos.some(x => x.numero === numDe(viejo.id) || x.numero === numDe(ilegible.id)));
    ver('T5 ni la revision, ni lo que cargo la casa, ni el pedido de otro cliente',
      !r.pedidos.some(x => [rev.id, casa.id, otro.id].map(numDe).includes(x.numero)) && r.pedidos.length === 3);
    ver('T5 cada pedido: numero, fecha y lineas, nada mas', r.pedidos.every(x => igual(Object.keys(x), ['numero', 'fecha', 'lineas'])),
      JSON.stringify(r.pedidos[0]));
    ver('T5 la fecha en ISO, la del pedido', r.pedidos[2].fecha === filaCab(a.id)[C('timestamp')].toISOString(), r.pedidos[2].fecha);
    ver('T5 cada linea: codigo, nombre y cantidad, nada mas (sin precio ni subtotal)',
      r.pedidos.every(x => x.lineas.length && x.lineas.every(l => igual(Object.keys(l), ['sku', 'nombre', 'cantidad']))),
      JSON.stringify(r.pedidos[0].lineas[0]));
    ver('T5 las lineas de a son las que cargo el cliente (no las de la revision), en orden',
      igual(r.pedidos[2].lineas, lineasCli(a.id)) && igual(r.pedidos[2].lineas.map(l => l.cantidad), [1, 2, 3]) &&
      igual(r.pedidos[2].lineas.map(l => l.sku), ['SKU1', 'SKU2', 'SKU3']), JSON.stringify(r.pedidos[2].lineas));
    ver('T5 la cuenta sale del token: con body.cuenta de otro cliente, los propios', igual(mis('cli', { cuenta: '200' }), r));

    // ---------- anulado: nunca llega al cliente ----------
    const texto = JSON.stringify(r);
    ver('T5 la respuesta no dice "anul" en ningun lado', !/anul/i.test(texto), texto.slice(0, 300));
    ver('T5 la respuesta no dice "estado" en ningun lado', !/estado/i.test(texto));
    const deAnulados = r.pedidos.filter(x => x.numero === numDe(b.id) || x.numero === numDe(c.id));
    ver('T5 los anulados salen con la misma forma que los demas', deAnulados.length === 2 &&
      deAnulados.every(x => igual(Object.keys(x), Object.keys(r.pedidos[2])) && igual(Object.keys(x.lineas[0]), ['sku', 'nombre', 'cantidad'])));
    ver('T5 la respuesta no trae ningun dato de la revision ni de la casa', !texto.includes(rev.id) && !texto.includes(casa.id) &&
      !texto.includes(a.id) && !/APP-|precio|total|impres|revis|origen/i.test(texto), texto.slice(0, 300));

    // ---------- la fila clientes_mis_pedidos: el mismo formato que clientes_carrito ----------
    for (const fila of ['100, 200', '100|200', '100 200', '  200 ,  100  ', '200,100,', '100', '', undefined]) {
      conCfg({ clientes_mis_pedidos: fila, clientes_carrito: fila });
      const esperado = ctx.cuentasCarrito().indexOf('100') >= 0;
      ver('T5 fila ' + JSON.stringify(fila) + ': se lee igual que clientes_carrito',
        igual(ctx.cuentasMisPedidos(), ctx.cuentasCarrito()) && mis('cli', { soloHabilitado: true }).habilitado === esperado,
        JSON.stringify([ctx.cuentasMisPedidos(), ctx.cuentasCarrito()]));
    }
    ctx.getConfig = () => ({ ...base, clientes_carrito: '100' });
    ver('T5 sin la fila: nadie habilitado', igual(ctx.cuentasMisPedidos(), []) && igual(mis(), { ok: false, error: 'no_habilitado' }));

    // ---------- sin pedidos, y el tope ----------
    conCfg({ clientes_mis_pedidos: '100,200' });
    ponerFecha(otro.id, haceH(80));
    ver('T5 sin pedidos en las 72 h: lista vacia', igual(mis('cli200'), { ok: true, habilitado: true, horas: 72, pedidos: [] }));
    reiniciar();
    conCfg({ clientes_mis_pedidos: '100' });
    const muchos = Array.from({ length: 52 }, () => pedido(1));
    muchos.forEach((x, k) => { guardar(x, 'cli'); ponerFecha(x.id, haceH(60 - k)); });
    r = mis();
    ver('T5 tope de 50: los mas nuevos', r.pedidos.length === 50 && r.pedidos[0].numero === numDe(muchos[51].id) &&
      r.pedidos[49].numero === numDe(muchos[2].id), r.pedidos.length);
  } catch (e) {
    ver('T5: la seccion se corto con un error de JavaScript: ' + String((e && e.stack) || e).slice(0, 300), false);
  } finally {
    ctx.getConfig = configT5;
    delete tokens.cli200;
  }
  console.log(`Casos de la tanda 5: ${ok + fallas - antesT5}`);
}

// ===================== Tanda 5b: la trampa de la coma en las filas de cuentas =====================
// "7,104" en config: Sheets lo guarda como el numero 7,104 y la fila llega "7.104".
// No se parte por el punto ("7,100" llega "7.1": daria la cuenta 1). Falla cerrado
// y deja un aviso; limpiarCacheConfig informa cuantas cuentas lee cada fila
{
  const antesT5b = ok + fallas;
  const configT5b = ctx.getConfig;
  const base = configT5b();
  const logReal = ctx.console.log, warnReal = ctx.console.warn;
  let avisos = [], logs = [];
  ctx.console.warn = (...a) => { avisos.push(a.join(' ')); };
  ctx.console.log = (...a) => { logs.push(a.join(' ')); };
  const conCfg = extra => { ctx.getConfig = () => ({ ...base, ...extra }); avisos = []; logs = []; };
  const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  try {
    for (const fila of ['7.104', '7.1', ' 7.104 ', '100.5']) {
      for (const clave of ['clientes_mis_pedidos', 'clientes_carrito']) {
        conCfg({ [clave]: fila });
        const r = clave === 'clientes_carrito' ? ctx.cuentasCarrito() : ctx.cuentasMisPedidos();
        ver('T5b ' + clave + ' = ' + JSON.stringify(fila) + ': nadie habilitado (ni 7 ni 104 ni 1)', igual(r, []), JSON.stringify(r));
        ver('T5b ' + clave + ' = ' + JSON.stringify(fila) + ': deja el aviso con la fila y "|"', avisos.length === 1 &&
          avisos[0].includes('config ' + clave + ' = ' + fila.trim()) && avisos[0].includes('parece un número') && avisos[0].includes('7|104'),
          JSON.stringify(avisos));
      }
    }
    for (const [fila, esperado] of [['7|104', ['7', '104']], ['7, 104', ['7', '104']], ['7,104', ['7', '104']], ['7 104', ['7', '104']],
      ['100', ['100']], ['7.104|200', ['7.104', '200']], ['', []]]) {
      conCfg({ clientes_mis_pedidos: fila, clientes_carrito: fila });
      ver('T5b fila ' + JSON.stringify(fila) + ': se lee como siempre, sin aviso', igual(ctx.cuentasMisPedidos(), esperado) &&
        igual(ctx.cuentasCarrito(), esperado) && avisos.length === 0, JSON.stringify([ctx.cuentasMisPedidos(), avisos]));
    }
    // El cliente 100 en una fila convertida: no ve la opcion ni la lista (como pasaba, ahora con aviso)
    conCfg({ clientes_mis_pedidos: '100.104' });
    ver('T5b fila convertida: el cliente no queda habilitado', igual(ctx.accionMisPedidosRecientes({ token: 'cli', soloHabilitado: true }), { ok: true, habilitado: false }));
    // limpiarCacheConfig: cuantas cuentas lee cada fila, sin las cuentas
    conCfg({ clientes_carrito: '100|200|300', clientes_mis_pedidos: '4567' });
    ctx.limpiarCacheConfig();
    const resumen = logs.find(x => x.startsWith('clientes_carrito:')) || '';
    ver('T5b limpiarCacheConfig informa las cantidades', resumen === 'clientes_carrito: 3 cuentas · clientes_mis_pedidos: 1 cuenta', JSON.stringify(logs));
    ver('T5b limpiarCacheConfig no muestra las cuentas', !/100|200|300|4567/.test(logs.join(' ')), JSON.stringify(logs));
    conCfg({ clientes_carrito: '100|200', clientes_mis_pedidos: '7.104' });
    ctx.limpiarCacheConfig();
    ver('T5b limpiarCacheConfig con una fila convertida: 0 cuentas y el aviso', logs.some(x => x === 'clientes_carrito: 2 cuentas · clientes_mis_pedidos: 0 cuentas') &&
      avisos.length === 1 && avisos[0].includes('clientes_mis_pedidos = 7.104'), JSON.stringify([logs, avisos]));
    conCfg({ clientes_carrito: undefined, clientes_mis_pedidos: undefined });
    ctx.limpiarCacheConfig();
    ver('T5b limpiarCacheConfig sin las filas: 0 y 0, sin aviso', logs.some(x => x === 'clientes_carrito: 0 cuentas · clientes_mis_pedidos: 0 cuentas') &&
      avisos.length === 0, JSON.stringify(logs));

    // ---------- clientes_mis_pedidos = "carrito": las mismas cuentas que clientes_carrito ----------
    for (const palabra of ['carrito', 'CARRITO', '  Carrito  ']) {
      conCfg({ clientes_carrito: '100|200', clientes_mis_pedidos: palabra });
      ver('T5b mis pedidos = ' + JSON.stringify(palabra) + ': las cuentas de clientes_carrito', igual(ctx.cuentasMisPedidos(), ['100', '200']) &&
        igual(ctx.accionMisPedidosRecientes({ token: 'cli', soloHabilitado: true }), { ok: true, habilitado: true }), JSON.stringify(ctx.cuentasMisPedidos()));
    }
    conCfg({ clientes_carrito: '200|300', clientes_mis_pedidos: 'carrito' });
    ver('T5b "carrito": un cliente sin carrito tampoco tiene Mis pedidos', igual(ctx.accionMisPedidosRecientes({ token: 'cli', soloHabilitado: true }), { ok: true, habilitado: false }));
    conCfg({ clientes_carrito: '200|300|100', clientes_mis_pedidos: 'carrito' });
    ver('T5b "carrito": al sumar un carrito, tiene Mis pedidos sin tocar la otra fila', igual(ctx.cuentasMisPedidos(), ['200', '300', '100']) &&
      ctx.accionMisPedidosRecientes({ token: 'cli', soloHabilitado: true }).habilitado === true);
    conCfg({ clientes_carrito: undefined, clientes_mis_pedidos: 'carrito' });
    ver('T5b "carrito" sin la fila clientes_carrito: nadie', igual(ctx.cuentasMisPedidos(), []));
    conCfg({ clientes_carrito: '7.104', clientes_mis_pedidos: 'carrito' });
    ver('T5b "carrito" con clientes_carrito convertida en numero: nadie, y el aviso de esa fila', igual(ctx.cuentasMisPedidos(), []) &&
      avisos.length === 1 && avisos[0].includes('config clientes_carrito = 7.104'), JSON.stringify(avisos));
    conCfg({ clientes_carrito: '100|200', clientes_mis_pedidos: '4567|200' });
    ver('T5b una lista propia sigue valiendo (distinta de clientes_carrito)', igual(ctx.cuentasMisPedidos(), ['4567', '200']) &&
      ctx.accionMisPedidosRecientes({ token: 'cli', soloHabilitado: true }).habilitado === false);
    conCfg({ clientes_carrito: '100|200', clientes_mis_pedidos: 'carrito|4567' });
    ver('T5b la palabra dentro de una lista no es especial (se lee como lista)', igual(ctx.cuentasMisPedidos(), ['carrito', '4567']));
    conCfg({ clientes_carrito: '100|200|300', clientes_mis_pedidos: 'carrito' });
    ctx.limpiarCacheConfig();
    ver('T5b limpiarCacheConfig con "carrito": la cantidad real, no la palabra',
      logs.some(x => x === 'clientes_carrito: 3 cuentas · clientes_mis_pedidos: 3 cuentas (las de clientes_carrito)'), JSON.stringify(logs));
  } catch (e) {
    ver('T5b: la seccion se corto con un error de JavaScript: ' + String((e && e.stack) || e).slice(0, 300), false);
  } finally {
    ctx.getConfig = configT5b;
    ctx.console.log = logReal; ctx.console.warn = warnReal;
  }
  console.log(`Casos de la tanda 5b: ${ok + fallas - antesT5b}`);
}

// ===================== Tanda 10: descartar un pedido del cliente (v58) =====================
// descartar_pedido: solo admin y vendedor (de un cliente suyo), solo un pedido que
// cargo el cliente, sin revision vigente y con la columna O en 'recibido' o vacia;
// escribe "Anulado: descartado desde la app por <cod> el dd/mm/aaaa hh:mm" (la
// gramatica de esAnulado) dentro del bloqueo, y el pedido sale de todo. El cliente
// no ve nada. guardar_pedido: una revision con un origen anulado se rechaza
// (origen_descartado) antes de escribir. Y lo mas importante: un pedido normal,
// sin origenes o con origenes no descartados, se guarda EXACTAMENTE igual que sin
// el control nuevo (se comparan respuestas, hojas, contador y lecturas con el
// mismo Codigo.gs sin ese bloque)
{
  const antesT10 = ok + fallas;
  const configT10 = ctx.getConfig;
  const base10 = configT10();
  const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const conCfg = extra => { ctx.getConfig = () => ({ ...base10, ...extra }); };
  try {
    const filaCab = id => hojas.pedidos_cabecera.find(r => r[0] === id);
    const desc = (id, token = 'vend') => ctx.accionDescartarPedido({ token, id });
    const pendIds = (token = 'vend') => ctx.accionPedidosPendientes({ token }).pedidos.map(x => x.id);
    const copia = () => JSON.stringify([hojas.pedidos_cabecera, hojas.pedidos_lineas, hojas.pedidos_observaciones]);
    const estado = id => filaCab(id)[C('estado')];
    const TEXTO = /^Anulado: descartado desde la app por V1 el \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/;

    // ---------- el descarte ----------
    reiniciar();
    conCfg({ clientes_carrito: '100', clientes_mis_pedidos: '100', unificar_pedidos: 'si', avisos_pedidos: 'si' });
    const c1 = pedido(2), c2 = pedido(1), c3 = pedido(3);
    [c1, c2, c3].forEach(x => guardar(x, 'cli'));
    ver('T10 (premisa) los tres pedidos del cliente estan en la bandeja, en "recibido"',
      [c1, c2, c3].every(x => pendIds().includes(x.id) && estado(x.id) === 'recibido'), JSON.stringify(pendIds()));
    const misAntes = ctx.accionMisPedidosRecientes({ token: 'cli' });
    ver('T10 (premisa) el cliente ve sus tres pedidos', misAntes.ok && misAntes.pedidos.length === 3, JSON.stringify(misAntes).slice(0, 200));

    // Permisos: nada se escribe
    let antes = copia();
    ver('T10 sin token: token_invalido', igual(desc(c1.id, 'nadie'), { ok: false, error: 'token_invalido' }));
    ver('T10 la oficina: rol_sin_permiso', igual(desc(c1.id, 'ofi'), { ok: false, error: 'rol_sin_permiso' }));
    ver('T10 el cliente: rol_sin_permiso', igual(desc(c1.id, 'cli'), { ok: false, error: 'rol_sin_permiso' }));
    ver('T10 sin id: sin_ids', igual(desc('', 'vend'), { ok: false, error: 'sin_ids' }));
    ver('T10 un id que no esta: no_encontrado', igual(desc('no-existe', 'vend'), { ok: false, error: 'no_encontrado' }));
    ver('T10 vendedor de otro cliente (V2 con el 100): no_autorizado', igual(desc(c1.id, 'vend2'), { ok: false, error: 'no_autorizado' }));
    ver('T10 ... ninguno escribio nada', copia() === antes);

    // El descarte
    lecturas.length = 0;
    const filasAntes = JSON.parse(copia());
    const nReg = hojas.registro_guardados.length;
    let r = desc(c1.id);
    ver('T10 el vendedor descarta un pedido de su cliente: ok con su numero', igual(r, { ok: true, id: c1.id, numero: 'CLI-1' }), JSON.stringify(r));
    ver('T10 ... la columna O dice "Anulado: descartado desde la app por V1 el dd/mm/aaaa hh:mm"', TEXTO.test(estado(c1.id)), estado(c1.id));
    ver('T10 ... esAnulado lo reconoce', ctx.esAnulado(estado(c1.id)) === true);
    const filasDespues = JSON.parse(copia());
    const iC1 = hojas.pedidos_cabecera.indexOf(filaCab(c1.id));
    filasDespues[0][iC1][C('estado')] = filasAntes[0][iC1][C('estado')];
    ver('T10 ... no cambio ninguna otra celda (cabecera, lineas, observaciones)', igual(filasDespues, filasAntes));
    const rg = hojas.registro_guardados[hojas.registro_guardados.length - 1];
    ver('T10 ... queda en registro_guardados, con la version del servidor', hojas.registro_guardados.length === nReg + 1 &&
      rg[1] === c1.id && rg[2] === 'CLI-1' && rg[7] === 'descartado desde la app por V1' && rg[8] === 'v59-bandeja-vieja', JSON.stringify(rg));
    const iLock = lecturas.findIndex(x => x[0] === '*' && x[1] === 'waitLock');
    const iLee = lecturas.findIndex(x => x[0] === 'pedidos_cabecera' && x[1] === 'getDataRange');
    const iSuelta = lecturas.findIndex(x => x[0] === '*' && x[1] === 'releaseLock');
    ver('T10 ... lee la cabecera dentro del bloqueo (el de guardar_pedido)', iLock >= 0 && iLee > iLock && iSuelta > iLee, JSON.stringify(lecturas));

    // Sale de todo
    ver('T10 sale de la bandeja; los otros siguen', !pendIds().includes(c1.id) && pendIds().includes(c2.id) && pendIds().includes(c3.id));
    const det = ctx.accionPedidoDetalle({ token: 'vend', id: c2.id, grupo: true, avisos: true });
    const idsGrupo = (det.pedidos || []).map(x => x.id);
    const idsOtros = (det.avisos?.otrosPendientes || det.otrosPendientes || []).map(x => x.id);
    ver('T10 sale del grupo', det.ok && idsGrupo.includes(c2.id) && !idsGrupo.includes(c1.id), JSON.stringify(idsGrupo));
    ver('T10 sale de los avisos (otros pendientes)', !idsOtros.includes(c1.id), JSON.stringify(idsOtros));
    ver('T10 pedido_detalle del descartado: descartado', igual(ctx.accionPedidoDetalle({ token: 'vend', id: c1.id }), { ok: false, error: 'descartado' }));
    ver('T10 ... tambien con un anulado a mano', (() => { filaCab(c3.id)[C('estado')] = 'ANULADO por la oficina';
      const x = ctx.accionPedidoDetalle({ token: 'vend', id: c3.id }); filaCab(c3.id)[C('estado')] = 'recibido'; return igual(x, { ok: false, error: 'descartado' }); })());
    const imp = ctx.accionPedidosParaImprimir({ token: 'admin' });
    ver('T10 no esta en la impresion', imp.ok && !JSON.stringify(imp).includes(c1.id), JSON.stringify(imp).slice(0, 200));
    ver('T10 ver_pedido: anulado (como uno anulado a mano)', ctx.accionVerPedido({ token: 'vend', id: c1.id }).error === 'anulado');
    const pc = ctx.accionPedidosDeCliente({ token: 'vend', cuenta: '100', periodo: '3meses' });
    ver('T10 no esta en los pedidos del cliente', pc.ok && !(pc.pedidos || []).some(x => x.id === c1.id), JSON.stringify(pc).slice(0, 200));

    // El cliente no se entera de nada
    const misDespues = ctx.accionMisPedidosRecientes({ token: 'cli' });
    ver('T10 el cliente: Mis pedidos identico antes y despues del descarte', igual(misDespues, misAntes), JSON.stringify(misDespues).slice(0, 300));
    ver('T10 ... y nada dice anulado ni descartado', !/anul|descart/i.test(JSON.stringify(misDespues)));
    ver('T10 ... el cliente tampoco puede pedir la bandeja ni el detalle',
      ctx.accionPedidosPendientes({ token: 'cli' }).ok === false && ctx.accionPedidoDetalle({ token: 'cli', id: c1.id }).ok === false);

    // Reintento
    antes = copia();
    const nReg2 = hojas.registro_guardados.length;
    r = desc(c1.id);
    ver('T10 descartar otra vez (reintento): ok con yaEstaba, sin escribir', igual(r, { ok: true, id: c1.id, numero: 'CLI-1', yaEstaba: true }) &&
      copia() === antes && hojas.registro_guardados.length === nReg2, JSON.stringify(r));
    filaCab(c2.id)[C('estado')] = 'anulado';
    ver('T10 uno anulado a mano: tambien yaEstaba, y no se pisa lo escrito', desc(c2.id).yaEstaba === true && estado(c2.id) === 'anulado');
    filaCab(c2.id)[C('estado')] = 'recibido';

    // Columna O con otro texto: no se pisa
    for (const v of ['falta_cuenta', 'en preparacion', 'Revisar con Juan']) {
      filaCab(c2.id)[C('estado')] = v;
      antes = copia();
      r = desc(c2.id);
      ver(`T10 O con "${v}": estado_ocupado, sin escribir`, igual(r, { ok: false, error: 'estado_ocupado', numero: 'CLI-2' }) && copia() === antes, JSON.stringify(r));
    }
    filaCab(c2.id)[C('estado')] = '';
    ver('T10 O vacia: se descarta', desc(c2.id).ok === true && TEXTO.test(estado(c2.id)), estado(c2.id));

    // Un pedido que cargo un vendedor: no es del cliente
    const casa = pedido(1); guardar(casa, 'vend');
    antes = copia();
    ver('T10 un pedido cargado por el vendedor: no_es_del_cliente, sin escribir',
      igual(desc(casa.id), { ok: false, error: 'no_es_del_cliente', numero: 'APP-1' }) && copia() === antes, JSON.stringify(desc(casa.id)));

    // Ya revisado: se rechaza y dice en que revision quedo
    const rev3 = pedido(2, { idOrigen: c3.id, revision: 1 });
    ver('T10 (premisa) se revisa c3', guardar(rev3).ok);
    antes = copia();
    r = desc(c3.id);
    ver('T10 ya revisado: ya_revisado con el numero de la revision, sin escribir',
      igual(r, { ok: false, error: 'ya_revisado', numero: 'CLI-3', revision: 'APP-2' }) && copia() === antes, JSON.stringify(r));
    filaCab(rev3.id)[C('estado')] = 'anulado';
    ver('T10 con la revision anulada (vuelve a la bandeja): se puede descartar', pendIds().includes(c3.id) && desc(c3.id).ok === true &&
      !pendIds().includes(c3.id));

    // Admin, y el pedido de la cuenta de prueba
    const c4 = pedido(1), c5 = pedido(1); [c4, c5].forEach(x => guardar(x, 'cli'));
    filaCab(c5.id)[C('cliente')] = '999'; filaCab(c5.id)[C('usuario')] = '999';
    antes = copia();
    ver('T10 el pedido de la cuenta de prueba: el vendedor no (no_autorizado)', igual(desc(c5.id), { ok: false, error: 'no_autorizado' }) && copia() === antes);
    ver('T10 ... un admin si', desc(c5.id, 'admin').ok === true && /^Anulado: descartado desde la app por ADM el /.test(estado(c5.id)), estado(c5.id));
    ver('T10 un admin descarta un pedido de cualquier cliente', desc(c4.id, 'admin').ok === true);

    // Verificacion: la escritura no queda (fantasma dos veces)
    const c6 = pedido(1); guardar(c6, 'cli');
    falla('pedidos_cabecera', 'setValue', { fantasma: true, veces: 2 });
    r = desc(c6.id);
    ver('T10 la escritura no queda (dos veces): verificacion_fallida, y queda registrado',
      igual(r, { ok: false, error: 'verificacion_fallida', numero: r.numero }) && estado(c6.id) === 'recibido' &&
      hojas.registro_guardados[hojas.registro_guardados.length - 1][7] === 'error: descarte no verificado', JSON.stringify(r));
    falla('pedidos_cabecera', 'setValue', { fantasma: true, veces: 1 });
    ver('T10 una vez fantasma: la segunda pasada la escribe', desc(c6.id).ok === true && TEXTO.test(estado(c6.id)));

    // La respuesta de la bandeja: descartar solo para admin y vendedor
    ver('T10 bandeja: descartar true para vendedor y admin',
      ctx.accionPedidosPendientes({ token: 'vend' }).descartar === true && ctx.accionPedidosPendientes({ token: 'admin' }).descartar === true);
    ver('T10 bandeja: descartar false para la oficina', ctx.accionPedidosPendientes({ token: 'ofi' }).descartar === false);

    // ---------- guardar_pedido: origen descartado ----------
    reiniciar();
    conCfg({ clientes_carrito: '100' });
    const d1 = pedido(2), d2 = pedido(1), d3 = pedido(1);
    [d1, d2, d3].forEach(x => guardar(x, 'cli'));
    ver('T10 (premisa) se descarta d1', desc(d1.id).ok === true);
    const nCab = hojas.pedidos_cabecera.length, nLin = hojas.pedidos_lineas.length, nObs = hojas.pedidos_observaciones.length;
    antes = copia();
    const nReg3 = hojas.registro_guardados.length;
    const revD1 = pedido(2, { idOrigen: d1.id, revision: 1, observaciones: [{ clave: '113', items: [{ sku: 'SKU1', cantidad: 1 }] }] });
    r = guardar(revD1);
    ver('T10 guardar una revision de un pedido descartado: origen_descartado con su numero',
      igual(r, { ok: false, error: 'origen_descartado', numero: 'CLI-1', id: revD1.id }), JSON.stringify(r));
    ver('T10 ... no escribio nada (ni cabecera, ni lineas, ni observaciones)', copia() === antes &&
      hojas.pedidos_cabecera.length === nCab && hojas.pedidos_lineas.length === nLin && hojas.pedidos_observaciones.length === nObs);
    const rg3 = hojas.registro_guardados[hojas.registro_guardados.length - 1];
    ver('T10 ... queda en registro_guardados', hojas.registro_guardados.length === nReg3 + 1 && rg3[7] === 'origen_descartado CLI-1', JSON.stringify(rg3));
    ver('T10 ... el contador no avanzo', props.ultimo_numero_pedido === undefined || !hojas.pedidos_cabecera.some(x => x[0] === revD1.id));
    const revGrupo = pedido(2, { idOrigen: d2.id + ',' + d1.id, revision: 1 });
    r = guardar(revGrupo);
    ver('T10 una revision de varios con uno descartado: origen_descartado con el descartado', r.ok === false &&
      r.error === 'origen_descartado' && r.numero === 'CLI-1' && !hojas.pedidos_cabecera.some(x => x[0] === revGrupo.id), JSON.stringify(r));
    filaCab(d3.id)[C('estado')] = '  anulado a mano';
    r = guardar(pedido(1, { idOrigen: d3.id, revision: 1 }));
    ver('T10 un origen anulado a mano (otra forma de la gramatica): origen_descartado', r.error === 'origen_descartado' && r.numero === 'CLI-3', JSON.stringify(r));
    // Revisado y despues anulado a mano: responde como siempre (origen_ya_revisado va antes)
    filaCab(d3.id)[C('estado')] = 'recibido';
    const revD3 = pedido(1, { idOrigen: d3.id, revision: 1 });
    ver('T10 (premisa) se revisa d3', guardar(revD3).ok);
    filaCab(d3.id)[C('estado')] = 'anulado';
    r = guardar(pedido(1, { idOrigen: d3.id, revision: 1 }));
    ver('T10 un origen ya revisado y anulado a mano: origen_ya_revisado, como hoy', r.error === 'origen_ya_revisado', JSON.stringify(r));
    // El reintento de una revision ya guardada cuyo origen se anulo despues a mano: duplicado, como hoy
    r = guardar(revD3);
    ver('T10 el reintento de una revision ya guardada: duplicado, como hoy', r.ok === true && r.duplicado === true, JSON.stringify(r));

    // ---------- recuperar desde la planilla: "recibido" en la columna O ----------
    // El procedimiento del usuario si alguien descarta el pedido equivocado: escribir
    // "recibido" a mano en la columna O. Tiene que bastar esa celda: el pedido vuelve
    // a la bandeja entero (lineas, numero, todo igual que antes del descarte). Lo
    // unico que queda del descarte es su fila en registro_guardados (solo registro)
    reiniciar();
    conCfg({ clientes_carrito: '100', clientes_mis_pedidos: '100', unificar_pedidos: 'si', avisos_pedidos: 'si' });
    const q1 = pedido(3), q2 = pedido(2), q3 = pedido(1);
    [q1, q2, q3].forEach(x => guardar(x, 'cli'));
    const fotoR = () => JSON.stringify({ cab: hojas.pedidos_cabecera, lin: hojas.pedidos_lineas, obs: hojas.pedidos_observaciones,
      altas: hojas.altas_clientes });
    const vistas = () => ({
      bandeja: ctx.accionPedidosPendientes({ token: 'vend' }),
      detalle: ctx.accionPedidoDetalle({ token: 'vend', id: q1.id, grupo: true, avisos: true }),
      detalleOtro: ctx.accionPedidoDetalle({ token: 'vend', id: q2.id, grupo: true, avisos: true }),
      ver: ctx.accionVerPedido({ token: 'vend', id: q1.id }),
      delCliente: ctx.accionPedidosDeCliente({ token: 'vend', cuenta: '100', periodo: '3meses' }),
      imprimir: ctx.accionPedidosParaImprimir({ token: 'admin' }),
      misPedidosCliente: ctx.accionMisPedidosRecientes({ token: 'cli' })
    });
    const hojasAntesR = fotoR(), vistasAntesR = vistas();
    const nRegR = hojas.registro_guardados.length;
    ver('T10 recuperar (premisa) q1 en la bandeja, con su numero y sus 3 lineas',
      vistasAntesR.bandeja.pedidos.some(x => x.id === q1.id && x.numero === 'CLI-1' && x.lineas === 3) && vistasAntesR.detalle.ok);
    ver('T10 recuperar (premisa) se descarta desde la app y sale de la bandeja', desc(q1.id).ok === true &&
      TEXTO.test(estado(q1.id)) && !pendIds().includes(q1.id));
    // La recuperacion: SOLO la celda de la columna O, a mano
    filaCab(q1.id)[C('estado')] = 'recibido';
    ver('T10 recuperar: con "recibido" en O, las hojas quedan identicas a antes del descarte (cabecera, lineas, observaciones, altas)',
      fotoR() === hojasAntesR);
    const vistasDespuesR = vistas();
    for (const k of Object.keys(vistasAntesR)) {
      ver(`T10 recuperar: ${k} identico a antes del descarte`, igual(vistasDespuesR[k], vistasAntesR[k]),
        JSON.stringify(vistasDespuesR[k]).slice(0, 200) + ' | ' + JSON.stringify(vistasAntesR[k]).slice(0, 200));
    }
    ver('T10 recuperar: vuelve a la bandeja con el mismo numero, articulos y total',
      vistasDespuesR.bandeja.pedidos.some(x => x.id === q1.id && x.numero === 'CLI-1' && x.lineas === 3 && x.total === 1200));
    ver('T10 recuperar: lo unico que queda del descarte es su fila en registro_guardados',
      hojas.registro_guardados.length === nRegR + 1 && hojas.registro_guardados[nRegR][7] === 'descartado desde la app por V1');
    // Y sigue andando como cualquier pedido pendiente
    const revQ1 = pedido(3, { idOrigen: q1.id, revision: 1 });
    r = guardar(revQ1);
    ver('T10 recuperar: despues se puede revisar (la revision se guarda con su origen)', r.ok === true &&
      filaCab(revQ1.id)[C('id_pedido_origen')] === q1.id && !pendIds().includes(q1.id), JSON.stringify(r));
    ver('T10 recuperar: otro se puede descartar, recuperar y descartar de nuevo', desc(q2.id).ok === true &&
      (filaCab(q2.id)[C('estado')] = 'recibido') && pendIds().includes(q2.id) && desc(q2.id).ok === true && !pendIds().includes(q2.id));
    // La revision que se rechazo mientras estaba descartado: al recuperarlo, el reintento se guarda
    ver('T10 recuperar (premisa) se descarta q3', desc(q3.id).ok === true);
    const revQ3 = pedido(1, { idOrigen: q3.id, revision: 1 });
    ver('T10 recuperar (premisa) su revision se rechaza mientras esta descartado', guardar(revQ3).error === 'origen_descartado');
    filaCab(q3.id)[C('estado')] = 'recibido';
    r = guardar(revQ3);
    ver('T10 recuperar: recuperado, el reintento de esa misma revision se guarda (Reintentar del carrito)', r.ok === true && !r.duplicado,
      JSON.stringify(r));

    // ---------- guardar_pedido sin el control nuevo: exactamente igual ----------
    // El mismo Codigo.gs sin el bloque de la tanda 10 en guardar_pedido, en otro
    // contexto con los mismos simuladores. Cada escenario corre en los dos desde
    // cero y se compara todo: respuestas, hojas, contador y lecturas
    const fuente = fs.readFileSync(archivo, 'utf8').replace(/\r\n/g, '\n');
    const ini = fuente.indexOf('    // Tanda 10: un pedido del cliente descartado (columna O anulada');
    const finRet = fuente.indexOf("error: 'origen_descartado'", ini);
    const fin = finRet > 0 ? fuente.indexOf('\n    }\n', finRet) + '\n    }\n'.length : -1;
    ver('T10 (premisa) se encontro el bloque nuevo de guardar_pedido', ini > 0 && finRet > ini && fin > finRet);
    const sinBloque = fuente.slice(0, ini) + fuente.slice(fin);
    ver('T10 (premisa) sin el bloque no queda origen_descartado en guardar_pedido', !sinBloque.slice(sinBloque.indexOf('function accionGuardarPedido'),
      sinBloque.indexOf('function', sinBloque.indexOf('function accionGuardarPedido') + 30)).includes('origen_descartado'));
    const ctxSin = vm.createContext({ console: ctx.console, Logger: ctx.Logger, SpreadsheetApp: ctx.SpreadsheetApp,
      LockService: ctx.LockService, PropertiesService: ctx.PropertiesService, Utilities: ctx.Utilities,
      CacheService: ctx.CacheService, ContentService: ctx.ContentService });
    vm.runInContext(sinBloque, ctxSin);
    for (const k of ['verificarToken', 'getFinanzasCliente', 'getConfig', 'buscarUsuario', 'getObservaciones']) ctxSin[k] = ctx[k];
    // Las fechas y la duracion cambian de una corrida a otra: se comparan como tales
    const esFechaV = v => Object.prototype.toString.call(v) === '[object Date]';
    const normal = x => JSON.stringify(x, function (k, v) { return esFechaV(this[k]) ? 'FECHA' : v; })
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, 'FECHA');
    const foto = () => normal({ cab: hojas.pedidos_cabecera, lin: hojas.pedidos_lineas, obs: hojas.pedidos_observaciones,
      altas: hojas.altas_clientes, reg: hojas.registro_guardados.map(f => f.slice(0, 8).concat([f[8]])), props, lecturas, registro });
    const clon = o => JSON.parse(JSON.stringify(o));
    const enCon = (c, ped, token = 'vend') => c.accionGuardarPedido({ token, pedido: clon(ped) });
    const anularAMano = id => () => { filaCab(id)[C('estado')] = 'Anulado: a mano'; return 'a mano'; };
    // Cada escenario: pasos (c => respuesta). Los pedidos se arman una vez: los mismos ids en las dos corridas
    const P = (n, extra) => pedido(n, extra);
    const e1 = [P(3), P(2, { descuentoTotal: 7, descuentoExtra: 5, totalNeto: 700 })];
    const e2 = P(2, { observaciones: [{ clave: '113', items: [{ sku: 'A1', cantidad: 2 }] }, { clave: 'PAGA', items: [] }], obsLibre: 'ver' });
    const e3c = [P(1), P(2), P(1), P(2)];
    const e3x = P(1);   // otro pedido del cliente, anulado a mano: no es origen de nadie
    const e3r = P(2, { idOrigen: e3c[0].id, revision: 1 });
    const e3g = P(3, { idOrigen: e3c[1].id + ', ' + e3c[2].id, revision: 1 });
    const e3n = P(1);
    const e3y = P(1, { idOrigen: e3c[0].id, revision: 1 });   // origen ya revisado
    const e4i = P(2); e4i.lineas[1].cantidad = 0;               // cantidad_invalida
    const e5 = P(4);                                             // con fallas de Google en el camino
    const escenarios = [
      ['pedido del vendedor, sin origenes, y su reintento', [c => enCon(c, e1[0]), c => enCon(c, e1[1]), c => enCon(c, e1[0])]],
      ['pedido con observaciones', [c => enCon(c, e2)]],
      ['pedidos del cliente, revisiones de uno y de dos (con un anulado ajeno en la hoja), uno sin origen y un origen ya revisado',
        [...e3c.map(x => c => enCon(c, x, 'cli')), c => enCon(c, e3x, 'cli'), anularAMano(e3x.id),
          c => enCon(c, e3r), c => enCon(c, e3g), c => enCon(c, e3n), c => enCon(c, e3y), c => enCon(c, e3r)]],
      ['cantidad invalida', [c => enCon(c, e4i)]],
      ['fallas transitorias y fantasma de Google', [() => { falla('pedidos_lineas', 'setValues'); falla('pedidos_cabecera', 'appendRow', { fantasma: true }); return 'fallas'; },
        c => enCon(c, e5), c => enCon(c, e5)]],
    ];
    for (const [nombre, pasos] of escenarios) {
      const fotos = [];
      for (const c of [ctx, ctxSin]) {
        reiniciar();
        conCfg({ clientes_carrito: '100' });
        ctxSin.getConfig = ctx.getConfig;
        const resp = pasos.map(f => f(c));
        fotos.push({ resp: normal(resp), hojas: foto() });
      }
      ver(`T10 igual que sin el control nuevo: ${nombre} (respuestas)`, fotos[0].resp === fotos[1].resp, fotos[0].resp + ' | ' + fotos[1].resp);
      ver(`T10 igual que sin el control nuevo: ${nombre} (hojas, contador, lecturas y escrituras)`, fotos[0].hojas === fotos[1].hojas,
        fotos[0].hojas.length + ' vs ' + fotos[1].hojas.length);
      // Lo que tiene que haber pasado: las revisiones con P escrita, el origen ya revisado rechazado
      if (nombre.startsWith('pedidos del cliente')) {
        const rr = JSON.parse(fotos[0].resp);
        ver('T10 (premisa) las revisiones se guardaron con su origen y el ya revisado se rechazo',
          rr.filter(x => x.error === 'origen_ya_revisado').length === 1 && rr[rr.length - 1].duplicado === true &&
          fotos[0].hojas.includes(e3c[1].id + ',' + e3c[2].id), fotos[0].resp);
      }
      if (nombre.startsWith('cantidad')) ver('T10 (premisa) cantidad invalida rechazada', JSON.parse(fotos[0].resp)[0].error === 'cantidad_invalida');
      ver(`T10 (premisa) ${nombre}: todo se guardo como corresponde`, JSON.parse(fotos[0].resp).every(x => x === 'a mano' || x === 'fallas' ||
        x.ok === true || x.error === 'origen_ya_revisado' || x.error === 'cantidad_invalida'), fotos[0].resp);
    }
  } catch (e) {
    ver('T10: la seccion se corto con un error de JavaScript: ' + String((e && e.stack) || e).slice(0, 400), false);
  } finally {
    ctx.getConfig = configT10;
  }
  console.log(`Casos de la tanda 10: ${ok + fallas - antesT10}`);
}

// ===================== Tanda 16: pedido_detalle de un pedido ya revisado (v59) =====================
// Una bandeja vieja (o tocada mientras se actualizaba) abria un pedido que otro ya
// habia revisado, y el carrito quedaba atado a el. pedido_detalle lo rechaza
// (ya_revisado, con el numero del pedido y el de la revision), como ya rechazaba un
// descartado, que sigue ganando. Una revision anulada no cuenta. Todo lo demas
// responde EXACTAMENTE igual que sin el control nuevo (mismo Codigo.gs sin el bloque)
{
  const antesT16 = ok + fallas;
  const configT16 = ctx.getConfig;
  const base16 = configT16();
  const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const conCfg = extra => { ctx.getConfig = () => ({ ...base16, ...extra }); };
  try {
    const filaCab = id => hojas.pedidos_cabecera.find(r => r[0] === id);
    const det = (id, token = 'vend', extra = {}) => ctx.accionPedidoDetalle({ token, id, ...extra });
    const pendIds = (token = 'vend') => ctx.accionPedidosPendientes({ token }).pedidos.map(x => x.id);
    const copia = () => JSON.stringify([hojas.pedidos_cabecera, hojas.pedidos_lineas, hojas.pedidos_observaciones, hojas.registro_guardados]);

    reiniciar();
    conCfg({ clientes_carrito: '100', unificar_pedidos: 'si', avisos_pedidos: 'si' });
    const c1 = pedido(2), c2 = pedido(1), c3 = pedido(3), c4 = pedido(1);
    [c1, c2, c3, c4].forEach(x => guardar(x, 'cli'));
    ver('T16 (premisa) los cuatro en la bandeja', [c1, c2, c3, c4].every(x => pendIds().includes(x.id)));
    ver('T16 (premisa) sin revision, pedido_detalle abre', det(c1.id).ok === true);

    // Revisado por otro: se rechaza con los dos numeros, sin escribir ni leer de mas
    const rev1 = pedido(2, { idOrigen: c1.id, revision: 1 });
    ver('T16 (premisa) otro revisa c1', guardar(rev1).ok === true);
    let antes = copia();
    lecturas.length = 0;
    let r = det(c1.id);
    ver('T16 ya revisado: ya_revisado con el numero del pedido y el de la revision',
      igual(r, { ok: false, error: 'ya_revisado', numero: 'CLI-1', revision: 'APP-1' }), JSON.stringify(r));
    ver('T16 ... no escribe nada', copia() === antes);
    ver('T16 ... rechaza antes de leer las lineas (ninguna lectura de mas)', lecturas.some(x => x[0] === 'pedidos_cabecera') &&
      !lecturas.some(x => x[0] === 'pedidos_lineas' || x[0] === 'pedidos_observaciones'), JSON.stringify(lecturas));
    ver('T16 ... tambien con grupo y avisos (lo que manda la app)', igual(det(c1.id, 'vend', { grupo: true, avisos: true }),
      { ok: false, error: 'ya_revisado', numero: 'CLI-1', revision: 'APP-1' }));
    ver('T16 ... tambien para un admin', det(c1.id, 'admin').error === 'ya_revisado');

    // Revisado junto con otro (P con una lista)
    const rev23 = pedido(3, { idOrigen: c2.id + ', ' + c3.id, revision: 1 });
    ver('T16 (premisa) otro revisa c2 y c3 juntos', guardar(rev23).ok === true);
    ver('T16 revisado en una lista: cada uno de los dos se rechaza con esa revision',
      igual(det(c2.id), { ok: false, error: 'ya_revisado', numero: 'CLI-2', revision: 'APP-2' }) &&
      igual(det(c3.id), { ok: false, error: 'ya_revisado', numero: 'CLI-3', revision: 'APP-2' }), JSON.stringify([det(c2.id), det(c3.id)]));

    // El grupo de uno pendiente no cambia: los revisados no entran
    const g = det(c4.id, 'vend', { grupo: true, avisos: true });
    ver('T16 abrir uno pendiente: abre, y el grupo no trae a los revisados', g.ok === true &&
      !(g.pedidos || []).some(x => [c1.id, c2.id, c3.id].includes(x.id)), JSON.stringify(g).slice(0, 300));

    // La revision anulada no cuenta: vuelve a la bandeja y se puede abrir
    filaCab(rev1.id)[C('estado')] = 'Anulado: a mano';
    ver('T16 con la revision anulada: vuelve a la bandeja y pedido_detalle abre', pendIds().includes(c1.id) && det(c1.id).ok === true);
    filaCab(rev1.id)[C('estado')] = 'recibido';

    // Descartado sigue ganando (un original revisado y anulado a mano)
    filaCab(c1.id)[C('estado')] = 'Anulado: a mano';
    ver('T16 revisado y despues anulado a mano: descartado, como antes', igual(det(c1.id), { ok: false, error: 'descartado' }));
    filaCab(c1.id)[C('estado')] = 'recibido';

    // Lo que ya rechazaba se rechaza igual, antes del control nuevo
    ver('T16 sin token: token_invalido', igual(det(c1.id, 'nadie'), { ok: false, error: 'token_invalido' }));
    ver('T16 el cliente: no_autorizado', igual(det(c1.id, 'cli'), { ok: false, error: 'no_autorizado' }));
    ver('T16 vendedor de otro cliente: no_autorizado (no le dice que esta revisado)', igual(det(c1.id, 'vend2'), { ok: false, error: 'no_autorizado' }));
    ver('T16 un id que no esta: no_encontrado', igual(det('no-existe'), { ok: false, error: 'no_encontrado' }));

    // ---------- sin el control nuevo: exactamente igual en todo lo demas ----------
    const fuente = fs.readFileSync(archivo, 'utf8').replace(/\r\n/g, '\n');
    const ini = fuente.indexOf('  // Tanda 16 (v59): un pedido que ya tiene una revision vigente');
    const fin = ini > 0 ? fuente.indexOf('\n  }\n', fuente.indexOf("error: 'ya_revisado'", ini)) + '\n  }\n'.length : -1;
    ver('T16 (premisa) se encontro el bloque nuevo de pedido_detalle', ini > 0 && fin > ini);
    const sinBloque = fuente.slice(0, ini) + fuente.slice(fin);
    const fnSin = sinBloque.slice(sinBloque.indexOf('function accionPedidoDetalle'), sinBloque.indexOf('\nfunction ', sinBloque.indexOf('function accionPedidoDetalle') + 10));
    ver('T16 (premisa) sin el bloque, pedido_detalle no tiene ya_revisado', fnSin.length > 100 && !fnSin.includes('ya_revisado'));
    const ctxSin = vm.createContext({ console: ctx.console, Logger: ctx.Logger, SpreadsheetApp: ctx.SpreadsheetApp,
      LockService: ctx.LockService, PropertiesService: ctx.PropertiesService, Utilities: ctx.Utilities,
      CacheService: ctx.CacheService, ContentService: ctx.ContentService });
    vm.runInContext(sinBloque, ctxSin);
    for (const k of ['verificarToken', 'getFinanzasCliente', 'getConfig', 'buscarUsuario', 'getObservaciones']) ctxSin[k] = ctx[k];
    ctxSin.getConfig = ctx.getConfig;
    const casos = [
      ['pendiente suelto', c4.id, 'vend', {}],
      ['pendiente con grupo y avisos', c4.id, 'vend', { grupo: true, avisos: true }],
      ['pendiente, admin', c4.id, 'admin', { grupo: true, avisos: true }],
      ['descartado', null, 'vend', {}],
      ['sin token', c4.id, 'nadie', {}],
      ['el cliente', c4.id, 'cli', {}],
      ['otro vendedor', c4.id, 'vend2', {}],
      ['no encontrado', 'no-existe', 'vend', {}],
    ];
    const cDesc = pedido(1); guardar(cDesc, 'cli'); filaCab(cDesc.id)[C('estado')] = 'Anulado: a mano';
    for (const [nombre, id, token, extra] of casos) {
      const fotos = [ctx, ctxSin].map(c => {
        lecturas.length = 0;
        const resp = c.accionPedidoDetalle({ token, id: id || cDesc.id, ...extra });
        // Las fechas de la hoja son del contexto principal: en el otro, instanceof
        // Date no las reconoce y salen como texto (como en la comparacion de la T10)
        return JSON.stringify({ resp, lecturas }).replace(/"fecha":"[^"]*"/g, '"fecha":"FECHA"');
      });
      let d = 0; while (d < fotos[0].length && fotos[0][d] === fotos[1][d]) d++;
      ver(`T16 igual que sin el control nuevo: ${nombre} (respuesta y lecturas)`, fotos[0] === fotos[1],
        'difiere en ' + d + ': ' + fotos[0].slice(Math.max(0, d - 80), d + 80) + ' | ' + fotos[1].slice(Math.max(0, d - 80), d + 80));
    }
    // Y la diferencia es exactamente la esperada: sin el control, el revisado se entregaba
    ver('T16 (premisa) sin el control, el revisado se entregaba (el hueco)', ctxSin.accionPedidoDetalle({ token: 'vend', id: c1.id }).ok === true);
  } catch (e) {
    ver('T16: la seccion se corto con un error de JavaScript: ' + String((e && e.stack) || e).slice(0, 400), false);
  } finally {
    ctx.getConfig = configT16;
  }
  console.log(`Casos de la tanda 16: ${ok + fallas - antesT16}`);
}

console.log(`\n${ok}/${ok + fallas} pruebas bien`);
process.exit(fallas ? 1 : 0);
