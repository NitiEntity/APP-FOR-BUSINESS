# DATA DELETION & CLEAN-START EXECUTION PLAN

**Executed Script:** `migrations/clean_start_reset.js` (Commit `3d7077f`)  
**Safety Principle:** Zero `DROP DATABASE` or destructive blanket overwrite; full WAL checkpoint, SHA-256 cold archive, trigger-preserving DDL rebuild, and isolated backup verification.  

---

## 1. Execution Sequence Used

1. **Daemon Shutdown & WAL Flush:** Stopped active Node HTTP daemon (`Port 3300`) cleanly and ran `PRAGMA wal_checkpoint(TRUNCATE)` on `portal_accounting.db`, confirming pre-reset `PRAGMA integrity_check = ok`.
2. **Cold Archive With Cryptographic Verification:** Copied & verified SHA-256 checksums for all `20` files (`portal_accounting.db`, `-wal`, `-shm`, legacy root snapshots, `14` `backups/*.db` files, and `cloud_gateway_service/data/gateway.db`) into `archives/pre_clean_start_2026-12-09T12-26-08/` with [ARCHIVE_MANIFEST.json](../archives/pre_clean_start_2026-12-09T12-26-08/ARCHIVE_MANIFEST.json).
3. **Why Clean DDL Rebuild Instead of `DELETE`:** `journal_lines` enforces SQLite trigger `trg_jl_immutable_delete` raising `ABORT` if posted journal lines are deleted directly via cascading SQL `DELETE`. Rebuilding from verified schema DDL (`table`, `index`, `view`, `trigger`) preserves all triggers and foreign keys cleanly while resetting `sqlite_sequence` IDs to `1`.
4. **System Configuration & Template Re-Seed:**
   - Added `schema_migrations` tracking (`phase1_to_6_baseline`, `phase1_5_clean_start_v1`).
   - Added configurable `saas_plan_configs`, `saas_platform_settings`, and `is_lifetime_free` / `entitlement_source` columns.
   - Re-seeded strictly neutral system template (`tenant_id = 1`, `starter-template`, `'My Business'`, `8` system `tenant_modules`, neutral `settings` row `1`).
5. **Storage & Gateway Reset:** Removed `51` empty legacy UUID directories under `storage/tenants/` and recreated empty `cloud_gateway_service/data/gateway.db`.
6. **Baseline Snapshot:** Executed `performBackup()` generating clean baseline [portal_accounting_backup_20261209_175609.db](../backups/portal_accounting_backup_20261209_175609.db).

---

## 2. Recovery Procedure

To roll back to the pre-reset database state if ever needed:
1. Stop `server.js` (`Port 3300`).
2. Move active `portal_accounting.db` (`-wal`/`-shm`) to a temporary folder.
3. Restore `archives/pre_clean_start_2026-12-09T12-26-08/live_db/portal_accounting.db` and check SHA-256 against `ARCHIVE_MANIFEST.json`.
4. Restart `server.js`. **Archive files remain untouched until explicitly released by the owner.**
