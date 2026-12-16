# Mock Data Cleanup Report — B0.2

**Project:** Junaid POS System — iSysware Trading ERP (Crockery Store)  
**Phase:** B0.2 — Pre-Backend Permanent Mock Business Data Removal & Clean Frontend Initialization  
**Date:** 2026-12-02  
**Baseline Git Checkpoint:** `70bb457` on `origin/main` (`https://github.com/isysware/Junaid-POS-System.git` — left untouched during this task)

---

## 1. Identified Mock Data Sources

Inspection across runtime code, localization files, utilities, and test suites identified the following mock data and sample fixture sources:

1. `frontend/src/mocks/demoDb.ts` — Previously seeded `Sample Bartan House` / `نمونہ برتن ہاؤس`, contacts `C-001`–`C-003`, employee `EMP-001`, products `BT-101`–`BT-108`, opening entry `OPEN-001`, purchase invoice `PUR-0001` (`KMT-8821`), 6 FIFO layers, associated journals, and sample user `usr_cashier_demo` (`cashier / demo123`) inside `createInitialDemoWorkspace()`. Also initialized IndexedDB database `isysware_erp_demo_v1`.
2. `frontend/src/mocks/mockErpService.ts` — Preserved temporary IndexedDB/domain service implementing `IErpService`, including `resetDemoWorkspace()`. Confirmed `resetDemoWorkspace` calls `createInitialDemoWorkspace()` to rebuild clean empty state.
3. `frontend/src/mocks/demoBackupArchive.ts` — Confirmed clean: handles export/import envelope (`isysware-demo-backup-v1`) and SHA-256 integrity checks without embedded sample records.
4. `frontend/src/features/auth/LoginPage.tsx` — Previously displayed a sample `cashier / demo123` quick-fill button (`fillDemoUser('cashier')`) and unguarded dev credential hint.
5. `frontend/src/locales/en.json` & `frontend/src/locales/ur.json` — Contained `demoCashierCredentials`, `demoCashierDesc`, and sample-restoration wording in `utilities.restoreSampleData` / `utilities.confirmFullResetDesc`.
6. `frontend/src/lib/date.ts` and 7 transaction/entry pages (`OpeningBalancesPage.tsx`, `PaymentsPage.tsx`, `PurchaseHistoryPage.tsx`, `StockEventsPage.tsx`, `StockPurchasePage.tsx`, `SaleEntryPage.tsx`, `SaleHistoryPage.tsx`) — Contained hardcoded `'2026-04-06'` fallback dates instead of deriving local ISO dates dynamically via `getLocalIsoDate(settings.timezone)`.
7. `shared/src/constants/units.ts` (`BULK_SAMPLE_ROWS`) — Contains generic example formatting strings (`Iron Karahi`, `Steel Mesh`) strictly for downloadable CSV/XLSX bulk-import templates per PRD Section 4; verified **never** inserted into any workspace store, product catalog, or database.
8. **Approved Historical / Design Files Preserved Untouched:** `Pos System/Offline ERP Interactive Prototype v2.html`, `PRD.md`, `TRD.md`, `AGENTS.md`, `SKILLS.md`, `FORMULAS_AND_CALCULATIONS.md`, and prior sections of `FINAL_FRONTEND_QA_REPORT.md` and `IMPLEMENTATION_LOG.md`.

---

## 2. Pre-Cleanup Backup & Git Exclusion Verification

Before removing any mock data from runtime initialization:

- **Backup File:** `Backups/pre_b02_demo_workspace_backup.json` (`29,497` bytes)
- **Git Ignore Status:** Verified excluded via `.gitignore` line 21 (`Backups/`) — confirmed not tracked by Git.
- **Readable & Complete Verification:** Parsed and inspected after write:
  - `format`: `"isysware-demo-backup-v1"`
  - `schemaVersion`: `6`
  - `checksum`: 64-char SHA-256 hex digest verified
  - `settings.businessName`: `"Sample Bartan House"`
  - `users`: `["owner", "cashier"]`
  - `accountsCount`: `31` (`DEFAULT_COA`)
  - `contactsCount`: `3` (`C-001`, `C-002`, `C-003`)
  - `employeesCount`: `1` (`EMP-001` — Bilal)
  - `productsCount`: `8` (`BT-101` through `BT-108`)
  - `docsRefs`: `["PUR-0001"]`
  - `journalRefs`: `["OPEN-001", "PUR-0001", "PUR-0001"]`
  - `fifoLayersCount`: `6`

---

## 3. Owner Existing Browser IndexedDB Limitation & Safe Cleanup Procedure

**Important Explicit Limitation:**
- The temporary frontend demo database (`isysware_erp_demo_v1`) is stored inside the browser's own local IndexedDB origin storage on the owner's machine.
- Automated development/QA runs cannot access or delete data stored inside the project owner's personal desktop Chrome/Edge user profile.
- **No claim is made that existing records inside the owner's personal browser IndexedDB profile were deleted.**

**Safe Owner-Side Backup & Cleanup Procedure:**
1. Open the app in the browser where you previously ran manual QA or entered test records.
2. Navigate to **Utilities -> Data Backup** (`/utilities/backup`) and click **Export Backup** to save a recoverable JSON snapshot if you want to keep a copy of manual QA entries.
3. To clear all old dummy and manual QA data from that browser profile into a clean zero-data workspace:
   - **Option A (In-App Clean Reset):** Open **Utilities -> Reset Workspace** (`/utilities/reset`), choose **Full Workspace Reset**, type `CLEAR`, and confirm. Under updated B0.2 logic, this resets the workspace to an empty `0`-record state with no sample records restored.
   - **Option B (Browser DevTools Clean Wipe):** Press `F12` -> **Application** -> **Storage -> IndexedDB** -> select `isysware_erp_demo_v1` -> click **Delete database**, then also clear `localStorage` keys for this origin and reload (`Ctrl+Shift+R`). On reload, `createInitialDemoWorkspace()` initializes an empty zero-data workspace.

---

## 4. Removed Mock Business Records & Disabled Auto-Seeding

### Removed Records from Runtime Initialization (`frontend/src/mocks/demoDb.ts`)
- **Sample Company Profile Removed:** `Sample Bartan House`, `نمونہ برتن ہاؤس`, invented address `Karachi, Pakistan`, invented phone `0300 0000000`. Replaced with clean unconfigured project identity (`businessName: 'iSysware Trading ERP'`, empty `businessNameUr`, `address`, `addressUr`, `phone`, `email`, `logoDataUrl`).
- **Sample Contacts Removed:** `C-001` (`Ahmed Traders`), `C-002` (`Ali Bartan Store`), `C-003` (`Khan Metal Traders`). Initial `contacts: []`, `counters.contactSeq: 0`.
- **Sample Employees Removed:** `EMP-001` (`Bilal`, salary `Rs. 22,000`). Initial `employees: []`, `counters.employeeSeq: 0`, `salaryAccruals: []`.
- **Sample Products Removed:** `BT-101` (`Iron Karahi`), `BT-102` (`Steel Degchi`), `BT-103` (`Iron Tawa`), `BT-104` (`Pressure Cooker`), `BT-105` (`Pressure Cooker Whistle`), `BT-106` (`Cooker Rubber Gasket`), `BT-107` (`Steel Mesh`), `BT-108` (`Utensil Cleaning Liquid`). Initial `products: []`, `counters.skuSeq: 100`.
- **Sample Opening Balances Removed:** `OPEN-001` (Cash `Rs. 180,000`, Bank `Rs. 120,000`, Owner Capital `Rs. 300,000`).
- **Sample Purchase & Linked Financial Artifacts Removed:** `PUR-0001` (`KMT-8821`), supplier payment `Rs. 70,000`, all 6 FIFO inventory layers, supplier payable, inventory movements, settlements, and journal entries. Initial `docs: []`, `journal: []`, `fifoLayers: []`, `inventoryMovements: []`, `settlements: []`, `expenses: []`, `dayClosings: []`, `counters.docSeq: 0`, `counters.layerSeq: 0`, `counters.supplierPurchaseSeq: {}`.
- **Sample Extra User Removed:** `usr_cashier_demo` (`cashier / demo123`).

### Disabled Automatic Seeding Mechanisms
- **Fresh Startup / Browser Refresh / Empty IndexedDB:** `createInitialDemoWorkspace()` seeds strictly `DEFAULT_COA` (31 accounts at `balancePaisa: 0`), default preferences (`currency`, `timezone`, `language`), and minimal temporary dev owner record; zero business entities are seeded.
- **Schema Migration (`migrateWorkspaceRecord`):** Missing arrays default strictly to `[]` rather than fallback dummy records; existing user records are preserved across reloads/migrations and never overwritten.
- **Reset Workspace (`resetDemoWorkspace`):** Full reset (`mode: 'all'`, `confirmation: 'CLEAR'`) resets solely to an empty `createInitialDemoWorkspace()` state; sample restoration was permanently removed from reset UI labels (`en.json`, `ur.json`, `ResetTestDataPage.tsx`).
- **Dashboards & Reports Audit:** Verified all reporting and home screens derive strictly from live store/service queries (`0` or empty-state UI when workspace is empty), with no hardcoded KPIs, charts, or fallback financial figures.

---

### Step 7 Update — Final Reset Defect Fixes (`2026-12-02` Addendum)
Following owner inspection of the post-reset workspace, two residual code defects were identified and fixed:
1. **`mockErpService.ts` (`resetDemoWorkspace`):** Previously spread `...record.settings` and copied `record.users` on both `'transactions'` and `'all'` modes, preserving `'Sample Bartan House'`, `'نمونہ برتن ہاؤس'`, and extra accounts across a full reset. Fixed so only `mode === 'transactions'` keeps branding/masters/users/sequences, whereas `mode === 'all'` (Full Workspace Reset) restores clean project defaults (`businessName: 'iSysware Trading ERP'`, blank `businessNameUr`/`address`/`addressUr`/`phone`/`email`/`logoDataUrl`, protected `owner` user only, `DEFAULT_COA` `31` accounts at `balancePaisa: 0`, empty entity arrays, `skuSeq: 100`, `contactSeq: 0`, `employeeSeq: 0`, `docSeq: 0`), preserving only `language`, `timezone`, and `printWidthMm` preferences.
2. **`ProductsPage.tsx` (`nextPreviewSku`):** Removed hardcoded `108` offset in `products.reduce(..., 108)` and replaced with `100`, so empty product catalogs preview and assign **`BT-101`** (matching `demoDb.counters.skuSeq = 100` and `mockErpService.nextProductSku()`) instead of `BT-109`.
3. **`en.json` & `ur.json` (`utilities.confirmFullResetDesc`):** Updated descriptions to reflect that full reset clears company branding, masters, non-owner users, and sequences back to `iSysware Trading ERP` while retaining language/timezone.

---

## 5. Modified & Added Files

| File | Summary of B0.2 Change |
|---|---|
| `frontend/src/mocks/demoDb.ts` | Removed all `seedContacts`, `seedEmployees`, `seedProducts`, `seedTransactions`, sample company profile, and `usr_cashier_demo`; clean zero-data `createInitialDemoWorkspace()` and `[]` migration fallbacks. |
| `frontend/src/mocks/mockErpService.ts` | Fixed `resetDemoWorkspace` so `mode === 'all'` clears legacy/sample company branding, non-owner users, inactive records, and obsolete SKU/doc sequences (`skuSeq: 100`, `businessName: 'iSysware Trading ERP'`). |
| `frontend/src/features/master/ProductsPage.tsx` | Changed hardcoded `108` initial SKU reduce seed to `100` so empty product lists preview `BT-101` instead of `BT-109`. |
| `frontend/src/features/auth/LoginPage.tsx` | Removed `cashier` sample login button (`fillDemoUser('cashier')`) and guarded temporary dev `owner` hint behind `allowTempDevHint` (`DEV \|\| MODE === 'test'`). |
| `frontend/src/locales/en.json` | Removed cashier hint strings; updated full reset wording (`"Reset Workspace to Empty State"` and `confirmFullResetDesc`) accurately. |
| `frontend/src/locales/ur.json` | Matching Urdu updates (`"مکمل ورک اسپیس خالی کریں (ری سیٹ)"` and `confirmFullResetDesc`). |
| `frontend/src/lib/date.ts` | Updated `getLocalIsoDate(tz?)` to accept optional configured workspace timezone. |
| `frontend/src/features/opening/OpeningBalancesPage.tsx` | Replaced hardcoded `'2026-04-06'` fallback with `getLocalIsoDate(s.settings?.timezone)`. |
| `frontend/src/features/payments/PaymentsPage.tsx` | Replaced hardcoded `'2026-04-06'` fallback with `getLocalIsoDate(...)`. |
| `frontend/src/features/purchase/PurchaseHistoryPage.tsx` | Replaced hardcoded `'2026-04-06'` fallback with `getLocalIsoDate(...)`. |
| `frontend/src/features/purchase/StockEventsPage.tsx` | Replaced hardcoded `'2026-04-06'` fallback with `getLocalIsoDate(...)`. |
| `frontend/src/features/purchase/StockPurchasePage.tsx` | Replaced hardcoded `'2026-04-06'` fallback with `getLocalIsoDate(...)`. |
| `frontend/src/features/sale/SaleEntryPage.tsx` | Replaced hardcoded `'2026-04-06'` fallback with `getLocalIsoDate(...)`. |
| `frontend/src/features/sale/SaleHistoryPage.tsx` | Replaced hardcoded `'2026-04-06'` fallback with `getLocalIsoDate(...)`. |
| `frontend/src/tests/testFixtures.ts` | **New (Test-Only):** Isolated historical sample fixture helpers (`createSampleTestWorkspaceRecord()`, `seedTestSampleWorkspace()`) never imported by production runtime. |
| `frontend/src/tests/mockDataCleanup.test.tsx` | **New:** 4 regression tests verifying zero-data reconciliation, cashier rejection, persistence across restart/migration, full reset clearing legacy branding/inactive records & resetting SKU to `BT-101`, and empty-state EN/UR rendering across 13 screens. |
| `frontend/src/tests/*.test.tsx` (9 suites) | `foundation`, `master`, `purchaseOpening`, `salesPayments`, `accountingReports`, `utilitiesE2e`, `reconciliationAudit`, `technicalQaAudit`, `finalFrontendQa` explicitly seed isolated test fixtures in `beforeEach` where sample scenarios are asserted. |
| `Backups/pre_b02_demo_workspace_backup.json` | **Ignored Backup:** Pre-cleanup snapshot (`29,497` bytes, git-ignored via `.gitignore`). |
| `IMPLEMENTATION_LOG.md` | Appended B0.2 cleanup & verification section. |

---

## 6. Mandatory Zero-Data Reconciliation Results

Verified by both `frontend/src/tests/mockDataCleanup.test.tsx` (automated Vitest assertions) and live Playwright Edge inspection (`verify_clean_init_browser.mjs` on fresh browser context):

| Particular | Expected | Observed | Status |
|---|---:|---:|---|
| Customers | 0 | 0 | Pass |
| Suppliers | 0 | 0 | Pass |
| Parties | 0 | 0 | Pass |
| Employees | 0 | 0 | Pass |
| Products | 0 | 0 | Pass |
| Purchase invoices | 0 | 0 | Pass |
| Sales invoices | 0 | 0 | Pass |
| Returns | 0 | 0 | Pass |
| Payment transactions | 0 | 0 | Pass |
| Receipt transactions | 0 | 0 | Pass |
| Financial journals | 0 | 0 | Pass |
| FIFO inventory layers | 0 | 0 | Pass |
| Stock quantity | 0 | 0 | Pass |
| Stock valuation | Rs. 0 | Rs. 0 | Pass |
| Cash in Hand | Rs. 0 | Rs. 0 | Pass |
| Bank balances | Rs. 0 | Rs. 0 | Pass |
| Trade Receivables | Rs. 0 | Rs. 0 | Pass |
| Trade Payables | Rs. 0 | Rs. 0 | Pass |
| Staff Advances | Rs. 0 | Rs. 0 | Pass |
| Supplier Advances | Rs. 0 | Rs. 0 | Pass |
| Customer Advances | Rs. 0 | Rs. 0 | Pass |
| Owner Capital balance | Rs. 0 | Rs. 0 | Pass |
| Revenue | Rs. 0 | Rs. 0 | Pass |
| COGS | Rs. 0 | Rs. 0 | Pass |
| Operating Expenses | Rs. 0 | Rs. 0 | Pass |
| Net Profit | Rs. 0 | Rs. 0 | Pass |
| Trial Balance Debit | Rs. 0 | Rs. 0 | Pass |
| Trial Balance Credit | Rs. 0 | Rs. 0 | Pass |
| Total Assets | Rs. 0 | Rs. 0 | Pass |
| Total Liabilities | Rs. 0 | Rs. 0 | Pass |
| Total Equity | Rs. 0 | Rs. 0 | Pass |
| Balance Sheet Difference | Rs. 0 | Rs. 0 | Pass |

- **System Configuration Preserved:** `DEFAULT_COA` preserved (`31` accounts active, all initialized at `balancePaisa: 0`), alongside unit definitions, currency (`Rs.`), permissions matrix, system preferences, and EN/UR localization packs.

---

## 7. Verification Suite Execution Results (Post-Final Edit)

1. `node ".../scratch/audit_i18n.cjs"` -> `MISSING_EN: []`, `MISSING_UR: []` (Exit `0`).
2. `npm.cmd run lint` (`eslint .`) -> Clean pass (Exit `0`).
3. `npm.cmd run build` (`@isysware/shared tsc --noEmit` + `@isysware/frontend tsc -b && vite build`) -> `1911` modules transformed, clean build in `13.89s` (Exit `0`).
4. `npm.cmd test` (`vitest run`) -> **15 / 15 test files passed, 59 / 59 tests passed** (`78.50s`, Exit `0`). Includes 4 tests in `frontend/src/tests/mockDataCleanup.test.tsx` proving `Sample Bartan House` -> `iSysware Trading ERP`, inactive record cleanup, `31` `DEFAULT_COA` accounts at balance `0`, and `BT-101` preview/assignment.
5. **Clean-Init Headless Edge Check (`verify_clean_init_browser.mjs` against live `http://localhost:5173/`):**
   - `loginHasCashierHint: false`
   - `homeH1: "iSysware Trading ERP"`
   - `initialProductSku: "BT-101"`, `initialProductBarcode: "BT-101"`
   - `homeH1AfterReset: "iSysware Trading ERP"`, `companyNameAfterReset: "iSysware Trading ERP"`
   - `resetProductSku: "BT-101"`, `resetProductBarcode: "BT-101"`
   - `enRoutesVisited: 67`, `urRoutesVisited: 67`, `enFailures: []`, `urFailures: []`
   - `persistedCusVisible: true` (newly entered user data survives page reload without returning mock data)
   - `resetClearedReal: true`, `resetStillHasSample: false`
   - `consoleErrors: []`, `pageErrors: []` (Exit `0`).
6. **Owner Chrome DevTools Connection Check:**
   - Invoked `browser` subagent to inspect `http://localhost:5173` in the owner's local Chrome profile (`C:\Users\u ser\AppData\Local\Google\Chrome\User Data`).
   - Failed with `ENOENT` (`Could not find DevToolsActivePort for chrome at C:\Users\u ser\AppData\Local\Google\Chrome\User Data\DevToolsActivePort`), because Chrome remote debugging is not enabled.
   - Owner's existing Chrome IndexedDB was therefore **not** cleared directly by automation; hard-reloading `http://localhost:5173` (`Ctrl+Shift+R`) and clicking **Reset Workspace to Empty State (`CLEAR`)** (or deleting `isysware_erp_demo_v1` in DevTools) is required on the owner's Chrome browser to apply the fixed reset to that existing IndexedDB profile.

---

## 8. Remaining Temporary Mock Dependencies & Blockers Before Production

1. **Temporary Frontend Service (`MockErpService` / IndexedDB):** Retained intentionally per B0.2 scope to run on an empty IndexedDB workspace (`isysware_erp_demo_v1`) until replaced by IPC-backed SQLite domain services in Batches **B1** and **D1**.
2. **Temporary Dev Authentication (`TEMP_DEV_OWNER_SALT` / `TEMP_DEV_OWNER_PASS` in `demoDb.ts`):** Retained strictly as the single minimal local dev login until **B1** implements first-run Owner account creation and Node `crypto.scryptSync` hashed authentication; `LoginPage.tsx` already suppresses the hint in production builds (`!DEV && MODE !== 'test'`). **Must be removed before shipping final production builds.**
3. **Typography Asset (`Jameel Noori Nastaleeq`):** Local font binary licensing/bundling remains an open requirement prior to offline production packaging (**E1/R1**).
4. **Owner Local Browser Storage:** If manual QA records still exist in the owner's personal desktop browser profile, follow Section 3 above to wipe/reset that profile.

---

## 9. Next Required Phase — Backend & Database Integration

1. **B1 — Backend Domain, Services & Security:** Implement real TypeScript backend services matching `IErpService` + Zod validation, real first-run owner setup (removing `TEMP_DEV_OWNER_PASS`), password hashing (`crypto.scryptSync`), RBAC enforcement, and double-entry + FIFO formula parity.
2. **D1 — SQLite Schema, Migrations & Repositories:** Create production SQLite schema initialized strictly with `DEFAULT_COA` at `0` balances and zero sample business rows.
3. **E1 — Electron Main, Preload IPC & Native Printing:** Wire `contextBridge` IPC channels, offline Windows run, and `A4` / `A5` / `80mm` thermal print flows.
4. **R1 — Windows Release Packaging & Acceptance Testing:** Bundle verified assets/fonts and execute clean offline NSIS install/restore verification.
