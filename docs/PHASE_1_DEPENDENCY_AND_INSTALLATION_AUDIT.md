# PHASE 1 DEPENDENCY AND INSTALLATION AUDIT

**Project:** `portalledger-business-connect` (`v1.6.0`)  
**Fix Implemented:** Reconstructed missing root `package.json` (`P1-2`) and sanitized `README.md`  

---

## 1. Missing Root `package.json` Investigation (P1-2)

- **Finding:** Prior to Phase 1, the root directory contained Node.js modules without a root `package.json` or lockfile (only `cloud_gateway_service/package.json` existed).
- **Static Import Verification:** Inspected backend JavaScript files and verified every external `require(...)` uses Node.js built-in modules (`node:http`, `node:https`, `node:sqlite`, `node:crypto`, `node:fs`, `node:path`, `node:child_process`, `node:os`, `node:url`, `node:dns`) plus local project modules (`./db`, `./auth`, etc.). Zero third-party npm packages are imported.
- **Remediation Applied:** Created root [`package.json`](../package.json) accurately reflecting runtime requirements without guessing external dependencies:
  - `"name": "portalledger-business-connect"`
  - `"version": "1.6.0"`
  - `"engines": { "node": ">=22.5.0" }` (required for native built-in `node:sqlite`)
  - `"dependencies": {}`, `"devDependencies": {}`
  - Standard scripts: `start`, `backup`, `create-platform-admin`, `tally-connector`, `cloud-agent`, `supervisor`, `test:gateway`.
- **Lockfile Status:** No `package-lock.json` is needed or present while `"dependencies": {}` remains empty.

---

## 2. Sub-Service & Frontend Dependencies

| Component | Runtime / Source | Notes |
|---|---|---|
| **Root Application (`server.js`)** | Node.js `>=22.5.0` (verified on `v24.22.0` and `v26.14.0`) | Built-in modules only; zero `npm install` needed. |
| **Cloud Gateway (`cloud_gateway_service/`)** | Node.js `>=22.5.0` | `cloud_gateway_service/package.json` specifies `dependencies: {}` and `test: node test_gateway.js` (`10/10` passed). |
| **Container Base (`Dockerfile`)** | `FROM node:22.14.0-alpine` | Note: ensure Docker builds retain `node >=22.5.0` with stable `node:sqlite` support (recommend upgrading base tag to Node 24 LTS when moving to Mode B cloud deployment). |
| **Frontend UI (`public/index.html`)** | Browser + External CDNs | Loads `https://cdn.tailwindcss.com` and `https://unpkg.com/@phosphor-icons/web`. Requires outbound client browser internet unless compiled locally in a future phase. |

---

## 3. Clean Installation & Startup Instructions

### Mode A: Windows Local-First (NITI ENTITY Workstation)

1. **Prerequisites:** Install Node.js `22.5+` or `24.x LTS` (verified on `v26.14.0` / `v24.22.0`).
2. **Environment Setup:** Ensure `.env` exists in the project root with local bindings (`HOST=127.0.0.1`, `PORT=3300`) and a persistent encryption key (never commit `.env` or `.master_key`).
3. **Start Application:**
   ```powershell
   node server.js
   ```
   Or via npm script:
   ```powershell
   npm start
   ```
4. **Windows Background Supervision (Optional — when ready for auto-start):**
   - `start.bat` / `stop_services.bat` / `status_services.bat`
   - `install_windows_startup.bat` (registers Task Scheduler `NitiEntityBusinessConnect` via `start_production_hidden.vbs` running `localProductionSupervisor.js`)
   - `install_tally_connector_service.bat` (loopback TallyPrime agent polling)
5. **Access UI:** Open `http://127.0.0.1:3300`.

### Mode B: Cloud SaaS Container (Railway / Docker Pilot)

1. **Review Environment Variables (`.env.production.example`):**
   - Set `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=3300`, `COOKIE_SECURE=true`, `LIVE_PAYMENTS_ENABLED=false` (until billing gateway KYC is approved).
   - Mount a persistent SSD volume at `/data` (`numReplicas: 1` per `railway.json`) for `PORTAL_DB_PATH=/data/portal_accounting.db`, `PORTAL_BACKUP_DIR=/data/backups`, `PORTAL_STORAGE_ROOT=/data/storage/tenants`.
   - Generate a 64-hex `APP_ENCRYPTION_KEY` (`openssl rand -hex 32`) and unique `BILLING_WEBHOOK_SECRET`.
2. **Build & Verify Container:**
   - `Dockerfile` copies only runtime JS, `public/`, `migrations/`, and `scripts/create_platform_admin.js` (`.` + `.dockerignore` verified `44` clean bundle files and `0` leaked `.db`, `.bak`, `.env`, or `.master_key` files).
   - Healthcheck targets `GET http://127.0.0.1:3300/ready`.
3. **Bootstrap First Platform Admin:**
   ```bash
   node scripts/create_platform_admin.js
   ```
   *(Do not deploy publicly until approved and live credentials/SMTP are provisioned.)*
