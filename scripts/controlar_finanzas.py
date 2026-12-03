"""SOLO LECTURA. Control del pegado a mano: compara json/clientes_finanzas.json (despues de correr
la rutina) contra el Excel de metricas de CuentaCorrienteHistorial.py
(*_clientes_metricas_actualizadas.xlsx, hoja Métricas).

clientes_finanzas.xlsx se arma copiando columnas del Excel de metricas. Si el pegado se corre una
o mas filas, los datos de un cliente quedan en otro: eso aparece aca como diferencias en muchas
cuentas seguidas, en la columna que se corrio.

Compara:
  - que esten las mismas cuentas en los dos (sin repetidas, y en el JSON la clave igual a
    numero_cuenta);
  - para cada cuenta, TODAS las columnas que se pegan en clientes_finanzas.xlsx (las que lee
    scripts/convertir_clientes_finanzas.py): nombre, vendedor, pgProm3M, comproMes, saldoTotal,
    pagoMes, cupoMes y ultOperacion. Los importes, al centavo; la fecha, como dd/mm/aaaa.
Criterio: CERO diferencias. Imprime la cantidad por campo y, salvo --sin-detalle, cada diferencia
(cuenta, campo, valor en el JSON, valor en metricas). Sale con 1 si hay alguna.

Uso:  python scripts/controlar_finanzas.py [--metricas ARCHIVO.xlsx] [--json ARCHIVO.json] [--sin-detalle]
      --metricas     por defecto, el *_clientes_metricas_actualizadas.xlsx mas reciente de
                     C:\\analisis_vtas\\resultados (por fecha de modificacion; sin los ~$ de Excel)
      --json         por defecto, json/clientes_finanzas.json del repositorio
      --sin-detalle  solo cantidades, sin cuentas ni importes
Las cuentas y los importes se muestran solo en la terminal. No escribe nada."""
import argparse
import glob
import json
import os
import sys
from collections import Counter
from datetime import date, datetime
from pathlib import Path

import pandas as pd

RAIZ = Path(__file__).resolve().parent.parent
CARPETA_METRICAS = r'C:\analisis_vtas\resultados'
PATRON_METRICAS = '*_clientes_metricas_actualizadas.xlsx'
HOJA = 'Métricas'
TOLERANCIA = 0.005     # medio centavo: los importes tienen que ser los mismos, al centavo
# (campo en clientes_finanzas.json, columna del Excel de metricas, tipo): las que se pegan
CAMPOS = (
    ('nombre', 'Nombre_Cliente', 'texto'),
    ('vendedor', 'Vendedor', 'texto'),
    ('pgProm3M', 'PG_Prom_3M', 'importe'),
    ('comproMes', 'CP_Este_Mes', 'importe'),
    ('saldoTotal', 'Saldo_Total', 'importe'),
    ('pagoMes', 'PG_Este_Mes', 'importe'),
    ('cupoMes', 'Cupo_Mes', 'importe'),
    ('ultOperacion', 'Ult_Operacion', 'fecha'),
)


def vacio(v):
    return v is None or (not isinstance(v, str) and bool(pd.isna(v)))


def cuenta_de(valor):
    """Cuenta normalizada como la escribe convertir_clientes_finanzas.py: str(int(...))."""
    if isinstance(valor, float) and valor.is_integer():
        valor = int(valor)
    t = str(valor).strip()
    return (t.lstrip('0') or '0') if t.isdigit() else t


def texto(v):
    return '' if vacio(v) else str(v).strip()


def importe(v):
    """Importe como numero; acepta texto con $ y formato 1.234,56 (como limpiar_moneda)."""
    if vacio(v):
        return 0.0
    if isinstance(v, str):
        s = v.replace('$', '').replace(' ', '').replace('.', '').replace(',', '.')
        return float(s) if s not in ('', '-') else 0.0
    return float(v)


def fecha(v):
    """dd/mm/aaaa, como la escribe convertir_clientes_finanzas.py; '' si no hay."""
    if vacio(v):
        return ''
    if isinstance(v, (datetime, date)):
        return v.strftime('%d/%m/%Y')
    return str(v).strip()


LEER = {'texto': texto, 'importe': importe, 'fecha': fecha}


def metricas_mas_reciente(carpeta=CARPETA_METRICAS):
    # Sin los ~$...: archivos de bloqueo que crea Excel mientras la planilla esta abierta
    archivos = [a for a in glob.glob(os.path.join(carpeta, PATRON_METRICAS))
                if not os.path.basename(a).startswith('~$')]
    if not archivos:
        raise SystemExit(f'No hay {PATRON_METRICAS} en {carpeta}; pasalo con --metricas')
    return max(archivos, key=os.path.getmtime)


def leer_metricas(ruta):
    df = pd.read_excel(ruta, sheet_name=HOJA, dtype={'Cliente_ID': str})
    faltan = [c for c in ['Cliente_ID'] + [col for _, col, _ in CAMPOS] if c not in df.columns]
    if faltan:
        raise SystemExit(f'Al Excel de metricas le faltan columnas: {faltan}')
    filas, repetidas = {}, Counter()
    for _, r in df.iterrows():
        c = cuenta_de(r['Cliente_ID'])
        if c in filas:
            repetidas[c] += 1
        filas[c] = {campo: LEER[tipo](r[col]) for campo, col, tipo in CAMPOS}
    return filas, repetidas


def leer_json(ruta):
    with open(ruta, encoding='utf-8') as f:
        datos = json.load(f).get('clientes', {})
    filas, mal_numero = {}, []
    for clave, v in datos.items():
        c = cuenta_de(clave)
        if cuenta_de(v.get('numero_cuenta', clave)) != c:
            mal_numero.append(c)
        filas[c] = {campo: LEER[tipo](v.get(campo)) for campo, _, tipo in CAMPOS}
    return filas, mal_numero


def orden(c):
    return (len(c), c)


def comparar(js, met):
    """[(cuenta, campo, valor json, valor metricas)] de las cuentas que estan en los dos."""
    difs = []
    for c in sorted(set(js) & set(met), key=orden):
        for campo, _, tipo in CAMPOS:
            a, b = js[c][campo], met[c][campo]
            if (abs(a - b) > TOLERANCIA) if tipo == 'importe' else (a != b):
                difs.append((c, campo, a, b))
    return difs


def informe(ruta_json, ruta_metricas, detalle=True, salida=print):
    js, mal_numero = leer_json(ruta_json)
    met, repetidas = leer_metricas(ruta_metricas)
    solo_json = sorted(set(js) - set(met), key=orden)
    solo_met = sorted(set(met) - set(js), key=orden)
    difs = comparar(js, met)
    por_campo = Counter(d[1] for d in difs)
    problemas = len(solo_json) + len(solo_met) + len(difs) + sum(repetidas.values()) + len(mal_numero)
    tipos = {campo: tipo for campo, _, tipo in CAMPOS}

    salida(f'JSON:     {ruta_json}  ({len(js)} cuentas)')
    salida(f'Metricas: {ruta_metricas}  ({len(met)} cuentas)')
    salida(f'\nCuentas solo en el JSON: {len(solo_json)}; solo en metricas: {len(solo_met)}; '
           f'repetidas en metricas: {sum(repetidas.values())}; clave distinta de numero_cuenta en el JSON: {len(mal_numero)}')
    salida(f'Cuentas en los dos: {len(set(js) & set(met))}; diferencias: {len(difs)} ('
           + ', '.join(f'{campo} {por_campo[campo]}' for campo, _, _ in CAMPOS) + ')')
    if detalle:
        for titulo, lista in (('solo en el JSON', solo_json), ('solo en metricas', solo_met),
                              ('repetidas en metricas', sorted(repetidas, key=orden)),
                              ('clave distinta de numero_cuenta', mal_numero)):
            if lista:
                salida(f'  {titulo}: ' + ', '.join(lista))
        if difs:
            salida(f'\n  {"cuenta":>8}  {"campo":<12} {"en el JSON":<32} {"en metricas":<32}')
            for c, campo, a, b in difs:
                fa, fb = (f'{a:,.2f}', f'{b:,.2f}') if tipos[campo] == 'importe' else (a, b)
                salida(f'  {c:>8}  {campo:<12} {str(fa)[:32]:<32} {str(fb)[:32]:<32}')
    salida('\nRESULTADO: ' + ('OK, cero diferencias' if problemas == 0
                              else f'{problemas} DIFERENCIA(S): revisá el pegado de clientes_finanzas.xlsx'))
    return problemas


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    p = argparse.ArgumentParser()
    p.add_argument('--metricas')
    p.add_argument('--json', default=str(RAIZ / 'json' / 'clientes_finanzas.json'))
    p.add_argument('--sin-detalle', action='store_true')
    a = p.parse_args()
    n = informe(a.json, a.metricas or metricas_mas_reciente(), detalle=not a.sin_detalle)
    sys.exit(1 if n else 0)
