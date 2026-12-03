/**
 * Retour SQLite → JSON : au premier accès aux données, l'ancienne base
 * `naobot.db` est exportée en fichiers `<store>.json`, puis renommée.
 * Fichier dédié : l'export n'a lieu qu'une fois par processus.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { DATA_DIR, dataFile } = require('../database/dataDir');

// Ancienne base présente AVANT tout accès aux données.
fs.mkdirSync(DATA_DIR, { recursive: true });
const legacy = new DatabaseSync(dataFile('naobot.db'));
legacy.exec('CREATE TABLE kv (id INTEGER PRIMARY KEY, store TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, UNIQUE (store, key))');
const insert = legacy.prepare('INSERT INTO kv (store, key, value) VALUES (?, ?, ?)');
insert.run('warns', 'g1', JSON.stringify({ u1: [{ id: 'abc' }] }));
insert.run('owners', 'owners', JSON.stringify(['42']));
insert.run('warns', 'g2', JSON.stringify({}));
insert.run('warns', 'bad', '{invalide');
legacy.close();
// Un JSON déjà présent : la base fait foi, l'ancien fichier est conservé.
fs.writeFileSync(dataFile('owners.json'), JSON.stringify({ owners: ['ancien'] }));

const { openStore } = require('../database/keyValueStore');

test('premier accès : chaque store de la base devient un fichier JSON', () => {
  assert.deepEqual(openStore('warns').get('g1'), { u1: [{ id: 'abc' }] });
  assert.deepEqual(Object.keys(openStore('warns').all()), ['g1', 'g2']);
  assert.deepEqual(openStore('owners').get('owners'), ['42']);

  assert.ok(fs.existsSync(dataFile('warns.json')));
  assert.deepEqual(JSON.parse(fs.readFileSync(dataFile('owners.json.pre-export'), 'utf8')), { owners: ['ancien'] });
  assert.ok(!fs.existsSync(dataFile('naobot.db')), 'base renommée');
  assert.ok(fs.existsSync(dataFile('naobot.db.migrated')), 'base conservée');
});
