import { randomUUID } from "node:crypto";
import { InterviewOutcome, Prisma } from "@prisma/client";
import { ValidationError } from "../utils/errors";
import { isValidDate } from "../middleware/validate";

// --- Interview rounds (stored as a JSON array on the job) ---
export interface InterviewRoundData {
  id: string;
  type: string;
  scheduledAt: string; // ISO datetime
  outcome: InterviewOutcome | null;
  notes: string;
}

const VALID_OUTCOMES = Object.values(InterviewOutcome) as string[];

function cleanInterviewRounds(input: unknown): InterviewRoundData[] {
  if (!Array.isArray(input)) throw new ValidationError("Interviews must be a list of rounds.");
  const rounds: InterviewRoundData[] = [];
  const ids = new Set<string>();
  for (const r of input) {
    if (!r || typeof r !== "object") throw new ValidationError("Invalid interview round.");
    const raw = r as Record<string, unknown>;
    const scheduledAt = raw.scheduledAt;
    if (!isValidDate(scheduledAt)) throw new ValidationError("Each interview needs a valid date.");
    if (raw.outcome && !VALID_OUTCOMES.includes(String(raw.outcome))) throw new ValidationError("Invalid interview outcome.");
    const id = typeof raw.id === "string" && raw.id && !ids.has(raw.id) ? raw.id : randomUUID();
    ids.add(id);
    rounds.push({
      id,
      type: typeof raw.type === "string" ? raw.type : "",
      scheduledAt: new Date(scheduledAt).toISOString(),
      outcome: typeof raw.outcome === "string" && VALID_OUTCOMES.includes(raw.outcome) ? (raw.outcome as InterviewOutcome) : null,
      notes: typeof raw.notes === "string" ? raw.notes : "",
    });
  }
  return rounds;
}

/**
 * Resolve the interview rounds for a request body. Returns `undefined` when the
 * request doesn't mention interviews at all (so updates can leave them untouched).
 * Falls back to the legacy single-interview fields (synthesizing one round) for
 * clients that still send `interviewDate` (e.g. bulk import / extension).
 */
export function roundsFromRequest(body: {
  interviews?: unknown;
  interviewDate?: unknown;
  interviewOutcome?: unknown;
  interviewNotes?: unknown;
}): InterviewRoundData[] | undefined {
  if (body.interviews !== undefined) return cleanInterviewRounds(body.interviews);
  if (body.interviewDate !== undefined) {
    if (!body.interviewDate || typeof body.interviewDate !== "string") return [];
    const d = new Date(body.interviewDate);
    if (isNaN(d.getTime())) return [];
    return [{
      id: randomUUID(),
      type: "",
      scheduledAt: d.toISOString(),
      outcome: typeof body.interviewOutcome === "string" && VALID_OUTCOMES.includes(body.interviewOutcome) ? (body.interviewOutcome as InterviewOutcome) : null,
      notes: typeof body.interviewNotes === "string" ? body.interviewNotes : "",
    }];
  }
  return undefined;
}

export function earliestRoundDate(rounds: InterviewRoundData[]): Date | null {
  if (rounds.length === 0) return null;
  return rounds.reduce<Date>((min, r) => {
    const t = new Date(r.scheduledAt);
    return t.getTime() < min.getTime() ? t : min;
  }, new Date(rounds[0].scheduledAt));
}

export function latestRound(rounds: InterviewRoundData[]): InterviewRoundData | null {
  if (rounds.length === 0) return null;
  return rounds.reduce((a, b) => new Date(b.scheduledAt).getTime() >= new Date(a.scheduledAt).getTime() ? b : a);
}

export function roundsToJson(rounds: InterviewRoundData[]): Prisma.InputJsonValue {
  return rounds as unknown as Prisma.InputJsonValue;
}
