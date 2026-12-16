# BATCH 02 — PURCHASE & SALES MODIFICATIONS

## 1. Executive Summary
Batch 02 implemented the V3 purchase-entry simplifications (`StockPurchasePage.tsx`), optional **Add Own Cash: Yes / No** (`Dr Cash / Cr Owner Capital`), physical cash negative-balance support on purchase payments (while preserving Bank/Online insufficient-funds enforcement), and verified all mandatory purchase, negative-cash deficit clearance, and FIFO sales/COGS scenarios.

## 2. Final Purchase & Sales Workflows
- **Purchase Entry (`frontend/src/features/purchase/StockPurchasePage.tsx`)**:
  - Removed item-wise Discount %, Discount Amount, Bonus Quantity, Borrowed Money / Lender UI, and mandatory cash balance display from the payment account selector.
  - Retained product search, unit conversions, quantity, rate, line amount, overall bill discount, freight/charges, supplier selection, payment account, paid amount, and invoice actions.
  - Added **Add Own Cash: Yes / No** (default `No`); when `Yes`, captures `ownCashAmount` (> 0) and optional `ownCashNarration`.
  - Forces `bonusQty: '0'`, `discountPct: '0'`, `discountAmount: '0'` on submitted lines.
- **Sales Entry (`frontend/src/features/sale/SaleEntryPage.tsx`)**:
  - Preserved existing retail/wholesale cash & credit sale workflow, customer selection, sales discounts, FIFO stock deduction, and invoice actions.

## 3. Owner Capital & Negative Cash Policy (`backend/src/modules/purchases/purchases.service.ts`)
- **Owner Capital**: Inside the atomic `prisma.$transaction`, when `addOwnCash` is true and `ownCashPaisa > 0`, posts `Dr Cash (1000) / Cr Owner Capital (3000)` with `sourceType: 'TradeDocument'`, `sourceId: doc.id`, logged-in `actorUserId`/`actorName`, and `ref: "${ref}-CAP"`.
- **Negative Cash**: Physical cash (`1000`) is allowed to go negative on purchase payments without blocking or generating automatic loans/income/expense. Bank/online accounts (`!== '1000'`) retain strict insufficient-funds validation (`400`).
- **Idempotency**: Duplicate submissions with the same `x-request-id` replay safely via `executeIdempotentCommand`.

## 4. Database & Schema Changes
- **None**: Zero Prisma schema changes or migrations.

## 5. Files Modified / Added
- `shared/src/schemas/trading.ts`
- `backend/src/modules/purchases/purchases.service.ts`
- `frontend/src/features/purchase/StockPurchasePage.tsx`
- `frontend/src/locales/en.json`
- `frontend/src/locales/ur.json`
- `backend/tests/b3PurchasesAndReturns.test.ts` (updated insufficient-funds test from `1000` to `1010` per V3)
- `backend/tests/b2Batch02PurchaseSales.test.ts` (new regression suite)

## 6. Verification Results
- `npm.cmd run electron:test`: **PASS (3/3 files, 9/9 tests)**
- `npm.cmd run typecheck` (`shared`, `frontend`, `electron`): **PASS (Exit 0)**
- `npm.cmd run build` (`shared` + `frontend`) & `npm.cmd --prefix backend run build`: **PASS (Exit 0)**
- `npm.cmd --prefix backend run test -- --runInBand tests/b2Batch02PurchaseSales.test.ts tests/b3PurchasesAndReturns.test.ts tests/b4SalesAndReturns.test.ts tests/b7DayEndBackupRestore.test.ts`: **PASS (4/4 suites, 12/12 tests)**
- SQLite `PRAGMA integrity_check` = `ok`, `PRAGMA foreign_key_check` = `0` errors.
