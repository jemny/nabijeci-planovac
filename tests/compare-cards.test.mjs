// R54 (D37 = A, uživatel 16. 12. 2026): porovnání karet pro celou cestu. Pro každou kartu navíc se zastávky hledají znovu.
// Karty s cenami si testy přidávají samy, aby nezávisely na ceníku.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { search, wait, loadApp } from './harness.mjs';

const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const tier = (czk, max = 9999) => ({ max, day: czk, night: czk, label: 'test' });
const PREFS = { 'round-trip': false, 'at-pump': false, cards: ['cez-basic', 'orlen'] };
const btn = (d) => [...d.querySelectorAll('button')].find((b) => /Porovnat karty na tuhle cestu/.test(b.textContent));

// opens the trip, keeps only the cards a test gives (besides the selected ones), presses the button
async function compare(extra, { prefs = {}, opts = { soc0: 60 } } = {}) {
  const r = await search({ ...PREFS, ...prefs }, opts), { d, api } = r;
  const C = api.data().CARDS, sel = new Set(prefs.cards || PREFS.cards);
  C.cards = [...C.cards.filter((c) => sel.has(c.id)), ...extra];
  const before = { stops: api.lastRun().plan.stops.map((s) => s.c && s.c.s.lat), czk: api.lastRun().plan.totalCzk, prefs: r.w.localStorage.getItem('np.prefs.v1') };
  const b = btn(d);
  assert.ok(b, 'pod plánem chybí tlačítko Porovnat karty na tuhle cestu');
  b.click();
  for (let i = 0; i < 200 && !d.querySelector('.cards-cmp .cards-tip'); i++) await wait(50);
  const box = d.querySelector('.cards-cmp');
  assert.ok(box.querySelector('.cards-tip'), 'porovnání nedoběhlo');
  return { ...r, box, before, rows: [...box.querySelectorAll('tbody tr')], tip: text(box.querySelector('.cards-tip')) };
}
// networks with a station close to the route, the most frequent first
async function networks() {
  const { api } = await search(PREFS, { soc0: 60 });
  const { rt, o } = api.lastRun(), n = {};
  for (const c of api.candidates(rt, { ...o, myCards: false })) if (c.n.dist <= o.detourKm * 1000 && c.s.op) n[c.s.op] = (n[c.s.op] || 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1]);
}
const all = (nets, czk) => Object.fromEntries(nets.map(([op]) => [op, [tier(czk)]]));

test('[R54] levná karta se doporučí a řekne, kolik ušetří i s měsíčním poplatkem', async () => {
  const nets = await networks();
  const { api, rows, tip, before } = await compare([{ id: 't-l', group: 'T', name: 'Testovací L', fee: 50, own: all(nets, 2) }]);
  const res = api.compareCards();
  const mine = res.find((x) => x.mine), l = res.find((x) => x.id === 't-l');
  assert.ok(Math.abs(l.total - (l.ev + 50)) < 0.01, 'poplatek je v ceně jednou');
  assert.ok(l.total < mine.total);
  assert.match(tip, /Testovací L/);
  assert.match(tip.replace(/\s/g, ''), new RegExp(`${Math.round(mine.total - l.total)}Kč`), `doporučení neříká úsporu: ${tip}`);
  assert.match(text(rows.find((x) => /Testovací L/.test(text(x)))), /50 Kč\/měs/);
  assert.ok(rows.some((x) => /Tvoje karty/.test(text(x))), 'chybí řádek Tvoje karty');
  assert.ok(Math.abs(mine.ev - api.comparison(api.lastRun().o, api.lastRun().plan).ev) < 0.01, 'tvoje karty = cena cesty ve srovnání');
  assert.equal(api.lastRun().plan.totalCzk, before.czk);
});

test('[R54] vysoký poplatek úsporu sní: stačí tvoje karty', async () => {
  const nets = await networks();
  const { tip } = await compare([{ id: 't-drahy', group: 'T', name: 'Drahý paušál', fee: 5000, own: all(nets, 2) }]);
  assert.match(tip, /[Ss]tačí tvoje karty/);
});

test('[R54] pro kartu navíc se zastávky hledají znovu', async () => {
  const nets = await networks();
  let moved = false;
  for (const [op] of nets.slice(0, 8)) {
    const { api } = await compare([{ id: 't-op', group: 'T', name: 'Jedna síť', fee: 0, own: { [op]: [tier(1)] } }]);
    const x = api.compareCards().find((y) => y.id === 't-op');
    if (!x) continue;
    const a = api.lastRun().plan.stops.filter((s) => !s.empty).map((s) => `${s.c.s.lat},${s.c.s.lon}`);
    if (x.plan.stops.filter((s) => !s.empty).some((s) => !a.includes(`${s.c.s.lat},${s.c.s.lon}`))) { moved = true; break; }
  }
  assert.ok(moved, 'žádná karta nezměnila zastávky');
});

test('[R54] výběr karet, plán ani uložené nastavení se porovnáním nezmění', async () => {
  const nets = await networks();
  const { api, w, before } = await compare([{ id: 't-l', group: 'T', name: 'Testovací L', fee: 0, own: all(nets, 2) }]);
  assert.deepEqual(api.lastRun().plan.stops.map((s) => s.c && s.c.s.lat), before.stops);
  assert.equal(w.localStorage.getItem('np.prefs.v1'), before.prefs);
  const st = api.lastRun().plan.stops.find((s) => !s.empty && s.kwh > 0);
  assert.ok(st && (!st.pr || st.pr.card !== 'Testovací L'));
  assert.equal((api.price({ op: nets[0][0], kw: 150, cc: 'CZ' }, new Date('2026-11-16T10:00')) || {}).card === 'Testovací L', false);
});

test('[R54] nejvýš 4 karty navíc, od nejlevnější', async () => {
  const nets = await networks();
  const extra = [3, 4, 5, 6, 7, 2].map((k) => ({ id: `t-${k}`, group: 'T', name: `Karta ${k}`, fee: 0, own: all(nets, k) }));
  const { rows } = await compare(extra);
  assert.equal(rows.length, 5);
  const names = rows.map(text).filter((t) => /Karta/.test(t)).map((t) => t.match(/Karta \d/)[0]);
  assert.deepEqual(names, ['Karta 2', 'Karta 3', 'Karta 4', 'Karta 5']);
});

test('[R54] o málo dražší karta s aspoň dvakrát víc stanicemi má přednost a appka řekne proč', async () => {
  const { api } = await loadApp();
  const x = (id, total, places, o = {}) => ({ id, name: id, total, places, fee: 0, ...o });
  const mine = x('mine', 1000, 10, { mine: true });
  assert.equal(api.bestCard([mine, x('a', 800, 3), x('b', 830, 22)]).id, 'b');
  assert.equal(api.bestCard([mine, x('a', 800, 3), x('b', 850, 22)]).id, 'a', 'o víc než 5 % dražší už ne');
  assert.equal(api.bestCard([mine, x('a', 800, 12), x('b', 830, 22)]).id, 'a', 'míň než dvakrát víc stanic už ne');
  assert.equal(api.bestCard([mine, x('a', 800, 3, { unknown: true }), x('b', 900, 4)]).id, 'b', 'neznámá cena se nedoporučí');
  assert.equal(api.bestCard([mine, x('a', 1001, 50)]).mine, true);
  assert.match(api.cardTip([mine, x('a', 800, 3), x('b', 830, 22)]), /22 stanic/);
});

test('[R54] když cena s tvými kartami je jen odhad podle karty, kterou nemáš, netvrdí se, že stačí tvoje', async () => {
  const { api } = await loadApp();
  const r = [{ id: 'mine', mine: true, name: 'Tvoje karty', total: 1000, places: 2, fee: 0, estimated: true }, { id: 'a', name: 'Síť A', total: 1000, places: 5, fee: 0 }];
  assert.equal(api.bestCard(r).id, 'a');
  assert.doesNotMatch(api.cardTip(r), /stačí tvoje/i);
  assert.doesNotMatch(api.cardTip([r[0]]), /stačí tvoje/i);
});

test('[R54] roam_cc: cena u cizí sítě podle země, jinde podle aplikace', async () => {
  const { api } = await loadApp();
  api.data().CARDS.cards.push({ id: 't-roam', group: 'T', name: 'Roaming', fee: 0, anywhere: null, roam_cc: { PL: { GreenWay: [tier(12.62)] }, CZ: { PRE: [tier(14.5)] } } });
  const only = new Set(['t-roam']), at = new Date('2026-12-16T12:00');
  assert.equal(api.price({ op: 'GreenWay', kw: 150, cc: 'PL' }, at, only).czk, 12.62);
  assert.equal(api.price({ op: 'GreenWay', kw: 150, cc: 'SK' }, at, only).czk, null);
  assert.equal(api.price({ op: 'PRE', kw: 150, cc: 'CZ' }, at, only).czk, 14.5);
  assert.equal(api.price({ op: 'ČEZ', kw: 150, cc: 'CZ' }, at, only).czk, null);
});

test('[R54] u rozjeté cesty se zapsaným nabíjením tlačítko není', async () => {
  const { api, d } = await search(PREFS, { soc0: 60 });
  assert.ok(btn(d));
  assert.equal(api.canCompareCards({ actual: { 'A:1,2': { socTo: 80 } } }), false);
});

// Nezávislá kontrola 17. 12. 2026
test('[R54] počet stanic u karty je její vlastní, ne dohromady s tvými kartami', async () => {
  const nets = await networks(), [op, n] = nets[0];
  const { api } = await compare([{ id: 't-op', group: 'T', name: 'Jedna síť', fee: 0, own: { [op]: [tier(1)] } }]);
  const x = api.compareCards().find((y) => y.id === 't-op');
  assert.equal(x.places, n, `${op}: ${x.places} místo ${n}`);
});

test('[R54] u uložené cesty se zastávky hledají znovu i pro tvoje karty, takže úspora je jen za kartu', async () => {
  const { api } = await search(PREFS, { soc0: 60 });
  const run = api.lastRun(), C = api.data().CARDS, keep = run.plan;
  const auto = api.compareCards().find((x) => x.mine).ev;
  C.cards = C.cards.filter((c) => PREFS.cards.includes(c.id));
  run.fixed = true; run.plan = { ...keep, stops: keep.stops.map((s) => (s.cost ? { ...s, cost: s.cost + 500 } : s)) };   // saved stops, dearer than needed
  assert.ok(Math.abs(api.compareCards().find((x) => x.mine).ev - auto) < 0.01);
  run.plan = keep; run.fixed = false;
});

// Rychlost (17. 12. 2026): do Berlína trvalo porovnání přes minutu, protože se vzdálenost od trasy měřila pro každou kartu znovu
test('[R54][R1] stanice u trasy jsou stejné, jako když se měří všechny', async () => {
  const { api } = await search(PREFS, { soc0: 60 });
  const { rt, o } = api.lastRun(), oo = { ...o, myCards: false, atPump: false, unknownKw: true };
  const keys = (l) => [...new Set(l)].sort();
  const got = keys(api.candidates(rt, oo).map((c) => `${c.s.op}`)), n = api.candidates(rt, oo).length;
  const near = api.data().STATIONS.filter((s) => !(s.op === 'Tesla' && !(s.kw >= 500)) && (s.kw == null || s.kw >= o.minKw) && api.nearestOnRoute(rt, s).dist <= api.WIDE_KM * 1000);
  assert.deepEqual(got, keys(near.map((s) => `${s.op}`)));
  assert.ok(n > 20 && n <= near.length);
  for (const s of near) assert.ok(api.candidates(rt, oo).some((c) => c.s === s || (c.s.op === s.op && Math.hypot((c.s.lat - s.lat) * 111, (c.s.lon - s.lon) * 72) < 0.16)), `chybí ${s.op} ${s.lat},${s.lon}`);
});
