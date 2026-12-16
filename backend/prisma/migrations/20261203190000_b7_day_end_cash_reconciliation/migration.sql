-- B7: Add optional physical cash count & account variance columns to DayClosing and DayClosingAccount
ALTER TABLE "DayClosing" ADD COLUMN "expectedCashPaisa" BIGINT;
ALTER TABLE "DayClosing" ADD COLUMN "actualCashPaisa" BIGINT;
ALTER TABLE "DayClosing" ADD COLUMN "variancePaisa" BIGINT;
ALTER TABLE "DayClosing" ADD COLUMN "varianceReason" TEXT;

ALTER TABLE "DayClosingAccount" ADD COLUMN "actualPaisa" BIGINT;
ALTER TABLE "DayClosingAccount" ADD COLUMN "variancePaisa" BIGINT;
