// R53 (D35 = B, uživatel 16. 12. 2026): ceny sítí v cizině a stanice v Maďarsku, Slovinsku, Nizozemsku a Francii.
// Ceny jsou s kartou nebo aplikací té sítě, proto jsou karty v ☰ nevybrané. Zdroj: WattBox, srovnání „Karty v cizině“.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadApp } from './harness.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = (n) => JSON.parse(readFileSync(path.join(ROOT, 'app', 'data', n), 'utf8'));
const cards = data('cards.json');
const intl = cards.cards.filter((c) => c.intl);
const noon = new Date('2026-12-16T12:00:00');
const py = (code) => JSON.parse(execFileSync('python3', ['-c',
  `import json, sys\nsys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'build'))})\nimport foreign\n${code}`], { encoding: 'utf8' }).trim().split('\n').pop());

test('[R53] ceny v cizině má 10 zemí a žádná z těch karet není vybraná sama od sebe', () => {
  const countries = new Set(intl.flatMap((c) => Object.keys(c.intl)));
  assert.deepEqual([...countries].sort(), ['AT', 'DE', 'FR', 'HR', 'HU', 'IT', 'NL', 'PL', 'SI', 'SK']);
  for (const c of intl.filter((x) => x.id !== 'ionity-go')) assert.ok(!cards.default.includes(c.id),   // D41: IONITY Go uživatel má
    `${c.id} je vybraná ve výchozím stavu`);
});

test('[R53] cena v korunách = cena v měně ceníku × kurz ČNB uložený v datech', () => {
  assert.match(cards.fx.date, /^\d{4}-\d{2}-\d{2}$/);
  const unit = { '€': cards.fx.EUR, 'zł': cards.fx.PLN, Ft: cards.fx.HUF };
  let n = 0;
  for (const c of intl) for (const nets of Object.values(c.intl)) for (const tiers of Object.values(nets)) for (const t of tiers) {
    const m = t.label.match(/^([\d,]+) (€|zł|Ft)\/kWh/);
    assert.ok(m, `${c.id}: popis „${t.label}“ nezačíná cenou v měně ceníku`);
    assert.ok(Math.abs(t.day - Number(m[1].replace(',', '.')) * unit[m[2]]) < 0.006, `${c.id}: ${t.day} Kč neodpovídá ${t.label}`);
    assert.equal(t.night, t.day);
    n += 1;
  }
  assert.ok(n >= 25, `pásem: ${n}`);
});

test('[R53] ceny podle ceníků: pásma podle výkonu stanice', () => {
  const at = (cc, net, kw) => py(`print(json.dumps([t for t in foreign.tiers_for(${JSON.stringify(cc)}, ${JSON.stringify(net)}) if ${kw} <= t[0]][0][1]))`);
  assert.equal(at('DE', 'EnBW', 300), 0.54);
  assert.equal(at('DE', 'Aral pulse', 50), 0.52);
  assert.equal(at('DE', 'Aral pulse', 300), 0.62);
  assert.equal(at('SK', 'ZSE Drive', 50), 0.49);
  assert.equal(at('SK', 'ZSE Drive', 150), 0.59);
  assert.equal(at('SK', 'GreenWay', 100), 0.59);
  assert.equal(at('SK', 'GreenWay', 150), 0.69);
  assert.equal(at('HU', 'MOL', 50), 269);
  assert.equal(at('HU', 'MOL', 150), 289);
  assert.equal(at('AT', 'Linz AG', 200), 0.64);
  assert.equal(at('AT', 'Linz AG', 300), 0.89);
  assert.equal(at('FR', 'Fastned', 300), 0.55);
  assert.equal(at('NL', 'Fastned', 300), 0.69);
  assert.equal(at('PL', 'ORLEN', 150), 2.69);
  assert.equal(at('SI', 'Petrol', 150), 0.66);
});

test('[R53] provozovatel se pozná i s jiným zápisem jména, podobné jméno ne', () => {
  const op = (cc, name) => py(`print(json.dumps(foreign.network(${JSON.stringify(cc)}, ${JSON.stringify(name)})))`);
  assert.equal(op('DE', 'EnBW mobility+ AG und Co.KG'), 'EnBW');
  assert.equal(op('DE', 'ARAL Pulse'), 'Aral pulse');
  assert.equal(op('DE', 'EWEGo'), 'EWE Go');
  assert.equal(op('DE', 'REWE Rauenberg'), null);
  assert.equal(op('DE', 'MER Germany GmbH'), 'Mer');
  assert.equal(op('DE', 'Fastned Deutschland GmbH & Co. KG'), 'Fastned');
  assert.equal(op('AT', 'KELAG-Kärntner Elektrizitäts-AG'), 'KELAG');
  assert.equal(op('AT', 'Burgenland Energie AG'), null);
  assert.equal(op('AT', 'Wien Energie powered by Smatrics'), 'Wien Energie');
  assert.equal(op('FR', 'Total Energies'), 'TotalEnergies');
  assert.equal(op('FR', 'Boulogne-sur-Mer'), null);
  assert.equal(op('CZ', 'Electra'), null);
});

test('[R53] slovenské stanice ZSE, které mapa E.ON vede jako E.ON, se poznají podle jména; stejně Aral pod BP', () => {
  const op = (cc, name, station) => py(`print(json.dumps(foreign.network(${JSON.stringify(cc)}, ${JSON.stringify(name)}, ${JSON.stringify(station || '')})))`);
  assert.equal(op('SK', 'E.ON', 'ZSE BA Kaufland'), 'ZSE Drive');
  assert.equal(op('SK', 'E.ON', 'Hotel'), null);
  assert.equal(op('DE', 'BP Europa SE', 'Aral pulse'), 'Aral pulse');
  assert.equal(op('DE', 'Tesla', 'Aral Nikola-Tesla-Straße'), null);
  assert.equal(op('DE', 'Energie Baden-Württemberg AG', null), 'EnBW');
  assert.equal(op('AT', 'Smartrics', null), 'SMATRICS');
  const s = data('stations.json'), i = (k) => s.cols.indexOf(k);
  const wrong = s.rows.filter((r) => r[i('cc')] === 'SK' && r[i('op')] === 'E.ON' && /\bZSE\b/.test(r[i('name')] || ''));
  assert.equal(wrong.length, 0, `stanice ZSE vedené jako E.ON: ${wrong.length}`);
});

test('[R53] u ceny je řečeno, když se počítá nejvyšší nebo když se platí i za zahájení nabíjení', () => {
  const label = (id, cc, net) => cards.cards.find((c) => c.id === id).intl[cc][net].at(-1).label;
  assert.match(label('x-electra', 'FR', 'Electra'), /nejvyšší cena/);
  assert.match(label('x-vattenfall', 'DE', 'Vattenfall'), /nejvyšší cena/);
  for (const [id, net] of [['x-gremo', 'Gremo na elektriko'], ['x-megatel', 'MegaTel'], ['x-moon', 'MOON']]) assert.match(label(id, 'SI', net), /za zahájení 1 €/);
});

test('[R53] zapnutá karta sítě dá cenu jen v zemi, kde platí; nevybraná nic', async () => {
  const { api } = await loadApp();
  const st = (cc, op, kw = 300) => ({ op, kw, cc });
  const only = new Set(['x-fastned']);
  const fr = api.price(st('FR', 'Fastned'), noon, only), de = api.price(st('DE', 'Fastned'), noon, only);
  assert.ok(Math.abs(fr.czk - 0.55 * cards.fx.EUR) < 0.006);
  assert.ok(Math.abs(de.czk - 0.69 * cards.fx.EUR) < 0.006);
  assert.match(fr.label, /^0,55 €\/kWh/);
  assert.equal(api.price(st('AT', 'Fastned'), noon, only), null);
  const dflt = api.price(st('DE', 'EnBW'), noon);
  assert.ok(!dflt || !/EnBW/.test(dflt.card), 'bez zapnuté karty EnBW se její cena nepoužije');   // D38: platí cena karty Mercedes
});

test('[R53] karta PRE na Slovensku platí dál a vyhraje levnější ze zapnutých karet', async () => {
  const { api } = await loadApp();
  const st = { op: 'ZSE Drive', kw: 150, cc: 'SK' };
  assert.equal(api.price(st, noon, new Set(['pre-start'])).czk, 15);
  const both = api.price(st, noon, new Set(['pre-start', 'x-zse']));
  assert.equal(both.czk, Math.min(15, ...cards.cards.find((c) => c.id === 'x-zse').intl.SK['ZSE Drive'].filter((t) => t.max >= 150).slice(0, 1).map((t) => t.day)));
});

test('[R53] v ☰ je u karty vidět, ve kterých zemích platí, a podmínky', async () => {
  const { w } = await loadApp(), d = w.document;
  const row = d.getElementById('card-x-enbw');
  assert.ok(row, 'karta EnBW je v ☰');
  assert.equal(row.checked, false);
  assert.match(row.closest('label').textContent, /Německo/);
  assert.match(d.getElementById('card-x-total').closest('label').textContent, /Kč\/měs/);
});

test('[R53] Francie se stahuje po kusech bez mezer a překryvů, Maďarsko, Slovinsko a Nizozemsko celé', () => {
  const r = py(`import build_db
print(json.dumps({"fr": build_db.tiles("FR"), "rest": [build_db.tiles(c) for c in ("HU", "SI", "NL")], "all": build_db.COUNTRIES}))`);
  const b = r.fr.map((t) => t[1]);
  const s = Math.min(...b.map((x) => x[0])), w = Math.min(...b.map((x) => x[1])), n = Math.max(...b.map((x) => x[2])), e = Math.max(...b.map((x) => x[3]));
  assert.ok(s <= 41.33 && w <= -5.15 && n >= 51.09 && e >= 9.56, `pokrytí ${s},${w},${n},${e}`);
  const area = b.reduce((a, x) => a + (x[2] - x[0]) * (x[3] - x[1]), 0);
  assert.ok(Math.abs(area - (n - s) * (e - w)) < 1e-6);
  for (const x of r.rest) assert.deepEqual(x, [['', null]]);
  assert.deepEqual([...r.all].sort(), ['AT', 'CZ', 'DE', 'FR', 'HR', 'HU', 'IT', 'NL', 'PL', 'SI', 'SK']);
});

test('[R53] když kurz ČNB nejde stáhnout, použije se poslední uložený i se svým datem', () => {
  const r = py(`import tempfile, os
p = os.path.join(tempfile.mkdtemp(), "fx.json")
json.dump({"date": "2026-12-01", "EUR": 24.1, "PLN": 5.4, "HUF": 0.066}, open(p, "w"))
def boom(): raise OSError("offline")
bad = foreign.fx_rates(p, boom)
ok = foreign.fx_rates(p, lambda: "16.12.2026 #241\\nzemě|měna|množství|kód|kurz\\nEMU|euro|1|EUR|24,520\\nMaďarsko|forint|100|HUF|6,671\\nPolsko|zlotý|1|PLN|5,485\\n")
print(json.dumps([bad, ok, json.load(open(p))]))`);
  assert.deepEqual(r[0], { date: '2026-12-01', EUR: 24.1, PLN: 5.4, HUF: 0.066 });
  assert.deepEqual(r[1], { date: '2026-12-16', EUR: 24.52, PLN: 5.485, HUF: 0.06671 });
  assert.deepEqual(r[2], r[1]);
});

test('[R53] stanice nových zemí jsou v datech a sítě s cenou se na ně napojí', () => {
  const s = data('stations.json'), cc = s.cols.indexOf('cc'), op = s.cols.indexOf('op');
  for (const c of ['HU', 'SI', 'NL', 'FR']) assert.ok(s.rows.some((r) => r[cc] === c), `žádná stanice ${c}`);
  for (const [c, net] of [['DE', 'EnBW'], ['DE', 'Aral pulse'], ['FR', 'TotalEnergies'], ['FR', 'Electra'], ['NL', 'Fastned'], ['HU', 'MOL'], ['SI', 'Petrol'], ['AT', 'SMATRICS']]) {
    assert.ok(s.rows.some((r) => r[cc] === c && r[op] === net), `${c}: žádná stanice sítě ${net}`);
  }
});

// uživatel 16. 12. 2026: „U každé informace si zaznamenávej, z jakého roku je … abychom nepoužívali něco, co je třeba 5 let staré“
test('[R6][R53] každá karta s cenou má datum, kdy byla cena ověřená', () => {
  for (const c of cards.cards) {
    const priced = c.own || c.intl || c.anywhere;
    if (!priced) continue;
    assert.match(c.checked || '', /^20\d\d-\d\d-\d\d$/, `${c.id} nemá datum ověření ceny`);
    assert.ok(c.checked <= cards.fx.date || c.checked <= new Date().toISOString().slice(0, 10), `${c.id}: datum v budoucnu`);
  }
});
