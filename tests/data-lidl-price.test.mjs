// R6, D32: ceny Lidlu ověřené 16. 12. 2026 přímo u Lidlu (lidl.cz a platební stránka stojanů), včetně DPH:
// bez aplikace DC 11,00 a AC 8,50 Kč/kWh, s Lidl Plus DC 10,00 Kč/kWh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = (n) => JSON.parse(readFileSync(path.join(ROOT, 'app', 'data', n), 'utf8'));
const dayNight = (tiers) => tiers.map((t) => [t.day, t.night]);

test('[R6] ceny: Lidl bez aplikace stojí 11,00 a s Lidl Plus 10,00 Kč/kWh (DC)', () => {
  const own = (id) => data('cards.json').cards.find((c) => c.id === id).own.Lidl;
  assert.deepEqual(dayNight(own('lidl-noapp')), [[11, 11]]);
  assert.deepEqual(dayNight(own('lidl-plus')), [[10, 10]]);
  assert.deepEqual(dayNight(data('prices.json').networks.Lidl.tiers), [[11, 11]]);
});

test('[R6] ceny: skripty, které data staví, mají stejnou cenu Lidlu jako appka', () => {
  const out = execFileSync('python3', ['-c', `
import json, sys
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'build'))})
import build_db, export_app
card = {c["id"]: c for c in export_app.CARDS}
print(json.dumps({"dc": build_db.card_price("Lidl", 50, True)[:2], "ac": build_db.card_price("Lidl", None, False)[:2],
  "noapp": card["lidl-noapp"]["own"]["Lidl"][0]["day"], "net": export_app.PRICES["networks"]["Lidl"]["tiers"][0]["day"]}))
`], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out), { dc: [11, 11], ac: [8.5, 8.5], noapp: 11, net: 11 });
});
