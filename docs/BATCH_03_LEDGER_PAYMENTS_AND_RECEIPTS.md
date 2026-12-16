# BATCH 03 — LEDGER PAYMENTS & RECEIPTS

## 1. Executive Summary
Batch 03 implemented direct **Receive Money** and **Pay Money** actions inside Customer Ledger, Supplier Ledger, and Party Ledger detail screens (`ContactLedgersReportPage.tsx` + `LedgerPaymentModal.tsx`), added **Individual Invoice Payment** (`targetDocId`) alongside **Automatic Oldest-First Allocation** in the canonical payment engine (`postPaymentBatch`), and verified all financial, advance, refund, Party separation, RBAC, and SQLite integrity requirements.

## 2. Ledger UI & Payment Architecture
- **Direct Ledger Actions (`frontend/src/features/reports/ContactLedgersReportPage.tsx` & `LedgerPaymentModal.tsx`)**:
  - When a customer, supplier, or party is selected in the ledger detail view, **Receive Money** and **Pay Money** buttons open `LedgerPaymentModal`.
  - Supports **Oldest-First** and **Individual Bill** allocation modes with live allocation preview (`allocatePaymentOldestFirst`), explicit advances (`clientAdvance`, `supplierAdvance`), refunds (`clientRefund`, `supplierRefund`), date, payment account, amount, and narration.
  - Calls the canonical `erpService.postPaymentBatch(...)` with `createRequestId()` idempotency.
- **Canonical Backend Engine (`shared/src/schemas/trading.ts`, `backend/src/modules/payments/payments.service.ts`, `payments.routes.ts`)**:
  - Added optional `targetDocId` to `paymentBatchRowSchema` and filtered `openDocs` in both validation and posting passes of `postPaymentBatch`.
  - Enabled `clientLedger`, `supplierLedger`, and `partyLedger` permissions on `GET /api/payments/open-items`, while preserving strict `isRouteAllowed(actor, routeKind)` on `POST /api/payments/batch`.

## 3. Database & Migrations
- **None**: Zero Prisma schema changes or migrations.

## 4. Files Modified / Created
- `shared/src/schemas/trading.ts`
- `backend/src/modules/payments/payments.service.ts`
- `backend/src/modules/payments/payments.routes.ts`
- `frontend/src/features/reports/LedgerPaymentModal.tsx` (new)
- `frontend/src/features/reports/ContactLedgersReportPage.tsx`
- `frontend/src/locales/en.json`
- `frontend/src/locales/ur.json`
- `frontend/src/tests/foundation.test.tsx` & `frontend/src/tests/httpErpService.test.ts` (aligned expected Client02 sidebar/shortcut counts and port 4001)
- `backend/tests/b3Batch03LedgerPayments.test.ts` (new regression suite)

## 5. Verification Results
- `npm.cmd run typecheck` (`shared`, `frontend`, `electron`): **PASS (Exit 0)**
- `npm.cmd run lint` (`eslint .`): **PASS (Exit 0)**
- `npm.cmd run build` (`shared` + `frontend`) & `npm.cmd --prefix backend run build`: **PASS (Exit 0)**
- `npm.cmd run test` (frontend Vitest): **PASS (17/17 files, 75/75 tests)**
- `npm.cmd --prefix backend run test -- --runInBand tests/b3Batch03LedgerPayments.test.ts tests/b2Batch02PurchaseSales.test.ts tests/b5AdvancesSalaryCapital.test.ts tests/b7DayEndBackupRestore.test.ts`: **PASS (4/4 suites, 13/13 tests)**
- SQLite `PRAGMA integrity_check` = `ok`, `PRAGMA foreign_key_check` = `0` errors.
