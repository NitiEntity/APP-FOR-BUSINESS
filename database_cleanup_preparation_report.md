# NITI ENTITY — DATABASE CLEANUP PREPARATION REPORT

**Date:** November 16, 2026  
**System:** NITI ENTITY Business Connect (`portal_accounting.db`)  
**Status:** **PREPARATION COMPLETED — ZERO DATA DELETED — AWAITING EXPLICIT APPROVAL**  

---

## 1. Verified Timestamped Database Backup

Prior to forensic analysis, an official transactional backup was executed and thoroughly verified.

- **Backup File Name:** `portal_accounting_backup_20261116_094539.db`
- **Location:** [backups/portal_accounting_backup_20261116_094539.db](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/backups/portal_accounting_backup_20261116_094539.db)
- **Size:** 770,048 bytes (752 KB)
- **Integrity Check:** `PRAGMA integrity_check` returned `ok`.
- **Quick Check:** `PRAGMA quick_check` returned `ok`.
- **Foreign Key Check:** `PRAGMA foreign_key_check` returned `0 violations`.
- **Restoration Validation:** Successfully opened independently in a dedicated SQLite process.

---

## 2. Export & Forensic Audit of Identified Test Records

The 5 candidate test records were extracted and exported to [scratch/cleanup_candidate_records_export.json](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/scratch/cleanup_candidate_records_export.json) (122 KB).

### Detailed Breakdown of Candidates

| Entity | ID | Name | Phone Number | Created Date | Balance Due | Genuine Sales Linked | Dependent Records & Activities | Genuine Accounting Impact |
| :--- | :---: | :--- | :--- | :--- | :---: | :---: | :--- | :---: |
| **Customer** | `#322` | Test Name | `919876543210` | 2026-11-06 16:11:18 | ₹0.00 | **0** | • 1 WhatsApp message<br>• 1 Audit log | **NONE (SAFE)** |
| **Customer** | `#373` | Client 9881 | `919854099881` | 2026-11-06 16:47:18 | ₹0.00 | **0** | • 95 WhatsApp messages (bot tests)<br>• 42 Consent logs (STOP/START tests) | **NONE (SAFE)** |
| **Customer** | `#583` | Bhargov Test Lead (Phase 8) | `919864077777` | 2026-11-06 17:19:30 | ₹0.00 | **0** | • 11 WhatsApp messages<br>• 3 Consent logs<br>• 11 Audit logs | **NONE (SAFE)** |
| **Customer** | `#584` | Client 9888 | `919864099888` | 2026-11-06 17:19:30 | ₹0.00 | **0** | • 45 WhatsApp messages<br>• 33 Consent logs | **NONE (SAFE)** |
| **CRM Lead** | `#114` | WhatsApp Client (0005) | `919999900005` | 2026-11-15 11:25:42 | N/A | **0** | • 2 Auto-created Follow-ups (`crm_follow_ups`) | **NONE (SAFE)** |

---

## 3. Foreign Key & Dependency Verification

A table-by-table foreign-key audit was executed across all 48 tables in `portal_accounting.db`:

```mermaid
graph TD
    subgraph Test Candidates
        C322[Customer #322]
        C373[Customer #373]
        C583[Customer #583]
        C584[Customer #584]
        L114[CRM Lead #114]
    end

    subgraph Direct Dependencies
        FU[crm_follow_ups: 2 rows linked to Lead 114]
        CL[customer_consent_logs: 78 rows linked to test phones]
        WM[whatsapp_messages: 152 rows linked to test phones]
        AL[audit_logs: 12 rows referencing test customers]
    end

    L114 --> FU
    C373 --> CL
    C583 --> CL
    C584 --> CL
    C322 --> WM
    C373 --> WM
    C583 --> WM
    C584 --> WM
    C322 --> AL
    C583 --> AL
```

1. **CRM Follow-Ups (`crm_follow_ups`):**
   - Exactly **2 rows** (`lead_id = 114`) exist.
   - *Dependency Action:* Must be removed in the same atomic transaction as Lead `#114` to prevent orphaned child records.
2. **Customer Consent Logs (`customer_consent_logs`):**
   - **78 rows** are associated with the 4 test phone numbers (`919854099881`, `919864077777`, `919864099888`).
   - *Dependency Action:* Safe to purge alongside the test customer rows.
3. **WhatsApp Messages (`whatsapp_messages`):**
   - **152 rows** are test messages sent to/from the test phone numbers during chatbot testing.
   - *Dependency Action:* Can either be pruned for these test phone numbers or left intact as communication history.
4. **Audit Logs (`audit_logs`):**
   - **12 rows** record development creation and updates of Customers `#322` and `#583`.
   - *Recommendation:* **RETAIN AUDIT LOGS.** Per standard statutory accounting principles, audit trails should remain immutable.

---

## 4. Full Database Scan for Additional Demo / Test Records

A forensic query was executed across the entire database to discover any unlisted demo or test entities:

| Database Table | Test / Demo Records Found | Details & Findings |
| :--- | :---: | :--- |
| **`sales`** | **0** | Exactly 6 statutory invoices (`INV/0001` to `INV/0006`). No `is_demo = 1` rows exist. |
| **`customer_payments`**| **0** | No test payments or dummy receipts exist. |
| **`customers`** | **0 additional** | All other 17 customers are legitimate real-world accounts (Govt School New Seren, Tilak Bahadur Chetry, Anju Sonar, etc.). |
| **`crm_leads`** | **0 additional** | All other 5 leads (IDs 109, 110, 111, 112, 113) are genuine business prospects. |
| **`service_requests`** | **0** | No test service tickets found. |
| **`crm_quotations`** | **0** | No dummy quotations found. |
| **`crm_tasks`** | **0** | No test tasks found. |
| **`cloud_inbound_events`** | **23** | 23 test payloads received during webhook architecture tests. |
| **`webhook_dedup_events`** | **137** | 137 SHA-256 event fingerprints cached during test runs. |

> [!IMPORTANT]
> The database contains **NO hidden demo sales, invoices, or fake journal entries**. All core accounting records belong 100% to genuine business operations.

---

## 5. Scope of Safe Removal vs Mandatory Retention

### Safe to Remove (Upon Your Explicit Approval)
1. **`customers`:** Delete rows `WHERE id IN (322, 373, 583, 584)` (4 rows).
2. **`crm_leads`:** Delete row `WHERE id = 114` (1 row).
3. **`crm_follow_ups`:** Delete rows `WHERE lead_id = 114` (2 rows).
4. **`customer_consent_logs`:** Delete rows `WHERE customer_id IN (322, 373, 583, 584) OR phone IN ('919876543210', '919854099881', '919864077777', '919864099888')` (78 rows).
5. *(Optional)* **`whatsapp_messages`:** Delete test message logs for the 5 test phone numbers (152 rows).
6. *(Optional)* **`cloud_inbound_events` & `webhook_dedup_events`:** Reset test event queues to zero so the live gateway starts with a fresh queue.

### Mandatory to Retain (Strictly Protected)
1. **All 6 Statutory Sales:** `INV/0001` through `INV/0006` (Gross value: ₹1,250.00; CGST: ₹48.00; SGST: ₹48.00).
2. **All 17 Genuine Customers:** Retaining all legitimate khata balances (Khata Debtors: ₹650.00 matching Due sales).
3. **All 78 Goods & Services:** Complete inventory catalog.
4. **All Tally Master Groups & Vouchers:** 28 cached groups and 35 cached vouchers.
5. **All Audit Logs:** 412 system audit events preserving the full history of the application.

---

## 6. Execution Plan for Atomic Deletion (When Approved)

When approved, the cleanup will be executed inside a single SQLite transaction:

```sql
BEGIN TRANSACTION;

-- 1. Remove follow-ups linked to test lead 114
DELETE FROM crm_follow_ups WHERE lead_id = 114;

-- 2. Remove test lead 114
DELETE FROM crm_leads WHERE id = 114;

-- 3. Remove consent logs for test customers
DELETE FROM customer_consent_logs 
WHERE customer_id IN (322, 373, 583, 584)
   OR phone IN ('919876543210', '919854099881', '919864077777', '919864099888');

-- 4. Remove test customers
DELETE FROM customers WHERE id IN (322, 373, 583, 584);

-- 5. (If approved) Prune test whatsapp messages
DELETE FROM whatsapp_messages 
WHERE phone_number IN ('919876543210', '919854099881', '919864077777', '919864099888', '919999900005');

-- 6. Verify Trial Balance invariant before committing
-- If Debits != Credits or Sales != 6, ROLLBACK;
COMMIT;
```

---

## 7. Status & Next Step

> [!CAUTION]
> **NO DATA HAS BEEN DELETED.** The application is completely intact, backed up, and verified.
> 
> Please review this report and give your explicit approval to execute the transactional cleanup.
