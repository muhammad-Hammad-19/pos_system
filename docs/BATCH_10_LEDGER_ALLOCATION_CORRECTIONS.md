# BATCH 10 — LEDGER ALLOCATION, PAYMENT VALIDATION & INVOICE REFERENCE CORRECTIONS

**Project:** Junaid POS System — iSysware Trading ERP (`Client02`)  
**Current Release:** `1.0.4` (no installer generated; version unchanged)  
**Checkpoint Tag:** `batch10-ledger-allocation-checkpoint`  
**Date:** 2026-12-11

---

## 1. Root Causes & Fixes

### 1.1 Oldest-First Invoice Allocation (`LedgerPaymentModal.tsx` & `payments.service.ts`)
- **Root Cause:** `LedgerPaymentModal.tsx` passed `openDocs` (returned in newest-first order by `listTradeDocuments`) directly to `allocatePaymentOldestFirst(targetDocs, amountPaisa)` without sorting oldest-first. Backend `payments.service.ts` also sorted only by `[{ businessDate: 'asc' }, { ref: 'asc' }]` without `createdAt` and `id` tie-breakers.
- **Fix:**
  - `frontend/src/features/reports/LedgerPaymentModal.tsx`: Added `sortedOpenDocs` sorting `openDocs` by `date` asc, `ref` asc, `docId` asc before `allocatePaymentOldestFirst`.
  - `backend/src/modules/payments/payments.service.ts`: Updated `orderBy` to `[{ businessDate: 'asc' }, { createdAt: 'asc' }, { ref: 'asc' }, { id: 'asc' }]`.
- **Result:** For `PUR-0001` (400.02), `PUR-0004` (600.04), `PUR-0005` (1,200.00), `PUR-0007` (500.00), a Rs. 500.00 Oldest First payment allocates Rs. 400.02 to `PUR-0001` and Rs. 99.98 to `PUR-0004`, leaving `PUR-0005` and `PUR-0007` untouched. Individual Bill mode remains preserved.

### 1.2 Receive Money Insufficient Funds Validation (`payments.service.ts`)
- **Root Cause:** `backend/src/modules/payments/payments.service.ts` checked `if (startCashBalancePaisa + totalCashDeltaPaisa < 0)` unconditionally, rejecting incoming receipts (`totalCashDeltaPaisa > 0`) whenever the destination cash account had a negative balance that the receipt did not fully clear (e.g., `-899.94 + 200.00 = -699.94 < 0`).
- **Fix:** Updated the guard to `if (totalCashDeltaPaisa < 0 && startCashBalancePaisa + totalCashDeltaPaisa < 0)`, so incoming receipts are never blocked by a negative cash balance while outgoing-payment safeguards remain intact.

### 1.3 Ledger Invoice / Bill No. References (`ContactLedgersReportPage.tsx`)
- **Root Cause:** `frontend/src/features/reports/ContactLedgersReportPage.tsx` assigned `sourceRefs: r.accountCode` (`1100` for Customer Ledger, `2000` for Supplier Ledger) instead of `r.ref`.
- **Fix:** Updated `sourceRefs: r.ref || '-'`, so Customer, Supplier, and Party Ledgers (including Print, PDF, Excel, and CSV outputs) display actual source invoice/voucher references (`INV-0006`, `PUR-0007`, etc.).

---

## 2. Verification Results

- **Workspace Typecheck (`shared`, `frontend`, `electron`):** PASSED (exit code 0)
- **ESLint (`frontend`):** PASSED (0 errors, 1 hook dependency warning in `LedgerPaymentModal.tsx`)
- **Backend Jest (`--runInBand`):** `b2Batch02PurchaseSales.test.ts` + `b3Batch03LedgerPayments.test.ts` — PASSED (`2/2` suites, `5/5` tests)
- **Frontend Vitest:** `salesPayments.test.tsx` + `batch08PrivilegesUx.test.tsx` — PASSED (`2/2` files, `6/6` tests)
- **Data Protection:** Existing `Client02` manual UAT database (`PUR-0001`–`PUR-0007`), original `Junaid-POS-System` installation/DB, and version `1.0.4` preserved. `localhost:5174` and `127.0.0.1:4001` remain active for manual UAT.
