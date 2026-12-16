# BATCH 05 — REPORTING & FINANCIAL RECONCILIATION

## 1. Executive Summary
Batch 05 completed the financial audit and reconciliation across all retained reports, added `GET /api/reports/product-profitability` (`getProductProfitabilityReport`) for Product & Category FIFO Gross Margin without arbitrary operating expense allocation, and verified the Mandatory Integrated Financial Scenario (8 transactions -> zero-difference P&L, Inventory, Ledgers, Balance Sheet, and Internal Trial Balance) plus Cross-Date Return & Historical As-of-Date Receivables.

## 2. Implemented Reporting Enhancements
- `backend/src/modules/reports/reports.service.ts` (`getProductProfitabilityReport`): Aggregates posted sales (`TradeDocument` `kind: 'sale'`) and sales returns (`ReturnEvent` via `sourceDoc`) filtered by `fromDate`, `toDate`, `category`, and `productId`, computing `soldQty`, `returnedQty`, `netSoldQty`, `grossSalesPaisa`, `returnsPaisa`, `netSalesPaisa`, `fifoCogsPaisa`, `grossProfitPaisa`, and `grossMarginPct`.
- `backend/src/modules/reports/reports.routes.ts`: Mounted `GET /api/reports/product-profitability` (`requireRoutePermission('profit')`).

## 3. Mandatory Integrated Financial Scenario (Expected vs. Actual — Zero Difference)
| Metric | Expected (PKR) | Actual (Paisa) | Actual (PKR) | Diff |
|---|---|---|---|---|
| Net Sales | 2,400.00 | 240,000 | 2,400.00 | 0 |
| FIFO COGS | 1,240.00 | 124,000 | 1,240.00 | 0 |
| Gross Profit | 1,160.00 | 116,000 | 1,160.00 | 0 |
| Operating Expenses | 200.00 | 20,000 | 200.00 | 0 |
| Other Operating Income | 100.00 | 10,000 | 100.00 | 0 |
| Net Profit | 1,060.00 | 106,000 | 1,060.00 | 0 |
| Remaining Stock | 8 units / 960.00 | 96,000 | 8 units / 960.00 | 0 |
| Customer Receivable | 1,400.00 | 140,000 | 1,400.00 | 0 |
| Supplier Payable | 700.00 | 70,000 | 700.00 | 0 |
| Closing Cash (1000) | 9,400.00 | 940,000 | 9,400.00 | 0 |
| Total Assets | 11,760.00 | 1,176,000 | 11,760.00 | 0 |
| Total Liabilities + Equity | 11,760.00 | 1,176,000 | 11,760.00 | 0 |

## 4. Cross-Date Return & Historical As-of-Date Verification
- Dec 1 Sale `4 @ 150` (FIFO `100`): Dec 1 P&L = Net Sales `600`, COGS `400`, GP `200`.
- Dec 2 Return `2` saleable: Dec 2 P&L = Net Sales `-300`, COGS `-200`, GP `-100`.
- Combined Dec 1–2 P&L = Net Sales `300`, COGS `200`, GP `100`.
- Historical `asOfDate = '2026-12-01'` Customer Receivable = `600` (excludes Dec 2 return).

## 5. Verification Results
- `npm.cmd run typecheck` (`shared`, `frontend`, `electron`): **PASS (Exit 0)**
- `npm.cmd run lint` (`eslint .`): **PASS (Exit 0)**
- `npm.cmd run build` (`shared` + `frontend`) & `npm.cmd --prefix backend run build`: **PASS (Exit 0)**
- `npm.cmd run test` (frontend Vitest): **PASS (17/17 files, 76/76 tests)**
- Backend Jest (`35/35` suites, `107/107` tests): **25/25** in first group + **10/10** in second group (`task-677` after `e1DesktopSecurity.test.ts` WAL lock).
- SQLite `PRAGMA integrity_check` = `ok`, `PRAGMA foreign_key_check` = `0` errors.
