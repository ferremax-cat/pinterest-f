// SERVIDOR SIMULADO para la prueba de punta a punta (prueba_carrito_cliente.mjs):
// apps-script/Codigo.gs real, cargado en un contexto aparte, con las hojas en
// memoria. Repite el simulador de prueba_servidor.cjs (que no se reestructura:
// sus 505 casos son la red de todo el servidor), pero con el estado adentro de
// un objeto y con lo que hace falta para el login real (firma del token y
// base64). Los encabezados de las hojas son los mismos (hojas_encabezados.cjs);
// el comportamiento de la hoja y de Utilities lo controla la prueba de contrato
// de prueba_servidor.cjs, que corre la misma secuencia en los dos simuladores.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ENC_CAB, ENC_ALTAS, ENC_LIN, ENC_OBS, ENC_REG } = require('./hojas_encabezados.cjs');

const CODIGO = path.join(__dirname, '..', '..', 'apps-script', 'Codigo.gs');

/**
 * Un servidor nuevo, con sus hojas. opc.codigo: otro archivo del servidor.
 * Devuelve { ctx, estado, reiniciar, hoja, post, get }:
 * - estado.hojas: nombre -> filas (la fila 1 son los encabezados);
 * - estado.registro: [hoja, operacion] de cada escritura;
 * - post(body) y get(parametros): doPost y doGet, con la respuesta ya leida.
 */
function crearServidor(opc = {}) {
  const estado = { hojas: {}, registro: [], props: {}, cache: { activa: false, datos: {} } };

  function reiniciar(extra = {}) {
    estado.hojas = {
      pedidos_cabecera: [ENC_CAB.slice()],
      pedidos_lineas: [ENC_LIN.slice()],
      pedidos_observaciones: [ENC_OBS.slice()],
      registro_guardados: [ENC_REG.slice()],
      altas_clientes: [ENC_ALTAS.slice()],
      ...extra
    };
    estado.registro = [];
    estado.props = {};
    estado.cache = { activa: false, datos: {} };
  }

  function hoja(nombre) {
    const filas = () => estado.hojas[nombre];
    const ancho = () => Math.max(...filas().map(r => r.length));
    const escribirCelda = (r, c, v) => {
      while (filas().length < r) filas().push([]);
      const fila = filas()[r - 1];
      while (fila.length < c - 1) fila.push('');
      fila[c - 1] = v;
    };
    const anotar = op => estado.registro.push([nombre, op]);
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
        getValues: () => Array.from({ length: filasDe() }, (_, i) => Array.from({ length: nc }, (_, j) => {
          const v = filas()[r - 1 + i]?.[c - 1 + j]; return v === undefined ? '' : v;
        })),
        getValue: () => { const v = filas()[r - 1]?.[c - 1]; return v === undefined ? '' : v; },
        setValues: vals => { vals.forEach((fila, i) => fila.forEach((v, j) => escribirCelda(r + i, c + j, v))); anotar('setValues'); },
        setValue: v => { escribirCelda(r, c, v); anotar('setValue'); },
        createTextFinder: txt => {
          // useRegularExpression(true): txt es una expresion regular (la que
          // arma filasDeIds de Codigo.gs ya trae ^ y $)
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
          const tf = { matchEntireCell: () => tf, matchCase: () => tf,
            useRegularExpression: b => { regex = b !== false; return tf; },
            findAll: () => buscar(), findNext: () => buscar()[0] || null };
          return tf;
        }
      };
    };
    return {
      getLastRow: () => filas().length,
      getLastColumn: () => ancho(),
      getMaxRows: () => filas().length,
      getMaxColumns: () => ancho(),
      getRange: (...a) => rango(...a),
      getDataRange: () => rango(1, 1, filas().length, ancho()),
      appendRow: fila => { filas().push(fila.slice()); anotar('appendRow'); }
    };
  }

  // Bytes como los de Apps Script (de -128 a 127) y vuelta
  const aBytes = buf => Array.from(buf).map(b => (b > 127 ? b - 256 : b));
  const aBuffer = x => (typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(x.map(b => b & 255)));

  const ctx = {
    console: { log() {}, warn() {}, info() {}, error: console.error },
    Logger: { log() {} },
    SpreadsheetApp: {
      openById: () => ({ getSheets: () => Object.keys(estado.hojas).map(hoja),
        getSheetByName: n => (estado.hojas[n] ? hoja(n) : null) }),
      flush: () => {}
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => (k in estado.props ? estado.props[k] : null),
      setProperty: (k, v) => { estado.props[k] = String(v); }
    }) },
    Utilities: {
      sleep() {},
      getUuid: () => crypto.randomUUID(),
      // Igual que en prueba_servidor.cjs (la prueba de contrato lo controla)
      formatDate: (d, zona, formato) => {
        if (formato === 'yyyy-MM-dd') return new Intl.DateTimeFormat('en-CA', { timeZone: zona }).format(d);
        if (formato === 'yyyy-MM') return new Intl.DateTimeFormat('en-CA', { timeZone: zona }).format(d).slice(0, 7);
        if (formato === 'u') return String(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
          .indexOf(new Intl.DateTimeFormat('en-US', { timeZone: zona, weekday: 'short' }).format(d)) + 1);
        if (formato === 'd') return String(Number(new Intl.DateTimeFormat('en-US', { timeZone: zona, day: 'numeric' }).format(d)));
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
      },
      // Lo del token (crearToken, firmar, verificarToken), como en Apps Script
      computeHmacSha256Signature: (valor, clave) => aBytes(crypto.createHmac('sha256', aBuffer(clave)).update(aBuffer(valor)).digest()),
      base64EncodeWebSafe: x => aBuffer(x).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      base64DecodeWebSafe: s => aBytes(Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
      base64Decode: s => aBytes(Buffer.from(String(s), 'base64')),
      newBlob: bytes => ({ getDataAsString: () => aBuffer(bytes).toString('utf8'), getBytes: () => aBytes(aBuffer(bytes)) })
    },
    CacheService: { getScriptCache: () => ({
      get: k => (estado.cache.activa && k in estado.cache.datos ? estado.cache.datos[k] : null),
      getAll: ks => { const r = {}; if (estado.cache.activa) ks.forEach(k => { if (k in estado.cache.datos) r[k] = estado.cache.datos[k]; }); return r; },
      put: (k, v) => { if (estado.cache.activa) estado.cache.datos[k] = v; },
      putAll: o => { if (estado.cache.activa) Object.assign(estado.cache.datos, o); },
      remove: k => { delete estado.cache.datos[k]; },
      removeAll: ks => { ks.forEach(k => { delete estado.cache.datos[k]; }); } }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ setMimeType: () => ({ texto: t }) }) }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(opc.codigo || CODIGO, 'utf8'), ctx);
  reiniciar();

  return {
    ctx, estado, reiniciar, hoja,
    post: body => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).texto),
    get: parametros => JSON.parse(ctx.doGet({ parameter: parametros }).texto)
  };
}

module.exports = { crearServidor };
