import { randomUUID } from "node:crypto";
import { ApplicationStatus, Prisma, type Job, type InboxSuggestion } from "@prisma/client";
import { prisma } from "../../db";
import { ConflictError, NotFoundError, ValidationError } from "../../utils/errors";
import { isValidDate } from "../../middleware/validate";
import { earliestRoundDate, latestRound, roundsFromRequest, roundsToJson } from "../interviewRounds";
import { dispatchApplicationNotifications, queueApplicationNotification } from "../applicationNotifications";

type Member = { id: string; tenantId: string; userId: string };
type Tx = Prisma.TransactionClient;
const stale = () => new ConflictError("This application changed. Refresh before reviewing it again.");

function addRound(job: Job | null, time: Date | null, status: ApplicationStatus) {
  if (!time) return {};
  const rounds = job ? roundsFromRequest({
    ...job, interviews: Array.isArray(job.interviews) && job.interviews.length ? job.interviews : undefined,
    interviewDate: job.interviewDate?.toISOString(),
  }) ?? [] : [];
  if (rounds.some(round => Date.parse(round.scheduledAt) === time.getTime())) {
    throw new ConflictError("A round already exists at this time. Clear the time or choose a different one.");
  }
  rounds.push({ id: randomUUID(), scheduledAt: time.toISOString(),
    type: status === "CODING_CHALLENGE" ? "coding_challenge" : "", notes: "", outcome: null });
  const latest = latestRound(rounds)!;
  return { interviews: roundsToJson(rounds), interviewDate: earliestRoundDate(rounds),
    interviewOutcome: latest.outcome, interviewNotes: latest.notes || null };
}

function snapshot(job: Job) {
  return {
    status: job.status, dateApplied: job.dateApplied.toISOString(), interviews: job.interviews,
    interviewDate: job.interviewDate?.toISOString() ?? null, interviewOutcome: job.interviewOutcome,
    interviewNotes: job.interviewNotes,
  };
}
interface Undo {
  before: ReturnType<typeof snapshot> | null;
  version: string;
  historyId: string | null;
  stageId: string | null;
  activityId: string;
}

function label(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 200) {
    throw new ValidationError("Enter a company and job title of up to 200 characters each.");
  }
  return value.trim();
}

async function accept(tx: Tx, member: Member, item: InboxSuggestion, body: Record<string, unknown>) {
  const { tenantId, userId } = member;
  const status = body.status as ApplicationStatus;
  if (!Object.values(ApplicationStatus).includes(status)) throw new ValidationError("Choose a valid job status.");
  if (body.jobId !== null && (typeof body.jobId !== "string" || !body.jobId)) {
    throw new ValidationError("Select an application or create a new one.");
  }
  const existing = body.jobId ? await tx.job.findFirst({
    where: { id: body.jobId, tenantId, createdByUserId: userId, archiveId: null },
  }) : null;
  if (body.jobId && (!existing || existing.status !== body.expectedStatus)) throw stale();
  const change = existing?.status !== status;
  let time: Date | null = null;
  if (body.scheduledAt != null) {
    if (!["INTERVIEWING", "CODING_CHALLENGE"].includes(status) || !isValidDate(body.scheduledAt)
      || !/T\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(body.scheduledAt)) {
      throw new ValidationError("Choose a valid interview time or challenge deadline.");
    }
    time = new Date(body.scheduledAt);
  }
  if (!change && !time) throw new ConflictError("This application is already at that stage. Dismiss the update or add a round.");
  const round = addRound(existing, time, status);
  const needsDate = !existing || (existing.status === "INTERESTED" && status === "APPLIED");
  const day = body.dateApplied;
  if (needsDate && (!isValidDate(day) || day.length !== 10)) throw new ValidationError("Choose a valid application date.");
  const dateApplied = needsDate ? new Date(day as string) : existing!.dateApplied;

  let job: Job;
  if (existing) {
    const updated = await tx.job.updateMany({
      where: { id: existing.id, updatedAt: existing.updatedAt, archiveId: null },
      data: { status, dateApplied, ...round },
    });
    if (!updated.count) throw stale();
    job = await tx.job.findUniqueOrThrow({ where: { id: existing.id } });
  } else {
    const company = label(body.company);
    const role = label(body.role);
    const duplicate = await tx.job.findFirst({ where: { tenantId, createdByUserId: userId, archiveId: null,
      company: { equals: company, mode: "insensitive" }, role: { equals: role, mode: "insensitive" } } });
    if (duplicate) throw new ConflictError("This job is already tracked. Choose it from your applications.");
    job = await tx.job.create({ data: { tenantId, createdByUserId: userId, company, role,
      status, dateApplied, source: "email", ...round } });
  }

  const jobId = job.id;
  const history = change ? await tx.jobStatusHistory.create({ data: {
    jobId, status, changedAt: new Date(), changedByUserId: userId, notes: "Reviewed in Smart Inbox",
  } }) : null;
  const stageId = randomUUID();
  const stages = await tx.jobStageAudit.createMany({ skipDuplicates: true,
    data: { id: stageId, tenantId, jobId, userId, status } });
  const activity = await tx.jobActivity.create({ data: { tenantId, jobId, userId,
    type: existing ? "UPDATED" : "ADDED", fromStatus: existing?.status, toStatus: status } });
  const undo: Undo = { before: existing && snapshot(existing), version: job.updatedAt.toISOString(),
    historyId: history?.id ?? null, stageId: stages.count ? stageId : null, activityId: activity.id };
  await tx.inboxSuggestion.update({ where: { id: item.id }, data: {
    jobId, company: job.company, role: job.role, status, scheduledAt: time,
    decision: "accepted", undo: undo as unknown as Prisma.InputJsonValue,
  } });
  await queueApplicationNotification(tx, tenantId, userId, existing ? "JOB_UPDATED" : "JOB_ADDED",
    existing ? "Job updated" : "Job added", job.role + " at " + job.company);
}

async function undo(tx: Tx, member: Member, item: InboxSuggestion) {
  const saved = item.undo as unknown as Undo | null;
  const jobId = item.jobId;
  if (!saved || !jobId) throw stale();
  const where = { id: jobId, tenantId: member.tenantId, createdByUserId: member.userId, archiveId: null,
    updatedAt: new Date(saved.version) };
  // Only reverse rows created by this acceptance, preserving earlier stage visits.
  if (saved.historyId) await tx.jobStatusHistory.deleteMany({ where: { jobId, id: saved.historyId } });
  if (saved.stageId) await tx.jobStageAudit.deleteMany({ where: { jobId, id: saved.stageId } });
  await tx.jobActivity.deleteMany({ where: { jobId, id: saved.activityId } });
  const before = saved.before;
  const changed = before
    ? await tx.job.updateMany({ where, data: { ...before, interviews: before.interviews ?? Prisma.DbNull } })
    : await tx.job.deleteMany({ where: { ...where, calendarEvents: { none: {} }, statusHistory: { none: {} } } });
  if (!changed.count) throw new ConflictError("This job has since changed or has linked events. Undo is unavailable.");
  await tx.inboxSuggestion.update({ where: { id: item.id }, data: {
    decision: "pending", jobId: before ? jobId : null, undo: Prisma.DbNull,
  } });
}

export async function review(member: Member, id: string, body: Record<string, unknown>) {
  const { action } = body;
  if (action !== "dismiss" && action !== "restore" && action !== "accept" && action !== "undo") {
    throw new ValidationError("Choose a review action.");
  }
  try {
    await prisma.$transaction(async tx => {
      const item = await tx.inboxSuggestion.findFirst({ where: { id, membershipId: member.id } });
      if (!item) throw new NotFoundError("Suggestion not found.");
      const required = action === "restore" ? "dismissed" : action === "undo" ? "accepted" : "pending";
      if (item.decision !== required || body.version !== item.updatedAt.toISOString()) {
        throw new ConflictError("This suggestion changed. Refresh your inbox.");
      }
      if (action === "accept") await accept(tx, member, item, body);
      else if (action === "undo") await undo(tx, member, item);
      else await tx.inboxSuggestion.update({ where: { id }, data: {
        decision: action === "restore" ? "pending" : "dismissed",
      } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2034", "P2025", "P2003"].includes(error.code)) throw stale();
    throw error;
  }
  if (action === "accept") dispatchApplicationNotifications();
}
