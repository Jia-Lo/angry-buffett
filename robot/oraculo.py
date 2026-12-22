"""El oráculo: varias IAs independientes predicen y un puntuador mide quién acierta (fase 1).

Qué hace cada día, tras el cierre de Wall Street:
  1. Descarga 3 años de precios diarios reales (Yahoo Finance) de todo el catálogo, del S&P 500 y del VIX.
  2. Cada IA predice, para cada valor y para 1, 5 y 21 sesiones:
       - la probabilidad de que suba,
       - la probabilidad de que bata al S&P 500,
       - un rango (percentiles 5, 50 y 95 de la rentabilidad).
     Si a una IA le faltan datos de un valor, se abstiene (no inventa).
  3. Guarda las predicciones de hoy en data/predicciones/AAAA-MM-DD.json.gz ANTES de la siguiente apertura.
     El historial de git demuestra que se hicieron antes de conocer el resultado.
  4. Puntúa las predicciones de días anteriores cuyo plazo ya ha vencido y actualiza la clasificación.

Las IAs de la fase 1:
  - El Escéptico: el grupo de control. Predice "lo normal": la frecuencia histórica de cada valor en el último año.
  - El Cuántico (3 variantes: rápido, medio, lento): impulso y vuelta a la media. Regresión logística sobre
    rentabilidades pasadas y volatilidad, reentrenada cada día solo con resultados ya conocidos (sin mirar el futuro).

Cómo se puntúa (todas sobre las mismas predicciones, solo valores en los que opinan todas las IAs):
  - Brier: (probabilidad - resultado)^2. Cuanto más bajo, mejor. Castiga equivocarse con mucha seguridad.
  - Habilidad: 1 - Brier de la IA / Brier del Escéptico. Positiva = predice mejor que "lo normal".
  - Acierto de dirección: % de veces que acierta si sube o baja (o si bate o no al S&P).
  - Cobertura: % de veces que el resultado cae dentro de su rango del 90 % (lo ideal es 90 %).
  - Calibración: cuando dice 70 %, ¿pasa el 70 % de las veces?
  - IC (coeficiente de información): ¿ordena bien los valores? Correlación entre lo que esperaba de cada valor y lo
    que pasó de verdad. 0 = azar; 0,02-0,05 ya es útil en bolsa. Con su t: por encima de 2, probablemente no es suerte.

Uso: python robot/oraculo.py                 (diario: predice hoy y puntúa lo vencido)
     python robot/oraculo.py --reconstruir   (además rehace el último año como si se hubiera predicho cada día)
     python robot/oraculo.py --prueba        (sin internet, con precios inventados, solo para probar)
"""
import csv
import datetime as dt
import gzip
import json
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
L2 = 2.0                    # regularización (evita que se crea patrones casuales)
INDICE, VIX = "^GSPC", "^VIX"

IAS = {
    "esceptico":      {"nombre": "El Escéptico",          "familia": "esceptico", "texto": "Lo normal: frecuencia histórica de cada valor"},
    "cuantico_rapido": {"nombre": "El Cuántico · rápido", "familia": "cuantico",  "texto": "Impulso de 1 semana a 3 meses",
                        "señales": [("r", 0, 5), ("r", 0, 21), ("r", 5, 63), ("v", 21)]},
    "cuantico_medio":  {"nombre": "El Cuántico · medio",  "familia": "cuantico",  "texto": "Impulso de 1 a 6 meses",
                        "señales": [("r", 0, 21), ("r", 5, 63), ("r", 21, 126), ("v", 63)]},
    "cuantico_lento":  {"nombre": "El Cuántico · lento",  "familia": "cuantico",  "texto": "Impulso de 6 a 12 meses y distancia al máximo anual",
                        "señales": [("r", 21, 126), ("r", 21, 252), ("v", 63), ("m", 252)]},
}
REGIMEN = [(16, "calma"), (25, "tension"), (1e9, "crisis")]   # según el VIX del día de la predicción
IC_CAMPOS = ["fecha", "origen", "ia", "h", "n", "ic"]
CAMPOS = ["fecha", "origen", "ia", "h", "sector", "regimen", "n", "brier_s", "brier_b", "log_s", "log_b",
          "dir_s", "dir_b", "dentro", "pinball"]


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


# ---------------------------------------------------------------- datos
def precios(tickers, prueba=False):
    """Cierres diarios (días × valores), S&P 500, VIX y fechas. Mismos días de bolsa para todos."""
    if prueba:
        rng = np.random.default_rng(11)
        D, N = 760, len(tickers)
        mercado = rng.normal(0.0004, 0.011, D)
        beta = rng.uniform(0.6, 1.6, N)
        tendencia = rng.normal(0, 0.0006, N)
        r = mercado[:, None] * beta + tendencia + rng.normal(0, 0.016, (D, N))
        # un poco de impulso real para comprobar que el Cuántico sabe encontrarlo
        for i in range(21, D):
            r[i] += 0.04 * r[i - 21:i - 1].mean(axis=0)
        P = 50 * np.exp(np.cumsum(r, axis=0))
        sp = 4000 * np.exp(np.cumsum(mercado))
        vix = 18 + 6 * np.sin(np.arange(D) / 40) + rng.normal(0, 1, D)
        hoy = dt.date.today()
        fechas = [(hoy - dt.timedelta(days=int((D - 1 - i) * 1.45))).isoformat() for i in range(D)]
        return list(tickers), P, sp, vix, fechas
    import yfinance as yf
    todos = sorted(set(tickers) | {INDICE, VIX})
    h = yf.download(todos, period="3y", interval="1d", auto_adjust=True, progress=False, threads=True)["Close"]
    h = h[h.index.dayofweek < 5]
    h = h[h[INDICE].notna()]                     # solo días con bolsa en Nueva York
    h = h.ffill(limit=3)
    sp, vix = h[INDICE].to_numpy(float), h[VIX].to_numpy(float)
    cols = [t for t in tickers if t in h.columns and h[t].notna().sum() > 300]
    fechas = [d.strftime("%Y-%m-%d") for d in h.index]
    return cols, h[cols].to_numpy(float), sp, vix, fechas


def preparar(P, sp, vix):
    """Rentabilidades futuras (para puntuar y entrenar) y señales (para predecir)."""
    D, N = P.shape
    F, FS = {}, {}
    for h in HORIZONTES:
        f = np.full((D, N), np.nan); f[:-h] = P[h:] / P[:-h] - 1
        fs = np.full(D, np.nan); fs[:-h] = sp[h:] / sp[:-h] - 1
        F[h], FS[h] = f, fs
    with np.errstate(invalid="ignore", divide="ignore"):
        R = np.full((D, N), np.nan); R[1:] = P[1:] / P[:-1] - 1
    senal = {}

    def r(a, b):   # rentabilidad de hace b sesiones a hace a sesiones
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

    for cfg in IAS.values():
        for s in cfg.get("señales", []):
            if s in senal:
                continue
            senal[s] = r(s[1], s[2]) if s[0] == "r" else vol(s[1]) if s[0] == "v" else maximo(s[1])
    # señales de mercado (iguales para todos los valores) para la probabilidad de subir
    sp21 = np.full(D, np.nan); sp21[21:] = sp[21:] / sp[:-21] - 1
    vz = np.full(D, np.nan)
    for i in range(252, D):
        w = vix[i - 252:i + 1]; vz[i] = (vix[i] - np.nanmean(w)) / (np.nanstd(w) or 1)
    return F, FS, senal, np.column_stack([sp21, vz])


def zscore(X):
    """Estandariza cada señal entre los valores del mismo día (para comparar valores entre sí)."""
    m, s = np.nanmean(X, axis=-2, keepdims=True), np.nanstd(X, axis=-2, keepdims=True)
    with np.errstate(invalid="ignore", divide="ignore"):
        return np.clip((X - m) / np.where(s > 0, s, 1), -3, 3)


# ---------------------------------------------------------------- modelos
def logistica(X, y, l2=L2, it=8, n_merc=0):
    """Regresión logística con regularización (Newton). X ya lleva la columna de 1.
    Las últimas n_merc columnas (señales de mercado, una por día) se regularizan mucho más: solo hay ~126 días distintos."""
    w = np.zeros(X.shape[1]); reg = np.full(X.shape[1], float(l2)); reg[0] = 0
    if n_merc:
        reg[-n_merc:] = len(y) * 0.02
    for _ in range(it):
        p = 1 / (1 + np.exp(-np.clip(X @ w, -30, 30)))
        g = X.T @ (p - y) + reg * w
        H = (X * (p * (1 - p))[:, None]).T @ X + np.diag(reg + 1e-6)
        w -= np.linalg.solve(H, g)
    return w


def ridge(X, y, l2=L2 * 50):
    reg = np.full(X.shape[1], l2); reg[0] = 0
    return np.linalg.solve(X.T @ X + np.diag(reg), X.T @ y)


def esceptico(i, h, F, FS):
    """Frecuencia histórica del último año (solo resultados ya conocidos el día i)."""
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
        media = np.nanmean(f, axis=0)
    q[:, n <= 100] = np.nan
    return {"p_sube": np.clip(ps, 0.02, 0.98), "p_bate": np.clip(pb, 0.02, 0.98), "q": q, "media": media}


def cuantico(ia, i, h, F, FS, senal, merc, base):
    """Regresión sobre impulso, vuelta a la media y volatilidad. Aprende de los días [i-h-ENTRENO+1, i-h]."""
    s = IAS[ia]["señales"]
    a, b = i - h - ENTRENO + 1, i - h + 1
    if a < 0 or base is None:
        return None
    X = zscore(np.stack([senal[k][a:i + 1] for k in s], axis=-1))          # (días, valores, señales)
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
    pb = 1 / (1 + np.exp(-(Xh1 @ wb))); ps = 1 / (1 + np.exp(-(np.hstack([Xh1, Mh]) @ ws)))
    mu = Xh1 @ wr
    q = base["q"] + (mu - np.nan_to_num(base["media"]))[None, :]        # el rango del Escéptico, desplazado
    pb[~vh] = np.nan; ps[~vh] = np.nan; q[:, ~vh] = np.nan
    return {"p_sube": np.clip(ps, 0.02, 0.98), "p_bate": np.clip(pb, 0.02, 0.98), "q": q}


def predecir(i, F, FS, senal, merc):
    out = {}
    for h in HORIZONTES:
        base = esceptico(i, h, F, FS)
        out[("esceptico", h)] = base
        for ia, cfg in IAS.items():
            if cfg["familia"] == "cuantico":
                out[(ia, h)] = cuantico(ia, i, h, F, FS, senal, merc, base)
    return out


# ---------------------------------------------------------------- puntuación
def rangos(x):
    o = np.argsort(x, kind="stable"); r = np.empty(len(x)); r[o] = np.arange(len(x)); return r


def puntuar(pred, h, f, fs, sectores, reg, fecha, origen, calib, ics=None):
    """Filas agregadas por IA × sector para un día y un plazo (solo valores en los que opinan todas)."""
    if any(pred.get((ia, h)) is None for ia in IAS):
        return []
    ok = np.isfinite(f) & np.isfinite(fs)
    for ia in IAS:
        p = pred[(ia, h)]
        ok &= np.isfinite(p["p_sube"]) & np.isfinite(p["p_bate"]) & np.isfinite(p["q"]).all(0)
    if ok.sum() < 20:
        return []
    ys, yb = (f > 0).astype(float), (f > fs).astype(float)
    filas = []
    for ia in IAS:
        p = pred[(ia, h)]
        ps, pb, q = p["p_sube"], p["p_bate"], p["q"]
        m = {
            "brier_s": (ps - ys) ** 2, "brier_b": (pb - yb) ** 2,
            "log_s": -(ys * np.log(ps) + (1 - ys) * np.log(1 - ps)), "log_b": -(yb * np.log(pb) + (1 - yb) * np.log(1 - pb)),
            "dir_s": ((ps > 0.5) == (ys > 0.5)).astype(float), "dir_b": ((pb > 0.5) == (yb > 0.5)).astype(float),
            "dentro": ((f >= q[0]) & (f <= q[2])).astype(float),
            "pinball": sum(np.maximum(t * (f - q[k]), (t - 1) * (f - q[k])) for k, t in enumerate((0.05, 0.5, 0.95))) / 3,
        }
        for sec in sorted(set(sectores[ok])):
            sel = ok & (sectores == sec)
            fila = {"fecha": fecha, "origen": origen, "ia": ia, "h": h, "sector": sec, "regimen": reg, "n": int(sel.sum())}
            for k, v in m.items():
                fila[k] = round(float(v[sel].sum()), 5)
            filas.append(fila)
        if ics is not None:       # IC: ¿ordena bien? correlación de rangos entre su probabilidad de batir al S&P y lo que pasó
            a, b = rangos(pb[ok]), rangos((f - fs)[ok])
            ics.append({"fecha": fecha, "origen": origen, "ia": ia, "h": h, "n": int(ok.sum()), "ic": round(float(np.corrcoef(a, b)[0, 1]), 5)})
        for obj, pp, yy in (("sube", ps, ys), ("bate", pb, yb)):      # calibración: 10 tramos de probabilidad
            tramo = np.minimum(9, (pp[ok] * 10).astype(int))
            for t in range(10):
                s = tramo == t
                if s.any():
                    c = calib.setdefault(f"{origen}|{ia}|{h}|{obj}|{t}", [0, 0.0, 0.0])
                    c[0] += int(s.sum()); c[1] += float(pp[ok][s].sum()); c[2] += float(yy[ok][s].sum())
    return filas


def anotar(filas, ruta=None, campos=None):
    """Añade filas al libro de puntuaciones (CSV comprimido; cada ejecución añade un bloque)."""
    ruta = ruta or os.path.join(DIR, "puntuaciones.csv.gz")
    campos = campos or CAMPOS
    nuevo = not os.path.exists(ruta)
    os.makedirs(os.path.dirname(ruta), exist_ok=True)
    with gzip.open(ruta, "at", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=campos)
        if nuevo:
            w.writeheader()
        w.writerows(filas)


# ---------------------------------------------------------------- guardar predicciones del día
def redondear(x, d):
    return [None if not np.isfinite(v) else round(float(v), d) for v in x]


def guardar_prediccion(fecha, tickers, P_hoy, pred, vix):
    d = {"fecha": fecha, "generado": dt.datetime.now(MAD).isoformat(timespec="minutes"), "horizontes": HORIZONTES,
         "regimen": regimen(vix), "vix": None if not np.isfinite(vix) else round(float(vix), 2),
         "nota": "Predicciones hechas tras el cierre de esta fecha, para el cierre dentro de h sesiones. Probabilidades 0-1; rangos en %.",
         "tickers": tickers, "precio": redondear(P_hoy, 4), "ias": {}}
    for ia in IAS:
        e = d["ias"][ia] = {}
        for h in HORIZONTES:
            p = pred.get((ia, h))
            if p is None:
                continue
            e[str(h)] = {"p_sube": redondear(p["p_sube"], 3), "p_bate": redondear(p["p_bate"], 3),
                         "q05": redondear(p["q"][0] * 100, 2), "q50": redondear(p["q"][1] * 100, 2), "q95": redondear(p["q"][2] * 100, 2)}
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
    ruta = os.path.join(DIR, "puntuaciones.csv.gz")
    if not os.path.exists(ruta):
        return None
    df = pd.read_csv(ruta)
    met = ["brier_s", "brier_b", "log_s", "log_b", "dir_s", "dir_b", "dentro", "pinball"]

    def resumen(g):
        n = g["n"].sum()
        return {"n": int(n), **{k: round(float(g[k].sum() / n), 5) for k in met}}

    out = {"actualizado": dt.datetime.now(MAD).isoformat(timespec="minutes"),
           "nota": "Brier: más bajo es mejor. Habilidad = 1 - Brier/Brier del Escéptico (positiva = mejor que lo normal). "
                   "Dirección: % de aciertos. Cobertura: % dentro del rango del 90 %.",
           "ias": {k: {"nombre": v["nombre"], "texto": v["texto"]} for k, v in IAS.items()}, "origenes": {}}
    for origen, g0 in [("reconstruccion", df[df.origen == "reconstruccion"]), ("directo", df[df.origen == "directo"]), ("todo", df)]:
        if g0.empty:
            continue
        o = out["origenes"][origen] = {"dias": int(g0.fecha.nunique()), "desde": g0.fecha.min(), "hasta": g0.fecha.max(), "h": {}}
        for h, gh in g0.groupby("h"):
            base = resumen(gh[gh.ia == "esceptico"])
            tabla = {}
            for ia, gi in gh.groupby("ia"):
                r = resumen(gi)
                r["habilidad_s"] = round(1 - r["brier_s"] / base["brier_s"], 5) if base["brier_s"] else None
                r["habilidad_b"] = round(1 - r["brier_b"] / base["brier_b"], 5) if base["brier_b"] else None
                r["por_regimen"] = {}
                for reg, gr in gi.groupby("regimen"):
                    b = resumen(gh[(gh.ia == "esceptico") & (gh.regimen == reg)]); x = resumen(gr)
                    r["por_regimen"][reg] = {"n": x["n"], "habilidad_s": round(1 - x["brier_s"] / b["brier_s"], 5),
                                             "habilidad_b": round(1 - x["brier_b"] / b["brier_b"], 5), "dir_b": x["dir_b"]}
                r["por_sector"] = {}
                for sec, gs in gi.groupby("sector"):
                    b = resumen(gh[(gh.ia == "esceptico") & (gh.sector == sec)]); x = resumen(gs)
                    r["por_sector"][sec] = {"n": x["n"], "habilidad_b": round(1 - x["brier_b"] / b["brier_b"], 5), "dir_b": x["dir_b"]}
                tabla[ia] = r
            o["h"][str(h)] = tabla
    ric = os.path.join(DIR, "ic.csv.gz")
    if os.path.exists(ric):
        ic = pd.read_csv(ric)
        for origen, o in out["origenes"].items():
            g0 = ic if origen == "todo" else ic[ic.origen == origen]
            for (h, ia), g in g0.groupby(["h", "ia"]):
                if str(h) in o["h"] and ia in o["h"][str(h)] and len(g) > 1:
                    # días solapados en plazos largos: el error se corrige por el solape (h)
                    t = g.ic.mean() / (g.ic.std() or 1) * np.sqrt(len(g) / max(1, h))
                    o["h"][str(h)][ia].update({"ic": round(float(g.ic.mean()), 4), "ic_t": round(float(t), 2), "ic_dias": int(len(g))})
    cal = {}
    for k, (n, sp, sy) in calib.items():
        origen, ia, h, obj, t = k.split("|")
        cal.setdefault(origen, {}).setdefault(ia, {}).setdefault(h, {}).setdefault(obj, []).append(
            {"tramo": int(t), "n": n, "dice": round(sp / n, 3), "pasa": round(sy / n, 3)})
    out["calibracion"] = cal
    guardar(os.path.join(DIR, "clasificacion.json"), out)
    return out


def informe(c):
    if not c:
        return
    for origen, o in c["origenes"].items():
        print(f"\n== {origen}: {o['dias']} días ({o['desde']} → {o['hasta']})")
        for h, tabla in o["h"].items():
            print(f"  plazo {h} sesiones")
            for ia, r in sorted(tabla.items(), key=lambda x: -(x[1]["habilidad_b"] or 0)):
                print(f"    {IAS[ia]['nombre']:24s} n={r['n']:>8d}  IC {r.get('ic', 0):+.3f} (t {r.get('ic_t', 0):+.1f})  batir S&P: habilidad {r['habilidad_b']*100:+6.2f} %  acierto {r['dir_b']*100:5.1f} %"
                      f"  | subir: habilidad {r['habilidad_s']*100:+6.2f} %  acierto {r['dir_s']*100:5.1f} %  | rango 90 %: {r['dentro']*100:5.1f} %")


# ---------------------------------------------------------------- principal
def main():
    prueba, reconstruir = "--prueba" in sys.argv, "--reconstruir" in sys.argv or "--prueba" in sys.argv
    global DIR, DIR_PRED
    if prueba:
        DIR, DIR_PRED = "/tmp/oraculo_prueba/oraculo", "/tmp/oraculo_prueba/predicciones"
        import shutil; shutil.rmtree("/tmp/oraculo_prueba", ignore_errors=True)
    cat = catalogo()
    tickers, P, sp, vix, fechas = precios(sorted(cat)[:300] if prueba else sorted(cat), prueba)
    print(f"{len(tickers)} valores con historial · {len(fechas)} sesiones ({fechas[0]} → {fechas[-1]})")
    F, FS, senal, merc = preparar(P, sp, vix)
    sectores = np.array([cat.get(t, "otros") for t in tickers])
    calib = cargar(os.path.join(DIR, "calibracion.json"), {}) or {}
    hechas = cargar(os.path.join(DIR, "puntuadas.json"), {}) or {}     # {fecha: [plazos ya puntuados]}
    D = len(fechas)
    pos = {f: k for k, f in enumerate(fechas)}
    INICIO = ENTRENO + 252 + 21 + 21                                    # primer día con señales y entreno completos

    # 1) Reconstrucción: rehace el último año día a día, sin mirar el futuro (no se guardan las predicciones, solo sus notas)
    if reconstruir:
        ruta = os.path.join(DIR, "puntuaciones.csv.gz")
        if os.path.exists(ruta):                                         # se rehace entera: se quitan las filas antiguas
            with gzip.open(ruta, "rt", encoding="utf-8") as f:
                filas = [r for r in csv.DictReader(f) if r["origen"] != "reconstruccion"]
            os.remove(ruta)
            if filas:
                anotar(filas)
        calib = {k: v for k, v in calib.items() if not k.startswith("reconstruccion|")}
        ric = os.path.join(DIR, "ic.csv.gz")
        if os.path.exists(ric):
            with gzip.open(ric, "rt", encoding="utf-8") as f:
                viejas = [r for r in csv.DictReader(f) if r["origen"] != "reconstruccion"]
            os.remove(ric)
            if viejas:
                anotar(viejas, ric, IC_CAMPOS)
        nuevas, ics = [], []
        for i in range(INICIO, D - 1):
            pred = predecir(i, F, FS, senal, merc)
            for h in HORIZONTES:
                if i + h < D:
                    nuevas += puntuar(pred, h, F[h][i], np.full(len(tickers), FS[h][i]), sectores, regimen(vix[i]), fechas[i], "reconstruccion", calib, ics)
            if (i - INICIO) % 25 == 0:
                print(f"  reconstruyendo {fechas[i]} ({i - INICIO + 1}/{D - 1 - INICIO})", flush=True)
        anotar(nuevas); anotar(ics, os.path.join(DIR, "ic.csv.gz"), IC_CAMPOS)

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
            filas += puntuar(pred, h, F[h][i], np.full(len(tickers), FS[h][i]), sectores, d.get("regimen") or regimen(vix[i]), fecha, "directo", calib, ics)
            hechas.setdefault(fecha, []).append(h)
    if filas:
        anotar(filas); anotar(ics, os.path.join(DIR, "ic.csv.gz"), IC_CAMPOS)
        print(f"Puntuadas {sum(int(f['n']) for f in filas)} predicciones vencidas")

    # 3) Predice hoy (solo si el último cierre es de hoy en Nueva York; en festivos no hay nada nuevo)
    hoy_ny = dt.datetime.now(NY).date().isoformat()
    if prueba or fechas[-1] == hoy_ny:
        pred = predecir(D - 1, F, FS, senal, merc)
        guardar_prediccion(fechas[-1], tickers, P[-1], pred, vix[-1])
        print(f"Predicciones guardadas para {fechas[-1]} ({len(tickers)} valores × {len(HORIZONTES)} plazos × {len(IAS)} IAs)")
    else:
        print(f"Sin sesión nueva (último cierre {fechas[-1]}, hoy {hoy_ny} en Nueva York): no se predice")

    guardar(os.path.join(DIR, "calibracion.json"), calib)
    guardar(os.path.join(DIR, "puntuadas.json"), hechas)
    informe(clasificar(calib))


if __name__ == "__main__":
    main()
