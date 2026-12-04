const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JsonStore } = require('../database/jsonStore');
const { DATA_DIR } = require('../database/dataDir');

let compteur = 0;

/**
 * Fichier jetable dans le dossier de données du test, déjà temporaire et
 * supprimé en fin de processus par `tests/setup.js`. Auparavant chaque appel
 * créait son propre `mkdtemp` qui n'était jamais nettoyé : trois dossiers
 * oubliés dans /tmp à chaque `npm test`.
 */
function tempFile() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  compteur += 1;
  return path.join(DATA_DIR, `store-${compteur}.json`);
}

test('JsonStore : get retourne le fallback si la clé est absente', () => {
  const store = new JsonStore(tempFile());
  assert.equal(store.get('inconnue'), undefined);
  assert.deepEqual(store.get('inconnue', {}), {});
});

test('JsonStore : set persiste sur disque', () => {
  const file = tempFile();
  const store = new JsonStore(file);
  store.set('guild1', { user1: [{ id: 'abc' }] });

  // Nouvelle instance : relecture depuis le disque.
  const reloaded = new JsonStore(file);
  assert.deepEqual(reloaded.get('guild1'), { user1: [{ id: 'abc' }] });
});

test('JsonStore : fichier corrompu → données réinitialisées sans exception', () => {
  const file = tempFile();
  fs.writeFileSync(file, '{invalide');
  const store = new JsonStore(file);
  assert.equal(store.get('clef'), undefined);
});
