# PHASE 1.7 — FINAL READINESS REPORT & PRE-OWNER CHECKLIST

**Target Platform:** NITI ENTITY Business Connect  
**Branch:** `stabilization/phase1-forensic-audit`  
**Live Clean DB Status:** `users = 0`, `platform_admin = 0`, `tenants = 1 (starter-template)` — zero live business records, `.owner_bootstrap_token` untouched.  
**Pre-Edit Backups Retained:** `backups/source_phase1_7_20261209/` (`server.js.bak`, `public/index.html.bak`), Cold Archives (`20/20` SHA-256 verified), DB Backup (`portal_accounting_backup_20261209_175609.db`).

---

## 1. Phase 1.7 Completion Summary

| Deliverable / Objective | Status | Summary |
|---|---|---|
| Journal reversal `404` & error handling (`server.js:8318-8364`) | **COMPLETE** | Returns `404` on cross-tenant / missing / invalid JE ID; `400` on already-reversed / period-locked; preserves `200` valid reversal. Verified `10/10`. |
| Daybook adjustment delete ownership & atomic tx (`server.js:7917-7956`) | **COMPLETE** | Verifies `(id, tenant_id)` upfront; runs atomic SQLite tx (JE reversal + delete); returns `404` on foreign/missing/0-row delete; preserves `200` valid delete. Verified `10/10`. |
| CDN SRI hardening (`public/index.html:35-36`) | **COMPLETE** | Pinned `@phosphor-icons/web@2.1.2/src/index.js` with verified SHA-384 `integrity` + `crossorigin="anonymous"`. Documented `cdn.tailwindcss.com` CORS limitation (`null`) without breaking styles. Verified `0` console errors in Chromium. |
| Regression & UI suites | **COMPLETE** | `verify_phase1_7_hardening` (`10/10`), `verify_phase1_6_audit` (`31/31`), `verify_phase3_accounting` (`20/20`), `verify_phase4_connectors` (`32/32`), `verify_phase5_platform` (`41/41`), `verify_phase6_commercial` (`18/18`), `verify_phase1_5_clean_start` (`19/19`), `verify_predeploy_audit` (`PASS`), plus full Chromium Desktop & Mobile UX audit. |

---

## 2. Section 5 Planning — Secure SMTP & Off-Site Backup Strategy (No Live Credentials Configured)

### A. Secure SMTP Password Recovery Plan
1. **Current Implementation (`server.js:1234-1277`, `.env.production.example:26-31`):** `/api/auth/forgot-password` generates time-bound recovery tokens (`createPasswordResetToken`) and logs `PASSWORD_RESET_REQUESTED` safely without leaking existence; `ALLOW_TEST_RESET_TOKEN=1` is strictly disabled by default. Transactional email dispatch via `SMTP_HOST` / `SMTP_PORT=587` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` is not yet wired in Node (`package.json` has `dependencies: {}`).
2. **Recommended Implementation Before Public Customer Launch:**
   - Use TLS/STARTTLS (`SMTP_PORT=587`, `requireTLS: true`, `rejectUnauthorized: true`) with an API-restricted transactional provider (Postmark, Amazon SES, Resend, or Zoho ZeptoMail) on a verified domain with **SPF, DKIM, and DMARC (`p=quarantine`/`reject`)**.
   - Inject `SMTP_USER` / `SMTP_PASS` solely via host/PaaS encrypted secret manager environment variables — never commit credentials or log password reset tokens/URLs (`resetUrl` expires in <= 15 minutes, single-use hash stored in SQLite).
   - Keep owner/Platform Admin recovery out-of-band or MFA-protected so SMTP compromise cannot bypass Platform Admin access.

### B. Future Off-Site Cloud Backup Replication Plan
1. **Current Implementation (`backup_db.js`, `server.js:421-435`):** `AUTO_BACKUP_ENABLED=true` writes local SQLite snapshots to `PORTAL_BACKUP_DIR` (`/data/backups`). Single-volume backups protect against logical errors but not host disk loss.
2. **Recommended Off-Site Architecture Before Paid Commercial Launch:**
   - **Pre-Upload Client-Side Encryption:** Compress snapshot (`gzip`) and encrypt with **AES-256-GCM** or `age` using an asymmetric/isolated backup key stored outside the DB host before network upload (`backup_<timestamp>.db.gz.enc`).
   - **Upload Target & IAM Least Privilege:** Replicate encrypted artifacts to private object storage (Cloudflare R2 or AWS S3 with **Bucket Versioning** + **Object Lock WORM** governance/compliance retention of 30–90 days). Grant the app container IAM **`PutObject`-only** access (never `DeleteObject` or public read ACLs) so a compromised runtime cannot wipe off-site backups.
   - **Automated Scheduled Restore Drill:** Weekly ephemeral container/worker downloads the latest off-site encrypted archive, decrypts into `/tmp`, runs SQLite `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, and double-entry trigger/balance verification (`verifyRestoreDrill`), and alerts Platform Admin on failure.

---

## 3. Remaining Non-Blocking / Pre-Public-Launch Risks

1. **Payment Gateway Sandbox Lock:** `LIVE_PAYMENTS_ENABLED=false` — live Razorpay/payment keys, merchant KYC, and production webhook verification remain pending future commercial phase.
2. **SMTP Mailer Wiring:** Transactional email transport (`SMTP_*`) still needs provider credentials and email dispatch integration before unattended password-reset emails go live to customers.
3. **Self-Hosted Static CSS/Fonts:** `cdn.tailwindcss.com` (no CORS/SRI) and `@phosphor-icons/web`'s runtime `jsdelivr` CSS imports should be self-hosted under `public/vendor/` before strict public CSP lockdown.
4. **Live External Accounting/Messaging Integration Tests:** TallyPrime (`Port 9000` offline during test) and live Zoho Books / Meta WhatsApp APIs require authorization with real tenant credentials when testing those integrations.
5. **Off-Site Encrypted Cloud Replication:** Pending cloud hosting deployment step (Section 2B above).

---

## 4. Recommendation — First-Owner Account Setup

**RECOMMENDATION: SAFE TO PROCEED WITH FIRST-OWNER ACCOUNT SETUP.**

All confirmed API response hardening (`POST /api/accounting/journals/:id/reverse`, `DELETE /api/daybook/adjustments/:id`), external script SRI pinning (`@phosphor-icons/web@2.1.2`), double-entry accounting integrity, multi-tenant isolation, clean-start DB protection (`users=0`), and responsive UI workflows are verified passing post-edit. Live deployment and live payment processing remain intentionally disabled until separately approved.
