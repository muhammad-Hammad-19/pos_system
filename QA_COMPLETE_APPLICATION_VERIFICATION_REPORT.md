# QA — Complete Application, Financial and Security Verification Report

Batch: Prompt 10 (integrated application QA, before Electron)
Date: 2026-12-03
Workspace: `D:\hammad\Junaid-POS-System` (the path `E:\Projects\Crockery Store` named in the prompt does not exist on this computer)
Scope: verification of the integrated React frontend + Express/Prisma/SQLite backend. No Electron, installer, GitHub push, redesign, Company Profile change or reset of the development database.

## 1. Result in brief

- All automated checks pass on the final code: backend 30 suites / 93 tests, frontend 17 files / 74 tests, real-backend integration 11 / 11, browser run 32 / 32 steps with 73 / 73 figures matching.
- Mandatory Scenario A matches every expected figure in the database, through the API and on screen.
- QA found and fixed six defects (section 4). Each fix has a test that fails without it.
- Items that cannot be verified on this machine, or that need an owner decision, are listed in sections 9 and 10. None of them touches financial correctness, stock integrity, atomicity or authorization.

## 2. Safety of the development database

| Check | Result |
|---|---|
| Backup before QA | `backend/prisma/backups/pre-QA-2026-12-03-erp.db` (git-ignored), integrity `ok` |
| Test data | Every test, the browser run and the performance probe use temporary SQLite files in temp folders |
| Development database content after QA | 0 users, 0 journals, 0 documents, 0 contacts, 0 products (unchanged: still empty) |
| Change made to it | One forward-only migration applied with `prisma migrate deploy` (section 4, item 1). File hash changed from `2251003a…` to `d4920ba0…` for that reason only |
| Integrity after QA | `PRAGMA integrity_check` = ok, 0 foreign-key violations, 14 triggers, `prisma migrate status` = up to date |
| Restore / reset on it | Never performed |

## 3. Commands run and actual results (final code)

| Command | Where | Exit | Result |
|---|---|---|---|
| `npx tsc --noEmit -p .` | backend | 0 | no errors |
| `npx eslint .` | backend | 0 | no findings |
| `npm run build` | backend | 0 | compiled |
| `npx prisma validate` | backend | 0 | schema valid |
| `npx prisma migrate status` | backend | 0 | 5 migrations, up to date |
| `npx jest` | backend | 0 | 30 suites, 93 tests passed |
| `npm run typecheck` | root | 0 | shared + frontend clean |
| `npm run lint` | root | 0 | no findings |
| `npm test` | root | 0 | 17 files, 74 tests passed |
| `npm run build` | root | 0 | production bundle built |
| `npm run test:integration` | frontend | 0 | 2 files, 11 tests passed (compiled backend in production mode, temp DB) |
| `node frontend/e2e/scenarioA.e2e.mjs` | root | 0 | 32/32 steps, 73/73 figures, 0 console errors, 0 failed requests, 0 outside requests |
| `node frontend/e2e/perfProbe.mjs` | root | 0 | measurements in section 8 |
| `npm audit --omit=dev` | backend / root | 1 / 1 | 8 and 4 advisories (section 6.3) |

Stability note: the full 30-suite backend run was executed three times. The first had 2 failures inside the test helper that resets the temporary database (reported at the file-copy step; a Windows file lock is the likely cause, not proven), not in any assertion. The second passed 93/93 unchanged. A retry on file lock was then added to that helper (`backend/tests/helpers/testDb.ts`) and the third run passed 93/93. An earlier I1 run also showed load-related failures while a browser run was executing at the same time on this 7.9 GB machine.

## 4. Defects found by QA and fixed

| # | Defect | Risk | Fix | Proof |
|---|---|---|---|---|
| 1 | A posted journal could be flipped to REVERSED directly in the database with no compensating entry, and its description/actor/timestamp could change during that flip. Nothing in the database stopped a second reversal of the same journal | Books could be altered without trace | New forward-only migration `20261203230000_qa_journal_reversal_hardening`: the flip is allowed only when the posted compensating entry already exists, every other header field must be unchanged, and a unique index allows one reversal per journal. No earlier migration was edited | `qaGapClosure` test 1; `b2OpeningReconciliation` now asserts the bare flip is rejected |
| 2 | Cost of goods was returned to any user who could read sales (for example a cashier); the sales report returned cost and gross profit without the Profit privilege | Sensitive financial data exposure | Cost and profit fields are removed from sales, sale-return and sales-report responses unless the user is the Owner or holds Profit & Loss (`backend/src/common/security/sensitiveData.ts`) | `qaGapClosure` test 8 |
| 3 | The account list gave every ledger balance (receivables, capital, cost of goods…) to users with only an entry page | Same | Users without an accounting, reporting or opening-balance page get account names and cash/bank balances only; other balances are withheld and flagged `balanceHidden` | `qaGapClosure` test 8 |
| 4 | `/api/reports/dashboard` had no privilege check; a user with zero privileges could read cash, receivables, payables and stock value | Authorization | Requires at least one reporting page; profit figures still need Profit & Loss | `qaGapClosure` test 8; `b6HistoricalReversalsAndSecurity` updated |
| 5 | The 512 MB restore upload was parsed before authentication; an oversized ordinary request returned HTTP 500 | Resource exhaustion; wrong error | Restore body is parsed only after the Owner check; oversized requests return 413 | `qaGapClosure` test 9 |
| 6 | Interactive API documentation (`/docs`) was served by the production build | Unnecessary surface | Served only outside production | `productionHardening.itest` |

Reporting consistency (prompt section 9) was also strengthened: list endpoints (`accounts`, `vouchers`, `sales`, `purchases`, `inventory`, `payments`, `contacts`, `products`, `employees`) now hold the same read lock as the report endpoints for the whole request (`backend/src/middleware/consistentRead.ts`), so a write can no longer commit between two statements of one response.

Two older tests were changed because they asserted the old, weaker behaviour (bare reversal flip allowed; cashier may read the dashboard). Both now assert the stricter rule; no assertion was relaxed.

## 5. Financial scenarios — expected against actual

Amounts in rupees. "DB" = isolated SQLite through the backend; "UI" = Edge headless against the built app.

### 5.1 Scenario A (mandatory)

| Figure | Expected | Actual DB/API | Actual UI |
|---|---|---|---|
| Cash | 190,100 | 190,100 | 190,100 |
| Bank | 109,000 | 109,000 | 109,000 |
| Receivables | 1,600 | 1,600 | 1,600 |
| Staff advances | 400 | 400 | 400 |
| Inventory | 900 | 900 | 900 |
| Payables | 1,000 | 1,000 | 1,000 |
| Owner capital | 300,000 | 300,000 | 300,000 |
| Retail / Wholesale / Net sales | 500 / 2,400 / 2,900 | same | same |
| COGS / Gross profit | 1,600 / 1,300 | same | same |
| Expenses / Net profit | 300 / 1,000 | same | same |
| Assets = Liabilities + Equity | 302,000 | 302,000 | 302,000, balance check 0.00 |
| Trial Balance total | 303,900 | 303,900 | 303,900 |
| Stock | 6 pcs | 6 | 6 |

Sources: `b6ReportsReconciliation`, `scenarioA.itest`, browser run (73 compared figures, `qa-evidence/QA/scenarioA-result.json`). The same totals appear in the CSV/XLSX exports, in the print/PDF output, after a backup restore and after Day End.

### 5.2 Scenario B (returns, discounts, FIFO)

| Case | Expected | Actual | Source |
|---|---|---|---|
| Sale across two cost layers (10 @ 100 + 2 @ 150) | cost 1,300 | 1,300 | `b4SalesAndReturns` |
| Purchase return against original layers | layers 10 / 8 / 5 | same | `b3PurchasesAndReturns` |
| 3 pcs @ 33.33 less 10% (89.99) returned one at a time | refunds total 89.99, cost total 30.01, 4th return refused | same | `qaGapClosure` test 4 |
| After full return | receivable 0, COGS 0, revenue 0, stock value back to 70.05 = Inventory account | same | `qaGapClosure` test 4 |
| Resellable return refunded from bank + damaged return refunded in cash on one invoice | bank −40, cash −40, stock +1 piece only, result −10 (damaged cost once), third return refused | same | `qaGapClosure` test 5 |
| Fractional quantity (1.125 kg buy, 0.125 kg return) | exact | exact | `b3InventoryFocPrecision` |
| FOC receipt and sale, breakage | costed as designed | pass | `b3InventoryFocPrecision`, `b4ConcurrencyAndEdgeCases` |
| FIFO value = Inventory account | equal | equal (also at 600 sales: 2,805,900.00 both) | `b6ReportsReconciliation`, `qaGapClosure`, probe |

Note: the approved return screen records one disposition (resellable or damaged) per return, so "mixed" was tested as two returns on the same invoice. This was not changed.

### 5.3 Scenario C (advances, employee)

| Figure | Expected | Actual |
|---|---|---|
| Advances: Cash / AR / AP / Net profit / Assets / TB | 19,000 / 2,000 / 2,000 / 2,000 / 24,000 / 26,000 | same (`b5AdvancesSalaryCapital` D) |
| Advances: Inventory 3,000 | 3,000 | implied by Assets 24,000; not asserted on its own |
| Employee: Cash / Staff advance / Salary payable / Net loss / Assets / TB | 43,000 / 0 / 3,000 / 10,000 / 43,000 / 53,000 | same (`b5AdvancesSalaryCapital` E) |
| Customer advances = account 2010; supplier advances = account 1110, held per contact | 2,750.50 and 3,125.25 | same (`qaGapClosure` test 6) |
| Over-offset / over-recovery | refused | refused (`b5…`) |

### 5.4 Scenario D (historical reversal)

| Figure | Expected | Actual |
|---|---|---|
| Day 1 cash / expense | 9,500 / 500 | same |
| Day 2 cash / net effect | 10,000 / 0 | same |
| Duplicate reversal | rejected | rejected by service (409) and by the database |

Source: `b6HistoricalReversalsAndSecurity` Scenario G, `qaGapClosure` test 1.

## 6. Gates

### 6.1 Report accuracy and consistency (sections 8–9)

- All 16 backend reports are asserted on Scenario A data, including opening/closing balances, as-of dates, cross-month and empty periods.
- Sub-ledger against control account: 1100, 1110, 1120, 1200, 2000, 2010, 2040 reconciled; 2030 (no sub-ledger) equals its journal balance.
- Deterministic snapshot test (`qaGapClosure` test 3): (a) a sale submitted between two statements of a read waits until the read ends; (b) a sale held open just before commit makes Dashboard, Trial Balance, Balance Sheet, Stock, paginated Daily Transactions and the list endpoints wait, and each then shows the complete post-commit state. No mixture observed.
- Remaining limitation (not fixed, see 10.1): Trial Balance, Balance Sheet and P&L screens take their numbers from one journals response, but the trading report screens combine several responses fetched one after another.
- Not covered by a real-database test: actor filters, and filters proving exclusion of a second customer/supplier/product.

### 6.2 Journals, atomicity, concurrency (sections 10–11)

- Database refuses: inserting a posted entry, posting unbalanced, POSTED→DRAFT, REVERSED→POSTED, header edits, line insert/edit/delete on posted and on reversed entries, deleting posted or reversed entries, bare reversal flip, second reversal.
- Forced failure at the last step of a sale, a purchase and an expense payment: documents, lines, FIFO layers and allocations, stock movements, journals, settlements, expenses, number sequences and idempotency records all unchanged; the same requests then succeed with the next number in sequence (`qaGapClosure` test 2).
- Repeated sale, purchase, receipt and payment with the same key post once; same key with different content is refused (409).
- Concurrent sales against limited stock, concurrent allocations and payments: no negative stock or cash, no over-allocation (`b4…`, `b5…`).
- Partly covered: for "close day while posting", the test accepts either outcome and does not assert which date the sale landed on.

### 6.3 Security (section 12)

| Area | Result |
|---|---|
| First-run owner setup, no default credentials, password hashing (scrypt), login rate limit | pass |
| Logout, deactivation, restore revoke sessions; expired session refused from the database record | pass |
| Every API route needs a session and the page privilege; hidden menu items are not relied on | pass (zero-privilege and cashier users tested through the API and by typing URLs) |
| Protected Owner cannot be demoted or removed; control accounts cannot be posted to directly | pass |
| Cost, profit and ledger balances by privilege | fixed, pass |
| Backup download/restore: Owner only, file names confined to the backup folder | pass |
| Errors carry no stack trace or file path; malformed JSON 400; oversized body 413 | pass |
| Server listens on 127.0.0.1; a foreign web origin is not granted access | pass |
| Spreadsheet formula injection in exports | pass (`exportSafety.test`) |

Known and not changed:
- A user who holds a report page that reads journals (for example Sales Report) can still derive cost from the journal lines, because report screens are computed in the renderer from the journal list. A cashier cannot.
- Login rate limit is in memory and applies to login only.
- CORS accepts `file://` and requests without an Origin header; this is needed for the desktop shell and for local tools, and is to be narrowed in E1.
- `npm audit --omit=dev`: backend 8 advisories (3 moderate, 5 high: `zod`, and `glob`/`minimatch` through `swagger-jsdoc`), root 4 (3 moderate, 1 high: `zod`, `uuid` through `exceljs`). The fixes are major-version upgrades and were not applied without approval. Exposure is reduced by loopback-only binding, authentication on all business routes, the 1 MB body limit and `/docs` no longer being served in production.

### 6.4 Day End, backup and restore (sections 13–14)

- Browser: Day End closed the day, business date advanced by one, no journal created, posting on the closed date refused (400), second close refused (409), Day End backup saved, Trial Balance unchanged afterwards.
- Backend: expected cash/bank equal Cash Book and Balance Sheet; shortage and excess need a reason and create no accounting entry; closed dates locked for all transaction types.
- Backup is a real SQLite file with checksum; restore validates, takes a safety copy, revokes sessions and survives a simulated failure; after restore the books, Company Profile, user privileges and Day End history equal the backup (`qaGapClosure` test 10, browser steps 24–26).
- Observation: the backend records an optional counted-cash amount and variance, but the approved Day End screen has no field for it, so the screen closes the day without a count. Not changed (it would be a new screen element).

### 6.5 Print, export, languages, offline (sections 15–17)

- CSV and XLSX of the Trial Balance downloaded in the browser and checked for the Scenario A totals.
- Print/PDF: the print view contains the title, cash balance and totals; the browser print engine produced a valid PDF (`qa-evidence/QA/print-trial-balance.pdf`, 22 KB). Only the Trial Balance was printed. A4/A5/80 mm invoice printing on a real printer was not tested (no printer here).
- English and Urdu: all 67 routes render in both languages with no console error; Urdu is right-to-left with the sidebar on the right (two screenshots inspected by eye).
- Urdu font: Jameel Noori Nastaleeq is not installed on this machine and is not bundled, so Urdu shows in a fallback font. No font was substituted or downloaded.
- Stored text such as journal descriptions and some backend error sentences stay in English in Urdu mode.
- Offline: during the whole browser run every request to anything other than this computer was blocked and counted; the count is 0. The production bundle contains no mock data, demo credentials or external addresses.

## 7. Functional acceptance matrix

| Area | Database/API | Browser | Notes |
|---|---|---|---|
| Owner setup, login, logout | pass | pass | |
| Users and page privileges | pass | pass | |
| Company Profile | pass | route renders | not modified |
| English / Urdu | pass | pass, 67 routes each | font pending |
| Customers, suppliers, parties, employees | pass | pass | |
| Products, barcodes, bulk import | pass | create tested | import through the UI not exercised |
| Units | partly | route renders | only "unit in use cannot be disabled" asserted |
| Chart of Accounts | pass | route renders | |
| Opening balances | pass | pass | |
| Purchases (paid, credit, partial), purchase returns | pass | credit and partial tested | |
| FOC and stock events | pass | route renders | |
| Sales (paid, credit, retail, wholesale), returns | pass | credit wholesale and paid retail tested | returns through the UI not exercised |
| Online wallet sale (JazzCash) | partly | — | only acceptance asserted |
| Recoveries, supplier payments, transfers, expenses, staff advances | pass | pass | |
| Advances, offsets, party set-off | pass | route renders | |
| Salary, capital, drawings | pass | route renders | |
| Vouchers JV / CPV / CRV / BPV / BRV, reversal | pass (`qaVoucherTypes`) | route renders | |
| Reports | pass, 16 reports | TB, BS, P&L, Stock checked for figures; the rest render | |
| Day End | pass | pass | no cash-count field on screen |
| Backup, restore | pass | pass | |
| System settings | partly | route renders | language and backup preferences asserted |
| Reset test data | disabled on the real database by design | shows "not available" | |

"Route renders" means the page opened without error in both languages; its buttons were not clicked in the browser.

## 8. Performance (measured, temporary database, this machine: 7.9 GB RAM)

Dataset: 300 products, 40 customers, 30 purchases of 10 lines, 600 sales of 3 lines, 40 receipts, 1,671 journals. Books reconciled at this size: debits = credits, Inventory account = FIFO value, no negative stock.

| Operation | Median | 95th percentile | Slowest |
|---|---|---|---|
| Save product | 24 ms | 34 ms | 64 ms |
| Save purchase (10 lines) | 131 ms | 318 ms | 804 ms |
| Save sale (3 lines) | 78 ms | 122 ms | 589 ms |
| Save customer receipt | 80 ms | 94 ms | 94 ms |
| Journal list (608 KB) | 149 ms | 155 ms | 155 ms |
| Sales list (1.2 MB) | 184 ms | 200 ms | 200 ms |
| Stock movements list (527 KB) | 79 ms | 85 ms | 85 ms |
| Trial Balance / P&L / Balance Sheet reports | 136–144 ms | 147–167 ms | 167 ms |
| Dashboard | 165 ms | 173 ms | 173 ms |
| Cash Book | 142 ms | 273 ms | 273 ms |

Read figures are from 5 samples each. Not measured: years of data, screen rendering time with large lists, cold start. Because screens load whole lists, response size grows with history (1.2 MB of sales at 600 invoices); see 10.1.

## 9. Not verifiable here — carried to E1 / R1 / final acceptance

- Physical A4/A5/80 mm printing and barcode scanning (no printer or scanner).
- Jameel Noori Nastaleeq rendering (font and licence not available).
- Electron window, app-data folder, first-run data location, single instance, native file dialogs.
- Installer, clean Windows machine, upgrade, low disk space, code signing.

## 10. Open decisions for the owner

1. Report screens compute figures in the renderer from list endpoints instead of calling `/api/reports/*` (both give the same Scenario A figures). Moving the screens to the report endpoints would give one-request consistency for every report, stop journal lines reaching report-only users, and keep response sizes small as history grows. It is a sizeable frontend change and was not started.
2. Dependency upgrades for the audit advisories (`zod` 4.x, `swagger-jsdoc`, `exceljs`/`uuid`) — major versions, need approval.
3. Day End cash count: add a counted-cash field to the screen, or leave the count optional.
4. Urdu font file and licence.

## 11. Files changed in this batch

Backend source: `src/app.ts`, `src/controllers/root.controller.ts`, `src/middleware/errorHandler.ts`, `src/middleware/consistentRead.ts` (new), `src/common/security/sensitiveData.ts` (new), `src/common/security/readAccess.ts`, `src/modules/accounts/accounts.routes.ts`, `src/modules/sales/sales.routes.ts`, `src/modules/reports/reports.routes.ts`, `src/modules/backup/backup.routes.ts`.
Migration: `prisma/migrations/20261203230000_qa_journal_reversal_hardening/migration.sql` (new).
Backend tests: `tests/qaGapClosure.test.ts` (new, 10 tests), `tests/qaVoucherTypes.test.ts` (new, 1 test), `tests/b2OpeningReconciliation.test.ts`, `tests/b6HistoricalReversalsAndSecurity.test.ts`, `tests/helpers/testDb.ts`.
Frontend tests and tools: `frontend/src/integration/productionHardening.itest.ts` (new, 4 tests), `frontend/e2e/scenarioA.e2e.mjs` (offline blocker, print/PDF, Day End steps), `frontend/e2e/perfProbe.mjs` (new).
Evidence: `qa-evidence/QA/` (run result JSON, CSV, XLSX, PDF, performance JSON, three screenshots).
Documents: this report, `IMPLEMENTATION_LOG.md`.
No frontend application source was changed in this batch. Nothing was committed or pushed.

## 12. Gate before Electron (section 21)

| Area | Unresolved blocker? |
|---|---|
| Financial correctness | No |
| Inventory integrity | No |
| Authentication / authorization | No (defects 2–5 fixed) |
| Business transaction atomicity | No |
| Reporting consistency | No blocker; limitation in 10.1 recorded |
| Database integrity | No (defect 1 fixed) |
| Core frontend–backend integration | No |
| Safe backup preparation | No |

## 13. Final decision

INTEGRATED APPLICATION QA COMPLETED — APPROVED FOR E1

---

## 14. Pre-Electron Final Correction & Acceptance Addendum (2026-12-04)

### 14.1 Corrections Applied
1. **Date-Sensitive Frontend Tests (`frontend/src/tests/accountingReports.test.tsx`):** Replaced hardcoded `'2026-11-28'` voucher/report dates with `businessDate` from `service.getSettings()` (matching `testFixtures.ts` `daysAgo(5)` opening balances), fixing `cpv-j2-pass` and `cpv-use-6008` deterministically across calendar dates without altering insufficient-funds or accounting rules.
2. **Canonical Reporting Integration:** All frontend report screens (`FinancialStatementsPage`, `GeneralLedgerPage`, `DailyTransactionsPage`, `ContactLedgersReportPage`, `BalancesReportPage`, `InventoryReportsPage`, `TradingReportsPage`) now consume the canonical `/api/reports/*` endpoints via `IErpService` / `HttpErpService` (with `MockErpService` mirrored for isolated Vitest component tests). Added `search` filtering on daily/sales/purchase backend report queries so backend totals always reflect the complete filtered dataset.
3. **Day End Counted Cash Integration:** Added Expected Closing Cash (`1000`), Actual Physical Cash Count input, live Cash Variance (`Matched` / `Shortage` / `Excess`), required Variance Reason when non-zero, confirmation summary, history variance column, and View modal summary in `DayEndPage.tsx` (with `dayEndCloseSchema` & `MockErpService` parity), without auto-creating unauthorized adjustment journals.
4. **SQLite Stability (`backend/src/config/env.ts`, `backend/src/lib/prisma.ts`):** Added `connection_limit=1&socket_timeout=30` to `resolveSqliteDatabaseUrl` and `PRAGMA busy_timeout = 15000` to prevent transient Windows SQLite lock timeouts during concurrent `VACUUM INTO` / backup-restore operations.

### 14.2 Dependency Security Advisory Classification (`npm audit --omit=dev`)
| Scope | Package | Installed | Severity | Runtime Exposure | Compatible Non-Breaking Fix | Breaking Upgrade Required |
|---|---|---|---|---|---|---|
| Root | `i18next` | `24.2.3` | Moderate | Low (local static `en.json`/`ur.json` only) | None | `i18next@27.2.10` (major) |
| Root | `uuid` (via `exceljs@4.4.0`) | `8.3.2` | Moderate | Low (client XLSX export only; no external `buf` input) | None | `exceljs@3.4.0` (downgrade) |
| Root | `zod` | `3.25.76` | High | Low (local IPC/HTTP schemas; 1 MB body limit) | None | `zod@4.6.7` (major) |
| Backend | `zod` | `3.24.1` | High | Low (loopback-only; auth + 1 MB body limit) | None | `zod@4.6.7` (major) |
| Backend | `deepmerge-ts` (via `prisma@6.19.3`) | `7.1.5` | High | Minimal (Prisma CLI / config) | None | `prisma@7.10.1` (major) |
| Backend | `effect` (via `@prisma/config`) | `3.21.0` | High | Minimal (Prisma CLI / config) | None | `prisma@7.10.1` (major) |
| Backend | `glob` (via `swagger-jsdoc@6.3.0`) | `11.1.0` | Moderate | None in production (`/docs` disabled in prod) | None | `swagger-jsdoc@6.2.8` (downgrade) |
| Backend | `minimatch` (via `swagger-jsdoc@6.3.0`) | `10.2.6` | Moderate | None in production (`/docs` disabled in prod) | None | `swagger-jsdoc@6.2.8` (downgrade) |

*Action taken:* No `npm audit fix --force` or unapproved major-version upgrades were executed.

### 14.3 Final Verification Summary (2026-12-04)
- **Backend:** `tsc --noEmit` (`0`), `eslint .` (`0`), `npm run build` (`0`), `prisma validate` (`0`), `prisma migrate status` (5 migrations up to date), `npx jest --runInBand` (**30/30 suites, 93/93 tests passed**).
- **Shared + Frontend:** `npm run typecheck` (`0`), `npm run lint` (`0` errors, `0` warnings), `npm run build` (`0`), `npm test` (**17/17 files, 75/75 unit tests passed**).
- **Frontend Real-Backend Integration (`npm run test:integration`):** **2/2 files, 11/11 tests passed** (including all 16 `/api/reports/*` endpoints on Scenario A).
- **Browser E2E (`node frontend/e2e/scenarioA.e2e.mjs`):** **32/32 steps, 73/73 figures, 0 console errors, 0 failed requests, 0 external requests — PASS**.
- **SQLite DB Integrity:** `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = []`.

**PRE-ELECTRON ACCEPTANCE PASSED — APPROVED FOR PROMPT 11**
