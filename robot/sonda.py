import sys, datetime as dt, time
sys.path.insert(0, "robot")
import oraculo_datos as od, yfinance as yf
hoy = dt.date.today()
T = ["AAPL", "JPM", "KO", "XOM", "NVDA", "MSFT", "PEP", "T", "VZ", "INTC", "AMD", "META", "GOOGL", "AMZN", "WMT", "CVX"]
h = yf.download(T + ["^GSPC"], period="5y", progress=False, auto_adjust=True, threads=True)["Close"]
px = {t: float(h[t].dropna().iloc[-1]) for t in T}
t0 = time.time(); f = od.foto_opciones(T, hoy, px, limite_seg=300); print("hilos3", sum(1 for v in f.values() if v), round(time.time() - t0, 1))
import traceback
def op_dbg(t):
    try:
        tk = yf.Ticker(t); ex = tk.options; return t, len(ex)
    except Exception as e:
        return t, repr(e)[:200]
print(od.en_paralelo(op_dbg, T[:6]))
r = od.en_paralelo(od.resultados_y_ficha, T[:8]); print("fichas", sum(1 for v in r.values() if v.get("info") and v["info"].get("forwardPE")))
