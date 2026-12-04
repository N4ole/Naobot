/**
 * Écritures regroupées et asynchrones de JsonStore.
 *
 * Avant : chaque `set()` réécrivait tout le fichier en synchrone. Sur le
 * chemin de l'XP par message, un `levels.json` de 20 Mo bloquait la boucle
 * d'événements 88 ms par message — et plus aucune interaction Discord ne
 * pouvait être accusée dans les 3 s imparties.
 *
 * Ces tests verrouillent les trois garanties qui rendent ce regroupement sûr :
 * lecture cohérente, regroupement effectif, et aucune perte à l'arrêt propre.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { JsonStore, flushAllSync, FLUSH_DELAY_MS } = require('../database/jsonStore');
const { DATA_DIR } = require('../database/dataDir');

let compteur = 0;
/** Fichier jetable dans le dossier de données du test. */
function fichier() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  compteur += 1;
  return path.join(DATA_DIR, `async-${compteur}.json`);
}

// Pas d'`unref()` ici, contrairement aux minuteurs de fond de l'application :
// ce minuteur doit justement retenir la boucle le temps de l'attente.
const attendre = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

test('set n’écrit plus sur le disque de façon synchrone', () => {
  const f = fichier();
  const store = new JsonStore(f);
  store.set('a', 1);
  // Le point de toute la correction : la boucle d'événements n'est pas
  // bloquée par une écriture, donc rien n'est encore sur le disque.
  assert.equal(fs.existsSync(f), false, 'aucune écriture synchrone attendue');
  assert.equal(store.dirty, true);
});

test('les écritures sont enregistrées après la fenêtre de regroupement', async () => {
  const f = fichier();
  const store = new JsonStore(f);
  store.set('a', { valeur: 1 });

  await attendre(FLUSH_DELAY_MS + 80);

  assert.equal(fs.existsSync(f), true, 'le fichier doit exister après la fenêtre');
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { a: { valeur: 1 } });
  assert.equal(store.dirty, false);
});

test('une rafale d’écritures ne produit qu’un seul enregistrement', async () => {
  const f = fichier();
  const store = new JsonStore(f);

  // Chaque enregistrement réel sérialise une fois : on compte les
  // sérialisations plutôt que de chronométrer (déterministe).
  let serialisations = 0;
  const original = store.serialize.bind(store);
  store.serialize = () => { serialisations += 1; return original(); };

  for (let i = 0; i < 500; i += 1) store.set(`cle-${i}`, i);
  await attendre(FLUSH_DELAY_MS + 80);

  assert.equal(serialisations, 1, `500 écritures devraient produire 1 enregistrement, pas ${serialisations}`);
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(f, 'utf8'))).length, 500);
});

test('lecture cohérente : une seconde instance voit les écritures en attente', () => {
  const f = fichier();
  const premier = new JsonStore(f);
  premier.set('partage', 'valeur-fraiche');
  // Rien n'est encore sur le disque…
  assert.equal(fs.existsSync(f), false);

  // …mais une autre instance (cas de services/backup/botConfigBackup) ne doit
  // pas lire une version périmée : le chargement vide d'abord l'instance
  // qui détient les écritures en attente.
  const second = new JsonStore(f);
  assert.equal(second.get('partage'), 'valeur-fraiche');
  assert.equal(premier.dirty, false, 'les écritures en attente ont été enregistrées');
});

test('flushAllSync : aucune perte à l’arrêt du processus', () => {
  const f = fichier();
  const store = new JsonStore(f);
  store.set('arret', 'propre');
  assert.equal(fs.existsSync(f), false);

  flushAllSync();

  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { arret: 'propre' });
  assert.equal(store.dirty, false);
});

test('aucun fichier temporaire ne subsiste après un enregistrement', async () => {
  const f = fichier();
  const store = new JsonStore(f);
  for (let i = 0; i < 20; i += 1) store.set(`k${i}`, i);
  await attendre(FLUSH_DELAY_MS + 80);

  const restes = fs.readdirSync(DATA_DIR).filter((n) => n.includes('.tmp'));
  assert.deepEqual(restes, [], 'les fichiers temporaires doivent être renommés');
});

test('un enregistrement impossible ne lève pas et conserve les données', async () => {
  // Chemin invalide : le dossier parent est un fichier existant.
  const bloquant = fichier();
  fs.writeFileSync(bloquant, '{}');
  const store = new JsonStore(path.join(bloquant, 'impossible.json'));
  store.set('a', 1);

  await store.flush(); // ne doit pas lever

  assert.equal(store.get('a'), 1, 'les données restent disponibles en mémoire');
  assert.equal(store.dirty, true, 'et seront réécrites au prochain enregistrement');
});

test('l’écriture reste atomique : le fichier final est toujours du JSON valide', async () => {
  const f = fichier();
  const store = new JsonStore(f);
  store.set('gros', 'x'.repeat(200000));
  await attendre(FLUSH_DELAY_MS + 120);
  // Pas de fichier tronqué : on écrit dans un temporaire, puis on renomme.
  assert.doesNotThrow(() => JSON.parse(fs.readFileSync(f, 'utf8')));
});

test('save() reste disponible et planifie un enregistrement', async () => {
  const f = fichier();
  const store = new JsonStore(f);
  store.load();
  store.data.direct = true;
  store.save();
  await attendre(FLUSH_DELAY_MS + 80);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { direct: true });
});
