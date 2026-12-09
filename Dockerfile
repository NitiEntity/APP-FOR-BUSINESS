# Root PortalLedger SaaS Container (Cloud Pilot Hosting)
# Built-in Node 24+ native node:sqlite — zero npm install required
FROM node:22.14.0-alpine

WORKDIR /app

COPY ./*.js ./
COPY ./public ./public
COPY ./migrations ./migrations
COPY ./scripts/create_platform_admin.js ./scripts/create_platform_admin.js

RUN mkdir -p /data/backups /data/storage/tenants

EXPOSE 3300

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3300
ENV PORTAL_DB_PATH=/data/portal_accounting.db
ENV PORTAL_BACKUP_DIR=/data/backups
ENV PORTAL_STORAGE_ROOT=/data/storage/tenants
ENV AUTO_BACKUP_ENABLED=true
ENV COOKIE_SECURE=true
ENV LIVE_PAYMENTS_ENABLED=false

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://127.0.0.1:3300/ready || exit 1

CMD ["node", "server.js"]
