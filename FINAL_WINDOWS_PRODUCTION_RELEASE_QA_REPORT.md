# Final Windows, Hardware & Production Release Acceptance Report

**Project:** Junaid POS System / iSysware Trading ERP  
**Date:** 2026-12-07  
**Target:** Completely offline, standalone, single-PC Windows desktop ERP (`x64`)  
**Decision:** **RELEASE CANDIDATE READY — MANUAL HARDWARE VERIFICATION PENDING**

---

## 1. Installer & Signature Verification

- **Filename:** `iSysware-Trading-ERP-Setup-1.0.0-x64.exe`
- **Path:** `release/dist/iSysware-Trading-ERP-Setup-1.0.0-x64.exe` (and `release/client-delivery/iSysware-Trading-ERP-Setup-1.0.0-x64.exe`)
- **Version:** `1.0.0`
- **Architecture:** `x64` (Windows 64-bit)
- **File Size:** `199,498,527` bytes (~190.26 MB)
- **SHA-256:** `1EA2A6E1B1046F3D330ED3084150B7CDB2CD56ECA0E525B81BF27AA61B38FA69`
- **Digital Signature Status:** `NotSigned` (unsigned release candidate; Windows SmartScreen may display an unknown publisher prompt; users must not be instructed to disable Windows Defender or SmartScreen).

---

## 2. Host Environment & Hardware Inspection

- **Tested Windows Environment:** `Microsoft Windows NT 10.0.19045.0` (`AMD64` / `x64`, development host)
- **Connected Printers (`Get-Printer`):** Only virtual printers detected (`Microsoft Print to PDF`, `Microsoft XPS Document Writer`, `Send To OneNote 2013`, `OneNote for Windows 10`, `Fax`). No physical A4/A5/80mm thermal printer is connected.
- **External USB Drive:** Not connected during automated run.

---

## 3. Final Acceptance Matrix

| Area | Expected Behavior | Actual / Evidence | Mode | Status |
|---|---|---|---|---|
| Clean Install & Shortcuts | NSIS per-user install, Desktop & Start Menu shortcuts, no Node/SQLite/Chrome required | Verified in `qa-evidence/R1/installer-lifecycle-result.json` | Automated | **PASS** |
| First Launch & Owner Setup | Empty DB with system defaults only, Owner Setup shown, no demo users | Verified in `qa-evidence/R1/desktop-smoke-result.json` | Automated | **PASS** |
| Offline Operation | Launch, login, CRUD, reports, exports work with 0 external requests | Verified in `qa-evidence/R1/desktop-smoke-result.json` | Automated | **PASS** |
| Scenario A Financial Reconciliation | TB `303,900`, Net Profit `1,000`, Assets `302,000`, Stock `6 pcs` (`900`) | Verified in installed app UI & SQLite (`desktop-smoke-result.json`) | Automated | **PASS** |
| PDF / Excel / CSV Exports | Valid offline files matching Scenario A totals | `electron-export.pdf`, `.xlsx`, `.csv` in `qa-evidence/R1/` | Automated | **PASS** |
| EN LTR & UR RTL Desktop UI | Login, navigation, reports render in EN & UR; `Jameel Noori Nastaleeq` flagged if absent on host | `electron-login-ur-rtl.png`, `electron-trial-balance-en.png` | Automated | **PASS** (font dependency documented) |
| Upgrade, Uninstall & Reinstall | `1.0.0 -> 1.0.1` preserves books; uninstall keeps `%APPDATA%`; reinstall reopens books | 16/16 checks in `qa-evidence/R1/installer-lifecycle-result.json` | Automated | **PASS** |
| Security & Isolation | `app://isysware-erp`, `contextIsolation`, `X-Desktop-Token` 403 without token, RBAC | Verified in `desktop-smoke-result.json` & `e1DesktopSecurity.test.ts` | Automated | **PASS** |
| Physical Printer (A4/A5/80mm) | Print invoice, purchase, return, statement, report on physical hardware | No physical printer connected on host | Manual | **PENDING** |
| External USB Backup & Restore | Save backup to USB, eject, restore on target | No external USB drive connected | Manual | **PENDING** |
| Clean Disconnected Windows PC | Install & run on a fresh Windows PC without dev tools | Tested on dev host only | Manual | **PENDING** |

---

## 4. Client Delivery Package Inventory

Prepared in `release/client-delivery/` (without source code, dev DBs, test fixtures, or secrets):
- `iSysware-Trading-ERP-Setup-1.0.0-x64.exe`
- `SHA256SUMS.txt`
- `CLIENT_INSTALLATION_AND_USER_GUIDE.md`

---

## 5. Manual Hardware Test Handoff Checklist

1. **Clean Windows PC Install:** Copy `release/client-delivery/` to a clean Windows 10/11 x64 PC (offline), verify SHA-256, run `iSysware-Trading-ERP-Setup-1.0.0-x64.exe`, complete Owner Setup, and confirm launch.
2. **Physical Printer Test:** Connect target A4/A5/80mm printer, open a Sales Invoice (`Sale History`) and Trial Balance (`Reports`), print both, and verify margins, Urdu/English text clarity, and totals.
3. **External USB Backup & Restore:** Insert a USB drive, go to `Utilities → Data & Backup`, save backup to USB, eject USB, then test restore on an isolated test workspace.
4. **Windows Restart Persistence:** Post a test entry, restart Windows, relaunch **iSysware Trading ERP**, and confirm the entry persists.

---

## 6. Final Decision

**RELEASE CANDIDATE READY — MANUAL HARDWARE VERIFICATION PENDING**
