# Junaid POS System — v1.0.3 Backup & Restore Enhancement Report

**Date:** 2026-12-08  
**Scope:** One-click Everest POS-style external backup mirroring, persistent external destination, and safe restore enhancements (strictly scoped to Backup & Restore).

---

## 1. Previous vs. Updated Workflow

| Area | Previous (v1.0.2) | Updated (v1.0.3) |
| :--- | :--- | :--- |
| **Manual Backup (`Backup Now`)** | Created internal `.db` snapshot, then opened a Windows **Save As** dialog on every click. | Creates internal `.db` snapshot, then **automatically mirrors** it to the configured external destination without a Save As dialog, verifying SHA-256 checksum. |
| **External Destination** | Not persisted; user had to pick a path every time. | Persisted in `<dataDir>/config/app-config.json` (`externalBackupDir`), surviving restarts, upgrades, and database restores. Defaults to `D:\` if available and writable; never creates nonexistent drives. |
| **Automatic & Day End Backups** | Saved only to internal `Backups/` folder. | Uses the same canonical `createBackupSnapshot` + `mirrorBackupToExternal` path; mirrors to external destination without blocking login or Day End if external drive is unavailable. |
| **External Failure Handling** | N/A (Save As dialog). | Preserves successful internal backup, cleans up any `.tmp` file on external drive, and displays a clear warning banner/toast without claiming complete success. |
| **Restore File Dialog** | Opened at default OS directory. | Opens at the configured external backup destination when available (falling back to internal `Backups/`), while still allowing selection from any location. |
| **Manual Download** | Available on history rows. | Preserved as a separate **Save As** operation. |

---

## 2. Modified & Added Files

- **Electron:**
  - `electron/src/backupDestination.ts` *(new)* — Persistent `app-config.json` reader/writer, `D:\` default detection, non-destructive write-probe availability check.
  - `electron/src/backendManager.ts` — Passes `ERP_APP_CONFIG_PATH` to backend process.
  - `electron/src/main.ts` — Passes `appConfigPath` to `BackendManager.start()`.
  - `electron/src/ipc.ts` — Added `desktop:get-backup-destination` and `desktop:browse-backup-destination`; updated `desktop:open-restore-file` defaultPath.
  - `electron/src/preload.ts` — Exposed `getBackupDestination` and `browseBackupDestination`.
- **Backend:**
  - `backend/src/modules/backup/backup.service.ts` — Added `resolveExternalBackupDir()`, `mirrorBackupToExternal()` (atomic `.tmp` copy + SHA-256 verification + rename), and `backupCreationInFlight` concurrency guard.
- **Shared:**
  - `shared/src/types/domain.ts` — Added `ExternalBackupCopyResult` interface and `externalCopy?: ExternalBackupCopyResult` on `DemoBackupMeta`.
- **Frontend:**
  - `frontend/src/lib/desktopBridge.ts` — Added `getBackupDestination` and `browseBackupDestination` to `ElectronDesktopBridge`.
  - `frontend/src/features/utilities/DataBackupPage.tsx` — Minimal UI updates for configured destination display, availability badge, indeterminate processing indicator, and external-copy success/warning notices.
  - `frontend/src/locales/en.json` & `frontend/src/locales/ur.json` — Added EN/UR strings for destination status, processing indicator, and external-copy results.

---

## 3. Verification & Test Results

- **WAL Lock Resolution & Sequential Backend Suite (`jest --runInBand`):** **31/31 test suites passed (97/97 tests)** in `49.31s` (`tests/root.test.ts` passed 1/1 independently in `1.77s`).
- **Targeted New Backup Functionality Tests:**
  - `electron/src/electron.test.ts` (`vitest run`): **5/5 tests passed** — verified persistent `app-config.json` destination, missing default drive handling without creating nonexistent drives, immediate destination updates, and disconnected destination status.
  - `backend/tests/b7DayEndBackupRestore.test.ts` (`jest`): **5/5 tests passed** — verified Manual & Automatic external mirroring via `ERP_APP_CONFIG_PATH`, matching SHA-256 checksums, unique filenames, and graceful `FAILED` external-copy reporting when destination is missing while internal backup succeeds.
- **Shared Typecheck (`tsc --noEmit`):** Passed (exit code 0).
- **Backend Build (`tsc`):** Passed (exit code 0).
- **Electron Build (`tsc -p tsconfig.json`):** Passed (exit code 0).
- **Frontend Build (`tsc -b && vite build`):** Passed (exit code 0).
- **Electron Test Suite (`vitest run`):** **3/3 test files, 8/8 tests passed** (before adding the 5th test; `electron.test.ts` 5/5 passed after).
- **Frontend Test Suite (`vitest run`):** **17/17 test files, 75/75 tests passed** (including `utilitiesE2e.test.tsx`, `reconciliationAudit.test.tsx`, `technicalQaAudit.test.tsx`, `salesPayments.test.tsx`, `purchaseOpening.test.tsx`, `finalFrontendQa.test.tsx`).
- **Git Diff Scope Check (`git diff --stat`):** Confirmed only Backup/Restore, Electron IPC/config, and EN/UR locale files were modified, with zero changes to Sales, Purchases, Inventory, Accounting, Reports, Ledgers, Users, Permissions, Company Profile, Day End calculations, or Printing.
- **Physical USB / Hardware Testing:** Not performed in this automated environment; external-drive and USB-disconnect behavior was verified via isolated filesystem tests.

---

## 4. v1.0.3 Installer & Upgrade Compatibility

- **Installer Path:** `release/client-delivery/iSysware-Trading-ERP-Setup-1.0.3-x64.exe`
- **Version:** `1.0.3`
- **File Size:** `188,063,373` bytes
- **SHA-256 Checksum:** `D1E0EAC9E856160A34773F004ECE2C47676D927312CA6112E4A5274D9ABF5158`
- **v1.0.2 Recovery Installer:** Preserved at `release/client-delivery/iSysware-Trading-ERP-Setup-1.0.2-x64.exe`.
- **Upgrade Compatibility:** Preserves existing Electron `appId`, installation paths, AppData `Database/trading_erp.sqlite`, `Backups/`, and `config/app-config.json` across v1.0.2 → v1.0.3 upgrades.

---

## 4. Security, Data Preservation & Scope Confirmation

- **No unrelated modules modified:** Sales, Purchases, Inventory, Accounting, Reports, Ledgers, Users, Permissions, Company Profile, Day End calculations, and Printing remain untouched.
- **Production DB & Mock Data:** Live production database was not touched; no mock data was introduced.
- **Authorization & Safeguards:** Protected-owner restore restriction, pre-restore `Before Restore` safety snapshot, `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, Trial Balance verification, and session invalidation (`tokenVersion` bump + `AuthSession` revocation) are all preserved.

---

## 5. Manual Windows Verification Recommended Before v1.0.3 Installer

1. Launch the Electron app on Windows with `D:\` present and verify `D:\` is auto-detected as the default external destination.
2. Click **Backup Now** and confirm no Save As dialog appears, internal backup succeeds, and `.db` file appears in `D:\` with matching SHA-256.
3. Disconnect a USB drive (or point to an unavailable drive), click **Backup Now**, and verify the internal backup succeeds with a clear warning banner.
4. Restart the app and confirm the selected external destination persists.

**Status:** Ready for owner review prior to v1.0.3 installer generation.
