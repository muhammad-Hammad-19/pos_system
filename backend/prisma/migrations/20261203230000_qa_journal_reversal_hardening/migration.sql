-- QA hardening (forward-only): a POSTED journal may become REVERSED only as part of a controlled
-- reversal, i.e. when its POSTED compensating entry already exists, and nothing else on the header
-- may change during that transition. Each journal can be reversed at most once.

DROP TRIGGER IF EXISTS "JournalEntry_prevent_posted_mutation";

CREATE TRIGGER "JournalEntry_prevent_posted_mutation"
BEFORE UPDATE ON "JournalEntry"
WHEN OLD."status" IN ('POSTED', 'REVERSED')
BEGIN
  SELECT CASE
    WHEN NOT (
      OLD."status" = 'POSTED'
      AND NEW."status" = 'REVERSED'
      AND NEW."id" = OLD."id"
      AND NEW."ref" = OLD."ref"
      AND NEW."businessDate" = OLD."businessDate"
      AND NEW."entryType" = OLD."entryType"
      AND NEW."description" = OLD."description"
      AND NEW."sourceType" IS OLD."sourceType"
      AND NEW."sourceId" IS OLD."sourceId"
      AND NEW."contactId" IS OLD."contactId"
      AND NEW."employeeId" IS OLD."employeeId"
      AND NEW."reversalOfEntryId" IS OLD."reversalOfEntryId"
      AND NEW."actorUserId" = OLD."actorUserId"
      AND NEW."actorName" = OLD."actorName"
      AND NEW."createdAt" = OLD."createdAt"
    ) THEN
      RAISE(ABORT, 'Posted or reversed JournalEntry records are immutable; use controlled reversal')
    WHEN NOT EXISTS (
      SELECT 1 FROM "JournalEntry" AS comp
      WHERE comp."reversalOfEntryId" = OLD."id" AND comp."status" = 'POSTED'
    ) THEN
      RAISE(ABORT, 'A journal can be marked REVERSED only after its compensating entry is posted')
  END;
END;

CREATE UNIQUE INDEX "JournalEntry_reversalOfEntryId_single_reversal"
ON "JournalEntry" ("reversalOfEntryId")
WHERE "reversalOfEntryId" IS NOT NULL;
