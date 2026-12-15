# Build context: the repository root (see docker-compose.yml).

# ---- build the static UI ----
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY api/package.json api/
COPY web/package.json web/
RUN npm ci -w web -w packages/shared
COPY packages/shared packages/shared
COPY web web
RUN npm test -w packages/shared -w web && npm run typecheck -w web && npm run build -w web

# ---- serve it ----
FROM nginx:1.27-alpine
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/web/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO /dev/null http://127.0.0.1/ || exit 1
