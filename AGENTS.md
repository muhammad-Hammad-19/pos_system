# AGENTS.md — Antigravity operating instructions

Project: Junaid POS System / iSysware offline trading ERP. Baseline 1.0 (2026-11-28).

## Mandatory startup for EVERY session/task/batch
1. Read PRD.md, TRD.md, AGENTS.md, SKILLS.md and FORMULAS_AND_CALCULATIONS.md in full. Read actual project state, git status, package manifests, tests and prior implementation log. Locate approved HTML in `Pos System/Offline ERP Interactive Prototype v2.html` or `reference/Offline_ERP_Interactive_Prototype_v34.html`; inspect effective rendered behavior and final overrides. Confirm it is V34 (V34 backup archive block), not historical v2. Preserve file. If missing/mismatch, report; never silently replace design. Do not execute untrusted scripts outside a sandbox; local browser reference inspection is permitted.
2. State authorized scope, affected modules, dependencies, acceptance tests and exclusions. Latest explicitly approved user requirements override stale reference behavior; PRD controls scope, TRD architecture, formula doc calculations. Escalate conflicts; do not redesign or invent new financial rules silently. Do not implement future phases without approval.
3. Work in small batches, use existing components/services, no duplicate engine or stale alternate implementation. Run verification and report actual results, not promises. Update `IMPLEMENTATION_LOG.md` and tests; foundational changes require explicit owner decision, documented in all affected docs. Never overwrite approved docs with generated summaries.

## Locked decisions
Windows desktop only, no mobile/browser product, cloud or Express. Frontend React/Vite/TS/Tailwind/shadcn/Lucide. Inter English, Jameel Noori Nastaleeq Urdu ONLY; saved settings determine language even on login; RTL right sidebar, LTR left. No tax anywhere. Home shortcuts not dashboard. Legacy-style tables and entry-only voucher screens, approved V35 red-white layout (`#892426` sidebar, `#B33132` primary, `#922426` hover, `#F9E9E6` table headers, `#F7F5F4` background, `#FFFFFF` panels, `#E7BC75` gold accent, `#262626` primary text, `#E5DAD8` borders). Party one canonical contact with dual capabilities, accessible in both relevant selectors and combined party view. No separate duplicate party IDs, no silent netting. Receipts/payments FIFO allocation; all financial records source-linked, reports read-only. No direct stock editing, no posted record deletion. Demo reset only. A4/A5/80mm invoices. No unsupported substitutions or new libraries without reason/approval.

## Work sequence and exit gates
| Batch | Scope | Verification gate |
|---|---|---|
| F0 | Read docs/reference, dependency plan, frontend scaffold, shared interfaces, fonts/tokens, routes/layout, login/home, locale/timezone | Clean build, typecheck, EN/UR screenshots, no native DB/API; font availability reported |
| F1 | Master Accounts, company/logo, contacts/party, employee, products/barcodes/images, units/language, imports | Dual role, search, unique IDs, unit constraints, persistence, import preview |
| F2 | Opening Balances, stock/FIFO and purchase/stock return/FOC | Openings not income, exact unit conversion, layers, stock checks, return reasons |
| F3 | Paid Sale / Credit Sale, item/invoice returns, invoice history | Retail/wholesale, anonymous vs credit, change/due, refund accounts, cost reversal |
| F4 | Receipt/Payment workflows (Customer, Supplier, Party, Staff, Expense Payment) | Multiple rows, oldest-first allocation, separate Receipt From Party / Payment To Party & set-off, salary and expenses |
| F5 | Accounts Transactions and COA, JV/CPV/CRV/BPV/BRV, cash/bank and statements | Balanced entries, no controls bypass, trial balance and balance sheet equality |
| F6 | Reports & Ledgers all agreed pages and printing/export UI | Today/date filters, ledger directory/detail, no redundant panels, PDF/XLSX/CSV and 3 formats |
| F7 | Utilities, users/privileges, Day End, demo backup/reset | Denied actions, protected owner, restart persistence, close locks dates, demo restore |
| F8 | Complete frontend regression and owner acceptance | Every route EN/UR, no dead actions, test/build pass, no production claims |
| B1 | Backend domain/services/security (after explicit approval) | Formula parity, validation, RBAC, transaction contract |
| D1 | SQLite schema/migrations/repositories | Data integrity, test DB rollback, reconciliation, backup |
| E1 | Electron main/preload/IPC/native print/files | Secure bridge, offline Windows run, data recovery |
| R1 | Release testing and NSIS installer | Clean Windows offline install/upgrade, restore drill, real printers, release approval |

Dependencies: foundation service contracts and shared calculation core can be introduced early even when later UI not yet implemented; mock posting must be real functional demo logic, not random balances. Do not start next batch unless asked; never mark a phase finished with failed/unrun required tests. User may combine related batches explicitly; preserve verification.

## Coding and safety rules
Strict TS, stable IDs, canonical DTOs, Decimal.js and pure calculations; no direct Math.round financial engine. Zod validates both UI and later backend. Local assets only. Do not embed real customer records, credentials, private data or font binaries without appropriate rights. No use of real DB during frontend. Do not install arbitrary tooling or run destructive commands, wipe folders, reset git, remove user work, alter production DB or perform network deployment. No arbitrary `eval`, HTML injection, dynamic SQL, raw IPC. Escape user text. Never expose file system to renderer. Read-only reports and exports no mutations. Handle all errors explicitly; do not use fake toasts or silent fallback. Test seeded fixtures isolated from user data. Keep `.gitignore` and lockfile correct. Do not commit backups, keys or local DB.

## Per-batch verification report template
- Batch ID and requirements implemented; exact files changed.
- Reference parity (screens/routes, EN/UR, viewports, differences and reason).
- Commands run and actual exit status (install if needed, typecheck, lint, unit tests, build, UI tests).
- Functional test cases and expected vs actual results; financial reconciliation evidence where applicable.
- Native/deferred actions explicitly labelled; blockers and unresolved defects; don't claim visual inspection if not performed.
- Next recommended batch, but STOP after delivering current batch.

## First prompt (copy to Antigravity after files are in root)
Read all five foundation documents completely, inspect the approved HTML V34 reference in Pos System (filename v2 may be renamed), then perform **F0 only**. First report the detected reference and proposed compatible dependency versions, then create the React/Vite/TypeScript frontend foundation and shared contracts, reusable design tokens/layout, local English/Urdu localization (Jameel Noori Nastaleeq, no substitution), login and Home shortcut launcher, routing and demo service interface. Do not build actual backend, SQLite, Electron packaging or future module functionality. Preserve the reference exactly; do not use the HTML as app source. Run build/typecheck and available UI checks, record actual results and stop for review. If the font asset/license or V34 reference is missing, flag it clearly; do not silently change the font or use an old prototype. Do not proceed to F1 until I approve.
