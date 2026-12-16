# BATCH 00 — COMPLETE READ-ONLY PROJECT AUDIT & CLIENT SCOPE MAPPING

## 1. Executive Summary
- **Project**: `Junaid-POS-System - Copy` (`iSysware Trading ERP - Client02`)
- **Mode**: Strict Read-Only Audit (no source code, schema, or database modifications performed).
- **Reference Authority**:
  - `references/Junaid_POS_Simplified_Client_v3.html` (2.99 MB): Client-facing UI/UX, navigation, and simplified screen scope.
  - `references/Junaid_POS_Major_Changes_V3_Developer.pdf` (2 pages): Authoritative revised functional and accounting requirements (supersedes V2 borrowing rule).
- **Verdict**: **READY FOR BATCH 01**.

## 2. Reference File Analysis
- `references/Junaid_POS_Simplified_Client_v3.html`: Verified present (2,993,240 bytes). Hides technical accounting screens (`Chart of Accounts`, `General Ledger`, `Trial Balance`) and borrowing/lender UI.
- `references/Junaid_POS_Major_Changes_V3_Developer.pdf`: Verified present (66,443 bytes, 2 pages):
  - **Page 1 (01 / PURCHASE & CASH — Simple Purchase Payment)**: Remove item-wise Disc %, Disc Amount, and Bonus; retain overall bill discount and freight/charges; remove Borrowed Money / lender option; make cash balance display non-mandatory; add **Add Own Cash: Yes / No** (Yes = `Dr Cash / Cr Owner Capital` for actual owner funds + optional narration; No = allow cash purchase with negative cash balance); atomic posting; bank/online negative balance rules unchanged; P&L unaffected by own cash, cash deficit, or supplier payment.
  - **Page 2 (02 / LEDGERS & REPORTS — Receive & Pay from Ledgers)**: Direct **Receive Money** / **Pay Money** from Customer, Supplier, and Party Ledger detail screens reusing the canonical payment engine; individual invoice settlement + oldest-outstanding-first allocation (stable same-date order, including opening balances, explicit advance mode); Party receivable/payable kept separate (net display only, explicit authorized set-off only); P&L (`Net Sales - FIFO COGS = Gross Profit - Operating Expenses = Operating Profit`, product/category filters without arbitrary expense allocation); keep Balance Sheet, Cash & Bank Accounts, Other Income; hide technical accounting screens; return search by item/date/invoice with linked return history and 80mm/A5/A4 Return Invoice.

## 3. Existing Architecture
- **Frontend (`frontend/`)**: React + Vite + TypeScript + Tailwind + shadcn/Lucide (`frontend/src/features/`: `accounts`, `auth`, `home`, `master`, `opening`, `payments`, `purchase`, `reports`, `sale`, `settings`, `trade`, `utilities`).
- **Backend (`backend/`)**: Express + TypeScript + Prisma (`@prisma/client` v6.19.3) + SQLite (`backend/src/modules/`: `accounts`, `audit`, `auth`, `backup`, `contacts`, `day-end`, `employees`, `health`, `inventory`, `opening-balances`, `payments`, `permissions`, `products`, `purchases`, `reports`, `sales`, `system`, `units`, `users`, `vouchers`).
- **Shared (`shared/`)**: Canonical routes (`shared/src/constants/routes.ts`), calculation engines (`shared/src/calculations/`), Zod schemas (`shared/src/schemas/`), domain types (`shared/src/types/domain.ts`), `ErpService` contract (`shared/src/contracts/erpService.ts`).
- **Database (`backend/prisma/schema.prisma`)**: SQLite with 29 tables and 5 applied migrations.
- **Electron (`electron/`)**: Desktop shell (`electron/src/main.ts`, `backendManager.ts`, `dbLifecycle.ts`).

## 4. Complete Keep / Modify / Remove / Internal Only / New Feature Matrix

| Feature / Module | Existing Behavior | Prototype / PDF V3 | Classification | Key Files |
|---|---|---|---|---|
| Home / Shortcut Launcher | Home shortcuts | Retained | **KEEP** | `frontend/src/features/home/` |
| Master (Company, Contacts, Parties, Products, Employees, Units, Language) | Full CRUD, dual-role Party | Retained | **KEEP** | `frontend/src/features/master/`, `backend/src/modules/{contacts,products,employees,units}` |
| Opening Balances | Opening stock/cash/party balances | Retained, included in ledger allocation | **KEEP / MODIFY** | `frontend/src/features/opening/`, `backend/src/modules/opening-balances/` |
| Purchase Entry | Item-wise disc %/amt, bonus qty, strict cash check | Remove item disc %/amt & bonus; keep bill disc & freight; add **Add Own Cash (Yes/No)**; allow negative cash | **MODIFY** | `frontend/src/features/purchase/`, `backend/src/modules/purchases/` |
| Purchase & Sale Returns | Item/invoice returns, FIFO reversal | Search by item/date/invoice, linked history, 80mm/A5/A4 Return Invoice | **MODIFY** | `frontend/src/features/{purchase,sale}/`, `backend/src/modules/{purchases,sales}/` |
| Sales Entry (Cash / Credit) | Retail/wholesale, FIFO COGS | Retained, compact entry UI | **KEEP** | `frontend/src/features/sale/`, `backend/src/modules/sales/` |
| Ledger Direct Payments (Customer / Supplier / Party) | Separate payment pages | Direct Receive/Pay from ledger detail + canonical engine + oldest-first | **NEW / MODIFY** | `frontend/src/features/payments/`, `backend/src/modules/payments/` |
| Reports (P&L, Balance Sheet, Cash & Bank, Other Income, Ledgers, Inventory) | Full reporting + PDF/XLSX/CSV | Retained; P&L product/category filters with FIFO COGS, no arbitrary expense allocation | **KEEP / MODIFY** | `frontend/src/features/reports/`, `backend/src/modules/reports/` |
| Technical Accounting UI (COA, General Ledger, Trial Balance, Manual Vouchers) | Exposed in sidebar/routes | Hidden from client-facing UI; internal engine preserved | **INTERNAL ONLY (Hide UI)** | `frontend/src/features/accounts/`, `backend/src/modules/{accounts,vouchers}/` |
| Utilities (Users, Privileges, Day End, Backup/Restore) | Full RBAC, Day End, Backup/Restore | Retained + `client02` backup identity | **KEEP** | `frontend/src/features/utilities/`, `backend/src/modules/{users,permissions,day-end,backup}/` |

## 5. Frontend Dependency Mapping
- `frontend/src/services/apiClient.ts`: `DEFAULT_API_BASE_URL = 'http://127.0.0.1:4001'` (overridden by Electron `desktop.getApiConfig().apiBaseUrl`).
- `frontend/vite.config.ts`: `server.port = 5174` (`strictPort: true`).
- `frontend/index.html`: `<title>iSysware Trading ERP - Client02</title>`.

## 6. Backend and API Dependency Mapping
- `backend/src/config/env.ts`: `PORT=4001`, `HOST=127.0.0.1`, `DATABASE_URL="file:./client02.db"`.
- `backend/src/modules/backup/backup.service.ts`: `ACTIVE_CLIENT_ID = 'client02'` in `SystemMetadata`.

## 7. Shared Contract Dependency Mapping
- `shared/src/constants/routes.ts`, `shared/src/schemas/`, `shared/src/calculations/`.

## 8. Database Dependency Mapping
- `backend/prisma/client02.db`: Dev SQLite DB (5 migrations, 29 tables, 0 records).
- `backend/prisma/client-seed.sqlite`: Clean production seed (5 migrations, 0 users, 0 workspace configs).
- No schema changes required for Batch 01; `SystemMetadata` already supports `clientId`.

## 9. Accounting and Reporting Impact
- **Own Cash Addition**: `Dr Cash / Cr Owner Capital` (atomic with purchase).
- **Negative Cash**: Signed cash balance carried forward; no automatic loan, income, or expense.
- **Ledger Payments**: Canonical payment engine; one payment reference with per-invoice allocations; no duplicate journals.
- **P&L**: `Net Sales - FIFO COGS = Gross Profit - Operating Expenses = Operating Profit`.

## 10. Client Isolation Assessment
- **App ID**: `com.isysware.tradingerp.client02`
- **Product Name**: `iSysware Trading ERP - Client02`
- **AppData / DB / Backups**: `%APPDATA%\iSysware Trading ERP - Client02` (`data\erp.db`, `backups`, `logs`).
- **Installer**: `release\dist\iSysware-Trading-ERP-Client02-Setup-1.0.3-x64.exe` (verified side-by-side launch with Original).

## 11. Prototype and PDF Discrepancies
- `Junaid_POS_Simplified_Client_v3.html` does not yet render the `Add Own Cash: Yes / No` control or direct ledger Receive/Pay modals described in `Junaid_POS_Major_Changes_V3_Developer.pdf`. Per authority rules, **PDF V3 governs** business and accounting logic.

## 12. Baseline Verification Results
- `npm.cmd run typecheck` (`shared`, `frontend`, `electron`): **PASS (Exit 0)**.
- `npx.cmd tsc --noEmit` (`backend`): **PASS (Exit 0)**.

## 13. Identified Risks and Blockers
- **None** for Batch 01. All reference files are present and verified.

## 14. Detailed Implementation Roadmap
- **Batch 01**: Hide technical accounting UI routes/navigation (`COA`, `General Ledger`, `Trial Balance`, manual vouchers) while preserving internal double-entry engine and permissions.
- **Batch 02**: Purchase & compact entry modifications (remove item-wise disc %/amt & bonus, add `Add Own Cash: Yes/No`, allow negative cash purchase).
- **Batch 03**: Direct ledger payments (Customer/Supplier/Party Receive & Pay Money, oldest-first & individual bill allocation).
- **Batch 04**: Return management search & 80mm/A5/A4 Return Invoice printing.
- **Batch 05**: P&L product/category FIFO COGS filtering & financial reconciliation.
- **Batch 06**: Final regression testing, security, offline operation, and Client02 packaging.

## 15. Acceptance and Regression Test Plan
- Covers all 19 scenarios in Batch 00 Section 15 (Rs. 100,000 purchase with Rs. 80,000 cash + Rs. 20,000 own cash / Rs. -20,000 deficit / Rs. 20,000 payable; oldest-first Rs. 15,000 allocation; Party separate balances; partial/full returns; FIFO COGS; EN/UR; restricted routes; client02 isolation).

## 16. Batch 01 Readiness Verdict
- **READY TO BEGIN**: All prerequisites, reference files, and baseline typechecks are verified.
