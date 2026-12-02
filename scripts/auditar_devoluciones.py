"""
SOLO LECTURA. Cruza las observaciones que descuentan a precio anterior (116 y
119, efecto 'descuenta') y lo facturado de la 126 (efecto 'ajuste', lado
'facturado') contra la cantidad facturada en el comprobante que elige el
servidor (precioAnterior, apps-script/Codigo.gs), y lista donde la cantidad a
devolver supera la facturada.

- Lee pedidos_cabecera, pedidos_observaciones, config y la columna E (compras)
  de la hoja historial, con permiso de SOLO LECTURA (spreadsheets.readonly): no
  puede escribir en la planilla. No escribe archivos: todo sale por pantalla.
- No muestra claves: el cliente sale por su nombre (nunca la cuenta) y el
  vendedor por su codigo de letras.
- Mismo criterio que precioAnterior: de las compras del historial (las 3 mas
  recientes por articulo, de 12 meses, sin notas de credito), la primera de un
  dia anterior al del pedido; precio = renglon con IVA y los descuentos de ese
  comprobante en cascada, a dos decimales en cada paso.
- Las cantidades del mismo articulo contra el mismo comprobante dentro de un
  pedido (dos 116, por ejemplo) se suman antes de comparar.

Limite: el historial es el de HOY. Si despues del pedido el cliente volvio a
comprar el articulo 3 veces o mas, la compra que se uso ya no esta en las
ultimas 3: esas lineas salen aparte como "no reproducibles".

Uso (desde la raiz del proyecto):
    python scripts/auditar_devoluciones.py
    python scripts/auditar_devoluciones.py --desde 2026-11-01   (pedidos desde esa fecha)
"""

import base64
import datetime as dt
import gzip
import json
import re
import sys
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

import gspread
from google.oauth2.service_account import Credentials

RAIZ = Path(__file__).resolve().parent.parent
CREDENCIAL = RAIZ / 'credenciales' / 'service-account.json'
PLANILLA_ID = '1U91v6CVHmlaF3wjRhxSpyxtvP6RE0YNicZHrNRVMso4'
# Solo lectura: con este permiso la planilla no se puede modificar
SCOPES = ['https://www.googleapis.com/auth/spreadsheets.readonly']
ZONA = 'America/Argentina/Buenos_Aires'
ESTADO_FALTA_CUENTA = 'falta_cuenta'   # como ESTADO_FALTA_CUENTA de Codigo.gs


def opcion(nombre):
    if nombre in sys.argv:
        i = sys.argv.index(nombre)
        if i + 1 < len(sys.argv):
            return sys.argv[i + 1]
    return None


# ---------- lo mismo que el servidor ----------

def r2(x):
    """Como r2 de Codigo.gs: dos decimales, los ,5 se alejan del cero."""
    d = Decimal(str(x or 0))
    signo = -1 if d < 0 else 1
    return float(signo * abs(d).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)) or 0.0


def aplicar_descuentos(precio, desc):
    p = r2(precio)
    for d in desc or []:
        pct = float(d[0]) if d and d[0] not in (None, '') else 0
        if pct > 0:
            p = r2(p * (1 - pct / 100))
    return p


def comprobante_largo(c):
    t = str(c or '').strip()
    m = re.match(r'^([A-Za-z]{3})(\d+)$', t)
    return m.group(1) + m.group(2).rjust(12, '0') if m and len(m.group(2)) <= 12 else t


def es_anulado(estado):
    return str(estado or '').strip().lower().startswith('anulado')


def etiqueta(valor, fila):
    v = str(valor or '').strip()
    if v.startswith(('PRU-', 'ALTA-', 'CLI-')):
        return v
    try:
        n = int(float(v))
    except ValueError:
        n = 0
    return f'APP-{n or fila}'


def descomprimir_compras(texto):
    """Celda de compras -> {CODIGO: [{comprobante, fecha, cantidad, sinIva, iva, desc, parcial}]}"""
    if not texto or texto == '-':
        return None
    try:
        d = json.loads(gzip.decompress(base64.b64decode(texto)).decode('utf-8'))
    except Exception:
        return None
    k = d.get('k') or []
    res = {}
    for cod, lista in (d.get('c') or {}).items():
        compras = []
        for x in lista or []:
            comp = k[x[0]] if isinstance(x[0], int) and x[0] < len(k) else []
            fecha = str(comp[1] if len(comp) > 1 else '')
            if not comp or not re.match(r'^\d{4}-\d{2}-\d{2}$', fecha):
                continue
            compras.append({
                'comprobante': comprobante_largo(comp[0]), 'fecha': fecha,
                'desc': comp[2] if len(comp) > 2 and isinstance(comp[2], list) else [],
                'parcial': len(comp) > 3 and comp[3] in (1, True),
                'cantidad': float(x[1] or 0), 'sinIva': float(x[2] or 0),
                'iva': float(x[3]) if len(x) > 3 and x[3] not in (None, '') else 21.0})
        if compras:
            res[str(cod).strip().upper()] = compras
    return res


# ---------- lectura ----------

def conectar():
    if not CREDENCIAL.exists():
        print(f'ERROR: no se encuentra la credencial en {CREDENCIAL}')
        sys.exit(1)
    creds = Credentials.from_service_account_file(str(CREDENCIAL), scopes=SCOPES)
    return gspread.authorize(creds).open_by_key(PLANILLA_ID)


def leer(hoja):
    # Fechas como numero de serie (dias desde 1899-12-30, en la zona de la planilla)
    return hoja.get_values(value_render_option='UNFORMATTED_VALUE', date_time_render_option='SERIAL_NUMBER')


def dia_de(valor):
    """Dia 'AAAA-MM-DD' del pedido, en la zona de la planilla (Argentina)."""
    if isinstance(valor, (int, float)) and valor > 0:
        return (dt.date(1899, 12, 30) + dt.timedelta(days=int(valor))).isoformat()
    t = str(valor or '').strip()
    try:
        from zoneinfo import ZoneInfo
        f = dt.datetime.fromisoformat(t.replace('Z', '+00:00'))
        if f.tzinfo:
            f = f.astimezone(ZoneInfo(ZONA))
        return f.date().isoformat()
    except Exception:
        return ''


def pesos(x):
    s = f'{abs(x):,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.')
    return ('-$' if x < 0 else '$') + s


def main():
    desde = opcion('--desde') or ''
    print('=' * 70)
    print('AUDITORIA DE DEVOLUCIONES A PRECIO ANTERIOR (solo lectura)')
    print('=' * 70)
    ss = conectar()
    zona = getattr(ss, 'timezone', '')
    if zona and zona != ZONA:
        print(f'AVISO: la planilla esta en la zona {zona}, no {ZONA}: el dia de cada pedido puede correrse')

    cfg = {str(f[0]).strip(): str(f[1]).strip() for f in leer(ss.worksheet('config'))[1:] if len(f) > 1}
    cuenta_prueba = cfg.get('cuenta_prueba', '')

    cab = leer(ss.worksheet('pedidos_cabecera'))
    enc = [str(x).strip() for x in cab[0]]
    c = lambda n: enc.index(n) if n in enc else -1
    I = {n: c(n) for n in ('id_pedido', 'timestamp', 'cliente', 'nombre_cliente', 'vendedor', 'numero',
                            'estado', 'impreso')}
    if I['estado'] < 0:
        I['estado'] = 14
    falta = [n for n in ('id_pedido', 'timestamp', 'cliente', 'nombre_cliente', 'vendedor') if I[n] < 0]
    if falta:
        print('ERROR: pedidos_cabecera sin las columnas', falta)
        sys.exit(1)
    cel = lambda f, k: f[I[k]] if 0 <= I[k] < len(f) else ''
    pedidos = {}
    for i, f in enumerate(cab[1:], start=2):
        pid = str(cel(f, 'id_pedido')).strip()
        if not pid:
            continue
        cuenta = str(cel(f, 'cliente')).strip()
        numero = cel(f, 'numero') if I['numero'] >= 0 else ''
        pedidos[pid] = {
            'cuenta': cuenta, 'nombre': str(cel(f, 'nombre_cliente')).strip(),
            'vendedor': str(cel(f, 'vendedor')).strip(), 'dia': dia_de(cel(f, 'timestamp')),
            'numero': etiqueta(numero, i), 'estado': cel(f, 'estado'),
            'impreso': str(cel(f, 'impreso')).strip().upper() == 'SI' if I['impreso'] >= 0 else None,
            'prueba': str(numero).strip().startswith('PRU-') or (bool(cuenta_prueba) and cuenta == cuenta_prueba),
            'faltaCuenta': str(cel(f, 'estado')).strip().lower() == ESTADO_FALTA_CUENTA}

    obs = leer(ss.worksheet('pedidos_observaciones'))
    eo = [str(x).strip() for x in obs[0]]
    o = {n: eo.index(n) for n in ('id_pedido', 'codigo', 'efecto', 'lado', 'sku', 'nombre', 'cantidad') if n in eo}
    if len(o) < 7:
        print('ERROR: pedidos_observaciones sin las columnas esperadas')
        sys.exit(1)
    oc = lambda f, k: f[o[k]] if o[k] < len(f) else ''

    # (pedido, sku) -> cantidad puesta, con los codigos de observacion
    lineas = defaultdict(lambda: {'cant': 0.0, 'codigos': set(), 'nombre': ''})
    saltados = defaultdict(int)
    for f in obs[1:]:
        efecto = str(oc(f, 'efecto')).strip()
        lado = str(oc(f, 'lado')).strip()
        sku = str(oc(f, 'sku')).strip().upper()
        if not sku or not (efecto == 'descuenta' or (efecto == 'ajuste' and lado == 'facturado')):
            continue
        pid = str(oc(f, 'id_pedido')).strip()
        pd = pedidos.get(pid)
        if not pd:
            saltados['observacion sin cabecera'] += 1
            continue
        if es_anulado(pd['estado']):
            saltados['pedido anulado'] += 1
            continue
        if pd['prueba']:
            saltados['pedido de prueba'] += 1
            continue
        if pd['faltaCuenta']:
            saltados['alta sin cuenta (sin historial)'] += 1
            continue
        if desde and pd['dia'] < desde:
            continue
        try:
            cant = float(oc(f, 'cantidad') or 0)
        except ValueError:
            cant = 0.0
        ln = lineas[(pid, sku)]
        ln['cant'] += cant
        ln['codigos'].add(str(oc(f, 'codigo')).strip())
        ln['nombre'] = str(oc(f, 'nombre')).strip()

    # Compras del historial, solo de las cuentas que hacen falta
    hist = ss.worksheet('historial')
    filas_h = hist.get_values('A:A')
    enc_e = hist.get_values('E1:E1')
    if not enc_e or not enc_e[0] or str(enc_e[0][0]).strip() != 'compras':
        print('ERROR: la hoja historial no tiene la columna E "compras"')
        sys.exit(1)
    fila_de = {str(r[0]).strip(): k + 1 for k, r in enumerate(filas_h) if r}
    cuentas = sorted({pedidos[pid]['cuenta'] for pid, _ in lineas})
    rangos = [f'E{fila_de[c]}' for c in cuentas if c in fila_de]
    celdas = hist.batch_get(rangos) if rangos else []
    compras_de = {}
    for c, r in zip([c for c in cuentas if c in fila_de], celdas):
        texto = r[0][0] if r and r[0] else ''
        compras_de[c] = descomprimir_compras(texto)

    casos, sin_compra, ok_n = [], 0, 0
    for (pid, sku), ln in lineas.items():
        pd = pedidos[pid]
        compras = (compras_de.get(pd['cuenta']) or {}).get(sku)
        elegida = next((x for x in compras or [] if x['fecha'] < pd['dia']), None)
        if not elegida:
            # Sin compra anterior en el historial de hoy: el precio salio de un pedido
            # de la app (sin cantidad facturada) o VERIFICAR, o ya no es reproducible
            sin_compra += 1
            continue
        if ln['cant'] <= elegida['cantidad']:
            ok_n += 1
            continue
        renglon = r2(elegida['sinIva'] * (1 + elegida['iva'] / 100))
        precio = aplicar_descuentos(renglon, elegida['desc'])
        exceso = ln['cant'] - elegida['cantidad']
        # Cobertura repartiendo entre las compras que SI estan en el historial (hasta
        # MAX_COMPRAS por articulo), todas de un dia anterior al pedido
        antes = [x for x in compras if x['fecha'] < pd['dia']]
        cubre = min(ln['cant'], sum(x['cantidad'] for x in antes))
        casos.append({'pd': pd, 'sku': sku, 'codigos': '/'.join(sorted(ln['codigos'])), 'cant': ln['cant'],
                      'fact': elegida['cantidad'], 'comp': elegida['comprobante'], 'fcomp': elegida['fecha'],
                      'precio': precio, 'total': r2(precio * ln['cant']), 'dif': r2(precio * exceso),
                      'ncomp': len(antes), 'cubre': cubre, 'sincubrir': ln['cant'] - cubre})

    casos.sort(key=lambda x: (x['pd']['dia'], x['pd']['numero'], x['sku']))
    print(f'\nLineas que descuentan a precio anterior: {len(lineas)}'
          f' (dentro de lo facturado: {ok_n}; sin compra anterior en el historial de hoy: {sin_compra})')
    for k, n in sorted(saltados.items()):
        print(f'  no se miran, por {k}: {n}')
    print(f'\nCASOS donde la cantidad a devolver supera la facturada: {len(casos)}\n')
    for x in casos:
        pd = x['pd']
        print(f"{pd['numero']:>9}  {pd['dia']}  {pd['nombre'][:28]:<28}  ven {pd['vendedor']:<3}  obs {x['codigos']:<7}"
              f"{'' if pd['impreso'] is None else ('  impreso' if pd['impreso'] else '  sin imprimir')}")
        print(f"           {x['sku']:<14} puso {x['cant']:g}, facturado {x['fact']:g} en {x['comp']} del {x['fcomp']}"
              f" · {pesos(x['precio'])} c/u · linea {pesos(-x['total'])} · de mas {pesos(-x['dif'])}")
        print(f"           repartiendo entre {x['ncomp']} compra{'s' if x['ncomp'] != 1 else ''} del historial:"
              f" cubre {x['cubre']:g}, sin cubrir {x['sincubrir']:g}")
    total = r2(sum(x['dif'] for x in casos))
    completos = sum(1 for x in casos if x['sincubrir'] <= 0)
    print(f'\nRepartiendo entre las compras del historial: {completos} de {len(casos)} casos quedan cubiertos;'
          f' sin cubrir, {sum(x["sincubrir"] for x in casos):g} unidades en {len(casos) - completos} casos'
          f' (con {sum(1 for x in casos if x["ncomp"] >= 3 and x["sincubrir"] > 0)} de ellos usando ya las 3 compras)')
    print('\n' + '-' * 70)
    print(f'Total descontado de mas (cantidad por encima de lo facturado, al precio usado): {pesos(-total)}')
    print(f'Total de esas lineas completas: {pesos(-r2(sum(x["total"] for x in casos)))}')
    print('Nota: lo facturado no descuenta devoluciones ya hechas (los renglones con cantidad negativa no estan en el historial).')


if __name__ == '__main__':
    main()
