"""
Agentes personales (los que cada usuario crea en mi-agente.html).

- La configuración vive en Supabase (tabla «agentes»), protegida por el login.
- El robot la copia a data/agentes/<id>/config.json (sin correo ni datos personales)
  y crea allí la cartera con el mismo formato que Little Warren y Angry Buffett:
  estado.json, ordenes.json y notas.json. A partir de ahí el motor de siempre
  (ejecutar.py) la opera con precios reales cada 15 minutos.
- La primera vez construye una cartera inicial que respeta los parámetros
  (mercados, sectores, estilo, riesgo, efectivo mínimo, peso máximo por valor).
  Después la sesión de noche de la IA la revisa y explica sus decisiones.

Variables de entorno (secretos de GitHub): SUPABASE_URL y SUPABASE_SERVICE_KEY.
Sin ellas, este módulo no hace nada.
"""
import json
import os
import re
import datetime as dt
import urllib.request
from zoneinfo import ZoneInfo

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIR = os.path.join(BASE, "data", "agentes")
UNIVERSO = os.path.join(BASE, "agentes", "universo.json")
MAD = ZoneInfo("Europe/Madrid")
ID_OK = re.compile(r"^[0-9a-f-]{36}$")


def _u():
    with open(UNIVERSO, encoding="utf-8") as f:
        return json.load(f)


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


# ---------------------------------------------------------------- coherencia
def tiene_cripto(c):
    """«cripto» es sí/no (antes era una lista de monedas)."""
    v = c.get("cripto")
    return bool(len(v)) if isinstance(v, list) else bool(v)


def stop_del_agente(perf, datos_t=None):
    """El stop-loss lo decide el agente: dentro del rango de su perfil y más holgado cuanto más volátil es el valor."""
    lo, hi = perf["stop"]
    if not datos_t:
        return perf["stop_def"]
    vol = datos_t[1]  # volatilidad diaria
    return float(max(lo, min(hi, round(-vol * 100 * 5))))


def validar(c, u=None):
    """Mismas reglas que la página. Devuelve (errores, avisos)."""
    u = u or _u()
    err, av = [], []
    perf = u["perfiles"].get(c.get("riesgo"))
    if not perf:
        return ["Elige un perfil de riesgo."], av
    n = perf["nombre"].lower()
    rent = float(c.get("rentabilidad_mensual", 0))
    nombre = (c.get("nombre") or "").strip()
    if not nombre:
        err.append("Ponle un nombre a tu agente.")
    elif nombre.lower() in ("little warren", "angry buffett"):
        err.append("Ese nombre ya está cogido: elige uno propio.")
    if rent > 10 and c.get("riesgo") != "agresivo":
        err.append(f"Pedir más de un 10 % al mes con un perfil {n} es incompatible: solo un perfil agresivo puede perseguir esa rentabilidad (y aun así es muy difícil).")
    elif rent > perf["rent_max"]:
        err.append(f"Con un perfil {n}, lo coherente es pedir como mucho un {coma(perf['rent_max'])} % al mes. Baja la rentabilidad o sube el riesgo.")
    mercados, sectores = c.get("mercados") or [], c.get("sectores") or []
    cripto = tiene_cripto(c)
    if not mercados and not cripto:
        err.append("Elige al menos un mercado donde invertir.")
    if cripto and c.get("riesgo") == "conservador":
        err.append("Las criptomonedas pueden caer un 50 % en semanas: no encajan con un perfil conservador.")
    elif cripto and c.get("riesgo") == "moderado":
        av.append("Con un perfil moderado, tu agente solo pondrá alrededor de un 5 % en cripto.")
    acc = {m["id"] for m in u["mercados"] if m.get("acciones_eeuu") or m.get("acciones_nasdaq") or m.get("acciones_europa")}
    if acc & set(mercados) and not sectores:
        err.append("Has elegido mercados de acciones pero ningún sector: marca al menos uno.")
    defensivos = {"bonos", "oro"}
    if mercados and set(mercados) <= defensivos and not cripto and rent > 2:
        err.append("Solo con bonos y oro no se puede esperar más de un 2 % al mes: añade mercados de acciones o baja la rentabilidad.")
    mp = float(c.get("max_posicion_pct", perf["max_pos_def"]))
    if mp > perf["max_pos"]:
        err.append(f"Con un perfil {n}, ningún valor debería pesar más del {perf['max_pos']} % de la cartera.")
    ef = float(c.get("efectivo_min_pct", perf["efectivo_def"]))
    if ef < perf["efectivo_min"]:
        err.append(f"Un perfil {n} necesita al menos un {perf['efectivo_min']} % en efectivo como colchón.")
    if ef >= 40 and rent > 4:
        err.append("Con un 40 % o más parado en efectivo no se puede perseguir más de un 4 % al mes.")
    cap = float(c.get("capital", 0))
    if not (1000 <= cap <= 1_000_000):
        err.append("El capital inicial debe estar entre 1.000 € y 1.000.000 €.")
    h = c.get("horizonte")
    if h == "dias" and c.get("riesgo") == "conservador":
        av.append("Invertir a días con un perfil conservador casa poco: entrar y salir rápido es arriesgado.")
    if h == "anos" and rent > 4:
        av.append("A varios años, lo realista es bastante menos de un 4 % al mes.")
    if c.get("estilo") == "dividendos" and rent > 3:
        av.append("Las empresas de dividendos suben despacio: más de un 3 % al mes será difícil.")
    if mp * max(1, len(mercados) + (1 if cripto else 0)) < 100 - ef and mp < 10:
        av.append("Con un peso máximo tan bajo por valor, parte del dinero puede quedarse en efectivo.")
    return err, av


def miles(x):
    return f"{x:,.0f}".replace(",", ".")


def coma(x):
    s = f"{x:.1f}".rstrip("0").rstrip(".")
    return s.replace(".", ",")


# ---------------------------------------------------------------- cartera inicial
def candidatos(c, u=None):
    """Lista de (ticker, nombre, sector, tipo) que respetan mercados, sectores y estilo."""
    u = u or _u()
    merc = {m["id"]: m for m in u["mercados"]}
    elegidos = [merc[m] for m in c.get("mercados", []) if m in merc]
    etfs = [(m["etf"], m["etf_nombre"], m["nombre"], "etf") for m in elegidos]
    eeuu = any(m.get("acciones_eeuu") for m in elegidos)
    nasdaq = any(m.get("acciones_nasdaq") for m in elegidos)
    europa = any(m.get("acciones_europa") for m in elegidos)
    estilo = c.get("estilo", "mixto")
    acciones = []
    for s in u["sectores"]:
        if s["id"] not in (c.get("sectores") or []):
            continue
        if s.get("etf") and (eeuu or nasdaq):
            etfs.append((s["etf"], f"ETF {s['nombre']}", s["nombre"], "etf_sector"))
        for a in s["acciones"]:
            ok = (a.get("eu") and europa) or (not a.get("eu") and eeuu) or (a.get("nq") and nasdaq)
            if not ok:
                continue
            if estilo == "crecimiento" and a.get("e") != "c":
                continue
            if estilo == "dividendos" and a.get("e") != "d":
                continue
            if estilo == "valor" and a.get("e") == "c":
                continue
            acciones.append((a["t"], a["n"], s["nombre"], "accion"))
    cripto = [(x["id"], x["nombre"], "Criptomoneda", "cripto") for x in u["cripto"]] if tiene_cripto(c) else []
    return etfs, acciones, cripto


def momentum(tickers):
    """Rentabilidad de 3 meses y volatilidad diaria de cada ticker (precios reales)."""
    out = {}
    if not tickers:
        return out
    try:
        import yfinance as yf
        h = yf.download(sorted(set(tickers)), period="3mo", interval="1d", auto_adjust=True, progress=False, threads=True)["Close"]
        for t in set(tickers):
            try:
                s = (h[t] if hasattr(h, "columns") and t in h.columns else h).dropna()
                if len(s) > 20:
                    out[t] = (float(s.iloc[-1] / s.iloc[0] - 1), float(s.pct_change().std()))
            except Exception:
                pass
    except Exception as e:
        print("No se pudo calcular el impulso:", e)
    return out


def construir(c, capital, u=None, datos=None):
    """Órdenes de compra de la cartera inicial."""
    u = u or _u()
    perf = u["perfiles"][c["riesgo"]]
    etfs, acciones, cripto = candidatos(c, u)
    datos = datos if datos is not None else momentum([t for t, *_ in etfs + acciones + cripto])
    ef = max(perf["efectivo_min"], float(c.get("efectivo_min_pct", perf["efectivo_def"]))) / 100
    invertir = capital * (1 - ef)
    tope = capital * float(c.get("max_posicion_pct", perf["max_pos_def"])) / 100
    n = perf["posiciones"]
    hoy = dt.datetime.now(MAD).date().isoformat()

    # Reparto entre ETF, acciones y cripto según el perfil
    w_cripto = perf["peso_cripto"] if cripto else 0
    w_etf = perf["peso_etf"] if acciones else (1 - w_cripto)
    if not etfs:
        w_etf = 0
    w_acc = max(0.0, 1 - w_etf - w_cripto) if acciones else 0
    if not acciones:
        w_etf = 1 - w_cripto if etfs else 0
    if not etfs and not acciones:
        w_cripto = 1 if cripto else 0

    def orden_rank(lista):
        if c["riesgo"] in ("dinamico", "agresivo"):
            return sorted(lista, key=lambda x: -datos.get(x[0], (-1, 1))[0])          # más impulso primero
        return sorted(lista, key=lambda x: (datos.get(x[0], (0, 1))[1], -datos.get(x[0], (0, 0))[0]))  # menos volátil primero

    # ETF de mercado antes que ETF de sector; acciones sin repetir sector al principio
    etf_m = [e for e in etfs if e[3] == "etf"]
    etf_s = orden_rank([e for e in etfs if e[3] == "etf_sector"])
    n_etf = max(1, round(n * w_etf)) if w_etf else 0
    sel_etf = (etf_m + etf_s)[:n_etf]
    acc_r, vistos, sel_acc = orden_rank(acciones), set(), []
    n_acc = max(1, n - len(sel_etf) - (1 if cripto else 0)) if w_acc else 0
    for a in acc_r:
        if len(sel_acc) >= n_acc:
            break
        if a[2] in vistos and len({x[2] for x in acciones}) > len(vistos):
            continue
        vistos.add(a[2]); sel_acc.append(a)
    for a in acc_r:  # completar si faltan
        if len(sel_acc) >= n_acc:
            break
        if a not in sel_acc:
            sel_acc.append(a)
    sel_cri = orden_rank(cripto)[:2 if c["riesgo"] == "agresivo" else 1] if w_cripto else []

    plan = []  # [ticker, nombre, sector, tipo, importe]
    for grupo, peso in ((sel_etf, w_etf), (sel_acc, w_acc), (sel_cri, w_cripto)):
        if not grupo or peso <= 0:
            continue
        cada = min(invertir * peso / len(grupo), tope)
        plan += [[*x, cada] for x in grupo]
    # Lo que no cupo por el tope se reparte entre ETF y acciones que aún tienen hueco (nunca a cripto)
    for _ in range(5):
        sobra = invertir - sum(x[4] for x in plan)
        huecos = [x for x in plan if x[3] != "cripto" and x[4] < tope - 1]
        if sobra < 50 or not huecos:
            break
        for x in huecos:
            x[4] = min(tope, x[4] + sobra / len(huecos))
    ordenes = []
    if True:
        for t, nombre, sector, tipo, cada in plan:
            if cada < 50:
                continue
            m = datos.get(t)
            razon = (f"En 3 meses ha hecho {'+' if m[0] >= 0 else ''}{coma(m[0] * 100)} %." if m else "Encaja con los mercados que has elegido.")
            ordenes.append({
                "tipo": "COMPRA", "ticker": t, "nombre": nombre, "sector": sector,
                "importe": round(cada, 2), "stop_pct": stop_del_agente(perf, datos.get(t)),
                "objetivo_pct": perf["objetivo_pct"], "trailing": perf["trailing"],
                "estrategia": "Cartera inicial",
                "motivo": [
                    (f"Encaja con tu perfil {perf['nombre'].lower()} y con el mercado {sector} que has elegido." if tipo == "etf"
                     else f"Encaja con tu perfil {perf['nombre'].lower()} y con el sector {sector.lower()}."),
                    f"Peso de un {coma(cada / capital * 100)} % de la cartera; mi stop-loss: {coma(stop_del_agente(perf, datos.get(t)))} %.",
                    razon,
                ],
                "creada": hoy,
            })
    return ordenes


# ---------------------------------------------------------------- crear y sincronizar
def crear(aid, c, creado=None):
    u = _u()
    carpeta = os.path.join(DIR, aid)
    perf = u["perfiles"][c["riesgo"]]
    capital = round(float(c["capital"]), 2)
    hoy = dt.datetime.now(MAD).date().isoformat()
    est = {
        "version": 2, "moneda": "EUR",
        "agente": {
            "nombre": c["nombre"].strip()[:40], "personal": True, "personalidad": c.get("personalidad", "equilibrado"),
            "riesgo": c["riesgo"], "objetivo_mensual": float(c["rentabilidad_mensual"]),
            "horizonte": u["horizontes"].get(c.get("horizonte"), ""),
            "fuente_precios": "Yahoo Finance, revisado cada 15 minutos con Wall Street abierto",
        },
        "inicio": {"fecha": hoy, "capital": capital},
        "efectivo": capital, "posiciones": [], "operaciones": [], "historial": [], "comisiones": 0,
    }
    ords = {"nota": "Las escribe el robot (cartera inicial) y la IA de la noche.", "pendientes": construir(c, capital, u), "ajustes": []}
    notas = {"nota": "Lo escribe la IA de la noche.", "diario": [{
        "fecha": hoy, "titulo": "¡Arrancamos!",
        "nota": f"Soy {est['agente']['nombre']}. Empiezo con {miles(capital)} € y un perfil {perf['nombre'].lower()}. "
                f"He preparado {len(ords['pendientes'])} compras que se harán en la próxima apertura de Wall Street, al precio real de ese momento.",
        "animo": "optimista"}], "vigilancia": []}
    _guardar(os.path.join(carpeta, "config.json"), {"id": aid, "creado": creado or hoy, "config": c})
    _guardar(os.path.join(carpeta, "estado.json"), est)
    _guardar(os.path.join(carpeta, "ordenes.json"), ords)
    _guardar(os.path.join(carpeta, "notas.json"), notas)
    print(f"Agente nuevo «{est['agente']['nombre']}» ({aid}): {len(ords['pendientes'])} órdenes iniciales")


def _supabase(ruta):
    url, key = os.environ.get("SUPABASE_URL", "").rstrip("/"), os.environ.get("SUPABASE_SERVICE_KEY", "")
    if not url or not key:
        return None
    req = urllib.request.Request(f"{url}/rest/v1/{ruta}", headers={"apikey": key, "Authorization": f"Bearer {key}"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read())


def sincronizar():
    """Trae de Supabase los agentes nuevos o cambiados. Nunca rompe el robot."""
    try:
        filas = _supabase("agentes?select=id,config,creado,pausado")
    except Exception as e:
        print("Supabase no responde:", e)
        return
    if filas is None:
        return
    u = _u()
    for f in filas:
        aid, c = str(f.get("id", "")), f.get("config") or {}
        if not ID_OK.match(aid):
            continue
        err, _ = validar(c, u)
        if err:
            print(f"Agente {aid} con parámetros incoherentes, se ignora: {err[0]}")
            continue
        cfg_p = os.path.join(DIR, aid, "config.json")
        actual = _cargar(cfg_p)
        if actual is None:
            crear(aid, c, (f.get("creado") or "")[:10] or None)
            continue
        elif bool(actual.get("pausado")) != bool(f.get("pausado")):
            actual["pausado"] = bool(f.get("pausado"))
            _guardar(cfg_p, actual)
            print(f"Agente {aid}: {'PAUSADO por administración' if actual['pausado'] else 'reanudado'}")
        if actual is not None and actual.get("config") != c:
            actual["config"] = c
            actual["editado"] = dt.datetime.now(MAD).isoformat(timespec="minutes")
            _guardar(cfg_p, actual)
            est_p = os.path.join(DIR, aid, "estado.json")
            est = _cargar(est_p)
            if est:
                est["agente"].update({"nombre": c["nombre"].strip()[:40], "riesgo": c["riesgo"],
                                      "objetivo_mensual": float(c["rentabilidad_mensual"]),
                                      "personalidad": c.get("personalidad", "equilibrado"),
                                      "horizonte": u["horizontes"].get(c.get("horizonte"), "")})
                _guardar(est_p, est)
            print(f"Agente {aid}: parámetros actualizados (la IA de la noche ajustará la cartera)")


def carteras():
    """(estado, ordenes) de cada agente personal, para el motor de ejecutar.py."""
    if not os.path.isdir(DIR):
        return []
    out = []
    for aid in sorted(os.listdir(DIR)):
        e, o = os.path.join(DIR, aid, "estado.json"), os.path.join(DIR, aid, "ordenes.json")
        cfg = _cargar(os.path.join(DIR, aid, "config.json"), {}) or {}
        if cfg.get("pausado"):
            print(f"Agente {aid} pausado: no opera")
            continue
        if ID_OK.match(aid) and os.path.exists(e):
            out.append((e, o))
    return out
