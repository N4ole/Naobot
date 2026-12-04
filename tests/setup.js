/**
 * Préparation commune des tests — chargée **avant tout `require`** par le
 * script `npm test` (`node --test --require ./tests/setup.js …`).
 *
 * Pourquoi ce fichier existe : les repositories construisent leur `JsonStore`
 * au chargement du module, en lisant `database/dataDir`. Si `NAOBOT_DATA_DIR`
 * n'est pas défini **avant** ce chargement, les tests lisent, écrivent et
 * suppriment dans la base réelle — c'est ainsi qu'un `npm test` effaçait les
 * données de production.
 *
 * Chaque fichier de test est exécuté dans son propre processus par
 * `node --test` : chacun obtient donc son propre dossier temporaire, ce qui
 * garantit aussi l'isolation des tests entre eux.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Dossier de données propre à ce processus de test.
const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'naobot-test-'));
process.env.NAOBOT_DATA_DIR = TEST_DATA_DIR;

// Garde-fou : si la résolution retombait malgré tout sur la vraie base, mieux
// vaut faire échouer la suite bruyamment que perdre des données en silence.
// Le require vient après l'affectation ci-dessus, jamais avant.
const { DATA_DIR, DEFAULT_DATA_DIR } = require('../database/dataDir');

if (path.resolve(DATA_DIR) === path.resolve(DEFAULT_DATA_DIR)) {
  throw new Error(
    "SÉCURITÉ : les tests pointent sur le vrai dossier de données " +
      `(${DEFAULT_DATA_DIR}). Exécution interrompue avant toute écriture.`,
  );
}

// Nettoyage en fin de processus, quelle qu'en soit la cause.
let cleaned = false;
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
}

process.on('exit', cleanup);
// `exit` ne suffit pas sur un signal : on nettoie puis on laisse le processus
// mourir normalement (code de sortie conventionnel 128 + numéro du signal).
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    cleanup();
    process.exit(signal === 'SIGINT' ? 130 : 143);
  });
}

module.exports = { TEST_DATA_DIR };
