"""
Vigilante del mercado de Angry Buffett.

Arranca una vez (por horario, a mano o porque una IA lo despierta) y ya no se
apaga nunca: se pasa el relevo a sí mismo cada ~5,5 h. Desde ahí:
  - con Wall Street abierto, hace una ronda cada 15 minutos (órdenes, stops,
    objetivos y valoración);
  - al cerrar, hace la valoración de cierre una sola vez y queda de guardia
    (dormido) hasta la siguiente apertura, también los fines de semana;
  - avisa al móvil (ntfy) en la apertura, en el cierre y si algo falla;
  - si está a punto de llegar al límite de 6 horas de GitHub, se relanza solo.

Cada ronda parte de la última versión publicada de los datos y, si alguien
(una IA) escribió a la vez, la ronda se repite desde cero: nunca se pierde nada.
"""
import datetime as dt
import json
import os
import subprocess
import sys
import time
import urllib.request
from zoneinfo import ZoneInfo

NY = ZoneInfo("America/New_York")
RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CADA_MIN = 15
LIMITE_SEG = 5 * 3600 + 30 * 60      # se relanza antes de las 6 h que permite GitHub
INICIO = time.time()


def sh(*args, check=True):
    print("$", " ".join(args), flush=True)
    return subprocess.run(args, cwd=RAIZ, check=check)


def ronda(modo):
    """Datos frescos -> robot -> guardar. Hasta 4 intentos si alguien escribió a la vez."""
    for intento in range(4):
        sh("git", "fetch", "--quiet", "origin", "main")
        sh("git", "reset", "--quiet", "--hard", "origin/main")
        r = subprocess.run([sys.executable, "robot/ejecutar.py", modo], cwd=RAIZ)
        if r.returncode != 0:
            print("El robot terminó con error; se reintenta en 30 s", flush=True)
            time.sleep(30)
            continue
        sh("git", "add", "data")
        if subprocess.run(["git", "diff", "--cached", "--quiet"], cwd=RAIZ).returncode == 0:
            return True
        hora = dt.datetime.now(ZoneInfo("Europe/Madrid")).strftime("%Y-%m-%d %H:%M")
        sh("git", "commit", "--quiet", "-m", f"Robot de mercado ({modo}): {hora}")
        if subprocess.run(["git", "push", "--quiet", "origin", "HEAD:main"], cwd=RAIZ).returncode == 0:
            return True
        print("Alguien guardó a la vez; repito la ronda con los datos nuevos", flush=True)
        time.sleep(5)
    return False


NUEVOS_CADA_SEG = 5 * 60   # cada 5 minutos mira si alguien ha creado un agente


def revisar_nuevos():
    """Bot de agentes nuevos: si alguien ha creado un agente en mi-agente.html, le prepara
    la cartera al momento (aunque la bolsa esté cerrada) y avisa al móvil."""
    try:
        sh("git", "fetch", "--quiet", "origin", "main", check=False)
        sh("git", "reset", "--quiet", "--hard", "origin/main", check=False)
        r = subprocess.run([sys.executable, "robot/agentes.py", "--avisar"], cwd=RAIZ, capture_output=True, text=True, timeout=600)
        print(r.stdout[-2000:], r.stderr[-1000:], flush=True)
        nuevos = [l[7:] for l in r.stdout.splitlines() if l.startswith("NUEVO: ")]
        pendientes = [l[11:] for l in r.stdout.splitlines() if l.startswith("PENDIENTE: ")]
        sh("git", "add", "data", check=False)
        if subprocess.run(["git", "diff", "--cached", "--quiet"], cwd=RAIZ).returncode == 0:
            return
        sh("git", "commit", "--quiet", "-m", f"Bot de agentes nuevos: {len(nuevos) or 'cambios'}", check=False)
        if subprocess.run(["git", "push", "--quiet", "origin", "HEAD:main"], cwd=RAIZ).returncode != 0:
            return  # alguien guardó a la vez: se reintenta en la siguiente vuelta
        if pendientes:
            aviso("🕓 Agente pendiente de aprobar" if len(pendientes) == 1 else f"🕓 {len(pendientes)} agentes pendientes de aprobar",
                  "\n".join(pendientes) + "\nEntra en Mi agente → Administración y pulsa «Activar agente».",
                  prioridad=4, etiquetas=["hourglass"])
        if nuevos:
            aviso("👤 Agente nuevo" if len(nuevos) == 1 else f"👤 {len(nuevos)} agentes nuevos",
                  "\n".join(nuevos) + "\nCartera preparada: se compra en la próxima apertura y esta noche la IA la revisa con las noticias.",
                  prioridad=3, etiquetas=["bust_in_silhouette"])
    except Exception as e:
        print("El bot de agentes nuevos ha fallado (no pasa nada, reintenta en 5 min):", e, flush=True)


BOTON_CADA_SEG = 60       # cada minuto mira si se ha pulsado el botón «Poner todo en marcha»
_boton_lanzado = [0.0]


def mirar_boton():
    """Si alguien ha pulsado el botón de Administración, lanza el flujo que lo atiende (boton.yml)."""
    if time.time() - _boton_lanzado[0] < 300:
        return
    try:
        sys.path.insert(0, os.path.join(RAIZ, "robot"))
        import boton
        if boton.hay_peticion() and not boton.en_marcha("boton.yml"):
            boton.lanzar("boton.yml")
            _boton_lanzado[0] = time.time()
            print("Botón pulsado: lanzo la actualización completa", flush=True)
    except Exception as e:
        print("No se pudo mirar el botón:", e, flush=True)


def siesta(seg):
    """Duerme a trozos de 1 minuto: entre trozo y trozo mira el botón y, cada 5 minutos, si hay agentes nuevos."""
    fin = time.time() + max(0, seg)
    ultimo_nuevos = time.time()
    while True:
        queda = fin - time.time()
        if queda <= 0:
            return
        time.sleep(min(queda, BOTON_CADA_SEG))
        mirar_boton()
        if fin - time.time() > 60 and time.time() - ultimo_nuevos >= NUEVOS_CADA_SEG:
            revisar_nuevos()
            ultimo_nuevos = time.time()


def cierre_hecho_hoy():
    hoy = dt.datetime.now(NY).date().isoformat()
    sh("git", "fetch", "--quiet", "origin", "main", check=False)
    sh("git", "reset", "--quiet", "--hard", "origin/main", check=False)
    try:
        with open(os.path.join(RAIZ, "data", "estado.json"), encoding="utf-8") as f:
            return json.load(f).get("ultimo_cierre_ny") == hoy
    except Exception:
        return False


def mercado_hoy_abierto():
    """Comprueba con el precio de SPY si hoy hay sesión (detecta festivos)."""
    sys.path.insert(0, os.path.join(RAIZ, "robot"))
    import ejecutar
    ejecutar._cache.clear()
    return ejecutar.mercado_abierto()


def aviso(titulo, mensaje, prioridad=3, etiquetas=None):
    """Aviso ligero al móvil (ntfy), si está configurado. Nunca rompe el robot."""
    try:
        sys.path.insert(0, os.path.join(RAIZ, "robot"))
        import ejecutar
        ejecutar.enviar_aviso(titulo, mensaje, prioridad, etiquetas or [])
    except Exception as e:
        print("No se pudo enviar el aviso:", e, flush=True)


def relanzar():
    """Pasa el relevo a un robot nuevo (sin depender de los horarios de GitHub)."""
    token, repo = os.environ.get("GITHUB_TOKEN"), os.environ.get("GITHUB_REPOSITORY")
    if not token or not repo:
        return False
    req = urllib.request.Request(
        f"https://api.github.com/repos/{repo}/actions/workflows/robot.yml/dispatches",
        data=json.dumps({"ref": "main", "inputs": {"modo": "vigilar"}}).encode(),
        headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"},
        method="POST")
    for intento in range(3):
        try:
            urllib.request.urlopen(req, timeout=15).read()
            print("Relevo lanzado: el robot sigue de guardia", flush=True)
            return True
        except Exception as e:
            print("No se pudo relanzar:", e, flush=True)
            time.sleep(20)
    aviso("⚠️ Robot sin relevo",
          "El robot de Angry Buffett no ha podido relanzarse. La IA de la noche lo despertará; "
          "si no, despiértalo a mano desde GitHub (Actions → robot de mercado → Run workflow).",
          prioridad=4, etiquetas=["warning"])
    return False


def proxima_apertura(ahora, festivo=None):
    """Siguiente apertura (9:31 NY) en día laborable, saltando hoy si ya pasó o es festivo."""
    ap = ahora.replace(hour=9, minute=31, second=0, microsecond=0)
    if ahora >= ap or ahora.weekday() >= 5 or festivo == ahora.date():
        ap += dt.timedelta(days=1)
    while ap.weekday() >= 5:
        ap += dt.timedelta(days=1)
    return ap.replace(hour=9, minute=31, second=0, microsecond=0)


def guardia(ahora, festivo=None):
    """Mercado cerrado: espera dormido a la apertura. Si no llega antes del límite de
    GitHub, pasa el relevo a un robot nuevo. Devuelve True si hay que seguir en el bucle."""
    objetivo = proxima_apertura(ahora, festivo)
    queda = LIMITE_SEG - (time.time() - INICIO)
    if (objetivo - ahora).total_seconds() <= queda:
        dormir_hasta(objetivo)
        return True
    print(f"De guardia: duermo {int(queda // 60)} min y paso el relevo "
          f"(próxima apertura {objetivo:%a %d %H:%M} NY)", flush=True)
    if queda > 0:
        siesta(queda)
    relanzar()
    return False


def leer_estado():
    sh("git", "fetch", "--quiet", "origin", "main", check=False)
    sh("git", "reset", "--quiet", "--hard", "origin/main", check=False)
    try:
        with open(os.path.join(RAIZ, "data", "estado.json"), encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def dormir_hasta(siguiente):
    seg = (siguiente - dt.datetime.now(NY)).total_seconds()
    if seg > 0:
        print(f"Durmiendo {int(seg // 60)} min hasta las {siguiente:%H:%M} de Nueva York", flush=True)
        siesta(seg)


def main():
    modo = (sys.argv[1] if len(sys.argv) > 1 else "vigilar").strip().lower()
    if modo in ("hora", "cierre", "forzar"):          # ejecución suelta, sin bucle
        ronda(modo)
        return

    try:
        vigilar_siempre()
    except Exception as e:
        print("Error inesperado en el vigilante:", e, flush=True)
        aviso("⚠️ Robot con error", f"El vigilante ha fallado ({e}). Se relanza solo.",
              prioridad=4, etiquetas=["warning"])
        relanzar()


def vigilar_siempre():
    """El robot nunca se apaga: con el mercado abierto revisa cada 15 min; con el
    mercado cerrado queda de guardia y se pasa el relevo cada ~5,5 h."""
    confirmado = {}      # fecha NY -> True (hay sesión) / False (festivo)
    festivo = None
    while True:
        if time.time() - INICIO > LIMITE_SEG:
            relanzar()
            return
        ahora = dt.datetime.now(NY)
        hoy = ahora.date()
        apertura = ahora.replace(hour=9, minute=31, second=0, microsecond=0)
        cierre = ahora.replace(hour=16, minute=5, second=0, microsecond=0)
        laborable = ahora.weekday() < 5 and festivo != hoy

        if not laborable or ahora < apertura or ahora >= cierre:
            if laborable and ahora >= cierre:
                if not cierre_hecho_hoy():
                    ronda("cierre")
                    est = leer_estado()
                    ult = (est.get("historial") or [{}])[-1]
                    aviso("🏁 Cierre hecho", f"Valoración de cierre guardada. Little Warren: "
                          f"{ult.get('valor', '?')} € · S&P 500 en €: {ult.get('benchmark', '?')} €.",
                          prioridad=2, etiquetas=["checkered_flag"])
                else:
                    print("El cierre de hoy ya está hecho", flush=True)
            if not guardia(ahora, festivo):
                return
            continue

        # Mercado en horario: confirmar una vez al día que no es festivo
        if hoy not in confirmado and ahora >= ahora.replace(hour=9, minute=40):
            confirmado[hoy] = mercado_hoy_abierto()
            if not confirmado[hoy]:
                print("Hoy Wall Street no abre (festivo): solo valoración de cierre", flush=True)
                festivo = hoy
                if not cierre_hecho_hoy():
                    ronda("cierre")
                continue

        primera_de_hoy = (leer_estado().get("intradia") or {}).get("fecha") != hoy.isoformat()
        ok = ronda("hora")
        if primera_de_hoy:
            if ok:
                aviso("🟢 Robot en marcha", "Wall Street ha abierto y el robot ya ha hecho su primera "
                      "revisión. Seguirá cada 15 minutos hasta el cierre.", prioridad=2,
                      etiquetas=["green_circle"])
            else:
                aviso("⚠️ Robot con problemas", "La primera revisión de hoy ha fallado. Reintenta "
                      "en 15 minutos.", prioridad=4, etiquetas=["warning"])

        siguiente = ahora + dt.timedelta(minutes=CADA_MIN)
        siguiente = siguiente.replace(minute=(siguiente.minute // CADA_MIN) * CADA_MIN, second=30, microsecond=0)
        dormir_hasta(min(siguiente, cierre))


if __name__ == "__main__":
    main()
