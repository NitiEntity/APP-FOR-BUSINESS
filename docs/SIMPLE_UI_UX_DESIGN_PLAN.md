# SIMPLE UI/UX DESIGN PLAN ("MY BUSINESS")

**Design Goal:** Make **NITI ENTITY Business Connect** understandable by a first-time user with basic computer skills while keeping full double-entry accounting and ERP connectors intact behind **Accountant / Advanced View**.  

---

## 1. Dual-Mode Workspace Architecture

| Mode | Default? | Who It Serves | Navigation & Complexity |
|---|---|---|---|
| **Simple Mode** (`currentUiMode = 'simple'`) | **Yes (Default)** | Shopkeepers, retail stores, freelancers, bakers, small business owners | Everyday English labels (`My Business`, `My Customers`, `My Bills`), minimal sidebar (`6` essentials), `5` clear cards, `10` big buttons, guided step-by-step wizards |
| **Advanced Accounting** (`currentUiMode = 'advanced'`) | Toggle anytime via header pill (`#btn-ui-mode-toggle`) | Accountants, bookkeepers, Tally/Zoho sync teams | Full Trial Balance, P&L, Balance Sheet, Cash Flow, Journals & Contra, COA & Period Locks, CRM Pipeline, Meta/GBP Marketing, External Accounting Connectors |

---

## 2. Plain-English Label Mapping

- `Dashboard` -> **`My Business`**
- `Sales & POS` -> **`My Bills & Sales`**
- `Items & Inventory` -> **`My Products & Stock`**
- `Purchases & Inward` / `Accounts Payable` -> **`Money You Need to Pay`**
- `Customer 360 & Khata` / `Accounts Receivable` -> **`My Customers`** (`Money customers owe you`)
- `Daybook & Cashflow` -> **`My Business Reports`**
- `Settings` -> **`Settings & Plan`**

---

## 3. New Home Dashboard (`#simple-home-dashboard`)

- **Title & Greeting:** `"My Business"` / `"Hello! What would you like to do today?"`
- **5 Summary Cards:** `Money received today`, `Money spent today`, `Sales this month`, `Money customers owe you`, `Money you need to pay`.
- **10 Large Touch-Friendly Main Buttons:**
  1. `New Sale` (5-step wizard)
  2. `Add Money Received` (3-step wizard)
  3. `Add Money Spent` (4-step wizard)
  4. `My Customers` (directory + 4-step `Add New Customer` wizard)
  5. `My Products`
  6. `My Stock` (visually muted when business type disables inventory, e.g. Freelancers/Consultants)
  7. `My Bills`
  8. `My Reports`
  9. `My GST` (visually muted for non-GST unregistered businesses)
  10. `Get Help` (plain-English quick guide + instant links)

---

## 4. Onboarding Customization (12 Business Types)

Step 2 asks **"What type of business do you run?"** and configures starter modules & catalog automatically across: `Shop`, `Retail Store`, `Service Provider`, `Freelancer`, `Consultant`, `Restaurant`, `Bakery`, `Small Manufacturer`, `Distributor`, `Wholesaler`, `Trading Business`, and `Professional Service Firm`.
