"""El oráculo: varias IAs independientes predicen y un puntuador mide quién acierta (fases 1 y 2).

Qué hace cada día, tras el cierre de Wall Street:
  1. Descarga 5 años de precios diarios reales (Yahoo Finance) del catálogo, del S&P 500, del VIX y de 7 series
     macro (tipos a 10 años y a 3 meses, dólar, petróleo, oro, bonos de empresa con y sin riesgo).
  2. Refresca resultados trimestrales y fundamentales de las empresas que tocan, y hace la foto de opciones del día.
  3. Cada IA predice, para cada valor y para 1, 5 y 21 sesiones:
       - la probabilidad de que suba,
       - la probabilidad de que bata al S&P 500,
       - un rango (percentiles 5, 50 y 95 de la rentabilidad).
     Si a una IA le faltan datos de un valor, se abstiene (no inventa).
  4. Guarda las predicciones de hoy en data/predicciones/AAAA-MM-DD.json.gz ANTES de la siguiente apertura.
     El historial de git demuestra que se hicieron antes de conocer el resultado.
  5. Puntúa las predicciones de días anteriores cuyo plazo ya ha vencido y actualiza la clasificación.

Las IAs:
  - El Escéptico: el grupo de control. Predice "lo normal": la frecuencia histórica de cada valor en el último año.
  - El Cuántico (rápido, medio, lento): impulso y vuelta a la media. Regresión logística sobre rentabilidades pasadas
    y volatilidad, reentrenada cada día solo con resultados ya conocidos.
  - El Macro: el régimen económico (miedo, curva de tipos, dólar, petróleo, crédito) decide qué sectores lo harán
    mejor. Aprende cada día qué sector gana con cada régimen, y cada valor hereda la previsión de su sector y su beta.
  - El Fundamental: la deriva tras resultados (las empresas que sorprenden tienden a seguir moviéndose en esa
    dirección durante semanas), con el historial real de sorpresas. En directo añade un pequeño ajuste por calidad
    y precio (rentabilidad sobre fondos propios, PER, deuda) que se entrenará cuando haya meses de fotos guardadas.
  - El Lector: cada noche la IA lee las noticias reales del día y puntúa cada una (a qué valores, sectores o al
    mercado afecta, si es buena o mala, cuánto sorprende y cuánto dura). El robot convierte esas notas en
    probabilidades: el efecto se va apagando con los días y su fuerza la aprende de sus propios aciertos.
    Solo en directo: no hay un archivo de noticias puntuadas del pasado.
  - La Multitud: lo que dice el dinero que apuesta. Volatilidad implícita de las opciones (para el rango), sesgo de
    las puts frente a las calls, interés abierto y el consenso de los analistas. Solo en directo: no existe un
    archivo gratuito de opciones pasadas, así que su historial empieza hoy.

Cómo se puntúa (cada IA se compara con El Escéptico sobre exactamente los mismos valores y días en que opina):
  - Brier: (probabilidad - resultado)^2. Más bajo es mejor. Castiga equivocarse con mucha seguridad.
  - Habilidad: 1 - Brier de la IA / Brier del Escéptico. Positiva = predice mejor que "lo normal".
  - Acierto de dirección, cobertura del rango del 90 % y calibración (cuando dice 70 %, ¿pasa el 70 %?).
  - IC (coeficiente de información): ¿ordena bien los valores? 0 = azar; 0,02-0,05 ya es útil en bolsa.
    Con su t: por encima de 2, probablemente no es suerte.

Uso: python robot/oraculo.py                 (diario: predice hoy y puntúa lo vencido)
     python robot/oraculo.py --reconstruir   (además rehace las últimas ~500 sesiones como si se hubiera predicho cada día)
     python robot/oraculo.py --prueba        (sin internet, con datos inventados, solo para probar)
"""
import csv
import datetime as dt
import gzip
import json
import math
import os
import sys
from zoneinfo import ZoneInfo

import numpy as np

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIR = os.path.join(BASE, "data", "oraculo")
DIR_PRED = os.path.join(BASE, "data", "predicciones")
MAD, NY = ZoneInfo("Europe/Madrid"), ZoneInfo("America/New_York")
HORIZONTES = [1, 5, 21]
VENTANA_HIST = 252          # El Escéptico mira un año
ENTRENO = 126               # El Cuántico aprende de los últimos ~6 meses de resultados conocidos
ENTRENO_LARGO = 252         # El Macro y El Fundamental, de un año (los regímenes y los resultados son más lentos)
RECONSTRUIR_DIAS = 500      # la reconstrucción rehace las últimas ~500 sesiones
L2 = 2.0
INDICE, VIX = "^GSPC", "^VIX"
MACRO = {"tipos10": "^TNX", "tipos3m": "^IRX", "dolar": "DX-Y.NYB", "petroleo": "CL=F", "oro": "GC=F", "hyg": "HYG", "lqd": "LQD"}

IAS = {
    "esceptico":       {"nombre": "El Escéptico",         "familia": "esceptico",   "texto": "Lo normal: frecuencia histórica de cada valor"},
    "cuantico_rapido": {"nombre": "El Cuántico · rápido", "familia": "cuantico",    "texto": "Impulso de 1 semana a 3 meses",
                        "señales": [("r", 0, 5), ("r", 0, 21), ("r", 5, 63), ("v", 21)]},
    "cuantico_medio":  {"nombre": "El Cuántico · medio",  "familia": "cuantico",    "texto": "Impulso de 1 a 6 meses",
                        "señales": [("r", 0, 21), ("r", 5, 63), ("r", 21, 126), ("v", 63)]},
    "cuantico_lento":  {"nombre": "El Cuántico · lento",  "familia": "cuantico",    "texto": "Impulso de 6 a 12 meses y distancia al máximo anual",
                        "señales": [("r", 21, 126), ("r", 21, 252), ("v", 63), ("m", 252)]},
    "macro":           {"nombre": "El Macro",             "familia": "macro",       "texto": "Régimen económico → sectores ganadores"},
    "fundamental":     {"nombre": "El Fundamental",       "familia": "fundamental", "texto": "Deriva tras sorpresas en resultados, calidad y precio"},
    "multitud":        {"nombre": "La Multitud",          "familia": "multitud",    "texto": "Opciones y analistas: lo que dice el dinero que apuesta"},
    "lector":          {"nombre": "El Lector",            "familia": "lector",      "texto": "Noticias del día leídas y puntuadas por la IA de la noche"},
    "archivero":       {"nombre": "El Archivero",         "familia": "archivero",   "texto": "Compara los informes oficiales con los del año anterior: si cambian mucho, algo pasa"},
    "detective":       {"nombre": "El Detective",         "familia": "detective",   "texto": "Movimientos fuertes: con noticia suelen seguir, sin noticia suelen darse la vuelta"},
    "cerebro":         {"nombre": "El Cerebro",           "familia": "cerebro",     "texto": "Escucha a todos y da más voz a quien mejor acierta en cada situación"},
}
APUNTES = {   # lo que mira cada IA, en una frase, para el panel
    "esceptico": "La frecuencia con la que cada valor ha subido o batido al S&P en el último año. Es el grupo de control.",
    "cuantico_rapido": "Rachas de la última semana, el último mes y los últimos 3 meses, y lo nervioso que está cada valor.",
    "cuantico_medio": "Rachas de 1 a 6 meses y la volatilidad de los últimos 3 meses.",
    "cuantico_lento": "Rachas de 6 a 12 meses y lo lejos que está cada valor de su máximo del año.",
    "macro": "Miedo (VIX), curva de tipos, cambio de tipos, dólar, petróleo y crédito: qué sectores ganan con el tiempo económico de hoy.",
    "fundamental": "Las sorpresas en los resultados trimestrales y su racha, además de calidad y precio (rentabilidad, PER y deuda).",
    "multitud": "Volatilidad implícita de las opciones, si las puts están más caras que las calls, el put/call y el consenso de los analistas.",
    "lector": "Las noticias del día puntuadas por la IA: a quién afectan, si son buenas o malas, cuánto sorprenden y cuánto duran.",
    "archivero": "Los informes anuales y trimestrales que las empresas presentan a la SEC: cuánto ha cambiado su texto frente al del año anterior.",
    "detective": "Los valores que se han movido mucho más que el mercado en 1 o 3 días, y si había una noticia o resultados detrás. Solo opina sobre esos.",
    "cerebro": "Las predicciones de todas las demás, pesadas por lo bien que acierta cada una según el plazo y el régimen del mercado.",
}
GRIFO_INICIAL = 0.20        # cuánto influye el cerebro en las carteras al empezar (sube solo si demuestra acierto)
DIR_LECTOR = os.path.join(BASE, "data", "oraculo", "lector")
TAU = {"dias": 2.0, "semanas": 7.0, "meses": 25.0}          # cuánto dura el efecto de una noticia (sesiones)
KAPPA_INICIAL = {1: 0.15, 5: 0.15, 21: 0.10}                # fuerza inicial; luego la aprende de sus propios aciertos
REGIMEN = [(16, "calma"), (25, "tension"), (1e9, "crisis")]   # según el VIX del día de la predicción
CAMPOS = ["fecha", "origen", "ia", "h", "sector", "regimen", "n", "brier_s", "brier_b", "log_s", "log_b",
          "dir_s", "dir_b", "dentro", "pinball", "ref_brier_s", "ref_brier_b", "ref_pinball"]
IC_CAMPOS = ["fecha", "origen", "ia", "h", "n", "ic"]
_erf = np.frompyfunc(math.erf, 1, 1)


def fi(x):      # función de distribución normal
    x = np.nan_to_num(np.asarray(x, float), nan=0.0, posinf=8, neginf=-8)
    return 0.5 * (1 + _erf(x / math.sqrt(2)).astype(float))


def sigm(x):
    return 1 / (1 + np.exp(-np.clip(x, -30, 30)))


def logit(p):
    p = np.clip(p, 1e-4, 1 - 1e-4)
    return np.log(p / (1 - p))


# ---------------------------------------------------------------- utilidades
def cargar(p, d=None):
    try:
        if p.endswith(".gz"):
            with gzip.open(p, "rt", encoding="utf-8") as f:
                return json.load(f)
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return d


def guardar(p, d, gz=False):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    if gz:
        with gzip.open(p, "wt", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False, separators=(",", ":"))
        return
    with open(p, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, indent=1)
        f.write("\n")


def catalogo():
    out = {}
    with open(os.path.join(BASE, "agentes", "catalogo.txt"), encoding="utf-8") as f:
        for l in f:
            if not l.startswith("#") and l.count("|") == 3:
                t, _, s, _ = l.strip().split("|")
                out[t] = s
    return out


def regimen(v):
    if not np.isfinite(v):
        return "sin_dato"
    return next(n for lim, n in REGIMEN if v < lim)


def zrod(x, w=252):
    """Puntuación z de una serie respecto a su último año (solo pasado)."""
    z = np.full(len(x), np.nan)
    for i in range(w, len(x)):
        v = x[i - w:i + 1]
        if not np.isfinite(x[i]) or np.isfinite(v).sum() < w // 2:
            continue
        s = np.nanstd(v)
        if s > 0:
            z[i] = (x[i] - np.nanmean(v)) / s
    return np.clip(z, -4, 4)


# ---------------------------------------------------------------- datos
def precios(tickers, prueba=False):
    """Cierres diarios (días × valores), S&P 500, VIX, series macro y fechas. Mismos días de bolsa para todos."""
    if prueba:
        rng = np.random.default_rng(11)
        D, N = 1260, len(tickers)
        mercado = rng.normal(0.0004, 0.011, D)
        beta = rng.uniform(0.6, 1.6, N)
        tendencia = rng.normal(0, 0.0006, N)
        r = mercado[:, None] * beta + tendencia + rng.normal(0, 0.016, (D, N))
        for i in range(21, D):
            r[i] += 0.04 * r[i - 21:i - 1].mean(axis=0)
        P = 50 * np.exp(np.cumsum(r, axis=0))
        sp = 4000 * np.exp(np.cumsum(mercado))
        vix = 18 + 6 * np.sin(np.arange(D) / 40) + rng.normal(0, 1, D)
        macro = {k: 100 * np.exp(np.cumsum(rng.normal(0, 0.01, D))) for k in MACRO}
        hoy = dt.date.today()
        fechas = [(hoy - dt.timedelta(days=int((D - 1 - i) * 1.45))).isoformat() for i in range(D)]
        return list(tickers), P, sp, vix, macro, fechas
    import yfinance as yf
    todos = sorted(set(tickers) | {INDICE, VIX} | set(MACRO.values()))
    h = yf.download(todos, period="5y", interval="1d", auto_adjust=True, progress=False, threads=True)["Close"]
    h = h[h.index.dayofweek < 5]
    h = h[h[INDICE].notna()]                     # solo días con bolsa en Nueva York
    h = h.ffill(limit=3)
    sp, vix = h[INDICE].to_numpy(float), h[VIX].to_numpy(float)
    macro = {k: (h[v].to_numpy(float) if v in h.columns else np.full(len(h), np.nan)) for k, v in MACRO.items()}
    cols = [t for t in tickers if t in h.columns and h[t].notna().sum() > 300]
    fechas = [d.strftime("%Y-%m-%d") for d in h.index]
    return cols, h[cols].to_numpy(float), sp, vix, macro, fechas


def eventos_prueba(tickers, fechas, rng):
    out = {}
    for t in tickers:
        ev, d0 = [], dt.date.fromisoformat(fechas[0]) + dt.timedelta(days=int(rng.integers(0, 90)))
        while d0 < dt.date.fromisoformat(fechas[-1]):
            est = float(rng.uniform(0.5, 3)); real = est * (1 + rng.normal(0.04, 0.1))
            ev.append([f"{d0.isoformat()}T16:00:00-05:00", round(est, 2), round(real, 2), round((real / est - 1) * 100, 2)])
            d0 += dt.timedelta(days=91)
        out[t] = {"act": fechas[-1], "ev": ev, "info": {"forwardPE": float(rng.uniform(8, 40)), "returnOnEquity": float(rng.uniform(-0.1, 0.5)),
                                                        "debtToEquity": float(rng.uniform(0, 200)), "targetMeanPrice": float(rng.uniform(40, 80)),
                                                        "currentPrice": 55.0, "recommendationMean": float(rng.uniform(1.5, 3.5))}}
    return out


def preparar(tickers, P, sp, vix, macro, sectores, fechas, empresas, archivo=None):
    """Todo lo que necesitan las IAs: rentabilidades futuras (para entrenar y puntuar) y señales (para predecir)."""
    D, N = P.shape
    C = {"tickers": tickers, "P": P, "sp": sp, "vix": vix, "fechas": fechas, "D": D, "N": N}
    F, FS = {}, {}
    for h in HORIZONTES:
        f = np.full((D, N), np.nan); f[:-h] = P[h:] / P[:-h] - 1
        fs = np.full(D, np.nan); fs[:-h] = sp[h:] / sp[:-h] - 1
        F[h], FS[h] = f, fs
    C["F"], C["FS"] = F, FS
    with np.errstate(invalid="ignore", divide="ignore"):
        R = np.full((D, N), np.nan); R[1:] = P[1:] / P[:-1] - 1
        rsp = np.full(D, np.nan); rsp[1:] = sp[1:] / sp[:-1] - 1
    C["R"], C["rsp"] = R, rsp

    # Cuántico: impulso, volatilidad y distancia al máximo
    senal = {}

    def r(a, b):
        x = np.full((D, N), np.nan)
        x[b:] = P[b - a:D - a] / P[:D - b] - 1 if a else P[b:] / P[:-b] - 1
        return x

    def vol(w):
        x = np.full((D, N), np.nan)
        c = np.nancumsum(np.nan_to_num(R), axis=0); c2 = np.nancumsum(np.nan_to_num(R) ** 2, axis=0)
        s, s2 = c[w:] - c[:-w], c2[w:] - c2[:-w]
        x[w:] = np.sqrt(np.maximum(0, s2 / w - (s / w) ** 2)) * np.sqrt(252)
        x[np.isnan(P)] = np.nan
        return x

    def maximo(w):
        x = np.full((D, N), np.nan)
        for i in range(w, D):
            x[i] = P[i] / np.nanmax(P[i - w:i + 1], axis=0) - 1
        return x

    with np.errstate(invalid="ignore", divide="ignore"):
        for cfg in IAS.values():
            for s in cfg.get("señales", []):
                if s not in senal:
                    senal[s] = r(s[1], s[2]) if s[0] == "r" else vol(s[1]) if s[0] == "v" else maximo(s[1])
    C["senal"] = senal
    sp21 = np.full(D, np.nan); sp21[21:] = sp[21:] / sp[:-21] - 1
    C["merc"] = np.column_stack([sp21, zrod(vix)])

    # Macro: 6 señales del régimen, cada una comparada con su último año
    m = macro
    with np.errstate(invalid="ignore", divide="ignore"):
        d21 = lambda x: np.concatenate([np.full(21, np.nan), x[21:] / x[:-21] - 1])
        curva = m["tipos10"] - m["tipos3m"]
        dtipos = np.concatenate([np.full(21, np.nan), m["tipos10"][21:] - m["tipos10"][:-21]])
        credito = d21(m["hyg"] / m["lqd"])
        C["MF"] = np.column_stack([zrod(vix), zrod(curva), zrod(dtipos), zrod(d21(m["dolar"])), zrod(d21(m["petroleo"])), zrod(credito)])
    C["MF_nombres"] = ["miedo (VIX)", "curva de tipos", "cambio de tipos", "dólar", "petróleo", "crédito"]
    secs = sorted(set(sectores)); C["secs"] = secs
    C["sec_idx"] = np.array([secs.index(s) for s in sectores])
    Ysec = {}
    for h in HORIZONTES:
        ex = np.clip(F[h] - FS[h][:, None], -0.5, 0.5)
        Y = np.full((D, len(secs)), np.nan)
        for k in range(len(secs)):
            sel = C["sec_idx"] == k
            if sel.sum() >= 3:
                with np.errstate(invalid="ignore"):
                    Y[:, k] = np.nanmean(ex[:, sel], axis=1)
        Ysec[h] = Y
    C["Ysec"] = Ysec

    # Fundamental: señales de la deriva tras resultados (solo con lo publicado antes de las 17:00 de Nueva York de cada día)
    FE = np.full((D, N, 3), np.nan)
    cierre = np.array([dt.datetime.fromisoformat(f + "T17:00:00").replace(tzinfo=NY).timestamp() for f in fechas])
    for j, t in enumerate(tickers):
        ev = [e for e in ((empresas.get(t) or {}).get("ev") or []) if e[3] is not None and e[2] is not None]
        ks, sur = [], []
        for ts, _, _, s in sorted(ev):
            try:
                k0 = int(np.searchsorted(cierre, dt.datetime.fromisoformat(ts).timestamp()))   # primer cierre en que ya se sabía
            except Exception:
                continue
            if k0 < D:
                ks.append(k0); sur.append(float(np.clip(s, -50, 50)))
        for n, (k0, s) in enumerate(zip(ks, sur)):
            fin = min(D, ks[n + 1] if n + 1 < len(ks) else D, k0 + 121)
            if fin <= k0:
                continue
            a = np.arange(fin - k0)
            racha = np.sign(sur[max(0, n - 3):n + 1]).sum() / 4
            FE[k0:fin, j, 0] = s / 20 * np.exp(-a / 20)
            FE[k0:fin, j, 1] = racha * np.exp(-a / 60)
            FE[k0:fin, j, 2] = np.where(a <= 2, s / 20, 0)
    C["FE"] = FE

    # Detective: movimiento anormal (lo que se ha separado del mercado según su beta) y si había noticia (resultados)
    with np.errstate(invalid="ignore", divide="ignore"):
        Rz, rz = np.nan_to_num(R), np.nan_to_num(rsp)
        cxy, cx, cy, cy2 = (np.cumsum(Rz * rz[:, None], 0), np.cumsum(Rz, 0), np.cumsum(rz), np.cumsum(rz ** 2))
        W = 252
        BETA = np.full((D, N), np.nan)
        exy = (cxy[W:] - cxy[:-W]) / W; ex = (cx[W:] - cx[:-W]) / W; ey = (cy[W:] - cy[:-W]) / W; ey2 = (cy2[W:] - cy2[:-W]) / W
        BETA[W:] = np.clip((exy - ex * ey[:, None]) / (ey2 - ey ** 2)[:, None], 0, 3)
        resid = R - BETA * rsp[:, None]
        rr = np.nan_to_num(resid); c1, c2 = np.cumsum(rr, 0), np.cumsum(rr ** 2, 0)
        SIG = np.full((D, N), np.nan); w = 63
        SIG[w:] = np.sqrt(np.maximum(1e-8, (c2[w:] - c2[:-w]) / w - ((c1[w:] - c1[:-w]) / w) ** 2))
        z1 = resid / SIG
        r3 = np.full((D, N), np.nan); r3[3:] = P[3:] / P[:-3] - 1
        s3 = np.full(D, np.nan); s3[3:] = sp[3:] / sp[:-3] - 1
        z3 = (r3 - BETA * s3[:, None]) / (SIG * math.sqrt(3))
    ev = np.zeros((D, N), bool)                      # resultados publicados en las últimas 3 sesiones
    for j, t in enumerate(tickers):
        for e in ((empresas.get(t) or {}).get("ev") or []):
            if e[2] is None:
                continue
            try:
                k0 = int(np.searchsorted(cierre, dt.datetime.fromisoformat(e[0]).timestamp()))
            except Exception:
                continue
            ev[k0:min(D, k0 + 3), j] = True
    C["DZ"] = np.stack([np.clip(z1, -6, 6), np.clip(z3, -6, 6)], -1); C["DEV"] = ev; C["BETA"] = BETA

    # Archivero: cuánto ha cambiado el último informe a la SEC (más cambio = señal), apagándose en unos 3 meses
    AF = np.full((D, N, 3), np.nan)
    todos = [x for v in (archivo or {}).values() for x in (v.get("informes") or []) if x[2] is not None and x[3] is not None]
    if todos:
        est = {}
        for forma in ("10-K", "10-Q"):
            c = np.array([x[2] for x in todos if x[1] == forma]); j_ = np.array([x[3] for x in todos if x[1] == forma])
            if len(c) > 20:
                est[forma] = (c.mean(), c.std() or 1, j_.mean(), j_.std() or 1)
        for j, t in enumerate(tickers):
            inf = sorted((archivo.get(t) or {}).get("informes") or [])
            ks = []
            for x in inf:
                if x[1] not in est:
                    continue
                try:
                    k0 = int(np.searchsorted(cierre, dt.datetime.fromisoformat(x[0].replace("Z", "+00:00")).timestamp()))
                except Exception:
                    continue
                mc, sc, mj, sj = est[x[1]]
                ks.append((k0, -(x[2] - mc) / sc, -(x[3] - mj) / sj, 1.0 if x[1] == "10-K" else 0.0))
            for n, (k0, cc, cj, anual) in enumerate(ks):
                fin = min(D, ks[n + 1][0] if n + 1 < len(ks) else D, k0 + 131)
                if fin <= k0 or k0 >= D:
                    continue
                dec = np.exp(-np.arange(fin - k0) / 60)
                AF[k0:fin, j, 0] = np.clip(cc, -4, 4) * dec; AF[k0:fin, j, 1] = np.clip(cj, -4, 4) * dec; AF[k0:fin, j, 2] = anual * np.clip(cc, -4, 4) * dec
    C["AF"] = AF
    return C


def zscore(X):
    """Estandariza cada señal entre los valores del mismo día (para comparar valores entre sí)."""
    with np.errstate(invalid="ignore", divide="ignore"):
        m, s = np.nanmean(X, axis=-2, keepdims=True), np.nanstd(X, axis=-2, keepdims=True)
        return np.clip((X - m) / np.where(s > 0, s, 1), -3, 3)


def zx(x):
    """z entre valores de un vector, con huecos a 0."""
    x = np.asarray(x, float)
    if np.isfinite(x).sum() < 5:
        return np.zeros_like(x)
    s = np.nanstd(x)
    return np.nan_to_num(np.clip((x - np.nanmean(x)) / s, -3, 3)) if s > 0 else np.zeros_like(x)


# ---------------------------------------------------------------- modelos
def logistica(X, y, l2=L2, it=8, n_merc=0):
    """Regresión logística con regularización (Newton). X ya lleva la columna de 1.
    Las últimas n_merc columnas (señales de mercado, una por día) se regularizan mucho más: hay pocos días distintos."""
    w = np.zeros(X.shape[1]); reg = np.full(X.shape[1], float(l2)); reg[0] = 0
    if n_merc:
        reg[-n_merc:] = len(y) * 0.02
    for _ in range(it):
        p = sigm(X @ w)
        g = X.T @ (p - y) + reg * w
        H = (X * (p * (1 - p))[:, None]).T @ X + np.diag(reg + 1e-6)
        w -= np.linalg.solve(H, g)
    return w


def ridge(X, y, l2=L2 * 50, reg=None):
    if reg is None:
        reg = np.full(X.shape[1], float(l2)); reg[0] = 0
    return np.linalg.solve(X.T @ X + np.diag(reg), X.T @ y)


def esceptico(i, h, C):
    """Frecuencia histórica del último año (solo resultados ya conocidos el día i)."""
    F, FS = C["F"], C["FS"]
    a, b = i - h - VENTANA_HIST + 1, i - h + 1
    if a < 0:
        return None
    f, fs = F[h][a:b], FS[h][a:b, None]
    ok = np.isfinite(f)
    n = ok.sum(axis=0)
    with np.errstate(invalid="ignore", divide="ignore"):
        ps = np.where(n > 100, ((f > 0) & ok).sum(axis=0) / n, np.nan)
        pb = np.where(n > 100, ((f > fs) & ok).sum(axis=0) / n, np.nan)
        q = np.nanquantile(f, [0.05, 0.5, 0.95], axis=0)
        media, sd, sdb = np.nanmean(f, axis=0), np.nanstd(f, axis=0), np.nanstd(f - fs, axis=0)
    q[:, n <= 100] = np.nan
    return {"p_sube": np.clip(ps, 0.02, 0.98), "p_bate": np.clip(pb, 0.02, 0.98), "q": q, "media": media, "sd": sd, "sdb": sdb}


def cuantico(ia, i, h, C, base):
    """Regresión sobre impulso, vuelta a la media y volatilidad. Aprende de los días [i-h-ENTRENO+1, i-h]."""
    F, FS, senal, merc = C["F"], C["FS"], C["senal"], C["merc"]
    s = IAS[ia]["señales"]
    a, b = i - h - ENTRENO + 1, i - h + 1
    if a < 0 or base is None:
        return None
    X = zscore(np.stack([senal[k][a:i + 1] for k in s], axis=-1))
    Xt, Xh = X[:b - a], X[-1]
    yt = F[h][a:b]; yb = yt - FS[h][a:b, None]
    M = np.repeat(np.nan_to_num(merc[a:b])[:, None, :], X.shape[1], axis=1)
    ok = np.isfinite(Xt).all(-1) & np.isfinite(yt)
    if ok.sum() < 2000:
        return None
    uno = np.ones((ok.sum(), 1))
    Xc = np.hstack([uno, Xt[ok]]); Xm = np.hstack([Xc, M[ok]])
    wb = logistica(Xc, (yb[ok] > 0).astype(float))
    ws = logistica(Xm, (yt[ok] > 0).astype(float), n_merc=M.shape[-1])
    wr = ridge(Xc, np.clip(yt[ok], -0.5, 0.5))
    vh = np.isfinite(Xh).all(-1)
    Xh1 = np.hstack([np.ones((len(Xh), 1)), np.nan_to_num(Xh)])
    Mh = np.repeat(np.nan_to_num(merc[i])[None, :], len(Xh), axis=0)
    pb = sigm(Xh1 @ wb); ps = sigm(np.hstack([Xh1, Mh]) @ ws)
    mu = Xh1 @ wr
    q = base["q"] + (mu - np.nan_to_num(base["media"]))[None, :]
    pb[~vh] = np.nan; ps[~vh] = np.nan; q[:, ~vh] = np.nan
    return {"p_sube": np.clip(ps, 0.02, 0.98), "p_bate": np.clip(pb, 0.02, 0.98), "q": q}


def macro(i, h, C, base):
    """Qué sectores ganan en cada régimen (aprendido del último año) + la beta de cada valor ante el mercado."""
    MF, Y, FS, R, rsp = C["MF"], C["Ysec"][h], C["FS"][h], C["R"], C["rsp"]
    a, b = i - h - ENTRENO_LARGO + 1, i - h + 1
    if a < 0 or base is None or not np.isfinite(MF[i]).all():
        return None
    S, K = len(C["secs"]), MF.shape[1]
    dias = [k for k in range(a, b) if np.isfinite(MF[k]).all() and np.isfinite(FS[k])]
    if len(dias) < 120:
        return None
    filas, ys = [], []
    for k in dias:
        for s in range(S):
            if np.isfinite(Y[k, s]):
                x = np.zeros(S + S * K); x[s] = 1; x[S + s * K:S + (s + 1) * K] = MF[k]
                filas.append(x); ys.append(Y[k, s])
    X, y = np.array(filas), np.array(ys)
    w = ridge(X, y, reg=np.r_[np.full(S, 2.0), np.full(S * K, 60.0)])
    Xm = np.column_stack([np.ones(len(dias)), MF[dias]])
    wm = ridge(Xm, FS[dias], reg=np.r_[0.0, np.full(K, 400.0)])   # adivinar el mercado es muy difícil: mucha prudencia
    sec_hat = np.array([w[s] + MF[i] @ w[S + s * K:S + (s + 1) * K] for s in range(S)])
    mkt_hat = float(np.r_[1, MF[i]] @ wm)
    v = R[i - 251:i + 1]; vs = rsp[i - 251:i + 1, None]
    with np.errstate(invalid="ignore", divide="ignore"):
        beta = np.nanmean((v - np.nanmean(v, 0)) * (vs - np.nanmean(vs)), 0) / np.nanvar(vs)
        mu_b = sec_hat[C["sec_idx"]]
        mu = np.clip(beta, 0, 3) * mkt_hat + mu_b
        pb = fi(mu_b / base["sdb"]); ps = fi(mu / base["sd"])
    q = base["q"] + (mu - np.nan_to_num(base["media"]))[None, :]
    mal = ~np.isfinite(beta) | ~np.isfinite(base["sdb"]) | ~(base["sdb"] > 0) | ~np.isfinite(base["p_bate"])
    pb[mal] = np.nan; ps[mal] = np.nan; q[:, mal] = np.nan
    return {"p_sube": np.clip(ps, 0.02, 0.98), "p_bate": np.clip(pb, 0.02, 0.98), "q": q,
            "explica": {"mercado_pct": round(mkt_hat * 100, 3), "sectores_pct": {C["secs"][s]: round(float(sec_hat[s]) * 100, 3) for s in range(S)},
                        "regimen": {n: round(float(x), 2) for n, x in zip(C["MF_nombres"], MF[i])}}}


def archivero(i, h, C, base):
    """Lazy Prices: aprende del último año qué pasa con las empresas cuyo informe a la SEC cambia mucho."""
    F, FS, AF, merc = C["F"], C["FS"], C["AF"], C["merc"]
    a, b = i - h - ENTRENO_LARGO + 1, i - h + 1
    if a < 0 or base is None:
        return None
    Xt, yt = AF[a:b], F[h][a:b]
    yb = yt - FS[h][a:b, None]
    ok = np.isfinite(Xt).all(-1) & np.isfinite(yt)
    if ok.sum() < 3000:
        return None
    M = np.repeat(np.nan_to_num(merc[a:b])[:, None, :], Xt.shape[1], axis=1)
    Xc = np.hstack([np.ones((ok.sum(), 1)), Xt[ok]]); Xm = np.hstack([Xc, M[ok]])
    wb = logistica(Xc, (yb[ok] > 0).astype(float), l2=20)
    ws = logistica(Xm, (yt[ok] > 0).astype(float), l2=20, n_merc=M.shape[-1])
    wr = ridge(Xc, np.clip(yt[ok], -0.5, 0.5))
    Xh = AF[i]; vh = np.isfinite(Xh).all(-1)
    Xh1 = np.hstack([np.ones((len(Xh), 1)), np.nan_to_num(Xh)])
    Mh = np.repeat(np.nan_to_num(merc[i])[None, :], len(Xh), axis=0)
    pb, ps, mu = sigm(Xh1 @ wb), sigm(np.hstack([Xh1, Mh]) @ ws), Xh1 @ wr
    q = base["q"] + (mu - np.nan_to_num(base["media"]))[None, :]
    mal = ~vh | ~np.isfinite(base["p_bate"])
    pb[mal] = np.nan; ps[mal] = np.nan; q[:, mal] = np.nan
    return {"p_sube": np.clip(ps, 0.02, 0.98), "p_bate": np.clip(pb, 0.02, 0.98), "q": q,
            "explica": {"peso_cambio": round(float(wb[1]), 3), "con_informe": int(vh.sum())}}


def detective(i, h, C, base, senales=None):
    """Movimientos sin explicación suelen darse la vuelta; con noticia, suelen seguir. Aprende del último año cuánto."""
    F, FS, DZ, DEV = C["F"], C["FS"], C["DZ"], C["DEV"]
    a, b = i - h - ENTRENO_LARGO + 1, i - h + 1
    if a < 0 or base is None:
        return None

    def rasgos(Z, nt):
        sin, con = (1 - nt)[..., None] * Z, nt[..., None] * Z
        return np.concatenate([sin, con], -1)                       # z1 y z3, separados por "sin noticia" / "con noticia"

    Zt, nt = DZ[a:b], DEV[a:b].astype(float)
    fuerte = np.nanmax(np.abs(Zt), -1) >= 1.5
    yt = F[h][a:b]; yb = yt - FS[h][a:b, None]
    ok = fuerte & np.isfinite(Zt).all(-1) & np.isfinite(yt)
    if ok.sum() < 3000:
        return None
    X = rasgos(Zt, nt)[ok]
    M = np.repeat(np.nan_to_num(C["merc"][a:b])[:, None, :], Zt.shape[1], axis=1)[ok]
    Xc = np.hstack([np.ones((len(X), 1)), X]); Xm = np.hstack([Xc, M])
    wb = logistica(Xc, (yb[ok] > 0).astype(float), l2=20)
    ws = logistica(Xm, (yt[ok] > 0).astype(float), l2=20, n_merc=M.shape[-1])
    wr = ridge(Xc, np.clip(yt[ok], -0.5, 0.5))
    Zh, nh = DZ[i], DEV[i].copy()
    if senales:                                                     # en directo, también cuentan las noticias del Lector
        pos = {t: j for j, t in enumerate(C["tickers"])}
        for s in senales:
            if 0 <= i - s["k"] <= 2:
                for t in s["tickers"]:
                    if t in pos:
                        nh[pos[t]] = True
    vh = (np.nanmax(np.abs(Zh), -1) >= 1.5) & np.isfinite(Zh).all(-1)
    Xh = np.hstack([np.ones((len(Zh), 1)), np.nan_to_num(rasgos(Zh, nh.astype(float)))])
    Mh = np.repeat(np.nan_to_num(C["merc"][i])[None, :], len(Zh), axis=0)
    pb, ps, mu = sigm(Xh @ wb), sigm(np.hstack([Xh, Mh]) @ ws), Xh @ wr
    q = base["q"] + (mu - np.nan_to_num(base["media"]))[None, :]
    mal = ~vh | ~np.isfinite(base["p_bate"])
    pb[mal] = np.nan; ps[mal] = np.nan; q[:, mal] = np.nan
    return {"p_sube": np.clip(ps, 0.02, 0.98), "p_bate": np.clip(pb, 0.02, 0.98), "q": q,
            "explica": {"sin_noticia_1d": round(float(wb[1]), 3), "con_noticia_1d": round(float(wb[3]), 3), "vigilados": int(vh.sum())}}


def fundamental(i, h, C, base, empresas=None):
    """Deriva tras resultados: aprende del último año cuánto siguen moviéndose las empresas tras sorprender."""
    F, FS, FE, merc = C["F"], C["FS"], C["FE"], C["merc"]
    a, b = i - h - ENTRENO_LARGO + 1, i - h + 1
    if a < 0 or base is None:
        return None
    Xt, yt = FE[a:b], F[h][a:b]
    yb = yt - FS[h][a:b, None]
    ok = np.isfinite(Xt).all(-1) & np.isfinite(yt)
    if ok.sum() < 3000:
        return None
    M = np.repeat(np.nan_to_num(merc[a:b])[:, None, :], Xt.shape[1], axis=1)
    Xc = np.hstack([np.ones((ok.sum(), 1)), Xt[ok]]); Xm = np.hstack([Xc, M[ok]])
    wb = logistica(Xc, (yb[ok] > 0).astype(float), l2=20)
    ws = logistica(Xm, (yt[ok] > 0).astype(float), l2=20, n_merc=M.shape[-1])
    wr = ridge(Xc, np.clip(yt[ok], -0.5, 0.5))
    Xh = FE[i]; vh = np.isfinite(Xh).all(-1)
    Xh1 = np.hstack([np.ones((len(Xh), 1)), np.nan_to_num(Xh)])
    Mh = np.repeat(np.nan_to_num(merc[i])[None, :], len(Xh), axis=0)
    lb, ls = Xh1 @ wb, np.hstack([Xh1, Mh]) @ ws
    if empresas:                       # en directo: pequeño ajuste por calidad y precio (aún sin entrenar)
        inf = [((empresas.get(t) or {}).get("info") or {}) for t in C["tickers"]]
        g = lambda k: np.array([x.get(k) if x.get(k) is not None else np.nan for x in inf], float)
        pe, roe, deuda = g("forwardPE"), g("returnOnEquity"), g("debtToEquity")
        with np.errstate(invalid="ignore", divide="ignore"):
            ey = np.where(pe > 0, 1 / pe, np.nan)
            cal = np.clip(0.5 * zx(ey) + 0.5 * zx(np.clip(roe, -1, 2)) - 0.3 * zx(np.log1p(np.clip(deuda, 0, 1000))), -2, 2)
        lb, ls = lb + 0.08 * cal, ls + 0.04 * cal
    pb, ps, mu = sigm(lb), sigm(ls), Xh1 @ wr
    q = base["q"] + (mu - np.nan_to_num(base["media"]))[None, :]
    mal = ~vh | ~np.isfinite(base["p_bate"])
    pb[mal] = np.nan; ps[mal] = np.nan; q[:, mal] = np.nan
    return {"p_sube": np.clip(ps, 0.02, 0.98), "p_bate": np.clip(pb, 0.02, 0.98), "q": q}


def multitud(i, h, C, base, foto, empresas):
    """Lo que dicen las opciones y los analistas. Solo en directo (no hay archivo gratuito de opciones pasadas)."""
    if base is None or not foto:
        return None
    tk = C["tickers"]
    op = [foto.get(t) or {} for t in tk]
    inf = [((empresas or {}).get(t) or {}).get("info") or {} for t in tk]
    iv = np.array([o.get("iv") or np.nan for o in op], float)
    sesgo = np.array([o.get("sesgo") if o.get("sesgo") is not None else np.nan for o in op], float)
    pc = np.array([math.log(o["pc_oi"]) if o.get("pc_oi") else np.nan for o in op], float)
    up = np.array([(x["targetMeanPrice"] / x["currentPrice"] - 1) if x.get("targetMeanPrice") and x.get("currentPrice") else np.nan for x in inf], float)
    rec = np.array([x.get("recommendationMean") or np.nan for x in inf], float)
    # Pesos iniciales sacados de estudios publicados (puts caras frente a calls → peor; consenso alcista → algo mejor).
    # Se reentrenarán con su propio historial cuando haya meses de fotos guardadas.
    score = np.clip(-0.4 * zx(sesgo) - 0.2 * zx(pc) + 0.3 * zx(np.clip(up, -0.8, 2)) - 0.2 * zx(rec), -3, 3)
    sdh = iv * math.sqrt(h / 252)
    mu = np.nan_to_num(base["media"]) + 0.05 * score * np.nan_to_num(sdh)
    pb = sigm(logit(base["p_bate"]) + 0.12 * score)
    with np.errstate(invalid="ignore", divide="ignore"):
        ps = fi(mu / sdh)
    q = np.vstack([mu - 1.645 * sdh, mu, mu + 1.645 * sdh])
    mal = ~np.isfinite(iv) | ~np.isfinite(base["p_bate"])
    pb[mal] = np.nan; ps[mal] = np.nan; q[:, mal] = np.nan
    return {"p_sube": np.clip(ps, 0.02, 0.98), "p_bate": np.clip(pb, 0.02, 0.98), "q": q}


def leer_lector(fechas, prueba=False, tickers=None):
    """Señales del Lector: data/oraculo/lector/AAAA-MM-DD.json, cada una con la sesión en que se conoció."""
    out = []
    if prueba:
        rng = np.random.default_rng(5)
        for k in range(len(fechas) - 6, len(fechas)):
            for _ in range(15):
                out.append({"k": k, "tickers": list(rng.choice(tickers, 2)), "sectores": [], "mercado": bool(rng.random() < 0.2),
                            "direccion": float(rng.uniform(-1, 1)), "sorpresa": float(rng.random()), "importancia": float(rng.random()), "duracion": "dias"})
        return out
    if not os.path.isdir(DIR_LECTOR):
        return out
    for nombre in sorted(os.listdir(DIR_LECTOR)):
        if not nombre.endswith(".json"):
            continue
        d = cargar(os.path.join(DIR_LECTOR, nombre)) or {}
        f = d.get("fecha") or nombre[:10]
        k = int(np.searchsorted(fechas, f, side="right")) - 1          # la sesión de ese día (o la anterior si era festivo)
        if k < 0:
            continue
        for s in d.get("senales") or []:
            try:
                out.append({"k": k, "tickers": [str(t) for t in s.get("tickers") or []], "sectores": [str(x) for x in s.get("sectores") or []],
                            "mercado": bool(s.get("mercado")), "direccion": float(np.clip(s.get("direccion", 0), -1, 1)),
                            "sorpresa": float(np.clip(s.get("sorpresa", 0.5), 0, 1)), "importancia": float(np.clip(s.get("importancia", 0.5), 0, 1)),
                            "duracion": s.get("duracion") if s.get("duracion") in TAU else "dias"})
            except Exception:
                continue
    return out


def puntos_lector(i, C, senales):
    """Puntos de noticias de cada valor el día i (para batir al S&P y para subir), con el efecto apagándose."""
    N, tk = C["N"], C["tickers"]
    pos = {t: j for j, t in enumerate(tk)}
    secs = np.array(C["secs"])[C["sec_idx"]]
    v = C["R"][max(0, i - 251):i + 1]; vs = C["rsp"][max(0, i - 251):i + 1, None]
    with np.errstate(invalid="ignore", divide="ignore"):
        beta = np.nan_to_num(np.nanmean((v - np.nanmean(v, 0)) * (vs - np.nanmean(vs)), 0) / np.nanvar(vs), nan=1.0)
    pb, pm, toca = np.zeros(N), np.zeros(N), np.zeros(N, bool)
    for s in senales:
        a = i - s["k"]
        if a < 0 or a > 60:
            continue
        imp = s["direccion"] * s["importancia"] * (0.5 + s["sorpresa"]) * math.exp(-a / TAU[s["duracion"]])
        if abs(imp) < 1e-4:
            continue
        for t in s["tickers"]:
            if t in pos:
                pb[pos[t]] += imp; toca[pos[t]] = True
        for x in s["sectores"]:
            sel = secs == x
            pb[sel] += 0.35 * imp; toca |= sel
        if s["mercado"]:
            pm += imp; toca[:] = True
    b = np.clip(pb + 0.2 * (np.clip(beta, 0, 3) - 1) * pm, -3, 3)
    return b, np.clip(b + np.clip(beta, 0, 3) * pm, -3, 3), toca


def aprender_kappa(tickers, F, FS, pos_fecha):
    """La fuerza de las noticias se aprende de los aciertos y fallos del propio Lector (cuando ya hay historial)."""
    kappa, info = dict(KAPPA_INICIAL), {}
    if not os.path.isdir(DIR_PRED):
        return kappa, info
    pares = {h: ([], [], []) for h in HORIZONTES}
    for nombre in sorted(os.listdir(DIR_PRED)):
        d = cargar(os.path.join(DIR_PRED, nombre)) or {}
        ex = (d.get("explica") or {}).get("lector")
        if not ex or d.get("fecha") not in pos_fecha:
            continue
        i = pos_fecha[d["fecha"]]; idx = {t: j for j, t in enumerate(tickers)}; idd = {t: j for j, t in enumerate(d["tickers"])}
        for h in HORIZONTES:
            base = ((d.get("ias") or {}).get("esceptico") or {}).get(str(h))
            if i + h >= len(F[h]) or not base:
                continue
            for t, sc in ((ex.get(str(h)) or {}).get("puntos") or {}).items():
                k, kd = idx.get(t), idd.get(t)
                if k is None or kd is None or base["p_bate"][kd] is None or not np.isfinite(F[h][i, k]):
                    continue
                pares[h][0].append(sc); pares[h][1].append(logit(base["p_bate"][kd])); pares[h][2].append(float(F[h][i, k] > FS[h][i]))
    for h, (x, off, y) in pares.items():
        x, off, y = np.array(x), np.array(off), np.array(y)
        if len(x) < 400:
            info[h] = {"pares": int(len(x)), "kappa": kappa[h], "aprendida": False}
            continue
        k = KAPPA_INICIAL[h]
        for _ in range(20):                              # Newton sobre un solo número, con freno hacia el valor inicial
            p = sigm(off + k * x)
            g = (x * (p - y)).sum() + 50 * (k - KAPPA_INICIAL[h]); H = (x * x * p * (1 - p)).sum() + 50
            k -= g / H
        kappa[h] = float(np.clip(k, -1, 1)); info[h] = {"pares": int(len(x)), "kappa": round(kappa[h], 4), "aprendida": True}
    return kappa, info


def lector(i, h, C, base, senales, kappa):
    if base is None or not senales:
        return None
    b, m, toca = puntos_lector(i, C, senales)
    if not toca.any():
        return None
    k = kappa.get(h, KAPPA_INICIAL[h])
    pb = sigm(logit(base["p_bate"]) + k * b); ps = sigm(logit(base["p_sube"]) + k * m)
    mu = np.nan_to_num(base["media"]) + 0.15 * k * m * np.nan_to_num(base["sd"])
    q = base["q"] + (mu - np.nan_to_num(base["media"]))[None, :]
    mal = ~toca | ~np.isfinite(base["p_bate"])
    pb[mal] = np.nan; ps[mal] = np.nan; q[:, mal] = np.nan
    pts = {C["tickers"][j]: round(float(b[j]), 4) for j in np.nonzero(toca & (np.abs(b) > 1e-3))[0]}
    return {"p_sube": np.clip(ps, 0.02, 0.98), "p_bate": np.clip(pb, 0.02, 0.98), "q": q,
            "explica": {"puntos": pts, "kappa": round(k, 4), "senales": len([s for s in senales if 0 <= i - s["k"] <= 60])}}


def pesos_cerebro(hoy, reg_hoy):
    """Cuánta voz tiene cada IA en el cerebro, por plazo, según su historial reciente (lo reciente pesa más)."""
    import pandas as pd
    pesos, detalle = {}, {}
    df, ic = libro("notas"), libro("ic")
    if df is None:
        return pesos, detalle
    hoy = pd.Timestamp(hoy)
    rec = lambda d: np.exp(-(hoy - pd.to_datetime(d.fecha)).dt.days.clip(lower=0) / 180) * np.where(d.origen == "directo", 2.0, 1.0)
    df["w"] = rec(df)
    if ic is not None:
        ic["w"] = rec(ic)
    for h in HORIZONTES:
        crudo, det, reves = {}, {}, {}
        for ia, cfg in IAS.items():
            if cfg["familia"] in ("esceptico", "cerebro"):
                continue
            g = df[(df.ia == ia) & (df.h == h)]
            gr = g[g.regimen == reg_hoy]
            if gr.n.sum() >= 100000:                     # si hay historial suficiente en el régimen de hoy, manda ese
                g = gr
            if g.n.sum() < 5000:
                det[ia] = {"sin_historial": True}
                continue
            hab = float(1 - (g.w * g.brier_b).sum() / (g.w * g.ref_brier_b).sum())
            t, t_todo = 0.0, 0.0
            if ic is not None:
                q = ic[(ic.ia == ia) & (ic.h == h)]
                if len(q) > 5:
                    m = np.average(q.ic, weights=q.w); sd = float(q.ic.std()) or 1
                    t = float(m / sd * np.sqrt(len(q) / max(1, h)))
                    t_todo = float(q.ic.mean() / sd * np.sqrt(len(q) / max(1, h)))
            crudo[ia] = max(0.0, hab) * float(np.clip(0.5 + 0.25 * t, 0.1, 1.0))   # si ordena al revés (t < 0), pierde voz
            if t <= -2 and t_todo <= -2:                       # se equivoca siempre igual, lo reciente Y todo su historial: se le hace caso al revés
                q = ic[(ic.ia == ia) & (ic.h == h)]
                reves[ia] = -min(0.15, abs(float(np.average(q.ic, weights=q.w))) * 5)
                crudo.pop(ia, None)
            det[ia] = {"habilidad_b": round(hab, 5), "ic_t": round(t, 2)}
        con = [v for v in crudo.values() if v > 0]
        nuevo = 0.25 * float(np.median(con)) if con else 0.0
        for ia, d in det.items():                        # las IAs sin historial empiezan con poca voz
            if d.get("sin_historial"):
                crudo[ia] = nuevo
        # Si nadie demuestra gran cosa, la voz que sobra se la queda El Escéptico ("lo normal"):
        # un equipo que en conjunto mejora un 2 % a lo normal ya se reparte toda la voz.
        # La voz al revés es absoluta (como mucho un 15 %) y no se reescala: nunca puede mandar más que el resto.
        escala = max(sum(abs(v) for v in crudo.values()), 0.02)
        neg = sum(abs(v) for v in reves.values())
        pesos[h] = {ia: v / escala * (1 - neg) for ia, v in crudo.items()}
        pesos[h].update(reves)
        pesos[h]["esceptico"] = max(0.0, 1 - sum(abs(v) for v in pesos[h].values()))
        detalle[h] = det
    return pesos, detalle


def grifo_cerebro():
    """Cuánto influye el cerebro en las carteras: empieza en el 20 % y solo sube si sus predicciones en directo aciertan."""
    import pandas as pd
    df, icl = libro("notas"), libro("ic")
    if df is None:
        return GRIFO_INICIAL, "sin historial"
    g = df[(df.ia == "cerebro") & (df.origen == "directo") & (df.h == 5)]
    dias = g.fecha.nunique()
    if dias < 20:
        return GRIFO_INICIAL, f"{dias} de 20 días en directo para poder ajustarlo"
    hab = float(1 - g.brier_b.sum() / g.ref_brier_b.sum())
    t = 0.0
    if icl is not None:
        q = icl[(icl.ia == "cerebro") & (icl.origen == "directo") & (icl.h == 5)]
        if len(q) > 5:
            t = float(q.ic.mean() / (q.ic.std() or 1) * np.sqrt(len(q) / 5))
    if hab < 0:
        return 0.10, f"en directo predice peor que El Escéptico (habilidad {hab*100:+.2f} %): se cierra el grifo"
    return float(np.clip(GRIFO_INICIAL + 0.3 * np.clip(t / 2, 0, 1) + 3 * hab, 0.2, 0.8)), f"habilidad en directo {hab*100:+.2f} %, IC t {t:+.1f}"


def cerebro(out, pesos, h):
    """Mezcla en escala logit: cada IA aparta al Escéptico según su voz. Donde una IA se abstiene, no empuja."""
    base = out.get(("esceptico", h))
    if base is None or not pesos.get(h):
        return None
    lb, ls, q = logit(base["p_bate"]), logit(base["p_sube"]), base["q"].copy()
    db, ds, dq = np.zeros_like(lb), np.zeros_like(ls), np.zeros_like(q)
    a_favor, total = np.zeros_like(lb), np.zeros_like(lb)
    aporte = {}
    for ia, w in pesos[h].items():
        p = out.get((ia, h))
        if p is None or w == 0 or ia == "esceptico":
            continue
        v = valida(p)
        x = np.where(v, logit(p["p_bate"]) - lb, 0.0)
        db += w * x; ds += w * np.where(v, logit(p["p_sube"]) - ls, 0.0)
        dq += w * np.where(v[None, :], np.nan_to_num(p["q"] - q), 0.0)
        aporte[ia] = w * x
        a_favor += w * np.sign(x) * v; total += abs(w) * v
    # Filtro de consenso: si las IAs que opinan tiran hacia lados distintos, el cerebro se acerca a lo normal
    with np.errstate(invalid="ignore", divide="ignore"):
        acuerdo = np.where(total > 0, np.abs(a_favor) / total, 0.0)
    f = 0.3 + 0.7 * acuerdo
    db, ds, dq = db * f, ds * f, dq * f[None, :]
    pb, ps = sigm(lb + db), sigm(ls + ds)
    q2 = q + dq
    mal = ~valida(base)
    pb[mal] = np.nan; ps[mal] = np.nan; q2[:, mal] = np.nan
    return {"p_sube": np.clip(ps, 0.02, 0.98), "p_bate": np.clip(pb, 0.02, 0.98), "q": q2, "_aporte": aporte}


def predecir(i, C, foto=None, empresas=None, senales=None, kappa=None, pesos=None):
    out = {}
    for h in HORIZONTES:
        base = esceptico(i, h, C)
        out[("esceptico", h)] = base
        for ia, cfg in IAS.items():
            fam = cfg["familia"]
            if fam == "cuantico":
                out[(ia, h)] = cuantico(ia, i, h, C, base)
            elif fam == "macro":
                out[(ia, h)] = macro(i, h, C, base)
            elif fam == "fundamental":
                out[(ia, h)] = fundamental(i, h, C, base, empresas if foto else None)
            elif fam == "multitud":
                out[(ia, h)] = multitud(i, h, C, base, foto, empresas)
            elif fam == "archivero":
                out[(ia, h)] = archivero(i, h, C, base)
            elif fam == "detective":
                out[(ia, h)] = detective(i, h, C, base, senales)
            elif fam == "lector":
                out[(ia, h)] = lector(i, h, C, base, senales, kappa or KAPPA_INICIAL) if senales else None
        out[("cerebro", h)] = cerebro(out, pesos, h) if pesos else None
    return out


# ---------------------------------------------------------------- puntuación
def rangos(x):
    o = np.argsort(x, kind="stable"); r = np.empty(len(x)); r[o] = np.arange(len(x)); return r


def medidas(p, f, fs):
    ps, pb, q = p["p_sube"], p["p_bate"], p["q"]
    ys, yb = (f > 0).astype(float), (f > fs).astype(float)
    with np.errstate(invalid="ignore", divide="ignore"):
        return {
            "brier_s": (ps - ys) ** 2, "brier_b": (pb - yb) ** 2,
            "log_s": -(ys * np.log(ps) + (1 - ys) * np.log(1 - ps)), "log_b": -(yb * np.log(pb) + (1 - yb) * np.log(1 - pb)),
            "dir_s": ((ps > 0.5) == (ys > 0.5)).astype(float), "dir_b": ((pb > 0.5) == (yb > 0.5)).astype(float),
            "dentro": ((f >= q[0]) & (f <= q[2])).astype(float),
            "pinball": sum(np.maximum(t * (f - q[k]), (t - 1) * (f - q[k])) for k, t in enumerate((0.05, 0.5, 0.95))) / 3,
        }


def valida(p):
    return np.isfinite(p["p_sube"]) & np.isfinite(p["p_bate"]) & np.isfinite(p["q"]).all(0)


def puntuar(pred, h, f, fs, sectores, reg, fecha, origen, calib, ics=None):
    """Filas por IA × sector para un día y un plazo. Cada IA se compara con El Escéptico en sus mismos valores."""
    esc = pred.get(("esceptico", h))
    if esc is None:
        return []
    base_ok = np.isfinite(f) & np.isfinite(fs) & valida(esc)
    m_esc = medidas(esc, f, fs)
    ys, yb = (f > 0).astype(float), (f > fs).astype(float)
    filas = []
    for ia in IAS:
        p = pred.get((ia, h))
        if p is None:
            continue
        ok = base_ok & valida(p)
        if ok.sum() < 20:
            continue
        m = medidas(p, f, fs)
        for sec in sorted(set(sectores[ok])):
            sel = ok & (sectores == sec)
            fila = {"fecha": fecha, "origen": origen, "ia": ia, "h": h, "sector": sec, "regimen": reg, "n": int(sel.sum())}
            for k, v in m.items():
                fila[k] = round(float(v[sel].sum()), 5)
            fila["ref_brier_s"] = round(float(m_esc["brier_s"][sel].sum()), 5)
            fila["ref_brier_b"] = round(float(m_esc["brier_b"][sel].sum()), 5)
            fila["ref_pinball"] = round(float(m_esc["pinball"][sel].sum()), 5)
            filas.append(fila)
        if ics is not None:
            a, b = rangos(p["p_bate"][ok]), rangos((f - fs)[ok])
            ics.append({"fecha": fecha, "origen": origen, "ia": ia, "h": h, "n": int(ok.sum()), "ic": round(float(np.corrcoef(a, b)[0, 1]), 5)})
        for obj, pp, yy in (("sube", p["p_sube"], ys), ("bate", p["p_bate"], yb)):
            tramo = np.minimum(9, (pp[ok] * 10).astype(int))
            for t in range(10):
                s = tramo == t
                if s.any():
                    c = calib.setdefault(f"{origen}|{ia}|{h}|{obj}|{t}", [0, 0.0, 0.0])
                    c[0] += int(s.sum()); c[1] += float(pp[ok][s].sum()); c[2] += float(yy[ok][s].sum())
    return filas


def anotar(filas, ruta=None, campos=None):
    """Añade filas al libro de puntuaciones (CSV comprimido; cada ejecución añade un bloque)."""
    if not filas:
        return
    ruta = ruta or os.path.join(DIR, "puntuaciones.csv.gz")
    campos = campos or CAMPOS
    nuevo = not os.path.exists(ruta)
    os.makedirs(os.path.dirname(ruta), exist_ok=True)
    abrir = (lambda: gzip.open(ruta, "at", newline="", encoding="utf-8")) if ruta.endswith(".gz") else (lambda: open(ruta, "a", newline="", encoding="utf-8"))
    with abrir() as f:
        w = csv.DictWriter(f, fieldnames=campos, extrasaction="ignore")
        if nuevo:
            w.writeheader()
        w.writerows(filas)


def ruta_libro(tipo, origen, fecha=None):
    """Libro de notas repartido para que git no guarde copias enteras cada noche:
    el examen (reconstrucción) en un archivo fijo comprimido y el directo en un CSV por mes que solo crece."""
    pre = "" if tipo == "notas" else "ic-"
    if origen == "reconstruccion":
        return os.path.join(DIR, "notas", f"{pre}reconstruccion.csv.gz")
    return os.path.join(DIR, "notas", f"{pre}directo-{fecha[:7]}.csv")


def libro(tipo):
    """Todo el libro (examen + directo) en una tabla."""
    import pandas as pd
    d = os.path.join(DIR, "notas")
    if not os.path.isdir(d):
        return None
    partes = []
    for n in sorted(os.listdir(d)):
        if (tipo == "ic") == n.startswith("ic-") and (n.endswith(".csv") or n.endswith(".csv.gz")):
            try:
                partes.append(pd.read_csv(os.path.join(d, n)))
            except Exception:
                pass
    return pd.concat(partes, ignore_index=True) if partes else None


def anotar_directo(filas, tipo):
    campos = CAMPOS if tipo == "notas" else IC_CAMPOS
    por_mes = {}
    for f in filas:
        por_mes.setdefault(f["fecha"][:7], []).append(f)
    for mes, fs in por_mes.items():
        anotar(fs, ruta_libro(tipo, "directo", mes), campos)


def migrar_libro():
    """Pasa el libro antiguo (un solo archivo comprimido) al reparto nuevo, una sola vez."""
    for viejo, tipo in (("puntuaciones.csv.gz", "notas"), ("ic.csv.gz", "ic")):
        rv = os.path.join(DIR, viejo)
        if not os.path.exists(rv):
            continue
        with gzip.open(rv, "rt", encoding="utf-8") as f:
            filas = list(csv.DictReader(f))
        campos = CAMPOS if tipo == "notas" else IC_CAMPOS
        rec = [r for r in filas if r.get("origen") == "reconstruccion"]
        if rec:
            r0 = ruta_libro(tipo, "reconstruccion")
            if os.path.exists(r0):
                os.remove(r0)
            anotar(rec, r0, campos)
        anotar_directo([r for r in filas if r.get("origen") == "directo"], tipo)
        os.remove(rv)
        print(f"Libro {viejo} repartido en data/oraculo/notas/ ({len(filas)} filas)")


def quitar_origen(ruta, campos, origen):
    """Quita del libro las filas de un origen (o las de un formato antiguo, sin las columnas de ahora)."""
    if not os.path.exists(ruta):
        return
    with gzip.open(ruta, "rt", encoding="utf-8") as f:
        lector = csv.DictReader(f)
        compatible = set(campos) <= set(lector.fieldnames or [])
        filas = [r for r in lector if compatible and r.get("origen") != origen]
    os.remove(ruta)
    anotar(filas, ruta, campos)


# ---------------------------------------------------------------- guardar predicciones del día
def redondear(x, d):
    return [None if not np.isfinite(v) else round(float(v), d) for v in x]


def guardar_prediccion(fecha, tickers, P_hoy, pred, vix):
    d = {"fecha": fecha, "generado": dt.datetime.now(MAD).isoformat(timespec="minutes"), "horizontes": HORIZONTES,
         "regimen": regimen(vix), "vix": None if not np.isfinite(vix) else round(float(vix), 2),
         "nota": "Predicciones hechas tras el cierre de esta fecha, para el cierre dentro de h sesiones. Probabilidades 0-1; rangos en %.",
         "tickers": tickers, "precio": redondear(P_hoy, 4), "ias": {}, "explica": {}}
    for ia in IAS:
        e = d["ias"][ia] = {}
        for h in HORIZONTES:
            p = pred.get((ia, h))
            if p is None:
                continue
            e[str(h)] = {"p_sube": redondear(p["p_sube"], 3), "p_bate": redondear(p["p_bate"], 3),
                         "q05": redondear(p["q"][0] * 100, 2), "q50": redondear(p["q"][1] * 100, 2), "q95": redondear(p["q"][2] * 100, 2)}
            if p.get("explica"):
                d["explica"].setdefault(ia, {})[str(h)] = p["explica"]
    guardar(os.path.join(DIR_PRED, f"{fecha}.json.gz"), d, gz=True)


def leer_prediccion(d, tickers):
    """Convierte un archivo guardado en el formato interno, alineado con los valores de hoy."""
    pos = {t: k for k, t in enumerate(d["tickers"])}
    idx = np.array([pos.get(t, -1) for t in tickers])
    arr = lambda v: np.array([np.nan if (k < 0 or v[k] is None) else v[k] for k in idx], float)
    out = {}
    for ia in IAS:
        for h in HORIZONTES:
            e = d.get("ias", {}).get(ia, {}).get(str(h))
            if not e:
                out[(ia, h)] = None
                continue
            out[(ia, h)] = {"p_sube": arr(e["p_sube"]), "p_bate": arr(e["p_bate"]),
                            "q": np.vstack([arr(e["q05"]), arr(e["q50"]), arr(e["q95"])]) / 100}
    return out


# ---------------------------------------------------------------- clasificación
def clasificar(calib):
    import pandas as pd
    df = libro("notas")
    if df is None:
        return None
    met = ["brier_s", "brier_b", "log_s", "log_b", "dir_s", "dir_b", "dentro", "pinball"]

    def resumen(g):
        n = g["n"].sum()
        r = {"n": int(n), **{k: round(float(g[k].sum() / n), 5) for k in met}}
        r["habilidad_s"] = round(float(1 - g.brier_s.sum() / g.ref_brier_s.sum()), 5)
        r["habilidad_b"] = round(float(1 - g.brier_b.sum() / g.ref_brier_b.sum()), 5)
        r["habilidad_rango"] = round(float(1 - g.pinball.sum() / g.ref_pinball.sum()), 5)
        return r

    out = {"actualizado": dt.datetime.now(MAD).isoformat(timespec="minutes"),
           "nota": "Habilidad = 1 - Brier de la IA / Brier del Escéptico en los mismos valores y días (positiva = mejor que lo normal). "
                   "Dirección: % de aciertos. Cobertura: % dentro del rango del 90 %. IC: ¿ordena bien los valores? (t > 2: probablemente no es suerte).",
           "ias": {k: {"nombre": v["nombre"], "texto": v["texto"]} for k, v in IAS.items()}, "origenes": {}}
    for origen, g0 in [("reconstruccion", df[df.origen == "reconstruccion"]), ("directo", df[df.origen == "directo"]), ("todo", df)]:
        if g0.empty:
            continue
        o = out["origenes"][origen] = {"dias": int(g0.fecha.nunique()), "desde": g0.fecha.min(), "hasta": g0.fecha.max(), "h": {}}
        for h, gh in g0.groupby("h"):
            tabla = {}
            for ia, gi in gh.groupby("ia"):
                r = resumen(gi)
                r["por_regimen"] = {reg: {k: v for k, v in resumen(gr).items() if k in ("n", "habilidad_s", "habilidad_b", "dir_b")} for reg, gr in gi.groupby("regimen")}
                r["por_sector"] = {sec: {k: v for k, v in resumen(gs).items() if k in ("n", "habilidad_b", "dir_b")} for sec, gs in gi.groupby("sector")}
                tabla[ia] = r
            o["h"][str(h)] = tabla
    ic = libro("ic")
    if ic is not None:
        for origen, o in out["origenes"].items():
            g0 = ic if origen == "todo" else ic[ic.origen == origen]
            for (h, ia), g in g0.groupby(["h", "ia"]):
                if str(h) in o["h"] and ia in o["h"][str(h)] and len(g) > 1:
                    t = g.ic.mean() / (g.ic.std() or 1) * np.sqrt(len(g) / max(1, h))   # corrige el solape de plazos largos
                    o["h"][str(h)][ia].update({"ic": round(float(g.ic.mean()), 4), "ic_t": round(float(t), 2), "ic_dias": int(len(g))})
    cal = {}
    for k, (n, sp, sy) in calib.items():
        origen, ia, h, obj, t = k.split("|")
        cal.setdefault(origen, {}).setdefault(ia, {}).setdefault(h, {}).setdefault(obj, []).append(
            {"tramo": int(t), "n": n, "dice": round(sp / n, 3), "pasa": round(sy / n, 3)})
    out["calibracion"] = cal
    guardar(os.path.join(DIR, "clasificacion.json"), out)
    return out


def panel(fecha, tickers, pred, C, clas, pesos, det_pesos, grifo, grifo_txt, vix, kinfo=None, nombres=None):
    """Resumen para el centro de control de cerebro.html y para el optimizador de carteras (data/oraculo/*.json)."""
    reg = regimen(vix)
    sec = dict(zip(tickers, np.array(C["secs"])[C["sec_idx"]]))
    nombres = nombres or {}
    o_rec = (clas or {}).get("origenes", {}).get("reconstruccion", {}).get("h", {})
    o_dir = (clas or {}).get("origenes", {}).get("directo", {}).get("h", {})
    cal = (clas or {}).get("calibracion", {})

    def stats(t, ia, h):
        r = (t.get(str(h)) or {}).get(ia)
        if not r:
            return None
        return {k: r.get(k) for k in ("n", "dir_b", "dir_s", "habilidad_b", "habilidad_s", "habilidad_rango", "dentro", "ic", "ic_t", "ic_dias")}

    def semaforo(r, ia=None):
        if ia == "esceptico":
            return "referencia"
        if not r or r.get("habilidad_b") is None:
            return "gris"
        if (r.get("habilidad_b") or 0) > 0 and (r.get("ic_t") or 0) >= 2:
            return "verde"
        if (r.get("habilidad_b") or 0) > 0 and (r.get("ic") or 0) > 0:
            return "ambar"
        return "rojo"

    ias = []
    for ia, cfg in IAS.items():
        e = {"id": ia, "nombre": cfg["nombre"], "texto": cfg["texto"], "apuntes": APUNTES.get(ia, ""), "h": {}}
        for h in HORIZONTES:
            p = pred.get((ia, h)) if pred else None
            x = {"examen": stats(o_rec, ia, h), "directo": stats(o_dir, ia, h), "peso": round(float((pesos.get(h) or {}).get(ia, 0)), 4) if ia != "cerebro" else None,
                 "reciente": (det_pesos.get(h) or {}).get(ia)}
            x["semaforo"] = semaforo(x["directo"] if x["directo"] and (x["directo"].get("n") or 0) > 20000 else x["examen"], ia)
            if (x.get("peso") or 0) < 0:
                x["semaforo"] = "reves"
            if p is not None:
                pb = p["p_bate"]; ok = np.isfinite(pb)
                x["opina"] = int(ok.sum())
                if ok.sum():
                    o = np.argsort(np.where(ok, pb, 0.5))
                    x["mejor"] = [[tickers[j], round(float(pb[j]), 3)] for j in o[::-1][:3] if ok[j]]
                    x["peor"] = [[tickers[j], round(float(pb[j]), 3)] for j in o[:3] if ok[j]]
                    x["media_bate"] = round(float(np.nanmean(pb)), 3)
            c = ((cal.get("todo") or cal.get("reconstruccion") or {}).get(ia) or {})
            tr = (c.get(str(h)) or {}).get("bate")
            if tr is None:
                tramos = {}
                for org in ("reconstruccion", "directo"):
                    for t in (((cal.get(org) or {}).get(ia) or {}).get(str(h)) or {}).get("bate") or []:
                        a = tramos.setdefault(t["tramo"], [0, 0.0, 0.0]); a[0] += t["n"]; a[1] += t["dice"] * t["n"]; a[2] += t["pasa"] * t["n"]
                tr = [{"tramo": k, "n": v[0], "dice": round(v[1] / v[0], 3), "pasa": round(v[2] / v[0], 3)} for k, v in sorted(tramos.items()) if v[0]]
            x["calibracion"] = [t for t in tr if t["n"] >= 200]
            e["h"][str(h)] = x
        ias.append(e)
    extra = {}
    for h in HORIZONTES:
        if pred and pred.get(("macro", h)) and pred[("macro", h)].get("explica"):
            extra.setdefault("macro", {})[str(h)] = pred[("macro", h)]["explica"]
        if pred and pred.get(("lector", h)) and pred[("lector", h)].get("explica"):
            ex = pred[("lector", h)]["explica"]; extra.setdefault("lector", {})[str(h)] = {"kappa": ex["kappa"], "senales": ex["senales"]}
    ideas = {}
    for h in (5, 21):
        p = pred.get(("cerebro", h)) if pred else None
        base = pred.get(("esceptico", h)) if pred else None
        if p is None or base is None:
            continue
        pb, ok = p["p_bate"], np.isfinite(p["p_bate"])
        dif = np.where(ok, pb - base["p_bate"], 0)
        o = np.argsort(dif)

        def fila(j):
            apoyos = []
            for ia, ap in p["_aporte"].items():
                if abs(ap[j]) > 1e-4:
                    apoyos.append([ia, round(float(ap[j]), 3)])
            apoyos.sort(key=lambda a: -abs(a[1]))
            return {"t": tickers[j], "nombre": nombres.get(tickers[j], ""), "sector": sec.get(tickers[j]), "p": round(float(pb[j]), 3),
                    "normal": round(float(base["p_bate"][j]), 3), "apoyos": apoyos[:4]}
        ideas[str(h)] = {"mejor": [fila(j) for j in o[::-1][:8] if ok[j]], "peor": [fila(j) for j in o[:8] if ok[j]]}
    d = {"fecha": fecha, "generado": dt.datetime.now(MAD).isoformat(timespec="minutes"), "regimen": reg,
         "vix": None if not np.isfinite(vix) else round(float(vix), 1), "grifo": round(grifo, 3), "grifo_motivo": grifo_txt,
         "examen": {k: (clas or {}).get("origenes", {}).get("reconstruccion", {}).get(k) for k in ("dias", "desde", "hasta")},
         "directo": {k: (clas or {}).get("origenes", {}).get("directo", {}).get(k) for k in ("dias", "desde", "hasta")},
         "ias": ias, "extra": extra, "ideas": ideas, "lector_fuerza": kinfo or {},
         "nota": "Centro de control del oráculo. Habilidad: mejora frente al Escéptico (0 = igual). Acierto: % de veces que acierta si un valor bate o no al S&P. "
                 "IC: si ordena bien los valores (t > 2 = probablemente no es suerte). Experimento con dinero virtual: no es consejo de inversión."}
    guardar(os.path.join(DIR, "panel.json"), d)
    # Filas listas para añadir a la hoja «Cerebro — Memoria» de Google Drive (la sesión de la noche las copia tal cual)
    nomb = {i["id"]: i["nombre"] for i in ias}; HL = {"1": "1 día", "5": "1 semana", "21": "1 mes"}
    mem = {"fecha": fecha, "nota": "Filas del día para la hoja Cerebro — Memoria. Se añaden al final de cada pestaña; no se borra nada.",
           "Clasificación": [], "Voz y grifo": [], "Ideas": [], "Calibración": []}
    for i in ias:
        for h, x in i["h"].items():
            for org in ("examen", "directo"):
                r = x.get(org)
                if r:
                    mem["Clasificación"].append([fecha, i["nombre"], HL[h], org, x["semaforo"], r.get("n"), r.get("dir_b"), r.get("habilidad_b"), r.get("ic"), r.get("ic_t"), r.get("dentro"), x.get("peso")])
            for t in x.get("calibracion") or []:
                mem["Calibración"].append([fecha, i["nombre"], HL[h], t["tramo"], t["dice"], t["pasa"], t["n"]])
    for h, w in pesos.items():
        for ia, v in w.items():
            mem["Voz y grifo"].append([fecha, HL[str(h)], nomb.get(ia, ia), round(v, 4), round(grifo, 3), grifo_txt])
    for h, I in ideas.items():
        for lado, lst in (("por encima", "mejor"), ("por debajo", "peor")):
            for x in I[lst]:
                mem["Ideas"].append([fecha, HL[h], lado, x["t"], x["nombre"], x["sector"], x["p"], x["normal"],
                                     ", ".join(f"{nomb.get(a, a)} {'▲' if v > 0 else '▼'}" for a, v in x["apoyos"])])
    guardar(os.path.join(DIR, "memoria_hoy.json"), mem)
    # Para el optimizador de carteras: lo que el cerebro espera de más o de menos frente a lo normal en un mes (21 sesiones)
    p, base = (pred.get(("cerebro", 21)), pred.get(("esceptico", 21))) if pred else (None, None)
    if p is not None and base is not None:
        with np.errstate(invalid="ignore"):
            delta = np.clip(2.5 * base["sdb"] * (p["p_bate"] - base["p_bate"]) * 100, -8, 8)
        guardar(os.path.join(DIR, "cerebro.json"), {
            "fecha": fecha, "grifo": round(grifo, 3), "grifo_motivo": grifo_txt, "regimen": reg,
            "nota": "Lo escribe robot/oraculo.py. delta_mes_pct: rentabilidad extra (o de menos) frente al S&P que el cerebro espera en 21 sesiones para cada valor, "
                    "frente a lo normal. El optimizador la aplica multiplicada por el grifo, solo en el hemisferio estratega (Angry Buffett no la usa).",
            "pesos": {str(h): {k: round(v, 4) for k, v in w.items()} for h, w in pesos.items()},
            "delta_mes_pct": {tickers[j]: round(float(delta[j]), 3) for j in range(len(tickers)) if np.isfinite(delta[j]) and abs(delta[j]) >= 0.01}})


def informe(c):
    if not c:
        return
    for origen, o in c["origenes"].items():
        if origen == "todo":
            continue
        print(f"\n== {origen}: {o['dias']} días ({o['desde']} → {o['hasta']})")
        for h, tabla in o["h"].items():
            print(f"  plazo {h} sesiones")
            for ia, r in sorted(tabla.items(), key=lambda x: -(x[1].get("ic") or 0)):
                print(f"    {IAS[ia]['nombre']:22s} n={r['n']:>8d}  IC {r.get('ic', 0):+.3f} (t {r.get('ic_t', 0):+.1f})"
                      f"  batir S&P: hab. {r['habilidad_b']*100:+6.2f} % acierto {r['dir_b']*100:5.1f} %"
                      f"  | subir: hab. {r['habilidad_s']*100:+6.2f} % acierto {r['dir_s']*100:5.1f} %"
                      f"  | rango: hab. {r['habilidad_rango']*100:+6.2f} % dentro {r['dentro']*100:5.1f} %")


# ---------------------------------------------------------------- principal
def main():
    prueba, reconstruir = "--prueba" in sys.argv, "--reconstruir" in sys.argv or "--prueba" in sys.argv
    global DIR, DIR_PRED, RECONSTRUIR_DIAS
    if prueba:
        DIR, DIR_PRED = "/tmp/oraculo_prueba/oraculo", "/tmp/oraculo_prueba/predicciones"
        RECONSTRUIR_DIAS = 120
        import shutil; shutil.rmtree("/tmp/oraculo_prueba", ignore_errors=True)
    cat = catalogo()
    hoy_ny = dt.datetime.now(NY).date()
    foto = None
    if not prueba and hoy_ny.weekday() < 5:
        # La foto de opciones va lo primero: después de la gran descarga de precios Yahoo suele frenar las peticiones
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import oraculo_datos as od
        foto = od.foto_opciones(sorted(cat), hoy_ny, {}, limite_seg=900)
    tickers, P, sp, vix, mac, fechas = precios(sorted(cat)[:250] if prueba else sorted(cat), prueba)
    print(f"{len(tickers)} valores con historial · {len(fechas)} sesiones ({fechas[0]} → {fechas[-1]})", flush=True)
    hay_sesion = prueba or fechas[-1] == hoy_ny.isoformat()

    # Datos de empresas: resultados y fundamentales (caché) + foto de opciones del día
    ruta_emp = os.path.join(DIR, "empresas.json")          # una empresa por línea: git solo guarda las líneas que cambian
    empresas = cargar(ruta_emp) or cargar(os.path.join(DIR, "empresas.json.gz"), {}) or {}
    if prueba:
        rng = np.random.default_rng(3)
        empresas = eventos_prueba(tickers, fechas, rng)
        foto = {t: {"iv": float(rng.uniform(0.2, 0.6)), "sesgo": float(rng.normal(0.03, 0.02)), "pc_oi": float(rng.uniform(0.4, 1.6))} for t in tickers}
    else:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import oraculo_datos as od
        if not hay_sesion:
            foto = None
        if foto:
            guardar(os.path.join(DIR, "fotos", f"{fechas[-1]}.json.gz"), {
                "fecha": fechas[-1], "nota": "Foto del día: opciones (iv, sesgo put-call, put/call) y ficha fundamental. Memoria para entrenar más adelante.",
                "opciones": foto, "fichas": {t: (empresas.get(t) or {}).get("info") for t in tickers}}, gz=True)
        empresas = od.actualizar_empresas(empresas, tickers, hoy_ny, limite_seg=1800 if reconstruir else 700)
        with open(ruta_emp, "w", encoding="utf-8") as f:
            f.write("{\n" + ",\n".join(f"{json.dumps(t)}:{json.dumps(empresas[t], ensure_ascii=False, separators=(',', ':'))}" for t in sorted(empresas)) + "\n}\n")
        if os.path.exists(os.path.join(DIR, "empresas.json.gz")):
            os.remove(os.path.join(DIR, "empresas.json.gz"))
    sectores = np.array([cat.get(t, "otros") for t in tickers])
    archivo = cargar(os.path.join(DIR, "archivero.json"), {}) or {}
    if prueba:
        rng2 = np.random.default_rng(9); archivo = {}
        for t in tickers:
            inf, d0 = [], dt.date.fromisoformat(fechas[0]) + dt.timedelta(days=int(rng2.integers(0, 90)))
            while d0 < dt.date.fromisoformat(fechas[-1]):
                inf.append([f"{d0.isoformat()}T20:00:00.000Z", "10-Q" if len(inf) % 4 else "10-K", float(rng2.normal(0.95, 0.03)), float(rng2.normal(0.8, 0.05)), f"a{len(inf)}"])
                d0 += dt.timedelta(days=91)
            archivo[t] = {"informes": inf}
    C = preparar(tickers, P, sp, vix, mac, sectores, fechas, empresas, archivo)
    print("Señales preparadas", flush=True)
    calib = cargar(os.path.join(DIR, "calibracion.json"), {}) or {}
    hechas = cargar(os.path.join(DIR, "puntuadas.json"), {}) or {}
    D = len(fechas)
    pos = {f: k for k, f in enumerate(fechas)}
    INICIO = max(ENTRENO_LARGO + 252 + 21 + 21 + 30, D - 1 - RECONSTRUIR_DIAS)
    migrar_libro()

    # 1) Reconstrucción: rehace las últimas sesiones día a día, sin mirar el futuro (solo se guardan sus notas)
    if reconstruir:
        for tipo in ("notas", "ic"):                  # el examen se rehace entero
            r0 = ruta_libro(tipo, "reconstruccion")
            if os.path.exists(r0):
                os.remove(r0)
        calib = {k: v for k, v in calib.items() if not k.startswith("reconstruccion|")}
        nuevas, ics = [], []
        for i in range(INICIO, D - 1):
            pred = predecir(i, C)
            for h in HORIZONTES:
                if i + h < D:
                    nuevas += puntuar(pred, h, C["F"][h][i], np.full(len(tickers), C["FS"][h][i]), sectores, regimen(vix[i]), fechas[i], "reconstruccion", calib, ics)
            if (i - INICIO) % 50 == 0:
                print(f"  reconstruyendo {fechas[i]} ({i - INICIO + 1}/{D - 1 - INICIO})", flush=True)
        anotar(nuevas, ruta_libro("notas", "reconstruccion"), CAMPOS); anotar(ics, ruta_libro("ic", "reconstruccion"), IC_CAMPOS)

    # 2) Puntúa las predicciones guardadas cuyo plazo ya ha vencido
    filas, ics = [], []
    for nombre in sorted(os.listdir(DIR_PRED)) if os.path.isdir(DIR_PRED) else []:
        fecha = nombre[:10]
        if fecha not in pos:
            continue
        i = pos[fecha]
        pend = [h for h in HORIZONTES if i + h < D and h not in hechas.get(fecha, [])]
        if not pend:
            continue
        d = cargar(os.path.join(DIR_PRED, nombre))
        pred = leer_prediccion(d, tickers)
        for h in pend:
            filas += puntuar(pred, h, C["F"][h][i], np.full(len(tickers), C["FS"][h][i]), sectores, d.get("regimen") or regimen(vix[i]), fecha, "directo", calib, ics)
            hechas.setdefault(fecha, []).append(h)
    if filas:
        anotar_directo(filas, "notas"); anotar_directo(ics, "ic")
        print(f"Puntuadas {sum(int(f['n']) for f in filas)} predicciones vencidas")

    # 3) Predice hoy (solo si el último cierre es de hoy en Nueva York; en festivos no hay nada nuevo)
    if hay_sesion:
        senales = leer_lector(fechas, prueba, tickers)
        kappa, kinfo = aprender_kappa(tickers, C["F"], C["FS"], pos)
        print(f"Lector: {len([s for s in senales if D - 1 - s['k'] <= 60])} noticias puntuadas vigentes · fuerza {kinfo or KAPPA_INICIAL}")
        pesos, det_pesos = pesos_cerebro(fechas[-1], regimen(vix[-1]))
        grifo, grifo_txt = grifo_cerebro()
        print(f"Cerebro: grifo {grifo*100:.0f} % ({grifo_txt}) · voz a 5 sesiones {({k: round(v, 3) for k, v in (pesos.get(5) or {}).items()})}")
        pred = predecir(D - 1, C, foto, empresas, senales, kappa, pesos)
        guardar_prediccion(fechas[-1], tickers, P[-1], pred, vix[-1])
        cuantas = {ia: (int(np.isfinite(pred[(ia, 5)]["p_bate"]).sum()) if pred.get((ia, 5)) else 0) for ia in IAS}
        print(f"Predicciones guardadas para {fechas[-1]} · valores con opinión a 5 sesiones: {cuantas}")
    else:
        print(f"Sin sesión nueva (último cierre {fechas[-1]}, hoy {hoy_ny} en Nueva York): no se predice")

    guardar(os.path.join(DIR, "calibracion.json"), calib)
    guardar(os.path.join(DIR, "puntuadas.json"), hechas)
    clas = clasificar(calib)
    informe(clas)
    if hay_sesion:
        nombres = {}
        try:
            with open(os.path.join(BASE, "agentes", "catalogo.txt"), encoding="utf-8") as f:
                for l in f:
                    if not l.startswith("#") and l.count("|") == 3:
                        a = l.strip().split("|"); nombres[a[0]] = a[1]
        except Exception:
            pass
        panel(fechas[-1], tickers, pred, C, clas, pesos, det_pesos, grifo, grifo_txt, vix[-1], kinfo, nombres)
        print("Panel y cerebro guardados")


if __name__ == "__main__":
    main()
