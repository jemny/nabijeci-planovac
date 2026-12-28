// R59 (D48, uživatel 28. 12. 2026: „At apliakce ukazuje i ty pomale, nikdy nevis, kdy budou potreba“)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadApp, options, plan, search, wait } from './harness.mjs';

const slow = JSON.parse(readFileSync(new URL('../app/data/stations-slow.json', import.meta.url), 'utf8'));
const col = (k) => slow.cols.indexOf(k);
const at = new Date('2026-11-16T12:00:00');
const first = { prefs: { 'round-trip': false } };

test('[R59] data: pomalé stanice v ČR i na Slovensku, včetně innogy', () => {
  for (const cc of ['CZ', 'SK']) assert.ok(slow.rows.filter((r) => r[col('cc')] === cc).length > 300, cc);
  assert.ok(slow.rows.some((r) => r[col('op')] === 'innogy'));
});

test('[R59] pomalou stanici appka sama nikdy nevybere ani nenabídne v okně', async () => {
  const { api } = await loadApp();
  const { cands } = await plan(api, 'ostrava-praha', options({ atPump: false, minKw: 50, unknownKw: true }));
  assert.ok(api.data().SLOW.length > 1000 && cands.length > 0);
  assert.equal(cands.filter((c) => c.s.slow).length, 0);
});

test('[R59] cena na pomalé stanici je cena za AC, ne za rychlonabíjení; kde ji neznáme, appka to řekne', async () => {
  const { api } = await loadApp();
  const p = (op, cc = 'CZ', kw = 22) => api.price({ op, cc, kw, slow: 1 }, at);
  assert.equal(p('ČEZ').czk, 9.9);
  assert.equal(p('PRE').czk, 9);
  assert.equal(api.price({ op: 'ČEZ', cc: 'CZ', kw: 100 }, at).czk, 12.9);
  assert.equal(p('ČEZ', 'SK')?.czk ?? null, null);
  assert.equal(p('Teplárny Brno').czk, null);
});

test('[R59] vybraná pomalá stanice: počítá se nejvýš 22 kW, zůstane i po uložení a z odkazu', async () => {
  const { w, api, d } = await search(first.prefs, { soc0: 60 });
  const run = api.lastRun(), idx = run.plan.stops.findIndex((s) => !s.empty);
  const D = run.rt.distance / 1000;
  const s = api.data().SLOW.map((x) => api.candOf(run.rt, x)).filter((c) => c.n.dist < 3000 && c.n.d / 1000 > 40 && c.n.d / 1000 < D * 0.4 && c.s.kw >= 22)[0];
  assert.ok(s, 'u trasy je pomalá stanice');
  api.swapStop(idx, s);
  await wait();
  const st = api.lastRun().plan.stops[idx];
  assert.equal(st.c.s.slow, 1);
  api.setTarget(st, Math.min(100, Math.round(st.arrive) + 11));
  const st2 = api.lastRun().plan.stops[idx];
  assert.ok(Math.abs(st2.chargeMin - 11 * 0.98 / 22 * 60) < 3, `11 % na 22 kW je asi půl hodiny, vyšlo ${st2.chargeMin}`);
  assert.match(d.getElementById('results').textContent, /pomalá/i);
  w.location.hash = new w.URL(api.tripLink(api.curTrip())).hash;
  const linked = api.tripFromHash();
  assert.ok(linked.stops.some((x) => x.slow === 1), 'odkaz ví, že je pomalá');
  const moved = linked.stops.map((x) => ({ ...x, lat: x.lat + 0.0001 }));      // týdenní data ji posunula o 11 m
  const again = api.planFromStops(run.rt, run.cands, run.o, moved);
  assert.ok(again.stops.some((x) => x.c.s.slow === 1 && x.c.s.kw === s.s.kw));
  w.close();
});

test('[R59] „Pomalé poblíž“ u zastávky: nejvýš 3 do 5 km, zvlášť od rychlých', async () => {
  const { w, d } = await search(first.prefs, { soc0: 60 });
  const lists = [...d.querySelectorAll('.alts.slow')];
  assert.ok(lists.length, 'aspoň u jedné zastávky');
  for (const l of lists) assert.ok(l.querySelectorAll('.alt').length <= 3);
  assert.match(lists[0].textContent, /Pomalé poblíž \(AC\)/);
  w.close();
});

test('[R59] uložená rychlá stanice zůstane rychlá, i když je hned vedle pomalá', async () => {
  const { api } = await loadApp();
  const o = options(), { rt, cands, plan: p } = await plan(api, 'ostrava-praha', o);
  const c = cands.find((x) => x.n.d > 60000);
  api.data().SLOW.push({ ...c.s, slow: 1, kw: null });
  const again = api.planFromStops(rt, cands, o, [{ leg: 'A', lat: c.s.lat, lon: c.s.lon, op: c.s.op }]);
  assert.ok(p.stops.length && !again.stops[0].c.s.slow);
});

test('[R59] neznámý výkon se počítá jako 11 kW a u E.ON v pásmu do 100 kW, ne jako nejdražší rychlonabíječka', async () => {
  const { api } = await loadApp();
  const s = { op: 'E.ON', cc: 'CZ', kw: null, slow: 1 };
  assert.equal(api.price(s, at).czk, 9.5);
  assert.equal(api.standKw(s), 11);
  assert.equal(api.standKw({ ...s, kw: 43 }), 22);
});

test('[R59] skrytá pomalá stanice z plánu zmizí', async () => {
  const { api } = await loadApp({ prefs: {} });
  const o = options(), { rt, cands } = await plan(api, 'ostrava-praha', o);
  const s = api.data().SLOW.map((x) => api.candOf(rt, x)).find((c) => c.n.dist < 2000 && c.n.d > 60000).s;
  const ov = [{ leg: 'A', win: 0, key: `${s.lat.toFixed(5)},${s.lon.toFixed(5)}` }];
  const slowIn = () => api.makePlan(rt, cands, o, ov).stops.some((x) => x.c && x.c.s.slow);
  assert.ok(slowIn());
  api.prefs().hidden = [{ k: ov[0].key, lat: s.lat, lon: s.lon, name: 'x' }];
  assert.ok(!slowIn());
});

test('[R59] auto uživatele: ze střídavého proudu bere 22 kW (palubní nabíječka SA-84B)', async () => {
  const { api } = await loadApp();
  assert.equal(api.standKw({ slow: 1, kw: 22 }), 22);
  assert.equal(api.standKw({ slow: 1, kw: 11 }), 11);
});

test('[R59] u pomalé stanice není rada o rychlém stojanu', async () => {
  const { api } = await search(first.prefs, { soc0: 60 });
  const st = { short: false, kwh: 20, target: 50, arrive: 20, cost: 200, pr: null, c: { s: { slow: 1, kw: 22, op: 'ČEZ' } } };
  assert.ok(!/stojan/.test((api.advice(st) || {}).text || ''));
  assert.match(api.advice({ ...st, c: { s: { kw: 300, op: 'ČEZ' } } }).text, /Nejrychlejší volný stojan/);
});
