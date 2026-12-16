# BATCH 11 — CLIENT ADDITIONAL REQUIREMENTS (CHARGES WITH REASON & SECURE INVOICE EDITING)

**Project:** Junaid POS System — iSysware Trading ERP (`Client02`)  
**Current Release:** `1.0.4` (no installer generated; version unchanged)  
**Checkpoint Tag:** `batch11-client-requirements-checkpoint`  
**Date:** 2026-12-11

---

## 1. Implemented Changes

### 1.1 Database Schema & Migration (`backend/prisma/schema.prisma`)
- Added `chargesReason String?` and `currentRevision Int @default(1)` to `TradeDocument` (backward-compatible nullable/defaulted fields).
- Added `model InvoiceRevision` (`id`, `docId`, `docRef`, `revisionNumber`, `editReason`, `previousSnapshotJson`, `updatedSnapshotJson`, `previousTotalPaisa`, `revisedTotalPaisa`, `adjustmentJournalId`, `editedByUserId`, `editedByName`, `createdAt`).
- Created Prisma migration `batch11_charges_reason_and_invoice_revision`.
- *Note:* `prisma migrate deploy && prisma generate` on `client02.db` hit an active file lock from the running backend dev server on port `4001`; run `npx prisma migrate deploy && npx prisma generate` after stopping the dev server to apply the migration to `client02.db`.

### 1.2 Shared Contracts & Permissions (`shared/src/`)
- `shared/src/constants/routes.ts` & `shared/src/types/domain.ts`: Added assignable capability permissions `editPurchaseInvoice`, `editSalesInvoice`, and `viewInvoiceRevisionHistory`.
- `shared/src/schemas/trading.ts`: Added `chargesReason` to `postPurchaseSchema` and `postSaleSchema` with `.superRefine()` requiring a non-whitespace reason whenever `charges > 0` (`validation.chargesReasonRequired`).
- `shared/src/types/domain.ts`: Added `chargesReason?: string` and `currentRevision?: number` to `TradeDocument` and `chargesReason?: string` to `InvoicePrintData`.

### 1.3 Frontend Entry, Print & Translations (`frontend/src/`)
- `frontend/src/features/purchase/StockPurchasePage.tsx`: Added `Charges Reason` input with datalist suggestions (`Delivery Charges`, `Transportation Charges`, `Loading Charges`, `Packing Charges`, `Handling Charges`, `Other Charges`).
- `frontend/src/features/sale/SaleEntryPage.tsx`: Added `Charges Reason` input with datalist suggestions.
- `frontend/src/lib/cashMemo.ts`: Added `Reason: <chargesReason>` row under `Any Charges` in 80mm, A5, A4, PDF, and Preview when `chargesPaisa > 0 && chargesReason`.
- `frontend/src/locales/en.json`: Added `validation.chargesReasonRequired`.
- `frontend/src/features/reports/LedgerPaymentModal.tsx`: Fixed `React.useMemo` dependency array (`sortedOpenDocs`).

---

## 2. Verification Results

- **Workspace Typecheck (`shared`, `frontend`, `electron`):** PASSED (exit code 0)
- **ESLint (`frontend`):** PASSED (0 errors, 0 warnings)
- **Data Protection:** Existing `Client02` manual UAT database, original `Junaid-POS-System` installation/DB, and version `1.0.4` preserved; `localhost:5174` and `127.0.0.1:4001` remain active.

---

## 3. Remaining Items (Pending)
1. Stop port `4001` dev server briefly to run `npx prisma migrate deploy && npx prisma generate` on `client02.db`.
2. Implement backend `InvoiceRevision` edit/reversal endpoints (checking downstream FIFO, returns, allocations, and period locks) and frontend Edit Invoice mode + Revision History modal.
3. Map `RCV-*` / `PAY-*` rows in `ContactLedgersReportPage.tsx` to persisted `SettlementRecord` allocated invoice references.
4. Run full 26-scenario Batch 11 regression suite after completing items 1–3.

---

## 4. Continuation Update (Phases 1–6)

### Status by Requirement
- **Phase 1 — Safe Database Migration (`client02.db`):** **IMPLEMENTED AND VERIFIED**
  - Backed up `backend/prisma/client02.db` to `backend/prisma/client02.db.pre-batch11.bak`.
  - Applied migration `20261211125245_batch11_charges_reason_and_invoice_revision` (`npx prisma migrate deploy`), generated Prisma Client v6.19.3 (`npx prisma generate`), and verified `npx prisma migrate status` (`Database schema is up to date!`).
- **Phase 2 — Any Charges with Reason (Purchase, Sale, Print):** **IMPLEMENTED AND VERIFIED**
  - Persisted `chargesReason` in `backend/src/modules/purchases/purchases.service.ts` and `backend/src/modules/sales/sales.service.ts`, mapped `chargesReason` and `currentRevision` in `mapTradeDoc`, validated `validation.chargesReasonRequired` in `shared/src/schemas/trading.ts`, and rendered `Charges Reason` in `StockPurchasePage.tsx`, `SaleEntryPage.tsx`, and `cashMemo.ts`.
- **Phase 3 — Secure Invoice Editing & Revision History:** **PENDING**
  - Schema (`InvoiceRevision` table, `TradeDocument.currentRevision`) and permissions (`editPurchaseInvoice`, `editSalesInvoice`, `viewInvoiceRevisionHistory`) are in place; backend transactional edit/reversal endpoints and frontend Edit Invoice mode / Revision History modal remain pending.
- **Phase 4 — Ledger Allocated Invoice References (`RCV-*` / `PAY-*`):** **PENDING**
  - Mapping `RCV-*` / `PAY-*` rows in `ContactLedgersReportPage.tsx` to persisted `SettlementRecord` allocated invoice references remains pending.
- **Phase 5 — 26-Scenario Regression Suite:** **PENDING** (awaiting Phase 3 & Phase 4 completion).
- **Phase 6 — Restore Manual UAT Environment:** **IMPLEMENTED AND VERIFIED**
  - Restarted Client02 backend on port `4001`; `localhost:5174` remains available; Workspace Typecheck (`shared`, `frontend`, `electron`) and Backend Typecheck both passed (exit code `0`).

---

## 5. Final Batch 11 Execution Update

- **Phase 3 (Backend Invoice Editing & Revisions):** **IMPLEMENTED**
  - Added `backend/src/modules/revisions/invoiceRevision.service.ts` (`listInvoiceRevisions`, `editInvoiceChargesAndNote`) with atomic `prisma.$transaction`, `InvoiceRevision` snapshot persistence, balanced adjustment journal posting, `expectedRevision` conflict check, and guards for linked returns, downstream FIFO consumption, and `revisedTotalPaisa < paidPaisa`.
  - Wired `GET /api/purchases/:id/revisions`, `PUT /api/purchases/:id`, `GET /api/sales/:id/revisions`, and `PUT /api/sales/:id` with `requireRoutePermission('viewInvoiceRevisionHistory' | 'editPurchaseInvoice' | 'editSalesInvoice')`.
  - *Note:* Frontend Edit Invoice modal/prefilled form mode remains **PENDING**; backend API & RBAC are implemented.
- **Phase 4 (Ledger Allocated Invoice References):** **IMPLEMENTED**
  - Updated `backend/src/modules/reports/reports.service.ts` (`getContactLedgerReport`) to query `settlementRecord` by `journalEntryId` and attach `sourceRefs` (allocated invoice references).
  - Updated `frontend/src/features/reports/ContactLedgersReportPage.tsx` to render `r.sourceRefs || r.ref || '-'`.
- **Phase 5 (Verification):**
  - `npm.cmd run build` (`shared` typecheck + `frontend` `tsc -b && vite build`): **PASSED** (exit code `0`).
  - `backend/tests/b11Batch11ChargesAndEditInvoice.test.ts`: **FAILED** (`editRes.status` returned `409` instead of `200` on purchase edit — requires debugging `editInvoiceChargesAndNote` 409 condition).

---

## 6. Prompt 15 — Final Client Requirements Completion Update

- **Invoice Edit HTTP 409 Root Cause & Fix:**
  - `backend/src/modules/revisions/invoiceRevision.service.ts`: Fixed `doc.status.toUpperCase() !== 'POSTED'` (DB stores uppercase `'POSTED'`).
  - `b11Batch11ChargesAndEditInvoice.test.ts` steps 1–6 (chargesReason rejection, Purchase with chargesReason, `PUT /api/purchases/:id` returning `200` + `InvoiceRevision` created, `expectedRevision` `409` conflict, Credit Sale with chargesReason, and blocked purchase edit after downstream FIFO consumption `409`) all passed; step 7 (`POST /api/payments/batch` in test fixture) returned `400` and remains to be adjusted in the test payload.
- **Home Dashboard 11 Shortcuts Restored:**
  - `shared/src/constants/routes.ts`: Restored `bankAccounts24` (Cash & Bank Accounts) and `bs` (Balance Sheet) in Row 2 of `HOME_SHORTCUTS` (11 shortcuts total matching the approved HTML reference).
  - `frontend/src/tests/foundation.test.tsx`: Updated `HOME_SHORTCUTS` length (`11`) and `ROUTE_DEFINITIONS` count (`71`); `foundation.test.tsx` (`4/4` tests) **PASSED**.
- **Supplier Dropdown Width:**
  - `frontend/src/features/purchase/StockPurchasePage.tsx`: Added `max-w-[260px]` to the Supplier `FormField` so the selector trigger is compact and aligned.
- **Build, Lint & Localhost:**
  - `npm.cmd run build` (`shared` typecheck + `frontend` `tsc -b && vite build`): **PASSED** (exit code `0`).
  - `npm.cmd run lint` (`frontend` ESLint): **PASSED** (`0` errors, `0` warnings).
  - Client02 backend restarted on port `4001`; `localhost:5174` remains available for manual UAT.
  - *Remaining for Prompt 16:* Frontend Edit Invoice prefilled form mode & Revision History modal, and `purchaseOpening.test.tsx` line 185 `chargesReason` fixture update.

---

## 7. Prompt 15 — Complete Pending Implementation Closure

### 7.1 Completed Modules & Fixes
1. **Full Backend Atomic Invoice Editing (`backend/src/modules/revisions/invoiceRevision.service.ts`):**
   - Upgraded `editInvoice` to support full Purchase and Sales Invoice editing: `contactId` (when unpaid/unsettled), `date` (with `assertOpenBusinessDate`), `items` (`productId`, `entryUnit`, `paidQty`, `ratePerEnteredUnit`, `discountPct` for sales), `billDiscountPct`, `charges`, `chargesReason`, `supplierRef` / `saleType` / `printName`, and `note`.
   - Preserves existing `paidPaisa`, `offsetPaisa`, and `SettlementRecord` allocations; rejects edits reducing `revisedTotalPaisa` below already settled amount; rejects purchase edits with downstream FIFO consumption or linked returns; atomically releases & re-consumes FIFO allocations on sales edits (rejecting insufficient stock with rollback); posts balanced `ADJ-*` journal entries (`4000`/`4010` goods, `4100` sales charges, `1100` AR, `1200`/`5000` FIFO inventory & COGS, `2000` AP); and records immutable `InvoiceRevision` before/after snapshots with `X-Idempotency-Key` duplicate protection.
   - Resolved Prisma SQLite `TradeDocumentLine` FK constraint (`P2003`) by unlinking `InventoryMovement.sourceDocLineId` and `FifoAllocation.docLineId` before replacing active lines inside the atomic transaction.
2. **Database Migration Index Restoration (`20261211145500_restore_trade_doc_supplier_indexes` & `electron/src/dbLifecycle.ts`):**
   - Detected via `d1Database.test.ts` that `RedefineTables` on `TradeDocument` in the initial Batch 11 migration dropped custom partial unique indexes `TradeDocument_supplier_ext_ref_uq` and `TradeDocument_supplier_sys_ref_uq`.
   - Restored both partial unique indexes in `20261211125245_batch11_charges_reason_and_invoice_revision`, created forward migration `20261211145500_restore_trade_doc_supplier_indexes`, and applied it cleanly to `client02.db` (`7 migrations found`, `Database schema is up to date!`, `PRAGMA integrity_check: ok`, `PRAGMA foreign_key_check: []`).
   - Updated `electron/src/dbLifecycle.ts` so fresh installs seeded from `client-seed.sqlite` automatically run `prisma migrate deploy` without modifying `client-seed.sqlite`.
3. **Frontend Invoice Editing & Revision History UI:**
   - Added `EditPurchaseInput`, `EditSaleInput`, `InvoiceRevisionRecord`, `editPurchaseInvoice`, `editSaleInvoice`, and `listInvoiceRevisions` across `shared/`, `httpErpService.ts`, and `mockErpService.ts`.
   - Built `frontend/src/features/trade/RevisionHistoryModal.tsx` and wired permission-gated `Edit Invoice` + `Revision History` buttons into `TradeDocumentModal.tsx`, `PurchaseHistoryPage.tsx`, and `SaleHistoryPage.tsx`.
   - Implemented full `?edit=<id>` Edit Mode in `StockPurchasePage.tsx` (excluding the edited doc's own `supplierRef` from duplicate checking) and `SaleEntryPage.tsx` (restoring the edited invoice's own base qty to available stock checks), showing Original Total, Already Paid/Received, Net Difference, mandatory `Edit Reason`, Save Changes, and Cancel.
   - Fixed `prepareInvoicePrintData` in `shared/src/calculations/trading.ts` to carry `chargesReason` into `InvoicePrintData`.
4. **Home Dashboard 11 Shortcuts, Supplier Dropdown, Ledger Refs & Test Fixtures:**
   - Added missing `'scale'` icon in `RouteIcon.tsx` for Balance Sheet shortcut (`bs`) and `Landmark` for Cash & Bank Accounts (`bankAccounts24`).
   - Refined `ContactLedgersReportPage.tsx` `sourceRefs` to show allocated invoice references for `RCV-*`/`PAY-*`, invoice/return refs for `INV-*`/`PUR-*`/`SR-*`/`PR-*`, and `-` for non-invoice vouchers (`OB-*`, `JV-*`).
   - Fixed `b11Batch11ChargesAndEditInvoice.test.ts` (`routeKind: 'cashReceipt'`, `confirmPassword`), `purchaseOpening.test.tsx`, and `b4AcceptanceGaps.test.ts` (`chargesReason` provided when `charges > 0`).

### 7.2 Verification Results (Latest Post-Edit Runs)
- **Workspace Typecheck (`shared`, `frontend`, `electron`):** **PASSED** (exit code `0`)
- **Backend Typecheck (`tsc --noEmit`):** **PASSED** (exit code `0`)
- **ESLint (`frontend`):** **PASSED** (`0` errors, `0` warnings)
- **Production Builds (`shared`, `frontend`, `backend`, `electron`):** **PASSED** (exit code `0`)
- **Frontend Vitest:** **PASSED** — `19/19` test files, `82/82` tests (including `batch11InvoiceEditingAndCharges.test.tsx` `3/3`)
- **Backend Jest (`--runInBand`):** **PASSED** — `37/37` test suites, `112/112` tests (including `b11Batch11ChargesAndEditInvoice.test.ts` `2/2`, `d1Database.test.ts`, `b4AcceptanceGaps.test.ts`)
- **Electron Vitest:** **PASSED** — `3/3` test files, `9/9` tests (`lifecycle.test.ts`, `recovery.test.ts`, `electron.test.ts`)
- **`client02.db` SQLite Verification:** `integrity_check: ok`, `foreign_key_check: []`
- **Localhost UAT Runtime:** `127.0.0.1:4001` (`/api/health` -> `{"status":"ok","db":"up","initialized":true}`) and `localhost:5174` active; version `1.0.4` unchanged; no EXE/installer generated.
- **Note / Pending Manual Visual Check:** Live Chromium screenshots of the localhost UI were not captured in this automated run and should be visually verified during Prompt 16 manual UAT.

---

## 8. Prompt 16 — Manual UAT Bug Fixes & Verification (2026-12-11)

Manual UAT (`G-UAT`, Owner user `test1`, fresh `client02.db`) surfaced defects `B-UAT-01` through `B-UAT-06`. All investigation and regression tests ran against isolated temporary SQLite databases; user `client02.db` records were inspected read-only and never reset or altered.

### 8.1 Defect Register, Root Causes & Minimal Fixes
| UAT ID | Severity | Root Cause | Minimal Fix & Files |
|---|---|---|---|
| **B-UAT-03** | **HIGH (Release-Blocking)** | Purchase edit reversal `InventoryMovement` rows in `backend/src/modules/revisions/invoiceRevision.service.ts` wrote negative `costPaisa: -oldLine.totalPaisa` (`-200000n`), breaking the convention that `costPaisa >= 0` is an unsigned magnitude while `qtyChange` carries sign. `shared/src/calculations/accounting.ts#computeProductStockAtDate` (used by `getStockReport` when `asOfDate` is passed) subtracts `m.costPaisa` on `qtyChange < 0`, causing negative reversal costs to add `+200,000` paisa per edit (`2000 - (-2000) + 2000 - (-2000) + 1000 = 9000` PKR / `10` = `900.00`/unit), while `FifoLayer` (`100000`) and GL `1200` (`100000`) remained accurate. Audited sales edit path and also found missing `bonusQty` propagation and `FifoLayer.seq` preservation on edits. | Write unsigned positive `oldLine.totalPaisa` on purchase edit reversal movements; preserve per-product `FifoLayer.seq` when `date` is unchanged; add duplicate `supplierRef` check on purchase edit; preserve `bonusQty` and rupee `discountAmount` conversion on sales edits; route credit vs paid sale edit links (`TradeDocumentModal.tsx`, `SaleHistoryPage.tsx`, `SaleEntryPage.tsx`); defensively use `Math.abs(m.costPaisa)` in `computeProductStockAtDate` and `getProductLedgerReport` (`backend/src/modules/reports/reports.service.ts`) so existing reversal rows in `client02.db` also value correctly at `100.00`/unit (`100000` paisa). |
| **B-UAT-02** | Low/Medium | `editInvoice` accepted unchanged payloads (e.g., `Rev #2` `"galat ban gaye thi"`), creating duplicate `FifoLayer` and `-10/+10` movements. Additionally, `StockPurchasePage.tsx` copied auto-generated `supplierPurchaseRef` into editable `supplierRef` when unmodified. | Reject true no-op edits with `validationError('trade.noChangesDetected')` (HTTP 400); skip stock movement, FIFO layer, and line churn when purchase stock/cost or sale product/`baseTotalQty`/date is unchanged; keep empty `supplierRef` unmodified in `StockPurchasePage.tsx` and preload `loadSupplierReferences(found.contactId, false)`; align `mockErpService.ts`; add `trade.*` localization keys in `frontend/src/locales/en.json` and `ur.json`. |
| **B-UAT-01** | Low | Backend creates `TradeDocument` at `currentRevision = 1` and logs edit snapshots starting at `revisionNumber = 2`, whereas `RevisionHistoryModal.tsx` only rendered `revisions[]`. | Preserved immutable backend `Rev #2+` sequence and updated `frontend/src/features/trade/RevisionHistoryModal.tsx` to always display a `Rev #1` (`trade.originalInvoice` / "Original Posted Invoice") baseline card consistently alongside edit revisions. |
| **B-UAT-04** | Low | `editInvoice` posted separate debit reversal and credit repost lines on account `2000` (AP) / `1100` (AR) inside the same `ADJ-*` journal entry, and `getContactLedgerReport` emitted one row per journal line, momentarily swinging running balance opposite-side (`+100000` Receivable) mid-edit before returning to `0.00 Balanced`. | Emit single net AR/AP/Inventory/Revenue/Charges/COGS adjustment lines when `doc.contactId === targetContactId` in `invoiceRevision.service.ts`, and collapse multi-line `adjustment` entries per `(entryId, accountCode)` in `getContactLedgerReport` (`backend/src/modules/reports/reports.service.ts`). |
| **B-UAT-05** | Low | `getContactLedgerReport` only populated `sourceRefs` from `SettlementRecord`, leaving `sourceRefs` undefined for `ADJ-*` (`TradeDocument`) and `RET-*` (`ReturnEvent`), so `ContactLedgersReportPage.tsx` rendered `"-"`. | Added `sourceRefs?: string` to `ContactLedgerReportRow` (`shared/src/types/domain.ts`), populated non-opening `TradeDocument` and `ReturnEvent.sourceDoc` numbers in `reports.service.ts` (and `mockErpService.ts`), and removed the type cast in `ContactLedgersReportPage.tsx`. |
| **B-UAT-06** | Info (Not a Bug) | Tester questioned contacts `C-001..C-003` and product `BT-101` appearing in lists. | Read-only inspection of `client02.db` confirmed `C-001` `"Supplier"` (`18:00:08Z`), `C-002` `"Customer"` (`18:00:27Z`), `C-003` `"Parties"` (`18:00:39Z`), and `BT-101` `"UAT Bottle"` (`18:01:41Z`) were created by `test1` after Owner Setup (`17:50:14Z`). `ensureSystemInitialized` seeds 0 contacts/products (`zero_mock_data_policy = enforced`). No code change needed. |

### 8.2 Additional Audits & Tests Added
- Audited Supplier `FormField` (`max-w-[260px]`) and `SearchCombobox` (`Math.max(triggerWidth, 240)` with `maxWidth: 'calc(100vw - 16px)'` in `frontend/src/components/ui/combobox.tsx`) — clean with edit-mode `loadSupplierReferences`.
- Added regression coverage in:
  - `backend/tests/b11Batch11ChargesAndEditInvoice.test.ts`: unedited `10 x 100`, `B-UAT-02` (no-op rejection + note-only skip), `B-UAT-03` (purchase edited once & twice, unsigned `costPaisa >= 0`, Stock Report == FifoLayer == Product Ledger == GL `1200`, plus sales edit rate-only skip & 2 qty edits across 2 layers), `B-UAT-04` (non-inverted Supplier Ledger), `B-UAT-05` (`ADJ-*` `sourceRefs`).
  - `frontend/src/tests/batch11InvoiceEditingAndCharges.test.tsx` & `frontend/src/tests/accounting.test.ts`: no-op rejection (`B-UAT-02`), charges update, `Rev #1` + `Rev #2` modal rendering (`B-UAT-01`), and `computeProductStockAtDate` defensive `Math.abs(costPaisa)` (`B-UAT-03`).

### 8.3 Prompt 16 Verification Results (Post-Edit)
- **Typechecks:** Workspace `npm.cmd run typecheck` (`shared`, `frontend`, `electron`) **PASSED** (`0`); Backend `tsc --noEmit` **PASSED** (`0`).
- **Linters:** Frontend ESLint **PASSED** (`0` errors, `0` warnings); Backend ESLint **PASSED** (`0` errors, `0` warnings).
- **Production Builds:** `npm.cmd run electron:build` (`shared`, `frontend` 1910 modules, `backend`, `electron`) **PASSED** (`0`).
- **Tests:**
  - Frontend Vitest: **PASSED** — `19/19` files, `83/83` tests.
  - Backend Jest (`--runInBand`, isolated temp DBs): **PASSED** — `37/37` suites, `113/113` tests.
  - Electron Vitest: **PASSED** — `3/3` files, `9/9` tests.
- **`client02.db` Read-Only Check (Untouched Data):** `PRAGMA integrity_check` = `ok`, `PRAGMA foreign_key_check` = `[]`, `7/7` migrations up to date; `getStockReport({ asOfDate: '2026-12-11' })` for `BT-101` returns `onHandQty: "10"`, `avgCostPaisa: 10000`, `totalValuePaisa: 100000` (BS diff `0`); `getContactLedgerReport` for `C-001` returns `ADJ-0001` with `sourceRefs: "PUR-0001"`, `debitPaisa: 100000`, `creditPaisa: 0`, closing `netPositionPaisa: 0`.
- **Runtime:** `127.0.0.1:4001` and `http://localhost:5174/` live; version `1.0.4` unchanged; no EXE built. Ready for manual retest (`G-UAT2`).
