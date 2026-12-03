/**
 * Chargeur d'événements : parcourt récursivement events/<famille>/ et
 * enregistre chaque écouteur sur le client. Chaque fichier exporte
 * { name, once?, execute } ou un tableau d'écouteurs de la même famille
 * (ex. : channelCreate + channelUpdate + channelDelete).
 */
const fs = require('node:fs');
const path = require('node:path');

const EVENTS_DIR = path.join(__dirname, '..', '..', 'events');

function loadEvents(client) {
  if (!fs.existsSync(EVENTS_DIR)) return;

  // 1) Collecte de tous les écouteurs déclarés.
  const events = [];
  for (const family of fs.readdirSync(EVENTS_DIR)) {
    const familyDir = path.join(EVENTS_DIR, family);
    if (!fs.statSync(familyDir).isDirectory()) continue;

    for (const file of fs.readdirSync(familyDir).filter((f) => f.endsWith('.js'))) {
      const exported = require(path.join(familyDir, file));
      const definitions = Array.isArray(exported) ? exported : [exported];

      for (const event of definitions) {
        if (!event?.name || typeof event.execute !== 'function') {
          console.warn(`[events] Fichier ignoré (name/execute manquant) : ${family}/${file}`);
          continue;
        }
        events.push(event);
      }
    }
  }

  // 2) Plafond d'EventEmitter. Plusieurs familles écoutent volontairement le
  // même événement (une vingtaine pour `clientReady` : chaque module démarre
  // son service) — ce n'est pas une fuite. Le plafond est relevé **avant**
  // l'enregistrement au nombre exact d'écouteurs déclarés : l'avertissement
  // `MaxListenersExceededWarning` ne signale plus qu'un écouteur ajouté
  // ensuite, hors chargeur (vraie fuite potentielle).
  const perEvent = new Map();
  for (const event of events) {
    perEvent.set(event.name, (perEvent.get(event.name) ?? 0) + 1);
  }
  // Les écouteurs déjà présents (ajoutés par discord.js lui-même) comptent aussi.
  const needed = Math.max(0, ...[...perEvent].map(([name, n]) => n + client.listenerCount(name)));
  if (needed > client.getMaxListeners()) client.setMaxListeners(needed);

  // 3) Enregistrement.
  for (const event of events) {
    client[event.once ? 'once' : 'on'](event.name, (...args) => event.execute(...args));
  }

  console.log(`[events] ${events.length} événement(s) chargé(s).`);
}

module.exports = { loadEvents };
