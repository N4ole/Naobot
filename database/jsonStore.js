/**
 * Stockage clé/valeur persisté en JSON sur disque.
 *
 * Les données vivent en mémoire après le premier chargement ; les écritures
 * sont **regroupées et asynchrones**.
 *
 * Pourquoi : `set()` réécrivait l'intégralité du fichier en **synchrone**. Sur
 * le chemin le plus chaud du bot — l'XP par message, qui appelle `saveUser` à
 * chaque message — un `levels.json` de 20 Mo bloquait la boucle d'événements
 * 88 ms par message. Au-delà d'une dizaine de messages par seconde, plus
 * aucune interaction Discord ne pouvait être accusée dans les 3 secondes
 * imparties : Discord affichait « L'application n'a pas répondu » alors que la
 * commande s'exécutait bel et bien (`DiscordAPIError[10062]` à la réponse).
 *
 * Garanties conservées :
 *  - **lecture cohérente** : la mémoire fait foi, et une seconde instance
 *    ouverte sur le même fichier vide d'abord les écritures en attente ;
 *  - **écriture atomique** : fichier temporaire puis renommage ;
 *  - **aucune perte à l'arrêt propre** : vidage synchrone sur `exit`, `SIGINT`
 *    et `SIGTERM`.
 *
 * Seul compromis assumé : un arrêt **brutal** (SIGKILL, coupure de courant)
 * perd au plus `FLUSH_DELAY_MS` d'écritures.
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

/** Fenêtre de regroupement : N écritures rapprochées = un seul enregistrement. */
const FLUSH_DELAY_MS = 100;

/**
 * Instances par fichier. Sert à **coordonner les vidages**, pas à partager
 * l'état : `services/backup/botConfigBackup` ouvre sa propre instance sur des
 * fichiers déjà gérés par un repository, et lirait sinon une version périmée.
 */
const instancesParFichier = new Map();

/** Toutes les instances vivantes, pour le vidage à l'arrêt du processus. */
const instances = new Set();

/** Suffixe unique par écriture : deux enregistrements ne se marchent pas dessus. */
let compteurTemporaire = 0;

class JsonStore {
  /**
   * @param {string} filePath - Chemin du fichier JSON.
   * @param {{ flushDelayMs?: number }} [options]
   */
  constructor(filePath, { flushDelayMs = FLUSH_DELAY_MS } = {}) {
    this.filePath = path.resolve(filePath);
    this.flushDelayMs = flushDelayMs;
    this.data = null;
    /** Des modifications attendent d'être écrites. */
    this.dirty = false;
    /** Minuteur de regroupement en cours, s'il y en a un. */
    this.timer = null;
    /** Enregistrement asynchrone en vol, pour sérialiser les écritures. */
    this.writing = null;

    if (!instancesParFichier.has(this.filePath)) instancesParFichier.set(this.filePath, new Set());
    instancesParFichier.get(this.filePath).add(this);
    instances.add(this);
    brancherArret();
  }

  load() {
    if (this.data !== null) return;
    // Une autre instance peut détenir des écritures non encore enregistrées
    // sur ce fichier : les vider avant de lire le disque.
    for (const autre of instancesParFichier.get(this.filePath)) {
      if (autre !== this) autre.flushSync();
    }
    try {
      this.data = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
    } catch {
      this.data = {};
    }
  }

  /**
   * @param {string} key
   * @param {*} [fallback]
   */
  get(key, fallback = undefined) {
    this.load();
    return key in this.data ? this.data[key] : fallback;
  }

  /**
   * @param {string} key
   * @param {*} value
   */
  set(key, value) {
    this.load();
    this.data[key] = value;
    this.scheduleFlush();
  }

  /** @returns {Record<string, *>} copie de toutes les paires clé/valeur */
  all() {
    this.load();
    return { ...this.data };
  }

  /** Planifie un enregistrement groupé. */
  scheduleFlush() {
    this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      // Rien à attendre ici : l'échec est journalisé et réessayé.
      this.flush().catch(() => null);
    }, this.flushDelayMs);
    // Une écriture en attente ne doit jamais retenir le processus en vie : le
    // vidage à l'arrêt s'en charge.
    this.timer.unref?.();
  }

  /** Contenu à écrire, sérialisé depuis l'état courant. */
  serialize() {
    return JSON.stringify(this.data, null, 2);
  }

  /** Chemin temporaire unique pour un enregistrement. */
  tempPath() {
    compteurTemporaire += 1;
    return `${this.filePath}.${process.pid}.${compteurTemporaire}.tmp`;
  }

  /**
   * Enregistrement **asynchrone** : la boucle d'événements reste libre pendant
   * l'écriture disque. Les appels concurrents sont sérialisés ; les
   * modifications arrivées pendant une écriture sont reprises aussitôt après.
   * @returns {Promise<void>}
   */
  async flush() {
    if (this.writing) return this.writing;
    if (!this.dirty) return undefined;
    this.writing = this.writeUntilClean();
    try {
      await this.writing;
    } finally {
      this.writing = null;
    }
    return undefined;
  }

  /** Boucle d'écriture : s'arrête quand plus rien n'est en attente. */
  async writeUntilClean() {
    while (this.dirty) {
      this.dirty = false;
      const contenu = this.serialize();
      const temporaire = this.tempPath();
      try {
        await fsp.mkdir(path.dirname(this.filePath), { recursive: true });
        await fsp.writeFile(temporaire, contenu);
        await fsp.rename(temporaire, this.filePath);
      } catch (error) {
        // L'état reste en mémoire : il sera réécrit au prochain
        // enregistrement. Pas de nouvelle tentative immédiate, qui tournerait
        // en boucle serrée si le disque est en faute.
        this.dirty = true;
        await fsp.rm(temporaire, { force: true }).catch(() => null);
        console.error(`[jsonStore] Échec d'écriture de ${this.filePath} : ${error.message}`);
        return;
      }
    }
  }

  /**
   * Enregistrement **synchrone** immédiat. Réservé aux cas où l'on ne peut
   * pas attendre : arrêt du processus, et lecture par une autre instance.
   */
  flushSync() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.dirty) return;
    this.dirty = false;
    const temporaire = this.tempPath();
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(temporaire, this.serialize());
      fs.renameSync(temporaire, this.filePath);
    } catch (error) {
      this.dirty = true;
      try { fs.rmSync(temporaire, { force: true }); } catch { /* rien à faire */ }
      console.error(`[jsonStore] Échec d'écriture de ${this.filePath} : ${error.message}`);
    }
  }

  /** Compatibilité : point d'entrée historique, désormais asynchrone. */
  save() {
    this.scheduleFlush();
  }
}

/** Vide toutes les instances, en synchrone (arrêt du processus). */
function flushAllSync() {
  for (const store of instances) store.flushSync();
}

let arretBranche = false;

/**
 * Branche le vidage à l'arrêt. `exit` ne suffit pas : sans gestionnaire,
 * SIGTERM termine le processus **sans** exécuter les gestionnaires `exit`, et
 * les écritures en attente seraient perdues.
 */
function brancherArret() {
  if (arretBranche) return;
  arretBranche = true;
  process.on('exit', flushAllSync);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      flushAllSync();
      process.exit(signal === 'SIGINT' ? 130 : 143);
    });
  }
}

module.exports = { JsonStore, flushAllSync, FLUSH_DELAY_MS };
