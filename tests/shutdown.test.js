/**
 * Arrêt propre (services/system/shutdownService) : tâches dans l'ordre,
 * isolées, délai maximal, sortie effective, un seul arrêt par processus.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const shutdownService = require('../services/system/shutdownService');

test.beforeEach(() => shutdownService.reset());

test('exécute les tâches dans l’ordre, puis quitte avec le code 0', async () => {
  const order = [];
  let exitCode = null;
  shutdownService.onShutdown('a', (reason) => order.push(`a:${reason}`));
  shutdownService.onShutdown('b', async () => {
    await new Promise((r) => setTimeout(r, 5));
    order.push('b');
  });
  await shutdownService.shutdown('SIGTERM', { exit: (code) => { exitCode = code; } });
  assert.deepEqual(order, ['a:SIGTERM', 'b']);
  assert.equal(exitCode, 0);
});

test('une tâche en échec n’empêche pas les suivantes ni la sortie', async () => {
  let ran = false;
  let exited = false;
  shutdownService.onShutdown('casse', () => { throw new Error('boum'); });
  shutdownService.onShutdown('suite', () => { ran = true; });
  await shutdownService.shutdown('SIGINT', { exit: () => { exited = true; } });
  assert.ok(ran);
  assert.ok(exited);
});

test('tâche bloquée : sortie forcée après le délai', async () => {
  let exited = false;
  shutdownService.onShutdown('bloquée', () => new Promise(() => {}));
  const started = Date.now();
  await shutdownService.shutdown('SIGTERM', { exit: () => { exited = true; }, timeoutMs: 50 });
  assert.ok(exited);
  assert.ok(Date.now() - started < 2000);
});

test('un second signal ne relance pas l’arrêt', async () => {
  let calls = 0;
  let exits = 0;
  shutdownService.onShutdown('unique', () => { calls += 1; });
  const exit = () => { exits += 1; };
  await Promise.all([
    shutdownService.shutdown('SIGINT', { exit }),
    shutdownService.shutdown('SIGINT', { exit }),
  ]);
  assert.equal(calls, 1);
  assert.equal(exits, 1);
});

test('délai par défaut sous le délai de grâce de Docker (10 s)', () => {
  assert.ok(shutdownService.TIMEOUT_MS < 10000);
});
