# B4_SALES_RETURNS_QA_REPORT.md — Sales, Sales Returns & COGS Management

**Batch:** `B4` (Prompt 05 of 10)  
**Date:** `2026-12-03`  
**Stack:** Node.js + Express.js + TypeScript + Prisma ORM + SQLite + Zod + Decimal.js + `@isysware/shared`

---

## 1. Pre-B4 Backup & Schema Status
- **Pre-B4 Backup:** `Backups/pre_b4_backup_20261203/erp_pre_b4.db` created via `VACUUM INTO`.
- **Schema:** Existing D1 + B2 SQLite schema (`29` tables, `14` triggers, `3` migrations) supported all B4 workflows without requiring any schema modification.

---

## 2. Implemented B4 Module & Endpoints
- **Sales & Sales Returns (`backend/src/modules/sales/`):**
  - `GET /api/sales`, `GET /api/sales/:id`, `POST /api/sales`, `POST /api/sales/returns` (mounted in `backend/src/app.ts`).
  - Supports Paid (`cash` mode), Credit (`credit` mode), Partial-payment, Retail (`4000`), Wholesale (`4010`), Other Charges (`4100`), Cash Tendered & Change (`paidPaisa` net retained), Inline Customer creation, FIFO stock deduction (`consumeFifoLayers`) + COGS (`Dr 5000 / Cr 1200`), Receipt (`Dr payAccount / Cr 1100` + `SettlementRecord`), Resellable returns (proportional FIFO restoration + `Dr 1200 / Cr 5000`), and Damaged returns (`qtyChange: '0'`, `Dr 6020 / Cr 5000`, `refundMode: 'account' | 'credit_only'`).

---

## 3. Financial Reconciliation & Concurrency Evidence
- **Scenario B (`tests/b4SalesAndReturns.test.ts`):**
  - Opening Cash `200k` + Bank `100k` -> Credit Purchase `10 @ 100` -> Partial Purchase `10 @ 150` (`Cash 500`) -> Credit Wholesale Sale `12 @ 200 = 2,400` (`COGS 1,300`) -> Paid Retail Sale `2 @ 250 = 500` (`COGS 300`).
  - **Verified:** `Total Assets = 30,330,000` paisa (`Rs. 303,300`), `Total Liabilities = 200,000` (`Rs. 2,000`), `Equity + Profit = 30,130,000` (`Rs. 301,300`), `Net Profit = 130,000` (`Rs. 1,300`), `TB Dr = Cr = 30,490,000` (`Rs. 304,900`), `BS Diff = 0`.
- **Scenario C (Resellable Return):**
  - Returned `1 Piece` (`Rs. 200`, `credit_only`, `resellable`) -> proportional cost restoration `130,000 / 12 = 10,833` paisa (`Rs. 108.33`), `Net Sales = 270,000`, `Total Assets = 30,320,833` (`Rs. 303,208.33`), `BS Diff = 0`.
- **Scenario D (Damaged Return):**
  - Opening Cash `10,000` -> Cash Purchase `5 @ 100` -> Cash Sale `2 @ 200` -> Damaged Return `1 Piece` (`Cash Refund 200`).
  - **Verified:** `Final Cash = 970,000` (`Rs. 9,700`), `Saleable Stock = 3`, `Inventory = 30,000` (`Rs. 300`), `Net Sales = 20,000`, `Net COGS = 10,000`, `Stock Loss = 10,000`, `Net Profit = 0`, `Total Assets = 1,000,000` (`Rs. 10,000`).
- **Concurrency & FOC (`tests/b4ConcurrencyAndEdgeCases.test.ts`):**
  - `10` in stock vs two concurrent `7`-piece sales -> `[201, 409]`, remaining stock `3`.
  - Cash tendered `1,500` on `1,250` -> `changePaisa: 25,000`, `paidPaisa: 125,000`; FOC sale -> `0` COGS journals.
- **Targeted Final Acceptance (`tests/b4AcceptanceGaps.test.ts`):**
  - Partial-payment credit sale (`63,000` total, `20,000` paid, `5,000` charges `4100`, `2,000` discount) with inline customer creation, online JazzCash (`1020`) paid sale, `X-Request-Id` payload-conflict (`409`), multiple partial resellable returns completing the 3-piece sale with exact `30,000` paisa cost & `63,000` paisa total restored (`0` residual), and RBAC `403` enforcement.
  - **Backend Automated Suite:** **19 / 19** suites, **58 / 58** tests passed (`exit 0`); `typecheck`, `lint`, `build`, `prisma validate`, `prisma migrate status` (`Database schema is up to date!`) all passed (`exit 0`).
