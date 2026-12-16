# Final Release Hardening Report (v1.0.1)

**Project:** Junaid POS System — iSysware Trading ERP  
**Date:** 2026-12-07  
**Version:** 1.0.1

---

## 1. Root Cause of Invoice Print & PDF Formatting Issue

**Root Cause:**  
In `electron/src/ipc.ts`, `wrapPrintDocumentHtml()` wraps the HTML payload passed to `desktop:print-html` and `desktop:export-html-pdf` in a standalone `data:text/html` document for an isolated hidden `BrowserWindow`. That wrapper only included a minimal 9-line `<style>` block for `.erp-print-head` and `.erp-print-table`, omitting all `.erp-cash-memo` and `.erp-cm-*` CSS rules defined in `frontend/src/styles/globals.css`. As a result, printed invoices and exported PDFs lost table borders, header grid alignment, label-to-amount spacing, and financial summary alignment.

**Resolution:**  
- Updated `wrapPrintDocumentHtml()` in `electron/src/ipc.ts` to embed the complete monochrome `.erp-cash-memo` (`80mm`, `A5`, `A4`) and `.erp-cm-*` stylesheet rules, plus `break-inside: avoid` and `display: table-header-group` pagination rules for multi-page documents.
- All styles are self-contained inline in the print document (no internet-hosted fonts or stylesheets).

---

## 2. Confirmed Issues & Resolutions

| Issue | File(s) Changed | Resolution |
|---|---|---|
| **Invoice Print & PDF Formatting** | `electron/src/ipc.ts` | Embedded full `.erp-cash-memo` & `.erp-cm-*` CSS rules for `80mm`, `A5`, and `A4` in `wrapPrintDocumentHtml()`. |
| **Cash Book Account Selector** | `frontend/src/features/accounts/GeneralLedgerPage.tsx` | Removed hardcoded `'1000'` in `targetCode` and `getCashBookReport()`; added an account selector dropdown in `extraControls` for Cash in Hand, Bank Account, JazzCash, Easypaisa, and other configured cash/bank Asset accounts. |
| **Contact Auto-Code Preview** | `frontend/src/features/master/ContactsPage.tsx` | Replaced `contacts.length + 1` with max-numeric-suffix calculation (`/^C-(\d+)$/`). Note: `ContactsPage.tsx` loads `listContacts()`, which includes all contacts; if role-filtered in future, global max should be fetched from backend. |
| **Backup Page Description** | `frontend/src/locales/en.json` | Updated `routeSummaries.backup` to remove the obsolete `"native SQLite backup deferred to Electron phase"` note. |
| **Backend SQLite WAL Test Lock** | `backend/tests/helpers/testDb.ts` | Increased `retryOnFileLock` retries (`40` attempts × `150ms`) and ran Jest with `--runInBand` to prevent Windows SQLite `-wal` `EPERM` lock contention. |
| **Version Bump** | `electron/package.json` | Incremented `version` from `1.0.0` to `1.0.1`. |

---

## 3. Automated Test & Build Results

| Check | Command | Result |
|---|---|---|
| **Workspace Typecheck** | `npm.cmd run typecheck` | **PASS** (`@isysware/shared`, `@isysware/frontend`, `@isysware/electron`) |
| **Frontend Tests** | `frontend`: `npm.cmd test` | **PASS** — **17/17 test files**, **75/75 tests passed** |
| **Backend Tests** | `backend`: `npm.cmd test -- --runInBand` | **PASS** — **31/31 test suites**, **97/97 tests passed** |
| **Electron Tests** | `npm.cmd run electron:test` | **PASS** — **3/3 test files**, **8/8 tests passed** (`lifecycle.test.ts`, `recovery.test.ts`, `electron.test.ts`) |
| **NSIS Installer Build** | `npm.cmd run release:installer` | **PASS** — Built `release/dist/iSysware-Trading-ERP-Setup-1.0.1-x64.exe` |

---

## 4. Client Delivery Package & Installer Details

- **Installer Path:** `release/client-delivery/iSysware-Trading-ERP-Setup-1.0.1-x64.exe`
- **Version:** `1.0.1`
- **File Size:** `188,060,517` bytes (~179.35 MB)
- **SHA-256 Checksum:** `0363157cb574a8ffc3c2d5a81904aefba19de9dca15e225889554e1e279fd940`
- **Checksum File:** `release/client-delivery/SHA256SUMS.txt`
- **Code Signing:** Unsigned (Windows SmartScreen warning will appear on first run).

---

## 5. Remaining Manual / Hardware Verification

The following checks require physical hardware or interactive GUI execution and remain pending:

1. **Physical Printer Testing:** A4, A5, and 80mm thermal printer output verification.
2. **Packaged App PDF Visual Inspection:** Opening the installed `1.0.1` app and visually comparing exported A4/A5/80mm PDFs against the in-app preview.
3. **In-Place Upgrade (1.0.0 → 1.0.1):** Running `iSysware-Trading-ERP-Setup-1.0.1-x64.exe` on a machine with `1.0.0` installed to confirm data, users, permissions, and backups are preserved.
4. **External USB Backup & Restore** and **Clean Disconnected Windows PC** verification.

---

## 6. Final Release Readiness Decision

**Status:** **SOFTWARE & INSTALLER READY — PENDING MANUAL HARDWARE & UPGRADE ACCEPTANCE**  
All automated typechecks, unit/integration tests (75 frontend + 97 backend + 8 Electron = 180 tests), and the `1.0.1` NSIS installer build succeeded. Final production sign-off awaits manual hardware/printer and 1.0.0 → 1.0.1 GUI upgrade verification.
