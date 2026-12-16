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
           ("MOON", r"^moon\b"), ("Petrol", r"^petrol\b")],
}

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
# a Czech card that has a known price abroad itself: IONITY Power with the Czech subscription pays 1,86 zł in Poland
EXTRA = {"ionity-power": {"PL": {"IONITY": [(ANY, 1.86)]}}}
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
    for net, rx in NETWORKS.get(cc, []):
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
    return out


def with_extra(czech_cards, fx):
    return [{**c, "intl": _intl(EXTRA[c["id"]], fx)} if c["id"] in EXTRA else c for c in czech_cards]
