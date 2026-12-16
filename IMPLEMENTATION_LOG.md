# Implementation Log — Junaid POS System / iSysware Trading ERP

## Batch F0 — Frontend Foundation (2026-11-28)

### Reference & Environment Inspection
- Approved reference detected: `Pos System/Offline_ERP_Interactive_Prototype_v34.html` (1006 lines; contains V34 browser backup archive block; HTML `<title>` still reads V21 as noted in `PRD.md`; preserved unchanged).
- `Junaid_POS_Master_Project_Blueprint.pdf`: not present in workspace or parent directory.
- Font availability on host Windows environment:
  - `Inter` (`Inter 18pt`, `Inter 24pt`, `Inter 28pt`) detected locally in user fonts and bundled locally via `@fontsource/inter` (SIL OFL 1.1).
  - `Jameel Noori Nastaleeq` is **not** installed on this Windows machine and no licensed font binary is bundled in the repository. CSS declares `Jameel Noori Nastaleeq` / `Jameel Noori Nastaleeq Kasheeda` without substituting Noto Naskh Arabic, and runtime font detection in `Language & Settings` and `About Us` explicitly flags its absence.

### Implemented Scope
- Root npm workspace (`package.json`, `.gitignore`) and `@isysware/shared` (`shared/src/`):
  - Domain types, V34 route registry (`65` routes across `8` sidebar groups + `Home` + `Sale History`), `HOME_SHORTCUTS` (`11` circular shortcuts), `isRouteAllowed` RBAC helper, Decimal.js precision helpers (`roundMoney`, `toMinorUnits`, `fromMinorUnits`, `formatMoney`, `formatPkr`, `qtyRound`, `normalizePakistaniPhone`), Zod validation schemas (`loginSchema`, `languageSettingsSchema`, `companyProfileSchema`), and typed `IErpService` contract ready for future Electron IPC integration (`window.electronErp`).
- `@isysware/frontend` (`frontend/`):
  - React 18 + Vite 7 + TypeScript (strict) + Tailwind CSS + shadcn/ui-aligned primitives (`Button`, `Input`, `Label`, `Select`, `Badge`, `Dialog`, `SearchCombobox`) + Lucide React icons + Zustand (`useAppStore`) + React Hook Form + Zod + React Router (`HashRouter`) + `i18next` / `react-i18next` (`en.json`, `ur.json`) + `dayjs` (UTC/timezone).
  - Reusable workspace components: `PageHeader`, `Panel`, `FormField`, `DataTable`, `EditableGrid`, `DateRangeFilter`, `ConfirmDialog`, `WorkspaceBrand` (unframed logo preservation), `ToastBanner`, `RouteIcon`.
  - Mock service layer (`MockErpService` + IndexedDB persistence `isysware_erp_demo_v1` with serialized write queue, idempotency request tracking, and `sessionStorage` auth session).
  - Screens implemented in F0:
    - `LoginPage` (`/login`) with configurable unframed company logo, show-password toggle, `owner / demo123` (protected administrator) and `cashier / demo123` (limited demo user), respecting saved language/direction before login renders.
    - `AppShell` with collapsible desktop sidebar (`240px` / `68px`), mobile drawer, top bar (breadcrumb, business date, local clock, `DEMO MODE` tag, active user, business name, `Log out`), and permission-aware navigation/route guard.
    - `HomePage` (`/`) with centered business identity and 11 clickable circular shortcuts.
    - `CompanyProfilePage` (`/master/company`) with unframed logo uploader/removal and English/Urdu business details.
    - `LanguageSettingsPage` (`/master/language`) with persistent `en-PK` (LTR) / `ur-PK` (RTL) toggle, IANA timezone selector (`Asia/Karachi` default), live clock preview, and runtime local font availability check.
    - `AboutPage` (`/utilities/about`) and `PendingRoutePage` for all remaining Batches F1–F7 routes.

### Verification Summary
- `npm.cmd run typecheck`: passed (`shared` and `frontend` strict TS).
- `npm.cmd run lint`: passed (ESLint 0 errors, 0 warnings).
- `npm.cmd test`: passed (`2` test files, `7` tests passing via Vitest + Testing Library).
- `npm.cmd run build`: passed (`tsc -b && vite build`).
- Live browser verification via headless Microsoft Edge (`playwright-core`) against `http://localhost:5173/`:
  - Verified `0` console errors and `0` page errors.
  - Verified all `65` routes render cleanly with `0` horizontal overflow (`scrollWidth <= clientWidth`).
  - Verified English LTR (`1366×768`) and Urdu RTL (`1366×768`, `1920×1080`), sidebar collapse/expand, Company Profile persistence, Language & Settings persistence across reload and pre-login rendering, and limited-user (`cashier`) privilege filtering (`4` of `11` shortcuts and `3` of `8` groups).

### Next Batch
- Completed below in **Batch F1**.

---

## Batch F1 — Master Accounts (2026-11-28)

### Implemented Scope
- **Shared Domain, Units & Contracts (`shared/src/`):**
  - Added canonical `Contact`, `Employee`, `UnitSettings`, `Product`, `BulkImportRowInput`, and `BulkImportResult` types (`shared/src/types/domain.ts`).
  - Added 6 measurement categories and 36 units (`Weight`, `Length`, `Count`, `Packaging`, `Volume`, `Area`), aliases, and bulk-import sample definitions (`shared/src/constants/units.ts`).
  - Added pure Decimal.js unit conversion and validation functions (`shared/src/calculations/units.ts`) enforcing max 3 decimals for measured units, whole numbers for counts/packages, product-specific packaging ratios, and formula-injection sanitization.
  - Added Zod schemas (`shared/src/schemas/master.ts`) and extended `IErpService` (`shared/src/contracts/erpService.ts`).
- **Mock Persistence (`frontend/src/mocks/`):**
  - Upgraded IndexedDB workspace schema to `v2` (`demoDb.ts`) with automatic migration from `v1` and V34 demo master seeds (3 contacts, 1 employee, 8 products `BT-101`..`BT-108`).
  - Implemented `MockErpService` Master Accounts operations with Pakistani phone normalization, explicit dual-role Party confirmation, auto code/SKU generation, unique barcode validation, immutable stock units on edit, deactivated vs referenced deletion protection, and atomic idempotent bulk import.
- **Master Accounts UI (`frontend/src/features/master/` & `components/common/`):**
  - `ContactsPage.tsx` powering `/master/customers`, `/master/suppliers`, and `/master/parties` with dual-role confirmation modal, ledger navigation, activate/deactivate, and unreferenced delete.
  - `EmployeesPage.tsx` (`/master/employees`) with auto `EMP-` codes, unframed photo upload, agreed salary, and directory filters.
  - `UnitsPage.tsx` (`/master/units`) with `All units` / `Selected units only` mode and 6 category cards.
  - `ProductsPage.tsx` (`/master/products`) with auto `BT-` SKU, live `JsBarcode` Code 128 SVG preview & print modal, scanning-ready search, package-size configuration for single-count items, unframed product image upload, and category/unit/status filters.
  - `BulkImportDialog.tsx` + `spreadsheet.ts` using `ExcelJS` (with `.xlsx` Stock Unit data-validation dropdowns) and `PapaParse` (UTF-8 BOM `.csv`), enforcing formula rejection, unit compatibility, precision checks, preview, and atomic import.
  - Preserved and verified `CompanyProfilePage.tsx` and `LanguageSettingsPage.tsx`.

### Verification Summary
- `npm.cmd run typecheck`: passed (`shared` and `frontend`).
- `npm.cmd run lint`: passed (0 errors/warnings).
- `npm.cmd test`: passed (`4` files, `15` tests passing including `units.test.ts` U1–U4 vectors and `master.test.tsx` F1 integration tests).
- `npm.cmd run build`: passed (`tsc -b && vite build`).
- Live browser verification via headless Edge (`http://localhost:5173/`):
  - Verified dual-role contact-to-Party upgrade (`Khan Metal Traders` -> `C-003` Party), new contact creation (`Zain Crockery` -> `C-004`), employee creation (`Salman` -> `EMP-002`), units persistence, Code 128 SVG barcode rendering (`29` SVG rects), CSV invalid-unit error detection, valid CSV bulk import (`Brass Bowl` -> `BT-110`), reload persistence, and EN LTR / UR RTL layouts (`1366×768`, `1920×1080`) with `0` console errors and `0` page errors.

### Remaining Blockers / Next Batch
- Host font gate: `Jameel Noori Nastaleeq` is still not installed on the local Windows machine (flagged in UI and docs).
- Completed below in **Batch F2**.

---

## Batch F2 — Opening Balances & Purchase Management (2026-11-28)

### Implemented Scope
- **Shared Accounting, Trade & FIFO Engine (`shared/src/`):**
  - Added tax-free 24-account Chart of Accounts baseline and protected control account codes (`shared/src/constants/accounts.ts`).
  - Added pure Decimal/paisa trading, FIFO consumption, Largest Remainder bill discount/charge allocation, and document open-balance helpers (`shared/src/calculations/trading.ts`), plus `formatPaisa` (`shared/src/calculations/decimal.ts`).
  - Added F2 domain types (`ChartAccount`, `JournalEntry`, `FifoLayer`, `InventoryMovement`, `TradeDocument`, `ReturnEvent`, `SettlementRecord`, `ProductStockSummary`, `AccountWithBalance`), registered `openParty` (`/opening/party`) in `routes.ts`, added Zod schemas (`shared/src/schemas/trading.ts`), and extended `IErpService` (`shared/src/contracts/erpService.ts`).
- **Mock Persistence (`frontend/src/mocks/` & `lib/spreadsheet.ts`):**
  - Lazy-loaded `exceljs` dynamically in `spreadsheet.ts` so initial app bundle excludes ExcelJS (~937 kB separate chunk).
  - Upgraded IndexedDB workspace schema to `DEMO_SCHEMA_VERSION = 3` (`demoDb.ts`) with clean v1/v2 migration and V34 opening + `PUR-0001` seed transactions.
  - Implemented `MockErpService` methods for contact/party/stock/cash-bank opening balances, FIFO-layered stock purchases (unit conversions, bonus stock, line/bill discounts, freight/charges, partial/full/credit payment), purchase returns (historical cost reversal, variance `6020`, cash/bank refund vs `1110` supplier advance), and financially distinct FOC / Expiry / Breakage movements (`6020`).
- **Opening & Purchase UI (`frontend/src/features/opening/`, `frontend/src/features/purchase/`):**
  - `OpeningBalancesPage.tsx` powering `/opening/customer`, `/opening/supplier`, `/opening/party`, `/opening/stock`, and `/opening/cash-bank` with searchable comboboxes and live Opening Balance Register.
  - `StockPurchasePage.tsx` (`/purchase/new`), `PurchaseDocumentModal.tsx`, `StockReturnPage.tsx` (`/purchase/returns`), `StockEventsPage.tsx` (`/purchase/stock-events`), and `PurchaseHistoryPage.tsx` (`/purchase/history`) wired in `App.tsx` with EN LTR & UR RTL translations.

### Verification Summary
- `npm.cmd run typecheck`: passed (`tsc -b`, 0 errors).
- `npm.cmd run lint`: passed (`eslint .`, 0 errors).
- `npm.cmd test`: passed (`6` files, `24` tests passing including `trading.test.ts` vectors P1/F1/largest-remainder and `purchaseOpening.test.tsx`).
- `npm.cmd run build`: passed (`tsc -b && vite build`; `index` bundle `846.64 kB`, split `exceljs` chunk `936.98 kB`).
- Live browser verification via headless Edge (`http://localhost:5173/`):
  - Verified Customer, Party (dual Dr/Cr), Stock (`OB-0004`), and Cash/Bank (`OB-0005`) opening balances; Stock Purchase (`PUR-0006`) with barcode/SKU entry, bonus qty, item discount, and invoice preview modal; Purchase History filter and Return navigation; Stock Return (`RET-0007`) updating open payable (`Rs. 2,137.50`); FOC In (`STK-0008`) at zero cost; reload persistence; and EN LTR / UR RTL (`1366×768`, `1920×1080`) with `0` horizontal overflow and `0` console/page errors.

### Remaining Blockers / Next Batch
- Host font gate: `Jameel Noori Nastaleeq` is still not installed on the local Windows machine (flagged in UI and docs).
- Vite dev server remains running at `http://localhost:5173/`.
- Next batch: **Combined Batch F3 + F4 — Sales, Returns & Payments**.

---

## Combined Batch F3 + F4 — Sales, Returns & Payments (2026-11-28)

### Implemented Scope
- **Shared Sales, FIFO Reversal & Settlement Engine (`shared/src/`):**
  - Extended COA (`shared/src/constants/accounts.ts`) with default leaf expense accounts (`6-001` Shop Rent .. `6-007` Miscellaneous).
  - Added `getDocumentReturnedLineCostPaisa`, `allocatePaymentOldestFirst`, and `prepareInvoicePrintData` (`shared/src/calculations/trading.ts`), plus `postSaleSchema`, `postSaleReturnSchema`, `paymentBatchRowSchema`, `postPaymentBatchSchema`, `postSalaryAccrualSchema`, and `postPartySetoffSchema` (`shared/src/schemas/trading.ts`).
  - Extended `IErpService` and domain DTOs (`TradeDocument`, `StaffSalaryAccrual`, `ExpenseRecord`, `SettlementRecord`, `InvoicePrintData`, `ContactSideBalances`, `StaffBalanceSummary`).
- **Mock Persistence (`frontend/src/mocks/`):**
  - Upgraded IndexedDB schema to `DEMO_SCHEMA_VERSION = 4` (`demoDb.ts`) with clean migration preserving user data and `salaryAccruals`/`expenses` stores.
  - Implemented `postSale`, `postSaleReturn`, `postPaymentBatch`, `postSalaryAccrual`, `postPartySetoff`, `listEligibleOpenItems`, `listStaffBalances`, and FIFO cost-reversal / variance `6020` / oldest-first allocation logic in `mockErpService.ts`.
- **Sales, Returns & Payments UI (`frontend/src/features/sale/`, `payments/`, `trade/`):**
  - `SaleEntryPage.tsx` (`cashSale`, `creditSale`), `SaleReturnPage.tsx` (`returnItem22`, `returnInvoice22`), `SaleHistoryPage.tsx` (`saleHistory`), `TradeDocumentModal.tsx` (Summary / 80mm Thermal / A5 / A4 invoice previews), and `PaymentsPage.tsx` (all 7 F4 payment/receipt/expense/staff/party workflows + Accrue Salary + Party Set-off modals).

### Verification Summary
- `npm.cmd run typecheck`: passed (`tsc -b`, 0 errors).
- `npm.cmd run lint`: passed (`eslint .`, 0 errors).
- `npm.cmd test`: passed (`7` files, `29` tests passing including `trading.test.ts` and `salesPayments.test.tsx`).
- `npm.cmd run build`: passed (`tsc -b && vite build`).
- Live browser verification (`verify_f3_f4.mjs` against `http://localhost:5173/`): passed (`VERIFY_F3_F4_PASSED`), confirming cash/credit sales, 80mm invoice modal, partial item & invoice returns, FIFO cost reversal, oldest-first customer receipt allocation (`INV-0003`), expense & staff salary accrual/payment, party set-off, reload persistence, and EN LTR / UR RTL layouts (`1366×768`, `1920×1080`) with visually inspected screenshots.

### Next Batch
- **Combined Batch F5 + F6 — Accounting & Complete Reporting**.

---

## Batch F7 — Utilities & Complete Frontend Finalization (2026-11-30)

### Implemented Scope
- **Shared Contracts, Types & Pure Helpers (`shared/src/`):**
  - Added `shared/src/schemas/utilities.ts` (`userUpsertSchema`, `userPrivilegesSchema`, `dayEndCloseSchema`, `resetDemoSchema`) and exported from `shared/src/index.ts`.
  - Added `DayClosingAccountSummary`, `DayClosingRecord`, `OpenDaySummary`, `DemoBackupType`, `DemoBackupMeta`, `ResetDemoMode` in `shared/src/types/domain.ts`, plus `getNextCalendarDate` and `computeOpenDaySummary` in `shared/src/calculations/accounting.ts`.
  - Updated `IErpService` in `shared/src/contracts/erpService.ts` removing `deleteAccount`, `listDemoUsers`, `resetDemoFoundation` and adding `listUsers`, `upsertUser`, `saveUserPrivileges`, `getDayEndState`, `closeBusinessDay`, `listBackupHistory`, `createBackupSnapshot`, `getBackupSnapshotText`, `getBackupPreferences`, `setAutoBackupEnabled`, `restoreBackupSnapshot`, and `resetDemoWorkspace`.
- **Mock Persistence, Backup Archive & Policy Enforcement (`frontend/src/mocks/`):**
  - Created `frontend/src/mocks/demoBackupArchive.ts` with pure-TS `sha256Hex`, `hashDemoPassword` (salted SHA-256 hashes, never plain-text passwords in backups), and IndexedDB archive `isysware_erp_demo_backups_v1` (with in-memory fallback and 30-day automatic pruning).
  - Upgraded `demoDb.ts` to `DEMO_SCHEMA_VERSION = 5`, adding `dayClosings`, `autoBackupEnabled`, `lastSavedAt`, hashed password storage (`passwordSalt` + `passwordHash`), and legacy tax account (`1130`, `2020`, `6200`) rejection during migration/restore.
  - Updated `mockErpService.ts`: closed-day lock (`utilities.closedDayNotAllowed`), COA no-delete & name-only editing policy (`upsertAccount` locks `type`/`subGroup`/`isCashBank` on existing accounts), explicit refund account requirement (`|| doc.paymentAccountCode` fallback removed), and full F7 service RBAC & transactional handlers.
- **Utilities UI, Draft Guards & Bundle Optimization (`frontend/src/features/utilities/`, `layouts/`, `app/`):**
  - Implemented `DayEndPage.tsx`, `UsersPage.tsx`, `PrivilegesPage.tsx`, `DataBackupPage.tsx`, `ResetTestDataPage.tsx`, updated `AboutPage.tsx`, and added unsaved-draft (`hasUnsavedDraft`) warning dialog on `Log out` / `Exit` inside `AppShell.tsx` (wired from `SaleEntryPage.tsx`, `StockPurchasePage.tsx`, and `VoucherEntryPage.tsx`).
  - Added direct `Print / PDF` button across `80mm Thermal`, `A5`, and `A4` tabs in `TradeDocumentModal.tsx` and selected blank `"Select refund account"` default on `SaleReturnPage.tsx` and `StockReturnPage.tsx`.
  - Added complete `utilities.*`, `about.*`, and `app.exitConfirm*` translations to `en.json` and `ur.json`.
  - Converted all 65 feature routes in `App.tsx` to `React.lazy` with `<React.Suspense>` around `<Outlet />` inside `AppShell.tsx`, and removed dead `PendingRoutePage` export (`frontend/src/pages/PendingRoutePage.tsx` now exports `NotFoundPage` only). All `66/66` routes defined in `ROUTE_DEFINITIONS` are implemented with zero pending stubs.

### Verification Summary
- `npm.cmd run typecheck`: passed (`tsc -b`, 0 errors).
- `npm.cmd run lint`: passed (`eslint .`, 0 errors).
- `npm.cmd test -- --run`: passed (`10` files, `39` tests passing including `utilitiesE2e.test.tsx`).
- `npm.cmd run build`: passed (`tsc -b && vite build`; lazy route chunks generated cleanly, `index-8joTXyTw.js` `736.52 kB` / `221.29 kB` gzip, lazy `exceljs.min-DAvX-keS.js` `936.98 kB`).
- Live headless Edge verification (`verify_f7.mjs` against `http://localhost:5173/`): passed (`VERIFY_F7_PASSED`), confirming COA no-delete enforcement, New User + Privileges assignment, operator `op1` direct-URL & service RBAC blocking, Exit unsaved-draft confirmation dialog, explicit blank refund account check, `80mm Thermal`/`A5`/`A4` Print/PDF modal, Day End business date advancement (`2026-11-30` → `2026-12-01`) + history + closed-day lock, Data Backup + `'Before Restore'` safety copy restore, Reset Test Data (`CLEAR`), EN LTR (`1366×768`) and UR RTL (`1920×1080`) layouts with `0` console/page errors and `0` horizontal overflow.

### Deferred / Unresolved Gates & Next Batch
- Native desktop storage (`SQLite` online backup API, `Node scrypt` hashing, native OS folder permissions, silent/spooler thermal printing, Electron IPC) remains intentionally deferred until **Batch B1 / D1 / E1** (`frontend` runs cleanly on browser IndexedDB demo store).
- Host font gate remains open: local Windows system does not have `Jameel Noori Nastaleeq` installed; CSS policy and font diagnostics preserved without Noto substitution.
- Vite dev server remains running at `http://localhost:5173/`.
- Next recommended batch (awaiting owner review/approval): **Batch F8 — Complete Frontend Regression & Owner Acceptance** (or backend/database batch `B1` if owner prefers).

---

## Combined Batch F8 + F9 — Global UI/UX Refinement, V35 Theme & Final Frontend QA (2026-11-30)

### Implemented Scope
- **Reference Discrepancy & Foundation Documentation Sync (`PRD.md`, `TRD.md`, `AGENTS.md`, `SKILLS.md`):**
  - Inspected `Pos System/` on disk: confirmed `Offline_ERP_Interactive_Prototype_v34.html` is present and preserved unchanged; noted `Pos System/Offline_ERP_Interactive_Prototype_v35_Red_Theme.html` is not present in the workspace, so the exact approved V35 Red & White palette (`#892426`, `#B33132`, `#922426`, `#F9E9E6`, `#F7F5F4`, `#E7BC75`, `#FFFFFF`, `#262626`, `#E5DAD8`) specified by the user was applied centrally while preserving all financial, FIFO, tax-free, and workflow specifications.
  - Updated palette references in `PRD.md`, `TRD.md`, `AGENTS.md`, and `SKILLS.md`.
- **Centralized V35 Red & White Theme & Export/Print Palette (`frontend/src/styles/tokens.css`, `tailwind.config.ts`, `globals.css`, `lib/reportExport.ts`):**
  - Replaced legacy blue/navy tokens with V35 Red & White tokens (`--sidebar-bg: #892426`, `--brand: #B33132`, `--brand-hover: #922426`, `--table-head: #F9E9E6`, `--table-head-text: #731E20`, `--gold: #E7BC75`, `--bg: #F7F5F4`, `--surface: #FFFFFF`, `--line: #E5DAD8`, `--line-soft: #EFE7E5`, `--row-alt: #FAF7F6`, `--row-total: #F5E8E5`, `--ink: #262626`, `--muted: #665B59`). Preserved semantic green/amber/red status badges (`--green`, `--red`, `--danger`), zero decorative gradients, and unframed logo rendering.
  - Applied deep red `#892426` sidebar with white Lucide icons and subtle gold `#E7BC75` active indicators (`AppShell.tsx`, `WorkspaceBrand.tsx`), white card Login on `#F7F5F4` canvas (`LoginPage.tsx`), and `#B33132` circular Home shortcuts with white icons and gold hover rings (`HomePage.tsx`).
  - Synchronized HTML print & ExcelJS styling (`lib/reportExport.ts`, `globals.css` `@media print`, `TradeDocumentModal.tsx`) to V35 colors and clean tabular presentation; zero legacy blue hexes remain across `frontend/src`.
- **Route/URL Hardening & Global UI Alignment Polish:**
  - Added startup pathname sanitizer in `frontend/src/main.tsx` stripping encoded backtick artifacts (`%60` / `` ` ``) before HashRouter initialization (fixing `/%60#/reports/party-ledger` style copy-paste URLs cleanly).
  - Standardized input/select/combobox heights (`min-h-[37px]`, `h-[37px]`) and filter button heights across `button.tsx`, `input.tsx`, `select.tsx`, `combobox.tsx`, `DateRangeFilter.tsx`, Master tables, and Report filters; capped stretched filter search inputs (`max-w-[290px]` / `sm:w-[280px]`); aligned `<Label>` baselines and added `whitespace-nowrap` on tabular currency, date, ref, phone, and action columns.
  - Fixed RTL table numeric alignment mismatch in `globals.css` (`html[dir='rtl'] th.num.text-end, td.num.text-end { text-align: left; }`, `td.num:not(.text-end):not(.text-center) { text-align: right; }`) and split `getPositionParts()` in `lib/reportExport.ts` so PKR numbers remain isolated LTR while English/Urdu balance status labels follow document direction (`ContactLedgersReportPage.tsx`, `BalancesReportPage.tsx`).
  - Fixed copy-pasted `SaleEntryPage.tsx` label (`t('purchase.addItemLabel')` -> `t('sale.addItemLabel')`) with `en.json`/`ur.json` translations and updated edition copy in `en.json`/`ur.json`.

### Verification Summary
- `npm.cmd run typecheck`: passed (`tsc -b`, 0 errors).
- `npm.cmd run lint`: passed (`eslint .`, 0 errors).
- `npm.cmd test -- --run`: passed (`10` test files, `39` tests passing).
- `npm.cmd run build`: passed (`tsc -b && vite build`, `1909` modules transformed cleanly, lazy route chunks intact).
- Comprehensive headless Edge QA (`verify_f8_f9.mjs` against `http://localhost:5173/`): passed (`exit code 0`), confirming `/%60#/reports/party-ledger` URL sanitization, exact V35 computed colors (`#892426` sidebar, `#B33132` Home circles, `#F7F5F4` canvas, `#F9E9E6` table headers), **all 66/66 registered routes across the full 264-check matrix** (`1366×768` & `1920×1080` × EN LTR & UR RTL), collapsed sidebar checks in EN & UR, Party Ledger directory & detail in EN/UR, `A4` invoice modal preview, **0 horizontal overflow**, **0 stretched filter inputs / undersized filter buttons**, **0 `console.error`**, and **0 `pageerror`**. Visually inspected screenshots across Login, Home (expanded & collapsed EN/UR), Products form, Stock Purchase, Sale Cash, Party Payments, Journal Voucher, Invoice Print A4, Party Ledger directory & detail (1366 & 1920 EN/UR), Trial Balance (UR RTL), and Day End (UR RTL).

### Remaining Blockers & Next Batch
- Missing `Offline_ERP_Interactive_Prototype_v35_Red_Theme.html` file in `Pos System/` (reported; V35 Red & White theme implemented directly from approved palette values while keeping `v34.html` untouched).
- Host OS lacks `Jameel Noori Nastaleeq` font binary (font availability gate & no-Noto fallback preserved).
- Native SQLite/Electron IPC (`Batch B1 / D1 / E1`) remains deferred by phase sequence until owner approval.
- Vite dev server remains running at `http://localhost:5173/`.
- Next step: **Owner Frontend Acceptance Review** -> proceed to **Batch B1 (Backend Domain/Services)** when approved.

---

## F9 Hotfix — Deterministic V35 Sidebar Tokens & Home Vertical Fit (2026-11-30)

### Root Causes Diagnosed & Fixed
- **Tailwind v3 RGB Alpha & Deterministic Component Classes (`frontend/src/styles/tokens.css`, `tailwind.config.ts`, `globals.css`, `layouts/AppShell.tsx`):**
  - Root cause 1: Mapping Tailwind colors directly to `#hex` `var(--...)` strings disabled Tailwind v3 opacity modifiers (`ring-gold/60`, `text-gold/90`, `bg-brand-tint/60`, `border-danger/30`, `text-muted/70`), and an older Vite dev server session had not re-emitted newly added `bg-sidebar` utilities before restart, causing transparent/off-white sidebar rendering behind white text.
  - Fix: Converted `tailwind.config.ts` theme colors to `rgb(var(--...-rgb) / <alpha-value>)` backed by RGB channel variables in `tokens.css` (preserving all hex variables), AND added deterministic `@layer components` CSS classes in `globals.css` (`.erp-sidebar`, `.erp-sidebar-group-label`, `.erp-sidebar-item`, `.erp-sidebar-item-active`, `.erp-sidebar-subitem`, `.erp-sidebar-subitem-active`, `.erp-shortcut-circle`) bound directly to `var(--sidebar-bg, #892426)` etc., then restarted Vite cleanly (`task-1800` on `http://localhost:5173/`).
- **Home Launcher Vertical Compactness (`frontend/src/features/home/HomePage.tsx`, `styles/globals.css`):**
  - Replaced tall `min-h-[calc(100dvh-130px)] pb-16 pt-8`, `margin-top: 48px`, `gap: 32px 18px`, and `76px` shortcut circles with compact `py-5 lg:py-6`, `pb-4 pt-1` brand strip (`58px` max logo height / `46px` `iS` badge), `margin-top: 22px`, `gap: 20px 16px`, and `64px` `#B33132` circles. Fits completely without vertical scrolling across `1280×720`, `1366×650` (desktop browser chrome height), `1366×768`, and `1920×1080` in both EN LTR and UR RTL while preserving all 11 shortcuts cleanly.

### Verification Summary
- `npm.cmd run typecheck`: passed (`tsc -b`, 0 errors).
- `npm.cmd run lint`: passed (`eslint .`, 0 errors).
- `npm.cmd test -- --run`: passed (`10` test files, `39` tests passing).
- `npm.cmd run build`: passed (`tsc -b && vite build`, `1909` modules transformed cleanly).
- Live Edge Computed-CSS & Visual QA (`verify_f9_hotfix.mjs` against `http://localhost:5173/`): passed (`exit code 0`, `0` failures, `0` console errors, `0` page errors):
  - `sidebarBg`: `rgb(137, 36, 38)` (`#892426`), `sidebarColor`: `rgb(255, 255, 255)`, `footerTextColor`: `rgb(255, 255, 255)`.
  - `activeGroupBg`: `rgba(255, 255, 255, 0.16)`, `activeGroupBorderStart`: `rgb(231, 188, 117)` (`#E7BC75`), `subActiveBg`: `rgb(179, 49, 50)` (`#B33132`), `subActiveShadow`: `rgba(231, 188, 117, 0.72) 0px 0px 0px 1px inset`.
  - `shortcutCircleBg`: `rgb(179, 49, 50)` (`#B33132`), `bodyBg`: `rgb(247, 245, 244)` (`#F7F5F4`), `tableHeadBg`: `rgb(249, 233, 230)` (`#F9E9E6`).
  - Home `verticalOverflowPx === 0` (`scrollHeight === innerHeight`) across `1280×720`, `1366×650`, `1366×768`, and `1920×1080` in EN LTR and UR RTL (`expanded` & `collapsed`).
- Vite dev server remains running cleanly at `http://localhost:5173/`.
- Remaining blockers unchanged: `Offline_ERP_Interactive_Prototype_v35_Red_Theme.html` not present on disk (`v34.html` preserved); `Jameel Noori Nastaleeq` font binary not installed on Windows host. Awaiting owner visual acceptance.

---

## Final Frontend Hotfix — Application-Wide Layout & Alignment Standardization (2026-11-30)

### Root Causes Fixed
1. **`Panel.tsx` Zero-Padding Default (`padded = false` → `padded = true`):**
   - Corrected `Panel.tsx` default (`padded = true`, `p-5` = `20px` body padding, `px-5 py-3.5` header padding, `rounded-[8px]` radius, `mb-5` = `20px` panel gap, `data-erp-panel="true"`). Eliminated zero-padding edge-touching across all 17 Reports, all Accounts Transactions screens, Utilities, and DataTable/form panels, and removed redundant inner `p-3` / outer `space-y-4` wrappers in `SaleEntryPage.tsx`, `StockPurchasePage.tsx`, `BankAccountsPage.tsx`, and `OtherIncomePage.tsx`.
2. **Root `rem` Scale Mismatch (`globals.css`):**
   - Separated `html { font-size: 16px; }` from `body { font-size: 13px; }`, restoring Tailwind `1rem = 16px` scaling so `p-6` = exact `24px` page outer padding (`AppShell.tsx`), `p-5` = exact `20px` panel padding, `gap-4` = exact `16px` field gap, `gap-2` = exact `8px` button gap, and `px-3 py-2.5` = exact `10px × 12px` table cell padding.
3. **Standard Control Heights & Shared Components (`Input`, `Select`, `SearchCombobox`, `Button`, `DateRangeFilter`, `DataTable`, `EditableGrid`, `PageHeader`, `ReportExportBar`):**
   - Standardized `Input`, `Select`, `SearchCombobox`, and `Button` (`default`) to `40px` (`h-10 min-h-[40px]`); added `.erp-grid-compact` exception (`34px`) for inline `EditableGrid` rows; standardized `DataTable` (`mb-4 gap-4` toolbar + bordered `10×12px` table without double padding), `DateRangeFilter` (`gap-4`, `sm:w-[250px]` search, `40px` Today/Reset buttons), and `PageHeader` (`mb-5`, `gap-2`).
4. **Accounts & Reports Final Polish (`ChartOfAccountsPage`, `VoucherEntryPage`, `FinancialStatementsPage`, `TradingReportsPage`, `InventoryReportsPage`):**
   - Replaced final legacy blue COA tree selection/hover hexes (`#e7eff9`, `#1e4d82`, `#f4f7fb`, `#f4f6f8`) with V35 `bg-brand-soft text-table-head-text ring-1 ring-brand-border` and `hover:bg-brand-tint`; standardized `px-3 py-2.5` across all Accounts/Reports/Utilities tables and merged empty spacer cells in `Balance Sheet`; repaired UTF-8 middle-dot/em-dash encoding across 14 edited files.

### Verification Summary
- `npm.cmd run typecheck`: passed (`tsc -b`, 0 errors).
- `npm.cmd run lint`: passed (`eslint .`, 0 errors).
- `npm.cmd test -- --run`: passed (`10` test files, `39` tests passing).
- `npm.cmd run build`: passed (`tsc -b && vite build`, `1909` modules transformed in `17.53s`).
- Playwright Browser Geometry Audit (`verify_final_layout.mjs` against `http://localhost:5173/`): passed (**exit code 0**, **292 / 292** route/viewport/locale/collapsed-sidebar geometry checks across all **66** routes, `0` issues, `0` console errors, `0` page errors):
  - Measured DOM layout: `mainOuterPadding: 24px`, `panelRadius: 8px`, `panelHeaderPadding: 14px 20px`, `panelBodyPadding: 20px`, `filterInputHeight: 40`, `filterBtnHeight: 40`, `tableThPadding: 10px 12px`, `tableTdPadding: 10px 12px`.
  - Visually inspected screenshots of Customer Ledger, Party Ledger (directory & detail EN/UR), Chart of Accounts, Journal Voucher, Profit & Loss, Trial Balance (UR RTL), Stock Purchase, and Sale on Cash.
- Vite dev server remains running cleanly at `http://localhost:5173/`.
- Remaining blockers unchanged: `Jameel Noori Nastaleeq` font binary not installed on host Windows system (font diagnostics preserved without Noto substitution); `Offline_ERP_Interactive_Prototype_v35_Red_Theme.html` not on disk (`v34.html` preserved). Awaiting final frontend acceptance before starting backend/SQLite/Electron phases.

---

## Final Frontend Acceptance — Naming, Party Workflows & Accounting Reconciliation (2026-11-30)

### Changes Implemented
1. **Final Naming Corrections (EN + UR + Documentation):**
   - Updated [en.json](file:///f:/Development/Softwares/Junaid%20POS%20System/frontend/src/locales/en.json) and [ur.json](file:///f:/Development/Softwares/Junaid%20POS%20System/frontend/src/locales/ur.json) across navigation routes, page titles, Home shortcuts, breadcrumbs, validation messages, and permissions labels while preserving genuine cash/bank voucher terminology (`CPV`, `CRV`, `BPV`, `BRV`, `Cash Book`, `Cash & Bank Accounts`):
     - `Sale on Cash` → **Paid Sale** (`وصول شدہ فروخت`), route ID `cashSale` preserved (`/sale/cash`, supports full settlement via Cash, Bank, or Mobile Wallet).
     - `Sale on Credit` → **Credit Sale** (`ادھار فروخت`), route ID `creditSale` preserved (`/sale/credit`).
     - `Cash From Customer` → **Receipt From Customer** (`گاہک سے وصولی`), route ID `cashReceipt` preserved (`/payments/cash-from-customer`).
     - `Cash Recovery` → **Customer Recovery** (`گاہک وصولی`), route ID `recovery24` preserved (`/reports/cash-recovery`).
     - `Cash Expenses` → **Expense Payment** (`اخراجات کی ادائیگی`), route ID `expenses` preserved (`/payments/cash-expenses`, supports cash and bank/online accounts).
   - Synced [PRD.md](file:///f:/Development/Softwares/Junaid%20POS%20System/PRD.md), [FORMULAS_AND_CALCULATIONS.md](file:///f:/Development/Softwares/Junaid%20POS%20System/FORMULAS_AND_CALCULATIONS.md), and [AGENTS.md](file:///f:/Development/Softwares/Junaid%20POS%20System/AGENTS.md).
2. **Separate Dual-Role Party Workflows (`partyReceipt` & `partyPayment`, 67 Total Routes / 65 Sidebar Items):**
   - Replaced `partyPay` with **`partyReceipt`** (`Receipt From Party` / `پارٹی سے وصولی`, `/payments/receipt-from-party`, types `['sale', 'clientAdvance', 'supplierRefund']`) and **`partyPayment`** (`Payment To Party` / `پارٹی کو ادائیگی`, `/payments/payment-to-party`, types `['purchase', 'supplierAdvance', 'clientRefund']`) in [domain.ts](file:///f:/Development/Softwares/Junaid%20POS%20System/shared/src/types/domain.ts), [routes.ts](file:///f:/Development/Softwares/Junaid%20POS%20System/shared/src/constants/routes.ts), and [trading.ts](file:///f:/Development/Softwares/Junaid%20POS%20System/shared/src/schemas/trading.ts).
   - Ordered `Payments / Receipts` menu: `Receipt From Customer` → `Payment To Customer` → `Payment To Supplier` → `Receipt From Supplier` → `Receipt From Party` → `Payment To Party` → `Payment To Staff` → `Expense Payment`.
   - Updated [App.tsx](file:///f:/Development/Softwares/Junaid%20POS%20System/frontend/src/app/App.tsx) (plus legacy redirect `#/payments/party` → `#/payments/receipt-from-party`), [PaymentsPage.tsx](file:///f:/Development/Softwares/Junaid%20POS%20System/frontend/src/features/payments/PaymentsPage.tsx) (explicit `Party Set-off` available from both Party pages), and [mockErpService.ts](file:///f:/Development/Softwares/Junaid%20POS%20System/frontend/src/mocks/mockErpService.ts) (directional history filtering excluding staff `OFF-` offsets, strict target/type separation, and RBAC permission check).
   - Bumped `DEMO_SCHEMA_VERSION` to `6` in [demoDb.ts](file:///f:/Development/Softwares/Junaid%20POS%20System/frontend/src/mocks/demoDb.ts) and added `migrateUserPrivileges` to safely expand legacy `partyPay` permissions into `['partyReceipt', 'partyPayment']` only for users that held `partyPay`.
3. **Independent Reconciliation & Party Acceptance Tests:**
   - Added [reconciliationAudit.test.tsx](file:///f:/Development/Softwares/Junaid%20POS%20System/frontend/src/tests/reconciliationAudit.test.tsx) validating exact numerical reconciliation (`Closing Stock = 5 units / Rs. 500`, `Net Sales = Rs. 450`, `Net COGS = Rs. 300`, `Gross/Net Profit = Rs. 150`, `Cash = Rs. 9,900`, `Customer Receivable = Rs. 150`, `Supplier Payable = Rs. 400`, `Assets = Rs. 10,550`, `Liabilities = Rs. 400`, `Equity + Profit = Rs. 10,150`, `TB diff = 0`, `BS diff = 0`), bank Paid Sale & Expense Payment, Day End date locking, historical as-of reports, dual-role Party Receipt vs Payment separation, explicit set-off, duplicate normalized phone detection, idempotency replay, backup/restore, and safe `partyPay` RBAC migration.

### Verification Results
- `npm.cmd run typecheck`: passed (`tsc --noEmit` & `tsc -b`, 0 errors).
- `npm.cmd run lint`: passed (`eslint .`, 0 errors).
- `npm.cmd test -- --run`: passed (**11 test files, 41 tests passing**, 0 failures).
- `npm.cmd run build`: passed (`tsc -b && vite build`, 0 errors).
- Playwright Browser Audit (`verify_final_layout.mjs` against `http://localhost:5173/`): passed (**296 / 296** checks across all **67** unique routes in EN LTR & UR RTL at `1366×768` & `1920×1080`, collapsed sidebar, and `/payments/party` redirect; `0` layout issues, `0` console errors, `0` page errors).
- Visually inspected EN & UR screenshots for Home (`1366×768`), `Paid Sale`, `Receipt From Party` (EN & UR), `Payment To Party`, `Expense Payment`, `Customer Recovery`, and `User Privileges`.
- Vite dev server remains active at `http://localhost:5173/`. Ready for owner acceptance before starting Phase B1 (Backend Domain & Security).

---

## Monochrome Cash Memo Invoice Integration & E2E Audit (2026-12-01)

### Summary of Changes
1. **Shared Cash Memo Data Model & Preparation (`shared/src/types/domain.ts`, `shared/src/calculations/trading.ts`, `frontend/src/mocks/mockErpService.ts`):**
   - Extended `TradeDocument` and `ReturnEvent` with `previousBalancePaisa` recorded at posting time for historical accuracy on reprints.
   - Extended `InvoicePrintData` and `prepareInvoicePrintData` to support all 5 document types (`paid_sale`, `credit_sale`, `purchase`, `sale_return`, `purchase_return`), unit-grouped `T. Qty` (`unitSummaries`), `T. Item` (`itemCount`), `lineDiscountPct`, `totalDiscountPaisa`, `previousBalancePaisa`, `outstandingBalancePaisa`, `paymentAccountCode`/`paymentAccountName`, `originalRef` for returns, and strict `changePaisa` guard (never classifying unpaid amounts as change returned).
2. **One Shared Monochrome Cash Memo Renderer (`frontend/src/lib/cashMemo.ts`, `frontend/src/components/common/CashMemoSheet.tsx`, `frontend/src/styles/globals.css`, `frontend/src/lib/reportExport.ts`):**
   - Replaced all card-style / red-header invoice templates with one traditional black-and-white Cash Memo layout across `80mm`, `A5`, and `A4` (`@media print` pagination with `table-header-group`, `break-inside: avoid`, and `rawDocument` print support).
   - 5-column item table (`Item Name`, `Rate`, `QTY`, `Dis%`, `Amount`), `T. Item` / `T. Qty` left summary, right financial summary, and mandatory `Contact for Billing Software: iSysware` / `+92 314 8843707` footer.
   - Added EN/UR `cashMemo` labels in `frontend/src/locales/en.json` and `frontend/src/locales/ur.json`.
3. **UI Integration (`TradeDocumentModal.tsx`, `PurchaseDocumentModal.tsx`, `InvoicePrintPage.tsx`, `SaleReturnPage.tsx`, `StockReturnPage.tsx`):**
   - Unified `TradeDocumentModal` / `PurchaseDocumentModal`, `InvoicePrintPage` (including `sale_return` and `purchase_return` batch/single preview & print), and return history `View / Print` actions in `SaleReturnPage` & `StockReturnPage`.
4. **Test Polyfill & Invoice Tests (`frontend/src/tests/setup.ts`, `frontend/src/tests/cashMemo.test.tsx`):**
   - Added Node v26+ `window.localStorage` in-memory fallback in `setup.ts`, resolving the 6 previously failing tests in `accountingReports.test.tsx` and `utilitiesE2e.test.tsx`.
   - Added `cashMemo.test.tsx` (3 tests) covering Paid Sale, Credit Sale, Sales Return, unit grouping, historical balances, and `80mm`/`A5`/`A4` output.

### Verification Results
- `npm.cmd run typecheck` & `npm.cmd run build`: passed (`tsc --noEmit`, `tsc -b && vite build`, 1911 modules, 0 errors).
- `npm.cmd run lint`: passed (`eslint .`, 0 errors).
- `npm.cmd test`: passed (**12 test files, 44 tests passing**, 0 failures), including `reconciliationAudit.test.tsx`, `accountingReports.test.tsx`, `utilitiesE2e.test.tsx`, `salesPayments.test.tsx`, `purchaseOpening.test.tsx`, `master.test.tsx`, `foundation.test.tsx`, and `cashMemo.test.tsx`.
- Live Playwright Edge QA (`http://localhost:5173/`): verified `80mm`, `A5`, and `A4` Cash Memo rendering (`rgb(255, 255, 255)` header, `rgb(0, 0, 0)` text, 5 columns, mandatory footer), `0` console errors, and `0` page errors; captured `cash_memo_80mm.png`, `cash_memo_A5.png`, and `cash_memo_A4.png`.
- Remaining blockers unchanged: `Pos System/Junaid_POS_Invoice_Design_Preview.html` & `v35` HTML not present on disk; `Jameel Noori Nastaleeq` font binary not installed on Windows host.

---

## Frontend Technical QA & Accounting Verification (2026-12-01)

### Bugs Identified & Fixed
1. **Customer Opening Payable Account Mapping (`frontend/src/mocks/mockErpService.ts` — High):**
   - `postOpeningContact` previously posted `roleView === 'customer'` opening payable to `2000` (Supplier AP) and promoted `contact.isSupplier = true`, causing `Customer Ledger` (`['1100', '2010']`) and `Customer Balances` to show zero payable.
   - Fixed to post Customer Opening Payable to `2010` (Client Advances Liability) without promoting `isSupplier`, Supplier Opening Receivable to `1110` (Supplier Advances Asset) without promoting `isCustomer`, and checked both `record.docs` and `record.journal` for duplicate opening prevention.
2. **Stock Report Damaged Sale Return Valuation Inflation (`shared/src/calculations/accounting.ts`, `frontend/src/features/reports/InventoryReportsPage.tsx` — High):**
   - `stockAtDate` treated `qtyChange === '0'` (`gte(0)`) on damaged sale return write-off movements (`kind: 'breakage'`, `qtyChange: '0'`, `costPaisa > 0`) as `+costPaisa`, inflating Stock Report value above FIFO layers and `1200` Inventory GL; also replaced `Math.round` with `Decimal.js` half-up rounding.
   - Extracted `computeProductStockAtDate` into `shared/src/calculations/accounting.ts` summing `costPaisa` only when `qty.gt(0)` and subtracting only when `qty.lt(0)`.
3. **Other Income Receivable Open AR Linkage (`shared/src/types/domain.ts`, `shared/src/calculations/accounting.ts`, `frontend/src/mocks/mockErpService.ts` — Medium):**
   - `postOtherIncome` (`receiptMode === 'receivable'`) previously debited `1100` without creating an open AR item, preventing collection in `Receipt From Customer` / `Party Set-off`.
   - Added `isOtherIncome?: boolean` on `TradeDocument`, created an open AR item (`isOtherIncome: true`, `kind: 'sale'`) in `postOtherIncome`, and excluded `isOtherIncome` from `listTradeDocuments` and `computeOpenDaySummary.salesCount`.
4. **Parent Expense Group `6000` Guard (`frontend/src/mocks/mockErpService.ts` — Low):**
   - Blocked `a.code === '6000'` and `PROTECTED_CONTROL_CODES` in `postPaymentBatch` expense validation.

### Verification Results
- `npm.cmd run lint`: passed (`eslint .`, 0 errors).
- `npm.cmd run build`: passed (`tsc --noEmit` & `tsc -b && vite build`, 1911 modules, 0 errors).
- `npm.cmd test`: passed (**13 test files, 47 tests passing**, 0 failures), including new `technicalQaAudit.test.tsx` (Controlled Accounting Scenario exact match + Batches 1–6) and Customer Opening Payable/Receivable regression in `reconciliationAudit.test.tsx`.
- Live Playwright Edge QA (`verify_qa_browser.mjs` against `http://localhost:5173/`): **67 / 67 routes** verified (`iSysware | Trading ERP`, `0` console errors, `0` page errors).
- Frontend technical QA complete; stopping prior to Backend (`B1`) / SQLite (`D1`) / Electron (`E1`) pending owner manual usability testing & approval.

---

## Bug Fix QA-002-002 — Stock Purchase Rate Validation (2026-12-01)

### Root Cause
- `purchaseLineInputSchema` (`shared/src/schemas/trading.ts`), `MockErpService.postPurchase` (`frontend/src/mocks/mockErpService.ts`), and `StockPurchasePage.tsx` only rejected negative purchase rates (`rate < 0`), permitting `rate = 0` on regular purchased quantities (`paidQty > 0`), creating unintended zero-cost FIFO layers.

### Fix Applied
- **Schema (`shared/src/schemas/trading.ts`):** Added `.superRefine` on `postPurchaseSchema` validating every line (`paidQty >= 0`, `bonusQty >= 0`, `paidQty + bonusQty > 0`, `ratePerEnteredUnit >= 0`, and requiring `ratePerEnteredUnit > 0` whenever `paidQty > 0` with `purchase.ratePositiveRequired`).
- **Service (`frontend/src/mocks/mockErpService.ts`):** Enforced `paidConv.baseQty.gt(0) && rateDec.lte(0)` rejection inside `postPurchase` before any doc, FIFO layer, movement, settlement, or journal creation (atomic rejection).
- **UI & Translations (`frontend/src/features/purchase/StockPurchasePage.tsx`, `en.json`, `ur.json`):**
  - Added `noValidate` on the purchase form so browser native popups never suppress custom validation.
  - Added live `lineRateErrors` / `liveRateError` computation so invalid purchase rates (`0` on regular `paidQty > 0` lines, or negative rates) trigger immediately on input without requiring clicking `Save Purchase`, and auto-clear when a valid rate `> 0` is entered.
  - Highlighted the invalid Purchase Rate field with a red border (`border-danger ring-1 ring-danger/40`, `rgb(185, 28, 28)`), added an inline message directly beneath the Purchase Rate input (`purchase.rateGreaterZeroShort` in EN/UR), and moved the `[role="alert"]` validation banner (`purchase.ratePositiveRequired` in EN/UR) above the fold directly below `Save Purchase` in Panel 2 (previously off-screen at the bottom of Panel 3).
- **Regression Tests (`frontend/src/tests/purchaseOpening.test.tsx`):** Added `QA-002-002` regression test covering zero rate, negative rate, negative/zero quantities, multi-item atomic rejection, zero side effects on rejected postings, valid cash/credit/partial/bonus purchases, authorized `foc_in`, live UI inline/banner error display + red border + auto-clear on entering a valid rate.

### Verification Results
- `npm.cmd run lint`: passed (`0` errors).
- `npm.cmd run build`: passed (`tsc --noEmit` & `tsc -b && vite build`, `1911` modules, `0` errors).
- `npm.cmd test`: passed (**13/13 test files, 48/48 tests passing**).
- Live Playwright Edge QA (`http://localhost:5173/#/purchase/new` at `1366×768`):
  - **English (`dir="ltr"`):** Verified live alert `"Purchase rate must be greater than zero for regular purchased items. Use the FOC option for free stock."` visible above the fold (`y = 706px`), inline `"Must be > 0 (use FOC)"`, red border `rgb(185, 28, 28)`, and automatic clearing (`0` alerts) on entering a positive rate (`purchase_rate_zero_en.png`).
  - **Urdu (`dir="rtl"`):** Verified live alert `"عام خریداری کی اشیاء کے لیے ریٹ صفر سے زیادہ ہونا ضروری ہے۔ مفت اسٹاک کے لیے FOC آپشن استعمال کریں۔"` visible above the fold (`y = 692.69px`), inline `"صفر سے زیادہ ضروری ہے (FOC استعمال کریں)"`, red border `rgb(185, 28, 28)`, and automatic clearing (`0` alerts / `0` inline errors) on entering `150` (`purchase_rate_zero_ur.png`).

---

## UI Improvements — Sidebar Branding & Supplier Invoice Dropdown (2026-12-01)

### Summary of Changes
1. **Sidebar Logo CSS Fix (`frontend/src/components/common/WorkspaceBrand.tsx`, `frontend/src/layouts/AppShell.tsx`, `frontend/src/styles/globals.css`):**
   - Removed the unwanted white rectangular background (`bg-white/95`), padding (`px-1.5 py-0.5`), and rounded rectangle (`rounded-[6px]`) from the inverse sidebar logo wrapper, replacing it with `.erp-sidebar-logo-container` (`background: transparent; padding: 0; border: 0; border-radius: 0; box-shadow: none;`).
   - Preserved `.erp-logo-unframed` (`object-fit: contain`) without cropping or modifying uploaded logos, sized `max-h-[40px] max-w-[40px]` when compact/collapsed and centered cleanly in `AppShell` expanded & collapsed states across both English LTR and Urdu RTL.
2. **Supplier Invoice No. Searchable Combobox & Duplicate Guard (`frontend/src/components/ui/combobox.tsx`, `frontend/src/features/purchase/StockPurchasePage.tsx`, `frontend/src/mocks/mockErpService.ts`, `frontend/src/locales/en.json`, `frontend/src/locales/ur.json`):**
   - Added `SearchInputCombobox` (Radix Popover portal anchored to input width, keyboard navigation, search filter, clear/toggle actions, and manual entry support) and shared `filterComboboxOptions` helper in `combobox.tsx`.
   - Updated `StockPurchasePage` (`lg:grid-cols-12` header row) to load existing purchase bills via `erpService.listTradeDocuments('purchase', { includeOpening: false })`, populate supplier-scoped `supplierInvoiceOptions` dynamically, clear `supplierRef` when switching suppliers, show contextual empty states, allow manual entry of new supplier invoice numbers, and warn/block + allow read-only modal preview when an existing invoice reference is selected without reposting or modifying accounting/FIFO/purchase rate rules.
   - Enforced atomic duplicate `supplierRef` rejection (`CONFLICT` / `'purchase.duplicateSupplierRef'`) per `(contactId, normalizedSupplierRef)` inside `MockErpService.postPurchase` (after idempotency replay checks, allowing blank refs and cross-supplier uniqueness).
3. **Regression Tests (`frontend/src/tests/foundation.test.tsx`, `frontend/src/tests/purchaseOpening.test.tsx`):**
   - Verified `.erp-sidebar-logo-container` & `.erp-logo-unframed` rendering in expanded/collapsed states.
   - Verified supplier-scoped dropdown loading, empty states, clearing on supplier switch, duplicate blocking (UI & service), manual new ref entry, and auto-generated `PUR-xxxx` internal refs while preserving `QA-002-002` purchase rate validation.

### Verification Results
- `npm.cmd run lint`: passed (`eslint .`, `0` errors).
- `npm.cmd run build`: passed (`tsc --noEmit` + `tsc -b && vite build`, `1911` modules).
- `npm.cmd test`: passed (**13 / 13** test files, **49 / 49** tests passing).
- Live Playwright Edge QA (`http://localhost:5173/` at `1366×768`): verified expanded/collapsed sidebar logo (`rgba(0, 0, 0, 0)` bg, `0px` padding/border, `none` shadow, `contain`, `ratioDiff: 0`, `clipsAside: false`) and `/purchase/new` supplier invoice combobox across English LTR and Urdu RTL (`0` console/page errors).

---

## Stock Purchase — Supplier-wise Automatic Invoice Reference (2026-12-01)

### Summary of Changes
1. **Shared Domain Model, Schema & Service Contract (`shared/src/types/domain.ts`, `shared/src/schemas/trading.ts`, `shared/src/calculations/trading.ts`, `shared/src/contracts/erpService.ts`):**
   - Added `supplierPurchaseRef?: string` on `TradeDocument` and `InvoicePrintData`, strictly separated from `supplierRef?: string` (actual external supplier-issued invoice number).
   - Exported `SupplierPurchaseReferenceEntry`, `SupplierPurchaseReferencesPayload`, and `formatSupplierPurchaseRef(supplierCode, seq)` (`<SUPPLIER_CODE>-0001`), and passed `supplierPurchaseRef` cleanly in `prepareInvoicePrintData` without mutating historical `supplierRef` values or `PUR-XXXX` numbering.
   - Added optional `useAutoSupplierRef?: boolean` on `postPurchaseSchema` (with validation forbidding combined `useAutoSupplierRef: true` + non-empty `supplierRef`) and declared `getSupplierPurchaseReferences(contactId)` on `IErpService`.
2. **Independent Supplier-wise Sequence & Atomic Reservation (`frontend/src/mocks/demoDb.ts`, `frontend/src/mocks/mockErpService.ts`):**
   - Added `counters.supplierPurchaseSeq: Record<string, number>` keyed by canonical `contact.id` (migrated safely in `migrateWorkspaceRecord` and cleared only on `resetDemoWorkspace` transaction reset).
   - Implemented `getSupplierPurchaseReferences(contactId)` (non-mutating peek for `suggestedRef` + supplier-scoped `previousRefs` tagged `'external'` vs `'system'`).
   - Updated `postPurchase` to detect duplicates against both `supplierRef` and `supplierPurchaseRef` for the same supplier (`CONFLICT` / `'purchase.duplicateSupplierRef'`), and atomically reserve/increment `supplierPurchaseSeq[supplier.id]` only upon successful posting when `useAutoSupplierRef` is true (`doc.supplierRef = ''`, `doc.supplierPurchaseRef = reservedRef`). Validation failures or cancelled forms leave sequences untouched.
3. **UI, Combobox, History, Print & Translations (`frontend/src/components/ui/combobox.tsx`, `frontend/src/features/purchase/StockPurchasePage.tsx`, `frontend/src/features/purchase/PurchaseHistoryPage.tsx`, `frontend/src/lib/cashMemo.ts`, `frontend/src/components/common/CashMemoSheet.tsx`, `frontend/src/locales/en.json`, `frontend/src/locales/ur.json`):**
   - Extended `ComboboxOption` with `badge` / `badgeVariant` and `SearchInputCombobox` with `activeBadge`, `selectOnAutoFocus`, and clean 2-row option rendering so long Urdu badges and reference codes never wrap mid-token.
   - `/purchase/new` auto-suggests the supplier's next available system reference (`Suggested · System Ref` at the top of the dropdown), lists previously used references marked `Already used` (`External · Already used` vs `System Ref · Already used`), refreshes on supplier change, supports optional manual external invoice entry, prevents duplicate submission, and preserves `QA-002-002` live purchase rate validation.
   - `PurchaseHistoryPage`, `buildCashMemoHtml`, and `CashMemoSheet` label external supplier invoices (`Ext Inv` / `Supplier Inv #`) separately from system-generated supplier references (`Sup Ref` / `Supplier Ref #`).
4. **Tests (`frontend/src/tests/purchaseOpening.test.tsx`):**
   - Expanded `Task 2` regression tests verifying independent supplier sequences, zero sequence consumption on preview/validation failure/Cancel, auto-ref assignment vs manual external ref entry, dropdown ordering and `Already used` markers, duplicate blocking across both ref types, and historical + auto-ref Cash Memo reprinting.

### Verification Results
- `npm.cmd run lint`: passed (`eslint .`, `0` errors).
- `npm.cmd run build`: passed (`tsc --noEmit` & `tsc -b && vite build`, `1911` modules).
- `npm.cmd test`: passed (**13 / 13** test files, **49 / 49** tests passing, including all 5 tests in `purchaseOpening.test.tsx`).
- Live Playwright Edge QA (`verify_supplier_auto_ref.cjs` against `http://localhost:5173/`): verified `C-003-0001` vs `C-001-0001` independent supplier sequences, `rate = 0` blocked without advancing sequence, posting `PUR-0002` reserving `C-003-0001` (`C-003-0002` suggested next), `Already used` warnings, `Purchase History` labels, Cash Memo preview, and English LTR + Urdu RTL layouts (`0` console/page errors).

---

## Final Frontend QA, Accounting Reconciliation & Release Readiness (2026-12-02)

### Summary of Changes
1. **i18n Key Parity & Leakage Fixes (`QA-FINAL-001`, `frontend/src/locales/en.json`, `ur.json`):**
   - Added all missing EN & UR translation keys identified by static `t()` scan (`purchase.returnReason`, `payments.transactionHistory`, `payments.selectContactPlaceholder`, `payments.expenseAccount`, `payments.insufficientFunds`, `cashMemo.cashMemoTitle`, `cashMemo.invNoShort`, `cashMemo.nameLabel`, `cashMemo.addressLabel`, `cashMemo.discShort`, `cashMemo.anyCharges`, `common.phone`, `common.email`, plus `saleReturn.soldQtyCol`, `saleReturn.returnDate`, `saleReturn.selectRefundAccount`, `purchaseReturn.returnDate`, `cashMemo.cashTendered`, `cashMemo.netPayment`).
2. **Central Narration Deduplication (`QA-FINAL-002`, `shared/src/calculations/accounting.ts`, `GeneralLedgerPage.tsx`, `DailyTransactionsPage.tsx`, `TradingReportsPage.tsx`):**
   - Added `composeLedgerNarration(...)` in `shared/src/calculations/accounting.ts` to deduplicate `·`-separated segments while keeping references, notes, and contact names intact.
3. **Return Modal Latest Voucher Selection & Labels (`QA-FINAL-003`, `004`, `005`, `SaleReturnPage.tsx`, `StockReturnPage.tsx`, `TradeDocumentModal.tsx`, `InvoicePrintPage.tsx`):**
   - Auto-opened newly created return vouchers (`returnId: res.data.id`) after submission in `SaleReturnPage` and `StockReturnPage`, sorted return registers and modal selector newest-first, switched `InvoicePrintPage` return preview default to the latest return, replaced supplier refund wording on `SaleReturnPage` with `saleReturn.selectRefundAccount`, and replaced `Purchase date` / `Purchased` headers on sales/purchase return screens with `Return Date` / `Sold Qty` / `Sale date`.
4. **Cash Tendered / Change / Net Payment Presentation (`QA-FINAL-006`, `frontend/src/lib/cashMemo.ts`, `frontend/src/features/sale/SaleEntryPage.tsx`):**
   - Updated `CashMemoLabels`, `getCashMemoSummaryRows`, and `SaleEntryPage` summary footer to clearly show `Cash Tendered`, `Change Returned`, and `Net Payment` when `changePaisa > 0`, while accounting continues to post only net retained cash (`paidPaisa`).
5. **Comprehensive Final QA Tests & Report (`frontend/src/tests/finalFrontendQa.test.tsx`, `FINAL_FRONTEND_QA_REPORT.md`):**
   - Added 6 Vitest suites covering `QA-FINAL-001`–`QA-FINAL-008`, clean isolated E2E accounting & FIFO reconciliation (TB/BS `0` diff), and real `ExcelJS` XLSX + raw UTF-8 BOM CSV `Papa.parse` read-back verification.
   - Documented `QA-FINAL-009` historical IndexedDB records (`PUR-0018`, `OB-0009-CR`, `PUR-0017`) and full QA audit in `FINAL_FRONTEND_QA_REPORT.md`.

### Verification Results
- `node audit_i18n.cjs`: `MISSING_EN: []`, `MISSING_UR: []`.
- `npm.cmd run lint`: passed (`eslint .`, exit `0`).
- `npm.cmd run build`: passed (`@isysware/shared tsc --noEmit` + `@isysware/frontend tsc -b && vite build`, `1911` modules, exit `0`).
- `npm.cmd test`: passed (**14 / 14** test files, **55 / 55** tests passing, exit `0`).
- Live Playwright Edge QA (`verify_final_qa_browser.mjs` against `http://localhost:5173/` at `1366×768`): verified all **67 / 67** English routes + **67 / 67** Urdu RTL routes (`enFailures: []`, `urFailures: []`, `hasReturnDate: true`, `hasPurchaseDateLeak: false`, `hasDupInCb: false`, `persistedDir: "rtl"`, `consoleErrors: []`, `pageErrors: []`).

---

## Batch B0.2 — Permanent Mock Business Data Removal & Clean Frontend Initialization (2026-12-02)
- **Pre-Cleanup Recoverable Backup:** Exported pre-cleanup snapshot to `Backups/pre_b02_demo_workspace_backup.json` (`29,497` bytes, verified readable with `format: "isysware-demo-backup-v1"`, `schemaVersion: 6`, SHA-256 checksum, and all sample records intact) and verified git exclusion via `.gitignore` (`Backups/`).
- **Removed Runtime Mock Data & Auto-Seeding:**
  - Cleared `Sample Bartan House` / `نمونہ برتن ہاؤس`, invented company profile fields, `C-001`–`C-003`, `EMP-001` Bilal, `BT-101`–`BT-108`, `OPEN-001`, `PUR-0001` (`KMT-8821`), 6 FIFO layers, linked journals/movements/settlements, and `usr_cashier_demo` from `frontend/src/mocks/demoDb.ts`.
  - `createInitialDemoWorkspace()` initializes strictly `businessName: 'iSysware Trading ERP'`, `DEFAULT_COA` (`31` accounts at `balancePaisa: 0`), empty business arrays, zeroed sequence counters, and minimal temporary dev owner record.
  - Updated `migrateWorkspaceRecord` missing-array fallbacks to `[]` and removed sample-restoration wording in `frontend/src/locales/en.json` and `frontend/src/locales/ur.json` (`Reset Workspace to Empty State`).
  - Removed sample `cashier / demo123` login preset from `frontend/src/features/auth/LoginPage.tsx` and gated the temporary local dev owner hint behind `allowTempDevHint` (`DEV || MODE === 'test'`).
  - Parameterized `getLocalIsoDate(tz?)` in `frontend/src/lib/date.ts` and replaced hardcoded `'2026-04-06'` fallbacks across 7 feature pages (`OpeningBalancesPage`, `PaymentsPage`, `PurchaseHistoryPage`, `StockEventsPage`, `StockPurchasePage`, `SaleEntryPage`, `SaleHistoryPage`).
- **Test Fixture Isolation & Cleanup Tests:**
  - Created `frontend/src/tests/testFixtures.ts` containing `createSampleTestWorkspaceRecord()` and `seedTestSampleWorkspace()` strictly inside `frontend/src/tests/` and updated existing regression suites to seed explicitly inside test lifecycle hooks.
  - Added `frontend/src/tests/mockDataCleanup.test.tsx` (3 tests) proving zero-data initialization, `DEFAULT_COA` balance=0 reconciliation across TB/P&L/BS, cashier rejection, persistence across restart/migration, clean `mode: 'all'` reset, and empty-state EN/UR rendering across 13 screens.
- **Verification Results (Post-Final Edit):**
  - `node ".../scratch/audit_i18n.cjs"`: `MISSING_EN: []`, `MISSING_UR: []`.
  - `npm.cmd run lint`: passed (`eslint .`, exit `0`).
  - `npm.cmd run build`: passed (`@isysware/shared tsc --noEmit` + `@isysware/frontend tsc -b && vite build`, `1911` modules built in `11.88s`, exit `0`).
  - `npm.cmd test`: passed (**15 / 15** test files, **58 / 58** tests passing in `78.58s`, exit `0`).
  - Live Edge clean-init check (`verify_clean_init_browser.mjs` against `http://localhost:5173/`): verified `loginHasCashierHint: false`, `homeH1: "iSysware Trading ERP"`, `67 / 67` EN routes, `67 / 67` UR routes, reload persistence (`persistedCusVisible: true`), clean reset (`resetClearedReal: true`, `resetStillHasSample: false`), and zero console/page errors.
### Final Browser Workspace Cleanup Addendum (`2026-12-02`)
- **Reset & SKU Preview Defect Fixes:**
  - `frontend/src/mocks/mockErpService.ts`: Fixed `resetDemoWorkspace` so `mode === 'all'` clears legacy/sample company branding (`Sample Bartan House` -> `iSysware Trading ERP`), non-owner users, active & inactive business records, and sequence counters (`skuSeq: 100`), preserving only UI language/timezone/print preferences (while keeping `record.settings`/`users`/masters strictly in `mode === 'transactions'`).
  - `frontend/src/features/master/ProductsPage.tsx`: Fixed hardcoded initial reduce accumulator `108` -> `100` so empty product catalogs preview `BT-101` instead of `BT-109`.
  - `frontend/src/locales/en.json` & `ur.json`: Updated `utilities.confirmFullResetDesc` to match full reset behavior.
- **Post-Fix Verification (Exit `0`):**
  - `node ".../scratch/audit_i18n.cjs"`: `MISSING_EN: []`, `MISSING_UR: []`.
  - `npm.cmd run lint`: Exit `0`.
  - `npm.cmd run build`: Exit `0` (`1911` modules built in `13.89s`).
  - `npm.cmd test`: **15 / 15 test files passed, 59 / 59 tests passed** (`78.50s`), including new full-reset & `BT-101` test in `frontend/src/tests/mockDataCleanup.test.tsx`.
  - Live headless Edge verification (`verify_clean_init_browser.mjs` against `http://localhost:5173/`): confirmed `initialProductSku: "BT-101"`, `homeH1AfterReset: "iSysware Trading ERP"`, `companyNameAfterReset: "iSysware Trading ERP"`, `resetProductSku: "BT-101"`, `67 / 67` EN & `67 / 67` UR routes clean, `0` console/page errors.
  - Chrome DevTools inspection attempt against owner Chrome (`http://localhost:5173`) returned `DevToolsActivePort` missing (`ENOENT`); owner-side browser reload/reset or DevTools IndexedDB clear instructions updated in `MOCK_DATA_CLEANUP_REPORT.md`.


---

## Batch B1 — Backend Foundation, Authentication, Security & Architecture (2026-12-02)

### Workspace Alignment & Database Safety
- Aligned the canonical frontend (`frontend/`), shared (`shared/`), HTML reference (`Pos System/`), and foundation docs from `C:\Users\u ser\Downloads\Junaid POS System\Junaid POS System` into `E:\Projects\Crockery Store\` alongside `backend/`, preserving the original Downloads directory and `backend/.git` history/remotes completely untouched.
- Created recoverable local backup `Backups/pre_b1_backup_20261202/` including a verified `VACUUM INTO` SQLite snapshot (`erp_pre_b1.db`, `PRAGMA integrity_check = ok`) and full backend source/config/legacy migration archive.
- Installed `zod@^3.24.1` in `backend/` and pinned `backend/tsconfig.json` & `backend/jest.config.js` to resolve `zod` and `decimal.js` uniformly across `backend/src` and `../shared/src`.
- Corrected Prisma SQLite migration history: replaced stale PostgreSQL `migration_lock.toml` / `SERIAL` DDL with clean SQLite migration `backend/prisma/migrations/20261202141351_b1_foundation/migration.sql` (including SQLite partial unique index `User_single_protected_owner_idx` and `AuditLog` append-only triggers).

### Implemented Scope (`backend/src/`)
- **Prisma Schema & SQLite Layer (`schema.prisma`, `lib/prisma.ts`, `config/env.ts`):** Added `WorkspaceConfig`, `User`, `UserPermission`, `AuthSession`, `AuditLog`, `IdempotencyRecord`, `SequenceCounter`, and `SystemMetadata`; enforced `WAL`, `synchronous = FULL`, `foreign_keys = ON`, `busy_timeout = 5000`; initialized neutral system config (`iSysware Trading ERP`, `isOwnerInitialized: false`) with zero mock business records.
- **Common Security, Precision & Transactions (`common/`):** Implemented `node:crypto` `scrypt` password hashing + `timingSafeEqual` + dummy-hash timing defense; explicit `HS256` JWT issuance/verification; recursive audit/log secret redaction; Zod request validation middleware; shared `@isysware/shared` `Decimal.js`/paisa/FIFO/unit helpers + `assertSafePaisa` + `assertBalancedJournalLines`; serialized `runInTransaction`, `executeIdempotentCommand`, `allocateNextSequence`, and `assertOpenBusinessDate`.
- **Auth, RBAC, Audit & System Modules (`modules/`):** Implemented `GET/POST /api/auth/*` (`setup-status`, `setup-owner`, rate-limited `login`, `me`, `logout`, `check-route`), owner-only `GET/POST/PUT /api/users` & `PUT /api/users/:id/privileges` & `GET /api/permissions/catalog`, owner-only read-only `GET /api/audit`, and `GET /api/system/bootstrap` / `GET /api/system/settings` / `PUT /api/system/language` / `PUT /api/system/company`, plus live `/health` & `/api/health`.

### Verification Summary
- **Backend (`backend/`):** `npm.cmd run typecheck` (`0`), `npm.cmd run lint` (`0`), `npm.cmd run build` (`0`), `npx.cmd prisma validate` (`0`), `npx.cmd prisma migrate status` (`0`), `npm.cmd test` (**9 / 9 test suites, 31 / 31 tests passed** against isolated `os.tmpdir()` SQLite databases), and production `dist/backend/src/server.js` smoke check (`200` on `/api/health`, `/api/system/bootstrap`, `/docs/`, `PRAGMA integrity_check = ok`, `0` mock business rows).
- **Shared + Frontend (`E:\Projects\Crockery Store`):** `npm.cmd ci` (`0`), `npm.cmd run typecheck` (`0`), `npm.cmd run lint` (`0`), `npm.cmd run build` (`0`, `1911` modules), `npm.cmd test` (**15 / 15 files, 59 / 59 tests passed**).
- **Documentation Added/Updated:** [BACKEND_ARCHITECTURE.md](file:///e:/Projects/Crockery%20Store/BACKEND_ARCHITECTURE.md), [B1_BACKEND_QA_REPORT.md](file:///e:/Projects/Crockery%20Store/B1_BACKEND_QA_REPORT.md), [MOCK_DATA_REMOVAL_TRACKER.md](file:///e:/Projects/Crockery%20Store/MOCK_DATA_REMOVAL_TRACKER.md), [backend/README.md](file:///e:/Projects/Crockery%20Store/backend/README.md), and [README.md](file:///e:/Projects/Crockery%20Store/README.md).
- **Next Batch (Awaiting Owner Authorization):** **Prompt 02 — D1** (Complete ERP SQLite schema, 31 default Chart of Accounts at `0` balance, and domain repositories).

---

## Batch D1 — Complete SQLite Database Architecture, Schema, Migrations & Data Integrity (2026-12-03)

### Pre-D1 Backup & Migration
- Created consistent pre-D1 SQLite backup `Backups/pre_d1_backup_20261203/erp_pre_d1.db` via `VACUUM INTO` (`PRAGMA integrity_check = ok`) and archived `prisma/schema.prisma` + `prisma/migrations`.
- Extended `backend/prisma/schema.prisma` with all 20 new ERP domain tables alongside the 8 preserved B1 tables (`29` SQLite tables total including `_prisma_migrations`, `102` indexes, `13` triggers, `0` views).
- Generated and verified versioned migration `backend/prisma/migrations/20261203080054_d1_erp_schema/migration.sql` on both an isolated B1-to-D1 upgrade copy and a fresh database before deploying to `backend/prisma/erp.db`.
- Recreated `User_single_protected_owner_idx` after Prisma's `User` table reconstruction and added per-supplier purchase ref partial unique indexes (`TradeDocument_supplier_ext_ref_uq`, `TradeDocument_supplier_sys_ref_uq`) plus SQLite triggers for `JournalEntry` `DRAFT -> POSTED` balance enforcement, `JournalLine` validation/immutability, `Product` non-negative prices, `FifoLayer` non-negative values, and `SettlementRecord` positive amounts.

### Precision, Initialization & Helpers
- Mapped all `*Paisa` monetary columns to Prisma **`BigInt`** (64-bit SQLite `INTEGER`) with validated `toDbPaisa`, `fromDbPaisa`, and `sumBigIntPaisa` helpers in `backend/src/common/precision/money.ts` (`±100_000_000_000_000` safe bounds), and lossless decimal `TEXT` strings for quantities/rates/factors.
- Added `createPostedJournalEntry()` (`DRAFT -> lines -> POSTED` lifecycle inside `prisma.$transaction`) in `backend/src/common/transactions/transactionManager.ts`.
- Updated `ensureSystemInitialized()` in `backend/src/lib/prisma.ts` to idempotently initialize strictly the 31 tax-free `DEFAULT_COA` accounts (`6000` parent group header non-postable, 30 leaf accounts postable, `0` balances), default `UnitSetting` (`mode: 'all'`, 36 `ALL_UNITS`), and 9 initial `SequenceCounter` keys (`product_sku: 100` -> `BT-101`), with zero mock business records and without overwriting existing `WorkspaceConfig` or users.

### Verification Summary
- **Backend (`backend/`):** `npx.cmd prisma validate` (`0`), `npx.cmd prisma migrate deploy` (`0`), `npx.cmd prisma migrate status` (`0`), `npm.cmd run typecheck` (`0`), `npm.cmd run lint` (`0`), `npm.cmd run build` (`0`), `npm.cmd test` (**11 / 11 suites, 37 / 37 tests passed** including new `d1Database.test.ts` and `d1UpgradeAndBackup.test.ts`), and compiled server smoke check (`200` on `/api/health`, `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = []`).
- **Shared + Frontend (`E:\Projects\Crockery Store`):** `npm.cmd run typecheck` (`0`), `npm.cmd run lint` (`0`), `npm.cmd run build` (`0`, `1911` modules), `npm.cmd test` (**15 / 15 files, 59 / 59 tests passed**).
- **Documentation Added/Updated:** [DATABASE_SCHEMA.md](file:///e:/Projects/Crockery%20Store/DATABASE_SCHEMA.md), [DATABASE_RELATIONSHIPS.md](file:///e:/Projects/Crockery%20Store/DATABASE_RELATIONSHIPS.md), [REPORT_DATA_SOURCE_MAP.md](file:///e:/Projects/Crockery%20Store/REPORT_DATA_SOURCE_MAP.md), [D1_DATABASE_QA_REPORT.md](file:///e:/Projects/Crockery%20Store/D1_DATABASE_QA_REPORT.md), and [MOCK_DATA_REMOVAL_TRACKER.md](file:///e:/Projects/Crockery%20Store/MOCK_DATA_REMOVAL_TRACKER.md).
- **Next Batch (Awaiting Owner Authorization):** **Prompt 03 — B2: Masters & Opening Balances**.

---

## Batch B2 — Master Accounts, Products, Units, Bulk Import & Opening Balances (2026-12-03)

### Pre-B2 Backup & Trigger Hardening
- Created consistent pre-B2 SQLite backup `Backups/pre_b2_backup_20261203/erp_pre_b2.db` via `VACUUM INTO` (`PRAGMA integrity_check = ok`).
- Added migration `backend/prisma/migrations/20261203084000_b2_journal_immutability/migration.sql` introducing trigger `JournalEntry_prevent_posted_mutation` (`14` SQLite triggers total) to block reverting `POSTED`/`REVERSED` journal entries to `DRAFT` or mutating financial header metadata while preserving `POSTED -> REVERSED`.
- Hardened `assertOpenBusinessDate` in `backend/src/common/transactions/transactionManager.ts` to also reject posting on dates locked by `DayClosing`.

### Implemented Business Modules (`backend/src/modules/`)
- **Contacts (`contacts/`):** `GET/POST/PUT/PATCH/DELETE /api/contacts` with Pakistani phone normalization (`03XXXXXXXXX`), `C-001+` auto-codes, canonical single-contact dual-role confirmation (`needs_dual_role_confirmation`), and `hasActivity`/ledger delete guards.
- **Employees (`employees/`):** `GET/POST/PUT/PATCH/DELETE /api/employees` with `EMP-001+` auto-codes, salary config without auto-journals, and `User.linkedEmployeeId` delete protection.
- **Units (`units/`):** `GET/PUT /api/units` preserving 36 `ALL_UNITS` and blocking disabling any unit actively used by a product.
- **Products & Bulk Import (`products/`):** `GET/POST/PUT/PATCH/DELETE /api/products` and `POST /api/products/bulk-import` with `BT-101+` SKU numbering, unique barcode enforcement, immutable base `unit`/`measureCategory`, single-count `packRatios`, and atomic all-or-nothing bulk import (`openingQty > 0` creating `FifoLayer` + `InventoryMovement` + `Opening` journal `Dr 1200 / Cr 3000`).
- **Chart of Accounts (`accounts/`):** `GET/POST/PUT /api/accounts` deriving `balancePaisa` from `POSTED` journal lines, protecting `isProtectedControl` accounts & `'6000'` header, locking classification on edit, and blocking deactivation with non-zero balance.
- **Opening Balances (`opening-balances/`):** `GET /api/opening-balances`, `POST /contact`, `POST /stock`, `POST /cash` supporting Customer (`1100`/`2010`), Supplier (`2000`/`1110`), Dual-role Party (no silent netting), fractional Stock (`1.125 Kg` FIFO + `Dr 1200 / Cr 3000`), and Cash/Bank (`Dr <account> / Cr 3000`).

### Verification Summary
- **Backend (`backend/`):** `npm.cmd test` (**13 / 13 suites, 45 / 45 tests passed** including `b2Masters.test.ts` and `b2OpeningReconciliation.test.ts`), `npm.cmd run typecheck` (`0`), `npm.cmd run lint` (`0`), `npm.cmd run build` (`0`), `npx.cmd prisma validate` (`0`).
- **Shared + Frontend (`E:\Projects\Crockery Store`):** `npm.cmd run typecheck` (`0`), `npm.cmd run lint` (`0`), `npm.cmd run build` (`0`, `1911` modules), `npm.cmd test` (**15 / 15 files, 59 / 59 tests passed**).
- **Dev DB Status:** `20261203084000_b2_journal_immutability` deployed cleanly to live `backend/prisma/erp.db` (`npx.cmd prisma migrate deploy` -> `exit 0`, `npx.cmd prisma migrate status` -> `Database schema is up to date!`, `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = []`, `14` triggers verified, `contacts: 0, employees: 0, products: 0, journals: 0, movements: 0, coa: 31, sequences: 9, unitSettings: 1, workspaceConfig: 1`, live compiled server smoke test `SMOKE_HEALTH=200 SMOKE_BOOTSTRAP=200`).
- **Documentation Added/Updated:** [B2_MASTERS_OPENING_QA_REPORT.md](file:///e:/Projects/Crockery%20Store/B2_MASTERS_OPENING_QA_REPORT.md), [DATABASE_SCHEMA.md](file:///e:/Projects/Crockery%20Store/DATABASE_SCHEMA.md), [BACKEND_ARCHITECTURE.md](file:///e:/Projects/Crockery%20Store/BACKEND_ARCHITECTURE.md), [MOCK_DATA_REMOVAL_TRACKER.md](file:///e:/Projects/Crockery%20Store/MOCK_DATA_REMOVAL_TRACKER.md).
- **Next Batch (Awaiting Owner Authorization):** **Prompt 04 — B3: Purchases, Stock Returns, Stock Events (FOC/Expiry/Breakage) & Sales**.

---

## Batch B3, B4 & B5 — Purchases, FIFO Inventory, Sales, COGS, Payments & Accounting (2026-12-03)

### Implemented Backend Modules (`backend/src/modules/`)
- **B3 Purchases & Inventory (`inventory/`, `purchases/`):** Pre-B3 backup (`Backups/pre_b3_backup_20261203/erp_pre_b3.db`); FIFO engine (`consumeFifoLayers`, `consumeSpecificFifoLayer`); `/api/inventory/*` (`summary`, `movements`, `layers`, `events` for `foc_in`/`expiry`/`breakage`); `/api/purchases/*` (Credit/Partial/Cash/Bank purchases, `supplier-refs`, `returns` with `Debit note` & `Refund` settlement).
- **B4 Sales, Returns & COGS (`sales/`):** Pre-B4 backup (`Backups/pre_b4_backup_20261203/erp_pre_b4.db`); `/api/sales/*` (Paid/Credit/Partial/Retail `4000`/Wholesale `4010`/Other Charges `4100`/Cash Tendered & Change/Inline Customer/FIFO COGS `Dr 5000 / Cr 1200`, Resellable proportional cost restoration, Damaged `6020 Stock Loss` returns).
- **B5 Payments, Staff, Expenses & Vouchers (`payments/`, `vouchers/`):** Pre-B5 backup (`Backups/pre_b5_backup_20261203/erp_pre_b5.db`); `/api/payments/*` (`open-items`, `contact-balances`, `staff-balances`, `salary-accruals`, `expenses`, `settlements`, `journals`, `batch`, `party-setoff`, `advance-offset`); `/api/vouchers/*` (`JV`/`CPV`/`CRV`/`BPV`/`BRV`, `transfer`, `other-income`, `capital-contribution`, `/:id/reverse`).

### Verification Summary
- **Backend (`backend/`):** `npm.cmd test` (**22 / 22 suites, 64 / 64 tests passed**), `typecheck` (`0`), `lint` (`0`), `build` (`0`), `prisma validate` (`0`), `prisma migrate status` (`Database schema is up to date!`).
- **Live Dev DB (`backend/prisma/erp.db`):** `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = []`, `14` triggers verified, zero mock business records (`contacts: 0, employees: 0, products: 0, docs: 0, journals: 0, settlements: 0, expenses: 0, salaries: 0, coa: 31`), compiled server smoke test (`SMOKE_HEALTH=200 SMOKE_BOOTSTRAP=200`).
- **Shared + Frontend (`E:\Projects\Crockery Store`):** **15 / 15 test files, 59 / 59 tests passed** (`123 / 123` combined tests).
- **Documentation Added/Updated:** [B3_PURCHASES_INVENTORY_QA_REPORT.md](file:///e:/Projects/Crockery%20Store/B3_PURCHASES_INVENTORY_QA_REPORT.md), [B4_SALES_RETURNS_QA_REPORT.md](file:///e:/Projects/Crockery%20Store/B4_SALES_RETURNS_QA_REPORT.md), [B5_PAYMENTS_ACCOUNTING_QA_REPORT.md](file:///e:/Projects/Crockery%20Store/B5_PAYMENTS_ACCOUNTING_QA_REPORT.md), [BACKEND_ARCHITECTURE.md](file:///e:/Projects/Crockery%20Store/BACKEND_ARCHITECTURE.md), [REPORT_DATA_SOURCE_MAP.md](file:///e:/Projects/Crockery%20Store/REPORT_DATA_SOURCE_MAP.md), [MOCK_DATA_REMOVAL_TRACKER.md](file:///e:/Projects/Crockery%20Store/MOCK_DATA_REMOVAL_TRACKER.md), [backend/README.md](file:///e:/Projects/Crockery%20Store/backend/README.md).
- **Next Batch (Awaiting Owner Authorization):** **Prompt 07 — B6: Reporting & Ledgers**.

---

## Batch B6 — Reporting, Ledgers & Financial Reconciliation (2026-12-03)
- Created pre-B6 SQLite backup `Backups/pre_b6_backup_20261203/erp_pre_b6.db` via `VACUUM INTO` (`PRAGMA integrity_check = ok`).
- Fixed journal status filter (`status: { in: ['POSTED', 'REVERSED'] }`) across `accounts.service.ts`, `payments.service.ts`, `vouchers.service.ts`, and `reports.service.ts` so historical as-of-date reports and controlled reversals (`REV-XXXX`) include both original and compensating entries accurately.
- Implemented `backend/src/modules/reports/` (`reports.service.ts`, `reports.routes.ts`, mounted at `/api/reports` in `app.ts`) covering all 16 read-only snapshot-consistent reporting endpoints reusing `@isysware/shared`.
- Added `backend/tests/b6ReportsReconciliation.test.ts`, `backend/tests/b6HistoricalReversalsAndSecurity.test.ts`, and `backend/tests/b6AcceptanceGaps.test.ts` verifying Scenario A (`Rs. 171,900`), Scenario D (`Assets 302,000`, `Profit 1,000`, `TB 303,900`, `0` subledger diffs), Scenario F (Employee Salary & Advance), Scenario G (Day 1 before Day 2 reversal), Scenario I (cross-month historical filters & concurrent read/write consistency), Scenario J (Empty DB), and report RBAC.
- Targeted Final B6 Verification passed: **25 / 25 backend suites (69 / 69 tests)** + **15 / 15 frontend files (59 / 59 tests)** = **128 / 128 combined tests**, `typecheck`/`lint`/`build`/`prisma validate`/`prisma migrate status` (`0`), `PRAGMA integrity_check = ok`, `14` triggers, zero mock business data, and compiled server `/api/health = 200`. **B6 COMPLETED AND VERIFIED**.
- Documented in [B6_REPORTING_LEDGERS_QA_REPORT.md](file:///e:/Projects/Crockery%20Store/B6_REPORTING_LEDGERS_QA_REPORT.md), [BACKEND_ARCHITECTURE.md](file:///e:/Projects/Crockery%20Store/BACKEND_ARCHITECTURE.md), [MOCK_DATA_REMOVAL_TRACKER.md](file:///e:/Projects/Crockery%20Store/MOCK_DATA_REMOVAL_TRACKER.md), and [backend/README.md](file:///e:/Projects/Crockery%20Store/backend/README.md).
- **Next Batch (Awaiting Owner Authorization):** **Prompt 08 — B7: Utilities, Day End, Backup & Restore** (completed below).

---

## Batch B7 — Utilities, Day End, Backup & Restore (2026-12-03)
- Created pre-B7 SQLite backup `Backups/pre_b7_backup_20261203/erp_pre_b7.db` (`589,824` bytes, `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = []`).
- Added forward-only migration `20261203190000_b7_day_end_cash_reconciliation` (`DayClosing` cash count/variance columns and `DayClosingAccount` actual/variance columns) and deployed cleanly (`4` migrations up to date).
- Implemented `backend/src/modules/day-end/` (`GET /api/day-end`, `GET /api/day-end/history`, `POST /api/day-end/close`) reusing `computeOpenDaySummary`, enforcing physical cash variance reasons without auto-journals, closed-date locking, and concurrent serialization.
- Implemented `backend/src/modules/backup/` (`GET /api/backups/history`, `GET/PUT /api/backups/preferences`, `POST /api/backups`, `GET /api/backups/:id/download`, `POST /api/backups/restore/validate`, `POST /api/backups/restore`) using `VACUUM INTO`, SHA-256 checksums, SQLite integrity/FK/schema/owner checks, pre-restore safety backups, maintenance mode, deterministic rollback on failure, and post-restore session revocation + `tokenVersion` bump.
- Fixed `/api/sales/returns` `date` pass-through in `sales.routes.ts` and added `runConsistentRead` RW snapshot gate in `transactionManager.ts` for deterministic multi-query report snapshots.
- Added `backend/tests/b7DayEndBackupRestore.test.ts` and `backend/tests/b7JournalAndSnapshotGates.test.ts`: **27 / 27 backend suites (75 / 75 tests)** passed, `typecheck`/`lint`/`build`/`prisma validate`/`prisma migrate status` (`0`), `PRAGMA integrity_check = ok`, `14` triggers, zero mock business data, and compiled server `SMOKE_HEALTH=200 SMOKE_BOOTSTRAP=200`. **B7 COMPLETED AND VERIFIED**.
- Documented in [B7_UTILITIES_DAY_END_BACKUP_QA_REPORT.md](file:///e:/Projects/Crockery%20Store/B7_UTILITIES_DAY_END_BACKUP_QA_REPORT.md).
- **Next Batch (Awaiting Owner Authorization):** **Prompt 09 — I1: Frontend-Backend Integration & Complete Runtime Mock Service Removal**.

---

## Batch I1 — Frontend-Backend Integration & Runtime Mock Service Removal (2026-12-03)
- Workspace on this PC is `D:\hammad\Junaid-POS-System`. No developer database existed here; `backend/prisma/erp.db` was created empty with `prisma migrate deploy` and a verified copy kept at `backend/prisma/backups/pre-I1-2026-12-03-erp.db` (taken partway through the batch; database empty and byte-identical before and after testing).
- Frontend now talks only to the local backend: new `frontend/src/services/apiClient.ts` and `httpErpService.ts`; `erpService.ts` constructs only the HTTP adapter (no mock, no fallback). The IndexedDB mock remains solely as a vitest test double via `vi.mock` in `frontend/src/tests/setup.ts`.
- Added first-run Owner setup screen, backend-unavailable screen with Retry, session-expiry handling; removed demo credentials hint and defaults; reworked Data Backup page for real SQLite backup files (download, restore from history or file, forced re-login, real data path shown); Reset Test Data hides destructive actions on the real database; EN/UR texts added and demo wording corrected.
- Shared contract: `requiresOwnerSetup`, `setupOwner`, `downloadBackupFile`, `restoreBackup`, `ownerSetupSchema`, backup storage paths.
- Backend fixes from the contract audit: page-aligned read permissions (`common/security/readAccess.ts`), `req.validatedQuery` for query flags, `GET /api/sales/last-rates`, `lastPurchaseRate` in inventory summary, refund settlement kinds, one automatic backup per business date, backup history preserved across restore, restore-only large body limit, CORS exposed headers. No migration added or edited.
- UI defects fixed: sale price type carried over between Credit Sale and Paid Sale; denied screens mounted briefly before redirect.
- Tests added: `backend/tests/i1IntegrationContract.test.ts`, `frontend/src/tests/httpErpService.test.ts`, `frontend/src/tests/exportSafety.test.ts`, `frontend/src/integration/scenarioA.itest.ts` (`npm run test:integration`), `frontend/e2e/scenarioA.e2e.mjs` (real browser).
- Verification: backend **28 / 28 suites, 82 / 82 tests**; frontend **17 / 17 files, 74 / 74 tests**; integration **7 / 7**; browser Scenario A **29 / 29 steps, 73 / 73 figures, 0 console errors, 0 failed requests** (Assets 302,000, Net Profit 1,000, TB 303,900, stock 6 pcs); typecheck / lint / build / `prisma validate` / `prisma migrate status` all `0`; dev DB `integrity_check = ok`, `foreign_key_check = []`; production bundle contains no mock code, demo credentials or external URLs. **I1 COMPLETED AND VERIFIED**.
- Open items carried forward: reports are computed in the renderer from backend lists (not `/api/reports/*`); sales list exposes cost to users without Profit access; backend prose errors untranslated in Urdu; Jameel Noori Nastaleeq not installed on this PC; Print/PDF not exercised in the browser run.
- Documented in `I1_FRONTEND_BACKEND_INTEGRATION_QA_REPORT.md`; evidence in `qa-evidence/I1/`.
- **Next Batch:** **Prompt 10 — QA: Complete Application, Financial & Security Verification**.


## QA — Complete application, financial and security verification (2026-12-03)

Scope: Prompt 10. Verification of the integrated frontend + backend on isolated SQLite databases. No Electron, installer, push, redesign or development-database reset.

Fixed during QA:
- Forward-only migration `20261203230000_qa_journal_reversal_hardening`: a journal becomes REVERSED only when its posted compensating entry exists, no other header field may change, one reversal per journal (unique index). Applied to the development database with `prisma migrate deploy` after a verified backup (`backend/prisma/backups/pre-QA-2026-12-03-erp.db`).
- Cost and profit removed from sales, sale-return and sales-report responses for users without Profit & Loss; ledger balances withheld from entry-only users (cash/bank balances stay); dashboard endpoint requires a reporting page (`backend/src/common/security/sensitiveData.ts`).
- Restore upload body parsed only after the Owner check; oversized requests answer 413 instead of 500; `/docs` not served in production.
- List endpoints hold the shared read lock for the whole GET request (`backend/src/middleware/consistentRead.ts`).
- Test helper `backend/tests/helpers/testDb.ts` retries on Windows file locks.

Tests added: `backend/tests/qaGapClosure.test.ts` (10), `backend/tests/qaVoucherTypes.test.ts` (1), `frontend/src/integration/productionHardening.itest.ts` (4); browser run gained an offline blocker, print/PDF and Day End steps; `frontend/e2e/perfProbe.mjs` added. Two older tests now assert the stricter behaviour (bare reversal flip rejected; cashier gets 403 on the dashboard).

Actual results: backend tsc 0, eslint 0, build 0, jest 30 suites / 93 tests; frontend typecheck 0, lint 0, 17 files / 74 tests, build 0; integration 11/11; browser run 32/32 steps, 73/73 figures, 0 console errors, 0 failed requests, 0 outside requests; development database integrity ok and still empty. One of four full backend runs had 2 failures in the database-reset helper (file lock) before the retry was added.

Open: report screens still compute in the renderer instead of `/api/reports/*`; `npm audit --omit=dev` advisories (backend 8, root 4) need major upgrades and approval; Day End screen has no cash-count field; Jameel Noori Nastaleeq not available; physical printing not tested.

Report: `QA_COMPLETE_APPLICATION_VERIFICATION_REPORT.md`. Decision: INTEGRATED APPLICATION QA COMPLETED — APPROVED FOR E1. Stopped before E1.

---

## Pre-Electron Final Correction & Acceptance (2026-12-04)

Scope: Pre-Electron Final Correction & Acceptance against baseline commit `4260a241c741226837781a1d2df2f4c1cb8619cb`. No Electron packaging, no installer, no GitHub push, no UI redesign, no Company Profile edits, and no reset of existing development database.

### Changes Implemented
1. **Date-Sensitive Frontend Tests (`frontend/src/tests/accountingReports.test.tsx`):**
   - Replaced hardcoded `'2026-11-28'` voucher/report dates with `businessDate` read from `service.getSettings()` (matching `testFixtures.ts` `daysAgo(5)` opening balances), resolving the `cpv-j2-pass` and `cpv-use-6008` failures deterministically across calendar dates without weakening insufficient-funds validation.
2. **Canonical Reporting Integration (`shared/`, `backend/src/modules/reports/`, `frontend/src/services/`, `frontend/src/mocks/`, `frontend/src/features/`):**
   - Added canonical report DTOs (`DashboardReport`, `AccountLedgerReport`, `DailyTransactionsReport`, `ContactLedgerReport`, `ContactBalancesReport`, `EmployeeLedgerReport`, `StockReport`, `ProductLedgerReport`, `SalesSummaryReport`, `PurchaseSummaryReport`, `RecoveryReport`, `ExpensesDetailReport`) and 16 `IErpService` methods in `shared/src/types/domain.ts` and `shared/src/contracts/erpService.ts`.
   - Implemented all 16 `/api/reports/*` endpoints in `frontend/src/services/httpErpService.ts` (and mirrored them in `frontend/src/mocks/mockErpService.ts` for isolated Vitest component tests).
   - Added additive metadata/filter support in `backend/src/modules/reports/reports.routes.ts` & `reports.service.ts` (`search` on daily/sales/purchase reports so backend totals cover complete filtered datasets; `returnReason`, `nameUr`, `address`, `active`, `retailPrice`, `wholesalePrice` fields).
   - Migrated all report screens (`FinancialStatementsPage`, `GeneralLedgerPage`, `DailyTransactionsPage`, `ContactLedgersReportPage`, `BalancesReportPage`, `InventoryReportsPage`, `TradingReportsPage`) to consume canonical `/api/reports/*` endpoints instead of aggregating raw list endpoints in the renderer.
3. **Day End Counted Cash Integration (`shared/src/schemas/utilities.ts`, `frontend/src/features/utilities/DayEndPage.tsx`, `frontend/src/locales/en.json`, `ur.json`, `mockErpService.ts`):**
   - Added Expected Closing Cash, Actual Physical Cash Count input, live Cash Variance (`Matched` / `Shortage` / `Excess`), required Variance Reason when non-zero, confirmation summary, history variance column, and View modal summary — wired to `POST /api/day-end/close` (`actualCashPaisa`, `varianceReason`) without auto-creating adjustment journals.
4. **SQLite Connection Stability (`backend/src/config/env.ts`, `backend/src/lib/prisma.ts`):**
   - Added `connection_limit=1&socket_timeout=30` to `resolveSqliteDatabaseUrl` and `PRAGMA busy_timeout = 15000` to prevent transient Windows SQLite lock timeouts during concurrent `VACUUM INTO` / backup-restore operations.
5. **Dependency Security Audit (`npm audit --omit=dev`):**
   - Root: 4 advisories (3 moderate: `i18next@24.2.3`, `uuid@8.3.2` via `exceljs@4.4.0`; 1 high: `zod@3.25.76`).
   - Backend: 8 advisories (3 moderate: `glob@11.1.0`, `minimatch@10.2.6` via `swagger-jsdoc@6.3.0`; 5 high: `zod@3.24.1`, `deepmerge-ts@7.1.5`, `effect@3.21.0` via `prisma@6.19.3`).
   - All remediations require unapproved major-version upgrades (`zod@4.x`, `i18next@27.x`, `prisma@7.x`, `exceljs@3.x` / `swagger-jsdoc@6.2.8` downgrades); none were force-installed. Exposure is mitigated by loopback-only binding, auth/RBAC, 1 MB JSON body limit, and `/docs` disabled in production.

### Final Verification Results
- Backend: `tsc --noEmit` (0), `eslint .` (0), `npm run build` (0), `prisma validate` (0), `prisma migrate status` (5 migrations up to date), `npx jest --runInBand` (**30/30 suites, 93/93 tests passed**).
- Shared + Frontend: `npm run typecheck` (0), `npm run lint` (0 errors, 0 warnings), `npm run build` (0), `npm test` (**17/17 files, 75/75 unit tests passed**).
- Real-Backend Integration: `npm run test:integration` (**2/2 files, 11/11 tests passed**, including all 16 `/api/reports/*` endpoints on Scenario A).
- Browser E2E (`node frontend/e2e/scenarioA.e2e.mjs`): **32/32 steps, 73/73 figures, 0 console errors, 0 failed requests, 0 external requests — PASS**.
- SQLite DB (`erp.db`): `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = []`.

**Decision:** PRE-ELECTRON ACCEPTANCE PASSED — APPROVED FOR PROMPT 11.


---

## E1 — Electron Offline Desktop Integration (2026-12-06)

Scope: Prompt 11. Electron shell around the existing frontend, backend, Prisma and SQLite. No installer, push, redesign or business-logic change.

Implemented: `electron/` workspace (main, preload, `app://` protocol, data paths, backend child-process manager, database inspect/backup/migrate/verify step, validated IPC for dialogs, save, print and PDF, rotating redacted log); per-launch desktop token and single allowed origin in the backend; frontend desktop bridge for exports, backup copy, restore and image selection.

Fixed during verification: pre-upgrade safety backup failed on Windows (path backslashes lost) — path now passed through the environment; foreign-origin requests answered 500 — now 403; redirects and webviews not blocked, no application identity, renderer crashes not logged — added; desktop smoke script corrected and extended to 47 checks; `electron/src/recovery.test.ts` added (upgrade, crash, port conflict).

Actual results: backend tsc 0, eslint 0, build 0, jest 31 suites / 97 tests; root typecheck 0, lint 0, 17 files / 75 tests, build 0; Electron build 0, 3 files / 8 tests; integration 11 / 11; browser run 32 / 32 steps, 73 / 73 figures; desktop run 47 / 47 checks, 0 console errors, 0 external requests (TB 303,900, Net Profit 1,000, Assets 302,000; identical after restart and after restore).

Notes: this workspace is a fresh clone without a development database, `.env` or backups, so no pre-E1 backup could be taken; E1 stores data only under `%APPDATA%\iSysware Trading ERP\` (or `ERP_DATA_DIR` for tests).

Open: Electron 35.7.5 support status to confirm before packaging; Urdu font file and licence; per-user vs shared workspace; npm audit upgrades; physical printing and real dialogs not exercised; packaged build belongs to R1.

Report: `E1_ELECTRON_DESKTOP_QA_REPORT.md`. Decision: E1 COMPLETED AND VERIFIED — APPROVED FOR R1. Stopped before R1.


---

## R1 — Windows Production EXE Installer & Release Packaging (2026-12-07)

- **Scope:** Prompt 12 (R1). Unsigned x64 NSIS installer via `electron-builder` (`electron/electron-builder.config.cjs`, `electron/scripts/stage-release.mjs`, `electron/scripts/after-pack.cjs`).
- **Artifact:** `release/dist/iSysware-Trading-ERP-Setup-1.0.0-x64.exe` (`199,498,527` bytes, SHA-256: `1EA2A6E1B1046F3D330ED3084150B7CDB2CD56ECA0E525B81BF27AA61B38FA69`, unsigned x64 per-user NSIS installer).
- **Verification:** Installed app smoke + Scenario A financial reconciliation (`qa-evidence/R1/desktop-smoke-result.json`), offline PDF/XLSX/CSV exports, and 16/16 upgrade (`1.0.0 -> 1.0.1`), uninstall, and reinstall lifecycle checks (`qa-evidence/R1/installer-lifecycle-result.json`) all passed.
- **Report:** `R1_WINDOWS_INSTALLER_QA_REPORT.md`. **Decision:** `R1 COMPLETED AND VERIFIED — APPROVED FOR FINAL WINDOWS QA`.


---

## Prompt 13 — Final Windows, Hardware & Production Release Acceptance (2026-12-07)

- **Client Delivery Package:** Prepared in `release/client-delivery/` (`iSysware-Trading-ERP-Setup-1.0.0-x64.exe`, `SHA256SUMS.txt`, `CLIENT_INSTALLATION_AND_USER_GUIDE.md`).
- **Host & Hardware Check:** `Microsoft Windows NT 10.0.19045.0` (`AMD64`); only virtual printers present (`Microsoft Print to PDF`, `XPS`, `OneNote`, `Fax`), no physical printer or external USB drive connected.
- **Report:** `FINAL_WINDOWS_PRODUCTION_RELEASE_QA_REPORT.md`.
- **Decision:** `RELEASE CANDIDATE READY — MANUAL HARDWARE VERIFICATION PENDING`.

## Batch 02 — Purchase & Sales Modifications (2026-12-10)
- Simplified `StockPurchasePage.tsx` (removed item-wise Disc %, Disc Amt, Bonus, and mandatory balance display; added `Add Own Cash: Yes/No`).
- Updated `shared/src/schemas/trading.ts` and `backend/src/modules/purchases/purchases.service.ts` for atomic `Dr Cash (1000) / Cr Owner Capital (3000)` posting and physical cash negative-balance support on purchases (preserving Bank/Online insufficient-funds checks).
- Verified Scenarios A–E, FIFO COGS/valuation (`10@100 + 10@120 -> sell 12@200`), and B3/B4/B7/Electron regression suites.

## Batch 03 — Ledger Payments & Receipts (2026-12-10)
- Added direct Receive Money & Pay Money modal (`LedgerPaymentModal.tsx`) inside `ContactLedgersReportPage.tsx` for Customer, Supplier, and Party ledgers.
- Added `targetDocId` Individual Bill Payment support to `paymentBatchRowSchema` and `postPaymentBatch` in `payments.service.ts`, reusing the canonical single-transaction payment engine.
- Verified frontend Vitest (17/17 files, 75/75 tests), ESLint, builds, and Batch 03/B2/B5/B7 backend regression suites (4/4 suites, 13/13 tests).

## Batch 04 — Returns & Invoice Printing (2026-12-10)
- Enhanced `SaleReturnPage.tsx` and `StockReturnPage.tsx` browse modals to search by invoice/supplier ref, product name (EN/UR), product SKU/barcode, date range, and customer/supplier.
- Verified 80mm, A5, and A4 Sales Return & Purchase Return invoice HTML generation in `cashMemo.test.tsx` (76/76 frontend Vitest tests passed).
- Verified mandatory FIFO scenario (10@100 -> sell 4@150 -> return 2 saleable => Net Sales 300, Net COGS 200, GP 100, Stock 8@800), multi-layer FIFO restoration, Purchase Returns, over-return/stock rejections, and RBAC across 7 backend test suites (19/19 passed).

## Batch 05 — Reporting & Financial Reconciliation (2026-12-10)
- Added `getProductProfitabilityReport` and `GET /api/reports/product-profitability` for Product & Category FIFO Gross Margin without arbitrary operating expense allocation.
- Verified Mandatory Integrated Financial Scenario (8 transactions -> zero-difference P&L, Inventory, Ledgers, Balance Sheet, Trial Balance) and Cross-Date Return / Historical As-of-Date Receivables in `backend/tests/b5Batch05ReportingReconciliation.test.ts`.
- Verified frontend Vitest (17/17 files, 76/76 tests) and all 35 backend Jest suites (107/107 tests across two sequential runs).

## Batch 06 — Final QA, Production Build & Client Delivery (2026-12-10)
- Integrated Product & Category Profitability (`getProductProfitabilityReport`) into `TradingReportsPage.tsx` (`kind === 'profit'`) with Category/Product filters.
- Resolved Windows SQLite WAL lock in `backend/tests/e1DesktopSecurity.test.ts` by adding `disconnectPrisma()` in `afterAll`.
- Verified complete backend Jest suite (35/35 suites, 107/107 tests twice consecutively), frontend Vitest (17/17 files, 76/76 tests), Electron tests (3/3 files, 9/9 tests), ESLint, typechecks, and production builds.
- Built final Client02 Windows installer and prepared `release/Client02/` delivery package.

## Batch 07 & Batch 08 — User Privileges, Security & Client UX Hardening (v1.0.4, 2026-12-11)
- Completed Batch 07 read-only compliance audit (`docs/BATCH_07_CLIENT_REQUIREMENTS_AND_USER_PRIVILEGES_AUDIT.md`).
- Fixed canonical assignable permission catalog (`ASSIGNABLE_PERMISSION_GROUPS`, `REMOVED_TECHNICAL_ROUTES`) across `shared`, `permissions.service.ts`, `auth.ts`, `auth.service.ts`, `users.service.ts`, and `PrivilegesPage.tsx` so removed technical accounting routes cannot be assigned or honored from stale DB records.
- Separated `purchaseAddOwnCash` (`Add Own Cash / Owner Cash Contribution`) permission in UI (`StockPurchasePage.tsx`) and backend (`purchases.service.ts`), while preserving ordinary and negative-cash purchases for standard `purchase` operators.
- Added **"Assign Privileges Now"** navigation from `UsersPage.tsx` to `PrivilegesPage.tsx` (`?userId=...`) and module/global Select All, unsaved changes indicator, status badge, and count badges.
- Gated **Receive Money / Pay Money** buttons in `ContactLedgersReportPage.tsx`, fixed `LedgerPaymentModal.tsx` locale keys, and added role-scoped ledger access on `GET /api/reports/contact-balances`.
- Replaced technical FIFO error phrasing with immediate multi-row stock validation (`Product`, `Available`, `Requested`, `Short by`) on Paid Sale and Credit Sale, plus Summary (default) & Detailed Balance Sheet views with matching Print/PDF, XLSX, and CSV exports.
- Verified `typecheck`, `eslint`, Frontend Vitest (`18/18` files, `79/79` tests), Electron Vitest (`3/3` files, `9/9` tests), sequential Backend Jest (`36/36` suites, `110/110` tests), live Electron Playwright screenshots (`qa-evidence/Batch08/`), packaged `v1.0.4` EXE relaunch/upgrade test, and generated `release\Client02\iSysware-Trading-ERP-Client02-Setup-1.0.4-x64.exe` (`188,069,853` bytes, SHA-256 `ABC08BD89368680322CE4A50214C69396D79838102810DA0C2EACA37623E6286`).

## Batch 09 — Manual UAT Bug Fixes & Financial Input Accuracy (2026-12-11)
- Checkpoint tag: `batch09-uat-fixes-checkpoint`.
- Fixed `PUR-0001`/`PUR-0004` wheel-scroll numeric mutation root cause centrally in `frontend/src/components/ui/input.tsx` (`onWheel` blur for focused `type="number"` inputs + hidden native spinner controls).
- Verified: Workspace typecheck (0), Backend typecheck (0), ESLint (0), Frontend Vitest (`18/18` files, `79/79` tests), Backend Jest `--runInBand` (`36/36` suites, `110/110` tests), Electron Vitest (`3/3` files, `9/9` tests).
- No installer generated; version remains `1.0.4`; original `Junaid-POS-System` and `PUR-0001`–`PUR-0004` UAT records preserved.

## Batch 10 — Ledger Allocation, Payment Validation & Invoice Reference Corrections (2026-12-11)
- Checkpoint tag: `batch10-ledger-allocation-checkpoint`.
- Fixed Oldest-First chronological sorting in `LedgerPaymentModal.tsx` (`sortedOpenDocs`) and `payments.service.ts` (`[{ businessDate: 'asc' }, { createdAt: 'asc' }, { ref: 'asc' }, { id: 'asc' }]`).
- Fixed Receive Money insufficient-funds check in `payments.service.ts` (`totalCashDeltaPaisa < 0 && startCashBalancePaisa + totalCashDeltaPaisa < 0`).
- Fixed `ContactLedgersReportPage.tsx` `sourceRefs` (`r.ref || '-'` instead of `r.accountCode` `1100`/`2000`).
- Verified: Workspace typecheck (0), ESLint (0 errors), Backend Jest (`b2Batch02PurchaseSales.test.ts`, `b3Batch03LedgerPayments.test.ts`: `5/5` passed), Frontend Vitest (`salesPayments.test.tsx`, `batch08PrivilegesUx.test.tsx`: `6/6` passed).

## Batch 11 — Client Additional Requirements (2026-12-11)
- Checkpoint tag: `batch11-client-requirements-checkpoint`.
- Added `chargesReason`, `currentRevision`, and `InvoiceRevision` model in `backend/prisma/schema.prisma` (migration `batch11_charges_reason_and_invoice_revision` created; pending `migrate deploy` while port 4001 dev server is active).
- Added `editPurchaseInvoice`, `editSalesInvoice`, `viewInvoiceRevisionHistory` permissions in `shared/src/constants/routes.ts` & `domain.ts`.
- Added `chargesReason` validation (`validation.chargesReasonRequired`) in `shared/src/schemas/trading.ts`, UI inputs in `StockPurchasePage.tsx` & `SaleEntryPage.tsx`, and print display in `cashMemo.ts`.
- Fixed `LedgerPaymentModal.tsx` `useMemo` dependency warning.
- Verified: Workspace typecheck (0), ESLint (0 errors, 0 warnings).

## Batch 11 Continuation (2026-12-11)
- Backed up `client02.db` to `client02.db.pre-batch11.bak`, applied migration `20261211125245_batch11_charges_reason_and_invoice_revision`, generated Prisma Client v6.19.3, and verified `Database schema is up to date!`.
- Persisted & mapped `chargesReason` and `currentRevision` in `purchases.service.ts` and `sales.service.ts`.
- Verified Workspace Typecheck (0) and Backend Typecheck (0); restarted Client02 backend on port 4001.
- Pending: Backend `InvoiceRevision` edit/reversal endpoints + frontend Edit Invoice UI, `SettlementRecord` allocated invoice refs for `RCV-*`/`PAY-*` in `ContactLedgersReportPage.tsx`, and 26-scenario Batch 11 regression suite.

## Batch 11 Final Update (2026-12-11)
- Implemented `backend/src/modules/revisions/invoiceRevision.service.ts` and wired `GET /:id/revisions` + `PUT /:id` on `purchases.routes.ts` & `sales.routes.ts`.
- Implemented `SettlementRecord` allocated invoice reference mapping in `reports.service.ts` (`getContactLedgerReport`) and `ContactLedgersReportPage.tsx`.
- Verified `npm.cmd run build` (`shared` typecheck + `frontend` production build) passed (exit code `0`).
- `b11Batch11ChargesAndEditInvoice.test.ts` failed with `409` on `PUT /api/purchases/:id` (pending debug); frontend Edit Invoice UI remains pending.

## Prompt 15 — Final Client Requirements Completion (2026-12-11)
- Fixed `doc.status.toUpperCase() !== 'POSTED'` in `invoiceRevision.service.ts` (resolving HTTP 409 on valid `PUT /api/purchases/:id` edits).
- Restored 11 `HOME_SHORTCUTS` in `shared/src/constants/routes.ts` (`bankAccounts24` and `bs` in Row 2).
- Compacted Supplier dropdown width (`max-w-[260px]`) in `StockPurchasePage.tsx`.
- Verified: `npm.cmd run build` (0), `npm.cmd run lint` (0 errors, 0 warnings), `foundation.test.tsx` (`4/4` passed); restarted Client02 backend on port 4001.

## Prompt 15 — Complete Pending Implementation Closure (2026-12-11)
- Completed full atomic Purchase & Sales Invoice editing (`editInvoice`, `RevisionHistoryModal`, `TradeDocumentModal`, `PurchaseHistoryPage`, `SaleHistoryPage`, `StockPurchasePage`, `SaleEntryPage`), `chargesReason` print mapping (`prepareInvoicePrintData`), and `RouteIcon` `'scale'`.
- Restored `TradeDocument` partial unique supplier ref indexes (`20261211145500_restore_trade_doc_supplier_indexes`) on `client02.db` and `20261211125245_*`; updated `electron/src/dbLifecycle.ts` to run `migrate deploy` after fresh seed copy.
- Verified: Workspace & Backend Typechecks (0), ESLint (0), Production Builds (`shared`/`frontend`/`backend`/`electron`: 0), Frontend Vitest (`19/19` files, `82/82` tests), Backend Jest `--runInBand` (`37/37` suites, `112/112` tests), Electron Vitest (`3/3` files, `9/9` tests), `client02.db` `integrity_check: ok` / `foreign_key_check: []`, and active localhost `4001`/`5174`.

## Prompt 16 — Manual UAT Bug Fixes (`B-UAT-01`..`B-UAT-06`, 2026-12-11)
- **B-UAT-03 (High):** Fixed negative `costPaisa` on purchase edit reversal `InventoryMovement` rows in `backend/src/modules/revisions/invoiceRevision.service.ts` (unsigned positive `oldLine.totalPaisa`), preserved `FifoLayer.seq` when `date` is unchanged, supported `bonusQty` and paisa-to-rupee `discountAmount` on sale edits, fixed credit vs paid sale edit navigation (`TradeDocumentModal.tsx`, `SaleHistoryPage.tsx`, `SaleEntryPage.tsx`), and added defensive `Math.abs(costPaisa)` in `shared/src/calculations/accounting.ts#computeProductStockAtDate` and `backend/src/modules/reports/reports.service.ts#getProductLedgerReport`.
- **B-UAT-02 (Low/Medium):** Rejected true no-op edits with `validationError('trade.noChangesDetected')` (HTTP 400), skipped stock/FIFO/layer/line churn on non-stock edits, prevented `StockPurchasePage.tsx` from copying auto `supplierPurchaseRef` into `supplierRef`, added `trade.*` i18n keys (`en.json`/`ur.json`), and aligned `mockErpService.ts`.
- **B-UAT-01 (Low):** Updated `RevisionHistoryModal.tsx` to consistently display `Rev #1` ("Original Posted Invoice") baseline card alongside `Rev #2+` edit snapshots.
- **B-UAT-04 (Low):** Emitted single net AR/AP/Inventory/Revenue/Charges/COGS lines in `editInvoice` when `doc.contactId === targetContactId` and collapsed multi-line `adjustment` entries per `(entryId, accountCode)` in `getContactLedgerReport` so `ADJ-*` rows never invert intermediate running balance.
- **B-UAT-05 (Low):** Added `sourceRefs?: string` to `ContactLedgerReportRow` (`shared/src/types/domain.ts`) and resolved non-opening `TradeDocument` / `ReturnEvent.sourceDoc` numbers for `ADJ-*` / `RET-*` rows in `reports.service.ts`, `ContactLedgersReportPage.tsx`, and `mockErpService.ts`.
- **B-UAT-06 (Info):** Read-only `client02.db` inspection verified `C-001..C-003` and `BT-101` were tester-created (`test1`), not mocked defaults.
- **Verification:** Workspace & Backend Typechecks (0), Frontend & Backend ESLint (0), `electron:build` (0), Frontend Vitest (`19/19` files, `83/83` tests), Backend Jest `--runInBand` (`37/37` suites, `113/113` tests), Electron Vitest (`3/3` files, `9/9` tests); `client02.db` untouched (`integrity_check: ok`, `foreign_key_check: []`), `Stock Report` for `BT-101` now `10 x 100.00 = 1,000.00` (GL `1200` match), `ADJ-0001` `sourceRefs: "PUR-0001"` & closing `0`. See `docs/BATCH_11_CLIENT_ADDITIONAL_REQUIREMENTS.md` Section 8.

## Final Pre-Release Audit — Before Prompt 17 (2026-12-12)
- **Git Baseline:** Branch `main`, commit `72a960131ded50f46c71a4e9d63c182c96236ead` (`Add persistent localStorage session and sliding token auto-refresh`, following `c6d90c5` Cash & Bank Accounts UI fixes). Version unchanged (`1.0.4`); no EXE/installer generated.
- **Technical Verification:**
  - `npm.cmd run typecheck` (`0`), `npm.cmd --prefix backend run typecheck` (`0`), `npm.cmd run lint` (`0`), `npm.cmd --prefix backend run lint` (`0`).
  - `npm.cmd run build` (`0`, 1915 modules), `npm.cmd --prefix backend run build` (`0`), `npm.cmd --workspace=electron run build` (`0`).
  - Frontend Vitest: `19/19` files, `85/85` tests (`0`); Backend Jest `--runInBand`: `37/37` suites, `114/114` tests (`0`); Frontend integration (`test:integration`): `2/2` files, `11/11` tests (`0`); Electron Vitest (`electron:test`, after `node node_modules/electron/install.js` extracted Electron `45.6.1`): `3/3` files, `9/9` tests (`0`).
  - Prisma (`prisma validate`, `prisma migrate status`): `7` migrations up to date (`0`); SQLite `backend/prisma/erp.db`: `integrity_check = ok`, `foreign_key_check = []`, `30` tables, `76` indexes, `14` triggers.
  - i18n locale parity (`en.json` / `ur.json`): `1194` keys each, `0` missing.
  - Live isolated Electron Playwright audit (`45/45` checks `PASS`, `0` console errors, `0` external requests): verified Client02 isolation, `X-Desktop-Token`, `localStorage` session persistence across reload, 11 Home shortcuts, 8 sidebar groups, V35 theme, Urdu RTL (`0` overflow), Purchase negative cash + Add Own Cash + Charges Reason, Purchase/Sale atomic edits & FIFO restoration, Revision History & `80mm`/`A5`/`A4` invoice & return modals, Customer Ledger `RCV-*` ref allocation + `LedgerPaymentModal`, RBAC denials (`403`), Protected Owner immutability (`403`), Day End Close (`409` locked date), and balanced TB/BS/Stock/P&L reconciliation (`bsDiff = 0`).
- **Identified Gaps & Release Blockers:**
  1. `PROJECT_HANDOVER.md` is missing from this workspace, preventing direct verification/update of its manual UAT checklist.
  2. `backend/src/modules/reports/reports.service.ts:1220,1237` (`getProductProfitabilityReport`) aggregates `line.totalPaisa` instead of `line.netPaisa`, causing `Product Profitability Net Sales` to exceed `P&L Net Sales` (`4000+4010`) whenever sale invoices carry `charges > 0` (`4100 Other Operating Income`), and `frontend/src/features/reports/TradingReportsPage.tsx:400-421` (`profit` export) omits the `Product & Category Profitability` table from exports.
  3. Repo E2E scripts (`electron/e2e/desktopSmoke.mjs`, `frontend/e2e/scenarioA.e2e.mjs`) fail on `72a9601` (`desktopSmoke.mjs` exited `1` at line 236 checking removed `sessionStorage` key, `/accounts/trial-balance`, and `iSysware Trading ERP$`).
  4. Packaging/environment items: `frontend/.env` currently holds backend env vars (`JWT_SECRET`, `DATABASE_URL`), `backend/prisma/client-seed.sqlite` is absent (installer will trigger fresh Owner Setup unless intentionally supplied), `Jameel Noori Nastaleeq` font is not installed on Windows host or bundled locally, `docs/CLIENT02_INSTALLATION_GUIDE.md` cites stale `1.0.3` / `data/erp.db`, and `npm audit --omit=dev` flags `10` root / `8` backend advisories.
- **Audit Decision:** `NO-GO — NOT READY FOR PROMPT 17` until blockers 1–3 (and `frontend/.env` cleanup) are resolved. Note: `PROJECT_HANDOVER.md` could not be updated because the file is not present in the workspace.

## Prompt 17 — Final Windows EXE Packaging & Client02 v1.0.5 Delivery (2026-12-12)
- **Owner Authorization & Scope:** Packaged Client02 release `v1.0.5` (`electron/package.json` bumped `1.0.4` -> `1.0.5`) without general refactoring or bug-fixing batch; removed temporary `frontend/.env`, updated `docs/CLIENT02_INSTALLATION_GUIDE.md`, `docs/CLIENT02_BACKUP_AND_RESTORE_GUIDE.md`, and `docs/CLIENT02_RELEASE_NOTES.md`.
- **Preconfigured Protected Owner (`admin`) & Password-Change Safeguard:**
  - Generated clean gitignored `backend/prisma/client-seed.sqlite` (`618,496` bytes, `7` Prisma migrations, `ChartAccount=31`, `WorkspaceConfig=1` with `isOwnerInitialized=true`, `UnitSetting=1`, `SequenceCounter=9`, `User=1` Protected Owner `admin` hashed with `scrypt`, `0` business/demo/test rows, `PRAGMA integrity_check=ok`, `foreign_key_check=[]`).
  - Added self-service `POST /api/auth/change-password` (`shared/src/schemas/foundation.ts`, `shared/src/contracts/erpService.ts`, `backend/src/modules/auth/auth.service.ts`, `auth.routes.ts`) and **Change Own Password** UI card in `frontend/src/features/utilities/UsersPage.tsx` (`httpErpService.ts`, `mockErpService.ts`, `en.json`, `ur.json`) so the Protected Owner (`admin`) can update their initial password immediately while keeping `ownerProtected` locks intact.
- **Verification on Final `v1.0.5` Source & Packaged NSIS EXE:**
  - Typechecks (`shared`, `frontend`, `electron`, `backend`): `0`; ESLint (`frontend`, `backend`): `0` errors/warnings; `npm.cmd test`: `19/19` files (`85/85` tests); `npm.cmd run electron:test`: `3/3` files (`9/9` tests); `npm.cmd --prefix backend run test -- --runInBand`: `37/37` suites (`114/114` tests).
  - `npm.cmd run release:installer` succeeded (`EXIT=0`), producing `release/dist/iSysware-Trading-ERP-Client02-Setup-1.0.5-x64.exe` (`188,095,080` bytes, SHA-256 `995BD730AE82C5886C6A475494A8ECBAD6E9D1224BCF4910CD5A5C88EF2E5E1B`). Zero `.env` files or secret leaks found in `release/dist/win-unpacked/resources`.
  - Isolated packaged-EXE verification (`verify_packaged_installer.mjs`, `14/14` checks `PASS`, `0` console errors, `0` external requests): verified Client02 `1.0.5` identity, direct Login screen (no Owner Setup), `admin` Protected Owner login, `11` Home shortcuts, empty `0`-balance clean DB, Change Own Password (`401` old / `200` new), Purchase/Sale/Charges Reason/Edit/Revision History/`80mm`/`A5`/`A4`/Balance Sheet, Backup & Restore (`restore=200`), Restart persistence, and Upgrade existing-DB preservation without modifying original Junaid or existing `1.0.3` Client02 DB (`SHA256 B2E5AD2074DB27D3B9DDDF194AE86369E81915D888654D3F8D3BFBBF29CE5F67` unchanged).
  - **Clean Delivery Package:** Assembled gitignored `release/delivery/Client02-v1.0.5/` (Setup EXE, Installation Guide, Private Login Instructions, Backup & Restore Guide, Release Notes, Final Installation Verification Report).
  - **Carried-Forward Limitations / Deferred Hardware Tests:** Preserved `Product Profitability` charges discrepancy (`reports.service.ts`) + `Profit / Loss` export omission (`TradingReportsPage.tsx`), stale `desktopSmoke.mjs`/`scenarioA.e2e.mjs`, unbundled `Jameel Noori Nastaleeq` font, and noted interactive NSIS wizard on a clean target PC & physical printer checks as `NOT RUN`. `PROJECT_HANDOVER.md` not present in workspace.
