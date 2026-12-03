"""
PRUEBA OFFLINE DE scripts/controlar_finanzas.py: el control del pegado a mano de
clientes_finanzas.xlsx. Simula el circuito real con datos INVENTADOS (cuentas 9990001...,
nombres CLIENTE A...): el Excel de metricas -> lo que se pega en clientes_finanzas.xlsx -> el
convertidor real (scripts/convertir_clientes_finanzas.py) -> el control.

Cada error de pegado tiene que aparecer: cualquier columna pegada una fila corrida, todo el
bloque corrido, un cliente sin pegar, uno de mas, un centavo de diferencia. Y el "mas reciente"
no puede ser el ~$ que deja Excel mientras la planilla esta abierta (caso real del 03/12).

NO ESCRIBE NUNCA FUERA DE SU CARPETA TEMPORAL: todo pasa en tempfile, y antes y despues se toma
la huella (sha256) de excel/ y json/ del repositorio; si algo cambio, falla.

Uso, desde cualquier carpeta (necesita pandas y openpyxl):
    python test/pedidos/prueba_controlar_finanzas.py
Termina con codigo 1 si alguna prueba falla.
"""
import hashlib
import io
import os
import re
import sys
import tempfile
import time
from contextlib import redirect_stdout
from pathlib import Path

import pandas as pd

RAIZ = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(RAIZ / 'scripts'))
import controlar_finanzas as cf  # noqa: E402
import convertir_clientes_finanzas as conv  # noqa: E402

ok = fallas = 0


def ver(nombre, cond, extra=''):
    global ok, fallas
    if cond:
        ok += 1
    else:
        fallas += 1
        print('FALLA:', nombre, extra)


def huellas_protegidas():
    """{ruta: sha256} de cada archivo de excel/ y json/ del repositorio (solo lectura)"""
    res = {}
    for carpeta in (RAIZ / 'excel', RAIZ / 'json'):
        for p in sorted(carpeta.rglob('*')) if carpeta.exists() else []:
            if p.is_file():
                res[p.relative_to(RAIZ).as_posix()] = hashlib.sha256(p.read_bytes()).hexdigest()
    return res


N = 12
# Cada columna distinta de una fila a la siguiente, para que cualquier corrimiento se vea
METRICAS = pd.DataFrame({
    'Cliente_ID': [str(9990001 + i) for i in range(N)],
    'Nombre_Cliente': [f'CLIENTE {chr(65 + i)}' for i in range(N)],
    'Vendedor': ['RF', 'JG', 'CS', 'IC'] * 3,
    'Zona': [''] * N,
    'Saldo_Total': [1000.0 + 137.25 * i for i in range(N)],
    'CP_Prom_6M': [0.0] * N, 'CP_Prom_3M': [0.0] * N,
    'CP_Este_Mes': [10.5 * (i + 1) for i in range(N)],
    'PG_Prom_6M': [0.0] * N,
    'PG_Prom_3M': [5.25 * (i + 1) for i in range(N)],
    'PG_Este_Mes': [1.75 * (i + 1) for i in range(N)],
    'Cupo_Mes': [-2.5 * (i + 1) for i in range(N)],
    'Ult_Operacion': pd.to_datetime([f'2026-11-{i + 1:02d}' for i in range(N)]),
})
METRICAS.loc[N - 1, 'Ult_Operacion'] = pd.NaT    # sin fecha: '' en los dos lados, no es diferencia
PEGADAS = ['Cliente_ID', 'Nombre_Cliente', 'Vendedor', 'PG_Prom_3M', 'CP_Este_Mes', 'Saldo_Total',
           'PG_Este_Mes', 'Cupo_Mes', 'Ult_Operacion']
COLUMNA_A_CAMPO = {col: campo for campo, col, _ in cf.CAMPOS}


def correr(pegar, detalle=True):
    """(diferencias, salida, por_campo) del control sobre lo que devuelve pegar(columnas pegadas)."""
    with tempfile.TemporaryDirectory() as tmp:
        xm = os.path.join(tmp, 'x_clientes_metricas_actualizadas.xlsx')
        METRICAS.to_excel(xm, sheet_name=cf.HOJA, index=False)
        xf = os.path.join(tmp, 'clientes_finanzas.xlsx')
        pegar(METRICAS[PEGADAS].copy()).to_excel(xf, index=False)
        with redirect_stdout(io.StringIO()):
            conv.convertir(xf, os.path.join(tmp, 'json'))
        salida = []
        n = cf.informe(os.path.join(tmp, 'json', 'clientes_finanzas.json'), xm, detalle=detalle,
                       salida=salida.append)
        js, _ = cf.leer_json(os.path.join(tmp, 'json', 'clientes_finanzas.json'))
        met, _ = cf.leer_metricas(xm)
        por_campo = {}
        for _, campo, _, _ in cf.comparar(js, met):
            por_campo[campo] = por_campo.get(campo, 0) + 1
        return n, '\n'.join(salida), por_campo


def corridas(*cols):
    """Las columnas pegadas una fila mas abajo (la primera fila queda con su valor)."""
    def f(df):
        for col in cols:
            primero = df.loc[0, col]
            df[col] = df[col].shift(1)
            df.loc[0, col] = primero
        return df
    return f


antes = huellas_protegidas()

# 0. Los campos del control son exactamente los que lee el convertidor, en los dos sentidos:
#    cada columna que el convertidor lee del Excel esta en el control, y viceversa
fuente = (RAIZ / 'scripts' / 'convertir_clientes_finanzas.py').read_text(encoding='utf-8')
leidas = set(re.findall(r"row\['(\w+)'\]", fuente.split('def convertir', 1)[1])) - {'Cliente_ID'}
controladas = {col for _, col, _ in cf.CAMPOS}
ver('0. el control mira todas las columnas que lee el convertidor', leidas <= controladas,
    f'faltan en el control: {sorted(leidas - controladas)}')
ver('0. el convertidor lee 8 columnas ademas de la cuenta', len(leidas) == 8, sorted(leidas))
for campo, col, _ in cf.CAMPOS:
    ver(f'0. el convertidor escribe {campo} desde {col}',
        f'"{campo}"' in fuente and f"row['{col}']" in fuente)

# 1. Pegado bien
n, s, _ = correr(lambda d: d)
ver('1. pegado bien: cero diferencias', n == 0 and 'OK, cero diferencias' in s, s)

# 2. Cada columna pegada una fila corrida: N-1 diferencias, todas en su campo
for col in PEGADAS[1:]:
    n, s, pc = correr(corridas(col))
    campo = COLUMNA_A_CAMPO.get(col)
    esperadas = N - 1 if col != 'Ult_Operacion' else N - 2   # la ultima no tiene fecha
    ver(f'2. {col} corrida una fila', campo is not None and n >= esperadas and pc == {campo: n},
        f'{n} {pc}' + ('' if campo else ' (el control no mira esa columna)'))

# 3. Todo el bloque corrido (todo salvo Cliente_ID): diferencias en todos los campos
n, s, pc = correr(corridas(*PEGADAS[1:]))
ver('3. todo el bloque corrido: diferencias en los 8 campos', set(pc) == set(COLUMNA_A_CAMPO.values()), pc)

# 4. Un cliente sin pegar; 5. uno de mas
n, s, _ = correr(lambda d: d.drop(index=5).reset_index(drop=True))
ver('4. un cliente sin pegar', n == 1 and any(l.startswith('  solo en metricas') and '9990006' in l
                                               for l in s.splitlines()), s)
extra = METRICAS[PEGADAS].iloc[[0]].copy()
extra['Cliente_ID'] = '9990099'
n, s, _ = correr(lambda d: pd.concat([d, extra], ignore_index=True))
ver('5. una cuenta de mas', n == 1 and any(l.startswith('  solo en el JSON') and '9990099' in l
                                           for l in s.splitlines()), s)

# 6. Un centavo de diferencia en un importe
n, s, pc = correr(lambda d: d.assign(Cupo_Mes=d['Cupo_Mes'] + [0.01 if i == 7 else 0 for i in range(N)]))
ver('6. un centavo de diferencia', n == 1 and pc == {'cupoMes': 1}, pc)

# 7. Sin detalle: ninguna cuenta en la salida (despues de las dos lineas de archivos)
n, s, _ = correr(corridas('Nombre_Cliente'), detalle=False)
cuerpo = '\n'.join(s.splitlines()[2:])
ver('7. --sin-detalle: sin cuentas', n == N - 1 and '999' not in cuerpo, cuerpo)

# 8. Una cuenta repetida en metricas
with tempfile.TemporaryDirectory() as tmp:
    xm = os.path.join(tmp, 'x_clientes_metricas_actualizadas.xlsx')
    pd.concat([METRICAS, METRICAS.iloc[[2]]], ignore_index=True).to_excel(xm, sheet_name=cf.HOJA, index=False)
    _, rep = cf.leer_metricas(xm)
    ver('8. cuenta repetida en metricas', sum(rep.values()) == 1, rep)

# 9. El "mas reciente" no puede ser el ~$ que deja Excel con la planilla abierta (caso real 03/12)
with tempfile.TemporaryDirectory() as tmp:
    bueno = os.path.join(tmp, 'a_clientes_metricas_actualizadas.xlsx')
    METRICAS.to_excel(bueno, sheet_name=cf.HOJA, index=False)
    time.sleep(1.1)
    Path(tmp, '~$a_clientes_metricas_actualizadas.xlsx').write_bytes(b'bloqueo')
    elegido = cf.metricas_mas_reciente(tmp)
    ver('9. con la planilla abierta en Excel elige la planilla, no el ~$',
        os.path.basename(elegido) == os.path.basename(bueno), elegido)

ver('excel/ y json/ del repositorio sin tocar', huellas_protegidas() == antes)
print(f'\n{ok}/{ok + fallas} pruebas bien')
sys.exit(1 if fallas else 0)
