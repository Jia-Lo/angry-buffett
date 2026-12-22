"""Sonda temporal: comprueba qué datos da Yahoo Finance para opciones, resultados y fundamentales (se borrará)."""
import time, json, yfinance as yf, pandas as pd
T = ["AAPL", "NVDA", "JPM", "XOM", "ASML", "TSM", "BABA", "CROX", "SAP", "NVO", "KO", "PLTR"]
t0 = time.time()
for t in T:
    a = time.time(); tk = yf.Ticker(t); out = {"t": t}
    try:
        ex = tk.options; out["vencimientos"] = list(ex[:4])
        if ex:
            ch = tk.option_chain(ex[min(1, len(ex) - 1)])
            out["calls"], out["puts"] = len(ch.calls), len(ch.puts)
            out["cols"] = list(ch.calls.columns)[:14]
    except Exception as e: out["opc_err"] = str(e)[:80]
    try:
        ed = tk.get_earnings_dates(limit=12)
        out["ed"] = None if ed is None else ed.reset_index().astype(str).head(6).values.tolist()
        out["ed_cols"] = None if ed is None else list(ed.columns)
    except Exception as e: out["ed_err"] = str(e)[:80]
    try:
        inf = tk.info
        out["info"] = {k: inf.get(k) for k in ["trailingPE", "forwardPE", "priceToBook", "returnOnEquity", "profitMargins", "debtToEquity", "earningsGrowth", "revenueGrowth", "recommendationMean", "targetMeanPrice", "numberOfAnalystOpinions", "currentPrice", "sector"]}
    except Exception as e: out["info_err"] = str(e)[:80]
    out["seg"] = round(time.time() - a, 2)
    print(json.dumps(out, default=str)[:1500], flush=True)
print("total", round(time.time() - t0, 1))
m = yf.download(["^TNX", "^IRX", "DX-Y.NYB", "CL=F", "GC=F", "HYG", "LQD", "^VIX"], period="5y", progress=False, auto_adjust=True)["Close"]
print(m.notna().sum().to_dict(), m.index[0])
