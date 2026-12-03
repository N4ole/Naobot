/**
 * Retour de SQLite vers les fichiers JSON : export **unique** de l'ancienne
 * base `database/data/naobot.db` (table `kv` : store, key, value JSON).
 *
 * Appelé au premier accès aux données (database/keyValueStore) et par
 * `npm run migrate`. Sans base présente, ne fait rien.
 *
 *   - chaque store devient `<store>.json` (clés dans l'ordre d'insertion) ;
 *   - la base fait foi : un `<store>.json` déjà présent est conservé sous
 *     `<store>.json.pre-export` avant d'être remplacé ;
 *   - la base est ensuite renommée `naobot.db.migrated` (jamais supprimée),
 *     ce qui empêche un second export.
 *
 * `node:sqlite` n'est chargé que si une base existe : le bot n'en dépend plus.
 */
const fs = require('node:fs');
const { dataFile } = require('./dataDir');

const DB_FILE = 'naobot.db';

/**
 * @returns {{ stores: number, keys: number } | null} bilan, ou null sans base
 */
function exportLegacySqlite() {
  const dbPath = dataFile(DB_FILE);
  if (!fs.existsSync(dbPath)) return null;

  // Chargement tardif : évite l'avertissement « experimental » quand inutile.
  const { DatabaseSync } = require('node:sqlite');
  // Écriture atomique partagée avec les stores (require tardif : cycle).
  const { writeAtomic } = require('./keyValueStore');

  const db = new DatabaseSync(dbPath);
  const byStore = new Map();
  let keys = 0;
  try {
    const rows = db.prepare('SELECT store, key, value FROM kv ORDER BY id').all();
    for (const { store, key, value } of rows) {
      if (!byStore.has(store)) byStore.set(store, {});
      try {
        byStore.get(store)[key] = JSON.parse(value);
        keys += 1;
      } catch {
        console.warn(`[database] Valeur illisible ignorée à l'export : ${store}/${key}`);
      }
    }
  } finally {
    db.close(); // reporte le journal WAL dans la base
  }

  for (const [store, data] of byStore) {
    const file = dataFile(`${store}.json`);
    if (fs.existsSync(file)) fs.renameSync(file, `${file}.pre-export`);
    writeAtomic(file, JSON.stringify(data, null, 2));
  }

  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${dbPath}${suffix}`;
    if (fs.existsSync(file)) fs.renameSync(file, `${dataFile(`${DB_FILE}.migrated`)}${suffix}`);
  }
  console.log(`[database] Base SQLite exportée en JSON : ${byStore.size} store(s), ${keys} clé(s). Ancienne base : ${DB_FILE}.migrated`);
  return { stores: byStore.size, keys };
}

module.exports = { DB_FILE, exportLegacySqlite };
