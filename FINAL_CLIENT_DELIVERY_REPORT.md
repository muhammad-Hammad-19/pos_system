# Junaid POS System — Final Ready-to-Use Client Delivery Report (v1.0.3)

**Date:** 2026-12-08  
**Installer (v1.0.4 Client):** `release/client-delivery/iSysware-Trading-ERP-Setup-1.0.4-Client-x64.exe`  
**Size:** `188,074,678` bytes  
**SHA-256:** `8DD6B118E4E2F9650638BF8A409A33A6DF06A650A5969B356842FC6DB21741FE`  
**Previous Installers Preserved:** `iSysware-Trading-ERP-Setup-1.0.3-x64.exe`, `iSysware-Trading-ERP-Setup-1.0.3-Client-Fixed-x64.exe`, `iSysware-Trading-ERP-Setup-1.0.2-x64.exe`

---

## 0. Root Cause & Fix (v1.0.4-Client)

- **Root Cause 1 (Packaging):** `electron/scripts/stage-release.mjs` previously omitted `client-seed.sqlite` from `release/stage/backend/prisma/`. Fixed by copying `backend/prisma/client-seed.sqlite` during staging.
- **Root Cause 2 (Username Validation):** Canonical `auth.schemas.ts` restricts usernames to `/^[a-z0-9._-]{2,40}$/` (no `@`). Updated `client-seed.sqlite` Protected Owner username to `admin` (`Display Name: Super Admin`).
- **Packaged Runtime Verification (Isolated Temp Workspace):**
  - `prepareAndMigrateDatabase` initialized `trading_erp.sqlite` from packaged `resources/backend/prisma/client-seed.sqlite`
  - `WorkspaceConfig.isOwnerInitialized`: `true` (opens directly to Login)
  - `User`: `username: "admin"`, `displayName: "Super Admin"`, `isProtectedOwner: true`, `active: true`
  - `verifyPassword` against packaged `scrypt` hash: `true`

---

## 1. Fresh Client Database Verification

- **Source Seed Database:** `backend/prisma/client-seed.sqlite` (created via `prisma migrate deploy` across all 5 migrations + `ensureSystemInitialized`).
- **Preconfigured Account:** Single active Protected Owner (`Display Name: Super Admin`, `isProtectedOwner: true`, `active: true`), password hashed with canonical `scrypt` (`hashPassword`). No plaintext credentials exist in source code, installer scripts, migrations, logs, or this report.
- **Zero Business / Test Data Verified:**
  - `users`: `1` (Protected Owner only)
  - `coa` (Chart of Accounts): `31` (default COA)
  - `contacts`: `0`
  - `products`: `0`
  - `employees`: `0`
  - `journals`: `0`
  - `backups`: `0`
  - `audits`: `0`
  - `PRAGMA integrity_check`: `ok`
  - `PRAGMA foreign_key_check`: `0` errors
- **Initial Business Date:** Set dynamically to the actual first installation date (`YYYY-MM-DD`) when `electron/src/dbLifecycle.ts` initializes a fresh database.

---

## 2. Existing-Data Protection & Upgrade Compatibility

- In `electron/src/dbLifecycle.ts`, `client-seed.sqlite` is **only** copied when `!dbExisted` (`databasePath` does not exist or is 0 bytes).
- On existing installations or upgrades (v1.0.2 → v1.0.3), `dbExisted` is `true`: the existing `trading_erp.sqlite`, user accounts, business data, `Backups/`, and `config/app-config.json` are **never** overwritten or reset.
- Electron lifecycle verification (`electron/src/lifecycle.test.ts`): **2/2 tests passed**.

---

## 3. Scope & Security Confirmation

- No unrelated business modules (Sales, Purchases, Inventory, Accounting, Reports, Printing, User privileges, Backup & Restore, Day End) were modified.
- No changes were pushed to GitHub.
- **Remaining Manual Check:** Run `iSysware-Trading-ERP-Setup-1.0.3-Client-x64.exe` on a clean Windows machine to confirm first-launch Login screen, sign-in with the client credentials, and zero-balance reports.
