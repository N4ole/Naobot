/**
 * Instantanés de la base SQLite (`npm run backup`) : copie cohérente datée,
 * puis rotation (seules les `keep` plus récentes sont conservées).
 *
 * À ne pas confondre avec services/backup (sauvegardes de la structure d'un
 * **serveur Discord**) : ici, c'est le fichier de données du bot lui-même.
 *
 * Utilisable bot en marche (voir `backupTo`). Par défaut, les copies vont dans
 * `<dossier des données>/backups/` — donc dans le volume Docker : pensez à les
 * recopier hors de la machine (une sauvegarde sur le même disque ne protège
 * pas d'une panne de ce disque).
 */
const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR } = require('./dataDir');
const { backupTo } = require('./sqlite');

const DEFAULT_KEEP = 14;
const PREFIX = 'naobot-';
const SUFFIX = '.db';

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
 * @returns {{ file: string, removed: string[] }}
 */
function createSnapshot({ dir = defaultDir(), keep = DEFAULT_KEEP, now = new Date() } = {}) {
  if (!Number.isInteger(keep) || keep < 1) throw new Error(`keep invalide : ${keep} (entier ≥ 1 attendu)`);
  fs.mkdirSync(dir, { recursive: true });

  const file = path.join(dir, `${PREFIX}${stamp(now)}${SUFFIX}`);
  if (fs.existsSync(file)) throw new Error(`Instantané déjà existant : ${file}`);
  backupTo(file);

  // Rotation : seuls nos fichiers (préfixe/suffixe) sont concernés ; le nom
  // horodaté rend l'ordre alphabétique chronologique.
  const snapshots = fs
    .readdirSync(dir)
    .filter((name) => name.startsWith(PREFIX) && name.endsWith(SUFFIX))
    .sort();
  const removed = snapshots.slice(0, Math.max(0, snapshots.length - keep));
  for (const name of removed) fs.rmSync(path.join(dir, name));

  return { file, removed };
}

module.exports = { DEFAULT_KEEP, defaultDir, createSnapshot };
