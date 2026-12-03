/**
 * Configuration automatique (`start`) : contenu des niveaux, application
 * additive et idempotente, tolérance aux permissions manquantes.
 * Les données sont isolées (tests/helpers/isolateData.js).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { Collection, ChannelType, PermissionsBitField } = require('discord.js');

const setupLevels = require('../utils/constants/setupLevels');
const logCategories = require('../utils/constants/logCategories');
const setupService = require('../services/setup/setupService');
const logService = require('../services/logs/logService');
const protectionService = require('../services/protections/protectionService');
const antipubService = require('../services/antipub/antipubService');
const antisensitiveService = require('../services/antisensitive/antisensitiveService');
const { buildSlashDefinitions } = require('../utils/helpers/slashBuilder');
const start = require('../commands/administration/start');

const { STATUS } = setupService;
const USER = { id: 'admin-1', tag: 'Admin#0001', displayAvatarURL: () => null };

/**
 * Faux serveur : création de salons réelle (en mémoire), permissions du bot
 * configurables. `botPerms` : permissions accordées au bot (défaut : toutes).
 */
let guildCounter = 0;
function fakeGuild({ botPerms = null, systemChannel = false } = {}) {
  guildCounter += 1;
  const cache = new Collection();
  const sent = [];
  let next = 0;
  const granted = botPerms === null ? null : new PermissionsBitField(botPerms);
  const guild = {
    id: `g-setup-${guildCounter}`,
    name: 'Serveur de test',
    roles: {
      everyone: { id: 'everyone' },
      cache: new Collection(),
      async create(options) {
        next += 1;
        const role = { id: `r${next}`, name: options.name };
        guild.roles.cache.set(role.id, role);
        return role;
      },
    },
    members: {
      me: {
        id: 'bot',
        permissions: {
          missing: (perms) => (granted ? granted.missing(perms) : []),
        },
      },
    },
    channels: {
      cache,
      async create(options) {
        next += 1;
        const channel = {
          id: `c${next}`,
          name: options.name,
          type: options.type,
          parentId: options.parent ?? null,
          send: async (payload) => sent.push({ channel: options.name, payload }),
        };
        cache.set(channel.id, channel);
        return channel;
      },
    },
  };
  if (systemChannel) {
    const general = { id: 'sys', name: 'général', type: ChannelType.GuildText, send: async () => {} };
    cache.set(general.id, general);
    guild.systemChannel = general;
  }
  return { guild, sent };
}

const textChannels = (guild) => [...guild.channels.cache.values()].filter((c) => c.type === ChannelType.GuildText);

test('niveaux : cumulatifs (chaque niveau inclut le précédent)', () => {
  const [low, medium, high] = ['low', 'medium', 'high'].map((k) => setupLevels[k]);
  for (const [lower, upper] of [[low, medium], [medium, high]]) {
    for (const key of lower.logs) assert.ok(upper.logs.includes(key), `${key} conservé`);
    for (const key of lower.protections) assert.ok(upper.protections.includes(key), `${key} conservé`);
    assert.ok(upper.protections.length > lower.protections.length, 'le niveau supérieur ajoute des protections');
  }
  for (const level of Object.values(setupLevels)) {
    for (const key of level.logs) assert.ok(logCategories[key], `catégorie de logs ${key} connue`);
    for (const key of level.protections) assert.ok(setupService.PROTECTIONS[key], `protection ${key} gérée`);
  }
});

test('resolveLevel : casse libre, valeur inconnue refusée', () => {
  assert.equal(setupService.resolveLevel('High'), 'high');
  assert.equal(setupService.resolveLevel(' low '), 'low');
  assert.equal(setupService.resolveLevel('ultra'), null);
  assert.equal(setupService.resolveLevel(undefined), null);
});

test('describeLevel : libellés issus des locales (aucune clé brute)', () => {
  for (const level of Object.keys(setupLevels)) {
    const { logs, protections } = setupService.describeLevel(level);
    assert.equal(logs.length, setupLevels[level].logs.length);
    for (const label of protections) assert.ok(!label.startsWith('setup.'), label);
  }
});

test('low : salons de logs créés et anti-spam activé', async () => {
  const { guild } = fakeGuild();
  const result = await setupService.applyLevel(guild, 'low', USER);

  assert.equal(result.counts[STATUS.FAILED], 0);
  assert.equal(result.counts[STATUS.SKIPPED], 0);
  const names = textChannels(guild).map((c) => c.name).sort();
  assert.deepEqual(names, setupLevels.low.logs.map((k) => logCategories[k].channelName).sort());
  for (const key of setupLevels.low.logs) assert.ok(logService.isEnabled(guild.id, key));
  assert.ok(protectionService.isEnabled(guild.id, 'antispam'));
  // Hors du niveau : rien d'autre n'est activé.
  assert.ok(!protectionService.isEnabled(guild.id, 'antilink'));
  assert.ok(!antipubService.isEnabled(guild.id));
});

test('high : toutes les protections activées, 7 salons de logs', async () => {
  const { guild } = fakeGuild();
  const result = await setupService.applyLevel(guild, 'high', USER);

  assert.equal(result.steps.length, 1 + setupLevels.high.protections.length + setupLevels.high.modules.length);
  assert.ok(result.steps.every((s) => s.status === STATUS.DONE), JSON.stringify(result.steps));
  // 7 salons de logs + #bienvenue + #vérification.
  assert.equal(textChannels(guild).length, Object.keys(logCategories).length + 2);
  for (const type of ['antispam', 'antilink', 'antibot']) assert.ok(protectionService.isEnabled(guild.id, type));
  assert.ok(antipubService.isEnabled(guild.id));
  assert.ok(antisensitiveService.isEnabled(guild.id));
});

test('idempotent : relancer ne recrée rien et signale « déjà actif »', async () => {
  const { guild } = fakeGuild();
  await setupService.applyLevel(guild, 'medium', USER);
  const channelsBefore = guild.channels.cache.size;

  const again = await setupService.applyLevel(guild, 'medium', USER);
  assert.equal(guild.channels.cache.size, channelsBefore, 'aucun salon en double');
  assert.ok(again.steps.every((s) => s.status === STATUS.ALREADY), JSON.stringify(again.steps));
});

test('additif : un niveau inférieur ne désactive rien', async () => {
  const { guild } = fakeGuild();
  await setupService.applyLevel(guild, 'high', USER);
  await setupService.applyLevel(guild, 'low', USER);
  assert.ok(protectionService.isEnabled(guild.id, 'antilink'));
  assert.ok(antisensitiveService.isEnabled(guild.id));
  for (const key of Object.keys(logCategories)) assert.ok(logService.isEnabled(guild.id, key));
});

test('sans « Gérer les salons » : logs ignorés, protections appliquées quand même', async () => {
  const { guild } = fakeGuild({ botPerms: [] });
  const result = await setupService.applyLevel(guild, 'medium', USER);

  const logs = result.steps[0];
  assert.equal(logs.status, STATUS.SKIPPED);
  assert.ok(logs.detail.includes('Gérer les salons'), logs.detail);
  assert.equal(guild.channels.cache.size, 0, 'aucun salon créé');
  assert.ok(protectionService.isEnabled(guild.id, 'antispam'));
  assert.ok(antipubService.isEnabled(guild.id));
});

test('protection active sans moyen d’agir : avertissement explicite', async () => {
  // Gérer les salons accordé (logs OK), mais pas Gérer les messages.
  const { guild } = fakeGuild({ botPerms: ['ManageChannels'] });
  const result = await setupService.applyLevel(guild, 'low', USER);
  const antispam = result.steps.find((s) => s.label.includes('Anti-spam'));
  assert.equal(antispam.status, STATUS.DONE);
  assert.ok(antispam.detail?.includes('Gérer les messages'), antispam.detail);
});

test('une erreur de journalisation ne compte pas comme un échec d’activation', async () => {
  const { guild } = fakeGuild();
  // Utilisateur incomplet : la construction de l'embed de log lève une erreur,
  // alors que l'activation, elle, est déjà persistée.
  const brokenUser = { id: 'admin-2', tag: 'Admin#0002' };
  const result = await setupService.applyLevel(guild, 'medium', brokenUser);
  for (const step of result.steps.slice(1)) assert.equal(step.status, STATUS.DONE, `${step.label} : ${step.detail}`);
  assert.ok(antipubService.isEnabled(guild.id));
});

test('journalisation : la configuration est consignée dans les logs de modération', async () => {
  const { guild, sent } = fakeGuild();
  await setupService.applyLevel(guild, 'low', USER);
  assert.ok(sent.some((s) => s.channel === logCategories.moderation.channelName), 'résumé envoyé dans moderation-logs');
});

test('commande : slash valide (choix low/medium/high) et parité préservée', () => {
  const [definition] = buildSlashDefinitions([{ ...start, category: 'administration' }]);
  assert.equal(definition.name, 'start');
  assert.deepEqual(definition.options[0].choices.map((c) => c.value), ['low', 'medium', 'high']);
  assert.equal(definition.options[0].required, false);
});

test('commande : seul l’auteur peut piloter l’assistant', async () => {
  const replies = [];
  const interaction = {
    customId: 'start:confirm:high:author-id',
    user: { id: 'intrus' },
    inCachedGuild: () => true,
    member: { permissions: { has: () => true } },
    reply: async (payload) => replies.push(payload),
    update: async () => assert.fail('aucune mise à jour pour un intrus'),
  };
  await start.handleComponent(interaction);
  assert.equal(replies.length, 1);
});

// --- Modules d'accueil du niveau high (bienvenue + captcha) ---
const welcomeService = require('../services/welcome/welcomeService');
const captchaService = require('../services/captcha/captchaService');

const stepOf = (result, word) => result.steps.find((s) => s.label.includes(word));

test('high : bienvenue dans #bienvenue créé, captcha avec #vérification et rôle « Vérifié »', async () => {
  const { guild } = fakeGuild();
  const result = await setupService.applyLevel(guild, 'high', USER);

  const welcome = welcomeService.getConfig(guild.id);
  assert.ok(welcome.enabled);
  assert.equal(guild.channels.cache.get(welcome.channelId).name, 'bienvenue');

  const captcha = captchaService.getConfig(guild.id);
  assert.ok(captcha.enabled);
  assert.equal(guild.channels.cache.get(captcha.channelId).name, 'vérification');
  assert.equal(guild.roles.cache.get(captcha.verifiedRoleId).name, 'Vérifié');
  assert.equal(stepOf(result, 'Captcha').status, STATUS.DONE);
});

test('bienvenue : le salon système du serveur est réutilisé (aucun salon créé)', async () => {
  const { guild } = fakeGuild({ systemChannel: true });
  await setupService.applyLevel(guild, 'high', USER);
  assert.equal(welcomeService.getConfig(guild.id).channelId, 'sys');
  assert.ok(!textChannels(guild).some((c) => c.name === 'bienvenue'));
});

test('captcha : salon et rôle existants du même nom réutilisés, relance idempotente', async () => {
  const { guild } = fakeGuild();
  await guild.roles.create({ name: 'Vérifié' });
  await setupService.applyLevel(guild, 'high', USER);
  assert.equal(guild.roles.cache.filter((r) => r.name === 'Vérifié').size, 1, 'rôle existant réutilisé');

  const channels = guild.channels.cache.size;
  const again = await setupService.applyLevel(guild, 'high', USER);
  assert.equal(guild.channels.cache.size, channels);
  assert.equal(stepOf(again, 'Captcha').status, STATUS.ALREADY);
  assert.equal(stepOf(again, 'bienvenue').status, STATUS.ALREADY);
});

test('captcha sans « Gérer les rôles » : ignoré, rien de créé, bienvenue appliquée', async () => {
  const { guild } = fakeGuild({ botPerms: ['ManageChannels'] });
  const result = await setupService.applyLevel(guild, 'high', USER);
  const captcha = stepOf(result, 'Captcha');
  assert.equal(captcha.status, STATUS.SKIPPED);
  assert.ok(captcha.detail.includes('Gérer les rôles'), captcha.detail);
  assert.equal(guild.roles.cache.size, 0);
  assert.ok(!captchaService.getConfig(guild.id).enabled);
  assert.equal(stepOf(result, 'bienvenue').status, STATUS.DONE);
});

test('low / medium : ni bienvenue ni captcha', async () => {
  const { guild } = fakeGuild();
  await setupService.applyLevel(guild, 'medium', USER);
  assert.ok(!welcomeService.getConfig(guild.id).enabled);
  assert.ok(!captchaService.getConfig(guild.id).enabled);
});
