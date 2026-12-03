/**
 * Génère la définition d'une commande slash à partir du schéma `args`
 * déclaré par la commande. Une seule source de vérité : le même schéma sert
 * aussi au parseur des commandes préfixées (utils/helpers/argumentParser).
 *
 * Les permissions `user` de config/permissions.js sont appliquées comme
 * `default_member_permissions` : Discord masque alors nativement la commande
 * aux membres qui ne les possèdent pas.
 *
 * `buildSlashDefinitions` produit la liste réellement envoyée à Discord : les
 * commandes d'une même famille (voir utils/helpers/slashGroups) y deviennent
 * des sous-commandes de leur parente, pour rester sous la limite de 100.
 */
const {
  SlashCommandBuilder,
  SlashCommandSubcommandBuilder,
  PermissionsBitField,
} = require('discord.js');
const permissionsConfig = require('../../config/permissions');
const { GROUPS, slashGroupOf, subcommandName } = require('./slashGroups');
const { t } = require('./i18n');

/**
 * Ajoute les options déduites du schéma `args` à un constructeur de commande
 * ou de sous-commande (les deux exposent les mêmes méthodes add*Option).
 * @template B
 * @param {B} builder
 * @param {object} command
 * @returns {B}
 */
function addArgOptions(builder, command) {
  for (const arg of command.args ?? []) {
    const base = (option) =>
      option.setName(arg.name).setDescription(arg.description).setRequired(Boolean(arg.required));

    switch (arg.type) {
      case 'member':
      case 'user':
        builder.addUserOption(base);
        break;
      case 'role':
        builder.addRoleOption(base);
        break;
      case 'channel':
        builder.addChannelOption(base);
        break;
      case 'integer':
        builder.addIntegerOption((option) => {
          base(option);
          if (arg.min !== undefined) option.setMinValue(arg.min);
          if (arg.max !== undefined) option.setMaxValue(arg.max);
          return option;
        });
        break;
      // Les durées sont saisies sous forme de texte ("1h30m") puis validées
      // par le parseur d'arguments.
      case 'duration':
      default:
        builder.addStringOption((option) => {
          base(option);
          if (arg.choices?.length) {
            option.addChoices(...arg.choices.map((choice) => ({ name: choice, value: choice })));
          }
          return option;
        });
    }
  }
  return builder;
}

/**
 * Définition slash autonome (premier niveau) d'une commande. Sert aussi à
 * l'audit pour valider chaque commande isolément.
 * @param {object} command
 * @returns {object} JSON de la définition
 */
function buildSlashCommand(command) {
  const builder = new SlashCommandBuilder()
    .setName(command.name)
    .setDescription(command.description)
    .setDMPermission(false);

  const userPerms = permissionsConfig[command.name]?.user;
  if (command.ownerOnly) {
    // Masque la commande à tous les membres non administrateurs ; le
    // middleware owner (indépendant de Discord) reste la seule autorité.
    builder.setDefaultMemberPermissions(0n);
  } else if (userPerms?.length) {
    builder.setDefaultMemberPermissions(new PermissionsBitField(userPerms).bitfield);
  }

  return addArgOptions(builder, command).toJSON();
}

/**
 * Intersection des permissions `user` des commandes (bitfield), ou `null` si
 * elle est vide — `0n` signifierait « administrateurs seulement ».
 * @param {object[]} commands
 * @returns {bigint|null}
 */
function sharedUserPermissions(commands) {
  let common = null;
  for (const command of commands) {
    const perms = permissionsConfig[command.name]?.user;
    const bits = perms?.length ? new PermissionsBitField(perms).bitfield : 0n;
    common = common === null ? bits : common & bits;
  }
  return common ? common : null;
}

/**
 * Définition d'une parente regroupant plusieurs commandes en sous-commandes.
 * @param {string} groupName
 * @param {object[]} commands
 * @returns {object} JSON de la définition
 */
function buildGroupCommand(groupName, commands) {
  const group = GROUPS[groupName];
  const builder = new SlashCommandBuilder()
    .setName(groupName)
    .setDescription(t(group.descriptionKey))
    .setDMPermission(false);

  // Discord n'applique `default_member_permissions` qu'à la parente. Owner :
  // masquée à tous, comme ses commandes. Sinon : uniquement les permissions
  // **communes** à toutes les sous-commandes (sinon une sous-commande ouverte à
  // tous deviendrait invisible). Le pipeline (checkPermissions) vérifie
  // toujours les permissions propres de chaque sous-commande à l'exécution.
  if (group.ownerOnly) {
    builder.setDefaultMemberPermissions(0n);
  } else {
    const common = sharedUserPermissions(commands);
    if (common) builder.setDefaultMemberPermissions(common);
  }

  for (const command of commands) {
    builder.addSubcommand(
      addArgOptions(
        new SlashCommandSubcommandBuilder().setName(subcommandName(command)).setDescription(command.description),
        command,
      ),
    );
  }
  return builder.toJSON();
}

/**
 * Liste des définitions à enregistrer auprès de Discord : commandes de premier
 * niveau, puis une parente par famille regroupée.
 * @param {Iterable<object>} commands - Commandes chargées (sans doublon d'alias).
 * @returns {object[]}
 */
function buildSlashDefinitions(commands) {
  const unique = [...new Set(commands)];
  const groups = new Map();
  const definitions = [];

  for (const command of unique) {
    const group = slashGroupOf(command);
    if (!group) {
      definitions.push(buildSlashCommand(command));
      continue;
    }
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(command);
  }

  for (const [groupName, members] of groups) {
    definitions.push(buildGroupCommand(groupName, members));
  }
  return definitions;
}

module.exports = { buildSlashCommand, buildSlashDefinitions, buildGroupCommand };
