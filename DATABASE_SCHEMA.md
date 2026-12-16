# Database Schema — Junaid POS System / iSysware Trading ERP

**Batch:** D1 — Complete SQLite Database Architecture  
**Database Engine:** SQLite (WAL mode, `synchronous = FULL`, `foreign_keys = ON`, `busy_timeout = 5000`)  
**ORM:** Prisma `6.19.3` (`backend/prisma/schema.prisma`)  
**Migrations:**
1. `20261202141351_b1_foundation` (Security, Auth, RBAC, Audit, Idempotency, Workspace)
2. `20261203080054_d1_erp_schema` (Complete ERP Domain, Accounting, Inventory, FIFO, Day End & Backup Metadata)

---

## 1. Precision & Storage Standards

### Monetary Precision (`BigInt` Integer Paisa)
- All monetary columns (`*Paisa`) use SQLite `INTEGER` (64-bit signed) mapped to Prisma **`BigInt`**.
- Application boundary helpers (`backend/src/common/precision/money.ts`):
  - `toDbPaisa(value)` validates `±100_000_000_000_000` (`MAX_SAFE_PAISA` = Rs. 1 trillion in paisa) before converting to `BigInt`.
  - `fromDbPaisa(bigintVal)` validates safe JS integer bounds (`Number.isSafeInteger`) before converting back to `number` for `@isysware/shared` DTOs.
  - Eliminates Prisma 32-bit `Int` overflow (`2,147,483,647` max = ~Rs. 21.47M) and binary floating-point rounding drift.

### Quantity, Rate & Factor Precision (Lossless Decimal `TEXT`)
- All quantities, conversion factors, and unit rates (`minStockQty`, `paidEntryQty`, `bonusEntryQty`, `baseTotalQty`, `stockFactor`, `ratePerEnteredUnit`, `originalQty`, `remainingQty`, `qtyChange`) are stored as canonical decimal **`TEXT`** strings.
- Validated via `@isysware/shared` `Decimal.js` (`qtyRound` to 9 decimal places internally, max 3 decimals for measured entry units, strict integers for count/packaging units).

---

## 2. Complete Table Inventory (28 Application Tables + `_prisma_migrations`)

### A. System, Security, RBAC & Audit (8 Tables — B1 Preserved)
| Table | Primary Key | Purpose & Key Columns |
|---|---|---|
| `WorkspaceConfig` | `id` (`'ws_default'`) | Company profile (`businessName`, `businessNameUr`, `address`, `phone`, `email`, `logoDataUrl`), `language`, `timezone`, `currencyCode` (`PKR`), `businessDate`, `isOwnerInitialized`. |
| `User` | `id` (`cuid` / `'owner'`) | Local accounts (`username` unique, `scrypt` `passwordHash`, `isProtectedOwner`, `active`, `linkedEmployeeId` -> `Employee.id`, `tokenVersion`). |
| `UserPermission` | `id` | Route-level RBAC (`userId`, `routeId`, `UNIQUE(userId, routeId)`). |
| `AuthSession` | `id` (JWT `jti`) | Persistent session state (`userId`, `tokenVersion`, `expiresAt`, `revokedAt`, `revokeReason`). |
| `AuditLog` | `id` | Append-only security & mutation audit trail (`actorUserId`, `action`, `entityType`, `entityId`, `outcome`, sanitized `metadataJson`/`beforeJson`/`afterJson`). |
| `IdempotencyRecord` | `requestId` | Request deduplication (`actorUserId`, `operation`, `payloadHash`, `statusCode`, `responseJson`). |
| `SequenceCounter` | `key` | Atomic sequential numbering (`contact`, `employee`, `product_sku` starting at `100` -> `BT-101`, `doc`, `journal`, `return`, `settlement`, `salary_accrual`, `expense`). |
| `SystemMetadata` | `key` | Internal system flags (`b1_foundation_version`, `d1_schema_version`, `zero_mock_data_policy`). |

### B. Master Accounts, Chart of Accounts & Units (5 Tables)
| Table | Primary Key | Purpose & Key Columns |
|---|---|---|
| `ChartAccount` | `code` | 31 tax-free `DEFAULT_COA` accounts (`name` unique, `type`, `subGroup`, `normalBalance`, `parentCode`, `isCashBank`, `isProtectedControl`, `isPostable`, `active`). Balances are derived from `JournalLine`, never stored as editable fields. |
| `Contact` | `id` | Single canonical entity for Customers, Suppliers, and dual-role Parties (`code` unique, `name`, `nameUr`, `phone`, `normalizedPhone`, `isCustomer`, `isSupplier`, `active`, `hasActivity`). |
| `Employee` | `id` | Staff directory (`code` unique, `name`, `designation`, `salaryPaisa`, `active`, `hasActivity`). Linked optionally by `User.linkedEmployeeId`. |
| `UnitSetting` | `id` (`'unit_settings_default'`) | `mode` (`'all' | 'selected'`), `enabledUnitsJson` (36 canonical units from `ALL_UNITS`). |
| `Product` | `id` | Product master (`sku` unique `BT-101+`, `barcode` unique, `measureCategory`, `unit` immutable stock unit, `minStockQty`, `costPaisa`, `wholesalePaisa`, `retailPaisa`, `packRatiosJson`). No editable stock balance column. |

### C. Trade Documents, Returns, Inventory & FIFO (7 Tables)
| Table | Primary Key | Purpose & Key Columns |
|---|---|---|
| `TradeDocument` | `id` | Canonical purchases, paid/credit sales, openings, and other-income receivables (`ref` unique, `kind`, `saleType`, `isOpening`, `isOtherIncome`, `status`, `contactId` nullable for anonymous paid sale, `supplierRef` & `supplierPurchaseRef` scoped per supplier, `businessDate`, `paymentAccountCode`, `BigInt` financial snapshots). |
| `TradeDocumentLine` | `id` | Immutable line snapshots (`docId`, `lineIndex`, `productId`, `stockUnit`, `entryUnit`, `paidEntryQty`, `bonusEntryQty`, `baseTotalQty`, `stockFactor`, `ratePerEnteredUnit`, `grossPaisa`, `lineDiscountPaisa`, `billDiscountAllocatedPaisa`, `chargesAllocatedPaisa`, `netPaisa`, `totalPaisa`, `costPaisa`). |
| `ReturnEvent` | `id` | Purchase/sales returns (`sourceDocId`, `returnRef` unique, `returnKind`, `returnDate`, `reason`, `disposition`, `totalPaisa`, `costPaisa`, `variancePaisa`, `refundPaisa`, `refundMode`, `refundAccountCode`). |
| `ReturnLine` | `id` | Line-level return traceability (`returnEventId`, `sourceDocLineId`, `productId`, `returnedEntryQty`, `returnedBaseQty`, `totalPaisa`, `costPaisa`, `disposition`). |
| `FifoLayer` | `id` | Cost layers (`productId`, `sourceRef`, `sourceDocId`, `sourceDocLineId`, `businessDate`, `seq`, `isFocZeroCost`, `originalQty`, `remainingQty`, `originalValuePaisa`, `remainingValuePaisa`). Ordered deterministically by `(productId, businessDate, seq)`. |
| `FifoAllocation` | `id` | Exact layer-to-line `CONSUME` / `RESTORE` audit (`layerId`, `productId`, `docLineId`, `returnLineId`, `movementId`, `direction`, `qty`, `costPaisa`). |
| `InventoryMovement` | `id` | Authoritative stock ledger (`businessDate`, `ref`, `productId`, `unit`, `qtyChange` signed, `costPaisa`, `kind`, `sourceDocId`, `sourceDocLineId`, `returnEventId`, `actorUserId`). |

### D. Accounting, Settlements, Staff, Expenses, Day End & Backup (8 Tables)
| Table | Primary Key | Purpose & Key Columns |
|---|---|---|
| `JournalEntry` | `id` | Balanced GL header (`ref`, `businessDate`, `entryType`, `status`: `'DRAFT' \| 'POSTED' \| 'REVERSED'`, `description`, `contactId`, `employeeId`, `sourceType`, `sourceId`, `reversalOfEntryId`, `actorUserId`). |
| `JournalLine` | `id` | GL lines (`entryId`, `lineIndex`, `accountCode`, `debitPaisa`, `creditPaisa`, `contactId`, `employeeId`, `note`). |
| `SettlementRecord` | `id` | Payments, receipts, advances, and refunds (`businessDate`, `ref`, `batchId`, `contactId`, `employeeId`, `docId`, `journalEntryId`, `kind`, `allocationKind`, `accountCode`, `amountPaisa`). |
| `StaffSalaryAccrual` | `id` | Salary accruals (`ref` unique, `employeeId`, `businessDate`, `amountPaisa`, `paidPaisa`, `journalEntryId`). |
| `ExpenseRecord` | `id` | Operating/misc expenses (`ref`, `businessDate`, `accountCode`, `paymentAccountCode`, `amountPaisa`, `paidPaisa`, `journalEntryId`). |
| `DayClosing` | `id` | Closed business days (`closedDate` unique, `nextBusinessDate`, counts, `closedByUserId`, `autoBackupStatus`). |
| `DayClosingAccount` | `id` | Per-cash/bank closing snapshot (`dayClosingId`, `accountCode`, `openingPaisa`, `receivedPaisa`, `paidPaisa`, `closingPaisa`). |
| `BackupHistory` | `id` | Backup/restore metadata (`backupType`, `businessDate`, `fileName`, `byteSize`, `checksumSha256`, `schemaVersion`, `status`, `restoredAt`, `createdByUserId`). |

---

## 3. Custom SQLite Indexes & Triggers

1. **Partial Unique Indexes:**
   - `User_single_protected_owner_idx`: `User(isProtectedOwner) WHERE isProtectedOwner = 1`
   - `TradeDocument_supplier_ext_ref_uq`: `TradeDocument(contactId, lower(supplierRef)) WHERE kind = 'purchase' AND isOpening = 0 AND supplierRef IS NOT NULL AND supplierRef != ''`
   - `TradeDocument_supplier_sys_ref_uq`: `TradeDocument(contactId, lower(supplierPurchaseRef)) WHERE kind = 'purchase' AND isOpening = 0 AND supplierPurchaseRef IS NOT NULL AND supplierPurchaseRef != ''`
2. **Triggers (14 Total):**
   - `AuditLog_prevent_update`, `AuditLog_prevent_delete` (append-only audit log)
   - `JournalEntry_require_draft_insert`, `JournalEntry_enforce_balanced_post`, `JournalEntry_prevent_posted_mutation`, `JournalEntry_prevent_posted_delete` (atomic `DRAFT -> lines -> POSTED` lifecycle, `Σ Debit = Σ Credit` enforcement, header/status immutability except `POSTED -> REVERSED`)
   - `JournalLine_validate_insert`, `JournalLine_validate_update`, `JournalLine_prevent_posted_delete` (non-negative, single-sided, non-zero, immutable once posted)
   - `Product_validate_prices_insert`, `Product_validate_prices_update` (non-negative prices)
   - `FifoLayer_validate_insert`, `FifoLayer_validate_update` (non-negative layer values & `seq >= 1`)
   - `SettlementRecord_validate_insert` (`amountPaisa > 0`)
