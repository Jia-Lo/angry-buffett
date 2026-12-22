import sys, traceback, datetime as dt, time
sys.path.insert(0, "robot")
import oraculo_datos as od, yfinance as yf
hoy = dt.date.today()
for t in ["AAPL", "JPM", "KO"]:
    tk = yf.Ticker(t)
    try:
        ex = tk.options; print(t, "venc", ex[:6])
        v = [x for x in ex if 10 <= (dt.date.fromisoformat(x) - hoy).days <= 60]; print(" elegibles", v[:3])
        ch = tk.option_chain(v[0]); print(" chain", len(ch.calls), len(ch.puts))
    except Exception: traceback.print_exc()
    print(" opciones()", od.opciones(t, hoy, 300.0 if t != "KO" else 93.0))
    try:
        inf = tk.info; print(" info claves", len(inf or {}), (inf or {}).get("forwardPE"))
    except Exception: traceback.print_exc()
    print(" ficha", od.resultados_y_ficha(t)[1].get("info"))
