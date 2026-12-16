// R35 (chyba 16. 12. 2026): E.ON přesunul mapu stanic z /api/search a /api/stations/ na /api/map/search a
// /api/map/stations/. Stará adresa vracela 404 a z dat zmizelo přes 500 stanic, hlavně na Slovensku.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const BUILD = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'build');

test('[R35] mapa E.ON: stanice se berou z dnešní adresy a z odpovědi vznikne stanice s výkonem', () => {
  const out = execFileSync('python3', ['-c', `
import json, sys, tempfile
sys.path.insert(0, ${JSON.stringify(BUILD)})
import operators
operators.CACHE = tempfile.mkdtemp()
urls = []
pin = {"latitude": "48.614667", "longitude": "17.013473", "id": 1, "isUFC": False, "isAC": True, "isDC": True, "isPartner": False, "isEon": False}
detail = {"id": 1, "name": "Sekule", "address": "Sekule 1", "city": "Sekule", "latitude": "48.614667", "longitude": "17.013473", "isEon": False,
  "isRemoved": False, "operatorName": "GreenWay Slovakia", "country": "SK",
  "evses": [{"id": 2, "evseId": "SK*GWI*1", "connectors": [{"type": "CCS", "maxKw": 50, "currentType": "DC"}]}]}
def get(url, data=None, timeout=90):
    urls.append(url)
    if url == "https://www.eon-drive.cz/api/map/search": return json.dumps([pin])
    if url == "https://www.eon-drive.cz/api/map/stations/1": return json.dumps(detail)
    raise OSError("404 " + url)
operators._get = get
rows = operators.eon_map(lambda lat, lon: True, lambda *t: t[0], log=lambda m: None, pause=0)
print(json.dumps([[r["operator"], r["dc_kw"], r["cc"]] for r in rows]))
`], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out), [['GreenWay Slovakia', 50, 'SK']]);
});
