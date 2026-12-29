// R61 (D50, uživatel 29. 12. 2026 vybral A „Počítat s ní“): spotřeba podle teploty na trase. Křivka je z displeje auta
// (17 fotek z 28. 12. 2026), posouvá se od teploty, při které vznikl průměr za 30 dní.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { search, weatherBody, wait, loadApp } from './harness.mjs';

const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a}, čekal jsem ${b} ± ${tol}`);
// the measured average is fixed here (20 kWh/100 km at `ref` °C), so the tests do not depend on the nightly data
const TODAY = new Date('2026-11-15T10:00:00').getTime();        // the forecast has only days from today − 92 to today + 15
const world = ({ ref = 5, temp = () => 5, fail = false }) => (w) => {
  w.Date.now = () => TODAY;
  const get = w.fetch;
  w.fetch = async (u) => {
    const r = await get(u);
    if (!String(u).startsWith('data/calibration.json')) return r;
    const j = await r.json();
    j.cons_recent = { kwh_100km: 20, km: 500, legs: 40, days: 30, updated: '2026-11-15', ...(ref == null ? {} : { temp_c: ref }) };
    return { ok: true, status: 200, json: async () => j };
  };
  w.__weather = (u) => { if (fail) throw new Error('výpadek'); return weatherBody(u, (i, t) => ({ temp: temp(i, t) })); };
};
async function go(opt = {}, prefs = {}, more = {}) {
  const r = await search({ 'round-trip': false, ...prefs }, { setup: world(opt), ...more });
  for (let i = 0; i < 100 && /Načítám/.test(text(r.d.getElementById('wx-note'))); i++) await wait(20);
  await wait(20);
  const { plan, o } = r.api.lastRun();
  return { ...r, plan, o, note: text(r.d.getElementById('summary')) };
}
// kWh/100 km the plan really counts with: battery used on the way there, charging added back, without the hills (flat here)
const used = (p, o) => {
  const real = p.stops.filter((s) => !s.empty && s.leg === 'A');
  const charged = real.reduce((a, s) => a + s.target - s.arrive, 0), detour = real.reduce((a, s) => a + s.c.detourKm, 0);
  return (o.soc0 + charged - p.socDest) * 85 / (p.D + detour);
};

test('[R61] mráz: spotřeba stoupne o tolik, kolik ukazuje auto; teplo ji sníží', async () => {
  for (const [t, d] of [[-10, 5], [0, 1.2], [5, 0], [20, -1.8], [35, -2.8]]) {   // curve(t) − curve(5 °C)
    const { plan, o } = await go({ temp: () => t });
    near(used(plan, o), 20 + d, 0.15, `spotřeba při ${t} °C`);
  }
});

test('[R61] počítá se od teploty, při které vznikl průměr: stejný mráz jako v průměru nic nepřidá', async () => {
  const { plan, o, note } = await go({ ref: -10, temp: () => -10 });
  near(used(plan, o), 20, 0.05, 'zima se nepočítá dvakrát');
  assert.doesNotMatch(note, /než tvůj průměr/);
});

test('[R61] mimo křivku platí její krajní hodnota', async () => {
  const a = await go({ temp: () => -30 }), b = await go({ temp: () => -38 });
  near(a.plan.socDest, b.plan.socDest, 0.01, 'baterie v cíli');
});

test('[R61] mráz změní i zastávky, dobu nabíjení a cenu', async () => {
  const mild = await go(), cold = await go({ temp: () => -15 });
  assert.ok(cold.plan.totalKwh > mild.plan.totalKwh + 5, `${cold.plan.totalKwh} kWh × ${mild.plan.totalKwh} kWh`);
  assert.ok(cold.plan.totalMin > mild.plan.totalMin);
  assert.ok(cold.plan.totalCzk > mild.plan.totalCzk);
  for (const s of cold.plan.stops.filter((x) => !x.empty)) assert.ok(s.arrive >= cold.o.reserve - 3, `přijezd ${s.arrive} %`);
  assert.ok(cold.plan.socDest >= cold.o.reserve - 3);
});

test('[R61] cesta zpět se počítá s teplotou v čase cesty zpět', async () => {
  const back = Date.parse('2026-11-16T15:00:00') / 1000;
  const same = await go({}, { 'round-trip': true }), cold = await go({ temp: (i, t) => (t >= back ? -15 : 5) }, { 'round-trip': true });
  const need = (r, leg) => { const s = r.plan.stops.filter((x) => !x.empty && x.leg === leg); return s.reduce((a, x) => a + x.target - x.arrive, 0); };
  const total = (r) => 100 + need(r, 'A') + need(r, 'B') - r.plan.socEnd;
  const extra = (total(cold) - total(same)) * 85 / same.plan.D;
  near(extra, 7.3, 0.6, 'navíc kWh/100 km jen na cestě zpět');
});

test('[R61] souhrn řekne teplotu na trase a o kolik počítá víc nebo míň', async () => {
  const cold = await go({ temp: () => -10 });
  assert.match(cold.note, /Na trase bude −10 °C, počítám o 5(,0)? kWh\/100 km víc než tvůj průměr/);
  const warm = await go({ temp: () => 20 });
  assert.match(warm.note, /Na trase bude 20 °C, počítám o 1,8 kWh\/100 km míň než tvůj průměr/);
  const same = await go();
  assert.doesNotMatch(same.note, /Na trase bude/, 'beze změny se nic nepíše');
});

test('[R61] ručně zadaná spotřeba se podle teploty nemění; po „Použít naměřenou“ ano', async () => {
  const r = await go({ temp: () => -10 }, { cons: 22, consCustom: true });
  near(used(r.plan, r.o), 22, 0.05, 'ruční spotřeba');
  assert.doesNotMatch(r.note, /Na trase bude/);
  [...r.d.querySelectorAll('#cons-hint button')].find((b) => /Použít naměřenou/.test(b.textContent)).click();
  await wait(100);
  const { plan, o } = r.api.lastRun();
  near(used(plan, o), 25, 0.15, 'naměřená s teplotou');
});

test('[R61] bez předpovědi nebo bez teploty průměru počítá s průměrem a chybějící předpověď řekne', async () => {
  const fail = await go({ fail: true });
  near(used(fail.plan, fail.o), 20, 0.05, 'výpadek');
  assert.match(fail.note, /nepodařilo načíst, počítám s průměrnou spotřebou/);
  const old = await go({ ref: null, temp: () => -10 });
  near(used(old.plan, old.o), 20, 0.05, 'průměr bez teploty');
  assert.doesNotMatch(old.note, /Na trase bude/);
  const later = new Date(TODAY + 20 * 864e5), p = (n) => String(n).padStart(2, '0');
  const far = await go({ temp: () => -10 }, {}, { depart: `${later.getFullYear()}-${p(later.getMonth() + 1)}-${p(later.getDate())}T08:00` });
  near(used(far.plan, far.o), 20, 0.05, 'za 20 dní');
  assert.match(far.note, /16 dní před cestou, do té doby počítám s průměrnou spotřebou/);
});

test('[R61] teplota zůstane i po změně na zastávce a neptá se znovu na předpověď', async () => {
  const r = await go({ temp: () => -10 });
  const st = r.plan.stops.find((s) => !s.empty && s.kwh > 0);
  r.api.setTarget(st, 80);
  await wait(100);
  const { plan, o } = r.api.lastRun();
  near(used(plan, o), 25, 0.15, 'po Nabít do 80 %');
  assert.equal(r.w.__wxUrls.length, 1, 'jeden dotaz na Open-Meteo');
});

test('[R61] zapsané nabíjení: skutečná spotřeba se srovnává s plánem i s teplotou', async () => {
  const r = await go({ temp: () => -10 });
  const st = r.plan.stops.find((s) => !s.empty && s.arrive < 90);
  // arrived exactly as planned → the plan with the temperature was right, nothing is scaled
  r.api.curTrip().actual[r.api.stopKey(st)] = { socFrom: st.arrive, socTo: st.target };
  const p = r.api.energize(r.api.lastRun().rt, r.plan.stops, r.o);
  near(p.consReal, 25, 0.2, 'skutečná spotřeba');
  near(p.socDest, r.plan.socDest, 0.2, 'zbytek plánu');
});

// the forecast waits until release(): what the user does meanwhile must stay
async function late(temp, prefs = {}) {
  let release;
  const gate = new Promise((ok) => { release = ok; });
  const base = world({ temp });
  const setup = (w) => { base(w); const get = w.fetch; w.fetch = async (u) => { if (String(u).includes('/v1/forecast')) await gate; return get(u); }; };
  const r = await search({ 'round-trip': true, ...prefs }, { setup });
  return { ...r, release: async () => { release(); await wait(150); } };
}
const where = (p) => Array.from(p.stops.filter((s) => !s.empty), (s) => `${s.leg} ${s.c.s.lat}`);

test('[R61] pozdní předpověď nepřepíše rozepsaný zápis z nabíjení; přepočítá se, až v něm nic není', async () => {
  const { d, api, release } = await late(() => -15);
  const box = d.querySelector('#results details.actual-box'), ta = box.querySelector('textarea');
  box.open = true; ta.value = '29 % → 71 %';
  const before = api.lastRun().plan.socEnd;
  await release();
  assert.ok(d.contains(ta), 'formulář zůstal'); assert.equal(ta.value, '29 % → 71 %');
  assert.equal(api.lastRun().plan.socEnd, before, 'plán zatím beze změny');
  assert.match(text(d.getElementById('wx-note')), /počítám zatím s průměrnou spotřebou/, 'souhrn to řekne');
  box.open = false; await wait(50);
  assert.ok(d.contains(ta), 'zavření rozepsaný text nezahodí');
  box.open = true; ta.value = ''; box.open = false;
  await wait(150);
  assert.ok(api.lastRun().rt.temps, 'po zavření se počítá s teplotou');
  assert.match(text(d.getElementById('summary')), /Na trase bude −15 °C/);
});

test('[R61] pozdní předpověď nesmaže číslo rozepsané v Dokončit cestu ani po odchodu z pole', async () => {
  const { w, d, release } = await late(() => -15);
  const i = d.querySelector('.card.finish input');
  i.focus(); i.value = '23'; i.dispatchEvent(new w.Event('input', { bubbles: true }));
  await release();
  i.blur(); await wait(100);
  assert.ok(d.contains(i)); assert.equal(i.value, '23');
});

test('[R61] cesta uložená před předpovědí si nechá stanice', async () => {
  for (const [int, t] of [[120, 0], [120, -10], [180, -10]]) {
    const { d, api, release } = await late(() => t, { stopBy: 'time', intTime: int });
    [...d.querySelectorAll('#results button')].find((b) => b.textContent === 'Uložit cestu').click();
    const was = where(api.lastRun().plan);
    await release();
    assert.ok(api.lastRun().rt.temps, 'počítá se s teplotou');
    const now = where(api.lastRun().plan);
    for (const s of was) assert.ok(now.includes(s), `${int} min, ${t} °C: stanice ${s} zmizela (${now})`);
  }
});

test('[R61] „Nabít do“ nastavené před předpovědí zůstane', async () => {
  for (const int of [60, 120, 180]) {
    const { api, release } = await late(() => -10, { stopBy: 'time', intTime: int });
    const st = api.lastRun().plan.stops.filter((s) => !s.empty).at(-1);
    api.setTarget(st, 85);
    await release();
    const same = api.lastRun().plan.stops.find((s) => !s.empty && api.stopKey(s) === api.stopKey(st));
    assert.ok(same, `${int} min: stanice zůstala`); assert.equal(same.userTarget, true); assert.equal(same.target, 85);
  }
});

test('[R61] zastávka navíc vyměněná ručně zůstane i po přepočtu podle teploty', async () => {
  const { api } = await go({ temp: () => 5 }, { 'round-trip': true, stopBy: 'time', intTime: 180, tolTime: 15 });
  const run = api.lastRun(), i = run.plan.stops.findIndex((s) => !s.empty && s.win == null && s.alts.length);
  assert.ok(i >= 0, 'plán má zastávku kvůli dojezdu');
  const alt = run.plan.stops[i].alts[0];
  api.swapStop(i, alt);
  await wait(50);
  assert.equal(api.useTemps(api.lastRun(), [[0, -10], [900, -10]]), true);
  assert.ok(api.lastRun().plan.stops.some((s) => !s.empty && s.c.s === alt.s), 'vybraná stanice je v plánu');
});

test('[R61] neúplná předpověď: počítá s průměrem a řekne to', async () => {
  const back = Date.parse('2026-11-16T15:00:00') / 1000;
  for (const temp of [() => null, (i, t) => (t >= back ? null : -10)]) {
    const r = await go({ temp }, { 'round-trip': true });
    assert.equal(r.api.lastRun().rt.temps, undefined);
    assert.match(r.note, /Teplotu na celé trase předpověď nemá, počítám s průměrnou spotřebou/);
  }
});

test('[R61] cesta tam a zpět s jinou teplotou: souhrn řekne obě, i když se to v součtu vyrovná', async () => {
  const back = Date.parse('2026-11-16T15:00:00') / 1000;
  const a = await go({ temp: (i, t) => (t >= back ? -10 : 5) }, { 'round-trip': true });
  assert.match(a.note, /Na trase bude tam 5 °C a zpět −10 °C, počítám o \d,\d kWh\/100 km víc než tvůj průměr/);
  const b = await go({ temp: (i, t) => (t >= back ? 1.2 : 10.05) }, { 'round-trip': true });
  assert.ok(b.api.lastRun().rt.temps);
  assert.match(b.note, /Na trase bude tam 10 °C a zpět 1 °C/);
});

test('[R61] srovnání karet spuštěné před předpovědí se dopočítá', async () => {
  const { d, release } = await late(() => -10);
  const btn = [...d.querySelectorAll('#results button')].find((b) => /Porovnat karty/.test(b.textContent));
  assert.ok(btn, 'tlačítko'); btn.click();
  await release(); await wait(600);
  assert.ok(d.querySelector('#results .cards-out table'), 'tabulka zůstala');
});

test('[R61] uložená cesta si při přepočtu podle teploty nechá svoje stanice', async () => {
  const r = await go({ temp: () => 5 }, { 'round-trip': true });
  const { rt, o, plan, cands } = r.api.lastRun();
  const names = (p) => Array.from(p.stops.filter((s) => !s.empty), (s) => `${s.leg}${s.c.s.lat}`);
  Object.assign(r.api.lastRun(), { fixed: true, plan: r.api.energize(rt, plan.stops.filter((s) => !s.empty), o), cands });
  const was = names(r.api.lastRun().plan);
  r.api.useTemps(r.api.lastRun(), [[0, -20], [900, -20]]);
  assert.deepEqual(names(r.api.lastRun().plan), was);
});
