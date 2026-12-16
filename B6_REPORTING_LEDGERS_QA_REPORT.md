# B6_REPORTING_LEDGERS_QA_REPORT.md — Reporting, Ledgers & Financial Reconciliation

**Batch:** `B6` (Prompt 07 of 10)  
**Date:** `2026-12-03`  
**Stack:** Node.js + Express.js + TypeScript + Prisma ORM + SQLite + `@isysware/shared`

---

## 1. Pre-B6 Backup, Schema & Journal Integrity Fix
- **Pre-B6 Backup:** `Backups/pre_b6_backup_20261203/erp_pre_b6.db` created via `VACUUM INTO` (`PRAGMA integrity_check = ok`).
- **Critical Reporting Filter Fix:** Updated journal queries in `accounts.service.ts`, `payments.service.ts`, `vouchers.service.ts`, and `reports.service.ts` from `status: 'POSTED'` to `status: { in: ['POSTED', 'REVERSED'] }` so that controlled reversals (`REV-XXXX`) and historical as-of-date reports before a later reversal include both the original entry and its linked compensating reversal without double-counting or dropping the original entry.

---

## 2. Implemented B6 Reporting Endpoints (`backend/src/modules/reports/`)
| Report | Endpoint | Permission | Status |
|---|---|---|---|
| Dashboard / Overview | `GET /api/reports/dashboard` | Authenticated (`profit` gates P&L fields) | Backend Verified |
| Trial Balance | `GET /api/reports/trial-balance` | `tb` | Backend Verified |
| Profit & Loss | `GET /api/reports/profit-loss` | `profit` | Backend Verified |
| Balance Sheet | `GET /api/reports/balance-sheet` | `bs` | Backend Verified |
| General Ledger | `GET /api/reports/general-ledger` | `gl` | Backend Verified |
| Cash / Bank / Online Book | `GET /api/reports/cash-book` | `cashbook` | Backend Verified |
| Daily Transactions | `GET /api/reports/daily-transactions` | `daily24` | Backend Verified |
| Contact Ledger | `GET /api/reports/contact-ledger` | `clientLedger`/`supplierLedger`/`partyLedger` | Backend Verified |
| Contact Balances | `GET /api/reports/contact-balances` | `customerBalances24`/`supplierBalances24`/`partyBalances24`/`customerList24` | Backend Verified |
| Employee Ledger | `GET /api/reports/employee-ledger` | `employeeLedger24` | Backend Verified |
| Stock & FIFO Valuation | `GET /api/reports/stock` | `stockReport`/`productList24` | Backend Verified |
| Product Ledger | `GET /api/reports/product-ledger` | `productLedger24` | Backend Verified |
| Sales Summary | `GET /api/reports/sales-summary` | `salesReport24` | Backend Verified |
| Purchase Summary | `GET /api/reports/purchase-summary` | `purchaseReport24` | Backend Verified |
| Cash Recovery | `GET /api/reports/recovery` | `recovery24` | Backend Verified |
| Expenses Detail | `GET /api/reports/expenses-detail` | `expenseDetail24` | Backend Verified |

*Note: Frontend integration (`I1`) and physical Windows print/PDF/Excel/CSV desktop export verification (`E1`/`R1`) remain scheduled for their respective batches.*

---

## 3. Financial Reconciliation Evidence (`tests/b6ReportsReconciliation.test.ts` & `b6HistoricalReversalsAndSecurity.test.ts`)
- **Scenario D (Complete Integrated Financial Reporting):**
  - `Cash (1000)`: `19,010,000` paisa (`Rs. 190,100`), `Bank (1010)`: `10,900,000` (`Rs. 109,000`), `AR (1100)`: `160,000` (`Rs. 1,600`), `Staff Adv (1120)`: `40,000` (`Rs. 400`), `Inventory (1200)` & `FIFO`: `90,000` (`Rs. 900`, `6 Piece`), `AP (2000)`: `100,000` (`Rs. 1,000`).
  - `Retail Sales`: `50,000`, `Wholesale Sales`: `240,000`, `Net Sales`: `290,000`, `COGS`: `160,000`, `Gross Profit`: `130,000`, `Operating Expenses`: `30,000`, `Net Profit`: `100,000`.
  - `Total Assets`: `30,200,000` = `Total Liabilities & Equity`: `30,200,000` (`BS Diff = 0`), `TB Dr = Cr`: `30,390,000` (`isBalanced = true`).
  - Subledger differences (Customer vs `1100`, Supplier vs `2000`, Employee vs `1120`, FIFO vs `1200`, Cash Book vs `1000`, Bank Book vs `1010`): **`0`**.
- **Scenario G (Controlled Reversal & Historical Dates):**
  - Day 1 `toDate=2026-12-01` after Day 2 reversal: Cash `950,000`, Expense `50,000`, Net Profit `-50,000`, BS balanced.
  - Combined `toDate=2026-12-02`: Cash `1,000,000`, Net Expense `0`, Net Profit `0`, BS balanced.
- **Scenario J (Empty DB) & RBAC:** Empty DB returns `0` balances across TB/P&L/BS (`isBalanced = true`); restricted operator receives `403` on financial reports and `/dashboard` omits `cogsPaisa`/`grossProfitPaisa`/`netProfitPaisa`.
- **Scenario A (Rs. 171,900 Opening Balances, `tests/b6AcceptanceGaps.test.ts`):**
  - Opening Cash `100,000`, Bank `50,000`, Customer AR `20,000`, Stock `1,900`, Supplier AP `15,000` -> `Capital (3000) = 156,900`, `Total Assets = 171,900`, `Total L+E = 171,900` (`balanceDifferencePaisa = 0`), `TB Dr = Cr = 171,900` (`isBalanced = true`), `Net Profit = 0`.
- **Scenario F (Employee Salary & Advance, `tests/b6AcceptanceGaps.test.ts`):**
  - Salary Accrual `10,000` (`Dr 6040 / Cr 2020`), Staff Advance `4,000` (`Dr 1120 / Cr 1000`), Advance Offset `4,000` (`Dr 2020 / Cr 1120`), Salary Payment `3,000` (`Dr 2020 / Cr 1000`) -> `Employee Ledger` & `Contact/Staff` reconciles to `Advance = 0`, `Salary Payable = 3,000`, `Net Loss = 10,000`, `BS Diff = 0`.
- **Scenario I (Cross-Month Historical Filters & Concurrent Snapshot Consistency, `tests/b6AcceptanceGaps.test.ts`):**
  - Cross-month `2026-11-30` (Opening Stock `600`), `2026-12-01` (Sale `400`, COGS `200`, Profit `200`), `2026-12-02` (Sale `400`, COGS `200`, Profit `200`), and empty range `2026-10-01..2026-10-31` (`Net Sales = 0, Net Profit = 0`) all match exact historical balances.
  - Concurrent write + read test (`POST /api/sales` + `GET /api/reports/balance-sheet` + `GET /api/reports/trial-balance` via `Promise.all`) completed cleanly (`201`, `200`, `200`) with `isBalanced = true` and `balanceDifferencePaisa = 0` under SQLite WAL mode.

---

## 4. Final Verification Gate Results (2026-12-03)
- **Backend (`backend/`):**
  - `npm.cmd test`: **25 / 25 suites, 69 / 69 tests passed** (includes `b6ReportsReconciliation.test.ts`, `b6HistoricalReversalsAndSecurity.test.ts`, `b6AcceptanceGaps.test.ts`).
  - `npm.cmd run typecheck`: **0 errors**
  - `npm.cmd run lint`: **0 errors**
  - `npm.cmd run build`: **0 errors**
  - `npx.cmd prisma validate` & `npx.cmd prisma migrate status`: **Valid & up to date (`3` migrations)**
- **Shared + Frontend (`E:\Projects\Crockery Store`):**
  - `npm.cmd run typecheck`: **0 errors**
  - `npm.cmd run lint`: **0 errors**
  - `npm.cmd run build`: **0 errors** (`1911` modules)
  - `npm.cmd test -- --run`: **15 / 15 files, 59 / 59 tests passed**
  - **Combined Automated Tests:** **128 / 128 passed**
- **Live Dev DB (`backend/prisma/erp.db`) & Smoke Test:**
  - `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = []`, `14` triggers verified.
  - Zero mock business data (`Contact: 0`, `Employee: 0`, `Product: 0`, `TradeDocument: 0`, `JournalEntry: 0`, `SettlementRecord: 0`, `ExpenseRecord: 0`, `StaffSalaryAccrual: 0`, `User: 0`, `ChartAccount: 31`).
  - Compiled server smoke check: `SMOKE_HEALTH = 200`.

**Status:** **B6 COMPLETED AND VERIFIED**
