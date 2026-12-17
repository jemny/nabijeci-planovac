#!/usr/bin/env python3
"""Make build/mbcharge.json from downloads of the public MB.CHARGE map (R56).

Usage: python3 build/mbcharge_prices.py FOLDER DATE   (FOLDER: CC.json for stands from 150 kW, CC_100.json for 100–149 kW,
made by mb_pokryti.py outside this repository). Changed prices are shown to the user before this file is rewritten (R6)."""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import build_db  # noqa: E402
import foreign  # noqa: E402

COUNTRIES = ["CZ", "SK", "PL", "AT", "DE", "HU", "SI", "NL", "FR", "IT", "HR"]
ALIAS = {"CZ": {"prazska energetika": "PRE", "e-mobilita teplárny brno": "Teplárny Brno", "e.on energie, a.s.": None},
         "HU": {"mol nyrt": "MOL"}, "SK": {"západoslovenská energetika, a.s.": "ZSE Drive", "ejoin go": "ejoin", "slovnaft sk cpo": "Slovnaft"}}


def net(cc, op):
    low = op.strip().lower()
    if low in ALIAS.get(cc, {}):
        return ALIAS[cc][low]
    return (foreign.network(cc, op) if cc != "CZ" else None) or build_db.canon_operator(op)


def price(samples):
    """Samples of one tariff at one operator -> [price, lower price elsewhere?, minute fee, free minutes, start fee]."""
    got = []
    for _, parts in (s for s in samples if isinstance(s[1], list)):
        kwh = [v for t, v, _ in parts if t == "ENERGY"]
        if len(kwh) != 1:
            continue                       # night prices and other special cases: leave them to the app
        time = [(v, (c or {}).get("min_duration") or 0) for t, v, c in parts if t == "TIME"]
        start = sum(v for t, v, _ in parts if t == "FLAT")
        fee = max(time, default=None)
        got.append((round(kwh[0], 3), round(fee[0] / 60, 3) if fee else None, round(fee[1] / 60) if fee else None, start or None))
    if not got:
        return None
    top = max(got, key=lambda g: [x or 0 for x in g])
    return [top[0], min(g[0] for g in got) < top[0] - 1e-9, top[1], top[2], top[3]]


def main(folder, date):
    out, skipped = {}, []
    for cc in COUNTRIES:
        out[cc] = {}
        for top, name in ((9999, f"{cc}.json"), (149, f"{cc}_100.json")):
            with open(os.path.join(folder, name), encoding="utf-8") as f:
                d = json.load(f)
            size = {}
            for p in d["pools"]:
                size[p["op"]] = size.get(p["op"], 0) + p["n"]
            for op, tariffs in sorted(d["price"].items(), key=lambda kv: -size.get(kv[0], 0)):
                n, vals = net(cc, op), {t: price(tariffs[t]) for t in "SML"}
                if not n or not all(vals.values()):
                    skipped.append(f"{cc} {op} ({size.get(op, 0)})")
                    continue
                for t, v in vals.items():
                    out[cc].setdefault(n, {}).setdefault(str(top), {}).setdefault(t, v)   # the biggest operator of a network wins
    with open(os.path.join(HERE, "mbcharge.json"), "w", encoding="utf-8") as f:
        f.write('{"checked": "%s", "prices": {\n' % date)
        f.write(",\n".join(json.dumps(cc) + ": {\n" + ",\n".join(f"  {json.dumps(k, ensure_ascii=False)}: {json.dumps(v)}" for k, v in nets.items()) + "}"
                           for cc, nets in out.items()) + "\n}}\n")
    print("bez ceny:", "; ".join(skipped))


if __name__ == "__main__":
    main(*sys.argv[1:3])
