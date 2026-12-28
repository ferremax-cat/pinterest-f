// PRUEBA DEL REACOMODO DE LAS BARRAS CUANDO CAMBIA EL ALTO DEL NAV (tanda 11b,
// primera parte), con jsdom y el js/salud-financiera.js real.
// La barra del cliente se ubica debajo del nav midiendo su alto
// (acomodarBarraInfo). Hasta ahora eso pasaba al mostrar u ocultar la barra, al
// abrir el detalle, al girar el telefono y cuando aparece la barra de busqueda.
// Ahora tambien cuando el nav cambia de alto sin que cambie la ventana (un icono
// que aparece tarde), con un ResizeObserver. Se comprueba:
// - que reaccione solo a un cambio de ALTO del nav; la primera medida tambien
//   acomoda (tanda 11b, parte 3: sin cliente nadie mas ubica el catalogo);
// - que comparta la espera con 'resize' (girar el telefono acomoda una vez);
// - que un caso que intenta armar un bucle (cada acomodo cambia el alto del
//   nav) se corte solo: como mucho 6 acomodos y deja de observar;
// - que sin ResizeObserver todo quede como antes, con las mismas llamadas;
// - (parte 3) que alternar P.L/P.V seguido, con toques del usuario, no corte el
//   observador, y que sin barras, en celular, el catalogo arranque a 2 px del
//   borde de abajo del nav (en la computadora, sin padding propio, como hoy).
// ResizeObserver es falso (las medidas se pasan a mano: jsdom no calcula el
// layout) y acomodarBarraInfo se cuenta envolviendola: es una funcion global
// del script clasico, asi que las llamadas por su nombre pasan por el envoltorio.
// Uso, desde la raiz del proyecto: node test/pedidos/prueba_reacomodo_nav.mjs
import { readFileSync } from 'fs';
import { join } from 'path';
import { JSDOM, RAIZ } from './preparar.mjs';

let ok = 0, fallas = 0;
const ver = (nombre, cond, extra = '') => { if (cond) ok++; else { fallas++; console.log('FALLA:', nombre, extra); } };
process.on('uncaughtException', e => { console.log('FALLA: la prueba se corto con un error de JavaScript:', e?.stack || e); console.log(`${ok}/${ok + fallas + 1} pruebas bien`); process.exit(1); });
process.on('unhandledRejection', e => { console.log('FALLA: promesa rechazada sin atender:', e?.stack || e); console.log(`${ok}/${ok + fallas + 1} pruebas bien`); process.exit(1); });
const dormir = ms => new Promise(r => setTimeout(r, ms));

const SCRIPT = readFileSync(join(RAIZ, 'js', 'salud-financiera.js'), 'utf8');
const HTML = readFileSync(join(RAIZ, 'catalogo.html'), 'utf8');
// El marcado real del nav y de las dos barras
const NAV = HTML.slice(HTML.indexOf('<nav>'), HTML.indexOf('</nav>') + 6);
const BARRAS = HTML.slice(HTML.indexOf('<!-- Barra de Salud Financiera -->'), HTML.indexOf('<!-- Menú de Funcionalidades -->'));

/** ResizeObserver falso: guarda lo observado y dispara a mano */
function instalarRO(w) {
  w.__ros = [];
  w.ResizeObserver = class {
    constructor(cb) { this.cb = cb; this.obs = []; this.desconectado = false; w.__ros.push(this); }
    observe(t) { this.obs.push(t); }
    unobserve(t) { this.obs = this.obs.filter(x => x !== t); }
    disconnect() { this.desconectado = true; this.obs = []; }
    // alto: el del borde (borderBoxSize); conCaja false: navegador sin borderBoxSize
    disparar(alto, ancho = 390, conCaja = true) {
      if (this.desconectado || !this.obs.length) return;
      this.cb([{ target: this.obs[0], contentRect: { height: alto - 16, width: ancho - 16 },
        borderBoxSize: conCaja ? [{ blockSize: alto, inlineSize: ancho }] : undefined }], this);
    }
  };
}

/** Pagina con el script real; conRO: con ResizeObserver (falso) o sin;
 *  celular: si se da, matchMedia responde eso (jsdom no trae matchMedia) */
function pagina(conRO, celular) {
  const avisos = [];
  const dom = new JSDOM(`<!doctype html><html><body>${NAV}${BARRAS}
    <section class="gallery-container"></section>
    <script>${SCRIPT}</script></body></html>`, {
    runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(w) {
      if (conRO) instalarRO(w); else delete w.ResizeObserver;
      if (celular !== undefined) w.matchMedia = q => ({ matches: celular, media: q, addEventListener() {}, removeEventListener() {} });
      w.console.log = () => {};
      w.console.warn = (...a) => avisos.push(a.join(' '));
    }
  });
  const w = dom.window;
  const p = { w, avisos, llamadas: 0, alLlamar: null };
  const original = w.acomodarBarraInfo;
  w.acomodarBarraInfo = function () { p.llamadas++; if (p.alLlamar) p.alLlamar(); return original.apply(this, arguments); };
  p.ro = () => w.__ros?.[0];
  p.cerrar = () => w.close();
  return p;
}

const esperarListo = async p => { for (let i = 0; i < 50 && p.w.document.readyState !== 'complete'; i++) await dormir(10); await dormir(20); };

// ---------- 1. Se observa el nav, y la primera medida acomoda una vez ----------
{
  const p = pagina(true);
  await esperarListo(p);
  const ro = p.ro();
  ver('1 se crea un ResizeObserver', !!ro);
  ver('1 observa el nav, y nada mas', ro?.obs.length === 1 && ro.obs[0] === p.w.document.querySelector('nav'), ro?.obs.map(o => o.tagName).join());
  ro.disparar(168);
  await dormir(250);
  ver('1 la primera medida (la que llega al empezar a observar) acomoda una vez', p.llamadas === 1, p.llamadas);
  p.llamadas = 0;
  ro.disparar(168);
  await dormir(250);
  ver('1 el mismo alto otra vez no acomoda', p.llamadas === 0, p.llamadas);
  ro.disparar(168, 700);
  await dormir(250);
  ver('1 un cambio solo de ancho no acomoda', p.llamadas === 0, p.llamadas);

  // ---------- 2. Un cambio de alto acomoda una vez, a los 150 ms ----------
  ro.disparar(212);
  await dormir(60);
  ver('2 no acomoda antes de la espera', p.llamadas === 0, p.llamadas);
  await dormir(200);
  ver('2 un cambio de alto acomoda una vez', p.llamadas === 1, p.llamadas);

  // Varios cambios seguidos (iconos que llegan juntos): uno solo
  p.llamadas = 0;
  ro.disparar(168); await dormir(30); ro.disparar(212); await dormir(30); ro.disparar(256);
  await dormir(300);
  ver('2 tres cambios seguidos acomodan una sola vez', p.llamadas === 1, p.llamadas);

  // ---------- 3. Girar el telefono: resize y alto nuevo juntos, una vez ----------
  p.llamadas = 0;
  p.w.dispatchEvent(new p.w.Event('resize'));
  ro.disparar(120, 844);
  await dormir(300);
  ver('3 girar el telefono (resize + alto nuevo) acomoda una sola vez', p.llamadas === 1, p.llamadas);

  // Sin borderBoxSize (navegadores que solo dan contentRect): igual funciona
  p.llamadas = 0;
  ro.disparar(300, 390, false);
  await dormir(250);
  ver('3 sin borderBoxSize usa contentRect y acomoda', p.llamadas === 1, p.llamadas);
  ver('3 en el uso normal no hay avisos', p.avisos.length === 0, p.avisos.join(' | '));
  p.cerrar();
}

// ---------- 4. Un caso que intenta armar un bucle ----------
// Cada acomodo cambia el alto del nav (lo contrario de lo que pasa de verdad):
// el observador lo ve, acomoda, el alto vuelve a cambiar... Tiene que cortarse.
{
  const p = pagina(true);
  await esperarListo(p);
  const ro = p.ro();
  ro.disparar(168);
  let alto = 168;
  // Como el navegador: el aviso del observador llega en el cuadro siguiente
  p.alLlamar = () => { alto = alto === 168 ? 212 : 168; setTimeout(() => ro.disparar(alto), 16); };
  const inicio = Date.now();
  alto = 212;
  ro.disparar(alto);
  await dormir(2500);
  const enDos = p.llamadas;
  ver('4 el bucle se corta: como mucho 6 acomodos', enDos >= 1 && enDos <= 6, enDos);
  ver('4 deja de observar el nav', ro.desconectado === true);
  ver('4 avisa una sola vez en la consola', p.avisos.length === 1 && /cambia sin parar/.test(p.avisos[0]), p.avisos.join(' | '));
  await dormir(1500);
  ver('4 despues de cortarse no acomoda mas', p.llamadas === enDos, `${enDos} -> ${p.llamadas}`);
  // Queda como sin observador: lo de siempre sigue andando
  p.alLlamar = null;
  p.llamadas = 0;
  p.w.dispatchEvent(new p.w.Event('resize'));
  await dormir(250);
  ver('4 despues de cortarse, girar el telefono sigue acomodando', p.llamadas === 1, p.llamadas);
  ver('4 la pagina no quedo trabada (la prueba siguio en menos de 6 s)', Date.now() - inicio < 6000);
  p.cerrar();
}

// ---------- 5. Mismas llamadas que antes en los disparadores de siempre ----------
// mostrar, abrir el detalle, girar y la barra de busqueda: con y sin ResizeObserver
async function disparadores(conRO) {
  const p = pagina(conRO);
  await esperarListo(p);
  if (conRO) { p.ro().disparar(168); await dormir(250); }   // la primera medida, como en el navegador (acomoda una vez)
  const B = p.w.BarraSaludFinanciera;
  const cuenta = async (fn, ms) => { p.llamadas = 0; fn(); await dormir(ms); return p.llamadas; };
  const r = {
    mostrar: await cuenta(() => B.mostrar({ nombre: 'FERRETERIA EJEMPLO', pgProm3M: 1, comproMes: 1, saldoTotal: 1, pagoMes: 1, cupoMes: 1, ultOperacion: '01/01/2026' }), 200),
    detalle: await cuenta(() => B.toggleExpandir(), 500),
    girar: await cuenta(() => p.w.dispatchEvent(new p.w.Event('resize')), 250),
    busqueda: await cuenta(() => p.w.document.getElementById('barra-info-contextual').classList.add('visible'), 100),
    ocultar: await cuenta(() => B.ocultar(), 600)
  };
  r.avisos = p.avisos.length;
  p.cerrar();
  return r;
}
{
  const sin = await disparadores(false);
  const con = await disparadores(true);
  const esperado = { mostrar: 1, detalle: 1, girar: 1, busqueda: 1, ocultar: 2 };
  for (const k of Object.keys(esperado)) {
    ver(`5 sin ResizeObserver, ${k}: ${esperado[k]} llamada(s)`, sin[k] === esperado[k], JSON.stringify(sin));
    ver(`5 con ResizeObserver, ${k}: las mismas que sin`, con[k] === sin[k], JSON.stringify({ sin, con }));
  }
}

// ---------- 6. Sin ResizeObserver: nada se rompe ni se agrega ----------
{
  const p = pagina(false);
  await esperarListo(p);
  ver('6 sin ResizeObserver no hay error al cargar', typeof p.w.acomodarBarraInfo === 'function' && !!p.w.BarraSaludFinanciera);
  ver('6 sin ResizeObserver no se crea ningun observador del nav', !p.w.__ros && p.w.ResizeObserver === undefined);
  ver('6 sin ResizeObserver no hay avisos', p.avisos.length === 0, p.avisos.join(' | '));
  p.cerrar();
}

// ---------- 7. Alternar P.L/P.V seguido: cada toque cambia el alto ----------
// 10 cambios de alto, cada uno despues de un toque (pointerdown y change, como
// el dedo sobre el interruptor): no es un bucle, no se corta y sigue acomodando.
// Y la misma serie sin toques se corta, como el bucle de la seccion 4.
async function alternar(conToques, cada) {
  const p = pagina(true);
  await esperarListo(p);
  const ro = p.ro();
  ro.disparar(168); await dormir(250);
  p.llamadas = 0;
  const d = p.w.document;
  for (let i = 0; i < 10; i++) {
    if (conToques) { d.body.dispatchEvent(new p.w.Event('pointerdown', { bubbles: true })); d.body.dispatchEvent(new p.w.Event('change', { bubbles: true })); }
    ro.disparar(i % 2 ? 168 : 136);
    await dormir(cada);
  }
  await dormir(250);
  const r = { llamadas: p.llamadas, desconectado: ro.desconectado, avisos: p.avisos.length };
  // despues de la serie, un cambio mas sigue acomodando (si no se corto)
  p.llamadas = 0; ro.disparar(200); await dormir(250); r.despues = p.llamadas;
  p.cerrar();
  return r;
}
for (const cada of [120, 400]) {
  const con = await alternar(true, cada);
  ver(`7 10 toques cada ${cada} ms: no deja de observar`, con.desconectado === false, JSON.stringify(con));
  ver(`7 10 toques cada ${cada} ms: sin avisos`, con.avisos === 0, JSON.stringify(con));
  ver(`7 10 toques cada ${cada} ms: sigue acomodando despues`, con.despues === 1, JSON.stringify(con));
  ver(`7 10 toques cada ${cada} ms: acomoda en la serie`, cada === 400 ? con.llamadas === 10 : con.llamadas >= 1, JSON.stringify(con));
}
{
  const sin = await alternar(false, 120);
  ver('7 la misma serie sin toques (un bucle) se corta igual', sin.desconectado === true && sin.avisos === 1, JSON.stringify(sin));
}

// ---------- 8. Sin barras: el catalogo arranca debajo del nav real ----------
async function sinBarras(celular) {
  const p = pagina(true, celular);
  await esperarListo(p);
  const nav = p.w.document.querySelector('nav');
  nav.getBoundingClientRect = () => ({ top: 0, left: 0, right: 390, bottom: navAbajo, width: 390, height: navAbajo });
  let navAbajo = 136;
  p.w.acomodarBarraInfo();
  const r = { pl: p.w.document.body.style.paddingTop, prioridad: p.w.document.body.style.getPropertyPriority('padding-top') };
  navAbajo = 168; p.w.acomodarBarraInfo();
  r.pv = p.w.document.body.style.paddingTop;
  r.margenGaleria = p.w.document.querySelector('.gallery-container').style.marginTop;
  p.cerrar();
  return r;
}
{
  const cel = await sinBarras(true);
  ver('8 celular sin barras, nav de 136: el body arranca en 138', cel.pl === '138px', JSON.stringify(cel));
  ver('8 celular sin barras, nav de 168: el body arranca en 170 (lo de hoy)', cel.pv === '170px', JSON.stringify(cel));
  ver('8 celular sin barras: sin !important (le gana al CSS por ser del elemento)', cel.prioridad === '', JSON.stringify(cel));
  ver('8 celular sin barras: la galeria no recibe margen', cel.margenGaleria === '', JSON.stringify(cel));
  const pc = await sinBarras(false);
  ver('8 computadora sin barras: el body sin padding propio, como hoy', pc.pl === '' && pc.pv === '', JSON.stringify(pc));
  const viejo = await sinBarras(undefined);
  ver('8 sin matchMedia: como hoy', viejo.pl === '' && viejo.pv === '', JSON.stringify(viejo));
}

console.log(`${ok}/${ok + fallas} pruebas bien`);
process.exit(fallas ? 1 : 0);
