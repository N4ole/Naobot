/**
 * Stockage clé/valeur persisté en **fichiers JSON** : un store = un fichier
 * `database/data/<store>.json` (emplacement donné par database/dataDir — isolé
 * pendant les tests).
 *
 * Interface (inchangée pour les repositories) : `get`, `set`, `all`, `clear`.
 *
 *   - chaque store est chargé une fois en mémoire au premier accès ; `get`
 *     renvoie l'objet en cache ;
 *   - `set` réécrit le fichier de façon **atomique** (fichier temporaire puis
 *     renommage) : jamais de fichier tronqué en cas d'arrêt brutal ;
 *   - un seul objet par store dans le processus (`openStore`) : deux modules
 *     qui ouvrent le même store partagent le même cache (une restauration de
 *     `botConfigBackup` ne peut pas être écrasée par le cache périmé d'un
 *     repository) ;
 *   - un fichier illisible n'est **jamais** écrasé en silence : il est renommé
 *     `<store>.json.corrupt-<date>` et signalé, le store repart vide.
 *
 * Retour depuis l'ancien stockage SQLite : au premier accès, si une base
 * `naobot.db` est présente, son contenu est exporté en JSON
 * (database/legacySqliteExport).
 */
const fs = require('node:fs');
const { DATA_DIR, dataFile } = require('./dataDir');
const { exportLegacySqlite } = require('./legacySqliteExport');

/** Nom de store valide : identifiant simple (sert aussi de nom de fichier). */
const STORE_NAME_RE = /^[A-Za-z][A-Za-z0-9_-]*$/;

/** Erreurs transitoires de renommage sous Windows (antivirus, indexation). */
const RETRYABLE = new Set(['EPERM', 'EBUSY', 'EACCES']);

let legacyChecked = false;
function exportLegacyOnce() {
  if (legacyChecked) return;
  legacyChecked = true;
  exportLegacySqlite();
}

/**
 * Écriture atomique : fichier temporaire puis renommage. Sous Windows, un
 * renommage peut échouer brièvement (fichier ouvert par un autre processus) :
 * quelques nouvelles tentatives, puis écriture directe en dernier recours.
 * @param {string} file
 * @param {string} content
 */
function writeAtomic(file, content) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, content);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.renameSync(temp, file);
      return;
    } catch (error) {
      if (!RETRYABLE.has(error.code)) throw error;
    }
  }
  fs.writeFileSync(file, content);
  fs.rmSync(temp, { force: true });
}

class KeyValueStore {
  /** @param {string} name - Nom du store (ex. : 'warns' → warns.json). */
  constructor(name) {
    if (!STORE_NAME_RE.test(name)) throw new Error(`Nom de store invalide : "${name}"`);
    this.name = name;
    this.file = dataFile(`${name}.json`);
    this.data = null;
  }

  /** Charge le store en mémoire (une fois). */
  load() {
    if (this.data !== null) return;
    exportLegacyOnce();
    let raw;
    try {
      raw = fs.readFileSync(this.file, 'utf8');
    } catch {
      this.data = {}; // fichier absent : store vide
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('objet attendu');
      this.data = parsed;
    } catch (error) {
      const backup = `${this.file}.corrupt-${Date.now()}`;
      console.warn(`[database] ${this.name}.json illisible (${error.message}) : renommé en ${backup}, store vide.`);
      try {
        fs.renameSync(this.file, backup);
      } catch {
        // Renommage impossible : le fichier sera remplacé à la prochaine écriture.
      }
      this.data = {};
    }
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
   * Enregistre une valeur puis réécrit le fichier du store.
   * @param {string} key
   * @param {*} value - Sérialisable en JSON.
   */
  set(key, value) {
    this.load();
    if (JSON.stringify(value) === undefined) throw new Error(`Valeur non sérialisable pour ${this.name}/${key}`);
    this.data[key] = value;
    this.save();
  }

  /** @returns {Record<string, *>} copie (superficielle) de toutes les paires */
  all() {
    this.load();
    return { ...this.data };
  }

  /** Vide le store (toutes ses clés). */
  clear() {
    this.data = {};
    this.save();
  }

  /** Réécrit le fichier du store (atomique). */
  save() {
    writeAtomic(this.file, JSON.stringify(this.data, null, 2));
  }
}

/** Un seul objet par store dans le processus (cache partagé). */
const stores = new Map();

/**
 * Store nommé, partagé par tous les modules du processus.
 * @param {string} name - Nom du store (nom du fichier sans `.json`).
 * @returns {KeyValueStore}
 */
function openStore(name) {
  if (!stores.has(name)) stores.set(name, new KeyValueStore(name));
  return stores.get(name);
}

module.exports = { KeyValueStore, openStore, writeAtomic };
