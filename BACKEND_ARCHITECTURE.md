# Backend Architecture — Junaid POS System / iSysware Trading ERP

**Baseline:** B1 — Backend Foundation, Authentication, Security & Architecture  
**Date:** 2026-12-02  
**Workspace Root:** `E:\Projects\Crockery Store`  
**Backend Directory:** `E:\Projects\Crockery Store\backend`

---

## 1. Approved Architecture & Conflict Resolution

### Documentation Conflict Recorded & Resolved
- Earlier baseline documentation (`PRD.md`, `TRD.md`, `AGENTS.md` dated `2026-11-28`) referenced `Drizzle ORM + better-sqlite3` without Express.
- The existing backend codebase (`backend/`) and the project owner's explicit **Prompt 01 — B1** directive establish the authoritative backend stack:
  **Node.js + TypeScript + Express.js (local loopback `127.0.0.1` only) + Prisma ORM + SQLite + Shared Zod schemas + Decimal.js + Pino + Jest/Supertest**.
- `PRD.md`, `TRD.md`, `AGENTS.md`, `SKILLS.md`, and `FORMULAS_AND_CALCULATIONS.md` are preserved untouched as canonical domain and financial specifications.
- **Validation Standard Resolution:** `Joi` is retained strictly for `.env` startup configuration validation (`backend/src/config/env.ts`), while **all business and API request payloads validate using Zod** (reusing `@isysware/shared` Zod schemas wherever defined).
- **Password Hashing Resolution:** `bcrypt@6.0.0` (native C++ addon in `backend/package.json`) presents ABI rebuild risk across Node `v26.13.1` and future Electron packaging. Per `TRD.md §5` and `SKILLS.md §1`, B1 uses Node's built-in `node:crypto` **`scrypt`** (`N=16384, r=8, p=1, keylen=64`, random 16-byte salt) with `crypto.timingSafeEqual` — zero native ABI friction offline on Windows.

---

## 2. Coherent Monorepo Workspace Structure

```text
E:\Projects\Crockery Store\
├── package.json                     (root npm workspaces: ["shared", "frontend"])
├── package-lock.json
├── .gitignore
├── PRD.md / TRD.md / AGENTS.md / SKILLS.md / FORMULAS_AND_CALCULATIONS.md
├── IMPLEMENTATION_LOG.md
├── FINAL_FRONTEND_QA_REPORT.md
├── MOCK_DATA_CLEANUP_REPORT.md
├── BACKEND_ARCHITECTURE.md
├── B1_BACKEND_QA_REPORT.md
├── MOCK_DATA_REMOVAL_TRACKER.md
├── Pos System/                      (read-only HTML reference)
├── Backups/                         (git-ignored local DB & workspace backups)
├── shared/                          (@isysware/shared: domain types, Zod schemas, Decimal/FIFO/accounting engines)
├── frontend/                        (@isysware/frontend: React/Vite/Tailwind/V35 UI, temporarily backed by MockErpService)
└── backend/                         (erp-backend: Express + Prisma + SQLite)
    ├── prisma/
    │   ├── schema.prisma            (SQLite datasource + B1 models)
    │   ├── erp.db                   (development SQLite database; git-ignored)
    │   └── migrations/
    │       ├── migration_lock.toml  (provider = "sqlite")
    │       └── 20261202141351_b1_foundation/migration.sql
    ├── src/
    │   ├── app.ts                   (createApp factory + middleware + routers)
    │   ├── server.ts                (HTTP bootstrap on 127.0.0.1 + graceful shutdown)
    │   ├── config/env.ts            (Joi env validation + deterministic SQLite URL resolution)
    │   ├── db/index.ts              (DB exports)
    │   ├── lib/
    │   │   ├── logger.ts            (Pino logger with secret redaction)
    │   │   └── prisma.ts            (Prisma client, WAL/FULL/FK/busy_timeout PRAGMAs, neutral init)
    │   ├── shared/index.ts          (re-export bridge to ../../../shared/src)
    │   ├── types/express.d.ts       (Request.auth / validatedQuery types)
    │   ├── common/
    │   │   ├── errors/AppError.ts
    │   │   ├── precision/money.ts   (shared Decimal/paisa helpers + safe bounds + balanced journal guard)
    │   │   ├── security/
    │   │   │   ├── jwt.ts           (HS256 explicit algorithm, issuer/audience, strict claim validation)
    │   │   │   ├── password.ts      (Node crypto scrypt + constant-time verify + dummy timing protection)
    │   │   │   └── sanitize.ts      (recursive secret/token/password redaction for audit & logs)
    │   │   ├── transactions/
    │   │   │   └── transactionManager.ts (serialized SQLite writes, retry, idempotency, sequence counters, date guard)
    │   │   └── validation/zodValidate.ts
    │   ├── middleware/
    │   │   ├── auth.ts              (requireAuth, requireProtectedOwner, requireRoutePermission)
    │   │   ├── errorHandler.ts      (Zod, Joi, AppError, Prisma P2002/P2003/P2025, JSON syntax; zero stack leaks)
    │   │   ├── notFound.ts
    │   │   └── validate.ts          (re-exports validateZod)
    │   ├── controllers/root.controller.ts
    │   ├── route/root.routes.ts
    │   └── modules/
    │       ├── auth/                (setup-status, setup-owner, login, me, logout, check-route)
    │       ├── users/               (listUsers, create/update operator with protected-owner immutability)
    │       ├── permissions/         (catalog + route-level RBAC assignment)
    │       ├── audit/               (append-only AuditLog service + owner-only read API)
    │       ├── system/              (bootstrap public config, settings, language, company profile)
    │       └── health/              (live SQLite + initialization readiness check)
    └── tests/                       (isolated temp SQLite test suites)
```

---

## 3. Shared Code Integration & Build Compilation

- `frontend/` and `shared/` retain their locked npm workspace tree (`typescript@5.7.3`, `eslint@9`, `zod@3.25.76`).
- `backend/` maintains its own `node_modules` and `package-lock.json` (`typescript@6.0.3`, `express@5.3.0`, `prisma@6.19.3`, `zod@3.24.1`, `decimal.js@10.6.0`) to prevent toolchain version collisions.
- `backend/tsconfig.json` includes `["src/**/*", "../shared/src/**/*"]` with `"rootDir": ".."` and `"paths"` pinning `zod` and `decimal.js` to `./node_modules/*` so TypeScript compiles both `backend/src` and `shared/src` into `backend/dist/` using one canonical type graph.

---

## 4. Security, RBAC, and Audit Architecture

1. **Loopback-Only Binding & CORS:** Server listens exclusively on `127.0.0.1` (validated by `env.ts`), with Helmet headers, `1mb` JSON limit, and CORS restricted to `localhost`, `127.0.0.1`, and `file://`.
2. **First-Run Owner Provisioning:** Atomic transaction + SQLite partial unique index (`User_single_protected_owner_idx` on `isProtectedOwner WHERE isProtectedOwner = 1`) ensures concurrent or duplicate `POST /api/auth/setup-owner` requests cannot create a second owner.
3. **JWT + Stateful Session Enforcement:** Login issues `HS256` JWTs paired with persistent `AuthSession` rows (`jti` + `tokenVersion`). Every protected request verifies:
   - JWT signature, algorithm (`HS256`), issuer, audience, and expiry
   - Session existence in SQLite, `revokedAt IS NULL`, and `expiresAt > now`
   - `User.active === true` and matching `User.tokenVersion`
   Deactivating a user or changing their password immediately increments `tokenVersion` and revokes active `AuthSession` rows in the same transaction.
4. **Server-Side RBAC:** `requireProtectedOwner` guards `/api/users`, `/api/permissions`, and `/api/audit`. `requireRoutePermission(routeId)` delegates to `isRouteAllowed()` from `@isysware/shared`. Protected admin-only routes (`users`, `privileges`, `backup`, `reset27`) cannot be assigned to operators.
5. **Append-Only Audit Trail:** `AuditLog` uses SQLite `BEFORE UPDATE` and `BEFORE DELETE` triggers (`RAISE(ABORT, ...)`), records verified JWT actor identity (`req.auth`) rather than client-supplied IDs, and redacts all secret/password/token fields before persistence.

---

## 5. Financial Precision & Transaction Foundation

- **Monetary Amounts:** Integer paisa (`Number.isSafeInteger`, bounded by `MAX_SAFE_PAISA = 100_000_000_000_000`) via `@isysware/shared` `Decimal.js` helpers (`roundMoney`, `toMinorUnits`, `fromMinorUnits`, `computeTradeBillTotals`, `distributeByLargestRemainder`).
- **Quantities & FIFO:** Decimal string quantities (`qtyRound` to 9 decimal places internally, max 3 decimals for measured entry units, strict integers for count/packaging units) and `@isysware/shared` `calculateFifoConsumption`.
- **Journal Invariant Helper:** `assertBalancedJournalLines()` enforces minimum 2 single-sided positive lines and exact `Σ Debit === Σ Credit`.
- **Transaction & Idempotency Infrastructure:** `runInTransaction()` serializes SQLite writes with `SQLITE_BUSY` retry; `executeIdempotentCommand()` stores canonical payload SHA-256 hashes in `IdempotencyRecord` to replay identical retries and reject mismatched payloads (`409 CONFLICT`); `allocateNextSequence()` provides atomic document numbering; `assertOpenBusinessDate()` validates `YYYY-MM-DD` against `WorkspaceConfig.businessDate`.

---

## 6. Electron Packaging & Database Path Separation

- **Development DB:** `E:\Projects\Crockery Store\backend\prisma\erp.db` (resolved deterministically from `DATABASE_URL="file:./erp.db"` relative to `prisma/`).
- **Automated Test DBs:** Ephemeral SQLite files under `os.tmpdir()` created per Jest run/worker and removed in teardown.
- **Future Electron Production DB:** Set `DATABASE_URL="file:<writable_userData_dir>/Database/trading_erp.sqlite"` outside `app.asar`, and ensure Prisma SQLite query engine binary (`node_modules/.prisma/client/*.dll.node`) is unpacked (`asarUnpack`) during `electron-builder` NSIS packaging in Phase E1/R1.

## 5. B2 Business Modules Mounted (`backend/src/app.ts`)
- `/api/contacts` (`contactsRouter`) — Canonical Contacts (Customers, Suppliers, Dual-Role Parties)
- `/api/employees` (`employeesRouter`) — Employees & Salary Configuration
- `/api/units` (`unitsRouter`) — Unit Settings (`ALL_UNITS` / active product unit protection)
- `/api/products` (`productsRouter`) — Products (`BT-101+`), Package Sizes, & Atomic Bulk Import
- `/api/accounts` (`accountsRouter`) — Chart of Accounts (`DEFAULT_COA` + `POSTED`-journal derived balances)
- `/api/opening-balances` (`openingBalancesRouter`) — Opening Contact, Opening Stock (FIFO), & Opening Cash/Bank

## 6. B3 Business Modules Mounted (`backend/src/app.ts`)
- `/api/inventory` (`inventoryRouter`) — Inventory Summary, Movements, FIFO Layers & Stock Events (`foc_in`, `expiry`, `breakage`)
- `/api/purchases` (`purchasesRouter`) — Purchases, Supplier Invoice Refs, & Purchase Returns

## 7. B4 Business Modules Mounted (`backend/src/app.ts`)
- `/api/sales` (`salesRouter`) — Paid/Credit/Retail/Wholesale Sales, COGS, & Resellable/Damaged Sales Returns

## 8. B5 Business Modules Mounted (`backend/src/app.ts`)
- `/api/payments` (`paymentsRouter`) — Recoveries, Payments, Advances, Expenses, Staff Salaries & Set-offs
- `/api/vouchers` (`vouchersRouter`) — Vouchers (`JV/CPV/CRV/BPV/BRV`), Account Transfers, Other Income, Owner Capital & Reversals

## 9. B6 Business Modules Mounted (`backend/src/app.ts`)
- `/api/reports` (`reportsRouter`) — Read-only snapshot-consistent Reporting & Ledgers (`/dashboard`, `/trial-balance`, `/profit-loss`, `/balance-sheet`, `/general-ledger`, `/cash-book`, `/daily-transactions`, `/contact-ledger`, `/contact-balances`, `/employee-ledger`, `/stock`, `/product-ledger`, `/sales-summary`, `/purchase-summary`, `/recovery`, `/expenses-detail`)

## I1 integration notes (2026-12-03)
- **Renderer client:** `frontend/src/services/apiClient.ts` + `httpErpService.ts`. Loopback-only base URL, bearer token in `sessionStorage`, `X-Idempotency-Key` taken from the command's request id, mutations never retried automatically.
- **Read access:** list (GET) endpoints use `requireAnyRoutePermission(READ_ACCESS.<dataset>)` from `src/common/security/readAccess.ts` — a user may read a dataset only if they hold at least one page privilege that displays it. Write endpoints keep their own checks.
- **Query flags** are read from `req.validatedQuery` (the zod-parsed value), never from the raw query string.
- **Added endpoints/fields:** `GET /api/sales/last-rates`; `lastPurchaseRate` in `GET /api/inventory/summary`; `databasePath` and `backupDirectory` in `GET /api/backups/preferences` (owner only).
- **Backups:** `POST /api/backups {type:'Automatic'}` creates at most one automatic backup per business date and respects the preference. Restore carries the backup-history rows forward into the restored database so the safety backup stays listed and restorable.
- **Body limits:** 1 MB JSON by default; 512 MB only on the restore endpoints.

## QA hardening (2026-12-03)

- Journal reversal: migration `20261203230000_qa_journal_reversal_hardening` lets a POSTED journal become REVERSED only when its POSTED compensating entry exists, with every other header field unchanged, and allows one reversal per journal (unique index on `reversalOfEntryId`).
- Sensitive figures: `src/common/security/sensitiveData.ts` removes cost and profit fields from sales, sale-return and sales-report responses unless the user is the Owner or holds Profit & Loss, and withholds non-cash ledger balances from users with entry pages only. `/api/reports/dashboard` requires a reporting page.
- Read consistency: `src/middleware/consistentRead.ts` holds the shared read lock for the whole GET request on the list routers; report, Day End and backup services take the same lock themselves. The lock is not re-entrant, so the middleware must not be mounted on routers whose handlers take it.
- Request bodies: 1 MB limit everywhere; the restore upload (up to 512 MB) is parsed inside the backup router after the Owner check. Oversized bodies answer 413.
- `/docs` (Swagger UI) is served only when `NODE_ENV` is not `production`.

## E1 desktop shell (2026-12-06)

- The backend is started by the Electron main process as a child of Electron's own Node runtime (`ELECTRON_RUN_AS_NODE=1`), bound to `127.0.0.1` on a free port chosen at each launch. Closing its input stream (`ERP_WATCH_STDIN=1`) triggers the normal graceful shutdown.
- `ERP_DESKTOP_TOKEN`: when set, every `/api` request must carry the same value in `X-Desktop-Token` (403 otherwise). `ERP_ALLOWED_ORIGIN`: when set, it is the only web origin granted by CORS; other origins receive 403.
- Production data lives under `%APPDATA%\iSysware Trading ERP\` (`Database\trading_erp.sqlite`, `Backups\`, `Logs\`, `config\`). `DATABASE_URL`, `ERP_BACKUP_DIR` and `JWT_SECRET` are supplied by the shell; no `.env` is used on the client PC.
- Before the backend starts, the shell inspects `_prisma_migrations`, refuses databases from a newer version or with an interrupted migration, takes a verified `VACUUM INTO` safety copy when an upgrade is pending, runs `prisma migrate deploy`, and checks integrity and foreign keys. `prisma` is therefore a runtime dependency of the backend.
- Details and verification: `E1_ELECTRON_DESKTOP_QA_REPORT.md`.
