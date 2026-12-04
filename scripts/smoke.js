#!/usr/bin/env node
/**
 * Smoke test de chargement — vérification demandée avant chaque commit
 * (voir CLAUDE.md) et exécutée en CI.
 *
 * Ce que l'audit de parité ne couvre pas : il analyse les **commandes**, mais
 * jamais les **écouteurs d'événements**. Un fichier d'événement mal formé
 * (`name`/`execute` manquant) ou un module qui lève à l'import ne se verrait
 * qu'au démarrage réel du bot, token en main.
 *
 * Ici on monte un client Discord sans jamais se connecter : on charge les
 * commandes et les événements par les loaders de production, puis on construit
 * la définition slash de chaque commande.
 *
 * Sortie 0 si tout charge, 1 sinon.
 */
const { Client, GatewayIntentBits } = require('discord.js');
const { loadCommands } = require('../utils/helpers/commandLoader');
const { loadEvents } = require('../utils/helpers/eventLoader');
const { buildSlashCommand } = require('../utils/helpers/slashBuilder');

/** Nombre minimal attendu : un loader muet ne doit pas passer pour un succès. */
const MIN_COMMANDS = 1;
const MIN_EVENTS = 1;

function main() {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  // De nombreuses familles écoutent `clientReady` : la limite par défaut de
  // Node (10) produirait un avertissement sans aucun rapport avec un défaut.
  client.setMaxListeners(0);

  loadCommands(client);
  loadEvents(client);

  const commandCount = client.commands?.size ?? 0;
  if (commandCount < MIN_COMMANDS) {
    console.error(`✖ Aucune commande chargée (${commandCount}) : le loader n'a rien trouvé.`);
    return 1;
  }

  const eventCount = client.eventNames().reduce((total, name) => total + client.listenerCount(name), 0);
  if (eventCount < MIN_EVENTS) {
    console.error(`✖ Aucun écouteur enregistré (${eventCount}) : le loader n'a rien trouvé.`);
    return 1;
  }

  // Définition slash de chaque commande : une déclaration `args` invalide
  // lève ici, avant que Discord ne rejette l'enregistrement complet.
  const echecs = [];
  for (const command of client.commands.values()) {
    try {
      buildSlashCommand(command);
    } catch (error) {
      echecs.push(`${command.name} : ${error.message}`);
    }
  }

  if (echecs.length > 0) {
    console.error(`✖ ${echecs.length} commande(s) dont la définition slash est invalide :`);
    for (const echec of echecs) console.error(`  - ${echec}`);
    return 1;
  }

  console.log(`\n✔ Chargement complet : ${commandCount} commande(s), ${eventCount} écouteur(s), définitions slash valides.`);
  return 0;
}

try {
  process.exit(main());
} catch (error) {
  console.error('✖ Échec du chargement :', error);
  process.exit(1);
}
