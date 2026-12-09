# PHASE 1.6 — TENANT ISOLATION SECURITY REPORT

**Test Harness:** Isolated ephemeral instance (`http://127.0.0.1:3389`, `phase1_6_audit.db`) with Tenant A (`Alpha Traders LLP`, `tidA=3`) vs Tenant B (`Beta Services Co`, `tidB=4`) + Owner Workspace (`tidOwner=2`)  
**Suite Executed:** `verify_phase1_6_audit.js` (`31` total checks) + `verify_phase4_connectors.js` (`32/32`) + `verify_phase5_platform.js` (`41/41`)  

---

## 1. Cross-Tenant Isolation Matrix Across All 15 Resource Domains

| # | Test Name | Expected Result | Actual Result | Pass / Fail | Evidence | Risk Level | Remaining Action |
|---|---|---|---|---|---|---|---|
| 1 | **Customers** (list + direct ID GET `/360` + PUT) | Tenant B sees `0` Alpha customers; direct ID `404` | `listNames="Walk in Customer"`, `/customers/4/360` `404`, `PUT /customers/4` `404` | **PASS** | `verify_phase1_6_audit.js` | Low | None |
| 2 | **Suppliers & Purchases** (list + direct ID DELETE) | Tenant B sees `0` Alpha purchases; direct ID `404` | `count=0`, `DELETE /api/purchases/1` -> `404` | **PASS** | `verify_phase1_6_audit.js` | Low | None |
| 3 | **Sales & Invoices** (list + direct ID GET/DELETE) | Tenant B sees `0` Alpha sales; direct IDs `404` | `salesCount=0`, `GET /api/sales/2` `404`, `GET /api/invoices/2` `404`, `DELETE /api/sales/2` `404` | **PASS** | `verify_phase1_6_audit.js` | Low | None |
| 4 | **Expenses** (`daybook_adjustments` read + DELETE ID) | Tenant B sees `0`; Tenant A expense remains intact | `bExp=0`, `aExpAfter=1` (protected by `createTenantDb` `WHERE tenant_id`); **note `DELETE` returned `200` on 0 rows** | **PASS (with HTTP code note)** | `verify_phase1_6_audit.js` + `server.js:7864` | Low | P3: Return `404` when `changes === 0` in future cleanup |
| 5 | **Receipts & Payments** (`customer_payments` / `supplier_payments`) | Tenant B sees `0` Alpha receipts/payments | `count=0` (`payA=200`, `supPayA=201` isolated) | **PASS** | `verify_phase1_6_audit.js` | Low | None |
| 6 | **Journal Entries** (list + direct ID `/reverse`) | Tenant B sees `0` Alpha journals; Alpha journal stays `'posted'` | `bCount=0`, `aStatus='posted'`; **note `POST /journals/5/reverse` returned `500` instead of `404`** | **PASS (with HTTP error-code note)** | `verify_phase1_6_audit.js` + `server.js:8321` | Medium | P2: Wrap `reverseJournalEntry` in `try/catch` returning `404`/`400` in Phase 2 |
| 7 | **GST Records** (`/api/reports/gst`, GSTR-1) | Tenant B GST output = `0`; zero Alpha GSTIN | `outputTax=0`, Alpha GSTIN `18AABCA1111A1Z1` absent | **PASS** | `verify_phase1_6_audit.js` | Low | None |
| 8 | **Inventory** (`/api/services`, `/api/items/movements`) | Zero Alpha widgets or movements in Tenant B | `hasAlphaSvc=false`, `moves=0` | **PASS** | `verify_phase1_6_audit.js` | Low | None |
| 9 | **CRM Leads** (list + direct ID GET `/api/crm/leads/1`) | Tenant B sees `0` Alpha leads; direct ID `404` | `hasLead=false`, `GET /api/crm/leads/1` -> `404` | **PASS** | `verify_phase1_6_audit.js` | Low | None |
| 10 | **WhatsApp Records** (threads & `/messages`) | Tenant B sees `0` Alpha threads or message body | `hasWa=false`, `msgsLeak=false` | **PASS** | `verify_phase1_6_audit.js` | Low | None |
| 11 | **Uploaded Docs / Workspace Export & Path Traversal** | Export has only Tenant B; `/..%2fstorage/tenants/` reveals `0` UUIDs | `hasAlpha=false`, `travStatus=200` (SPA HTML, zero directory leak) | **PASS** | `verify_phase1_6_audit.js` | Low | Note: general file-upload document manager is planned (tenant logo/invoice storage scoped) |
| 12 | **Financial Reports** (P&L, Balance Sheet) | Tenant B Income=`0`, Assets=`0` | `income=0`, `assets=0` | **PASS** | `verify_phase1_6_audit.js` | Low | None |
| 13 | **Backups** (`/api/backup/list`, `/api/platform/backups`) | Both return `403` to Business Admins | `bkpList=403`, `platBkp=403` | **PASS** | `verify_phase1_6_audit.js` | Low | None |
| 14 | **Integrations & Connector Credentials** | Zero Alpha webhook URL/secrets in Tenant B `/settings` or `/connectors` | `leak=false`; AES-256-GCM `enc::` verified in Phase 4 (`32/32`) | **PASS** | `verify_phase1_6_audit.js` + `verify_phase4_connectors.js` | Low | None |
| 15 | **Unauthenticated, Switching & RBAC Escalation** | Unauth -> `401`; `?tenant_id` / `x-tenant-id` ignored; staff -> `403` on settings | Unauth `401`, `hasAlpha=false` on switch probe, staff `settingsPost=403` | **PASS** | `verify_phase1_6_audit.js` | Low | None |

---

## Summary
**Zero cross-tenant data leaks and zero cross-tenant mutations observed.** Two non-leaking HTTP status-mapping improvements (`server.js:7864` returning `200` -> `404`, and `server.js:8321` returning `500` -> `404` on foreign journal ID) are logged for cleanup in the next phase.
