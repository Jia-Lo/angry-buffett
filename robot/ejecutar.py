"""
Robot de mercado de Little Warren (v2, cartera en euros).

Little Warren (la IA) deja órdenes y ajustes en data/ordenes.json.
Este robot los ejecuta al precio REAL de Yahoo Finance, convierte a euros con
el cambio EUR/USD real y vigila stops y objetivos cada 15 minutos.

Modos:
  hora    -> si Wall Street está abierto: ejecuta órdenes pendientes, aplica
             ajustes, vigila stop-loss / objetivos con precio en vivo y
             guarda un punto intradía.
  cierre  -> valora al cierre, vigila stops/objetivos y guarda el punto diario
             y las series de precios para las gráficas.
  forzar  -> revisión manual: valora y vigila stops, pero NO ejecuta órdenes
             (las órdenes solo se ejecutan con Wall Street abierto, como en un bróker real).
"""
import json
import os
import sys
import datetime as dt
from zoneinfo import ZoneInfo

import urllib.request

import yfinance as yf

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CARTERAS = [
    (os.path.join(BASE, "data", "estado.json"), os.path.join(BASE, "data", "ordenes.json")),
    (os.path.join(BASE, "data", "angry", "estado.json"), os.path.join(BASE, "data", "angry", "ordenes.json")),
    # El gemelo de Little Warren que no ve el Cerebro (prueba con y sin): opera igual, pero no sale en ranking ni avisos
    (os.path.join(BASE, "data", "gemelo", "estado.json"), os.path.join(BASE, "data", "gemelo", "ordenes.json")),
]
PRE = os.path.join(BASE, "data", "precios.json")
CONTROL = os.path.join(BASE, "data", "control.json")   # parada de emergencia (la cambia Administración)
NY = ZoneInfo("America/New_York")
MAD = ZoneInfo("Europe/Madrid")
INDICE, FX = "^GSPC", "EURUSD=X"
_cache = {}
HORA_PRECIO = {}      # ticker -> hora exacta de la cotización usada (auditoría)
AVISOS = []           # mensajes para el móvil (ntfy)
FRESCURA_MIN = 15     # un precio en vivo con más de 15 minutos se descarta
MIN_SESIONES = 5      # una cartera hecha a mano entra en las clasificaciones a partir de 5 sesiones


def cargar(p, defecto=None):
    if not os.path.exists(p):
        return defecto
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def guardar(p, d):
    with open(p, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, indent=2)
        f.write("\n")


def coma(x, d=2):
    return f"{x:.{d}f}".replace(".", ",")


def r2(x):
    return round(float(x), 2)


def historia(t, **kw):
    """Pide datos a Yahoo con 3 intentos: un fallo puntual no hace perder la revisión."""
    import time
    for intento in range(3):
        try:
            h = yf.Ticker(t).history(auto_adjust=False, **kw).dropna(subset=["Close"])
            if not h.empty or intento == 2:
                return h
        except Exception as e:
            print(f"Yahoo falló con {t} (intento {intento + 1}): {e}")
        time.sleep(2 * (intento + 1))
    return yf.Ticker(t).history(auto_adjust=False, **kw).iloc[0:0]


def precargar_vivo(tickers):
    """Una sola petición a Yahoo para todos los valores (más rápido y gasta menos)."""
    try:
        d = yf.download(sorted(set(tickers)), period="1d", interval="1m", group_by="ticker",
                        auto_adjust=False, progress=False, threads=True)
    except Exception as e:
        print("Descarga conjunta fallida, se pedirá valor a valor:", e)
        return
    for t in set(tickers):
        try:
            h = (d[t] if len(set(tickers)) > 1 else d).dropna(subset=["Close"])
        except Exception:
            continue
        if h.empty:
            continue
        ts = h.index[-1].tz_convert(NY)
        _cache[t] = (round(float(h["Close"].iloc[-1]), 4), ts)
        if dt.datetime.now(NY) - ts > dt.timedelta(minutes=FRESCURA_MIN) and t != "SPY":
            _cache[t] = (None, ts)
        else:
            HORA_PRECIO[t] = ts.strftime("%Y-%m-%d %H:%M") + " (Nueva York)"


def ultimo_cierre(t):
    h = historia(t, period="10d", interval="1d")
    if h.empty:
        return None, None
    i = h.index[-1]
    fecha = (i.tz_convert(NY) if i.tzinfo else i).date().isoformat()
    HORA_PRECIO[t] = f"cierre del {fecha}"
    return round(float(h["Close"].iloc[-1]), 4), fecha


def precio_vivo(t):
    if t in _cache:
        return _cache[t]
    h = historia(t, period="1d", interval="1m")
    res = (None, None) if h.empty else (round(float(h["Close"].iloc[-1]), 4), h.index[-1].tz_convert(NY))
    if res[1] is not None:
        edad = dt.datetime.now(NY) - res[1]
        if edad > dt.timedelta(minutes=FRESCURA_MIN) and t != "SPY":
            print(f"Precio de {t} descartado: tiene {int(edad.total_seconds() // 60)} min de antigüedad")
            res = (None, res[1])
        else:
            HORA_PRECIO[t] = res[1].strftime("%Y-%m-%d %H:%M") + " (Nueva York)"
    _cache[t] = res
    return res


def mercado_abierto():
    _, ts = precio_vivo("SPY")
    if ts is None:
        return False
    ahora = dt.datetime.now(NY)
    return ts.date() == ahora.date() and (ahora - ts) < dt.timedelta(minutes=FRESCURA_MIN)


def precio(t, vivo):
    return precio_vivo(t)[0] if vivo else ultimo_cierre(t)[0]


def ahora_mad():
    return dt.datetime.now(MAD)


def nuevo_id(est):
    return max([o["id"] for o in est["operaciones"]] + [0]) + 1


def registrar(est, **kw):
    a = ahora_mad()
    op = {"id": nuevo_id(est), "fecha": a.strftime("%Y-%m-%d"), "hora": a.strftime("%H:%M"),
          "fuente": "Yahoo Finance", "precio_hora": HORA_PRECIO.get(kw.get("ticker"), ""), **kw}
    est["operaciones"].append(op)
    quien = est.get("agente", {}).get("nombre", "")
    if op["tipo"] == "COMPRA":
        txt = f"Compra {op['ticker']}: {coma(op['acciones'], 4 if op['ticker'].endswith('-USD') else 2)} a {coma(op['precio'])} $ ({coma(op['importe'])} €)"
    else:
        extra = {"stop": " por STOP", "objetivo": " por OBJETIVO"}.get(op.get("automatica") or "", "")
        txt = f"Vende {op['ticker']}{extra}: {coma(op['precio'])} $, resultado {'+' if op['resultado'] >= 0 else ''}{coma(op['resultado'])} €"
    if not est.get("agente", {}).get("gemelo"):
        AVISOS.append((quien, txt, bool(op.get("automatica"))))
    return op


def niveles(pos):
    """Recalcula precios de stop y objetivo (en dólares, sobre el precio de la acción)."""
    pm = pos["precio_medio"]
    stop_base = pm * (1 + pos.get("stop_pct", -8) / 100)
    if pos.get("tp_tomado"):
        stop_base = max(stop_base, pm)  # tras recoger beneficios, el stop no baja de la entrada
    if pos.get("trailing"):
        stop_base = max(stop_base, pos.get("precio_max", pm) * (1 + pos.get("stop_pct", -8) / 100))
    pos["stop_precio"] = round(max(stop_base, pos.get("stop_precio", 0) if pos.get("trailing") else 0), 4)
    pos["objetivo_precio"] = round(pm * (1 + pos.get("objetivo_pct", 15) / 100), 4)


def comision(est):
    return float(est.get("agente", {}).get("comision_eur", 1.0))


def comprar(est, o, p, fx, tipo_precio):
    com = comision(est)
    importe = min(float(o["importe"]), est["efectivo"] - com)
    if importe < 10 or not p:
        return None
    p_eur = p / fx
    acciones = round(importe / p_eur, 4)
    importe = r2(acciones * p_eur)
    est["efectivo"] = r2(est["efectivo"] - importe - com)
    est["comisiones"] = r2(est.get("comisiones", 0) + com)
    pos = next((x for x in est["posiciones"] if x["ticker"] == o["ticker"]), None)
    if pos:
        tot = pos["acciones"] + acciones
        pos["precio_medio"] = round((pos["acciones"] * pos["precio_medio"] + acciones * p) / tot, 4)
        pos["coste_eur"] = r2(pos["coste_eur"] + importe + com)
        pos["precio_medio_eur"] = round(pos["coste_eur"] / tot, 4)
        pos["acciones"] = round(tot, 4)
    else:
        pos = {
            "ticker": o["ticker"], "nombre": o.get("nombre", o["ticker"]), "sector": o.get("sector", ""),
            "acciones": acciones, "precio_medio": p, "precio_medio_eur": round((importe + com) / acciones, 4), "coste_eur": r2(importe + com),
            "precio_max": p, "stop_pct": o.get("stop_pct", -8), "objetivo_pct": o.get("objetivo_pct", 15),
            "trailing": bool(o.get("trailing", False)), "tp_tomado": False,
            "fecha_compra": ahora_mad().date().isoformat(), "estrategia": o.get("estrategia", ""),
            "tesis": o.get("tesis") or o.get("motivo", []), "prevision": o.get("prevision", ""),
            "catalizador": o.get("catalizador", {}),
        }
        est["posiciones"].append(pos)
    pos["precio_actual"] = p
    niveles(pos)
    return registrar(est, tipo="COMPRA", ticker=o["ticker"], nombre=pos["nombre"], acciones=acciones,
                     precio=p, precio_eur=round(p_eur, 4), eurusd=fx, importe=importe, comision=com,
                     precio_tipo=tipo_precio, estrategia=o.get("estrategia", ""), motivo=o.get("motivo", []))


def vender(est, o, p, fx, tipo_precio, automatica=None):
    pos = next((x for x in est["posiciones"] if x["ticker"] == o["ticker"]), None)
    if not pos or not p:
        return None
    pedir = o.get("acciones", "todo")
    if pedir == "todo":
        acc = pos["acciones"]
    elif pedir == "mitad":
        acc = round(pos["acciones"] / 2, 4)
    else:
        acc = min(float(pedir), pos["acciones"])
    acc = round(acc, 4)
    com = comision(est)
    importe = r2(acc * p / fx)
    coste = r2(acc * pos["precio_medio_eur"])
    resultado = r2(importe - com - coste)
    est["efectivo"] = r2(est["efectivo"] + importe - com)
    est["comisiones"] = r2(est.get("comisiones", 0) + com)
    pos["acciones"] = round(pos["acciones"] - acc, 4)
    pos["coste_eur"] = r2(pos["precio_medio_eur"] * pos["acciones"])
    if pos["acciones"] <= 0.0001:
        est["posiciones"].remove(pos)
    return registrar(est, tipo="VENTA", ticker=o["ticker"], nombre=pos["nombre"], acciones=acc, precio=p,
                     precio_eur=round(p / fx, 4), eurusd=fx, importe=importe, comision=com, precio_compra=pos["precio_medio"],
                     resultado=resultado, resultado_pct=round(resultado / coste * 100, 2) if coste else 0,
                     precio_tipo=tipo_precio, automatica=automatica,
                     estrategia=o.get("estrategia", "Gestión del riesgo" if automatica else ""),
                     motivo=o.get("motivo", []))


def vigilar(est, pos, p, fx, tipo_precio, log):
    """Stop-loss, objetivo y trailing: las ventas automáticas."""
    pos["precio_max"] = max(pos.get("precio_max", p), p)
    niveles(pos)
    var = (p / pos["precio_medio"] - 1) * 100
    if p <= pos["stop_precio"]:
        ganando = p >= pos["precio_medio"]
        motivo = ([f"{pos['ticker']} toca mi stop de protección en {coma(pos['stop_precio'])} $.",
                   f"Salgo con un {'+' if var >= 0 else ''}{coma(var, 1)} %: el stop subió para blindar lo ganado.",
                   "Beneficio asegurado. Que lo disfrute el siguiente."] if ganando else
                  [f"Salta mi stop-loss: {pos['ticker']} cae un {coma(abs(var), 1)} % desde mi compra.",
                   "Mi regla de oro: una pérdida pequeña no se convierte en una grande.",
                   "Acepto el error, vendo y libero el dinero para una idea mejor."])
        op = vender(est, {"ticker": pos["ticker"], "acciones": "todo", "motivo": motivo}, p, fx, tipo_precio, "stop")
        if op:
            log.append(f"STOP {pos['ticker']} a {p}")
        return
    if not pos.get("tp_tomado") and p >= pos["objetivo_precio"]:
        op = vender(est, {"ticker": pos["ticker"], "acciones": "mitad", "motivo": [
            f"{pos['ticker']} alcanza mi objetivo (+{pos['objetivo_pct']} %): vendo la mitad y cobro.",
            "La otra mitad sigue dentro por si la subida continúa.",
            "Subo el stop a mi precio de entrada y lo hago dinámico: ya no puedo perder en esta idea.",
        ]}, p, fx, tipo_precio, "objetivo")
        if op:
            pos["tp_tomado"] = True
            pos["trailing"] = True
            niveles(pos)
            log.append(f"OBJETIVO {pos['ticker']} a {p}")


def aplicar_ajustes(est, ords, log):
    for a in ords.get("ajustes", []):
        pos = next((x for x in est["posiciones"] if x["ticker"] == a.get("ticker")), None)
        if not pos:
            continue
        for k in ("stop_pct", "objetivo_pct", "trailing", "tesis", "prevision", "catalizador"):
            if k in a:
                pos[k] = a[k]
        if "stop_pct" in a:
            pos["stop_precio"] = 0  # recalcular desde cero con el nuevo porcentaje
        niveles(pos)
        log.append(f"AJUSTE {pos['ticker']}")
    ords["ajustes"] = []


def compras_pausadas():
    """Parada de emergencia: con ella activada no se compra nada; las ventas y los stops siguen."""
    return bool((cargar(CONTROL, {}) or {}).get("compras_pausadas"))


def ejecutar_ordenes(est, ords, vivo, fx, log):
    restantes = []
    sin_compras = compras_pausadas()
    hoy = ahora_mad().date()
    for o in sorted(ords.get("pendientes", []), key=lambda x: 0 if x["tipo"] == "VENTA" else 1):
        creada = dt.date.fromisoformat(o.get("creada", hoy.isoformat()))
        if (hoy - creada).days > 5:
            ords.setdefault("caducadas", []).append(o)
            continue
        if o["tipo"] == "COMPRA" and sin_compras:
            restantes.append(o)  # se queda en cola hasta que se reanuden las compras
            continue
        p = precio(o["ticker"], vivo)
        if p is None:
            restantes.append(o)
            continue
        if o["tipo"] == "COMPRA" and o.get("limite") and p > float(o["limite"]):
            restantes.append(o)  # orden limitada: espera a que el precio baje
            continue
        tipo = "mercado" if vivo else "último cierre"
        op = comprar(est, o, p, fx, tipo) if o["tipo"] == "COMPRA" else vender(est, o, p, fx, tipo)
        if op:
            log.append(f"{op['tipo']} {op['ticker']} {op['acciones']} a {p}")
    ords["pendientes"] = restantes


def valor_total(est, fx):
    return r2(est["efectivo"] + sum(p["acciones"] * p["precio_actual"] / fx for p in est["posiciones"]))


def actualizar_series(estados):
    pre = cargar(PRE, {}) or {}
    tickers = {INDICE}
    for est in estados:
        tickers |= {p["ticker"] for p in est["posiciones"]} | {v["ticker"] for v in est.get("vigilancia", [])}
    for t in tickers:
        try:
            h = historia(t, period="3mo", interval="1d")
            pre[t] = [[i.date().isoformat(), round(float(c), 2)] for i, c in zip(h.index, h["Close"])]
        except Exception:
            pass
    pre = {k: v for k, v in pre.items() if k in tickers}
    guardar(PRE, pre)


def enviar_aviso(titulo, mensaje, prioridad=3, etiquetas=None):
    tema = os.environ.get("NTFY_TOPIC", "").strip()
    if not tema:
        return
    datos = {"topic": tema, "title": titulo, "message": mensaje, "priority": prioridad,
             "tags": etiquetas or [], "click": "https://angrybuffett.com"}
    try:
        req = urllib.request.Request("https://ntfy.sh/", data=json.dumps(datos).encode("utf-8"),
                                     headers={"Content-Type": "application/json"}, method="POST")
        urllib.request.urlopen(req, timeout=10).read()
    except Exception as e:
        print("No se pudo enviar el aviso:", e)


def enviar_avisos(modo, estados):
    por_agente = {}
    for quien, txt, auto in AVISOS:
        por_agente.setdefault(quien, []).append((txt, auto))
    for quien, items in por_agente.items():
        urgente = any(a for _, a in items)
        enviar_aviso(f"{quien}: {len(items)} {'operaciones' if len(items) > 1 else 'operación'}",
                     "\n".join(t for t, _ in items), 4 if urgente else 3,
                     ["rotating_light"] if urgente else ["chart_with_upwards_trend"])
    if modo == "cierre" and estados:
        lineas = []
        for est in estados:
            h = est.get("historial") or []
            if len(h) >= 1:
                ini = est["inicio"]["capital"]
                prev = h[-2]["valor"] if len(h) > 1 else ini
                dia = (h[-1]["valor"] / prev - 1) * 100
                total = (h[-1]["valor"] / ini - 1) * 100
                lineas.append(f"{est['agente']['nombre']}: {coma(h[-1]['valor'])} € (hoy {'+' if dia >= 0 else ''}{coma(dia)} %, total {'+' if total >= 0 else ''}{coma(total)} %)")
        h0 = (estados[0].get("historial") or [])
        if len(h0) >= 1:
            bprev = h0[-2]["benchmark"] if len(h0) > 1 else estados[0]["inicio"]["capital"]
            bd = (h0[-1]["benchmark"] / bprev - 1) * 100
            lineas.append(f"S&P 500 en euros: hoy {'+' if bd >= 0 else ''}{coma(bd)} %")
        if lineas:
            enviar_aviso("Cierre de Wall Street", "\n".join(lineas), 2, ["bell"])


def procesar(modo, est_path, ord_path, vivo, abierto, fx_vivo):
    est, ords = cargar(est_path), cargar(ord_path)
    if est is None:
        return None
    ords = ords or {"pendientes": [], "ajustes": []}
    ords.setdefault("pendientes", []); ords.setdefault("ajustes", [])
    log = []
    fx = fx_vivo or est.get("eurusd_actual") or 1.0
    aplicar_ajustes(est, ords, log)
    # Como en un bróker real: las órdenes solo se ejecutan con Wall Street abierto y al precio de ese momento
    if abierto:
        ejecutar_ordenes(est, ords, vivo, fx, log)

    tipo = "mercado" if vivo else "cierre"
    for pos in list(est["posiciones"]):
        p = precio(pos["ticker"], vivo)
        if p:
            pos["precio_actual"] = p
            if est.get("agente", {}).get("manual"):      # duelo: aquí decide el usuario, sin stops ni objetivos automáticos
                pos["precio_max"] = max(pos.get("precio_max", p), p)
            else:
                vigilar(est, pos, p, fx, tipo, log)

    sp = precio(INDICE, vivo)
    hoy = dt.datetime.now(NY).date().isoformat() if vivo else ultimo_cierre(INDICE)[1]
    if sp and not est["inicio"].get("sp500"):
        if not vivo:
            sp = None  # la partida empieza con la primera revisión con el mercado abierto
        else:
            est["inicio"]["sp500"] = r2(sp)
            est["inicio"]["eurusd"] = round(fx, 4)
            est["inicio"]["hora"] = ahora_mad().strftime("%Y-%m-%d %H:%M")
    if sp:
        ini = est["inicio"]
        bench = r2(ini["capital"] * (sp / fx) / (ini["sp500"] / ini["eurusd"]))
        valor = valor_total(est, fx)
        punto = {"fecha": hoy, "valor": valor, "benchmark": bench, "sp500": r2(sp), "eurusd": round(fx, 4),
                 "efectivo": est["efectivo"]}
        est["historial"] = sorted([h for h in est["historial"] if h["fecha"] != hoy] + [punto], key=lambda h: h["fecha"])
        intr = est.get("intradia") or {}
        if intr.get("fecha") != hoy:
            intr = {"fecha": hoy, "puntos": []}
        hora = ahora_mad().strftime("%H:%M") if vivo else "cierre"
        intr["puntos"] = [x for x in intr["puntos"] if x["hora"] != hora] + [{"hora": hora, "valor": valor, "benchmark": bench}]
        est["intradia"] = intr
        # Histórico completo cada 15 min (nunca se borra): [ "YYYY-MM-DD HH:MM" | "YYYY-MM-DD cierre", valor, benchmark ]
        t = f"{hoy} {hora}"
        est["serie"] = sorted([x for x in (est.get("serie") or []) if x[0] != t] + [[t, valor, bench]], key=lambda x: x[0])
        est["sp500_actual"], est["eurusd_actual"] = r2(sp), round(fx, 4)

    est["actualizado"] = ahora_mad().isoformat(timespec="minutes")
    est["ultimo_modo_robot"] = modo
    if modo == "cierre":
        est["ultimo_cierre_ny"] = dt.datetime.now(NY).date().isoformat()
    if log:
        ords["ultima_ejecucion"] = est["actualizado"]
    guardar(est_path, est)
    guardar(ord_path, ords)
    nombre = est.get("agente", {}).get("nombre", est_path)
    print(f"[{nombre}] " + (" | ".join(log) or "Sin operaciones."))
    print(f"[{nombre}] Valor: {valor_total(est, fx)} € | efectivo {est['efectivo']} € | comisiones {est.get('comisiones', 0)} €")
    carpeta = os.path.basename(os.path.dirname(est_path))
    if len(carpeta) == 36 and os.path.basename(os.path.dirname(os.path.dirname(est_path))) == "agentes":
        est["_aid"] = carpeta     # solo en memoria (ya está guardado): para emparejar cada duelo con su IA
    return est


def sesiones(est):
    """Sesiones de bolsa con valoración (un punto diario por sesión en el historial)."""
    return len({h["fecha"] for h in (est.get("historial") or [])})


def fila_humano(d, por_id):
    """Una cartera hecha a mano (duelo): su resultado y el de su IA en los mismos días."""
    h, ini = d.get("historial") or [], d["inicio"]
    serie = d.get("serie") or []
    if not h or not serie:
        return None
    ag = por_id.get(d["agente"].get("duelo_de"))
    if not ag:
        return None
    cap, ult = ini["capital"], h[-1]
    prev = h[-2]["valor"] if len(h) > 1 else cap
    prev_b = h[-2]["benchmark"] if len(h) > 1 else cap
    # la IA parte del valor que tenía cuando empezó el duelo
    s_ia = ag.get("serie") or []
    base = next((x[1] for x in reversed(s_ia) if x[0] <= serie[0][0]), s_ia[0][1] if s_ia else None)
    ia_ult = (ag.get("historial") or [{}])[-1].get("valor") or (s_ia[-1][1] if s_ia else None)
    ia_pct = round((ia_ult / base - 1) * 100, 2) if base and ia_ult else 0.0
    total = round((ult["valor"] / cap - 1) * 100, 2)
    a = ag.get("agente", {})
    dias = (dt.datetime.now(MAD).date() - dt.date.fromisoformat(ini["fecha"])).days + 1
    return {
        "nombre": a.get("nombre", "?"), "tipo": "humano", "riesgo": a.get("riesgo", ""),
        "capital": cap, "valor": ult["valor"], "dias": dias, "sesiones": sesiones(d),
        "total_pct": total, "hoy_pct": round((ult["valor"] / prev - 1) * 100, 2),
        "vs_sp_pts": round((ult["valor"] - ult["benchmark"]) / cap * 100, 2),
        "sp_hoy_pct": round((ult["benchmark"] / prev_b - 1) * 100, 2),
        "ia_pct": ia_pct, "ventaja_pts": round(total - ia_pct, 2), "sesion": ult["fecha"],
        **({"foto": a["foto"]} if a.get("foto") else {}),
    }


def guardar_ranking(estados, duelos=()):
    """Clasificación de todos los agentes por rentabilidad (data/ranking.json, la lee la portada)."""
    filas = []
    for est in estados:
        h = est.get("historial") or []
        if not h:
            continue  # aún sin su primera valoración con el mercado abierto
        ag, ini = est.get("agente", {}), est["inicio"]
        cap, ult = ini["capital"], h[-1]
        prev = h[-2]["valor"] if len(h) > 1 else cap
        prev_b = h[-2]["benchmark"] if len(h) > 1 else cap
        nombre = ag.get("nombre", "?")
        tipo = "personal" if ag.get("personal") else ("angry" if "angry" in nombre.lower() else "warren")
        dias = (dt.datetime.now(MAD).date() - dt.date.fromisoformat(ini["fecha"])).days + 1
        filas.append({
            "nombre": nombre, "tipo": tipo, "riesgo": ag.get("riesgo", "moderado" if tipo == "warren" else "agresivo" if tipo == "angry" else ""),
            "capital": cap, "valor": ult["valor"], "dias": dias,
            "total_pct": round((ult["valor"] / cap - 1) * 100, 2),
            "hoy_pct": round((ult["valor"] / prev - 1) * 100, 2),
            "vs_sp_pts": round((ult["valor"] / cap - ult["benchmark"] / cap) * 100, 2),
            "sp_hoy_pct": round((ult["benchmark"] / prev_b - 1) * 100, 2),
            "sesion": ult["fecha"],
            **({"foto": ag["foto"]} if ag.get("foto") else {}),
        })
    if not filas:
        return
    por_id = {(e.get("_aid")): e for e in estados if e.get("_aid")}
    humanos = [x for x in (fila_humano(d, por_id) for d in duelos) if x]
    humanos.sort(key=lambda x: -x["vs_sp_pts"])
    # Gana quien más le saca al S&P 500 en SUS días: así es justo aunque cada uno empezara en una fecha
    filas.sort(key=lambda x: -x["vs_sp_pts"])
    ref = next((f for f in filas if f["tipo"] == "warren"), filas[0])
    w = next((e for e in estados if not e.get("agente", {}).get("personal") and "warren" in e.get("agente", {}).get("nombre", "").lower()), None)
    sp_total = None
    if w and w.get("historial"):
        sp_total = round((w["historial"][-1]["benchmark"] / w["inicio"]["capital"] - 1) * 100, 2)
    guardar(os.path.join(BASE, "data", "ranking.json"), {
        "nota": "Lo escribe el robot en cada revisión. Ordenado por vs_sp_pts: puntos de ventaja sobre el S&P 500 (en euros) desde el inicio de cada agente.",
        "actualizado": ahora_mad().isoformat(timespec="minutes"),
        "sesion": max(f["sesion"] for f in filas),
        "sp500": {"total_pct": sp_total, "hoy_pct": ref["sp_hoy_pct"], "desde": w["inicio"]["fecha"] if w else None},
        "agentes": filas,
        # Carteras hechas a mano (duelo «Tu IA contra ti»). Cuentan en las clasificaciones desde MIN_SESIONES sesiones.
        "min_sesiones": MIN_SESIONES,
        "humanos": humanos,
        "marcador": {"humanos": sum(1 for x in humanos if x["sesiones"] >= MIN_SESIONES and x["ventaja_pts"] > 0),
                     "ias": sum(1 for x in humanos if x["sesiones"] >= MIN_SESIONES and x["ventaja_pts"] < 0),
                     "empates": sum(1 for x in humanos if x["sesiones"] >= MIN_SESIONES and x["ventaja_pts"] == 0)},
    })


def main():
    modo = (sys.argv[1] if len(sys.argv) > 1 else "cierre").strip().lower()
    abierto = modo == "hora" and mercado_abierto()
    vivo = abierto
    if modo == "hora" and not abierto:
        print("Wall Street cerrado: nada que hacer.")
        return
    # Agentes personales (mi-agente.html): trae de Supabase los nuevos y los suma al motor
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import agentes
        agentes.sincronizar()
        CARTERAS.extend(agentes.carteras())
    except Exception as e:
        print("Agentes personales: no se pudieron cargar:", e)
    if vivo:
        ts = {INDICE, FX, "SPY"}
        for ep, op in CARTERAS:
            e, o = cargar(ep), cargar(op) or {}
            if e:
                ts |= {p["ticker"] for p in e["posiciones"]}
            ts |= {x["ticker"] for x in o.get("pendientes", [])}
        precargar_vivo(ts)
    fx = precio(FX, vivo)
    # Duelo «Tu IA contra ti»: órdenes de los usuarios para su propia cartera (Supabase → robot)
    try:
        import duelo
        CARTERAS.extend(duelo.ejecutar(sys.modules[__name__], vivo, abierto, fx or 1.0))
    except Exception as e:
        print("Duelo: no se pudo procesar:", e)
    estados = [e for e in (procesar(modo, ep, op, vivo, abierto, fx) for ep, op in CARTERAS) if e]
    publicos = [e for e in estados if not e.get("agente", {}).get("gemelo")]
    duelos = [e for e in estados if e.get("agente", {}).get("manual")]
    try:
        guardar_ranking(publicos, duelos)
    except Exception as e:
        print("No se pudo guardar la clasificación:", e)
    if modo in ("cierre", "forzar"):
        actualizar_series(estados)
    enviar_avisos(modo, publicos)


if __name__ == "__main__":
    main()
