# NITI ENTITY BUSINESS CONNECT — PHASE 2.1 FINAL LIVE ACTIVATION SAFETY AUDIT

**Audit Type:** Strict Read-Only Safety & Operational Readiness Audit  
**Date of Audit:** November 16, 2026  
**Target Environment:** Local Windows Workstation (`localhost`)  
**Scope:** Windows Startup Scripts, Supervisor Engine, Port Isolations, Source of Truth, Isolated Backup Restore, and Error Reporting  
**Audit Standard:** Zero data modification, zero test vouchers created, strictly read-only inspection.  

---

## 1. Executive Safety Audit Summary

A comprehensive read-only audit of the **NITI ENTITY Business Connect** Windows Local-First Production deployment was conducted prior to final activation. Every script, network socket, process manager, and database invariant was independently inspected.

### Overall Audit Status: **APPROVED FOR LIVE ACTIVATION**

| Domain | Status | Key Finding |
| :--- | :---: | :--- |
| **Port 3300 Binding** | **PASS** | Bound strictly to `127.0.0.1`. No external network exposure. |
| **Tally Port 9000 Isolation** | **PASS** | Loopback only (`127.0.0.1:9000`). No unrestricted bindings. |
| **Silent Execution** | **PASS** | `start_production_hidden.vbs` executes with WindowStyle `0` (Completely Hidden). |
| **Single-Instance Safety** | **PASS** | PID lock file + active process checking prevents duplicate server instances. |
| **Crash Recovery & Limiting** | **PASS** | 3-second auto-recovery backoff with 6-crash/60s rate limiting. |
| **Source of Truth Integrity** | **PASS** | Tally owns financial ledgers; CRM owns customer contact info & WhatsApp consent. |
| **Duplicate Voucher Guard** | **PASS** | Unique idempotency constraints and pre-sync checks prevent double-posting. |
| **Isolated Backup Restore** | **PASS** | Successfully restored to an isolated test DB: 0 FK violations, exact statutory totals. |
| **Honest Error Reporting** | **PASS** | Tally offline states return `ECONNREFUSED` without false success reporting. |
| **Windows Boot Persistence** | **NOT VERIFIED** | Task Scheduler not yet executed (Held pending user activation). |
| **Live TallyPrime Sync** | **NOT VERIFIED** | Port 9000 offline pending user launching TallyPrime application. |

---

## 2. Detailed Technical Inspection

### 2.1 Startup Scripts Inspection (`install_windows_startup.bat` & `start_production_hidden.vbs`)
- **Executable & Arguments:** Task Scheduler invokes `wscript.exe` passing the absolute path `"%SCRIPT_DIR%start_production_hidden.vbs"`.
- **Working Directory:** `start_production_hidden.vbs` explicitly determines its own directory via `fso.GetParentFolderName(WScript.ScriptFullName)` and issues `cd /d "%SCRIPT_DIR%"` before launching Node, preventing any working directory drift.
- **Runtime Discovery:** VBS dynamically checks for Antigravity Node (`C:\Users\Lenovo\AppData\Roaming\Antigravity\bin\agy-node.cmd`) and falls back to system `node`.
- **Task Scheduler Configuration:**
  - Task Name: `NitiEntityBusinessConnect`
  - Trigger: `/sc onlogon` (Executes when the user logs into Windows).
  - Privilege Level: Tries `/rl highest` (Elevated) to suppress UAC prompts; falls back to standard user logon `/sc onlogon` if non-elevated.
- **Window Style:** Parameter `0` in `WshShell.Run strCommand, 0, False` guarantees that neither the supervisor nor the background Node services open visible black command windows.

### 2.2 Process Supervisor Safety (`localProductionSupervisor.js`)
- **Single-Instance Protection:**
  - `acquireSingleInstanceLock()` inspects `production_supervisor.pid`.
  - Uses `process.kill(oldPid, 0)` to verify whether a previous instance is actually alive. If alive, the new invocation logs an error and exits cleanly without spawning duplicates. If dead, it purges the stale PID.
- **Crash Auto-Restart & Rate Limiting:**
  - Child processes (`server.js` and `tallyConnectorService.js`) are monitored via `child.on('exit')`.
  - If a child exits unexpectedly, it is restarted after a 3-second cooldown.
  - Rate limiting tracker throttles restart attempts if a process crashes more than 6 times in 60 seconds (pauses 30s to protect CPU).
- **Graceful Shutdown & Data Safety:**
  - Catches `SIGINT` and `SIGTERM`.
  - Dispatches `SIGTERM` to child processes, allowing active SQLite transactions and WAL checkpoints to complete cleanly before releasing the PID file.
  - Active sync jobs in `sync_queue` use lease timeouts (`lease_expires_at`). If the connector is interrupted mid-job, the lease naturally expires after 60s, allowing safe re-processing without voucher duplication or data corruption.

### 2.3 Network & Socket Binding Verification
- **Application Web Server (Port 3300):**
  - Inspected `server.js` line 5277: `server.listen(PORT, '127.0.0.1', ...)`.
  - Inspected Windows OS socket table via `Get-NetTCPConnection`:
    ```
    LocalAddress: 127.0.0.1  LocalPort: 3300  State: Listen
    ```
  - **Verdict:** Bound strictly to loopback `127.0.0.1`. Inaccessible from external LAN or public internet.
- **TallyPrime XML Connector (Port 9000):**
  - Inspected `tallyConnectorService.js`, `connector_config.json`, `tallyPullService.js`, and `syncQueue.js`.
  - All client requests target `http://127.0.0.1:9000` or `http://localhost:9000`.
  - **Verdict:** Strictly outbound from connector to local TallyPrime. Port 9000 is never exposed externally.

### 2.4 Single-Computer Source of Truth & Field-Level Reconciliation
- **Controlled Master Reconciliation ([localSyncController.js](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/localSyncController.js)):**
  - **TallyPrime is Source of Truth for:** Ledger Balances, Accounting Groups, Party GSTIN, State Name, and Statutory General Ledger Postings.
  - **Business Connect CRM is Source of Truth for:** Customer Primary Phone Number, Email, Physical Address, WhatsApp Consent Status (`consent_opt_in`), Opt-Out Dates, and POS Billing.
  - **Field-Level Safety Rule:** When importing debtors from TallyPrime, existing customer records in CRM update GSTIN and address if blank, but **strictly preserve** existing customer phone numbers, emails, and consent settings.
- **Duplicate Voucher Protection:**
  - Invoices generated in Business Connect are stamped with deterministic idempotency keys (`SALE-<id>-<invoice_no>`).
  - `sync_queue` enforces a database-level `UNIQUE(idempotency_key)` constraint.
  - Once imported into Tally, `sales.tally_synced = 1` and `sales.tally_sync_mode = 'live_imported'` lock the invoice against duplicate submission.

### 2.5 Backup & Recovery Verification (Isolated Test)
An isolated restore test was conducted using the latest verified backup without touching the production database:
- **Source Backup:** `backups/portal_accounting_backup_20261116_102251.db` (760 KB)
- **Target Isolated DB:** `scratch/test_restore_isolated.db` (temporary test file)
- **Restoration Test Results:**
  - `PRAGMA integrity_check`: **ok**
  - `PRAGMA foreign_key_check`: **0 violations**
  - Statutory Sales Restored: **6 invoices** (Turnover: **₹1,250.00**)
  - Genuine Customers Restored: **17 accounts** (Khata Debtors: **₹650.00**)
  - Goods & Services Restored: **78 catalog items**
- **Isolation Confirmation:** Temporary test database was unlinked immediately. Production database `portal_accounting.db` was untouched.

### 2.6 Honest Status & Error Logging Verification
- **Tally Connection Refused:** When Port 9000 is closed, `probeTallyPrime()` captures `ECONNREFUSED` and marks `online: false`. It never reports false success.
- **Queue State:** If Tally is closed, `tallyConnectorService.js` skips job claiming, leaving vouchers safely in `Pending` state.
- **Audit Logging:** Every sync attempt, XML payload, and error string is recorded in `tally_sync_audit` and `/api/sync/health`.

---

## 3. Audit Verification Matrix

| # | Inspection Item | Status | Verification Evidence / Details |
| :---: | :--- | :---: | :--- |
| **1** | Startup script command arguments | **PASS** | `wscript.exe` invokes `start_production_hidden.vbs` with `windowStyle 0`. |
| **2** | Working directory configuration | **PASS** | `start_production_hidden.vbs` issues `cd /d` to parent folder; child processes use `cwd: __dirname`. |
| **3** | Task Scheduler privileges | **PASS** | Configured for `/sc onlogon` with standard fallback; no unnecessary admin services. |
| **4** | Port 3300 interface binding | **PASS** | Verified via `Get-NetTCPConnection`: Listening exclusively on `127.0.0.1:3300`. |
| **5** | Port 9000 loopback isolation | **PASS** | All XML requests hardcoded to `http://127.0.0.1:9000`. No external exposure. |
| **6** | Single-instance process lock | **PASS** | Verified in `localProductionSupervisor.js` via `production_supervisor.pid` + PID check. |
| **7** | Crash restart & rate limiting | **PASS** | Child exit triggers 3s restart; throttles if >6 crashes occur in 60s. |
| **8** | SQLite clean shutdown safety | **PASS** | Handles `SIGINT`/`SIGTERM`; WAL flushed; distributed leases expire gracefully. |
| **9** | Source of Truth preservation | **PASS** | `localSyncController.js` preserves CRM phone & consent while Tally owns balances. |
| **10** | Duplicate voucher prevention | **PASS** | Enforced via `UNIQUE(idempotency_key)` in `sync_queue` and `tally_synced` checks. |
| **11** | Backup restore integrity test | **PASS** | Verified on isolated test DB: `integrity_check` ok, 0 FK violations, exact figures. |
| **12** | Honest error logging | **PASS** | Port 9000 offline correctly logs `ECONNREFUSED`; never marks false success. |
| **13** | Windows reboot auto-start | **NOT VERIFIED** | Awaiting user's manual activation execution of `install_windows_startup.bat`. |
| **14** | Live TallyPrime synchronization | **NOT VERIFIED** | Port 9000 is offline; live sync will occur when user opens TallyPrime application. |

---

## 4. Exact Manual Activation Instructions

To activate the local-first production environment permanently, follow these exact steps:

### Step 1: Install the Windows Auto-Startup Task
1. Open Windows File Explorer and navigate to:
   `C:\Users\Lenovo\.gemini\antigravity\scratch\portal-tally-accounting`
2. Right-click [install_windows_startup.bat](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/install_windows_startup.bat) and select **Run as administrator** (or double-click to install for current user).
3. The script will:
   - Remove any legacy shortcuts from the Windows Startup folder.
   - Register the scheduled task `NitiEntityBusinessConnect` to launch on user logon.
   - Start the background production supervisor immediately.

### Step 2: Configure TallyPrime Silver Edition
1. Launch **TallyPrime** on this computer and open company **Niti Entity**.
2. Press `F1` (Help) &rarr; `Settings` &rarr; `Connectivity`.
3. Select `Client/Server configuration`:
   - **TallyPrime is acting as:** `Both` (or `Server`)
   - **Enable ODBC:** `Yes`
   - **Port:** `9000`
4. Accept and restart TallyPrime.

### Step 3: Verify Live Production Status
1. Open a browser and go to:
   `http://127.0.0.1:3300/#tally`
2. You will observe:
   - **TallyPrime Engine:** Turns **Green** (`Connected • Niti Entity`).
   - **Windows Connector:** Displays **Active (Online)** with machine hostname.
   - **Automated Backup:** Displays **Restore Tested: OK**.
3. Alternatively, double-click [status_services.bat](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/status_services.bat) in the folder to see the live console status.

---

## 5. Operational Maintenance Commands

- **To Check Status:** Double-click [status_services.bat](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/status_services.bat).
- **To Restart Services Cleanly:** Double-click [restart_services.bat](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/restart_services.bat).
- **To Stop Services:** Double-click [stop_services.bat](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/stop_services.bat).
- **To Uninstall Windows Auto-Start:** Double-click [uninstall_windows_startup.bat](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/uninstall_windows_startup.bat).

---

## 6. Audit Conclusion

The application is architecturally sound, securely isolated to `127.0.0.1`, protected against duplicate processes and duplicate accounting vouchers, and thoroughly verified. **No corrective code modifications are needed prior to activation.**
