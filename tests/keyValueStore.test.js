/**
 * Stockage clé/valeur SQLite (remplaçant de JsonStore) : interface, écriture
 * par clé, import unique des anciens fichiers JSON.
 * Base isolée : tests/helpers/isolateData.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { KeyValueStore, openStore } = require('../database/keyValueStore');
const { getDatabase } = require('../database/sqlite');
const { dataFile } = require('../database/dataDir');

const row = (store, key) => getDatabase().prepare('SELECT value FROM kv WHERE store = ? AND key = ?').get(store, key);

test('get : fallback si la clé est absente', () => {
  const store = new KeyValueStore('t_fallback');
  assert.equal(store.get('inconnue'), undefined);
  assert.deepEqual(store.get('inconnue', {}), {});
});

test('set : persiste dans SQLite, relu par une nouvelle instance', () => {
  const store = new KeyValueStore('t_persist');
  store.set('guild1', { user1: [{ id: 'abc' }] });

  // Nouvelle instance = cache vide : relecture depuis la base.
  const reloaded = new KeyValueStore('t_persist');
  assert.deepEqual(reloaded.get('guild1'), { user1: [{ id: 'abc' }] });
  assert.deepEqual(JSON.parse(row('t_persist', 'guild1').value), { user1: [{ id: 'abc' }] });
});

test('set : seule la ligne de la clé modifiée est écrite', () => {
  const store = new KeyValueStore('t_rows');
  store.set('a', { n: 1 });
  store.set('b', { n: 2 });
  getDatabase().prepare("UPDATE kv SET value = '\"intact\"' WHERE store = 't_rows' AND key = 'a'").run();
  store.set('b', { n: 3 });
  assert.equal(JSON.parse(row('t_rows', 'a').value), 'intact', 'la clé a n’a pas été réécrite');
});

test('stores indépendants : même clé, valeurs séparées', () => {
  new KeyValueStore('t_one').set('k', 1);
  new KeyValueStore('t_two').set('k', 2);
  assert.equal(new KeyValueStore('t_one').get('k'), 1);
  assert.equal(new KeyValueStore('t_two').get('k'), 2);
});

test('all : copie, clear : vide le store', () => {
  const store = new KeyValueStore('t_all');
  store.set('x', 1);
  store.set('y', 2);
  const copy = store.all();
  copy.z = 3;
  assert.deepEqual(store.all(), { x: 1, y: 2 });
  store.clear();
  assert.deepEqual(store.all(), {});
  assert.deepEqual(new KeyValueStore('t_all').all(), {});
});

test('valeur illisible en base : ignorée sans exception', () => {
  getDatabase().prepare("INSERT INTO kv (store, key, value) VALUES ('t_bad', 'k', '{invalide')").run();
  const store = new KeyValueStore('t_bad');
  assert.equal(store.get('k'), undefined);
});

test('valeur non sérialisable refusée (rien d’écrit)', () => {
  const store = new KeyValueStore('t_undef');
  assert.throws(() => store.set('k', undefined));
  assert.equal(row('t_undef', 'k'), undefined);
});

test('nom de store invalide refusé', () => {
  assert.throws(() => new KeyValueStore('../evil'));
  assert.throws(() => new KeyValueStore(''));
});

test('openStore : une seule instance par store (cache partagé)', () => {
  assert.equal(openStore('t_shared'), openStore('t_shared'));
  openStore('t_shared').set('k', 'v');
  assert.equal(openStore('t_shared').get('k'), 'v');
});

test('migration : ancien fichier JSON importé une fois, puis conservé en .migrated', () => {
  const file = dataFile('t_legacy.json');
  fs.writeFileSync(file, JSON.stringify({ g1: { enabled: true }, g2: { list: [1, 2] } }));

  const store = new KeyValueStore('t_legacy');
  assert.deepEqual(store.get('g1'), { enabled: true });
  assert.deepEqual(store.get('g2'), { list: [1, 2] });
  assert.ok(!fs.existsSync(file), 'ancien fichier renommé');
  assert.ok(fs.existsSync(`${file}.migrated`), 'sauvegarde conservée');

  // Un fichier réapparu n'est jamais réimporté par-dessus les données.
  store.set('g1', { enabled: false });
  fs.writeFileSync(file, JSON.stringify({ g1: { enabled: true } }));
  assert.deepEqual(new KeyValueStore('t_legacy').get('g1'), { enabled: false });
});

test('migration : fichier JSON corrompu renommé .corrupt, store vide', () => {
  const file = dataFile('t_corrupt.json');
  fs.writeFileSync(file, '{invalide');
  const store = new KeyValueStore('t_corrupt');
  assert.deepEqual(store.all(), {});
  assert.ok(fs.existsSync(`${file}.corrupt`));
});

test('migration : aucun fichier = store neuf', () => {
  assert.deepEqual(new KeyValueStore('t_fresh').all(), {});
});

test('ordre des clés : celui d’insertion, conservé après mise à jour et migration', () => {
  const store = new KeyValueStore('t_order');
  for (const key of ['zeta', 'alpha', '1420056468232867842', 'mid']) store.set(key, key);
  store.set('alpha', 'modifié'); // une mise à jour ne déplace pas la clé
  assert.deepEqual(Object.keys(new KeyValueStore('t_order').all()), ['zeta', 'alpha', '1420056468232867842', 'mid']);

  fs.writeFileSync(dataFile('t_order_legacy.json'), JSON.stringify({ counter: 3, conversations: {} }));
  assert.deepEqual(Object.keys(new KeyValueStore('t_order_legacy').all()), ['counter', 'conversations']);
});
