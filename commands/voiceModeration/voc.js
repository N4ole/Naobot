/**
 * Modération vocale (même famille, même fichier) : mute serveur, sourdine,
 * déplacement et déconnexion d'un membre connecté en vocal.
 *
 *   préfixe            slash
 *   vocmute         →  /voc mute         (alias vmute)
 *   vocunmute       →  /voc unmute       (alias vunmute)
 *   vocdeafen       →  /voc deafen       (alias vdeaf)
 *   vocundeafen     →  /voc undeafen     (alias vundeaf)
 *   vocmove         →  /voc move         (alias vmove)
 *   vocdisconnect   →  /voc disconnect   (alias vkick)
 *
 * Le regroupement slash sous `/voc` est automatique (dossier
 * commands/voiceModeration, voir utils/helpers/slashGroups). La logique
 * métier vit dans services/moderation/voiceModerationService.
 */
const voiceModerationService = require('../../services/moderation/voiceModerationService');
const { replyResult } = require('../../utils/helpers/discordUtils');
const { t } = require('../../utils/helpers/i18n');

const MEMBER_ARG = { name: 'membre', type: 'member', required: true, description: 'Le membre connecté en vocal' };
const REASON_ARG = { name: 'raison', type: 'string', required: false, rest: true, description: "Raison de l'action" };

const reasonOf = (ctx) => ctx.options.raison ?? t('common.noReason');

/** Fabrique une commande de bascule (mute/unmute, deafen/undeafen). */
function makeToggle({ name, alias, description, enabled, apply, successEmoji }) {
  return {
    name,
    description,
    usage: `${name} <membre> [raison]`,
    examples: [`${name} @Utilisateur`, `${name} @Utilisateur Bruit de fond`],
    aliases: [alias],
    cooldown: 3,
    args: [MEMBER_ARG, REASON_ARG],
    async execute(ctx) {
      const result = await apply(ctx, ctx.options.membre, enabled, reasonOf(ctx));
      return replyResult(ctx, result, enabled ? { successEmoji } : undefined);
    },
  };
}

const vocmute = makeToggle({
  name: 'vocmute',
  alias: 'vmute',
  description: 'Rend muet un membre en vocal (mute serveur natif)',
  enabled: true,
  apply: voiceModerationService.setMute,
  successEmoji: 'sleepy',
});

const vocunmute = makeToggle({
  name: 'vocunmute',
  alias: 'vunmute',
  description: "Rétablit la parole d'un membre en vocal",
  enabled: false,
  apply: voiceModerationService.setMute,
});

const vocdeafen = makeToggle({
  name: 'vocdeafen',
  alias: 'vdeaf',
  description: 'Met un membre en sourdine en vocal (il n’entend plus rien)',
  enabled: true,
  apply: voiceModerationService.setDeaf,
  successEmoji: 'sleepy',
});

const vocundeafen = makeToggle({
  name: 'vocundeafen',
  alias: 'vundeaf',
  description: "Retire la sourdine d'un membre en vocal",
  enabled: false,
  apply: voiceModerationService.setDeaf,
});

const vocmove = {
  name: 'vocmove',
  description: 'Déplace un membre vers un autre salon vocal',
  usage: 'vocmove <membre> <salon> [raison]',
  examples: ['vocmove @Utilisateur #Général', 'vocmove @Utilisateur 123456789012345678 Isolement'],
  aliases: ['vmove'],
  cooldown: 3,
  args: [
    MEMBER_ARG,
    { name: 'salon', type: 'channel', required: true, description: 'Le salon vocal de destination' },
    REASON_ARG,
  ],
  async execute(ctx) {
    const result = await voiceModerationService.move(ctx, ctx.options.membre, ctx.options.salon, reasonOf(ctx));
    return replyResult(ctx, result);
  },
};

const vocdisconnect = {
  name: 'vocdisconnect',
  description: 'Déconnecte un membre du salon vocal',
  usage: 'vocdisconnect <membre> [raison]',
  examples: ['vocdisconnect @Utilisateur', 'vocdisconnect @Utilisateur Comportement'],
  aliases: ['vkick'],
  cooldown: 3,
  args: [MEMBER_ARG, REASON_ARG],
  async execute(ctx) {
    const result = await voiceModerationService.disconnect(ctx, ctx.options.membre, reasonOf(ctx));
    return replyResult(ctx, result, { successEmoji: 'angry' });
  },
};

module.exports = [vocmute, vocunmute, vocdeafen, vocundeafen, vocmove, vocdisconnect];
