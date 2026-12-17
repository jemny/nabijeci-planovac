"""Official registers of charging points (R35, D40): complete where OSM and OCM miss most of the fast hubs.

* bnetza – Germany, Ladesäulenregister of the Bundesnetzagentur (CSV, about monthly; CC BY 4.0)
* irve   – France, Base nationale consolidée IRVE on transport.data.gouv.fr (CSV, daily; Licence Ouverte)
* eipa   – Poland, Ewidencja Infrastruktury Paliw Alternatywnych (UDT): all points from the public map, the details of
           fast ones one by one, cached in build/cache/eipa.json and refreshed after 28 days

Only CCS from 100 kW is taken (the app shows nothing slower abroad). Points of one network within 100 m are one station.
Each function returns station dicts like build_db.parse_osm(); an exception is caught in build_db and reported in meta.
"""
import csv
import datetime as dt
import html
import io
import json
import math
import os
import re
import subprocess
import time

import foreign

HERE = os.path.dirname(os.path.abspath(__file__))
UA = "Mozilla/5.0 (compatible; nabijeci-planovac/0.1; personal trip planner, weekly)"
MIN_KW = 100
BNETZA_PAGE = "https://www.bundesnetzagentur.de/DE/Fachthemen/ElektrizitaetundGas/E-Mobilitaet/start.html"
IRVE_URL = "https://transport.data.gouv.fr/resources/84013/download"
EIPA_URL = "https://eipa.udt.gov.pl"
EIPA_CACHE = os.path.join(HERE, "cache", "eipa.json")


MIN_STATIONS = {"bnetza": 3000, "irve": 2000, "eipa": 400}   # 17. 12. 2026: 10327, 7635 and about 1000


def check_size(name, rows, last):
    """A register that suddenly gives far fewer stations has a new format or a failed download, not fewer chargers."""
    need = max(MIN_STATIONS[name], last // 2)
    if len(rows) < need:
        raise ValueError(f"{name}: jen {len(rows)} stanic, čekal jsem aspoň {need}")


def _get(url, timeout=420, ajax=False):
    """Body of a page, complete or an exception: a cut-off download must never look like a short register."""
    cmd = ["curl", "-sSfL", "--retry", "1", "--retry-delay", "5", "--connect-timeout", "20", "-m", str(timeout), "-A", UA]
    if ajax:
        cmd += ["-H", "X-Requested-With: XMLHttpRequest"]
    r = subprocess.run(cmd + [url], capture_output=True)
    if r.returncode:
        raise RuntimeError(f"{url}: {r.stderr.decode('utf-8', 'replace').strip()[:150]}")
    return r.stdout.decode("utf-8-sig")


def _kw(v):
    try:
        x = float(str(v or "").replace(",", ".").replace(" ", ""))
    except ValueError:
        return 0.0
    return x / 1000 if x > 2000 else x     # some operators declare watts


def _num(v):
    try:
        return float(str(v).replace(",", "."))
    except ValueError:
        return None


def _dist_m(a, b):
    k = 111320.0
    return math.hypot((a[0] - b[0]) * k, (a[1] - b[1]) * k * math.cos(math.radians(a[0])))


def group(points, cc, source, date=None, canon=lambda *t: next((x for x in t if x), None)):
    """points: [{op, brand, name, lat, lon, kw, n, address, city, id}] -> stations: one per network within 100 m."""
    cells, out = {}, []
    for p in sorted(points, key=lambda p: -p["kw"]):
        # the brand on the stand first (Carrefour Energies is run by Allego), then the operator
        net = next((x for x in (foreign.network(cc, t, p.get("name")) for t in (p.get("brand"), p["op"])) if x), None) \
            or canon(p.get("brand") or p["op"], p["op"])
        key = (int(p["lat"] / .002), int(p["lon"] / .002))
        hit = next((s for dx in (-1, 0, 1) for dy in (-1, 0, 1) for s in cells.get((key[0] + dx, key[1] + dy), [])
                    if s["operator"] == net and _dist_m((s["lat"], s["lon"]), (p["lat"], p["lon"])) <= 100), None)
        if hit:
            hit["ccs_count"] += p["n"]
            hit["capacity"] = hit["ccs_count"]
            continue
        s = {"id": f"{source}:{p['id']}", "osm_id": None, "ocm_id": None, "name": p.get("name") or p.get("brand") or p["op"],
             "operator": net, "operator_raw": p["op"], "lat": p["lat"], "lon": p["lon"], "address": p.get("address"),
             "city": p.get("city"), "has_dc": 1, "dc_kw": p["kw"], "ccs_count": p["n"], "chademo_count": 0, "ac_kw": None,
             "capacity": p["n"], "opening_hours": None, "evse_ref": None, "fee": None, "check_date": date, "source": source, "cc": cc}
        cells.setdefault(key, []).append(s)
        out.append(s)
    return out


# ---------------------------------------------------------------- Germany
def parse_bnetza(text):
    lines = text.splitlines(keepends=True)
    head = next((i for i, ln in enumerate(lines) if ln.startswith("Ladeeinrichtungs-ID")), None)
    if head is None:
        raise ValueError("Ladesäulenregister: chybí hlavička")
    pts = []
    for r in csv.DictReader(io.StringIO("".join(lines[head:])), delimiter=";"):
        if r.get("Status") != "In Betrieb":
            continue
        kws = [_kw(r.get(f"Nennleistung Stecker{i}")) for i in range(1, 7) if "CCS" in (r.get(f"Steckertypen{i}") or "")]
        kws = [k for k in kws if k >= MIN_KW]
        lat, lon = _num(r.get("Breitengrad")), _num(r.get("Längengrad"))
        if not kws or lat is None or lon is None:
            continue
        pts.append({"id": r["Ladeeinrichtungs-ID"], "op": (r.get("Betreiber") or "").strip(), "brand": (r.get("Anzeigename (Karte)") or "").strip(),
                    "name": (r.get("Standortbezeichnung") or "").strip() or (r.get("Anzeigename (Karte)") or "").strip() or None,
                    "lat": lat, "lon": lon, "kw": max(kws), "n": len(kws),
                    "address": " ".join(x for x in (r.get("Straße"), r.get("Hausnummer")) if x) or None, "city": r.get("Ort") or None})
    return pts


def bnetza(canon, log=print):
    page = _get(BNETZA_PAGE, 90)
    urls = sorted(set(re.findall(r'https?://[^"\s]*Ladesaeulenregister_BNetzA_(?:\d{4}-\d{2}-\d{2})\.csv', page)))
    if not urls:
        raise ValueError("Ladesäulenregister: odkaz na CSV nenalezen")
    date = re.search(r"(\d{4}-\d{2}-\d{2})\.csv$", urls[-1]).group(1)
    out = group(parse_bnetza(_get(urls[-1])), "DE", "bnetza", date, canon)
    log(f"bnetza: {len(out)} stations, register of {date}")
    return out


# ---------------------------------------------------------------- France
def parse_irve(text):
    pts = []
    for r in csv.DictReader(io.StringIO(text)):
        kw = _kw(r.get("puissance_nominale"))
        if (r.get("prise_type_combo_ccs") or "").lower() not in ("true", "1") or kw < MIN_KW:
            continue
        if (r.get("deduplication_status") or "unique").startswith("removed"):
            continue
        lat, lon = _num(r.get("consolidated_latitude")), _num(r.get("consolidated_longitude"))
        if lat is None or lon is None or not (41 < lat < 51.3 and -5.4 < lon < 9.8):
            continue
        pts.append({"id": r.get("id_pdc_itinerance") or f"{lat},{lon}", "op": (r.get("nom_operateur") or r.get("nom_amenageur") or "").split("|")[0].strip(),
                    "brand": (r.get("nom_enseigne") or "").strip(), "name": (r.get("nom_station") or "").strip() or None,
                    "lat": lat, "lon": lon, "kw": kw, "n": 1, "address": (r.get("adresse_station") or "").strip() or None, "city": None})
    return pts


def irve(canon, log=print):
    text = _get(IRVE_URL)
    if not text.endswith("\n") or "nom_operateur" not in text[:2000]:
        raise ValueError("IRVE: neúplný soubor")
    out = group(parse_irve(text), "FR", "irve", dt.date.today().isoformat(), canon)
    log(f"irve: {len(out)} stations")
    return out


# ---------------------------------------------------------------- Poland
def parse_eipa_pools(page):
    i = page.index("let pools = ") + len("let pools = ")
    return [p for p in json.JSONDecoder().raw_decode(page[i:])[0]
            if not p.get("suspended") and ((p.get("power_range") or {}).get("max") or 0) >= MIN_KW]


def parse_eipa_detail(body):
    """Operator, name, address and CCS points from the map's pop-up of one pool."""
    t = re.sub(r"<(script|style)[\s\S]*?</\1>", "", json.loads(body)["html"])
    t = html.unescape(re.sub(r"<[^>]+>", "\n", t)).replace("\xa0", " ")
    lines = [x.strip() for x in t.split("\n") if x.strip()]

    def after(label):
        return lines[lines.index(label) + 1] if label in lines[:-1] else None
    # a point is "Mode4-DC (200 kW)" and then its connectors; some operators declare the CCS cable as Type 2
    kws, dc = [], False
    for x in lines:
        if x.startswith("Mode"):
            dc = x.startswith("Mode4")
        m = re.search(r"(COMBO|IEC-62196-T2-F-CABLE) \(([\d.,]+) kW\)", x)
        if m and (m.group(1) == "COMBO" or dc):
            kws.append(_kw(m.group(2)))
    if not after("Nazwa operatora") or (not kws and "COMBO" not in t and re.search(r"CCS|kW\)", t) and "CHADEMO" not in t.upper()):
        raise ValueError("EIPA: detail stanice má jiný tvar")
    where = [x.strip() for x in (after("Nazwa i adres") or "").split(", ")]
    return {"op": after("Nazwa operatora"), "name": where[0] or None, "address": ", ".join(where[1:-1]) or None,
            "city": re.sub(r"^\d{2}-\d{3}\s+", "", where[-1]) if len(where) > 1 else None, "kws": kws}


def eipa(canon, log=print, max_stale=300, pause=0.25, get=_get, budget_s=25 * 60):
    pools = parse_eipa_pools(get(EIPA_URL + "/", 120))
    cache = {}
    if os.path.exists(EIPA_CACHE):
        with open(EIPA_CACHE, encoding="utf-8") as f:
            cache = json.load(f)
    today, fetched, stale, failed, in_a_row = dt.date.today(), 0, 0, 0, 0
    started = time.monotonic()
    for p in pools:
        c = cache.get(str(p["id"]))
        if c and (today - dt.date.fromisoformat(c["_fetched"])).days < 28:
            continue
        if c:                                  # old but known: only a part per run
            if stale >= max_stale:
                continue
            stale += 1
        try:
            cache[str(p["id"])] = {**parse_eipa_detail(get(f"{EIPA_URL}/ajax/pool_html/{p['id']}", 30, True)), "_fetched": today.isoformat()}
            fetched, in_a_row = fetched + 1, 0
        except Exception as e:                 # one station is not worth failing the build
            failed, in_a_row = failed + 1, in_a_row + 1
            log(f"eipa: {p['id']} {e}"[:160])
        if in_a_row >= 10 or time.monotonic() - started > budget_s:   # the rest next time, the weekly job must finish
            log("eipa: stopped early")
            break
        time.sleep(pause)
    live = {str(p["id"]) for p in pools}
    cache = {k: v for k, v in cache.items() if k in live}
    os.makedirs(os.path.dirname(EIPA_CACHE), exist_ok=True)
    with open(EIPA_CACHE, "w", encoding="utf-8") as f:
        json.dump(cache, f, ensure_ascii=False, separators=(",", ":"))
    pts = []
    for p in pools:
        c = cache.get(str(p["id"]))
        kws = [k for k in (c or {}).get("kws", []) if k >= MIN_KW]
        if kws and c.get("op"):
            pts.append({"id": p["id"], "op": c["op"], "brand": None, "name": c["name"], "lat": p["latitude"], "lon": p["longitude"],
                        "kw": max(kws), "n": len(kws), "address": c["address"], "city": c["city"]})
    if not pts:
        raise ValueError("EIPA: žádná stanice s detaily")
    out = group(pts, "PL", "eipa", today.isoformat(), canon)
    log(f"eipa: {len(pools)} fast pools, {fetched} details fetched, {failed} failed, {len(out)} stations")
    return out
