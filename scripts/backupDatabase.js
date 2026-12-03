/**
 * Sauvegarde des données (`npm run backup`), **bot en marche ou non**.
 *
 *   npm run backup                       → <données>/backups/, 14 copies gardées
 *   npm run backup -- --keep 30          → garde les 30 plus récentes
 *   npm run backup -- --dir /chemin      → autre dossier
 *
 * Sous Docker : `docker compose exec -T naobot npm run backup` (voir README).
 */
const { parseArgs } = require('node:util');
const { createSnapshot, defaultDir, DEFAULT_KEEP } = require('../database/snapshot');

const { values } = parseArgs({
  options: {
    dir: { type: 'string', default: defaultDir() },
    keep: { type: 'string', default: String(DEFAULT_KEEP) },
  },
});

try {
  const { dir, files, removed } = createSnapshot({ dir: values.dir, keep: Number(values.keep) });
  console.log(`[sauvegarde] ${dir} (${files} fichier(s)).`);
  if (removed.length) console.log(`[sauvegarde] ${removed.length} ancienne(s) copie(s) supprimée(s).`);
} catch (error) {
  console.error('[sauvegarde] Échec :', error.message);
  process.exit(1);
}
