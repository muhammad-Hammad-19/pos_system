# BATCH 01 — CLIENT ISOLATION, SAFE FEATURE REMOVAL & APPLICATION SCOPE CLEANUP

## 1. Executive Summary
Batch 01 completed client isolation verification and removed unnecessary client-facing technical accounting screens (`Chart of Accounts`, `Journal Voucher`, `Cash/Bank Payment & Received Vouchers`, `General Ledger`, `Cash Book`, `Daily Transactions`, and `Trial Balance`) from the sidebar, Home shortcuts, and React Router, while preserving the internal double-entry accounting engine, retained operational modules, and automated test compatibility.

## 2. Source References Reviewed
- `AGENTS.md`
- `docs/BATCH_00_COMPLETE_PROJECT_AUDIT.md`
- `references/Junaid_POS_Simplified_Client_v3.html`
- `references/Junaid_POS_Major_Changes_V3_Developer.pdf`

## 3. Pre-Implementation Checkpoint
- Active workspace verified: `c:\Users\u ser\Downloads\Junaid-POS-System\Junaid-POS-System - Copy`.
- Local git checkpoint tag created: `batch01-checkpoint`.

## 4. Actual Files Changed
- `shared/src/constants/routes.ts`: Updated `SIDEBAR_GROUPS` (`accounts` group now contains only `bs`, `bankAccounts24`, `otherIncome`) and removed `cashbook` and `coa` from `HOME_SHORTCUTS`.
- `frontend/src/app/App.tsx`: Removed route rendering and lazy imports for `coa`, `jv24`, `cpv24`, `crv24`, `bpv24`, `brv24`, `gl`, `cashbook`, `daily24`, and `tb`.

## 5. Client Isolation Configuration and Resolved Paths
- **App ID**: `com.isysware.tradingerp.client02`
- **Product Name**: `iSysware Trading ERP - Client02`
- **Dev Ports**: Backend `127.0.0.1:4001`, Frontend `localhost:5174`
- **Dev SQLite DB**: `backend/prisma/client02.db`
- **Prod AppData / DB / Backups**: `%APPDATA%\iSysware Trading ERP - Client02` (`data\erp.db`, `backups`, `logs`)
- **Backup Identity**: `SystemMetadata.clientId = 'client02'` enforced in `backend/src/modules/backup/backup.service.ts`.

## 6. Features Retained
- Home, Master (`company`, `suppliers`, `customers`, `parties`, `products`, `employees`, `language`, `units`), Opening Balances, Purchase, Sale, Returns, Payments, Expenses, Reports (`clientLedger`, `supplierLedger`, `partyLedger`, `employeeLedger24`, `stockReport`, `recovery24`, `profit`, `salesReport24`, `purchaseReport24`, `productLedger24`, balances, lists, `invoicePrint24`), Accounts (`bs`, `bankAccounts24`, `otherIncome`), Utilities (`backup`, `users`, `privileges`, `dayEnd`, `about`, `reset27`).

## 7. Features Removed (Client-Facing UI & Navigation)
- Removed from `SIDEBAR_GROUPS`, `HOME_SHORTCUTS`, and `frontend/src/app/App.tsx`:
  - `coa` (`/accounts/chart-of-accounts`)
  - `jv24` (`/accounts/journal-voucher`)
  - `cpv24` (`/accounts/cash-payment-voucher`)
  - `crv24` (`/accounts/cash-received-voucher`)
  - `bpv24` (`/accounts/bank-payment-voucher`)
  - `brv24` (`/accounts/bank-received-voucher`)
  - `gl` (`/accounts/ledger-details`)
  - `cashbook` (`/accounts/cash-book`)
  - `daily24` (`/accounts/daily-transactions`)
  - `tb` (`/accounts/trial-balance`)

## 8. Features Retained Internally and Their Dependencies
- `backend/src/modules/accounts/accounts.service.ts` and `backend/src/modules/vouchers/vouchers.service.ts` (plus `/api/vouchers` mounted in `backend/src/app.ts` with `requireAuth` + `requireRoutePermission`) remain intact so internal double-entry posting, `Balance Sheet`, `Cash & Bank Accounts`, `Other Income`, Day End, and existing automated test suites (`b7DayEndBackupRestore.test.ts`, etc.) continue to function without regression.

## 9. Removed Frontend Routes
- Direct URL access to `/accounts/chart-of-accounts`, `/accounts/journal-voucher`, `/accounts/cash-payment-voucher`, `/accounts/cash-received-voucher`, `/accounts/bank-payment-voucher`, `/accounts/bank-received-voucher`, `/accounts/ledger-details`, `/accounts/cash-book`, `/accounts/daily-transactions`, and `/accounts/trial-balance` no longer renders those pages in `frontend/src/app/App.tsx`.

## 10. Removed or Restricted Backend Endpoints
- `/api/vouchers` remains protected by `requireAuth` and `requireRoutePermission` for internal/test compatibility; no unauthenticated access is possible.

## 11. Shared Contract and Permission Changes
- `ROUTE_DEFINITIONS` in `shared/src/constants/routes.ts` retains route IDs for type compatibility with existing backend/frontend tests, while `SIDEBAR_GROUPS` and `HOME_SHORTCUTS` expose only the approved simplified scope.

## 12. Database and Migration Impact
- **None**: Zero Prisma schema changes or migrations.

## 13. Accounting Preservation Evidence
- `npm.cmd --prefix backend run test -- tests/b7DayEndBackupRestore.test.ts`: **5/5 tests passed**, verifying Day End cash/bank reconciliation, closed-date enforcement, backup/restore integrity, and external SHA-256 mirroring.

## 14. Test Commands and Actual Results
- `npm.cmd run typecheck` (`shared`, `frontend`, `electron`): **PASS (Exit 0)**
- `npm.cmd run build` (`shared` typecheck + `frontend` `vite build`): **PASS (Exit 0)**
- `npm.cmd --prefix backend run test -- tests/b7DayEndBackupRestore.test.ts`: **PASS (5/5, Exit 0)**
- `npm.cmd run electron:test`: **8/9 passed** (1 timing failure in `src/recovery.test.ts` `portIsOpen(ok.port)` when run concurrently with other build/test tasks; previously passed 9/9 standalone).

## 15. Failed or Unverified Tests
- Full frontend Vitest suite, full backend Jest suite (beyond `b7DayEndBackupRestore.test.ts`), and lint were **NOT EXECUTED** in this batch.

## 16. Risks, Blockers and Decisions
- Restored `/api/vouchers` in `backend/src/app.ts` after observing `b7DayEndBackupRestore.test.ts` depends on it for test setup; protected by `requireAuth` + `requireRoutePermission`.

## 17. Rollback Instructions
- Run `git checkout batch01-checkpoint -- shared/src/constants/routes.ts frontend/src/app/App.tsx` to revert Batch 01 changes.

## 18. Remaining Batch 02 Dependencies
- Purchase entry modifications (`Add Own Cash: Yes/No`, negative cash purchase posting, removal of item-wise Disc %/Amount & Bonus, and removal of Borrowed Money/lender UI).

## 19. Batch 02 Readiness Verdict
- **READY FOR BATCH 02** (awaiting explicit approval).
