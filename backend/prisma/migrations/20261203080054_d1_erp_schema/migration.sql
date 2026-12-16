-- CreateTable
CREATE TABLE "ChartAccount" (
    "code" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "nameUr" TEXT NOT NULL DEFAULT '',
    "type" TEXT NOT NULL,
    "subGroup" TEXT NOT NULL,
    "normalBalance" TEXT NOT NULL,
    "parentCode" TEXT,
    "isCashBank" BOOLEAN NOT NULL DEFAULT false,
    "isProtectedControl" BOOLEAN NOT NULL DEFAULT false,
    "isPostable" BOOLEAN NOT NULL DEFAULT true,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ChartAccount_parentCode_fkey" FOREIGN KEY ("parentCode") REFERENCES "ChartAccount" ("code") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Contact" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameUr" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "normalizedPhone" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "isCustomer" BOOLEAN NOT NULL DEFAULT false,
    "isSupplier" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "hasActivity" BOOLEAN NOT NULL DEFAULT false,
    "createdByUserId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Contact_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Employee" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "designation" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "normalizedPhone" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "salaryPaisa" BIGINT NOT NULL DEFAULT 0,
    "pictureDataUrl" TEXT NOT NULL DEFAULT '',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "hasActivity" BOOLEAN NOT NULL DEFAULT false,
    "createdByUserId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Employee_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "UnitSetting" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'unit_settings_default',
    "mode" TEXT NOT NULL DEFAULT 'all',
    "enabledUnitsJson" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Product" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameUr" TEXT NOT NULL DEFAULT '',
    "category" TEXT NOT NULL,
    "measureCategory" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "packing" TEXT NOT NULL DEFAULT '',
    "barcode" TEXT NOT NULL,
    "pictureDataUrl" TEXT NOT NULL DEFAULT '',
    "minStockQty" TEXT NOT NULL DEFAULT '0',
    "costPaisa" BIGINT NOT NULL DEFAULT 0,
    "wholesalePaisa" BIGINT NOT NULL DEFAULT 0,
    "retailPaisa" BIGINT NOT NULL DEFAULT 0,
    "packRatiosJson" TEXT NOT NULL DEFAULT '{}',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "hasActivity" BOOLEAN NOT NULL DEFAULT false,
    "createdByUserId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Product_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TradeDocument" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ref" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "saleType" TEXT,
    "printName" TEXT,
    "isOpening" BOOLEAN NOT NULL DEFAULT false,
    "isOtherIncome" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'POSTED',
    "contactId" TEXT,
    "supplierRef" TEXT,
    "supplierPurchaseRef" TEXT,
    "businessDate" TEXT NOT NULL,
    "paymentAccountCode" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "billDiscountPct" TEXT NOT NULL DEFAULT '0',
    "billDiscountPaisa" BIGINT NOT NULL DEFAULT 0,
    "chargesPaisa" BIGINT NOT NULL DEFAULT 0,
    "grossPaisa" BIGINT NOT NULL DEFAULT 0,
    "itemDiscountPaisa" BIGINT NOT NULL DEFAULT 0,
    "netPaisa" BIGINT NOT NULL DEFAULT 0,
    "totalPaisa" BIGINT NOT NULL DEFAULT 0,
    "paidPaisa" BIGINT NOT NULL DEFAULT 0,
    "tenderPaisa" BIGINT NOT NULL DEFAULT 0,
    "changePaisa" BIGINT NOT NULL DEFAULT 0,
    "previousBalancePaisa" BIGINT NOT NULL DEFAULT 0,
    "costPaisa" BIGINT NOT NULL DEFAULT 0,
    "offsetPaisa" BIGINT NOT NULL DEFAULT 0,
    "returned" BOOLEAN NOT NULL DEFAULT false,
    "reversedByDocId" TEXT,
    "actorUserId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "TradeDocument_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "TradeDocument_paymentAccountCode_fkey" FOREIGN KEY ("paymentAccountCode") REFERENCES "ChartAccount" ("code") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "TradeDocument_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TradeDocumentLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "docId" TEXT NOT NULL,
    "lineIndex" INTEGER NOT NULL,
    "productId" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "productNameUr" TEXT NOT NULL DEFAULT '',
    "stockUnit" TEXT NOT NULL,
    "entryUnit" TEXT NOT NULL,
    "paidEntryQty" TEXT NOT NULL,
    "bonusEntryQty" TEXT NOT NULL DEFAULT '0',
    "totalEntryQty" TEXT NOT NULL,
    "basePaidQty" TEXT NOT NULL,
    "baseBonusQty" TEXT NOT NULL DEFAULT '0',
    "baseTotalQty" TEXT NOT NULL,
    "stockFactor" TEXT NOT NULL,
    "ratePerEnteredUnit" TEXT NOT NULL,
    "grossPaisa" BIGINT NOT NULL DEFAULT 0,
    "lineDiscountPct" TEXT NOT NULL DEFAULT '0',
    "lineDiscountPaisa" BIGINT NOT NULL DEFAULT 0,
    "billDiscountAllocatedPaisa" BIGINT NOT NULL DEFAULT 0,
    "chargesAllocatedPaisa" BIGINT NOT NULL DEFAULT 0,
    "netPaisa" BIGINT NOT NULL DEFAULT 0,
    "totalPaisa" BIGINT NOT NULL DEFAULT 0,
    "costPaisa" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "TradeDocumentLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "TradeDocument" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "TradeDocumentLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ReturnEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceDocId" TEXT NOT NULL,
    "returnRef" TEXT NOT NULL,
    "returnKind" TEXT NOT NULL,
    "returnDate" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "disposition" TEXT,
    "totalPaisa" BIGINT NOT NULL DEFAULT 0,
    "costPaisa" BIGINT NOT NULL DEFAULT 0,
    "variancePaisa" BIGINT NOT NULL DEFAULT 0,
    "refundPaisa" BIGINT NOT NULL DEFAULT 0,
    "refundMode" TEXT NOT NULL,
    "refundAccountCode" TEXT,
    "previousBalancePaisa" BIGINT NOT NULL DEFAULT 0,
    "actorUserId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ReturnEvent_sourceDocId_fkey" FOREIGN KEY ("sourceDocId") REFERENCES "TradeDocument" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ReturnEvent_refundAccountCode_fkey" FOREIGN KEY ("refundAccountCode") REFERENCES "ChartAccount" ("code") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ReturnEvent_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ReturnLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "returnEventId" TEXT NOT NULL,
    "sourceDocLineId" TEXT NOT NULL,
    "lineIndex" INTEGER NOT NULL,
    "productId" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "entryUnit" TEXT NOT NULL,
    "returnedEntryQty" TEXT NOT NULL,
    "returnedBaseQty" TEXT NOT NULL,
    "totalPaisa" BIGINT NOT NULL DEFAULT 0,
    "costPaisa" BIGINT NOT NULL DEFAULT 0,
    "disposition" TEXT,
    CONSTRAINT "ReturnLine_returnEventId_fkey" FOREIGN KEY ("returnEventId") REFERENCES "ReturnEvent" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ReturnLine_sourceDocLineId_fkey" FOREIGN KEY ("sourceDocLineId") REFERENCES "TradeDocumentLine" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ReturnLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "FifoLayer" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "productId" TEXT NOT NULL,
    "sourceRef" TEXT NOT NULL,
    "sourceDocId" TEXT,
    "sourceDocLineId" TEXT,
    "businessDate" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "isFocZeroCost" BOOLEAN NOT NULL DEFAULT false,
    "originalQty" TEXT NOT NULL,
    "remainingQty" TEXT NOT NULL,
    "originalValuePaisa" BIGINT NOT NULL,
    "remainingValuePaisa" BIGINT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FifoLayer_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FifoLayer_sourceDocId_fkey" FOREIGN KEY ("sourceDocId") REFERENCES "TradeDocument" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FifoLayer_sourceDocLineId_fkey" FOREIGN KEY ("sourceDocLineId") REFERENCES "TradeDocumentLine" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "FifoAllocation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "layerId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "docLineId" TEXT,
    "returnLineId" TEXT,
    "movementId" TEXT,
    "direction" TEXT NOT NULL,
    "qty" TEXT NOT NULL,
    "costPaisa" BIGINT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FifoAllocation_layerId_fkey" FOREIGN KEY ("layerId") REFERENCES "FifoLayer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FifoAllocation_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FifoAllocation_docLineId_fkey" FOREIGN KEY ("docLineId") REFERENCES "TradeDocumentLine" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FifoAllocation_returnLineId_fkey" FOREIGN KEY ("returnLineId") REFERENCES "ReturnLine" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FifoAllocation_movementId_fkey" FOREIGN KEY ("movementId") REFERENCES "InventoryMovement" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "InventoryMovement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "businessDate" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "qtyChange" TEXT NOT NULL,
    "costPaisa" BIGINT NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL,
    "sourceDocId" TEXT,
    "sourceDocLineId" TEXT,
    "returnEventId" TEXT,
    "actorUserId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InventoryMovement_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "InventoryMovement_sourceDocId_fkey" FOREIGN KEY ("sourceDocId") REFERENCES "TradeDocument" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "InventoryMovement_sourceDocLineId_fkey" FOREIGN KEY ("sourceDocLineId") REFERENCES "TradeDocumentLine" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "InventoryMovement_returnEventId_fkey" FOREIGN KEY ("returnEventId") REFERENCES "ReturnEvent" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "InventoryMovement_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "JournalEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ref" TEXT NOT NULL,
    "businessDate" TEXT NOT NULL,
    "entryType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'POSTED',
    "description" TEXT NOT NULL,
    "contactId" TEXT,
    "employeeId" TEXT,
    "sourceType" TEXT,
    "sourceId" TEXT,
    "reversalOfEntryId" TEXT,
    "actorUserId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "JournalEntry_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "JournalEntry_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "JournalEntry_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "JournalEntry_reversalOfEntryId_fkey" FOREIGN KEY ("reversalOfEntryId") REFERENCES "JournalEntry" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "JournalLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "entryId" TEXT NOT NULL,
    "lineIndex" INTEGER NOT NULL,
    "accountCode" TEXT NOT NULL,
    "debitPaisa" BIGINT NOT NULL DEFAULT 0,
    "creditPaisa" BIGINT NOT NULL DEFAULT 0,
    "contactId" TEXT,
    "employeeId" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    CONSTRAINT "JournalLine_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "JournalEntry" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "JournalLine_accountCode_fkey" FOREIGN KEY ("accountCode") REFERENCES "ChartAccount" ("code") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "JournalLine_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "JournalLine_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SettlementRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "businessDate" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "batchId" TEXT,
    "contactId" TEXT,
    "employeeId" TEXT,
    "docId" TEXT,
    "journalEntryId" TEXT,
    "kind" TEXT NOT NULL,
    "allocationKind" TEXT NOT NULL,
    "accountCode" TEXT NOT NULL,
    "amountPaisa" BIGINT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SettlementRecord_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SettlementRecord_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SettlementRecord_docId_fkey" FOREIGN KEY ("docId") REFERENCES "TradeDocument" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SettlementRecord_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "JournalEntry" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SettlementRecord_accountCode_fkey" FOREIGN KEY ("accountCode") REFERENCES "ChartAccount" ("code") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SettlementRecord_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "StaffSalaryAccrual" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ref" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "businessDate" TEXT NOT NULL,
    "amountPaisa" BIGINT NOT NULL,
    "paidPaisa" BIGINT NOT NULL DEFAULT 0,
    "note" TEXT NOT NULL DEFAULT '',
    "journalEntryId" TEXT,
    "actorUserId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffSalaryAccrual_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StaffSalaryAccrual_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "JournalEntry" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StaffSalaryAccrual_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ExpenseRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ref" TEXT NOT NULL,
    "businessDate" TEXT NOT NULL,
    "accountCode" TEXT NOT NULL,
    "accountName" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "amountPaisa" BIGINT NOT NULL,
    "paidPaisa" BIGINT NOT NULL,
    "paymentAccountCode" TEXT NOT NULL,
    "journalEntryId" TEXT,
    "actorUserId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ExpenseRecord_accountCode_fkey" FOREIGN KEY ("accountCode") REFERENCES "ChartAccount" ("code") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ExpenseRecord_paymentAccountCode_fkey" FOREIGN KEY ("paymentAccountCode") REFERENCES "ChartAccount" ("code") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ExpenseRecord_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "JournalEntry" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ExpenseRecord_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DayClosing" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "closedDate" TEXT NOT NULL,
    "nextBusinessDate" TEXT NOT NULL,
    "salesCount" INTEGER NOT NULL DEFAULT 0,
    "purchasesCount" INTEGER NOT NULL DEFAULT 0,
    "returnsCount" INTEGER NOT NULL DEFAULT 0,
    "voucherCount" INTEGER NOT NULL DEFAULT 0,
    "closedByUserId" TEXT NOT NULL,
    "closedByName" TEXT NOT NULL,
    "closedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "autoBackupStatus" TEXT NOT NULL DEFAULT 'skipped',
    "autoBackupError" TEXT,
    CONSTRAINT "DayClosing_closedByUserId_fkey" FOREIGN KEY ("closedByUserId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DayClosingAccount" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "dayClosingId" TEXT NOT NULL,
    "accountCode" TEXT NOT NULL,
    "accountName" TEXT NOT NULL,
    "openingPaisa" BIGINT NOT NULL,
    "receivedPaisa" BIGINT NOT NULL,
    "paidPaisa" BIGINT NOT NULL,
    "closingPaisa" BIGINT NOT NULL,
    CONSTRAINT "DayClosingAccount_dayClosingId_fkey" FOREIGN KEY ("dayClosingId") REFERENCES "DayClosing" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DayClosingAccount_accountCode_fkey" FOREIGN KEY ("accountCode") REFERENCES "ChartAccount" ("code") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BackupHistory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "backupType" TEXT NOT NULL,
    "businessDate" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "filePath" TEXT,
    "byteSize" BIGINT NOT NULL DEFAULT 0,
    "checksumSha256" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "errorMessage" TEXT,
    "restoredAt" DATETIME,
    "createdByUserId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BackupHistory_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "isProtectedOwner" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "linkedEmployeeId" TEXT,
    "tokenVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "User_linkedEmployeeId_fkey" FOREIGN KEY ("linkedEmployeeId") REFERENCES "Employee" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_User" ("active", "createdAt", "displayName", "id", "isProtectedOwner", "linkedEmployeeId", "passwordHash", "tokenVersion", "updatedAt", "username") SELECT "active", "createdAt", "displayName", "id", "isProtectedOwner", "linkedEmployeeId", "passwordHash", "tokenVersion", "updatedAt", "username" FROM "User";
DROP TABLE "User";
ALTER TABLE "new_User" RENAME TO "User";
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "ChartAccount_name_key" ON "ChartAccount"("name");

-- CreateIndex
CREATE INDEX "ChartAccount_type_active_idx" ON "ChartAccount"("type", "active");

-- CreateIndex
CREATE INDEX "ChartAccount_isCashBank_active_idx" ON "ChartAccount"("isCashBank", "active");

-- CreateIndex
CREATE UNIQUE INDEX "Contact_code_key" ON "Contact"("code");

-- CreateIndex
CREATE INDEX "Contact_normalizedPhone_idx" ON "Contact"("normalizedPhone");

-- CreateIndex
CREATE INDEX "Contact_isCustomer_active_idx" ON "Contact"("isCustomer", "active");

-- CreateIndex
CREATE INDEX "Contact_isSupplier_active_idx" ON "Contact"("isSupplier", "active");

-- CreateIndex
CREATE INDEX "Contact_name_idx" ON "Contact"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Employee_code_key" ON "Employee"("code");

-- CreateIndex
CREATE INDEX "Employee_active_name_idx" ON "Employee"("active", "name");

-- CreateIndex
CREATE INDEX "Employee_normalizedPhone_idx" ON "Employee"("normalizedPhone");

-- CreateIndex
CREATE UNIQUE INDEX "Product_sku_key" ON "Product"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "Product_barcode_key" ON "Product"("barcode");

-- CreateIndex
CREATE INDEX "Product_category_active_idx" ON "Product"("category", "active");

-- CreateIndex
CREATE INDEX "Product_name_idx" ON "Product"("name");

-- CreateIndex
CREATE INDEX "Product_measureCategory_idx" ON "Product"("measureCategory");

-- CreateIndex
CREATE UNIQUE INDEX "TradeDocument_ref_key" ON "TradeDocument"("ref");

-- CreateIndex
CREATE INDEX "TradeDocument_kind_businessDate_idx" ON "TradeDocument"("kind", "businessDate");

-- CreateIndex
CREATE INDEX "TradeDocument_contactId_kind_businessDate_idx" ON "TradeDocument"("contactId", "kind", "businessDate");

-- CreateIndex
CREATE INDEX "TradeDocument_businessDate_status_idx" ON "TradeDocument"("businessDate", "status");

-- CreateIndex
CREATE INDEX "TradeDocument_actorUserId_idx" ON "TradeDocument"("actorUserId");

-- CreateIndex
CREATE INDEX "TradeDocumentLine_productId_idx" ON "TradeDocumentLine"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "TradeDocumentLine_docId_lineIndex_key" ON "TradeDocumentLine"("docId", "lineIndex");

-- CreateIndex
CREATE UNIQUE INDEX "ReturnEvent_returnRef_key" ON "ReturnEvent"("returnRef");

-- CreateIndex
CREATE INDEX "ReturnEvent_sourceDocId_returnDate_idx" ON "ReturnEvent"("sourceDocId", "returnDate");

-- CreateIndex
CREATE INDEX "ReturnEvent_returnKind_returnDate_idx" ON "ReturnEvent"("returnKind", "returnDate");

-- CreateIndex
CREATE INDEX "ReturnLine_sourceDocLineId_idx" ON "ReturnLine"("sourceDocLineId");

-- CreateIndex
CREATE INDEX "ReturnLine_productId_idx" ON "ReturnLine"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "ReturnLine_returnEventId_lineIndex_key" ON "ReturnLine"("returnEventId", "lineIndex");

-- CreateIndex
CREATE INDEX "FifoLayer_productId_businessDate_seq_idx" ON "FifoLayer"("productId", "businessDate", "seq");

-- CreateIndex
CREATE INDEX "FifoLayer_sourceDocId_idx" ON "FifoLayer"("sourceDocId");

-- CreateIndex
CREATE UNIQUE INDEX "FifoLayer_productId_seq_key" ON "FifoLayer"("productId", "seq");

-- CreateIndex
CREATE INDEX "FifoAllocation_layerId_idx" ON "FifoAllocation"("layerId");

-- CreateIndex
CREATE INDEX "FifoAllocation_docLineId_idx" ON "FifoAllocation"("docLineId");

-- CreateIndex
CREATE INDEX "FifoAllocation_returnLineId_idx" ON "FifoAllocation"("returnLineId");

-- CreateIndex
CREATE INDEX "FifoAllocation_productId_idx" ON "FifoAllocation"("productId");

-- CreateIndex
CREATE INDEX "InventoryMovement_productId_businessDate_createdAt_idx" ON "InventoryMovement"("productId", "businessDate", "createdAt");

-- CreateIndex
CREATE INDEX "InventoryMovement_kind_businessDate_idx" ON "InventoryMovement"("kind", "businessDate");

-- CreateIndex
CREATE INDEX "InventoryMovement_sourceDocId_idx" ON "InventoryMovement"("sourceDocId");

-- CreateIndex
CREATE INDEX "JournalEntry_businessDate_entryType_idx" ON "JournalEntry"("businessDate", "entryType");

-- CreateIndex
CREATE INDEX "JournalEntry_ref_idx" ON "JournalEntry"("ref");

-- CreateIndex
CREATE INDEX "JournalEntry_contactId_businessDate_idx" ON "JournalEntry"("contactId", "businessDate");

-- CreateIndex
CREATE INDEX "JournalEntry_employeeId_businessDate_idx" ON "JournalEntry"("employeeId", "businessDate");

-- CreateIndex
CREATE INDEX "JournalEntry_sourceType_sourceId_idx" ON "JournalEntry"("sourceType", "sourceId");

-- CreateIndex
CREATE INDEX "JournalLine_accountCode_entryId_idx" ON "JournalLine"("accountCode", "entryId");

-- CreateIndex
CREATE INDEX "JournalLine_contactId_accountCode_idx" ON "JournalLine"("contactId", "accountCode");

-- CreateIndex
CREATE INDEX "JournalLine_employeeId_accountCode_idx" ON "JournalLine"("employeeId", "accountCode");

-- CreateIndex
CREATE UNIQUE INDEX "JournalLine_entryId_lineIndex_key" ON "JournalLine"("entryId", "lineIndex");

-- CreateIndex
CREATE INDEX "SettlementRecord_contactId_businessDate_idx" ON "SettlementRecord"("contactId", "businessDate");

-- CreateIndex
CREATE INDEX "SettlementRecord_employeeId_businessDate_idx" ON "SettlementRecord"("employeeId", "businessDate");

-- CreateIndex
CREATE INDEX "SettlementRecord_docId_idx" ON "SettlementRecord"("docId");

-- CreateIndex
CREATE INDEX "SettlementRecord_accountCode_businessDate_idx" ON "SettlementRecord"("accountCode", "businessDate");

-- CreateIndex
CREATE UNIQUE INDEX "StaffSalaryAccrual_ref_key" ON "StaffSalaryAccrual"("ref");

-- CreateIndex
CREATE INDEX "StaffSalaryAccrual_employeeId_businessDate_idx" ON "StaffSalaryAccrual"("employeeId", "businessDate");

-- CreateIndex
CREATE INDEX "ExpenseRecord_accountCode_businessDate_idx" ON "ExpenseRecord"("accountCode", "businessDate");

-- CreateIndex
CREATE INDEX "ExpenseRecord_paymentAccountCode_businessDate_idx" ON "ExpenseRecord"("paymentAccountCode", "businessDate");

-- CreateIndex
CREATE UNIQUE INDEX "DayClosing_closedDate_key" ON "DayClosing"("closedDate");

-- CreateIndex
CREATE UNIQUE INDEX "DayClosingAccount_dayClosingId_accountCode_key" ON "DayClosingAccount"("dayClosingId", "accountCode");

-- CreateIndex
CREATE INDEX "BackupHistory_createdAt_idx" ON "BackupHistory"("createdAt");

-- CreateIndex
CREATE INDEX "BackupHistory_backupType_businessDate_idx" ON "BackupHistory"("backupType", "businessDate");


-- ============================================================================
-- Custom SQLite Integrity Indexes & Triggers (D1)
-- ============================================================================

-- Recreate B1 partial unique index after User table reconstruction
CREATE UNIQUE INDEX "User_single_protected_owner_idx" ON "User"("isProtectedOwner") WHERE "isProtectedOwner" = 1;

-- Per-supplier purchase reference uniqueness (scoped per contactId, case-insensitive)
CREATE UNIQUE INDEX "TradeDocument_supplier_ext_ref_uq"
ON "TradeDocument"("contactId", lower("supplierRef"))
WHERE "kind" = 'purchase' AND "isOpening" = 0 AND "supplierRef" IS NOT NULL AND "supplierRef" != '';

CREATE UNIQUE INDEX "TradeDocument_supplier_sys_ref_uq"
ON "TradeDocument"("contactId", lower("supplierPurchaseRef"))
WHERE "kind" = 'purchase' AND "isOpening" = 0 AND "supplierPurchaseRef" IS NOT NULL AND "supplierPurchaseRef" != '';

-- JournalLine row-level validity (non-negative, single-sided, non-zero)
CREATE TRIGGER "JournalLine_validate_insert"
BEFORE INSERT ON "JournalLine"
BEGIN
  SELECT CASE
    WHEN NEW."debitPaisa" < 0 OR NEW."creditPaisa" < 0 THEN
      RAISE(ABORT, 'JournalLine amounts cannot be negative')
    WHEN NEW."debitPaisa" > 0 AND NEW."creditPaisa" > 0 THEN
      RAISE(ABORT, 'JournalLine cannot have both positive debit and credit')
    WHEN NEW."debitPaisa" = 0 AND NEW."creditPaisa" = 0 THEN
      RAISE(ABORT, 'JournalLine cannot have zero debit and zero credit')
  END;
  SELECT CASE
    WHEN (SELECT "status" FROM "JournalEntry" WHERE "id" = NEW."entryId") != 'DRAFT' THEN
      RAISE(ABORT, 'Cannot insert lines into a non-DRAFT journal entry')
  END;
END;

CREATE TRIGGER "JournalLine_validate_update"
BEFORE UPDATE ON "JournalLine"
BEGIN
  SELECT CASE
    WHEN (SELECT "status" FROM "JournalEntry" WHERE "id" = OLD."entryId") != 'DRAFT' THEN
      RAISE(ABORT, 'Lines of a posted or reversed journal entry are immutable')
    WHEN NEW."debitPaisa" < 0 OR NEW."creditPaisa" < 0 THEN
      RAISE(ABORT, 'JournalLine amounts cannot be negative')
    WHEN NEW."debitPaisa" > 0 AND NEW."creditPaisa" > 0 THEN
      RAISE(ABORT, 'JournalLine cannot have both positive debit and credit')
    WHEN NEW."debitPaisa" = 0 AND NEW."creditPaisa" = 0 THEN
      RAISE(ABORT, 'JournalLine cannot have zero debit and zero credit')
  END;
END;

CREATE TRIGGER "JournalLine_prevent_posted_delete"
BEFORE DELETE ON "JournalLine"
BEGIN
  SELECT CASE
    WHEN (SELECT "status" FROM "JournalEntry" WHERE "id" = OLD."entryId") != 'DRAFT' THEN
      RAISE(ABORT, 'Lines of a posted or reversed journal entry cannot be deleted')
  END;
END;

-- JournalEntry posting lifecycle & balance enforcement
CREATE TRIGGER "JournalEntry_require_draft_insert"
BEFORE INSERT ON "JournalEntry"
WHEN NEW."status" = 'POSTED'
BEGIN
  SELECT RAISE(ABORT, 'JournalEntry must be created as DRAFT, populated with lines, then transitioned to POSTED');
END;

CREATE TRIGGER "JournalEntry_enforce_balanced_post"
BEFORE UPDATE OF "status" ON "JournalEntry"
WHEN NEW."status" = 'POSTED'
BEGIN
  SELECT CASE
    WHEN (SELECT COUNT(*) FROM "JournalLine" WHERE "entryId" = NEW."id") < 2 THEN
      RAISE(ABORT, 'JournalEntry requires at least 2 lines before posting')
    WHEN (
      SELECT COALESCE(SUM("debitPaisa"), 0) - COALESCE(SUM("creditPaisa"), 0)
      FROM "JournalLine"
      WHERE "entryId" = NEW."id"
    ) != 0 THEN
      RAISE(ABORT, 'JournalEntry cannot be posted unbalanced (Total Debit != Total Credit)')
  END;
END;

CREATE TRIGGER "JournalEntry_prevent_posted_delete"
BEFORE DELETE ON "JournalEntry"
WHEN OLD."status" != 'DRAFT'
BEGIN
  SELECT RAISE(ABORT, 'Posted or reversed journal entries cannot be deleted; use controlled reversal');
END;

-- Product non-negative master prices
CREATE TRIGGER "Product_validate_prices_insert"
BEFORE INSERT ON "Product"
BEGIN
  SELECT CASE
    WHEN NEW."costPaisa" < 0 OR NEW."wholesalePaisa" < 0 OR NEW."retailPaisa" < 0 THEN
      RAISE(ABORT, 'Product prices cannot be negative')
  END;
END;

CREATE TRIGGER "Product_validate_prices_update"
BEFORE UPDATE ON "Product"
BEGIN
  SELECT CASE
    WHEN NEW."costPaisa" < 0 OR NEW."wholesalePaisa" < 0 OR NEW."retailPaisa" < 0 THEN
      RAISE(ABORT, 'Product prices cannot be negative')
  END;
END;

-- FifoLayer non-negative value & positive sequence
CREATE TRIGGER "FifoLayer_validate_insert"
BEFORE INSERT ON "FifoLayer"
BEGIN
  SELECT CASE
    WHEN NEW."originalValuePaisa" < 0 OR NEW."remainingValuePaisa" < 0 OR NEW."seq" < 1 THEN
      RAISE(ABORT, 'FifoLayer values must be non-negative and seq >= 1')
  END;
END;

CREATE TRIGGER "FifoLayer_validate_update"
BEFORE UPDATE ON "FifoLayer"
BEGIN
  SELECT CASE
    WHEN NEW."originalValuePaisa" < 0 OR NEW."remainingValuePaisa" < 0 OR NEW."seq" < 1 THEN
      RAISE(ABORT, 'FifoLayer values must be non-negative and seq >= 1')
  END;
END;

-- SettlementRecord positive amount
CREATE TRIGGER "SettlementRecord_validate_insert"
BEFORE INSERT ON "SettlementRecord"
BEGIN
  SELECT CASE
    WHEN NEW."amountPaisa" <= 0 THEN
      RAISE(ABORT, 'SettlementRecord amountPaisa must be positive')
  END;
END;
