/**
 * Commande start : configuration automatique et autonome du bot sur le
 * serveur, en trois niveaux cumulatifs (low, medium, high).
 *
 * Parcours (identique en slash et en préfixe) :
 *   1. `start` seul → présentation des trois niveaux + un bouton par niveau ;
 *      `start <niveau>` → directement l'aperçu ;
 *   2. aperçu de ce qui sera mis en place + Confirmer / Retour / Annuler ;
 *   3. application, puis rapport étape par étape.
 *
 * Le contenu des niveaux vit dans utils/constants/setupLevels ; leur
 * application dans services/setup/setupService. Les boutons portent le
 * customId `start:<action>:<niveau>:<auteur>` : seul l'auteur peut les
 * utiliser, et la permission « Gérer le serveur » est revérifiée au clic.
 */
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');
const config = require('../../config/config');
const setupLevels = require('../../utils/constants/setupLevels');
const setupService = require('../../services/setup/setupService');
const COLORS = require('../../utils/constants/colors');
const emojis = require('../../config/emojis');
const { infoEmbed, errorEmbed } = require('../../utils/embeds/embeds');
const { t } = require('../../utils/helpers/i18n');

const LEVELS = Object.keys(setupLevels);
const NONE = '-';

/** customId des boutons : `start:<action>:<niveau>:<auteur>`. */
function customId(action, level, userId) {
  return `start:${action}:${level ?? NONE}:${userId}`;
}

/** Nom affiché d'un niveau (avec sa pastille). */
function levelName(level) {
  return `${setupLevels[level].emoji} ${t(`setup.levels.${level}.name`)}`;
}

/** Vue 1 : présentation des trois niveaux. */
function overviewView(userId) {
  const embed = infoEmbed(t('setup.overview.title'), t('setup.overview.description')).addFields(
    LEVELS.map((level) => ({ name: levelName(level), value: t(`setup.levels.${level}.summary`) })),
  );
  const row = new ActionRowBuilder().addComponents(
    ...LEVELS.map((level) =>
      new ButtonBuilder()
        .setCustomId(customId('pick', level, userId))
        .setLabel(t(`setup.levels.${level}.name`))
        .setEmoji(setupLevels[level].emoji)
        .setStyle(ButtonStyle.Primary),
    ),
    new ButtonBuilder().setCustomId(customId('cancel', null, userId)).setLabel(t('setup.buttons.cancel')).setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row] };
}

/** Vue 2 : aperçu d'un niveau avant confirmation. */
function previewView(level, userId) {
  const { logs, protections, modules } = setupService.describeLevel(level);
  const embed = infoEmbed(t('setup.preview.title', { level: levelName(level) }), t('setup.preview.description')).addFields(
    { name: t('setup.preview.logs'), value: logs.join('\n') },
    { name: t('setup.preview.protections'), value: protections.join('\n') },
  );
  if (modules.length) embed.addFields({ name: t('setup.preview.modules'), value: modules.join('\n') });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(customId('confirm', level, userId)).setLabel(t('setup.buttons.confirm')).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(customId('back', null, userId)).setLabel(t('setup.buttons.back')).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(customId('cancel', null, userId)).setLabel(t('setup.buttons.cancel')).setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row] };
}

/** Vue 3 : rapport d'application. */
function reportView(result) {
  const { STATUS } = setupService;
  const incomplete = result.counts[STATUS.SKIPPED] + result.counts[STATUS.FAILED] > 0;
  const lines = result.steps.map((step) => {
    const head = `${t(`setup.status.${step.status}`)} **${step.label}**`;
    return step.detail ? `${head}\n> ${step.detail}` : head;
  });
  const embed = new EmbedBuilder()
    .setColor(incomplete ? COLORS.WARNING : COLORS.SUCCESS)
    .setTitle(`${emojis.get(incomplete ? 'doubt' : 'party')} ${t('setup.report.title', { level: levelName(result.level) })}`)
    .setDescription(`${lines.join('\n')}\n\n${t(incomplete ? 'setup.report.incomplete' : 'setup.report.complete')}`);
  return { embeds: [embed], components: [] };
}

module.exports = {
  name: 'start',
  description: 'Configure automatiquement le bot sur le serveur (niveaux low, medium ou high)',
  usage: 'start [low|medium|high]',
  examples: ['start', 'start low', 'start medium', 'start high'],
  aliases: ['autosetup'],
  cooldown: 10,
  args: [
    {
      name: 'niveau',
      type: 'string',
      required: false,
      choices: LEVELS,
      description: 'low, medium ou high (sans niveau : présentation des trois)',
    },
  ],

  async execute(ctx) {
    if (!ctx.options.niveau) return ctx.reply(overviewView(ctx.user.id));

    const level = setupService.resolveLevel(ctx.options.niveau);
    if (!level) {
      return ctx.reply({
        embeds: [errorEmbed(t('errors.invalidArgs', { usage: `${config.prefix}start [low|medium|high]` }))],
        ephemeral: true,
      });
    }
    return ctx.reply(previewView(level, ctx.user.id));
  },

  async handleComponent(interaction) {
    if (!interaction.inCachedGuild()) return undefined;
    const [, action, rawLevel, authorId] = interaction.customId.split(':');

    // Seul l'auteur pilote son assistant ; la permission est revérifiée au
    // clic (les composants ne repassent pas par le pipeline de commandes).
    if (interaction.user.id !== authorId) {
      return interaction.reply({ embeds: [errorEmbed(t('setup.errors.notAuthor'))], flags: MessageFlags.Ephemeral });
    }
    if (!interaction.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ embeds: [errorEmbed(t('setup.errors.noPermission'))], flags: MessageFlags.Ephemeral });
    }

    const level = rawLevel === NONE ? null : setupService.resolveLevel(rawLevel);
    switch (action) {
      case 'pick':
        return level ? interaction.update(previewView(level, authorId)) : undefined;
      case 'back':
        return interaction.update(overviewView(authorId));
      case 'cancel':
        return interaction.update({ embeds: [infoEmbed(t('setup.overview.title'), t('setup.cancelled'))], components: [] });
      case 'confirm': {
        if (!level) return undefined;
        // La création des salons peut dépasser le délai de réponse de 3 s.
        await interaction.update({
          embeds: [infoEmbed(t('setup.preview.title', { level: levelName(level) }), t('setup.applying'))],
          components: [],
        });
        const result = await setupService.applyLevel(interaction.guild, level, interaction.user);
        return interaction.editReply(reportView(result));
      }
      default:
        return undefined;
    }
  },
};
