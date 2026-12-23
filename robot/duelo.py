"""
Duelo «Tu IA contra ti» (mi-agente.html).

Cada usuario tiene, al lado de la cartera de su agente, una cartera que gestiona él:
mismo capital, mismos valores posibles, mismo número máximo de valores y la misma
comisión de 1 € por compra y por venta. Compra y vende de 100 en 100 €.

- La web deja las órdenes en Supabase (tabla duelo_ordenes, ver agentes/duelo.sql).
- El robot las trae en cada ronda, las valida aquí (nunca se fía del navegador) y las
  ejecuta al precio real con el motor de siempre (ejecutar.py), solo con Wall Street abierto.
- La cartera vive en data/agentes/<id>/duelo/ (estado.json y ordenes.json). En ordenes.json,
  «procesadas» guarda el resultado de cada orden: el repositorio es la fuente de verdad y
  Supabase solo refleja ese resultado (si un guardado falla, la orden se vuelve a evaluar).
- No tiene stops ni objetivos automáticos: aquí decide el usuario.
"""
import datetime as dt
import json
import os
import urllib.request
from zoneinfo import ZoneInfo

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIR = os.path.join(BASE, "data", "agentes")
MAD = ZoneInfo("Europe/Madrid")
CADUCA_DIAS = 5
TRAMO = 100


def _cargar(p, defecto=None):
    if not os.path.exists(p):
        return defecto
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def _guardar(p, d):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, indent=2)
        f.write("\n")


def _sb(ruta, metodo="GET", cuerpo=None):
    url, key = os.environ.get("SUPABASE_URL", "").rstrip("/"), os.environ.get("SUPABASE_SERVICE_KEY", "")
    if not url or not key:
        return None
    h = {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json", "Prefer": "return=minimal"}
    req = urllib.request.Request(f"{url}/rest/v1/{ruta}", headers=h, method=metodo,
                                 data=json.dumps(cuerpo).encode() if cuerpo is not None else None)
    with urllib.request.urlopen(req, timeout=20) as r:
        t = r.read()
        return json.loads(t) if t else True


def valores_permitidos():
    """{ticker: (nombre, sector)}: lo mismo que pueden comprar los agentes (catálogo + ETFs + bitcoin)."""
    u = _cargar(os.path.join(BASE, "agentes", "universo.json"), {}) or {}
    out = {}
    for m in u.get("mercados", []):
        if m.get("etf"):
            out[m["etf"]] = (m.get("etf_nombre") or m["etf"], m.get("nombre", ""))
    for s in u.get("sectores", []):
        if s.get("etf"):
            out[s["etf"]] = (f"ETF {s.get('nombre', '')}", s.get("nombre", ""))
        for a in s.get("acciones", []):
            out.setdefault(a["t"], (a.get("n", a["t"]), s.get("nombre", "")))
    for c in u.get("cripto", []):
        out[c["id"]] = (c.get("nombre", c["id"]), "Cripto")
    p = os.path.join(BASE, "agentes", "catalogo.txt")
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            for l in f:
                if l.startswith("#") or l.count("|") != 3:
                    continue
                t, n, s, _ = l.strip().split("|")
                out.setdefault(t, (n, s))
    return out


def max_valores(aid):
    u = _cargar(os.path.join(BASE, "agentes", "universo.json"), {}) or {}
    cfg = (_cargar(os.path.join(DIR, aid, "config.json"), {}) or {}).get("config") or {}
    return int(((u.get("perfiles") or {}).get(cfg.get("riesgo")) or {}).get("posiciones", 7))


def rutas(aid):
    d = os.path.join(DIR, aid, "duelo")
    return os.path.join(d, "estado.json"), os.path.join(d, "ordenes.json")


def crear(aid):
    """La cartera del usuario nace con su primera orden: mismo capital que su agente."""
    ep, op = rutas(aid)
    if os.path.exists(ep):
        return
    ag = _cargar(os.path.join(DIR, aid, "estado.json"))
    if not ag:
        return
    ahora = dt.datetime.now(MAD)
    cap = float(ag["inicio"]["capital"])
    _guardar(ep, {
        "version": 2, "moneda": "EUR",
        "agente": {"nombre": f"{ag['agente'].get('nombre', 'Mi agente')} · tú", "manual": True, "gemelo": True, "duelo_de": aid,
                   "comision_eur": 1.0, "max_valores": max_valores(aid),
                   "fuente_precios": "Yahoo Finance, revisado cada 15 minutos con Wall Street abierto"},
        "inicio": {"fecha": ahora.date().isoformat(), "capital": cap},
        "efectivo": cap, "posiciones": [], "operaciones": [], "historial": [], "comisiones": 0.0, "serie": [],
    })
    _guardar(op, {"nota": "Órdenes del duelo: las da el usuario en mi-agente.html y las ejecuta el robot.",
                  "pendientes": [], "ajustes": [], "procesadas": {}})
    print(f"Duelo {aid}: cartera del usuario creada con {cap} €")


def traer():
    """Órdenes de los últimos días de Supabase, agrupadas por agente. None si no hay conexión."""
    desde = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=CADUCA_DIAS + 2)).strftime("%Y-%m-%dT%H:%M:%SZ")
    try:
        filas = _sb(f"duelo_ordenes?select=id,agente_id,tipo,ticker,importe,todo,estado,motivo,creado&creado=gte.{desde}&order=id")
    except Exception as e:
        print("Duelo: Supabase no responde:", e)
        return None
    if filas is None:
        return None
    por = {}
    for f in filas:
        por.setdefault(str(f["agente_id"]), []).append(f)
    return por


def ejecutar(ex, vivo, abierto, fx):
    """ex: el módulo ejecutar (comprar, vender, precio...). Devuelve las carteras de duelo para valorarlas."""
    por = traer()
    carteras = []
    if por is not None:
        for aid, filas in por.items():
            if os.path.isdir(os.path.join(DIR, aid)) and any(f["estado"] != "cancelada" for f in filas):
                crear(aid)
    if not os.path.isdir(DIR):
        return carteras
    permitidos = None
    for aid in sorted(os.listdir(DIR)):
        ep, op = rutas(aid)
        if not os.path.exists(ep):
            continue
        carteras.append((ep, op))
        if por is None:
            continue
        est, ords = _cargar(ep), _cargar(op) or {}
        hechas = ords.setdefault("procesadas", {})
        cambios = False
        for f in por.get(aid, []):
            k = str(f["id"])
            if f["estado"] == "cancelada" and k not in hechas:
                continue
            if k not in hechas:
                if permitidos is None:
                    permitidos = valores_permitidos()
                res = una(ex, est, f, permitidos, vivo, abierto, fx)
                if res is None:
                    continue           # sigue pendiente (bolsa cerrada o sin precio)
                hechas[k] = res
                cambios = True
            r = hechas[k]
            if f["estado"] != r["estado"] or (f.get("motivo") or "") != (r.get("motivo") or ""):
                try:
                    _sb(f"duelo_ordenes?id=eq.{f['id']}", "PATCH", {"estado": r["estado"], "motivo": r.get("motivo"), "resuelto": r.get("cuando")})
                except Exception as e:
                    print(f"Duelo {aid}: no se pudo avisar a Supabase de la orden {k}:", e)
        if cambios:
            # solo se guardan los resultados de los últimos 300 para que el archivo no crezca sin fin
            ords["procesadas"] = dict(sorted(hechas.items(), key=lambda x: int(x[0]))[-300:])
            ex.guardar(ep, est)
            ex.guardar(op, ords)
    return carteras


def una(ex, est, f, permitidos, vivo, abierto, fx):
    """Valida y ejecuta una orden. None = se queda pendiente; si no, {'estado', 'motivo', ...}."""
    ahora = dt.datetime.now(MAD)
    cuando = ahora.isoformat(timespec="seconds")
    no = lambda m: {"estado": "rechazada", "motivo": m, "cuando": cuando}
    try:
        creada = dt.datetime.fromisoformat(str(f["creado"]).replace("Z", "+00:00"))
    except Exception:
        creada = ahora
    t = str(f.get("ticker") or "").upper()
    if t not in permitidos:
        return no("Ese valor no está en el catálogo del juego.")
    if not (abierto and vivo):
        if (ahora - creada).days > CADUCA_DIAS:
            return no("Caducada: llevaba más de 5 días sin poder ejecutarse.")
        return None
    p = ex.precio(t, vivo)
    if not p:
        return None
    nombre, sector = permitidos[t]
    com = ex.comision(est)
    pos = next((x for x in est["posiciones"] if x["ticker"] == t), None)
    if f["tipo"] == "COMPRA":
        if ex.compras_pausadas():
            return None
        imp = float(f.get("importe") or 0)
        if imp < TRAMO or imp % TRAMO:
            return no("Las compras van de 100 en 100 €.")
        if imp + com > est["efectivo"] + 0.001:
            return no(f"No tenías efectivo suficiente ({ex.coma(est['efectivo'])} €, y la compra cuesta {ex.coma(imp + com)} € con la comisión).")
        tope = int(est["agente"].get("max_valores", 7))
        if not pos and len(est["posiciones"]) >= tope:
            return no(f"Ya tienes {tope} valores, el máximo de tu agente. Vende alguno antes.")
        op = ex.comprar(est, {"ticker": t, "nombre": nombre, "sector": sector, "importe": imp,
                              "stop_pct": -100, "objetivo_pct": 100000, "estrategia": "Decisión tuya",
                              "motivo": ["La has comprado tú."]}, p, fx, "mercado")
    else:
        if not pos:
            return no(f"No tenías {t} en tu cartera.")
        if f.get("todo"):
            acc = "todo"
        else:
            imp = float(f.get("importe") or 0)
            if imp < TRAMO or imp % TRAMO:
                return no("Las ventas van de 100 en 100 € (o la posición entera).")
            vale = pos["acciones"] * p / fx
            acc = "todo" if imp >= vale * 0.98 else round(imp / (p / fx), 4)
        op = ex.vender(est, {"ticker": t, "acciones": acc, "estrategia": "Decisión tuya", "motivo": ["La has vendido tú."]}, p, fx, "mercado")
    if not op:
        return None
    return {"estado": "hecha", "motivo": f"{'Comprado' if op['tipo'] == 'COMPRA' else 'Vendido'}: {ex.coma(op['acciones'], 4)} {t} a {ex.coma(op['precio'])} $ ({ex.coma(op['importe'])} €)",
            "cuando": cuando, "operacion": op["id"]}
