import requests, time, re
UA = {"User-Agent": "angrybuffett.com oraculo research bot (https://github.com/Jia-Lo/angry-buffett)", "Accept-Encoding": "gzip, deflate"}
r = requests.get("https://www.sec.gov/files/company_tickers.json", headers=UA, timeout=30); print("tickers", r.status_code, len(r.content))
m = {v["ticker"]: v["cik_str"] for v in r.json().values()} if r.ok else {}
print(len(m), m.get("AAPL"), m.get("ASML"), m.get("TSM"))
cik = m.get("AAPL", 320193)
s = requests.get(f"https://data.sec.gov/submissions/CIK{cik:010d}.json", headers=UA, timeout=30); print("subs", s.status_code)
if s.ok:
    f = s.json()["filings"]["recent"]
    idx = [k for k, x in enumerate(f["form"]) if x in ("10-K", "10-Q")][:3]
    for k in idx:
        print(f["form"][k], f["filingDate"][k], f["acceptanceDateTime"][k], f["accessionNumber"][k], f["primaryDocument"][k])
    k = idx[0]; acc = f["accessionNumber"][k].replace("-", "")
    t0 = time.time(); d = requests.get(f"https://www.sec.gov/Archives/edgar/data/{cik}/{acc}/{f['primaryDocument'][k]}", headers=UA, timeout=60)
    print("doc", d.status_code, len(d.content), round(time.time() - t0, 2))
    print(len(s.json()["filings"].get("files", [])), "archivos de historial antiguo")
