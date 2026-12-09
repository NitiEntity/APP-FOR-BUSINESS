# PortalLedger Business Connect (Multi-Tenant ERP, Accounting & CRM Platform)

Multi-tenant business management platform with built-in Indian GST double-entry accounting, multi-accounting software connectors (TallyPrime local XML agent, Zoho/QuickBooks/Xero/BUSY/Marg/Vyapar/ClearTax packs, HMAC webhooks), CRM lead pipeline, WhatsApp Business Cloud API, and Tier-1 SaaS governance.

---

## Runtime Requirements & Dependencies

- **Node.js Engine**: `>= 22.5.0` (verified on Node `v24.22.0` and `v26.14.0`) — required for native `node:sqlite` (`DatabaseSync`).
- **Third-Party Dependencies**: **Zero** external npm packages at runtime or build time; relies exclusively on Node.js standard library built-in modules (`node:sqlite`, `node:crypto`, `node:http`, `node:https`, `node:fs`, `node:path`, `node:os`, `node:child_process`, `node:dns`, `node:url`).

---

## Two Deployment Modes

### Mode A: Windows Local-First (Shop PC + TallyPrime Port 9000)
1. Start TallyPrime locally with Client/Server XML enabled on `127.0.0.1:9000` (never exposed to LAN/WAN).
2. Run `start.bat` or `node server.js` (defaults safely to `HOST=127.0.0.1`, `PORT=3300`).
3. On first run, complete the **Business Registration & Onboarding Wizard** in the browser (`http://127.0.0.1:3300`) — no default insecure passwords exist.
4. Use `localProductionSupervisor.js` / `start_cloud_sync_agent.bat` for local service supervision and outbound-only HTTPS polling via `cloud_gateway_service`.

### Mode B: Cloud SaaS Container (Multi-Tenant Hosting)
1. Use root `Dockerfile`, `.dockerignore`, `railway.json`, and `.env.production.example`.
2. Mount a persistent SSD volume at `/data` (`PORTAL_DB_PATH=/data/portal_accounting.db`, `PORTAL_BACKUP_DIR=/data/backups`, `PORTAL_STORAGE_ROOT=/data/storage/tenants`) with `numReplicas: 1`.
3. Provision a Tier-1 Platform Admin via CLI without hardcoded credentials:
   ```bash
   node scripts/create_platform_admin.js --username platform_owner --password "<StrongPassphrase>"
   ```

---

## Security & Backup Notes

- Authentication is **strict fail-closed** across all non-public `/api/*` endpoints with `scrypt` salted password hashes, lockout after 5 failures, and time-bound reset tokens.
- Meta WhatsApp / Facebook webhooks require tenant-configured verify tokens and fail-closed `X-Hub-Signature-256` HMAC validation.
- Create verified WAL snapshots anytime with `npm run backup` (`node backup_db.js`). Never commit `.env`, `.master_key`, or `*.db` files to Git.
