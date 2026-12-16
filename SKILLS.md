# SKILLS.md — implementation playbook and reference registry

Baseline 1.0 | Read every Antigravity session together with all foundation documents. These are engineering skills/instructions, not an installed plugin manifest.

## 1. Approved library and asset URLs
Use official documentation or upstream repository; URLs are reference links for development, not runtime network dependencies. Verify compatible package versions before install. The font download page is user supplied; redistribution rights not established by the link. No alternative Urdu font without explicit owner approval.

| Layer / asset | Library / package | Reference URL |
|---|---|---|
| UI | React | https://react.dev/ |
| Bundler | Vite | https://vite.dev/guide/ |
| Type system | TypeScript | https://www.typescriptlang.org/docs/ |
| Styling | Tailwind CSS | https://tailwindcss.com/docs |
| Components | shadcn/ui | https://ui.shadcn.com/ |
| Vite setup | shadcn/ui | https://ui.shadcn.com/docs/installation/vite |
| RTL | shadcn/ui | https://ui.shadcn.com/docs/rtl |
| Icons | lucide-react | https://lucide.dev/guide/packages/lucide-react |
| English headings/body | Inter | https://rsms.me/inter/ ; https://github.com/rsms/inter |
| Urdu headings/body | Jameel Noori Nastaleeq | https://urdufonts.net/fonts/jameel-noori-nastaleeq-kasheeda#google_vignette (user-specified source; verify installed exact family/variant) |
| State | zustand | https://zustand.docs.pmnd.rs/ |
| Routing | react-router | https://reactrouter.com/ |
| Forms | react-hook-form | https://react-hook-form.com/ |
| Validation | zod | https://zod.dev/ |
| Form resolver | @hookform/resolvers | https://github.com/react-hook-form/resolvers |
| Localization | i18next | https://www.i18next.com/ |
| React localization | react-i18next | https://react.i18next.com/ |
| Exact decimals | decimal.js | https://mikemcl.github.io/decimal.js/ |
| Date/time | dayjs + utc/timezone | https://day.js.org/docs/en/plugin/timezone |
| Barcode | jsbarcode | https://github.com/lindell/JsBarcode |
| Excel | exceljs | https://github.com/exceljs/exceljs |
| CSV | papaparse | https://www.papaparse.com/docs |
| Optional charts only if reference needs them | recharts | https://recharts.org/ |
| Desktop | Electron | https://www.electronjs.org/docs/latest/ |
| Electron security | context isolation, sandbox | https://www.electronjs.org/docs/latest/tutorial/security |
| IPC | Electron preload bridge | https://www.electronjs.org/docs/latest/tutorial/ipc |
| Printing/PDF | Electron webContents | https://www.electronjs.org/docs/latest/api/web-contents |
| Backend | Node.js | https://nodejs.org/docs/latest/api/ |
| Password hashing | Node crypto scrypt | https://nodejs.org/api/crypto.html |
| Database | SQLite | https://www.sqlite.org/docs.html |
| SQLite WAL | SQLite | https://www.sqlite.org/wal.html |
| SQLite backup | SQLite online backup | https://www.sqlite.org/backup.html |
| Driver | better-sqlite3 | https://github.com/WiseLibs/better-sqlite3 |
| ORM | drizzle-orm | https://orm.drizzle.team/docs/overview |
| SQLite adapter | Drizzle | https://orm.drizzle.team/docs/get-started-sqlite |
| Migrations | drizzle-kit | https://orm.drizzle.team/docs/kit-overview |
| Native modules | Electron | https://www.electronjs.org/docs/latest/tutorial/using-native-node-modules |
| Windows packaging | electron-builder | https://www.electron.build/docs/ |
| NSIS | electron-builder | https://www.electron.build/nsis.html |
| Unit testing | vitest | https://vitest.dev/guide/ |
| Browser testing | playwright | https://playwright.dev/docs/intro |
| Version control | Git | https://git-scm.com/doc |
| Development | Antigravity | https://antigravity.google/ |
| Legacy reference video (user supplied) | Everest POS workflow | https://www.youtube.com/watch?v=g_AviyoVcs0&list=PL_g0ec5wdPPxvP_Qv24Tv-zzpwJP-FMMS&index=1 |

Do not add PDFKit, Express, cloud SDKs, mobile toolkits or third-party icon/font packages. Some URLs above are canonical upstream references, not individually live-tested. Verify at use time. Use package lockfile; document versions selected by Antigravity and avoid installing backend/native packages in frontend batch.

## 2. UI recreation skill
Inspect V34 functional reference in browser and apply the approved V35 Red & White theme (`#892426` deep-red sidebar with white icons, `#B33132` primary, `#922426` hover, `#F9E9E6` table headers, `#F7F5F4` canvas, `#FFFFFF` panels, `#E7BC75` gold accents, `#262626` primary text, `#E5DAD8` borders); record route and interaction inventory, screenshot at consistent viewport. Reproduce sections, boxes, columns and actions cleanly without gradients or unrelated redesign. Use app shell, master form + directory, transaction editable grid, entry-only voucher, report directory/detail and shared print components. Preserve table column order, compact spacing, bottom totals, single-scroll patterns; fix actual overflow. Keyboard first for counter operators: search/scan, Enter select, Tab across grid, delete row explicit, Escape close dropdown. Anchor searchable selector to input and constrain to viewport. Use accessible focus/labels, not native datalist popup misalignment. Home is shortcut launcher. Avoid new cards, analytics or duplicate reports. Test with long Urdu, mixed English/Urdu, numeric data, 125% Windows scale. No CSS transform scale as a global Urdu workaround; tune tokens and line-height. Use only approved Nastaleeq for Urdu; check local font availability and wait for font load before screenshot/print. Preserve original user input, use optional aliases and `bdi` for mixed text.

## 3. Domain implementation skill
Model commands (draft -> validate -> post -> immutable record) separately from queries (reports, balances, stock). Implement pure calculation functions once in shared; use same functions in mock and backend but backend recomputes trusted results. No arbitrary client totals. Stable ids and idempotency. Each command emits linked stock movements, accounting journals, payments/allocations as applicable. Use exact dimension/unit conversion and FIFO layer cost; no unrelated conversions; count integer. Store snapshots. Payments reduce specific open items oldest-first; party subledger sides explicit. Journal debit=credit per transaction, no manual direct posting to protected controls. Returns reference original line and reverse exact value/cost share; cash refund only via named account; no duplicate return. See formula doc for acceptance vectors.

## 4. Report / export skill
Select effective date semantics first (period activity vs as-of vs master snapshot), apply filters once to canonical source. Directory rows and individual details separate; reports don't collect/pay. Remove redundant lower blocks. Reuse report data DTO for screen, PDF, XLSX, CSV and print; totals equal displayed dataset, no button cells in export. Currency numeric cells, UTF-8, sanitized user text. Thermal, A5, A4 preview from source snapshots; no repost on print. Import templates separate from reports, row 1 headers, Excel validation dropdown, CSV manual values. Validate invalid unit, negatives, duplicate, stale config and empty rows. Preview first; explicit commit. No hidden side effects.

## 5. Offline/security skill (later phases)
Use typed service adapters; frontend mock not real backend. Main process auth/RBAC and schema validation; no direct SQLite in renderer. Local files with scoped ACL; transactional SQLite WAL/full sync; consistent backup and integrity check. Restore safety copy before replacement; handle failure and report. Clock is OS time + configured timezone; open business date controlled by Day End. No network dependency, no misleading always-on backup. Verify on clean Windows with physical printers/scanner and actual font. Audit sensitive actions but redact secrets; protected owner, no destructive production reset.

## 6. Verification skill
Run targeted unit tests and smoke routes, build/typecheck/lint, screenshots in both languages and viewport sizes. Test invalid input and permissions, reload and persistence. Financial invariants: source totals = subledger = control GL; stock movement = FIFO remaining; debit=credit; assets=liabilities+equity; P&L not based on cash collections; return/bonus/discount rounding sums; no taxes. Show actual commands and results. Do not assert verified without running. Only implement approved batch, record gaps and stop.
