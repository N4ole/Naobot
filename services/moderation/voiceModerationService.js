/**
 * Modération vocale : mute serveur, sourdine (deafen), déplacement et
 * déconnexion d'un membre connecté en vocal. Partagée par les commandes slash
 * et préfixées (commands/voiceModeration).
 *
 * Utilise exclusivement les actions **natives** de Discord (`member.voice`),
 * visibles dans l'interface et dans les logs d'audit (raison incluse).
 * Contrairement à `mute` (rôle « Muted », écrit + vocal) ou `timeout`, ces
 * actions ne portent que sur la présence vocale.
 *
 * Toutes les actions exigent que le membre soit **connecté** en vocal : Discord
 * refuse un mute/deafen serveur sur un membre absent (erreur 40032).
 */
const { checkTargetHierarchy } = require('../../middlewares/permissions/checkPermissions');
const { logModAction } = require('../logs/modLogService');
const { modLogEmbed } = require('../../utils/embeds/embeds');
const { auditReason } = require('../../utils/helpers/discordUtils');
const { t } = require('../../utils/helpers/i18n');

/**
 * Vérifications communes : hiérarchie et présence en vocal.
 * @returns {{ ok: true } | { ok: false, message: string }}
 */
function checkTarget(ctx, member) {
  const hierarchy = checkTargetHierarchy(ctx, member);
  if (!hierarchy.ok) return { ok: false, message: hierarchy.error };
  if (!member.voice?.channel) {
    return { ok: false, message: t('moderation.voice.notConnected', { user: member.user.tag }) };
  }
  return { ok: true };
}

/** Journal de modération commun aux actions vocales. */
function logVoiceAction(ctx, member, actionKey, reason, extraFields = []) {
  return logModAction(
    ctx.guild,
    modLogEmbed({
      action: t(`moderation.voice.${actionKey}.logAction`),
      target: member.user,
      moderator: ctx.user,
      reason,
      extraFields,
    }),
  );
}

/**
 * Fabrique une bascule d'état vocal (mute serveur ou sourdine).
 * @param {'serverMute'|'serverDeaf'} stateKey - Propriété de VoiceState.
 * @param {'setMute'|'setDeaf'} method - Méthode de VoiceState.
 * @param {string} onKey - Clé de locale de l'action « activer ».
 * @param {string} offKey - Clé de locale de l'action « lever ».
 */
function makeToggle(stateKey, method, onKey, offKey) {
  return async function toggle(ctx, member, enabled, reason) {
    const actionKey = enabled ? onKey : offKey;
    const target = checkTarget(ctx, member);
    if (!target.ok) return target;
    if (Boolean(member.voice[stateKey]) === enabled) {
      return { ok: false, message: t(`moderation.voice.${actionKey}.already`, { user: member.user.tag }) };
    }

    try {
      await member.voice[method](enabled, auditReason(ctx.user, reason));
    } catch {
      return { ok: false, message: t(`moderation.voice.${actionKey}.failed`) };
    }

    await logVoiceAction(ctx, member, actionKey, reason, [
      { name: t('common.channel'), value: `<#${member.voice.channelId}>`, inline: true },
    ]);
    return { ok: true, message: t(`moderation.voice.${actionKey}.success`, { user: member.user.tag, reason }) };
  };
}

/** Rend muet / rétablit la parole d'un membre en vocal (mute serveur). */
const setMute = makeToggle('serverMute', 'setMute', 'mute', 'unmute');

/** Met en sourdine / rétablit l'écoute d'un membre en vocal (deafen serveur). */
const setDeaf = makeToggle('serverDeaf', 'setDeaf', 'deafen', 'undeafen');

/**
 * Déplace un membre vers un autre salon vocal.
 * @param {import('../../utils/helpers/commandContext').CommandContext} ctx
 * @param {import('discord.js').GuildMember} member
 * @param {import('discord.js').GuildChannel} channel - Salon vocal ou de conférence.
 * @param {string} reason
 */
async function move(ctx, member, channel, reason) {
  const target = checkTarget(ctx, member);
  if (!target.ok) return target;
  if (!channel?.isVoiceBased?.()) return { ok: false, message: t('moderation.voice.move.notVoice') };
  if (member.voice.channelId === channel.id) {
    return { ok: false, message: t('moderation.voice.move.already', { user: member.user.tag, channel: `<#${channel.id}>` }) };
  }

  const from = member.voice.channelId;
  try {
    await member.voice.setChannel(channel, auditReason(ctx.user, reason));
  } catch {
    return { ok: false, message: t('moderation.voice.move.failed') };
  }

  await logVoiceAction(ctx, member, 'move', reason, [
    { name: t('moderation.voice.move.from'), value: `<#${from}>`, inline: true },
    { name: t('moderation.voice.move.to'), value: `<#${channel.id}>`, inline: true },
  ]);
  return {
    ok: true,
    message: t('moderation.voice.move.success', { user: member.user.tag, channel: `<#${channel.id}>`, reason }),
  };
}

/**
 * Déconnecte un membre du vocal.
 * @param {import('../../utils/helpers/commandContext').CommandContext} ctx
 * @param {import('discord.js').GuildMember} member
 * @param {string} reason
 */
async function disconnect(ctx, member, reason) {
  const target = checkTarget(ctx, member);
  if (!target.ok) return target;

  const from = member.voice.channelId;
  try {
    await member.voice.disconnect(auditReason(ctx.user, reason));
  } catch {
    return { ok: false, message: t('moderation.voice.disconnect.failed') };
  }

  await logVoiceAction(ctx, member, 'disconnect', reason, [
    { name: t('common.channel'), value: `<#${from}>`, inline: true },
  ]);
  return { ok: true, message: t('moderation.voice.disconnect.success', { user: member.user.tag, reason }) };
}

module.exports = { setMute, setDeaf, move, disconnect };
