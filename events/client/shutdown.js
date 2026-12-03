/**
 * Au démarrage : branche l'arrêt propre (services/system/shutdownService) et
 * y déclare la fermeture de la passerelle Discord. Les autres modules (web,
 * journal système) déclarent leurs propres tâches.
 */
const { Events } = require('discord.js');
const shutdownService = require('../../services/system/shutdownService');

module.exports = {
  name: Events.ClientReady,
  once: true,
  execute(client) {
    shutdownService.onShutdown('discord', () => client.destroy());
    shutdownService.install();
  },
};
