/**
 * Arrêt propre du processus (SIGTERM de Docker/systemd, Ctrl+C).
 *
 * Pourquoi un service dédié ? Dès qu'un module écoute SIGINT/SIGTERM, Node
 * **cesse de quitter tout seul** sur ce signal. Avant ce service, le journal
 * système interceptait le signal pour noter l'arrêt… et le bot continuait de
 * tourner : `docker stop` attendait 10 s puis le tuait (SIGKILL) — passerelle
 * Discord non fermée, dernières écritures SQLite potentiellement perdues.
 *
 * Fonctionnement : les modules déclarent leurs **tâches d'arrêt**
 * (`onShutdown`), exécutées dans l'ordre d'enregistrement, chacune isolée
 * (une tâche qui échoue n'empêche pas les suivantes). La base SQLite est
 * fermée en **dernier** (après toutes les tâches, qui peuvent encore écrire),
 * puis le processus quitte. Un délai maximal (`TIMEOUT_MS`) garantit la sortie
 * même si une tâche reste bloquée.
 *
 * Un seul arrêt par processus : un second signal (ex. : Ctrl+C reçu à la fois
 * par le lanceur scripts/start.js et par le bot) est ignoré.
 */
const { closeDatabase } = require('../../database/sqlite');

/** Délai maximal de l'arrêt, sous le délai de grâce de Docker (10 s). */
const TIMEOUT_MS = 8000;

const SIGNALS = ['SIGINT', 'SIGTERM'];

/** @type {{ name: string, task: (reason: string) => (void|Promise<void>) }[]} */
const tasks = [];
let installed = false;
let running = null;

/**
 * Déclare une tâche à exécuter à l'arrêt.
 * @param {string} name - Nom affiché en cas d'échec.
 * @param {(reason: string) => (void|Promise<void>)} task
 */
function onShutdown(name, task) {
  tasks.push({ name, task });
}

/**
 * Exécute l'arrêt : tâches, fermeture de la base, sortie.
 * @param {string} reason - Signal ou motif.
 * @param {{ exit?: (code: number) => void, timeoutMs?: number }} [options] - Injection (tests).
 * @returns {Promise<void>}
 */
function shutdown(reason, { exit = process.exit, timeoutMs = TIMEOUT_MS } = {}) {
  if (running) return running;
  console.log(`[arrêt] ${reason} reçu : arrêt propre en cours…`);

  const work = (async () => {
    for (const { name, task } of tasks) {
      try {
        await task(reason);
      } catch (error) {
        console.error(`[arrêt] Tâche « ${name} » en échec :`, error?.message ?? error);
      }
    }
  })();

  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => {
      console.warn(`[arrêt] Délai de ${timeoutMs} ms dépassé : sortie forcée.`);
      resolve();
    }, timeoutMs);
    timer.unref?.();
  });

  running = Promise.race([work, deadline]).then(() => {
    clearTimeout(timer);
    closeDatabase();
    console.log('[arrêt] Terminé.');
    exit(0);
  });
  return running;
}

/** Branche les signaux d'arrêt (une seule fois par processus). */
function install() {
  if (installed) return;
  installed = true;
  for (const signal of SIGNALS) process.on(signal, () => shutdown(signal));
}

/** Réinitialisation (tests uniquement). */
function reset() {
  tasks.length = 0;
  running = null;
}

module.exports = { TIMEOUT_MS, onShutdown, shutdown, install, reset };
