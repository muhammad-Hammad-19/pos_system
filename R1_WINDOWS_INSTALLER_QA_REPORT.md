# R1 — Windows Production EXE Installer & Release Packaging QA Report

**Project:** Junaid POS System / iSysware Trading ERP  
**Date:** 2026-12-07  
**Previous Phase:** E1 — Electron Offline Desktop Integration (`E1 COMPLETED AND VERIFIED — APPROVED FOR R1`)  
**Decision:** **R1 COMPLETED AND VERIFIED — APPROVED FOR FINAL WINDOWS QA**

---

## 1. Release Packaging Configuration & Artifact Identity

- **Packaging Tool:** `electron-builder` (NSIS target, `win-unpacked` + setup `.exe`)
- **Configuration File:** `electron/electron-builder.config.cjs` + `electron/scripts/stage-release.mjs` + `electron/scripts/after-pack.cjs`
- **Product Name:** `iSysware Trading ERP`
- **Application ID:** `com.isysware.tradingerp`
- **Executable Name:** `iSysware Trading ERP.exe`
- **Installer Filename:** `iSysware-Trading-ERP-Setup-1.0.0-x64.exe`
- **Actual Output Path:** `release/dist/iSysware-Trading-ERP-Setup-1.0.0-x64.exe`
- **File Size:** `199,498,527` bytes (~190.26 MB)
- **SHA-256 Checksum:** `1EA2A6E1B1046F3D330ED3084150B7CDB2CD56ECA0E525B81BF27AA61B38FA69`
- **Version:** `1.0.0`
- **Architecture:** `x64` (Windows 64-bit; ARM64 and 32-bit x86 are not built or claimed)
- **Install Scope:** Per-user (`perMachine: false`, `allowElevation: false`, `oneClick: false`, `allowToChangeInstallationDirectory: true`, `deleteAppDataOnUninstall: false`, no auto-start)
- **Code Signing Status:** **Unsigned release candidate** (no authorized code-signing certificate configured; Windows SmartScreen may display an unknown publisher warning until signed)

---

## 2. Included Runtime Dependencies & Artifact Hygiene

- **Included in `app.asar` & `resources/`:**
  - Electron `45.6.1` runtime
  - Compiled Electron main & preload scripts (`electron/dist/`)
  - Compiled React frontend (`frontend/dist/`) with local `@fontsource/inter` fonts, EN/UR locales, and icons
  - Staged Express backend (`resources/backend/`), Prisma Client, Prisma query/schema engine binaries, and SQLite migrations
- **Excluded (Verified):**
  - No `.env` development secrets, no development SQLite database (`erp.db`, `.sqlite-wal`, `.sqlite-shm`), no development backups, no test fixtures, no `.git` metadata, and no hardcoded demo passwords.
- **Persistent Data Location:** `%APPDATA%\iSysware Trading ERP\` (or `ERP_DATA_DIR` in isolated test runs), outside the installation directory.

---

## 3. Installed Application Smoke & Financial Reconciliation Evidence

Executed against the actual installed `iSysware Trading ERP.exe` (`D:\isysware-r1-test\app\iSysware Trading ERP.exe`) with isolated `ERP_DATA_DIR` (`D:\isysware-r1-test\data`):
- **Evidence File:** `qa-evidence/R1/desktop-smoke-result.json`
- **Key Verified Checks:**
  - `app://isysware-erp` origin, preload bridge exposed, Node globals absent in renderer.
  - Loopback API bound on `127.0.0.1` with per-launch `X-Desktop-Token` (403 without token).
  - First launch presents Owner Setup (`Create the Owner account`), no mock customers/products/employees seeded.
  - **Scenario A Financial Reconciliation (Installed App):**
    - Trial Balance: Debit `303,900` / Credit `303,900` (balanced)
    - Net Profit: `1,000`
    - Total Assets: `302,000`
    - UI (`qa-evidence/R1/electron-trial-balance-en.png`) and UR RTL login (`qa-evidence/R1/electron-login-ur-rtl.png`) verified.
  - Local exports generated offline: `electron-export.pdf`, `electron-export.xlsx`, `electron-export.csv`.

---

## 4. Upgrade, Uninstall & Reinstall Lifecycle Evidence

Executed against controlled test versions `1.0.0` → `1.0.1` and uninstall/reinstall:
- **Evidence File:** `qa-evidence/R1/installer-lifecycle-result.json`
- **Verified Results (16/16 checks passed):**
  - Upgrade `1.0.0 -> 1.0.1` cleanly closed the running app, replaced binaries, and preserved exactly 1 Desktop shortcut, 1 Start Menu shortcut, and 1 uninstall registry entry.
  - Upgraded app launched without Owner Setup, signed in with existing owner, and preserved identical books (`tbDr: 30390000`, `tbCr: 30390000`, `netProfit: 97500`, `assets: 30197500`, `onHand: 6`, `stockValue: 90000`).
  - Uninstall removed program files, shortcuts, and registry entry while leaving `%APPDATA%\iSysware Trading ERP\` and the SQLite database byte-identical (`sha256=18107582c45b3608…`, `backups=3`).
  - Reinstall reopened the retained books without reseeding (`qa-evidence/R1/installed-after-reinstall.png`, `qa-evidence/R1/installed-after-upgrade.png`).

---

## 5. Remaining Manual / Final QA Items (For Prompt 13)

- Clean disconnected Windows machine test (outside the build host).
- Physical printer output verification (A4 / A5 / 80mm thermal).
- Optional code signing if a certificate is provisioned before client distribution.
- `Jameel Noori Nastaleeq` font licensing/installation on target client machines if Nastaleeq rendering is required.

---

## 6. Final Decision

**R1 COMPLETED AND VERIFIED — APPROVED FOR FINAL WINDOWS QA**
