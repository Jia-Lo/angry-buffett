"""
Botón «Poner todo en marcha» (mi-agente.html → Administración, solo la administradora principal).

La página deja una petición en Supabase (tabla peticiones_actualizar, ver agentes/boton.sql).
La recoge este script, que lanza el flujo .github/workflows/boton.yml:
  - cada minuto, el vigilante (si está vivo) mira si hay una petición y lanza el flujo;
  - cada 10 minutos, el propio flujo se arranca solo como respaldo, por si el vigilante
    se ha quedado parado.

Qué hace con una petición:
  1. Si el vigilante (robot de mercado) no está en marcha, lo despierta.
  2. Bolsa abierta: una ronda completa ahora (precios, órdenes, stops, objetivos, duelos y ranking).
     Bolsa ya cerrada hoy sin valoración de cierre: la hace. Si no, no toca precios.
  3. Revisa agentes nuevos o pendientes.
  4. Trae los titulares de última hora de Yahoo Finance de los valores en cartera (data/ultima_hora.json).
  5. Si el oráculo no ha corrido desde el último cierre, lo lanza y, al acabar, el cerebro.
  6. Deja en Supabase un resumen de lo que ha hecho, que se ve debajo del botón.

Las sesiones de Claude (las 15 noticias comentadas y las decisiones de las IA) siguen su horario:
no se pueden arrancar desde GitHub.
"""
import datetime as dt
import json
import os
import subprocess
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import vigilante as V   # noqa: E402  (ronda, revisar_nuevos, cierre_hecho_hoy, aviso...)

RAIZ, NY, MAD = V.RAIZ, V.NY, V.ZoneInfo("Europe/Madrid")
TABLA = "peticiones_actualizar"


# ------------------------------------------------------------------ Supabase y GitHub
def sb(ruta, metodo="GET", cuerpo=None, devolver=False):
    url, key = os.environ.get("SUPABASE_URL", "").rstrip("/"), os.environ.get("SUPABASE_SERVICE_KEY", "")
    if not url or not key:
        return None
    h = {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json",
         "Prefer": "return=representation" if devolver else "return=minimal"}
    req = urllib.request.Request(f"{url}/rest/v1/{ruta}", headers=h, method=metodo,
                                 data=json.dumps(cuerpo).encode() if cuerpo is not None else None)
    with urllib.request.urlopen(req, timeout=20) as r:
        t = r.read()
        return json.loads(t) if t else None


def gh(ruta, metodo="GET", cuerpo=None):
    token, repo = os.environ.get("GITHUB_TOKEN"), os.environ.get("GITHUB_REPOSITORY", "Jia-Lo/angry-buffett")
    if not token:
        return None
    req = urllib.request.Request(f"https://api.github.com/repos/{repo}/{ruta}", method=metodo,
                                 data=json.dumps(cuerpo).encode() if cuerpo is not None else None,
                                 headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=20) as r:
        t = r.read()
        return json.loads(t) if t else {}


def lanzar(flujo, entradas=None):
    gh(f"actions/workflows/{flujo}/dispatches", "POST", {"ref": "main", **({"inputs": entradas} if entradas else {})})


def en_marcha(flujo):
    n = 0
    for estado in ("in_progress", "queued"):
        r = gh(f"actions/workflows/{flujo}/runs?status={estado}&per_page=5") or {}
        n += int(r.get("total_count", 0))
    return n


def hay_peticion():
    """Para el vigilante: ¿hay alguna petición pendiente? (consulta barata)."""
    try:
        return bool(sb(f"{TABLA}?select=id&estado=eq.pendiente&limit=1"))
    except Exception:
        return False


def tomar():
    """Se queda con la petición pendiente más antigua (solo una ejecución puede tomarla)."""
    # las que se quedaron colgadas más de una hora se dan por fallidas
    hace = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
    try:
        sb(f"{TABLA}?estado=eq.en_marcha&creada=lt.{hace}", "PATCH",
           {"estado": "fallida", "resumen": "Se quedó a medias (más de una hora sin terminar).", "terminada": ahora_iso()})
    except Exception as e:
        print("No se pudieron limpiar peticiones viejas:", e)
    filas = sb(f"{TABLA}?select=id&estado=eq.pendiente&order=id.asc&limit=1") or []
    if not filas:
        return None
    r = sb(f"{TABLA}?id=eq.{filas[0]['id']}&estado=eq.pendiente", "PATCH", {"estado": "en_marcha"}, devolver=True)
    return filas[0]["id"] if r else None


def ahora_iso():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


# ------------------------------------------------------------------ las tareas
def bolsa():
    ahora = dt.datetime.now(NY)
    apertura = ahora.replace(hour=9, minute=31, second=0, microsecond=0)
    cierre = ahora.replace(hour=16, minute=5, second=0, microsecond=0)
    laborable = ahora.weekday() < 5
    if laborable and apertura <= ahora < cierre and V.mercado_hoy_abierto():
        return "📈 Bolsa abierta: precios, órdenes, stops, duelos y ranking actualizados ahora." if V.ronda("hora") \
            else "⚠️ Bolsa abierta, pero la ronda de precios ha fallado: el vigilante lo reintentará en 15 minutos."
    if laborable and ahora >= cierre and not V.cierre_hecho_hoy() and V.mercado_hoy_abierto():
        return "🏁 Faltaba la valoración de cierre de hoy: hecha." if V.ronda("cierre") \
            else "⚠️ No se pudo hacer la valoración de cierre: se reintentará."
    return "🌙 Bolsa cerrada: no hay precios nuevos (los del último cierre ya están guardados)."


def titulares():
    """Titulares reales de Yahoo Finance de los valores en cartera (sin resumir, con enlace)."""
    import yfinance as yf
    tick = ["SPY", "QQQ"]
    for p in ("data/estado.json", "data/angry/estado.json"):
        try:
            with open(os.path.join(RAIZ, p), encoding="utf-8") as f:
                tick += [x["ticker"] for x in json.load(f).get("posiciones", [])]
        except Exception:
            pass
    vistos, items = {}, []
    limite = dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=48)
    for t in dict.fromkeys(tick):
        try:
            lista = yf.Ticker(t).news or []
        except Exception as e:
            print("Sin titulares de", t, e)
            continue
        for n in lista[:8]:
            c = n.get("content") or n
            titulo = (c.get("title") or "").strip()
            url = (c.get("canonicalUrl") or {}).get("url") or (c.get("clickThroughUrl") or {}).get("url") or c.get("link")
            fuente = (c.get("provider") or {}).get("displayName") or c.get("publisher") or "Yahoo Finance"
            f = c.get("pubDate") or c.get("displayTime")
            try:
                fecha = dt.datetime.fromisoformat(f.replace("Z", "+00:00")) if f else dt.datetime.fromtimestamp(int(c.get("providerPublishTime")), dt.timezone.utc)
            except Exception:
                continue
            if not titulo or not url or fecha < limite:
                continue
            if url in vistos:
                if t not in vistos[url]["tickers"]:
                    vistos[url]["tickers"].append(t)
                continue
            it = {"titulo": titulo, "url": url, "fuente": fuente, "fecha": fecha.isoformat(timespec="minutes"), "tickers": [t]}
            vistos[url] = it
            items.append(it)
        time.sleep(0.4)
    items.sort(key=lambda x: x["fecha"], reverse=True)
    return items[:24]


def guardar_titulares(items):
    datos = {"nota": "Titulares automáticos de Yahoo Finance (sin resumir) de los valores en cartera. Los trae el botón «Poner todo en marcha».",
             "actualizado": dt.datetime.now(MAD).isoformat(timespec="minutes"), "items": items}
    for _ in range(4):
        V.sh("git", "fetch", "--quiet", "origin", "main", check=False)
        V.sh("git", "reset", "--quiet", "--hard", "origin/main", check=False)
        with open(os.path.join(RAIZ, "data", "ultima_hora.json"), "w", encoding="utf-8") as f:
            json.dump(datos, f, ensure_ascii=False, indent=1)
            f.write("\n")
        V.sh("git", "add", "data/ultima_hora.json", check=False)
        if subprocess.run(["git", "diff", "--cached", "--quiet"], cwd=RAIZ).returncode == 0:
            return True
        V.sh("git", "commit", "--quiet", "-m", "Botón: titulares de última hora", check=False)
        if subprocess.run(["git", "push", "--quiet", "origin", "HEAD:main"], cwd=RAIZ).returncode == 0:
            return True
        time.sleep(5)
    return False


def oraculo_al_dia():
    try:
        with open(os.path.join(RAIZ, "data", "estado.json"), encoding="utf-8") as f:
            cierre = ((json.load(f).get("historial") or [{}])[-1]).get("fecha")   # última sesión real (no cuenta festivos)
        with open(os.path.join(RAIZ, "data", "oraculo", "panel.json"), encoding="utf-8") as f:
            panel = json.load(f).get("fecha")
        return not cierre or (panel and panel >= cierre)
    except Exception:
        return True


def esperar(flujo, max_min):
    fin = time.time() + max_min * 60
    time.sleep(40)
    while time.time() < fin:
        if not en_marcha(flujo):
            return True
        time.sleep(30)
    return False


def main():
    os.environ.setdefault("GITHUB_REPOSITORY", "Jia-Lo/angry-buffett")
    pid = tomar()
    if not pid:
        print("No hay ninguna petición del botón.")
        return
    hecho = []
    print(f"Petición {pid}: ¡a ello!", flush=True)
    try:
        if en_marcha("robot.yml"):
            hecho.append("✅ El vigilante del mercado estaba en marcha.")
        else:
            lanzar("robot.yml", {"modo": "vigilar"})
            hecho.append("🔔 El vigilante del mercado estaba parado: lo he despertado.")
    except Exception as e:
        hecho.append(f"⚠️ No pude comprobar el vigilante ({e}).")
    try:
        hecho.append(bolsa())
    except Exception as e:
        hecho.append(f"⚠️ Fallo al actualizar la bolsa ({e}).")
    try:
        V.revisar_nuevos()
        hecho.append("👤 Agentes nuevos y pendientes revisados.")
    except Exception as e:
        hecho.append(f"⚠️ Fallo al revisar agentes ({e}).")
    try:
        items = titulares()
        if items and guardar_titulares(items):
            hecho.append(f"📰 {len(items)} titulares de última hora traídos de Yahoo Finance.")
        else:
            hecho.append("📰 No hay titulares nuevos de las últimas 48 horas.")
    except Exception as e:
        hecho.append(f"⚠️ No se pudieron traer titulares ({e}).")
    try:
        if oraculo_al_dia():
            hecho.append("🔮 El oráculo y el cerebro ya estaban al día con el último cierre.")
        else:
            lanzar("oraculo.yml")
            ok = esperar("oraculo.yml", 35)
            lanzar("cerebro.yml")
            hecho.append("🔮 Oráculo actualizado con el último cierre; el cerebro está calculando sus 1.000 futuros."
                         if ok else "🔮 Oráculo lanzado (aún calculando); después se lanzó el cerebro.")
    except Exception as e:
        hecho.append(f"⚠️ No se pudo lanzar el oráculo ({e}).")
    hecho.append("🗞️ Las noticias comentadas y las decisiones de las IA llegan con sus sesiones de Claude, a su hora.")
    resumen = "\n".join(hecho)
    print(resumen, flush=True)
    fallo = sum(1 for h in hecho if h.startswith("⚠️")) >= 3
    try:
        sb(f"{TABLA}?id=eq.{pid}", "PATCH", {"estado": "fallida" if fallo else "hecha", "resumen": resumen, "terminada": ahora_iso()})
    except Exception as e:
        print("No se pudo guardar el resumen en Supabase:", e)


if __name__ == "__main__":
    main()
