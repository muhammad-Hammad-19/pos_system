# E1 — Electron Offline Desktop Integration: QA Report

Batch: Prompt 11 (E1)
Date: 2026-12-06
Workspace: `D:\hammad\Junaid-POS-System` (the prompt's `E:\Projects\Crockery Store` does not exist on this computer)
Scope: Electron shell around the existing React frontend, Express backend, Prisma and SQLite. No installer, no GitHub push, no redesign, no change to business logic or Company Profile.

## 1. Result in brief

- The desktop application starts, creates its own database in an application-data folder, starts the backend by itself, and runs the full trading scenario with the expected figures.
- Desktop run: 47 of 47 checks pass, 0 console errors, 0 requests to anything outside this computer.
- All other suites pass: backend 31 suites / 97 tests, frontend 17 files / 75 tests, integration 11 / 11, browser run 32 / 32 steps, Electron unit and lifecycle tests 8 / 8.
- Most of the Electron code was already present in the working tree (uncommitted). This session audited it against Prompt 11, fixed three defects, closed the missing checks and completed verification (section 3).
- Not verified here: physical printing, the Urdu Nastaleeq font, dialogs clicked by a person, and the packaged (installed) form — see section 13.

## 2. Prerequisite gate

| Item | Result |
|---|---|
| QA report decision | `INTEGRATED APPLICATION QA COMPLETED — APPROVED FOR E1` |
| Later log entry (2026-12-04) | `PRE-ELECTRON ACCEPTANCE PASSED — APPROVED FOR PROMPT 11` (reports moved to `/api/reports/*`, Day End cash count added) |
| Open financial, security or integrity blockers | none recorded |
| Test counts before E1 (from the log) | backend 30 / 93, frontend 17 / 75, integration 11, browser 32 / 32 |
| Pre-E1 backup | Not possible: this workspace is a fresh clone (files dated 2026-12-06 17:35) and contains no development database, no `.env` and no backups folder. There was nothing to back up, and E1 never creates or touches a database inside the project folder |

## 3. What this session changed

| # | Finding | Fix |
|---|---|---|
| 1 | The safety backup taken before a database upgrade failed on Windows: the backup path was written into script text and its backslashes were lost (`unable to open database`). An upgrade of an existing installation would have stopped with an error | Path now passed through the environment (`electron/src/dbLifecycle.ts`). Covered by a new upgrade test |
| 2 | A request from a foreign web origin was refused with HTTP 500 | Now 403 with no CORS grant (`backend/src/middleware/errorHandler.ts`) |
| 3 | Window hardening gaps: redirects and embedded webviews were not blocked, no stable Windows application identity, renderer crashes not logged | Added in `electron/src/main.ts` |
| 4 | The desktop smoke script failed (wrong report field and query names, English-only login heading) and did not cover dialogs, exports, restart after restore, orphan processes or second launch | Corrected and extended from 15 to 47 checks |
| 5 | No test for upgrade, backend crash or port conflict | `electron/src/recovery.test.ts` (2 tests) |

## 4. Architecture

```
Electron main process (electron/src/main.ts)
 ├─ single-instance lock, application identity, data folders, log file
 ├─ database step (dbLifecycle.ts): inspect → safety backup → migrate → integrity check
 ├─ backend child process (backendManager.ts): compiled Express server, loopback only
 ├─ app:// protocol (protocol.ts): serves frontend/dist from disk
 ├─ IPC handlers (ipc.ts, ipcSchemas.ts): dialogs, save, print, PDF
 └─ BrowserWindow (sandboxed renderer)
      ├─ preload.ts → window.electronDesktop (11 functions, nothing else)
      └─ existing React build, talks to the backend over http://127.0.0.1:<port>
```

One accounting engine and one database: the desktop shell adds no business logic and no second data store.

### Exact versions

| Component | Version |
|---|---|
| Electron | 35.7.5 (pinned exactly) — embeds Node 22.16.0 and Chromium 134 |
| Node used for development | 24.19.0 |
| Prisma CLI and client | 6.19.3 (`prisma` moved to backend runtime dependencies so migrations can run on the client PC) |
| Prisma engine | `query_engine-windows.dll.node` (Node-API library, loaded successfully by Electron's Node 22) |
| TypeScript / Vite | 5.9.3 / 7.3.8 |
| Test driver | playwright-core 1.65.1 (already a frontend dev dependency) |

Electron 35 is an older release line. I could not confirm from official sources in this offline-oriented session whether it still receives security updates; see open decision 1.

## 5. Security configuration

| Requirement | Implemented | Verified by |
|---|---|---|
| `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true` | yes | desktop run: `window.require` and `window.process` absent |
| Restricted preload | 11 named functions | desktop run compares the exact key list |
| Content Security Policy | `default-src 'self'`; scripts from the app only; `connect-src` limited to the backend port; no objects, frames or foreign forms | 0 console errors under the policy |
| Navigation and redirects | anything outside `app://isysware-erp` blocked | code; popup test |
| New windows | always denied | desktop run (`window.open` returns null) |
| Webviews | blocked | code |
| Permission requests (camera, location, …) | all denied | code |
| IPC sender validation | every handler checks the sender frame origin | unit test |
| IPC argument validation | zod schema per call | unit test + desktop run (5 of 5 malformed calls rejected) |
| Developer tools | off in packaged builds; in development only with `ERP_ALLOW_DEVTOOLS=1` | code |

No Electron security feature was disabled.

## 6. Frontend loading

The compiled frontend is served from disk through a privileged `app://isysware-erp` protocol with path-traversal protection and an `index.html` fallback for routes. No Vite server, web server or npm command is involved at run time. Routing is hash-based, so reload keeps the current screen (verified: reload after language change).

All 67 routes were swept in English and Urdu in the browser run on the same build. Inside Electron the checked screens are Owner Setup, Login (English and Urdu), Home and Trial Balance; the other routes were not opened one by one inside the Electron window.

## 7. Backend lifecycle and local API security

Start-up order: single-instance lock → data folders → log → loading screen → database step → backend start → health check → security policy → IPC → main window loads the app. If any step fails, an error screen names the problem and the log file; the app does not open on a half-ready service.

Shutdown: the backend's input stream is closed, which triggers its own orderly shutdown (stop accepting requests, disconnect Prisma); it is force-stopped only if it has not exited after 5 seconds.

The backend runs on Electron's own Node (`ELECTRON_RUN_AS_NODE`), so the client PC needs no Node.js installation.

| Protection | Detail |
|---|---|
| Loopback only | binds `127.0.0.1`; port chosen free at each launch |
| Per-launch desktop token | 32 random bytes generated in memory at each launch, passed to the backend through its environment and to the renderer through IPC; every `/api` request must carry it, including Owner setup |
| Origin control | only `app://isysware-erp` is granted; other origins get 403 |
| Sessions | existing login, privileges and session revocation unchanged |
| Signing secret | generated on first launch in `config\runtime.key` in the data folder; not in source or frontend assets |

Verified: a call without the token returns 403 (unit, lifecycle and desktop run); a foreign origin returns 403; the log contains neither password, session token nor signing secret.

Limit of this design: another program running as the same Windows user could read the token from process memory or the key file. That is outside what a local application can prevent.

## 8. Data location and first launch

Resolved path on Windows: `%APPDATA%\iSysware Trading ERP\` — on this computer `C:\Users\<user>\AppData\Roaming\iSysware Trading ERP\`.

```
Database\trading_erp.sqlite   (+ -wal, -shm while running)
Backups\                      backups and pre-upgrade safety copies
Assets\  Logs\desktop.log     log rotates at 5 MB, 3 old files kept
config\app-config.json  config\runtime.key
```

Nothing is written into the application folder, and the old development path is not referenced. The folder belongs to the Windows user profile: a second Windows user on the same PC would get a separate, empty workspace. If the shop needs one shared workspace for several Windows users, that is a decision for R1 (open decision 3).

First launch (verified): empty database created, 5 migrations applied, integrity checked, Owner Setup shown; no demo records or accounts. Later launches (verified three times): same database reused, no migration run, no reseed, Owner Setup not shown, saved language applied on the login screen.

The 31-account Chart of Accounts baseline and unit defaults come from the existing backend initialisation, which this batch did not change; the count was not re-asserted in the desktop run.

## 9. Migration and upgrade safety

| Case | Behaviour | Test |
|---|---|---|
| New installation | all migrations, then integrity and foreign-key check | lifecycle test, desktop run |
| Up-to-date database | nothing applied, no backup taken | lifecycle test |
| Older database | verified safety copy in `Backups\pre-migration-<time>.db`, then only the missing migration | recovery test |
| Database from a newer version | refused with a clear message; file byte-for-byte unchanged | lifecycle and recovery tests |
| Interrupted migration found | refused; message says to restore a verified backup | code only, not simulated |

Recovery if an upgrade fails: the app shows the error and the path of the safety copy; close the app, copy that file over `Database\trading_erp.sqlite`, and start the previous version. No downgrade is ever attempted automatically. WAL and SHM files are never deleted by the app.

Migration files and the Prisma engine are read from the backend folder; in a packaged build they must sit outside the ASAR archive (R1 task).

## 10. Single instance and crash recovery

- Second launch while running: exits by itself with code 0, no second backend started, existing window focused (focus itself not observable in automation).
- Backend killed from outside: reported to the app, error screen shown, logged, port released, database file untouched.
- Port already in use: start fails with an accurate error and leaves no process; a normal start afterwards works.
- After every close in the desktop run the backend port was released (no orphan process).

## 11. Native dialogs, backup/restore, printing, exports

In the automated run the Windows dialogs were answered by a test stub in the main process (a chosen path or "cancel"); the code after the dialog is real. No person clicked a real dialog in this session.

| Function | Result |
|---|---|
| CSV export through save dialog | file written; contains Cash 190,100.00 and total 303,900.00 |
| Excel export through save dialog | valid `.xlsx` container written |
| PDF (A4) and 80 mm receipt PDF | generated offline by Electron (`%PDF`, 41 KB / > 800 bytes) |
| Cancel | nothing written |
| Choosing the live database or an application file as target | refused; database size unchanged |
| Backup copy to a chosen destination | real SQLite file |
| Restore picker | text file with `.db` name refused; live database refused; cancel has no effect |
| Product/logo image picker, bulk-import picker | handlers exist with size and type limits; image picker is wired in the UI; neither was exercised. Bulk import still uses the browser file input, which opens the normal Windows picker |
| Printer discovery | returned 4 system printers on this PC without error |
| Printing | opens the system print dialog for A4 / A5 / 80 mm with the existing layouts. Not exercised: no physical printer test was performed |

Backup and restore inside Electron (verified in the desktop run): backup created; a later expense posted; app restarted; restore from history with confirmation; old session refused (401); after signing in again Trial Balance 303,900, Net Profit 1,000, Assets 302,000, stock 6 pcs worth 900, Owner account present, language back to the backed-up setting; a new transaction posts; after another restart the data is still there. Restore validation, pre-restore safety copy, write blocking and failed-activation recovery are the existing backend behaviour covered by the backend suite.

Exports files kept as evidence: `qa-evidence/E1/electron-export.csv`, `.xlsx`, `.pdf`. The PDF was checked for a valid header and size, not opened in a reader.

## 12. Desktop financial scenario (isolated data folder)

| Figure | Expected | Actual |
|---|---|---|
| Trial Balance debit = credit | 303,900 | 303,900 |
| Net Profit | 1,000 | 1,000 |
| Total Assets = Liabilities + Equity | 302,000 | 302,000 |
| Cash / Bank on the Trial Balance screen | 190,100 / 109,000 | same (screenshot inspected) |
| After close and restart | identical | identical |
| After restore | identical to backup | identical |
| After restore + Rs. 25 expense + restart | Net Profit 975 | 975 |

Transactions were posted through the backend API from inside the Electron window (the same route the screens use); entry through the screens themselves is covered by the browser run on the same build.

Offline: every request to a non-local address was blocked and counted during all three launches; count 0. Internet is needed only at development time to install packages (Electron binary, npm). The bundle references no remote font, script or style.

## 13. Not verified in this batch

- Physical printing on A4, A5 and 80 mm printers; barcode scanner.
- Jameel Noori Nastaleeq: the app asks Windows for the installed font and bundles none, so Urdu shows in a fallback font here. No font was downloaded or substituted.
- Real dialogs operated by a person; window focus on second launch.
- Packaged build (ASAR, Prisma engine unpacked, icon in `.ico` form, installed location) — R1.
- Day End, purchases and sales entered by hand inside the Electron window (covered in the browser on the same build).
- Interrupted-migration handling (code present, not simulated).

## 14. Verification commands and results

| Command | Exit | Result |
|---|---|---|
| backend `tsc --noEmit`, `eslint .`, `npm run build` | 0 / 0 / 0 | clean |
| backend `prisma validate` | 0 | valid (needs `DATABASE_URL`; there is no `.env` in this clone) |
| backend `jest --runInBand` | 0 | 31 suites, 97 tests |
| root `npm run typecheck` (shared, frontend, electron) | 0 | clean |
| root `npm run lint` | 0 | clean |
| root `npm test` | 0 | 17 files, 75 tests |
| root `npm run build` | 0 | built |
| `npm --workspace=electron run build` | 0 | built |
| `npm run electron:test` | 0 | 3 files, 8 tests |
| frontend `npm run test:integration` | 0 | 2 files, 11 tests |
| `node frontend/e2e/scenarioA.e2e.mjs` | 0 | 32 / 32 steps, 73 / 73 figures |
| `node electron/e2e/desktopSmoke.mjs` | 0 | 47 / 47 checks, 0 console errors, 0 external requests |

SQLite integrity: checked by the app itself at each of the three desktop launches (logged as passed) and on every database created by the lifecycle tests. No Electron process was left running after the runs.

## 15. Files

New: `electron/` (`package.json`, `tsconfig.json`, `src/main.ts`, `preload.ts`, `protocol.ts`, `paths.ts`, `backendManager.ts`, `dbLifecycle.ts`, `ipc.ts`, `ipcSchemas.ts`, `logger.ts`, `electron.test.ts`, `lifecycle.test.ts`, `recovery.test.ts`, `e2e/desktopSmoke.mjs`), `frontend/src/lib/desktopBridge.ts`, `backend/tests/e1DesktopSecurity.test.ts`, `qa-evidence/E1/`, this report.

Changed: `package.json`, `package-lock.json`, `backend/package.json`, `backend/src/app.ts`, `backend/src/config/env.ts`, `backend/src/server.ts`, `backend/src/middleware/errorHandler.ts`, `frontend/src/services/apiClient.ts`, `frontend/src/lib/reportExport.ts`, `frontend/src/lib/spreadsheet.ts`, `frontend/src/components/common/ImageUploadBox.tsx`, `frontend/src/features/trade/TradeDocumentModal.tsx`, `frontend/src/features/utilities/DataBackupPage.tsx`, `IMPLEMENTATION_LOG.md`, `BACKEND_ARCHITECTURE.md`, `README.md`.

Nothing was committed or pushed.

## 16. Open decisions before R1

1. Electron version: confirm 35.7.5 is still a supported line, or approve moving to a current one before packaging. The APIs used are long-standing, so the change should be small, but the full desktop run must be repeated.
2. Urdu font file and licence.
3. One workspace per Windows user (current) or one shared workspace per PC.
4. Dependency advisories from `npm audit` (unchanged from QA) still need approval for major upgrades.
5. An invoice PDF button was added to the document window with the fixed label "PDF"; say if it should be translated or removed.

## 17. Remaining blockers

None for the scope of E1. Items in sections 13 and 16 are installer, hardware or owner-decision matters.

## 18. Final decision

E1 COMPLETED AND VERIFIED — APPROVED FOR R1
