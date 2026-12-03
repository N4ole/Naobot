/**
 * Migration JSON → SQLite : au premier accès à la base, **tous** les anciens
 * fichiers sont importés, même ceux des stores que le bot n'a pas encore
 * utilisés (cas réel : bienvenue, réputation… restés en .json).
 * Fichier dédié : la migration globale n'a lieu qu'une fois par processus.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { dataFile } = require('../database/dataDir');

// Anciens fichiers présents AVANT tout accès à la base.
fs.mkdirSync(require('../database/dataDir').DATA_DIR, { recursive: true });
fs.writeFileSync(dataFile('sweep_used.json'), JSON.stringify({ a: 1 }));
fs.writeFileSync(dataFile('sweep_unused.json'), JSON.stringify({ b: 2 }));
fs.writeFileSync(dataFile('sweep_rare.json'), JSON.stringify({ c: { deep: [3] } }));

const { openStore } = require('../database/keyValueStore');
const { getDatabase } = require('../database/sqlite');

test('premier accès : tous les fichiers JSON présents sont importés', () => {
  assert.equal(openStore('sweep_used').get('a'), 1);

  for (const name of ['sweep_used', 'sweep_unused', 'sweep_rare']) {
    assert.ok(!fs.existsSync(dataFile(`${name}.json`)), `${name}.json renommé`);
    assert.ok(fs.existsSync(dataFile(`${name}.json.migrated`)), `${name}.json.migrated conservé`);
    const row = getDatabase().prepare('SELECT outcome FROM json_migrations WHERE store = ?').get(name);
    assert.equal(row?.outcome, 'imported', `${name} importé`);
  }
  assert.deepEqual(openStore('sweep_rare').get('c'), { deep: [3] });
});
