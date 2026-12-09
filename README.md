# PortalLedger Enterprise: Unified Business Platform & TallyPrime Hub
### Integrated ERP, CRM, WhatsApp Business Cloud API & TallyPrime Silver Accounting
**Entity:** Niti Entity | **GSTIN:** 18BBTPC6417J1ZA (Assam, India)

---

## 🌅 How to Run the Server Every Morning (Shop Routine)

Whenever you open the shop and turn on your Windows PC:

### Quick 3-Step Morning Routine:
1. **Open TallyPrime:** Start TallyPrime and open your company (**Niti Entity**). Ensure port 9000 is active (*Help (F1) > Settings > Connectivity > Client/Server configuration > TallyPrime acts as: Both, Port: 9000*).
2. **Launch PortalLedger:**
   - Double-click `start.bat` in your folder `portal-tally-accounting` (or use your Desktop Shortcut).
   - This starts the local server and automatically opens **`http://localhost:3300`** in your browser.
3. **Reconcile Yesterday's GPay (Optional):** In the web app, go to **Tally Sync Hub** &rarr; click **"Settle GPay to Bank"** to post yesterday's UPI collections directly into your `Bank of Baroda` ledger.

> 💡 **Tip:** Double-click `create_desktop_shortcut.bat` once to place a handy **"PortalLedger Accounting"** icon right onto your Windows Desktop! Or double-click `enable_startup_boot.bat` if you want the app to start automatically as soon as your Windows PC turns on.

---

## 🌟 Architecture Overview

PortalLedger Enterprise is a unified, locally hosted business operations and accounting platform designed specifically for digital centers, government portal assistance providers, and documentation service businesses in India.

It connects:
1. **Front-of-house Operations:** Fast POS billing with reverse GST calculations, work order tracking, and receipt printing.
2. **Customer Relationship Management (CRM):** Lead capture, Kanban sales pipeline, customer lifetime value (LTV), and automated follow-ups.
3. **Official WhatsApp Business Platform:** Meta Cloud API 2-way shared team inbox, automated digital invoices, customer khata reminders, and promotional campaigns.
4. **Recurring Service Management:** Expiry countdown for DSC Class 3 tokens, Trade Licenses, Vehicle Insurance, and Tally TSS renewals.
5. **Business Automation Engine:** Event-driven rules engine with configurable triggers, conditions, and actions.
6. **TallyPrime Silver Synchronization:** Resilient bidirectional queue, idempotency duplicate prevention, financial reconciliation screen, and next-day Google Pay Business bank settlement Contra vouchers.

---

## 📁 System Modules

### 1. Advanced TallyPrime Integration & Reconciliation Engine
* **Bidirectional Sync:** Syncs Sales Vouchers (`Services Sales`), Purchase Vouchers (`Purchase Service`), Payment Receipts (`Receipt`), and GPay Settlements (`Contra`).
* **Duplicate Prevention & Idempotency:** Tracks GUIDs, Master IDs, and unique voucher keys (`sync_queue` table) to guarantee zero duplicate vouchers in TallyPrime.
* **Google Pay for Business Reconciliation:** Reconciles daily QR collections (`Google Pay Business Clearing` Cr) to next-day bank transfers (`Bank of Baroda` Dr) via automated Contra vouchers.
* **Live Reconciliation Screen:** Direct comparison tool identifying **Matched**, **Discrepant** (differing amounts), **Web-Only**, and **Tally-Only** vouchers.
* **Master Sync:** Background synchronization polls TallyPrime every 60 seconds for newly added Ledgers and Stock Items/Services.

### 2. Advanced CRM & Sales Pipeline
* **Lead Capture:** Captures leads from WhatsApp chats, website forms, Google Forms webhook (`/api/crm/leads/webhook`), walk-ins, and referrals.
* **Duplicate Detection:** Automatic verification preventing duplicate leads for the same phone number.
* **Kanban Sales Funnel:** Visual 5-stage pipeline (`New Inquiries` &rarr; `Contacted` &rarr; `Qualified` &rarr; `Quotation Sent` &rarr; `Won Deals`).
* **1-Click POS Conversion:** Winning a deal instantly pre-populates the POS billing screen for instant invoicing.
* **Customer 360-Degree Profile:** Complete view of client contact info, lifetime sales (LTV), Khata balance dues, renewal history, and WhatsApp chats.

### 3. WhatsApp Business Platform & Shared Inbox
* **Official Meta Cloud API:** Inbound and outbound message processing via Meta Graph API (`v20.0`).
* **Shared Team Inbox:** Real-time conversation threads with delivery (`sent`, `delivered`, `read`) status.
* **Compliance & Opt-out:** Automatic detection of `STOP`, `UNSUBSCRIBE`, or `OPT OUT` keywords; immediately revokes promotional messaging consent.
* **1-Click Web Fallback:** Built-in hybrid support ensuring instant Click-to-Chat functionality even before Meta API credentials are configured.
* **Promotional Marketing:** Segmented broadcasts targeting opted-in clients with pre-approved message templates.

### 4. Renewals & Recurring Services Management
* **Monitored Services:** DSC Class 3 Digital Signatures (2 Years), Trade Licenses, Vehicle Insurance, ITR Annual Filing, Tally TSS renewals, Driving License renewals.
* **Visual Expiry Countdown:** Categorizes services into **Active**, **Expiring Soon** (under 7 days), and **Expired**.
* **Automated Reminders:** 1-click WhatsApp alerts notifying clients before expiration.
* **Annual Rollover:** 1-click renewal button extending expiry date for the following year.

### 5. Configurable Business Automation Engine
* **Event-Driven Architecture:** Listens for triggers (`lead_created`, `sale_completed`, `deal_won`, `service_expiring`, `whatsapp_inbound`).
* **Configurable Actions:** Dispatches WhatsApp welcome messages, generates follow-up tasks, updates customer LTV, queues Tally vouchers.
* **Execution Audit Log:** Real-time audit log tracking rule executions and results.

### 6. Role-Based Access Control (RBAC) & Security
* **User Roles:** `admin` (Full system access), `manager` (Financials and CRM), `staff` (POS Billing & Tasks).
* **Password Hashing:** Uses Node.js `node:crypto` `scryptSync` with cryptographic salt.
* **Tamper-Evident Audit Trail:** Detailed log (`audit_logs`) tracking user actions, entity modifications, timestamps, and IP addresses.

---

## 🚀 Setup & Startup Instructions

### 1. Starting the Application
Double-click:
```bat
start.bat
```
Or run from PowerShell:
```powershell
& "C:\Users\Lenovo\AppData\Roaming\Antigravity\bin\agy-node.cmd" server.js
```
The server will start on **`http://localhost:3300`** and automatically open in your browser.

### 2. Default Login Credentials
* **Administrator:** Username: `admin` | Password: `admin123`
* **Staff Member:** Username: `staff` | Password: `staff123`

### 3. TallyPrime HTTP Connector Setup
1. In TallyPrime, press **F1 (Help) &rarr; Settings &rarr; Connectivity**.
2. Set **Client/Server Configuration**:
   - TallyPrime Act as: **Both**
   - Enable HTTP Server: **Yes**
   - Port: **9000**
3. Open your company (*Niti Entity*).
4. In the Web App, navigate to **Tally Hub** and verify the status displays **Online**.

### 4. Meta WhatsApp Cloud API Setup (Optional)
1. Go to [developers.facebook.com](https://developers.facebook.com) &rarr; Create App &rarr; Select Business &rarr; WhatsApp.
2. Retrieve your **Phone Number ID** and **Permanent Access Token**.
3. In the Web App &rarr; **Settings**:
   - Enter your **Phone Number ID** and **Access Token**.
   - Set Webhook URL in Meta App Dashboard: `http://<your-domain-or-tunnel>/api/whatsapp/webhook`
   - Set Webhook Verify Token: `niti_entity_verify_token_2026`
   - Subscribe to the `messages` webhook field.

### 5. Database Backup
The database is located at:
`C:\Users\Lenovo\.gemini\antigravity\scratch\portal-tally-accounting\portal_accounting.db`

To create a backup at any time:
```powershell
Copy-Item "portal_accounting.db" "portal_accounting_$(Get-Date -Format 'yyyyMMdd_HHmmss').db.bak"
```

---

## 📋 API Endpoints Reference

| Endpoint | Method | Description |
|---|---|---|
| `/api/auth/login` | POST | Authenticate user & generate session token |
| `/api/analytics/dashboard` | GET | Executive financial, CRM & sync metrics |
| `/api/sales` | GET/POST | Create & list POS service sales |
| `/api/purchases` | GET/POST | Record wallet recharges & expenses |
| `/api/crm/leads` | GET/POST | Lead capture with duplicate check |
| `/api/crm/leads/webhook` | POST | External Google Forms lead capture |
| `/api/crm/quotations` | GET/POST | Quotes & 1-click POS bill conversion |
| `/api/crm/renewals` | GET/POST/PUT/DELETE | Expiry tracking & rollover |
| `/api/whatsapp/webhook` | GET/POST | Meta Cloud API verification & inbound events |
| `/api/whatsapp/send` | POST | Dispatch WhatsApp message (Cloud API or link) |
| `/api/tally/sync-queue` | GET | Live status of central synchronization queue |
| `/api/tally/sync-queue/process`| POST | Process all pending vouchers to TallyPrime |
| `/api/tally/reconciliation` | GET | Compare Web App invoices vs Tally vouchers |
| `/api/tally/gpay-settlement` | POST | Queue GPay-to-Bank Contra voucher |
| `/api/automation/rules` | GET/POST | Configurable automation rules |
| `/api/audit-logs` | GET | System audit trail records |
