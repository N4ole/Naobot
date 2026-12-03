/**
 * Instantanés de la base (database/snapshot, `npm run backup`) : copie
 * cohérente et lisible, rotation limitée à nos fichiers.
 * Base isolée : tests/helpers/isolateData.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const { openStore } = require('../database/keyValueStore');
const { createSnapshot, defaultDir } = require('../database/snapshot');

test('instantané : contient les données, y compris les écritures récentes (WAL)', () => {
  openStore('t_snap').set('guild1', { enabled: true });
  const { file } = createSnapshot({ now: new Date('2026-12-03T10:00:00Z') });

  assert.ok(file.startsWith(defaultDir()));
  assert.match(path.basename(file), /^naobot-2026-12-03T10-00-00Z\.db$/);
  const copy = new DatabaseSync(file, { readOnly: true });
  const row = copy.prepare("SELECT value FROM kv WHERE store = 't_snap' AND key = 'guild1'").get();
  copy.close();
  assert.deepEqual(JSON.parse(row.value), { enabled: true });
});

test('rotation : garde les plus récents, ne touche pas aux autres fichiers', () => {
  const dir = path.join(defaultDir(), 'rotation');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a-garder.txt'), 'x');

  let last;
  for (let day = 1; day <= 4; day += 1) {
    last = createSnapshot({ dir, keep: 2, now: new Date(`2026-12-0${day}T00:00:00Z`) });
  }
  assert.equal(last.removed.length, 1);
  assert.deepEqual(fs.readdirSync(dir).sort(), [
    'a-garder.txt',
    'naobot-2026-12-03T00-00-00Z.db',
    'naobot-2026-12-04T00-00-00Z.db',
  ]);
});

test('keep invalide refusé', () => {
  assert.throws(() => createSnapshot({ keep: 0 }));
});
