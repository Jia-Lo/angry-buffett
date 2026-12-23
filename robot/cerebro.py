"""El cerebro: simula 1.000 futuros de un mes para cada cartera.

Cómo funciona (Montecarlo con historial real + escenarios de la IA):
  1. Descarga un año de precios diarios reales (Yahoo Finance) de todo lo que tienen las carteras y del S&P 500.
  2. Cada futuro elige uno de los escenarios de data/cerebro/escenarios.json según su probabilidad.
  3. Para ese futuro, encadena 21 días sacados al azar del último año (en bloques de 5 días y los mismos días
     para todos los valores, para respetar cómo se mueven juntos) y les suma el efecto del escenario:
     el movimiento del mercado multiplicado por la beta de cada valor, más el extra de su sector o grupo.
  4. Así salen, para cada cartera: ganancia esperada, probabilidad de ganar y de batir al S&P 500,
     el peor 5 % de los casos y el abanico de caminos posibles.

No es una predicción: es una forma de medir el riesgo de cada cartera ante futuros razonables.
Uso: python robot/cerebro.py            (con internet, en GitHub Actions)
     python robot/cerebro.py --prueba   (sin internet, con precios inventados, solo para probar)
"""
import json
import os
import sys
import random
import datetime as dt
from zoneinfo import ZoneInfo

import numpy as np

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIR = os.path.join(BASE, "data", "cerebro")
N_FUTUROS = 1000
BLOQUE = 5
DERIVA_ANUAL = 0.07          # deriva neutra a largo plazo (para no proyectar las subidas del último año)
MAD = ZoneInfo("Europe/Madrid")
ETF_GRUPO = {"SPY": "sp500", "QQQ": "nasdaq", "TQQQ": "nasdaq", "QLD": "nasdaq", "SOXL": "tecnologia", "UPRO": "sp500",
             "SSO": "sp500", "IWM": "smallcaps", "TNA": "smallcaps", "VGK": "europa", "EEM": "emergentes", "VT": "globales",
             "GLD": "oro", "IAU": "oro", "AGG": "bonos", "TLT": "bonos", "DBC": "materias", "BTC-USD": "bitcoin"}
LETRA_GRUPO = {"q": "nasdaq", "p": "smallcaps", "e": "europa", "m": "emergentes"}


def cargar(p, d=None):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return d


def guardar(p, d):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, indent=1)
        f.write("\n")


def catalogo():
    out = {}
    try:
        with open(os.path.join(BASE, "agentes", "catalogo.txt"), encoding="utf-8") as f:
            for l in f:
                if not l.startswith("#") and l.count("|") == 3:
                    t, n, s, m = l.strip().split("|")
                    out[t] = (s, m)
    except Exception:
        pass
    u = cargar(os.path.join(BASE, "agentes", "universo.json"), {}) or {}
    for s in u.get("sectores", []):
        if s.get("etf"):
            ETF_GRUPO.setdefault(s["etf"], s["id"])
    return out


def carteras():
    """[(id, nombre, tipo, {ticker: peso}, efectivo_peso, capital_actual)]"""
    out = []
    fuentes = [("warren", "Little Warren", "warren", os.path.join(BASE, "data", "estado.json")),
               ("angry", "Angry Buffett", "angry", os.path.join(BASE, "data", "angry", "estado.json"))]
    dir_ag = os.path.join(BASE, "data", "agentes")
    if os.path.isdir(dir_ag):
        for aid in sorted(os.listdir(dir_ag)):
            cfg = cargar(os.path.join(dir_ag, aid, "config.json"), {}) or {}
            if cfg.get("pausado"):
                continue
            p = os.path.join(dir_ag, aid, "estado.json")
            if os.path.exists(p):
                fuentes.append((aid, None, "personal", p))
    for cid, nombre, tipo, p in fuentes:
        e = cargar(p)
        if not e:
            continue
        fx = e.get("eurusd_actual") or 1
        vals = {}
        for x in e.get("posiciones", []):
            v = x["acciones"] * x["precio_actual"] / (1 if x.get("moneda") == "EUR" else fx)
            vals[x["ticker"]] = vals.get(x["ticker"], 0) + v
        total = sum(vals.values()) + max(0, e.get("efectivo", 0))
        if total <= 0:
            continue
        out.append({"id": cid, "nombre": nombre or e.get("agente", {}).get("nombre", cid), "tipo": tipo,
                    "pesos": {t: v / total for t, v in vals.items()}, "efectivo": max(0, e.get("efectivo", 0)) / total,
                    "valor": round(total, 2)})
    return out


LIMITE_P5 = {"conservador": -6.0, "moderado": -9.0, "dinamico": -13.0, "agresivo": -22.0}
APALANCADOS = ["TQQQ", "SOXL", "UPRO", "TNA", "FAS", "TECL", "LABU"]
META_AGRESIVA = 0.10     # Angry Buffett: +10 % en el mes


def reglas(c, cat, u):
    """Universo permitido y límites de cada cartera (los mismos que ya cumplen al operar)."""
    etf_merc = [m["etf"] for m in u.get("mercados", [])]
    etf_sec = [x["etf"] for x in u.get("sectores", []) if x.get("etf")]
    if c["tipo"] == "warren":
        univ = [t for t, (sec, m) in cat.items() if set(m) & set("sq")] + etf_merc + etf_sec
        return {"univ": univ, "max_pos": 25, "ef_min": 10, "ef_max": 40, "pos": (4, 8), "p5": -10.0}
    if c["tipo"] == "angry":
        univ = [t for t, (sec, m) in cat.items() if set(m) & set("sqp")] + etf_merc + etf_sec + APALANCADOS + ["BTC-USD"]
        return {"univ": univ, "max_pos": 35, "ef_min": 0, "ef_max": 15, "pos": (2, 6), "p5": -35.0, "cripto_oro_max": 30, "modo": "agresivo"}
    sys.path.insert(0, os.path.join(BASE, "robot"))
    import agentes
    conf = (cargar(os.path.join(BASE, "data", "agentes", c["id"], "config.json"), {}) or {}).get("config") or {}
    if not conf:
        return None
    etfs, acciones, cripto = agentes.candidatos(conf, u)
    perf = u["perfiles"][conf.get("riesgo", "moderado")]
    return {"univ": [x[0] for x in etfs + acciones + cripto],
            "max_pos": float(conf.get("max_posicion_pct", perf["max_pos_def"])),
            "ef_min": max(float(perf["efectivo_min"]), float(conf.get("efectivo_min_pct", perf["efectivo_def"]))),
            "ef_max": 60, "pos": (3, max(4, int(perf["posiciones"]) + 2)),
            "p5": LIMITE_P5.get(conf.get("riesgo"), -12.0)}


def optimizar(F, MU, sp_final, univ, sector, nombres, r):
    """Busca la mejor cartera en los 1.000 futuros respetando las reglas de cada cartera.
    Dos hemisferios:
      · "agresivo" (Angry Buffett): primero exige una ganancia media positiva y mayor que la del S&P; entre las
        que cumplen, maximiza la probabilidad de ganar al menos un META_AGRESIVA en el mes, con apalancados,
        bitcoin y apuestas concentradas, aceptando un peor caso duro. Si ninguna cumple, la de mejor media.
      · "estratega" (resto): maximiza la probabilidad de batir al S&P 500 exigiendo una ganancia
        esperada positiva y mayor que la del S&P; si nada lo consigue, se protege con efectivo."""
    idx = list(dict.fromkeys(univ))
    if not idx:
        return None
    modo = r.get("modo", "estratega")
    sp_media = float(sp_final.mean())
    meta = META_AGRESIVA
    Fu = F[:, idx]
    # Varias formas de ordenar los candidatos (cada una da carteras distintas; se queda la mejor)
    if modo == "agresivo":
        suelo = max(0.0, sp_media)
        buenos = np.where(MU[idx] > suelo, 0.0, -10.0)        # los que restan de media, al final de la cola
        claves = [(Fu >= meta).mean(axis=0), MU[idx], np.percentile(Fu, 90, axis=0),
                  (Fu >= meta).mean(axis=0) + buenos, np.percentile(Fu, 90, axis=0) + buenos]
    else:
        vol = Fu.std(axis=0) + 1e-6
        claves = [MU[idx] - MU[idx].mean() * 0, MU[idx] / vol, (Fu > sp_final[:, None]).mean(axis=0)]
    mejor, mejor_clave = None, None
    for clave in claves:
        orden = [idx[i] for i in np.argsort(-clave, kind="stable")]
        for n in range(r["pos"][0], r["pos"][1] + 1):
            elegidos, por_sec = [], {}
            for j in orden:
                sct = sector(j)
                if por_sec.get(sct, 0) >= (3 if modo == "agresivo" else 2):
                    continue
                elegidos.append(j); por_sec[sct] = por_sec.get(sct, 0) + 1
                if len(elegidos) == n:
                    break
            if not elegidos:
                continue
            for ef in range(int(r["ef_min"]), int(r["ef_max"]) + 1, 5):
                inv = (100 - ef) / 100
                w = np.full(len(elegidos), min(inv / len(elegidos), r["max_pos"] / 100))
                if modo != "agresivo":
                    w = np.where(MU[elegidos] > 0, w, 0.0)      # lo que no rinde de media, a efectivo
                if w.sum() == 0:
                    continue
                if r.get("cripto_oro_max"):
                    co = [i for i, j in enumerate(elegidos) if nombres[j] in ("BTC-USD", "GLD")]
                    if co and w[co].sum() > r["cripto_oro_max"] / 100:
                        w[co] *= (r["cripto_oro_max"] / 100) / w[co].sum()
                final = F[:, elegidos] @ w
                p5 = float(np.percentile(final, 5)) * 100
                if p5 < r["p5"]:
                    continue
                m = float(final.mean())
                batir = float((final > sp_final).mean())
                p_meta = float((final >= meta).mean())
                if modo == "agresivo":
                    # La media tiene que cumplir en los futuros simulados y también en el cálculo exacto (sin suerte del sorteo)
                    media = min(m, float(MU[elegidos] @ w))
                    cumple = media > max(0.0, sp_media)
                    k = (1, p_meta, media) if cumple else (0, media, p_meta)
                else:
                    k = (1 if m > max(0.0, sp_media) else 0, batir, m)   # primero: positiva y por encima del S&P
                if mejor_clave is None or k > mejor_clave:
                    mejor_clave = k
                    mejor = {"modo": modo, "cumple": bool(k[0]), "esperado_pct": round(m * 100, 2), "p5_pct": round(p5, 2),
                             "p95_pct": round(float(np.percentile(final, 95)) * 100, 2),
                             "prob_ganar": round(float((final > 0).mean()), 3), "prob_batir_sp": round(batir, 3),
                             "prob_meta": round(p_meta, 3), "meta_pct": round(meta * 100),
                             "efectivo_pct": round(100 - float(w.sum()) * 100, 1), "_idx": list(elegidos), "_w": w.copy(),
                             "pesos": [[nombres[j], round(float(x) * 100, 1)] for j, x in sorted(zip(elegidos, w), key=lambda z: -z[1]) if x > 0]}
    if mejor is None:   # nada cumple el peor caso: todo lo posible en efectivo
        mejor = {"modo": modo, "cumple": False, "esperado_pct": 0.0, "p5_pct": 0.0, "p95_pct": 0.0, "prob_ganar": 0.0, "prob_meta": 0.0, "meta_pct": round(meta * 100),
                 "prob_batir_sp": round(float((sp_final < 0).mean()), 3), "efectivo_pct": 100.0, "pesos": []}
    return mejor


def historial(tickers, prueba=False):
    """Matriz de rentabilidades diarias (días × tickers) del último año, mismos días para todos."""
    tickers = sorted(set(tickers))
    if prueba:
        rng = np.random.default_rng(7)
        n = 250
        mercado = rng.normal(0.0004, 0.011, n)
        cols = {}
        for i, t in enumerate(tickers):
            beta = 1.0 if t == "SPY" else (2.8 if t.startswith("TQ") else 0.3 if t in ("GLD", "AGG") else 1.6 if t == "BTC-USD" else 1.2)
            cols[t] = beta * mercado + rng.normal(0, 0.012 if t != "BTC-USD" else 0.03, n)
        return tickers, np.column_stack([cols[t] for t in tickers])
    import yfinance as yf
    h = yf.download(tickers, period="1y", interval="1d", auto_adjust=True, progress=False, threads=True)["Close"]
    if hasattr(h, "columns"):
        h = h.ffill()   # el bitcoin cotiza en fin de semana: se alinea con los días de bolsa
        h = h[[t for t in tickers if t in h.columns and h[t].notna().sum() > 120]]
        r = h.pct_change().dropna(how="all").fillna(0.0)
        r = r[r.index.dayofweek < 5]
        return list(r.columns), r.to_numpy()
    raise RuntimeError("Sin datos de precios")


def grupo(t, cat):
    if t in ETF_GRUPO:
        return ETF_GRUPO[t], None
    s, m = cat.get(t, (None, ""))
    g = next((LETRA_GRUPO[c] for c in m if c in LETRA_GRUPO), None)
    return s, g


def _foto_dia(esc, out, orc):
    """Lo justo de cada noche para poder compararla con la siguiente."""
    return {
        "fecha": out["escenarios_fecha"], "sp500": out["sp500"]["esperado_pct"], "regimen": orc.get("regimen"), "grifo": out["oraculo"]["grifo"],
        "escenarios": {e["id"]: {"nombre": e["nombre"], "p": e["probabilidad"]} for e in out["escenarios"]},
        "carteras": {c["id"]: {"nombre": c["nombre"], "modo": c["propuesta"]["modo"], "cumple": c["propuesta"].get("cumple", True), "valores": [t for t, _ in c["propuesta"]["pesos"]],
                               "efectivo": c["propuesta"]["efectivo_pct"], "prob": c["propuesta"]["prob_meta" if c["propuesta"]["modo"] == "agresivo" else "prob_batir_sp"]}
                     for c in out["carteras"] if c.get("propuesta")},
    }


def comparar(hoy, ayer, esc):
    """Qué ha cambiado, por qué y a quién afecta, en frases cortas. Solo con datos: aquí no se inventa nada."""
    pc = lambda x: f"{x * 100:.0f} %"
    top = max(hoy["escenarios"].values(), key=lambda e: e["p"])
    ficha = max(esc["escenarios"], key=lambda e: e.get("probabilidad", 0))
    ahora = f"Lo que ve más probable: «{top['nombre']}» ({pc(top['p'])})."
    aviso = [f"Aviso: ninguna cartera agresiva sale rentable de media para {c['nombre']}. Le propone la menos mala."
             for c in hoy["carteras"].values() if c["modo"] == "agresivo" and not c.get("cumple", True)]
    if not ayer:
        return {"cambios": aviso + ["Es la primera noche guardada: mañana se podrá comparar.", ahora], "porque": ficha.get("resumen", ""), "carteras": []}
    cambios = []
    for i, e in hoy["escenarios"].items():
        a = ayer["escenarios"].get(i)
        if a is None:
            cambios.append((e["p"], f"Escenario nuevo: «{e['nombre']}» ({pc(e['p'])})."))
        elif abs(e["p"] - a["p"]) >= 0.03:
            cambios.append((abs(e["p"] - a["p"]), f"«{e['nombre']}» {'sube' if e['p'] > a['p'] else 'baja'} del {pc(a['p'])} al {pc(e['p'])}."))
    cambios += [(a["p"], f"Ya no cuenta con «{a['nombre']}».") for i, a in ayer["escenarios"].items() if i not in hoy["escenarios"]]
    cambios = [t for _, t in sorted(cambios, key=lambda x: -x[0])[:3]]
    if hoy.get("grifo") != ayer.get("grifo"):
        cambios.append(f"La influencia del equipo de IAs pasa del {pc(ayer.get('grifo') or 0)} al {pc(hoy.get('grifo') or 0)}.")
    if hoy.get("regimen") != ayer.get("regimen") and hoy.get("regimen"):
        cambios.append(f"El mercado pasa de «{ayer.get('regimen')}» a «{hoy['regimen']}».")
    afecta = []
    for i, c in hoy["carteras"].items():
        a = ayer["carteras"].get(i)
        if not a:
            continue
        entra, sale = [t for t in c["valores"] if t not in a["valores"]], [t for t in a["valores"] if t not in c["valores"]]
        if entra or sale or abs(c["prob"] - a["prob"]) >= 0.02:
            afecta.append({"nombre": c["nombre"], "entra": entra, "sale": sale, "modo": c["modo"], "antes": a["prob"], "ahora": c["prob"]})
    afecta.sort(key=lambda x: (x["nombre"] not in ("Little Warren", "Angry Buffett"), -len(x["entra"]) - len(x["sale"])))
    return {"cambios": aviso + (cambios or ["Sin cambios importantes desde la última noche."]) + [ahora], "porque": ficha.get("resumen", ""), "carteras": afecta}


def resumen_diario(esc, out, orc):
    """data/cerebro/resumen.json: compara esta noche con la anterior (guarda las últimas 10)."""
    p = os.path.join(DIR, "resumen.json")
    dias = [d for d in (cargar(p, {}) or {}).get("dias", []) if d["foto"]["fecha"] != out["escenarios_fecha"]]
    dias.sort(key=lambda d: d["foto"]["fecha"])
    foto = _foto_dia(esc, out, orc)
    dias.append({"foto": foto, **comparar(foto, dias[-1]["foto"] if dias else None, esc)})
    guardar(p, {"nota": "Lo escribe robot/cerebro.py: qué ha cambiado respecto a la noche anterior, por qué y a qué carteras afecta.",
                "generado": out["generado"], "dias": dias[-10:]})


def simular(prueba=False):
    esc = cargar(os.path.join(DIR, "escenarios.json"))
    if not esc or not esc.get("escenarios"):
        print("No hay escenarios: no simulo")
        return None
    escenarios = esc["escenarios"]
    probs = np.array([max(0.0, float(e.get("probabilidad", 0))) for e in escenarios])
    probs = probs / probs.sum()
    H = int(esc.get("horizonte_dias", 21))
    cat = catalogo()
    carts = carteras()
    u = cargar(os.path.join(BASE, "agentes", "universo.json"), {}) or {}
    reg = {c["id"]: reglas(c, cat, u) for c in carts}
    todos = {"SPY"} | {t for c in carts for t in c["pesos"]} | {t for r in reg.values() if r for t in r["univ"]}
    tickers, R = historial(todos, prueba)
    col = {t: i for i, t in enumerate(tickers)}
    if "SPY" not in col:
        raise RuntimeError("Falta el S&P 500 en el historial")
    # Rentabilidad neutra: quito la media histórica y pongo una deriva razonable igual para todos
    R = R - R.mean(axis=0) + DERIVA_ANUAL / 252
    spy = R[:, col["SPY"]]
    var = spy.var() or 1e-9
    beta = np.array([np.cov(R[:, j], spy)[0, 1] / var for j in range(len(tickers))])
    # Efecto de cada escenario en cada valor (en % del mes → por día)
    efecto = np.zeros((len(escenarios), len(tickers)))
    for k, e in enumerate(escenarios):
        ef = e.get("efectos", {})
        for t, j in col.items():
            s, g = grupo(t, cat)
            extra = ef.get(s, 0.0) + (ef.get(g, 0.0) if g else 0.0)
            if t in ETF_GRUPO and abs(beta[j]) > 1.3:   # ETF apalancado: también multiplica el extra
                extra *= abs(beta[j])
            if t == "SPY":
                extra = 0.0
            efecto[k, j] = (beta[j] * ef.get("mercado", 0.0) + extra) / 100.0 / H
    # Futuros: escenario + días al azar en bloques
    rng = np.random.default_rng(int(dt.date.today().strftime("%Y%m%d")))
    n_dias = R.shape[0]
    elegido = rng.choice(len(escenarios), size=N_FUTUROS, p=probs)
    caminos = np.empty((N_FUTUROS, H, len(tickers)), dtype=np.float32)
    for i in range(N_FUTUROS):
        dias = []
        while len(dias) < H:
            ini = rng.integers(0, max(1, n_dias - BLOQUE))
            dias.extend(range(ini, min(n_dias, ini + BLOQUE)))
        caminos[i] = R[dias[:H]] + efecto[elegido[i]]
    acumulado = np.cumprod(1 + caminos, axis=1)          # futuros × días × valores
    F = acumulado[:, -1, :] - 1                           # futuros × valores
    MU = DERIVA_ANUAL / 252 * H + (probs[:, None] * efecto).sum(axis=0) * H   # esperanza exacta de cada valor
    sp_final = acumulado[:, -1, col["SPY"]] - 1
    # El oráculo (7 IAs + su cerebro): lo que espera de más o de menos de cada valor, multiplicado por el grifo.
    # Solo para el hemisferio estratega; Angry Buffett sigue con su método.
    orc = cargar(os.path.join(BASE, "data", "oraculo", "cerebro.json"), {}) or {}
    grifo = float(orc.get("grifo") or 0)
    delta = np.zeros(len(tickers))
    for t, x in (orc.get("delta_mes_pct") or {}).items():
        if t in col:
            delta[col[t]] = float(x) / 100 * grifo
    F_e, MU_e = F + delta[None, :], MU + delta
    print(f"Oráculo: grifo {grifo*100:.0f} %, ajuste en {int((delta != 0).sum())} valores")

    resultados = []
    for c in carts:
        w = np.zeros(len(tickers))
        cubierto = 0.0
        for t, p in c["pesos"].items():
            if t in col:
                w[col[t]] += p
                cubierto += p
        sin_datos = round(sum(c["pesos"].values()) - cubierto, 4)
        efectivo = 1 - w.sum()                                    # efectivo + lo que no tiene historial (quieto)
        camino = efectivo + acumulado @ w                         # futuros × días (valor relativo)
        final = camino[:, -1] - 1
        abanico = {q: [round(float(x) * 100 - 100, 2) for x in np.percentile(camino, q, axis=0)] for q in (5, 25, 50, 75, 95)}
        por_esc = []
        for k, e in enumerate(escenarios):
            m = elegido == k
            por_esc.append({"id": e["id"], "futuros": int(m.sum()),
                            "media_pct": round(float(final[m].mean()) * 100, 2) if m.any() else None})
        r = reg.get(c["id"])
        prop = None
        if r:
            sector = lambda j: grupo(tickers[j], cat)[0] or tickers[j]
            usa_oraculo = r.get("modo", "estratega") != "agresivo"
            prop = optimizar(F_e if usa_oraculo else F, MU_e if usa_oraculo else MU, sp_final, [col[t] for t in dict.fromkeys(r["univ"]) if t in col and t != "SPY" or (t == "SPY" and t in r["univ"])],
                             sector, tickers, r)
            if prop:
                prop["limite_p5"] = r["p5"]
                if prop.get("_idx"):
                    cp = (1 - prop["_w"].sum()) + acumulado[:, :, prop["_idx"]] @ prop["_w"]
                    prop["abanico"] = {q: [round(float(x) * 100 - 100, 2) for x in np.percentile(cp, q, axis=0)] for q in (5, 50, 95)}
                prop.pop("_idx", None); prop.pop("_w", None)
        resultados.append({
            "propuesta": prop,
            "id": c["id"], "nombre": c["nombre"], "tipo": c["tipo"], "valor": c["valor"],
            "efectivo_pct": round(c["efectivo"] * 100, 1), "sin_historial_pct": round(sin_datos * 100, 1),
            "esperado_pct": round(float(final.mean()) * 100, 2),
            "mediana_pct": round(float(np.median(final)) * 100, 2),
            "p5_pct": round(float(np.percentile(final, 5)) * 100, 2),
            "p95_pct": round(float(np.percentile(final, 95)) * 100, 2),
            "prob_ganar": round(float((final > 0).mean()), 3),
            "prob_batir_sp": round(float((final > sp_final).mean()), 3),
            "abanico": abanico,
            "por_escenario": por_esc,
        })
    resultados.sort(key=lambda x: (x["propuesta"] or {}).get("esperado_pct", x["esperado_pct"]), reverse=True)
    sp = {"esperado_pct": round(float(sp_final.mean()) * 100, 2), "p5_pct": round(float(np.percentile(sp_final, 5)) * 100, 2),
          "p95_pct": round(float(np.percentile(sp_final, 95)) * 100, 2),
          "abanico": {q: [round(float(x) * 100 - 100, 2) for x in np.percentile(acumulado[:, :, col["SPY"]], q, axis=0)] for q in (5, 50, 95)}}
    # Lo que el cerebro ve mejor y peor (de lo que tienen las carteras), ganancia esperada del mes
    esperado_valor = (acumulado[:, -1, :] - 1).mean(axis=0)
    ranking_valores = sorted(((t, round(float(esperado_valor[j]) * 100, 2)) for t, j in col.items() if t != "SPY"),
                             key=lambda x: -x[1])
    out = {
        "nota": "Lo escribe robot/cerebro.py. Simulación de Montecarlo: no es una predicción ni un consejo de inversión.",
        "generado": dt.datetime.now(MAD).strftime("%Y-%m-%d %H:%M"),
        "escenarios_fecha": esc.get("fecha"),
        "futuros": N_FUTUROS, "horizonte_dias": H, "dias_historial": int(n_dias), "valores": len(tickers),
        "prueba": bool(prueba),
        "escenarios": [{"id": e["id"], "nombre": e["nombre"], "probabilidad": round(float(probs[k]), 3),
                        "futuros": int((elegido == k).sum())} for k, e in enumerate(escenarios)],
        "sp500": sp,
        "carteras": resultados,
        "oraculo": {"fecha": orc.get("fecha"), "grifo": round(grifo, 3), "motivo": orc.get("grifo_motivo"), "valores_ajustados": int((delta != 0).sum()),
                    "nota": "El hemisferio estratega usa además lo que espera el cerebro del oráculo, multiplicado por el grifo. Angry Buffett no."},
        "valores_mejor": ranking_valores[:6],
        "valores_peor": ranking_valores[-6:][::-1],
    }
    guardar(os.path.join(DIR, "simulacion.json"), out)
    if not prueba:
        try:
            resumen_diario(esc, out, orc)
        except Exception as e:
            print("No se pudo escribir el resumen diario:", e)
    print(f"Cerebro: {N_FUTUROS} futuros × {len(carts)} carteras × {len(tickers)} valores ({n_dias} días de historial)")
    return out


if __name__ == "__main__":
    simular(prueba="--prueba" in sys.argv)
