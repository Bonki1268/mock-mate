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
# 每日備份由 worker 執行 pg_dump，版本不能低於資料庫伺服器（postgres:17）的主版本，否則 pg_dump 會拒絕備份；Debian 內建的是 15，所以改用 PostgreSQL 官方套件庫。
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
  && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor -o /usr/share/keyrings/pgdg.gpg \
  && echo "deb [signed-by=/usr/share/keyrings/pgdg.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends postgresql-client-17 \
  && apt-get purge -y --auto-remove curl gnupg \
  && rm -rf /var/lib/apt/lists/*
RUN useradd --system --uid 10001 mockmate && mkdir -p /backups && chown mockmate /backups
COPY --from=build --chown=mockmate /app/.next/standalone ./
COPY --from=build --chown=mockmate /app/.next/static ./.next/static
COPY --from=build --chown=mockmate /app/dist ./dist
USER mockmate
EXPOSE 3000
CMD ["node", "server.js"]
