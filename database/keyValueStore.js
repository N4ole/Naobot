/**
 * Stockage clé/valeur persisté dans SQLite — remplace l'ancien `JsonStore`
 * avec **la même interface** (`get`, `set`, `all`) : les repositories n'ont
 * pas changé de forme, ni les services qui les appellent.
 *
 * Ce qui change :
 *   - `set(key)` n'écrit **que la ligne de cette clé** (avant : réécriture
 *     complète et bloquante du fichier JSON à chaque modification) ;
 *   - écritures transactionnelles : plus de fichier tronqué ni de `.tmp` ;
 *   - un seul objet par store (`openStore`) : deux modules qui ouvrent le même
 *     store partagent le même cache (avant, `botConfigBackup` ouvrait sa propre
 *     copie : une restauration pouvait être écrasée par le cache périmé d'un
 *     repository).
 *
 * Ce qui ne change pas : chaque store est chargé une fois en mémoire au
 * premier accès, et `get` renvoie l'objet en cache (mêmes références qu'avant).
 *
 * Migration automatique : au premier accès à la base, **chaque** ancien fichier
 * `database/data/<store>.json` présent est importé dans une transaction, puis
 * renommé `<store>.json.migrated` (conservé
 * comme sauvegarde, jamais supprimé). Un fichier illisible est renommé
 * `<store>.json.corrupt` et signalé. L'import est enregistré dans
 * `json_migrations` : il n'a lieu qu'une fois.
 */
const fs = require('node:fs');
const { DATA_DIR, dataFile } = require('./dataDir');
const { getDatabase, transaction } = require('./sqlite');

/** Nom de store valide : identifiant simple (sert aussi de nom de fichier). */
const STORE_NAME_RE = /^[A-Za-z][A-Za-z0-9_-]*$/;

/**
 * Importe l'ancien fichier JSON d'un store, une seule fois.
 * @param {string} name
 */
function migrateLegacyJson(name) {
  const db = getDatabase();
  if (db.prepare('SELECT 1 FROM json_migrations WHERE store = ?').get(name)) return;

  const file = dataFile(`${name}.json`);
  const record = (keys, outcome) =>
    db
      .prepare('INSERT OR REPLACE INTO json_migrations (store, migrated_at, keys, outcome) VALUES (?, ?, ?, ?)')
      .run(name, new Date().toISOString(), keys, outcome);

  if (!fs.existsSync(file)) {
    record(0, 'absent');
    return;
  }

  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error('objet attendu');
  } catch (error) {
    console.warn(`[database] ${name}.json illisible (${error.message}) : renommé en ${name}.json.corrupt, store vide.`);
    record(0, 'corrupt');
    fs.renameSync(file, `${file}.corrupt`);
    return;
  }

  const entries = Object.entries(data);
  transaction(() => {
    const insert = db.prepare(
      'INSERT INTO kv (store, key, value) VALUES (?, ?, ?) ON CONFLICT (store, key) DO UPDATE SET value = excluded.value',
    );
    for (const [key, value] of entries) insert.run(name, key, JSON.stringify(value));
    record(entries.length, 'imported');
  });
  fs.renameSync(file, `${file}.migrated`);
  console.log(`[database] ${name}.json importé dans SQLite (${entries.length} entrée(s)).`);
}

/**
 * Importe d'un coup **tous** les anciens fichiers JSON présents, au premier
 * accès à la base dans le processus. Sans cela, un store rarement utilisé
 * (bienvenue, réputation…) resterait en `.json` jusqu'à son premier usage —
 * migration partielle, déroutante à l'inspection du dossier.
 */
let legacySwept = false;
function migrateAllLegacyJson() {
  if (legacySwept) return;
  legacySwept = true;
  let files = [];
  try {
    files = fs.readdirSync(DATA_DIR).filter((file) => file.endsWith('.json'));
  } catch {
    return; // dossier absent : rien à importer
  }
  for (const file of files) {
    const name = file.slice(0, -'.json'.length);
    if (STORE_NAME_RE.test(name)) migrateLegacyJson(name);
  }
}

class KeyValueStore {
  /** @param {string} name - Nom du store (ex. : 'warns'). */
  constructor(name) {
    if (!STORE_NAME_RE.test(name)) throw new Error(`Nom de store invalide : "${name}"`);
    this.name = name;
    this.data = null;
  }

  /** Charge le store en mémoire (et importe l'ancien JSON au premier accès). */
  load() {
    if (this.data !== null) return;
    migrateAllLegacyJson();
    migrateLegacyJson(this.name);
    // Ordre d'insertion, comme les clés de l'ancien fichier JSON.
    const rows = getDatabase().prepare('SELECT key, value FROM kv WHERE store = ? ORDER BY id').all(this.name);
    const data = {};
    for (const { key, value } of rows) {
      try {
        data[key] = JSON.parse(value);
      } catch {
        console.warn(`[database] Valeur illisible ignorée : ${this.name}/${key}`);
      }
    }
    this.data = data;
  }

  /**
   * @param {string} key
   * @param {*} [fallback]
   */
  get(key, fallback = undefined) {
    this.load();
    return key in this.data ? this.data[key] : fallback;
  }

  /**
   * Enregistre une valeur : seule la ligne de cette clé est écrite.
   * @param {string} key
   * @param {*} value - Sérialisable en JSON.
   */
  set(key, value) {
    this.load();
    const serialized = JSON.stringify(value);
    if (serialized === undefined) throw new Error(`Valeur non sérialisable pour ${this.name}/${key}`);
    getDatabase()
      .prepare(
        'INSERT INTO kv (store, key, value) VALUES (?, ?, ?) ON CONFLICT (store, key) DO UPDATE SET value = excluded.value',
      )
      .run(this.name, String(key), serialized);
    this.data[key] = value;
  }

  /** @returns {Record<string, *>} copie (superficielle) de toutes les paires */
  all() {
    this.load();
    return { ...this.data };
  }

  /** Vide le store (toutes ses clés). */
  clear() {
    getDatabase().prepare('DELETE FROM kv WHERE store = ?').run(this.name);
    this.data = {};
  }
}

/** Un seul objet par store dans le processus (cache partagé). */
const stores = new Map();

/**
 * Store nommé, partagé par tous les modules du processus.
 * @param {string} name - Nom du store (ancien fichier sans `.json`).
 * @returns {KeyValueStore}
 */
function openStore(name) {
  if (!stores.has(name)) stores.set(name, new KeyValueStore(name));
  return stores.get(name);
}

module.exports = { KeyValueStore, openStore };
