-- Keep a deferred start separate from the date of a claimed search.
ALTER TABLE "Assistant" ADD COLUMN "scheduleStartsOn" TEXT;
