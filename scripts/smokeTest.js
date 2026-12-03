#!/usr/bin/env node
/**
 * Smoke test de chargement (`npm run smoke`, exécuté en CI) — sans connexion
 * à Discord ni jeton :
 *   1. charge toutes les commandes et tous les événements via les loaders,
 *      sur un client non connecté ;
 *   2. construit toutes les définitions slash (`buildSlashDefinitions`),
 *      exactement comme à l'enregistrement auprès de Discord ;
 *   3. charge (require) tous les modules du back-end : une erreur de syntaxe
 *      ou un import cassé dans un fichier rarement exécuté est détecté ici.
 *
 * Les données sont redirigées vers un dossier temporaire : le script ne lit ni
 * n'écrit jamais `database/data/`.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naobot-smoke-'));
process.env.NAOBOT_DATA_DIR = dataDir;

const ROOT = path.join(__dirname, '..');
/** Modules Node (CommonJS) — web/frontend est du code navigateur, exclu. */
const MODULE_DIRS = ['config', 'database', 'services', 'middlewares', 'utils', 'events', 'commands', 'web/api', 'web/backend', 'web/websocket'];

function listJs(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listJs(full);
    return entry.name.endsWith('.js') ? [full] : [];
  });
}

const failures = [];
function step(label, fn) {
  try {
    const detail = fn();
    console.log(`✔ ${label}${detail ? ` — ${detail}` : ''}`);
  } catch (error) {
    failures.push(label);
    console.error(`✖ ${label}\n  ${error.stack ?? error}`);
  }
}

let client;
step('Client Discord (non connecté)', () => {
  const { Client, GatewayIntentBits } = require('discord.js');
  client = new Client({ intents: [GatewayIntentBits.Guilds] });
});

step('Chargement des commandes', () => {
  require('../utils/helpers/commandLoader').loadCommands(client);
  if (!client.commands.size) throw new Error('aucune commande chargée');
  return `${client.commands.size} commande(s)`;
});

step('Chargement des événements', () => {
  require('../utils/helpers/eventLoader').loadEvents(client);
});

step('Définitions slash', () => {
  const { buildSlashDefinitions } = require('../utils/helpers/slashBuilder');
  const definitions = buildSlashDefinitions(client.commands.values()).map((def) => (def.toJSON ? def.toJSON() : def));
  if (definitions.length > 100) throw new Error(`${definitions.length} commandes de premier niveau (> 100)`);
  return `${definitions.length} commande(s) de premier niveau`;
});

const modules = MODULE_DIRS.flatMap((dir) => listJs(path.join(ROOT, dir)));
const broken = [];
step('Chargement de tous les modules', () => {
  for (const file of modules) {
    try {
      require(file);
    } catch (error) {
      broken.push(`${path.relative(ROOT, file)} : ${error.message}`);
    }
  }
  if (broken.length) throw new Error(`modules en erreur :\n  ${broken.join('\n  ')}`);
  return `${modules.length} module(s)`;
});

fs.rmSync(dataDir, { recursive: true, force: true });
client?.destroy();

if (failures.length) {
  console.error(`\n✖ Smoke test : ${failures.length} étape(s) en échec.`);
  process.exit(1);
}
console.log('\n✔ Smoke test réussi.');
process.exit(0);
