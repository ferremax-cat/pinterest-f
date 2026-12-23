// PRUEBA DEL ORDEN NATURAL DEL CATALOGO CON CLIENTE ELEGIDO (tanda 7) con jsdom.
// Corre el search-engine.js REAL, el buscador-v2.js REAL con el indice REAL
// (json/search/v2/indice.json) y el historial-cliente.js REAL. El historial es
// inventado (codigos del indice con fechas y cantidades inventadas): no hay
// ventas reales. Controla:
//  - que lo comprado NUNCA se adelanta solo: ni con el historial ya cargado al
//    buscar, ni cuando llega despues (con el vendedor quieto), ni cuando llega
//    mientras se busca. "isatir": el 3/16 x1 queda al lado del x1 1/4 y del x1 1/2;
//  - que la marca "Comprado" sale igual, en el lugar de cada articulo;
//  - que "Ver primero lo que compró" aparece en toda busqueda en que poner primero
//    lo comprado cambiaria el orden, y solo ahi; que se ve igual que antes; que
//    reordena al tocarlo, que el scroll sigue ese orden y que la busqueda
//    siguiente vuelve al orden natural;
//  - que los avisos de compra ("Comprado", "Ya lo pediste" del campo y del
//    carrito) van en el mismo rojo.
// Uso, desde la raiz del proyecto:
//   node test/pedidos/prueba_orden_comprados.mjs
import { JSDOM, RAIZ } from './preparar.mjs';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { createRequire } from 'module';

const log = console.log.bind(console);
let ok = 0, fallas = 0;
const ver = (nombre, cond, extra = '') => { if (cond) ok++; else { fallas++; log('FALLA:', nombre, extra); } };
const cortada = e => { log('FALLA: la prueba se corto con un error de JavaScript:', String((e && e.stack) || e).slice(0, 400));
  log(`\n${ok}/${ok + fallas + 1} pruebas bien`); process.exit(1); };
process.on('uncaughtException', cortada);
process.on('unhandledRejection', cortada);
// Los modulos escriben mucho en la consola: se calla (los resultados van por log)
for (const k of ['log', 'info', 'warn', 'error', 'debug']) console[k] = () => {};

const { VirtualConsole } = createRequire(join(RAIZ, 'package.json'))('jsdom');
const dir = mkdtempSync(join(tmpdir(), 'ferremax-prueba-'));
process.on('exit', () => { try { rmSync(dir, { recursive: true, force: true }); } catch (e) {} });
mkdirSync(join(dir, 'js', 'search'), { recursive: true });
writeFileSync(join(dir, 'package.json'), '{ "type": "module" }\n');
// productManager.js minimo: search-engine.js lo importa, pero los productos los
// pide a window.productManagerInstance (ver escenario)
writeFileSync(join(dir, 'js', 'productManager.js'), 'export default { getInstance() { return {}; } };\n');
const MOTOR = readFileSync(join(RAIZ, 'js', 'search', 'search-engine.js'));
const HISTORIAL = readFileSync(join(RAIZ, 'js', 'historial-cliente.js'));
const BUSCADOR = readFileSync(join(RAIZ, 'js', 'search', 'v2', 'buscador-v2.js'), 'utf8');
const INDICE = readFileSync(join(RAIZ, 'json', 'search', 'v2', 'indice.json'), 'utf8');
let nCopia = 0;

const tick = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };
const esperar = ms => new Promise(r => setTimeout(r, ms));

// Historial inventado: 3/16 x1 (puesto 1 del orden natural de "isatir"), 1/4 x2,
// 5/16 x2 y 3/8 x2 3/4 (puesto 42: fuera de la primera tanda, del año pasado)
const COMPRADOS = [['ISATIR3616', '2026-12-20', 3], ['ISATIR3629', '2026-11-05', 200], ['ISATIR3654', '2026-02-06', 50],
  ['ISATIR3682', '2025-09-15', 10]];

/**
 * Una pagina nueva con un vendedor y el cliente 500 elegido.
 * historial: 'antes' (llega antes de buscar), 'despues' (cuando se llame
 * soltar()), 'durante' (llega mientras se cargan los productos de la primera
 * busqueda) o 'nunca'. articulos: lo que compro.
 */
async function escenario({ historial = 'antes', articulos = COMPRADOS, ancho = 1280 } = {}) {
  const dom = new JSDOM(`<!doctype html><html><head></head><body>
    <input type="text" id="buscador">
    <div id="barra-info-contextual"><div class="barra-info-content"></div></div>
    <main><section class="gallery-container"></section></main>
  </body></html>`, { url: 'https://ferremax.test/catalogo.html', runScripts: 'outside-only',
    pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
  const w = dom.window;
  w.innerWidth = ancho;
  for (const k of ['window', 'document', 'sessionStorage', 'localStorage', 'CustomEvent', 'Event', 'HTMLElement', 'MutationObserver']) {
    globalThis[k] = k === 'window' ? w : w[k];
  }
  w.scrollTo = () => {};
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  sessionStorage.setItem('authRol', 'vendedor_estandar');
  sessionStorage.setItem('authToken', 'tok');
  let cliente = { cuenta: '500' };
  w.Precios = { getClienteVista: () => cliente, pintarPrecio() {} };
  w.Fotos = { atributos: () => 'src="img/no-img.png"', fallo() {} };
  w.fetch = async () => ({ ok: true, json: async () => JSON.parse(INDICE) });

  let soltar;
  const llegada = new Promise(r => { soltar = r; });
  const respuesta = { ok: true, actualizado: '2026-12-22', articulos, habituales: [], dejo: [] };
  // Solo el cliente 500 compró algo
  w.Api = { llamarEnSegundoPlano: async cuerpo => { if (historial === 'nunca') throw new Error('cedido');
    const pedido = cuerpo();
    if (historial !== 'antes') await llegada;
    return pedido.cuenta === '500' ? respuesta : Object.assign({}, respuesta, { articulos: [] }); } };
  if (historial === 'durante') {
    w.__antesDeCargar = async () => { w.__antesDeCargar = null; soltar(); await tick(20); };
  }

  // El buscador real con el indice real
  w.eval(BUSCADOR);
  const B = w.BuscadorV2;
  const datos = B._prepararDatos(JSON.parse(INDICE));
  const nombres = new Map(datos.productos.map(p => [p[0], String(p[1] || p[0])]));
  // Los productos que dibuja buscarConV2: el nombre de cada articulo sale del indice
  w.productManagerInstance = {
    async loadSpecificProducts(codigos) {
      if (w.__antesDeCargar) await w.__antesDeCargar();
      const r = {};
      for (const c of codigos) r[c] = { name: nombres.get(c) || c, category: '', selectedPrice: 1, imageId: null };
      return r;
    }
  };

  const n = ++nCopia;
  writeFileSync(join(dir, 'js', `historial-${n}.js`), HISTORIAL);
  writeFileSync(join(dir, 'js', 'search', `motor-${n}.js`), MOTOR);
  await import(pathToFileURL(join(dir, 'js', `historial-${n}.js`)).href);
  await import(pathToFileURL(join(dir, 'js', 'search', `motor-${n}.js`)).href);
  document.dispatchEvent(new Event('DOMContentLoaded'));
  await tick(20);

  const input = document.getElementById('buscador');
  return {
    w, B, datos,
    natural: q => B._buscarEnDatos(datos, q).map(r => datos.productos[r.id][0]),
    conComprados: (q, cods) => B._subirComprados(datos, B._buscarEnDatos(datos, q), new Set(cods)).map(r => datos.productos[r.id][0]),
    soltar: async () => { soltar(); await tick(40); await esperar(20); await tick(40); },
    async buscar(q) {
      input.value = q;
      input.dispatchEvent(new Event('input'));
      await esperar(360);
      await tick(60);
    },
    async masAbajo() {
      document.getElementById('load-more-button')?.click();
      await tick(60);
    },
    cambiarCliente(c) { cliente = c; document.dispatchEvent(new CustomEvent('cliente:cambio')); },
    enPantalla: () => Array.from(document.querySelectorAll('.gallery-container .gallery-item'), el => el.dataset.productCode),
    boton: () => document.getElementById('aviso-comprados'),
    marca: cod => document.querySelector(`.gallery-item[data-product-code="${cod}"] .compra-cliente`)?.textContent.replace(/\s+/g, ' ').trim() || ''
  };
}

const igual = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const CODS = COMPRADOS.map(c => c[0]);

// =====================================================================
// 1. El historial ya cargado al buscar: orden natural, marca en su lugar, boton
{
  const e = await escenario({ historial: 'antes' });
  const nat = e.natural('isatir');
  ver('1 el indice real da el orden por medida de "isatir"', nat.length >= 30 && nat[0] === 'ISATIR3616' &&
    nat[1] === 'ISATIR3617' && nat[2] === 'ISATIR3618' && nat.indexOf('ISATIR3629') === 13, nat.slice(0, 5).join(','));
  await e.buscar('isatir');
  const pant = e.enPantalla();
  ver('1 con historial cargado: la primera tanda en el orden natural', igual(pant, nat.slice(0, 30)), pant.slice(0, 5).join(','));
  ver('1 las tarjetas llevan el nombre del índice', /tirafondo/i.test(document.querySelector('.gallery-item .top-row a')?.textContent || ''));
  ver('1 el 3/16 x1 queda al lado del x1¼ y del x1½', pant[0] === 'ISATIR3616' && pant[1] === 'ISATIR3617' && pant[2] === 'ISATIR3618',
    pant.slice(0, 3).join(','));
  ver('1 el 1/4 x2 y el 5/16 x2 quedan en su lugar (puestos 14 y 27)', pant[13] === 'ISATIR3629' && pant[26] === 'ISATIR3654',
    `${pant.indexOf('ISATIR3629') + 1}, ${pant.indexOf('ISATIR3654') + 1}`);
  ver('1 marca "Comprado" en las tres tarjetas, en su lugar', e.marca('ISATIR3616') === 'Comprado 20/12 · 3 u.' &&
    e.marca('ISATIR3629') === 'Comprado 05/11 · 200 u.' && e.marca('ISATIR3654') === 'Comprado 06/02 · 50 u.',
    [e.marca('ISATIR3616'), e.marca('ISATIR3629'), e.marca('ISATIR3654')].join(' | '));
  ver('1 sin marca en lo que no compró', e.marca('ISATIR3617') === '' && document.querySelectorAll('.compra-cliente').length === 3,
    document.querySelectorAll('.compra-cliente').length);
  const b = e.boton();
  ver('1 aparece "Ver primero lo que compró"', !!b);
  ver('1 el botón se ve igual que antes', b && b.tagName === 'BUTTON' && b.type === 'button' && b.className === 'aviso-comprados' &&
    b.title === 'Poner primero, en cada grupo, lo que este cliente ya compró' &&
    b.querySelector('i.fas.fa-history[aria-hidden="true"]') &&
    b.querySelector('.texto-largo')?.textContent === 'Ver primero lo que compró' &&
    b.querySelector('.texto-corto')?.textContent === 'Comprados', b?.outerHTML?.slice(0, 200));
  ver('1 el botón va en la barra, antes de Limpiar', b && b.parentElement?.id === 'mensaje-busqueda' &&
    b.nextElementSibling?.id === 'boton-limpiar-busqueda');

  // El scroll sin tocar el botón: sigue el orden natural
  await e.masAbajo();
  const dos = e.enPantalla();
  ver('1 el scroll sin el botón sigue el orden natural', igual(dos, nat.slice(0, 60)), dos.length);
  ver('1 el 3/8 x2¾ aparece en su lugar al bajar, con su marca', dos.indexOf('ISATIR3682') === 41 &&
    e.marca('ISATIR3682') === 'Comprado 15/09/25 · 10 u.', `${dos.indexOf('ISATIR3682') + 1} ${e.marca('ISATIR3682')}`);

  // 2. El clic: lo comprado primero, el scroll sigue ese orden, se va el botón
  await e.buscar('isatir');
  const reord = e.conComprados('isatir', CODS);
  ver('2 antes de tocar hay botón', !!e.boton());
  e.boton()?.click();
  await tick(60);
  const tocado = e.enPantalla();
  ver('2 al tocar el botón: los cuatro comprados primero', igual(tocado, reord.slice(0, 30)) &&
    igual(tocado.slice(0, 4), ['ISATIR3616', 'ISATIR3629', 'ISATIR3654', 'ISATIR3682']), tocado.slice(0, 5).join(','));
  ver('2 al tocar el botón: se va el botón', !e.boton());
  ver('2 al tocar el botón: la marca sigue en los cuatro', document.querySelectorAll('.compra-cliente').length === 4);
  await e.masAbajo();
  const bajado = e.enPantalla();
  ver('2 el scroll sigue el orden pedido (sin repetir el 3/8 x2¾)', igual(bajado, reord.slice(0, 60)) &&
    new Set(bajado).size === bajado.length, bajado.slice(28, 33).join(','));

  // 3. La búsqueda siguiente (el mismo texto otra vez): vuelve al orden natural
  await e.buscar('isatir');
  ver('3 la búsqueda siguiente vuelve al orden natural', igual(e.enPantalla(), nat.slice(0, 30)), e.enPantalla().slice(0, 4).join(','));
  ver('3 y el botón vuelve a aparecer', !!e.boton());

  // Otra búsqueda sin nada comprado en los resultados: sin botón
  await e.buscar('martillo');
  ver('3 una búsqueda sin comprados en los resultados: sin botón', e.enPantalla().length > 0 && !e.boton(), e.enPantalla().length);
  ver('3 y en su orden natural', igual(e.enPantalla(), e.natural('martillo').slice(0, 30)));

  // Cambio de cliente: se va el botón y la marca
  await e.buscar('isatir');
  ver('3 antes de cambiar de cliente hay botón', !!e.boton());
  e.cambiarCliente({ cuenta: '600' });
  await tick(20);
  ver('3 al cambiar de cliente se va el botón', !e.boton());
  ver('3 al cambiar de cliente se va la marca', document.querySelectorAll('.compra-cliente').length === 0);
}

// 4. Lo comprado ya está primero en el orden natural (solo el 3/16 x1): no cambia nada, sin botón
{
  const e = await escenario({ historial: 'antes', articulos: [COMPRADOS[0]] });
  await e.buscar('isatir');
  ver('4 si lo comprado ya está primero: sin botón', !e.boton() && e.marca('ISATIR3616') !== '');
}

// 5. El historial llega después, con el vendedor quieto: no se reordena, aparece el botón
{
  const e = await escenario({ historial: 'despues' });
  await e.buscar('isatir');
  const nat = e.natural('isatir');
  ver('5 sin historial: orden natural y sin botón', igual(e.enPantalla(), nat.slice(0, 30)) && !e.boton());
  await esperar(1600);   // más de 1,5 s quieto
  await e.soltar();
  await esperar(50);
  await tick(40);
  ver('5 llega el historial con el vendedor quieto: el orden no cambia', igual(e.enPantalla(), nat.slice(0, 30)),
    e.enPantalla().slice(0, 4).join(','));
  ver('5 llega el historial: aparece el botón', !!e.boton());
  ver('5 llega el historial: aparece la marca en su lugar', e.marca('ISATIR3629') === 'Comprado 05/11 · 200 u.');
  await e.masAbajo();
  ver('5 y el scroll sigue el orden natural', igual(e.enPantalla(), nat.slice(0, 60)));
}

// 6. El historial llega mientras se busca: no se busca otra vez con él
{
  const e = await escenario({ historial: 'durante' });
  await e.buscar('isatir');
  await tick(40);
  const nat = e.natural('isatir');
  ver('6 el historial llega en medio de la búsqueda: orden natural', igual(e.enPantalla(), nat.slice(0, 30)),
    e.enPantalla().slice(0, 4).join(','));
  ver('6 el historial llegó en medio de la búsqueda (la marca está)', !!e.w.HistorialCliente.comprados() &&
    e.marca('ISATIR3629') === 'Comprado 05/11 · 200 u.');
  ver('6 y aparece el botón', !!e.boton());
}

// 7. Sin historial: orden natural, sin botón ni marcas
{
  const e = await escenario({ historial: 'nunca' });
  await e.buscar('isatir');
  ver('7 sin historial: orden natural, sin botón ni marcas', igual(e.enPantalla(), e.natural('isatir').slice(0, 30)) &&
    !e.boton() && document.querySelectorAll('.compra-cliente').length === 0);
}

// =====================================================================
// 8. El color: los tres avisos de compra en el mismo rojo
const css = readFileSync(join(RAIZ, 'estilos-copia.css'), 'utf8');
const regla = css.match(/\.container-img \.top-row \.compra-cliente\s*\{([^}]*)\}/);
const colorComprado = regla && (regla[1].match(/(?:^|;|\s)color:\s*([^;]+);/) || [])[1];
const mpc = readFileSync(join(RAIZ, 'js', 'mis-pedidos-cliente.js'), 'utf8');
const colorYa = (mpc.match(/export const COLOR_YA_PEDISTE = '([^']+)'/) || [])[1];
ver('8 "Comprado" (estilos-copia.css) en rojo #b91c1c', (colorComprado || '').trim().toLowerCase() === '#b91c1c', colorComprado);
ver('8 "Ya lo pediste" (COLOR_YA_PEDISTE) en rojo #b91c1c', (colorYa || '').toLowerCase() === '#b91c1c', colorYa);
ver('8 ninguna otra regla de .compra-cliente le cambia el color',
  [...css.matchAll(/\.compra-cliente[^{]*\{([^}]*)\}/g)].filter(m => /(?:^|;|\s)color:/.test(m[1])).length === 1);
ver('8 la marca del carrito usa COLOR_YA_PEDISTE', /class="cp-ya-pediste" style="color:\$\{COLOR_YA_PEDISTE\}/.test(mpc) &&
  /COLOR: COLOR_YA_PEDISTE/.test(mpc));
const car = readFileSync(join(RAIZ, 'js', 'carrito.js'), 'utf8');
ver('8 el campo de cantidad usa MisPedidosCliente.COLOR', car.includes('estiloAvisoTarjeta(window.MisPedidosCliente.COLOR)'));

log(`\n${ok}/${ok + fallas} pruebas bien`);
process.exit(fallas ? 1 : 0);
