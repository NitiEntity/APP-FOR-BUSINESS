# PHASE 1.7 — REGRESSION VERIFICATION REPORT

**Scope:** Post-edit verification of all targeted API hardening, double-entry accounting, multi-tenant isolation, SaaS billing, clean-start architecture, Docker pre-deployment audit, and real Chromium desktop/mobile UI flows.  
**Safety Compliance:** Live `portal_accounting.db` remained clean (`0` users, `0` `platform_admin` rows) before, during, and after every test suite. All write suites used isolated temporary DB copies.

---

## 1. Automated Verification Suites Executed Post-Edit

| # | Suite | Scope | Result | Exit Code | Notes |
|---|---|---|---|---|---|
| 1 | `verify_phase1_7_hardening.js` | Journal reverse 404/400/200, daybook delete 404/200, SRI tag check, TB/GST balance & live DB safety | **`10/10` PASS** | `0` | Newly created Phase 1.7 regression suite |
| 2 | `verify_phase1_6_audit.js` | Owner readiness, 15-domain tenant isolation, SaaS billing, suspension & HMAC webhook checks | **`31/31` PASS** | `0` | Passed cleanly post-edit |
| 3 | `verify_phase3_accounting.js` | Double-entry CoA, Trial Balance, P&L, Balance Sheet, Cash Flow, AR/AP, reversals, DB triggers | **`20/20` PASS** | `0` | Zero accounting regressions |
| 4 | `verify_phase4_connectors.js` | Connector credentials AES isolation, outbox queue, conflicts, CSV/IIF/GSTR-1 exports, staff RBAC | **`32/32` PASS** | `0` | All connector checks passed |
| 5 | `verify_phase5_platform.js` | Seat/branch plan enforcement, workspace JSON export, tenant suspension & deletion retention | **`41/41` PASS** | `0` | All platform governance checks passed |
| 6 | `verify_phase6_commercial.js` | Expired trial `402` lock, GST invoice `SAC 998314`, webhook replay guard, downgrade, DR probe | **`18/18` PASS** | `0` | All commercial controls passed |
| 7 | `verify_phase1_5_clean_start.js` | Clean start, owner `lifetime_free`, dynamic plans, trial toggle, 12 business types, Simple Dashboard | **`19/19` PASS** | `0` | All clean-start checks passed |
| 8 | `verify_predeploy_audit.js` | Docker bundle exclusions (`45` files, `0` DB/archive/secret leaks), isolated DR restore check | **PASS** | `0` | Zero deployment leaks |
| 9 | `verify_phase1_security.js` *(Legacy Pre-Clean-Start)* | Single-tenant pre-SaaS bootstrap assumptions | **`4/5` PASS, `1` FAIL** | `1` | Expected divergence: Phase 1.5 updated `/api/auth/bootstrap-register` to allow multi-tenant SaaS business registration (`status=201` instead of `403`); owner single-use gate moved to `/api/auth/bootstrap-owner` (verified in Suite 2 & Suite 7) |
| 10 | `verify_phase2_multitenancy.js` *(Legacy Pre-Clean-Start)* | Multi-tenant sales (`INV/0001`), cross-tenant `404`, branches, module `403` + legacy `niti-entity` DB query | **`5/6` PASS** (threw at `nitiRow.id`) | `1` | Expected divergence: all 5 SaaS isolation/branch/module/webhook assertions passed; script aborted at line 304 expecting pre-Clean-Start `niti-entity` row archived in Phase 1.5 |

---

## 2. Real Browser Desktop (`1280x800`) & Mobile (`390x844`) Verification

Verified via Chromium `browser` subagent (`BROWSER_HOST_FACTS`: `visited_origins: http://127.0.0.1:3388`, `blocked_origins: none`, `latest_screenshot: final_step_53.png`) against an isolated server backed by disposable `phase1_7_ui.db`:
- **Console Errors:** `0` across all interactions.
- **CDN & SRI:** `@phosphor-icons/web@2.1.2/src/index.js` loaded (`200`) with SRI intact (`389` icon elements rendered cleanly); Tailwind CSS (`3.4.17`) loaded (`200`). *(Note: 2 initial `ERR_CONNECTION_REFUSED` entries occurred while server started before the first `200` load; 0 failed assets thereafter.)*
- **Flows:** Onboarding (`"Kamrup Sweets P17"`, `bakery`, `built_in` -> `201`), Customer add (`"Anita P17"` -> `201`), Expense wizard (`₹200` `"Shop Rent"`), Sale wizard (`₹450` `5% GST` -> `Money received today: ₹450.00`, `Sales this month: ₹450.00`), Advanced Accounting toggle (`23` nav items across `4` sections -> `GST` Output `₹21.43`, Bank & Cash `₹450.00`) and return to Simple Mode (`7` nav items).
- **Mobile (`390x844`) & Restore (`1280x800`):** Mobile drawer started closed (`-translate-x-full`), zero horizontal overflow (`390.4px`), hamburger opened (`256x844`), X closed cleanly (`boundingBox === null`), resize back to `1280x800` restored desktop layout (`256px` sidebar + `1024px` header/main).
