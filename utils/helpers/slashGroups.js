/**
 * Regroupement de commandes slash sous une commande parente.
 *
 * Pourquoi ? Discord limite à **100** le nombre de commandes slash de premier
 * niveau (par serveur comme en global) — au-delà, l'enregistrement entier est
 * refusé (`DiscordAPIError[30032]`). Les sous-commandes, elles, ne comptent
 * pas : regrouper une famille sous une parente libère des places.
 *
 * Familles regroupées (règles **automatiques** : une nouvelle commande de la
 * famille est rangée sans rien déclarer) :
 *   - `/owner` : toute commande `ownerOnly` (`/owner addowner`) ;
 *   - `/ticket` : toute commande du dossier `commands/tickets/` (catégorie
 *     posée par le loader), préfixe `ticket` retiré du nom de sous-commande
 *     (`ticketclose` → `/ticket close`). La
 *     commande `ticket` elle-même devient `/ticket show` (une parente ne peut
 *     pas être exécutée).
 *   - `/voc` : modération vocale (dossier `commands/voiceModeration/`),
 *     préfixe `voc` retiré (`vocmute` → `/voc mute`).
 *
 * Seule la forme **slash** change : le préfixe (`!ticketclose`), la logique et
 * le pipeline restent identiques — c'est le même objet commande.
 *
 * Contraintes Discord vérifiées par l'audit (`commandParityService`) :
 * ≤ 100 commandes de premier niveau, ≤ 25 sous-commandes par parente, noms de
 * sous-commandes uniques, et aucune parente homonyme d'une commande extérieure
 * à sa famille.
 */

/** Limites Discord. */
const MAX_TOP_LEVEL = 100;
const MAX_SUBCOMMANDS = 25;

/**
 * Parentes, par ordre de priorité (une commande owner commençant par
 * « ticket » irait sous `/owner`).
 *   - `includes(command)` : appartenance à la famille ;
 *   - `stripPrefix` : préfixe retiré du nom de sous-commande ;
 *   - `bareName` : nom de sous-commande de la commande homonyme de la parente ;
 *   - `ownerOnly` : parente masquée à tous les membres.
 */
const GROUPS = {
  owner: {
    descriptionKey: 'slashGroups.owner',
    ownerOnly: true,
    includes: (command) => Boolean(command.ownerOnly),
  },
  ticket: {
    descriptionKey: 'slashGroups.ticket',
    // Par dossier (commands/tickets/), pas par nom : `ticketsnipe` relève du snipe.
    includes: (command) => command.category === 'tickets',
    stripPrefix: 'ticket',
    bareName: 'show',
  },
  voc: {
    descriptionKey: 'slashGroups.voc',
    // Modération vocale (commands/voiceModeration) : `vocmute` → `/voc mute`.
    includes: (command) => command.category === 'voiceModeration',
    stripPrefix: 'voc',
  },
};

/**
 * Parente slash d'une commande, ou `null` si elle reste de premier niveau.
 * @param {object} command
 * @returns {string|null}
 */
function slashGroupOf(command) {
  if (!command?.name) return null;
  for (const [name, group] of Object.entries(GROUPS)) {
    if (group.includes(command)) return name;
  }
  return null;
}

/**
 * Nom slash propre de la commande : son nom de premier niveau, ou son nom de
 * sous-commande au sein de sa parente.
 * @param {object} command
 * @returns {string}
 */
function subcommandName(command) {
  const groupName = slashGroupOf(command);
  const group = groupName && GROUPS[groupName];
  if (!group?.stripPrefix || !command.name.startsWith(group.stripPrefix)) return command.name;
  return command.name.slice(group.stripPrefix.length) || group.bareName;
}

/**
 * Forme slash complète d'une commande, telle que l'utilisateur la tape
 * (sans le `/`) : `ban`, ou `ticket close` pour une sous-commande.
 * @param {object} command
 * @returns {string}
 */
function slashPath(command) {
  const group = slashGroupOf(command);
  return group ? `${group} ${subcommandName(command)}` : command.name;
}

/** Index « parente → sous-commande → commande », recalculé par collection. */
const indexes = new WeakMap();

function indexFor(commands) {
  let index = indexes.get(commands);
  if (index && index.size === commands.size) return index.map;
  const map = new Map();
  for (const command of new Set(commands.values())) {
    const group = slashGroupOf(command);
    if (group) map.set(`${group} ${subcommandName(command)}`, command);
  }
  index = { size: commands.size, map };
  indexes.set(commands, index);
  return map;
}

/**
 * Retrouve la commande visée par une interaction slash, qu'elle soit de
 * premier niveau ou sous-commande d'une parente.
 * @param {import('discord.js').ChatInputCommandInteraction} interaction
 * @returns {object|undefined}
 */
function resolveSlashCommand(interaction) {
  const { commands } = interaction.client;
  if (!GROUPS[interaction.commandName]) {
    const command = commands.get(interaction.commandName);
    // Une commande regroupée n'existe plus au premier niveau.
    return command && !slashGroupOf(command) ? command : undefined;
  }

  const sub = interaction.options.getSubcommand(false);
  return sub ? indexFor(commands).get(`${interaction.commandName} ${sub}`) : undefined;
}

module.exports = {
  GROUPS,
  MAX_TOP_LEVEL,
  MAX_SUBCOMMANDS,
  slashGroupOf,
  subcommandName,
  slashPath,
  resolveSlashCommand,
};
