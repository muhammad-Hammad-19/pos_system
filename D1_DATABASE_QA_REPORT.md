# D1 Database Architecture, Migration & Integrity QA Report

**Project:** Junaid POS System — iSysware Trading ERP (Crockery Store)  
**Batch:** Prompt 02 of 10 — **D1: Complete SQLite Database Architecture, Schema, Migrations & Data Integrity**  
**Date:** 2026-12-03  
**Status:** **D1 COMPLETED AND VERIFIED**

---

## 1. Pre-D1 Backup & Migration Evidence

- **Pre-D1 Consistent SQLite Backup:** `E:\Projects\Crockery Store\Backups\pre_d1_backup_20261203\erp_pre_d1.db` (created via `VACUUM INTO`; `PRAGMA integrity_check = ok`; all 9 B1 tables preserved, plus `prisma/schema.prisma` and `prisma/migrations` archived).
- **D1 Versioned Migration:** `20261203080054_d1_erp_schema` (`backend/prisma/migrations/20261203080054_d1_erp_schema/migration.sql`).
  - Preserved `20261202141351_b1_foundation` untouched.
  - Recreated `User_single_protected_owner_idx` after Prisma's `User` table reconstruction for `linkedEmployeeId` FK.
  - Preserved `AuditLog_prevent_update` and `AuditLog_prevent_delete`.
  - Added 2 per-supplier partial unique indexes (`TradeDocument_supplier_ext_ref_uq`, `TradeDocument_supplier_sys_ref_uq`) and 11 domain integrity triggers (`JournalEntry_*`, `JournalLine_*`, `Product_*`, `FifoLayer_*`, `SettlementRecord_*`).

---

## 2. Development SQLite Database Verification (`erp.db`)

- **Path:** `E:\Projects\Crockery Store\backend\prisma\erp.db`
- **Tables:** `29` (`28` application tables + `_prisma_migrations`)
- **Indexes:** `102`
- **Triggers:** `13`
- **Views:** `0`
- **Integrity Check (`PRAGMA integrity_check`):** `ok`
- **Foreign-Key Check (`PRAGMA foreign_key_check`):** `[]` (zero violations)
- **Initialized System Rows:**
  - `WorkspaceConfig`: `1` (neutral `iSysware Trading ERP`, `isOwnerInitialized = false`)
  - `SystemMetadata`: `3`
  - `ChartAccount`: `31` (exact tax-free `DEFAULT_COA` at `0` balance)
  - `UnitSetting`: `1` (`mode = 'all'`, all 36 `ALL_UNITS`)
  - `SequenceCounter`: `9` (`product_sku = 100` -> first SKU `BT-101`, all others `0`)
  - **All Business & User Tables:** `0` rows (`User`, `UserPermission`, `AuthSession`, `AuditLog`, `IdempotencyRecord`, `Contact`, `Employee`, `Product`, `TradeDocument`, `TradeDocumentLine`, `ReturnEvent`, `ReturnLine`, `FifoLayer`, `FifoAllocation`, `InventoryMovement`, `JournalEntry`, `JournalLine`, `SettlementRecord`, `StaffSalaryAccrual`, `ExpenseRecord`, `DayClosing`, `DayClosingAccount`, `BackupHistory`).

---

## 3. Executed Commands & Observed Results

| Scope | Command | Result | Exit Code |
|---|---|---|---|
| **Prisma** | `npx.cmd prisma validate` | Schema valid | `0` |
| **Prisma** | `npx.cmd prisma generate` | Generated Prisma Client `v6.19.3` | `0` |
| **Prisma** | `npx.cmd prisma migrate deploy` (isolated upgrade, isolated fresh, and `erp.db`) | `2` migrations applied cleanly; idempotent on re-run | `0` |
| **Prisma** | `npx.cmd prisma migrate status` | `Database schema is up to date!` | `0` |
| **Backend** | `npm.cmd run typecheck` | `0` errors | `0` |
| **Backend** | `npm.cmd run lint` | `0` errors, `0` warnings | `0` |
| **Backend** | `npm.cmd run build` | Compiled cleanly to `dist/` | `0` |
| **Backend** | `npm.cmd test` (`jest`) | **11 / 11 suites passed, 37 / 37 tests passed** (`20.538s`) | `0` |
| **Backend Smoke** | `node dist/backend/src/server.js` | `/api/health` -> `200` (`db: 'up', initialized: false`) | `0` |
| **Shared & Frontend** | `npm.cmd run typecheck` | `0` errors | `0` |
| **Shared & Frontend** | `npm.cmd run lint` | `0` errors | `0` |
| **Shared & Frontend** | `npm.cmd run build` | `1911` modules built cleanly | `0` |
| **Shared & Frontend** | `npm.cmd test` (`vitest run`) | **15 / 15 files passed, 59 / 59 tests passed** (`113.55s`) | `0` |
