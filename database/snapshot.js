/**
 * Instantanés des données du bot (`npm run backup`) : copie datée de tous les
 * fichiers `*.json` du dossier des données dans un sous-dossier
 * `naobot-<date>/`, puis rotation (seuls les `keep` plus récents sont gardés).
 *
 * À ne pas confondre avec services/backup (sauvegardes de la structure d'un
 * **serveur Discord**) : ici, ce sont les fichiers de données du bot lui-même.
 *
 * Utilisable bot en marche : chaque fichier est remplacé atomiquement
 * (database/keyValueStore), une copie lit donc toujours un fichier complet.
 * Par défaut, les copies vont dans `<dossier des données>/backups/` — donc dans
 * le volume Docker : pensez à les recopier hors de la machine.
 */
const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR } = require('./dataDir');

const DEFAULT_KEEP = 14;
const PREFIX = 'naobot-';

/** Dossier par défaut des instantanés. */
function defaultDir() {
  return path.join(DATA_DIR, 'backups');
}

/** `2026-12-03T10-25-00Z` : triable, sans `:` (interdit sous Windows). */
function stamp(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/:/g, '-');
}

/**
 * Crée un instantané et applique la rotation.
 * @param {{ dir?: string, keep?: number, now?: Date }} [options]
 * @returns {{ dir: string, files: number, removed: string[] }}
 */
function createSnapshot({ dir = defaultDir(), keep = DEFAULT_KEEP, now = new Date() } = {}) {
  if (!Number.isInteger(keep) || keep < 1) throw new Error(`keep invalide : ${keep} (entier ≥ 1 attendu)`);

  const target = path.join(dir, `${PREFIX}${stamp(now)}`);
  if (fs.existsSync(target)) throw new Error(`Instantané déjà existant : ${target}`);
  fs.mkdirSync(target, { recursive: true });

  const sources = fs.existsSync(DATA_DIR)
    ? fs.readdirSync(DATA_DIR).filter((name) => name.endsWith('.json'))
    : [];
  for (const name of sources) fs.copyFileSync(path.join(DATA_DIR, name), path.join(target, name));

  // Rotation : seuls nos dossiers (préfixe) sont concernés ; le nom horodaté
  // rend l'ordre alphabétique chronologique.
  const snapshots = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(PREFIX))
    .map((entry) => entry.name)
    .sort();
  const removed = snapshots.slice(0, Math.max(0, snapshots.length - keep));
  for (const name of removed) fs.rmSync(path.join(dir, name), { recursive: true, force: true });

  return { dir: target, files: sources.length, removed };
}

module.exports = { DEFAULT_KEEP, defaultDir, createSnapshot };
