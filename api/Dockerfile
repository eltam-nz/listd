# Build context: the repository root (see docker-compose.yml).

# better-sqlite3 ships prebuilt binaries for Alpine (x64 and arm64), but `npm ci` ignores its `gypfile: false`
# and would try to compile it, so installs skip scripts and each stage checks that SQLite loads instead.

# ---- manifests ----
FROM node:22-alpine AS manifests
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY api/package.json api/
COPY web/package.json web/

# ---- test and bundle ----
FROM manifests AS build
RUN npm ci -w api -w packages/shared --ignore-scripts
COPY packages/shared packages/shared
COPY api api
RUN npm test -w api && npm run typecheck -w api && npm run build -w api

# ---- production dependencies only ----
FROM manifests AS deps
RUN npm ci -w api --omit=dev --ignore-scripts && npm cache clean --force \
 && node -e "new (require('better-sqlite3'))(':memory:').prepare('select sqlite_version()').pluck().get()"

# ---- runtime: no compilers, no dev dependencies ----
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    LISTD_DATA_DIR=/data
COPY --from=deps /repo/node_modules node_modules
COPY api/package.json api/
COPY api/drizzle api/drizzle
COPY --from=build /repo/api/dist api/dist
# `listd …` admin commands from the container console (Portainer: Containers › api › Console)
RUN printf '#!/bin/sh\nexec node /app/api/dist/cli.js "$@"\n' > /usr/local/bin/listd && chmod +x /usr/local/bin/listd \
 && mkdir -p /data && chown node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s CMD wget -qO /dev/null http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "--enable-source-maps", "api/dist/main.js"]
