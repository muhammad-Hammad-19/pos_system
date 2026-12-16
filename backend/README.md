# Junaid POS System / iSysware ERP Backend (`erp-backend`)

Offline Windows desktop ERP backend service built with **Node.js + TypeScript + Express + Prisma + SQLite**.

## Local Setup & Scripts

1. Copy `.env.example` to `.env` and configure a strong `JWT_SECRET` (at least 16 characters; never use placeholder secrets in production):
   ```powershell
   Copy-Item .env.example .env
   ```
2. Install dependencies & generate Prisma Client:
   ```powershell
   npm.cmd install
   npx.cmd prisma generate
   ```
3. Deploy SQLite migrations:
   ```powershell
   npx.cmd prisma migrate deploy
   ```
4. Available commands:
   - `npm.cmd run dev` — Run development server (`127.0.0.1:4000`) with `nodemon` + `tsx`
   - `npm.cmd run typecheck` — Strict TypeScript check (`tsc --noEmit`)
   - `npm.cmd run lint` — ESLint check
   - `npm.cmd run build` — Compile `backend/src` + `../shared/src` into `dist/`
   - `npm.cmd start` — Run compiled production server (`node dist/backend/src/server.js`)
   - `npm.cmd test` — Run Jest + Supertest integration tests using **isolated temporary SQLite databases** in `os.tmpdir()`

## Database Paths & Isolation

- **Development SQLite DB:** `E:\Projects\Crockery Store\backend\prisma\erp.db` (`DATABASE_URL="file:./erp.db"` resolves relative to `prisma/`).
- **Automated Tests:** Every Jest run creates an ephemeral SQLite database inside `%TEMP%` (`os.tmpdir()`), runs `prisma migrate deploy`, and never reads or writes `prisma/erp.db`.
- **Swagger / OpenAPI Docs:** Available locally at `http://127.0.0.1:4000/docs` while running.

## Implemented B1 Endpoints

- `GET /` — Root status
- `GET /health`, `GET /api/health` — Live SQLite connectivity & owner setup readiness (`503` if DB unavailable)
- `GET /api/system/bootstrap` — Public pre-login settings (`language`, `timezone`, branding, `initialized`)
- `GET /api/system/settings` — Authenticated workspace settings
- `PUT /api/system/language` — Update language & timezone (`language` permission required)
- `PUT /api/system/company` — Update company profile & logo (`company` permission required)
- `GET /api/auth/setup-status` — First-run owner setup check
- `POST /api/auth/setup-owner` — One-time protected owner provisioning (blocked once initialized)
- `POST /api/auth/login` — Rate-limited login issuing `HS256` JWT + persisted `AuthSession`
- `GET /api/auth/me` — Current authenticated user & privileges
- `POST /api/auth/logout` — Revoke current session
- `POST /api/auth/check-route` — Server-side route privilege check
- `GET /api/users`, `POST /api/users`, `PUT /api/users/:id` — Protected owner user management
- `PUT /api/users/:id/privileges`, `GET /api/permissions/catalog` — Protected owner RBAC management
- `GET /api/audit` — Owner-only read-only audit log query
- `GET/POST/PUT/PATCH/DELETE /api/contacts` — Canonical Contacts (Customers, Suppliers, Dual-Role Parties)
- `GET/POST/PUT/PATCH/DELETE /api/employees` — Employees & Salary Configuration
- `GET/PUT /api/units` — Unit Settings (`ALL_UNITS` / active product unit protection)
- `GET/POST/PUT/PATCH/DELETE /api/products` & `POST /api/products/bulk-import` — Products (`BT-101+`), Package Sizes, & Atomic Bulk Import
- `GET/POST/PUT /api/accounts` — Chart of Accounts (`DEFAULT_COA` + `POSTED`-journal derived balances)
- `GET /api/opening-balances`, `POST /api/opening-balances/contact`, `POST /api/opening-balances/stock`, `POST /api/opening-balances/cash` — Opening Balances & Register
- `GET /api/inventory/summary`, `GET /api/inventory/movements`, `GET /api/inventory/layers`, `POST /api/inventory/events` — Inventory, FIFO Layers & Stock Events (`foc_in`, `expiry`, `breakage`)
- `GET /api/purchases`, `GET /api/purchases/:id`, `GET /api/purchases/supplier-refs/:contactId`, `POST /api/purchases`, `POST /api/purchases/returns` — Purchases & Purchase Returns
- `GET /api/sales`, `GET /api/sales/:id`, `POST /api/sales`, `POST /api/sales/returns` — Paid/Credit/Retail/Wholesale Sales & Resellable/Damaged Sales Returns
- `GET/POST /api/payments/*` (`/open-items`, `/contact-balances`, `/staff-balances`, `/salary-accruals`, `/expenses`, `/settlements`, `/journals`, `/batch`, `/party-setoff`, `/advance-offset`) — Recoveries, Payments, Advances, Salaries, Expenses & Set-offs
- `GET/POST /api/vouchers/*` (`/`, `/transfer`, `/other-income`, `/capital-contribution`, `/:id/reverse`) — Vouchers (`JV/CPV/CRV/BPV/BRV`), Transfers, Other Income, Capital & Controlled Reversals
- `GET /api/reports/*` (`/dashboard`, `/trial-balance`, `/profit-loss`, `/balance-sheet`, `/general-ledger`, `/cash-book`, `/daily-transactions`, `/contact-ledger`, `/contact-balances`, `/employee-ledger`, `/stock`, `/product-ledger`, `/sales-summary`, `/purchase-summary`, `/recovery`, `/expenses-detail`) — Read-only Reports & Ledgers
