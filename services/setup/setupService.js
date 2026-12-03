/**
 * Configuration automatique du bot sur un serveur (commande `start`).
 *
 * Applique un niveau de `utils/constants/setupLevels` en **déléguant** chaque
 * étape au service qui la possède déjà — aucune règle métier n'est réécrite
 * ici :
 *   - logs : `logService.enableCategories` (création des salons manquants) ;
 *   - anti-spam / anti-link / anti-bot : `protectionService` ;
 *   - anti-pub : `antipubService` ; anti-contenus sensibles :
 *     `antisensitiveService` (chacun journalise sa propre activation) ;
 *   - bienvenue : `welcomeService` ; captcha : `captchaService.enable` (salon
 *     et rôle trouvés par nom ou créés, seule étape qui crée un rôle).
 *
 * Garanties :
 *   - **additif** : rien n'est jamais désactivé ni supprimé ; relancer `start`
 *     (même à un niveau inférieur) ne retire rien ;
 *   - **idempotent** : les salons de logs existants sont réutilisés, une
 *     protection déjà active est signalée comme telle ;
 *   - **tolérant** : une étape impossible (permission manquante, erreur API)
 *     est rapportée sans interrompre les suivantes.
 */
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const setupLevels = require('../../utils/constants/setupLevels');
const protectionTypes = require('../../utils/constants/protectionTypes');
const logCategories = require('../../utils/constants/logCategories');
const { FEATURE_PERMISSIONS } = require('../../config/permissions');
const { checkBotPermissions } = require('../../middlewares/permissions/checkPermissions');
const logService = require('../logs/logService');
const protectionService = require('../protections/protectionService');
const antipubService = require('../antipub/antipubService');
const antisensitiveService = require('../antisensitive/antisensitiveService');
const welcomeService = require('../welcome/welcomeService');
const captchaService = require('../captcha/captchaService');
const COLORS = require('../../utils/constants/colors');
const { t } = require('../../utils/helpers/i18n');

/** Statuts d'une étape du rapport. */
const STATUS = { DONE: 'done', ALREADY: 'already', SKIPPED: 'skipped', FAILED: 'failed' };

/**
 * Accès uniforme aux protections, quel que soit leur service propriétaire.
 * Les trois protections du socle partagent `protectionService` ; anti-pub et
 * anti-contenus sensibles ont chacune le leur.
 */
const PROTECTIONS = {
  ...Object.fromEntries(
    Object.keys(protectionTypes).map((type) => [
      type,
      {
        isEnabled: (guild) => protectionService.isEnabled(guild.id, type),
        async enable(guild, user) {
          protectionService.setEnabled(guild.id, type, true, user.id);
          // Même journalisation que la commande de bascule (`antispam on`…).
          await protectionService.logProtection(guild, 'enabled', {
            color: protectionService.COLORS.LOG_CREATE,
            user,
            fields: [{ name: t('protections.field.protection'), value: protectionLabel(type), inline: true }],
          });
        },
      },
    ]),
  ),
  antipub: {
    isEnabled: (guild) => antipubService.isEnabled(guild.id),
    enable: (guild, user) => antipubService.setEnabled(guild, true, user),
  },
  antisensitive: {
    isEnabled: (guild) => antisensitiveService.isEnabled(guild.id),
    enable: (guild, user) => antisensitiveService.setEnabled(guild, true, user),
  },
};

/** Libellé affichable d'une protection. */
function protectionLabel(type) {
  return t(`setup.protections.${type}`);
}

/** Niveau valide, ou `null`. Accepte la casse libre (`High`). */
function resolveLevel(raw) {
  const key = String(raw ?? '').trim().toLowerCase();
  return setupLevels[key] ? key : null;
}

/** Libellés des catégories de logs d'un niveau. */
function logLabels(keys) {
  return keys.map((key) => `${logCategories[key].emoji} ${logCategories[key].label}`);
}

/**
 * Contenu d'un niveau, prêt à afficher (aperçu avant confirmation).
 * @param {string} level
 * @returns {{ logs: string[], protections: string[] }}
 */
function describeLevel(level) {
  const plan = setupLevels[level];
  return {
    logs: logLabels(plan.logs),
    protections: plan.protections.map(protectionLabel),
    modules: (plan.modules ?? []).map((key) => t(`setup.modules.${key}`)),
  };
}

/** Étape « logs » : salons créés si besoin, catégories activées. */
async function applyLogs(guild, plan, user) {
  const label = t('setup.steps.logs', { count: plan.logs.length });
  const allowed = checkBotPermissions(guild, [PermissionFlagsBits.ManageChannels]);
  if (!allowed.ok) return { label, status: STATUS.SKIPPED, detail: allowed.error };

  const wasEnabled = plan.logs.every((key) => logService.isEnabled(guild.id, key));
  try {
    await logService.enableCategories(guild, plan.logs, user.id);
  } catch (error) {
    return { label, status: STATUS.FAILED, detail: t('setup.errors.logs', { error: error.message }) };
  }
  return {
    label,
    status: wasEnabled ? STATUS.ALREADY : STATUS.DONE,
    detail: logLabels(plan.logs).join(', '),
  };
}

/** Étape « protection » : activation, puis vérification des moyens d'agir. */
async function applyProtection(guild, type, user) {
  const label = protectionLabel(type);
  const handler = PROTECTIONS[type];
  if (!handler) return { label, status: STATUS.FAILED, detail: t('setup.errors.unknown') };

  const wasEnabled = handler.isEnabled(guild);
  if (!wasEnabled) {
    try {
      await handler.enable(guild, user);
    } catch (error) {
      // L'activation est persistée avant sa journalisation : une erreur de log
      // (salon supprimé, API) ne doit pas faire croire à un échec. Seul l'état
      // réel compte.
      if (!handler.isEnabled(guild)) {
        return { label, status: STATUS.FAILED, detail: t('setup.errors.protection', { error: error.message }) };
      }
    }
  }

  // Une protection active sans les permissions nécessaires à son action
  // (supprimer un message, timeout) ne ferait rien : on le signale.
  const needed = FEATURE_PERMISSIONS[type] ?? [];
  const means = needed.length ? checkBotPermissions(guild, needed) : { ok: true };
  return {
    label,
    status: wasEnabled ? STATUS.ALREADY : STATUS.DONE,
    detail: means.ok ? null : t('setup.warnings.cannotAct', { error: means.error }),
  };
}

// ---------------------------------------------------------------------------
// Modules nécessitant un salon ou un rôle (bienvenue, captcha)
// ---------------------------------------------------------------------------

/** Salon textuel existant (par identifiant, puis par nom), ou null. */
function findTextChannel(guild, { id = null, name }) {
  const byId = id ? guild.channels.cache.get(id) : null;
  if (byId?.type === ChannelType.GuildText) return byId;
  return guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.name === name) ?? null;
}

/** Rôle existant (par identifiant, puis par nom), ou null. */
function findRole(guild, { id = null, name }) {
  return (id ? guild.roles.cache.get(id) : null) ?? guild.roles.cache.find((r) => r.name === name) ?? null;
}

/**
 * Salon public en lecture seule : visible par tous, réservé au bot pour
 * l'écriture (bienvenue, vérification).
 */
function readOnlyOverwrites(guild) {
  return [
    {
      id: guild.roles.everyone.id,
      allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
      deny: [PermissionFlagsBits.SendMessages],
    },
    {
      id: guild.members.me.id,
      allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks],
    },
  ];
}

/** Bienvenue : salon configuré, sinon salon système, sinon #bienvenue créé. */
async function applyWelcome(guild) {
  const label = t('setup.modules.welcome');
  const config = welcomeService.getConfig(guild.id);
  const name = t('setup.names.welcomeChannel');
  const system = guild.systemChannel?.type === ChannelType.GuildText ? guild.systemChannel : null;
  let channel = findTextChannel(guild, { id: config.channelId, name }) ?? system;

  if (config.enabled && channel?.id === config.channelId) {
    return { label, status: STATUS.ALREADY, detail: `<#${channel.id}>` };
  }
  if (!channel) {
    const allowed = checkBotPermissions(guild, [PermissionFlagsBits.ManageChannels]);
    if (!allowed.ok) return { label, status: STATUS.SKIPPED, detail: allowed.error };
    try {
      channel = await guild.channels.create({
        name,
        type: ChannelType.GuildText,
        permissionOverwrites: readOnlyOverwrites(guild),
        reason: t('setup.reasons.welcome'),
      });
    } catch (error) {
      return { label, status: STATUS.FAILED, detail: t('setup.errors.module', { error: error.message }) };
    }
  }

  welcomeService.saveConfig(guild.id, { ...config, enabled: true, channelId: channel.id });
  return { label, status: STATUS.DONE, detail: `<#${channel.id}>` };
}

/** Captcha : #vérification et rôle « Vérifié » trouvés ou créés, puis activation. */
async function applyCaptcha(guild) {
  const label = t('setup.modules.captcha');
  const config = captchaService.getConfig(guild.id);
  let channel = findTextChannel(guild, { id: config.channelId, name: t('setup.names.captchaChannel') });
  let role = findRole(guild, { id: config.verifiedRoleId, name: t('setup.names.verifiedRole') });
  const describe = () => `<#${channel.id}> · <@&${role.id}>`;

  if (config.enabled && channel?.id === config.channelId && role?.id === config.verifiedRoleId) {
    return { label, status: STATUS.ALREADY, detail: describe() };
  }

  // Ne demander que ce qui doit réellement être créé.
  const needed = [];
  if (!channel) needed.push(PermissionFlagsBits.ManageChannels);
  if (!role) needed.push(PermissionFlagsBits.ManageRoles);
  if (needed.length) {
    const allowed = checkBotPermissions(guild, needed);
    if (!allowed.ok) return { label, status: STATUS.SKIPPED, detail: allowed.error };
  }

  try {
    role ??= await guild.roles.create({
      name: t('setup.names.verifiedRole'),
      permissions: [],
      reason: t('setup.reasons.captcha'),
    });
    channel ??= await guild.channels.create({
      name: t('setup.names.captchaChannel'),
      type: ChannelType.GuildText,
      permissionOverwrites: readOnlyOverwrites(guild),
      reason: t('setup.reasons.captcha'),
    });
    await captchaService.enable(guild, { channelId: channel.id, verifiedRoleId: role.id });
  } catch (error) {
    if (!captchaService.getConfig(guild.id).enabled) {
      return { label, status: STATUS.FAILED, detail: t('setup.errors.module', { error: error.message }) };
    }
  }

  // Le captcha attribue le rôle et expulse les membres non vérifiés : sans
  // ces permissions, il ne ferait rien.
  const means = checkBotPermissions(guild, FEATURE_PERMISSIONS.captcha ?? []);
  return {
    label,
    status: STATUS.DONE,
    detail: means.ok ? describe() : `${describe()}\n> ${t('setup.warnings.cannotAct', { error: means.error })}`,
  };
}

/** Modules d'accueil, par clé de `setupLevels.<niveau>.modules`. */
const MODULES = { welcome: applyWelcome, captcha: applyCaptcha };

/**
 * Applique un niveau sur le serveur.
 * @param {import('discord.js').Guild} guild
 * @param {string} level - low | medium | high
 * @param {import('discord.js').User} user - Auteur (journalisation).
 * @returns {Promise<{ level: string, steps: object[] }>}
 */
async function applyLevel(guild, level, user) {
  const plan = setupLevels[level];
  if (!plan) throw new Error(`Niveau inconnu : ${level}`);

  const steps = [await applyLogs(guild, plan, user)];
  for (const type of plan.protections) {
    steps.push(await applyProtection(guild, type, user));
  }
  for (const key of plan.modules ?? []) {
    const apply = MODULES[key];
    steps.push(apply ? await apply(guild, user) : { label: key, status: STATUS.FAILED, detail: t('setup.errors.unknown') });
  }

  const counts = Object.fromEntries(Object.values(STATUS).map((s) => [s, steps.filter((x) => x.status === s).length]));
  // Journal de synchronisation (clé « serveur » → catégorie moderation).
  await logService
    .record(guild, 'serveur', {
      title: t('setup.log.title'),
      emoji: 'basic',
      color: COLORS.LOG_CREATE,
      fields: [
        { name: t('setup.log.level'), value: `${plan.emoji} ${t(`setup.levels.${level}.name`)}`, inline: true },
        { name: t('setup.log.result'), value: t('setup.log.counts', counts), inline: true },
      ],
      moderator: user,
      signature: `${guild.id}:setup:${level}:${Date.now()}`,
    })
    .catch(() => null);

  return { level, steps, counts };
}

module.exports = { STATUS, resolveLevel, describeLevel, applyLevel, PROTECTIONS, MODULES };
