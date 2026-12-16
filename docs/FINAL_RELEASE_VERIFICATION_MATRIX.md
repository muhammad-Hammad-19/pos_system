# FINAL RELEASE VERIFICATION MATRIX — CLIENT02

| Requirement | Implementation | Verification Evidence | Status |
|---|---|---|---|
| Client02 Isolation (`appId`, `userData`, DB, Backups) | `electron/electron-builder.config.cjs`, `electron/src/main.ts`, `backup.service.ts` | Side-by-side EXE launch (`PID 13536` & `PID 1920`), `b7DayEndBackupRestore.test.ts` | **PASS** |
| Simplified Navigation & Hidden Technical Accounting UI | `shared/src/constants/routes.ts`, `frontend/src/app/App.tsx` | `foundation.test.tsx` (55 sidebar items, 9 shortcuts) | **PASS** |
| Internal Accounting Engine Preserved | `transactionManager.ts`, `accounts.service.ts` | `b5Batch05ReportingReconciliation.test.ts` (TB & BS balanced) | **PASS** |
| Purchase Simplification + Add Own Cash + Negative Cash | `StockPurchasePage.tsx`, `purchases.service.ts`, `trading.ts` | `b2Batch02PurchaseSales.test.ts`, `b3PurchasesAndReturns.test.ts` | **PASS** |
| Customer / Supplier / Party Ledger Direct Receive & Pay | `ContactLedgersReportPage.tsx`, `LedgerPaymentModal.tsx`, `payments.service.ts` | `b3Batch03LedgerPayments.test.ts` (Oldest-First + Individual + Party Setoff) | **PASS** |
| Sales & Purchase Returns + Search + Return Invoice | `SaleReturnPage.tsx`, `StockReturnPage.tsx`, `TradeDocumentModal.tsx` | `b4Batch04ReturnsAndFifo.test.ts`, `cashMemo.test.tsx` | **PASS** |
| Profit & Loss + Product/Category Profitability (FIFO) | `reports.service.ts`, `TradingReportsPage.tsx` | `b5Batch05ReportingReconciliation.test.ts` (0 diff) | **PASS** |
| Backup & Restore Cross-Client Protection | `backup.service.ts` (`SystemMetadata.clientId`) | `b7DayEndBackupRestore.test.ts`, `electron:test` | **PASS** |
| Physical Printer Hardware & Clean-VM Installer Smoke | `electron-builder` NSIS x64 (`v1.0.4`) | Packaged `win-unpacked` v1.0.4 runtime & upgrade DB test passed; physical printer & clean Windows NSIS GUI install pending target PC | **MANUAL** |
| Assignable Permission Catalog & Stale Route Blocking | `shared/src/constants/routes.ts`, `permissions.service.ts`, `auth.ts` | `b8Batch08AuthorizationAndUx.test.ts`, `batch08PrivilegesUx.test.tsx`, `verify_packaged_v104.mjs` | **PASS** |
| Separate Add Own Cash Authorization (`purchaseAddOwnCash`) | `StockPurchasePage.tsx`, `purchases.service.ts`, `PrivilegesPage.tsx` | `b8Batch08AuthorizationAndUx.test.ts`, `verify_batch08_desktop.mjs` (`08`, `12` PNGs) | **PASS** |
| Ledger Payment Button Gating & Role-Scoped Balances | `ContactLedgersReportPage.tsx`, `LedgerPaymentModal.tsx`, `reports.routes.ts` | `batch08PrivilegesUx.test.tsx`, `verify_batch08_desktop.mjs` (`10`, `11` PNGs) | **PASS** |
| Immediate Multi-Row Insufficient Stock Validation (EN/UR) | `SaleEntryPage.tsx`, `sales.service.ts`, `en.json`, `ur.json` | `b8Batch08AuthorizationAndUx.test.ts`, `verify_batch08_desktop.mjs` (`09`, `09b` PNGs) | **PASS** |
| Summary (Default) & Detailed Balance Sheet + Exports | `FinancialStatementsPage.tsx` | `batch08PrivilegesUx.test.tsx`, `verify_batch08_desktop.mjs` (`05`, `06` PNGs + PDF) | **PASS** |
