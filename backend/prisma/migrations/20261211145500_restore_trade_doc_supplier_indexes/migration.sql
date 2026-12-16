CREATE UNIQUE INDEX IF NOT EXISTS "TradeDocument_supplier_ext_ref_uq"
ON "TradeDocument"("contactId", lower("supplierRef"))
WHERE "kind" = 'purchase' AND "isOpening" = 0 AND "supplierRef" IS NOT NULL AND "supplierRef" != '';

CREATE UNIQUE INDEX IF NOT EXISTS "TradeDocument_supplier_sys_ref_uq"
ON "TradeDocument"("contactId", lower("supplierPurchaseRef"))
WHERE "kind" = 'purchase' AND "isOpening" = 0 AND "supplierPurchaseRef" IS NOT NULL AND "supplierPurchaseRef" != '';
