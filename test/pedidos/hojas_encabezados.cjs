// ENCABEZADOS DE LAS HOJAS SIMULADAS: los comparten los dos simuladores del
// servidor (el de prueba_servidor.cjs y servidor_simulado.cjs, que usa la
// prueba de punta a punta prueba_carrito_cliente.mjs). Una columna nueva en el
// servidor se agrega aca una sola vez y las dos pruebas la ven.
const ENC_CAB = ['id_pedido', 'timestamp', 'cliente', 'nombre_cliente', 'vendedor', 'usuario', 'canal', 'cant_lineas',
  'total_bruto', 'desc_total_pct', 'total_neto', 'desc_efectivo_global', 'motivo_obs', 'obs_libre', 'estado',
  'id_pedido_origen', 'revision', 'lista', 'cupo', 'excedente', 'semaforo', 'verde', 'amarillo', 'rojo', 'pg_prom_3m',
  'impreso', 'fecha_impresion', 'impreso_por', 'rol_creador', 'numero',
  'semaforo_base', 'desc_total_extra_pct', 'intento_impresion', 'intento_por', 'alta',
  // Tanda 2b: lo que cambio el vendedor respecto del cliente (por nombre; en la planilla, AO)
  'diferencias_cliente'];
const ENC_ALTAS = ['id_pedido', 'alta', 'fecha', 'vendedor', 'cuenta_puente', 'comercio', 'apellido', 'contacto',
  'domicilio', 'localidad', 'telefono', 'horario', 'formula', 'total_neto', 'cuenta_asignada', 'fecha_asignacion',
  'asignada_por', 'numero_pedido', 'impreso', 'fecha_impresion', 'impreso_por'];
const ENC_LIN = ['id_pedido', 'orden', 'sku', 'nombre', 'cantidad', 'lista_cliente', 'lista_aplicada', 'mecanismo',
  'precio_base', 'precio_unitario', 'desc_efectivo_linea', 'subtotal', 'origen_linea', 'color', 'desc_linea_pct',
  'precio_promo', 'promo_desde'];
const ENC_OBS = ['id_pedido', 'fecha', 'cliente', 'numero', 'orden_obs', 'clave', 'codigo', 'texto', 'grupo', 'efecto',
  'lado', 'orden_item', 'sku', 'nombre', 'cantidad', 'precio_lista', 'mecanismo', 'lista_aplicada', 'desc_linea_pct', 'precio_unitario',
  'detalle'];

const ENC_REG = ['fecha_hora', 'id_pedido', 'numero', 'cuenta', 'cant_lineas', 'total_neto', 'fila_cabecera', 'verificacion', 'version', 'duracion_ms'];

module.exports = { ENC_CAB, ENC_ALTAS, ENC_LIN, ENC_OBS, ENC_REG };
