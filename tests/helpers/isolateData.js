/**
 * Isolation des données pendant les tests.
 *
 * Chargé par `npm test` (`node --test --require ./tests/helpers/isolateData.js`).
 * Le lanceur de tests exécute chaque fichier dans son propre processus, et ce
 * module est rechargé dans chacun : chaque fichier de test reçoit donc un
 * dossier de données temporaire **qui lui est propre**.
 *
 * Deux garanties :
 *   - les tests ne lisent ni ne modifient jamais `database/data/` (les données
 *     réelles du bot, éventuellement en cours d'exécution) ;
 *   - deux fichiers de test ne se partagent plus un même fichier JSON, ce qui
 *     supprime les courses d'écriture (`EPERM` sur `rename` sous Windows).
 *
 * Toute valeur héritée de `NAOBOT_DATA_DIR` est volontairement écrasée : un
 * test ne doit jamais toucher un dossier de données configuré.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'naobot-test-'));
process.env.NAOBOT_DATA_DIR = dir;

process.on('exit', () => {
  try {
    // La base SQLite doit être fermée avant suppression (Windows refuse de
    // supprimer un fichier ouvert). Sans effet si elle n'a jamais été ouverte.
    const sqlitePath = require.resolve('../../database/sqlite');
    if (require.cache[sqlitePath]) require(sqlitePath).closeDatabase();
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Nettoyage au mieux : un dossier temporaire oublié est sans conséquence.
  }
});
