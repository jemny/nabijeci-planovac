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

test('[R59] vybraná pomalá stanice: počítá se nejvýš 11 kW, zůstane i po uložení a z odkazu', async () => {
  const { w, api, d } = await search(first.prefs, { soc0: 60 });
  const run = api.lastRun(), idx = run.plan.stops.findIndex((s) => !s.empty);
  const D = run.rt.distance / 1000;
  const s = api.data().SLOW.map((x) => api.candOf(run.rt, x)).filter((c) => c.n.dist < 3000 && c.n.d / 1000 > 40 && c.n.d / 1000 < D * 0.4 && !(c.s.kw < 11))[0];
  assert.ok(s, 'u trasy je pomalá stanice');
  api.swapStop(idx, s);
  await wait();
  const st = api.lastRun().plan.stops[idx];
  assert.equal(st.c.s.slow, 1);
  api.setTarget(st, Math.min(100, Math.round(st.arrive) + 11));
  const st2 = api.lastRun().plan.stops[idx];
  assert.ok(st2.chargeMin > 11 * 0.98 / 11 * 60 - 6, `11 % na 11 kW je asi hodina, vyšlo ${st2.chargeMin}`);
  assert.match(d.getElementById('results').textContent, /pomalá/i);
  const again = api.planFromStops(run.rt, run.cands, run.o, [{ leg: st.leg, lat: +s.s.lat.toFixed(5), lon: +s.s.lon.toFixed(5) }]);
  assert.equal(again.stops[0].c.s.slow, 1);
  w.close();
});

test('[R59] „Pomalé poblíž“ u zastávky: nejvýš 3 do 5 km, zvlášť od rychlých', async () => {
  const { w, d } = await search(first.prefs, { soc0: 60 });
  const lists = [...d.querySelectorAll('.alts.slow')];
  assert.ok(lists.length, 'aspoň u jedné zastávky');
  for (const l of lists) assert.ok(l.querySelectorAll('.alt').length <= 3);
  assert.match(lists[0].textContent, /11 kW/);
  w.close();
});
