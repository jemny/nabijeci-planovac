// R7 (D43, uživatel 17. 12. 2026, snímek z telefonu): ručně uložených 23,8 nešlo vrátit na naměřenou spotřebu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, search } from './harness.mjs';

const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const btn = (d) => [...d.querySelectorAll('#cons-hint button')].find((b) => /Použít naměřenou/.test(b.textContent));
const saved = (w) => JSON.parse(w.localStorage.getItem('np.prefs.v1'));

test('[R7] ruční spotřeba: tlačítko Použít naměřenou vrátí hodnotu z auta, uloží to a přepočítá cestu', async () => {
  const { w, d, api } = await search({ 'round-trip': false, cons: 23.8, consCustom: true });
  const real = api.data().CAL.cons_recent.kwh_100km;
  assert.equal(d.getElementById('cons').value, '23.8');
  assert.equal(api.lastRun().o.cons, 23.8);
  btn(d).click();
  assert.equal(d.getElementById('cons').value, String(real));
  assert.ok(!saved(w).consCustom, 'po novém otevření zůstane naměřená');
  assert.equal(api.lastRun().o.cons, real);
  assert.equal(btn(d), undefined, 'tlačítko zmizí');
  assert.doesNotMatch(text(d.getElementById('cons-hint')), /tvou hodnotou/);
});

test('[R7] bez ruční hodnoty tlačítko není a platí naměřená; po ručním zadání se objeví', async () => {
  const { w } = await loadApp(), d = w.document;
  assert.equal(btn(d), undefined);
  const c = d.getElementById('cons'); c.value = '25'; c.dispatchEvent(new w.Event('change'));
  assert.ok(btn(d));
  assert.equal(saved(w).cons, 25);
});
