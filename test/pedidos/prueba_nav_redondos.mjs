// PRUEBA DE LOS ICONOS REDONDOS AGRUPADOS (tanda 11b, parte 2), con jsdom y los
// scripts REALES (carritos-pendientes.js, promo-panel.js, revision.js), con lo
// minimo simulado (Carrito, Promos, Api, sesion).
// - con el grupo .nav-redondos (el nav real de catalogo.html): los tres botones
//   adentro, en el orden en que se crean, ninguno suelto en el nav, y el margen
//   de cada uno (0 4px: 8 px entre iconos) como antes;
// - sin el grupo (un catalogo.html viejo): antes de .iconos, como antes; sin
//   .iconos: al final del nav, como antes;
// - el cliente solo ve promociones; el vendedor sin promociones, dos; al irse
//   todos, el grupo queda vacio de verdad (:empty, lo que lo oculta en el css);
// - catalogo.html: el grupo esta entre el buscador y .iconos, vacio, y la linea
//   real que inserta el interruptor lo deja antes del grupo (y antes de .iconos
//   si no hay grupo).
// Uso, desde la raiz del proyecto: node test/pedidos/prueba_nav_redondos.mjs
import { readFileSync } from 'fs';
import { join } from 'path';
import { RAIZ, JSDOM, prepararModulos } from './preparar.mjs';

const log = console.log.bind(console);
let ok = 0, fallas = 0;
const ver = (nombre, cond, extra = '') => { if (cond) ok++; else { fallas++; log('FALLA:', nombre, extra); } };
process.on('uncaughtException', e => { log('FALLA: la prueba se corto con un error de JavaScript:', e?.stack || e); log(`${ok}/${ok + fallas + 1} pruebas bien`); process.exit(1); });
process.on('unhandledRejection', e => { log('FALLA: promesa rechazada sin atender:', e?.stack || e); log(`${ok}/${ok + fallas + 1} pruebas bien`); process.exit(1); });
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };
for (const k of ['log', 'info', 'debug', 'warn']) console[k] = () => {};

const HTML = readFileSync(join(RAIZ, 'catalogo.html'), 'utf8').replace(/\r\n/g, '\n');
const NAV_REAL = HTML.slice(HTML.indexOf('<nav>'), HTML.indexOf('</nav>') + 6);
const NAV_SIN_GRUPO = '<nav><div class="input-container"><input type="text"></div><div class="iconos"><span id="menu-funcionalidades-trigger"></span></div></nav>';
const NAV_SIN_ICONOS = '<nav><div class="input-container"><input type="text"></div></nav>';
const IDS = ['btn-carritos', 'btn-promos', 'btn-revision'];

/**
 * Una pagina nueva con los tres scripts recien importados. Los relojes del
 * arranque de cada script (1,5 s, 1,8 s y 3 s) se guardan y se corren a mano,
 * en ese orden, para que el orden de creacion sea el de la app.
 */
async function montar(nav, o) {
  const importar = prepararModulos(['carritos-pendientes.js', 'promo-panel.js', 'revision.js']);
  const dom = new JSDOM(`<!doctype html><html><body>${nav}</body></html>`, { url: 'https://ferremax.test/catalogo.html' });
  const w = dom.window;
  for (const k of ['window', 'document', 'sessionStorage', 'localStorage', 'CustomEvent', 'Event', 'HTMLElement', 'Node', 'getComputedStyle'])
    globalThis[k] = k === 'window' ? w : w[k];
  const est = { rol: o.rol, carritos: o.carritos ?? [], promos: o.promos ?? [], pedidos: o.pedidos ?? [] };
  w.Carrito = { puedePedir: () => true, carritoHabilitado: () => true, carritosAbiertos: () => est.carritos, descartarViejos() {} };
  w.Promos = { promosActivas: () => est.promos };
  w.Api = { llamar: async () => ({ ok: true, pedidos: est.pedidos }) };
  w.Precios = { getClienteVista: () => null };
  w.menuFuncionalidades = { usuarioActual: { rol: o.rol } };
  sessionStorage.setItem('authRol', o.rol);
  sessionStorage.setItem('authToken', 'token-de-prueba');
  const relojes = [];
  const st = globalThis.setTimeout;
  globalThis.setTimeout = (f, ms) => { relojes.push({ f, ms }); return 0; };
  try { for (const m of ['carritos-pendientes.js', 'promo-panel.js', 'revision.js']) await importar(m); }
  finally { globalThis.setTimeout = st; }
  for (const r of relojes.sort((a, b) => a.ms - b.ms)) { r.f(); await tick(); }
  await tick();
  const Q = s => document.querySelector(s);
  return { w, est, Q, nav: Q('nav'), grupo: Q('nav .nav-redondos'),
    ids: el => [...el.children].filter(x => x.tagName === 'BUTTON').map(x => x.id),
    sueltos: () => [...Q('nav').children].filter(x => x.tagName === 'BUTTON').map(x => x.id),
    cambiarRol: async rol => { sessionStorage.setItem('authRol', rol); w.menuFuncionalidades.usuarioActual.rol = rol;
      document.dispatchEvent(new w.CustomEvent('cliente:cambio')); await w.Revision.consultarPendientes(); await tick(); } };
}
const VENDEDOR = { rol: 'vendedor_estandar', carritos: [{ cliente: '5001', items: 2, modificado: Date.now() }],
  promos: [{ sku: 'P1', vigencia: '2026-12-31' }], pedidos: [{ id: 'a', cliente: '5002', total: 100 }] };

// ---------- 1. catalogo.html: el grupo ----------
{
  const dom = new JSDOM(`<!doctype html><html><body>${NAV_REAL}</body></html>`);
  const d = dom.window.document;
  const g = d.querySelector('nav > .nav-redondos');
  ver('catalogo.html: el nav tiene el grupo .nav-redondos', !!g);
  ver('catalogo.html: el grupo esta despues del buscador', g?.previousElementSibling?.classList.contains('input-container'));
  ver('catalogo.html: el grupo esta antes de .iconos', g?.nextElementSibling?.classList.contains('iconos'));
  ver('catalogo.html: el grupo esta vacio (sin espacios: :empty aplica)', g && g.childNodes.length === 0 && g.matches(':empty'));
  ver('catalogo.html: un solo grupo', d.querySelectorAll('.nav-redondos').length === 1);
}

// ---------- 2. catalogo.html: la linea real que inserta el interruptor ----------
{
  const m = /navbar\.insertBefore\(toggleContainer, [^;]+\);/.exec(HTML);
  ver('catalogo.html: se encontro la linea que inserta el interruptor', !!m);
  const insertar = new Function('navbar', 'toggleContainer', 'iconos', m ? m[0] : '');
  for (const [nombre, nav] of [['con grupo', NAV_REAL], ['sin grupo', NAV_SIN_GRUPO]]) {
    const d = new JSDOM(`<!doctype html><html><body>${nav}</body></html>`).window.document;
    const navbar = d.querySelector('nav'), iconos = d.querySelector('.iconos');
    const t = d.createElement('div'); t.className = 'price-toggle-container';
    insertar(navbar, t, iconos);
    const siguiente = t.nextElementSibling;
    ver(`interruptor ${nombre}: queda despues del buscador`, t.previousElementSibling?.classList.contains('input-container'));
    ver(`interruptor ${nombre}: queda antes de ${nombre === 'con grupo' ? 'los iconos redondos' : '.iconos'}`,
      siguiente?.classList.contains(nombre === 'con grupo' ? 'nav-redondos' : 'iconos'), siguiente?.className);
  }
}

// ---------- 3. con el grupo: el vendedor con los tres ----------
{
  const p = await montar(NAV_REAL, VENDEDOR);
  ver('vendedor: los tres botones dentro del grupo', JSON.stringify(p.ids(p.grupo)) === JSON.stringify(IDS), JSON.stringify(p.ids(p.grupo)));
  ver('vendedor: ninguno suelto en el nav', p.sueltos().length === 0, JSON.stringify(p.sueltos()));
  ver('vendedor: el grupo sigue antes de .iconos', p.grupo.nextElementSibling?.classList.contains('iconos'));
  for (const id of IDS) {
    const b = p.Q('#' + id);
    ver(`vendedor: ${id} con su margen de siempre (0 4px)`, b?.style.margin === '0px 4px', b?.style.margin);
    ver(`vendedor: ${id} de 32 x 32 en su style`, b?.style.width === '32px' && b?.style.height === '32px');
  }
  ver('vendedor: el grupo no esta vacio', !p.grupo.matches(':empty'));
  // revision.js rearma el style en cada repintado: sigue adentro y con el margen
  await p.w.Revision.consultarPendientes(); await tick();
  ver('vendedor: tras repintar la bandeja sigue en el grupo y en su lugar', JSON.stringify(p.ids(p.grupo)) === JSON.stringify(IDS) && p.Q('#btn-revision').style.margin === '0px 4px');
  // se van: el rol pasa a cliente (sin bandeja ni pedidos a medio armar) y no quedan promociones
  await p.cambiarRol('cliente_estandar');
  ver('al pasar a cliente: queda solo promociones', JSON.stringify(p.ids(p.grupo)) === '["btn-promos"]', JSON.stringify(p.ids(p.grupo)));
  p.est.promos = [];
  document.dispatchEvent(new p.w.CustomEvent('carrito:cambio')); await tick();
  ver('sin promociones: el grupo queda vacio de verdad (:empty)', p.grupo.childNodes.length === 0 && p.grupo.matches(':empty'));
  ver('sin promociones: ningun boton en ninguna parte', IDS.every(id => !p.Q('#' + id)));
  // y vuelve una promocion: entra al grupo, no al nav
  p.est.promos = [{ sku: 'P2' }];
  document.dispatchEvent(new p.w.CustomEvent('promos:actualizadas')); document.dispatchEvent(new p.w.CustomEvent('carrito:cambio')); await tick();
  ver('vuelve una promocion: entra al grupo', JSON.stringify(p.ids(p.grupo)) === '["btn-promos"]' && p.sueltos().length === 0);
}

// ---------- 4. con el grupo: el cliente, y el vendedor sin promociones ----------
{
  const p = await montar(NAV_REAL, { rol: 'cliente_estandar', promos: [{ sku: 'P1' }] });
  ver('cliente: solo promociones, dentro del grupo', JSON.stringify(p.ids(p.grupo)) === '["btn-promos"]' && p.sueltos().length === 0, JSON.stringify(p.ids(p.grupo)));
}
{
  const p = await montar(NAV_REAL, { ...VENDEDOR, promos: [] });
  ver('vendedor sin promociones: dos, dentro del grupo', JSON.stringify(p.ids(p.grupo)) === '["btn-carritos","btn-revision"]' && p.sueltos().length === 0, JSON.stringify(p.ids(p.grupo)));
}
{
  const p = await montar(NAV_REAL, { rol: 'cliente_estandar', promos: [] });
  ver('cliente sin promociones: el grupo vacio (:empty)', p.grupo.matches(':empty') && p.sueltos().length === 0);
}

// ---------- 5. sin el grupo: como antes ----------
{
  const p = await montar(NAV_SIN_GRUPO, VENDEDOR);
  const ic = p.Q('.iconos');
  const antesDeIconos = []; for (let x = ic.previousElementSibling; x && x.tagName === 'BUTTON'; x = x.previousElementSibling) antesDeIconos.unshift(x.id);
  ver('sin grupo: los tres sueltos justo antes de .iconos, en orden de creacion', JSON.stringify(antesDeIconos) === JSON.stringify(IDS), JSON.stringify(antesDeIconos));
  ver('sin grupo: margen 0 4px como antes', IDS.every(id => p.Q('#' + id).style.margin === '0px 4px'));
  await p.cambiarRol('cliente_estandar');
  ver('sin grupo: al pasar a cliente, se van bandeja y carritos', !p.Q('#btn-revision') && !p.Q('#btn-carritos') && !!p.Q('#btn-promos'));
}
{
  const p = await montar(NAV_SIN_ICONOS, VENDEDOR);
  const ultimos = [...p.nav.children].slice(-3).map(x => x.id);
  ver('sin .iconos: los tres al final del nav, como antes', JSON.stringify(ultimos) === JSON.stringify(IDS), JSON.stringify(ultimos));
}

log(`${ok}/${ok + fallas} pruebas bien`);
process.exit(fallas ? 1 : 0);
