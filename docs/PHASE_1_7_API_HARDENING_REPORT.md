# PHASE 1.7 — API HARDENING REPORT

**Branch:** `stabilization/phase1-forensic-audit`  
**Pre-Edit Source Backup:** `backups/source_phase1_7_20261209/server.js.bak` (SHA-256 `B52E7B80FE0626DE7C221FCFF505EC4B121D44BC43A62B344BD339BEE56770F6`)  
**Verification Suite:** `verify_phase1_7_hardening.js` (`10/10` PASS, `EXIT=0`) on isolated `phase1_7_hardening.db` (`http://127.0.0.1:3387`)  

---

## 1. Journal Entry Reversal (`POST /api/accounting/journals/:id/reverse`)

- **Defect:** Previously `server.js` invoked `reverseJournalEntry(rawDb, currentUser.tenant_id, jeId, ...)` without catching application errors (`'Journal entry not found'`, `'Journal entry is already reversed'`, `'Only posted journal entries can be reversed'`, or locked-period errors) or validating `jeId`. When Tenant B probed Tenant A's `jeId` (or an unknown ID), the unhandled exception fell through to the outer `500` error handler.
- **Hardening Implemented (`server.js:8318-8364`):**
  1. Rejects non-positive / non-integer `jeId` immediately with `HTTP 404` `{ success: false, error: 'Journal entry not found' }`.
  2. Wraps `reverseJournalEntry(rawDb, currentUser.tenant_id, ...)` in a route-local `try/catch`:
     - `'Journal entry not found'` -> `HTTP 404` `{ success: false, error: 'Journal entry not found' }` (identical response whether nonexistent or owned by another tenant — zero cross-tenant oracle).
     - Already-reversed, non-posted, or period-locked errors -> `HTTP 400` `{ success: false, error: msg }`.
     - Valid same-tenant reversal -> `HTTP 200` with audit log entry (`REVERSE_JOURNAL_ENTRY`).

---

## 2. Daybook Adjustment Deletion (`DELETE /api/daybook/adjustments/:id`)

- **Defect:** Previously `server.js` parsed `id` loosely, skipped checking ownership prior to running `DELETE`, and returned `HTTP 200 { success: true }` even when `0` rows matched the authenticated tenant's `id`.
- **Hardening Implemented (`server.js:7917-7956`):**
  1. Rejects non-positive / non-integer `id` with `HTTP 404` `{ success: false, error: 'Cash adjustment not found' }`.
  2. Performs explicit tenant ownership lookup (`SELECT id, adjustment_date, type, category, amount FROM daybook_adjustments WHERE id = ? AND tenant_id = ?`) BEFORE any modification; returns `HTTP 404` if not found for `currentUser.tenant_id`.
  3. Wraps journal reversal (`reverseJournalEntry`) + `DELETE FROM daybook_adjustments WHERE id = ? AND tenant_id = ?` inside an atomic SQLite transaction (`BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK` honoring `rawDb.__inAccountingTx` re-entrancy used by `accountingEngine.js`).
  4. Verifies `delRes.changes > 0` (else `HTTP 404`) before recording audit log (`DELETE_DAYBOOK_ADJUSTMENT`) and returning `HTTP 200`.

---

## 3. Exact Test Evidence

| Test Case | Expected | Actual Result | Status |
|---|---|---|---|
| Cross-tenant `POST /api/accounting/journals/:id/reverse` (Tenant B -> Tenant A `jeId`) | `HTTP 404`, Tenant A JE remains `posted`, zero data leak | `status=404`, `aStatus=posted`, `err="Journal entry not found"` | **PASS** |
| Missing / malformed journal reversal ID (`999999`, `notanumber`) | `HTTP 404` | `404, 404` | **PASS** |
| Valid same-tenant reversal + repeat attempt + Trial Balance check | Reversal `200` (`status=reversed`), repeat `400`, TB balanced | `valid=200`, `status=reversed`, `repeat=400`, `tbBalanced=true`, `diff=0` | **PASS** |
| Cross-tenant `DELETE /api/daybook/adjustments/:id` (Tenant B -> Tenant A `adjId`) | `HTTP 404`, Tenant A adjustment preserved | `status=404`, `aCount=1`, `err="Cash adjustment not found"` | **PASS** |
| Missing / malformed adjustment delete ID (`999999`, `badid`) | `HTTP 404` | `404, 404` | **PASS** |
| Valid same-tenant `DELETE /api/daybook/adjustments/:id` | Delete `200`, `count=0`, auto JE marked `reversed`, TB balanced | `del=200`, `count=0`, `je=reversed`, `tbBalanced=true`, `diff=0` | **PASS** |
