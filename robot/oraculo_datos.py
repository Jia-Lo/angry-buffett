"""Datos de empresas para el oráculo (Yahoo Finance): resultados trimestrales, fundamentales, analistas y opciones.

- Resultados y fundamentales cambian despacio: se guardan en caché (data/oraculo/empresas.json.gz) y cada día solo
  se refrescan los valores que tocan (caché de más de 7 días o resultados recientes/inminentes).
- Las opciones cambian cada día: se descarga una foto diaria de todas (volatilidad implícita, sesgo put/call,
  interés abierto) y se guarda en data/oraculo/fotos/AAAA-MM-DD.json.gz junto a los fundamentales del día.
  Esas fotos son la memoria con la que La Multitud y El Fundamental podrán entrenarse dentro de unos meses.
Nunca se inventa nada: si Yahoo no da un dato, se guarda vacío y la IA se abstiene en ese valor.
"""
import datetime as dt
import math
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

CAMPOS_INFO = ["forwardPE", "trailingPE", "priceToBook", "returnOnEquity", "profitMargins", "debtToEquity",
               "earningsGrowth", "revenueGrowth", "recommendationMean", "targetMeanPrice", "numberOfAnalystOpinions", "currentPrice"]


def _num(x):
    try:
        x = float(x)
        return x if math.isfinite(x) else None
    except Exception:
        return None


def con_reintentos(fn, intentos=4):
    """Yahoo corta si se le pide mucho seguido: se reintenta con esperas crecientes."""
    for k in range(intentos):
        try:
            return fn()
        except Exception as e:
            if k == intentos - 1:
                raise
            time.sleep((3, 8, 20)[min(k, 2)] if "Rate" in type(e).__name__ or "Too Many" in str(e) else 1.5)


def resultados_y_ficha(t):
    """Historial de resultados (fecha y hora, estimado, real, sorpresa %) y ficha fundamental de hoy."""
    import yfinance as yf
    tk, out = yf.Ticker(t), {"act": dt.date.today().isoformat()}
    time.sleep(0.25)
    try:
        ed = con_reintentos(lambda: tk.get_earnings_dates(limit=24))
        ev = []
        if ed is not None and len(ed):
            for ts, fila in ed.iterrows():
                ev.append([ts.isoformat(), _num(fila.get("EPS Estimate")), _num(fila.get("Reported EPS")), _num(fila.get("Surprise(%)"))])
        out["ev"] = sorted(ev)
    except Exception:
        out["ev"] = None
    try:
        inf = con_reintentos(lambda: tk.info) or {}
        out["info"] = {k: _num(inf.get(k)) for k in CAMPOS_INFO}
    except Exception:
        out["info"] = None
    return t, out


def opciones(t, hoy, S):
    """Foto de opciones: vencimiento entre 10 y 60 días. Volatilidad implícita en el dinero, sesgo y put/call.
    S = último cierre del valor (el mismo que usan las IAs)."""
    import yfinance as yf
    tk = yf.Ticker(t)
    time.sleep(0.2)
    try:
        venc = [v for v in con_reintentos(lambda: tk.options) if 10 <= (dt.date.fromisoformat(v) - hoy).days <= 60]
        if not venc:
            return t, None
        v = venc[0]
        ch = con_reintentos(lambda: tk.option_chain(v))
        c, p = ch.calls, ch.puts
        und = getattr(ch, "underlying", None) or {}
        S = _num(und.get("regularMarketPrice")) or S                 # precio del subyacente que da la propia cadena
        if not S:
            return t, None
        if len(c) < 3 or len(p) < 3:
            return t, None

        def iv_cerca(df, k):
            d = df[(df.impliedVolatility > 0.01) & (df.impliedVolatility < 5)]
            if d.empty:
                return None
            fila = d.iloc[(d.strike - k).abs().argsort().iloc[0]]
            return _num(fila.impliedVolatility) if abs(fila.strike / k - 1) < 0.06 else None

        atm = [x for x in (iv_cerca(c, S), iv_cerca(p, S)) if x]
        ivp, ivc = iv_cerca(p, S * 0.93), iv_cerca(c, S * 1.07)
        oi_c, oi_p = float(c.openInterest.fillna(0).sum()), float(p.openInterest.fillna(0).sum())
        vo_c, vo_p = float(c.volume.fillna(0).sum()), float(p.volume.fillna(0).sum())
        return t, {"venc": v, "dias": (dt.date.fromisoformat(v) - hoy).days, "iv": round(sum(atm) / len(atm), 4) if atm else None,
                   "sesgo": round(ivp - ivc, 4) if ivp and ivc else None,
                   "pc_oi": round(oi_p / oi_c, 4) if oi_c > 0 and oi_p > 0 else None,
                   "pc_vol": round(vo_p / vo_c, 4) if vo_c > 0 and vo_p > 0 else None, "oi": oi_c + oi_p}
    except Exception as e:
        ERRORES.append(f"{t}: {type(e).__name__} {str(e)[:120]}")
        return t, None


ERRORES = []


def en_paralelo(fn, tickers, hilos=3, limite_seg=900):
    out, t0 = {}, time.time()
    with ThreadPoolExecutor(hilos) as ex:
        futuros = [ex.submit(fn, t) for t in tickers]
        for f in as_completed(futuros):
            try:
                t, d = f.result()
                out[t] = d
            except Exception:
                pass
            if time.time() - t0 > limite_seg:
                for g in futuros:
                    g.cancel()
                break
    return out


def toca_refrescar(e, hoy):
    if not e or not e.get("ev"):
        return True
    if not e.get("info") or all(v is None for v in e["info"].values()):
        return (hoy - dt.date.fromisoformat(e.get("act", "2000-01-01"))).days >= 1
    if (hoy - dt.date.fromisoformat(e.get("act", "2000-01-01"))).days >= 7:
        return True
    for ts, *_ in e["ev"]:                               # resultados de los últimos 4 días o de mañana
        d = dt.date.fromisoformat(ts[:10])
        if -4 <= (d - hoy).days <= 1:
            return (hoy - dt.date.fromisoformat(e.get("act", "2000-01-01"))).days >= 1
    return False


def actualizar_empresas(cache, tickers, hoy, todo=False, limite_seg=900, maximo=300):
    pend = [t for t in tickers if todo or toca_refrescar(cache.get(t), hoy)]
    pend = sorted(pend, key=lambda t: (bool((cache.get(t) or {}).get("ev")), (cache.get(t) or {}).get("act", "")))[:maximo]   # primero lo que falta
    print(f"Resultados y fundamentales: {len(pend)} valores por refrescar", flush=True)
    nuevos = en_paralelo(resultados_y_ficha, pend, limite_seg=limite_seg)
    for t, d in nuevos.items():
        viejo = cache.get(t) or {}
        if d.get("ev") is None and viejo.get("ev"):
            d["ev"] = viejo["ev"]                         # si falla la descarga, no se pierde lo que ya había
        if d.get("info") is None and viejo.get("info"):
            d["info"] = viejo["info"]
        cache[t] = d
    print(f"  refrescados {len(nuevos)}", flush=True)
    return cache


def foto_opciones(tickers, hoy, precios, limite_seg=900):
    f = en_paralelo(lambda t: opciones(t, hoy, precios.get(t)), tickers, limite_seg=limite_seg)
    print(f"Opciones: {sum(1 for v in f.values() if v)} de {len(tickers)} valores con datos", flush=True)
    if ERRORES:
        print(f"  {len(ERRORES)} errores, por ejemplo: {ERRORES[:3]}", flush=True)
    ERRORES.clear()
    return f
