// R57 (D40 = A, uživatel 16. 12. 2026): stanice z úředních registrů v Německu, Francii a Polsku; Itálie a Chorvatsko.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = (n) => JSON.parse(readFileSync(path.join(ROOT, 'app', 'data', n), 'utf8'));
const py = (code) => JSON.parse(execFileSync('python3', ['-c',
  `import json, sys\nsys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'build'))})\nimport registers as g, build_db as b\n${code}`], { encoding: 'utf8' }).trim().split('\n').pop());

test('[R57] Německo: jen CCS od 100 kW v provozu, stojany jedné sítě u sebe jsou jedna stanice', () => {
  const head = 'Ladeeinrichtungs-ID;Betreiber;Anzeigename (Karte);Status;Straße;Hausnummer;Ort;Breitengrad;Längengrad;Standortbezeichnung;Steckertypen1;Nennleistung Stecker1;Steckertypen2;Nennleistung Stecker2';
  const ccs = 'DC Fahrzeugkupplung Typ Combo 2 (CCS)';
  const csv = ['Ladesäulenregister;;', head,
    `1;EnBW mobility+ AG und Co.KG ;EnBW;In Betrieb;A-Str.;1;Ulm;48,400000;9,900000;;${ccs};300;${ccs};300`,
    `2;EnBW mobility+ AG und Co.KG ;EnBW;In Betrieb;A-Str.;1;Ulm;48,400300;9,900100;;${ccs};400;${ccs};400`,
    `3;EnBW mobility+ AG und Co.KG ;EnBW;In Wartung;A-Str.;1;Ulm;48,500000;9,900000;;${ccs};300;;`,
    `4;Stadtwerke;;In Betrieb;B;2;Ulm;48,600000;9,900000;;${ccs};50;AC Typ 2 Steckdose;22`].join('\n');
  const r = py(`print(json.dumps(g.group(g.parse_bnetza(${JSON.stringify(csv)}), "DE", "bnetza", "2026-12-08", b.canon_operator)))`);
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].operator, r[0].dc_kw, r[0].ccs_count, r[0].cc, r[0].check_date], ['EnBW', 400, 4, 'DE', '2026-12-08']);
});

test('[R57] Francie: značka na stojanu má přednost, duplicitní záznam a bod bez CCS se nepočítá', () => {
  const head = 'nom_operateur,nom_enseigne,id_pdc_itinerance,nom_station,adresse_station,puissance_nominale,prise_type_combo_ccs,consolidated_longitude,consolidated_latitude,deduplication_status';
  const row = (op, ens, id, kw, c, lon, st = 'unique') => `${op},${ens},${id},Aire,Rue 1,${kw},${c},${lon},47.1,${st}`;
  const csv = [head, row('Electra', 'ELECTRA', 'a', 300, 'true', 2.1), row('Electra', 'ELECTRA', 'b', 300, 'true', 2.1003),
    row('Electra', 'ELECTRA', 'a', 300, 'true', 2.1, 'removed_because_duplicate'), row('X', 'Y', 'c', 300, 'false', 2.3), row('Allego', 'Carrefour Energies', 'd', 150, 'true', 2.5)].join('\n') + '\n';
  const r = py(`print(json.dumps(g.group(g.parse_irve(${JSON.stringify(csv)}), "FR", "irve", None, b.canon_operator)))`);
  assert.deepEqual(r.map((x) => [x.operator, x.ccs_count]).sort(), [['Allego', 1], ['Electra', 2]]);
});

test('[R57] Polsko: rychlé a fungující stanice z mapy, detail dá síť, výkon a počet stojanů', () => {
  const page = `<script>let pools = [{"id":1,"latitude":53.6,"longitude":18.6,"suspended":false,"power_range":{"max":400}},{"id":2,"latitude":53,"longitude":18,"suspended":true,"power_range":{"max":400}},{"id":3,"latitude":53,"longitude":18,"suspended":false,"power_range":{"max":22}}];</script>`;
  const html = '<small>Nazwa operatora</small>\n<i></i>&nbsp;GreenWay Polska Sp. z o.o.<small>Nazwa i adres</small> MOP Gajewo, A1 1, 86-170 Gajewo<b>IEC-62196-T2-COMBO (400 kW) z przewodem</b><b>IEC-62196-T2-COMBO (400 kW)</b><b>Type 2 (22 kW)</b>';
  const r = py(`print(json.dumps({"p": [x["id"] for x in g.parse_eipa_pools(${JSON.stringify(page)})], "d": g.parse_eipa_detail(${JSON.stringify(JSON.stringify({ html }))})}))`);
  assert.deepEqual(r.p, [1]);
  assert.deepEqual(r.d, { op: 'GreenWay Polska Sp. z o.o.', name: 'MOP Gajewo', address: 'A1 1', city: 'Gajewo', kws: [400, 400] });
});

test('[R57] Polsko: DC stojan s chybně zapsaným konektorem Type 2 se počítá, CHAdeMO ne', () => {
  const html = '<small>Nazwa operatora</small>X<small>Nazwa i adres</small>Y, 00-001 Z<b>Mode4-DC (200&nbsp;kW)</b><b>IEC-62196-T2-F-CABLE (200&nbsp;kW) z przewodem</b><b>Mode4-DC (50 kW)</b><b>CHADEMO (50 kW)</b><b>Mode3-AC-3p (22 kW)</b><b>IEC-62196-T2-F-CABLE (22 kW)</b>';
  assert.deepEqual(py(`print(json.dumps(g.parse_eipa_detail(${JSON.stringify(JSON.stringify({ html }))})["kws"]))`), [200]);
});

test('[R57] známá stanice stejné sítě se doplní a není dvakrát, jiná síť vedle se přidá', () => {
  const r = py(`
st = [{"id": "osm:1", "lat": 48.4, "lon": 9.9, "operator": "BP Europa SE", "name": "Aral pulse", "has_dc": 1, "dc_kw": 150, "ccs_count": 1, "source": "osm", "cc": "DE"}]
row = lambda op, lat: {"id": op, "lat": lat, "lon": 9.9, "operator": op, "name": op, "has_dc": 1, "dc_kw": 300, "ccs_count": 6, "source": "bnetza", "cc": "DE"}
n = b.merge_register(st, [row("Aral pulse", 48.4010), row("EnBW", 48.4008)])
print(json.dumps({"n": n, "st": st}))`);
  assert.deepEqual(r.n, [1, 1]);
  assert.deepEqual([r.st[0].dc_kw, r.st[0].ccs_count, r.st[0].lat, r.st.length], [300, 6, 48.4, 2]);
});

// Nezávislá kontrola 17. 12. 2026: dvojice u dálnice, cizí síť bez výkonu a pomalý stojan stejné sítě vedle
test('[R57][R18] párování: nejbližší dvojice první, cizí síť ani AC stojan se nepřepíše', () => {
  const r = py(`
osm = lambda i, op, lat, **k: {"id": i, "lat": lat, "lon": 9.9, "operator": op, "name": op, "has_dc": 1, "dc_kw": 300, "ccs_count": 1, "source": "osm", "cc": "DE", **k}
row = lambda i, op, lat, kw=300: {"id": i, "lat": lat, "lon": 9.9, "operator": op, "name": op, "has_dc": 1, "dc_kw": kw, "ccs_count": 6, "source": "bnetza", "cc": "DE"}
a = [osm("vychod", "EnBW", 48.4)]
b.merge_register(a, [row("z", "EnBW", 48.4018, 400), row("v", "EnBW", 48.4001, 300)])
c = [osm("mesto", "Stadtwerke Ulm", 48.5, dc_kw=None)]
b.merge_register(c, [row("e", "EnBW", 48.5003)])
d = [osm("ac", "EnBW", 48.6, has_dc=0, dc_kw=None, ccs_count=0)]
b.merge_register(d, [row("hub", "EnBW", 48.6015)])
f = lambda L: sorted([s["lat"], s["operator"], s["dc_kw"], s["has_dc"]] for s in L)
print(json.dumps([f(a), f(c), f(d)]))`);
  assert.deepEqual(r[0], [[48.4, 'EnBW', 300, 1], [48.4018, 'EnBW', 400, 1]]);
  assert.deepEqual(r[1], [[48.5, 'Stadtwerke Ulm', null, 1], [48.5003, 'EnBW', 300, 1]]);
  assert.deepEqual(r[2], [[48.6, 'EnBW', null, 0], [48.6015, 'EnBW', 300, 1]]);
});

test('[R57] registr, který dá podezřele málo stanic, se bere jako chyba; polský detail bez sítě se neuloží', () => {
  const r = py(`
import os, tempfile
out = []
for n, last in ((10, 0), (2000, 9000), (8000, 9000)):
    try:
        g.check_size("bnetza", [None] * n, last); out.append("ok")
    except ValueError:
        out.append("chyba")
for body in ({"html": "<b>jiná stránka</b>"}, {"html": "<small>Nazwa operatora</small>X<small>Nazwa i adres</small>Y<b>CCS 400 kW)</b>"}):
    try:
        g.parse_eipa_detail(json.dumps(body)); out.append("ok")
    except ValueError:
        out.append("chyba")
print(json.dumps(out))`);
  assert.deepEqual(r, ['chyba', 'chyba', 'ok', 'chyba', 'chyba']);
});

test('[R57] polský registr: po deseti chybách za sebou přestane a nedrží celou aktualizaci', () => {
  const r = py(`
import os, tempfile
g.EIPA_CACHE = os.path.join(tempfile.mkdtemp(), "e.json")
pools = [{"id": i, "latitude": 52, "longitude": 18, "suspended": False, "power_range": {"max": 400}} for i in range(500)]
n = [0]
def get(url, *a):
    if url.endswith("/"): return "let pools = " + json.dumps(pools) + ";"
    n[0] += 1
    raise RuntimeError("neodpovídá")
try:
    g.eipa(b.canon_operator, log=lambda *a: None, pause=0, get=get); res = "ok"
except Exception:
    res = "chyba"
print(json.dumps([res, n[0]]))`);
  assert.deepEqual(r, ['chyba', 10]);
});

test('[R57] registry se čtou před mapami, v jejich časovém limitu', () => {
  const src = readFileSync(path.join(ROOT, 'build', 'build_db.py'), 'utf8');
  const main = src.slice(src.indexOf('def main():'));
  assert.ok(main.indexOf('OVERPASS_DEADLINE = ') < main.indexOf('read_registers('), 'limit běží dřív, než se čtou registry');
  assert.ok(main.indexOf('read_registers(') < main.indexOf('download_all('), 'registry jsou před stahováním map');
});

test('[R57] nedostupný nebo uříznutý registr skončí chybou, ne krátkým seznamem', () => {
  const r = py(`
out = []
for fn, body in ((g.irve, "nom_operateur,x\\nA,1\\nB"), (g.bnetza, "<html>bez odkazu</html>")):
    g._get = lambda *a, _b=body, **k: _b
    try:
        fn(b.canon_operator, log=lambda *a: None); out.append("ok")
    except Exception as e:
        out.append("chyba")
print(json.dumps(out))`);
  assert.deepEqual(r, ['chyba', 'chyba']);
});

test('[R57] když registr nejde načíst, zůstanou jeho stanice z dat, která appka má', () => {
  const r = py(`
import tempfile, os
p = os.path.join(tempfile.mkdtemp(), "s.json")
cols = ["lat", "lon", "op", "name", "kw", "ccs", "place", "src", "cc"]
json.dump({"cols": cols, "rows": [[53.6, 18.6, "GreenWay", "MOP", 400, 6, "A1", "osm+eipa", "PL"], [50, 14, "ČEZ", "X", 150, 2, None, "osm", "CZ"]]}, open(p, "w"))
print(json.dumps([b.last_register("eipa", p), b.last_register("irve", p), b.last_register("eipa", p + "x")]))`);
  assert.deepEqual(r.map((x) => x.length), [1, 0, 0]);
  assert.deepEqual([r[0][0].operator, r[0][0].dc_kw, r[0][0].ccs_count, r[0][0].cc], ['GreenWay', 400, 6, 'PL']);
});

test('[R57] data: Itálie a Chorvatsko, v Polsku, Německu a Francii rychlé stanice velkých sítí', () => {
  const s = data('stations.json'), i = (k) => s.cols.indexOf(k);
  const n = (cc, op) => s.rows.filter((r) => r[i('cc')] === cc && (!op || r[i('op')] === op) && r[i('kw')] >= 150).length;
  for (const cc of ['IT', 'HR']) assert.ok(n(cc) >= 20, `${cc}: ${n(cc)}`);
  for (const [cc, op, min] of [['PL', 'GreenWay', 200], ['DE', 'EnBW', 1200], ['FR', 'Electra', 300]]) assert.ok(n(cc, op) >= min, `${cc} ${op}: ${n(cc, op)}`);
  const imp = data('meta.json').importers;
  for (const k of ['bnetza', 'irve', 'eipa']) assert.equal(typeof (imp[k] || {}).ok, 'boolean', `${k} není v meta.json`);
});
