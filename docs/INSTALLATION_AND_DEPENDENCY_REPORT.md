# INSTALLATION AND DEPENDENCY REPORT

**Package Name:** `portalledger-business-connect` (`v1.6.0`)  
**Node.js Engine Requirement:** `>=22.5.0` (verified on system `v26.14.0` and IDE runtime `v24.22.0`)  
**External npm Dependencies:** `0` (`dependencies: {}`, `devDependencies: {}`) — built strictly on Node.js native modules (`node:http`, `node:https`, `node:sqlite`, `node:crypto`, `node:fs`, `node:path`, `node:child_process`, `node:os`, `node:url`, `node:dns`).  

---

## 1. Root Manifest Reconstruction Summary

- Reconstructed [`package.json`](../package.json) with verified zero-dependency footprint and standard lifecycle scripts (`start`, `backup`, `create-platform-admin`, `tally-connector`, `cloud-agent`, `supervisor`, `test:gateway`).
- Preserved clean `cloud_gateway_service/package.json` (`dependencies: {}`).
- Updated [`README.md`](../README.md), `.gitignore`, and `.dockerignore` cleanly to exclude `archives/`, `backups/`, `storage/`, `.env`, `.master_key`, and `.owner_bootstrap_token`.
- **Frontend Asset Note:** `public/index.html` loads `cdn.tailwindcss.com` and `@phosphor-icons/web` via CDN (`internet` needed for full styling unless bundled locally in a future phase).

---

## 2. Environment Separation (Windows Local vs Cloud SaaS)

| Aspect | Mode A — Windows Local-First | Mode B — Cloud SaaS (Docker / Railway) |
|---|---|---|
| **Bind Host & Port** | `HOST=127.0.0.1`, `PORT=3300` | `HOST=0.0.0.0`, `PORT=3300` (behind HTTPS reverse proxy) |
| **Database & Storage** | `./portal_accounting.db`, `./backups`, `./storage/tenants` | Persistent `/data` block volume (`numReplicas=1`), `COOKIE_SECURE=true` |
| **TallyPrime Connectivity** | Local `tallyConnectorService.js` -> `http://127.0.0.1:9000` (loopback) | Customer local Windows PC runs outbound agent polling HTTPS cloud relay |
| **Payments Lock** | Sandbox only | `LIVE_PAYMENTS_ENABLED=false` until KYC & webhook secret configured |

---

## 3. Clean Setup Commands

1. **Initialize / Reset Clean DB (already executed under Option A):** `node migrations/clean_start_reset.js --execute`
2. **Start Application:** `npm start` (`node server.js`)
3. **Create First Platform Owner & Lifetime Workspace:**
   `node scripts/create_platform_admin.js --username <admin> --password <strong_pwd> --business "<Owner Company>" --business-username <biz_admin>`
4. **Cloud Container Build Check:** Verified `45` clean bundle files via `verify_predeploy_audit.js` with `0` leaked `.db`/`.env`/`.master_key` files.
