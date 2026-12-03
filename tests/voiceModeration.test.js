/**
 * Modération vocale (`/voc …`) : mute serveur, sourdine, déplacement,
 * déconnexion — vérifications (connexion, hiérarchie, état déjà appliqué)
 * et regroupement slash.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { Collection } = require('discord.js');

const voiceService = require('../services/moderation/voiceModerationService');
const permissions = require('../config/permissions');
const { collectCommands } = require('../services/audit/commandParityService');
const { buildSlashDefinitions } = require('../utils/helpers/slashBuilder');
const { slashPath } = require('../utils/helpers/slashGroups');

const role = (position) => ({ highest: { position } });

/** Contexte d'un modérateur (rang 10) sur un serveur où le bot est au rang 20. */
function fakeCtx() {
  return {
    user: { id: 'mod', tag: 'Mod#0001' },
    client: { user: { id: 'bot' } },
    member: { id: 'mod', roles: role(10) },
    // Champs lus par le journal de modération (recalcul de la réputation du
    // serveur) ; aucun salon de logs configuré → rien n'est envoyé.
    guild: {
      id: 'g-voice',
      name: 'Test',
      ownerId: 'owner',
      createdTimestamp: Date.now() - 86400000,
      memberCount: 1,
      members: { me: { roles: role(20) }, cache: new Collection() },
      channels: { cache: new Collection() },
    },
  };
}

/** Membre cible (rang 1), connecté au salon `voice-1` sauf `connected: false`. */
function fakeMember({ connected = true, serverMute = false, serverDeaf = false, fail = false } = {}) {
  const calls = [];
  const act = (name) => async (...args) => {
    if (fail) throw new Error('API');
    calls.push([name, ...args]);
  };
  return {
    calls,
    id: 'target',
    user: { id: 'target', tag: 'Cible#0001', displayAvatarURL: () => null },
    roles: role(1),
    voice: {
      channel: connected ? { id: 'voice-1' } : null,
      channelId: connected ? 'voice-1' : null,
      serverMute,
      serverDeaf,
      setMute: act('setMute'),
      setDeaf: act('setDeaf'),
      setChannel: act('setChannel'),
      disconnect: act('disconnect'),
    },
  };
}

const voiceChannel = (id) => ({ id, isVoiceBased: () => true });

test('mute / unmute : bascule native, état déjà appliqué refusé', async () => {
  const member = fakeMember();
  const ok = await voiceService.setMute(fakeCtx(), member, true, 'Bruit');
  assert.ok(ok.ok, ok.message);
  assert.equal(member.calls[0][0], 'setMute');
  assert.equal(member.calls[0][1], true);

  const already = await voiceService.setMute(fakeCtx(), fakeMember({ serverMute: true }), true, 'x');
  assert.equal(already.ok, false);
  const notMuted = await voiceService.setMute(fakeCtx(), fakeMember(), false, 'x');
  assert.equal(notMuted.ok, false);
  const unmute = await voiceService.setMute(fakeCtx(), fakeMember({ serverMute: true }), false, 'x');
  assert.ok(unmute.ok);
});

test('deafen / undeafen : sourdine native', async () => {
  const member = fakeMember();
  assert.ok((await voiceService.setDeaf(fakeCtx(), member, true, 'x')).ok);
  assert.deepEqual(member.calls[0].slice(0, 2), ['setDeaf', true]);
  assert.ok((await voiceService.setDeaf(fakeCtx(), fakeMember({ serverDeaf: true }), false, 'x')).ok);
  assert.equal((await voiceService.setDeaf(fakeCtx(), fakeMember({ serverDeaf: true }), true, 'x')).ok, false);
});

test('membre non connecté en vocal : refus explicite, aucune action', async () => {
  const member = fakeMember({ connected: false });
  for (const result of [
    await voiceService.setMute(fakeCtx(), member, true, 'x'),
    await voiceService.setDeaf(fakeCtx(), member, true, 'x'),
    await voiceService.move(fakeCtx(), member, voiceChannel('voice-2'), 'x'),
    await voiceService.disconnect(fakeCtx(), member, 'x'),
  ]) {
    assert.equal(result.ok, false);
    assert.ok(result.message.includes('Cible#0001'), result.message);
  }
  assert.equal(member.calls.length, 0);
});

test('hiérarchie : un membre de rang supérieur ou égal est protégé', async () => {
  const member = fakeMember();
  member.roles = role(15);
  const result = await voiceService.disconnect(fakeCtx(), member, 'x');
  assert.equal(result.ok, false);
  assert.equal(member.calls.length, 0);
});

test('move : salon vocal requis, salon actuel refusé, déplacement natif', async () => {
  const notVoice = await voiceService.move(fakeCtx(), fakeMember(), { id: 'text', isVoiceBased: () => false }, 'x');
  assert.equal(notVoice.ok, false);
  const same = await voiceService.move(fakeCtx(), fakeMember(), voiceChannel('voice-1'), 'x');
  assert.equal(same.ok, false);

  const member = fakeMember();
  const ok = await voiceService.move(fakeCtx(), member, voiceChannel('voice-2'), 'Isolement');
  assert.ok(ok.ok, ok.message);
  assert.equal(member.calls[0][0], 'setChannel');
  assert.equal(member.calls[0][1].id, 'voice-2');
});

test('disconnect : déconnexion native ; échec API rapporté proprement', async () => {
  const member = fakeMember();
  assert.ok((await voiceService.disconnect(fakeCtx(), member, 'x')).ok);
  assert.equal(member.calls[0][0], 'disconnect');
  const failed = await voiceService.disconnect(fakeCtx(), fakeMember({ fail: true }), 'x');
  assert.equal(failed.ok, false);
});

test('permissions : chaque action exige la permission Discord qui la gouverne', () => {
  const expected = {
    vocmute: 'MuteMembers',
    vocunmute: 'MuteMembers',
    vocdeafen: 'DeafenMembers',
    vocundeafen: 'DeafenMembers',
    vocmove: 'MoveMembers',
    vocdisconnect: 'MoveMembers',
  };
  const { PermissionsBitField } = require('discord.js');
  for (const [name, perm] of Object.entries(expected)) {
    assert.deepEqual(new PermissionsBitField(permissions[name].user).toArray(), [perm], `${name} (auteur)`);
    assert.deepEqual(new PermissionsBitField(permissions[name].bot).toArray(), [perm], `${name} (bot)`);
  }
});

test('slash : les six commandes sont des sous-commandes de /voc', () => {
  const commands = collectCommands().map((e) => e.command);
  const voc = commands.filter((c) => c.category === 'voiceModeration');
  assert.equal(voc.length, 6);
  assert.deepEqual(voc.map(slashPath).sort(), [
    'voc deafen',
    'voc disconnect',
    'voc move',
    'voc mute',
    'voc undeafen',
    'voc unmute',
  ]);
  const parent = buildSlashDefinitions(commands).find((d) => d.name === 'voc');
  assert.equal(parent.options.length, 6);
  // Permissions différentes selon la sous-commande : parente visible, contrôle à l'exécution.
  assert.equal(parent.default_member_permissions ?? null, null);
});
