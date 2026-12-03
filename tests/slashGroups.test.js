/**
 * Regroupement slash : la limite Discord de 100 commandes de premier niveau
 * ne doit jamais être dépassée (sinon tout l'enregistrement slash échoue,
 * DiscordAPIError[30032]).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { Collection } = require('discord.js');

const { collectCommands, auditCommands } = require('../services/audit/commandParityService');
const { buildSlashDefinitions } = require('../utils/helpers/slashBuilder');
const {
  MAX_TOP_LEVEL,
  MAX_SUBCOMMANDS,
  slashGroupOf,
  subcommandName,
  slashPath,
  resolveSlashCommand,
} = require('../utils/helpers/slashGroups');

const projectCommands = collectCommands().map((entry) => entry.command);

const TICKETS = { category: 'tickets' };
const fake = (name, extra = {}) => ({
  name,
  description: `Commande ${name}`,
  usage: name,
  examples: [name],
  execute() {},
  ...extra,
});

test('projet : la liste envoyée à Discord respecte la limite de 100', () => {
  const definitions = buildSlashDefinitions(projectCommands);
  assert.ok(definitions.length <= MAX_TOP_LEVEL, `${definitions.length} > ${MAX_TOP_LEVEL}`);
  assert.equal(new Set(definitions.map((d) => d.name)).size, definitions.length, 'noms uniques');
});

test('projet : toutes les commandes owner deviennent des sous-commandes de /owner', () => {
  const owners = projectCommands.filter((c) => c.ownerOnly);
  const definitions = buildSlashDefinitions(projectCommands);
  const parent = definitions.find((d) => d.name === 'owner');

  assert.ok(parent, '/owner existe');
  assert.equal(parent.default_member_permissions, '0', '/owner masquée aux membres');
  assert.ok(parent.options.length <= MAX_SUBCOMMANDS);
  assert.deepEqual(parent.options.map((o) => o.name).sort(), owners.map((c) => c.name).sort());
  // Aucune commande owner ne reste au premier niveau.
  for (const command of owners) assert.ok(!definitions.some((d) => d.name === command.name));
});

test('sous-commande : options identiques à la définition autonome', () => {
  const command = fake('cible', {
    ownerOnly: true,
    args: [
      { name: 'membre', type: 'user', description: 'Membre', required: true },
      { name: 'nombre', type: 'integer', description: 'Nombre', min: 1, max: 5 },
    ],
  });
  const [parent] = buildSlashDefinitions([command]);
  const sub = parent.options[0];
  assert.equal(sub.name, 'cible');
  assert.deepEqual(sub.options.map((o) => [o.name, o.required]), [['membre', true], ['nombre', false]]);
  assert.equal(sub.options[1].min_value, 1);
});

test('projet : toutes les commandes de tickets deviennent des sous-commandes de /ticket', () => {
  const tickets = projectCommands.filter((c) => c.category === 'tickets');
  const definitions = buildSlashDefinitions(projectCommands);
  const parent = definitions.find((d) => d.name === 'ticket');

  assert.ok(parent, '/ticket existe');
  assert.equal(parent.options.length, tickets.length);
  assert.ok(parent.options.length <= MAX_SUBCOMMANDS);
  const subs = parent.options.map((o) => o.name);
  for (const expected of ['show', 'close', 'claim', 'info', 'category', 'panel', 'stats']) {
    assert.ok(subs.includes(expected), `/ticket ${expected}`);
  }
  // Des sous-commandes sont ouvertes à tous : la parente ne doit pas être masquée.
  assert.equal(parent.default_member_permissions ?? null, null);
  for (const command of tickets) assert.ok(!definitions.some((d) => d.name === command.name && d.name !== 'ticket'));
  // ticketsnipe relève du snipe : il reste au premier niveau.
  assert.ok(!subs.includes('snipe'));
  assert.ok(definitions.some((d) => d.name === 'ticketsnipe'));
});

test('slashPath / subcommandName : forme tapée par l’utilisateur', () => {
  assert.equal(slashPath(fake('ban')), 'ban');
  assert.equal(slashPath(fake('addowner', { ownerOnly: true })), 'owner addowner');
  assert.equal(slashPath(fake('ticketclose', TICKETS)), 'ticket close');
  assert.equal(slashPath(fake('ticket', TICKETS)), 'ticket show');
  assert.equal(subcommandName(fake('ticketstats', TICKETS)), 'stats');
  assert.equal(slashGroupOf(fake('ban')), null);
  assert.equal(slashGroupOf(fake('ticketsnipe', { category: 'snipe' })), null);
});

test('resolveSlashCommand : premier niveau, sous-commande, intrus refusé', () => {
  const ban = fake('ban');
  const addowner = fake('addowner', { ownerOnly: true });
  const ticket = fake('ticket', TICKETS);
  const ticketclose = fake('ticketclose', TICKETS);
  const commands = new Collection([
    ['ban', ban],
    ['addowner', addowner],
    ['ticket', ticket],
    ['ticketclose', ticketclose],
  ]);
  const interaction = (commandName, sub = null) => ({
    commandName,
    client: { commands },
    options: { getSubcommand: () => sub },
  });

  assert.equal(resolveSlashCommand(interaction('ban')), ban);
  assert.equal(resolveSlashCommand(interaction('owner', 'addowner')), addowner);
  assert.equal(resolveSlashCommand(interaction('ticket', 'close')), ticketclose);
  assert.equal(resolveSlashCommand(interaction('ticket', 'show')), ticket);
  // Une commande publique ne peut pas être atteinte via /owner.
  assert.equal(resolveSlashCommand(interaction('owner', 'ban')), undefined);
  assert.equal(resolveSlashCommand(interaction('owner')), undefined);
  // Une commande regroupée n'existe plus au premier niveau.
  assert.equal(resolveSlashCommand(interaction('ticketclose')), undefined);
});

test('audit : deux commandes produisant la même sous-commande = critique', () => {
  const entries = [
    { command: fake('ticket', TICKETS), category: 'tickets' }, // → /ticket show
    { command: fake('ticketshow', TICKETS), category: 'tickets' }, // → /ticket show
  ];
  const report = auditCommands(entries);
  assert.ok(report.issues.some((it) => it.code === 'slash-subcommand-dup' && it.severity === 'critical'));
});

test('audit : une commande homonyme de sa propre parente est permise', () => {
  const entries = [
    { command: fake('ticket', TICKETS), category: 'tickets' },
    { command: fake('ticketclose', TICKETS), category: 'tickets' },
  ];
  const report = auditCommands(entries);
  assert.ok(!report.issues.some((it) => it.code === 'slash-group-clash'));
});

test('audit : plus de 100 commandes de premier niveau = critique', () => {
  const entries = Array.from({ length: MAX_TOP_LEVEL + 1 }, (_, i) => ({ command: fake(`cmd${i}`), category: 'x' }));
  const report = auditCommands(entries);
  assert.ok(report.issues.some((it) => it.code === 'slash-limit' && it.severity === 'critical'));
});

test('audit : une parente de plus de 25 sous-commandes = critique', () => {
  const entries = Array.from({ length: MAX_SUBCOMMANDS + 1 }, (_, i) => ({
    command: fake(`own${i}`, { ownerOnly: true }),
    category: 'owner',
  }));
  const report = auditCommands(entries);
  assert.ok(report.issues.some((it) => it.code === 'slash-group-size' && it.severity === 'critical'));
});

test('audit : une commande nommée comme une parente = critique', () => {
  const entries = [
    { command: fake('owner'), category: 'x' },
    { command: fake('addowner', { ownerOnly: true }), category: 'owner' },
  ];
  const report = auditCommands(entries);
  assert.ok(report.issues.some((it) => it.code === 'slash-group-clash'));
});
