// R58 (D46, uživatel 28. 12. 2026: „V nabijeci aplikaci nevidim innogy charge“)
// Stanice innogy v ČR (innogy Energo, skupina MVM) byly vedené jako E.ON a karta innogy Charge chyběla.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = (n) => JSON.parse(readFileSync(path.join(ROOT, 'app', 'data', n), 'utf8'));
const cards = data('cards.json');
const card = (id) => cards.cards.find((c) => c.id === id);
const op = (cc, ...texts) => JSON.parse(execFileSync('python3', ['-c',
  `import sys, json; sys.path.insert(0, 'build'); import build_db; print(json.dumps(build_db.canon_operator(*${JSON.stringify(texts)}, cc=${JSON.stringify(cc)})))`],
{ cwd: ROOT, encoding: 'utf8' }));

test('[R58] stanice innogy v ČR má provozovatele innogy, ne E.ON; v cizině zůstává pod E.ON', () => {
  assert.equal(op('CZ', 'innogy Energo, s.r.o.', 'HUB Dolní Morava'), 'innogy');
  assert.equal(op('CZ', 'Innogy'), 'innogy');
  assert.equal(op('CZ', 'E.ON Drive'), 'E.ON');
  assert.equal(op('DE', 'innogy SE'), 'E.ON');
});

test('[R58] v datech appky jsou české stanice innogy a žádná není vedená jako E.ON', () => {
  const s = data('stations.json'), i = (k) => s.cols.indexOf(k);
  const cz = s.rows.filter((r) => r[i('cc')] === 'CZ');
  assert.ok(cz.some((r) => r[i('op')] === 'innogy'), 'žádná stanice innogy');
  assert.equal(cz.filter((r) => r[i('op')] === 'E.ON' && /innogy/i.test(r[i('name')] || '')).length, 0);
});

test('[R58] karta innogy Charge a cena bez registrace podle ceníku od 1. 4. 2026', () => {
  const t = (id) => card(id).own.innogy.map((x) => [x.max, x.day, x.night, x.free_min, x.czk_min]);
  assert.deepEqual(t('innogy'), [[149, 12.9, 12.9, 90, 2], [9999, 12.9, 12.9, 30, 2]]);
  assert.deepEqual(t('innogy-adhoc'), [[149, 13.9, 13.9, 90, 2], [9999, 13.9, 13.9, 30, 2]]);
  assert.equal(card('innogy').name, 'innogy Charge (registrace)');
  assert.equal(card('innogy').fee, 0);
  for (const id of ['innogy', 'innogy-adhoc']) assert.ok(!cards.default.includes(id), `${id} se nemá vybrat samo`);
});
