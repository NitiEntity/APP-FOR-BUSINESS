# PHASE 1 DATABASE INTEGRITY REPORT

**Database Engine:** SQLite via Node.js native `node:sqlite` (`DatabaseSync`)  
**Live DB Path:** `C:\Users\Lenovo\.gemini\antigravity\scratch\portal-tally-accounting\portal_accounting.db`  
**Audit Posture:** Strictly Read-Only inspection on live database; all mutation/trigger/restore drills executed on isolated copies only.  

---

## 1. Live Database Health & Configuration

| Check | Result |
|---|---|
| `PRAGMA integrity_check` | `ok` |
| `PRAGMA foreign_key_check` | `[]` (`0` violations across all 72 tables) |
| Journal Mode | `WAL` (`portal_accounting.db` = `1,441,792` bytes, `-wal` = `4,120,032` bytes, `-shm` = `32,768` bytes) |
| Foreign Key Enforcement | Enabled (`PRAGMA foreign_keys = ON` in `db.js`) |
| `schema_migrations` Table | **Absent (`null`)** — migration history is not tracked in a schema version table |

---

## 2. Live Tenant & Core Table Inventory (Read-Only Snapshot)

### 2.1 Active Tenants (`tenants`)
| ID | Slug | Business Name | Status | Onboarding Completed |
|---|---|---|---|---|
| 1 | `starter-template` | `My Business` | `template` | `0` |
| 2 | `niti-entity` | `Niti Entity` | `active` | `1` |
| 3 | `niti-entity-2` | `NITI ENTITY` | `active` | `1` |
| 4 | `niti-entity-3` | `NITI ENTITY` | `active` | `1` |

### 2.2 Row Counts Across Key Tables
- `users`: `4` (`id=1 admin`, `id=2 staff` on `tenant_id=2` with `must_change_password=1`; `id=3`, `id=4` `NitiEntity` on `tenant_id=3,4`)
- `tenant_settings`: `4`
- `customers`: `17`
- `sales`: `4`
- `purchases`: `0`
- `credit_debit_notes`: `0`
- `journal_entries`: `5`
- `journal_lines`: `21`
- `sync_queue`: `25`
- `sync_jobs`: `0`
- `verified_backup_logs`: `18`
- `audit_logs`: `775`
- `platform_audit_logs`: `7`

---

## 3. Existing Database Backups & Integrity Verification

All existing database snapshots were inspected read-only without modification:

1. **Pre-Multi-Tenant Root Snapshots:**
   - `portal_accounting.db.bak`: `81,920` bytes | SHA-256 `149F1318E45D6C32190ED4A83DD26914199D76DD118699E0589CA587A422CFF0` | `integrity_check = ok`, `fk = 0`, `sales = 0`, `customers = 11`
   - `portal_accounting.db.phase0_backup_20261106`: `233,472` bytes | SHA-256 `08D539600027018F343ACF403320D15BCA157AACBE09E02F80AB4992F8C7CA7B` | `integrity_check = ok`, `fk = 0`, `sales = 5`, `customers = 12`
2. **Managed Timestamped Snapshots in `backups/` (13 files):**
   - Range: `portal_accounting_backup_20261205_160045.db` (`569,344` bytes) through `portal_accounting_backup_20261206_164914.db` (`1,392,640` bytes).
   - Verification status across all 13 snapshots: `integrity_check = ok`, `fk = 0` (latest snapshots retain `sales = 4`, `customers = 17` / `18`).

---

## 4. Double-Entry Immutability & Transaction Atomicity (Isolated Test Proof)

Executed `verify_phase3_accounting.js` against an isolated ephemeral test database (Port `3397`):

- **Unbalanced Journal Rejection (`400`):** Attempted `Debits (1000.00) != Credits (950.00)` rejected cleanly.
- **SQLite DB Triggers Verified:** Direct SQL mutation (`DELETE`) on posted `journal_lines` and unbalanced `journal_entries` posting were both blocked at the SQLite trigger layer (`del=true`, `unbal=true`).
- **Mathematical Accounting Invariants Verified (`20/20` Checks Passed):**
  - Trial Balance strictly balanced (`Dr = 14,310`, `Cr = 14,310`, `diff = 0`).
  - Balance Sheet equation strictly holds (`Assets = 12,310`, `Liabilities + Equity + Net Profit = 12,310`, `NetProfit = 500`).
  - Cash Flow ties out exactly (`Inflows 16,540 - Outflows 5,000 = 11,540` matching liquid ledger balance).
  - Closed Financial Period (`FY 2026-27`) blocks backdated postings (`409 Conflict`).
  - Reversal journal (`JV-RV-00001`) creates exact mirror entries while keeping Balance Sheet balanced.

---

## 5. Isolated Backup & Restore Drill Proof

Executed `verify_predeploy_audit.js` on a simulated `/scratch/audit_dr_sim/` copy of the database:

- **Backup Creation (`backup_db.js`):** Completed `PRAGMA wal_checkpoint(TRUNCATE)` -> `1,441,792` bytes, `integrity = OK`, `fkViolations = 0`.
- **Restore & Integrity Probe:** Restored copy verified `integrity = ok`, `quick = ok`, `fkViolations = 0`, `tenantCount = 4`, `postedJournals = 5`, `balancedJournals = true`, with zero leftover test probes.

---

## 6. Deferred Migration Defect (Requires Owner Approval)

- **P1/P2 Finding:** `portal_accounting.db` lacks a `schema_migrations` version-tracking table (`sqlite_master` returned `null`). Future migrations rely on defensive `PRAGMA table_info` checks inside `db.js` and manual files under `migrations/`.
- **Action Status:** **STOPPED** in accordance with Phase 1 Section 13 (zero unauthorized DB schema modifications). Upon owner approval, create `schema_migrations (id, version, applied_at, checksum)` and backfill verified Phase 1–6 migration markers inside a backed-up transaction.
