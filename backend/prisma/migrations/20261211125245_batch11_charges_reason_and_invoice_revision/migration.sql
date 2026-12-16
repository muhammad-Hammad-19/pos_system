-- CreateTable
CREATE TABLE "InvoiceRevision" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "docId" TEXT NOT NULL,
    "docRef" TEXT NOT NULL,
    "revisionNumber" INTEGER NOT NULL,
    "editReason" TEXT NOT NULL,
    "previousSnapshotJson" TEXT NOT NULL,
    "updatedSnapshotJson" TEXT NOT NULL,
    "previousTotalPaisa" BIGINT NOT NULL DEFAULT 0,
    "revisedTotalPaisa" BIGINT NOT NULL DEFAULT 0,
    "adjustmentJournalId" TEXT,
    "editedByUserId" TEXT NOT NULL,
    "editedByName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InvoiceRevision_docId_fkey" FOREIGN KEY ("docId") REFERENCES "TradeDocument" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_TradeDocument" (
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
    "chargesReason" TEXT,
    "currentRevision" INTEGER NOT NULL DEFAULT 1,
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
INSERT INTO "new_TradeDocument" ("actorName", "actorUserId", "billDiscountPaisa", "billDiscountPct", "businessDate", "changePaisa", "chargesPaisa", "contactId", "costPaisa", "createdAt", "grossPaisa", "id", "isOpening", "isOtherIncome", "itemDiscountPaisa", "kind", "netPaisa", "note", "offsetPaisa", "paidPaisa", "paymentAccountCode", "previousBalancePaisa", "printName", "ref", "returned", "reversedByDocId", "saleType", "status", "supplierPurchaseRef", "supplierRef", "tenderPaisa", "totalPaisa", "updatedAt") SELECT "actorName", "actorUserId", "billDiscountPaisa", "billDiscountPct", "businessDate", "changePaisa", "chargesPaisa", "contactId", "costPaisa", "createdAt", "grossPaisa", "id", "isOpening", "isOtherIncome", "itemDiscountPaisa", "kind", "netPaisa", "note", "offsetPaisa", "paidPaisa", "paymentAccountCode", "previousBalancePaisa", "printName", "ref", "returned", "reversedByDocId", "saleType", "status", "supplierPurchaseRef", "supplierRef", "tenderPaisa", "totalPaisa", "updatedAt" FROM "TradeDocument";
DROP TABLE "TradeDocument";
ALTER TABLE "new_TradeDocument" RENAME TO "TradeDocument";
CREATE UNIQUE INDEX "TradeDocument_ref_key" ON "TradeDocument"("ref");
CREATE INDEX "TradeDocument_kind_businessDate_idx" ON "TradeDocument"("kind", "businessDate");
CREATE INDEX "TradeDocument_contactId_kind_businessDate_idx" ON "TradeDocument"("contactId", "kind", "businessDate");
CREATE INDEX "TradeDocument_businessDate_status_idx" ON "TradeDocument"("businessDate", "status");
CREATE INDEX "TradeDocument_actorUserId_idx" ON "TradeDocument"("actorUserId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "InvoiceRevision_docId_createdAt_idx" ON "InvoiceRevision"("docId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceRevision_docId_revisionNumber_key" ON "InvoiceRevision"("docId", "revisionNumber");

CREATE UNIQUE INDEX IF NOT EXISTS "TradeDocument_supplier_ext_ref_uq"
ON "TradeDocument"("contactId", lower("supplierRef"))
WHERE "kind" = 'purchase' AND "isOpening" = 0 AND "supplierRef" IS NOT NULL AND "supplierRef" != '';

CREATE UNIQUE INDEX IF NOT EXISTS "TradeDocument_supplier_sys_ref_uq"
ON "TradeDocument"("contactId", lower("supplierPurchaseRef"))
WHERE "kind" = 'purchase' AND "isOpening" = 0 AND "supplierPurchaseRef" IS NOT NULL AND "supplierPurchaseRef" != '';
