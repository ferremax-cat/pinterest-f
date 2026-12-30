/**
 * Ferremax API v2 - Login por endpoint con token firmado
 */

const PLANILLA_ID = '1U91v6CVHmlaF3wjRhxSpyxtvP6RE0YNicZHrNRVMso4';
const URL_EXEC = 'https://script.google.com/macros/s/AKfycbzuT4PB1Rqw935-AkjtMnd_nR0lR-bWQS56Dbvh-jVi-P-n0Kdca1Rez61DsYxc7f8/exec';

// Permisos por rol. Un rol que no figura en una lista no tiene ese permiso:
// asi, cualquier rol nuevo nace sin permisos hasta agregarlo aca
const ROLES_PEDIDO = ['admin', 'vendedor_estandar', 'cliente_estandar'];
const ROLES_IMPRIMIR = ['admin', 'vendedor_estandar', 'oficina'];
const ROLES_VER_TODOS = ['admin', 'oficina'];

const HORAS_VIGENCIA = 12;

// ---------- utilidades ----------

function responder(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getSecreto() {
  const props = PropertiesService.getScriptProperties();
  let s = props.getProperty('SECRETO_TOKEN');
  if (!s) {
    s = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('SECRETO_TOKEN', s);
  }
  return s;
}

function b64(str) {
  return Utilities.base64EncodeWebSafe(str).replace(/=+$/, '');
}

// ---------- token ----------

function firmar(payloadStr) {
  const bytes = Utilities.computeHmacSha256Signature(payloadStr, getSecreto());
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, '');
}

function crearToken(usuario) {
  const payload = {
    cod: usuario.codigo,
    usr: usuario.id,
    rol: usuario.rol,
    exp: Date.now() + HORAS_VIGENCIA * 3600 * 1000
  };
  const p = JSON.stringify(payload);
  return b64(p) + '.' + firmar(p);
}

function verificarToken(token) {
  if (!token || token.indexOf('.') === -1) return null;

  const partes = token.split('.');
  let payloadStr;
  try {
    payloadStr = Utilities.newBlob(
      Utilities.base64DecodeWebSafe(partes[0])
    ).getDataAsString();
  } catch (e) {
    return null;
  }

  if (firmar(payloadStr) !== partes[1]) return null;

  const payload = JSON.parse(payloadStr);
  if (Date.now() > payload.exp) return null;

  return payload;
}

// ---------- usuarios ----------

function buscarUsuario(clave) {
  const cache = CacheService.getScriptCache();
  let mapa = cache.get('usuarios_mapa');

  if (mapa) {
    mapa = JSON.parse(mapa);
  } else {
    const hoja = SpreadsheetApp.openById(PLANILLA_ID).getSheetByName('usuarios');
    const datos = hoja.getDataRange().getValues();
    mapa = {};
    for (let i = 1; i < datos.length; i++) {
      const clv = String(datos[i][1]).trim();
      if (!clv) continue;
      mapa[clv] = {
        codigo: String(datos[i][0]).trim(),
        id: clv,
        nombre: String(datos[i][2]).trim(),
        rol: String(datos[i][3]).trim(),
        activo: String(datos[i][4]).trim().toUpperCase() === 'SI'
      };
    }
    // 6 horas
    cache.put('usuarios_mapa', JSON.stringify(mapa), 21600);
  }

  const u = mapa[String(clave).trim()];
  if (!u || !u.activo) return null;
  return u;
}

// ---------- acciones ----------

function accionLogin(body) {
  const usuario = buscarUsuario(body.clave);

  if (!usuario) {
    Utilities.sleep(400);
    return responder({ ok: false, error: 'credenciales_invalidas' });
  }

  return responder({
    ok: true,
    nombre: usuario.nombre,
    rol: usuario.rol,
    codigo: usuario.codigo,
    token: crearToken(usuario),
    vence: Date.now() + HORAS_VIGENCIA * 3600 * 1000
  });
}

function accionValidar(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });
  return responder({ ok: true, rol: p.rol, usuario: p.usr, codigo: p.cod });
}

// ---------- finanzas ----------

function getFinanzasCliente(cuenta) {
  const cache = CacheService.getScriptCache();
  const clave = 'fin_' + cuenta;

  const guardado = cache.get(clave);
  if (guardado) return JSON.parse(guardado);

  const hoja = SpreadsheetApp.openById(PLANILLA_ID).getSheetByName('finanzas');
  const datos = hoja.getDataRange().getValues();

  for (let i = 1; i < datos.length; i++) {
    if (String(datos[i][0]).trim() !== String(cuenta).trim()) continue;

    const c = {
      cuenta: String(datos[i][0]).trim(),
      nombre: String(datos[i][1]).trim(),
      vendedor: String(datos[i][2]).trim(),
      saldoTotal: Number(datos[i][3]) || 0,
      comproMes: Number(datos[i][4]) || 0,
      pgProm3M: Number(datos[i][5]) || 0,
      pagoMes: Number(datos[i][6]) || 0,
      cupoMes: Number(datos[i][7]) || 0,
      ultOperacion: String(datos[i][8]).trim(),
      esRevendedor: String(datos[i][9]).trim().toUpperCase() === 'SI'
    };

    cache.put(clave, JSON.stringify(c), 3600);
    return c;
  }

  return null;
}

function accionFinanzas(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });

  const cuenta = String(body.cuenta || '').trim();
  if (!cuenta) return responder({ ok: false, error: 'falta_cuenta' });

  // Un cliente solo puede pedir SUS datos. El rol viene del token firmado,
  // no de lo que declare el navegador.
  if (p.rol === 'cliente_estandar' && cuenta !== String(p.usr)) {
    return responder({ ok: false, error: 'no_autorizado' });
  }

    const datos = getFinanzasCliente(cuenta);
  if (!datos) return responder({ ok: false, error: 'cliente_no_encontrado' });

  // Un vendedor solo ve SUS clientes. El codigo del vendedor viene del
  // token firmado y se compara con la columna Vendedor de la planilla.
  if (p.rol === 'vendedor_estandar' && datos.vendedor !== p.cod) {
    return responder({ ok: false, error: 'cliente_de_otro_vendedor' });
  }

  // cupoMes ya viene calculado desde el Excel: es el disponible
  const disponible = datos.cupoMes;

  // El cliente final no recibe el disponible ni el semaforo
  if (p.rol === 'cliente_estandar') {
    return responder({
      ok: true,
      cuenta: datos.cuenta,
      nombre: datos.nombre,
      saldoTotal: datos.saldoTotal,
      comproMes: datos.comproMes,
      pgProm3M: datos.pgProm3M,
      pagoMes: datos.pagoMes,
      cupoMes: datos.cupoMes,
      ultOperacion: datos.ultOperacion
    });
  }

  // Vendedor y admin: todo, mas el disponible
  return responder({
    ok: true,
    cuenta: datos.cuenta,
    nombre: datos.nombre,
    vendedor: datos.vendedor,
    saldoTotal: datos.saldoTotal,
    comproMes: datos.comproMes,
    pgProm3M: datos.pgProm3M,
    pagoMes: datos.pagoMes,
    cupoMes: datos.cupoMes,
    ultOperacion: datos.ultOperacion,
    esRevendedor: datos.esRevendedor,
    disponible: disponible
  });
}

function limpiarCacheFinanzas() {
  const cache = CacheService.getScriptCache();
  const hoja = SpreadsheetApp.openById(PLANILLA_ID).getSheetByName('finanzas');
  const datos = hoja.getRange(2, 1, hoja.getLastRow() - 1, 1).getValues();

  const claves = datos
    .map(f => String(f[0]).trim())
    .filter(Boolean)
    .map(c => 'fin_' + c);

  // removeAll acepta hasta 1000 claves por llamada
  for (let i = 0; i < claves.length; i += 500) {
    cache.removeAll(claves.slice(i, i + 500));
  }

  console.log('Cache de finanzas limpiada:', claves.length, 'clientes');
}


// ---------- configuracion ----------

function getConfig() {
  const cache = CacheService.getScriptCache();
  const guardado = cache.get('config_mapa');
  if (guardado) return JSON.parse(guardado);

  const hoja = SpreadsheetApp.openById(PLANILLA_ID).getSheetByName('config');
  const datos = hoja.getDataRange().getValues();
  const cfg = {};

  for (let i = 1; i < datos.length; i++) {
    const clave = String(datos[i][0]).trim();
    if (!clave) continue;
    cfg[clave] = String(datos[i][1]).trim();
  }

  cache.put('config_mapa', JSON.stringify(cfg), 3600);
  return cfg;
}

function accionConfig(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });

  const cfg = getConfig();

  return responder({
    ok: true,
    descuentosLinea: (cfg.descuentos_linea || '').split(/[,|]/).map(Number).filter(Boolean),
    descuentosTotal: (cfg.descuentos_total || '').split(/[,|]/).map(Number).filter(Boolean),
    descuentoRevendedor: Number(cfg.descuento_revendedor) || 0,
    observaciones: (cfg.observaciones || '').split('|').map(s => s.trim()).filter(Boolean),
    umbralAviso: Number(cfg.umbral_aviso) || 0,
    umbralBloqueo: Number(cfg.umbral_bloqueo) || 0,
    modoObservacion: String(cfg.modo_observacion).toUpperCase() === 'SI',
    // Observaciones de la hoja "observaciones": solo las activas. La lista de
    // texto de arriba (observaciones) queda para la app anterior
    catalogoObservaciones: getObservaciones().filter(o => o.activa).map(o => ({
      clave: o.clave, codigo: o.codigo, texto: o.texto, grupo: o.grupo, efecto: o.efecto
    })),
    // Entrega especial (170): quien entrega (config: repartidores) y quien hace
    // el recorrido (config: repartidores_recorrido, pide "despues de quien" en
    // un cliente nuevo). Sin las filas, listas vacias: la app usa los
    // vendedores y no pide "despues de quien"
    repartidores: siglasDe(cfg.repartidores),
    repartidoresRecorrido: siglasDe(cfg.repartidores_recorrido),
    // Cuentas que no se pueden elegir en "despues de quien": puentes y prueba
    cuentasNoElegibles: cuentasNoElegibles(),
    // Dias en que el reparto sale en dos viajes (config: dias_dos_viajes,
    // "lu,ju,sa"): ese dia, quien hace el recorrido pide viaje 1 o 2. Sin la
    // fila, lista vacia: no se pide
    diasDosViajes: diasDe(cfg.dias_dos_viajes)
  });
}

/** Lista de siglas de una celda de config ("RF, cs,JG|IS"): mayusculas, sin repetir, 1 a 4 letras */
function siglasDe(texto) {
  const res = [];
  String(texto || '').split(/[,|\s]+/).forEach(s => {
    const x = s.trim().toUpperCase();
    if (/^[A-Z]{1,4}$/.test(x) && res.indexOf(x) < 0) res.push(x);
  });
  return res;
}

/** Lista de dias de una celda de config ("lu, JU|sa"): minusculas, sin repetir, solo lu a sa */
function diasDe(texto) {
  const res = [];
  String(texto || '').split(/[,|\s]+/).forEach(s => {
    const x = s.trim().toLowerCase();
    if (DIAS_ENTREGA.indexOf(x) > 0 && res.indexOf(x) < 0) res.push(x);
  });
  return res;
}

/** Cuentas que no son un cliente al que se le entrega: las puente (altas) y la de prueba */
function cuentasNoElegibles() {
  const cp = cuentaPrueba();
  return cuentasAlta().concat(cp ? [cp] : []);
}

function limpiarCacheConfig() {
  // Tambien la lista de observaciones: se edita en la misma planilla
  CacheService.getScriptCache().removeAll(['config_mapa', 'obs_catalogo']);
  console.log('Cache de configuracion y observaciones limpiada');
  // Cuantas cuentas se leen en cada fila de cuentas (solo la cantidad, nunca
  // las cuentas). Una fila que Sheets convirtio en numero deja ademas su aviso
  // (cuentasDeFila, trampa 9)
  // clientes_mis_pedidos con "carrito": la cantidad real que queda leyendo
  // (las de clientes_carrito), no la palabra
  const cantidad = n => n + (n === 1 ? ' cuenta' : ' cuentas');
  console.log('clientes_carrito: ' + cantidad(cuentasCarrito().length) + ' · clientes_mis_pedidos: ' +
    cantidad(cuentasMisPedidos().length) + (misPedidosComoCarrito() ? ' (las de clientes_carrito)' : ''));
}

// ---------- observaciones del pedido ----------

const HOJA_OBS = 'observaciones';
const HOJA_PED_OBS = 'pedidos_observaciones';
// Columnas de pedidos_observaciones, en este orden: una fila por articulo
// (las observaciones sin articulos, una fila sin sku). detalle: el texto que
// arma el servidor con los datos de la observacion (la de entrega: "jueves 20/11 · RF")
const COLS_PED_OBS = ['id_pedido', 'fecha', 'cliente', 'numero', 'orden_obs', 'clave',
  'codigo', 'texto', 'grupo', 'efecto', 'lado', 'orden_item', 'sku', 'nombre',
  'cantidad', 'precio_lista', 'mecanismo', 'lista_aplicada', 'desc_linea_pct', 'precio_unitario', 'detalle'];
// Precio de la 117: mecanismos y descuentos que acepta (11,65 = -7% y ademas -5%)
const MECANISMOS_117 = ['lista_cliente', 'otra_lista', 'precio_libre'];
const DESC_117 = [0, 5, 7, 11.65];
// entrega: la entrega especial (dia y quien entrega). La app la reconoce por
// el efecto, no por el codigo; una sola fila activa (dejarUnaEntrega)
const EFECTOS_OBS = ['informativa', 'descuenta', 'suma', 'ajuste', 'entrega'];
const MAX_OBS = 20;
const MAX_ITEMS_OBS = 60;
// Entrega especial: dias por getUTCDay (0 = domingo, sin entrega) y rango de fechas
const DIAS_ENTREGA = ['do', 'lu', 'ma', 'mi', 'ju', 'vi', 'sa'];
const NOMBRES_DIA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MAX_DIAS_ENTREGA = 180;

function normalizarObs(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

/**
 * Lista de la hoja "observaciones" (codigo, texto, grupo, efecto, activa),
 * incluidas las inactivas: guardar_pedido las necesita para rechazarlas.
 * clave: el codigo, o el texto si no tiene (las de Condiciones).
 * Sin la hoja: lista vacia, y la app no ofrece las observaciones nuevas.
 */
function getObservaciones() {
  const cache = CacheService.getScriptCache();
  const guardado = cache.get('obs_catalogo');
  if (guardado) return JSON.parse(guardado);

  const lista = [];
  const hoja = SpreadsheetApp.openById(PLANILLA_ID).getSheetByName(HOJA_OBS);
  if (hoja) {
    const datos = hoja.getDataRange().getValues();
    const enc = datos[0].map(normalizarObs);
    const I = { codigo: enc.indexOf('codigo'), texto: enc.indexOf('texto'), grupo: enc.indexOf('grupo'),
                efecto: enc.indexOf('efecto'), activa: enc.indexOf('activa') };
    for (let i = 1; i < datos.length; i++) {
      const f = datos[i];
      const texto = I.texto >= 0 ? String(f[I.texto] || '').trim() : '';
      if (!texto) continue;
      const codigo = I.codigo >= 0 ? String(f[I.codigo] || '').trim() : '';
      const efecto = EFECTOS_OBS.indexOf(normalizarObs(f[I.efecto])) >= 0 ? normalizarObs(f[I.efecto]) : 'informativa';
      lista.push({
        clave: codigo || texto,
        codigo,
        texto,
        // Las de Mercaderia llevan articulos; las de Condiciones, nada mas. La
        // de entrega no lleva articulos: Condiciones aunque la hoja diga otra cosa
        grupo: efecto !== 'entrega' && normalizarObs(f[I.grupo]) === 'mercaderia' ? 'mercaderia' : 'condiciones',
        efecto,
        activa: I.activa < 0 || String(f[I.activa]).trim().toUpperCase() === 'SI'
      });
    }
  }
  dejarUnaEntrega(lista);
  cache.put('obs_catalogo', JSON.stringify(lista), 3600);
  return lista;
}

/**
 * El efecto entrega va en una sola fila activa: si hay mas, queda la primera
 * (en el orden de la hoja) y las demas pasan a inactivas, con aviso en el
 * registro. La app no las ofrece y guardar_pedido las rechaza
 */
function dejarUnaEntrega(lista) {
  let vista = false;
  lista.forEach(o => {
    if (o.efecto !== 'entrega' || !o.activa) return;
    if (vista) {
      o.activa = false;
      console.warn('Observaciones: mas de una fila activa con efecto entrega; se ignora la ' + o.clave);
    }
    vista = true;
  });
  return lista;
}

/**
 * Datos de la entrega especial que manda el navegador: { fecha: 'AAAA-MM-DD',
 * dia: 'lu'..'sa' (el boton que se toco) o '' (otra fecha), quien: sigla,
 * viaje?: 1 o 2, despuesDe?: cuenta }.
 * Aca, lo que no depende del dia de hoy ni de la config: una fecha real, nunca
 * un domingo, dia, si viene, el de la fecha, y viaje, si viene, 1 o 2
 * (entrega_viaje_invalido). El rango contra hoy (entregaEnRango) y si hace
 * falta el viaje (completarViaje) se controlan en guardar_pedido despues de
 * buscar el id: un reintento de un pedido ya guardado no se rechaza aunque la
 * fecha haya pasado o la config haya cambiado.
 * Devuelve { detalle: 'jueves 20/11 · RF', ms: la fecha en UTC, quien, viaje: 0, 1 o 2, despuesDe } o { error }
 */
function validarEntrega(ent) {
  if (!ent || typeof ent !== 'object') return { error: 'entrega_incompleta' };
  const fecha = String(ent.fecha || '').trim();
  const quien = String(ent.quien || '').trim().toUpperCase();
  const dia = String(ent.dia || '').trim().toLowerCase();
  if (!fecha || !/^[A-Z]{1,4}$/.test(quien)) return { error: 'entrega_incompleta' };

  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
  if (!m) return { error: 'entrega_fecha_invalida' };
  // Sin zona horaria: la fecha tal cual, en UTC
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(t);
  if (d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) {
    return { error: 'entrega_fecha_invalida' };
  }
  const n = d.getUTCDay();
  if (n === 0 || (dia && DIAS_ENTREGA[n] !== dia)) return { error: 'entrega_fecha_invalida' };
  // Viaje: sin dato es 0 (no se eligio); si viene, 1 o 2 (tambien en texto, "2")
  const sinViaje = ent.viaje === undefined || ent.viaje === null || ent.viaje === '';
  const viaje = sinViaje ? 0 : Number(ent.viaje);
  if (!sinViaje && viaje !== 1 && viaje !== 2) return { error: 'entrega_viaje_invalido' };
  return { detalle: NOMBRES_DIA[n] + ' ' + m[3] + '/' + m[2] + ' · ' + quien, ms: t, quien, viaje,
           // La cuenta de "despues de quien" tal cual (se controla en revisarEntrega)
           despuesDe: String(ent.despuesDe || '').trim() };
}

/**
 * La fecha de la entrega (ms, UTC, de validarEntrega) de ayer (margen por la
 * hora del celular) a hoy + MAX_DIAS_ENTREGA, con la hora de Argentina
 */
function entregaEnRango(ms) {
  const h = Utilities.formatDate(new Date(), 'America/Argentina/Buenos_Aires', 'yyyy-MM-dd').split('-').map(Number);
  const hoy = Date.UTC(h[0], h[1] - 1, h[2]);
  const DIA_MS = 86400000;
  return ms >= hoy - DIA_MS && ms <= hoy + MAX_DIAS_ENTREGA * DIA_MS;
}

/**
 * "Despues de quien" de una entrega (ent, la observacion validada): se pide
 * cuando el pedido es de un cliente nuevo (cuenta puente) y entrega quien
 * hace el recorrido (config: repartidores_recorrido). Si hace falta y la
 * cuenta es un cliente de la hoja finanzas (no puente ni de prueba), agrega
 * al detalle un segundo renglon "despues de: 949 FERRETERIA X", con el nombre
 * de la hoja, nunca el del navegador. Devuelve '' o el error
 * (entrega_falta_despues, entrega_despues_invalido). Sin hacer falta, ignora
 * lo que venga
 */
function completarDespues(ent, cuenta) {
  const pide = esCuentaAlta(cuenta) && siglasDe(getConfig().repartidores_recorrido).indexOf(ent.entregaQuien) >= 0;
  if (!pide) return '';
  const cta = ent.entregaDespues;
  if (!cta) return 'entrega_falta_despues';
  if (!/^\d{1,8}$/.test(cta) || cuentasNoElegibles().indexOf(cta) >= 0) return 'entrega_despues_invalido';
  const cli = getFinanzasCliente(cta);
  if (!cli || !cli.nombre) return 'entrega_despues_invalido';
  if (ent.detalle.indexOf('\n') < 0) ent.detalle += '\ndespués de: ' + cta + ' ' + cli.nombre;
  return '';
}

/**
 * Viaje de una entrega (ent, la observacion validada): se pide cuando el dia
 * de la semana DE LA FECHA (no el boton que se toco: una "otra fecha" que cae
 * en lunes tambien) esta en dias_dos_viajes y entrega quien hace el recorrido
 * (repartidores_recorrido), sea el cliente nuevo o no. Si hace falta y esta,
 * agrega " · V1" al primer renglon del detalle, junto a la sigla ("lunes 24/11
 * · IS · V1"); va antes que completarDespues, que agrega el segundo renglon.
 * Devuelve '' o 'entrega_falta_viaje'. Sin hacer falta, ignora lo que venga
 */
function completarViaje(ent) {
  const cfg = getConfig();
  const dia = DIAS_ENTREGA[new Date(ent.entregaMs).getUTCDay()];
  const pide = diasDe(cfg.dias_dos_viajes).indexOf(dia) >= 0 &&
    siglasDe(cfg.repartidores_recorrido).indexOf(ent.entregaQuien) >= 0;
  if (!pide) return '';
  if (!ent.entregaViaje) return 'entrega_falta_viaje';
  if (!ent.viajePuesto) {
    const renglones = ent.detalle.split('\n');
    renglones[0] += ' · V' + ent.entregaViaje;
    ent.detalle = renglones.join('\n');
    ent.viajePuesto = true;
  }
  return '';
}

/**
 * Controles de la entrega que dependen de hoy o de la config (se hacen en
 * guardar_pedido despues de buscar el id): la fecha en rango, la sigla en la
 * lista de repartidores (si la fila existe; si no, solo el formato, como
 * antes), el viaje y "despues de quien". Completa el detalle (el viaje antes,
 * en el primer renglon) y devuelve el primer error o ''
 */
function revisarEntrega(ent, cuenta) {
  const errViaje = completarViaje(ent);
  const errDespues = completarDespues(ent, cuenta);
  if (!entregaEnRango(ent.entregaMs)) return 'entrega_vencida';
  const lista = siglasDe(getConfig().repartidores);
  if (lista.length && lista.indexOf(ent.entregaQuien) < 0) return 'entrega_quien_invalido';
  return errViaje || errDespues;
}

/**
 * Observaciones de un pedido, validadas contra la hoja: texto, grupo y
 * efecto salen de la planilla, nunca del navegador. Del navegador se toman
 * solo la clave, los articulos (codigo, nombre y cantidad), el lado en la de
 * ajuste, el precio de lista actual (etapa 2) y, en la 117, el precio que
 * definio el vendedor. Devuelve { obs } o { error }.
 */
function validarObservaciones(entrada) {
  if (!entrada) return { obs: [] };
  if (!Array.isArray(entrada) || entrada.length > MAX_OBS) return { error: 'observaciones_invalidas' };

  const catalogo = {};
  getObservaciones().forEach(o => { catalogo[o.clave] = o; });

  const obs = [];
  for (let k = 0; k < entrada.length; k++) {
    const e = entrada[k] || {};
    const def = catalogo[String(e.clave || '').trim()];
    if (!def || !def.activa) return { error: 'observacion_inactiva' };

    // La entrega especial: una por pedido, con fecha y quien entrega
    let detalle = '', entrega = null;
    if (def.efecto === 'entrega') {
      if (obs.some(o => o.efecto === 'entrega')) return { error: 'entrega_repetida' };
      const ve = validarEntrega(e.entrega);
      if (ve.error) return ve;
      detalle = ve.detalle;
      entrega = { entregaMs: ve.ms, entregaQuien: ve.quien, entregaViaje: ve.viaje, entregaDespues: ve.despuesDe };
    }

    const items = [];
    if (def.grupo === 'mercaderia') {
      if (!Array.isArray(e.items) || !e.items.length || e.items.length > MAX_ITEMS_OBS) {
        return { error: 'observacion_sin_articulos' };
      }
      for (let j = 0; j < e.items.length; j++) {
        const it = e.items[j] || {};
        const sku = String(it.sku || '').trim().toUpperCase();
        const cantidad = Number(it.cantidad);
        if (!sku || !(cantidad > 0)) return { error: 'observacion_sin_cantidad' };
        const precio = Number(it.precioLista);
        const item = {
          sku,
          nombre: String(it.nombre || '').slice(0, 200),
          cantidad,
          // Lado solo en la de ajuste
          lado: def.efecto === 'ajuste' ? (it.lado === 'correspondia' ? 'correspondia' : 'facturado') : '',
          precioLista: precio > 0 ? Math.round(precio * 100) / 100 : '',
          mecanismo: '', listaAplicada: '', descLinea: '', precioUnitario: ''
        };
        // La 117: el precio que definio el vendedor es el final, sin el
        // descuento sobre el total. Un navegador sin actualizar no lo manda:
        // queda como antes (lista actual con el descuento del pedido)
        if (def.efecto === 'suma' && it.precio !== undefined) {
          const mec = String(it.mecanismo || '');
          const pu = Number(it.precio);
          const dsc = Number(it.descuentoLinea) || 0;
          if (MECANISMOS_117.indexOf(mec) < 0 || !(pu > 0) || DESC_117.indexOf(dsc) < 0) {
            return { error: 'observacion_sin_precio' };
          }
          item.mecanismo = mec;
          item.listaAplicada = mec === 'precio_libre' ? '' : String(it.listaAplicada || '').trim().toUpperCase().slice(0, 2);
          item.descLinea = dsc;
          item.precioUnitario = Math.round(pu * 100) / 100;
        }
        items.push(item);
      }
      if (def.efecto === 'ajuste' &&
          !(items.some(i => i.lado === 'facturado') && items.some(i => i.lado === 'correspondia'))) {
        return { error: 'ajuste_incompleto' };
      }
    }
    obs.push({ clave: def.clave, codigo: def.codigo, texto: def.texto, grupo: def.grupo,
               efecto: def.efecto, items, detalle,
               // Solo la de entrega: fecha, sigla, viaje y cuenta de "despues de
               // quien", para revisarEntrega (no se escriben)
               ...(entrega || {}) });
  }
  return { obs };
}

/**
 * Resumen de texto para motivo_obs (compatibilidad): "113 MERCADERIA ... (2 art.)
 * · PAGA TOTAL DE BOLETA · 170 ENTREGA ESPECIAL (jueves 20/11 · RF)"
 */
function resumenObservaciones(obs) {
  return obs.map(o => (o.codigo ? o.codigo + ' ' : '') + o.texto +
    (o.items.length ? ' (' + o.items.length + ' art.)' : '') +
    // El detalle puede tener dos renglones (la entrega con "despues de"): en el resumen, con " · "
    (o.detalle ? ' (' + o.detalle.split('\n').join(' · ') + ')' : '')).join(' · ');
}

/**
 * Observaciones de los pedidos elegidos, leidas de pedidos_observaciones de
 * una vez. Devuelve id -> [{ orden, clave, codigo, texto, grupo, efecto,
 * items: [{ orden, lado, sku, nombre, cantidad, precioLista }] }].
 * filas (opcional): las filas de esos pedidos ya leidas (valores, A a U), por
 * ejemplo con filasConId; sin ellas se lee la hoja entera
 */
function leerObservacionesDe(ss, ids, filas) {
  const res = {};
  const hoja = filas ? null : ss.getSheetByName(HOJA_PED_OBS);
  if (!ids.size || (!filas && (!hoja || hoja.getLastRow() < 2))) return res;

  const C = {};
  COLS_PED_OBS.forEach((n, k) => { C[n] = k; });
  const v = filas || hoja.getRange(2, 1, hoja.getLastRow() - 1, COLS_PED_OBS.length).getValues();

  v.forEach(r => {
    const id = String(r[C.id_pedido]).trim();
    if (!ids.has(id)) return;
    const lista = res[id] = res[id] || [];
    const orden = Number(r[C.orden_obs]) || 0;
    // La misma observacion repetida en un pedido (por ejemplo, dos 116, una
    // por articulo) se junta bajo un solo titulo, con todos sus articulos
    const clave = String(r[C.clave] || '').trim() || '#' + orden;
    let o = lista.find(x => x.clave === clave);
    if (!o) {
      o = { orden, clave, codigo: String(r[C.codigo] || ''),
            texto: String(r[C.texto] || ''), grupo: String(r[C.grupo] || ''),
            efecto: String(r[C.efecto] || 'informativa'),
            // Los pedidos de antes de la columna: vacio
            detalle: String(r[C.detalle] || ''), items: [] };
      lista.push(o);
    }
    o.orden = Math.min(o.orden, orden);
    if (String(r[C.sku] || '').trim()) {
      o.items.push({
        // Primero por observacion y despues por articulo: al juntar dos, los
        // articulos quedan en el orden en que se cargaron
        orden: orden * 1000 + (Number(r[C.orden_item]) || 0),
        lado: String(r[C.lado] || ''),
        sku: String(r[C.sku]).trim(),
        nombre: String(r[C.nombre] || ''),
        cantidad: Number(r[C.cantidad]) || 0,
        precioLista: Number(r[C.precio_lista]) || null,
        mecanismo: String(r[C.mecanismo] || ''),
        listaAplicada: String(r[C.lista_aplicada] || ''),
        descLinea: r[C.desc_linea_pct] === '' ? null : Number(r[C.desc_linea_pct]) || 0,
        // Precio que definio el vendedor en la 117 (los pedidos de antes: null)
        precioAcordado: Number(r[C.precio_unitario]) || null
      });
    }
  });

  Object.keys(res).forEach(id => {
    res[id].sort((a, b) => a.orden - b.orden);
    res[id].forEach(o => o.items.sort((a, b) => a.orden - b.orden));
  });
  return res;
}

/**
 * Precio e importe de cada articulo de una observacion, con su origen
 * ({ tipo: 'anterior', fuente, numero, fecha, sinIva?, desc } o { tipo: 'lista' };
 * null: verificar).
 * - descuenta (116, 119): precio anterior; importe negativo. El precio anterior
 *   es el del renglon con IVA con el descuento sobre el total de ese
 *   comprobante o pedido aplicado (desc, en cascada): la nota de credito se
 *   hace con ese mismo descuento. Con precio 0 (bonificado) o con un descuento
 *   que en el comprobante no alcanzo a todos los renglones (descParcial), a
 *   verificar.
 * - suma (117): el precio que definio el vendedor en cada articulo (lista,
 *   otra lista o precio especial, con su descuento), y es el final: sin el
 *   descuento sobre el total. Los pedidos de antes, sin ese precio: lista
 *   actual (la que mando el navegador) con el descuento sobre el total.
 * - ajuste (126): lo que correspondia menos lo facturado. Lo facturado, a
 *   precio anterior; lo que correspondia, al mismo precio anterior si es el
 *   mismo articulo, si no a lista actual sin descuentos. Siempre a verificar.
 * o.importe: con signo (negativo descuenta), o null si falta algun precio o
 * si es informativa. Siempre se define: la app lo usa para saber que el
 * servidor ya calcula importes.
 * anterior(sku): { precio, fuente ('historial' o 'app'), numero, fecha,
 * sinIva? (solo del historial), desc: [[porcentaje, 'contado' o ''], ...],
 * precioRenglon (sin el descuento), descAplicado, descParcial } o null.
 */
/**
 * Redondeo a dos decimales como el sistema de gestion: los ,5 se alejan del
 * cero (tambien en los negativos) y sin el error de coma flotante (57,475 da
 * 57,48, no 57,47). Nunca devuelve -0
 */
function r2(x) {
  const n = Number(x) || 0;
  return (Math.sign(n) * Math.round(Number((Math.abs(n) * 100).toFixed(6))) / 100) || 0;
}

/**
 * Precio unitario con los descuentos sobre el total aplicados en orden
 * ([[5, ''], [7, 'contado']]: primero 5 % y despues 7 %), redondeando a dos
 * decimales en cada paso, como el sistema de gestion
 */
function aplicarDescuentos(precio, desc) {
  return (desc || []).reduce((p, d) => {
    const pct = Number(d && d[0]) || 0;
    return pct > 0 ? r2(p * (1 - pct / 100)) : p;
  }, r2(precio));
}

function calcularImportesObs(o, factorTotal, anterior) {
  o.importe = null;
  o.verificar = o.efecto === 'ajuste';
  if (o.efecto === 'informativa' || !o.items.length) return;

  let total = 0;
  let completo = true;
  const desde = a => (a ? Object.assign({ tipo: 'anterior', fuente: a.fuente || 'app', numero: a.numero,
    fecha: a.fecha, desc: a.desc || [] }, a.sinIva !== undefined ? { sinIva: a.sinIva } : {},
    a.precioRenglon !== undefined ? { precioRenglon: a.precioRenglon, descAplicado: !!a.descAplicado,
      descParcial: !!a.descParcial } : {},
    // v50: cuanto se facturo en ese comprobante, o cuanto llevo ese pedido de la app
    a.cantidadFacturada !== undefined ? { cantidadFacturada: a.cantidadFacturada } : {},
    a.cantidadPedido !== undefined ? { cantidadPedido: a.cantidadPedido } : {}) : null);
  // Bonificado (precio 0) o descuento parcial en el comprobante: el importe sale,
  // pero quien factura lo tiene que mirar
  const revisarBonificado = a => { if (a && (!(a.precio > 0) || a.descParcial)) o.verificar = true; };
  const poner = (it, precio, origen, signo) => {
    it.precio = precio;
    it.origen = precio === null ? null : origen;
    // Precio unitario (ya con dos decimales) por la cantidad, redondeado como el
    // sistema de gestion; el signo va aparte (-2,5 redondea a -3, no a -2)
    it.importe = precio === null ? null : (signo * r2(precio * it.cantidad)) || 0;
    if (it.importe === null) completo = false;
    else total += it.importe;
  };

  const facturado = {};   // sku -> precio anterior de lo facturado (en la de ajuste)
  o.items.forEach(it => {
    if (o.efecto === 'suma') {
      if (it.precioAcordado) {
        // El precio que definio el vendedor: es el final, sin el descuento sobre el total
        poner(it, it.precioAcordado, { tipo: 'acordado', mecanismo: it.mecanismo,
          lista: it.listaAplicada, desc: it.descLinea }, 1);
      } else {
        // Pedidos de antes: lista actual con el descuento sobre el total, como hasta ahora
        const p = it.precioLista ? Math.round(it.precioLista * factorTotal * 100) / 100 : null;
        poner(it, p, { tipo: 'lista' }, 1);
      }
    } else if (o.efecto === 'descuenta' || it.lado === 'facturado') {
      const a = anterior(it.sku);
      if (it.lado === 'facturado') facturado[it.sku] = a;
      // v50: mas de lo que se facturo en ese comprobante (o de lo que llevo ese
      // pedido de la app): a verificar, sin precio ni importe, pero con el origen a
      // la vista para quien factura. Sin ninguna compra (a null) no entra aca: sigue
      // como siempre (origen null, VERIFICAR PRECIO)
      const disponible = a ? (a.fuente === 'historial' ? a.cantidadFacturada : a.cantidadPedido) : undefined;
      if (a && typeof disponible === 'number' && it.cantidad > disponible) {
        it.precio = null;
        it.importe = null;
        it.origen = desde(a);
        it.excede = { cantidad: it.cantidad, disponible };
        completo = false;
      } else {
        poner(it, a ? a.precio : null, desde(a), -1);
        revisarBonificado(a);
      }
    }
  });
  if (o.efecto === 'ajuste') {
    o.items.filter(it => it.lado === 'correspondia').forEach(it => {
      if (it.sku in facturado) {
        const a = facturado[it.sku];
        poner(it, a ? a.precio : null, desde(a), 1);
      } else {
        poner(it, it.precioLista || null, { tipo: 'lista' }, 1);
      }
    });
  }

  o.importe = completo ? Math.round(total * 100) / 100 : null;
  if (!completo) o.verificar = true;
}

// ---------- pedidos ----------

/**
 * Factor del descuento sobre el total (uno o dos en cascada) para las lineas
 * que no estan en promocion: (neto - promo) / (bruto - promo). Sale de los
 * totales del pedido, asi que vale aunque el navegador no mande los
 * porcentajes, y las franjas suman el total neto guardado. Es la misma
 * cuenta que hace el panel del vendedor (carrito-panel.js, vistaVendedor).
 */
function factorDescuentoTotal(lineas, totalNeto) {
  let bruto = 0, promo = 0;
  lineas.forEach(l => {
    const s = Number(l.subtotal) || 0;
    bruto += s;
    if (l.mecanismo === 'promocion') promo += s;
  });
  const descontable = bruto - promo;
  const neto = Number(totalNeto);
  if (!(descontable > 0) || !(neto > 0)) return 1;
  const f = (neto - promo) / descontable;
  // Resguardo: un total inconsistente no puede inflar ni anular las lineas
  return f > 0 && f <= 1 ? f : 1;
}

/**
 * Semaforo del pedido, calculado en el servidor para que valga igual
 * en los pedidos del vendedor y en los del cliente, que no recibe el cupo.
 * Acumula las lineas en orden: verde hasta el cupo, amarillo hasta un 30%
 * por encima, rojo mas alla.
 * Mide contra el neto: el cupo es capacidad de pago y lo que compromete el
 * credito es lo que el cliente va a pagar. El descuento sobre el total no
 * alcanza a las lineas en promocion.
 */
function calcularSemaforo(lineas, cupo, totalNeto) {
  const res = {
    cupo: cupo,
    verde: 0, amarillo: 0, rojo: 0,
    colores: [],
    peor: 'verde'
  };

  const factor = factorDescuentoTotal(lineas, totalNeto);
  const netoDe = l => (Number(l.subtotal) || 0) * (l.mecanismo === 'promocion' ? 1 : factor);

  if (!cupo || cupo <= 0) {
    // Sin cupo disponible, todo el pedido queda en rojo
    lineas.forEach(l => {
      res.colores.push('rojo');
      res.rojo += netoDe(l);
    });
    res.peor = lineas.length ? 'rojo' : 'verde';
    return res;
  }

  let acum = 0;
  lineas.forEach(l => {
    const neto = netoDe(l);
    acum += neto;
    let color;
    if (acum <= cupo) color = 'verde';
    else if (acum <= cupo * 1.3) color = 'amarillo';
    else color = 'rojo';

    res.colores.push(color);
    res[color] += neto;

    if (color === 'rojo') res.peor = 'rojo';
    else if (color === 'amarillo' && res.peor === 'verde') res.peor = 'amarillo';
  });

  return res;
}

// ---------- guardar pedido: orden de escritura, reintentos e idempotencia ----------
// Orden: lineas, observaciones y al final la cabecera. Que exista la cabecera
// confirma que el pedido esta completo. Cada escritura revisa antes lo que ya
// esta con ese id y escribe solo lo que falta: asi se puede reintentar sin
// duplicar (Google puede informar una falla aunque haya escrito).

// "El servicio Hojas de calculo fallo al acceder al documento" y parecidos:
// se reintenta dentro del mismo bloqueo, con pausas cortas (3 intentos)
const VERSION_API = 'v59-bandeja-vieja';
// Registro de cada guardado (solo se agregan filas). Si la hoja no existe se
// omite: se crea una vez desde el editor con crearRegistroGuardados()
const HOJA_REGISTRO = 'registro_guardados';
const COLS_REGISTRO = ['fecha_hora', 'id_pedido', 'numero', 'cuenta', 'cant_lineas', 'total_neto',
  'fila_cabecera', 'verificacion', 'version', 'duracion_ms'];

// ---------- clientes nuevos (altas) ----------
// Un vendedor carga el pedido de una ferreteria que todavia no es cliente en
// su cuenta puente (config: cuentas_alta, por ejemplo 157,158,159), con los
// datos del comercio. El pedido va a pedidos_cabecera y pedidos_lineas como
// cualquier otro, pero con estado falta_cuenta, sin numero APP y con su numero
// de alta (ALTA-n, columna alta); los datos del comercio van a altas_clientes.
// Oficina o admin cargan despues la cuenta que crea administracion
// (asignar_cuenta): recien ahi el pedido toma numero APP y se puede imprimir.
const HOJA_ALTAS = 'altas_clientes';
const COLS_ALTAS = ['id_pedido', 'alta', 'fecha', 'vendedor', 'cuenta_puente',
  'comercio', 'apellido', 'contacto', 'domicilio', 'localidad', 'telefono', 'horario', 'formula',
  'total_neto', 'cuenta_asignada', 'fecha_asignacion', 'asignada_por', 'numero_pedido',
  'impreso', 'fecha_impresion', 'impreso_por'];
const CAMPOS_ALTA = ['comercio', 'apellido', 'contacto', 'domicilio', 'localidad', 'telefono', 'horario'];
const FORMULAS = ['D', 'E', 'F'];
const MAX_CAMPO_ALTA = 120;
const ESTADO_FALTA_CUENTA = 'falta_cuenta';
const PREFIJO_ALTA = 'ALTA-';

/** Cuentas puente de la hoja config (clave cuentas_alta: "157,158,159") */
function cuentasAlta() {
  return String(getConfig().cuentas_alta || '').split(/[,|\s]+/).map(s => s.trim()).filter(Boolean);
}
const esCuentaAlta = cuenta => cuentasAlta().indexOf(String(cuenta).trim()) >= 0;

/**
 * Clientes con el carrito habilitado: clave clientes_carrito de la hoja config
 * ("7, 20271"). Sin la fila o vacia: ningun cliente arma pedidos (como antes:
 * la app no les muestra el carrito y guardar_pedido los rechaza). Al editarla,
 * limpiarCacheConfig para que rija en el acto
 */
function cuentasCarrito() {
  return cuentasDeFila('clientes_carrito');
}

/**
 * Las cuentas de una fila de la hoja config ("7, 20271", "7|20271", "7 20271").
 * Un solo lector para clientes_carrito y clientes_mis_pedidos: las dos se
 * escriben igual.
 * Trampa 9: con UNA sola coma entre digitos ("7,104") Sheets guarda el numero
 * 7,104 (en formato argentino la coma es decimal) y la fila llega como "7.104".
 * No se parte por el punto: la conversion pierde datos ("7,100" llega como
 * "7.1" y daria la cuenta 1, que nadie eligio). Falla cerrado (nadie
 * habilitado, como pasaba igual) y deja el aviso en el registro
 */
const FILA_CONVERTIDA_EN_NUMERO = /^\d+\.\d+$/;
function avisoFilaNumero(clave, texto) {
  return 'config ' + clave + ' = ' + texto + ' parece un número: Sheets convirtió la coma en decimal. ' +
    'Escribí las cuentas con | (7|104).';
}
function cuentasDeFila(clave) {
  const texto = String(getConfig()[clave] || '').trim();
  if (FILA_CONVERTIDA_EN_NUMERO.test(texto)) {
    console.warn(avisoFilaNumero(clave, texto));
    return [];
  }
  return texto.split(/[,|\s]+/).map(s => s.trim()).filter(Boolean);
}
// Mientras falta la cuenta, la columna numero de la cabecera guarda el ALTA-n
// (texto, como los PRU-n): asi queda con la cabecera desde la primera escritura.
// Al asignar la cuenta se reemplaza por el numero APP
const esNumeroAlta = valor => String(valor || '').trim().indexOf(PREFIJO_ALTA) === 0;
const esFaltaCuenta = estado => String(estado || '').trim().toLowerCase() === ESTADO_FALTA_CUENTA;

/**
 * Un texto escrito por una persona no se interpreta como formula: Sheets toma
 * como formula lo que empieza con = (y + - @ como signo). Con el apostrofo
 * inicial queda como texto ("+54 9 ..." se ve igual)
 */
const comoTexto = v => (/^[=+\-@]/.test(v) ? "'" + v : v);

/**
 * Datos del comercio que trae el pedido: los siete obligatorios (hasta 120
 * caracteres) y la formula (D, E o F), que tiene que ser la lista del pedido.
 * Devuelve { alta } o { error }
 */
function validarAlta(entrada, lista) {
  if (!entrada || typeof entrada !== 'object') return { error: 'faltan_datos_alta' };
  const alta = {};
  for (let k = 0; k < CAMPOS_ALTA.length; k++) {
    const v = String(entrada[CAMPOS_ALTA[k]] === undefined || entrada[CAMPOS_ALTA[k]] === null
      ? '' : entrada[CAMPOS_ALTA[k]]).trim();
    if (!v) return { error: 'datos_alta_incompletos' };
    alta[CAMPOS_ALTA[k]] = v.slice(0, MAX_CAMPO_ALTA);
  }
  const formula = String(entrada.formula || '').trim().toUpperCase();
  if (FORMULAS.indexOf(formula) < 0 || formula !== String(lista || '').trim().toUpperCase()) {
    return { error: 'formula_alta_invalida' };
  }
  alta.formula = formula;
  return { alta };
}

/** La hoja altas_clientes, si tiene las columnas en orden; si no, null */
function hojaAltas(ss) {
  const h = ss.getSheetByName(HOJA_ALTAS);
  if (!h) return null;
  const enc = h.getRange(1, 1, 1, COLS_ALTAS.length).getValues()[0].map(x => String(x).trim());
  return COLS_ALTAS.some((n, k) => enc[k] !== n) ? null : h;
}

/** Fila de altas_clientes de un pedido nuevo (las de asignacion e impresion, vacias) */
function filaAltaPedido(id, etiqueta, fecha, vendedor, cuentaPuente, alta, totalNeto) {
  return [id, etiqueta, fecha, vendedor, cuentaPuente]
    .concat(CAMPOS_ALTA.map(k => comoTexto(alta[k])))
    .concat([alta.formula, totalNeto, '', '', '', '', '', '', '']);
}

/**
 * Siguiente numero de alta (ALTA-n), con su propio contador. El mismo
 * resguardo que los pedidos: nunca por debajo del mayor ya guardado, en
 * altas_clientes o en la columna numero de la cabecera (filasCab, ya leida: un
 * intento que dejo la cabecera sin verificar reserva su numero). Solo lo
 * calcula; se guarda con guardarUltimoAlta, despues de verificar
 */
function siguienteNumeroAlta(hAltas, filasCab) {
  let ultimo = Number(PropertiesService.getScriptProperties().getProperty('ultimo_numero_alta')) || 0;
  const mayor = v => {
    if (!esNumeroAlta(v)) return;
    const n = Number(String(v).trim().slice(PREFIJO_ALTA.length)) || 0;
    if (n > ultimo) ultimo = n;
  };
  for (let i = 1; i < filasCab.length; i++) mayor(filasCab[i][COL_NUMERO - 1]);
  const filas = hAltas.getLastRow();
  if (filas > 1) hAltas.getRange(2, 2, filas - 1, 1).getValues().forEach(r => mayor(r[0]));
  return PREFIJO_ALTA + (ultimo + 1);
}

function guardarUltimoAlta(etiqueta) {
  try {
    PropertiesService.getScriptProperties()
      .setProperty('ultimo_numero_alta', String(Number(String(etiqueta).slice(PREFIJO_ALTA.length)) || 0));
  } catch (e) {
    console.warn('guardar_pedido: no se guardo el contador de altas: ' + e);
  }
}

/**
 * Para ejecutar una vez desde el editor, antes de publicar: crea la hoja
 * altas_clientes con sus encabezados y agrega la columna alta al final de
 * pedidos_cabecera. No toca nada que ya exista. La clave cuentas_alta de la
 * hoja config se carga a mano
 */
function prepararAltasClientes() {
  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  if (!ss.getSheetByName(HOJA_ALTAS)) {
    const h = ss.insertSheet(HOJA_ALTAS);
    h.getRange(1, 1, 1, COLS_ALTAS.length).setValues([COLS_ALTAS]);
    h.setFrozenRows(1);
    Logger.log('Creada ' + HOJA_ALTAS);
  } else {
    Logger.log('Ya existe ' + HOJA_ALTAS);
  }
  const hCab = ss.getSheetByName('pedidos_cabecera');
  const ultCol = hCab.getLastColumn();
  const enc = hCab.getRange(1, 1, 1, ultCol).getValues()[0].map(x => String(x).trim());
  if (enc.indexOf('alta') < 0) {
    hCab.getRange(1, ultCol + 1).setValue('alta');
    Logger.log('Agregada la columna alta a pedidos_cabecera');
  } else {
    Logger.log('pedidos_cabecera ya tiene la columna alta');
  }
  // La configuracion queda una hora en la cache: se borra para leer la de ahora
  CacheService.getScriptCache().remove('config_mapa');
  Logger.log('cuentas_alta en config: "' + (getConfig().cuentas_alta || '') +
    '" (si falta, cargarla en la hoja config, por ejemplo 157,158,159, y volver a ejecutar esta funcion)');
}

/**
 * Datos del comercio de esos pedidos, para la bandeja y la hoja de alta:
 * id -> { alta, fecha, cuentaPuente, comercio, ..., formula, totalNeto,
 * impresa, fechaImpresion, impresoPor }. Sin la hoja: {}
 */
function leerAltasDe(ss, ids, nombreUsuario) {
  const res = {};
  const h = hojaAltas(ss);
  if (!h || h.getLastRow() < 2 || !ids.size) return res;
  const C = {};
  COLS_ALTAS.forEach((n, k) => { C[n] = k; });
  h.getRange(2, 1, h.getLastRow() - 1, COLS_ALTAS.length).getValues().forEach(r => {
    const id = String(r[C.id_pedido]).trim();
    if (!ids.has(id) || res[id]) return;
    const d = { alta: String(r[C.alta] || '').trim(),
      fecha: r[C.fecha] instanceof Date ? r[C.fecha].toISOString() : String(r[C.fecha] || ''),
      vendedor: String(r[C.vendedor] || ''), cuentaPuente: String(r[C.cuenta_puente] || ''),
      formula: String(r[C.formula] || ''), totalNeto: Number(r[C.total_neto]) || 0,
      impresa: String(r[C.impreso] || '').trim().toUpperCase() === 'SI',
      fechaImpresion: r[C.fecha_impresion] instanceof Date ? r[C.fecha_impresion].toISOString() : '',
      impresoPor: nombreUsuario(r[C.impreso_por]) };
    CAMPOS_ALTA.forEach(k => { d[k] = String(r[C[k]] === undefined ? '' : r[C[k]]); });
    res[id] = d;
  });
  return res;
}

/**
 * Registra que se imprimio la hoja de alta de esos pedidos: quien y cuando.
 * Como los pedidos, una hoja ya marcada conserva su primera fecha. El vendedor
 * solo marca las suyas
 */
function accionMarcarAltaImpresa(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });
  const rol = String(p.rol || '').trim();
  if (!ROLES_IMPRIMIR.includes(rol)) return responder({ ok: false, error: 'rol_sin_permiso' });

  const ids = Array.isArray(body.ids) ? body.ids.map(x => String(x).trim()).filter(Boolean) : [];
  if (!ids.length) return responder({ ok: false, error: 'sin_ids' });
  const buscados = new Set(ids);
  const verTodos = ROLES_VER_TODOS.includes(rol);

  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  const h = hojaAltas(ss);
  if (!h) return responder({ ok: false, error: 'faltan_columnas_alta' });

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const v = h.getDataRange().getValues();
    const cImp = COLS_ALTAS.indexOf('impreso');
    const cVen = COLS_ALTAS.indexOf('vendedor');
    const ahora = new Date();
    const quien = String(p.usr || '');
    let marcados = 0, yaMarcados = 0;
    for (let i = 1; i < v.length; i++) {
      const id = String(v[i][0]).trim();
      if (!buscados.has(id)) continue;
      buscados.delete(id);
      if (!verTodos && String(v[i][cVen]).trim() !== p.cod) continue;
      if (String(v[i][cImp] || '').trim().toUpperCase() === 'SI') { yaMarcados++; continue; }
      h.getRange(i + 1, cImp + 1, 1, 3).setValues([['SI', ahora, quien]]);
      marcados++;
    }
    confirmarEscrituras();
    return responder({ ok: true, marcados, yaMarcados, noEncontrados: Array.from(buscados) });
  } catch (err) {
    return responder({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

/**
 * Oficina o admin cargan la cuenta que creo administracion para un cliente
 * nuevo. El pedido toma la cuenta definitiva y el numero APP siguiente, y pasa
 * a recibido: desde ahi se imprime como cualquier otro. Se actualizan solo las
 * celdas que cambian (cabecera: cliente, nombre, estado y numero; su fila de
 * altas_clientes; y cliente y numero de sus observaciones); las lineas no
 * guardan la cuenta. Antes de responder se relee la cabecera; el numero se
 * consume recien despues de verificar. Repetir con la misma cuenta es seguro
 */
function accionAsignarCuenta(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });
  const rol = String(p.rol || '').trim();
  if (!ROLES_VER_TODOS.includes(rol)) return responder({ ok: false, error: 'rol_sin_permiso' });

  const id = String(body.id || '').trim();
  const cuenta = String(body.cuenta || '').trim();
  if (!id) return responder({ ok: false, error: 'sin_ids' });
  if (!/^\d{1,7}$/.test(cuenta)) return responder({ ok: false, error: 'cuenta_invalida' });
  if (esCuentaAlta(cuenta)) return responder({ ok: false, error: 'cuenta_puente' });
  if (cuenta === cuentaPrueba()) return responder({ ok: false, error: 'cuenta_prueba' });

  const inicio = Date.now();
  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  const hCab = ss.getSheetByName('pedidos_cabecera');
  const hAltas = hojaAltas(ss);
  if (!hAltas) return responder({ ok: false, error: 'faltan_columnas_alta' });
  const hObs = hojaObsPedidos(ss);

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);

    const filasCab = hCab.getDataRange().getValues();
    const enc = filasCab[0].map(x => String(x).trim());
    const cEst = enc.indexOf('estado') >= 0 ? enc.indexOf('estado') : 14;
    let i = 1;
    while (i < filasCab.length && String(filasCab[i][0]).trim() !== id) i++;
    if (i >= filasCab.length) return responder({ ok: false, error: 'no_encontrado' });
    const f = filasCab[i];
    const fila = i + 1;
    const reg = { inicio, id, cuenta, lineas: Number(f[7]) || 0, neto: Number(f[10]) || 0, fila };

    // Ya asignado: con la misma cuenta es un reintento (la respuesta se perdio)
    if (!esFaltaCuenta(f[cEst])) {
      if (String(f[2]).trim() === cuenta && f[COL_NUMERO - 1] !== '') {
        return responder({ ok: true, id, cuenta, numero: etiquetaGuardada(f[COL_NUMERO - 1], i), yaAsignada: true });
      }
      return responder({ ok: false, error: 'ya_asignada', numero: etiquetaGuardada(f[COL_NUMERO - 1], i) });
    }

    const alta = filasConId(hAltas, id, COLS_ALTAS.length)[0];
    if (!alta) return responder({ ok: false, error: 'sin_datos_alta' });
    const C = {};
    COLS_ALTAS.forEach((n, k) => { C[n] = k; });
    const comercio = String(alta[1][C.comercio] || '');
    const etiquetaAlta = String(alta[1][C.alta] || '');
    const puente = String(f[2]).trim();

    const numero = siguienteNumeroPedido(filasCab);
    const etiqueta = etiquetaPedido(numero);
    const ahora = new Date();
    reg.numero = etiqueta;

    // Primero las lecturas (observaciones del pedido) y despues las escrituras,
    // con un flush; repetir escribe los mismos valores
    const escribir = () => conReintentos(() => {
      const obsFilas = hObs ? filasDeId(hObs, id) : [];
      hCab.getRange(fila, 3, 1, 2).setValues([[cuenta, comoTexto(comercio)]]);   // cliente, nombre_cliente
      hCab.getRange(fila, cEst + 1).setValue('recibido');
      hCab.getRange(fila, COL_NUMERO).setValue(numero);
      hAltas.getRange(alta[0], C.cuenta_asignada + 1, 1, 4).setValues([[cuenta, ahora, String(p.usr || ''), etiqueta]]);
      obsFilas.forEach(fo => hObs.getRange(fo, 3, 1, 2).setValues([[cuenta, etiqueta]]));   // cliente, numero
      SpreadsheetApp.flush();
    }, 'asignar_cuenta');

    let ok = false;
    for (let pasada = 1; pasada <= 2 && !ok; pasada++) {
      escribir();
      const r = hCab.getRange(fila, 1, 1, COL_NUMERO).getValues()[0];
      ok = String(r[0]).trim() === id && String(r[2]).trim() === cuenta &&
        Number(r[COL_NUMERO - 1]) === numero && String(r[cEst]).trim() === 'recibido';
      if (!ok) console.warn('asignar_cuenta: verificacion ' + pasada + ' ' + id);
    }
    if (!ok) {
      registrarGuardado(ss, { ...reg, verificacion: 'error: asignar cuenta ' + cuenta + ' no verificada' });
      confirmarEscrituras();
      return responder({ ok: false, error: 'verificacion_fallida' });
    }

    guardarUltimoNumero(false, numero);
    registrarGuardado(ss, { ...reg, verificacion: 'cuenta asignada (' + etiquetaAlta + ', antes ' + puente + ')' });
    confirmarEscrituras();
    return responder({ ok: true, id, cuenta, numero: etiqueta, alta: etiquetaAlta });

  } catch (err) {
    return responder({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}
const PAUSAS_REINTENTO_MS = [1000, 2000];
const ERROR_TRANSITORIO = /Hojas de c[aá]lculo fall[oó]|Spreadsheets failed|timed out|tiempo de espera|se agot[oó] el tiempo|Internal error|error interno|Service error|error del servicio|Service unavailable|vuelve a intentarlo|try again/i;

/**
 * Corre escribir(intento) y, ante un error transitorio, lo repite. escribir
 * relee lo que ya esta y termina con su propio flush: asi la falla aparece
 * dentro del reintento, y repetir nunca duplica
 */
function conReintentos(escribir, que) {
  for (let i = 0; ; i++) {
    try {
      return escribir(i);
    } catch (err) {
      const msg = String((err && err.message) || err);
      if (i >= PAUSAS_REINTENTO_MS.length || !ERROR_TRANSITORIO.test(msg)) throw err;
      console.warn('guardar_pedido: reintento ' + (i + 1) + ' (' + que + '): ' + msg);
      Utilities.sleep(PAUSAS_REINTENTO_MS[i]);
    }
  }
}

/**
 * Numeros de fila con ese id exacto en la columna A (desde la fila 2). Una sola
 * llamada a la planilla: TextFinder sobre la columna abierta (A2:A), sin
 * preguntar antes la ultima fila
 */
function filasDeId(hoja, id) {
  return hoja.getRange('A2:A').createTextFinder(String(id)).matchEntireCell(true).matchCase(true)
    .findAll().map(c => c.getRow());
}

/**
 * Filas de una hoja con ese id en la columna A, como [numero de fila, valores].
 * Se lee solo el tramo entre la primera y la ultima que aparece (pedidos_lineas
 * es la mas grande). Sin coincidencias, no lee nada
 */
function filasConId(hoja, id, nCols) {
  const nums = filasDeId(hoja, id);
  if (!nums.length) return [];
  const desde = Math.min.apply(null, nums);
  const hasta = Math.max.apply(null, nums);
  return hoja.getRange(desde, 1, hasta - desde + 1, nCols).getValues()
    .map((v, k) => [desde + k, v])
    .filter(x => String(x[1][0]).trim() === String(id));
}

// Mas filas que esto entre la primera y la ultima: se lee por id (filasConId)
// en vez del bloque continuo. Pedidos muy separados en el tiempo
const TOPE_BLOQUE_LINEAS = 5000;

/** Un id como texto literal dentro de una expresion regular */
function escaparRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Filas de una hoja cuyo id (columna A) esta en ids, como
 * { id: [[numero de fila, valores]] } (todos los ids, aunque no tengan filas).
 * Un solo TextFinder con expresion regular ^(id1|id2|...)$ da los numeros de
 * fila y se lee el bloque continuo entre la primera y la ultima: medido el
 * 30/11, unos 500 ms de TextFinder y 500 de bloque, contra 2 s o mas de la hoja
 * entera, que crece. Si el bloque pasa de TOPE_BLOQUE_LINEAS filas, se lee por
 * id. Sin coincidencias, no lee nada
 */
function filasDeIds(hoja, ids, nCols) {
  const lista = [];
  ids.forEach(x => { const k = String(x).trim(); if (k && lista.indexOf(k) < 0) lista.push(k); });
  const res = {};
  lista.forEach(k => { res[k] = []; });
  if (!lista.length) return res;
  const patron = '^(' + lista.map(escaparRegex).join('|') + ')$';
  const nums = hoja.getRange('A2:A').createTextFinder(patron).useRegularExpression(true).matchCase(true)
    .findAll().map(c => c.getRow());
  if (!nums.length) return res;
  const desde = Math.min.apply(null, nums);
  const hasta = Math.max.apply(null, nums);
  if (hasta - desde + 1 > TOPE_BLOQUE_LINEAS) {
    lista.forEach(k => { res[k] = filasConId(hoja, k, nCols); });
    return res;
  }
  hoja.getRange(desde, 1, hasta - desde + 1, nCols).getValues().forEach((v, j) => {
    const k = String(v[0]).trim();
    if (res.hasOwnProperty(k)) res[k].push([desde + j, v]);
  });
  return res;
}

/**
 * Filas de pedidos_lineas de un pedido (orden 1..n), con el color de cada una.
 * Se escriben por posicion, columnas A a Q: P (precio_promo) y Q (promo_desde)
 * van despues de O (desc_linea_pct), asi A a O no se mueven.
 * desc_linea_pct tiene dos significados segun mecanismo: en una linea normal,
 * el % que eligio el vendedor sobre la lista aplicada (precio_base si es
 * lista_cliente); en 'promocion', el % del tramo sobre precio_promo (0 sin
 * tramo, y siempre 0 en las promociones guardadas antes de los tramos)
 */
function filasLineasPedido(ped, sem) {
  const enPromo = l => l.mecanismo === 'promocion';
  return ped.lineas.map((l, i) => ([
    ped.id,
    i + 1,
    l.sku,
    l.nombre || '',
    l.cantidad,
    ped.lista || '',
    l.listaAplicada || ped.lista || '',
    l.mecanismo || 'lista_cliente',
    l.precioBase || 0,
    l.precio || 0,
    l.descEfectivo || 0,
    l.subtotal || 0,
    l.origenLinea || '',
    sem.colores[i] || '',
    // desc_linea_pct (columna O): el porcentaje que eligio el vendedor.
    // Sin el dato (navegador sin actualizar) queda vacio, no 0
    l.descuentoLinea === undefined || l.descuentoLinea === null || l.descuentoLinea === ''
      ? '' : Number(l.descuentoLinea) || 0,
    // precio_promo (P): precio especial base de una linea en promocion, el de
    // promociones.json al confirmar (el del Excel redondeado a 2 decimales, no
    // otro). En promocion, desc_linea_pct es el % del tramo sobre este precio.
    // Vacia en las demas lineas y en los pedidos anteriores
    enPromo(l) && Number(l.precioPromo) > 0 ? Math.round(Number(l.precioPromo) * 100) / 100 : '',
    // promo_desde (Q): desde que cantidad rige lo aplicado (el tramo, o la
    // cantidad minima si se otorgo el precio especial). Cantidad menor que Q:
    // otorgado por el vendedor. Vacia: promocion sin tramos que corresponde por
    // cantidad, o linea que no esta en promocion
    enPromo(l) && Number(l.promoDesde) > 0 ? Math.floor(Number(l.promoDesde)) : ''
  ]));
}

/** La hoja de observaciones de pedidos, si tiene las columnas en orden; si no, null */
function hojaObsPedidos(ss) {
  const h = ss.getSheetByName(HOJA_PED_OBS);
  if (!h) return null;
  const enc = h.getRange(1, 1, 1, COLS_PED_OBS.length).getValues()[0].map(x => String(x).trim());
  return COLS_PED_OBS.some((n, k) => enc[k] !== n) ? null : h;
}

/** Filas de pedidos_observaciones: una por articulo; las que no llevan articulos, una sin sku */
function filasObsPedido(id, fecha, cuenta, etiqueta, obs) {
  const filas = [];
  obs.forEach((o, k) => {
    (o.items.length ? o.items : [null]).forEach((it, j) => filas.push([
      id, fecha, cuenta, etiqueta, k + 1, o.clave, o.codigo, o.texto, o.grupo, o.efecto,
      it ? it.lado : '', it ? j + 1 : '', it ? it.sku : '', it ? it.nombre : '',
      it ? it.cantidad : '', it ? it.precioLista : '',
      it ? it.mecanismo : '', it ? it.listaAplicada : '', it ? it.descLinea : '', it ? it.precioUnitario : '',
      o.detalle || ''
    ]));
  });
  return filas;
}

/**
 * Lo que ya esta escrito de un pedido: filas de la cabecera (solo si
 * buscarCab), lineas ([fila, [id, orden, sku, nombre, cantidad]]) y filas de
 * observaciones (y la fila del alta, si hAlta). Se lee una vez y sirve para
 * escribir solo lo que falta
 */
function leerEstado(hCab, hLin, hObs, id, buscarCab, hAlta) {
  return {
    cab: buscarCab ? filasDeId(hCab, id) : [],
    lin: filasConId(hLin, id, 5),
    obs: hObs ? filasConId(hObs, id, COLS_PED_OBS.length) : [],
    alt: hAlta ? filasDeId(hAlta, id) : []
  };
}

/**
 * Escribe lo que falta segun el estado leido: las lineas por su orden (si una
 * ya escrita tiene otro sku u otra cantidad, no escribe nada y lanza
 * 'lineas_con_otro_contenido'), las observaciones por orden_obs + orden_item
 * (corrigiendo el numero de las que dejo un intento anterior) y, al final, la
 * cabecera (appendRow con las 30 columnas, como el v34) si filaCab y no esta.
 * alta: { hoja, fila } de un pedido de cliente nuevo: su fila en altas_clientes
 * va antes de la cabecera, si no esta.
 * Sin flush: lo hace quien llama, una vez. Devuelve { n: filas de lineas y
 * observaciones que escribio, escribio: si escribio algo }.
 */
function escribirFaltantes(hCab, hLin, hObs, est, filasLin, filasObs, etiqueta, filaCab, alta) {
  let escribio = false;
  const porOrden = {};
  filasLin.forEach(f => { porOrden[f[1]] = f; });
  const yaL = new Set();
  est.lin.forEach(x => {
    const v = x[1];
    const orden = Number(v[1]) || 0;
    const f = porOrden[orden];
    if (f && (String(v[2]).trim().toUpperCase() !== String(f[2]).trim().toUpperCase() ||
              Number(v[4]) !== Number(f[4]))) {
      throw new Error('lineas_con_otro_contenido');
    }
    yaL.add(orden);
  });
  const faltanL = filasLin.filter(f => !yaL.has(f[1]));

  let faltanO = [], obsOtroNumero = [];
  if (hObs && filasObs.length) {
    const clave = f => f[4] + '|' + f[11];
    const yaO = new Set();
    est.obs.forEach(x => {
      yaO.add(clave(x[1]));
      if (String(x[1][3]) !== String(etiqueta)) obsOtroNumero.push(x[0]);
    });
    faltanO = filasObs.filter(f => !yaO.has(clave(f)));
  }

  // Primero todas las lecturas (donde agregar) y despues todas las escrituras:
  // una lectura en medio obligaria a Google a confirmar lo pendiente
  const ultLin = faltanL.length ? hLin.getLastRow() : 0;
  const ultObs = faltanO.length ? hObs.getLastRow() : 0;
  if (faltanL.length) {
    hLin.getRange(ultLin + 1, 1, faltanL.length, faltanL[0].length).setValues(faltanL);
    escribio = true;
  }
  obsOtroNumero.forEach(fila => { hObs.getRange(fila, 4).setValue(etiqueta); escribio = true; });
  if (faltanO.length) {
    hObs.getRange(ultObs + 1, 1, faltanO.length, COLS_PED_OBS.length).setValues(faltanO);
    escribio = true;
  }

  // Los datos del comercio de un cliente nuevo, antes de la cabecera
  if (alta && alta.fila && !est.alt.length) { alta.hoja.appendRow(alta.fila); escribio = true; }

  // La cabecera, al final: que exista confirma que el pedido esta completo
  if (filaCab && !est.cab.length) { hCab.appendRow(filaCab); escribio = true; }
  return { n: faltanL.length + faltanO.length, escribio };
}

/**
 * Lineas, observaciones y cabecera que falten, con un solo flush al final (y
 * solo si escribio algo). Cada intento relee lo que ya esta (salvo la cabecera
 * en el primer intento de un pedido nuevo: se sabe que no esta por la lectura
 * del principio, dentro del bloqueo). Devuelve { n, escribio, est }: est es el
 * estado leido en el ultimo intento. alta: { hoja, fila } de un cliente nuevo.
 */
function guardarFaltantes(hCab, hLin, hObs, id, filasLin, filasObs, etiqueta, filaCab, cabSabidaAusente, alta) {
  return conReintentos(i => {
    const est = leerEstado(hCab, hLin, hObs, id, !!filaCab && !(cabSabidaAusente && i === 0), alta && alta.hoja);
    const r = escribirFaltantes(hCab, hLin, hObs, est, filasLin, filasObs, etiqueta, filaCab, alta);
    if (r.escribio) SpreadsheetApp.flush();
    return { ...r, est };
  }, 'pedido');
}

/**
 * Escribe en una fila los valores por nombre de encabezado (los que existan),
 * como el v34. enc: los encabezados, ya leidos
 */
function escribirPorEncabezado(hoja, fila, valores, enc) {
  Object.keys(valores).forEach(k => {
    const c = enc.indexOf(k);
    if (c >= 0) hoja.getRange(fila, c + 1).setValue(valores[k]);
  });
}

/**
 * Relee lo escrito, despues del flush: la fila de la cabecera (0 si no esta;
 * filaSabida: ya se leyo dentro del bloqueo, no se busca), cuantas lineas del
 * pedido hay (ordenes 1..n distintos) y cuantas filas de observaciones (y si
 * hAlta, cuantas filas del alta). ok: esta todo. texto: que falta, para el registro.
 */
function verificarGuardado(hCab, hLin, hObs, id, nLineas, nObs, filaSabida, hAlta) {
  const fila = filaSabida || filasDeId(hCab, id)[0] || 0;
  const lin = nLineas ? filasConId(hLin, id, 2) : [];
  const obs = nObs && hObs ? filasDeId(hObs, id).length : 0;
  const alt = hAlta ? filasDeId(hAlta, id).length : null;
  return resultadoVerificacion(fila, lin, obs, nLineas, nObs, alt);
}

/**
 * La misma verificacion con el estado que se acaba de leer, cuando no se
 * escribio nada: esa lectura (dentro del bloqueo) ya es la relectura
 */
function verificarDesdeEstado(est, nLineas, nObs, filaSabida, conAlta) {
  return resultadoVerificacion(filaSabida || est.cab[0] || 0, est.lin, est.obs.length, nLineas, nObs,
    conAlta ? est.alt.length : null);
}

/** alt: filas del alta encontradas (null: el pedido no es de un cliente nuevo) */
function resultadoVerificacion(fila, lin, obs, nLineas, nObs, alt) {
  const ordenes = new Set();
  lin.forEach(x => {
    const o = Number(x[1][1]) || 0;
    if (o >= 1 && o <= nLineas) ordenes.add(o);
  });
  const v = { fila, lineas: ordenes.size, obs };
  const faltas = [];
  if (!v.fila) faltas.push('sin cabecera');
  if (v.lineas < nLineas) faltas.push('lineas ' + v.lineas + ' de ' + nLineas);
  if (v.obs < nObs) faltas.push('obs ' + v.obs + ' de ' + nObs);
  if (alt !== null && alt !== undefined && alt < 1) faltas.push('sin datos del alta');
  v.ok = !faltas.length;
  v.texto = v.ok ? 'ok' : 'error: ' + faltas.join(', ');
  return v;
}

/**
 * Agrega una fila a registro_guardados. Nunca impide guardar: si la hoja no
 * existe se omite, y si Google falla queda solo un aviso en el registro de
 * ejecuciones. Sin flush propio: lo confirma confirmarEscrituras, antes de responder
 */
function registrarGuardado(ss, r) {
  try {
    const h = ss.getSheetByName(HOJA_REGISTRO);
    if (!h) return;
    h.appendRow([new Date(), r.id, r.numero || '', r.cuenta || '', r.lineas, r.neto, r.fila || '',
      r.verificacion, VERSION_API, Date.now() - r.inicio]);
  } catch (e) {
    console.warn('registro_guardados: ' + e);
  }
}

/**
 * Un flush antes de responder, para lo que queda despues de verificar (las
 * columnas por nombre y el registro). Si falla no cambia la respuesta: el
 * pedido ya se verifico, y una falla no puede aparecer despues de responder
 */
function confirmarEscrituras() {
  try {
    SpreadsheetApp.flush();
  } catch (e) {
    console.warn('guardar_pedido: flush final: ' + e);
  }
}

/** Para ejecutar una vez desde el editor: crea registro_guardados con sus encabezados */
function crearRegistroGuardados() {
  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  if (ss.getSheetByName(HOJA_REGISTRO)) { Logger.log('Ya existe ' + HOJA_REGISTRO); return; }
  const h = ss.insertSheet(HOJA_REGISTRO);
  h.getRange(1, 1, 1, COLS_REGISTRO.length).setValues([COLS_REGISTRO]);
  h.setFrozenRows(1);
  Logger.log('Creada ' + HOJA_REGISTRO);
}

/** Estado "anulado..." (a mano, en la planilla): el pedido no se muestra para imprimir ni revisar */
function esAnulado(estado) {
  return String(estado || '').trim().toLowerCase().indexOf('anulado') === 0;
}

/**
 * Los ids de la columna P (id_pedido_origen): uno solo o varios separados por
 * coma (una revision de varios pedidos del cliente). Recortados, sin vacios y
 * sin repetidos, en el orden en que estan. Un id suelto es una lista de uno:
 * las filas viejas se leen igual que antes. Toda lectura de P pasa por aca
 */
function origenesDe(v) {
  const vistos = {};
  return String(v === null || v === undefined ? '' : v).split(',')
    .map(s => s.trim())
    .filter(s => s && !vistos[s] && (vistos[s] = true));
}

/**
 * Cantidad de una linea que no vale: no es un numero, o no es mayor que cero.
 * La app nunca la manda (agregar rechaza cant <= 0): esto cubre una llamada
 * armada a mano o un error de la app
 */
function cantidadInvalida(c) {
  if (c === null || c === undefined || c === '' || typeof c === 'boolean') return true;
  const n = Number(c);
  return !Number.isFinite(n) || n <= 0;
}

// ---------- diferencias con lo que pidio el cliente (tanda 2b) ----------
// Una revision de pedidos del cliente (P con uno o varios CLI) guarda en la
// columna diferencias_cliente de pedidos_cabecera (por nombre) que cambio el
// vendedor respecto de lo que pidio el cliente. Es texto para leer a mano en la
// planilla, con una gramatica fija para leerlo desde el codigo:
//   v1 · CLI-13 + CLI-15
//   ROT123 · pidió 10 · va 4 · TORNILLO AUTOPERF 8X1
//   ROT9 · pidió 2 · no va · ARANDELA PLANA 1/4
//   ROT7 · no pidió · va 3 · CINTA AISLADORA 20M
//   BM6911 · pidió 5 (CLI-13: 2, CLI-15: 3) · va 3 · LLAVE TERMICA 2X20
// La primera linea: version y los pedidos del cliente, y a veces una marca:
// "sin diferencias" (se midio y el vendedor no cambio nada), "sin calcular:
// motivo" (no se pudo medir) o "sin nombres (no entraban)". Despues, una linea
// por codigo que cambio: los del cliente en el orden de sus lineas y despues los
// agregados. El nombre va ultimo: todo lo que sigue al tercer separador es el
// nombre. Celda vacia: el pedido no viene de un CLI, o es anterior a esta tanda
const SEP_DIF = ' · ';
const COL_DIFERENCIAS = 'diferencias_cliente';
// Una celda admite 50.000 caracteres: margen para no llegar nunca
const TOPE_DIFERENCIAS = 45000;

/** Cantidad comparable: numero con 3 decimales como mucho (0 si no es numero) */
function numDif(x) {
  const n = Number(x);
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0;
}

/** Texto de un campo en una sola linea, sin el separador */
function campoDif(s) {
  return String(s === null || s === undefined ? '' : s).replace(/[\r\n]+/g, ' ').trim();
}

/** El codigo para comparar: sin espacios alrededor y en mayusculas */
function claveSkuDif(s) {
  return campoDif(s).toUpperCase();
}

/**
 * El texto de la celda. origenes: [{ numero, lineas }] en el orden de P, con
 * lineas = filas [id, orden, sku, nombre, cantidad] de pedidos_lineas.
 * lineasRev: las lineas de la revision (las del pedido que se guarda). motivo:
 * por que no se pudo medir ('' si se pudo). Un codigo repetido se suma (en los
 * CLI y en la revision). Devuelve { texto, nota } (nota, para el registro de
 * guardados: '' o lo que paso)
 */
function textoDiferencias(origenes, lineasRev, motivo) {
  const nombreOrigen = o => campoDif(o.numero).split(SEP_DIF).join(' - ') || 'sin número';
  const cab = 'v1' + SEP_DIF + origenes.map(nombreOrigen).join(' + ');
  if (motivo) return { texto: cab + SEP_DIF + 'sin calcular: ' + campoDif(motivo), nota: 'diferencias sin calcular' };
  const pidio = {}, ordenP = [];
  origenes.forEach((o, j) => {
    o.lineas.slice().sort((a, b) => (Number(a[1]) || 0) - (Number(b[1]) || 0)).forEach(v => {
      const k = claveSkuDif(v[2]);
      const c = numDif(v[4]);
      if (!k || !(c > 0)) return;
      if (!pidio[k]) { pidio[k] = { sku: campoDif(v[2]), nombre: campoDif(v[3]), total: 0, por: {} }; ordenP.push(k); }
      pidio[k].total = numDif(pidio[k].total + c);
      pidio[k].por[j] = numDif((pidio[k].por[j] || 0) + c);
    });
  });
  const va = {}, ordenV = [];
  lineasRev.forEach(l => {
    const k = claveSkuDif(l && l.sku);
    if (!k) return;
    if (!va[k]) { va[k] = { sku: campoDif(l.sku), nombre: campoDif(l.nombre), total: 0 }; ordenV.push(k); }
    va[k].total = numDif(va[k].total + numDif(l.cantidad));
  });
  const items = [];
  ordenP.forEach(k => {
    const p = pidio[k], q = va[k] ? va[k].total : 0;
    if (p.total === q) return;
    const por = origenes.map((o, j) => (p.por[j] ? nombreOrigen(o) + ': ' + p.por[j] : '')).filter(Boolean);
    items.push({ sku: p.sku, nombre: (va[k] && va[k].nombre) || p.nombre, pidio: p.total, por, va: q });
  });
  ordenV.forEach(k => {
    if (!pidio[k] && va[k].total > 0) items.push({ sku: va[k].sku, nombre: va[k].nombre, pidio: 0, por: [], va: va[k].total });
  });
  if (!items.length) return { texto: cab + SEP_DIF + 'sin diferencias', nota: '' };
  const varios = origenes.length > 1;
  const linea = (it, conNombre) => [it.sku.split(SEP_DIF).join(' - '),
    it.pidio ? 'pidió ' + it.pidio + (varios ? ' (' + it.por.join(', ') + ')' : '') : 'no pidió',
    it.va ? 'va ' + it.va : 'no va'].concat(conNombre && it.nombre ? [it.nombre] : []).join(SEP_DIF);
  let texto = [cab].concat(items.map(it => linea(it, true))).join('\n');
  if (texto.length <= TOPE_DIFERENCIAS) return { texto, nota: '' };
  // No entra con los nombres: sin nombres (codigo y cantidades)
  const cabSin = cab + SEP_DIF + 'sin nombres (no entraban)';
  const sin = items.map(it => linea(it, false));
  texto = [cabSin].concat(sin).join('\n');
  if (texto.length <= TOPE_DIFERENCIAS) return { texto, nota: 'diferencias sin nombres' };
  // Tampoco: se corta, y la ultima linea dice cuantas faltan
  const cola = n => '… y ' + n + (n === 1 ? ' diferencia más que no entra' : ' diferencias más que no entran') + ' en la celda';
  const partes = [cabSin];
  let largo = cabSin.length, k = 0;
  while (k < sin.length && largo + 1 + sin[k].length + 1 + cola(sin.length).length <= TOPE_DIFERENCIAS) {
    partes.push(sin[k]);
    largo += 1 + sin[k].length;
    k++;
  }
  partes.push(cola(sin.length - k));
  return { texto: partes.join('\n'), nota: 'diferencias recortadas' };
}

/**
 * Las diferencias de una revision, con la cabecera ya leida (para los numeros
 * de los CLI). lineasOrigen: { id: [[fila, valores]] } de filasDeIds, o null si
 * la lectura fallo (errorLectura dice que paso). Nunca lanza: si algo falla, el
 * texto dice "sin calcular" y el pedido se guarda igual
 */
function diferenciasDelPedido(origenes, lineasOrigen, errorLectura, filasCab, lineasRev) {
  const numeroDe = {};
  for (let k = 1; k < filasCab.length; k++) {
    const id = String(filasCab[k][0]).trim();
    if (origenes.indexOf(id) >= 0 && !(id in numeroDe)) numeroDe[id] = etiquetaGuardada(filasCab[k][COL_NUMERO - 1], k);
  }
  const lista = origenes.map(id => ({ numero: numeroDe[id] || '',
    lineas: lineasOrigen ? (lineasOrigen[id] || []).map(x => x[1]) : null }));
  try {
    let motivo = errorLectura || '';
    if (!motivo) {
      const sinLineas = lista.filter(o => !o.lineas.length);
      if (sinLineas.length) motivo = sinLineas.map(o => o.numero || 'un pedido sin número').join(', ') + ' sin líneas';
    }
    return textoDiferencias(lista, lineasRev, motivo);
  } catch (e) {
    console.warn('guardar_pedido: diferencias: ' + e);
    return textoDiferencias(lista, [], 'error al calcular');
  }
}

/**
 * Lee la celda diferencias_cliente. null si esta vacia (el pedido no viene de
 * un CLI, o es anterior a la tanda 2b). Si el texto respeta la gramatica:
 * { texto, legible: true, medido, sinDiferencias, sinCalcular, sinNombres,
 * recortado, faltan, pedidos, items: [{ sku, nombre, pidio, porOrigen:
 * [{ numero, cantidad }], va }] }. medido: false si dice "sin calcular". Si no
 * la respeta (alguien la edito a mano): { texto: <tal cual>, legible: false,
 * items: [] }. Nunca lanza: ver_pedido no se rompe por esta celda
 */
function leerDiferencias(v) {
  let texto = '';
  try {
    texto = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
  } catch (e) {
    return null;
  }
  if (!texto.trim()) return null;
  const crudo = { texto, legible: false, medido: null, sinDiferencias: false, sinCalcular: '', sinNombres: false,
    recortado: false, faltan: 0, pedidos: [], items: [] };
  try {
    const L = SEP_DIF.length;
    const lineas = texto.replace(/\r\n?/g, '\n').split('\n');
    while (lineas.length > 1 && lineas[lineas.length - 1].trim() === '') lineas.pop();
    if (lineas[0].indexOf('v1' + SEP_DIF) !== 0) return crudo;
    const partes = lineas[0].slice(2 + L).split(SEP_DIF);
    const pedidos = partes[0].split(' + ').map(s => s.trim());
    if (pedidos.some(s => !s)) return crudo;
    const marca = partes.slice(1).join(SEP_DIF);
    const r = { texto, legible: true, medido: true, sinDiferencias: false, sinCalcular: '', sinNombres: false,
      recortado: false, faltan: 0, pedidos, items: [] };
    if (marca === 'sin diferencias' || marca.indexOf('sin calcular: ') === 0) {
      if (lineas.length !== 1) return crudo;
      if (marca === 'sin diferencias') r.sinDiferencias = true;
      else { r.medido = false; r.sinCalcular = marca.slice('sin calcular: '.length); }
      return r;
    }
    if (marca === 'sin nombres (no entraban)') r.sinNombres = true;
    else if (marca) return crudo;
    const cuerpo = lineas.slice(1);
    const cola = /^… y (\d+) diferencias? más que no entran? en la celda$/.exec(cuerpo[cuerpo.length - 1] || '');
    if (cola) { r.recortado = true; r.faltan = Number(cola[1]); cuerpo.pop(); }
    if (!cuerpo.length && !r.recortado) return crudo;
    const NUM = /^\d+(?:\.\d+)?$/;
    for (const l of cuerpo) {
      const i1 = l.indexOf(SEP_DIF);
      const i2 = i1 < 0 ? -1 : l.indexOf(SEP_DIF, i1 + L);
      if (i2 < 0) return crudo;
      const i3 = l.indexOf(SEP_DIF, i2 + L);
      const sku = l.slice(0, i1).trim();
      const cp = l.slice(i1 + L, i2), cv = i3 < 0 ? l.slice(i2 + L) : l.slice(i2 + L, i3);
      const nombre = i3 < 0 ? '' : l.slice(i3 + L);
      if (!sku) return crudo;
      let pidio = 0, porOrigen = [];
      if (cp !== 'no pidió') {
        const m = /^pidió (\S+)(?: \((.+)\))?$/.exec(cp);
        if (!m || !NUM.test(m[1])) return crudo;
        pidio = Number(m[1]);
        if (m[2] !== undefined) {
          for (const x of m[2].split(', ')) {
            const mm = /^(.+): (\S+)$/.exec(x);
            if (!mm || !NUM.test(mm[2])) return crudo;
            porOrigen.push({ numero: mm[1], cantidad: Number(mm[2]) });
          }
          if (Math.abs(porOrigen.reduce((a, x) => a + x.cantidad, 0) - pidio) > 0.0005) return crudo;
        } else if (pedidos.length === 1) {
          porOrigen = [{ numero: pedidos[0], cantidad: pidio }];
        } else {
          return crudo;
        }
      }
      let vaN = 0;
      if (cv !== 'no va') {
        const m = /^va (\S+)$/.exec(cv);
        if (!m || !NUM.test(m[1])) return crudo;
        vaN = Number(m[1]);
      }
      if (pidio === vaN) return crudo;
      r.items.push({ sku, nombre, pidio, porOrigen, va: vaN });
    }
    return r;
  } catch (e) {
    return crudo;
  }
}

function accionGuardarPedido(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });

  
  if (!ROLES_PEDIDO.includes(String(p.rol || '').trim())) {
    return responder({ ok: false, error: 'rol_sin_permiso' });
  }

  const ped = body.pedido;
  if (!ped || !Array.isArray(ped.lineas)) {
    return responder({ ok: false, error: 'pedido_vacio' });
  }

  // Observaciones: solo de un vendedor o admin, y validadas contra la hoja
  const conObs = Array.isArray(ped.observaciones) && ped.observaciones.length > 0;
  if (conObs && String(p.rol || '').trim() === 'cliente_estandar') {
    return responder({ ok: false, error: 'observaciones_no_permitidas' });
  }
  // Un cliente no revisa pedidos: si trae origen (o diferencias, que son de una
  // revision), se rechaza antes de escribir. Sin esto, mandando el id de otro de
  // sus pedidos lo sacaria de la bandeja sin que nadie lo revise. La app del
  // cliente manda idOrigen vacio
  if (String(p.rol || '').trim() === 'cliente_estandar' &&
      (origenesDe(ped.idOrigen).length || (ped.diferencias !== undefined && ped.diferencias !== null))) {
    return responder({ ok: false, error: 'origen_no_permitido' });
  }
  const vo = validarObservaciones(conObs ? ped.observaciones : null);
  if (vo.error) return responder({ ok: false, error: vo.error });
  const obs = vo.obs;

  // Sin articulos solo si tiene al menos una observacion (pedido solo de observaciones)
  if (!ped.lineas.length && !obs.length) {
    return responder({ ok: false, error: 'pedido_vacio' });
  }

  const cuenta = String(ped.cliente || '').trim();
  if (!cuenta) return responder({ ok: false, error: 'falta_cliente' });

  // Un vendedor solo puede pedir para sus clientes
  const datosCli = getFinanzasCliente(cuenta);

  // Semaforo calculado aca: el cliente no recibe el cupo, asi que su
  // navegador no puede calcularlo. Ademas el dato no depende del frontend.
  // Sobre el neto: el mismo total con el que se calcula el excedente
  const sem = calcularSemaforo(ped.lineas, Number(datosCli ? datosCli.cupoMes : 0), ped.totalNeto);
  const excedente = Math.round(((ped.totalNeto || 0) - sem.cupo) * 100) / 100;


  if (!datosCli) return responder({ ok: false, error: 'cliente_no_encontrado' });
  if (p.rol === 'vendedor_estandar' && datosCli.vendedor !== p.cod) {
    return responder({ ok: false, error: 'cliente_de_otro_vendedor' });
  }
  if (p.rol === 'cliente_estandar' && cuenta !== String(p.usr)) {
    return responder({ ok: false, error: 'no_autorizado' });
  }

  // Cliente nuevo: en una cuenta puente el pedido trae los datos del comercio
  // (y solo ahi). Se rechaza antes de escribir nada
  const esAlta = esCuentaAlta(cuenta);
  let alta = null;
  if (esAlta || ped.alta) {
    if (!esAlta) return responder({ ok: false, error: 'alta_no_permitida' });
    const va = validarAlta(ped.alta, ped.lista);
    if (va.error) return responder({ ok: false, error: va.error });
    alta = va.alta;
  }

  const inicio = Date.now();
  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  const hCab = ss.getSheetByName('pedidos_cabecera');
  const hLin = ss.getSheetByName('pedidos_lineas');
  const filasLin = filasLineasPedido(ped, sem);
  // Datos del registro de guardados; numero, fila y verificacion se completan despues
  const reg = { inicio, id: ped.id, cuenta, lineas: ped.lineas.length, neto: ped.totalNeto || 0 };

  // Diferencias con lo que pidio el cliente (tanda 2b): las lineas de los
  // pedidos de origen se leen ANTES del bloqueo, asi los demas guardados no
  // esperan esta lectura. Las lineas de un pedido del cliente no cambian despues
  // de guardado (cambiar_cuenta no cambia sku ni cantidad), asi que no hace falta
  // el bloqueo. Lo que mande la app en ped.diferencias no se usa. Si la lectura
  // falla, el pedido se guarda igual y la celda dice "sin calcular"
  const origenesDif = origenesDe(ped.idOrigen);
  let lineasOrigen = null, errorOrigen = '';
  if (origenesDif.length) {
    try {
      lineasOrigen = filasDeIds(hLin, origenesDif, 5);
    } catch (e) {
      errorOrigen = 'no se pudieron leer las líneas';
      console.warn('guardar_pedido: lineas de los pedidos del cliente: ' + e);
    }
  }

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);

    // Una sola lectura de la cabecera, dentro del bloqueo: sirve para saber si
    // el pedido ya existe, para los encabezados (columnas por nombre) y para el
    // numero (el mayor ya guardado)
    const filasCab = hCab.getDataRange().getValues();
    const encCab = filasCab[0].map(x => String(x).trim());

    // Idempotencia: si ya existe la cabecera con ese id, no se duplica. Si el
    // contenido no coincide, se avisa en vez de responder exito en silencio.
    // Si coincide, se completan las lineas y observaciones que falten, se
    // verifica y se responde exito
    for (let i = 1; i < filasCab.length; i++) {
      if (String(filasCab[i][0]).trim() === String(ped.id)) {
        const mismasLineas = Number(filasCab[i][7]) === ped.lineas.length;
        const mismoTotal = Math.abs(Number(filasCab[i][10]) - Number(ped.totalNeto || 0)) < 0.01;
        // Un alta sin cuenta todavia no tiene numero APP: su columna numero
        // guarda el ALTA-n, y se responde con ese
        const faltaCuenta = esFaltaCuenta(filasCab[i][14]);
        const hAltasDup = alta ? hojaAltas(ss) : null;
        const cAlta = encCab.indexOf('alta');
        const numGuardado = etiquetaGuardada(filasCab[i][COL_NUMERO - 1], i);
        reg.numero = numGuardado;
        if (!mismasLineas || !mismoTotal) {
          registrarGuardado(ss, { ...reg, fila: i + 1, verificacion: 'id_con_otro_contenido' });
          confirmarEscrituras();
          return responder({ ok: false, error: 'id_con_otro_contenido', numero: numGuardado, id: ped.id });
        }
        const hObsDup = obs.length ? hojaObsPedidos(ss) : null;
        // La entrega, con su viaje y su "despues de quien" en el detalle por si
        // falta escribir su fila (sin rechazar: el pedido ya esta guardado)
        const entDup = obs.find(o => o.efecto === 'entrega');
        if (entDup) { completarViaje(entDup); completarDespues(entDup, cuenta); }
        const fechaCab = filasCab[i][1] instanceof Date ? filasCab[i][1] : new Date();
        const filasObsDup = hObsDup ? filasObsPedido(ped.id, fechaCab, cuenta, numGuardado, obs) : [];
        // Los datos del comercio tambien se completan y se verifican
        const etiquetaAltaDup = faltaCuenta ? numGuardado : String((cAlta >= 0 && filasCab[i][cAlta]) || '').trim();
        const altaDup = alta && hAltasDup && etiquetaAltaDup ? { hoja: hAltasDup,
          fila: filaAltaPedido(ped.id, etiquetaAltaDup,
            fechaCab, String(filasCab[i][4] || ''), cuenta, alta, ped.totalNeto || 0) } : null;
        let completadas = 0, vd = null;
        for (let pasada = 1; pasada <= 2; pasada++) {
          const g = guardarFaltantes(hCab, hLin, hObsDup, ped.id, filasLin, filasObsDup, numGuardado, null, false, altaDup);
          completadas += g.n;
          vd = g.escribio
            ? verificarGuardado(hCab, hLin, hObsDup, ped.id, filasLin.length, filasObsDup.length, i + 1, altaDup && altaDup.hoja)
            : verificarDesdeEstado(g.est, filasLin.length, filasObsDup.length, i + 1, !!altaDup);
          if (vd.ok) break;
          console.warn('guardar_pedido: verificacion ' + pasada + ' (duplicado) ' + ped.id + ': ' + vd.texto);
        }
        if (!vd.ok) {
          registrarGuardado(ss, { ...reg, fila: vd.fila, verificacion: vd.texto });
          confirmarEscrituras();
          return responder({ ok: false, error: 'verificacion_fallida', id: ped.id });
        }
        if (completadas) console.warn('guardar_pedido: ' + ped.id + ' completado con ' + completadas + ' filas');
        // Diferencias: si el primer intento no llego a escribirlas (por ejemplo,
        // fallo despues de verificar), se completan. Una celda escrita no se toca
        let notaDup = '';
        const cDifDup = encCab.indexOf(COL_DIFERENCIAS);
        const yaDif = cDifDup >= 0 ? filasCab[i][cDifDup] : '';
        if (origenesDif.length && cDifDup >= 0 && String(yaDif === null || yaDif === undefined ? '' : yaDif).trim() === '') {
          try {
            const dd = diferenciasDelPedido(origenesDif, lineasOrigen, errorOrigen, filasCab, ped.lineas);
            hCab.getRange(i + 1, cDifDup + 1).setValue(dd.texto);
            notaDup = ', diferencias completadas';
          } catch (e) {
            console.warn('guardar_pedido: diferencias del duplicado ' + ped.id + ': ' + e);
          }
        }
        registrarGuardado(ss, { ...reg, fila: vd.fila,
          verificacion: (completadas ? 'duplicado, completadas ' + completadas : 'duplicado') + notaDup });
        confirmarEscrituras();
        return responder({ ok: true, duplicado: true, numero: numGuardado, id: ped.id,
                           ...(faltaCuenta ? { alta: true } : {}),
                           ...(completadas ? { completadas } : {}) });
      }
    }

    // Un cliente arma pedidos solo si su cuenta esta en clientes_carrito (config),
    // no solo porque la app le muestre el carrito. Va despues del control de
    // repetido: un reintento de un pedido ya guardado responde bien aunque
    // mientras tanto hayan sacado la cuenta de la lista. No escribe nada
    if (String(p.rol || '').trim() === 'cliente_estandar' && cuentasCarrito().indexOf(cuenta) < 0) {
      return responder({ ok: false, error: 'carrito_no_habilitado' });
    }

    // Cada linea con una cantidad que sea un numero mayor que cero. Va despues
    // del control de duplicado: el reintento de un pedido ya guardado responde
    // como siempre. No escribe nada
    if (ped.lineas.some(l => !l || cantidadInvalida(l.cantidad))) {
      return responder({ ok: false, error: 'cantidad_invalida' });
    }

    // Un pedido del cliente se revisa una sola vez: si alguno de los origenes de
    // este pedido ya figura en P de otra fila no anulada (sola o en una lista),
    // se rechaza antes de escribir y se dice cual es esa revision. Va despues del
    // control de duplicado: el reintento de esta misma revision responde como
    // duplicado. Con la cabecera ya leida: ninguna lectura de mas
    const origenesPed = origenesDe(ped.idOrigen);
    for (let i = 1; origenesPed.length && i < filasCab.length; i++) {
      if (esAnulado(filasCab[i][14])) continue;
      const ya = origenesDe(filasCab[i][15]);
      if (!origenesPed.some(o => ya.indexOf(o) >= 0)) continue;
      const numRev = etiquetaGuardada(filasCab[i][COL_NUMERO - 1], i);
      registrarGuardado(ss, { ...reg, fila: i + 1, verificacion: 'origen_ya_revisado ' + numRev });
      confirmarEscrituras();
      return responder({ ok: false, error: 'origen_ya_revisado', numero: numRev, id: ped.id });
    }

    // Tanda 10: un pedido del cliente descartado (columna O anulada, desde la
    // app o a mano) no se revisa: si alguno de los origenes de este pedido esta
    // anulado, se rechaza antes de escribir y se dice cual. Un pedido sin
    // origenes no entra al bucle. Solo mira las filas de esos origenes, con la
    // cabecera ya leida: ninguna lectura de mas. Va despues de origen_ya_revisado,
    // asi un origen revisado y anulado a mano responde como siempre
    for (let i = 1; origenesPed.length && i < filasCab.length; i++) {
      if (origenesPed.indexOf(String(filasCab[i][0]).trim()) < 0 || !esAnulado(filasCab[i][14])) continue;
      const numDesc = etiquetaGuardada(filasCab[i][COL_NUMERO - 1], i);
      registrarGuardado(ss, { ...reg, fila: i + 1, verificacion: 'origen_descartado ' + numDesc });
      confirmarEscrituras();
      return responder({ ok: false, error: 'origen_descartado', numero: numDesc, id: ped.id });
    }

    // Con observaciones, su hoja tiene que estar bien armada antes de escribir nada
    const hObs = obs.length ? hojaObsPedidos(ss) : null;
    if (obs.length && !hObs) {
      return responder({ ok: false, error: 'faltan_columnas_obs' });
    }

    // Cliente nuevo: su hoja tiene que estar bien armada antes de escribir nada
    const hAltas = alta ? hojaAltas(ss) : null;
    if (alta && !hAltas) {
      return responder({ ok: false, error: 'faltan_columnas_alta' });
    }

    // Entrega especial: fecha fuera de rango (de ayer a hoy + 180), sigla que
    // no esta en la lista de repartidores, viaje que falta en un dia de dos
    // viajes, o "despues de quien" que falta o no vale (revisarEntrega). Se
    // rechaza solo si de este pedido no hay nada escrito, y entonces el error
    // (entrega_vencida, entrega_quien_invalido, entrega_falta_viaje,
    // entrega_falta_despues, entrega_despues_invalido) garantiza que no se
    // guardo nada: la app lo manda a corregir. Uno ya guardado salio arriba
    // por el camino de duplicado; uno que un intento anterior dejo a medias
    // ya habia pasado estos controles: se completa. Las lecturas de mas, solo
    // en este caso raro
    const ent = obs.find(o => o.efecto === 'entrega');
    const errEntrega = ent ? revisarEntrega(ent, cuenta) : '';
    if (errEntrega) {
      const hayAlgo = filasDeId(hLin, ped.id).length > 0 ||
        (hObs && filasDeId(hObs, ped.id).length > 0) ||
        (hAltas && filasDeId(hAltas, ped.id).length > 0);
      if (!hayAlgo) return responder({ ok: false, error: errEntrega });
    }

    const ahora = new Date();
    // El cliente de prueba lleva su propia numeracion (PRU-n, guardada como
    // texto): no consume ni altera la de los pedidos reales. Un cliente nuevo
    // no lleva numero APP hasta que se le asigna la cuenta: solo su ALTA-n. El
    // pedido que arma un cliente lleva su serie aparte (CLI-n, texto): lo que se
    // imprime es su revision, con numero APP, y asi la serie APP no tiene huecos.
    // Prioridad: alta, prueba (la cuenta de prueba sigue con PRU aunque la cargue
    // un cliente), cliente y la normal. Los contadores se guardan recien despues
    // de verificar: un intento fallido no consume numero
    const prueba = !alta && cuenta === cuentaPrueba();
    const delCliente = !alta && !prueba && String(p.rol || '').trim() === 'cliente_estandar';
    const numero = alta ? '' : prueba ? siguienteNumeroPrueba(filasCab)
      : delCliente ? siguienteNumeroCliente(filasCab) : siguienteNumeroPedido(filasCab);
    const etiqueta = alta ? siguienteNumeroAlta(hAltas, filasCab) : prueba || delCliente ? numero : etiquetaPedido(numero);
    reg.numero = etiqueta;
    const filasObs = obs.length ? filasObsPedido(ped.id, ahora, cuenta, etiqueta, obs) : [];

    // La cabecera: 30 columnas por posicion (appendRow, como el v34) y despues
    // las de nombre. semaforo_base: criterio del semaforo (vacio en los pedidos
    // viejos, que se midieron sobre el bruto). desc_total_extra_pct: segundo
    // descuento sobre el total, en cascada (solo junto con el -7%)
    const extra = Number(ped.descuentoExtra) || 0;
    const porNombre = { semaforo_base: 'neto' };
    if (extra) porNombre.desc_total_extra_pct = extra;
    // alta: el ALTA-n queda en la cabecera aun despues de asignar la cuenta, asi
    // un rojo de cliente nuevo se distingue de un rojo real en el analisis
    if (alta) porNombre.alta = etiqueta;
    // diferencias_cliente: solo en una revision de pedidos del cliente
    let notaDif = '';
    if (origenesDif.length) {
      const dif = diferenciasDelPedido(origenesDif, lineasOrigen, errorOrigen, filasCab, ped.lineas);
      porNombre[COL_DIFERENCIAS] = dif.texto;
      notaDif = encCab.indexOf(COL_DIFERENCIAS) < 0 ? 'sin columna ' + COL_DIFERENCIAS : dif.nota;
    }
    const filaCab = [
      ped.id,
      ahora,
      cuenta,
      alta ? comoTexto(alta.comercio) : datosCli.nombre,
      p.cod || '',
      p.usr || '',
      ped.canal || 'app',
      ped.lineas.length,
      ped.totalBruto || 0,
      ped.descuentoTotal || 0,
      ped.totalNeto || 0,
      ped.descEfectivoGlobal || 0,
      obs.length ? resumenObservaciones(obs) : (ped.motivo || ''),
      ped.obsLibre || '',
      alta ? ESTADO_FALTA_CUENTA : 'recibido',
      // P: los origenes normalizados (sin espacios, vacios ni repetidos)
      origenesDe(ped.idOrigen).join(','),
      ped.revision || 0,
      ped.lista || '',
      sem.cupo,
      excedente > 0 ? excedente : 0,
      sem.peor,
      Math.round(sem.verde * 100) / 100,
      Math.round(sem.amarillo * 100) / 100,
      Math.round(sem.rojo * 100) / 100,
      datosCli ? Number(datosCli.pgProm3M) || 0 : 0,
      '',                          // impreso
      '',                          // fecha_impresion
      '',                          // impreso_por
      String(p.rol || '').trim(),   // rol_creador
      alta ? etiqueta : numero     // numero (ALTA-n hasta que se asigne la cuenta)
    ];

    // 1. Lineas, observaciones y cabecera que falten, con un flush; 2. releer y
    // confirmar que esta todo. Si falta algo, una segunda pasada escribe solo lo
    // que falta. Si sigue faltando: error, sin grabar el numero (la app deja el
    // pedido pendiente)
    const altaNueva = alta ? { hoja: hAltas,
      fila: filaAltaPedido(ped.id, etiqueta, ahora, p.cod || '', cuenta, alta, ped.totalNeto || 0) } : null;
    let v = null;
    for (let pasada = 1; pasada <= 2; pasada++) {
      guardarFaltantes(hCab, hLin, hObs, ped.id, filasLin, filasObs, etiqueta, filaCab, pasada === 1, altaNueva);
      v = verificarGuardado(hCab, hLin, hObs, ped.id, filasLin.length, filasObs.length, 0, hAltas);
      if (v.ok) break;
      console.warn('guardar_pedido: verificacion ' + pasada + ' ' + ped.id + ': ' + v.texto);
    }
    if (!v.ok) {
      registrarGuardado(ss, { ...reg, fila: v.fila, verificacion: v.texto });
      confirmarEscrituras();
      return responder({ ok: false, error: 'verificacion_fallida', id: ped.id });
    }

    if (alta) guardarUltimoAlta(etiqueta);
    else if (delCliente) guardarUltimoCliente(numero);
    else guardarUltimoNumero(prueba, numero);
    // Lo que va despues de verificar (columnas por nombre y registro), con un
    // solo flush antes de responder
    try {
      escribirPorEncabezado(hCab, v.fila, porNombre, encCab);
    } catch (e) {
      console.warn('guardar_pedido: columnas por nombre de ' + ped.id + ': ' + e);
    }
    registrarGuardado(ss, { ...reg, fila: v.fila,
      verificacion: (alta ? 'ok, alta sin cuenta' : 'ok') + (notaDif ? ', ' + notaDif : '') });
    confirmarEscrituras();
    return responder({
      ok: true,
      id: ped.id,
      numero: etiqueta,
      prueba,
      ...(alta ? { alta: true } : {}),
      fecha: ahora.toISOString()
    });

  } catch (err) {
    const msg = String((err && err.message) || err);
    registrarGuardado(ss, { ...reg, verificacion: msg === 'lineas_con_otro_contenido' ? msg : 'error: ' + msg });
    confirmarEscrituras();
    if (msg === 'lineas_con_otro_contenido') return responder({ ok: false, error: msg, id: ped.id });
    return responder({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}


// ---------- cambio de cuenta de un pedido confirmado ----------
// Un pedido cargado con el cliente equivocado se pasa a la cuenta correcta. Lo
// puede hacer el vendedor que lo cargo (columna vendedor = su codigo; a un
// cliente suyo y dentro de DIAS_CAMBIO_VENDEDOR), un admin u oficina. Las
// lineas que tomaban la lista del cliente (y las de promocion) las recalcula el
// navegador, que tiene los precios; las de otra lista o precio especial no
// cambian (se controla aca). Los totales y el semaforo los recalcula el
// servidor. Si el pedido ya se imprimio (o tiene un intento sin confirmar),
// vuelve a pendientes y la hoja nueva sale como reemplazo: la cabecera guarda
// a que cuenta NO se le entrega (cuenta_anterior). Cada cambio queda en la
// hoja cambios_cuenta (solo se agregan filas).
const HOJA_CAMBIOS = 'cambios_cuenta';
const COLS_CAMBIOS = ['fecha_hora', 'id_pedido', 'numero', 'cuenta_anterior', 'nombre_anterior', 'cuenta_nueva',
  'nombre_nueva', 'lista_anterior', 'lista_nueva', 'quien', 'rol', 'estaba_impreso', 'fecha_impresion_anterior',
  'impreso_por_anterior', 'total_anterior', 'total_nuevo', 'lineas_cambiadas', 'detalle_lineas', 'version'];
// Columnas de pedidos_cabecera, por nombre (las agrega prepararCambioCuenta)
const COLS_CAMBIO_CAB = ['cuenta_anterior', 'nombre_anterior', 'impresion_anterior', 'cambio_cuenta', 'cambio_cuenta_por'];
const ROLES_CAMBIO = ['admin', 'vendedor_estandar', 'oficina'];
const DIAS_CAMBIO_VENDEDOR = 14;
const DIAS_MIS_PEDIDOS = 14;
const MAX_MIS_PEDIDOS = 100;
const MECANISMOS_FIJOS = ['otra_lista', 'precio_libre'];       // decision del vendedor: no se tocan
const MECANISMOS_CLIENTE = ['lista_cliente', 'promocion'];     // dependen del cliente: se recalculan
const N_COLS_LIN = 17;                                          // pedidos_lineas, A a Q

/** Dias de calendario (Argentina) desde la fecha de un pedido hasta hoy; Infinity si no es una fecha */
function diasDesde(fecha) {
  const d = fecha instanceof Date ? fecha : new Date(fecha);
  if (isNaN(d)) return Infinity;
  const zona = 'America/Argentina/Buenos_Aires';
  const a = Utilities.formatDate(d, zona, 'yyyy-MM-dd').split('-').map(Number);
  const h = Utilities.formatDate(new Date(), zona, 'yyyy-MM-dd').split('-').map(Number);
  return Math.round((Date.UTC(h[0], h[1] - 1, h[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 86400000);
}

/**
 * Desplazamiento de la zona respecto de UTC en ese instante, en milisegundos
 * (Argentina hoy: -10800000). Se le pregunta a Utilities.formatDate con el
 * patron 'Z' ("-0300"): no se supone, asi un cambio de hora (horario de
 * verano) se toma solo. Si la respuesta no se puede leer, error: un filtro
 * corrido una hora sacaria pedidos sin que nadie se entere
 */
function desplazamientoMs(ms, zona) {
  const z = String(Utilities.formatDate(new Date(ms), zona, 'Z')).trim();
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(z);
  if (!m) throw new Error('zona_ilegible: ' + z);
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) * 60000;
}

/**
 * Primer instante del dia iso ('yyyy-MM-dd') en la zona, en ms: su medianoche,
 * o el primer momento que existe si esa noche se adelanto el reloj. Primero con
 * el desplazamiento del mediodia de ese dia y despues con el del instante que
 * resulta: si esa noche cambio la hora, la segunda vuelta lo corrige. Dos
 * llamadas a formatDate
 */
function inicioDelDia(iso, zona) {
  const p = String(iso).split('-').map(Number);
  const base = Date.UTC(p[0], p[1] - 1, p[2]);
  const t = base - desplazamientoMs(base + 12 * 3600000, zona);
  return base - desplazamientoMs(t, zona);
}

/**
 * Inicio del dia de hoy menos k dias en Argentina (k negativo: dias que
 * vienen), en ms. hoy (opcional): el 'yyyy-MM-dd' de Argentina ya calculado,
 * para usar el mismo en dos limites. En un bucle, comparar instantes da
 * exactamente lo mismo que diasDesde fila por fila, sin llamar a formatDate en
 * cada fila (costaba unos 1,7 ms por fila):
 *   diasDesde(f) <= n  <=>  instanteDe(f) >= medianocheAR(n)
 *   diasDesde(f) >= a  <=>  instanteDe(f) <  medianocheAR(a - 1)
 * Una fecha ilegible (NaN en instanteDe, Infinity en diasDesde) queda afuera en
 * las dos (toda comparacion con NaN da false); igual se descarta antes, con
 * Number.isFinite, para que se lea
 */
function medianocheAR(k, hoy) {
  const zona = 'America/Argentina/Buenos_Aires';
  const h = String(hoy || Utilities.formatDate(new Date(), zona, 'yyyy-MM-dd')).split('-').map(Number);
  return inicioDelDia(new Date(Date.UTC(h[0], h[1] - 1, h[2] - k)).toISOString().slice(0, 10), zona);
}

/** La hoja cambios_cuenta, si tiene las columnas en orden; si no, null */
function hojaCambios(ss) {
  const h = ss.getSheetByName(HOJA_CAMBIOS);
  if (!h) return null;
  const enc = h.getRange(1, 1, 1, COLS_CAMBIOS.length).getValues()[0].map(x => String(x).trim());
  return COLS_CAMBIOS.some((n, k) => enc[k] !== n) ? null : h;
}

/** Como estaba impreso un pedido (fila de la cabecera): 'si', 'intento' o 'no' */
function estadoImpresion(f, I) {
  if (String(f[I.impreso] || '').trim().toUpperCase() === 'SI') return 'si';
  if (I.intento >= 0 && f[I.intento] !== '' && f[I.intento] !== null && f[I.intento] !== undefined) return 'intento';
  return 'no';
}

/** Indices de las columnas de la cabecera que usa el cambio de cuenta (-1 si falta) */
function indicesCambio(enc) {
  const c = n => enc.indexOf(n);
  return { impreso: c('impreso'), fechaImp: c('fecha_impresion'), impresoPor: c('impreso_por'),
    intento: c('intento_impresion'), intentoPor: c('intento_por'), extra: c('desc_total_extra_pct'),
    estado: c('estado') >= 0 ? c('estado') : 14, rolCreador: c('rol_creador') >= 0 ? c('rol_creador') : 28,
    cuentaAnt: c('cuenta_anterior'), nombreAnt: c('nombre_anterior'), impAnt: c('impresion_anterior'),
    cambio: c('cambio_cuenta'), cambioPor: c('cambio_cuenta_por') };
}

/**
 * Si el pedido de la fila f se puede cambiar de cuenta (lo que no depende de la
 * cuenta nueva). Devuelve '' o el error
 */
function problemaDeCambio(f, I, p, cp) {
  const rol = String(p.rol || '').trim();
  if (esAnulado(f[I.estado])) return 'anulado';
  const rc = String(f[I.rolCreador] || '').trim();
  if (!rc || rc === 'cliente_estandar') return 'pedido_de_cliente';
  if (rol === 'vendedor_estandar') {
    if (String(f[4] || '').trim() !== String(p.cod)) return 'pedido_de_otro_vendedor';
    if (diasDesde(f[1]) > DIAS_CAMBIO_VENDEDOR) return 'fuera_de_plazo';
  }
  // Un alta sin cuenta tiene su propio camino (asignar_cuenta)
  if (esFaltaCuenta(f[I.estado]) || esCuentaAlta(f[2])) return 'cuenta_puente';
  if (esNumeroPrueba(f[COL_NUMERO - 1]) || (cp && String(f[2]).trim() === cp)) return 'cuenta_prueba';
  return '';
}

/**
 * Pedidos para cambiarles la cuenta: los que cargo el vendedor (o, para admin
 * y oficina, todos; body.vendedor filtra), de los ultimos DIAS_MIS_PEDIDOS,
 * los mas nuevos primero. Sin anulados, de clientes, altas sin cuenta ni
 * pruebas (un admin si las ve, marcadas). Campos explicitos: ni semaforo ni cupo
 */
function accionMisPedidos(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });
  const rol = String(p.rol || '').trim();
  if (!ROLES_CAMBIO.includes(rol)) return responder({ ok: false, error: 'rol_sin_permiso' });
  const esVendedor = rol === 'vendedor_estandar';
  const filtroVen = esVendedor ? String(p.cod) : String(body.vendedor || '').trim();

  const cab = SpreadsheetApp.openById(PLANILLA_ID).getSheetByName('pedidos_cabecera').getDataRange().getValues();
  const I = indicesCambio(cab[0].map(x => String(x).trim()));
  const cp = cuentaPrueba();
  const esAdmin = rol === 'admin';
  const pedidos = [];
  // Desde que instante entra: lo mismo que diasDesde <= DIAS_MIS_PEDIDOS, calculado una vez
  const desde = medianocheAR(DIAS_MIS_PEDIDOS);
  for (let i = 1; i < cab.length; i++) {
    const f = cab[i];
    const id = String(f[0] || '').trim();
    if (!id || esAnulado(f[I.estado]) || esFaltaCuenta(f[I.estado])) continue;
    const rc = String(f[I.rolCreador] || '').trim();
    if (!rc || rc === 'cliente_estandar') continue;
    if (filtroVen && String(f[4] || '').trim() !== filtroVen) continue;
    const t = instanteDe(f[1]);
    if (!Number.isFinite(t) || t < desde) continue;
    const prueba = esPedidoPrueba(f[COL_NUMERO - 1], f[2], cp);
    if (prueba && !esAdmin) continue;
    pedidos.push({
      id,
      numero: etiquetaGuardada(f[COL_NUMERO - 1], i),
      cliente: String(f[2]).trim(),
      nombre: String(f[3] || ''),
      fecha: f[1] instanceof Date ? f[1].toISOString() : String(f[1]),
      total: Number(f[10]) || 0,
      lineas: Number(f[7]) || 0,
      vendedor: String(f[4] || ''),
      impreso: estadoImpresion(f, I),
      cambiado: I.cambio >= 0 && f[I.cambio] !== '' && f[I.cambio] !== null && f[I.cambio] !== undefined,
      prueba
    });
  }
  pedidos.sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0));
  return responder({ ok: true, pedidos: pedidos.slice(0, MAX_MIS_PEDIDOS), dias: DIAS_MIS_PEDIDOS });
}

/**
 * Un pedido con todo lo que hace falta para recalcularlo con otro cliente:
 * cabecera (cuenta, lista, descuentos sobre el total, total, como esta impreso,
 * dias desde que se cargo) y lineas con su mecanismo y precios. Los mismos
 * permisos que cambiar_cuenta
 */
function accionPedidoParaCambio(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });
  if (!ROLES_CAMBIO.includes(String(p.rol || '').trim())) return responder({ ok: false, error: 'rol_sin_permiso' });
  const id = String(body.id || '').trim();
  if (!id) return responder({ ok: false, error: 'sin_ids' });

  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  const cab = ss.getSheetByName('pedidos_cabecera').getDataRange().getValues();
  const I = indicesCambio(cab[0].map(x => String(x).trim()));
  let i = 1;
  while (i < cab.length && String(cab[i][0]).trim() !== id) i++;
  if (i >= cab.length) return responder({ ok: false, error: 'no_encontrado' });
  const f = cab[i];
  const problema = problemaDeCambio(f, I, p, cuentaPrueba());
  if (problema) return responder({ ok: false, error: problema });

  const lineas = filasConId(ss.getSheetByName('pedidos_lineas'), id, N_COLS_LIN)
    .map(x => lineaGuardada(x[1])).sort((a, b) => a.orden - b.orden);
  const fechaImp = estadoImpresion(f, I) === 'si' ? f[I.fechaImp] : estadoImpresion(f, I) === 'intento' ? f[I.intento] : '';
  return responder({
    ok: true,
    id,
    numero: etiquetaGuardada(f[COL_NUMERO - 1], i),
    cliente: String(f[2]).trim(),
    nombre: String(f[3] || ''),
    fecha: f[1] instanceof Date ? f[1].toISOString() : String(f[1]),
    dias: diasDesde(f[1]),
    lista: String(f[17] || ''),
    descTotalPct: Number(f[9]) || 0,
    descExtraPct: I.extra >= 0 ? Number(f[I.extra]) || 0 : 0,
    totalNeto: Number(f[10]) || 0,
    impreso: estadoImpresion(f, I),
    fechaImpresion: fechaImp instanceof Date ? fechaImp.toISOString() : '',
    lineas
  });
}

/** Una fila de pedidos_lineas (A a Q) como objeto */
function lineaGuardada(v) {
  const num = x => (x === '' || x === null || x === undefined ? null : Number(x));
  return { orden: Number(v[1]) || 0, sku: String(v[2] || '').trim(), nombre: String(v[3] || ''),
    cantidad: Number(v[4]) || 0, listaCliente: String(v[5] || ''), listaAplicada: String(v[6] || ''),
    mecanismo: String(v[7] || '') || 'lista_cliente', precioBase: Number(v[8]) || 0, precio: Number(v[9]) || 0,
    descEfectivo: Number(v[10]) || 0, subtotal: Number(v[11]) || 0, origenLinea: String(v[12] || ''),
    descuentoLinea: num(v[14]), precioPromo: num(v[15]), promoDesde: num(v[16]) };
}

const r2c = x => Math.round(x * 100) / 100;   // el redondeo del carrito (carrito.js)

/**
 * Lineas nuevas de un cambio de cuenta: las que mando el navegador, controladas
 * contra las guardadas (gs: lineaGuardada de cada fila). Mismas lineas (orden,
 * sku, cantidad); las de otra lista o precio especial con el mismo mecanismo,
 * lista y precio (su precio_base si puede cambiar: es la referencia de la lista
 * del cliente); las demas, lista del cliente o promocion, con la lista nueva.
 * Subtotal y descuento efectivo los calcula el servidor, como el carrito.
 * Devuelve { lineas } o { error: 'lineas_distintas' }
 */
function validarLineasCambio(enviadas, gs, lista) {
  if (!Array.isArray(enviadas) || enviadas.length !== gs.length) return { error: 'lineas_distintas' };
  const porOrden = {};
  enviadas.forEach(e => { if (e && typeof e === 'object') porOrden[Number(e.orden)] = e; });
  const lineas = [];
  for (let k = 0; k < gs.length; k++) {
    const g = gs[k];
    const e = porOrden[g.orden];
    if (!e || String(e.sku || '').trim().toUpperCase() !== g.sku.toUpperCase() || Number(e.cantidad) !== g.cantidad) {
      return { error: 'lineas_distintas' };
    }
    const mec = String(e.mecanismo || '');
    const precio = Number(e.precio);
    const base = Number(e.precioBase);
    if (!isFinite(precio) || precio < 0) return { error: 'lineas_distintas' };
    let n;
    if (MECANISMOS_FIJOS.indexOf(g.mecanismo) >= 0) {
      if (mec !== g.mecanismo || Math.abs(precio - g.precio) > 0.005 ||
          String(e.listaAplicada || '').trim().toUpperCase() !== g.listaAplicada.toUpperCase()) {
        return { error: 'lineas_distintas' };
      }
      n = { ...g, precioBase: base > 0 ? r2c(base) : g.precioBase };
    } else {
      if (MECANISMOS_CLIENTE.indexOf(mec) < 0 || !(base >= 0)) return { error: 'lineas_distintas' };
      const enPromo = mec === 'promocion';
      const dl = Number(e.descuentoLinea) || 0;
      if (dl < 0 || dl >= 100) return { error: 'lineas_distintas' };
      n = { ...g, mecanismo: mec, listaAplicada: lista, precioBase: r2c(base), precio: r2c(precio), descuentoLinea: dl,
        precioPromo: enPromo && Number(e.precioPromo) > 0 ? r2c(Number(e.precioPromo)) : null,
        promoDesde: enPromo && Number(e.promoDesde) > 0 ? Math.floor(Number(e.promoDesde)) : null };
    }
    n.subtotal = r2c(n.precio * n.cantidad);
    n.descEfectivo = n.precioBase > 0 ? Math.round((1 - n.precio / n.precioBase) * 1000) / 10 : 0;
    lineas.push(n);
  }
  return { lineas };
}

/**
 * Totales del pedido con las lineas nuevas, con la misma cuenta que
 * carrito.js totales(): el descuento sobre el total (y el segundo, en cascada)
 * solo sobre las lineas que no estan en promocion
 */
function totalesCambio(lineas, d1, d2) {
  const bruto = r2c(lineas.reduce((a, l) => a + l.subtotal, 0));
  const enPromo = r2c(lineas.filter(l => l.mecanismo === 'promocion').reduce((a, l) => a + l.subtotal, 0));
  const factor = (1 - d1 / 100) * (1 - d2 / 100);
  const neto = r2c(enPromo + (bruto - enPromo) * factor);
  const aLista = r2c(lineas.reduce((a, l) => a + (l.precioBase || 0) * l.cantidad, 0));
  return { bruto, neto, descGlobal: aLista ? Math.round((1 - neto / aLista) * 1000) / 10 : 0 };
}

/**
 * Cambia la cuenta de un pedido confirmado. body: { id, cuentaNueva, lista
 * (la del cliente nuevo), lineas (recalculadas por el navegador: orden, sku,
 * cantidad, mecanismo, listaAplicada, precioBase, precio, descuentoLinea,
 * precioPromo, promoDesde), totalAnterior (el total que vio la persona: si no
 * coincide, otro lo cambio en el medio) }.
 * Escribe la cabecera (cuenta, nombre, lista, totales, semaforo; si estaba
 * impreso o con intento, lo vacia y guarda el aviso de reemplazo), las lineas
 * (F a Q, por orden), la cuenta de las observaciones y una fila en
 * cambios_cuenta. Relee la cabecera para verificar. Repetir el mismo cambio
 * (la respuesta se perdio) responde ok con yaCambiada, sin escribir
 */
function accionCambiarCuenta(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });
  const rol = String(p.rol || '').trim();
  if (!ROLES_CAMBIO.includes(rol)) return responder({ ok: false, error: 'rol_sin_permiso' });

  const id = String(body.id || '').trim();
  const cuenta = String(body.cuentaNueva || '').trim();
  const lista = String(body.lista || '').trim().toUpperCase();
  if (!id) return responder({ ok: false, error: 'sin_ids' });
  if (!/^\d{1,7}$/.test(cuenta)) return responder({ ok: false, error: 'cuenta_invalida' });
  if (esCuentaAlta(cuenta)) return responder({ ok: false, error: 'cuenta_puente' });
  const cp = cuentaPrueba();
  if (cp && cuenta === cp) return responder({ ok: false, error: 'cuenta_prueba' });
  if (!/^[A-Z]{1,2}$/.test(lista)) return responder({ ok: false, error: 'lista_invalida' });
  const cli = getFinanzasCliente(cuenta);
  if (!cli) return responder({ ok: false, error: 'cliente_no_encontrado' });

  const inicio = Date.now();
  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  const hCab = ss.getSheetByName('pedidos_cabecera');
  const hLin = ss.getSheetByName('pedidos_lineas');
  const hObs = hojaObsPedidos(ss);

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);

    const filasCab = hCab.getDataRange().getValues();
    const enc = filasCab[0].map(x => String(x).trim());
    const I = indicesCambio(enc);
    let i = 1;
    while (i < filasCab.length && String(filasCab[i][0]).trim() !== id) i++;
    if (i >= filasCab.length) return responder({ ok: false, error: 'no_encontrado' });
    const f = filasCab[i];
    const fila = i + 1;
    const problema = problemaDeCambio(f, I, p, cp);
    if (problema) return responder({ ok: false, error: problema });
    // Un vendedor pasa el pedido solo a un cliente suyo (lo mismo que pide
    // guardar_pedido); si no, la app le dice que se lo pida a la oficina
    if (rol === 'vendedor_estandar' && cli.vendedor !== p.cod) {
      return responder({ ok: false, error: 'cuenta_de_otro_vendedor' });
    }

    const cuentaAnt = String(f[2]).trim();
    const numero = etiquetaGuardada(f[COL_NUMERO - 1], i);
    const gs = filasConId(hLin, id, N_COLS_LIN);
    const guardadas = gs.map(x => lineaGuardada(x[1])).sort((a, b) => a.orden - b.orden);
    const filaDeOrden = {};
    gs.forEach(x => { filaDeOrden[Number(x[1][1]) || 0] = x[0]; });

    // Misma cuenta: un reintento de un cambio ya hecho (mismos precios) o un error
    if (cuentaAnt === cuenta) {
      const enviadas = Array.isArray(body.lineas) ? body.lineas : [];
      const mismas = I.cambio >= 0 && f[I.cambio] !== '' && enviadas.length === guardadas.length &&
        guardadas.every(g => enviadas.some(e => e && Number(e.orden) === g.orden &&
          String(e.mecanismo || '') === g.mecanismo && Math.abs(Number(e.precio) - g.precio) <= 0.005));
      if (mismas) return responder({ ok: true, id, numero, cuenta, nombre: String(f[3] || ''), yaCambiada: true });
      return responder({ ok: false, error: 'misma_cuenta' });
    }
    if (Math.abs(Number(f[10]) - Number(body.totalAnterior)) >= 0.01) {
      return responder({ ok: false, error: 'pedido_cambiado' });
    }
    if (guardadas.length !== (Number(f[7]) || 0)) return responder({ ok: false, error: 'lineas_distintas' });
    const vl = validarLineasCambio(body.lineas, guardadas, lista);
    if (vl.error) return responder({ ok: false, error: vl.error });
    const lineas = vl.lineas;

    // Las hojas del registro tienen que estar bien armadas antes de escribir nada
    const hCambios = hojaCambios(ss);
    if (!hCambios || COLS_CAMBIO_CAB.some(n => enc.indexOf(n) < 0) || I.intento < 0 || I.intentoPor < 0) {
      return responder({ ok: false, error: 'faltan_columnas_cambio' });
    }

    // Totales y semaforo con el cliente nuevo
    const d1 = Number(f[9]) || 0;
    const d2 = I.extra >= 0 ? Number(f[I.extra]) || 0 : 0;
    const t = totalesCambio(lineas, d1, d2);
    const sem = calcularSemaforo(lineas, Number(cli.cupoMes) || 0, t.neto);
    const excedente = r2c(t.neto - sem.cupo);

    // Impresion: la hoja que esta en el deposito dice la cuenta anterior
    const imp = estadoImpresion(f, I);
    const fechaImp = imp === 'si' ? f[I.fechaImp] : imp === 'intento' ? f[I.intento] : '';
    const porImp = imp === 'si' ? f[I.impresoPor] : imp === 'intento' ? f[I.intentoPor] : '';
    let aviso;   // [cuenta_anterior, nombre_anterior, impresion_anterior]
    if (imp !== 'no') aviso = [cuentaAnt, String(f[3] || ''), fechaImp];
    else if (String(f[I.cuentaAnt] || '').trim() === cuenta) aviso = ['', '', ''];   // vuelve a la de la hoja
    else aviso = [f[I.cuentaAnt], f[I.nombreAnt], f[I.impAnt]];
    const ahora = new Date();
    const quien = String(p.usr || '');

    // Lineas que cambiaron, para el registro: [orden, sku, mecanismo antes, precio antes, mecanismo despues, precio despues]
    const detalle = [];
    lineas.forEach((n, k) => {
      const g = guardadas[k];
      if (g.mecanismo !== n.mecanismo || Math.abs(g.precio - n.precio) > 0.005) {
        detalle.push([n.orden, n.sku, g.mecanismo, g.precio, n.mecanismo, n.precio]);
      }
    });

    const reg = { inicio, id, numero, cuenta, lineas: lineas.length, neto: t.neto, fila };
    // Primero las lecturas (filas de las observaciones) y despues las
    // escrituras, con un flush; repetir escribe los mismos valores
    const escribir = () => conReintentos(() => {
      const obsFilas = hObs ? filasDeId(hObs, id) : [];
      hCab.getRange(fila, 3, 1, 2).setValues([[cuenta, comoTexto(cli.nombre)]]);
      hCab.getRange(fila, 9).setValue(t.bruto);
      hCab.getRange(fila, 11, 1, 2).setValues([[t.neto, t.descGlobal]]);
      hCab.getRange(fila, 18, 1, 8).setValues([[lista, sem.cupo, excedente > 0 ? excedente : 0, sem.peor,
        r2c(sem.verde), r2c(sem.amarillo), r2c(sem.rojo), Number(cli.pgProm3M) || 0]]);
      if (imp !== 'no') {
        hCab.getRange(fila, I.impreso + 1, 1, 3).setValues([['', '', '']]);
        hCab.getRange(fila, I.intento + 1).setValue('');
        hCab.getRange(fila, I.intentoPor + 1).setValue('');
      }
      escribirPorEncabezado(hCab, fila, { cuenta_anterior: aviso[0], nombre_anterior: aviso[1],
        impresion_anterior: aviso[2], cambio_cuenta: ahora, cambio_cuenta_por: quien }, enc);
      lineas.forEach((n, k) => {
        hLin.getRange(filaDeOrden[n.orden], 6, 1, 12).setValues([[lista, n.listaAplicada, n.mecanismo, n.precioBase,
          n.precio, n.descEfectivo, n.subtotal, n.origenLinea, sem.colores[k] || '',
          n.descuentoLinea === null ? '' : n.descuentoLinea,
          n.precioPromo === null ? '' : n.precioPromo, n.promoDesde === null ? '' : n.promoDesde]]);
      });
      obsFilas.forEach(fo => hObs.getRange(fo, 3).setValue(cuenta));
      SpreadsheetApp.flush();
    }, 'cambiar_cuenta');

    let ok = false;
    for (let pasada = 1; pasada <= 2 && !ok; pasada++) {
      escribir();
      const rr = hCab.getRange(fila, 1, 1, 11).getValues()[0];
      ok = String(rr[0]).trim() === id && String(rr[2]).trim() === cuenta && Math.abs(Number(rr[10]) - t.neto) < 0.01;
      if (!ok) console.warn('cambiar_cuenta: verificacion ' + pasada + ' ' + id);
    }
    if (!ok) {
      registrarGuardado(ss, { ...reg, verificacion: 'error: cambiar cuenta ' + cuentaAnt + '→' + cuenta + ' no verificada' });
      confirmarEscrituras();
      return responder({ ok: false, error: 'verificacion_fallida' });
    }

    let sinRegistro = false;
    try {
      conReintentos(() => {
        hCambios.appendRow([ahora, id, numero, cuentaAnt, comoTexto(String(f[3] || '')), cuenta, comoTexto(cli.nombre),
          String(f[17] || ''), lista, quien, rol, imp === 'si' ? 'SI' : imp === 'intento' ? 'intento' : 'NO',
          fechaImp, porImp, Number(f[10]) || 0, t.neto, detalle.length, JSON.stringify(detalle), VERSION_API]);
        SpreadsheetApp.flush();
      }, 'cambios_cuenta');
    } catch (e) {
      // El cambio ya esta hecho y verificado; la cabecera guarda quien y cuando.
      // La falta queda a la vista en registro_guardados (abajo)
      sinRegistro = true;
      console.warn('cambiar_cuenta: no se escribio la fila de cambios_cuenta de ' + id + ': ' + e);
    }
    registrarGuardado(ss, { ...reg, verificacion: 'cuenta cambiada ' + cuentaAnt + '→' + cuenta +
      (imp !== 'no' ? ' (estaba impreso: vuelve a pendientes)' : '') +
      (sinRegistro ? ' · NO SE PUDO REGISTRAR EN cambios_cuenta' : '') });
    confirmarEscrituras();
    return responder({ ok: true, id, numero, cuenta, nombre: cli.nombre, totalNeto: t.neto,
      totalAnterior: Number(f[10]) || 0, estabaImpreso: imp !== 'no', lineasCambiadas: detalle.length });

  } catch (err) {
    return responder({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

/**
 * Para ejecutar una vez desde el editor, antes de publicar: crea la hoja
 * cambios_cuenta con sus encabezados y agrega al final de pedidos_cabecera las
 * columnas del cambio de cuenta que falten. No toca nada que ya exista
 */
function prepararCambioCuenta() {
  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  if (!ss.getSheetByName(HOJA_CAMBIOS)) {
    const h = ss.insertSheet(HOJA_CAMBIOS);
    h.getRange(1, 1, 1, COLS_CAMBIOS.length).setValues([COLS_CAMBIOS]);
    h.setFrozenRows(1);
    Logger.log('Creada ' + HOJA_CAMBIOS);
  } else {
    Logger.log('Ya existe ' + HOJA_CAMBIOS + (hojaCambios(ss) ? '' : ' (OJO: sus encabezados no coinciden)'));
  }
  const hCab = ss.getSheetByName('pedidos_cabecera');
  let ultCol = hCab.getLastColumn();
  const enc = hCab.getRange(1, 1, 1, ultCol).getValues()[0].map(x => String(x).trim());
  COLS_CAMBIO_CAB.forEach(n => {
    if (enc.indexOf(n) >= 0) { Logger.log('pedidos_cabecera ya tiene ' + n); return; }
    ultCol++;
    hCab.getRange(1, ultCol).setValue(n);
    Logger.log('Agregada la columna ' + n + ' a pedidos_cabecera');
  });
}


// ---------- revision de pedidos ----------

// Dias de un grupo (config dias_grupo) si la fila falta o no vale
const DIAS_GRUPO_DEFECTO = 7;

/**
 * Corte de antiguedad de los pedidos del cliente: config dias_grupo, un entero
 * de 1 a 365. Vacio o invalido: 7. Un pedido de mas de esos dias no entra a un
 * grupo y la bandeja lo muestra aparte; nunca se oculta
 */
function diasGrupo() {
  const n = Number(String(getConfig().dias_grupo || '').trim());
  return Number.isInteger(n) && n >= 1 && n <= 365 ? n : DIAS_GRUPO_DEFECTO;
}

/**
 * Interruptor de la revision unificada: config unificar_pedidos = si. Apagado,
 * pedido_detalle no devuelve el grupo y las apps cargan los pedidos de a uno.
 * Se apaga sin publicar
 */
function unificarPedidos() {
  return String(getConfig().unificar_pedidos || '').trim().toLowerCase() === 'si';
}

/**
 * Interruptor de los avisos de la revision (tanda 2d): config avisos_pedidos =
 * si. Independiente de unificar_pedidos: los avisos solo informan (que
 * articulos del pedido estan tambien en otro pedido del cliente), la
 * unificacion cambia como se revisa. Apagado, pedido_detalle no los manda. Se
 * apaga sin publicar
 */
function avisosPedidos() {
  return String(getConfig().avisos_pedidos || '').trim().toLowerCase() === 'si';
}

// Dias de los pedidos ya confirmados (config dias_revisadas) si la fila falta o no vale
const DIAS_REVISADAS_DEFECTO = 3;

/**
 * Ventana de los pedidos ya confirmados que entran en los avisos (revisiones y
 * pedidos cargados por el personal): config dias_revisadas, un entero de 1 a
 * 30. Vacio o invalido: 3, que cubre un fin de semana (confirmado el viernes,
 * el otro se abre el lunes). Se cuenta desde la medianoche de Argentina
 */
function diasRevisadas() {
  const n = Number(String(getConfig().dias_revisadas || '').trim());
  return Number.isInteger(n) && n >= 1 && n <= 30 ? n : DIAS_REVISADAS_DEFECTO;
}

/**
 * Pedidos ya confirmados de un cliente desde el instante corte (fecha del
 * pedido, columna B), para los avisos de la revision: los no anulados de esa
 * cuenta que no cargo el cliente (usuario distinto de la cuenta). Con P (algun
 * origen) son revisiones; sin P, pedidos que cargo alguien de la empresa y no
 * salieron del cliente. Una fecha que no se puede leer no entra. Los de la
 * cuenta de prueba, solo un admin (como filasPendientes). excluir: el id del
 * pedido que se abre. Con la cabecera ya leida, sin lecturas. Cada lista del
 * mas viejo al mas nuevo: { revisadas: [{ i, f, id }], cargadosCasa: [...] }
 */
function confirmadosRecientes(cab, p, cliente, corte, excluir) {
  const cp = cuentaPrueba();
  const esAdmin = String(p.rol || '').trim() === 'admin';
  const revisadas = [], cargadosCasa = [];
  for (let i = 1; i < cab.length; i++) {
    const f = cab[i];
    if (String(f[2]).trim() !== cliente) continue;
    const id = String(f[0]).trim();
    if (!id || id === excluir) continue;
    if (esAnulado(f[14])) continue;                  // anulado a mano en la planilla
    if (String(f[5]).trim() === cliente) continue;   // lo cargo el cliente: es un pendiente o ya tiene revision
    const t = instanteDe(f[1]);
    if (!(t >= corte)) continue;                     // fuera de la ventana, o fecha ilegible
    if (!esAdmin && esPedidoPrueba(f[COL_NUMERO - 1], cliente, cp)) continue;
    (origenesDe(f[15]).length ? revisadas : cargadosCasa).push({ i, f, id, t });
  }
  const orden = (a, b) => (a.t - b.t) || (a.i - b.i);
  return { revisadas: revisadas.sort(orden), cargadosCasa: cargadosCasa.sort(orden) };
}

/**
 * Antiguedad de un pedido (celda de fecha): dias de calendario de Argentina
 * desde ese dia hasta hoy (hoy = 0) y si es antiguo (de antes del inicio del
 * dia de hace dias_grupo dias: corte = medianocheAR(dias_grupo), es decir, mas
 * de dias_grupo dias). Una fecha que no se puede leer cuenta como antigua, sin
 * dias: no entra a un grupo y sigue en la bandeja. hoyAR: el 'yyyy-MM-dd' de hoy
 */
function antiguedad(v, corte, hoyAR) {
  const t = instanteDe(v);
  if (!Number.isFinite(t)) return { antiguo: true, dias: null };
  const d = Utilities.formatDate(new Date(t), 'America/Argentina/Buenos_Aires', 'yyyy-MM-dd').split('-').map(Number);
  const h = String(hoyAR).split('-').map(Number);
  const dias = Math.round((Date.UTC(h[0], h[1] - 1, h[2]) - Date.UTC(d[0], d[1] - 1, d[2])) / 86400000);
  return { antiguo: t < corte, dias };
}

/**
 * Pedidos del cliente pendientes de revision que puede ver quien pregunta: los
 * cargo el propio cliente (usuario = cuenta), no estan anulados y no tienen una
 * revision vigente (P de una fila no anulada, sola o en una lista). Los de la
 * cuenta de prueba, solo un admin. La misma regla para la bandeja y para el
 * grupo de pedido_detalle: no pueden diferir. vendedorDe(cuenta): el vendedor
 * de esa cuenta (se mira solo para un vendedor). cuenta (opcional): solo esa.
 * [{ i, f, id, cliente, prueba }] en el orden de la hoja
 */
function filasPendientes(cab, p, vendedorDe, cuenta) {
  // Una revision anulada no cuenta: el pedido del cliente vuelve a quedar
  // para revisar. Columna estado: O (14)
  const revisados = idsRevisados(cab, { estado: 14 });
  const cp = cuentaPrueba();
  const esAdmin = String(p.rol || '').trim() === 'admin';
  const res = [];
  for (let i = 1; i < cab.length; i++) {
    const f = cab[i];
    const id = String(f[0]).trim();
    const cliente = String(f[2]).trim();
    if (cuenta !== undefined && cliente !== cuenta) continue;
    if (!id || revisados.has(id)) continue;
    if (esAnulado(f[14])) continue;                  // anulado a mano en la planilla
    if (String(f[5]).trim() !== cliente) continue;   // lo cargo un vendedor
    if (p.rol === 'vendedor_estandar' && vendedorDe(cliente) !== p.cod) continue;
    const prueba = esPedidoPrueba(f[COL_NUMERO - 1], cliente, cp);
    if (prueba && !esAdmin) continue;
    res.push({ i, f, id, cliente, prueba });
  }
  return res;
}

/**
 * Pedidos que hizo un cliente y todavia no tienen revision (filasPendientes).
 * Cada uno con su antiguedad: antiguo (mas de dias_grupo dias) y dias. Ninguno
 * se filtra por fecha: los antiguos vienen igual, marcados
 */
function accionPedidosPendientes(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });
  if (p.rol === 'cliente_estandar') return responder({ ok: false, error: 'no_autorizado' });

  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  const cab = ss.getSheetByName('pedidos_cabecera').getDataRange().getValues();

  // Vendedor de cada cliente, para mostrar solo los propios
  const fin = ss.getSheetByName('finanzas').getDataRange().getValues();
  const vendedorDe = {};
  for (let i = 1; i < fin.length; i++) {
    vendedorDe[String(fin[i][0]).trim()] = String(fin[i][2]).trim();
  }

  const hoyAR = Utilities.formatDate(new Date(), 'America/Argentina/Buenos_Aires', 'yyyy-MM-dd');
  const corte = medianocheAR(diasGrupo(), hoyAR);
  const pedidos = filasPendientes(cab, p, c => vendedorDe[c]).map(x => {
    const ant = antiguedad(x.f[1], corte, hoyAR);
    return {
      id: x.id,
      // El numero del pedido del cliente (CLI-n), para hablar de el con el cliente
      numero: etiquetaGuardada(x.f[COL_NUMERO - 1], x.i),
      prueba: x.prueba,
      fecha: x.f[1] instanceof Date ? x.f[1].toISOString() : String(x.f[1]),
      cliente: x.cliente,
      nombre: String(x.f[3]),
      lineas: Number(x.f[7]) || 0,
      total: Number(x.f[10]) || 0,
      antiguo: ant.antiguo,
      dias: ant.dias
    };
  });

  pedidos.sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
  // Tanda 3b-2: para que la bandeja sepa si agrupar por cliente (unificar) y con
  // cuantos dias titular la seccion de los antiguos (diasGrupo, ya validado).
  // Campos agregados: una app que no los conoce los ignora
  // Tanda 10: descartar dice que este servidor sabe descartar y que quien
  // pregunta puede hacerlo (admin o vendedor). La app muestra el boton solo asi
  return responder({ ok: true, pedidos, unificar: unificarPedidos(), diasGrupo: diasGrupo(),
    descartar: ROLES_DESCARTAR.includes(String(p.rol || '').trim()) });
}

// ---------- descartar un pedido del cliente (tanda 10, v58) ----------

// Quienes descartan un pedido del cliente desde la bandeja: la oficina no
const ROLES_DESCARTAR = ['admin', 'vendedor_estandar'];

/**
 * Texto de la columna O (estado) de un pedido descartado. Empieza con
 * "Anulado": la gramatica de esAnulado, asi sale de la bandeja, del grupo, de
 * los avisos, de la impresion y de las vistas del personal igual que uno
 * anulado a mano. quien: el codigo de quien lo descarto (nunca su clave)
 */
function textoDescartado(quien, fecha) {
  return 'Anulado: descartado desde la app por ' + quien + ' el ' +
    Utilities.formatDate(fecha, 'America/Argentina/Buenos_Aires', 'dd/MM/yyyy HH:mm');
}

/**
 * Descarta un pedido del cliente que no se va a preparar: escribe en la
 * columna O el texto de textoDescartado. Sin motivo y sin deshacer desde la
 * app (se corrige en la planilla). Solo admin y vendedor (de un cliente suyo;
 * el de prueba, solo un admin); solo un pedido que cargo el cliente (la regla
 * de la bandeja: usuario = cuenta), sin revision vigente y con la columna O
 * como la deja guardar_pedido ('recibido') o vacia: otro texto no se pisa.
 * Dentro del mismo bloqueo que guardar_pedido: un descarte y una revision del
 * mismo pedido nunca se cruzan (gana el primero: el otro recibe ya_revisado u
 * origen_descartado). Un reintento de uno ya anulado responde ok con yaEstaba.
 * Nada de esto llega al cliente: mis_pedidos_recientes no lee la columna O
 */
function accionDescartarPedido(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });
  const rol = String(p.rol || '').trim();
  if (!ROLES_DESCARTAR.includes(rol)) return responder({ ok: false, error: 'rol_sin_permiso' });
  const id = String(body.id || '').trim();
  if (!id) return responder({ ok: false, error: 'sin_ids' });

  const inicio = Date.now();
  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  const hCab = ss.getSheetByName('pedidos_cabecera');
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);

    const cab = hCab.getDataRange().getValues();
    const enc = cab[0].map(x => String(x).trim());
    const corridas = cabeceraCorrida(enc);
    if (corridas) {
      console.warn('descartar_pedido: columnas corridas en pedidos_cabecera: ' + corridas);
      return responder({ ok: false, error: 'columnas_corridas' });
    }
    const I = indicesCambio(enc);
    let i = 1;
    while (i < cab.length && String(cab[i][0]).trim() !== id) i++;
    if (i >= cab.length) return responder({ ok: false, error: 'no_encontrado' });
    const f = cab[i];
    const cliente = String(f[2]).trim();
    const numero = etiquetaGuardada(f[COL_NUMERO - 1], i);

    // Solo un pedido que cargo el cliente (la regla de filasPendientes)
    if (String(f[5]).trim() !== cliente) return responder({ ok: false, error: 'no_es_del_cliente', numero });
    // Un vendedor, solo los de sus clientes; el de prueba, solo un admin
    if (rol === 'vendedor_estandar') {
      const datos = getFinanzasCliente(cliente);
      if (!datos || datos.vendedor !== p.cod) return responder({ ok: false, error: 'no_autorizado' });
    }
    if (rol !== 'admin' && esPedidoPrueba(f[COL_NUMERO - 1], cliente, cuentaPrueba())) {
      return responder({ ok: false, error: 'no_autorizado' });
    }
    // Ya anulado: un reintento (la respuesta se perdio) o lo anularon a mano
    if (esAnulado(f[I.estado])) return responder({ ok: true, id, numero, yaEstaba: true });
    const est = String(f[I.estado] === null || f[I.estado] === undefined ? '' : f[I.estado]).trim();
    if (est !== '' && est !== 'recibido') return responder({ ok: false, error: 'estado_ocupado', numero });
    // Ya revisado: descartar el original no frena la revision y borraria el rastro
    for (let k = 1; k < cab.length; k++) {
      if (esAnulado(cab[k][I.estado]) || origenesDe(cab[k][15]).indexOf(id) < 0) continue;
      return responder({ ok: false, error: 'ya_revisado', numero, revision: etiquetaGuardada(cab[k][COL_NUMERO - 1], k) });
    }

    const texto = textoDescartado(String(p.cod || ''), new Date());
    const reg = { inicio, id, numero, cuenta: cliente, lineas: Number(f[7]) || 0, neto: Number(f[10]) || 0, fila: i + 1 };
    let bien = false;
    for (let pasada = 1; pasada <= 2 && !bien; pasada++) {
      conReintentos(() => {
        hCab.getRange(i + 1, I.estado + 1).setValue(texto);
        SpreadsheetApp.flush();
      }, 'descartar_pedido');
      const r = hCab.getRange(i + 1, 1, 1, I.estado + 1).getValues()[0];
      bien = String(r[0]).trim() === id && esAnulado(r[I.estado]);
      if (!bien) console.warn('descartar_pedido: verificacion ' + pasada + ' ' + id);
    }
    if (!bien) {
      registrarGuardado(ss, { ...reg, verificacion: 'error: descarte no verificado' });
      confirmarEscrituras();
      return responder({ ok: false, error: 'verificacion_fallida', numero });
    }
    registrarGuardado(ss, { ...reg, verificacion: 'descartado desde la app por ' + String(p.cod || '') });
    confirmarEscrituras();
    return responder({ ok: true, id, numero });

  } catch (err) {
    return responder({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

/**
 * Ids (de los pedidos dados) que tienen alguna fila en pedidos_observaciones:
 * { id: true }. Sin la hoja, ninguno. Si no se pudo leer, null (no se sabe)
 */
function idsConObservaciones(ss, ids) {
  try {
    const h = ss.getSheetByName(HOJA_PED_OBS);
    if (!h) return {};
    const por = filasDeIds(h, ids, 1);
    const r = {};
    Object.keys(por).forEach(k => { if (por[k].length) r[k] = true; });
    return r;
  } catch (e) {
    console.warn('pedido_detalle: no se pudo mirar las observaciones: ' + e);
    return null;
  }
}

/**
 * Lineas de un pedido, para cargarlo en el carrito del vendedor. Las lineas se
 * leen por id (filasDeIds): la hoja de lineas ya no se lee entera.
 * conObservaciones: si el pedido tiene alguna observacion (un pedido del
 * cliente no deberia tenerla: la app lo avisa); null si no se pudo saber.
 * grupo: true (y config unificar_pedidos = si): ademas pedidos, los pendientes
 * de ese cliente que entran a una sola revision (filasPendientes, la misma
 * regla que la bandeja, sin los de mas de dias_grupo dias), del mas viejo al
 * mas nuevo, cada uno con numero, fecha, lineas y conObservaciones. Si el
 * pedido pedido es antiguo o ya no esta pendiente, pedidos trae solo ese. El
 * grupo lo arma el servidor: sabe cuales siguen pendientes ahora. Sin pedidos
 * en la respuesta (servidor viejo o interruptor apagado), la app carga uno.
 * avisos: true (y config avisos_pedidos = si; tanda 2d, independiente de
 * grupo): ademas, para marcar los articulos que el cliente ya tiene en otro
 * pedido, del mas viejo al mas nuevo y cada uno con sus lineas:
 *  - otrosPendientes: los demas pedidos del cliente sin revision (la regla de
 *    la bandeja, sin los de mas de dias_grupo dias). Vacia si el pedido que se
 *    abre es de mas de dias_grupo dias;
 *  - revisadas: revisiones de ese cliente de los ultimos dias_revisadas dias,
 *    con los numeros de sus pedidos de origen y si ya se imprimieron;
 *  - cargadosCasa: pedidos de ese cliente que cargo alguien de la empresa, sin
 *    pedido del cliente de origen, de los mismos dias, y si ya se imprimieron.
 * Las lineas de todos van en la misma lectura que las del pedido
 */
function accionPedidoDetalle(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });
  if (p.rol === 'cliente_estandar') return responder({ ok: false, error: 'no_autorizado' });

  const id = String(body.id || '').trim();
  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  const cab = ss.getSheetByName('pedidos_cabecera').getDataRange().getValues();

  let iCab = -1;
  for (let i = 1; i < cab.length; i++) {
    if (String(cab[i][0]).trim() === id) { iCab = i; break; }
  }
  if (iCab < 0) return responder({ ok: false, error: 'no_encontrado' });
  const cabecera = cab[iCab];

  const cliente = String(cabecera[2]).trim();
  let vendedorCliente = '';
  if (p.rol === 'vendedor_estandar') {
    const datos = getFinanzasCliente(cliente);
    if (!datos || datos.vendedor !== p.cod) return responder({ ok: false, error: 'no_autorizado' });
    vendedorCliente = datos.vendedor;
  }

  // Tanda 10: un pedido descartado (o anulado a mano) ya no se revisa. Pasa con
  // una bandeja abierta desde antes del descarte
  if (esAnulado(cabecera[14])) return responder({ ok: false, error: 'descartado' });

  // Tanda 16 (v59): un pedido que ya tiene una revision vigente (P de una fila no
  // anulada, sola o en una lista) no se vuelve a abrir. Pasa con una bandeja vieja
  // (abierta desde antes de esa revision, o tocada mientras se actualizaba): sin
  // esto el carrito quedaba atado a un pedido ya revisado, y al confirmar el
  // servidor lo rechazaba (origen_ya_revisado) con el trabajo del vendedor
  // perdido. Una revision anulada no cuenta (el pedido vuelve a la bandeja). El
  // mismo error y los mismos campos que descartar_pedido. Con la cabecera ya
  // leida: ninguna lectura de mas
  for (let k = 1; k < cab.length; k++) {
    if (esAnulado(cab[k][14]) || origenesDe(cab[k][15]).indexOf(id) < 0) continue;
    return responder({ ok: false, error: 'ya_revisado', numero: etiquetaGuardada(cabecera[COL_NUMERO - 1], iCab),
      revision: etiquetaGuardada(cab[k][COL_NUMERO - 1], k) });
  }

  let grupo = null;
  if (body.grupo === true && unificarPedidos()) {
    const hoyAR = Utilities.formatDate(new Date(), 'America/Argentina/Buenos_Aires', 'yyyy-MM-dd');
    const corte = medianocheAR(diasGrupo(), hoyAR);
    const delGrupo = filasPendientes(cab, p, () => vendedorCliente, cliente)
      .filter(x => !antiguedad(x.f[1], corte, hoyAR).antiguo);
    grupo = delGrupo.some(x => x.id === id) ? delGrupo : [{ i: iCab, f: cabecera, id }];
    // Del mas viejo al mas nuevo; a igual instante, por fila
    grupo.sort((a, b) => (instanteDe(a.f[1]) - instanteDe(b.f[1])) || (a.i - b.i));
  }

  // Avisos (tanda 2d): con la cabecera ya leida, sin lecturas nuevas
  let avisos = null;
  if (body.avisos === true && avisosPedidos()) {
    const hoyAR = Utilities.formatDate(new Date(), 'America/Argentina/Buenos_Aires', 'yyyy-MM-dd');
    const corteGrupo = medianocheAR(diasGrupo(), hoyAR);
    // Antiguo: como antiguedad(), por instante (una fecha ilegible es antigua)
    const reciente = f => instanteDe(f[1]) >= corteGrupo;
    const otros = !reciente(cabecera) ? [] : filasPendientes(cab, p, () => vendedorCliente, cliente)
      .filter(x => x.id !== id && reciente(x.f))
      .sort((a, b) => (instanteDe(a.f[1]) - instanteDe(b.f[1])) || (a.i - b.i));
    const conf = confirmadosRecientes(cab, p, cliente, medianocheAR(diasRevisadas(), hoyAR), id);
    avisos = { otros, revisadas: conf.revisadas, cargadosCasa: conf.cargadosCasa };
  }

  const ids = grupo ? grupo.map(x => x.id) : [id];
  // Una sola lectura de lineas para el pedido, el grupo y los avisos
  const idsLineas = !avisos ? ids : ids.concat(avisos.otros.map(x => x.id),
    avisos.revisadas.map(x => x.id), avisos.cargadosCasa.map(x => x.id));
  const porId = filasDeIds(ss.getSheetByName('pedidos_lineas'), idsLineas, 5);
  const lineasDe = k => (porId[k] || []).map(x => ({
    orden: Number(x[1][1]),
    sku: String(x[1][2]).trim(),
    nombre: String(x[1][3]),
    cantidad: Number(x[1][4])
  })).sort((a, b) => a.orden - b.orden);
  const conObs = idsConObservaciones(ss, ids);
  const obsDe = k => (conObs ? !!conObs[k] : null);

  const resp = { ok: true, id, cliente, nombre: String(cabecera[3]), lineas: lineasDe(id),
    // Con grupo: si alguno del grupo tiene observaciones
    conObservaciones: conObs ? ids.some(k => conObs[k]) : null };
  if (grupo) {
    resp.pedidos = grupo.map(x => ({
      id: x.id,
      numero: etiquetaGuardada(x.f[COL_NUMERO - 1], x.i),
      fecha: x.f[1] instanceof Date ? x.f[1].toISOString() : String(x.f[1]),
      lineas: lineasDe(x.id),
      conObservaciones: obsDe(x.id)
    }));
  }
  if (avisos) {
    const enc = cab[0].map(x => String(x).trim());
    const cImp = enc.indexOf('impreso'), cFImp = enc.indexOf('fecha_impresion');
    const fechaDe = f => (f[1] instanceof Date ? f[1].toISOString() : String(f[1]));
    const numeroDe = (f, i) => etiquetaGuardada(f[COL_NUMERO - 1], i);
    // Sin la columna impreso: null (no se sabe), y el detalle sale igual
    const impresion = f => (cImp < 0 ? { impreso: null, fechaImpresion: '' } : {
      impreso: String(f[cImp] || '').trim().toUpperCase() === 'SI',
      fechaImpresion: cFImp >= 0 && f[cFImp] instanceof Date ? f[cFImp].toISOString() : '' });
    // Numero de cada pedido de origen de las revisiones (un id que no esta: vacio)
    const numOrigen = Object.create(null);
    avisos.revisadas.forEach(x => origenesDe(x.f[15]).forEach(o => { numOrigen[o] = ''; }));
    if (avisos.revisadas.length) {
      for (let i = 1; i < cab.length; i++) {
        const k = String(cab[i][0]).trim();
        if (k in numOrigen && !numOrigen[k]) numOrigen[k] = numeroDe(cab[i], i);
      }
    }
    resp.otrosPendientes = avisos.otros.map(x => ({
      id: x.id, numero: numeroDe(x.f, x.i), fecha: fechaDe(x.f), lineas: lineasDe(x.id) }));
    resp.revisadas = avisos.revisadas.map(x => Object.assign({
      id: x.id, numero: numeroDe(x.f, x.i), fecha: fechaDe(x.f),
      origenes: origenesDe(x.f[15]).map(o => numOrigen[o] || '') }, impresion(x.f), { lineas: lineasDe(x.id) }));
    resp.cargadosCasa = avisos.cargadosCasa.map(x => Object.assign({
      id: x.id, numero: numeroDe(x.f, x.i), fecha: fechaDe(x.f) }, impresion(x.f), { lineas: lineasDe(x.id) }));
  }
  return responder(resp);
}

// ---------- ver pedidos: el pedido entero y los pedidos de un cliente ----------

const ROLES_VER_PEDIDOS = ['admin', 'vendedor_estandar', 'oficina'];
const MAX_PEDIDOS_CLIENTE = 100;
const PERIODOS_CLIENTE = ['semana', 'semana_pasada', 'mes', '3meses'];

// Columnas que este bloque lee por posicion. guardar_pedido escribe la cabecera
// (A a AD) y las lineas (A a Q) por posicion: si alguien inserta o mueve una
// columna, los datos se corren y se mostraria un dato donde va otro, o el
// permiso compararia otra columna. Se controla el encabezado antes de leer y,
// si no coincide, error columnas_corridas sin devolver nada. Solo nombres
// confirmados (la bandeja los lee por nombre; usuario y estado, vistos en la
// planilla). El numero va escrito a mano: COL_NUMERO se define mas abajo en el
// archivo (prueba_servidor, VP16, controla que coincidan)
const CAB_POR_POSICION = [[0, 'id_pedido'], [1, 'timestamp'], [2, 'cliente'], [3, 'nombre_cliente'],
  [4, 'vendedor'], [5, 'usuario'], [7, 'cant_lineas'], [8, 'total_bruto'], [9, 'desc_total_pct'],
  [10, 'total_neto'], [13, 'obs_libre'], [15, 'id_pedido_origen'], [17, 'lista'],
  [29, 'numero']];   // 29 = COL_NUMERO - 1
// Columnas que el bloque lee POR NOMBRE con indicesCambio. Si el nombre no
// esta, indicesCambio lee una posicion a ciegas (estado -> O, rol_creador ->
// AC) o da -1 (impreso: todo se veria "Pendiente"). De ellas depende si un
// pedido esta anulado, si es del cliente y si esta impreso: tienen que estar
// por nombre o no se muestra nada. indicesCambio no se toca: la usa toda la app
const CAB_POR_NOMBRE = ['estado', 'rol_creador', 'impreso', 'fecha_impresion'];
const LIN_POR_POSICION = [[0, 'id_pedido'], [1, 'orden'], [2, 'sku'], [3, 'nombre'], [4, 'cantidad'],
  [7, 'mecanismo'], [9, 'precio_unitario'], [11, 'subtotal'], [14, 'desc_linea_pct']];

/** Nombres de las columnas que no estan donde se leen ('' si todas estan en su lugar) */
function columnasCorridas(enc, esperadas) {
  return esperadas.filter(x => String(enc[x[0]] === undefined ? '' : enc[x[0]]).trim() !== x[1])
    .map(x => x[1]).join(', ');
}
function cabeceraCorrida(enc) {
  const faltan = CAB_POR_NOMBRE.filter(n => enc.indexOf(n) < 0).map(n => n + ' (no esta)');
  return [columnasCorridas(enc, CAB_POR_POSICION)].concat(faltan).filter(Boolean).join(', ');
}
function lineasCorridas(enc) { return columnasCorridas(enc, LIN_POR_POSICION); }

/**
 * Para correr desde el editor ANTES de publicar: compara la fila 1 de
 * pedidos_cabecera, pedidos_lineas y pedidos_observaciones con lo que exigen
 * ver_pedido y pedidos_de_cliente, columna por columna. Solo lee la fila 1 de
 * cada hoja: no escribe, no usa la cache ni las propiedades. Cada nombre va
 * entre comillas, asi se ven espacios, mayusculas y acentos
 */
function comprobarEncabezados() {
  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  const letra = k => { let s = '', n = k + 1; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  let problemas = 0;
  // diferencias_cliente se informa con las de nombre, pero no esta en
  // CAB_POR_NOMBRE: si faltara, ver_pedido no tiene que dar columnas_corridas
  [['pedidos_cabecera', CAB_POR_POSICION, CAB_POR_NOMBRE.concat([COL_DIFERENCIAS])], ['pedidos_lineas', LIN_POR_POSICION, []],
   [HOJA_PED_OBS, COLS_PED_OBS.map((n, k) => [k, n]), []]].forEach(([nombre, porPos, porNombre]) => {
    const h = ss.getSheetByName(nombre);
    if (!h) { problemas++; console.log(nombre + ': NO ESTA LA HOJA'); return; }
    const enc = h.getRange(1, 1, 1, Math.max(h.getLastColumn(), 1)).getValues()[0].map(x => String(x));
    const limpios = enc.map(x => x.trim());
    console.log('--- ' + nombre + ' (' + enc.length + ' columnas) ---');
    porPos.forEach(([k, esperado]) => {
      const hay = enc[k] === undefined ? '' : enc[k];
      const bien = hay.trim() === esperado;
      const enOtra = limpios.indexOf(esperado);
      if (!bien) problemas++;
      console.log((bien ? 'ok       ' : 'DISTINTO ') + letra(k) + '1  esperado ' + JSON.stringify(esperado) + '  hay ' + JSON.stringify(hay) +
        (!bien && enOtra >= 0 ? '  <- ese nombre esta en ' + letra(enOtra) + '1: la columna se corrio' : ''));
    });
    porNombre.forEach(esperado => {
      const k = limpios.indexOf(esperado);
      if (k < 0) problemas++;
      console.log((k >= 0 ? 'ok       ' : 'NO ESTA  ') + 'por nombre ' + JSON.stringify(esperado) + (k >= 0 ? '  en ' + letra(k) + '1' : ''));
    });
  });
  console.log(problemas ? 'HAY ' + problemas + ' DIFERENCIAS: no publicar v46 hasta resolverlas'
                        : 'Todo coincide: la guarda no va a disparar con esta planilla');
}

/**
 * Para correr desde el editor ANTES de publicar v47: compara, con la cabecera
 * real y el formatDate real, el filtro de fechas viejo (diasDesde fila por
 * fila) con el nuevo (un corte por instante): hasta 14 dias (Mis pedidos), hasta
 * 15 (el aviso) y los cuatro periodos de "Por cliente". Solo lee la cabecera:
 * no escribe, no usa la cache ni las propiedades. Tarda unos 20 segundos o
 * mas: corre el filtro viejo (diasDesde fila por fila, unos 2,8 s por pasada
 * con 1.653 filas) seis veces. No esta colgada
 */
function comprobarFiltroFechas() {
  const zona = 'America/Argentina/Buenos_Aires';
  const ahora = new Date();
  const hoy = Utilities.formatDate(ahora, zona, 'yyyy-MM-dd');
  console.log('Zona ' + zona + ': desplazamiento ' + Utilities.formatDate(ahora, zona, 'Z') + ', hoy empieza ' +
    new Date(medianocheAR(0, hoy)).toISOString() + ', hace 14 dias ' + new Date(medianocheAR(14, hoy)).toISOString());
  const cab = SpreadsheetApp.openById(PLANILLA_ID).getSheetByName('pedidos_cabecera').getDataRange().getValues();
  const fechas = cab.slice(1).map(f => f[1]);
  let distintas = 0;
  const comparar = (nombre, viejo, nuevo) => {
    let n = 0, d = 0;
    fechas.forEach(v => {
      const a = viejo(v), t = instanteDe(v), b = Number.isFinite(t) && nuevo(t);
      if (a) n++;
      if (a !== b) d++;
    });
    distintas += d;
    console.log((d ? 'DISTINTO ' : 'ok       ') + nombre + ': ' + n + ' filas con el filtro viejo, ' + d + ' diferencias');
  };
  [14, 15].forEach(n => {
    const desde = medianocheAR(n, hoy);
    comparar('hasta ' + n + ' dias', v => diasDesde(v) <= n, t => t >= desde);
  });
  PERIODOS_CLIENTE.forEach(p => {
    const r = rangoPeriodo(p), desde = medianocheAR(r[1], hoy), hasta = medianocheAR(r[0] - 1, hoy);
    comparar('periodo ' + p, v => { const d = diasDesde(v); return d >= r[0] && d <= r[1]; }, t => t >= desde && t < hasta);
  });
  console.log(distintas ? 'HAY ' + distintas + ' DIFERENCIAS: no publicar v47'
                        : 'Todo coincide: el filtro nuevo da lo mismo que el viejo con la planilla real');
}

/**
 * PASO 0, para correr desde el editor antes de la tanda 2 (el aviso): mide en
 * la planilla real cuanto cuesta cada lectura, para elegir el periodo del aviso
 * y si va en una llamada aparte. SOLO LEE: no escribe celdas, no crea hojas, no
 * usa la cache, las propiedades ni bloqueos, y no llama a funciones que los
 * usen (getConfig, cuentaPrueba, getFinanzasCliente). Cada medicion va por
 * separado: si una falla, lo dice y sigue con las demas; cada linea se escribe
 * apenas termina (si Apps Script corta, lo anterior queda en el registro), con
 * un tope total de 4 min 30 s. Muestra solo cantidades y milisegundos, nunca
 * cuentas ni nombres. El arranque (M0) se mide desde el navegador: lo explica
 * la penultima linea
 */
function medirLecturasPedidos() {
  const t0 = Date.now();
  const TOPE_MS = 270000;
  const zona = 'America/Argentina/Buenos_Aires';
  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  const hCab = ss.getSheetByName('pedidos_cabecera');
  const hLin = ss.getSheetByName('pedidos_lineas');
  const hObs = ss.getSheetByName(HOJA_PED_OBS);
  const mediana = a => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const promedio = a => Math.round(a.reduce((x, y) => x + y, 0) / a.length);
  // Tres veces y la mediana: { r: el ultimo resultado, ms }
  const tres = fn => {
    const ms = [];
    let r;
    for (let k = 0; k < 3; k++) { const t = Date.now(); r = fn(); ms.push(Date.now() - t); }
    return { r, ms: mediana(ms) };
  };
  const medir = (nombre, fn) => {
    if (Date.now() - t0 > TOPE_MS) { console.log(nombre + ': NO CORRIDA (sin tiempo)'); return; }
    const t = Date.now();
    try { console.log(nombre + ': ' + fn() + '  [' + (Date.now() - t) + ' ms en total]'); }
    catch (e) { console.log(nombre + ': FALLO tras ' + (Date.now() - t) + ' ms: ' + String(e).slice(0, 150)); }
  };
  let cab = null;

  medir('Tamanos', () => {
    const celdas = ss.getSheets().reduce((a, h) => a + h.getMaxRows() * h.getMaxColumns(), 0);
    return 'pedidos_cabecera ' + hCab.getLastRow() + ' filas, pedidos_lineas ' + hLin.getLastRow() + ' filas, ' +
      HOJA_PED_OBS + ' ' + (hObs ? hObs.getLastRow() : 0) + ' filas; la planilla entera ocupa ' + celdas + ' celdas de 10.000.000';
  });
  medir('M1 cabecera entera', () => {
    const x = tres(() => hCab.getDataRange().getValues());
    cab = x.r;
    return x.ms + ' ms (mediana de 3), ' + cab.length + ' filas, ' + cab.length * (cab[0] || []).length + ' celdas';
  });
  medir('Crecimiento por mes', () => {
    if (!cab) return 'sin la cabecera (M1 fallo)';
    const meses = {};
    for (let i = 1; i < cab.length; i++) {
      const t = instanteDe(cab[i][1]);
      if (!Number.isFinite(t)) continue;
      const m = Utilities.formatDate(new Date(t), zona, 'yyyy-MM');
      meses[m] = meses[m] || [0, 0];
      meses[m][0]++;
      meses[m][1] += Number(cab[i][7]) || 0;
    }
    const claves = Object.keys(meses).sort().slice(-7);
    const completos = claves.slice(0, -1).slice(-3);   // los 3 meses completos mas recientes (sin el actual)
    const lineasMes = completos.length ? promedio(completos.map(m => meses[m][1])) : 0;
    return claves.map(m => m + ': ' + meses[m][0] + ' pedidos, ' + meses[m][1] + ' lineas').join(' | ') +
      ' || promedio de los ultimos meses completos: ' + lineasMes + ' lineas/mes; al ritmo actual pedidos_lineas duplica en ' +
      (lineasMes ? Math.round(hLin.getLastRow() / lineasMes) + ' meses' : '?');
  });
  medir('M2 pedidos_lineas entera, 17 columnas (lo que hace hoy la bandeja)', () => {
    const n = hLin.getLastRow();
    const x = tres(() => hLin.getRange(1, 1, n, N_COLS_LIN).getValues());
    return x.ms + ' ms (mediana de 3), ' + n * N_COLS_LIN + ' celdas';
  });
  medir('M3 pedidos_lineas, solo la columna A', () => {
    const n = hLin.getLastRow();
    const x = tres(() => hLin.getRange(1, 1, n, 1).getValues());
    return x.ms + ' ms (mediana de 3), ' + n + ' celdas';
  });
  medir('M4 un TextFinder de un id sobre A2:A', () => {
    if (!cab || cab.length < 2) return 'sin pedidos';
    const id = String(cab[cab.length - 1][0]).trim();
    const x = tres(() => hLin.getRange('A2:A').createTextFinder(id).matchEntireCell(true).matchCase(true).findAll().length);
    return x.ms + ' ms (mediana de 3), ' + x.r + ' filas encontradas';
  });
  medir('M5 aviso por cliente, (a) columna A + bloque y (b) un TextFinder por pedido', () => {
    if (!cab) return 'sin la cabecera (M1 fallo)';
    // Los 5 clientes con mas pedidos en los ultimos 30 dias: solo se cuentan, las cuentas no se muestran
    const porCuenta = {};
    for (let i = 1; i < cab.length; i++) {
      const dias = diasDesde(cab[i][1]);
      if (esAnulado(cab[i][14]) || dias > 30) continue;
      const c = String(cab[i][2]).trim();
      (porCuenta[c] = porCuenta[c] || []).push({ id: String(cab[i][0]).trim(), dias });
    }
    const top = Object.keys(porCuenta).sort((a, b) => porCuenta[b].length - porCuenta[a].length).slice(0, 5);
    const salida = [];
    [7, 15, 30].forEach(periodo => {
      const ma = [], bloque = [], ca = [], mb = [], cb = [], tf = [];
      top.forEach(c => {
        const ids = porCuenta[c].filter(x => x.dias <= periodo).map(x => x.id);
        if (!ids.length) return;
        const set = new Set(ids);
        // (a) la columna A entera, en memoria la primera y la ultima fila de esos ids, y el bloque de 5 columnas
        let t = Date.now();
        const n = hLin.getLastRow();
        const colA = hLin.getRange(2, 1, Math.max(n - 1, 1), 1).getValues();
        let min = Infinity, max = -1;
        colA.forEach((r, k) => { if (set.has(String(r[0]).trim())) { if (k < min) min = k; if (k > max) max = k; } });
        let celdas = colA.length;
        if (max >= 0) {
          const tb = Date.now();
          hLin.getRange(min + 2, 1, max - min + 1, 5).getValues();
          bloque.push(Date.now() - tb);
          celdas += (max - min + 1) * 5;
        }
        ma.push(Date.now() - t); ca.push(celdas);
        // (b) un TextFinder por pedido, el minimo y el maximo reales, y el mismo bloque
        t = Date.now();
        let mn = Infinity, mx = -1;
        ids.forEach(id => hLin.getRange('A2:A').createTextFinder(id).matchEntireCell(true).matchCase(true).findAll()
          .forEach(cel => { const r = cel.getRow(); if (r < mn) mn = r; if (r > mx) mx = r; }));
        let celdasB = 0;
        if (mx >= 0) { hLin.getRange(mn, 1, mx - mn + 1, 5).getValues(); celdasB = (mx - mn + 1) * 5; }
        mb.push(Date.now() - t); cb.push(celdasB); tf.push(ids.length);
      });
      if (!ma.length) { salida.push(periodo + ' dias: sin pedidos'); return; }
      salida.push(periodo + ' dias (' + ma.length + ' clientes): (a) ' + mediana(ma) + ' ms, de eso el bloque ' +
        (bloque.length ? mediana(bloque) : 0) + ' ms, ' + promedio(ca) + ' celdas; (b) ' + mediana(mb) + ' ms, ' +
        promedio(tf) + ' TextFinder, ' + promedio(cb) + ' celdas');
    });
    return salida.join(' | ');
  });
  medir('M6 ' + HOJA_PED_OBS + ', entera contra un TextFinder', () => {
    const n = hObs.getLastRow();
    const entera = tres(() => hObs.getRange(1, 1, n, COLS_PED_OBS.length).getValues());
    const id = String(entera.r[n - 1][0]).trim();
    const uno = tres(() => hObs.getRange('A2:A').createTextFinder(id).matchEntireCell(true).matchCase(true).findAll().length);
    return 'entera ' + entera.ms + ' ms (' + n * COLS_PED_OBS.length + ' celdas); un TextFinder ' + uno.ms + ' ms';
  });
  console.log('M0 arranque, sin leer nada: no se mide desde el editor. En la consola del navegador, con la app abierta, pegar: ' +
    "(async () => { const ms = []; for (let k = 0; k < 5; k++) { const t = performance.now(); " +
    "await fetch(window.Api.URL + '?accion=ping', { cache: 'no-store', mode: 'no-cors' }); ms.push(Math.round(performance.now() - t)); } " +
    "console.log('ping (ms):', ms.join(', ')); })()");
  console.log('Total: ' + Math.round((Date.now() - t0) / 1000) + ' s');
}

/**
 * Unico control de permiso para ver un pedido. Recibe la cuenta del pedido, el
 * codigo de vendedor de la cabecera (columna E) y si es de prueba.
 * - cliente_estandar, o un rol sin permiso: nada.
 * - pedido de prueba: solo un admin (ni oficina ni vendedores).
 * - admin y oficina: todos los demas.
 * - vendedor (sin codigo en el token: nada):
 *   - lo que cargo el (columna E = su codigo), sea del cliente que sea;
 *   - todos los pedidos de los clientes que son suyos en finanzas, los haya
 *     cargado quien sea (la oficina, un admin o el cliente);
 *   - una cuenta que todavia no esta en finanzas (cliente nuevo, hasta la
 *     proxima rutina) vale solo por lo que cargo el.
 * vendedorDe: cuenta -> vendedor en finanzas (null si no esta), compartido
 * dentro de una misma consulta para no leer finanzas dos veces
 */
function puedeVerPedidosDe(p, cuenta, vendedorPedido, esPrueba, vendedorDe) {
  const rol = String(p.rol || '').trim();
  if (!ROLES_VER_PEDIDOS.includes(rol)) return false;
  if (esPrueba) return rol === 'admin';
  if (rol === 'admin' || rol === 'oficina') return true;
  // Desde aca, solo vendedor_estandar
  const cod = String(p.cod || '').trim();
  if (!cod) return false;   // sin codigo no se compara con nada: '' === '' abriria todo
  if (String(vendedorPedido || '').trim() === cod) return true;
  const c = String(cuenta || '').trim();
  if (!c) return false;
  if (!(c in vendedorDe)) {
    const d = getFinanzasCliente(c);
    vendedorDe[c] = d ? String(d.vendedor || '').trim() : null;
  }
  return vendedorDe[c] === cod;
}

/**
 * Ids de los pedidos de clientes que tienen una revision vigente: aparecen en
 * la columna P (id_pedido_origen) de una fila no anulada, igual que en
 * pedidos_pendientes. Se muestra la revision, no el original
 */
function idsRevisados(cab, I) {
  const s = new Set();
  for (let i = 1; i < cab.length; i++) {
    if (!esAnulado(cab[i][I.estado])) origenesDe(cab[i][15]).forEach(o => s.add(o));
  }
  return s;
}

/**
 * Milisegundos de una celda de fecha (Date, o texto escrito a mano); NaN si no
 * se puede interpretar. Quien la usa descarta el NaN antes de filtrar u ordenar
 */
function instanteDe(v) {
  return (v instanceof Date ? v : new Date(v)).getTime();
}

/**
 * [minimo, maximo] de dias desde hoy (como diasDesde, en la zona de Argentina)
 * de cada periodo de "Por cliente". El servidor calcula todo: no depende del
 * reloj ni de la zona del navegador, ni de la zona del proyecto
 */
function rangoPeriodo(periodo) {
  const zona = 'America/Argentina/Buenos_Aires';
  const hoy = new Date();
  const dow = Number(Utilities.formatDate(hoy, zona, 'u'));   // 1 lunes .. 7 domingo
  const dom = Number(Utilities.formatDate(hoy, zona, 'd'));   // dia del mes
  if (periodo === 'semana_pasada') return [dow, dow + 6];      // de lunes a domingo
  if (periodo === 'mes') return [0, dom - 1];                  // desde el 1 de este mes
  if (periodo === '3meses') return [0, 92];
  return [0, dow - 1];                                         // semana: desde este lunes
}

// ---------- mis pedidos del cliente (tanda 5) ----------

/**
 * Clientes que ven sus propios pedidos recientes: clave clientes_mis_pedidos de
 * la hoja config, con el mismo formato y el mismo lector que clientes_carrito.
 * La palabra "carrito" (sin importar mayusculas ni espacios) significa "las
 * mismas cuentas que clientes_carrito": asi un carrito nuevo tiene tambien Mis
 * pedidos sin anotarlo dos veces. Una lista propia sigue valiendo, por si algun
 * dia son distintas. Sin la fila o vacia: ninguno. Al editarla, limpiarCacheConfig
 */
const MIS_PEDIDOS_IGUAL_CARRITO = 'carrito';
const misPedidosComoCarrito = () =>
  String(getConfig().clientes_mis_pedidos || '').trim().toLowerCase() === MIS_PEDIDOS_IGUAL_CARRITO;
function cuentasMisPedidos() {
  return misPedidosComoCarrito() ? cuentasCarrito() : cuentasDeFila('clientes_mis_pedidos');
}

const HORAS_MIS_PEDIDOS_CLIENTE = 72;
const MAX_MIS_PEDIDOS_CLIENTE = 50;

/**
 * Lo que el cliente cargo en las ultimas HORAS_MIS_PEDIDOS_CLIENTE horas, para
 * que controle que pidio. Nada mas que eso:
 * - solo el rol cliente, y la cuenta sale del token (body.cuenta no se lee);
 * - solo lo que cargo el (rol_creador cliente_estandar): ni la revision ni lo
 *   que cargo la casa en su cuenta;
 * - campo por campo: numero, fecha y lineas (codigo, nombre, cantidad). Sin
 *   estado, sin precios ni totales y sin nada de la revision.
 * La columna estado NO se lee: un pedido anulado sale como cualquier otro y
 * nada del estado puede llegar al cliente.
 * body.soloHabilitado: solo dice si la cuenta esta habilitada, sin abrir hojas
 * (la app lo pregunta una vez para mostrar la opcion del menu)
 */
function accionMisPedidosRecientes(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });
  if (String(p.rol || '').trim() !== 'cliente_estandar') return responder({ ok: false, error: 'rol_sin_permiso' });
  const cuenta = String(p.usr || '').trim();
  const habilitado = !!cuenta && cuentasMisPedidos().indexOf(cuenta) >= 0;
  if (body.soloHabilitado === true) return responder({ ok: true, habilitado });
  if (!habilitado) return responder({ ok: false, error: 'no_habilitado' });

  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  const cab = ss.getSheetByName('pedidos_cabecera').getDataRange().getValues();
  const enc = cab[0].map(x => String(x).trim());
  const corridas = cabeceraCorrida(enc);
  if (corridas) {
    console.warn('mis_pedidos_recientes: columnas corridas en pedidos_cabecera: ' + corridas);
    return responder({ ok: false, error: 'columnas_corridas' });
  }
  const cRol = enc.indexOf('rol_creador');   // cabeceraCorrida ya controlo que esta
  const desde = Date.now() - HORAS_MIS_PEDIDOS_CLIENTE * 3600 * 1000;
  const filas = [];
  for (let i = 1; i < cab.length; i++) {
    const f = cab[i];
    const id = String(f[0] || '').trim();
    if (!id || String(f[2]).trim() !== cuenta) continue;
    if (String(f[cRol] || '').trim() !== 'cliente_estandar') continue;
    const t = instanteDe(f[1]);
    if (!Number.isFinite(t) || t < desde) continue;
    filas.push({ i, id, t, f });
  }
  // Del mas nuevo al mas viejo; a igual instante, la fila de mas abajo primero
  filas.sort((a, b) => (b.t - a.t) || (b.i - a.i));
  const lista = filas.slice(0, MAX_MIS_PEDIDOS_CLIENTE);
  const porId = filasDeIds(ss.getSheetByName('pedidos_lineas'), lista.map(x => x.id), 5);
  const pedidos = lista.map(x => ({
    numero: etiquetaGuardada(x.f[COL_NUMERO - 1], x.i),
    fecha: new Date(x.t).toISOString(),
    lineas: (porId[x.id] || [])
      .map(r => ({ orden: Number(r[1][1]), sku: String(r[1][2]).trim(), nombre: String(r[1][3]), cantidad: Number(r[1][4]) }))
      .sort((a, b) => a.orden - b.orden)
      .map(l => ({ sku: l.sku, nombre: l.nombre, cantidad: l.cantidad }))
  }));
  return responder({ ok: true, habilitado: true, horas: HORAS_MIS_PEDIDOS_CLIENTE, pedidos });
}

/**
 * Pedidos de un cliente en un periodo (por defecto, esta semana), los haya
 * cargado quien sea, los mas recientes primero. Sin anulados, sin altas sin
 * cuenta, sin el original de un pedido revisado (va su revision); un pedido del
 * cliente sin revisar va marcado (delCliente). Solo lee la cabecera: cualquier
 * periodo cuesta lo mismo. Mas de MAX_PEDIDOS_CLIENTE: los mas recientes, con
 * total y hayMas para que la pantalla lo diga
 */
function accionPedidosDeCliente(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });
  const rol = String(p.rol || '').trim();
  if (!ROLES_VER_PEDIDOS.includes(rol)) return responder({ ok: false, error: 'rol_sin_permiso' });
  const cuenta = String(body.cuenta || '').trim();
  if (!cuenta) return responder({ ok: false, error: 'falta_cuenta' });
  const periodo = body.periodo === undefined || body.periodo === '' ? 'semana' : String(body.periodo);
  if (PERIODOS_CLIENTE.indexOf(periodo) < 0) return responder({ ok: false, error: 'periodo_invalido' });
  const rango = rangoPeriodo(periodo);

  const cab = SpreadsheetApp.openById(PLANILLA_ID).getSheetByName('pedidos_cabecera').getDataRange().getValues();
  const enc = cab[0].map(x => String(x).trim());
  const corridas = cabeceraCorrida(enc);
  if (corridas) {
    console.warn('pedidos_de_cliente: columnas corridas en pedidos_cabecera: ' + corridas);
    return responder({ ok: false, error: 'columnas_corridas' });
  }
  const I = indicesCambio(enc);
  const cp = cuentaPrueba();
  const revisados = idsRevisados(cab, I);
  const vendedorDe = {};
  const pedidos = [];
  // Los limites del periodo, una vez, con el mismo "hoy" para los dos: dias en
  // [rango[0], rango[1]] como diasDesde
  const hoyAR = Utilities.formatDate(new Date(), 'America/Argentina/Buenos_Aires', 'yyyy-MM-dd');
  const desde = medianocheAR(rango[1], hoyAR), hasta = medianocheAR(rango[0] - 1, hoyAR);
  for (let i = 1; i < cab.length; i++) {
    const f = cab[i];
    const id = String(f[0] || '').trim();
    if (!id || String(f[2]).trim() !== cuenta) continue;
    // Una fecha que no se puede leer (texto escrito a mano) queda afuera ANTES
    // de cualquier otro filtro: ningun NaN llega al orden
    const t = instanteDe(f[1]);
    if (!Number.isFinite(t)) continue;
    if (esAnulado(f[I.estado]) || esFaltaCuenta(f[I.estado]) || revisados.has(id)) continue;
    if (t < desde || t >= hasta) continue;
    const prueba = esPedidoPrueba(f[COL_NUMERO - 1], f[2], cp);
    if (!puedeVerPedidosDe(p, cuenta, f[4], prueba, vendedorDe)) continue;
    const rc = String(f[I.rolCreador] || '').trim();
    pedidos.push({
      _t: t,
      id,
      numero: etiquetaGuardada(f[COL_NUMERO - 1], i),
      fecha: new Date(t).toISOString(),
      cliente: cuenta,
      nombre: String(f[3] || ''),
      total: Number(f[10]) || 0,
      lineas: Number(f[7]) || 0,
      impreso: estadoImpresion(f, I),
      delCliente: !rc || rc === 'cliente_estandar',
      prueba
    });
  }
  // Los mas recientes primero, por instante (todos finitos: el NaN quedo
  // afuera arriba). A igual instante, por id, para que el orden sea siempre el mismo
  pedidos.sort((a, b) => (b._t - a._t) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const total = pedidos.length;
  const lista = pedidos.slice(0, MAX_PEDIDOS_CLIENTE);
  lista.forEach(x => { delete x._t; });
  return responder({ ok: true, periodo, pedidos: lista, total, hayMas: total > MAX_PEDIDOS_CLIENTE });
}

/**
 * Un pedido entero para verlo en el celular: cabecera, lineas y observaciones.
 * Las lineas y las observaciones se buscan por id (filasConId): ninguna de las
 * dos hojas se lee entera. Campos nombrados uno por uno: ni semaforo, ni cupo,
 * ni excedente, ni datos de finanzas, ni colores, ni la columna F (es la clave
 * de ingreso: de quien lo cargo sale solo el nombre). Las observaciones van sin
 * importes (el precio anterior sigue solo en la hoja de facturacion)
 */
function accionVerPedido(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });
  const rol = String(p.rol || '').trim();
  if (!ROLES_VER_PEDIDOS.includes(rol)) return responder({ ok: false, error: 'rol_sin_permiso' });
  const id = String(body.id || '').trim();
  if (!id) return responder({ ok: false, error: 'sin_ids' });

  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  const cab = ss.getSheetByName('pedidos_cabecera').getDataRange().getValues();
  const enc = cab[0].map(x => String(x).trim());
  const corridas = cabeceraCorrida(enc);
  if (corridas) {
    console.warn('ver_pedido: columnas corridas en pedidos_cabecera: ' + corridas);
    return responder({ ok: false, error: 'columnas_corridas' });
  }
  const I = indicesCambio(enc);
  let i = 1;
  while (i < cab.length && String(cab[i][0]).trim() !== id) i++;
  if (i >= cab.length) return responder({ ok: false, error: 'no_encontrado' });
  const f = cab[i];
  const cp = cuentaPrueba();
  const prueba = esPedidoPrueba(f[COL_NUMERO - 1], f[2], cp);
  // Un alta sin cuenta (cuenta puente) mezcla comercios distintos: el vendedor
  // de la cuenta puente en finanzas no vale. Solo quien la cargo, admin y oficina
  const puente = esFaltaCuenta(f[I.estado]) || esCuentaAlta(f[2]);
  if (!puedeVerPedidosDe(p, puente ? '' : f[2], f[4], prueba, {})) return responder({ ok: false, error: 'no_autorizado' });
  if (esAnulado(f[I.estado])) return responder({ ok: false, error: 'anulado' });

  // Un pedido del cliente ya revisado: se avisa cual es su revision
  let revisadoEn = '';
  for (let k = 1; k < cab.length && !revisadoEn; k++) {
    if (origenesDe(cab[k][15]).indexOf(id) >= 0 && !esAnulado(cab[k][I.estado])) {
      revisadoEn = etiquetaGuardada(cab[k][COL_NUMERO - 1], k);
    }
  }
  // Una revision: los pedidos del cliente que reemplaza (CLI-n), el unico
  // registro de lo que pidio el cliente. Numero e id de cada uno (para abrirlo
  // desde la vista), en el orden de P, solo si quien mira puede ver ese
  // original (el mismo control de siempre, puedeVerPedidosDe) y no esta
  // anulado. revisionDe y revisionDeId: el primero, para la app que espera uno
  // solo. Vacios en un pedido que no es revision
  const origenIds = origenesDe(f[15]);
  const encontrado = {}, mirado = {};
  for (let k = 1; origenIds.length && k < cab.length; k++) {
    const oid = String(cab[k][0]).trim();
    // Solo la primera fila con ese id, como antes
    if (origenIds.indexOf(oid) < 0 || mirado[oid]) continue;
    mirado[oid] = true;
    const o = cab[k];
    const oPuente = esFaltaCuenta(o[I.estado]) || esCuentaAlta(o[2]);
    if (!esAnulado(o[I.estado]) &&
        puedeVerPedidosDe(p, oPuente ? '' : o[2], o[4], esPedidoPrueba(o[COL_NUMERO - 1], o[2], cp), {})) {
      encontrado[oid] = { numero: etiquetaGuardada(o[COL_NUMERO - 1], k), id: oid };
    }
  }
  const revisionesDe = origenIds.filter(o => encontrado[o]).map(o => encontrado[o]);
  const revisionDe = revisionesDe.length ? revisionesDe[0].numero : '';
  const revisionDeId = revisionesDe.length ? revisionesDe[0].id : '';

  const hLin = ss.getSheetByName('pedidos_lineas');
  const corridasL = lineasCorridas(hLin.getRange(1, 1, 1, N_COLS_LIN).getValues()[0].map(x => String(x).trim()));
  if (corridasL) {
    console.warn('ver_pedido: columnas corridas en pedidos_lineas: ' + corridasL);
    return responder({ ok: false, error: 'columnas_corridas' });
  }
  const lineas = filasConId(hLin, id, N_COLS_LIN)
    .map(x => lineaGuardada(x[1])).sort((a, b) => a.orden - b.orden)
    .map(l => ({ orden: l.orden, sku: l.sku, nombre: l.nombre, cantidad: l.cantidad,
      precio: l.precio, subtotal: l.subtotal, promo: l.mecanismo === 'promocion',
      // En promocion desc_linea_pct es el tramo: no se muestra como descuento
      descLinea: l.mecanismo === 'promocion' ? null : l.descuentoLinea }));

  // Tres casos distintos: sin observaciones (lista vacia), con observaciones, o
  // la hoja no se pudo leer (no esta, sus encabezados no coinciden o Google
  // fallo). En el tercero obsLeidas es false: la pantalla lo avisa y nunca se
  // ve igual que un pedido sin observaciones (la 170 dice que dia y quien entrega)
  let obs = [], obsLeidas = false;
  try {
    const hObs = hojaObsPedidos(ss);
    if (hObs) {
      obs = leerObservacionesDe(ss, new Set([id]),
        filasConId(hObs, id, COLS_PED_OBS.length).map(x => x[1]))[id] || [];
      obsLeidas = true;
    } else {
      console.warn('ver_pedido: la hoja ' + HOJA_PED_OBS + ' no esta o sus encabezados no coinciden');
    }
  } catch (e) {
    console.warn('ver_pedido: no se pudieron leer las observaciones: ' + String(e).slice(0, 120));
  }

  const rc = String(f[I.rolCreador] || '').trim();
  const delCliente = !rc || rc === 'cliente_estandar';
  // De quien lo cargo sale solo el nombre: la columna F es su clave de ingreso
  // y no sale nunca, ni siquiera si el usuario ya no esta
  const claveF = String(f[5] || '').trim();
  const u = delCliente || !claveF ? null : buscarUsuario(claveF);
  const cargadoPor = delCliente ? 'el cliente'
    : !claveF ? 'sin dato'
    : u && u.nombre ? u.nombre : 'usuario que ya no está activo';
  const imp = estadoImpresion(f, I);
  const fechaImp = imp === 'si' ? f[I.fechaImp] : imp === 'intento' ? f[I.intento] : '';
  const t = instanteDe(f[1]);
  // Diferencias con lo que pidio el cliente (solo en una revision): ya leidas.
  // null si la celda esta vacia o la columna no esta
  const cDif = enc.indexOf(COL_DIFERENCIAS);
  const diferencias = cDif >= 0 ? leerDiferencias(f[cDif]) : null;
  return responder({
    ok: true,
    id,
    numero: etiquetaGuardada(f[COL_NUMERO - 1], i),
    fecha: Number.isFinite(t) ? new Date(t).toISOString() : '',
    cliente: String(f[2]).trim(),
    nombre: String(f[3] || ''),
    cargadoPor,
    delCliente,
    revisadoEn,
    revisionDe,
    revisionDeId,
    revisionesDe,
    diferencias,
    prueba,
    impreso: imp,
    fechaImpresion: fechaImp instanceof Date ? fechaImp.toISOString() : '',
    cambiado: I.cambio >= 0 && f[I.cambio] !== '' && f[I.cambio] !== null && f[I.cambio] !== undefined,
    lista: String(f[17] || ''),
    totalBruto: Number(f[8]) || 0,
    descTotalPct: Number(f[9]) || 0,
    descExtraPct: I.extra >= 0 ? Number(f[I.extra]) || 0 : 0,
    totalNeto: Number(f[10]) || 0,
    obsLibre: String(f[13] || ''),
    sePuedeCambiar: ROLES_CAMBIO.includes(rol) && problemaDeCambio(f, I, p, cp) === '',
    lineas,
    obsLeidas,
    observaciones: obs.map(o => ({ codigo: o.codigo, texto: o.texto, detalle: o.detalle, efecto: o.efecto,
      items: o.items.map(it => ({ lado: it.lado, sku: it.sku, nombre: it.nombre, cantidad: it.cantidad })) }))
  });
}

// ---------- historial de compras del cliente ----------

// Una fila por cliente: cuenta, actualizado, articulos y el historial de 12
// meses comprimido (gzip y base64). La escribe scripts/historial_compras.py
const HOJA_HISTORIAL = 'historial';
const ROLES_HISTORIAL = ['admin', 'vendedor_estandar'];
// En la cache, para un cliente sin fila: asi no se busca en la hoja cada vez
const SIN_HISTORIAL = '-';

/**
 * Historial descomprimido de una cuenta, o null si no tiene. Formato v2:
 * { v: 2, act, a: [[codigo, fecha, cantidad, precio, veces, intervalo,
 * cantidadTipica], ...] }. Se lee solo la fila de la cuenta, y el texto
 * comprimido queda 6 horas en la cache.
 */
function getHistorialCliente(cuenta) {
  const cache = CacheService.getScriptCache();
  const clave = 'hist_' + cuenta;

  let comprimido = cache.get(clave);
  if (comprimido === null) {
    comprimido = SIN_HISTORIAL;
    const hoja = SpreadsheetApp.openById(PLANILLA_ID).getSheetByName(HOJA_HISTORIAL);
    if (hoja && hoja.getLastRow() > 1) {
      const celda = hoja.getRange(2, 1, hoja.getLastRow() - 1, 1)
        .createTextFinder(cuenta).matchEntireCell(true).findNext();
      if (celda) comprimido = String(hoja.getRange(celda.getRow(), 4).getValue()) || SIN_HISTORIAL;
    }
    cache.put(clave, comprimido, 21600);
  }
  if (comprimido === SIN_HISTORIAL) return null;

  const blob = Utilities.newBlob(Utilities.base64Decode(comprimido), 'application/x-gzip');
  return JSON.parse(Utilities.ungzip(blob).getDataAsString('UTF-8'));
}

// Compras de cada articulo por cliente, para el precio anterior de las
// observaciones (columna E de historial, la escribe scripts/historial_compras.py):
// { v: 1, act, k: [[comprobante, fecha, descuentos?], ...],
//   c: { codigo: [[k, cantidad, precio sin IVA, iva?], ...] } }, de la compra mas
// reciente a la mas vieja. Nunca sale tal cual del servidor
const COL_COMPRAS = 5;
const ENC_COMPRAS = 'compras';

/** PRa12345 -> PRa000000012345 (la rutina le saca los ceros para que ocupe menos) */
function comprobanteLargo(c) {
  const t = String(c || '').trim();
  const m = /^([A-Za-z]{3})(\d+)$/.exec(t);
  return m && m[2].length <= 12 ? m[1] + ('000000000000' + m[2]).slice(-12) : t;
}

/**
 * Celda de compras -> { CODIGO: [{ comprobante, fecha, cantidad, sinIva, iva,
 * desc }, ...] }, o null si no hay o no se puede leer (no frena la bandeja).
 */
function descomprimirCompras(texto) {
  if (!texto || texto === SIN_HISTORIAL) return null;
  try {
    const blob = Utilities.newBlob(Utilities.base64Decode(texto), 'application/x-gzip');
    const d = JSON.parse(Utilities.ungzip(blob).getDataAsString('UTF-8'));
    const k = Array.isArray(d.k) ? d.k : [];
    const res = {};
    Object.keys(d.c || {}).forEach(cod => {
      const compras = (Array.isArray(d.c[cod]) ? d.c[cod] : []).map(x => {
        const comp = k[x[0]] || [];
        return { comprobante: comprobanteLargo(comp[0]), fecha: String(comp[1] || ''),
                 desc: Array.isArray(comp[2]) ? comp[2] : [],
                 // El descuento no alcanzo a todos los renglones del comprobante
                 parcial: comp[3] === 1 || comp[3] === true,
                 cantidad: Number(x[1]) || 0, sinIva: Number(x[2]) || 0,
                 iva: x.length > 3 && x[3] !== null && x[3] !== '' ? Number(x[3]) : 21 };
      }).filter(x => x.comprobante && /^\d{4}-\d{2}-\d{2}$/.test(x.fecha));
      if (compras.length) res[String(cod).trim().toUpperCase()] = compras;
    });
    return res;
  } catch (e) {
    console.warn('Compras del historial ilegibles:', String(e).slice(0, 80));
    return null;
  }
}

/**
 * Compras de varias cuentas: cuenta -> resultado de descomprimirCompras. Un
 * cache.getAll; solo si falta alguna se lee la hoja (la columna A una vez y la
 * celda E de cada cuenta que falta), y queda 6 horas en la cache. Si la hoja
 * falla, esas cuentas van sin compras y no se guarda nada en la cache.
 */
function getComprasClientes(cuentas) {
  const lista = Array.from(new Set(cuentas.map(c => String(c || '').trim()).filter(Boolean)));
  const res = {};
  if (!lista.length) return res;
  const cache = CacheService.getScriptCache();
  let textos = {};
  try { textos = cache.getAll(lista.map(c => 'comp_' + c)) || {}; } catch (e) { textos = {}; }
  const faltan = lista.filter(c => typeof textos['comp_' + c] !== 'string');
  if (faltan.length) {
    try {
      const nuevos = {};
      faltan.forEach(c => { nuevos['comp_' + c] = SIN_HISTORIAL; });
      const hoja = SpreadsheetApp.openById(PLANILLA_ID).getSheetByName(HOJA_HISTORIAL);
      const ultima = hoja ? hoja.getLastRow() : 0;
      // Sin la columna compras (rutina anterior): sin compras, el precio sale de la app
      if (ultima > 1 && hoja.getLastColumn() >= COL_COMPRAS &&
          String(hoja.getRange(1, COL_COMPRAS).getValue()).trim() === ENC_COMPRAS) {
        const fila = {};
        hoja.getRange(2, 1, ultima - 1, 1).getValues().forEach((f, i) => { fila[String(f[0]).trim()] = i + 2; });
        faltan.forEach(c => {
          if (fila[c]) nuevos['comp_' + c] = String(hoja.getRange(fila[c], COL_COMPRAS).getValue() || '') || SIN_HISTORIAL;
        });
      }
      try { cache.putAll(nuevos, 21600); } catch (e) {}
      Object.assign(textos, nuevos);
    } catch (e) {
      console.warn('No se pudieron leer las compras del historial:', String(e).slice(0, 80));
    }
  }
  lista.forEach(c => { res[c] = descomprimirCompras(textos['comp_' + c]); });
  return res;
}

/**
 * Lo que compro un cliente en los ultimos 12 meses, para el buscador, la
 * tarjeta y los habituales: solo a un admin o al vendedor del cliente. Ni el
 * precio, ni el intervalo, ni los comprobantes salen del servidor: el navegador
 * recibe codigo, fecha y cantidad de la ultima compra de cada articulo, y las
 * dos listas que arma la rutina (celda v3): habituales [codigo, veces, cantidad
 * tipica, ultima, desde cuando le toca] y dejo de comprar [codigo, veces,
 * cantidad tipica, ultima]. Con una celda v2 las listas van vacias.
 */
function accionHistorialCliente(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });
  const rol = String(p.rol || '').trim();
  if (!ROLES_HISTORIAL.includes(rol)) return responder({ ok: false, error: 'rol_sin_permiso' });

  const cuenta = String(body.cuenta || '').trim();
  if (!cuenta) return responder({ ok: false, error: 'falta_cuenta' });

  // Un vendedor solo ve SUS clientes: el mismo control que finanzas, con el
  // codigo del token firmado contra la columna Vendedor de la planilla
  if (rol === 'vendedor_estandar') {
    const datos = getFinanzasCliente(cuenta);
    if (!datos || datos.vendedor !== p.cod) return responder({ ok: false, error: 'cliente_de_otro_vendedor' });
  }

  // Cliente de prueba, solo para un admin: con la clave historial_prueba de
  // config, recibe el historial de esa cuenta, para probar el carrito con
  // datos reales y pedidos de prueba (PRU). Vacia: no cambia nada
  let fuente = cuenta;
  if (rol === 'admin') {
    const cp = cuentaPrueba();
    const de = String(getConfig().historial_prueba || '').trim();
    if (cp && de && cuenta === cp) fuente = de;
  }

  const h = getHistorialCliente(fuente);
  return responder({
    ok: true,
    cuenta: cuenta,
    actualizado: h ? h.act : '',
    // Campo por campo, nombrados uno por uno: lo que se agregue a la celda
    // despues (precios, comprobantes) tampoco sale. Las compras (columna E)
    // no se leen aca
    articulos: h ? h.a.map(x => [x[0], x[1], x[2]]) : [],
    habituales: h && Array.isArray(h.hab) ? h.hab.map(x => [x[0], x[1], x[2], x[3], x[4]]) : [],
    dejo: h && Array.isArray(h.dej) ? h.dej.map(x => [x[0], x[1], x[2], x[3]]) : []
  });
}

function limpiarCacheHistorial() {
  // Las cuentas con historial y todas las de finanzas: las que no tenian
  // fila tienen guardada la marca SIN_HISTORIAL
  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  const claves = new Set();
  [HOJA_HISTORIAL, 'finanzas'].forEach(nombre => {
    const hoja = ss.getSheetByName(nombre);
    if (!hoja || hoja.getLastRow() < 2) return;
    hoja.getRange(2, 1, hoja.getLastRow() - 1, 1).getValues().forEach(f => {
      const c = String(f[0]).trim();
      if (c) { claves.add('hist_' + c); claves.add('comp_' + c); }
    });
  });

  const lista = [...claves];
  const cache = CacheService.getScriptCache();
  for (let i = 0; i < lista.length; i += 500) cache.removeAll(lista.slice(i, i + 500));
  console.log('Cache de historial limpiada:', lista.length, 'cuentas');
}

function probarHistorial() {
  const h = getHistorialCliente('40147');
  console.log('Cuenta 40147: ' + (h ? h.a.length + ' articulos, actualizado ' + h.act : 'sin historial'));
}

// ---------- entrada ----------

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    const accion = body.accion;

    if (accion === 'login')   return accionLogin(body);
    if (accion === 'validar') return accionValidar(body);
    if (accion === 'finanzas') return accionFinanzas(body);
    if (accion === 'config')   return accionConfig(body);
    if (accion === 'guardar_pedido') return accionGuardarPedido(body);
    if (accion === 'pedidos_pendientes') return accionPedidosPendientes(body);
    if (accion === 'pedido_detalle')     return accionPedidoDetalle(body);
    if (accion === 'pedidos_para_imprimir') return accionPedidosParaImprimir(body);
    if (accion === 'marcar_impresos') return accionMarcarImpresos(body);
    if (accion === 'intento_impresion') return accionIntentoImpresion(body);
    if (accion === 'marcar_alta_impresa') return accionMarcarAltaImpresa(body);
    if (accion === 'asignar_cuenta') return accionAsignarCuenta(body);
    if (accion === 'historial_cliente') return accionHistorialCliente(body);
    if (accion === 'mis_pedidos') return accionMisPedidos(body);
    if (accion === 'pedido_para_cambio') return accionPedidoParaCambio(body);
    if (accion === 'cambiar_cuenta') return accionCambiarCuenta(body);
    if (accion === 'pedidos_de_cliente') return accionPedidosDeCliente(body);
    if (accion === 'mis_pedidos_recientes') return accionMisPedidosRecientes(body);
    if (accion === 'ver_pedido') return accionVerPedido(body);
    if (accion === 'descartar_pedido') return accionDescartarPedido(body);

    return responder({ ok: false, error: 'accion_desconocida' });
  } catch (err) {
    return responder({ ok: false, error: String(err) });
  }
}

function doGet(e) {
  const accion = (e && e.parameter && e.parameter.accion) || 'ping';
  try {
    if (accion === 'ping') {
      return responder({ ok: true, mensaje: 'API Ferremax operativa', hora: new Date().toISOString() });
    }
    if (accion === 'version') {
      return responder({ ok: true, version: VERSION_API });
    }
    // Si la cuenta de un cliente tiene el carrito habilitado (clientes_carrito).
    // Sin token: el cliente entra sin token y lo pide solo si la respuesta es si.
    // Solo dice si o no (lo mismo se puede saber con el login y un intento de
    // guardar); lee la config de la cache, sin abrir hojas
    if (accion === 'carrito_cliente') {
      const c = String((e && e.parameter && e.parameter.cuenta) || '').trim();
      return responder({ ok: true, habilitado: !!c && cuentasCarrito().indexOf(c) >= 0 });
    }
    if (accion === 'limpiar_cache_fin') {
       limpiarCacheFinanzas();
       return responder({ ok: true, limpiado: true });
    }
    if (accion === 'limpiar_cache_usr') {
       limpiarCacheUsuarios();
       return responder({ ok: true, limpiado: true });
    }
    if (accion === 'limpiar_cache_hist') {
       limpiarCacheHistorial();
       return responder({ ok: true, limpiado: true });
    }
    return responder({ ok: false, error: 'usar POST para acciones con datos' });
  } catch (err) {
    return responder({ ok: false, error: String(err) });
  }
}

// ---------- mantenimiento ----------

function mantenerCaliente() {
  // Solo en horario comercial: calentar de madrugada y fines de semana
  // consume cuota sin beneficio para nadie
  const ahora = new Date();
  const zona = 'America/Argentina/Buenos_Aires';
  const hora = Number(Utilities.formatDate(ahora, zona, 'H'));
  const dia = Number(Utilities.formatDate(ahora, zona, 'u'));

  if (dia > 5) return;               // sabado y domingo
  if (hora < 8 || hora >= 19) return;

  try {
    const resp = UrlFetchApp.fetch(URL_EXEC + '?accion=ping', {
      muteHttpExceptions: true, followRedirects: true
    });
    console.log('keep-alive: ' + resp.getResponseCode());
  } catch (err) {
    console.log('keep-alive fallo: ' + err);
  }
}

function generarSecreto() {
  console.log('Secreto: ' + getSecreto().substring(0, 8) + '...');
}



function probarFinanzas() {
  const c = getFinanzasCliente('20271');
  console.log('Cuenta 20271: ' + JSON.stringify(c));
}

function verConfigCruda() {
  const hoja = SpreadsheetApp.openById(PLANILLA_ID).getSheetByName('config');
  const datos = hoja.getDataRange().getValues();
  datos.forEach(f => console.log(JSON.stringify(f[0]) + ' => ' + JSON.stringify(f[1]) + ' (' + typeof f[1] + ')'));
}

function limpiarCacheUsuarios() {
  CacheService.getScriptCache().remove('usuarios_mapa');
  console.log('Cache de usuarios limpiada');
}



// ---------- impresion de pedidos ----------

/**
 * Pedidos para la bandeja de impresion: pendientes o impresos en un rango
 * de fechas. Se arma cada pedido con una lista explicita de campos, asi los
 * datos internos (semaforo, cupo, excedente, colores) nunca salen del servidor.
 */
function accionPedidosParaImprimir(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });
  const rol = String(p.rol || '').trim();
  if (!ROLES_IMPRIMIR.includes(rol)) return responder({ ok: false, error: 'rol_sin_permiso' });

  const modo = body.modo === 'impresos' ? 'impresos' : 'pendientes';
  const verTodos = ROLES_VER_TODOS.includes(rol);

  // Pedidos de prueba: fuera de Pendientes e Impresos, salvo que un admin
  // pida verlos; entonces se ven solo esos
  const soloPruebas = rol === 'admin' && body.verPruebas === true;
  const cp = cuentaPrueba();

  // Impresos: por defecto la ultima semana; como maximo dos meses por consulta
  let desde = null, hasta = null;
  if (modo === 'impresos') {
    hasta = body.hasta ? new Date(body.hasta + 'T23:59:59') : new Date();
    desde = body.desde ? new Date(body.desde + 'T00:00:00')
                       : new Date(hasta.getTime() - 7 * 86400000);
    if (isNaN(desde) || isNaN(hasta) || desde > hasta) {
      return responder({ ok: false, error: 'fechas_invalidas' });
    }
    if (hasta - desde > 62 * 86400000) {
      return responder({ ok: false, error: 'rango_muy_amplio' });
    }
  }

  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  const cab = ss.getSheetByName('pedidos_cabecera').getDataRange().getValues();
  const enc = cab[0].map(x => String(x).trim());
  const c = n => enc.indexOf(n);
  const I = {
    id: c('id_pedido'), ts: c('timestamp'), cliente: c('cliente'), nombre: c('nombre_cliente'),
    vendedor: c('vendedor'), canal: c('canal'), cant: c('cant_lineas'), bruto: c('total_bruto'),
    descPct: c('desc_total_pct'), descExtra: c('desc_total_extra_pct'), neto: c('total_neto'), motivo: c('motivo_obs'),
    obs: c('obs_libre'), origen: c('id_pedido_origen'), revision: c('revision'), lista: c('lista'),
    impreso: c('impreso'), fechaImp: c('fecha_impresion'), impresoPor: c('impreso_por'),
    rolCreador: c('rol_creador'), numero: c('numero'),
    intento: c('intento_impresion'), intentoPor: c('intento_por'),
    // Sin el encabezado, la columna O, donde la escribe guardar_pedido
    estado: c('estado') >= 0 ? c('estado') : 14,
    alta: c('alta'),
    // Cambio de cuenta: a quien NO se le entrega (la hoja impresa antes del cambio)
    cuentaAnt: c('cuenta_anterior'), nombreAnt: c('nombre_anterior'), impAnt: c('impresion_anterior')
  };
  // Ids de todas las cabeceras (anulados, pruebas e impresos incluidos), para
  // el aviso de lineas sin cabecera (solo admin y oficina)
  const idsCab = verTodos ? new Set(cab.slice(1).map(f => String(f[I.id]).trim())) : null;
  const sinCab = {};
  if (I.impreso < 0 || I.fechaImp < 0 || I.rolCreador < 0) {
    return responder({ ok: false, error: 'faltan_columnas' });
  }

  const vendedorDe = {};   // cuenta -> vendedor, para no consultar dos veces
    // Clave de quien imprimio -> nombre. Si el usuario ya no existe o esta
  // inactivo, se muestra la clave para no dejar el dato vacio
  const nombreDe = {};
  const nombreUsuario = clave => {
    const c = String(clave || '').trim();
    if (!c) return '';
    if (!(c in nombreDe)) {
      const u = buscarUsuario(c);
      nombreDe[c] = u && u.nombre ? u.nombre : c;
    }
    return nombreDe[c];
  };
  const pedidos = [];
  const previos = {};   // id -> pedido impreso con articulos (para el precio anterior)

  for (let i = 1; i < cab.length; i++) {
    const f = cab[i];
    if (!f[I.id]) continue;

    // Anulado a mano en la planilla ("anulado", "Anulado: incompleto"...): no
    // aparece en ninguna pestaña ni en el bloque de incompletos, ni sirve de
    // precio anterior para las observaciones
    if (esAnulado(f[I.estado])) continue;

    // Solo pedidos armados o revisados por un vendedor o administrador
    const rc = String(f[I.rolCreador] || '').trim();
    if (!rc || rc === 'cliente_estandar') continue;

    const prueba = esPedidoPrueba(I.numero >= 0 ? f[I.numero] : '', f[I.cliente], cp);
    const impreso = String(f[I.impreso] || '').trim().toUpperCase() === 'SI';
    // Cliente nuevo sin cuenta asignada: va a la bandeja marcado, sin poder
    // imprimirse, con su hoja de alta
    const faltaCuenta = esFaltaCuenta(f[I.estado]);

    // Para el precio anterior de las observaciones: los pedidos ya impresos,
    // armados o revisados por un vendedor o admin (filtro de arriba), con
    // articulos (los de solo observaciones no). Se elige al recorrer las lineas.
    // Un alta sin cuenta no: su cuenta puente mezcla comercios distintos
    if (impreso && !faltaCuenta && Number(f[I.cant]) > 0) {
      previos[String(f[I.id]).trim()] = {
        cliente: String(f[I.cliente]).trim(),
        prueba,
        ts: f[I.ts] instanceof Date ? f[I.ts] : new Date(f[I.ts]),
        numero: etiquetaGuardada(I.numero >= 0 ? f[I.numero] : '', i),
        neto: Number(f[I.neto]) || 0,
        // Su descuento sobre el total, para la aclaracion (no se aplica)
        descPct: Number(f[I.descPct]) || 0,
        descExtra: I.descExtra >= 0 ? Number(f[I.descExtra]) || 0 : 0
      };
    }

    if (prueba !== soloPruebas) continue;
    if (modo === 'pendientes' && impreso) continue;
    if (modo === 'impresos') {
      if (!impreso) continue;
      // Se filtra por la fecha del pedido, que es la que recuerda el vendedor
      const fp = f[I.ts] instanceof Date ? f[I.ts] : new Date(f[I.ts]);
      if (isNaN(fp) || fp < desde || fp > hasta) continue;
    }

    const cuenta = String(f[I.cliente]).trim();
    if (!verTodos) {
      if (!(cuenta in vendedorDe)) {
        const d = getFinanzasCliente(cuenta);
        vendedorDe[cuenta] = d ? d.vendedor : null;
      }
      // Una cuenta que todavia no esta en finanzas (un cliente nuevo recien
      // asignado, hasta la proxima rutina): vale el vendedor del pedido
      const ven = vendedorDe[cuenta] !== null ? vendedorDe[cuenta] : String(f[I.vendedor] || '').trim();
      if (ven !== p.cod) continue;
    }

    const ts = f[I.ts] instanceof Date ? f[I.ts].toISOString() : String(f[I.ts]);
    // Sin cuenta, la columna numero guarda el ALTA-n; despues, la columna alta
    const numeroDe = etiquetaGuardada(I.numero >= 0 ? f[I.numero] : '', i);
    const altaDe = (I.alta >= 0 && String(f[I.alta] || '').trim()) || (faltaCuenta ? numeroDe : '');
    // La hoja impresa antes de un cambio de cuenta (sigue en el deposito con la cuenta anterior)
    const cuentaAntDe = I.cuentaAnt >= 0 ? String(f[I.cuentaAnt] || '').trim() : '';
    const reemplaza = cuentaAntDe && cuentaAntDe !== cuenta ? { cuenta: cuentaAntDe,
      nombre: I.nombreAnt >= 0 ? String(f[I.nombreAnt] || '') : '',
      fechaImpresion: I.impAnt >= 0 && f[I.impAnt] instanceof Date ? f[I.impAnt].toISOString() : '' } : null;
    pedidos.push({
      id: String(f[I.id]).trim(),
      numero: numeroDe,
      faltaCuenta,
      alta: altaDe,
      prueba,
      fecha: ts,
      cliente: cuenta,
      nombreCliente: String(f[I.nombre] || ''),
      vendedor: String(f[I.vendedor] || ''),
      canal: String(f[I.canal] || ''),
      cantLineas: Number(f[I.cant]) || 0,
      totalBruto: Number(f[I.bruto]) || 0,
      descTotalPct: Number(f[I.descPct]) || 0,
      descTotalExtraPct: I.descExtra >= 0 ? Number(f[I.descExtra]) || 0 : 0,
      totalNeto: Number(f[I.neto]) || 0,
      motivo: String(f[I.motivo] || ''),
      obsLibre: String(f[I.obs] || ''),
      idOrigen: String(f[I.origen] || ''),
      revision: Number(f[I.revision]) || 0,
      lista: String(f[I.lista] || ''),
      fechaImpresion: f[I.fechaImp] instanceof Date ? f[I.fechaImp].toISOString() : '',
      impresoPor: nombreUsuario(f[I.impresoPor]),
      intentoImpresion: (I.intento >= 0 && f[I.intento] instanceof Date) ? f[I.intento].toISOString() : '',
      intentoPor: I.intentoPor >= 0 ? nombreUsuario(f[I.intentoPor]) : '',
      reemplaza
    });
  }

  // Origenes de cada revision (tanda 2b): numero y fecha de cada pedido del
  // cliente de P, para mostrarlos en la hoja. Con la cabecera ya leida, y solo
  // si hay alguna revision. Un id que no esta: numero y fecha vacios. Las
  // diferencias con el cliente NO van: no son de la impresion
  const origenDe = Object.create(null);
  pedidos.forEach(pd => origenesDe(pd.idOrigen).forEach(o => { origenDe[o] = null; }));
  if (Object.keys(origenDe).length) {
    for (let i = 1; i < cab.length; i++) {
      const oid = String(cab[i][I.id]).trim();
      if (!(oid in origenDe) || origenDe[oid]) continue;
      const t = instanteDe(cab[i][I.ts]);
      origenDe[oid] = { numero: etiquetaGuardada(I.numero >= 0 ? cab[i][I.numero] : '', i),
        fecha: Number.isFinite(t) ? new Date(t).toISOString() : '' };
    }
  }
  pedidos.forEach(pd => { pd.origenes = origenesDe(pd.idOrigen).map(o => origenDe[o] || { numero: '', fecha: '' }); });

  // Lineas de los pedidos elegidos, tambien con campos explicitos
  const ids = new Set(pedidos.map(x => x.id));

  // Observaciones de los pedidos elegidos (los viejos no tienen: lista vacia)
  const obsPorId = leerObservacionesDe(ss, ids);
  pedidos.forEach(pd => { pd.observaciones = obsPorId[pd.id] || []; });

  // Datos del comercio de los clientes nuevos sin cuenta (una lectura de
  // altas_clientes, solo si hay alguno)
  const sinCuenta = pedidos.filter(pd => pd.faltaCuenta);
  if (sinCuenta.length) {
    const altas = leerAltasDe(ss, new Set(sinCuenta.map(pd => pd.id)), nombreUsuario);
    sinCuenta.forEach(pd => {
      pd.datosAlta = altas[pd.id] || null;
      if (pd.datosAlta) {
        pd.alta = pd.alta || pd.datosAlta.alta;
        pd.numero = pd.numero || pd.datosAlta.alta;
      }
    });
  }

  // Articulos que necesitan precio anterior, por cliente y entorno: un pedido
  // de prueba busca solo entre los de prueba, y uno real, solo entre los reales
  const claveBusqueda = (cliente, prueba, sku) =>
    cliente + '|' + (prueba ? 1 : 0) + '|' + String(sku).trim().toUpperCase();
  const buscados = {};
  const clientesBuscan = new Set();
  // Cuenta del historial del sistema de gestion de cada pedido: la suya; la de
  // historial_prueba (config) para la cuenta de prueba; ninguna para un alta
  // sin cuenta (su cuenta puente mezcla comercios distintos)
  let histPrueba = null;
  const cuentaHistDe = pd => {
    if (pd.faltaCuenta) return '';
    if (cp && pd.cliente === cp) {
      if (histPrueba === null) histPrueba = String(getConfig().historial_prueba || '').trim();
      return histPrueba;
    }
    return pd.cliente;
  };
  const cuentasHist = new Set();
  pedidos.forEach(pd => pd.observaciones.forEach(o => o.items.forEach(it => {
    if (o.efecto === 'descuenta' || (o.efecto === 'ajuste' && it.lado === 'facturado')) {
      buscados[claveBusqueda(pd.cliente, pd.prueba, it.sku)] = true;
      clientesBuscan.add(pd.cliente);
      const ch = cuentaHistDe(pd);
      if (ch) cuentasHist.add(ch);
    }
  })));
  // Las compras del historial, solo de los clientes que lo necesitan (sin
  // observaciones de precio anterior, ningun acceso)
  const comprasDe = cuentasHist.size ? getComprasClientes(Array.from(cuentasHist)) : {};

  const lin = ss.getSheetByName('pedidos_lineas').getDataRange().getValues();
  const encL = lin[0].map(x => String(x).trim());
  const cl = n => encL.indexOf(n);
  const L = {
    id: cl('id_pedido'), orden: cl('orden'), sku: cl('sku'), nombre: cl('nombre'),
    cant: cl('cantidad'), listaCli: cl('lista_cliente'), listaApl: cl('lista_aplicada'),
    mec: cl('mecanismo'), pu: cl('precio_unitario'), desc: cl('desc_efectivo_linea'),
    sub: cl('subtotal'), descSel: cl('desc_linea_pct'),
    // Detalle de promociones (columnas P y Q): -1 si la hoja no las tiene
    pp: cl('precio_promo'), pd: cl('promo_desde')
  };
  // Celda numerica por nombre de columna; null si falta la columna o esta vacia
  const numOpc = (r, c) => (c >= 0 && r[c] !== '' && r[c] !== null && r[c] !== undefined
    ? Number(r[c]) || null : null);
  const porId = {};
  const apariciones = {};  // clave de busqueda -> [{ id, pu, enPromo }]
  for (let i = 1; i < lin.length; i++) {
    const r = lin[i];
    const id = String(r[L.id]).trim();

    // Lineas sin cabecera: un pedido que no termino de guardarse
    if (idsCab && id && !idsCab.has(id)) sinCab[id] = (sinCab[id] || 0) + 1;

    // Solo los pedidos previos de los clientes que lo necesitan
    const pv = previos[id];
    if (pv && clientesBuscan.has(pv.cliente)) {
      const enPromo = String(r[L.mec] || '') === 'promocion';
      const k = claveBusqueda(pv.cliente, pv.prueba, r[L.sku]);
      if (buscados[k]) (apariciones[k] = apariciones[k] || []).push({ id, pu: Number(r[L.pu]) || 0, enPromo,
        cant: Number(r[L.cant]) || 0 });
    }

    if (!ids.has(id)) continue;
    (porId[id] = porId[id] || []).push({
      orden: Number(r[L.orden]) || 0,
      sku: String(r[L.sku] || ''),
      nombre: String(r[L.nombre] || ''),
      cantidad: Number(r[L.cant]) || 0,
      listaCliente: String(r[L.listaCli] || ''),
      listaAplicada: String(r[L.listaApl] || ''),
      mecanismo: String(r[L.mec] || ''),
      precioUnitario: Number(r[L.pu]) || 0,
      descEfectivo: Number(r[L.desc]) || 0,
      // Porcentaje elegido por el vendedor; null en los pedidos sin ese dato
      descLinea: L.descSel >= 0 && r[L.descSel] !== '' && r[L.descSel] !== null
        ? Number(r[L.descSel]) || 0 : null,
      subtotal: Number(r[L.sub]) || 0,
      // Linea en promocion: precio especial base y desde que cantidad rige lo
      // aplicado; null en los pedidos anteriores (el bloque no aparece)
      precioPromo: numOpc(r, L.pp),
      promoDesde: numOpc(r, L.pd)
    });
  }
  /**
   * Precio anterior de un articulo para el cliente del pedido, con IVA y con
   * el descuento sobre el total de ese comprobante o pedido aplicado (la nota
   * de credito se hace con ese mismo descuento), en cascada y a dos decimales
   * en cada paso (aplicarDescuentos). precioRenglon: el del renglon, sin el
   * descuento, para la aclaracion:
   * 1. Historial del sistema de gestion (lo realmente facturado): la compra mas
   *    reciente de las ultimas 3, de un dia anterior al del pedido (la factura
   *    de este mismo pedido nunca cuenta). Renglon: PRECIO x (1 + IVA/100), a 2
   *    decimales; con los descuentos del comprobante (desc). descParcial: el
   *    descuento no alcanzo a todos los renglones del comprobante (a verificar).
   * 2. Si no esta: el pedido impreso de la app mas reciente, anterior al que se
   *    imprime (una reimpresion da el mismo precio): su precio_unitario con los
   *    descuentos sobre el total de ese pedido (las lineas en promocion no los
   *    llevan).
   * 3. Si no: null (VERIFICAR PRECIO).
   */
  const diaDe = iso => Utilities.formatDate(new Date(iso), 'America/Argentina/Buenos_Aires', 'yyyy-MM-dd');
  function precioAnterior(pd, sku) {
    const compras = comprasDe[cuentaHistDe(pd)];
    const delHist = compras && compras[String(sku).trim().toUpperCase()];
    if (delHist) {
      const dia = diaDe(pd.fecha);
      const c = delHist.find(x => x.fecha < dia);
      if (c) {
        // El DBF no tiene hora: el mediodia de Argentina, para que ninguna
        // pantalla lo corra al dia anterior por la zona horaria
        const renglon = r2(c.sinIva * (1 + c.iva / 100));
        return { fuente: 'historial', precio: aplicarDescuentos(renglon, c.desc), precioRenglon: renglon,
                 descAplicado: c.desc.some(d => Number(d[0]) > 0), descParcial: !!c.parcial,
                 sinIva: c.sinIva, numero: c.comprobante, fecha: c.fecha + 'T12:00:00-03:00', desc: c.desc,
                 cantidadFacturada: c.cantidad };
      }
    }

    const antesDe = new Date(pd.fecha);
    let mejor = null;
    (apariciones[claveBusqueda(pd.cliente, pd.prueba, sku)] || []).forEach(a => {
      const t = previos[a.id].ts;
      if (a.id === pd.id || !(t < antesDe)) return;
      if (!mejor || t > previos[mejor.id].ts) mejor = a;
    });
    if (!mejor) return null;
    const pv = previos[mejor.id];
    const desc = mejor.enPromo ? [] : [pv.descPct, pv.descExtra].filter(x => x > 0).map(x => [x, '']);
    const renglon = r2(mejor.pu);
    return { fuente: 'app', precio: aplicarDescuentos(renglon, desc), precioRenglon: renglon,
             descAplicado: desc.length > 0, descParcial: false, numero: pv.numero,
             fecha: pv.ts.toISOString(), desc, cantidadPedido: mejor.cant };
  }

  pedidos.forEach(pd => {
    pd.lineas = (porId[pd.id] || []).sort((a, b) => a.orden - b.orden);
    // La 117 de antes (sin precio del vendedor) lleva el descuento sobre el
    // total del pedido, en cascada
    const factorTotal = (1 - pd.descTotalPct / 100) * (1 - pd.descTotalExtraPct / 100);
    pd.observaciones.forEach(o => calcularImportesObs(o, factorTotal, sku => precioAnterior(pd, sku)));
  });

  const huerfanos = Object.keys(sinCab);
  return responder({ ok: true, modo, verPruebas: soloPruebas, pedidos,
    ...(idsCab ? { lineasSinCabecera: { total: huerfanos.length,
      pedidos: huerfanos.slice(0, 20).map(id => ({ id, lineas: sinCab[id] })) } } : {}) });
}

/**
 * Marca pedidos como impresos. Un pedido ya marcado conserva su primera
 * fecha: reimprimirlo no la cambia.
 * cuentas (opcional): { id: cuenta } que tenia la bandeja al imprimir. Si la
 * cuenta del pedido ya es otra (se cambio mientras se imprimia), esa hoja no
 * vale: no se marca y vuelve en cambioCliente. Sin cuentas, como antes.
 */
function accionMarcarImpresos(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });
  const rol = String(p.rol || '').trim();
  if (!ROLES_IMPRIMIR.includes(rol)) return responder({ ok: false, error: 'rol_sin_permiso' });

  const ids = Array.isArray(body.ids)
    ? body.ids.map(x => String(x).trim()).filter(Boolean) : [];
  if (!ids.length) return responder({ ok: false, error: 'sin_ids' });
  const buscados = new Set(ids);
  const verTodos = ROLES_VER_TODOS.includes(rol);

  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  const h = ss.getSheetByName('pedidos_cabecera');

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);

    const v = h.getDataRange().getValues();
    const enc = v[0].map(x => String(x).trim());
    const cId = enc.indexOf('id_pedido');
    const cCli = enc.indexOf('cliente');
    const cImp = enc.indexOf('impreso');
    const cFec = enc.indexOf('fecha_impresion');
    const cPor = enc.indexOf('impreso_por');
    if ([cImp, cFec, cPor].some(x => x < 0) || cFec !== cImp + 1 || cPor !== cImp + 2) {
      return responder({ ok: false, error: 'faltan_columnas' });
    }

    const ahora = new Date();
    const quien = String(p.usr || '');
    // Un cliente nuevo sin cuenta asignada no se imprime (resguardo: la bandeja no lo ofrece)
    const cEst = enc.indexOf('estado') >= 0 ? enc.indexOf('estado') : 14;
    let marcados = 0, yaMarcados = 0, yaPropios = 0, faltaCuenta = 0;
    const cuentas = body.cuentas && typeof body.cuentas === 'object' ? body.cuentas : null;
    const cambioCliente = [];

    for (let i = 1; i < v.length; i++) {
      const id = String(v[i][cId]).trim();
      if (!buscados.has(id)) continue;
      buscados.delete(id);
      if (esFaltaCuenta(v[i][cEst])) { faltaCuenta++; continue; }
      if (cuentas && Object.prototype.hasOwnProperty.call(cuentas, id) &&
          String(cuentas[id]).trim() !== String(v[i][cCli]).trim()) {
        cambioCliente.push(id);
        continue;
      }

      if (!verTodos) {
        const d = getFinanzasCliente(String(v[i][cCli]).trim());
        if (!d || d.vendedor !== p.cod) continue;
      }
      if (String(v[i][cImp] || '').trim().toUpperCase() === 'SI') {
        // Si lo marco la misma persona, es su propio intento anterior (por
        // ejemplo, un reintento cuya primera respuesta no llego): no es alarma
        if (String(v[i][cPor] || '').trim() === quien) yaPropios++;
        else yaMarcados++;
        continue;
      }
      h.getRange(i + 1, cImp + 1, 1, 3).setValues([['SI', ahora, quien]]);
      marcados++;
    }

    return responder({ ok: true, marcados, yaMarcados, yaPropios, faltaCuenta, cambioCliente, noEncontrados: Array.from(buscados) });

  } catch (err) {
    return responder({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}



// ---------- cliente de prueba ----------

/**
 * Cuenta del cliente de prueba: clave cuenta_prueba de la hoja config. Sus
 * pedidos llevan numeracion propia (PRU-n) y no aparecen en la bandeja ni en
 * los pendientes de revision, salvo para un admin. Vacia: no hay cliente de
 * prueba y todo funciona como siempre.
 * Cualquier calculo nuevo sobre pedidos (precio anterior, estadisticas) tiene
 * que descartar los de prueba con esPedidoPrueba.
 */
function cuentaPrueba() {
  return String(getConfig().cuenta_prueba || '').trim();
}

/** El valor de la columna numero es de un pedido armado por un cliente ("CLI-3") */
function esNumeroCliente(valor) {
  return String(valor || '').trim().indexOf(PREFIJO_CLIENTE) === 0;
}

/** El valor de la columna numero es de un pedido de prueba ("PRU-3") */
function esNumeroPrueba(valor) {
  return String(valor || '').trim().indexOf(PREFIJO_PRUEBA) === 0;
}

/**
 * Pedido de prueba: numerado PRU-, o de la cuenta de prueba actual (por si
 * entro con numero APP- antes de que se renovara la cache de config).
 * cp: cuentaPrueba(), leida una vez por consulta
 */
function esPedidoPrueba(valorNumero, cuenta, cp) {
  return esNumeroPrueba(valorNumero) || (!!cp && String(cuenta).trim() === cp);
}


// ---------- numero de pedido ----------

const PREFIJO_PEDIDO = 'APP-';
const PREFIJO_PRUEBA = 'PRU-';
const PREFIJO_CLIENTE = 'CLI-';   // pedidos que arma un cliente: serie aparte, no se imprimen
const COL_NUMERO = 30;   // columna AD de pedidos_cabecera

function etiquetaPedido(n) {
  return PREFIJO_PEDIDO + n;
}

/**
 * Etiqueta de un pedido guardado. Los de prueba guardan en la columna numero
 * el texto completo ("PRU-3"); los reales, solo el numero. respaldo: el
 * numero a mostrar si la celda esta vacia (pedidos anteriores a la columna)
 */
function etiquetaGuardada(valor, respaldo) {
  // Pruebas ("PRU-3"), clientes nuevos sin cuenta ("ALTA-2") y pedidos de
  // clientes ("CLI-3"): el texto tal cual. Cualquier otro texto se mostraria como
  // APP- y el respaldo (la fila): un numero inventado
  if (esNumeroPrueba(valor) || esNumeroAlta(valor) || esNumeroCliente(valor)) return String(valor).trim();
  return etiquetaPedido(Number(valor) || respaldo);
}

/**
 * Siguiente numero de pedido, con los valores de pedidos_cabecera ya leidos
 * (filasCab). Sale de un contador propio, que no depende de
 * las filas: aunque se borren o archiven pedidos, nunca se repite un numero.
 * Como resguardo, nunca queda por debajo del mayor numero ya guardado.
 * Los pedidos de prueba ("PRU-n", texto) no cuentan: Number() les da 0.
 * Solo lo calcula: el contador se guarda con guardarUltimoNumero, despues de
 * escribir la cabecera (un intento fallido no consume numero). Se llama
 * siempre dentro del bloqueo de guardar_pedido.
 */
function siguienteNumeroPedido(filasCab) {
  let ultimo = Number(PropertiesService.getScriptProperties().getProperty('ultimo_numero_pedido')) || 0;
  for (let i = 1; i < filasCab.length; i++) {
    const v = Number(filasCab[i][COL_NUMERO - 1]) || 0;
    if (v > ultimo) ultimo = v;
  }
  return ultimo + 1;
}

/**
 * Siguiente numero de prueba ("PRU-n"), con su propio contador: nunca toca
 * el de los pedidos reales. El mismo resguardo: nunca por debajo del mayor
 * PRU- ya guardado. Solo lo calcula, como siguienteNumeroPedido.
 */
function siguienteNumeroPrueba(filasCab) {
  let ultimo = Number(PropertiesService.getScriptProperties().getProperty('ultimo_numero_prueba')) || 0;
  for (let i = 1; i < filasCab.length; i++) {
    const r = filasCab[i][COL_NUMERO - 1];
    if (!esNumeroPrueba(r)) continue;
    const v = Number(String(r).trim().slice(PREFIJO_PRUEBA.length)) || 0;
    if (v > ultimo) ultimo = v;
  }
  return PREFIJO_PRUEBA + (ultimo + 1);
}

/**
 * Siguiente numero de un pedido armado por un cliente ("CLI-n"), con su propio
 * contador: nunca toca el de los pedidos reales ni el de prueba. El mismo
 * resguardo que los demas: nunca por debajo del mayor CLI- ya guardado en la
 * cabecera. Solo lo calcula, dentro del bloqueo de guardar_pedido; se guarda
 * con guardarUltimoCliente, despues de verificar
 */
function siguienteNumeroCliente(filasCab) {
  let ultimo = Number(PropertiesService.getScriptProperties().getProperty('ultimo_numero_cliente')) || 0;
  for (let i = 1; i < filasCab.length; i++) {
    const r = filasCab[i][COL_NUMERO - 1];
    if (!esNumeroCliente(r)) continue;
    const v = Number(String(r).trim().slice(PREFIJO_CLIENTE.length)) || 0;
    if (v > ultimo) ultimo = v;
  }
  return PREFIJO_CLIENTE + (ultimo + 1);
}

/**
 * Guarda el contador CLI despues de verificar. Si Google falla aca, el pedido
 * ya esta guardado: no se responde error (el resguardo por el mayor CLI de la
 * hoja evita repetirlo)
 */
function guardarUltimoCliente(etiqueta) {
  try {
    PropertiesService.getScriptProperties()
      .setProperty('ultimo_numero_cliente', String(Number(String(etiqueta).slice(PREFIJO_CLIENTE.length)) || 0));
  } catch (e) {
    console.warn('guardar_pedido: no se guardo el contador de pedidos de clientes: ' + e);
  }
}

/**
 * Guarda el contador despues de escribir la cabecera. Si Google falla aca, el
 * pedido ya esta guardado: no se responde error (el resguardo por el mayor
 * numero de la hoja evita repetirlo)
 */
function guardarUltimoNumero(prueba, numero) {
  try {
    const n = prueba ? Number(String(numero).slice(PREFIJO_PRUEBA.length)) : Number(numero);
    PropertiesService.getScriptProperties()
      .setProperty(prueba ? 'ultimo_numero_prueba' : 'ultimo_numero_pedido', String(n));
  } catch (e) {
    console.warn('guardar_pedido: no se guardo el contador de numero: ' + e);
  }
}

/**
 * Para ejecutar a mano desde el editor, una sola vez, el dia del lanzamiento,
 * despues de borrar los pedidos de prueba. Si quedara algun pedido con numero,
 * el resguardo de siguienteNumeroPedido evita repetirlo igual.
 */
function reiniciarNumeracionPedidos() {
  PropertiesService.getScriptProperties().setProperty('ultimo_numero_pedido', '0');
  Logger.log('Numeracion de pedidos reiniciada');
}


/**
 * Registra o anula el intento de impresion de pedidos. Se registra antes de
 * abrir el dialogo de impresion: si la confirmacion nunca llega, el pedido
 * queda a la vista como "impresion sin confirmar" en lugar de depender de la
 * memoria de alguien. Se anula cuando la persona indica que no se imprimio.
 * Nunca toca pedidos ya marcados como impresos.
 */
function accionIntentoImpresion(body) {
  const p = verificarToken(body.token);
  if (!p) return responder({ ok: false, error: 'token_invalido' });
  const rol = String(p.rol || '').trim();
  if (!ROLES_IMPRIMIR.includes(rol)) return responder({ ok: false, error: 'rol_sin_permiso' });

  const anular = body.modo === 'anular';
  const ids = Array.isArray(body.ids)
    ? body.ids.map(x => String(x).trim()).filter(Boolean) : [];
  if (!ids.length) return responder({ ok: false, error: 'sin_ids' });
  const buscados = new Set(ids);
  const verTodos = ROLES_VER_TODOS.includes(rol);

  const ss = SpreadsheetApp.openById(PLANILLA_ID);
  const h = ss.getSheetByName('pedidos_cabecera');

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);

    const v = h.getDataRange().getValues();
    const enc = v[0].map(x => String(x).trim());
    const cId = enc.indexOf('id_pedido');
    const cCli = enc.indexOf('cliente');
    const cImp = enc.indexOf('impreso');
    const cInt = enc.indexOf('intento_impresion');
    const cPor = enc.indexOf('intento_por');
    if (cImp < 0 || cInt < 0 || cPor !== cInt + 1) {
      return responder({ ok: false, error: 'faltan_columnas' });
    }

    const ahora = new Date();
    const quien = String(p.usr || '');
    const valores = anular ? ['', ''] : [ahora, quien];
    // Un cliente nuevo sin cuenta asignada no se imprime (resguardo: la bandeja no lo ofrece)
    const cEst = enc.indexOf('estado') >= 0 ? enc.indexOf('estado') : 14;
    let registrados = 0, yaImpresos = 0, deOtro = 0, faltaCuenta = 0;

    for (let i = 1; i < v.length; i++) {
      const id = String(v[i][cId]).trim();
      if (!buscados.has(id)) continue;
      buscados.delete(id);
      if (esFaltaCuenta(v[i][cEst])) { faltaCuenta++; continue; }

      if (!verTodos) {
        const d = getFinanzasCliente(String(v[i][cCli]).trim());
        if (!d || d.vendedor !== p.cod) continue;
      }
      if (String(v[i][cImp] || '').trim().toUpperCase() === 'SI') {
        yaImpresos++;
        continue;
      }

      const hayIntento = v[i][cInt] !== '' && v[i][cInt] !== null;
      const esPropio = String(v[i][cPor] || '').trim() === quien;
      if (hayIntento && !esPropio) {
        // Solo se anula el intento propio, nunca el de otra persona. Al
        // registrar, tampoco se pisa el de otra persona, salvo que se pida
        // reemplazarlo ("Imprimir de nuevo" desde la bandeja)
        if (anular || !body.reemplazar) {
          deOtro++;
          continue;
        }
      }

      h.getRange(i + 1, cInt + 1, 1, 2).setValues([valores]);
      registrados++;
    }

    return responder({ ok: true, registrados, yaImpresos, deOtro, faltaCuenta, noEncontrados: Array.from(buscados) });

  } catch (err) {
    return responder({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}