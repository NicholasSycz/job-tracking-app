-- Kept in its own migration: a new enum value can't be used in the transaction that adds it.
ALTER TYPE "ApplicationStatus" ADD VALUE 'CODING_CHALLENGE' BEFORE 'INTERVIEWING';
