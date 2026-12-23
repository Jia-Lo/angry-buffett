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
import sys
import re
import shutil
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
    acc = {m["id"] for m in u["mercados"] if m.get("acciones_eeuu") or m.get("acciones_nasdaq") or m.get("acciones_europa") or m.get("acciones")}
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


# ---------------------------------------------------------------- catálogo y ADN
CATALOGO = os.path.join(BASE, "agentes", "catalogo.txt")
LETRA = {"sp500": "s", "nasdaq": "q", "smallcaps": "p", "europa": "e", "emergentes": "m", "globales": "sqem"}
SECTORES_DIVIDENDO = {"utilities", "alimentacion", "inmobiliario", "energia", "finanzas", "vicio"}


def catalogo():
    """[(ticker, nombre, sector, letras_de_mercado)] de agentes/catalogo.txt (fuentes oficiales)."""
    out = []
    if not os.path.exists(CATALOGO):
        return out
    with open(CATALOGO, encoding="utf-8") as f:
        for l in f:
            if l.startswith("#") or l.count("|") != 3:
                continue
            t, n, s, m = l.strip().split("|")
            out.append((t, n, s, m))
    return out


def _semilla(aid):
    import hashlib
    return int(hashlib.sha256(str(aid or "sin-id").encode()).hexdigest()[:12], 16)


def adn(aid, c, u=None):
    """Estrategia propia de cada agente: sale de su id (siempre la misma) y encaja con su perfil y estilo."""
    import random
    u = u or _u()
    r = random.Random(_semilla(aid))
    opciones = {
        "conservador": {"tranquilo": 4, "rentistas": 4, "tendencia": 2, "contrarian": 1},
        "moderado": {"tendencia": 3, "tranquilo": 2, "rentistas": 2, "contrarian": 2, "explorador": 1, "impulso": 1},
        "dinamico": {"impulso": 3, "tendencia": 3, "contrarian": 2, "explorador": 2},
        "agresivo": {"impulso": 4, "explorador": 3, "contrarian": 2, "tendencia": 1},
    }[c.get("riesgo", "moderado")].copy()
    est = c.get("estilo", "mixto")
    if est == "crecimiento":
        opciones["impulso"] = opciones.get("impulso", 0) + 3
    elif est == "valor":
        opciones["contrarian"] = opciones.get("contrarian", 0) + 4
    elif est == "dividendos":
        opciones["rentistas"] = opciones.get("rentistas", 0) + 5
    if set(c.get("mercados") or []) & {"smallcaps", "emergentes"}:
        opciones["explorador"] = opciones.get("explorador", 0) + 1
    ids = sorted(opciones)
    e = r.choices(ids, [opciones[i] for i in ids])[0]
    return {"estrategia": e, "texto": u.get("adn", {}).get(e, e), "semilla": _semilla(aid) % 100000}


def ocupados(excepto=None):
    """Cuántos agentes personales tienen (o van a comprar) cada ticker: para no clonar carteras."""
    cnt = {}
    if not os.path.isdir(DIR):
        return cnt
    for aid in os.listdir(DIR):
        if aid == excepto:
            continue
        e = _cargar(os.path.join(DIR, aid, "estado.json"), {}) or {}
        o = _cargar(os.path.join(DIR, aid, "ordenes.json"), {}) or {}
        ts = {x.get("ticker") for x in e.get("posiciones", [])} | {x.get("ticker") for x in o.get("pendientes", []) if x.get("tipo") == "COMPRA"}
        for t in ts:
            if t:
                cnt[t] = cnt.get(t, 0) + 1
    return cnt


# ---------------------------------------------------------------- cartera inicial
def candidatos(c, u=None):
    """(etfs, acciones, cripto) que respetan mercados y sectores. Acciones del catálogo oficial."""
    u = u or _u()
    merc = {m["id"]: m for m in u["mercados"]}
    elegidos = [merc[m] for m in c.get("mercados", []) if m in merc]
    etfs = [(m["etf"], m["etf_nombre"], m["nombre"], "etf") for m in elegidos]
    letras = "".join(LETRA.get(m["id"], "") for m in elegidos)
    sect_ok = set(c.get("sectores") or [])
    nombres = {s["id"]: s["nombre"] for s in u["sectores"]}
    if set(letras) & set("sqp"):
        for s in u["sectores"]:
            if s["id"] in sect_ok and s.get("etf"):
                etfs.append((s["etf"], f"ETF {s['nombre']}", s["nombre"], "etf_sector"))
    acciones, vistos = [], set()
    for t, n, s, m in catalogo():
        if s in sect_ok and set(m) & set(letras) and t not in vistos:
            vistos.add(t)
            acciones.append((t, n, nombres.get(s, s), "accion", s))
    cripto = [(x["id"], x["nombre"], "Criptomoneda", "cripto") for x in u["cripto"]] if tiene_cripto(c) else []
    return etfs, acciones, cripto


def momentum(tickers):
    """Rentabilidad de 3 meses, volatilidad diaria y rentabilidad de 1 mes (precios reales).
    Los tickers sin datos no aparecen: así el agente nunca compra algo que no cotiza."""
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
                    out[t] = (float(s.iloc[-1] / s.iloc[0] - 1), float(s.pct_change().std()), float(s.iloc[-1] / s.iloc[-22] - 1))
            except Exception:
                pass
    except Exception as e:
        print("No se pudo calcular el impulso:", e)
    return out


def puntuar(estrategia, d, sector_id, letras):
    """Nota de un valor según la estrategia del agente (más alta = más le gusta)."""
    r3, vol, r1 = d[0], max(d[1], 0.003), (d[2] if len(d) > 2 else d[0] / 3)
    if estrategia == "impulso":
        return r3 + 0.5 * r1
    if estrategia == "tendencia":
        return (r3 + r1) / (vol * 20) if r3 > 0 and r1 > 0 else -1 + r3
    if estrategia == "contrarian":
        return -r3 + (2 * r1 if r1 > 0 else r1)
    if estrategia == "tranquilo":
        return -vol * 30 + r3 * 0.3
    if estrategia == "rentistas":
        return (1 if sector_id in SECTORES_DIVIDENDO else 0) - vol * 30 + r3 * 0.2
    if estrategia == "explorador":
        return (0.6 if set(letras) & set("pm") else 0) + r3 * 0.5
    return r3


def sesgo_noticias():
    """+1 para tickers con noticias alcistas recientes, -1 bajistas (data/noticias.json, las mismas que leen Warren y Buffett)."""
    n = _cargar(os.path.join(BASE, "data", "noticias.json"), {}) or {}
    out = {}
    for it in n.get("items", []):
        v = {"alcista": 1, "bajista": -1}.get(it.get("impacto"), 0)
        for t in it.get("tickers") or []:
            out[t] = out.get(t, 0) + v
    return out


def elegir(lista, n, nota, r, ocupado, max_sector=2):
    """Escoge n de la lista con azar ponderado entre los mejores, sin más de max_sector por sector
    y castigando lo que ya tienen otros agentes."""
    pool = sorted(lista, key=lambda x: (-nota(x), ocupado.get(x[0], 0)))[: max(n * 3, 9)]  # rentabilidad primero; lo de otros agentes solo desempata
    out, por_sector = [], {}
    while pool and len(out) < n:
        pesos = [max(0.02, 1.0 / (1 + i) ** 2) for i in range(len(pool))]  # casi siempre los mejores
        x = r.choices(pool, pesos)[0]
        pool.remove(x)
        if por_sector.get(x[2], 0) >= max_sector:
            continue
        por_sector[x[2]] = por_sector.get(x[2], 0) + 1
        out.append(x)
    return out


def construir(c, capital, u=None, datos=None, aid=None, ocupado=None):
    """Órdenes de compra de la cartera inicial, con el ADN del agente."""
    import random
    u = u or _u()
    perf = u["perfiles"][c["riesgo"]]
    gen = adn(aid, c, u)
    r = random.Random(_semilla(aid) + 7)
    ocupado = ocupado if ocupado is not None else ocupados(aid)
    etfs, acciones, cripto = candidatos(c, u)
    letras_de = {t: m for t, n, s, m in catalogo()}
    # Para no descargar cientos de precios: una muestra al azar (propia de cada agente) del catálogo permitido
    con_noticia = [a for a in acciones if a[0] in sesgo_noticias()]
    resto = [a for a in acciones if a not in con_noticia]
    muestra = con_noticia + (resto if len(resto) <= 120 else r.sample(resto, 120))
    if datos is None:
        datos = momentum([t for t, *_ in etfs + muestra + cripto])
    acciones = [a for a in muestra if a[0] in datos]  # solo lo que cotiza de verdad
    ef = max(perf["efectivo_min"], float(c.get("efectivo_min_pct", perf["efectivo_def"]))) / 100
    invertir = capital * (1 - ef)
    tope = capital * float(c.get("max_posicion_pct", perf["max_pos_def"])) / 100
    n = perf["posiciones"]
    hoy = dt.datetime.now(MAD).date().isoformat()

    w_cripto = perf["peso_cripto"] if cripto else 0
    w_etf = perf["peso_etf"] if acciones else (1 - w_cripto)
    if not etfs:
        w_etf = 0
    w_acc = max(0.0, 1 - w_etf - w_cripto) if acciones else 0
    if not acciones:
        w_etf = 1 - w_cripto if etfs else 0
    if not etfs and not acciones:
        w_cripto = 1 if cripto else 0

    noticias = sesgo_noticias()
    nota = lambda x: (puntuar(gen["estrategia"], datos.get(x[0], (0, 0.02, 0)), x[4] if len(x) > 4 else "", letras_de.get(x[0], ""))
                      + 0.15 * max(-2, min(2, noticias.get(x[0], 0))))
    etf_m = [e for e in etfs if e[3] == "etf"]
    etf_s = [e for e in etfs if e[3] == "etf_sector" and e[0] in datos]
    n_etf = max(1, round(n * w_etf)) if w_etf else 0
    sel_etf = etf_m[:n_etf] if len(etf_m) >= n_etf else etf_m + elegir(etf_s, n_etf - len(etf_m), nota, r, ocupado, 1)
    if len(etf_m) > n_etf:  # varios mercados elegidos: cada agente coge los suyos
        sel_etf = r.sample(etf_m, n_etf)
    n_acc = max(1, n - len(sel_etf) - (1 if cripto else 0)) if w_acc else 0
    sel_acc = elegir(acciones, n_acc, nota, r, ocupado) if n_acc else []
    sel_cri = cripto[:1] if w_cripto else []

    plan = []
    for grupo, peso in ((sel_etf, w_etf), (sel_acc, w_acc), (sel_cri, w_cripto)):
        if not grupo or peso <= 0:
            continue
        # pesos algo distintos entre valores (no todos iguales), también propios de cada agente
        crudos = [0.7 + 0.6 * r.random() for _ in grupo]
        tot = sum(crudos)
        plan += [[*x[:4], min(invertir * peso * w / tot, tope)] for x, w in zip(grupo, crudos)]
    for _ in range(5):
        sobra = invertir - sum(x[4] for x in plan)
        huecos = [x for x in plan if x[3] != "cripto" and x[4] < tope - 1]
        if sobra < 50 or not huecos:
            break
        for x in huecos:
            x[4] = min(tope, x[4] + sobra / len(huecos))
    ordenes = []
    for t, nombre, sector, tipo, cada in plan:
        if cada < 50:
            continue
        m = datos.get(t)
        razon = (f"En 3 meses ha hecho {'+' if m[0] >= 0 else ''}{coma(m[0] * 100)} % y en el último mes {'+' if m[2] >= 0 else ''}{coma(m[2] * 100)} %." if m and len(m) > 2
                 else "Encaja con los mercados que has elegido.")
        stop = stop_del_agente(perf, m)
        ordenes.append({
            "tipo": "COMPRA", "ticker": t, "nombre": nombre, "sector": sector,
            "importe": round(cada, 2), "stop_pct": stop,
            "objetivo_pct": perf["objetivo_pct"], "trailing": perf["trailing"],
            "estrategia": f"Cartera inicial · {gen['texto'].lower()}",
            "motivo": [
                (f"Encaja con tu perfil {perf['nombre'].lower()} y con el mercado {sector} que has elegido." if tipo == "etf"
                 else "Solo compro bitcoin, como pediste." if tipo == "cripto"
                 else f"Mi estilo: {gen['texto'].lower()}. Sector {sector.lower()}."),
                f"Peso de un {coma(cada / capital * 100)} % de la cartera; mi stop-loss: {coma(stop)} %.",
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
            "adn": adn(aid, c, u),
        },
        "inicio": {"fecha": hoy, "capital": capital},
        "efectivo": capital, "posiciones": [], "operaciones": [], "historial": [], "comisiones": 0,
    }
    ords = {"nota": "Las escribe el robot (cartera inicial) y la IA de la noche.", "pendientes": construir(c, capital, u, aid=aid), "ajustes": []}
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


def sincronizar_control():
    """Copia a data/control.json la parada de emergencia de Administración. Si Supabase falla, se queda como estaba."""
    p = os.path.join(BASE, "data", "control.json")
    try:
        filas = _supabase("ajustes?select=compras_pausadas&id=eq.1")
    except Exception as e:
        print("No se pudo leer la parada de emergencia (se mantiene la última):", e)
        return
    if not filas:
        return
    pausadas = bool(filas[0].get("compras_pausadas"))
    if bool((_cargar(p, {}) or {}).get("compras_pausadas")) != pausadas or not os.path.exists(p):
        _guardar(p, {"nota": "Parada de emergencia de Administración: con compras_pausadas = true nadie compra; las ventas y los stops siguen.",
                     "compras_pausadas": pausadas, "desde": dt.datetime.now(MAD).isoformat(timespec="minutes")})
        print("Compras", "EN PAUSA" if pausadas else "en marcha", "por Administración")


def retirar_bajas():
    """Cuentas borradas: quita su cartera de la web y de la clasificación. Solo con baja apuntada en la base de datos."""
    try:
        filas = _supabase("bajas?select=agente_id")
    except Exception as e:
        print("No se pudieron leer las bajas:", e)
        return
    for f in filas or []:
        aid = str(f.get("agente_id", ""))
        carpeta = os.path.join(DIR, aid)
        if not ID_OK.match(aid) or not os.path.isdir(carpeta):
            continue
        nombre = ((_cargar(os.path.join(carpeta, "estado.json"), {}) or {}).get("agente") or {}).get("nombre")
        shutil.rmtree(carpeta)
        rk_p = os.path.join(BASE, "data", "ranking.json")
        rk = _cargar(rk_p)
        if rk and nombre:
            rk["agentes"] = [x for x in rk.get("agentes", []) if not (x.get("tipo") == "personal" and x.get("nombre") == nombre)]
            _guardar(rk_p, rk)
        print(f"Agente {aid}: cuenta borrada, cartera retirada")


def sincronizar(avisar=False):
    """Trae de Supabase los agentes nuevos o cambiados. Nunca rompe el robot."""
    nuevos = []
    try:
        filas = _supabase("agentes?select=id,config,creado,pausado,aprobado,foto")
    except Exception as e:
        print("Supabase no responde:", e)
        return nuevos
    if filas is None:
        return nuevos
    sincronizar_control()
    retirar_bajas()
    u = _u()
    avisados_p = os.path.join(DIR, "pendientes.json")
    avisados = set((_cargar(avisados_p, {}) or {}).get("avisados", []))
    pendientes_ahora = set()
    for f in filas:
        aid, c = str(f.get("id", "")), f.get("config") or {}
        if not ID_OK.match(aid):
            continue
        if f.get("aprobado") is False and _cargar(os.path.join(DIR, aid, "config.json")) is None:
            # Agente nuevo sin aprobar: no se le crea cartera hasta que la administradora lo active
            pendientes_ahora.add(aid)
            if avisar and aid not in avisados:
                nuevos.append(f"PENDIENTE «{str(c.get('nombre', '?')).strip()[:40]}» espera tu aprobación en Administración")
            continue
        err, _ = validar(c, u)
        if err:
            print(f"Agente {aid} con parámetros incoherentes, se ignora: {err[0]}")
            continue
        cfg_p = os.path.join(DIR, aid, "config.json")
        actual = _cargar(cfg_p)
        if actual is None:
            try:
                crear(aid, c, (f.get("creado") or "")[:10] or None)
                p = u["perfiles"][c["riesgo"]]["nombre"].lower()
                nuevos.append(f"«{c['nombre'].strip()[:40]}» · perfil {p} · {miles(float(c['capital']))} €")
            except Exception as e:
                print(f"No se pudo crear el agente {aid}:", e)
            continue
        elif bool(actual.get("pausado")) != (bool(f.get("pausado")) or f.get("aprobado") is False):
            actual["pausado"] = bool(f.get("pausado")) or f.get("aprobado") is False   # desactivado = congelado
            _guardar(cfg_p, actual)
            print(f"Agente {aid}: {'PAUSADO por administración' if actual['pausado'] else 'reanudado'}")
        if actual is not None:
            _foto(aid, f.get("foto"))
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
    if avisar and pendientes_ahora != avisados:  # solo el bot (que manda el aviso) apunta a quién ha avisado
        _guardar(avisados_p, {"nota": "Agentes nuevos pendientes de aprobación ya avisados al móvil (solo ids).",
                              "avisados": sorted(pendientes_ahora)})
    return nuevos


FOTO_OK = re.compile(r"^https://[a-z0-9]+\.supabase\.co/storage/v1/object/public/avatares/[0-9a-f-]{36}/[A-Za-z0-9._-]+$")


def _foto(aid, url):
    """Copia la foto de perfil del usuario a su estado y a la clasificación (solo URLs de nuestro almacén)."""
    url = url if url and FOTO_OK.match(url) else None
    est_p = os.path.join(DIR, aid, "estado.json")
    est = _cargar(est_p)
    if not est or est.get("agente", {}).get("foto") == url:
        return
    if url:
        est["agente"]["foto"] = url
    else:
        est["agente"].pop("foto", None)
    _guardar(est_p, est)
    # La clasificación se actualiza al momento (sin esperar a la próxima revisión del robot)
    rk_p = os.path.join(BASE, "data", "ranking.json")
    rk = _cargar(rk_p)
    if rk:
        for fila in rk.get("agentes", []):
            if fila.get("tipo") == "personal" and fila.get("nombre") == est["agente"].get("nombre"):
                if url:
                    fila["foto"] = url
                else:
                    fila.pop("foto", None)
        _guardar(rk_p, rk)
    print(f"Agente {aid}: foto de perfil {'actualizada' if url else 'quitada'}")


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


if __name__ == "__main__":
    # Bot de agentes nuevos: lo llama el vigilante cada pocos minutos, también con la bolsa cerrada.
    for linea in sincronizar(avisar="--avisar" in sys.argv) or []:
        print(("PENDIENTE: " + linea[10:]) if linea.startswith("PENDIENTE ") else ("NUEVO: " + linea))
