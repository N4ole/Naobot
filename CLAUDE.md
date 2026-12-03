# CLAUDE.md — Guide de référence du projet NaoBot

Ce fichier est la **référence principale** pour tout agent IA (et tout
développeur) intervenant sur ce projet. Le respecter avant, pendant et
après chaque modification.

# Projet

**Description** : bot Discord public multi-serveurs nommé **NaoBot**
(Node.js ≥ 22.13, discord.js v14, CommonJS, stockage en fichiers JSON).

**Objectif** : créer un bot Discord complet, modulaire, sécurisé et
évolutif pouvant être utilisé par un grand nombre de serveurs.

# Architecture

Toujours respecter :

- architecture **modulaire** ;
- **séparation stricte des responsabilités** (commande = déclaration +
  délégation ; service = logique métier ; middleware = vérification
  transverse ; repository = persistance) ;
- **un fichier = une fonctionnalité** lorsque pertinent ;
- regroupement **uniquement** des fonctionnalités de même famille dans un
  même fichier (ex. : `ban`+`unban`, `mute`+`unmute`, `warn`+`warnings`).

Ne **jamais** placer de logique métier dans le fichier de démarrage
(`index.js`) : il charge la configuration, initialise le client, charge
les modules (loaders) et se connecte — rien d'autre.

# Structure

Respecter l'organisation :

```
commands/      # définitions de commandes, par catégorie (moderation/, voiceModeration/ [/voc : mute, sourdine, move, déconnexion], utility/, fun/, logs/, bump/, tickets/, reactionRoles/, contact/, protections/, antipub/, antisensitive/, snipe/, dm/, emergency/, welcome/, backup/, forms/, reminders/, polls/, temporaryVoice/, captcha/, levels/ [rank+level+leaderboard+levelconfig], reputation/, memberFiles/ [dossiers globaux : file+fileinfo+filelist+filedelete], watch/, owner/, administration/)
events/        # écouteurs Discord, par famille (client/ [ready + presence : statut du bot], guild/ [serveur], channels/, roles/, emojis/, stickers/, invites/, voice/ [logs d'activité vocale], member/, message/, messageActivity/ [XP messages], voiceActivity/ [XP vocal], dm/ [commandes préfixées en DM], interaction/, logs/, errors/, audit/ [parité slash/préfixe au démarrage], emoji/ [disponibilité des émojis officiels + secours Unicode], snipe/, memberFiles/, watch/, reactionRoles/, contact/, protections/, antipub/, antisensitive/, emergency/, welcome/, backup/, forms/, reminders/, polls/, tickets/, web/, temporaryVoice/, captcha/, reputation/)
services/      # logique métier (moderation/, logs/ [logService (record/log) + auditLogService (exécuteur, cache) + logThrottle (anti-doublon) + modLogService + migration, 7 catégories], errors/ [logs d'erreurs internes → #bot-errors], audit/ [commandParityService : audit de parité slash/préfixe], snipe/ [événements récents supprimés/modifiés, purge auto], prefix/ [préfixe personnalisable par serveur], presence/ [presenceService : statut du bot, source unique, met en avant /contactowner], directMessages/ [compatibilité DM + sélection de serveur], levels/ [niveaux par activité : XP messages + vocal, courbe configurable, récompenses], memberFiles/ [dossiers membres globaux inter-serveurs, intégrés à la réputation], owners/, reputation/ [serveurs + globale], tracking/, bump/, serverManagement/, tickets/, ticketCategories/, ticketPanels/, watch/, warnings/ [warnService + sanctionService, sans rôles], reactionRoles/, contact/ [contactService (owners ↔ équipes de serveurs) + contactPositionService (poste occupé : propriétaire/administrateur/modérateur, source unique de l'accès et de l'affichage)], protections/, antispam/, antilink/, antibot/, antipub/ [invitations Discord, indépendant], antisensitive/ [antisensitiveService (orchestration) + sensitiveMatcher (moteur pur : domaines/mots-clés/expressions, anti-obfuscation) + sanctionService (sanctions automatiques : timeout natif 5 min, module dédié indépendant de la détection, extensible warn/kick/ban) ; base locale data/protections/sensitiveBlacklist.json ; indépendant], emergency/, welcome/, backup/, forms/, reminders/, polls/, web/ [webStats (agrégats du tableau de bord + cache) + webAnalytics (séries/répartitions) + botLogService (journal interne borné : commandes/erreurs/système) + webMessaging (façade messagerie, délègue à contactService) + webNotifier (bus de notifications temps réel) + webArchives (serveurs quittés : données conservées et consultables) + webService + webAuth + webLog], temporaryVoice/, captcha/, system/ [shutdownService : arrêt propre sur SIGINT/SIGTERM — tâches déclarées par les modules (`onShutdown`), sortie forcée à 8 s ; ne jamais écouter ces signaux ailleurs], setup/ [setupService : configuration automatique `start` en 3 niveaux (utils/constants/setupLevels), délègue aux services de logs et de protections ; additive et idempotente])
middlewares/   # permissions/ (Discord + hiérarchie + owners), cooldowns/, moderation/, logs/, tickets/, watch/, snipe/, dm/, levels/, memberFiles/, reactionRoles/, contact/, protections/, antipub/, antisensitive/, emergency/, backup/, forms/, reminders/, polls/, temporaryVoice/, captcha/, reputation/
web/           # interface web séparée de Discord (frontend/ [app.js + lib/ + modules/ : une page = un fichier], backend/, api/ [router.js + modules/ : une section = un fichier], websocket/)
utils/         # constants/, helpers/ (loaders, parseur d'arguments, i18n…), embeds/
config/        # config.js (env), permissions.js (permissions par commande), designTokens.js (identité graphique : SOURCE UNIQUE des couleurs), emojis.js (émojis personnalisés des messages + secours Unicode), categoryEmojis.js (logos de catégories, Unicode), resources.js (ressources du processus : tas V8 + pool de threads)
database/      # keyValueStore.js (stores JSON, écriture atomique) + legacySqliteExport.js (export unique d'une ancienne base naobot.db) + snapshot.js (instantanés `npm run backup`, rotation) + dataDir.js + repositories ; données database/data/<store>.json (gitignorées)
locales/       # textes utilisateur (fr.json) — tout texte visible passe par t()/tList()
scripts/       # utilitaires hors ligne (checkCommandParity.js → npm run audit, smokeTest.js → npm run smoke, migrateSqliteToJson.js → npm run migrate, backupDatabase.js → npm run backup) + start.js (lanceur : applique config/resources.js, relaie les signaux)
Dockerfile, docker-compose.yml, .dockerignore  # déploiement : database/data en volume, .env en env_file (jamais dans l'image)
.githooks/     # hooks Git versionnés (pre-commit : parité slash/préfixe)
.github/       # CI GitHub Actions (workflows/ : ci, docker, codeql, dependency-review) + dependabot.yml
tests/         # tests unitaires node:test (npm test)
```

# Fonctionnement clé : commandes unifiées slash + préfixe

Chaque commande est un objet
`{ name, description, usage, examples, aliases, cooldown, args, execute(ctx), handleComponent?(interaction), ownerOnly? }`.

- Le **schéma `args`** (types : `member`, `user`, `role`, `channel`,
  `string`, `integer`, `duration` ; options : `required`, `rest`, `min`,
  `max`, `choices`) génère automatiquement la définition slash
  (`utils/helpers/slashBuilder.js`) **et** pilote le parseur des commandes
  préfixées (`utils/helpers/argumentParser.js`). Une seule source de vérité.
- Les deux points d'entrée construisent le même `CommandContext`
  (`utils/helpers/commandContext.js` : `ctx.reply`, `ctx.defer`,
  `ctx.options`, `ctx.isSlash`…) puis passent par le pipeline commun
  (`utils/helpers/commandExecutor.js` : owner → permissions → cooldown →
  execute → logs).
- **Composants interactifs** : le préfixe du `customId` (avant `:`)
  désigne la commande propriétaire ; `interactionCreate` route vers son
  `handleComponent(interaction)`. Aucun registre central.
- Les loaders découvrent commandes et événements au démarrage : **ajouter
  une commande = déposer un fichier**, aucun fichier d'infrastructure à
  modifier. Un fichier peut exporter un objet ou un tableau (famille).

## Parité slash / préfixe (garantie structurelle)

Comme une commande est un **objet unique** (schéma `args` → slash + préfixe,
même `execute`), la parité slash ⇄ préfixe est **structurelle** : ne **jamais**
créer deux fichiers séparés (`commands/slash/x.js` + `commands/prefix/x.js`) —
ce serait de la duplication interdite. Une commande correctement déclarée
existe automatiquement dans les deux modes, la logique métier restant dans
`services/`.

Deux pièges cassent réellement la parité ; l'audit les détecte :

- **définition slash invalide** (nom non minuscule / avec espace, description
  absente ou > 100 caractères, argument **requis après un optionnel**, > 25
  arguments…) → la commande marche en préfixe mais Discord rejette la slash ;
- **comportement dépendant de l'interaction dans `execute`** — surtout
  `interaction.showModal(...)` : un modal ne s'ouvre que depuis une interaction.
  Les modals sont donc **uniquement** déclenchés depuis `handleComponent`
  (réponse à un bouton/menu, toujours une interaction), **jamais** depuis
  `execute` (qui doit fonctionner aussi en préfixe, où `ctx.interaction` est nul).

**Audit automatisé** (`services/audit/commandParityService.js`) : `runAudit()`
parcourt toutes les commandes et signale les incohérences (nom, description,
arguments, ordre, `rest`, alias en collision, permissions, modal dans
`execute`…). Points d'usage :

- commande owner **`commandaudit`** (`/owner commandaudit` = `!commandaudit`) :
  statistiques, problèmes restants, date du dernier audit ;
- **avertissements au démarrage** (`events/audit/ready.js`) : détecte toute
  nouvelle commande et journalise les anomalies ;
- **hook pre-commit** (`.githooks/pre-commit` → `npm run audit`) : **bloque le
  commit** en cas d'incohérence critique. Activation : `git config core.hooksPath
  .githooks`. Le test `tests/commandParity.test.js` fait le même garde-fou en CI.

**Limite Discord de 100 commandes slash** de premier niveau : au-delà, tout
l'enregistrement échoue (`DiscordAPIError[30032]`). Des familles sont donc
automatiquement des sous-commandes d'une parente (`utils/helpers/slashGroups.js`,
25 au maximum par parente) : `ownerOnly` → `/owner` ; dossier `commands/voiceModeration/`
→ `/voc` (`vocmute` → `/voc mute`) ; dossier `commands/tickets/`
→ `/ticket`, préfixe retiré (`ticketclose` → `/ticket close`, `ticket` →
`/ticket show`). Le préfixe ne change pas. Afficher une commande via
`slashPath(command)`, jamais `/${command.name}`. La parente porte les permissions
**communes** à ses sous-commandes ; chacune garde sa vérification à l'exécution.
L'audit bloque au-delà de 100 et avertit à moins de 5 places. Pour libérer de
la place : regrouper une famille dans `slashGroups`, jamais retirer une commande
du slash.

Considérer l'absence d'un équivalent slash ou préfixe comme une **erreur de
conception** : la corriger (déclaration `args`, `handleComponent` pour les
modals) plutôt que dupliquer la commande.

# Code

Toujours :

- écrire du code propre ;
- éviter la duplication ;
- créer des fonctions réutilisables (dans `utils/` ou `services/`) ;
- utiliser des noms explicites ;
- documenter les parties complexes ;
- prévoir l'évolution future.

Ne jamais :

- coder une fonctionnalité rapidement sans respecter l'architecture ;
- stocker des données dynamiques dans le `.env`.

Vérifications avant de committer : `npm test` (tests `node:test`), `npm run
audit` (parité slash/préfixe — bloquant en cas d'incohérence critique, aussi
posé en hook `.githooks/pre-commit`), `npm run audit:emojis` et `npm run smoke`
(smoke test de chargement : loaders + définitions slash + `require` de tous les
modules, sans jeton ni données réelles).

**CI GitHub Actions** (`.github/workflows/`) — ne jamais la contourner :
`ci.yml` (ces quatre vérifications sur Node 22.13 / 24 / 26 + `npm audit` des
dépendances de production), `docker.yml` (construction de l'image, validation
de `docker-compose.yml`, smoke test dans le conteneur en lecture seule),
`codeql.yml` (analyse de sécurité), `dependency-review.yml` (dépendance
vulnérable ou licence incompatible ajoutée par une PR). Dependabot
(`.github/dependabot.yml`) propose les mises à jour npm, Actions et Docker. Un
nouveau contrôle bloquant = un script `npm run …` + une étape de `ci.yml`.

# Configuration

Le `.env` doit **uniquement** contenir :

- le token Discord (`BOT_TOKEN`) ;
- l'owner principal (`OWNER_ID`) ;
- le serveur des logs d'erreurs internes (`ERROR_GUILD_ID`) ;
- des données statiques globales (`CLIENT_ID`, `GUILD_ID`, `PREFIX`,
  `LOCALE`, `MUTED_ROLE_NAME`, `OWNER_ROLE_NAME`, `ADMIN_ROLE_NAME`) ;
- la configuration **statique** de l'interface web et de l'authentification
  OAuth2 (`WEB_ENABLED`, `WEB_PORT`, `WEB_URL`, `DISCORD_CLIENT_ID`,
  `DISCORD_CLIENT_SECRET`, `DISCORD_REDIRECT_URI`, `WEB_SESSION_SECRET`, et
  `WEB_BIND`, lu uniquement par `docker-compose.yml`) —
  jamais de configuration dynamique de serveur.

L'interface web est **strictement réservée aux owners du bot** (owner principal
du `.env` + owners secondaires en base) : le callback OAuth2 refuse toute autre
connexion et **toutes** les routes backend (API, SSE, frontend) vérifient
`ownerService.isOwner(session.userId)` (`services/web/webAuth.isBotOwner`). Le
contrôle est fait **une seule fois** dans `web/api/router.js`, avant tout
dispatch : aucun module de routes ne peut l'oublier. Les administrateurs de
serveurs n'ont **jamais** accès à l'interface.

Toutes les données serveur (salons, rôles, options activables,
statistiques, paramètres utilisateurs) sont stockées **séparément**, par
serveur, via les repositories (`database/*.js` → `openStore('<nom>')` →
fichier `database/data/<nom>.json`, réécrit de façon atomique). Ne jamais
lire ni écrire ces fichiers ailleurs que dans `database/`.
Un store n'est ouvert qu'une fois par processus (`openStore`) : ne pas créer
de `new KeyValueStore` hors des tests. Les repositories sont **synchrones** ;
le passage à une vraie base (sharding) imposera de les rendre asynchrones.

## Interface web : règles d'architecture

L'interface web ne communique **jamais** avec les commandes Discord. Les deux
consomment les **mêmes services métier** :

```
Commandes Discord ──┐
                    ├──► services/ (logique métier) ──► database/
Interface web ──────┘
```

- `services/web/*` ne fait que **lire** et **déléguer**. Ne jamais y
  réimplémenter une règle métier : si le web a besoin d'une action, elle vit
  dans le service concerné (ex. : envoyer un message officiel =
  `contactService.messageGuildOwner`, appelé par `webMessaging`).
- **Impact minimal sur le code Discord** : les données du web sont collectées
  sur des passages déjà mutualisés — le pipeline de commandes
  (`utils/helpers/commandExecutor.js` → `botLogService.recordCommand`),
  `errorLogService.report` (→ `recordError`) et `logService` (→ notifications).
  Ne jamais ajouter d'appel web dans une commande.
- **Notifications** : les services publient sur `services/web/webNotifier`
  (bus applicatif) ; seul `web/backend/server.js` s'y abonne pour diffuser en
  SSE. Un service ne connaît jamais le transport, et l'interface reste
  optionnelle.
- **Extensibilité** : ajouter une page = déposer `web/api/modules/<nom>.js`
  (routes déclaratives `'GET /api/x': handler`, paramètres `:id`) **et**
  `web/frontend/modules/<nom>.js` (page exportant `{ id, label, icon, order,
  render, onNotify? }`). Les deux couches sont découvertes automatiquement —
  **aucun fichier d'infrastructure à modifier**.
- **Performances** (bot public) : agrégats coûteux mis en cache (`webStats`,
  TTL court), pagination systématique des gros volumes, journal interne borné
  en mémoire, temps réel réservé aux événements réellement utiles.
- **Journal interne du bot** (`botLogService`) : distinct des logs de
  modération des serveurs (`logService`) et du journal de l'interface
  (`webLog`). Trois flux bornés — commandes, erreurs, système — volatils par
  nature (aucune écriture disque).

# Discord

Toujours :

- supporter **les commandes slash et les commandes préfixées** avec
  la même logique interne (voir le schéma `args` ci-dessus). Le préfixe est
  **personnalisable par serveur** (`services/prefix/prefixService`,
  `setprefix`/`prefix`) : le défaut vit dans `.env` (`PREFIX`), jamais en base ;
  le point d'entrée des messages lit `prefixService.getPrefix(guildId)` ;
- prendre en charge les **messages privés (DM)** : une commande personnelle
  (sans serveur) déclare `dm: 'direct'` et s'exécute en DM (`ctx.guild` est
  `null` ; le pipeline ignore alors permissions Discord, statistiques et logs de
  serveur). Les commandes nécessitant un serveur proposent en DM une **sélection
  de serveur** (menu déroulant des serveurs partagés) via
  `services/directMessages`. Points d'entrée : `events/dm/directMessage.js`
  (préfixe) et la branche DM de `events/interaction/interactionCreate.js` (slash) ;
- utiliser les fonctionnalités **natives** de Discord (timeout natif,
  bans, bulkDelete, raisons d'audit log, `default_member_permissions`,
  sélecteurs de salons/rôles natifs…) plutôt que réinventer ;
- utiliser les **embeds** (constructeurs de `utils/embeds/embeds.js` —
  charte graphique unique : `successEmbed`, `errorEmbed`, `infoEmbed`,
  `modLogEmbed`, `logEventEmbed`, couleurs de `utils/constants/colors.js`) ;
- utiliser les **boutons et composants** quand pertinent ;
- utiliser les **émojis officiels** via `config/emojis.js` (jamais d'identifiant
  d'émoji en dur) — voir ci-dessous ;
- passer par **`services/presence/presenceService`** pour le statut du bot
  (source unique : texte dans `locales/fr.json`, présence envoyée dès
  l'IDENTIFY via les options du client et réappliquée au démarrage). Ne jamais
  appeler `setPresence` ailleurs. Le statut met en avant `/contactowner` sous
  sa **forme slash** : la présence est globale, le préfixe ne l'est pas.

## Émojis officiels

Tous les émojis de marque de NaoBot sont centralisés dans **`config/emojis.js`**
(source unique). **Aucun identifiant d'émoji (`<:nom:id>`) ne doit être écrit
ailleurs** : tout module qui affiche un émoji importe ce fichier. Ajouter un
émoji = une entrée dans `DEFS` (aucune commande existante à modifier).

**Règle de marque (importante).** Les émojis **personnalisés** servent
uniquement à donner de la personnalité aux **messages** du bot (succès, erreurs,
confirmations, sanctions, logs, captcha, niveaux, réputation, bienvenue,
notifications, embeds système). Ils ne doivent **jamais** servir de **logo de
catégorie**. Les logos de catégories (commande `help`, menus déroulants,
interface web, onglets, navigation) restent des émojis **Discord standards
(Unicode)**, centralisés dans **`config/categoryEmojis.js`** (clés = dossiers de
`commands/`, repli sur `utils/constants/categories.js`). L'audit des émojis
signale tout émoji personnalisé réintroduit comme logo de catégorie.

- `emojis.thumb` / `emojis.get('thumb')` → **chaîne** pour un texte ou une
  description d'embed ; `emojis.component('thumb')` → valeur pour `setEmoji`
  (boutons/menus) ; `emojis.fallback('thumb')` → secours Unicode seul.
- **Secours automatique** : chaque émoji déclare un `fallback` Unicode. Au
  démarrage, `events/emoji/ready.js` appelle `syncAvailability(client)` qui
  vérifie les émojis réellement disponibles (émojis d'application + cache) ;
  un émoji supprimé bascule **automatiquement** sur son secours, sans toucher
  au code.
- **Logos de catégories** : jamais d'émoji personnalisé ; Unicode via
  `config/categoryEmojis.js` (help : titre de catégorie, liste d'accueil, menu
  déroulant ; interface web ; onglets).
- **Usages câblés (messages)** : `successEmbed`/`errorEmbed` (défaut
  `thumb`/`glitch`, override par `{ emoji }`) → propagation à **tous** les
  succès/erreurs ; captcha (`party` / `crying`
  / `doubt`) ; réputation par plage de score (`scoreEmojiKey` : 80-100 `love`,
  50-79 `thumb`, 20-49 `doubt`, 0-19 `angry`) ; warns par gravité
  (`warnSeverityEmojiKey` : 1 `doubt`, 2-4 `angry`, 5-6 `crying`, 7 `glitch`) ;
  niveaux (`party` / `love` / `happy`) ; tickets (`wink` / `sleepy`) ; salons
  vocaux (`party` / `happy` / `sleepy`) ; dossiers (`wink` / `basic` / `crying`) ;
  protections (`thumb` / `sleepy`) ; sanctions
  (`replyResult(..., { successEmoji })`) ; logs de commandes (`thumb`/`glitch`).
- **Interface web** : les émojis personnalisés ne s'affichent pas sur une page
  web → `webService.webLevel` renvoie le **secours Unicode** (`emojis.fallback`).
- **Règles** : un seul émoji par bouton, pas d'émoji dans les longs paragraphes,
  aucune décoration « au hasard » (rester professionnel).
- **Audit** (`services/audit/emojiAuditService.js`) : commande owner
  `emojiaudit` (= `/owner emojiaudit`), `npm run audit:emojis` et
  `tests/emojiAudit.test.js`. Échoue sur un **identifiant d'émoji en dur** ou un
  **émoji personnalisé réutilisé comme logo de catégorie**. La couverture des
  embeds n'a pas à atteindre 100 % (ne pas surcharger).

# Identité graphique

L'identité visuelle (Design System v1.0 — Dark) vit dans **`config/designTokens.js`**,
**source unique** des couleurs. Avant lui, trois chartes coexistaient
(`utils/constants/colors.js`, le `:root` de `style.css`, la `PALETTE` de
`charts.js`) : une couleur changée à un endroit ne bougeait pas aux deux autres.

- **Côté bot** : `utils/constants/colors.js` **dérive** ses entiers Discord des
  tokens (`toInt`). Ne jamais y réécrire une valeur hexadécimale.
- **Côté web** : `style.css` déclare les mêmes valeurs en variables CSS (le
  navigateur ne peut pas lire un module Node) et `charts.js` **lit** ces
  variables (`--chart-1..8`) au lieu de redéclarer une palette.
- **Non-dérive garantie** : `tests/designTokens.test.js` échoue si le `:root`
  de la feuille s'écarte des tokens. Il vérifie aussi les **contrastes WCAG**
  par calcul de luminance.

Règles de couleur :

- un **seul rouge** (`#F0453C`) : couleur de marque **et** de danger ;
- les couleurs pleines qui échouent en AA ont une **variante « …-text »**
  (`--error-text`, `--primary-bright`, `--accent-3-text`) — jamais de couleur
  pleine en texte courant ;
- le **blurple Discord** (`--accent-3`) ne signifie plus que « ceci relève de
  Discord » (tag slash, bouton OAuth) : il n'est plus la primaire ;
- un token = **un sens** : `--success` n'est pas « owner », `--error` n'est pas
  « notification ».

Règles d'interface (relevées comme manquantes par l'audit de la charte) :

- **focus visible partout** (`:focus-visible`, anneau de 3 px) — la navigation
  au clavier doit rester praticable ;
- le **survol change la surface**, jamais la seule bordure ; **sélection ≠
  survol** ; l'état **désactivé** est représenté ;
- aucune information portée par la **seule couleur** : jauges (mot d'état),
  pastilles, toasts (glyphe + `role="status"`), légendes (`aria-pressed`) ;
- tables avec `<thead>` et `scope="col"` ; émojis décoratifs en `aria-hidden`.

Typographie : **Outfit** (display), **IBM Plex Sans** (UI), **JetBrains Mono**
(technique — identifiants Discord, hex, piles d'erreurs), avec repli système.
Le **logo** (`web/frontend/assets/`) remplace l'émoji générique dans la topbar,
l'écran de connexion et le favicon ; ne jamais le recadrer.

# Permissions

Avant toute commande sensible :

- vérifier les permissions **utilisateur** ;
- vérifier les permissions du **bot** ;
- vérifier la **hiérarchie** Discord (soi-même / bot / propriétaire /
  rang supérieur ou égal) ;
- utiliser les **middlewares existants**
  (`middlewares/permissions/checkPermissions.js` — déclaratif via
  `config/permissions.js` ; `checkTargetHierarchy` pour les cibles).

Les permissions par commande se déclarent dans `config/permissions.js`
(`user` + `bot`) : le pipeline et les slash (`default_member_permissions`)
les appliquent automatiquement.

## Moindre privilège (exigence de la vérification Discord)

Discord refuse qu'une commande **exige** une permission dont elle n'a pas
besoin pour fonctionner. Ne mettre dans `bot` que ce que la commande exécute
**réellement et systématiquement**. Ne jamais y déclarer une permission
utile à :

- une action **conditionnelle** — l'escalade d'un `warn` en sanction n'a lieu
  qu'à certains paliers, et réclame selon le cas `ModerateMembers`,
  `ManageRoles`, `KickMembers` ou `BanMembers` ;
- une action **différée**, exécutée plus tard par un écouteur d'événement —
  rôle de récompense au level-up, expulsion au captcha, suppression d'un
  message par une protection, déplacement vers un salon vocal temporaire.

Ces besoins se déclarent dans **`FEATURE_PERMISSIONS`** (même fichier,
propriété non énumérable pour ne pas être prise pour une commande) : elles
sont **documentées et affichées par `help`**, mais ne bloquent rien.

Une permission conditionnelle se vérifie **au moment de l'action** :

- `checkBotPermissions(guild, [...])` (`middlewares/permissions/`) pour une
  sous-commande qui agit (`logs setup`/`enable`, `backup load`) ;
- ou un échec propre du service, qui renvoie un code exploitable sans annuler
  le reste (`sanctionService.executeSanction` : l'avertissement reste
  enregistré même si la sanction est impossible).

Règle pratique : une commande de **configuration** n'exige jamais rien du bot.

Deux pièges vérifiés à l'audit :

- **désigner n'est pas créer** : `ticketcategory`/`ticketpanel` et
  `voicecreate`/`voiceedit`/`voicedelete` n'écrivent qu'une configuration — le
  salon naît plus tard (ouverture d'un ticket, entrée dans le générateur) ;
- **modifier une permission de salon** (`permissionOverwrites`) relève de
  `ManageRoles` côté API Discord, pas de `ManageChannels` (`urgence`). En
  revanche, créer un salon *avec* ses overwrites ne demande que
  `ManageChannels` (`watch`, `logs setup`).

## Moindre privilège côté utilisateur

`user` suit la même règle : exiger la permission qui gouverne la ressource
touchée, jamais `Administrator` par confort.

- action de modération → la permission de modération correspondante ;
- configuration d'une fonctionnalité → `ManageGuild` ;
- configuration portant sur des salons → `ManageChannels` ;
- `Administrator` **uniquement** si la commande réécrit la structure du serveur
  (`backup` — seule commande autorisée à l'exiger, verrouillé par un test).

Les **familles** doivent rester cohérentes entre elles : les six protections
(`antispam`/`antilink`/`antibot`/`antipub`/`antisensitive`/`protections`)
exigent la même chose, et les commandes de tickets s'alignent sur
`ticketstats`.

## Lien d'invitation

`INVITE_PERMISSIONS` (même fichier, propriété non énumérable) est la **source
unique** des permissions demandées à l'invitation ; la commande `invite` la lit,
sans jamais redéclarer de liste. Elle doit rester **exactement l'union** de ce
que le bot utilise : une case inutile fait douter au moment d'inviter, une
permission manquante casse une fonctionnalité en silence (les services
échouent proprement, donc sans erreur visible). Deux tests la synchronisent
dans les deux sens ; y ajouter une permission sans usage réel, ou déclarer un
besoin absent du lien, fait échouer la suite.

Attention aux permissions qui n'appartiennent à **aucune commande** et
n'apparaissent donc dans aucune entrée : `ViewAuditLog` (résolution du
modérateur responsable, détection d'ajout de bots, capture des bans) et
`AttachFiles` (transcripts de tickets, pièces jointes de `say`).

# Owners

Respecter le système d'owners (global, **indépendant des permissions
Discord**) :

- owner principal défini dans `.env` (`OWNER_ID`), non supprimable ;
- owners secondaires stockés séparément (`database/data/owners.json`),
  gérés par `addowner`/`rmowner` ;
- commandes owner protégées : déclarer `ownerOnly: true` (le middleware
  `middlewares/permissions/ownerCheck.js` fait le reste, y compris pour
  les composants via `checkOwner(interaction.user.id)`) ;
- rôle décoratif « Owner NaoBot » attribué automatiquement
  (`services/owners/ownerService.js`) ;
- distinguer **owner principal** et owners secondaires quand un privilège doit
  rester exclusif au principal : `ownerService.isPrimaryOwner(userId)` (ex. :
  `permserver add/remove` — modification de la liste des serveurs autorisés à
  `addperm`, `database/data/authorizedGuilds.json`). `addperm`
  (`services/owners/permGrantService`) attribue un rôle **administrateur**
  (`config.adminRoleName`) à l'owner exécutant, uniquement sur un serveur
  autorisé, puis notifie par MP tous les owners **et** le propriétaire du serveur
  (transparence) — le bot doit lui-même posséder Administrateur.

# Logs

Toutes les fonctionnalités importantes doivent intégrer le système de logs
(`services/logs/logService.js`).

Le système est limité à **sept catégories fixes** (`utils/constants/logCategories.js`) :
`moderation`, `sanctions`, `members`, `roles`, `tickets`, `watch`,
`protections`. **Aucune nouvelle catégorie ne peut être créée sans modifier le
code.** Les clés sémantiques (`salons`, `serveur`, `messages-supprimes`,
`emojis`, `stickers`, `invitations`, `vocaux`…) sont **routées** vers ces sept
catégories par `LEGACY_ALIASES` de `logService` (journalisation serveur détaillée
→ `moderation` ; activité vocale → `members`).

**Deux points d'entrée, aucun envoi direct d'embed de log** :

- `logService.log(guild, '<clé>', logEventEmbed({...}))` — historique (embed
  pré-construit) ; persiste aussi une entrée compacte au journal.
- `logService.record(guild, '<clé>', { title, emoji, color, fields, user,
  moderator, signature })` — **point d'entrée enrichi** des événements serveur :
  émoji système, horodatage, membre, modérateur, **anti-doublon**
  (`logThrottle`), persistance au **journal borné** (`logStore`) et envoi.

Le **modérateur responsable** est résolu via les audit logs Discord
(`services/logs/auditLogService`, avec **cache** ; nécessite la permission « Voir
les logs d'audit »). Chaque nouveau listener d'événement doit passer par
`record` (jamais `channel.send` directement).

Les logs doivent rester :

- configurables (commande `logs` : panneau, `setup`, `status`, `stats`,
  `enable`, `disable`) ;
- activables/désactivables (par catégorie et en masse, persistant, avec date
  et auteur de la dernière modification) ;
- consultables (`logs stats` + interface web « Logs serveur » : filtres
  catégorie/utilisateur/date/recherche, `/api/guilds/:id/logs`, owners) ;
- migrés automatiquement au démarrage depuis l'ancien système
  (`services/logs/logMigration.js`).

Intents requis pour la journalisation complète : `Guilds`, `GuildMessages`,
`GuildExpressions`, `GuildVoiceStates`, `GuildInvites` (+ partial `Message`).

Ajouter une catégorie (rare, volontairement fermé) = une entrée dans
`logCategories.js` + le routage des appels concernés ; le panneau, la
persistance et la création automatique des salons suivent.

**Logs d'erreurs internes du bot** (distinct des logs de serveur) :
`services/errors/errorLogService.js` journalise les erreurs techniques du bot
(erreurs de commandes, `unhandledRejection`, `uncaughtException`, erreurs API
Discord, WebSocket, base de données, synchronisation) dans le salon privé
`#bot-errors` d'un **unique** serveur défini par `ERROR_GUILD_ID`. La catégorie
et le salon sont créés automatiquement au démarrage (`events/errors/ready.js`).
Aucun autre serveur n'y a accès ; la journalisation échoue silencieusement.
Pour signaler une erreur ailleurs dans le code :
`errorLogService.report({ type, error, guild, channel, user, command, module })`.

# Multi-serveurs

Toujours considérer que le bot est **public** (potentiellement des
milliers de serveurs).

Chaque serveur doit avoir :

- sa propre configuration ;
- ses propres données ;
- ses propres statistiques.

Ne **jamais** mélanger les données entre serveurs (toutes les structures
persistées sont indexées par `guildId`). Attention aux opérations
coûteuses (fetch de tous les membres) : préférer le cache, les fetchs
bornés dans le temps, et le travail à la demande (ex. : pagination).

**Liste noire globale** : un serveur présent dans
`database/data/serverBans.json` ne doit recevoir **aucune** fonctionnalité.
Le pipeline de commandes et les écouteurs `GuildCreate`/`GuildDelete`
vérifient `serverBanRepository.isBanned(guildId)` — tout nouvel écouteur
d'initialisation par serveur doit faire de même.

# Documentation

Après chaque fonctionnalité :

- mettre à jour `README.md` ;
- mettre à jour la commande `help` (elle est **dynamique** : vérifier que
  `description`, `usage`, `examples` et `config/permissions.js` sont
  renseignés — c'est ce qu'elle affiche) ;
- documenter les nouvelles commandes ;
- documenter les permissions nécessaires.

Tout texte visible par l'utilisateur passe par `locales/fr.json`
(`t()`/`tList()` de `utils/helpers/i18n.js`), jamais en dur.

# Avant de coder

Toujours :

- analyser l'architecture existante ;
- réutiliser les systèmes déjà présents (pipeline de commandes, logs,
  owners, réputation, embeds, i18n, repositories) ;
- éviter de créer une nouvelle logique parallèle ;
- proposer une amélioration si l'architecture actuelle empêche une
  évolution propre, plutôt que de la contourner.
