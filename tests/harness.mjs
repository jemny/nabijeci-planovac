// Loads the real app (index.html + app.js + app/data/*.json) into jsdom. OSRM is answered from tests/fixtures,
// so every run plans exactly the same routes; the station data is the live app/data (tests check rules, not names).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { TextEncoder, TextDecoder } from 'node:util';
import { JSDOM } from 'jsdom';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(HERE, '..', 'app');
const FIX = path.join(HERE, 'fixtures');

export const ROUTES = {
  'ostrava-praha': { from: { label: 'Ostrava', lat: 49.8209, lon: 18.2625 }, to: { label: 'Praha', lat: 50.0755, lon: 14.4378 } },
  'ostrava-brno': { from: { label: 'Ostrava', lat: 49.8209, lon: 18.2625 }, to: { label: 'Brno', lat: 49.1951, lon: 16.6068 } },
  'ostrava-zilina': { from: { label: 'Ostrava', lat: 49.8209, lon: 18.2625 }, to: { label: 'Žilina', lat: 49.2231, lon: 18.7394 } },
  'praha-ostrava': { from: { label: 'Praha', lat: 50.0755, lon: 14.4378 }, to: { label: 'Ostrava', lat: 49.8209, lon: 18.2625 } },
};
const key = (p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`;
const byCoords = Object.fromEntries(Object.entries(ROUTES).map(([name, r]) => [`${key(r.from)};${key(r.to)}`, name]));

function response(body, ok = true) {
  return { ok, status: ok ? 200 : 404, json: async () => body, text: async () => JSON.stringify(body) };
}

// prefs: null = a fresh install (nothing saved yet); setup(w): extra stubs a test needs (GPS, Photon, clipboard…)
export async function loadApp({ prefs = {}, url = 'https://planovac.test/', storage = null, setup = null } = {}) {
  const html = readFileSync(path.join(APP, 'index.html'), 'utf8')
    .replace(/<script src="app\.js"[^>]*><\/script>/, '')          // we run app.js ourselves, after the stubs
    .replace(/<link[^>]+fonts\.googleapis[^>]*>/g, '');
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.TextEncoder = TextEncoder; w.TextDecoder = TextDecoder;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.Element.prototype.scrollIntoView = function () {};
  w.confirm = () => true;                       // "Smazat cestu?" etc.
  if (!w.Blob.prototype.text) {                 // real browsers have Blob.text(); jsdom does not
    w.Blob.prototype.text = function () {
      return new Promise((resolve) => { const r = new w.FileReader(); r.onload = () => resolve(r.result); r.readAsText(this); });
    };
  }
  w.fetch = async (url) => {
    const u = String(url);
    if (u.startsWith('data/')) return response(JSON.parse(readFileSync(path.join(APP, u.split('?')[0]), 'utf8')));
    if (u.includes('router.project-osrm.org')) {
      const coords = u.split('/driving/')[1].split('?')[0];
      const name = byCoords[coords];
      if (!name) throw new Error(`no route fixture for ${coords}`);
      return response(JSON.parse(readFileSync(path.join(FIX, `route-${name}.json`), 'utf8')));
    }
    if (u.startsWith('version.json')) return response({ version: 'test' });
    if (u.includes('api.open-meteo.com/v1/elevation')) {       // R60: flat unless a test sets w.__heights
      const n = new URL(u).searchParams.get('latitude').split(',').length;
      return response(w.__heights ? w.__heights(u) : { elevation: Array(n).fill(200) });
    }
    if (u.includes('api.open-meteo.com')) {                    // R45: fair weather unless a test sets w.__weather
      (w.__wxUrls = w.__wxUrls || []).push(u);
      return response((w.__weather || ((x) => weatherBody(x, () => ({}))))(u));
    }
    throw new Error(`unexpected fetch in tests: ${u}`);
  };
  if (prefs !== null) w.localStorage.setItem('np.prefs.v1', JSON.stringify(prefs));
  for (const [k, v] of Object.entries(storage || {})) w.localStorage.setItem(k, v);   // e.g. saved trips
  if (setup) setup(w);
  w.__NP_TEST__ = {};
  w.eval(readFileSync(path.join(APP, 'app.js'), 'utf8'));
  const api = w.__NP_TEST__;
  await api.ready;
  return { w, api };
}

// Open-Meteo answer for the requested places and days; at(i, unixSeconds) → { code, temp, prec } overrides fair weather.
export function weatherBody(url, at) {
  const q = new URL(url).searchParams;
  const lats = q.get('latitude').split(','), lons = q.get('longitude').split(',');
  const from = Date.parse(`${q.get('start_date')}T00:00:00Z`) / 1000, to = Date.parse(`${q.get('end_date')}T23:00:00Z`) / 1000;
  const one = (i) => {
    const time = [], temperature_2m = [], precipitation = [], weather_code = [];
    for (let t = from; t <= to; t += 3600) {
      const x = { code: 1, temp: 8, prec: 0, ...at(i, t) };
      time.push(t); weather_code.push(x.code); temperature_2m.push(x.temp); precipitation.push(x.prec);
    }
    return { latitude: +lats[i], longitude: +lons[i], hourly: { time, temperature_2m, precipitation, weather_code } };
  };
  return lats.length === 1 ? one(0) : lats.map((_, i) => one(i));
}

// Fill the form from saved prefs, press "Najít zastávky", wait for the results.
export async function search(prefs = {}, { soc0, depart = '2026-11-16T08:00', storage, setup } = {}) {
  const praha = [{ role: 'from', ...ROUTES['ostrava-praha'].from }, { role: 'to', ...ROUTES['ostrava-praha'].to }];
  const loaded = await loadApp({ prefs: { places: praha, favs: ['MOL', 'ORLEN'], ...prefs }, storage, setup });
  const { w } = loaded, d = w.document;
  d.getElementById('depart').value = depart;
  if (soc0 != null) d.getElementById('soc0').value = String(soc0);
  await submit(w);
  return { ...loaded, d };
}
export async function submit(w) {
  const d = w.document;
  const before = d.querySelector('#results .timeline');
  d.getElementById('form').dispatchEvent(new w.Event('submit', { cancelable: true }));
  for (let i = 0; i < 100; i++) {
    const now = d.querySelector('#results .timeline');
    if (now && now !== before) break;
    await new Promise((r) => setTimeout(r, 50));
  }
}
export const wait = (ms = 50) => new Promise((r) => setTimeout(r, ms));

// Same shape as readOptions() in app.js; tests override what they need.
export function options(over = {}) {
  const depart = new Date('2026-11-16T08:00:00');
  const retDepart = new Date('2026-11-16T16:00:00');
  return { depart, retDepart, byKm: false, interval: 60, tol: 15, soc0: 100, detourKm: 1.5, atPump: true, roundTrip: false,
    onlyFav: false, myCards: true, unknownKw: false, minKw: 100, cons: 23.8, tempo: 0.93, reserve: 10, carLimit: 80, ...over };
}

export async function plan(api, routeName, o) {
  const r = ROUTES[routeName];
  const raw = await api.route([r.from, r.to]);
  const rt = api.withTempo(raw, o.tempo);
  const cands = api.candidates(rt, o);
  return { rt, cands, plan: api.makePlan(rt, cands, o) };
}
