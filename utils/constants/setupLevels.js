/**
 * Niveaux de la configuration automatique (`start`) — **source unique** de ce
 * que chaque niveau met en place. Les niveaux sont **cumulatifs** : chacun
 * reprend le précédent et y ajoute des éléments.
 *
 *   - `logs` : catégories de logs à activer (clés de utils/constants/logCategories) ;
 *     leurs salons sont créés s'ils n'existent pas (catégorie « Logs » privée).
 *   - `protections` : protections à activer, avec leurs réglages par défaut
 *     (clés gérées par services/setup/setupService : antispam, antilink,
 *     antibot, antipub, antisensitive) ;
 *   - `modules` (facultatif) : modules qui ont besoin d'un salon ou d'un rôle,
 *     trouvés ou créés automatiquement (welcome, captcha).
 *
 * Choix des paliers :
 *   - low : le strict nécessaire pour modérer — journaux de modération, de
 *     sanctions et de protections, anti-spam ;
 *   - medium : journalisation complète, détection des bots et blocage des
 *     invitations Discord (publicité), sans gêner les échanges ordinaires ;
 *   - high : protections les plus strictes — suppression de tous les liens
 *     externes et des contenus sensibles (avec timeout automatique) — plus
 *     l'accueil des arrivants : message de bienvenue et captcha.
 *
 * Ajouter un élément à un niveau = une entrée ici ; la commande, l'aperçu et
 * le rapport le prennent en compte automatiquement.
 */
const logCategories = require('./logCategories');

const ALL_LOGS = Object.keys(logCategories);

const LOW = {
  key: 'low',
  emoji: '🟢',
  logs: ['moderation', 'sanctions', 'protections'],
  protections: ['antispam'],
};

const MEDIUM = {
  key: 'medium',
  emoji: '🟡',
  logs: ALL_LOGS,
  protections: [...LOW.protections, 'antibot', 'antipub'],
};

const HIGH = {
  key: 'high',
  emoji: '🔴',
  logs: ALL_LOGS,
  protections: [...MEDIUM.protections, 'antilink', 'antisensitive'],
  // Modules d'accueil : salon de bienvenue (salon système du serveur, sinon
  // #bienvenue créé) et captcha (#vérification + rôle « Vérifié » créés).
  modules: ['welcome', 'captcha'],
};

/** Niveaux par ordre croissant. */
module.exports = { low: LOW, medium: MEDIUM, high: HIGH };
