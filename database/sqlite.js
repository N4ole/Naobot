/**
 * Connexion SQLite du bot : **une** base, `database/data/naobot.db`
 * (emplacement donné par database/dataDir — isolé pendant les tests).
 *
 * Module natif `node:sqlite` (Node ≥ 22.13) : aucune dépendance, API
 * **synchrone** — les repositories gardent donc leur interface synchrone, sans
 * migration async des services.
 *
 * Réglages :
 *   - `journal_mode = WAL` : lectures concurrentes d'une écriture, et un
 *     script hors ligne (`npm run audit`) peut ouvrir la base pendant que le
 *     bot tourne ;
 *   - `synchronous = NORMAL` : sûr en WAL (pas de corruption en cas d'arrêt
 *     brutal ; au pire les toutes dernières écritures sont perdues) ;
 *   - `busy_timeout` : attend un verrou plutôt que d'échouer.
 *
 * Schéma (étape 1 de la migration JSON → SQL) : une table clé/valeur qui
 * reproduit exactement le modèle précédent (un « store » = un ancien fichier
 * JSON, une clé = une entrée de premier niveau, une valeur = du JSON). Les
 * tables normalisées viendront ensuite, store par store.
 */
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { DATA_DIR, dataFile } = require('./dataDir');

const DB_FILE = 'naobot.db';

// `id` conserve l'ordre d'insertion des clés (comme un objet JSON) : une mise
// à jour (UPSERT) garde la ligne, donc sa place ; une nouvelle clé va à la fin.
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS kv (
    id    INTEGER PRIMARY KEY,
    store TEXT NOT NULL,
    key   TEXT NOT NULL,
    value TEXT NOT NULL,
    UNIQUE (store, key)
  );

  -- Stores déjà importés depuis leur ancien fichier JSON (une seule fois).
  CREATE TABLE IF NOT EXISTS json_migrations (
    store       TEXT PRIMARY KEY,
    migrated_at TEXT NOT NULL,
    keys        INTEGER NOT NULL,
    outcome     TEXT NOT NULL
  );
`;

let database = null;

/** Connexion partagée (ouverte au premier usage). */
function getDatabase() {
  if (database) return database;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  database = new DatabaseSync(dataFile(DB_FILE));
  database.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
  `);
  database.exec(SCHEMA);
  return database;
}

/**
 * Exécute `fn` dans une transaction (tout ou rien).
 * @template T
 * @param {() => T} fn
 * @returns {T}
 */
function transaction(fn) {
  const db = getDatabase();
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/**
 * Copie cohérente de la base dans `file` (qui ne doit pas exister), **bot en
 * marche** : `VACUUM INTO` lit un instantané transactionnel, journal WAL
 * compris. Ne jamais copier `naobot.db` à la main pendant que le bot tourne :
 * les écritures récentes vivent encore dans `naobot.db-wal`.
 * @param {string} file - Chemin absolu de la copie.
 */
function backupTo(file) {
  getDatabase().prepare('VACUUM INTO ?').run(file);
}

/** Ferme la connexion (point de contrôle WAL écrit dans la base). */
function closeDatabase() {
  if (!database) return;
  try {
    database.close();
  } finally {
    database = null;
  }
}

// Arrêt propre : le contenu du journal WAL est reporté dans la base.
process.once('exit', closeDatabase);

module.exports = { DB_FILE, getDatabase, transaction, backupTo, closeDatabase };
