# Основной API (NestJS) + интерфейс мастера (React). Контекст сборки — корень репозитория.
# Все стадии на Debian (node:*-slim): движок Prisma и Chromium для PDF требуют glibc.

# ---------- 1. интерфейс: React + Vite → frontend/dist ----------
FROM node:24-slim AS web
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
# типы ответов API берутся из api/src/contracts.ts
COPY api/src /app/api/src
RUN npm run build

# ---------- 2. API: TypeScript → dist ----------
FROM node:24-slim AS build
WORKDIR /app/api
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY api/package.json api/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY api/prisma ./prisma
RUN npx prisma generate
COPY api/tsconfig.json api/nest-cli.json ./
COPY api/src ./src
RUN npm run build && npm prune --omit=dev && npx prisma generate

# ---------- 3. запуск ----------
FROM node:24-slim
WORKDIR /app/api
# Chromium печатает PDF-отчёт, шрифты DejaVu — кириллица в PDF
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl chromium fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*
COPY --from=build /app/api/node_modules ./node_modules
COPY --from=build /app/api/dist ./dist
COPY api/prisma ./prisma
COPY api/package.json ./
COPY --from=web /app/frontend/dist /app/frontend/dist
ENV FRONT_DIST=/app/frontend/dist DATA_DIR=/app/data/kdr PORT=8000 CHROMIUM_PATH=/usr/bin/chromium
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:8000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# схема БД применяется при старте; данные кейса импортируются из DATA_DIR
CMD ["sh", "-c", "npx prisma db push --skip-generate && node dist/main.js"]
