# I1 — Frontend-Backend Integration & Runtime Mock Removal: QA Report

**Project:** Junaid POS System — iSysware offline trading ERP
**Batch:** Prompt 09 — I1
**Date:** 2026-12-03
**Workspace actually used:** `D:\hammad\Junaid-POS-System` (the prompt's `E:\Projects\Crockery Store` does not exist on this PC)
**Machine:** Windows 10 Pro 10.0.19045 x64, Node v24.19.0, npm 11.17.0, Microsoft Edge (headless) for browser runs

---

## 1. Result in one paragraph

The React application now runs only against the local backend and its SQLite database. The IndexedDB mock service is no longer imported by any production file and is absent from the production bundle; it survives solely as a test double for component tests. The mandatory Scenario A was posted through the real screens in a real browser against a fresh SQLite database and every figure matched (Cash 190,100; Bank 109,000; Receivables 1,600; Staff Advances 400; Inventory 900; Payables 1,000; Capital 300,000; Net Sales 2,900; COGS 1,600; Net Profit 1,000; Total Assets = Liabilities + Equity = 302,000; Trial Balance 303,900 = 303,900; stock 6 pcs). All automated suites pass.

## 2. What changed

### Frontend
| Area | Change |
|---|---|
| `frontend/src/services/erpService.ts` | Constructs only `HttpErpService`. No mock import, no `window.electronErp` branch, no fallback. |
| `frontend/src/services/apiClient.ts` (new) | Loopback-only base URL (`window.__ERP_API_BASE_URL__` → `VITE_API_BASE_URL` → `http://127.0.0.1:4000`; anything not loopback is refused). Bearer token in `sessionStorage` only. `X-Idempotency-Key` on commands. Safe reads retried twice; **mutations never retried**. Server internals/stack traces never shown. 401 clears the session and notifies the app. |
| `frontend/src/services/httpErpService.ts` (new) | Every `IErpService` method mapped to a backend endpoint, with shared-zod validation before sending. |
| `frontend/src/features/auth/OwnerSetupPage.tsx` (new) | First-run "Create the Owner account" screen. No default or pre-filled credentials. |
| `LoginPage.tsx` | Demo-credential hint, `demo123` auto-fill and default username removed. |
| `App.tsx` | Owner-setup gate; blocking "Local ERP service unavailable" screen with Retry (no data shown, no fallback). Sale screens keyed per route. |
| `store/useAppStore.ts` | `storageBackend: 'sqlite'`, `requiresOwnerSetup`, `bootstrapError`, `setupOwner`, `endSession`; settings re-read after login. |
| `layouts/AppShell.tsx` | A screen the user may not open is never mounted (previously it rendered briefly before redirecting). |
| `DataBackupPage.tsx` | Real SQLite backup files: Backup Now, download, restore from history or from an uploaded `.db`, forced re-login after restore, failed backups flagged and not restorable, real database path and backup folder shown (hard-coded "planned" paths removed). |
| `ResetTestDataPage.tsx` | Destructive buttons hidden on the real database, with an explanation. Posted records are never bulk-deleted (PRD: reset is demo-only). |
| `locales/en.json`, `locales/ur.json` | New `api.*`, `auth.*`, `setup.*`, `backup.*` texts in both languages; "DEMO MODE" → "OFFLINE"; browser/JSON/"retained 30 days" wording corrected (no such retention exists). |
| `tests/setup.ts` | Global `vi.mock('@/services/erpService')` supplies the in-memory test double to component tests only. |

### Shared contract
`BootstrapPayload.requiresOwnerSetup`, `storageBackend: 'sqlite'`; `setupOwner`; `downloadBackupFile` (replaces JSON snapshot text); `restoreBackup(source)` (history id or file); `createBackupSnapshot` returns `{ meta | null }`; `getBackupPreferences` also returns `databasePath` / `backupDirectory`; `ownerSetupSchema`; `InventoryMovementKind` gains `damaged_return`; `DemoBackupMeta.status`.

### Backend (narrow fixes found by the contract audit)
| Fix | Why |
|---|---|
| `common/security/readAccess.ts` (new) and list GET routes | A user granted one page could not read the datasets that page renders. Each list endpoint now accepts any privilege whose page displays that dataset; users with none are still refused. Write endpoints unchanged. |
| `req.validatedQuery` in 8 route files | `?flag=false` was treated as true (raw query string). |
| `GET /api/sales/last-rates`; `lastPurchaseRate` in inventory summary | The sale and purchase screens need them; previously only the mock provided them. |
| Refund settlement `kind` → `Refund received` / `Refund paid` | Matched the shared domain values the screens filter on. |
| Automatic backup: at most one per business date, honours the preference | The app requests it at owner sign-in; without this every sign-in wrote a file. Day End and Before Restore backups are separate types and unaffected. |
| **Backup history preserved across restore** | History rows live inside the database being replaced, so after a restore the safety backup (and any later backup) vanished from the list and a restore could not be undone from the screen. Rows are now carried forward. |
| JSON body limit 1 MB by default, 512 MB only for restore | Restore uploads a whole database. |
| CORS `exposedHeaders`; restore failure-simulation hook only when `NODE_ENV=test` | Download file name readable by the app; test hook unreachable in production. |
| `sqliteIntegrity.test.ts` | 60 s timeout on the test that spawns the Prisma CLI (exceeded 5 s on this PC). Assertions unchanged. |

No migration was added or edited. Company Profile was not modified. No dependency was added.

## 3. Contract mapping (service method → endpoint)

| Group | Endpoints |
|---|---|
| Bootstrap / auth | `GET /api/system/bootstrap`, `GET /api/auth/me`, `POST /api/auth/setup-owner`, `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/check-route` |
| Settings | `GET /api/system/settings`, `PUT /api/system/language`, `PUT /api/system/company`, `GET/PUT /api/units` |
| Contacts / employees / products | `GET/POST /api/contacts`, `PUT/DELETE /api/contacts/:id`, `PATCH …/active`; same for `/api/employees`, `/api/products`; `PATCH /api/products/:id/package-sizes`; `POST /api/products/bulk-import` |
| Accounts / openings | `GET/POST /api/accounts`, `PUT /api/accounts/:code`, `GET /api/opening-balances`, `POST /api/opening-balances/{contact,stock,cash}` |
| Inventory / purchases | `GET /api/inventory/summary`, `GET /api/inventory/movements`, `POST /api/inventory/events`, `GET/POST /api/purchases`, `POST /api/purchases/returns`, `GET /api/purchases/supplier-refs/:contactId` |
| Sales | `GET/POST /api/sales`, `POST /api/sales/returns`, `GET /api/sales/last-rates` |
| Payments | `GET /api/payments/{contact-balances,open-items,staff-balances,salary-accruals,expenses,settlements,journals}`, `POST /api/payments/{batch,party-setoff,salary-accruals}` |
| Vouchers | `GET/POST /api/vouchers`, `POST /api/vouchers/{transfer,other-income}` |
| Users | `GET/POST /api/users`, `PUT /api/users/:id`, `PUT /api/users/:id/privileges` |
| Day End / backup | `GET /api/day-end`, `POST /api/day-end/close`, `GET /api/backups/history`, `POST /api/backups`, `GET /api/backups/:id/download`, `GET/PUT /api/backups/preferences`, `POST /api/backups/restore` |
| `resetDemoWorkspace` | No endpoint by design; returns a clear "not available" error. |

Reports are still calculated in the renderer from these list endpoints using the shared pure calculation functions (same formulas the backend uses). The backend's `/api/reports/*` endpoints return the same figures (compared in the browser run) but the screens do not call them yet — see §7.

## 4. Verification actually run (final state, 2026-12-03)

| Command | Exit | Result |
|---|---|---|
| root `npm run typecheck` (shared + frontend) | 0 | clean |
| root `npm run lint` | 0 | clean |
| root `npm test` | 0 | **17 files, 74 tests passed** |
| root `npm run build` | 0 | built (Vite chunk-size warning only) |
| `frontend`: `npm run test:integration` | 0 | **7 tests passed** — production `HttpErpService` against the compiled backend and a fresh temp SQLite DB |
| `node frontend/e2e/scenarioA.e2e.mjs` | 0 | **29/29 steps, 73/73 figures, 0 console errors, 0 failed requests** |
| `backend`: `npx tsc --noEmit` | 0 | clean |
| `backend`: `npx eslint .` | 0 | clean |
| `backend`: `npm run build` | 0 | clean |
| `backend`: `npx jest` | 0 | **28 suites, 82 tests passed** |
| `backend`: `npx prisma validate` | 0 | valid |
| `backend`: `npx prisma migrate status` | 0 | up to date (4 migrations) |
| Dev DB `PRAGMA integrity_check` / `foreign_key_check` | — | `ok` / 0 violations |

Baseline before I1 on this PC: backend 27 suites / 75 tests, frontend 15 files / 59 tests.

One intermediate full backend run showed 5 failures in B5/B6 report suites while a browser automation was running on the same 8 GB machine. The same suites passed alone and the complete suite passed twice afterwards with nothing else running. I attribute it to machine load, but did not prove the cause.

### Browser run (real UI, Edge headless, fresh SQLite database, own backend + preview)
Owner created on the first-run screen → login → supplier, customer, employee, product → Opening Cash 200,000 and Bank 100,000 → credit purchase 10 @ 100 → purchase 10 @ 150 paying 500 → credit wholesale sale 12 @ 200 → paid retail sale 2 @ 250 → recovery 800 → supplier payment 1,000 (bank) → expense 300 → staff advance 400 → transfer 10,000. Then:

| Figure | Expected | Backend API | Screen |
|---|---|---|---|
| Cash | 190,100 | 190,100 | 190,100 |
| Bank | 109,000 | 109,000 | 109,000 |
| Receivables | 1,600 | 1,600 | 1,600 |
| Staff Advances | 400 | 400 | 400 |
| Inventory | 900 | 900 | 900 |
| Payables | 1,000 | 1,000 | 1,000 |
| Owner Capital | 300,000 | 300,000 | 300,000 |
| Retail / Wholesale / Net Sales | 500 / 2,400 / 2,900 | same | same |
| COGS / Gross Profit | 1,600 / 1,300 | same | same |
| Expenses / Net Profit | 300 / 1,000 | same | same |
| Total Assets = Liabilities + Equity | 302,000 | 302,000 | 302,000 (difference 0.00) |
| Trial Balance Dr = Cr | 303,900 | 303,900 | 303,900 (Balanced) |
| Remaining stock | 6 pcs | 6 | 6 |

Also in the same run: Trial Balance exported to CSV (totals present) and Excel (valid `.xlsx`); **Backup Now** downloaded a real SQLite file; **restore from that uploaded file** returned the app to the login screen, the owner signed in again, the Trial Balance was unchanged and the safety backup was listed; a restricted user (Paid Sale only) could open Paid Sale, was bounced from 4 other screens with "Access denied", and the backend answered 403 to 6 direct calls; the token was rejected after logout; all 67 registered routes (every path in the route registry without a parameter) rendered in English and in Urdu (RTL, `lang=ur`) with no console error, failed request, stuck loader or untranslated key.

Evidence: `qa-evidence/I1/scenarioA-result.json` and screenshots in the same folder.

### Service-level integration run (`npm run test:integration`)
Same scenario through the production adapter with no browser: empty database → owner setup (second setup refused, `owner/demo123` refused) → Scenario A → idempotent replay of a repeated sale (same document returned), conflicting replay refused (409), oversell refused → all figures above → users/privileges, day-end state, backup create/download (SQLite header), automatic-backup dedupe → restricted user refused on 6 operations → restore from history removes a later entry, forces re-login, keeps the safety backup.

### Mock-removal evidence
- No file outside `frontend/src/tests` and `frontend/src/mocks` imports the mock (source scan: 0 matches for `mocks/`, `MockErpService`, `demoDb`, `demo123`, `electronErp`).
- `frontend/dist` contains none of `MockErpService`, `demo123`, `readDemoWorkspace`, `isysware-erp-demo`, `memory-fallback`.
- The bundle makes no external network reference: the only `http(s)` strings are XML namespaces and library documentation links.
- Browser IndexedDB/localStorage from the old demo is neither read, migrated nor deleted.

## 5. Defects found during I1 and fixed
1. Page-level users could not load data for their own pages (read permissions).
2. `?flag=false` query flags treated as true.
3. Backup history lost after restore (restore could not be undone from the screen).
4. Sale "Price type" carried over from Credit Sale to Paid Sale (a counter sale could be saved at wholesale type unnoticed).
5. A denied screen mounted briefly and requested data before redirecting.
6. Backup page showed invented storage paths and a non-existent 30-day retention claim.
7. Every owner sign-in created an automatic backup file.

## 6. Developer database
There was no database on this PC before this work; `backend/prisma/erp.db` was created empty by `prisma migrate deploy` (4 migrations). A copy was taken to `backend/prisma/backups/pre-I1-2026-12-03-erp.db` (git-ignored) and verified (`integrity_check = ok`, 0 users, 0 journals). **Honest note:** this copy was taken partway through the batch, not before the first change; the database was empty throughout and its SHA-256 was identical before and after all testing (`2251003a28f9faa4…`). No test wrote to it; every test used a temporary database.

## 7. Not done / limitations (carried to QA and later batches)
- **Reports are computed in the renderer** from backend lists, not fetched from `/api/reports/*`. *(Resolved in Pre-Electron Final Correction 2026-12-04: all report screens now consume `/api/reports/*` via `HttpErpService`.)*
- **Sales list exposes cost** (`costPaisa`) to any user who can read sales; a user without the Profit page can therefore see cost through the API. *(Resolved in QA `sensitiveData.ts` + Sales Summary endpoint.)*
- **Backend prose error messages are English**; they appear untranslated in Urdu mode (keys are translated, free-text messages are not).
- **Jameel Noori Nastaleeq is not installed on this PC**, so Urdu rendered in a fallback face here. No font was substituted or downloaded.
- **Print / PDF** output was not exercised in the browser run (CSV and Excel were). No physical printer exists on this PC.
- **Day End close** was verified at service level (state read) and by existing backend tests, not clicked through in the browser.
- **Urdu sweep** checks rendering, direction, errors and untranslated keys; it is not a human review of Urdu wording or layout.
- **First-run choice of data folder** (TRD §6) belongs to the Electron batch (E1); today the path comes from `DATABASE_URL`.
- The remaining foundation documents (PRD, TRD, SKILLS, FORMULAS) were checked against this batch by a delegated read rather than re-read line by line by me in this session; its findings are reflected above (backup page data path, reset is demo-only, report computation).
- Nothing was committed or pushed.

## 8. How to run
```
backend:   npx prisma migrate deploy ; npm run build ; npm start        (127.0.0.1:4000)
frontend:  npm run dev                                                  (http://localhost:5173)
checks:    npm test ; (frontend) npm run test:integration ; node frontend/e2e/scenarioA.e2e.mjs
```
The first start shows "Create the Owner account". There are no default credentials.

## 9. Decision

**I1 COMPLETED AND VERIFIED**
