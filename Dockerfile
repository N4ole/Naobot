# Image de production de NaoBot.
#
# Données : /app/database/data (base SQLite + instantanés) — TOUJOURS monté en
# volume (voir docker-compose.yml), sinon tout est perdu à la mise à jour.
# Secrets : fournis à l'exécution (env_file), jamais copiés dans l'image.

# Même version majeure de Node qu'en développement (node:sqlite requiert ≥ 22.13).
FROM node:26-slim

ENV NODE_ENV=production
WORKDIR /app

# Dépendances d'abord : couche mise en cache tant que le lockfile ne change pas.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY . .

# Utilisateur non privilégié (uid 1000, fourni par l'image) : seul le dossier
# des données lui est accessible en écriture.
RUN mkdir -p database/data && chown node:node database/data
USER node

# Pas de `npm start` : npm ne relaie pas les signaux, l'arrêt propre (SIGTERM)
# n'atteindrait pas le bot. Le lanceur applique config/resources.js et relaie
# SIGTERM au bot (services/system/shutdownService).
CMD ["node", "scripts/start.js"]
