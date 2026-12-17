#!/usr/bin/env python3
"""Prices of charging networks abroad (R53, D35). Source: wattbox.cz/nabijeci-karty, „Karty v cizině“, read 16. 12. 2026;
the price lists were checked by WattBox on the dates in CARDS. DC prices with the network's own card or app on its own
stations, incl. local VAT, in the currency of the price list; the planner gets CZK by the ČNB rate (fx_rates).
Where a price depends on the station, the highest one is used and the label says so. Fees for standing, starting
(Slovenia) and cards are not counted, they are in the note."""
import datetime as dt
import json
import os
import re
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
FX_PATH = os.path.join(HERE, "cache", "fx.json")   # committed, so a failed download uses the last rate
FX_URL = "https://www.cnb.cz/cs/financni_trhy/devizovy_trh/kurzy_devizoveho_trhu/denni_kurz.txt"
CURRENCY = {"HU": "HUF", "PL": "PLN"}  # the other countries use EUR
SIGN = {"EUR": "€", "PLN": "zł", "HUF": "Ft"}
ANY = 9999
START = "+ za zahájení 1 €, v ceně není"
MAX = "nejvyšší cena, jinde může být nižší"

# operator as written in OSM / OCM / E.ON map -> network; per country, so that e.g. French „-sur-Mer“ is not Mer
NETWORKS = {
    "FR": [("Electra", r"^electra\b"), ("Fastned", r"^fastned"), ("TotalEnergies", r"^total ?energies|^total$")],
    "HU": [("MOL", r"\bmol\b"), ("OMV", r"\bomv\b")],
    "DE": [("Aral pulse", r"^aral\b"), ("EnBW", r"\benbw\b(?! ostw)|^energie baden-w"), ("EWE Go", r"^ewe(\b|[- ]?go)|/ ?ewe$"), ("Fastned", r"^fastned"),
           ("Mer", r"^mer( germany.*)?$"), ("Vattenfall", r"^vattenfall"), ("Electra", r"^electra\b")],
    "NL": [("Fastned", r"^fastned"), ("Electra", r"^electra\b")],
    "PL": [("GreenWay", r"green ?way"), ("ORLEN", r"orlen"), ("IONITY", r"ionity")],
    "AT": [("Wien Energie", r"^wien energie"), ("Energie AG", r"^energie ag\b"), ("EVN", r"^evn\b"), ("KELAG", r"^kelag"),
           ("Linz AG", r"^linz ag"), ("ÖAMTC", r"^öamtc"), ("Salzburg AG", r"^salzburg ag"), ("SMATRICS", r"^smar?trics"),
           ("Electra", r"^electra\b")],
    "SK": [("ejoin", r"^ejoin"), ("GreenWay", r"green ?way"), ("OMV", r"\bomv\b"), ("Slovnaft", r"slovnaft"),
           ("MOL", r"\bmol\b"), ("ZSE Drive", r"\bzse\b")],
    "SI": [("Gremo na elektriko", r"gremo na elektriko|elektro ljubljana"), ("MegaTel", r"mega ?tel|mega mobility"),
           ("MOON", r"^moon\b"), ("Petrol", r"^petrol\b"), ("Eleport", r"^eleport")],
    "IT": [("Ewiva", r"^ewiva"), ("Free To X", r"^free ?to ?x"), ("iPlanet", r"^i-?planet|^ip ?lanet"), ("Plenitude", r"plenitude|^be ?charge"),
           ("NEOGY", r"^neogy|^alperia"), ("Enel X", r"^enel ?x|^enel\b"), ("A2A", r"^a2a\b"), ("SMATRICS", r"^smatrics"), ("Electrip", r"^electrip")],
    "HR": [("Petrol", r"^petrol\b"), ("Eleport", r"^eleport"), ("Electrip", r"^electrip"), ("GreenWay", r"green ?way"),
           ("Qelo", r"^qelo|^enasol"), ("HEP ELEN", r"^hep\b|^elen\b")],
}
# R56 (D38): more networks with a Mercedes price; the first list is for every country abroad, checked after the country's own one
NETWORKS_ANY = [("Allego", r"^allego"), ("Powerdot", r"^power ?dot"), ("Atlante", r"^atlante"), ("Electra", r"^electra\b"), ("Fastned", r"^fastned")]
for _cc, _more in {
    "DE": [("Pfalzwerke", r"^pfalzwerke"), ("TEAG", r"^teag\b"), ("TotalEnergies", r"^total ?energies"), ("LichtBlick", r"^lichtblick")],
    "FR": [("Engie Vianeo", r"vianeo"), ("Izivia", r"^izivia"), ("Evzen", r"^evzen"), ("DRIVECO", r"^driveco"), ("e-Totem", r"e-?totem"),
           ("IECharge", r"ie ?charge"), ("R3", r"^r3\b")],
    "PL": [("Ekoen", r"^ekoen"), ("Elocity", r"^elocity"), ("ChargeIn", r"^charge ?in\b"), ("Polenergia", r"^polenergia"),
           ("Eleport", r"^eleport"), ("Electrip", r"^electrip"), ("Enefit", r"^enefit")],
    "AT": [("OMV", r"\bomv\b"), ("Mer", r"^mer( austria.*)?$"), ("da emobil", r"^da ?emobil"), ("Energie Steiermark", r"^energie steiermark|^e-steiermark")],
}.items():
    NETWORKS[_cc] += _more

# sources that name another company as the operator: recognised by the station's name
# (the E.ON map lists ZSE in Slovakia as E.ON, Aral stations in Germany belong to BP)
BY_NAME = {"SK": [("ZSE Drive", r"^e\.on$", r"\bzse\b")], "DE": [("Aral pulse", r"^bp\b", r"\baral\b")]}

START_SI = "za zahájení nabíjení navíc 1 €"
# {country: {network: [(max kW, price[, remark])]}}; a WattBox „rychlé“ is under 150 kW, „ultrarychlé“ from 150 kW
CARDS = [
    {"id": "x-ejoin", "name": "ejoin GO", "note": "registrace zdarma", "intl": {"SK": {"ejoin": [(ANY, 0.38)]}}},
    {"id": "x-greenway", "name": "GreenWay Energia Standard", "note": "registrace v aplikaci zdarma, poplatek za stání po 60 (PL) a 90 min (SK)",
     "intl": {"SK": {"GreenWay": [(25, 0.39), (100, 0.59), (ANY, 0.69)]}, "PL": {"GreenWay": [(ANY, 2.99)]}}},
    {"id": "x-omv", "name": "OMV eMotion", "note": "aplikace OMV, SK eMotion Standard, HU eMotion Premium",
     "intl": {"SK": {"OMV": [(50, 0.44), (ANY, 0.59, "u obchodů 0,49 €")]}, "HU": {"OMV": [(ANY, 279)]}}},
    {"id": "x-mol", "name": "MOL Plugee v cizině", "note": "cena pro účet MOL Plugee v té zemi, jestli platí i s českým účtem, nevíme",
     "intl": {"SK": {"Slovnaft": [(ANY, 0.54)], "MOL": [(ANY, 0.54)]}, "HU": {"MOL": [(99, 269), (ANY, 289)]}}},
    {"id": "x-zse", "name": "ZSE Drive ECO", "note": "karta ZSE (do Česka 12 €), parkovné 3 € za hodinu po 60 až 90 min",
     "intl": {"SK": {"ZSE Drive": [(99, 0.49), (ANY, 0.59, "ZSE DriveX 0,69 €")]}}},
    {"id": "x-orlen-pl", "name": "ORLEN Charge Polsko", "note": "aplikace ORLEN VITAY, poplatek za stání po 60 min",
     "intl": {"PL": {"ORLEN": [(ANY, 2.69)]}}},
    {"id": "x-aral", "name": "Aral pulse Klassik", "note": "registrace v aplikaci zdarma", "intl": {"DE": {"Aral pulse": [(50, 0.52), (ANY, 0.62)]}}},
    {"id": "x-enbw", "name": "EnBW Ladetarif S", "note": "aplikace EnBW mobility+, poplatek za stání po 4 h", "intl": {"DE": {"EnBW": [(ANY, 0.54)]}}},
    {"id": "x-ewe", "name": "EWE Go", "intl": {"DE": {"EWE Go": [(ANY, 0.52)]}}},
    {"id": "x-mer", "name": "Mer App", "intl": {"DE": {"Mer": [(75, 0.57), (ANY, 0.69)]}}},
    {"id": "x-vattenfall", "name": "Vattenfall InCharge Key", "note": "karta zdarma", "intl": {"DE": {"Vattenfall": [(ANY, 0.49, MAX)]}}},
    {"id": "x-fastned", "name": "Aplikace Fastned", "intl": {"DE": {"Fastned": [(ANY, 0.69)]}, "NL": {"Fastned": [(ANY, 0.69)]}, "FR": {"Fastned": [(ANY, 0.55)]}}},
    {"id": "x-electra", "name": "Aplikace Electra", "note": "francouzské dálniční stanice můžou být dražší",
     "intl": {"FR": {"Electra": [(ANY, 0.64, MAX)]}, "NL": {"Electra": [(ANY, 0.64, MAX)]}, "DE": {"Electra": [(ANY, 0.54)]}, "AT": {"Electra": [(ANY, 0.54)]}}},
    {"id": "x-total", "name": "TotalEnergies Charge+ ZEN", "fee_orig": 3.90, "note": "od 50 kW, poplatek za stání po 45 min", "intl": {"FR": {"TotalEnergies": [(ANY, 0.55)]}}},
    {"id": "x-energieag", "name": "Energie Mobil (Energie AG)", "note": "karta 19,90 €, poplatek za stání po 60 min", "intl": {"AT": {"Energie AG": [(ANY, 0.65)]}}},
    {"id": "x-evn", "name": "EVN #Drive Easy", "note": "aktivace karty 10 €", "intl": {"AT": {"EVN": [(ANY, 0.54)]}}},
    {"id": "x-kelag", "name": "KELAG eMax", "fee_orig": 19.98, "intl": {"AT": {"KELAG": [(ANY, 0.50)]}}},
    {"id": "x-linz", "name": "LINZ AG StromMOBIL Easy Power", "note": "karta 20 €, poplatek za stání po 90 min", "intl": {"AT": {"Linz AG": [(200, 0.64), (ANY, 0.89)]}}},
    {"id": "x-oeamtc", "name": "ÖAMTC ePower", "note": "poplatek za stání po 120 min", "intl": {"AT": {"ÖAMTC": [(149, 0.54), (ANY, 0.64)]}}},
    {"id": "x-salzburg", "name": "Salzburg AG Stromladen Easy", "note": "poplatek za stání po 1 až 2 h", "intl": {"AT": {"Salzburg AG": [(ANY, 0.58)]}}},
    {"id": "x-smatrics", "name": "SMATRICS Charge Simple", "note": "aktivace 19,90 €, poplatek za stání po 60 min", "intl": {"AT": {"SMATRICS": [(ANY, 0.65)]}}},
    {"id": "x-wien", "name": "Wien Energie Tanke kWh GO", "note": "karta 9,90 €, poplatek za stání po 3 h", "intl": {"AT": {"Wien Energie": [(ANY, 0.43)]}}},
    {"id": "x-gremo", "name": "Gremo na elektriko", "note": START_SI, "intl": {"SI": {"Gremo na elektriko": [(ANY, 0.45, START)]}}},
    {"id": "x-megatel", "name": "MegaTel Mega Mobility", "note": START_SI, "intl": {"SI": {"MegaTel": [(50, 0.49, START), (ANY, 0.59, START)]}}},
    {"id": "x-moon", "name": "MOONcharge", "note": START_SI, "intl": {"SI": {"MOON": [(50, 0.45, START), (ANY, 0.65, START)]}}},
    {"id": "x-petrol", "name": "Petrol OneCharge", "note": "poplatek za stání po 40 min", "intl": {"SI": {"Petrol": [(50, 0.47), (ANY, 0.66)]}}},
]
# R56 (D38 = A): tariffs of the local networks shown on the page „Nabíjení v Evropě“, read at the operators 16. 12. 2026. One with a
# monthly fee gets "plan" in cards.json: it is only compared (R54), never used to estimate a missing price (R52)
PLANS = [
    {"id": "x-enbw-l", "name": "EnBW Ladetarif L", "fee_orig": 11.99, "note": "aplikace EnBW mobility+, měsíčně, poplatek za stání po 4 h", "intl": {"DE": {"EnBW": [(ANY, 0.37)]}}},
    {"id": "x-aral-extra", "name": "Aral pulse Extra", "fee_orig": 2.99, "note": "cena podle ADAC z 15. 12. 2026", "intl": {"DE": {"Aral pulse": [(ANY, 0.54)]}}},
    {"id": "x-greenway-plus", "name": "GreenWay Energia Plus", "fee_pln": 29.99, "note": "do 10. 1. 2027 v akci za 2,04 zł, poplatek za stání po 60 min", "intl": {"PL": {"GreenWay": [(ANY, 2.40)]}}},
    {"id": "x-engie-max", "name": "Engie Vianeo Max", "fee_orig": 9.99, "note": "aplikace Engie Vianeo", "intl": {"FR": {"Engie Vianeo": [(ANY, 0.33)]}}},
    {"id": "x-electra-smart", "name": "Electra Smart", "fee_orig": 4.99, "note": "sleva 0,20 € z ceny, která se mění podle vytížení", "intl": {"FR": {"Electra": [(ANY, 0.44, MAX)]}}},
    {"id": "x-smatrics-plus", "name": "SMATRICS s paušálem", "fee_orig": 8.90, "note": "jednorázově 19,90 € za kartu, poplatek za stání po 60 min", "intl": {"AT": {"SMATRICS": [(ANY, 0.55)]}}},
    {"id": "x-omv-at", "name": "OMV eMotion Rakousko", "note": "aplikace OMV, poplatek za stání po 120 min", "intl": {"AT": {"OMV": [(ANY, 0.65)]}}},
    {"id": "x-petrol-hr", "name": "Petrol Chorvatsko", "note": "aplikace Petrol, 0,15 € za minutu po 40 min", "intl": {"HR": {"Petrol": [(ANY, 0.66)]}}},
    {"id": "x-eleport", "name": "Eleport", "note": "aplikace Eleport", "intl": {"HR": {"Eleport": [(ANY, 0.53)]}, "SI": {"Eleport": [(ANY, 0.53)]}}},
    {"id": "x-freetox", "name": "Free To X platební kartou", "note": "platíš kartou u stojanu", "intl": {"IT": {"Free To X": [(ANY, 0.79)]}}},
    {"id": "x-ewiva", "name": "Ewiva přes Enel On Your Way", "note": "aplikace Enel On Your Way", "intl": {"IT": {"Ewiva": [(ANY, 0.82)]}}},
]
PLANS_CHECKED = "2026-12-16"
# IONITY with the Czech subscription pays the price of the country where it charges (ionity.eu/cz/predplatne, monthly plans, read 16. 12. 2026; it shows the same Czech prices as export_app.py)
# Go = without a fee, the card the user has (D41, read 17. 12. 2026)
IONITY_GO = {"PL": 3.11, "DE": 0.68, "AT": 0.66, "SI": 0.69, "HR": 0.70, "IT": 0.80, "FR": 0.52, "SK": 0.67, "HU": 265, "NL": 0.72}
IONITY_POWER = {"PL": 1.86, "DE": 0.41, "AT": 0.39, "SI": 0.41, "HR": 0.42, "IT": 0.48, "FR": 0.31, "SK": 0.40, "HU": 159, "NL": 0.43}
IONITY_MOTION = {"PL": 2.33, "DE": 0.51, "AT": 0.49, "SI": 0.52, "HR": 0.53, "IT": 0.60, "FR": 0.39, "SK": 0.50, "HU": 199, "NL": 0.54}
EXTRA = {"ionity-go": {cc: {"IONITY": [(ANY, v)]} for cc, v in IONITY_GO.items()},
         "ionity-power": {cc: {"IONITY": [(ANY, v)]} for cc, v in IONITY_POWER.items()},
         "ionity-motion": {cc: {"IONITY": [(ANY, v)]} for cc, v in IONITY_MOTION.items()}}
EXTRA_CHECKED = {"ionity-go": "2026-12-17", "ionity-power": "2026-12-16", "ionity-motion": "2026-12-16"}
# the day WattBox checked the network's price list (shown on its page, read 16. 12. 2026); the oldest one for a card with more countries
CHECKED_ON = {"x-ejoin": "2026-11-15", "x-enbw": "2026-12-15", "x-omv": "2026-10-29", "x-mol": "2026-10-29", "x-zse": "2026-11-12",
              "x-gremo": "2026-10-28", "x-megatel": "2026-10-28", "x-moon": "2026-10-28", "x-petrol": "2026-10-28",
              "x-electra": "2026-11-02"}
CHECKED_DEFAULT = "2026-10-27"
CHECKED = "WattBox, Karty v cizině (ceníky ověřené 27. 10. až 15. 12. 2026, opsáno 16. 12. 2026)"


def network(cc, name, station=None):
    """Network with a known price for an operator name (and station name) in this country, else None."""
    low = (name or "").strip().lower()
    for net, op_rx, name_rx in BY_NAME.get(cc, []):
        if re.search(op_rx, low) and re.search(name_rx, (station or "").lower()):
            return net
    for net, rx in NETWORKS.get(cc, []) + (NETWORKS_ANY if cc not in (None, "", "CZ") else []):
        if low and re.search(rx, low):
            return net
    return None


def tiers_for(cc, net):
    for c in CARDS:
        if net in c["intl"].get(cc, {}):
            return c["intl"][cc][net]
    return None


def _fetch():
    with urllib.request.urlopen(urllib.request.Request(FX_URL, headers={"User-Agent": "elektroauta-chargers-db/0.1"}), timeout=30) as r:
        return r.read().decode("utf-8")


def fx_rates(path=FX_PATH, fetch=_fetch):
    """{"date", "EUR", "PLN", "HUF"}: CZK for one unit by ČNB; when it can't be downloaded, the last saved rate."""
    try:
        lines = fetch().strip().split("\n")
        d, m, y = re.match(r"(\d{1,2})\.(\d{1,2})\.(\d{4})", lines[0]).groups()
        out = {"date": f"{y}-{int(m):02d}-{int(d):02d}"}
        for ln in lines[2:]:
            p = ln.strip().split("|")
            if len(p) == 5 and p[3] in SIGN:
                out[p[3]] = round(float(p[4].replace(",", ".")) / float(p[2].replace(",", ".")), 6)
        if not all(out.get(k, 0) > 0 for k in SIGN):
            raise ValueError("ČNB: chybí kurz")
    except Exception as e:  # the exchange rate must not stop the weekly build
        print(f"fx: {e.__class__.__name__} {e}, using the last saved rate")
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f)
    return out


def _num(x):
    return (f"{x:.2f}" if x < 100 else f"{x:g}").replace(".", ",")


def _intl(table, fx):
    day = dt.date.fromisoformat(fx["date"])
    out = {}
    for cc, nets in table.items():
        cur = CURRENCY.get(cc, "EUR")
        out[cc] = {}
        for net, tiers in nets.items():
            out[cc][net] = []
            for t in tiers:
                czk = round(t[1] * fx[cur], 2)
                label = f"{_num(t[1])} {SIGN[cur]}/kWh kurzem ČNB z {day.day}. {day.month}."
                if len(t) > 2:
                    label += f", {t[2]}"
                out[cc][net].append({"max": t[0], "day": czk, "night": czk, "label": label})
    return out


def cards(fx):
    """Cards for cards.json, never selected by default (they need that network's card or app)."""
    out = []
    for c in CARDS:
        row = {"id": c["id"], "group": "V cizině", "name": c["name"],
               "fee": round(c["fee_orig"] * fx["EUR"]) if c.get("fee_orig") else 0,
               "checked": CHECKED_ON.get(c["id"], CHECKED_DEFAULT), "intl": _intl(c["intl"], fx)}
        if c.get("note"):
            row["note"] = c["note"]
        out.append(row)
    for c in PLANS:
        fee = c.get("fee_orig", 0) * fx["EUR"] + c.get("fee_pln", 0) * fx["PLN"]
        out.append({"id": c["id"], "group": "V cizině", "name": c["name"], "fee": round(fee), "checked": PLANS_CHECKED,
                    **({"plan": True} if fee else {}), "intl": _intl(c["intl"], fx), "note": c["note"]})
    return out


def with_extra(czech_cards, fx):
    return [{**c, "intl": _intl(EXTRA[c["id"]], fx), "checked": EXTRA_CHECKED[c["id"]]} if c["id"] in EXTRA else c for c in czech_cards]


def mbcharge(tariff, fx, path=os.path.join(HERE, "mbcharge.json")):
    """Prices of one MB.CHARGE tariff (S, M, L) by country and network (R56): {cc: {network: tiers}} and their date.
    The price of a stand up to 149 kW is separate; where only one of the two is known, the other stays unknown."""
    with open(path, encoding="utf-8") as f:
        d = json.load(f)
    day, out = dt.date.fromisoformat(fx["date"]), {}
    for cc, nets in d["prices"].items():
        cur = None if cc == "CZ" else CURRENCY.get(cc, "EUR")
        rate, sign = (fx[cur], SIGN[cur]) if cur else (1, "Kč")
        out[cc] = {}
        for net, tiers in nets.items():
            rows = []
            for top in (149, ANY):
                v = (tiers.get(str(top)) or {}).get(tariff)
                if not v:
                    rows.append({"max": top, "day": None, "night": None, "label": "cena podle aplikace Mercedes"})
                    continue
                kwh, varies, per_min, free, start = v
                czk = round(kwh * rate, 2)
                label = f"{_num(kwh)} {sign}/kWh" + (f" kurzem ČNB z {day.day}. {day.month}." if cur else "")
                label += (f", {MAX}" if varies else "") + (f", + za zahájení {_num(start)} {sign}, v ceně není" if start else "")
                rows.append({"max": top, "day": czk, "night": czk, "label": label,
                             **({"free_min": free, "czk_min": round(per_min * rate, 2)} if per_min else {})})
            if rows[0]["day"] == rows[1]["day"] and rows[0]["label"] == rows[1]["label"]:
                rows = rows[1:]
            out[cc][net] = rows
    return out, d["checked"]
