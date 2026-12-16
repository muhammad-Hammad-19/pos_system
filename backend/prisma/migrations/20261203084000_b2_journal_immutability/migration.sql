-- Corrective B2 Integrity Guard: Prevent mutation of POSTED or REVERSED JournalEntry records
-- (allows only controlled POSTED -> REVERSED status transition without altering financial metadata)
CREATE TRIGGER "JournalEntry_prevent_posted_mutation"
BEFORE UPDATE ON "JournalEntry"
WHEN OLD."status" IN ('POSTED', 'REVERSED')
BEGIN
  SELECT CASE
    WHEN NOT (
      OLD."status" = 'POSTED'
      AND NEW."status" = 'REVERSED'
      AND NEW."ref" = OLD."ref"
      AND NEW."businessDate" = OLD."businessDate"
      AND NEW."entryType" = OLD."entryType"
      AND NEW."sourceType" IS OLD."sourceType"
      AND NEW."sourceId" IS OLD."sourceId"
      AND NEW."contactId" IS OLD."contactId"
      AND NEW."employeeId" IS OLD."employeeId"
      AND NEW."actorUserId" = OLD."actorUserId"
    ) THEN
      RAISE(ABORT, 'Posted or reversed JournalEntry records are immutable; use controlled reversal')
  END;
END;
