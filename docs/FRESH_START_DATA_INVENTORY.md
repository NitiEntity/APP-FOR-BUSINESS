# FRESH START DATA INVENTORY

**Product:** NITI ENTITY Business Connect (`portalledger-business-connect`)  
**Decision:** Option A — Preserve verified source code and modules; remove all legacy/test business data and start clean.  
**Pre-Reset Baseline Captured Before Reset:** `portal_accounting.db` (`1,441,792` bytes + `-wal`/`-shm`)  

---

## 1. Storage Locations Inventoried

| Location | Pre-Reset State | Disposition Under Option A |
|---|---|---|
| Root SQLite Database (`portal_accounting.db`, `-wal`, `-shm`) | `72` tables, `4` tenants, `4` users, `17` customers, `4` sales, `5` journals / `21` lines | Cold-archived with SHA-256 verification; replaced with fresh `73`-table clean DB |
| Root Legacy Pre-Multi-Tenant Snapshots (`portal_accounting.db.bak`, `.phase0_backup_20261106`) | `81,920` bytes & `233,472` bytes (`integrity_check = ok`) | Cold-archived into `archives/pre_clean_start_2026-12-09T12-26-08/legacy_root/` |
| Managed Database Backups (`backups/portal_accounting_backup_*.db`) | `14` timestamped snapshots (`2026-12-05` to `2026-12-09`) | Cold-archived into `archives/pre_clean_start_2026-12-09T12-26-08/backups/`; replaced with `1` clean baseline snapshot |
| Tenant Attachment Root (`storage/tenants/`) | `51` UUID directories (`0` files stored inside) | Removed all `51` stale UUID directories cleanly |
| Cloud Gateway Relay DB (`cloud_gateway_service/data/gateway.db`) | `cloud_inbound_events=0`, `rate_limit_hits=7`, `gateway_audit_logs=2` | Cold-archived and re-initialized empty |

---

## 2. Pre-Reset Business & Legacy Records Cleared

- **Tenants & Auth:** `niti-entity` (`id=2`), `niti-entity-2` (`id=3`), `niti-entity-3` (`id=4`), `4` users (`admin`, `staff`, `NitiEntity`), `2` sessions, `1` reset token, `4` tenant branches, `4` tenant settings, `4` subscriptions, `1` subscription invoice.
- **Billing, Inventory & Accounting:** `17` customers, `4` sales, `4` sale items, `136` services (`78` Niti Entity + `58` legacy default catalog), `11` stock movements, `45` ledger groups, `60` COA accounts, `3` fiscal periods, `5` journal entries, `21` journal lines.
- **CRM, Messaging & Growth:** `1` CRM lead, `1` assignment, `41` follow-ups, `3` renewals, `67` consent logs, `14` Facebook campaigns, `10` lead campaigns, `14` promo templates, `10` GBP posts, `20` Q&As, `8` reviews, `7` WhatsApp conversations, `350` WhatsApp messages, `25` WhatsApp templates, `8` automation rules, `207` automation logs.
- **Connectors, Queues & Telemetry:** `3` tenant connectors, `25` sync queue items, `1` Tally connector, `56` Tally master groups, `21` Tally stock items, `7` reconciliations, `1` report cache, `3` sync audits, `35` Tally vouchers, `23` cloud inbound events, `138` webhook dedup events, `775` audit logs, `7` platform audit logs, `24` production audit checks, `18` backup logs, `26` rate-limit hits.
