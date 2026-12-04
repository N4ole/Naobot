/**
 * Dossier des données persistées — **source unique**.
 *
 * Aucun module ne doit reconstruire ce chemin à la main : un chemin en dur
 * vers `database/data` fait écrire (ou supprimer) dans la base réelle, même
 * quand on croit travailler ailleurs. C'est exactement ce qui faisait effacer
 * la base de production à chaque `npm test`.
 *
 * `NAOBOT_DATA_DIR` permet de rediriger l'ensemble du stockage :
 * - les tests pointent vers un dossier temporaire (`tests/setup.js`) ;
 * - un déploiement peut placer les données sur un volume dédié.
 *
 * La résolution a lieu **une seule fois**, au chargement du module : les
 * repositories construisent leur `JsonStore` à l'import, donc la variable doit
 * être définie avant tout `require` (ce que garantit `--require` du script de
 * test).
 */
const path = require('node:path');

/** Emplacement par défaut, à l'intérieur du dépôt. */
const DEFAULT_DATA_DIR = path.join(__dirname, 'data');

/** Dossier effectivement utilisé pour lire et écrire les données. */
const DATA_DIR = process.env.NAOBOT_DATA_DIR
  ? path.resolve(process.env.NAOBOT_DATA_DIR)
  : DEFAULT_DATA_DIR;

/**
 * Chemin complet d'un fichier de données.
 * @param {string} name nom du fichier (ex. : « warns.json »)
 * @returns {string}
 */
function dataFile(name) {
  return path.join(DATA_DIR, name);
}

module.exports = { DATA_DIR, DEFAULT_DATA_DIR, dataFile };
