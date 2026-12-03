"""SOLO LECTURA. Compara dos planillas *_clientes_metricas_actualizadas.xlsx (hoja Métricas):
la de antes del cambio y la de despues, corridas con los mismos datos de entrada.

Criterio: CERO diferencias en las filas que estan en las dos. Compara celda por celda todas las
columnas; si hay una sola diferencia, lista cliente, columna, valor viejo y valor nuevo, y el
veredicto es NO PUBLICAR.

Ademas informa: los que faltan (por codigo de vendedor), los nuevos (por vendedor y por mes de
Ult_Operacion), los vacios en Nombre_Cliente / Vendedor / Ult_Operacion / Dias_Sin_Mov / Tipo, y,
si se pide, una cuenta testigo.

Uso:  python comparar_metricas.py ANTES.xlsx DESPUES.xlsx [--esperadas N] [--cuentas]
                                  [--testigo CUENTA:VENDEDOR:AAAA-MM-DD]
      --esperadas  cantidad de filas que tiene que tener DESPUES
      --cuentas    lista tambien las cuentas que faltan y las nuevas (por defecto, solo conteos)
      --testigo    una cuenta que tiene que estar en DESPUES con ese vendedor y esa Ult_Operacion.
                   La cuenta se pasa en la linea de comando y no se escribe en este archivo (una
                   cuenta es la clave de acceso del cliente y el repositorio es publico).
Las cuentas y los importes se muestran solo en la terminal. No escribe nada."""
import argparse
import sys
from collections import Counter
from datetime import datetime

import pandas as pd

VALIDOS = {'RF', 'JG', 'CS', 'IC'}
HOJA = 'Métricas'


def leer(ruta):
    df = pd.read_excel(ruta, sheet_name=HOJA, dtype={'Cliente_ID': str})
    df['Cliente_ID'] = df['Cliente_ID'].astype(str).str.strip()
    return df


def vacio(v):
    try:
        return v is None or bool(pd.isna(v)) or (isinstance(v, str) and v.strip() == '')
    except (TypeError, ValueError):
        return False


def igual(a, b):
    """Igualdad estricta de celdas: numeros exactos, fechas exactas, texto exacto; NaN = NaN."""
    if isinstance(a, str) or isinstance(b, str):
        return isinstance(a, str) and isinstance(b, str) and a == b
    na, nb = bool(pd.isna(a)), bool(pd.isna(b))
    if na or nb:
        return na and nb
    if isinstance(a, (pd.Timestamp, datetime)) or isinstance(b, (pd.Timestamp, datetime)):
        try:
            return pd.Timestamp(a) == pd.Timestamp(b)
        except (TypeError, ValueError):
            return False
    try:
        return float(a) == float(b)
    except (TypeError, ValueError):
        return a == b


def diferencias(antes, despues):
    """[(cliente, columna, viejo, nuevo)] de las filas que estan en las dos, celda por celda.
    Una columna que existe en un solo lado cuenta como diferencia en cada fila comun."""
    a = antes.set_index('Cliente_ID')
    d = despues.set_index('Cliente_ID')
    for nombre, x in (('antes', a), ('despues', d)):
        dup = x.index[x.index.duplicated()].unique().tolist()
        if dup:
            raise SystemExit(f'Cliente_ID repetido en {nombre}: {dup[:10]}')
    comunes = [c for c in a.index if c in d.index]
    columnas = list(a.columns) + [c for c in d.columns if c not in a.columns]
    difs = []
    for cli in comunes:
        for col in columnas:
            va = a.at[cli, col] if col in a.columns else '(sin columna)'
            vd = d.at[cli, col] if col in d.columns else '(sin columna)'
            if not igual(va, vd):
                difs.append((cli, col, va, vd))
    return comunes, difs


def codigo(v):
    return '(vacío)' if vacio(v) else str(v).strip().upper()


def leer_testigo(texto):
    """'CUENTA:VENDEDOR:AAAA-MM-DD' -> (cuenta, vendedor, fecha), validado."""
    partes = texto.split(':')
    if len(partes) != 3 or not partes[0].strip().isdigit():
        raise argparse.ArgumentTypeError('el testigo va como CUENTA:VENDEDOR:AAAA-MM-DD')
    cuenta, vendedor, fecha = (p.strip() for p in partes)
    try:
        datetime.strptime(fecha, '%Y-%m-%d')
    except ValueError:
        raise argparse.ArgumentTypeError('la fecha del testigo va como AAAA-MM-DD')
    return cuenta.lstrip('0') or '0', vendedor.upper(), fecha


def informe(antes, despues, esperadas=None, cuentas=False, salida=print, testigo=None):
    comunes, difs = diferencias(antes, despues)
    ids_a, ids_d = set(antes['Cliente_ID']), set(despues['Cliente_ID'])
    faltan, nuevos = ids_a - ids_d, ids_d - ids_a
    dv = despues.set_index('Cliente_ID')
    av = antes.set_index('Cliente_ID')
    problemas = []

    salida(f'Filas: antes {len(antes)}, despues {len(despues)}'
           + (f' (esperadas {esperadas})' if esperadas is not None else ''))
    if esperadas is not None and len(despues) != esperadas:
        problemas.append(f'filas {len(despues)} != esperadas {esperadas}')
    salida(f'Columnas: antes {len(antes.columns)}, despues {len(despues.columns)}'
           + ('' if list(antes.columns) == list(despues.columns) else '  ** DISTINTAS **'))
    if list(antes.columns) != list(despues.columns):
        problemas.append('las columnas no son las mismas')

    salida(f'\n1. Filas que estan en las dos: {len(comunes)}; celdas comparadas: '
           f'{len(comunes) * len(set(antes.columns) | set(despues.columns))}; diferencias: {len(difs)}')
    if difs:
        problemas.append(f'{len(difs)} diferencias en filas que ya existian')
        salida(f'   {"cliente":>8}  {"columna":<18} {"valor viejo":>22} {"valor nuevo":>22}')
        for cli, col, va, vd in difs:
            salida(f'   {cli:>8}  {col:<18} {str(va):>22} {str(vd):>22}')

    por_cod = Counter(codigo(av.at[c, 'Vendedor']) for c in faltan)
    salida(f'\n2. Estaban antes y no despues: {len(faltan)}  por vendedor: {dict(por_cod.most_common())}')
    fuera = [c for c in faltan if codigo(av.at[c, 'Vendedor']) in VALIDOS]
    if fuera:
        problemas.append(f'{len(fuera)} clientes de vendedor valido desaparecieron')
        salida(f'   ** {len(fuera)} de vendedor VALIDO desaparecieron: {sorted(fuera, key=int)}')
    if cuentas and faltan:
        salida('   cuentas: ' + ', '.join(sorted(faltan, key=lambda x: (codigo(av.at[x, "Vendedor"]), int(x)))))

    salida(f'\n3. Nuevos: {len(nuevos)}  por vendedor: '
           f'{dict(Counter(codigo(dv.at[c, "Vendedor"]) for c in nuevos).most_common())}')
    por_mes = Counter(pd.Timestamp(dv.at[c, 'Ult_Operacion']).strftime('%Y-%m')
                      for c in nuevos if not vacio(dv.at[c, 'Ult_Operacion']))
    salida(f'   por mes de Ult_Operacion: {dict(sorted(por_mes.items()))}')
    if cuentas and nuevos:
        salida('   cuentas: ' + ', '.join(sorted(nuevos, key=int)))

    v_vend = int(sum(codigo(v) not in VALIDOS for v in despues['Vendedor']))
    v_ult = int(despues['Ult_Operacion'].isna().sum())
    v_dias = int(despues['Dias_Sin_Mov'].isna().sum())
    v_tipo = int(sum(vacio(v) for v in despues['Tipo']))
    v_nom = int(sum(vacio(v) for v in despues['Nombre_Cliente']))
    salida(f'\n4. Vacios despues: Nombre_Cliente {v_nom}; Vendedor vacio o fuera de la lista {v_vend}; '
           f'Ult_Operacion {v_ult}; Dias_Sin_Mov {v_dias}; Tipo {v_tipo}')
    for n, que in ((v_nom, 'Nombre_Cliente vacío'), (v_vend, 'Vendedor vacío o fuera de la lista'),
                   (v_ult, 'Ult_Operacion vacía'), (v_dias, 'Dias_Sin_Mov vacío'), (v_tipo, 'Tipo vacío')):
        if n:
            problemas.append(f'{n} filas con {que}')

    if testigo is not None:
        t_cuenta, t_vendedor, t_fecha = testigo
        if t_cuenta in dv.index:
            ve, uo = codigo(dv.at[t_cuenta, 'Vendedor']), dv.at[t_cuenta, 'Ult_Operacion']
            uo_s = '' if vacio(uo) else pd.Timestamp(uo).strftime('%Y-%m-%d')
            ok = ve == t_vendedor and uo_s == t_fecha
            salida(f'\n5. Testigo {t_cuenta}: {"esta" if t_cuenta not in av.index else "esta (ya estaba antes)"}, '
                   f'vendedor {ve}, Ult_Operacion {uo_s}  -> {"OK" if ok else "NO COINCIDE"}')
            if not ok:
                problemas.append(f'el testigo {t_cuenta} no tiene vendedor {t_vendedor} y {t_fecha}')
        else:
            salida(f'\n5. Testigo {t_cuenta}: NO esta')
            problemas.append(f'el testigo {t_cuenta} no esta')

    salida('\nVEREDICTO: ' + ('OK, cero diferencias en las filas que ya existian' if not problemas
                              else 'NO PUBLICAR: ' + '; '.join(problemas)))
    return {'comunes': comunes, 'difs': difs, 'faltan': faltan, 'nuevos': nuevos, 'problemas': problemas}


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    p = argparse.ArgumentParser()
    p.add_argument('antes')
    p.add_argument('despues')
    p.add_argument('--esperadas', type=int)
    p.add_argument('--cuentas', action='store_true')
    p.add_argument('--testigo', type=leer_testigo)
    a = p.parse_args()
    r = informe(leer(a.antes), leer(a.despues), a.esperadas, a.cuentas, testigo=a.testigo)
    sys.exit(1 if r['problemas'] else 0)
