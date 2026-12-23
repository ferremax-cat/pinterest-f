// PRUEBA DEL CAMPO DE CANTIDAD Y EL TECLADO EN PANTALLA (tanda 8), con jsdom y el
// carrito.js real (config.js y sesion.js son reemplazos minimos).
// Al tocar el icono del carrito de una tarjeta se abre el campo de cantidad. La
// pagina se desplaza para subirlo solo si aparece un teclado en pantalla que lo
// tapa; en la computadora no se mueve. Dos reglas juntas:
// - el pointerType del clic que lo abrio: con el mouse, o con Enter (vacio), nunca;
// - visualViewport: el alto visible, corregido por el zoom, se achica al menos
//   100 px, y el campo queda fuera de lo visible.
// visualViewport es un EventTarget falso (alto, escala y corrimiento a mano), el
// lugar del campo en la pantalla se fija a mano (jsdom no calcula el layout) y
// scrollIntoView se anota.
// Uso, desde la raiz del proyecto: node test/pedidos/prueba_teclado_cantidad.mjs
import { JSDOM, prepararModulos } from './preparar.mjs';

const importar = prepararModulos(['carrito.js', 'datos-catalogo.js'], {
  'config.js': '// Reemplazo minimo para la prueba\nexport const SOLO_VENDEDORES = false;\nexport const CUENTAS_ALTA = [\'157\'];\n',
  'sesion.js': '// Reemplazo minimo para la prueba\nexport const pedirToken = () => Promise.resolve(null);\n' });

let ok = 0, fallas = 0;
const ver = (nombre, cond, extra = '') => { if (cond) ok++; else { fallas++; console.log('FALLA:', nombre, extra); } };
process.on('uncaughtException', e => { console.log('FALLA: la prueba se corto con un error de JavaScript:', e?.stack || e); console.log(`${ok}/${ok + fallas + 1} pruebas bien`); process.exit(1); });
process.on('unhandledRejection', e => { console.log('FALLA: promesa rechazada sin atender:', e?.stack || e); console.log(`${ok}/${ok + fallas + 1} pruebas bien`); process.exit(1); });
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };
const dormir = ms => new Promise(r => setTimeout(r, ms));

// ---------- pagina ----------
const dom = new JSDOM(`<!doctype html><html><body>
  <nav><input type="text" placeholder="Buscar en catálogo de productos..."></nav>
  <div class="tarjeta"><div class="precio"></div></div>
</body></html>`, { url: 'https://ferremax.test/catalogo.html', pretendToBeVisual: true });
const w = dom.window;
for (const k of ['window', 'document', 'sessionStorage', 'localStorage', 'CustomEvent', 'Event', 'HTMLElement', 'Node', 'getComputedStyle', 'requestAnimationFrame'])
  globalThis[k] = k === 'window' ? w : w[k];
w.CSS = w.CSS || {};
w.CSS.escape = w.CSS.escape || (s => String(s).replace(/["\\]/g, '\\$&'));
globalThis.CSS = w.CSS;

// Pantalla: ancho y tipo de puntero principal a mano. La notebook tactil informa
// "fine" (su puntero principal es el touchpad) aunque la toquen con el dedo
let anchoPx = 400, punteroPrincipal = 'coarse';
w.matchMedia = q => {
  const min = /min-width:\s*(\d+)px/.exec(q), max = /max-width:\s*(\d+)px/.exec(q), pt = /pointer:\s*(\w+)/.exec(q);
  const m = (!min || anchoPx >= +min[1]) && (!max || anchoPx <= +max[1]) && (!pt || pt[1] === punteroPrincipal);
  return { matches: m, addEventListener() {}, removeEventListener() {} };
};
Object.defineProperty(w, 'innerHeight', { value: 800, configurable: true, writable: true });

// visualViewport falso: alto, escala y corrimiento a mano; se cuentan los escuchas de resize
const ALTO = 800;
let escuchas = 0;
const vv = new w.EventTarget();
Object.assign(vv, { width: 400, height: ALTO, scale: 1, offsetTop: 0, offsetLeft: 0, pageTop: 0 });
const agregar = vv.addEventListener.bind(vv), quitarEsc = vv.removeEventListener.bind(vv);
const activos = new Set();
vv.addEventListener = (t, f, o) => { if (t === 'resize' && !activos.has(f)) { activos.add(f); escuchas++; } agregar(t, f, o); };
vv.removeEventListener = (t, f, o) => { if (t === 'resize' && activos.delete(f)) escuchas--; quitarEsc(t, f, o); };
let conVV = true;
Object.defineProperty(w, 'visualViewport', { get: () => (conVV ? vv : undefined), configurable: true });
// El teclado sube: el alto visible se achica y avisa
const subirTeclado = (alto = 450) => { vv.height = alto; vv.dispatchEvent(new w.Event('resize')); };
const sinTeclado = () => { vv.height = ALTO; vv.scale = 1; vv.offsetTop = 0; };

// Lugar del campo en la pantalla (jsdom no calcula el layout)
let campoTop = 600;
const ALTO_CAMPO = 70;
const rectOriginal = w.HTMLElement.prototype.getBoundingClientRect;
w.HTMLElement.prototype.getBoundingClientRect = function () {
  if (this.classList?.contains('popover-cantidad')) return { top: campoTop, bottom: campoTop + ALTO_CAMPO, left: 0, right: 200, width: 200, height: ALTO_CAMPO };
  return rectOriginal.call(this);
};
// scrollIntoView: se anota quien y como
const llevados = [];
for (const k of ['Element', 'HTMLElement']) w[k].prototype.scrollIntoView = function (o) { llevados.push({ el: this, o }); };

// ---------- catalogo, sesion ----------
const catalogo = { P001: { name: 'Articulo P001', category: 'x', bulk: 1, prices: { D: 100, E: 90, F: 80 } } };
globalThis.fetch = async () => ({ ok: true, json: async () => catalogo });
w.productManager = { getProduct: s => (catalogo[s] ? { nombre: catalogo[s].name, bulto: 1, precios: catalogo[s].prices, precio: 100 } : null) };
sessionStorage.setItem('authRol', 'vendedor_estandar');
sessionStorage.setItem('authToken', 't');
w.menuFuncionalidades = { usuarioActual: { clave: 'V1', rol: 'vendedor_estandar' } };
w.Precios = { getClienteVista: () => ({ cuenta: '7', lista: 'D', nombre: 'Cliente 7' }), precioLista: () => 100 };
w.Api = { llamar: async () => ({ ok: true }), llamarEnSegundoPlano: async () => ({ ok: true }) };

await importar('carrito.js');
await tick();
const C = w.Carrito;
const Q = s => document.querySelector(s);
const popover = () => Q('.popover-cantidad');

// Abre el campo con un clic en el icono, como lo manda el navegador. puntero:
// 'mouse', 'touch', 'pen', '' (Enter desde el teclado) o undefined (no lo informa)
function abrir(puntero) {
  popover()?.remove();
  Q('.tarjeta .btn-carrito')?.remove();
  C.ponerIcono(Q('.tarjeta .precio'), 'P001');
  const ev = new w.MouseEvent('click', { bubbles: true, cancelable: true });
  if (puntero !== undefined) Object.defineProperty(ev, 'pointerType', { value: puntero });
  Q('.tarjeta .btn-carrito').dispatchEvent(ev);
  return !!popover();
}
const llevadosCampo = () => llevados.filter(x => x.el === popover() || x.el?.classList?.contains('popover-cantidad'));

// Prepara un caso: sin teclado, campo en su lugar, nada anotado
async function caso(opc = {}) {
  // Que termine la espera del caso anterior (sus temporizadores sueltos no hacen
  // nada: su campo ya no esta en la pagina)
  popover()?.remove();
  for (let i = 0; i < 100 && escuchas > 0; i++) await dormir(20);
  sinTeclado();
  conVV = opc.conVV ?? true;
  anchoPx = opc.ancho ?? 400;
  punteroPrincipal = opc.principal ?? 'coarse';
  campoTop = opc.campoTop ?? 600;
  llevados.length = 0;
}

// 1. Computadora con mouse: no se mueve, aunque el alto visible se achique
await caso({ ancho: 1280, principal: 'fine' });
ver('1 (premisa) se abre el campo con un clic de mouse', abrir('mouse'));
await dormir(400);
subirTeclado();
await dormir(600);
ver('1 con el mouse no se desplaza (ni a los 300 ms ni con el alto visible achicado)', llevados.length === 0, String(llevados.length));
ver('1 ... y no queda escuchando el alto visible', escuchas === 0, String(escuchas));

// 2. Enter desde el teclado de la computadora: el clic llega sin pointerType ('')
await caso({ ancho: 1280, principal: 'fine' });
abrir('');
subirTeclado();
await dormir(600);
ver('2 abierto con Enter (pointerType vacio): no se desplaza', llevados.length === 0, String(llevados.length));

// 3. Toque sin teclado en pantalla (notebook tactil con teclado fisico)
await caso({ ancho: 1280, principal: 'fine' });
abrir('touch');
await dormir(1700);
ver('3 toque sin teclado en pantalla: no se desplaza', llevados.length === 0, String(llevados.length));
ver('3 ... y a los 1,5 s deja de escuchar', escuchas === 0, String(escuchas));

// 4. Celular: el teclado sube a los 500 ms y tapa el campo
await caso();
abrir('touch');
await dormir(320);
ver('4 a los 300 ms, sin teclado todavia, no se desplaza', llevados.length === 0, String(llevados.length));
ver('4 ... mientras espera escucha el alto visible (una vez)', escuchas === 1, String(escuchas));
await dormir(180);
subirTeclado(450);   // lo visible llega a 450; el campo esta en 600-670
await tick();
ver('4 sube el teclado y tapa el campo: se desplaza una vez', llevadosCampo().length === 1 && llevados.length === 1, String(llevados.length));
ver('4 ... el mismo desplazamiento de siempre (suave, al medio)', llevados[0]?.o?.behavior === 'smooth' && llevados[0]?.o?.block === 'center',
  JSON.stringify(llevados[0]?.o));
ver('4 ... y deja de escuchar enseguida', escuchas === 0, String(escuchas));
subirTeclado(430);   // el teclado termina de acomodarse: no se mueve otra vez
await dormir(300);
ver('4 ... otro cambio del alto visible no lo mueve de nuevo', llevados.length === 1, String(llevados.length));

// 5. El teclado sube pero el campo ya se ve (el iPhone lo acomodo solo)
await caso({ campoTop: 200 });
abrir('touch');
await dormir(400);
subirTeclado(450);
await dormir(300);
ver('5 el teclado sube y el campo igual se ve: no se desplaza', llevados.length === 0, String(llevados.length));
// El telefono corre la vista (offsetTop) y el campo queda por encima de lo visible
await caso({ campoTop: 100 });
abrir('touch');
vv.offsetTop = 300;
subirTeclado(450);
await tick();
ver('5 ... si la vista se corrio y el campo quedo arriba, fuera de lo visible, se desplaza', llevados.length === 1, String(llevados.length));

// 6. El teclado ya estaba abierto (se paso de una tarjeta a otra)
await caso();
vv.height = 450;
abrir('touch');
await dormir(150);
ver('6 teclado ya abierto: antes de los 300 ms no se mueve', llevados.length === 0, String(llevados.length));
await dormir(250);
ver('6 ... a los 300 ms se desplaza', llevados.length === 1, String(llevados.length));
ver('6 ... y deja de escuchar', escuchas === 0, String(escuchas));

// 7. Zoom con los dedos: el alto visible se achica a la mitad pero no es un teclado
await caso();
abrir('touch');
vv.scale = 2;
subirTeclado(400);   // 400 x 2 = 800: lo mismo que la pantalla
await dormir(500);
ver('7 zoom (alto 400 con escala 2): no cuenta como teclado, no se desplaza', llevados.length === 0, String(llevados.length));
ver('7 ... _hayTeclado dice que no', C._hayTeclado() === false);
vv.scale = 1;
ver('7 ... y sin zoom, con el mismo alto, dice que si', C._hayTeclado() === true);

// 8. El teclado sube despues de 1,5 s: ya no se mueve
await caso();
abrir('touch');
await dormir(1600);
ver('8 a los 1,5 s dejo de escuchar', escuchas === 0, String(escuchas));
subirTeclado(450);
await dormir(300);
ver('8 ... el teclado que sube despues no lo mueve', llevados.length === 0, String(llevados.length));

// 9. Se cierra el campo antes de que suba el teclado
await caso();
abrir('touch');
await dormir(100);
popover().querySelector('.input-cantidad').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape' }));
ver('9 (premisa) el campo se cerro', !popover());
await dormir(300);
subirTeclado(450);
await dormir(300);
ver('9 campo cerrado: no se desplaza nada', llevados.length === 0, String(llevados.length));
await dormir(1000);
ver('9 ... y deja de escuchar', escuchas === 0, String(escuchas));

// 10. Notebook tactil, con el dedo, y aparece el teclado de Windows: el puntero
// principal del equipo dice "fine", pero el toque cuenta
await caso({ ancho: 1280, principal: 'fine', campoTop: 700 });
abrir('touch');
await dormir(400);
subirTeclado(500);
await tick();
ver('10 notebook tactil con el dedo y teclado de Windows: se desplaza', llevados.length === 1, String(llevados.length));
// El lapiz tambien abre el teclado en pantalla
await caso({ ancho: 1280, principal: 'fine', campoTop: 700 });
abrir('pen');
await dormir(400);
subirTeclado(500);
await tick();
ver('10 ... con el lapiz, igual', llevados.length === 1, String(llevados.length));

// 11. Un navegador que no informa pointerType: queda la regla del teclado
await caso();
abrir(undefined);
await dormir(400);
subirTeclado(450);
await tick();
ver('11 sin pointerType y con teclado que tapa: se desplaza', llevados.length === 1, String(llevados.length));
await caso({ ancho: 1280, principal: 'fine' });
abrir(undefined);
await dormir(1700);
ver('11 ... sin pointerType y sin teclado: no se desplaza', llevados.length === 0, String(llevados.length));

// 12. Navegador sin visualViewport: como antes, solo en pantalla angosta y sin mouse
await caso({ conVV: false });
abrir('touch');
await dormir(150);
ver('12 sin visualViewport, angosta, con el dedo: antes de los 300 ms no', llevados.length === 0, String(llevados.length));
await dormir(250);
ver('12 ... a los 300 ms se desplaza, como antes', llevados.length === 1 && llevados[0]?.o?.block === 'center', String(llevados.length));
await caso({ conVV: false, ancho: 1280, principal: 'fine' });
abrir('touch');
await dormir(500);
ver('12 sin visualViewport, ancha: no se desplaza', llevados.length === 0, String(llevados.length));
await caso({ conVV: false });
abrir('mouse');
await dormir(500);
ver('12 sin visualViewport, con el mouse: no se desplaza', llevados.length === 0, String(llevados.length));
await caso({ conVV: false });
abrir('touch');
popover()?.remove();
await dormir(500);
ver('12 sin visualViewport, el campo cerrado antes: no se desplaza', llevados.length === 0, String(llevados.length));

// 13. El campo se abre igual que hoy: foco y seleccion en la cantidad, el OK anda
await caso({ ancho: 1280, principal: 'fine' });
abrir('mouse');
const inp = popover()?.querySelector('.input-cantidad');
ver('13 el campo tiene el foco', document.activeElement === inp);
ver('13 ... con el campo, el OK y los avisos de siempre', !!popover().querySelector('.btn-ok-cantidad') &&
  !!popover().querySelector('.aviso-promo') && !!popover().querySelector('.aviso-otros') && !!popover().querySelector('.aviso-ya-pediste'));
inp.value = '3';
popover().querySelector('.btn-ok-cantidad').click();
ver('13 ... OK agrega al carrito y cierra el campo', C.cantidadDe('P001') === 3 && !popover(), String(C.cantidadDe('P001')));

// 14. La funcion directa (lo que usan las demostraciones)
await caso();
const suelto = document.createElement('div');
suelto.className = 'popover-cantidad';
document.body.appendChild(suelto);
vv.height = 450;
C._subirSobreTeclado(suelto, 'mouse');
await dormir(400);
ver('14 _subirSobreTeclado con el mouse no hace nada', llevados.length === 0 && escuchas === 0);
C._subirSobreTeclado(suelto, 'touch');
await dormir(400);
ver('14 ... con el dedo y teclado que tapa, desplaza', llevados.length === 1, String(llevados.length));
suelto.remove();

for (let i = 0; i < 100 && escuchas > 0; i++) await dormir(20);
ver('fin: ningun escucha quedo colgado', escuchas === 0, String(escuchas));
console.log(`${ok}/${ok + fallas} pruebas bien`);
process.exit(fallas ? 1 : 0);
