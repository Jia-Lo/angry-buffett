"""El Archivero: lee los informes oficiales de las empresas en la SEC (10-K anual y 10-Q trimestral) y mide
cuánto han cambiado respecto al informe comparable del año anterior.

La idea (estudiada como «Lazy Prices»): las empresas cambian poco sus informes de un año a otro. Cuando de
pronto los reescriben mucho, a menudo están contando algo nuevo y no siempre bueno, y el mercado tarda en
notarlo porque casi nadie compara documentos tan largos. Una IA puede hacerlo en segundos.

Qué guarda (data/oraculo/archivero.json, una empresa por línea):
  {"TICKER": {"cik": 320193, "informes": [[aceptado, forma, similitud_coseno, similitud_jaccard, numero], ...]}}
  Solo números: no se guarda el texto de los informes. La IA del oráculo usa estos números con la fecha y hora en
  que la SEC aceptó cada informe, así que nunca mira el futuro.

La SEC pide que todo programa que descargue de EDGAR se identifique con un contacto real. Se lee del secreto
SEC_CONTACTO de GitHub (por ejemplo: "angrybuffett.com Nombre correo@ejemplo.com"). Sin él, no se descarga nada.

Uso: python robot/archivero.py                 (diario: busca informes nuevos)
     python robot/archivero.py --historico     (rellena los últimos ~3 años; se puede repetir, continúa donde lo dejó)
"""
import collections
import datetime as dt
import html
import json
import math
import os
import re
import sys
import time

import requests

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RUTA = os.path.join(BASE, "data", "oraculo", "archivero.json")
FORMAS = {"10-K", "10-Q"}
MAX_BYTES = 4_000_000          # basta con los primeros 4 MB de cada informe
PAUSA = 0.13                   # la SEC permite hasta 10 peticiones por segundo; vamos por debajo


def sesion():
    contacto = os.environ.get("SEC_CONTACTO", "").strip()
    if "@" not in contacto:
        return None
    s = requests.Session()
    s.headers.update({"User-Agent": contacto, "Accept-Encoding": "gzip, deflate"})
    return s


def pedir(s, url, json_=True, tope=None):
    for k in range(4):
        time.sleep(PAUSA)
        try:
            r = s.get(url, timeout=60, stream=tope is not None)
            if r.status_code == 429 or r.status_code >= 500:
                time.sleep(2 + 4 * k); continue
            if r.status_code != 200:
                return None
            if tope:
                trozos, total = [], 0
                for c in r.iter_content(65536):
                    trozos.append(c); total += len(c)
                    if total >= tope:
                        break
                r.close()
                return b"".join(trozos).decode("utf-8", "ignore")
            return r.json() if json_ else r.text
        except Exception:
            time.sleep(2)
    return None


def palabras(texto):
    texto = re.sub(r"(?is)<(script|style|ix:header).*?</\1>", " ", texto)
    texto = html.unescape(re.sub(r"(?s)<[^>]+>", " ", texto)).lower()
    return collections.Counter(re.findall(r"[a-z]{3,}", texto))


def similitudes(a, b):
    if not a or not b:
        return None, None
    comunes = set(a) & set(b)
    num = sum(a[w] * b[w] for w in comunes)
    den = math.sqrt(sum(v * v for v in a.values())) * math.sqrt(sum(v * v for v in b.values()))
    jac = len(comunes) / len(set(a) | set(b))
    return (round(num / den, 5) if den else None), round(jac, 5)


def cargar():
    try:
        with open(RUTA, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def guardar(d):
    os.makedirs(os.path.dirname(RUTA), exist_ok=True)
    with open(RUTA, "w", encoding="utf-8") as f:
        f.write("{\n" + ",\n".join(f"{json.dumps(t)}:{json.dumps(d[t], separators=(',', ':'))}" for t in sorted(d)) + "\n}\n")


def informes(s, cik, desde):
    """10-K y 10-Q (sin enmiendas) de una empresa desde una fecha, del más antiguo al más nuevo."""
    j = pedir(s, f"https://data.sec.gov/submissions/CIK{cik:010d}.json")
    if not j:
        return []
    bloques = [j["filings"]["recent"]]
    for extra in j["filings"].get("files", []):
        if extra.get("filingTo", "9999") >= desde:
            e = pedir(s, f"https://data.sec.gov/submissions/{extra['name']}")
            if e:
                bloques.append(e)
    out = []
    for f in bloques:
        for k, forma in enumerate(f.get("form", [])):
            if forma in FORMAS and f["filingDate"][k] >= desde and f["primaryDocument"][k]:
                out.append({"forma": forma, "fecha": f["filingDate"][k], "aceptado": f["acceptanceDateTime"][k],
                            "acc": f["accessionNumber"][k], "doc": f["primaryDocument"][k]})
    return sorted({x["acc"]: x for x in out}.values(), key=lambda x: x["aceptado"])


def comparable(lista, x):
    """El informe del mismo tipo de hace aproximadamente un año (mismo trimestre)."""
    d = dt.date.fromisoformat(x["fecha"])
    cand = [y for y in lista if y["forma"] == x["forma"] and 300 <= (d - dt.date.fromisoformat(y["fecha"])).days <= 430]
    return min(cand, key=lambda y: abs((d - dt.date.fromisoformat(y["fecha"])).days - 365)) if cand else None


def main():
    historico = "--historico" in sys.argv
    s = sesion()
    if s is None:
        print("Falta el secreto SEC_CONTACTO (un contacto real, como pide la SEC): El Archivero no descarga nada hoy.")
        return
    limite = time.time() + (95 if historico else 20) * 60
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from oraculo import catalogo
    cat = catalogo()
    mapa = pedir(s, "https://www.sec.gov/files/company_tickers.json") or {}
    cik = {v["ticker"].upper(): int(v["cik_str"]) for v in mapa.values()}
    d = cargar()
    hoy = dt.date.today()
    desde = (hoy - dt.timedelta(days=365 * 3 + 120)).isoformat() if historico else (hoy - dt.timedelta(days=420)).isoformat()
    pendientes = [t for t in sorted(cat) if t.replace(".", "-") in cik or t in cik]
    # primero los que aún no tienen nada
    pendientes.sort(key=lambda t: (bool((d.get(t) or {}).get("completo")) if historico else 0, t))
    hechos = nuevos = 0
    for t in pendientes:
        if time.time() > limite:
            print("Tiempo agotado: se sigue en la próxima ejecución")
            break
        if historico and (d.get(t) or {}).get("completo"):
            continue
        c = cik.get(t, cik.get(t.replace(".", "-")))
        e = d.setdefault(t, {"cik": c, "informes": []})
        ya = {x[4] for x in e["informes"]}
        lista = informes(s, c, desde)
        textos = {}
        for x in lista:
            if x["acc"] in ya or x["fecha"] < (hoy - dt.timedelta(days=365 * 3)).isoformat() and historico:
                continue
            y = comparable(lista, x)
            if not y:
                continue
            for z in (x, y):
                if z["acc"] not in textos:
                    url = f"https://www.sec.gov/Archives/edgar/data/{c}/{z['acc'].replace('-', '')}/{z['doc']}"
                    txt = pedir(s, url, json_=False, tope=MAX_BYTES)
                    textos[z["acc"]] = palabras(txt) if txt else None
            cs, jc = similitudes(textos.get(x["acc"]), textos.get(y["acc"]))
            if cs is not None:
                e["informes"].append([x["aceptado"], x["forma"], cs, jc, x["acc"]]); nuevos += 1
            if time.time() > limite:
                break
        e["informes"].sort()
        if historico and time.time() <= limite:
            e["completo"] = True
        hechos += 1
        if hechos % 25 == 0:
            guardar(d); print(f"  {hechos} empresas revisadas · {nuevos} informes comparados", flush=True)
    guardar(d)
    total = sum(len(v["informes"]) for v in d.values())
    print(f"El Archivero: {hechos} empresas revisadas hoy, {nuevos} informes nuevos comparados, {total} en total, "
          f"{sum(1 for v in d.values() if v.get('completo'))} empresas con el histórico completo")


if __name__ == "__main__":
    main()
