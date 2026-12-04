/**
 * Isolation du dossier de données pendant les tests.
 *
 * Ce garde-fou existe parce que la suite supprimait la base de production :
 * chaque test reconstruisait `database/data` à la main et y faisait un
 * `rmSync`. Si l'isolation disparaît, ces assertions échouent **avant** qu'un
 * test n'écrive où que ce soit.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DATA_DIR, DEFAULT_DATA_DIR, dataFile } = require('../database/dataDir');

test('les tests n’écrivent jamais dans le vrai dossier de données', () => {
  assert.notEqual(path.resolve(DATA_DIR), path.resolve(DEFAULT_DATA_DIR));
  // Le dossier de test vit dans le temporaire du système, pas dans le dépôt.
  assert.ok(DATA_DIR.startsWith(path.resolve(os.tmpdir())), DATA_DIR);
  assert.ok(path.basename(DATA_DIR).startsWith('naobot-test-'), DATA_DIR);
});

test('NAOBOT_DATA_DIR est bien la variable qui pilote le stockage', () => {
  assert.equal(path.resolve(process.env.NAOBOT_DATA_DIR), path.resolve(DATA_DIR));
});

test('dataFile : chemin construit dans le dossier courant de données', () => {
  assert.equal(dataFile('exemple.json'), path.join(DATA_DIR, 'exemple.json'));
});

test('un repository écrit dans le dossier de test, pas dans le dépôt', () => {
  const prefixRepository = require('../database/prefixRepository');
  const { flushAllSync } = require('../database/jsonStore');
  prefixRepository.setPrefix('guild-isolation', '§');
  // Les écritures sont regroupées et asynchrones : on force l'enregistrement
  // plutôt que de supposer un accès disque immédiat.
  flushAllSync();

  assert.ok(fs.existsSync(dataFile('prefixes.json')), 'le fichier doit naître dans le dossier de test');
  assert.ok(
    !fs.existsSync(path.join(DEFAULT_DATA_DIR, 'prefixes.json')),
    'et jamais dans database/data',
  );
  fs.rmSync(dataFile('prefixes.json'), { force: true });
});

test('aucun fichier de test ne reconstruit le chemin des données à la main', () => {
  // Interdit ce qui a causé la perte de données : path.join(__dirname, '..',
  // 'database', 'data', …) dans un test.
  const dir = path.join(__dirname);
  const fautifs = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.test.js'))) {
    const source = fs.readFileSync(path.join(dir, file), 'utf8');
    if (/'\.\.',\s*'database',\s*'data'/.test(source)) fautifs.push(file);
  }
  assert.deepEqual(fautifs, [], 'ces tests doivent passer par database/dataDir');
});
