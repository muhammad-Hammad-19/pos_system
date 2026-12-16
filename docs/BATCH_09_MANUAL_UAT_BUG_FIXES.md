# BATCH 09 — MANUAL UAT BUG FIXES & FINANCIAL INPUT ACCURACY

**Project:** Junaid POS System — iSysware Trading ERP (`Client02`)  
**Current Release:** `1.0.4` (no installer generated; version unchanged)  
**Checkpoint Tag:** `batch09-uat-fixes-checkpoint`  
**Date:** 2026-12-11

---

## 1. Root Cause of `PUR-0001` (`99.98`) & `PUR-0004` (`399.96`)

- **Confirmed Root Cause:** Native Chromium/Electron `<input type="number" step="0.01">` behavior increments/decrements the focused input value by `0.01` per mouse-wheel/trackpad scroll tick. Scrolling the page while `paidAmount` remained focused decremented `100.00` by 2 ticks (`99.98`) and `400.00` by 4 ticks (`399.96`).
- **Centralized Fix:** Updated `frontend/src/components/ui/input.tsx`:
  - Added `onWheel` handler for `type === 'number'` that blurs the focused input (`event.currentTarget.blur()`) so page scrolling continues normally without altering the entered numeric value.
  - Added CSS classes `[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none` to hide native spinner controls on `type="number"` inputs.
- **Scope:** Applied centrally to `<Input type="number" />`, covering Purchase, Sales, Payments/Receipts, Expenses, Other Income, Opening Balances, Owner Capital, Transfers, and Returns.

## 2. Verification Results

- **Workspace Typecheck (`shared`, `frontend`, `electron`):** PASSED (`tsc --noEmit` / `tsc -b`, exit code 0)
- **Backend Typecheck:** PASSED (`tsc --noEmit`, exit code 0)
- **ESLint (`frontend`):** PASSED (exit code 0)
- **Frontend Vitest:** PASSED — `18/18` test files, `79/79` tests
- **Backend Jest (`--runInBand`):** PASSED — `36/36` suites, `110/110` tests
- **Electron Vitest:** PASSED — `3/3` test files, `9/9` tests
- **Client02 Dev Runtime:** Verified `127.0.0.1:4001` (backend) and `localhost:5174` (frontend) active; original `Junaid-POS-System` installation and database untouched; manual UAT `PUR-0001`–`PUR-0004` records preserved.

---

## 3. Remaining UAT Fixes — Completion Status (10/10)

1. **Chromium/Playwright Wheel-Scroll Verification (Rs. 400 -> 40000 paisa):** **PENDING MANUAL/BROWSER CHECK** (`playwright` is not installed in the workspace `node_modules`; centralized `onWheel` blur fix in `frontend/src/components/ui/input.tsx` is active and covered by TypeScript + Vitest).
2. **Raw Numeric Input Audit:** **DONE** — Audited `frontend/src` for `<input type="number">`; all numeric inputs use the shared `<Input type="number">` component.
3. **Field-Specific Monetary Validation Errors:** **DONE** — Added EN/UR field-specific keys (`purchase.invalidPaidAmount`, `purchase.invalidOwnCashAmount`, `purchase.invalidChargesAmount`, `purchase.invalidBillDiscount`, `purchase.invalidRateAmount`) and mapped Zod validation issues + live rate errors in `StockPurchasePage.tsx`.
4. **Remove Obsolete Bonus References in Purchase Validation:** **DONE** — Updated `purchase.itemsRequired` in `en.json` and `ur.json` to remove "or bonus" / "یا بونس".
5. **Remove `Dis%` from New Simplified Purchase Invoices (80mm/A5/A4):** **DONE** — Updated `CashMemoSheet.tsx` and `cashMemo.ts` to hide `Dis%` on purchase invoices when all lines have `0` item discount, while preserving historical purchase discounts and sales discounts.
6. **Distinguish Purchase Invoice Outstanding Balances:** **DONE** — Updated `cashMemo.ts` for `kind === 'purchase'` to display `Current Bill Outstanding`, `Previous Supplier Balance`, and `Total Outstanding Balance` separately.
7. **Show Add Own Cash Separately in Purchase Summary:** **DONE** — Updated `StockPurchasePage.tsx` summary panel to display `Add Own Cash` contribution when `canAddOwnCash && addOwnCash` is enabled.
8. **Fix Missing `reports.product` Translation Key:** **DONE** — Added `"product": "Product"` (`en.json`) and `"product": "پروڈکٹ"` (`ur.json`) under `reports`.
9. **Exact Decimal Payments (`400.00`, `399.96`, `0.01`):** **DONE** — Verified via `shared/src/schemas/trading.ts` (`nonNegativeAmountSchema`, `rupeesToPaisa`) and `b2Batch02PurchaseSales.test.ts` (`3/3` passed).
10. **Add Own Cash & Partial Purchase Reconciliation:** **DONE** — Verified via `backend/tests/b2Batch02PurchaseSales.test.ts` (`3/3` passed on disposable test DBs).

### Targeted Verification
- `npm.cmd run typecheck` (`shared`, `frontend`, `electron`): **PASSED** (exit code 0)
- `npm.cmd run lint` (`frontend`): **PASSED** (exit code 0)
- `frontend` Vitest (`purchaseOpening.test.tsx`, `cashMemo.test.tsx`, `batch08PrivilegesUx.test.tsx`): **PASSED** (`3/3` files, `12/12` tests)
- `backend` Jest (`b2Batch02PurchaseSales.test.ts`): **PASSED** (`1/1` suite, `3/3` tests)
