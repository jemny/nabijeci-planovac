// R14 (D44, uživatel 17. 12. 2026: „přepiš tu elektřinu doma na 6,74 a aktualizuj ceny paliv“)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './harness.mjs';

const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const vals = (d) => [...d.querySelectorAll('#cmp-box .grid2 input')].map((i) => i.value);   // nafta, benzín, doma
const cars = [{ name: 'Moje', fuel: 'diesel', l: 7 }];

test('[R14] elektřina doma 6,74, nafta 40,08, benzín 37,80 a u paliv je datum', async () => {
  const { w } = await loadApp(), d = w.document;
  assert.deepEqual(vals(d), ['40,08', '37,8', '6,74']);
  assert.match(text(d.getElementById('cmp-box').parentElement), /CCS 15\. 12\. 2026/);
});

test('[R14] stará výchozí čísla uložená v telefonu se nahradí novými, auta zůstanou', async () => {
  const { w } = await loadApp({ prefs: { cmpV: 2, cmp: { home: 6.61, loss: 0.1, diesel: 47.99, petrol: 42.35, cars } } });
  assert.deepEqual(vals(w.document), ['40,08', '37,8', '6,74']);
  assert.equal(w.document.querySelector('#cmp-box .cmp-car input').value, 'Moje');
});

test('[R14] cena, kterou uživatel zadal sám, zůstane', async () => {
  const { w } = await loadApp({ prefs: { cmpV: 2, cmp: { home: 5.9, loss: 0.1, diesel: 47.99, petrol: 39.5, cars } } });
  assert.deepEqual(vals(w.document), ['40,08', '39,5', '5,9']);
});
