# BATCH 07 — CLIENT REQUIREMENTS COMPLIANCE & USER PRIVILEGES AUDIT

**Project:** Junaid POS System — Client02 (`v1.0.3`)  
**Mode:** Strict Read-Only Functional Audit (No code, schema, DB, or installer modifications)  
**Scope:** User Management & User Privileges (Users A–E), New Feature Permission Compatibility, FIFO Stock Validation, Balance Sheet UI & Reconciliation, and Actionable Remediation Plan.

---

## 1. Executive Summary

A read-only functional and backend verification audit was executed against the isolated `Junaid-POS-System - Copy` (`Client02`) codebase using source inspection and two disposable SQLite verification scripts (`AUDIT_RESULTS` and `AUDIT2_RESULTS`).

### Overall Audit Verdict: **PASS WITH TARGETED NON-BREAKING REMEDIATIONS IDENTIFIED**

- **Core security & RBAC enforcement:** Protected owner routes, non-owner privilege isolation, per-request SQLite permission re-loading, and self-escalation prevention (`403`) work correctly.
- **FIFO & inventory validation (`bottel` / `BT-101`):** Reported `409` / `"Insufficient FIFO stock available for this quantity."` behavior is **correct stock protection**, not a bug.
- **Balance Sheet accounting (`Inventory: Rs. 70` / `Trade Payables: Rs. 70`):** Mathematically accurate and balanced (`dBsAssets: 7000`, `dBsLiabilities: 7000`, `dBsBalanced: true`) for an unpaid Rs. 70 credit purchase, though the 8-column table in `FinancialStatementsPage.tsx` exposes technical Dr/Cr columns.
- **Identified gaps requiring a targeted fix batch (Batch 08) before final client sign-off:**
  1. `permissions.service.ts` still validates/exposes Batch 01 removed technical accounting routes from `Object.keys(ROUTE_DEFINITIONS)` (confirmed via `coaAssignStatus: 200`).
  2. `ContactLedgersReportPage.tsx` renders **Receive Money** and **Pay Money** action buttons to users who hold ledger view permission without checking payment route permissions (backend still enforces `403`, verified via `dPayDeniedStatus: 403`).
  3. `POST /api/users` ignores `routeIds` and creates users with `[]` privileges unless `PUT /api/users/:id/privileges` is also called.
  4. `POST /api/purchases` with `addOwnCash: true` only requires `'purchase'` permission (any Purchase Operator can post `Dr Cash / Cr Owner Capital`).
  5. Only `isProtectedOwner` can manage users/privileges (`requireProtectedOwner`); delegated non-owner admins cannot administer users.
  6. `FinancialStatementsPage.tsx` displays 8 columns including `previousDr`, `previousCr`, `currentDr`, `currentCr`, which is overly technical for simplified shop-operator UX.

---

## 2. User Management & User Privileges Architecture Findings

| Component | File Path | Verified Behavior | Audit Finding |
|---|---|---|---|
| **User Creation / Edit UI** | `frontend/src/features/utilities/UsersPage.tsx` | Creates/edits non-owner users (`displayName`, `username`, `password`, `confirmPassword`, `active`, `linkedEmployeeId`) via `erpService.upsertUser`. | Functional. Does not assign page privileges directly; relies on `PrivilegesPage.tsx`. |
| **User Privileges UI** | `frontend/src/features/utilities/PrivilegesPage.tsx` | Filters out `isProtectedOwner` / `'owner'`, renders groups from `NAVIGATION_GROUPS` excluding `PROTECTED_ADMIN_ONLY_ROUTES`, saves via `erpService.saveUserPrivileges`. | UI hides removed routes, but relies on `NAVIGATION_GROUPS` filtering rather than backend catalog restriction alone. |
| **Users Backend Routes** | `backend/src/modules/users/users.routes.ts` | Guarded by `requireAuth, requireProtectedOwner`. Supports `GET /api/users`, `POST /api/users`, `PUT /api/users/:id` (blocks `owner`), `PUT /api/users/:id/privileges`. | Protected owner guard prevents self-escalation (`eSelfEscStatus: 403`). `POST /api/users` creates user with empty `[]` permissions until `PUT /api/users/:id/privileges` runs. |
| **Permissions Routes & Service** | `backend/src/modules/permissions/permissions.routes.ts`<br>`backend/src/modules/permissions/permissions.service.ts` | `GET /api/permissions/catalog` (guarded by `requireProtectedOwner`). `assignUserPrivileges()` atomically replaces `UserPermission` rows. | **Gap:** Lines 29–31 and 70 validate against `Object.keys(ROUTE_DEFINITIONS)` instead of excluding Batch 01 removed technical routes. Assigning `'coa'` returned HTTP `200`. |
| **Route Definitions** | `shared/src/constants/routes.ts` | Defines `HOME_SHORTCUTS` (9 items), `PROTECTED_ADMIN_ONLY_ROUTES` (`['users', 'privileges', 'backup', 'reset27']`), and `isRouteAllowed(user, routeId)`. | Protected admin routes cannot be assigned to normal users. |
| **Session & Auth Middleware** | `backend/src/middleware/auth.ts` | Lines 45–95 re-load `session.user.permissions` fresh from SQLite on every request and verify `active`, `revokedAt`, `expiresAt`, `tokenVersion`. | Immediate enforcement when admin updates or revokes a user's privileges (`eStockBeforeStatus: 200` -> `eStockAfterStatus: 403`). |

---

## 3. Disposable Runtime Verification Matrix (Users A–E, FIFO & Balance Sheet)

Executed two disposable backend verification runs against isolated temporary SQLite databases (no impact on live `Client02` or original `Junaid-POS-System` data).

### Run 1 (`AUDIT_RESULTS`) — Initial Privilege Lifecycle & Removed Route Probe

| Check | Result | Evidence |
|---|---|---|
| Assign removed Batch 01 route (`coa`) via `PUT /api/users/:id/privileges` | `200` (`coaAssignStatus: 200`) | **Gap Confirmed:** Backend accepted `'coa'` in `assignUserPrivileges`. |
| User C purchase before privilege assignment (`POST /api/users` only) | `403` (`pur1Status: 403`) | Confirms `POST /api/users` defaults permissions to `[]` until `PUT /api/users/:id/privileges` is called. |
| User C denied Sale | `403` (`cDeniedSaleStatus: 403`) | Pass. |
| User D Balance Sheet / Payment denied without privileges | `403` / `403` (`dBsStatus: 403`, `dPayDeniedStatus: 403`) | Pass. |
| User B denied Purchase & Sale without assigned `sale` privilege | `403` (`bDeniedPurStatus: 403`, `bOverSaleStatus: 403`, `bOverSaleMsg: "common.accessDenied"`) | Pass. |
| User E dynamic privilege revocation (Stock report before vs after update) | `200` -> `403` (`eStockBeforeStatus: 200`, `eStockAfterStatus: 403`) | Pass — permission changes apply immediately per request. |
| User E self-escalation attempt on `/api/users/:id/privileges` | `403` (`eSelfEscStatus: 403`) | Pass — `requireProtectedOwner` blocks non-owners. |

### Run 2 (`AUDIT2_RESULTS`) — Users B, C, D Assigned via `PUT /api/users/:id/privileges`

| Scenario | Result | Evidence |
|---|---|---|
| **User C (Purchase Operator):** Purchase 1 unit @ Rs. 70 (credit) | `201` (`pur1Status: 201`) | Pass. |
| **User C (Purchase Operator):** Attempt unauthorized Sale | `403` (`cDeniedSaleStatus: 403`) | Pass. |
| **User D (Reports Viewer):** View Balance Sheet after Rs. 70 credit purchase | `200` (`dBsStatus: 200`) | Assets: `7000` paisa (Rs. 70), Liabilities: `7000` paisa (Rs. 70), `dBsBalanced: true`. |
| **User D (Reports Viewer):** View Product Profitability report | `200` (`dProfStatus: 200`) | Pass. |
| **User D (Reports Viewer):** Attempt unauthorized `POST /api/payments/batch` | `403` (`dPayDeniedStatus: 403`) | Pass — backend blocks unauthorized payment posting. |
| **User B (Sales Operator):** Attempt unauthorized Purchase | `403` (`bDeniedPurStatus: 403`) | Pass. |
| **User B (Sales Operator):** Sale qty `5` when FIFO stock = `1` | `409` (`bOverSaleStatus: 409`) | Message: `"Insufficient stock available for sale"`. |
| **User B (Sales Operator):** Sale qty `1` when FIFO stock = `1` | `201` (`bExactSaleStatus: 201`) | Pass — exact available stock succeeds. |
| **User B (Sales Operator):** Sale qty `1` when FIFO stock = `0` | `409` (`bZeroSaleStatus: 409`) | Message: `"Insufficient stock available for sale"`. |

---

## 4. Specific Client Issue Audits

### 4.1 Ledger Payment Action Visibility (`ContactLedgersReportPage.tsx`)
- **Finding:** Receive Money and Pay Money buttons render whenever `selectedPerson && role !== 'employee'`, without checking `isRouteAllowed(currentUser, ...)`.
- **Risk Assessment:** Medium UX confusion risk; Low financial security risk because backend `POST /api/payments/batch` enforces route authorization and returned HTTP `403` (`dPayDeniedStatus: 403`).
- **Recommendation:** Gate Receive Money and Pay Money modal triggers in `ContactLedgersReportPage.tsx` with `isRouteAllowed(...)` so users with view-only ledger access do not see unauthorized payment buttons.

### 4.2 Add Own Cash Authorization (`POST /api/purchases`)
- **Finding:** Posting a purchase with `addOwnCash: true` only requires `'purchase'` permission; any Purchase Operator can post `Dr Cash / Cr Owner Capital`.
- **Recommendation:** Confirm with the client whether Purchase Operators are intentionally permitted to record Owner Capital contributions during purchases or if a separate approval/privilege rule is desired.

### 4.3 Admin Delegation (`requireProtectedOwner`)
- **Finding:** Only `isProtectedOwner` can access `UsersPage`, `PrivilegesPage`, `/api/users`, and `/api/permissions`. Non-owner users cannot be delegated user-management privileges (`PROTECTED_ADMIN_ONLY_ROUTES` excludes `'users'` and `'privileges'`).
- **Recommendation:** Keep protected owner guard by default unless client explicitly requests delegated admin management.

### 4.4 FIFO & Available Stock Validation (`bottel` / `BT-101`)
- **Inspected:**
  - `frontend/src/features/sale/SaleEntryPage.tsx` (lines 201, 383–385, 822–825): displays `sum?.onHandQty ?? '0'` (`purchase.availableStock`) and checks `if (avail.lt(reqBase)) { setFormError(t('stock.insufficientStock')); return; }`.
  - `frontend/src/locales/en.json` (line 534): `"insufficientStock": "Insufficient FIFO stock available for this quantity."`
- **Verdict:** **Correct validation, NOT a bug.** Verified in `AUDIT2_RESULTS` (`bOverSaleStatus: 409` for qty `5` when stock = `1`, `bExactSaleStatus: 201` for qty `1`, `bZeroSaleStatus: 409` for qty `1` when stock = `0`). Optionally simplify wording in `en.json` (`"Not enough stock available for this quantity."`) for clarity.

### 4.5 Balance Sheet & Inventory Reconciliation (`Inventory: Rs. 70`, `Trade Payables: Rs. 70`)
- **Accounting Verdict:** Exact and reconciled (`dBsAssets: 7000`, `dBsLiabilities: 7000`, `dBsBalanced: true`). With 1 credit purchase of Rs. 70, 0 cash paid, and 0 sales, Assets = Inventory (Rs. 70) and Liabilities = Trade Payables (Rs. 70).
- **UI Finding:** `frontend/src/features/accounts/FinancialStatementsPage.tsx` (lines 335–395) renders 8 columns: `accountCode`, `accountName`, `previousDr`, `previousCr`, `currentDr`, `currentCr`, `currentBalance`, and `netBalance`. Exposing 4 technical Dr/Cr movement columns is unnecessarily complex for a simplified shop-operator interface.

---

## 5. Verification Boundaries & Unexecuted Visual Checks

- Source code, Prisma schema, and existing `Client02` / original `Junaid-POS-System` databases were **not** modified.
- Existing release candidate installer (`release\Client02\iSysware-Trading-ERP-Client02-Setup-1.0.3-x64.exe`, SHA-256 `17D1B64456B51B1B3E96EA18B9D825144A931872E52AA67FB480049E86E0BEB9`) was **not** modified or rebuilt during this audit.
- **Not performed in Batch 07:** Live interactive browser/Electron UI screenshot capture of restricted-user sidebars, modal workflows, or live printer output (verification in Batch 07 covers source inspection + live disposable backend API/SQLite checks).

---

## 6. Recommended Next Action Plan (If Authorized for Batch 08)

1. **Filter removed Batch 01 routes in `backend/src/modules/permissions/permissions.service.ts`** so `getPermissionsCatalog()` and `assignUserPrivileges()` reject technical accounting routes (e.g., `'coa'`) rather than returning `200`.
2. **Gate Ledger Receive/Pay Money buttons in `frontend/src/features/reports/ContactLedgersReportPage.tsx`** using `isRouteAllowed(currentUser, ...)` so view-only report users are not presented with buttons that return `403`.
3. **Optional UX refinements (with client confirmation):**
   - Allow `POST /api/users` to accept optional `routeIds` or clearly guide admin to `PrivilegesPage`.
   - Simplify `FinancialStatementsPage.tsx` Balance Sheet columns if non-technical Assets/Liabilities/Equity presentation is preferred over 8-column `previousDr/Cr` & `currentDr/Cr`.
   - Simplify `stock.insufficientStock` wording in `frontend/src/locales/en.json` (and Urdu equivalent) if desired.
   - Clarify whether `addOwnCash` in Purchases requires elevated owner authorization.
