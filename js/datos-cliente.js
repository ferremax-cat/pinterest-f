/**
 * DATOS DEL CLIENTE, LEIDOS EN CADA CARGA DEL CATALOGO
 *
 * El login guarda en localStorage (clientData) la lista de precios, el nombre,
 * los rubros, el grupo y los destacados de quien entra. El catalogo entra
 * directo con esa copia (por ejemplo, desde un icono en la pantalla de inicio),
 * asi que sin esto la copia valia para siempre: un cliente que cambio de lista
 * seguia armando pedidos con la vieja (APP-1713, 01/12/2026).
 *
 * Criterio del dueño: los precios son los correctos o no estan. Por eso:
 * - en cada carga se leen clientes_permisos.json y grupos_clientes.json (y
 *   catalogo_grupos.json solo si cambio el grupo), siempre preguntando al
 *   servidor (no-cache: 304 si no hubo publicacion, nunca la copia de hasta 10
 *   minutos de GitHub Pages), y lo leido reemplaza a lo guardado;
 * - si la lectura falla, NO se usa la copia guardada: el catalogo muestra
 *   "no disponible" con Reintentar (catalogoNoDisponible, la misma pantalla
 *   que usa catalogo.html si falla productos.json);
 * - si la lectura salio bien y la cuenta ya no esta en el archivo (dada de
 *   baja), se borra clientData y se va a login.html. Un error de red nunca
 *   saca a nadie.
 * Los datos de la cuenta se arman igual que en el login (loginManager.js:
 * validateClient, loadClientConfig y processLogin): datosDeCuenta.
 * Los registros de fallo no llevan la cuenta: para un cliente es su clave.
 */
import { registrarFallo } from './registro-fallos.js';

const RUTAS = {
  permisos: './json/clientes_permisos.json',
  grupos: './json/grupos_clientes.json',
  catalogoGrupos: './json/catalogo_grupos.json'
};
const LISTAS = ['D', 'E', 'F'];
const ID_PANTALLA = 'catalogo-no-disponible';

// La navegacion pasa por aca para que las pruebas puedan verla (jsdom no navega)
export const navegar = {
  a: url => window.location.replace(url),
  recargar: () => window.location.reload()
};

const esObjeto = x => !!x && typeof x === 'object' && !Array.isArray(x);

function leerGuardado() {
  try { return JSON.parse(localStorage.getItem('clientData') || 'null'); } catch (e) { return null; }
}

/** Error con el archivo que fallo, para la pantalla y el registro */
function fallo(archivo, causa) {
  const e = new Error(String((causa && causa.message) || causa || 'error'));
  e.archivo = archivo.replace(/^\.\/json\//, '');
  return e;
}

/** Un JSON del servidor, siempre revalidado. Lanza fallo(ruta) si no llega bien */
async function bajar(ruta) {
  let r;
  try { r = await fetch(ruta, { cache: 'no-cache' }); } catch (e) { throw fallo(ruta, e); }
  if (!r || !r.ok) throw fallo(ruta, 'HTTP ' + (r ? r.status : '?'));
  try { return await r.json(); } catch (e) { throw fallo(ruta, e); }
}

/** Grupos de la cuenta, como loadClientConfig: la cuenta como numero, en cualquier parte de "a.b.c" */
function gruposDe(cuenta, grupos) {
  const numero = Number(cuenta).toString();
  return Object.entries(grupos)
    .filter(([, cuentas]) => Array.isArray(cuentas) && cuentas.some(acc => String(acc).split('.').includes(numero)))
    .map(([nombre]) => nombre);
}

/**
 * Los datos de una cuenta, armados igual que el login (pura, sin red).
 * permisos: clientes_permisos.json; grupos: grupos_clientes.json ({ groups });
 * catalogoGrupos: catalogo_grupos.json, o null para no calcular productCodes.
 * Devuelve null si la cuenta no esta en permisos.
 */
export function datosDeCuenta(cuenta, permisos, grupos, catalogoGrupos) {
  const c = String(cuenta).trim();
  const e = permisos[c];
  if (!e) return null;
  const groups = gruposDe(c, grupos.groups);
  const datos = {
    account: c,
    name: e.name,
    categories: String(e.categories).split(',').map(x => x.trim()),
    priceList: e.priceList,
    groups
  };
  if (catalogoGrupos) datos.productCodes = catalogoGrupos[groups[0]] || [];
  return datos;
}

/**
 * Lee los archivos y arma los datos de la cuenta. gruposGuardados: los de la
 * copia guardada; si el primero cambio, tambien se lee catalogo_grupos.json.
 * Devuelve { estado: 'ok', datos, cambioGrupo } o { estado: 'baja' }. Lanza
 * fallo(archivo) si algo no se pudo leer o no tiene la forma esperada.
 */
export async function leer(cuenta, gruposGuardados) {
  const [permisos, grupos] = await Promise.all([bajar(RUTAS.permisos), bajar(RUTAS.grupos)]);
  if (!esObjeto(permisos)) throw fallo(RUTAS.permisos, 'formato inesperado');
  if (!esObjeto(grupos) || !esObjeto(grupos.groups)) throw fallo(RUTAS.grupos, 'formato inesperado');
  const c = String(cuenta).trim();
  if (!Object.prototype.hasOwnProperty.call(permisos, c)) return { estado: 'baja' };
  const e = permisos[c];
  if (!esObjeto(e) || LISTAS.indexOf(e.priceList) < 0 || typeof e.categories !== 'string') {
    throw fallo(RUTAS.permisos, 'entrada de la cuenta incompleta');
  }
  const primero = gruposDe(c, grupos.groups)[0];
  const cambioGrupo = primero !== (Array.isArray(gruposGuardados) ? gruposGuardados[0] : undefined);
  let catalogoGrupos = null;
  if (cambioGrupo) {
    catalogoGrupos = await bajar(RUTAS.catalogoGrupos);
    if (!esObjeto(catalogoGrupos)) throw fallo(RUTAS.catalogoGrupos, 'formato inesperado');
  }
  return { estado: 'ok', datos: datosDeCuenta(c, permisos, grupos, catalogoGrupos), cambioGrupo };
}

/**
 * Pantalla de catalogo no disponible: tapa la pagina entera (no queda ningun
 * precio a la vista) y ofrece Reintentar, que recarga. Queda registrado una
 * vez por sesion, con el archivo y el error, sin la cuenta. archivo:
 * 'clientes_permisos.json', 'productos.json', etc.
 */
export function catalogoNoDisponible(archivo, error) {
  try {
    registrarFallo('carga_catalogo_fallida',
      `${archivo}: ${String((error && error.message) || error || 'error').slice(0, 200)}`, 'sin clave');
  } catch (e) {
    console.warn('[DatosCliente] No se pudo registrar el fallo:', e);
  }
  if (document.getElementById(ID_PANTALLA)) return;
  const div = document.createElement('div');
  div.id = ID_PANTALLA;
  div.setAttribute('role', 'alert');
  div.style.cssText = 'position:fixed;inset:0;z-index:100000;display:flex;flex-direction:column;align-items:center;' +
    'justify-content:center;gap:16px;padding:24px;background:#fff;color:#222;text-align:center;font:16px/1.4 sans-serif';
  const p = document.createElement('p');
  p.textContent = 'No se pudo cargar el catálogo. Revisá la conexión y tocá Reintentar.';
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = 'Reintentar';
  b.style.cssText = 'padding:12px 28px;font-size:16px;border-radius:8px;border:0;background:#c0392b;color:#fff';
  b.addEventListener('click', () => navegar.recargar());
  div.append(p, b);
  document.body.appendChild(div);
}

/**
 * productos.json es tan obligatorio como los datos del cliente: espera la
 * descarga ya lanzada (datos-catalogo.js, la misma que usa productManager) y,
 * si fallo, muestra la pantalla de no disponible. true: el catalogo sigue
 */
export async function productosDisponibles(descarga) {
  try {
    await descarga;
    return true;
  } catch (e) {
    catalogoNoDisponible('productos.json', e);
    return false;
  }
}

/**
 * Lectura de la cuenta guardada al importar el modulo: arranca antes que el
 * resto de la pagina. Nunca rechaza: { estado: 'ok'|'baja'|'error'|'sin_cuenta', ... }
 */
function comenzar() {
  const g = leerGuardado();
  const cuenta = String((g && g.account) || '').trim();
  if (!cuenta) return Promise.resolve({ estado: 'sin_cuenta' });
  return leer(cuenta, g.groups).then(r => ({ ...r, cuenta }), error => ({ estado: 'error', cuenta, error }));
}

let lectura = typeof localStorage !== 'undefined' ? comenzar() : null;

/**
 * Refresca clientData con lo leido. true: el catalogo puede seguir (o no hay
 * cuenta guardada y catalogo.html manda al login como siempre). false: el
 * catalogo no sigue (pantalla de no disponible, baja o recarga).
 */
export async function refrescarCliente() {
  const r = await (lectura || comenzar());
  lectura = null;   // una segunda llamada vuelve a leer
  if (r.estado === 'sin_cuenta') return true;
  if (r.estado === 'error') {
    catalogoNoDisponible(r.error && r.error.archivo ? r.error.archivo : 'datos del cliente', r.error);
    return false;
  }
  // Releer: otra pestaña pudo entrar con otra cuenta mientras se leia
  const ahora = leerGuardado();
  if (!ahora || String(ahora.account).trim() !== r.cuenta) {
    navegar.recargar();
    return false;
  }
  if (r.estado === 'baja') {
    localStorage.removeItem('clientData');
    navegar.a('login.html');
    return false;
  }
  const d = r.datos;
  const nuevo = { ...ahora, name: d.name, categories: d.categories, priceList: d.priceList, groups: d.groups };
  if (r.cambioGrupo) {
    nuevo.productCodes = d.productCodes;
    delete nuevo.productCodesHuella;   // destacados.js no la da por buena
  }
  try {
    localStorage.setItem('clientData', JSON.stringify(nuevo));
  } catch (e) {
    catalogoNoDisponible('clientData', e);
    return false;
  }
  return true;
}

// Para revisar desde la consola
if (typeof window !== 'undefined') window.DatosCliente = { refrescarCliente, leer, datosDeCuenta, catalogoNoDisponible, productosDisponibles };
