# REPORTING VERIFICATION MATRIX — CLIENT02

| Report | Route / API Endpoint | Canonical Source | Date Basis | Status |
|---|---|---|---|---|
| Profit & Loss | `/reports/profit` · `GET /api/reports/profit-loss` | `computeProfitAndLoss` (Journals) | `JournalEntry.businessDate` | **PASS** (API + UI + Export) |
| Product & Category Profitability | `GET /api/reports/product-profitability` | `TradeDocumentLine` + `ReturnLine` | `businessDate` / `returnDate` | **PASS** (API tested) |
| Balance Sheet (Summary Default & Detailed View) | `/accounts/balance-sheet` · `GET /api/reports/balance-sheet` | `computeBalanceSheet` (Journals) | `JournalEntry.businessDate` / As-of Date | **PASS** (API + Electron UI + PDF/XLSX/CSV Export) |
| Internal Trial Balance | `GET /api/reports/trial-balance` (UI hidden) | `computeTrialBalance` (Journals) | `JournalEntry.businessDate` | **PASS** (API tested) |
| Cash & Bank Accounts | `/accounts/cash-bank-accounts` · `GET /api/accounts` | `getPostedAccountBalancesMap` | Cumulative posted | **PASS** (API + UI) |
| Customer / Supplier / Party Ledger | `/reports/{customer,supplier,party}-ledger` · `GET /api/reports/contact-ledger` | `getContactLedgerReport` | `JournalEntry.businessDate` | **PASS** (API + UI + Export) |
| Contact Balances Summary | `/reports/{customer,supplier,party}-balances` · `GET /api/reports/contact-balances` | `computeContactPositionAtDate` | `asOfDate` | **PASS** (API + UI) |
| Stock Valuation & Report | `/reports/stock` · `GET /api/reports/stock` | `FifoLayer` / `InventoryMovement` | `asOfDate` | **PASS** (API + UI) |
| Sales Summary | `/reports/sales` · `GET /api/reports/sales-summary` | `TradeDocument` (`sale`) | `businessDate` | **PASS** (API + UI) |
| Purchase Summary | `/reports/purchases` · `GET /api/reports/purchase-summary` | `TradeDocument` (`purchase`) | `businessDate` | **PASS** (API + UI) |
| Recovery Report | `/reports/cash-recovery` · `GET /api/reports/recovery` | `SettlementRecord` | `businessDate` | **PASS** (API + UI) |
| Expenses Detail | `/reports/expenses` · `GET /api/reports/expenses-detail` | `ExpenseRecord` | `businessDate` | **PASS** (API + UI) |
| Physical Printer / Electron PDF Visual | `TradeDocumentModal` / `ReportExportBar` | `buildCashMemoHtml` / `exportHtmlToPdf` | N/A | **PARTIAL** (HTML tested; physical printer hardware not attached) |
