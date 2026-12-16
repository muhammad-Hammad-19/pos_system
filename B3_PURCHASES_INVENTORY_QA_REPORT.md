# B3_PURCHASES_INVENTORY_QA_REPORT.md — Purchases, Inventory & FIFO Management

**Batch:** `B3` (Prompt 04 of 10)  
**Date:** `2026-12-03`  
**Stack:** Node.js + Express.js + TypeScript + Prisma ORM + SQLite + Zod + Decimal.js + `@isysware/shared`

---

## 1. Pre-B3 Backup & Schema Status
- **Pre-B3 Backup:** `Backups/pre_b3_backup_20261203/erp_pre_b3.db` created via `VACUUM INTO`.
- **Schema:** Existing D1 + B2 SQLite schema (`29` tables, `14` triggers, `3` migrations) supported all B3 workflows without requiring any schema modification.

---

## 2. Implemented B3 Modules & Endpoints

1. **FIFO Engine (`backend/src/modules/inventory/fifo.service.ts`):**
   - `consumeFifoLayers`: Deterministic `businessDate ASC, seq ASC` consumption using `@isysware/shared`'s `calculateFifoConsumption`, updating `FifoLayer` remaining qty/value and recording `FifoAllocation` rows.
   - `consumeSpecificFifoLayer`: Exact layer-targeted consumption for Purchase Returns with zero-residual exhaustion.
2. **Inventory & Stock Events (`backend/src/modules/inventory/`):**
   - `GET /api/inventory/summary`, `GET /api/inventory/movements`, `GET /api/inventory/layers`, `POST /api/inventory/events`.
   - `foc_in`: `STK-XXXX`, zero-value `FifoLayer` (`isFocZeroCost: true`), `InventoryMovement` (`costPaisa: 0`), no zero-value journal.
   - `expiry` / `breakage`: `STK-XXXX`, FIFO consumption, `Adjustment` journal (`Dr 6020 Stock Loss / Cr 1200 Inventory`).
3. **Purchases & Purchase Returns (`backend/src/modules/purchases/`):**
   - `GET /api/purchases`, `GET /api/purchases/:id`, `GET /api/purchases/supplier-refs/:contactId`, `POST /api/purchases`, `POST /api/purchases/returns`.
   - Enforces open business date, active supplier, per-supplier duplicate `supplierRef` rejection (`409`), `useAutoSupplierRef` (`<SUPPLIER_CODE>-0001`), active `isCashBank` account + sufficient funds check, `convertEntryToBaseQty`, `computeTradeBillTotals`, `Purchase` journal (`Dr 1200 / Cr 2000`), optional `Payment` journal (`Dr 2000 / Cr payAccount`) + `SettlementRecord`, and `Debit note` / `Refund` journals on returns.

---

## 3. Financial Reconciliation Evidence

- **Scenario B (Purchases & Returns, `tests/b3PurchasesAndReturns.test.ts`):**
  - Opening Cash `Rs. 200,000` + Bank `Rs. 100,000` -> Credit Purchase `10 @ 100 = 1,000` -> Partial Purchase `10 @ 150 = 1,500` (Cash `500`) -> Return `2 @ 150 = 300` -> Bank Purchase `5 @ 200 = 1,000` (Bank `1,000`).
  - **Result:** Stock `23 Piece`, Inventory Value `Rs. 3,200` (`320,000` paisa), Cash `Rs. 199,500`, Bank `Rs. 99,000`, Supplier Payables `Rs. 1,700`, Total Assets `30,170,000` paisa = Total Liabilities & Equity `30,170,000` paisa, TB Dr = Cr = `30,170,000` paisa, `Net Profit = 0`, `COGS = 0`, `Balance Sheet Difference = 0`.
- **Scenario C (FOC & Breakage, `tests/b3InventoryFocPrecision.test.ts`):**
  - FOC `5 Piece` (`0` value, `0` journals) + Purchase `5 @ 100` + Breakage `7 Piece` -> `Dr 6020 Rs. 200 / Cr 1200 Rs. 200`, `Net Profit = -200`, TB & BS balanced.
- **Scenario D (Fractional `1.125 Kg` & Layer Exhaustion, `tests/b3InventoryFocPrecision.test.ts`):**
  - Purchase `1.125 Kg @ 800 = 900`, partial return `0.125 Kg = 100`, exhaustion `1.000 Kg = 800` -> `0` qty & `0` residual value.
- **Targeted Final Acceptance (`tests/b3AcceptanceGaps.test.ts`):**
  - RBAC `403` enforcement for `purchase`, `purchaseReturns`, `stockEvents`, and operator actor attribution (`actorName: 'Purchase Clerk'`).
  - Idempotency `X-Request-Id` payload-conflict rejection (`409 Conflict`).
  - Purchase return `refundMode: 'account'` creating `Refund` journal & `SettlementRecord` (`30,000` paisa).
  - Forced transaction rollback leaving `TradeDocument`, `FifoLayer`, and `JournalEntry` counts unchanged.
  - **Backend Automated Suite:** **16 / 16** suites, **52 / 52** tests passed (`exit 0`); `typecheck`, `lint`, `build`, `prisma validate`, `prisma migrate status` (`Database schema is up to date!`) all passed (`exit 0`).
