/**
 * Export explicite de l'ancienne base SQLite vers les fichiers JSON
 * (`npm run migrate`), **bot arrêté**.
 *
 * Le bot le fait de lui-même au premier accès aux données
 * (database/keyValueStore → database/legacySqliteExport) ; ce script permet de
 * le faire à l'avance et d'en voir le bilan.
 */
const { exportLegacySqlite } = require('../database/legacySqliteExport');
const { DATA_DIR } = require('../database/dataDir');

try {
  const result = exportLegacySqlite();
  if (!result) console.log(`[migration] Aucune base SQLite dans ${DATA_DIR} : rien à exporter.`);
} catch (error) {
  console.error('[migration] Échec :', error.message);
  process.exit(1);
}
