/**
 * Migration explicite JSON → SQLite (`npm run migrate`), **bot arrêté**.
 *
 * Le bot migre de lui-même chaque store à son premier accès
 * (database/keyValueStore) ; ce script fait la même opération d'un coup pour
 * tous les fichiers présents, puis **vérifie** chaque store importé contre le
 * fichier d'origine (conservé en `<nom>.json.migrated`) : contenu et ordre des
 * clés. Code de sortie 1 à la moindre différence.
 *
 * Idempotent : un store déjà migré n'est jamais réimporté.
 *
 * ⚠️ À lancer bot arrêté : un bot en cours d'exécution avec l'ancien code
 * (stockage JSON) recréerait ses fichiers, et ces écritures seraient ignorées
 * au redémarrage.
 */
const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR } = require('../database/dataDir');
const { openStore } = require('../database/keyValueStore');
const { getDatabase, closeDatabase } = require('../database/sqlite');

const pending = fs
  .readdirSync(DATA_DIR)
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.slice(0, -'.json'.length));

if (pending.length === 0) {
  console.log('[migration] Aucun fichier .json à importer : rien à faire.');
}

// Copie du contenu d'origine, pour la vérification après import.
const originals = new Map(
  pending.map((name) => [name, fs.readFileSync(path.join(DATA_DIR, `${name}.json`), 'utf8')]),
);

let failures = 0;
for (const name of pending) {
  const store = openStore(name);
  store.load(); // déclenche l'import (keyValueStore.migrateLegacyJson)

  const outcome = getDatabase().prepare('SELECT outcome, keys FROM json_migrations WHERE store = ?').get(name);
  let expected;
  try {
    expected = JSON.stringify(JSON.parse(originals.get(name)));
  } catch {
    console.warn(`  ⚠️ ${name} : fichier illisible, renommé ${name}.json.corrupt (non importé).`);
    failures += 1;
    continue;
  }

  const identical = JSON.stringify(store.all()) === expected;
  if (!identical) failures += 1;
  console.log(`  ${identical ? '✔' : '✖'} ${name} : ${outcome?.keys ?? 0} clé(s) ${identical ? 'identiques' : 'DIFFÉRENTES'}`);
}

const total = getDatabase().prepare('SELECT COUNT(DISTINCT store) AS stores, COUNT(*) AS keys FROM kv').get();
console.log(`[migration] Base : ${path.join(DATA_DIR, 'naobot.db')} — ${total.stores} store(s), ${total.keys} clé(s).`);
closeDatabase();

if (failures > 0) {
  console.error(`[migration] ${failures} store(s) en échec : les originaux sont conservés (.json.migrated / .json.corrupt).`);
  process.exit(1);
}
console.log('[migration] Terminée : toutes les données importées sont identiques aux originaux.');
