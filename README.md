# Junaid POS System — iSysware Trading ERP

Offline Windows desktop trading & accounting ERP (`React + Vite + TypeScript + Node.js + Express + Prisma + SQLite + Electron`).

## Workspace Layout

- `shared/` (`@isysware/shared`): Canonical domain types, Zod schemas, Decimal.js financial/unit/FIFO/accounting calculations, Chart of Accounts, and `IErpService` contract.
- `frontend/` (`@isysware/frontend`): React + Tailwind + shadcn/ui V35 Red & White desktop UI (since I1 it runs only against the local backend and SQLite; `MockErpService` is a test double for component tests).
- `backend/` (`erp-backend`): Local loopback (`127.0.0.1`) Express + Prisma + SQLite backend service (Batch B1 completed: auth, RBAC, audit, system config, transaction & precision foundation).
- `Pos System/`: Read-only approved HTML interactive reference (`Offline_ERP_Interactive_Prototype_v34.html`).

## Commands

- **Shared & Frontend (`E:\Projects\Crockery Store`):**
  - `npm.cmd run typecheck`
  - `npm.cmd run lint`
  - `npm.cmd run build`
  - `npm.cmd test`
- **Backend (`E:\Projects\Crockery Store\backend`):** See [backend/README.md](backend/README.md).

## Desktop application (E1)

- Build everything: `npm run electron:build`
- Start the desktop app from source: `npm run electron:start`
- Electron unit and lifecycle tests: `npm run electron:test`
- Full desktop check in an isolated temporary data folder: `node electron/e2e/desktopSmoke.mjs`
- Data folder: `%APPDATA%\iSysware Trading ERP\`. Set `ERP_DATA_DIR` to use another folder (tests do this).
- The first launch shows Owner Setup; there are no default credentials.
