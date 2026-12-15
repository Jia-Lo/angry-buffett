"""
Vigilante del mercado de Angry Buffett.

Basta con que arranque UNA vez al día (por horario, a mano o porque una IA lo
despierta). Desde ahí:
  - con Wall Street abierto, hace una ronda cada 15 minutos (órdenes, stops,
    objetivos y valoración);
  - al cerrar, hace la valoración de cierre una sola vez y se apaga;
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


def relanzar():
    token, repo = os.environ.get("GITHUB_TOKEN"), os.environ.get("GITHUB_REPOSITORY")
    if not token or not repo:
        return
    req = urllib.request.Request(
        f"https://api.github.com/repos/{repo}/actions/workflows/robot.yml/dispatches",
        data=json.dumps({"ref": "main", "inputs": {"modo": "vigilar"}}).encode(),
        headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"},
        method="POST")
    try:
        urllib.request.urlopen(req, timeout=15).read()
        print("Relanzado para seguir vigilando", flush=True)
    except Exception as e:
        print("No se pudo relanzar:", e, flush=True)


def dormir_hasta(siguiente):
    seg = (siguiente - dt.datetime.now(NY)).total_seconds()
    if seg > 0:
        print(f"Durmiendo {int(seg // 60)} min hasta las {siguiente:%H:%M} de Nueva York", flush=True)
        time.sleep(seg)


def main():
    modo = (sys.argv[1] if len(sys.argv) > 1 else "vigilar").strip().lower()
    if modo in ("hora", "cierre", "forzar"):          # ejecución suelta, sin bucle
        ronda(modo)
        return

    sesion_confirmada = None
    while True:
        ahora = dt.datetime.now(NY)
        apertura = ahora.replace(hour=9, minute=31, second=0, microsecond=0)
        cierre = ahora.replace(hour=16, minute=5, second=0, microsecond=0)

        if ahora.weekday() >= 5:
            print("Fin de semana: nada que hacer", flush=True)
            return
        if ahora < apertura:
            if (apertura - ahora).total_seconds() > LIMITE_SEG - (time.time() - INICIO):
                print("Demasiado pronto para esperar a la apertura", flush=True)
                return
            dormir_hasta(apertura)
            continue
        if ahora >= cierre:
            if not cierre_hecho_hoy():
                ronda("cierre")
            else:
                print("El cierre de hoy ya está hecho", flush=True)
            return

        # Mercado en horario: confirmar una vez que hoy no es festivo
        if sesion_confirmada is None and ahora >= ahora.replace(hour=9, minute=40):
            sesion_confirmada = mercado_hoy_abierto()
            if not sesion_confirmada:
                print("Hoy Wall Street no abre (festivo): solo valoración de cierre", flush=True)
                if not cierre_hecho_hoy():
                    ronda("cierre")
                return

        ronda("hora")

        if time.time() - INICIO > LIMITE_SEG:
            relanzar()
            return
        siguiente = ahora + dt.timedelta(minutes=CADA_MIN)
        siguiente = siguiente.replace(minute=(siguiente.minute // CADA_MIN) * CADA_MIN, second=30, microsecond=0)
        dormir_hasta(min(siguiente, cierre))


if __name__ == "__main__":
    main()
