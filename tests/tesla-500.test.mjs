// R55 (D39 = A, uživatel 16. 12. 2026): Tesla do 250 kW dává jen 500 V, auto potřebuje 800 V. Appka ji nevybere ani nenabídne.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, options, plan, search, ROUTES } from './harness.mjs';

const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
async function withTesla(kw) {
  const { api } = await loadApp({ prefs: { cards: ['tesla-non'] } });
  const o = options({ atPump: false, unknownKw: true });
  const { rt } = await plan(api, 'ostrava-praha', o);
  const p = rt.line[Math.floor(rt.line.length / 3)];
  api.data().STATIONS.push({ lat: p.lat, lon: p.lon, op: 'Tesla', name: 'TEST', kw, cc: 'CZ' });
  return api.candidates(rt, o);
}

test('[R55] Tesla pod 500 kW ani bez známého výkonu není mezi stanicemi u trasy, s 500 kW ano', async () => {
  for (const kw of [150, 250, 325, null]) assert.ok(!(await withTesla(kw)).some((c) => c.s.op === 'Tesla' && !(c.s.kw >= 500)), `Tesla ${kw} kW`);
  assert.ok((await withTesla(500)).some((c) => c.s.name === 'TEST'), 'Tesla 500 kW zmizela');
});

test('[R55] souhrn řekne, že Tesly vynechal, a když u trasy žádná není, mlčí', async () => {
  const { d, api } = await search({ 'at-pump': false, 'round-trip': false }, { soc0: 100 });
  const n = api.lastRun().excluded.tesla, note = text(d.querySelector('#summary .summary-note'));
  assert.equal(/Tesly u trasy jsem vynechal, mají jen 500 V\./.test(note), n > 0, `${n}: ${note}`);
});

test('[R55] uložená cesta s Teslou zůstane, jak byla uložená', async () => {
  const { api } = await loadApp();
  const r = ROUTES['ostrava-praha'], raw = await api.route([r.from, r.to]), o = options({ atPump: false });
  const rt = api.withTempo(raw, o.tempo), p = rt.line[Math.floor(rt.line.length / 2)];
  const pl = api.planFromStops(rt, api.candidates(rt, o), o, [{ leg: 'A', lat: p.lat, lon: p.lon, op: 'Tesla', name: 'Tesla', kw: 250, cc: 'CZ' }]);
  assert.ok(pl.stops.some((s) => s.c && s.c.s.op === 'Tesla'));
});

// Nezávislá kontrola 17. 12. 2026: z odkazu zbyla „Stanice“ bez sítě a ceny, po změně další zastávky Tesla zmizela a vedle jiné sítě se změnila na ni.
async function teslaTrip(stop, extra = []) {
  const { api } = await loadApp({ prefs: { cards: ['tesla-non', 'cez-basic', 'orlen', 'eon'] } });
  const r = ROUTES['ostrava-praha'], o = options({ atPump: false }), rt = api.withTempo(await api.route([r.from, r.to]), o.tempo);
  const p = rt.line[Math.floor(rt.line.length / 2)], at = { lat: +p.lat.toFixed(5), lon: +p.lon.toFixed(5) };
  const S = api.data().STATIONS;
  for (let i = S.length - 1; i >= 0; i -= 1) if (Math.abs(S[i].lat - at.lat) < 0.01 && Math.abs(S[i].lon - at.lon) < 0.01) S.splice(i, 1);
  S.push({ ...at, op: 'Tesla', name: 'Tesla Supercharger TEST', kw: 250, cc: 'CZ' }, ...extra.map((x) => ({ ...at, lat: at.lat + 0.0005, cc: 'CZ', ...x })));
  return { api, rt, o, at, cands: api.candidates(rt, o), stop: { leg: 'A', ...at, ...stop } };
}

test('[R55][R12] cesta z odkazu (jen souřadnice) najde uloženou Teslu i s výkonem a cenou', async () => {
  const { api, rt, o, cands, stop } = await teslaTrip({});
  const s = api.planFromStops(rt, cands, o, [stop]).stops[0];
  assert.deepEqual([s.c.s.op, s.c.s.kw], ['Tesla', 250]);
});

test('[R55][R11] uložená Tesla se nezmění na jinou síť vedle', async () => {
  const { api, rt, o, cands, stop } = await teslaTrip({ op: 'Tesla' }, [{ op: 'ORLEN', name: 'ORLEN', kw: 350 }]);
  assert.equal(api.planFromStops(rt, cands, o, [stop]).stops[0].c.s.op, 'Tesla');
});

test('[R55][R2] po změně jiné zastávky zůstane vybraná Tesla na svém místě', async () => {
  const { api, rt, o, at, cands } = await teslaTrip({});
  const key = `${at.lat.toFixed(5)},${at.lon.toFixed(5)}`;
  const pl = api.makePlan(rt, cands, o, [{ leg: 'A', win: 0, key, why: 'x' }]);
  assert.equal(pl.stops[0].c.s.op, 'Tesla');
});
