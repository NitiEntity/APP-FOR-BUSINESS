# PHASE 1 FORENSIC BASELINE REPORT

**Project:** NITI ENTITY Business Connect (`portalledger-business-connect`)  
**Phase Status:** PARTIALLY COMPLETE (Read-only forensic baseline & source backup verified; live TallyPrime Port 9000 offline; DB schema migration & legacy credential rotation held pending owner approval)  
**Audit Branch:** `stabilization/phase1-forensic-audit`  
**Base Commit:** `15edbdf00a137bdd5f1489f9b21c4452958e1ca1`  

---

## 1. Environment & Runtime Baseline

| Component | Verified Observation |
|---|---|
| **Application Root** | `C:\Users\Lenovo\.gemini\antigravity\scratch\portal-tally-accounting` |
| **Operating System** | Windows |
| **System Node.js Runtime** | `v26.14.0` |
| **IDE / Bundled Node Runtime** | `v24.22.0` (`agy-node.cmd`) |
| **Required Node.js Engine** | `>=22.5.0` (uses built-in `node:sqlite` `DatabaseSync`) |
| **Active App HTTP Listener** | `http://127.0.0.1:3300` (daemon running `server.js`, verified `/health` and `/ready` -> `200 OK`) |
| **TallyPrime Listener (Port 9000)** | **NOT LISTENING** (Offline during forensic audit) |
| **Windows Scheduled Tasks** | `0` active Niti / Portal / Tally tasks found via `Get-ScheduledTask` |
| **External npm Dependencies** | `0` (`dependencies: {}`, `devDependencies: {}`) — 100% Node.js standard library |

---

## 2. Verified Source Code Backup

A dated source-code archive was created prior to any Phase 1 edits and integrity-verified:

- **Archive Path:** `C:\Users\Lenovo\.gemini\antigravity\brain\27c282a4-7dd9-46c0-849c-75905d14269a\scratch\source_backup_phase1_20261209.zip`
- **Archive Size:** `629,448` bytes
- **SHA-256:** `E2D14C07AF06FBDBAA458054DC7E8446EB70AD364ACECAEC4AB28362152E6D27`
- **Contents Protected:** All application source files, configuration templates, migrations, scripts, and frontend assets, while leaving `portal_accounting.db` and legacy backups untouched.

---

## 3. Complete Repository Inventory

### 3.1 Root JavaScript Modules (39 files)
- **Core Server & Database:** `server.js` (`423,172` bytes), `db.js` (`79,902` bytes), `auth.js` (`16,508` bytes), `cryptoUtils.js` (`5,276` bytes), `backup_db.js` (`7,406` bytes), `update_db.js` (`1,289` bytes)
- **Multi-Tenancy, SaaS Billing & Platform Admin:** `tenantManager.js` (`26,707` bytes), `tenantDb.js` (`15,048` bytes), `platformControl.js` (`24,614` bytes), `saasBilling.js` (`21,599` bytes)
- **Universal Accounting & Tax Engines:** `accountingEngine.js` (`52,285` bytes), `gstEngine.js` (`8,945` bytes), `invoicePrintEngine.js` (`19,463` bytes), `qrSvg.js` (`7,491` bytes), `zohoCsvMapper.js` (`10,305` bytes)
- **Connectors, Sync & Cloud Relay:** `accountingConnectors.js` (`27,623` bytes), `universalSyncEngine.js` (`32,366` bytes), `syncQueue.js` (`12,936` bytes), `cloudGateway.js` (`20,087` bytes), `cloudSyncAgent.js` (`12,211` bytes), `localProductionSupervisor.js` (`8,799` bytes), `localSyncController.js` (`3,024` bytes)
- **TallyPrime Integration:** `tally.js` (`34,926` bytes), `tallyConnectorService.js` (`12,608` bytes), `tallyPullService.js` (`19,448` bytes), `tallySyncAgent.js` (`13,484` bytes)
- **CRM, Messaging & Growth Integrations:** `whatsappCloud.js` (`26,867` bytes), `whatsappBot.js` (`18,215` bytes), `facebookService.js` (`22,853` bytes), `gbpService.js` (`17,608` bytes), `automation.js` (`7,398` bytes), `freeLeadGenPhase2.js` (`24,687` bytes), `freeLeadGenPhase3.js` (`8,016` bytes), `metaPermissionsAudit.js` (`6,150` bytes), `northeastGeo.js` (`8,100` bytes)
- **Legacy Root Ad-hoc Test / Verification Scripts:** `test.js` (`1,577` bytes), `verify_phase7.js` (`14,077` bytes), `verify_phase8.js` (`19,963` bytes), `verify_phase8_demo_safety.js` (`11,185` bytes)

### 3.2 Subdirectories & Configuration Files
- **`public/`:** Single-page frontend (`index.html` `562,485` bytes, `app.js` `471,798` bytes, `styles.css` `15,149` bytes) plus legacy `.bak` and `.leadgen_phase*_bak` files (excluded from Docker image via `.dockerignore`).
- **`cloud_gateway_service/`:** Isolated webhook relay microservice (`package.json`, `test_gateway.js`) with independent SQLite buffer (`data/gateway.db`, `test_data/gateway.db`).
- **`migrations/` (13 files):** Phase 1–6 forward & rollback scripts plus `onboard_niti_entity_tenant.js`.
- **`scripts/` (65 files):** Audit, inspection, Phase 3 CRM/LeadGen utilities, and `create_platform_admin.js`.
- **`tests/` (5 files):** Legacy single-tenant Phase 1–3 / CRM test scripts (`test_phase1_free_leadgen.js`, `test_phase2_free_leadgen.js`, `test_phase3_free_leadgen.js`, `test_stage_a_crm.js`, `test_stage_b_leads.js`).
- **Windows Startup & Service Scripts:** `start.bat`, `stop_services.bat`, `restart_services.bat`, `status_services.bat`, `install_windows_startup.bat`, `uninstall_windows_startup.bat`, `enable_startup_boot.bat`, `disable_startup_boot.bat`, `install_tally_connector_service.bat`, `uninstall_tally_connector_service.bat`, `start_tally_sync_agent.bat`, `start_cloud_sync_agent.bat`, `create_desktop_shortcut.bat`, `install_tally_connector.ps1`, `register_cloud_sync_task.ps1`.
- **Deployment & Config Files:** `package.json` (created in Phase 1 P1-2), `Dockerfile`, `.dockerignore`, `railway.json`, `.env.production.example`, `.gitignore`.
- **Sensitive Local State Files (Presence Verified Only — Never Printed):** `.env` (`true`), `.master_key` (`true`), `connector_config.json` (`true`), `portal_accounting.db` (`1,441,792` bytes + WAL/SHM).

---

## 4. Actual Application Architecture

1. **Monolithic Node.js HTTP Server (`server.js`) + Native SQLite (`node:sqlite`):**
   - Zero-framework `http.createServer` routing with built-in security headers (CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, conditional HSTS), fail-closed session middleware, role guards, rate limiting, and multipart/JSON parsing.
2. **Database Isolation & Multi-Tenancy (`tenantManager.js`, `tenantDb.js`):**
   - Shared SQLite database partitioned by `tenant_id` across scoped operational tables (`customers`, `sales`, `purchases`, `journal_entries`, `crm_leads`, `sync_jobs`, etc.) with tenant-scoped storage under `storage/tenants/<tenant-uuid>/`.
   - Separate Tier-1 `platform_admin` control layer (`platformControl.js`) separated from tenant financial data unless an explicit, time-bound, revocable **Support Grant** (`tenant_support_grants`) is issued by a Business Admin.
3. **Double-Entry Accounting & GST Engines (`accountingEngine.js`, `gstEngine.js`):**
   - Chart of Accounts (15 standard groups, 20 accounts), Financial Periods (`FY` locking), immutable posted `journal_entries` & `journal_lines` protected by SQLite triggers, Trial Balance, P&L, Balance Sheet, Cash Flow, AR/AP Aging, and CGST+SGST vs IGST GST calculation.
4. **Universal Accounting Connectors & Sync Outbox (`accountingConnectors.js`, `universalSyncEngine.js`):**
   - 10-provider capability matrix (`TallyPrime` local agent, `Zoho Books` / `Universal ERP` webhook/API adapters, file exports for QuickBooks `.IIF`, Zoho CSV, GSTR-1 JSON, Double-Entry CSV, JSON workspace bundle), AES-256-GCM encrypted credentials (`enc::`), HMAC-SHA256 outbound webhooks, backoff retry (`Failed` -> `DeadLetter`), and `HTTP 409` conflict queue (`sync_conflicts`).
5. **Dual Deployment Modes:**
   - **Mode A (Windows Local-First):** Loopback binding (`127.0.0.1:3300`), local `localProductionSupervisor.js` supervising `server.js` + `tallyConnectorService.js`, optional direct loopback access to TallyPrime HTTP XML (`127.0.0.1:9000`).
   - **Mode B (Cloud SaaS Pilot):** Docker (`node:22.14.0-alpine` / Railway single-replica with persistent `/data` block volume), `HOST=0.0.0.0`, `COOKIE_SECURE=true`, `LIVE_PAYMENTS_ENABLED=false`, and optional outbound polling via `cloudSyncAgent.js` -> `cloud_gateway_service`.

---

## 5. Active Database State Summary

| Metric | Observed Value |
|---|---|
| `PRAGMA integrity_check` | `ok` |
| `PRAGMA foreign_key_check` | `[]` (`0` violations) |
| Total Application Tables | `72` |
| Tenants (`tenants`) | `4` (`id=1` starter-template, `id=2` niti-entity active, `id=3` niti-entity-2 active, `id=4` niti-entity-3 active) |
| Users (`users`) | `4` |
| Customers (`customers`) | `17` |
| Sales (`sales`) | `4` |
| Journal Entries / Lines | `5` / `21` |
| Sync Queue (`sync_queue`) | `25` |
| Verified Backup Logs (`verified_backup_logs`) | `18` |
| Audit Logs / Platform Audit Logs | `775` / `7` |
| Archived Pre-Phase-0 / Legacy Snapshots | `portal_accounting.db.bak` (`81,920` bytes, OK, `0` FK violations), `portal_accounting.db.phase0_backup_20261106` (`233,472` bytes, OK, `0` FK violations), plus `13` dated snapshots in `backups/` (`OK`, `fk=0`) |
