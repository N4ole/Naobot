/**
 * Stockage clé/valeur en fichiers JSON : interface, persistance, fichier
 * corrompu, cache partagé. Données isolées : tests/helpers/isolateData.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { KeyValueStore, openStore } = require('../database/keyValueStore');
const { DATA_DIR, dataFile } = require('../database/dataDir');

const readFile = (name) => JSON.parse(fs.readFileSync(dataFile(`${name}.json`), 'utf8'));

test('get : fallback si la clé est absente', () => {
  const store = new KeyValueStore('t_fallback');
  assert.equal(store.get('inconnue'), undefined);
  assert.deepEqual(store.get('inconnue', {}), {});
});

test('set : persiste dans <store>.json, relu par une nouvelle instance', () => {
  const store = new KeyValueStore('t_persist');
  store.set('guild1', { user1: [{ id: 'abc' }] });

  const reloaded = new KeyValueStore('t_persist');
  assert.deepEqual(reloaded.get('guild1'), { user1: [{ id: 'abc' }] });
  assert.deepEqual(readFile('t_persist'), { guild1: { user1: [{ id: 'abc' }] } });
  assert.ok(!fs.existsSync(dataFile('t_persist.json.tmp')), 'pas de fichier temporaire résiduel');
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

test('valeur non sérialisable refusée (rien d’écrit)', () => {
  const store = new KeyValueStore('t_undef');
  assert.throws(() => store.set('k', undefined));
  assert.ok(!fs.existsSync(dataFile('t_undef.json')));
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

test('fichier existant : relu tel quel', () => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(dataFile('t_existing.json'), JSON.stringify({ g1: { enabled: true } }));
  assert.deepEqual(new KeyValueStore('t_existing').get('g1'), { enabled: true });
});

test('fichier corrompu : mis de côté (.corrupt-…), jamais écrasé, store vide', () => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(dataFile('t_corrupt.json'), '{invalide');
  const store = new KeyValueStore('t_corrupt');
  assert.deepEqual(store.all(), {});
  const kept = fs.readdirSync(DATA_DIR).filter((name) => name.startsWith('t_corrupt.json.corrupt-'));
  assert.equal(kept.length, 1);
  assert.equal(fs.readFileSync(dataFile(kept[0]), 'utf8'), '{invalide');
});

test('ordre des clés : celui d’insertion, conservé après mise à jour', () => {
  const store = new KeyValueStore('t_order');
  for (const key of ['zeta', 'alpha', 'mid']) store.set(key, key);
  store.set('alpha', 'modifié');
  assert.deepEqual(Object.keys(new KeyValueStore('t_order').all()), ['zeta', 'alpha', 'mid']);
});
