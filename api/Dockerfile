# Build context: the repository root (see docker-compose.yml).

# ---- test and bundle ----
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY api/package.json api/
COPY web/package.json web/
RUN npm ci -w api -w packages/shared
COPY packages/shared packages/shared
COPY api api
RUN npm test -w api && npm run typecheck -w api && npm run build -w api

# ---- runtime: bundle + production dependencies only ----
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    LISTD_DATA_DIR=/data
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY api/package.json api/
COPY web/package.json web/
RUN npm ci -w api --omit=dev && npm cache clean --force
COPY --from=build /repo/api/dist api/dist
# /data is the volume mount point; owned by the unprivileged node user
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s CMD wget -qO /dev/null http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "--enable-source-maps", "api/dist/main.js"]
