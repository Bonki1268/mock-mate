# 不假設主機架構：在 Apple Silicon 上建出 arm64，在學校的 x86_64 伺服器上建出 amd64，
# 或用 `docker buildx build --platform linux/amd64` 預先建好映像檔再拉取。
FROM node:24-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
RUN npm ci --ignore-scripts && npm rebuild argon2

FROM deps AS build
COPY . .
RUN npx prisma generate && npm run build

# 一次性的 migration 工作，使用完整的 node_modules
FROM build AS migrate
CMD ["npx", "prisma", "migrate", "deploy"]

FROM base AS runtime
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
RUN useradd --system --uid 10001 mockmate && mkdir -p /backups && chown mockmate /backups
COPY --from=build --chown=mockmate /app/.next/standalone ./
COPY --from=build --chown=mockmate /app/.next/static ./.next/static
COPY --from=build --chown=mockmate /app/dist ./dist
USER mockmate
EXPOSE 3000
CMD ["node", "server.js"]
