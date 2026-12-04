/**
 * Expiration du jeton d'interaction (`DiscordAPIError[10062]`).
 *
 * Discord laisse **3 secondes** pour accuser réception d'une interaction.
 * Une commande qui fait un aller-retour Discord (journalisation, envoi,
 * `fetch`…) avant de répondre doit donc appeler `ctx.defer()` d'abord —
 * sinon la réponse part dans le vide et l'utilisateur voit « Une erreur
 * inattendue est survenue ».
 *
 * C'est ce qui cassait `/reputation @autre` : la consultation d'un tiers est
 * journalisée (résolution, voire création du salon de logs) avant la réponse.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ownerService = require('../services/owners/ownerService');
const globalReputationService = require('../services/reputation/globalReputationService');

const [reputation, globalprofile] = require('../commands/reputation/reputation');

const AVATAR = 'https://cdn.discordapp.com/avatar.png';
const utilisateur = (id) => ({
  id,
  tag: `U${id}#0001`,
  username: `U${id}`,
  createdTimestamp: Date.now() - 86400000,
  displayAvatarURL: () => AVATAR,
});

/**
 * Contexte qui enregistre l'ORDRE des opérations : c'est la seule chose qui
 * compte ici (defer avant tout appel Discord, réponse ensuite).
 */
function contexteTracant(viewer, cible) {
  const journal = [];
  return {
    journal,
    ctx: {
      client: { guilds: { cache: new Map() } },
      guild: { id: 'g1', name: 'S' },
      channel: { id: 'c1' },
      member: { id: viewer.id },
      user: viewer,
      options: { utilisateur: cible },
      isSlash: true,
      interaction: {},
      defer: async () => { journal.push('defer'); },
      reply: async () => { journal.push('reply'); },
    },
  };
}

test('reputation : defer avant la journalisation de la consultation d’un tiers', async () => {
  const viewer = utilisateur('1');
  const cible = utilisateur('2');

  const isOwner = ownerService.isOwner;
  const logRep = globalReputationService.logRep;
  ownerService.isOwner = () => true; // autorise la consultation d'un tiers
  const { ctx, journal } = contexteTracant(viewer, cible);
  globalReputationService.logRep = async () => { journal.push('logRep'); };

  try {
    await reputation.execute(ctx);
  } finally {
    ownerService.isOwner = isOwner;
    globalReputationService.logRep = logRep;
  }

  assert.deepEqual(journal, ['defer', 'logRep', 'reply'], `ordre obtenu : ${journal.join(' → ')}`);
});

test('globalprofile : même garantie', async () => {
  const viewer = utilisateur('1');
  const cible = utilisateur('2');

  const isOwner = ownerService.isOwner;
  const logRep = globalReputationService.logRep;
  ownerService.isOwner = () => true;
  const { ctx, journal } = contexteTracant(viewer, cible);
  globalReputationService.logRep = async () => { journal.push('logRep'); };

  try {
    await globalprofile.execute(ctx);
  } finally {
    ownerService.isOwner = isOwner;
    globalReputationService.logRep = logRep;
  }

  assert.deepEqual(journal, ['defer', 'logRep', 'reply'], `ordre obtenu : ${journal.join(' → ')}`);
});

test('reputation : le refus de confidentialité reste éphémère (donc avant tout defer)', async () => {
  const viewer = utilisateur('1');
  const cible = utilisateur('2');

  const isOwner = ownerService.isOwner;
  ownerService.isOwner = () => false; // simple membre : accès refusé
  const journal = [];
  const ctx = {
    client: { guilds: { cache: new Map() } },
    guild: { id: 'g1' },
    channel: { id: 'c1' },
    member: { id: viewer.id },
    user: viewer,
    options: { utilisateur: cible },
    isSlash: true,
    interaction: {},
    defer: async () => { journal.push('defer'); },
    reply: async (payload) => { journal.push(payload?.ephemeral ? 'reply:ephemeral' : 'reply:public'); },
  };

  try {
    await reputation.execute(ctx);
  } finally {
    ownerService.isOwner = isOwner;
  }

  // Aucun defer : Discord fige l'éphémérité à l'accusé de réception, un defer
  // public rendrait ce refus visible de tous.
  assert.deepEqual(journal, ['reply:ephemeral'], `ordre obtenu : ${journal.join(' → ')}`);
});

test('sa propre réputation : aucun appel Discord, donc aucun defer nécessaire', async () => {
  const viewer = utilisateur('1');
  const { ctx, journal } = contexteTracant(viewer, undefined);
  ctx.options = {}; // pas de cible → soi-même
  await reputation.execute(ctx);
  assert.deepEqual(journal, ['defer', 'reply'], `ordre obtenu : ${journal.join(' → ')}`);
});

// ---------------------------------------------------------------------------
// Garde-fou statique sur l'ensemble des commandes
// ---------------------------------------------------------------------------

/** Appels qui impliquent au moins une requête à l'API Discord. */
const ALLER_RETOUR = /logService\.(log|record)|logRep\(|logVoice\(|logModAction\(|channels\.create\(|bans\.(create|remove)\(|fetchOwner\(|members\.fetch\(|createInvite\(/;

/**
 * Fichiers dispensés, avec la raison. Un fichier n'est dispensé que si son
 * appel Discord vit **uniquement** dans `handleComponent` : un composant est
 * une autre interaction, avec son propre accusé de réception.
 *
 * Limite assumée de ce contrôle : il raisonne par fichier. Ajouter un appel
 * Discord dans l'`execute` d'un fichier dispensé ne serait pas détecté.
 */
const DISPENSES = {
  'commands/watch/watch.js': 'surveillance démarrée depuis le bouton de confirmation',
  'commands/temporaryVoice/voice.js': 'journalisation dans l’assistant (composants)',
};

test('toute commande qui appelle Discord avant de répondre doit déférer', () => {
  const racine = path.join(__dirname, '..', 'commands');
  const fautifs = [];

  const parcourir = (dir) => {
    for (const entree of fs.readdirSync(dir, { withFileTypes: true })) {
      const complet = path.join(dir, entree.name);
      if (entree.isDirectory()) { parcourir(complet); continue; }
      if (!entree.name.endsWith('.js')) continue;

      const source = fs.readFileSync(complet, 'utf8');
      if (!ALLER_RETOUR.test(source)) continue;
      if (/ctx\.defer\(/.test(source)) continue;

      const relatif = path.relative(path.join(__dirname, '..'), complet).split(path.sep).join('/');
      if (relatif in DISPENSES) continue;
      fautifs.push(relatif);
    }
  };
  parcourir(racine);

  assert.deepEqual(fautifs, [], 'ces commandes risquent un DiscordAPIError[10062] : ajouter ctx.defer()');
});

test('les dispenses listées existent toujours', () => {
  for (const fichier of Object.keys(DISPENSES)) {
    assert.ok(fs.existsSync(path.join(__dirname, '..', fichier)), `dispense obsolète : ${fichier}`);
  }
});
