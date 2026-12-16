# B7_UTILITIES_DAY_END_BACKUP_QA_REPORT.md — Utilities, Day End, Backup & Restore

**Batch:** `B7` (Prompt 08 of 10)  
**Date:** `2026-12-03`  
**Stack:** Node.js + Express.js + TypeScript + Prisma ORM + SQLite + `@isysware/shared`

---

## 1. Pre-B7 Backup & Forward-Only Schema Migration
- **Pre-B7 Backup:** `Backups/pre_b7_backup_20261203/erp_pre_b7.db` (`589,824` bytes, SHA-256 `6c683a7614f9c1c3fc218d9baa0751868d6c7e3f28e2145e1403ca4d9580c127`, `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = []`).
- **Migration Deployed:** `backend/prisma/migrations/20261203190000_b7_day_end_cash_reconciliation/migration.sql` adding nullable `expectedCashPaisa`, `actualCashPaisa`, `variancePaisa`, `varianceReason` to `DayClosing` and `actualPaisa`, `variancePaisa` to `DayClosingAccount`. All 14 triggers and 4 migrations verified up to date.

---

## 2. Per-Utility Acceptance Matrix
| Workflow | Frontend Route | `IErpService` Contract | Backend Endpoint | Privilege | Acceptance Status |
|---|---|---|---|---|---|
| Day End Summary & History | `/utilities/day-end` | `getDayEndState` | `GET /api/day-end`, `GET /api/day-end/history` | `dayEnd` | Backend & Isolated DB Verified (`I1` pending) |
| Day End Closing & Cash Count | `/utilities/day-end` | `closeBusinessDay` | `POST /api/day-end/close` | `dayEnd` | Backend & Isolated DB Verified (`I1` pending) |
| Backup Creation & Validation | `/utilities/backup` | `createBackupSnapshot` | `POST /api/backups` | `backup` | Backend & Isolated DB Verified (`I1`/`E1` pending) |
| Backup History & Preferences | `/utilities/backup` | `listBackupHistory`, `getBackupPreferences`, `setAutoBackupEnabled` | `GET /api/backups/history`, `GET/PUT /api/backups/preferences` | `backup` | Backend & Isolated DB Verified (`I1` pending) |
| Backup Download | `/utilities/backup` | `getBackupSnapshotText` | `GET /api/backups/:id/download` | `backup` | Backend & Isolated DB Verified (`E1` native dialog pending) |
| Restore Validation & Safe Activation | `/utilities/backup` | `restoreBackupSnapshot` | `POST /api/backups/restore/validate`, `POST /api/backups/restore` | Protected Owner | Backend & Isolated DB Verified (`E1` Electron restart coordination pending) |
| Company Profile & Settings | `/master/company`, `/master/language` | `updateCompanyProfile`, `updateLanguageSettings` | `GET /api/system/settings`, `PUT /api/system/company`, `PUT /api/system/language` | `company`, `language` | Backend Verified (`B1`/`B7`) |
| Users & Privileges | `/utilities/users`, `/utilities/privileges` | `listUsers`, `upsertUser`, `saveUserPrivileges` | `/api/users`, `/api/permissions` | Protected Owner | Backend Verified (`B1`) |
| Audit Log | — | — | `GET /api/audit` | Protected Owner | Backend Verified (`B1`/`B7`) |
| Data Reset (`reset27`) | `/utilities/reset` | `resetDemoWorkspace` | Demo-only (`AGENTS.md`: no posted record deletion) | Demo Only | Intentionally excluded from production SQLite backend |

---

## 3. Financial, Concurrency & Security Verification (`tests/b7DayEndBackupRestore.test.ts` & `b7JournalAndSnapshotGates.test.ts`)
- **Scenario A (Day End Financial Reconciliation):** Expected Cash `19,010,000` paisa (`Rs. 190,100`) and Bank `10,900,000` paisa (`Rs. 109,000`) matched Cash Book & Balance Sheet; closing with exact count `19,010,000` recorded `variancePaisa = 0`, `autoBackupStatus = 'saved'`, and advanced `businessDate` by 1 day without creating extra journals.
- **Scenario B (Cash Shortage & Excess):** Shortage (`189,600` vs `190,100` -> `-50,000` paisa) and Excess (`190,350` vs `190,100` -> `+25,000` paisa) required `varianceReason`, persisted exact variance amounts, and created zero unauthorized accounting adjustments.
- **Scenario C (Closed Date Enforcement & Concurrent Close):** After closing `2026-12-03`, sales, purchases, sales returns (after fixing `/api/sales/returns` `date` pass-through in `sales.routes.ts`), purchase returns, inventory events, recoveries, supplier payments, expenses, staff advances, salary accruals, transfers, capital contributions, and manual JVs on `2026-12-03` were all rejected with `409 Conflict`. Next open date (`2026-12-04`) posted cleanly; historical Balance Sheet (`?toDate=2026-12-03`) reconciled to `30,200,000` paisa (`isBalanced = true`). Concurrent `POST /api/day-end/close` + `POST /api/sales` serialized cleanly.
- **Scenario D, E, F, G, H (Backup & Safe Restore):**
  - Backup under active writes (`POST /api/backups` + `POST /api/sales`) succeeded with `PRAGMA integrity_check = ok` and `PRAGMA foreign_key_check = []`.
  - Pre-restore safety backup (`Before Restore`) created automatically; maintenance mode blocked concurrent writes; invalid/corrupted/unconfirmed candidates rejected (`400`); simulated activation and post-validation failures recovered cleanly to the pre-restore safety backup.
  - Successful restore revoked all active `AuthSession` rows and incremented `User.tokenVersion` (pre-restore token rejected with `401`), restored Company Profile, balances (`operatingExpensesPaisa = 30000`, post-backup expense absent), and allowed post-restore sales without sequence collision.
  - Non-owner backup/restore attempts rejected (`403`); path traversal inputs rejected (`400`).
- **Release Gates Resolved:**
  - **Reporting Snapshot Consistency (Section 30):** Implemented RW snapshot gate (`runConsistentRead` + `serializeSqliteWrite` in `transactionManager.ts`) so multi-query reports observe a consistent committed snapshot without `SQLITE_BUSY`.
  - **Journal Immutability (Section 31):** All 9 SQLite trigger and controlled-reversal protections verified directly (`b7JournalAndSnapshotGates.test.ts`).

---

## 4. Verification Gate Results
- **Backend (`backend/`):**
  - `npm.cmd test`: **27 / 27 suites, 75 / 75 tests passed**
  - `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run build`: **0 errors**
  - `npx.cmd prisma validate`, `npx.cmd prisma migrate status`: **Valid & up to date (`4` migrations)**
- **Live Dev DB (`backend/prisma/erp.db`):**
  - `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = []`, `14` SQLite triggers, `28` app tables (`29` total), zero mock business data (`Contact: 0`, `Employee: 0`, `Product: 0`, `TradeDocument: 0`, `JournalEntry: 0`, `DayClosing: 0`, `BackupHistory: 0`, `User: 0`, `ChartAccount: 31`).
  - Compiled server smoke test (`./dist/backend/src/app`): `SMOKE_HEALTH=200 SMOKE_BOOTSTRAP=200`.

### Deferred Native / Integration Items
- **I1:** Frontend-to-backend integration and removal of runtime mock adapter.
- **E1 / R1:** Native Electron file/folder dialogs, Electron main-process restart coordination during restore, physical Windows printer output, and offline English/Urdu font rendering.

**B7 COMPLETED AND VERIFIED**
