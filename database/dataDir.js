/**
 * Dossier des données persistées : **source unique** de son emplacement.
 *
 * Tous les repositories (et la sauvegarde de configuration) résolvent leurs
 * fichiers via `dataFile(nom)` au lieu de construire `database/data/...` eux-mêmes.
 *
 * Par défaut : `database/data/`. La variable d'environnement `NAOBOT_DATA_DIR`
 * permet de le déplacer ; elle sert surtout aux **tests**, qui pointent chacun
 * vers un dossier temporaire (`tests/helpers/isolateData.js`) pour ne jamais
 * lire ni modifier les données réelles du bot. Ce n'est pas une configuration
 * de serveur : elle n'a pas sa place dans le `.env`.
 */
const path = require('node:path');

const DEFAULT_DATA_DIR = path.join(__dirname, 'data');

// Garde-fou : sous le lanceur de tests de Node (`NODE_TEST_CONTEXT`), refuser
// les données réelles. Lancer `node --test` sans l'isolation écraserait
// `database/data/` — l'erreur l'empêche avant toute écriture.
if (process.env.NODE_TEST_CONTEXT && !process.env.NAOBOT_DATA_DIR) {
  throw new Error(
    'Tests lancés sans isolation des données : utilisez `npm test` '
      + '(node --test --require ./tests/helpers/isolateData.js).',
  );
}

const DATA_DIR = process.env.NAOBOT_DATA_DIR
  ? path.resolve(process.env.NAOBOT_DATA_DIR)
  : DEFAULT_DATA_DIR;

/**
 * Chemin absolu d'un fichier de données.
 * @param {string} fileName - ex. : 'warns.json'
 * @returns {string}
 */
function dataFile(fileName) {
  return path.join(DATA_DIR, fileName);
}

module.exports = { DATA_DIR, DEFAULT_DATA_DIR, dataFile };
