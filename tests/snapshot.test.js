/**
 * Instantanés des données (database/snapshot, `npm run backup`) : copie des
 * fichiers JSON, rotation limitée à nos dossiers.
 * Données isolées : tests/helpers/isolateData.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { openStore } = require('../database/keyValueStore');
const { createSnapshot, defaultDir } = require('../database/snapshot');

test('instantané : contient une copie des fichiers JSON', () => {
  openStore('t_snap').set('guild1', { enabled: true });
  const { dir, files } = createSnapshot({ now: new Date('2026-12-03T10:00:00Z') });

  assert.ok(dir.startsWith(defaultDir()));
  assert.equal(path.basename(dir), 'naobot-2026-12-03T10-00-00Z');
  assert.ok(files >= 1);
  const copy = JSON.parse(fs.readFileSync(path.join(dir, 't_snap.json'), 'utf8'));
  assert.deepEqual(copy, { guild1: { enabled: true } });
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
    'naobot-2026-12-03T00-00-00Z',
    'naobot-2026-12-04T00-00-00Z',
  ]);
});

test('keep invalide refusé', () => {
  assert.throws(() => createSnapshot({ keep: 0 }));
});
