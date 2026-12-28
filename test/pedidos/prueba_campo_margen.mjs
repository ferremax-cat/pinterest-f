// PRUEBA DEL CAMPO DEL PORCENTAJE (tanda 11b, parte 3), con jsdom y las
// funciones REALES de catalogo.html: createPriceToggleUI, addToggleStyles,
// setupToggleEvents y setInitialToggleState (se copian tal cual del archivo).
// Se comprueba:
// - que el campo % (y su OK) quede oculto en P.L y visible en P.V, al cargar,
//   al tocar el interruptor y al guardar con OK;
// - que los estilos de celular ya no fuercen el display del campo (era un
//   display:flex !important que le ganaba al display:none del interruptor);
// - 8 px entre el campo y OK; margen del interruptor de 4 px en celular;
// - que cada cambio del campo acomode en el momento las barras de abajo del nav
//   (acomodarBarraInfo), y que sin esa funcion no haya error.
// jsdom no calcula el layout ni las media queries: los tamanos y la vista en
// cada ancho se miden aparte, en Edge.
// Uso, desde la raiz del proyecto: node test/pedidos/prueba_campo_margen.mjs
import { readFileSync } from 'fs';
import { join } from 'path';
import { JSDOM, RAIZ } from './preparar.mjs';

let ok = 0, fallas = 0;
const ver = (nombre, cond, extra = '') => { if (cond) ok++; else { fallas++; console.log('FALLA:', nombre, extra); } };
process.on('uncaughtException', e => { console.log('FALLA: la prueba se corto con un error de JavaScript:', e?.stack || e); console.log(`${ok}/${ok + fallas + 1} pruebas bien`); process.exit(1); });

const HTML = readFileSync(join(RAIZ, 'catalogo.html'), 'utf8').replace(/\r\n/g, '\n');
const NAV = HTML.slice(HTML.indexOf('<nav>'), HTML.indexOf('</nav>') + 6);
// Las cuatro funciones, en el orden del archivo: desde createPriceToggleUI
// hasta el cierre de setInitialToggleState
const desde = HTML.indexOf('function createPriceToggleUI() {');
const ini = HTML.indexOf('function setInitialToggleState() {');
// el cierre de la funcion: el primero despues de su ultimo console.log
const hasta = HTML.indexOf('\n               }\n', HTML.indexOf('Estado inicial', ini)) + 17;
const FUNCIONES = HTML.slice(desde, hasta);
ver('0 se encontraron las funciones del interruptor', desde > 0 && ini > desde && hasta > ini
  && ['createPriceToggleUI', 'addToggleStyles', 'setupToggleEvents', 'setInitialToggleState'].every(n => FUNCIONES.includes('function ' + n + '()')));

/** Pagina con el nav real y las funciones; modo: 'lista' | 'venta'; conAcomodo: define acomodarBarraInfo */
function pagina(modo, conAcomodo = true) {
  const dom = new JSDOM(`<!doctype html><html><head></head><body>${NAV}</body></html>`, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'http://localhost/' });
  const w = dom.window;
  w.console.log = () => {};
  w.localStorage.setItem('precioModo', modo);
  w.localStorage.setItem('margenCliente', '25');
  const p = { w, acomodos: 0, recalculos: 0, formularios: [] };
  w.__p = p;
  const s = w.document.createElement('script');
  s.textContent = `
    function recalculateAllVisiblePrices() { window.__p.recalculos++; }
    function focusSearchInput() {}
    function sendMarginToGoogleForm(m) { window.__p.formularios.push(m); }
    ${conAcomodo ? 'window.acomodarBarraInfo = () => { window.__p.acomodos++; };' : ''}
    ${FUNCIONES}
    createPriceToggleUI();`;
  w.document.body.appendChild(s);
  p.q = sel => w.document.querySelector(sel);
  p.campo = () => p.q('.margin-input-container').style.display;
  p.cerrar = () => w.close();
  return p;
}

// ---------- 1. Al cargar ----------
{
  const p = pagina('lista');
  ver('1 se crea el interruptor en el nav', !!p.q('nav .price-toggle-container #priceToggle'));
  ver('1 P.L al cargar: el interruptor sin marcar', p.q('#priceToggle').checked === false);
  ver('1 P.L al cargar: el campo % oculto', p.campo() === 'none', p.campo());
  ver('1 P.L al cargar: acomoda las barras', p.acomodos === 1, p.acomodos);
  p.cerrar();
  const v = pagina('venta');
  ver('1 P.V al cargar: el interruptor marcado', v.q('#priceToggle').checked === true);
  ver('1 P.V al cargar: el campo % visible', v.campo() === 'flex', v.campo());
  ver('1 P.V al cargar: el campo trae el margen guardado', v.q('#marginInput').value === '25', v.q('#marginInput').value);
  ver('1 P.V al cargar: acomoda las barras', v.acomodos === 1, v.acomodos);
  v.cerrar();
}

// ---------- 2. Tocar el interruptor, ida y vuelta, varias veces ----------
{
  const p = pagina('lista');
  const t = p.q('#priceToggle');
  p.acomodos = 0;
  t.click();
  ver('2 tocar en P.L: pasa a P.V', t.checked === true && p.w.localStorage.getItem('precioModo') === 'venta');
  ver('2 tocar en P.L: el campo % aparece', p.campo() === 'flex', p.campo());
  ver('2 tocar en P.L: acomoda en el momento (sin esperar)', p.acomodos === 1, p.acomodos);
  t.click();
  ver('2 tocar en P.V: vuelve a P.L', t.checked === false && p.w.localStorage.getItem('precioModo') === 'lista');
  ver('2 tocar en P.V: el campo % se oculta', p.campo() === 'none', p.campo());
  ver('2 tocar en P.V: acomoda en el momento', p.acomodos === 2, p.acomodos);
  const estados = [];
  for (let i = 0; i < 10; i++) { t.click(); estados.push(p.campo()); }
  ver('2 10 toques seguidos: el campo sigue al interruptor en cada uno',
    estados.every((e, i) => e === (i % 2 ? 'none' : 'flex')), estados.join());
  ver('2 10 toques seguidos: un acomodo por toque', p.acomodos === 12, p.acomodos);
  p.cerrar();
}

// ---------- 3. Guardar con OK ----------
{
  const p = pagina('lista');
  p.acomodos = 0;
  p.q('#marginInput').value = '30';
  p.q('#marginSaveBtn').click();
  ver('3 OK desde P.L: pasa a P.V', p.q('#priceToggle').checked === true && p.w.localStorage.getItem('precioModo') === 'venta');
  ver('3 OK: el campo % visible', p.campo() === 'flex', p.campo());
  ver('3 OK: guarda el margen', p.w.localStorage.getItem('margenCliente') === '30' && p.formularios.join() === '30');
  ver('3 OK: acomoda en el momento', p.acomodos === 1, p.acomodos);
  p.cerrar();
}

// ---------- 4. Sin acomodarBarraInfo (otra pagina, script sin cargar) ----------
{
  let error = null;
  let p;
  try { p = pagina('lista', false); p.q('#priceToggle').click(); p.q('#priceToggle').click(); p.q('#marginSaveBtn').click(); }
  catch (e) { error = e; }
  ver('4 sin acomodarBarraInfo no hay error', !error && p.campo() === 'flex', error?.message || p?.campo());
  p?.cerrar();
}

// ---------- 5. Los estilos del interruptor ----------
{
  const p = pagina('lista');
  const css = p.q('#price-toggle-styles').textContent;
  p.cerrar();
  const reglas = sel => [...css.matchAll(new RegExp(sel.replace(/[.#]/g, '\\$&') + '\\s*\\{([^}]*)\\}', 'g'))].map(m => m[1]);
  const campo = reglas('.margin-input-container');
  ver('5 hay dos reglas del campo (la general y la de celular)', campo.length === 2, campo.length);
  ver('5 ninguna regla del campo fuerza el display con !important', campo.every(r => !/display\s*:[^;]*!important/.test(r)), campo.join(' | '));
  // la general es la que pone el fondo; la de celular (dentro de su media query, antes en el texto) la que pone min-height
  const general = campo.find(r => /background/.test(r)), celular = campo.find(r => /min-height/.test(r));
  ver('5 la regla general: 8 px entre el campo y OK', /gap:\s*8px/.test(general || ''), general);
  ver('5 la regla de celular no cambia el espacio entre el campo y OK', !!celular && !/gap/.test(celular), celular);
  const cont = reglas('.price-toggle-container');
  ver('5 celular: margen del interruptor de 4 px', cont.some(r => /margin:\s*0 4px !important/.test(r)), cont.join(' | '));
  ver('5 computadora: margen del interruptor como hoy (20 px)', cont.some(r => /margin:\s*0 20px;/.test(r)), cont.join(' | '));
}

console.log(`${ok}/${ok + fallas} pruebas bien`);
process.exit(fallas ? 1 : 0);
