// R60 (D49, uživatel 28. 12. 2026: „pocitame nejak s profilem cesty? … do kopce nebo z kopce“)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, options, ROUTES, search } from './harness.mjs';

const O = (o = {}) => options({ interval: 600, cons: 20, ...o });
async function runWith(profile, o) {           // profile(share of the route 0..1) → height in m
  const { api } = await loadApp();
  const r = ROUTES['ostrava-brno'];
  const raw = await api.route([r.from, r.to]);
  if (profile) raw.heights = [0, 0.25, 0.5, 0.75, 1].map((f) => ({ km: raw.distance / 1000 * f, h: profile(f) }));
  const rt = api.withTempo(raw, 0.93);
  return api.makePlan(rt, api.candidates(rt, o), o);
}

test('[R60] cíl o 500 m výš spotřebuje víc, o 500 m níž míň; z kopce se vrátí míň, než stojí do kopce', async () => {
  const flat = (await runWith(null, O())).socDest;
  const up = flat - (await runWith((f) => 200 + 500 * f, O())).socDest;
  const down = (await runWith((f) => 700 - 500 * f, O())).socDest - flat;
  assert.ok(up > 3 && up < 5, `do kopce ${up} %`);
  assert.ok(down > 2 && down < up, `z kopce ${down} %`);
});

test('[R60] rovina a stejně vysoký cíl nic nemění a cesta tam a zpět se vyrovná', async () => {
  const flat = await runWith(null, O()), hill = await runWith((f) => 300 + 400 * Math.sin(Math.PI * f), O());
  assert.ok(Math.abs(flat.socDest - hill.socDest) < 0.01);
  const a = await runWith(null, O({ roundTrip: true, cons: 14 })), b = await runWith((f) => 200 + 500 * f, O({ roundTrip: true, cons: 14 }));
  assert.ok(b.socDest < a.socDest - 3);
  if (!b.totalKwh && !a.totalKwh) assert.ok(Math.abs(a.socEnd - b.socEnd) < 0.01);
});

test('[R60] souhrn řekne, o kolik je cíl výš a co to stojí; body u startu a cíle se neposílají', async () => {
  let url;
  const setup = (w) => { w.__heights = (u) => { url = u; const n = new URL(u).searchParams.get('latitude').split(',').length; return { elevation: Array.from({ length: n }, (_, i) => 200 + 500 * i / (n - 1)) }; }; };
  const { w, d } = await search({ 'round-trip': false }, { setup });
  assert.match(d.getElementById('summary').textContent, /Kopce: cíl je o 500 m výš/);
  const q = new URL(url).searchParams, lat = q.get('latitude').split(','), lon = q.get('longitude').split(',');
  assert.ok(lat.length <= 100);
  for (const p of Object.values(ROUTES['ostrava-praha'])) for (let i = 0; i < lat.length; i++) {
    assert.ok(Math.hypot((lat[i] - p.lat) * 111, (lon[i] - p.lon) * 71) >= 2.9, 'bod blíž než 3 km');
  }
  w.close();
});

test('[R60] když se výšky nenačtou, plán vznikne po rovině a souhrn to řekne', async () => {
  const { w, d } = await search({ 'round-trip': false }, { setup: (x) => { x.__heights = () => { throw new Error('výpadek'); }; } });
  assert.match(d.getElementById('summary').textContent, /Výšky trasy se nenačetly, počítám rovinu/);
  assert.ok(d.querySelector('#results .timeline'));
  w.close();
});
