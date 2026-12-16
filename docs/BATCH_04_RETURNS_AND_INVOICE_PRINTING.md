# BATCH 04 — RETURNS & INVOICE PRINTING

## 1. Executive Summary
Batch 04 enhanced Sales Return and Purchase Return invoice/bill search (`SaleReturnPage.tsx` and `StockReturnPage.tsx` now filter by invoice/supplier ref, product name, product SKU/barcode, date range, and customer/supplier), verified original invoice preservation and linked return history, verified 80mm / A5 / A4 Return Invoice rendering and HTML generation for both Sales Return and Purchase Return (`TradeDocumentModal.tsx` + `cashMemo.test.tsx`), and verified all FIFO restoration, refund/credit, and accounting reconciliation scenarios (`b4Batch04ReturnsAndFifo.test.ts`).

## 2. Sales & Purchase Return Workflows
- **Return Search (`SaleReturnPage.tsx`, `StockReturnPage.tsx`)**:
  - Browse modals now filter by invoice ref (`d.ref`), supplier ref / customer print name, product name (EN/UR), product SKU/barcode, date range (`browseFromDate` / `browseToDate`), and customer/supplier (`browseContactId`).
- **Original Invoice Preservation**:
  - Original posted invoices retain their original `totalPaisa` and line snapshots; returns are stored in `ReturnEvent` + `ReturnLine` linked via `sourceDocId`.
- **Return Invoice Printing (`TradeDocumentModal.tsx`, `prepareInvoicePrintData`, `CashMemoSheet`, `buildCashMemoHtml`)**:
  - Supports **80mm Thermal**, **A5**, and **A4** formats, Print (`printReportHtml`), and Electron PDF export (`desktop.exportHtmlToPdf`) for both `sale_return` and `purchase_return`.

## 3. Database & Migrations
- **None**: Zero Prisma schema changes or migrations.

## 4. Files Modified / Added
- `frontend/src/features/sale/SaleReturnPage.tsx`
- `frontend/src/features/purchase/StockReturnPage.tsx`
- `frontend/src/tests/cashMemo.test.tsx`
- `backend/tests/b4Batch04ReturnsAndFifo.test.ts` (new regression suite)

## 5. Verification Results
- `npm.cmd run electron:test`: **PASS (3/3 files, 9/9 tests)**
- `npm.cmd run typecheck` (`shared`, `frontend`, `electron`): **PASS (Exit 0)**
- `npm.cmd run lint` (`eslint .`): **PASS (Exit 0)**
- `npm.cmd run build` (`shared` + `frontend`) & `npm.cmd --prefix backend run build`: **PASS (Exit 0)**
- `npm.cmd run test` (frontend Vitest): **PASS (17/17 files, 76/76 tests)**
- `npm.cmd --prefix backend run test -- --runInBand tests/b4Batch04ReturnsAndFifo.test.ts tests/b2Batch02PurchaseSales.test.ts tests/b3Batch03LedgerPayments.test.ts tests/b3PurchasesAndReturns.test.ts tests/b4SalesAndReturns.test.ts tests/b5AdvancesSalaryCapital.test.ts tests/b7DayEndBackupRestore.test.ts`: **PASS (7/7 suites, 19/19 tests)**
- SQLite `PRAGMA integrity_check` = `ok`, `PRAGMA foreign_key_check` = `0` errors.
