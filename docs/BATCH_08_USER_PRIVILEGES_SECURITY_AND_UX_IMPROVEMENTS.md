# BATCH 08 — TARGETED USER PRIVILEGES, SECURITY & CLIENT UX IMPROVEMENTS

**Project:** Junaid POS System — Client02  
**Release Version:** `1.0.4`  
**Previous Release Candidate:** `1.0.3` (kept separately in `release/Client02/`)

---

## 1. Summary of Changes

1. **Canonical Assignable Permission Catalog (`shared/src/constants/routes.ts`, `shared/src/schemas/utilities.ts`, `backend/src/modules/permissions/permissions.service.ts`, `backend/src/middleware/auth.ts`, `backend/src/modules/auth/auth.service.ts`, `backend/src/modules/users/users.service.ts`):**
   - Defined `REMOVED_TECHNICAL_ROUTES` (`coa`, `jv24`, `cpv24`, `crv24`, `bpv24`, `brv24`, `gl`, `cashbook`, `daily24`, `tb`) and `ASSIGNABLE_PERMISSION_GROUPS` / `ASSIGNABLE_PERMISSION_IDS` / `ASSIGNABLE_PERMISSION_SET` / `filterAssignablePrivileges()`.
   - Updated `getPermissionsCatalog()` and `assignUserPrivileges()` to reject any attempt to assign removed technical routes (`403 permissions.removedRouteNotAssignable`, audited as `REMOVED_ROUTE_ASSIGNMENT_BLOCKED`) or protected Owner-only admin routes (`403 permissions.protectedAdminRouteNotAssignable`, audited as `ADMIN_ROUTE_ESCALATION_BLOCKED`).
   - Updated `isRouteAllowed()` and non-owner SQLite `UserPermission` loading (`auth.ts`, `auth.service.ts`, `users.service.ts`, `permissions.service.ts`, `mockErpService.ts`) so stale permission rows for removed routes never grant access to non-owner users, while protected Owner internal accounting endpoints continue working cleanly.
   - Added **Add Own Cash (`purchaseAddOwnCash`)** to `RouteId` and `ASSIGNABLE_PERMISSION_GROUPS` (`Purchase` group), stored compatibly in `UserPermission.routeId` with zero Prisma schema changes.

2. **User Privileges UI & User Creation Workflow (`frontend/src/features/utilities/PrivilegesPage.tsx`, `frontend/src/features/utilities/UsersPage.tsx`):**
   - `UsersPage.tsx`: Preserved secure default-deny (`[]` privileges on `POST /api/users`) while adding a prominent **"Assign Privileges Now"** CTA after creating a user (plus a **Privileges** shortcut on each non-owner row) that navigates to `/utilities/privileges?userId=...` with the user pre-selected.
   - `PrivilegesPage.tsx`: Added pre-selection from `?userId=...`, **Active/Inactive** status badge, live `selected / total` count badge, **Unsaved changes** indicator, module-wise **Select All** / **Clear** buttons + per-group counters, global **Select All** / **Clear All** restricted strictly to `ASSIGNABLE_PERMISSION_IDS`, and inline save success/error feedback in EN & UR.

3. **Separate Add Own Cash Authorization (`backend/src/modules/purchases/purchases.service.ts`, `frontend/src/features/purchase/StockPurchasePage.tsx`, `frontend/src/mocks/mockErpService.ts`):**
   - Users with `purchase` alone can still create ordinary cash, partial, credit, and approved negative-cash purchases, with the **Add Own Cash** radio/fields hidden in UI and rejected (`403 purchase.ownCashForbidden`) on backend/API if `addOwnCash: true` is sent without `purchaseAddOwnCash`.
   - Protected Owner and operators explicitly granted `purchaseAddOwnCash` retain full `Dr Cash (1000) / Cr Owner Capital (3000)` contribution support.

4. **Ledger Payment Button Authorization & Directory Access (`frontend/src/features/reports/ContactLedgersReportPage.tsx`, `frontend/src/features/reports/LedgerPaymentModal.tsx`, `backend/src/modules/reports/reports.routes.ts`):**
   - Gated **Receive Money** (`cashReceipt` / `supplierRefund` / `partyReceipt`) and **Pay Money** (`customerPay` / `cashPayment` / `partyPayment`) buttons in `ContactLedgersReportPage.tsx` and submission guard in `LedgerPaymentModal.tsx` using `isRouteAllowed(session, ...)`.
   - Fixed missing i18n keys in `LedgerPaymentModal.tsx` (`payments.typeCol`, `payments.types.*`, `payments.paymentAccount`, `payments.amountCol`).
   - Updated `GET /api/reports/contact-balances` in `reports.routes.ts` with role-scoped ledger access (`clientLedger`, `supplierLedger`, `partyLedger`) so ledger-only operators can load their respective contact directory without needing `customerBalances24`/`supplierBalances24`/`partyBalances24`.

5. **Clear Insufficient Stock Validation (`frontend/src/features/sale/SaleEntryPage.tsx`, `backend/src/modules/sales/sales.service.ts`, `frontend/src/locales/en.json`, `frontend/src/locales/ur.json`):**
   - Replaced `"Insufficient FIFO stock available for this quantity."` with clear reactive stock validation displaying Product name, Available quantity, Requested quantity, Unit, and Shortage (across repeated lines and bonus quantities on both Paid Sale and Credit Sale), immediately disabling confirm/save while invalid and clearing automatically once adjusted back to valid stock.

6. **Summary & Detailed Balance Sheet Views (`frontend/src/features/accounts/FinancialStatementsPage.tsx`):**
   - Default view renders a clean **Summary Balance Sheet** (`As of <date>`, **Account Name** + **Closing Balance**, grouped under **Assets**, **Liabilities**, and **Capital / Owner Equity**, showing **Net Profit / Loss**, **Total Equity**, **Total Liabilities & Equity**, **Balance Difference**, and **Balanced / Not Balanced** status).
   - **Show Details / Summary View** toggle restores the full 8-column movement view (`Account Code`, `Previous Dr`, `Previous Cr`, `Current Dr`, `Current Cr`, `Current Balance`, `Net Balance`).
   - Export (`Print / PDF`, `Excel (.xlsx)`, `CSV`) dynamically matches the selected Summary or Detailed mode.

---

## 2. Verification & Packaging Evidence

- **Typechecks & Lint:** `shared`, `frontend`, `electron`, and `backend` `tsc` typechecks + `eslint .` — all exited `0`.
- **Frontend Vitest:** `18/18` files, `79/79` tests passed (including `batch08PrivilegesUx.test.tsx`).
- **Electron Vitest:** `3/3` files, `9/9` tests passed (`recovery.test.ts`, `lifecycle.test.ts`, `electron.test.ts`).
- **Backend Jest (`--runInBand`):** `36/36` suites, `110/110` tests passed (including `b8Batch08AuthorizationAndUx.test.ts`, `e1DesktopSecurity.test.ts`, and `b5Batch05ReportingReconciliation.test.ts`).
- **Desktop Playwright Verification (`verify_batch08_desktop.mjs` & `qa-evidence/Batch08/`):** Verified live compiled Electron app with disposable isolated SQLite workspace across Users A–F workflows, `Assign Privileges Now`, Ledger viewer vs selective receipt modal, Purchase with/without `purchaseAddOwnCash`, Paid/Credit Sale stock alerts, Summary vs Detailed Balance Sheet, real `printToPDF` PDF output (`Balance_Sheet_Summary_Sample.pdf`), and `0` console errors.
- **Packaged Seed & v1.0.4 Runtime Verification (`verify_packaged_v104.mjs`):**
  - `client-seed.sqlite` inside `release/dist/win-unpacked/resources/backend/prisma/client-seed.sqlite`: `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = []`, zero users/workspace/contacts/products/documents/journals.
  - Packaged `v1.0.4` EXE launched in disposable `%TEMP%` workspace, persisted valid privileges (`["clientLedger", "purchase"]`), ignored injected stale `'coa'` grant (`403`), and passed SQLite integrity + FK checks.
- **v1.0.4 NSIS Installer Artifact:** `release\Client02\iSysware-Trading-ERP-Client02-Setup-1.0.4-x64.exe` (`188,069,853` bytes, SHA-256 `ABC08BD89368680322CE4A50214C69396D79838102810DA0C2EACA37623E6286`).
