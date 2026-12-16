# B5_PAYMENTS_ACCOUNTING_QA_REPORT.md — Payments, Accounts & Financial Management

**Batch:** `B5` (Prompt 06 of 10)  
**Date:** `2026-12-03`  
**Stack:** Node.js + Express.js + TypeScript + Prisma ORM + SQLite + Zod + Decimal.js + `@isysware/shared`

---

## 1. Pre-B5 Backup & Schema Status
- **Pre-B5 Backup:** `Backups/pre_b5_backup_20261203/erp_pre_b5.db` created via `VACUUM INTO` (`PRAGMA integrity_check = ok`).
- **Schema:** Existing D1–B4 SQLite schema (`29` tables, `14` triggers, `3` migrations) supported all B5 workflows cleanly with zero schema changes required.

---

## 2. Implemented B5 Modules & Endpoints
1. **Payments, Recoveries, Advances, Expenses, Staff & Party Set-off ([payments.service.ts](file:///e:/Projects/Crockery%20Store/backend/src/modules/payments/payments.service.ts), [payments.routes.ts](file:///e:/Projects/Crockery%20Store/backend/src/modules/payments/payments.routes.ts)):**
   - `GET /api/payments/open-items`, `GET /api/payments/contact-balances`, `GET /api/payments/staff-balances`, `GET /api/payments/salary-accruals`, `POST /api/payments/salary-accruals`, `GET /api/payments/expenses`, `GET /api/payments/settlements`, `GET /api/payments/journals`, `POST /api/payments/batch`, `POST /api/payments/party-setoff`, `POST /api/payments/advance-offset`.
   - Enforces oldest-first allocation (`allocatePaymentOldestFirst`), preflight atomic validation across all batch rows, non-netting Contact subledgers (`1100`, `2000`, `2010`, `1110`), Employee subledgers (`1120` Staff Advances, `2040` Salary Payables, `6010` Salary Expense), Expenses (`EXP-XXXX`), and individual route RBAC.
2. **Vouchers, Account Transfers, Other Income, Capital & Controlled Reversals ([vouchers.service.ts](file:///e:/Projects/Crockery%20Store/backend/src/modules/vouchers/vouchers.service.ts), [vouchers.routes.ts](file:///e:/Projects/Crockery%20Store/backend/src/modules/vouchers/vouchers.routes.ts)):**
   - `GET /api/vouchers`, `POST /api/vouchers` (`JV`, `CPV`, `CRV`, `BPV`, `BRV`), `POST /api/vouchers/transfer` (`TRF-XXXX`), `POST /api/vouchers/other-income` (`INC-XXXX`), `POST /api/vouchers/capital-contribution` (`CAP-XXXX`), `POST /api/vouchers/:id/reverse` (`REV-XXXX`).
   - Enforces balanced JV entries, protection of `isProtectedControl` accounts & `'6000'` header, sufficient funds on cash/bank outflows, linked compensating `REV-XXXX` entries, and `POSTED -> REVERSED` transition.

---

## 3. Financial Reconciliation Evidence (Expected vs Actual)
- **Scenario B (`tests/b5ScenariosBC.test.ts`):** Customer recovery `800` + Supplier bank payment `1,000` -> `Cash 200,800`, `Bank 99,000`, `AR 1,600`, `AP 1,000`, `Total Assets = 30,230,000` paisa (`Rs. 302,300`), `TB Dr=Cr = 30,390,000` (`Rs. 303,900`), `Net Profit = 130,000` (`Rs. 1,300`), Customer/Supplier subledgers = `0` diff.
- **Scenario C (`tests/b5ScenariosBC.test.ts`):** Expense `300` + Staff advance `400` + Cash->Bank transfer `10,000` -> `Cash 190,100`, `Bank 109,000`, `Staff Adv 400`, `Total Assets = 30,200,000` (`Rs. 302,000`), `Net Profit = 100,000` (`Rs. 1,000`), `TB Dr=Cr = 30,390,000` (`Rs. 303,900`), `BS Diff = 0`.
- **Scenario D (`tests/b5AdvancesSalaryCapital.test.ts`):** Customer adv `2k` + Supplier adv `3k` + Credit purchase `5k` + Supplier adv offset `3k` + Credit sale `4k` (`COGS 2k`) + Customer adv offset `2k` -> `Cash 19k`, `AR 2k`, `Sup Adv 0`, `Client Adv 0`, `AP 2k`, `Inventory 3k`, `Total Assets 24k`, `Net Profit 2k`, `TB 26k`, `BS Diff = 0` + agreed Party Set-off `500` verified.
- **Scenario E (`tests/b5AdvancesSalaryCapital.test.ts`):** Staff adv `2k` + Salary accrual `10k` + Advance offset `2k` + Partial salary pay `5k` -> `Cash 43k`, `Staff Adv 0`, `Salary Payable 3k`, `Salary Exp 10k`, `Net Profit -10k`, `Total Assets 43k`, `TB 53k`, `BS Diff = 0`.
- **Scenario F (`tests/b5AdvancesSalaryCapital.test.ts`):** Capital `+20k` + Drawings `-5k` (`3010`) -> `Cash 65k`, `Capital 70k`, `Drawings 5k`, `Net Equity 65k`, `Net Profit 0`, `TB 70k`, `BS Diff = 0`.
- **Concurrency, Vouchers, Reversal & RBAC (`tests/b5ConcurrencySecurityReversal.test.ts`):** Concurrent `700+700` vs `1,000` AR (`[201, 400]`, AR `300`), concurrent `1,000+1,000` vs `1,700` cash (`[201, 400]`, Cash `700`), `INC-0001`, blocked control account JV (`403`), `REV-0003` compensating reversal & duplicate reversal (`409`), and operator RBAC (`403`).
