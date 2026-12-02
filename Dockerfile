# syntax=docker/dockerfile:1.7
# Production image for Xeal (web + inline worker). Build: docker build -t xeal .

ARG NODE_VERSION=22-bookworm-slim

FROM node:${NODE_VERSION} AS deps
WORKDIR /app
ENV CI=1
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
COPY scripts ./scripts
RUN npm ci --ignore-scripts \
  && DATABASE_URL=postgresql://build:build@localhost:5432/build npx prisma generate \
  && node scripts/copy-pdf-worker.mjs

FROM node:${NODE_VERSION} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/src/generated ./src/generated
COPY . .
COPY --from=deps /app/public/pdf.worker.min.mjs ./public/pdf.worker.min.mjs
# Build-time placeholders only; real values are injected at runtime.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build \
    BETTER_AUTH_SECRET=build-time-placeholder-secret-not-used-at-runtime \
    npx next build

FROM node:${NODE_VERSION} AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
# LibreOffice powers DOCX → PDF conversion. Build with --build-arg WITH_LIBREOFFICE=0 to skip (~400 MB smaller).
ARG WITH_LIBREOFFICE=1
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates tini \
  && if [ "$WITH_LIBREOFFICE" = "1" ]; then apt-get install -y --no-install-recommends libreoffice-writer-nogui fonts-dejavu-core; fi \
  && rm -rf /var/lib/apt/lists/*
RUN groupadd --system --gid 1001 xeal && useradd --system --uid 1001 --gid xeal --home /app xeal
COPY --from=build --chown=xeal:xeal /app/package.json /app/package-lock.json /app/prisma.config.ts ./
COPY --from=build --chown=xeal:xeal /app/node_modules ./node_modules
COPY --from=build --chown=xeal:xeal /app/.next ./.next
COPY --from=build --chown=xeal:xeal /app/public ./public
COPY --from=build --chown=xeal:xeal /app/assets ./assets
COPY --from=build --chown=xeal:xeal /app/prisma ./prisma
COPY --from=build --chown=xeal:xeal /app/src ./src
COPY --from=build --chown=xeal:xeal /app/scripts ./scripts
COPY --from=build --chown=xeal:xeal /app/next.config.ts /app/tsconfig.json ./
COPY --chown=xeal:xeal docker/entrypoint.sh /usr/local/bin/xeal-entrypoint
RUN chmod +x /usr/local/bin/xeal-entrypoint && mkdir -p /app/.data /app/.certs && chown -R xeal:xeal /app/.data /app/.certs
USER xeal
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--", "xeal-entrypoint"]
CMD ["web"]
