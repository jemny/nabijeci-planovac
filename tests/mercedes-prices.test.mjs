// R56 (D38 = A, uživatel 16. 12. 2026): ceny MB.CHARGE S, M, L podle země a tarify místních sítí.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadApp } from './harness.mjs';

const cards = JSON.parse(readFileSync(new URL('../app/data/cards.json', import.meta.url), 'utf8'));
const by = (id) => cards.cards.find((c) => c.id === id), at = new Date('2026-12-16T12:00');
const price = (api, id, cc, op, kw = 300) => api.price({ op, kw, cc }, at, new Set([id]));
const near = (a, b) => assert.ok(a != null && Math.abs(a - b) < 0.011, `${a} ≠ ${b}`);

test('[R56] MB.CHARGE L: pevné ceny u partnerů podle ceníku, přepočtené kurzem ČNB', async () => {
  const { api } = await loadApp(), { EUR, PLN } = cards.fx;
  for (const [cc, op, v, fx] of [['PL', 'IONITY', 2.0, PLN], ['PL', 'GreenWay', 2.3, PLN], ['PL', 'ORLEN', 2.52, PLN], ['DE', 'IONITY', 0.44, EUR],
    ['DE', 'Aral pulse', 0.49, EUR], ['DE', 'EnBW', 0.74, EUR], ['AT', 'EVN', 0.51, EUR], ['SI', 'IONITY', 0.39, EUR], ['HR', 'IONITY', 0.45, EUR],
    ['HR', 'Petrol', 0.84, EUR], ['IT', 'Atlante', 0.55, EUR], ['FR', 'Electra', 0.39, EUR], ['FR', 'Powerdot', 0.45, EUR]]) near(price(api, 'mbcharge-l', cc, op).czk, v * fx);
  near(price(api, 'mbcharge-l', 'CZ', 'IONITY').czk, 12.5);
  near(price(api, 'mbcharge-l', 'CZ', 'PRE').czk, 14.5);
  assert.equal(price(api, 'mbcharge-l', 'DE', 'Neznámá síť').czk, null);
});

test('[R56] tarif S má vybraný uživatel, M a L s poplatkem vybrané nejsou; S není nikde levnější než L', () => {
  assert.ok(cards.default.includes('mbcharge'));
  assert.equal(by('mbcharge').fee, 0); assert.equal(by('mbcharge-m').fee, 150); assert.equal(by('mbcharge-l').fee, 250);
  for (const id of ['mbcharge-m', 'mbcharge-l']) assert.ok(!cards.default.includes(id));
  for (const c of ['mbcharge', 'mbcharge-m', 'mbcharge-l']) { assert.match(by(c).name, /MB\.CHARGE/); assert.equal(by(c).checked, '2026-12-16'); }
  let n = 0;
  for (const [cc, nets] of Object.entries(by('mbcharge').roam_cc)) for (const op of Object.keys(nets)) [120, 300].forEach((kw) => {
    const of = (id) => by(id).roam_cc[cc][op].find((x) => kw <= x.max), t = of('mbcharge'), l = of('mbcharge-l');
    if (t.day != null && l.day != null) { assert.ok(l.day <= t.day + 0.011, `${cc} ${op}: L ${l.day} > S ${t.day}`); n += 1; }
  });
  assert.ok(n >= 80, `cen: ${n}`);
  assert.deepEqual(Object.keys(by('mbcharge-l').roam_cc).sort(), ['AT', 'CZ', 'DE', 'FR', 'HR', 'HU', 'IT', 'NL', 'PL', 'SI', 'SK']);
});

test('[R56] místní tarify a IONITY podle země', async () => {
  const { api } = await loadApp(), { EUR, PLN } = cards.fx;
  near(price(api, 'x-enbw-l', 'DE', 'EnBW').czk, 0.37 * EUR); assert.equal(by('x-enbw-l').fee, Math.round(11.99 * EUR));
  near(price(api, 'x-greenway-plus', 'PL', 'GreenWay').czk, 2.4 * PLN); assert.equal(by('x-greenway-plus').fee, Math.round(29.99 * PLN));
  near(price(api, 'x-engie-max', 'FR', 'Engie Vianeo').czk, 0.33 * EUR);
  near(price(api, 'x-petrol-hr', 'HR', 'Petrol').czk, 0.66 * EUR);
  near(price(api, 'ionity-power', 'PL', 'IONITY').czk, 1.86 * PLN); near(price(api, 'ionity-power', 'FR', 'IONITY').czk, 0.31 * EUR);
  near(price(api, 'ionity-motion', 'DE', 'IONITY').czk, 0.51 * EUR);
  near(price(api, 'ionity-power', 'CZ', 'IONITY').czk, 12);
  for (const c of cards.cards.filter((x) => x.plan)) assert.ok(!cards.default.includes(c.id) && c.checked, c.id);
});

test('[R56] IONITY Go (D41): cena podle země ve všech 10 zemích a levnější než Mercedes S', async () => {
  const { api } = await loadApp(), { EUR, PLN, HUF } = cards.fx;
  const go = { SK: 0.67 * EUR, PL: 3.11 * PLN, DE: 0.68 * EUR, AT: 0.66 * EUR, HU: 265 * HUF, SI: 0.69 * EUR, HR: 0.7 * EUR, IT: 0.8 * EUR, FR: 0.52 * EUR, NL: 0.72 * EUR };
  assert.deepEqual(Object.keys(by('ionity-go').intl).sort(), Object.keys(go).sort());
  for (const [cc, v] of Object.entries(go)) {
    near(price(api, 'ionity-go', cc, 'IONITY').czk, v);
    assert.equal(api.price({ op: 'IONITY', kw: 350, cc }, at).card, 'IONITY Go', `${cc}: s výchozími kartami platí Go`);
  }
  near(price(api, 'ionity-go', 'CZ', 'IONITY').czk, 19.95);
});

test('[R56][R52] odhad chybějící ceny nebere paušál místní sítě', async () => {
  const { api } = await loadApp();
  const ids = new Set(cards.cards.filter((c) => c.intl && !c.own && !c.plan).map((c) => c.id));
  near(api.price({ op: 'EnBW', kw: 300, cc: 'DE' }, at, ids).czk, 0.54 * cards.fx.EUR);
  assert.ok(by('x-enbw-l').plan && by('x-greenway-plus').plan);
  // tarif bez paušálu se k odhadu použije, když jiný ceník té sítě neznáme (R52)
  for (const c of cards.cards.filter((x) => x.plan)) assert.ok(c.fee > 0, `${c.id} je bez paušálu`);
  near(api.price({ op: 'Petrol', kw: 200, cc: 'HR' }, at, ids).czk, 0.66 * cards.fx.EUR);
});
