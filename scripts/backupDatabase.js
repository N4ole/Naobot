/**
 * Sauvegarde de la base (`npm run backup`), **bot en marche ou non**.
 *
 *   npm run backup                       → <données>/backups/, 14 copies gardées
 *   npm run backup -- --keep 30          → garde les 30 plus récentes
 *   npm run backup -- --dir /chemin      → autre dossier
 *
 * Sous Docker : `docker compose exec -T naobot npm run backup` (voir README,
 * planification quotidienne par cron sur l'hôte).
 */
const { parseArgs } = require('node:util');
const fs = require('node:fs');
const { createSnapshot, defaultDir, DEFAULT_KEEP } = require('../database/snapshot');

const { values } = parseArgs({
  options: {
    dir: { type: 'string', default: defaultDir() },
    keep: { type: 'string', default: String(DEFAULT_KEEP) },
  },
});

try {
  const { file, removed } = createSnapshot({ dir: values.dir, keep: Number(values.keep) });
  const sizeKb = Math.ceil(fs.statSync(file).size / 1024);
  console.log(`[sauvegarde] ${file} (${sizeKb} Ko).`);
  if (removed.length) console.log(`[sauvegarde] ${removed.length} ancienne(s) copie(s) supprimée(s).`);
} catch (error) {
  console.error('[sauvegarde] Échec :', error.message);
  process.exit(1);
}
