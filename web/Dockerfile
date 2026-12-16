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

# ---- serve it: nginx as the unprivileged "nginx" user on port 8080 ----
FROM nginx:1.27-alpine
RUN rm -f /etc/nginx/conf.d/default.conf
COPY web/nginx.conf /etc/nginx/nginx.conf
COPY web/listd-headers.conf /etc/nginx/listd-headers.conf
COPY --from=build /repo/web/dist /usr/share/nginx/html
USER nginx
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO /dev/null http://127.0.0.1:8080/ || exit 1
# nginx directly: the image's entrypoint scripts rewrite config files, which needs root
ENTRYPOINT ["nginx", "-g", "daemon off;"]
