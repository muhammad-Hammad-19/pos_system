# B2_MASTERS_OPENING_QA_REPORT.md — Master Accounts, Units, Products, Bulk Import, COA & Opening Balances

**Batch:** `B2` (Prompt 03 of 10)  
**Date:** `2026-12-03`  
**Stack:** Node.js + Express.js + TypeScript + Prisma ORM + SQLite + Zod + Decimal.js + `@isysware/shared`

---

## 1. Implemented Scope

1. **Corrective Journal Immutability Migration (`20261203084000_b2_journal_immutability`):**
   - Added SQLite trigger `JournalEntry_prevent_posted_mutation` (`BEFORE UPDATE ON "JournalEntry" WHEN OLD."status" IN ('POSTED', 'REVERSED')`) blocking reversion to `DRAFT` or mutation of `ref`, `businessDate`, `entryType`, `description`, `contactId`, `employeeId`, `sourceType`, `sourceId`, `reversalOfEntryId`, `actorUserId`, or `actorName`, while permitting the legitimate `POSTED -> REVERSED` status transition.
   - Total SQLite triggers increased from `13` (D1) to **`14`** (verified on isolated DBs and in all Jest suites).
2. **Authorization Middleware Extension (`backend/src/middleware/auth.ts`):**
   - Added `requireAnyRoutePermission(routeIds)` for shared master/opening read/write endpoints with `AUTHZ_DENIED` audit logging.
3. **Contacts Module (`backend/src/modules/contacts/`):**
   - Endpoints: `GET /api/contacts`, `GET /api/contacts/:id`, `POST /api/contacts`, `PUT /api/contacts/:id`, `PATCH /api/contacts/:id/active`, `DELETE /api/contacts/:id`.
   - Enforces Pakistani phone normalization (`0300-1234567` / `+92 300 1234567` -> `03001234567`), `C-001+` sequential numbering, single canonical contact with dual-role confirmation (`needs_dual_role_confirmation` -> `confirmDualRole: true`), `hasActivity` / ledger deletion guards, and idempotency.
4. **Employees Module (`backend/src/modules/employees/`):**
   - Endpoints: `GET /api/employees`, `GET /api/employees/:id`, `POST /api/employees`, `PUT /api/employees/:id`, `PATCH /api/employees/:id/active`, `DELETE /api/employees/:id`.
   - Enforces `EMP-001+` sequential numbering, monthly salary configuration without auto-posting journals, `User.linkedEmployeeId` linkage protection, and idempotency.
5. **Units Module (`backend/src/modules/units/`):**
   - Endpoints: `GET /api/units`, `PUT /api/units`.
   - Preserves all 36 `ALL_UNITS`, validates via `unitSettingsSchema`, and rejects disabling any unit currently used by an active product (`409 Conflict`).
6. **Products & Atomic Bulk Import (`backend/src/modules/products/`):**
   - Endpoints: `GET /api/products`, `GET /api/products/:id`, `POST /api/products`, `PUT /api/products/:id`, `PATCH /api/products/:id/package-sizes`, `PATCH /api/products/:id/active`, `DELETE /api/products/:id`, `POST /api/products/bulk-import`.
   - Enforces `BT-101+` auto SKU numbering, case-insensitive unique barcode (defaulting to SKU), immutable `measureCategory` and base `unit` on edit, `packRatios` restricted to single-count units (`Piece`, `Unit`, `Quantity`), base64 image format validation, zero auto-created stock on product creation, and atomic bulk import (`1..1000` rows, all-or-nothing rollback, `openingQty > 0` creating `FifoLayer` + `InventoryMovement` + `Opening` journal `Dr 1200 / Cr 3000`, `X-Request-Id` idempotency).
7. **Chart of Accounts (`backend/src/modules/accounts/`):**
   - Endpoints: `GET /api/accounts`, `POST /api/accounts`, `PUT /api/accounts/:code`.
   - Derives live `balancePaisa` strictly from `POSTED` `JournalLine` entries (`SUM(debitPaisa - creditPaisa)`), protects `isProtectedControl` accounts and `'6000'` header (`403 Forbidden`), locks `type`/`subGroup`/`isCashBank` on edit, blocks deactivation when `balancePaisa !== 0`, and generates sequential account codes via `generateNextAccountCode`.
8. **Opening Balances (`backend/src/modules/opening-balances/`):**
   - Endpoints: `GET /api/opening-balances`, `POST /api/opening-balances/contact`, `POST /api/opening-balances/stock`, `POST /api/opening-balances/cash`.
   - Enforces open business date validation (including `DayClosing` closed-date lock), duplicate opening prevention, `OB-XXXX` sequence allocation, separate Customer Receivable (`1100`), Supplier Advance (`1110`), Supplier Payable (`2000`), Client Advance (`2010`), dual-role Party non-netting (`-DR` + `-CR` posted separately), fractional stock (`1.125 Kg` FIFO layer + `Dr 1200 / Cr 3000`), and Cash/Bank opening (`Dr <cash/bank> / Cr 3000`).

---

## 2. Verification Results

| Check | Scope | Result |
|---|---|---|
| `npm.cmd test` (`backend/`) | **13 / 13** test suites, **45 / 45** tests (isolated `os.tmpdir()` SQLite) | **PASSED** (`exit 0`) |
| `npm.cmd run typecheck` (`backend/`) | `tsc --noEmit` | **PASSED** (`exit 0`) |
| `npm.cmd run lint` (`backend/`) | `eslint .` | **PASSED** (`exit 0`) |
| `npm.cmd run build` (`backend/`) | `tsc` | **PASSED** (`exit 0`) |
| `npx.cmd prisma validate` (`backend/`) | Schema validation | **PASSED** (`exit 0`) |
| `npm.cmd run typecheck && lint && build && test` (root) | `@isysware/shared` + `@isysware/frontend` (**15 / 15** files, **59 / 59** tests) | **PASSED** (`exit 0`) |
| `npx.cmd prisma migrate deploy` on isolated `erp_pre_b2.db` copy | `20261203084000_b2_journal_immutability` upgrade | **PASSED** (`exit 0`) |
| `npx.cmd prisma migrate deploy` on live `backend/prisma/erp.db` | Applied `20261203084000_b2_journal_immutability`; `prisma migrate status` -> `Database schema is up to date!`; `PRAGMA integrity_check = ok`; `PRAGMA foreign_key_check = []`; `14` triggers verified; `SMOKE_HEALTH=200 SMOKE_BOOTSTRAP=200` | **PASSED** (`exit 0`) |

---

## 3. Financial Reconciliation Evidence (`tests/b2OpeningReconciliation.test.ts`)

1. **Exact Illustrative Opening Scenario (`Rs. 171,900`):**
   - Cash (`1000`): `Rs. 100,000.00` (`10,000,000` paisa)
   - Bank (`1010`): `Rs. 50,000.00` (`5,000,000` paisa)
   - Customer Receivables (`1100`): `Rs. 20,000.00` (`2,000,000` paisa)
   - Inventory (`1200`, `10 Piece @ Rs. 190.00`): `Rs. 1,900.00` (`190,000` paisa)
   - Supplier Payables (`2000`): `Rs. 15,000.00` (`1,500,000` paisa)
   - **Verified Outputs (`@isysware/shared`):**
     - `computeTrialBalance`: `isBalanced === true`, `closingDrPaisa === 17190000`, `closingCrPaisa === 17190000` (`Rs. 171,900.00`).
     - `computeProfitAndLoss`: `netProfitPaisa === 0`.
     - `computeBalanceSheet`: `isBalanced === true`, `balanceDifferencePaisa === 0`, `totalAssetsPaisa === 17190000`, `totalLiabilitiesPaisa === 1500000`, `totalEquityIncludingProfitPaisa === 15690000`, `totalLiabilitiesAndEquityPaisa === 17190000`.
2. **Dual-Role Party Non-Netting & Fractional Stock Scenario (`Rs. 187,900`):**
   - Customer AR `Rs. 25,000.00` + Supplier AP `Rs. 40,000.00` + Dual-Role Party AR `Rs. 12,000.00` & AP `Rs. 5,000.00` (posted separately) + Fractional Stock `1.125 Kg @ Rs. 800.00 = Rs. 900.00` + Cash in Hand `Rs. 150,000.00`:
   - `computeTrialBalance`: `isBalanced === true`, `closingDrPaisa === closingCrPaisa`.
   - `computeProfitAndLoss`: `netSalesPaisa === 0`, `cogsPaisa === 0`, `operatingExpensesPaisa === 0`, `netProfitPaisa === 0`.
   - `computeBalanceSheet`: `isBalanced === true`, `totalAssetsPaisa === 18790000`, `totalLiabilitiesPaisa === 4500000`, `totalEquityIncludingProfitPaisa === 14290000`, `totalAssetsPaisa === totalLiabilitiesAndEquityPaisa`.
3. **`BigInt` >32-bit Paisa Test:** `Rs. 30,000,000.00` (`3,000,000,000` paisa > `2,147,483,647`) persisted and read back with zero precision loss.
