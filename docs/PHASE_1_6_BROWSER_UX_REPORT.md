# PHASE 1.6 — BROWSER & MOBILE UX AUDIT REPORT

**Audited Code State:** Post-commit `e4bef57` (after `#tally-status-pill` hiding + mobile `toggleSidebar`/`resize` fix)  
**Test Environment:** Isolated temporary instance `http://127.0.0.1:3388` backed by disposable `phase1_6_ui.db` (cleaned up; live `portal_accounting.db` left `0` rows). Verified via live Chromium `browser` subagent (`BROWSER_HOST_FACTS` confirmed `visited_origins: http://127.0.0.1:3388`, `blocked_origins: none`).  

---

## Test Results Matrix

| # | Test Name | Expected Result | Actual Result | Pass / Fail | Evidence | Risk Level | Remaining Action |
|---|---|---|---|---|---|---|---|
| 1 | Unauthenticated gate & onboarding (`1280x800`) | Opens registration wizard; `0` console errors | Wizard loaded (`HTTP 200`, `0` console errors, `0` failed requests) | **PASS** | Browser `step_2.png`, `step_4.png` | Low | None |
| 2 | 12 business categories in onboarding | `"What type of business do you run? *"` + `12` `<option>` items | Verified exact prompt label & `12` business categories; registered `"Kamrup Sweets"` (`bakery`) | **PASS** | Browser `step_8.png` | Low | None |
| 3 | Simple Mode `"My Business"` dashboard | `5` summary cards, `10` buttons, zero advanced/Tally clutter | All `5` cards & `10` buttons visible; all `10` `[data-advanced-only="true"]` items & `#tally-status-pill` hidden (`0` visible) | **PASS** | Browser `step_10.png`, `step_82_shot_4.png` | Low | None |
| 4 | Add Customer wizard (4 steps) | Saves customer cleanly to tenant | `"Anita Roy"` saved (`POST /api/customers` `201`, toast `"Saved cleanly!"`) | **PASS** | Browser `step_14.png`–`step_22.png` | Low | None |
| 5 | Add Money Received wizard (3 steps) | Saves cash in & updates summary | `"Cash Sale Advance"` `₹300` (`201`) updated `Money received today` -> `₹300.00` | **PASS** | Browser `step_24.png`–`step_28.png` | Low | None |
| 6 | Add Money Spent wizard (4 steps) | Saves expense & updates summary | `"Shop Rent"` `₹200` updated `Money spent today` -> `₹200.00` | **PASS** | Browser `step_30.png`–`step_39.png` | Low | None |
| 7 | New Sale wizard (5 steps) | Saves bill w/ tax & updates summary | `"Custom Cake / Pastry Box"` `₹450` (`5% GST`) updated `Money received today` -> `₹750.00`, `Sales this month` -> `₹450.00` | **PASS** | Browser `step_41.png`–`step_49.png` | Low | None |
| 8 | All main navigation buttons | Opens Bills, Customers, Products, Stock, Reports, GST, Help | All views opened accurately (`INV/0001 ₹450`, `GSTR-3B` `₹428.57 + ₹21.43`); *note `<1024px` drawer stays open after click until closed* | **PASS (with mobile UX note)** | Browser `step_51.png`–`step_69.png` | Low | Optional polish: auto-close drawer on mobile link click (`switchTab` closes for `<1024px`, check desktop vs pane breakpoint) |
| 9 | Advanced View toggle (`#btn-ui-mode-toggle`) | Reveals all `10` advanced controls & back cleanly | Switched `Simple Mode` -> `Advanced Accounting` (revealed all `10` elements) & back (`0` leaked). *(At `862px` pane width, `#tally-status-pill` reported hidden in Step 76 while sidebar widget showed `Tally: Disconnected`.)* | **PASS (minor viewport caveat)** | Browser `step_76_shot_1.png`, `step_76.png` | Low | Re-verify `#tally-status-pill` explicit `1280x800` scroll visibility when convenient |
| 10 | Logout & Re-login | Returns to fail-closed gate, restores workspace | Logged out cleanly (`Sign In Gate`), logged back in as `anil_sweets` preserving `₹750` / `₹200` / `₹450` | **PASS** | Browser `step_78_shot_1.png`, `step_80.png` | Low | None |
| 11 | Mobile (`390x844`) & Sidebar Open/Close/Resize | Starts closed on mobile, opens/closes cleanly, `0` horizontal overflow, restores on `1280x800` | Starts `-translate-x-full`; hamburger opens (`256px` + backdrop); `X` & backdrop close cleanly; `0` overflow (`390.4px` exact); resize back `1280x800` restores sidebar | **PASS** | Browser `step_82_shot_1.png`, `step_82_shot_3.png`, `step_82_shot_4.png`, `step_100.png` | Low | None |
