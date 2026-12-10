#!/usr/bin/env node
/*
 * Prueba del buscador v2 sin navegador (Node, sin dependencias).
 *
 * Carga el mismo js/search/v2/buscador-v2.js que usa el catálogo y corre:
 *   - casos_normalizacion.json con la normalización de JavaScript (tiene que dar
 *     los mismos tokens que la de Python), y
 *   - casos_busqueda.json contra el índice json/search/v2/indice.json, y
 *   - el mapa del resaltado: normalizarConMapa tiene que dar el mismo texto que
 *     normalizar en todos los nombres y categorías del índice, y
 *   - el historial del cliente: _subirComprados con códigos inventados (sin
 *     ventas reales) no cambia los grupos, no saca resultados y deja el orden
 *     de antes entre los comprados y entre los demás.
 * Termina con código 1 si algún caso falla.
 *
 * Un caso cuyo artículo esperado ya no existe en el catálogo (json/productos.json)
 * no es una falla del buscador: se informa aparte, como "caso a actualizar", y no
 * cambia el código de salida. Uno que existe y no aparece donde se esperaba sí es
 * una falla. Lo controla también, con datos inventados, "Clasificación de casos".
 *
 * Uso, desde la raíz del proyecto:
 *   node js/search/v2/probar_busquedas.js
 *   node js/search/v2/probar_busquedas.js --indice salida/indice_prueba.json
 *   node js/search/v2/probar_busquedas.js --casos salida/mis_casos.json   (otra lista de casos)
 * En el workflow, además:
 *   --resumen <archivo>   agrega el detalle al resumen de la corrida (GITHUB_STEP_SUMMARY)
 *   --culpa-del-diccionario <índice con el diccionario anterior>
 *       termina con 0 si la causa de las fallas es el diccionario nuevo (con el
 *       anterior fallan menos casos y ninguno que no falle ya), y con 1 si no
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RAIZ = path.resolve(__dirname, '..', '..', '..');
const RUTA_BUSCADOR = path.join(__dirname, 'buscador-v2.js');
const RUTA_NORMALIZACION = path.join(__dirname, 'casos_normalizacion.json');
const RUTA_CASOS = path.join(__dirname, 'casos_busqueda.json');
const RUTA_INDICE = path.join(RAIZ, 'json', 'search', 'v2', 'indice.json');
// El catálogo: un código que no está acá se dio de baja (el caso quedó viejo)
const RUTA_PRODUCTOS = path.join(RAIZ, 'json', 'productos.json');
const EN_GITHUB = process.env.GITHUB_ACTIONS === 'true';

function opcion(nombre) {
  const i = process.argv.indexOf(nombre);
  return i > 1 ? process.argv[i + 1] : undefined;
}

function leerJSON(ruta) {
  return JSON.parse(fs.readFileSync(ruta, 'utf8'));
}

// Ruta para mostrar, relativa a la carpeta desde donde se corre y con "/"
function mostrar(ruta) {
  return path.relative(process.cwd(), ruta).split(path.sep).join('/');
}

// Si falta un archivo, explica qué hacer en lugar de mostrar la traza de Node
function faltaArchivo(ruta, tipo) {
  if (fs.existsSync(ruta)) return false;
  let texto = 'No existe ' + tipo + ' ' + mostrar(ruta) + '.';
  if (tipo === 'el índice') {
    texto += ruta === RUTA_INDICE
      ? ' Generalo primero con: python generar_indice_busqueda.py'
      : ' Generalo primero con: python generar_indice_busqueda.py --salida ' + mostrar(ruta);
  }
  console.error(texto);
  if (EN_GITHUB) console.log('::error title=Prueba del buscador::' + texto);
  process.exitCode = 1;
  return true;
}

// buscador-v2.js en un contexto aparte: "window" es un objeto vacío y no hay
// "document", así que no programa la precarga ni descarga nada. En el navegador
// el archivo se usa igual que siempre
function cargarBuscador() {
  const contexto = { window: {}, console: console, performance: performance };
  vm.createContext(contexto);
  vm.runInContext(fs.readFileSync(RUTA_BUSCADOR, 'utf8'), contexto, { filename: RUTA_BUSCADOR });
  return contexto.window.BuscadorV2;
}

// Códigos del catálogo (las claves de productos.json) y nombres de sus
// artículos, leídos una vez. Solo códigos y nombres: nada más de productos.json
let catalogoLeido = null;
let nombresLeidos = null;
function leerCatalogo() {
  if (catalogoLeido) return;
  const productos = leerJSON(RUTA_PRODUCTOS);
  catalogoLeido = new Set(Object.keys(productos).map(String));
  nombresLeidos = Object.keys(productos).map((k) => String((productos[k] || {}).name || ''));
}
function catalogo() {
  leerCatalogo();
  return catalogoLeido;
}
function nombresCatalogo() {
  leerCatalogo();
  return nombresLeidos;
}

function evaluar(B, rutaIndice, casos) {
  return B._evaluarCasosBusqueda(B._prepararDatos(leerJSON(rutaIndice)), casos, catalogo(), nombresCatalogo());
}

// Que la evaluación distinga un caso viejo de una falla, con casos inventados
// sobre el índice real: un código que no existe en ningún lado es "a actualizar";
// uno que existe y no está donde se pide, o que está en el catálogo y falta en el
// índice, es FALLA. Lo mismo para enLosPrimerosNombre con palabras sacadas del
// índice. Cada control: [nombre, caso, catálogo, resultado esperado, a actualizar
// esperados, nombres del catálogo (si falta: los de productos.json, o ninguno
// cuando el catálogo es undefined, como en el navegador)]
function evaluarClasificacion(B, rutaIndice) {
  const datos = B._prepararDatos(leerJSON(rutaIndice));
  const cat = catalogo();
  const fallas = [];
  const consulta = 'repuesto';
  const r = B._buscarEnDatos(datos, consulta);
  const cod = (x) => datos.productos[x.id][0];
  // Uno que sale primero, y uno que existe en el índice y no sale entre los primeros 20
  const arriba = r.length ? cod(r[0]) : null;
  const top = new Set(r.slice(0, 20).map(cod));
  const lejos = (datos.productos.find((p) => !top.has(p[0])) || [])[0];
  const NO = 'CASO-INVENTADO-NO-EXISTE';
  const NO2 = 'CASO-INVENTADO-NO-EXISTE-2';
  const SOLO_CAT = 'CASO-INVENTADO-SOLO-EN-CATALOGO';
  const conSoloCat = new Set(cat); conSoloCat.add(SOLO_CAT);
  const enTop = (codigos) => ({ consulta, enLosPrimeros: { n: 20, codigos } });
  // Palabras para enLosPrimerosNombre: la primera palabra del nombre del primer
  // resultado (está arriba), una que es primera palabra de algún artículo del
  // índice y de ninguno de los primeros 20 (existe y no está), y una inventada
  const nombresCat = nombresCatalogo();
  const primeraDe = (nombre) => (String(nombre || '').trim().toUpperCase().match(/^[A-Z0-9ÁÉÍÓÚÜÑ]+/) || [''])[0];
  const palArriba = r.length ? primeraDe(datos.productos[r[0].id][1]) : '';
  const palTop = new Set(r.slice(0, 20).map((x) => primeraDe(datos.productos[x.id][1])));
  const palLejos = (datos.productos.map((q) => primeraDe(q[1])).find((w) => w && !palTop.has(w)) || '');
  const PAL_NO = 'PALABRAINVENTADAXQZ';
  const prefijo = palArriba.slice(0, -1);
  const conPalNo = nombresCat.concat([PAL_NO + ' ARTICULO INVENTADO']);
  const conPrefijo = nombresCat.concat([prefijo + ' ARTICULO INVENTADO']);
  const porNombre = (pal) => ({ consulta, enLosPrimerosNombre: { n: 20, primeraPalabra: pal } });
  const controles = [
    ['un código dado de baja', enTop([NO]), cat, 'actualizar', [NO]],
    ['dos dados de baja en el mismo caso', enTop([NO, NO2]), cat, 'actualizar', [NO, NO2]],
    ['el mismo dado de baja dos veces', { consulta, primero: NO, enLosPrimeros: { n: 20, codigos: [NO] } }, cat, 'actualizar', [NO]],
    ['primero dado de baja', { consulta, primero: NO }, cat, 'actualizar', [NO]],
    ['enElGrupo dado de baja', { consulta, enElGrupo: { grupo: 'articuloCompleto', codigos: [NO] } }, cat, 'actualizar', [NO]],
    ['fueraDelGrupo dado de baja', { consulta, fueraDelGrupo: { grupo: 'articuloCompleto', codigos: [NO] } }, cat, 'actualizar', [NO]],
    ['existe y no está entre los primeros', enTop([lejos]), cat, 'FALLA', []],
    ['uno dado de baja y otro que falla', enTop([NO, lejos]), cat, 'FALLA', [NO]],
    ['uno dado de baja y otro que anda', enTop([NO, arriba]), cat, 'actualizar', [NO]],
    ['en el catálogo pero falta en el índice', enTop([SOLO_CAT]), conSoloCat, 'FALLA', []],
    ['todo bien', enTop([arriba]), cat, 'ok', []],
    ['sin catálogo (navegador): falta en el índice es caso viejo', enTop([NO]), undefined, 'actualizar', [NO]],
    ['sin catálogo (navegador): existe y no está, falla', enTop([lejos]), undefined, 'FALLA', []],
    ['nombre: hay uno entre los primeros', porNombre(palArriba), cat, 'ok', []],
    ['nombre: en minúsculas igual', porNombre(palArriba.toLowerCase()), cat, 'ok', []],
    ['nombre: existe y no está entre los primeros', porNombre(palLejos), cat, 'FALLA', []],
    ['nombre: ningún artículo del catálogo empieza con la palabra', porNombre(PAL_NO), cat, 'actualizar', ['primera palabra ' + PAL_NO]],
    ['nombre: en el catálogo pero falta en el índice', porNombre(PAL_NO), cat, 'FALLA', [], conPalNo],
    ['nombre: el comienzo de una palabra no cuenta (' + prefijo + ' no es ' + palArriba + ')', porNombre(prefijo), cat, 'FALLA', [], conPrefijo],
    ['nombre: sin n ni palabra', { consulta, enLosPrimerosNombre: {} }, cat, 'FALLA', []],
    ['nombre: palabra vieja y código dado de baja', { consulta, enLosPrimerosNombre: { n: 20, primeraPalabra: PAL_NO }, enLosPrimeros: { n: 20, codigos: [NO] } },
      cat, 'actualizar', [NO, 'primera palabra ' + PAL_NO]],
    ['nombre: palabra vieja y otra cosa que falla', { consulta, enLosPrimerosNombre: { n: 20, primeraPalabra: PAL_NO }, enLosPrimeros: { n: 20, codigos: [lejos] } },
      cat, 'FALLA', ['primera palabra ' + PAL_NO]],
    ['nombre, sin catálogo (navegador): inventada es caso viejo', porNombre(PAL_NO), undefined, 'actualizar', ['primera palabra ' + PAL_NO]],
    ['nombre, sin catálogo (navegador): hay uno entre los primeros', porNombre(palArriba), undefined, 'ok', []],
    ['clave mal escrita (enLosPrimerosNombres)', { consulta, enLosPrimerosNombres: { n: 20, primeraPalabra: palArriba } }, cat, 'FALLA', []]
  ];
  if (!arriba || !lejos || prefijo.length < 2 || !palLejos) {
    fallas.push({ caso: 'preparación', detalle: 'la búsqueda «' + consulta + '» no da resultados en este índice' });
    return { total: 1, fallas: fallas };
  }
  for (const [nombre, caso, c, esperado, viejos, nombres] of controles) {
    const f = B._evaluarCasosBusqueda(datos, [caso], c, c === undefined ? undefined : (nombres || nombresCat))[0];
    const bien = f.resultado === esperado && JSON.stringify(f.aActualizar) === JSON.stringify(viejos) &&
      (esperado !== 'FALLA' || f.detalle) && (!viejos.length || f.detalleActualizar);
    if (!bien) fallas.push({ caso: nombre, detalle: 'se esperaba ' + esperado + ' ' + JSON.stringify(viejos) +
      ' y da ' + f.resultado + ' ' + JSON.stringify(f.aActualizar) + (f.detalle ? ' (' + f.detalle + ')' : '') });
  }
  // El mensaje de una falla por índice incompleto lo dice
  const fi = B._evaluarCasosBusqueda(datos, [enTop([SOLO_CAT])], conSoloCat, nombresCat)[0];
  if (!/falta en el índice/.test(fi.detalle)) {
    fallas.push({ caso: 'texto de la falla por índice incompleto', detalle: fi.detalle });
  }
  const fn = B._evaluarCasosBusqueda(datos, [porNombre(PAL_NO)], cat, conPalNo)[0];
  if (!/falta en el índice/.test(fn.detalle)) {
    fallas.push({ caso: 'texto de la falla por índice incompleto (nombre)', detalle: fn.detalle });
  }
  // La corrida cuenta como falla solo 'FALLA', y "a actualizar" aparte
  const sep = separarFilas([
    { consulta: 'a', resultado: 'FALLA', aActualizar: [] },
    { consulta: 'b', resultado: 'actualizar', aActualizar: ['X'] },
    { consulta: 'c', resultado: 'FALLA', aActualizar: ['Y'] },
    { consulta: 'd', resultado: 'ok', aActualizar: [] }
  ]);
  const consultas = (fs) => fs.map((f) => f.consulta).join(',');
  if (consultas(sep.fallasBusq) !== 'a,c' || consultas(sep.aActualizar) !== 'b,c') {
    fallas.push({ caso: 'cómo cuenta la corrida', detalle: 'fallas ' + consultas(sep.fallasBusq) +
      ' (se esperaba a,c) y a actualizar ' + consultas(sep.aActualizar) + ' (se esperaba b,c)' });
  }
  // La corrida le pasa a la evaluación los códigos y los nombres del catálogo
  let recibidos = null;
  const espia = Object.assign({}, B, { _evaluarCasosBusqueda: (d, cs, ca, no) => { recibidos = [ca, no]; return []; } });
  evaluar(espia, rutaIndice, []);
  if (!recibidos || recibidos[0] !== cat || recibidos[1] !== nombresCat) {
    fallas.push({ caso: 'la corrida pasa el catálogo', detalle: 'evaluar no le pasa a la evaluación los códigos y los nombres de productos.json' });
  }
  return { total: controles.length + 4, fallas: fallas };
}

// Textos del índice (nombres y categorías) en los que normalizarConMapa no da lo
// mismo que normalizar: ahí el resaltado no podría marcar el nombre
function evaluarMapa(B, rutaIndice) {
  const fallas = [];
  let total = 0;
  for (const p of leerJSON(rutaIndice).productos) {
    for (const texto of [p[1], p[2]]) {
      total++;
      const m = B._normalizarConMapa(texto);
      const esperado = B.normalizar(texto);
      if (m.texto !== esperado || m.desde.length !== m.texto.length || m.hasta.length !== m.texto.length) {
        fallas.push({ codigo: p[0], texto: texto, esperado: esperado, obtenido: m.texto });
      }
    }
  }
  return { total: total, fallas: fallas };
}

// Historial del cliente: _subirComprados con códigos inventados, sin ventas
// reales. Dentro de cada grupo pone primero lo comprado: no cambia los grupos,
// no saca ni repite resultados y deja el orden de antes entre los comprados y
// entre los demás
function problemaDeOrden(d, entrada, comprados, salida) {
  if (!Array.isArray(salida) || salida.length !== entrada.length) return 'cambió la cantidad de resultados';
  const ids = new Set(salida.map((r) => r.id));
  if (ids.size !== salida.length || entrada.some((r) => !ids.has(r.id))) return 'sacó o repitió resultados';
  for (let i = 0; i < salida.length; i++) {
    if (salida[i].grupo !== entrada[i].grupo) return 'cambió los grupos (puesto ' + (i + 1) + ')';
  }
  const comprado = (r) => !!comprados && comprados.has(d.productos[r.id][0]);
  const puesto = new Map(entrada.map((r, i) => [r.id, i]));
  for (let i = 1; i < salida.length; i++) {
    const a = salida[i - 1], b = salida[i];
    if (a.grupo !== b.grupo) continue;
    if (!comprado(a) && comprado(b)) return 'un comprado quedó después de uno sin comprar (puesto ' + (i + 1) + ')';
    if (comprado(a) === comprado(b) && puesto.get(a.id) > puesto.get(b.id)) return 'cambió el orden de antes (puesto ' + (i + 1) + ')';
  }
  return '';
}

function evaluarSubirComprados(B, rutaIndice, casos) {
  const fallas = [];
  let total = 0;
  function controlar(nombre, d, entrada, comprados, esperado) {
    total++;
    const antes = JSON.stringify(entrada);
    let salida, problema;
    try {
      salida = B._subirComprados(d, entrada, comprados);
      problema = problemaDeOrden(d, entrada, comprados, salida) ||
        (JSON.stringify(entrada) !== antes ? 'modificó la lista que recibió' : '') ||
        (esperado && salida.map((r) => r.id).join(',') !== esperado.join(',')
          ? 'se esperaba ' + esperado.join(',') + ' y da ' + salida.map((r) => r.id).join(',') : '');
    } catch (e) {
      problema = 'error: ' + e.message;
    }
    if (problema) fallas.push({ caso: nombre, detalle: problema });
  }

  // Lista armada a mano: grupos 3, 2 y 1; los ids 6 y 7 son el mismo código, en
  // grupos distintos
  const d = { productos: ['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P6', 'P8'].map((c) => [c]) };
  const lista = [3, 3, 3, 3, 2, 2, 2, 1, 1].map((grupo, id) => ({ id: id, grupo: grupo }));
  const de = (...cods) => new Map(cods.map((c) => [c, { fecha: '2026-01-01', cantidad: 1 }]));
  controlar('sin historial', d, lista, null, [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  controlar('historial vacío', d, lista, new Map(), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  controlar('comprados en los tres grupos', d, lista, de('P2', 'P3', 'P5', 'P8'), [2, 3, 0, 1, 5, 4, 6, 8, 7]);
  controlar('todo comprado', d, lista, de('P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P8'), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  controlar('comprados que no están en los resultados', d, lista, de('ZZ1'), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  controlar('un Set en lugar de un Map', d, lista, new Set(['P1', 'P4']), [1, 0, 2, 3, 4, 5, 6, 7, 8]);
  controlar('el mismo código en dos grupos: sube en cada uno', d, lista, de('P6'), [0, 1, 2, 3, 6, 4, 5, 7, 8]);
  const d2 = { productos: ['P0', 'P1', 'P2', 'P2'].map((c) => [c]) };
  const lista2 = [1, 1, 1, 1].map((grupo, id) => ({ id: id, grupo: grupo }));
  controlar('el mismo código dos veces en un grupo', d2, lista2, de('P2'), [2, 3, 0, 1]);

  // 300 listas al azar, siempre las mismas (semilla fija)
  let semilla = 12345;
  const azar = (n) => { semilla = (semilla * 1103515245 + 12345) % 2147483648; return semilla % n; };
  for (let k = 0; k < 300; k++) {
    const n = 1 + azar(60), grupos = 1 + azar(5);
    const dd = { productos: Array.from({ length: n }, () => ['C' + azar(n)]) };
    const cortes = Array.from({ length: n }, () => azar(grupos)).sort((a, b) => b - a);
    const ent = cortes.map((grupo, id) => ({ id: id, grupo: grupo }));
    const comp = new Set(dd.productos.filter(() => azar(10) < 3).map((p) => p[0]));
    controlar('lista al azar ' + (k + 1), dd, ent, comp);
  }

  // Las búsquedas de los casos sobre el índice, con un historial inventado
  // (uno de cada tres productos del índice)
  const datos = B._prepararDatos(leerJSON(rutaIndice));
  const inventado = new Set(datos.productos.filter((_, i) => i % 3 === 0).map((p) => p[0]));
  for (const c of casos) {
    controlar('búsqueda «' + c.consulta + '»', datos, B._buscarEnDatos(datos, c.consulta), inventado);
  }

  return { total: total, fallas: fallas };
}

function agregarResumen(texto) {
  const ruta = opcion('--resumen');
  if (ruta) fs.appendFileSync(ruta, texto + '\n');
}

// Un caso a actualizar no es una falla: se informa aparte y no cambia la salida
function separarFilas(filas) {
  const fallasBusq = filas.filter((f) => f.resultado === 'FALLA');
  const aActualizar = filas.filter((f) => f.aActualizar.length);
  return { fallasBusq, aActualizar };
}

// Decide si las fallas las causa el diccionario nuevo: el mismo catálogo con el
// diccionario anterior falla en menos casos, y en ninguno que no falle ya
function culpaDelDiccionario(B, rutaIndice, rutaAnterior, casos) {
  const fallan = (filas) => new Set(filas.filter((f) => f.resultado === 'FALLA').map((f) => f.consulta));
  const conNuevo = fallan(evaluar(B, rutaIndice, casos));
  const conAnterior = fallan(evaluar(B, rutaAnterior, casos));
  const soloConNuevo = [...conNuevo].filter((q) => !conAnterior.has(q));
  const esCulpa = soloConNuevo.length > 0 && [...conAnterior].every((q) => conNuevo.has(q));
  const texto = esCulpa
    ? 'Las búsquedas ' + soloConNuevo.map((q) => '«' + q + '»').join(', ') +
      ' fallan con el diccionario nuevo y andan con el anterior. Se publica el índice con el ' +
      'catálogo de hoy y el diccionario anterior, hasta que se corrija el diccionario.'
    : 'Las fallas no las causa el diccionario: fallan igual con el diccionario anterior ' +
      '(por ejemplo, un producto de un caso cambió o se dio de baja). Se publica el índice nuevo.';
  console.log(texto);
  if (EN_GITHUB) console.log('::warning title=Índice del buscador::' + texto);
  agregarResumen('\n**Decisión:** ' + texto + '\n');
  return esCulpa;
}

function main() {
  const rutaIndice = path.resolve(opcion('--indice') || RUTA_INDICE);
  const rutaCasos = path.resolve(opcion('--casos') || RUTA_CASOS);
  const anterior = opcion('--culpa-del-diccionario');
  const rutaAnterior = anterior ? path.resolve(anterior) : null;

  // Todos los archivos que faltan se avisan juntos, y termina con código 1
  const faltan = [
    faltaArchivo(rutaIndice, 'el índice'),
    faltaArchivo(rutaCasos, 'el archivo de casos'),
    faltaArchivo(RUTA_PRODUCTOS, 'el catálogo'),
    rutaAnterior ? faltaArchivo(rutaAnterior, 'el índice') : false,
    anterior ? false : faltaArchivo(RUTA_NORMALIZACION, 'el archivo de casos de normalización')
  ];
  if (faltan.some(Boolean)) return;

  const B = cargarBuscador();
  const casos = leerJSON(rutaCasos).casos;

  if (rutaAnterior) {
    process.exitCode = culpaDelDiccionario(B, rutaIndice, rutaAnterior, casos) ? 0 : 1;
    return;
  }

  const normalizacion = leerJSON(RUTA_NORMALIZACION).casos;
  const fallasNorm = B._evaluarCasosNormalizacion(normalizacion);
  const filas = evaluar(B, rutaIndice, casos);
  // Un caso a actualizar no es una falla: se informa aparte y no cambia la salida
  const { fallasBusq, aActualizar } = separarFilas(filas);
  const mapa = evaluarMapa(B, rutaIndice);
  const historial = evaluarSubirComprados(B, rutaIndice, casos);
  const clasif = evaluarClasificacion(B, rutaIndice);

  console.log('Casos de normalización: ' + (normalizacion.length - fallasNorm.length) + ' de ' +
              normalizacion.length + ' correctos');
  console.log('Casos de búsqueda: ' + (filas.length - fallasBusq.length) + ' de ' + filas.length +
              ' sin fallas' + (aActualizar.length ? ', ' + aActualizar.length + ' a actualizar' : '') +
              ' (índice: ' + path.relative(RAIZ, rutaIndice) + ')');
  console.log('Mapa del resaltado: ' + (mapa.total - mapa.fallas.length) + ' de ' + mapa.total +
              ' nombres y categorías iguales a la normalización');
  console.log('Historial del cliente (_subirComprados): ' + (historial.total - historial.fallas.length) + ' de ' +
              historial.total + ' controles correctos');
  console.log('Clasificación de casos (viejo o falla): ' + (clasif.total - clasif.fallas.length) + ' de ' +
              clasif.total + ' controles correctos');

  // Casos a actualizar: aviso, no error. Van primero y aparte de las fallas
  for (const f of aActualizar) {
    const texto = 'Caso a actualizar, búsqueda «' + f.consulta + '»: ' + f.detalleActualizar +
                  ' No es una falla del buscador.';
    console.log('\n⚠ ' + texto);
    if (EN_GITHUB) console.log('::warning title=Caso de búsqueda a actualizar::' + texto);
  }
  if (aActualizar.length) {
    agregarResumen(['### Buscador: casos a actualizar (no son fallas)', '',
      'Estos casos esperan artículos que ya no existen en el catálogo. No hacen fallar la corrida: ' +
      'hay que reemplazar o sacar esos códigos en js/search/v2/casos_busqueda.json.', '',
      '| Búsqueda | Qué actualizar |', '|---|---|']
      .concat(aActualizar.map((f) => '| «' + f.consulta + '» | ' + f.detalleActualizar.replace(/\|/g, '/') + ' |'))
      .join('\n') + '\n');
  }

  for (const f of fallasNorm) {
    const texto = 'Normalización de «' + f.texto + '»: se esperaba ' + JSON.stringify(f.esperado) +
                  ' y JavaScript da ' + JSON.stringify(f.obtenido) + '.';
    console.log('\n✗ ' + texto);
    if (EN_GITHUB) console.log('::error title=Normalización::' + texto);
  }
  for (const f of fallasBusq) {
    console.log('\n✗ Búsqueda «' + f.consulta + '»\n    ' + f.detalle);
    if (EN_GITHUB) console.log('::error title=Búsqueda «' + f.consulta + '»::' + f.detalle);
  }
  for (const f of mapa.fallas) {
    const texto = 'Mapa del resaltado de «' + f.texto + '» (' + f.codigo + '): normalizar da ' +
                  JSON.stringify(f.esperado) + ' y normalizarConMapa da ' + JSON.stringify(f.obtenido) + '.';
    console.log('\n✗ ' + texto);
    if (EN_GITHUB) console.log('::error title=Mapa del resaltado::' + texto);
  }
  for (const f of historial.fallas) {
    const texto = 'Historial del cliente, ' + f.caso + ': ' + f.detalle + '.';
    console.log('\n✗ ' + texto);
    if (EN_GITHUB) console.log('::error title=Historial del cliente::' + texto);
  }
  for (const f of clasif.fallas) {
    const texto = 'Clasificación de casos, ' + f.caso + ': ' + f.detalle + '.';
    console.log('\n✗ ' + texto);
    if (EN_GITHUB) console.log('::error title=Clasificación de casos::' + texto);
  }

  if (fallasNorm.length || fallasBusq.length || mapa.fallas.length || historial.fallas.length || clasif.fallas.length) {
    const tabla = ['### Buscador: casos que fallan', '',
      'Normalización: ' + (normalizacion.length - fallasNorm.length) + ' de ' + normalizacion.length +
      ' · Búsquedas: ' + (filas.length - fallasBusq.length) + ' de ' + filas.length +
      ' · Mapa del resaltado: ' + (mapa.total - mapa.fallas.length) + ' de ' + mapa.total +
      ' · Historial del cliente: ' + (historial.total - historial.fallas.length) + ' de ' + historial.total +
      ' · Clasificación de casos: ' + (clasif.total - clasif.fallas.length) + ' de ' + clasif.total, '',
      '| Caso | Qué pasó |', '|---|---|']
      .concat(fallasNorm.map((f) => '| normalización «' + f.texto + '» | se esperaba ' +
        JSON.stringify(f.esperado) + ', da ' + JSON.stringify(f.obtenido) + ' |'))
      .concat(fallasBusq.map((f) => '| búsqueda «' + f.consulta + '» | ' + f.detalle.replace(/\|/g, '/') + ' |'))
      .concat(mapa.fallas.map((f) => '| mapa del resaltado «' + String(f.texto).replace(/\|/g, '/') + '» (' +
        f.codigo + ') | normalizar da ' + JSON.stringify(f.esperado).replace(/\|/g, '/') +
        ', normalizarConMapa da ' + JSON.stringify(f.obtenido).replace(/\|/g, '/') + ' |'))
      .concat(historial.fallas.map((f) => '| historial del cliente, ' + f.caso.replace(/\|/g, '/') + ' | ' +
        f.detalle.replace(/\|/g, '/') + ' |'))
      .concat(clasif.fallas.map((f) => '| clasificación de casos, ' + f.caso.replace(/\|/g, '/') + ' | ' +
        f.detalle.replace(/\|/g, '/') + ' |'));
    agregarResumen(tabla.join('\n'));
    process.exitCode = 1;
  } else {
    agregarResumen('### Buscador: ' + (aActualizar.length
                     ? 'ningún caso de búsqueda falla (' + aActualizar.length + ' a actualizar, ver arriba)'
                     : 'los ' + filas.length + ' casos de búsqueda pasan') + ', los ' +
                   normalizacion.length + ' de normalización pasan, el mapa del resaltado coincide en los ' +
                   mapa.total + ' nombres y categorías, y los ' + historial.total +
                   ' controles del historial del cliente y los ' + clasif.total + ' de la clasificación de casos pasan');
  }
}

main();
