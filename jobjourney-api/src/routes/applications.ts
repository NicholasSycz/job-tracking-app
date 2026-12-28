import { json, RequestHandler, Router } from "express";
import { InterviewRoundData, roundsFromRequest, latestRound, earliestRoundDate, roundsToJson } from "../services/interviewRounds";
import { Prisma, TenantRole, InterviewOutcome, ApplicationStatus } from "@prisma/client";
import { prisma } from "../db";
import { requireAuth } from "../middleware/auth";
import { requireTenantMember } from "../middleware/tenantAuth";
import { AuthenticatedRequest, getParam } from "../types/auth";
import { asyncHandler } from "../middleware/errorHandler";
import { ForbiddenError, NotFoundError, ValidationError } from "../utils/errors";
import { isValidDate, validate, validateField, schemas } from "../middleware/validate";
import { fileLogger } from "../utils/fileLogger";
import { applicationChanged, dispatchApplicationNotifications, queueApplicationNotification } from "../services/applicationNotifications";
import { recordJobActivity } from "../services/jobActivity";
import { recordStagesReached, withStageAudits } from "../services/jobStageAudit";
import { EMPTY_SALARY, StructuredSalary, hasStructuredSalary, parseSalaryText, structuredSalaryFrom } from "../utils/salary";

const router = Router();

// A 200-row export with descriptions can exceed Express's default 100 KB.
// Parse the larger body only on the authenticated import endpoint.
const parseImport = json({ limit: "10mb" });
const readImport: RequestHandler = (req, res, next) => {
  parseImport(req, res, error => next(error ? new ValidationError(
    error.type === "entity.too.large" ? "Import exceeds 10 MB. Split your file and try again." : "Invalid JSON import."
  ) : undefined));
};
export const importBody = [requireAuth, readImport];

// All routes require authentication
router.use(requireAuth);

function canMutateJob(role: TenantRole | undefined, userId: string, job: { createdByUserId: string }): boolean {
  return role === TenantRole.owner || job.createdByUserId === userId;
}

const VALID_STATUSES = Object.values(ApplicationStatus) as string[];

/**
 * Resolve structured salary fields for a request body. Explicit fields win;
 * otherwise the free-text `salary` is parsed (so the extension and imports get
 * analytics too). Returns `undefined` when the request touches neither.
 */
function salaryFromRequest(body: Record<string, unknown>): StructuredSalary | undefined {
  if (hasStructuredSalary(body)) {
    try {
      return structuredSalaryFrom(body);
    } catch (err) {
      throw new ValidationError((err as Error).message);
    }
  }
  if (body.salary !== undefined) {
    return parseSalaryText(typeof body.salary === "string" ? body.salary : null) ?? { ...EMPTY_SALARY };
  }
  return undefined;
}

// Transform job to frontend format
export function toJobResponse(job: {
  id: string;
  company: string;
  role: string;
  status: string;
  dateApplied: Date;
  description: string | null;
  location: string | null;
  salary: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string | null;
  salaryPeriod?: string | null;
  link: string | null;
  notes: string | null;
  createdByUserId: string;
  source?: string | null;
  externalJobId?: string | null;
  followUpDate?: Date | null;
  reminderEnabled?: boolean;
  reminderSentAt?: Date | null;
  interviewDate?: Date | null;
  interviewReminderEnabled?: boolean;
  interviewReminderSentAt?: Date | null;
  interviewOutcome?: InterviewOutcome | null;
  interviewNotes?: string | null;
  interviews?: unknown;
  recruitingService?: string | null;
  stageAudits?: { status: string; reachedAt: Date }[];
}) {
  return {
    id: job.id,
    company: job.company,
    role: job.role,
    status: job.status,
    dateApplied: job.dateApplied.toISOString().split("T")[0],
    description: job.description ?? "",
    location: job.location ?? "",
    salary: job.salary ?? undefined,
    salaryMin: job.salaryMin ?? undefined,
    salaryMax: job.salaryMax ?? undefined,
    salaryCurrency: job.salaryCurrency ?? undefined,
    salaryPeriod: job.salaryPeriod ?? undefined,
    link: job.link ?? undefined,
    notes: job.notes ?? undefined,
    createdByUserId: job.createdByUserId,
    source: job.source ?? undefined,
    externalJobId: job.externalJobId ?? undefined,
    followUpDate: job.followUpDate?.toISOString() ?? undefined,
    reminderEnabled: job.reminderEnabled ?? false,
    reminderSentAt: job.reminderSentAt?.toISOString() ?? undefined,
    interviewDate: job.interviewDate?.toISOString() ?? undefined,
    interviewReminderEnabled: job.interviewReminderEnabled ?? false,
    interviewReminderSentAt: job.interviewReminderSentAt?.toISOString() ?? undefined,
    interviewOutcome: job.interviewOutcome ?? undefined,
    interviewNotes: job.interviewNotes ?? undefined,
    interviews: (job.interviews as InterviewRoundData[] | null | undefined) ?? [],
    recruitingService: job.recruitingService ?? undefined,
    // First time the job reached each status, e.g. { INTERVIEWING: "2026-12-01T..." }
    stagesReached: Object.fromEntries((job.stageAudits ?? []).map(a => [a.status, a.reachedAt.toISOString()])),
  };
}

// GET /api/tenants/:tenantId/applications - List the current (unarchived) applications for tenant
router.get("/tenants/:tenantId/applications", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);

  const jobs = await prisma.job.findMany({
    where: { tenantId, archiveId: null },
    orderBy: { dateApplied: "desc" },
    include: withStageAudits,
  });

  const applications = jobs.map(toJobResponse);
  res.json(applications);
}));

// POST /api/tenants/:tenantId/applications - Create new application
router.post("/tenants/:tenantId/applications", requireTenantMember, validate(schemas.createApplication), asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const userId = req.userId;

  const { company, role, status, dateApplied, description, location, salary, link, notes, source, externalJobId, followUpDate, reminderEnabled, interviewReminderEnabled, recruitingService } = req.body;

  const rounds = roundsFromRequest(req.body) ?? [];
  const latest = latestRound(rounds);
  const structuredSalary = salaryFromRequest(req.body) ?? EMPTY_SALARY;

  const job = await prisma.$transaction(async (tx) => {
    const created = await tx.job.create({
      data: {
        tenantId,
        createdByUserId: userId,
        company,
        role,
        status: status || "INTERESTED",
        dateApplied: dateApplied ? new Date(dateApplied) : new Date(),
        description: description || null,
        location: location || null,
        salary: salary || null,
        ...structuredSalary,
        link: link || null,
        notes: notes || null,
        source: source || null,
        externalJobId: externalJobId || null,
        followUpDate: followUpDate ? new Date(followUpDate) : null,
        reminderEnabled: reminderEnabled || false,
        interviews: roundsToJson(rounds),
        interviewDate: earliestRoundDate(rounds),
        interviewReminderEnabled: interviewReminderEnabled || false,
        interviewOutcome: latest?.outcome ?? null,
        interviewNotes: latest?.notes || null,
        recruitingService: recruitingService || null,
        stageAudits: { create: { tenantId, userId, status: status || "INTERESTED" } },
      },
      include: withStageAudits,
    });

    // Create initial status history entry
    await tx.jobStatusHistory.create({
      data: {
        jobId: created.id,
        status: created.status,
        changedAt: new Date(),
        changedByUserId: userId,
        notes: "Application created",
      },
    });
    await recordJobActivity(tx, [{ tenantId, jobId: created.id, userId, type: "ADDED", toStatus: created.status }]);
    await queueApplicationNotification(tx, tenantId, userId, "JOB_ADDED", "Job added", `${created.role} at ${created.company}`);
    return created;
  });

  fileLogger.event("Application created", { userId, tenantId, company, role, jobId: job.id });
  dispatchApplicationNotifications();
  res.status(201).json(toJobResponse(job));
}));

// BULK ROUTES - Must be defined before /:id routes to avoid matching "bulk" as an id

// POST /api/tenants/:tenantId/applications/bulk - Bulk import applications
router.post("/tenants/:tenantId/applications/bulk", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const userId = req.userId;
  const { applications } = (req.body ?? {}) as { applications: Array<{
    company: string;
    role: string;
    status?: string;
    dateApplied?: string;
    description?: string;
    location?: string;
    salary?: string;
    link?: string;
    notes?: string;
    source?: string;
    recruitingService?: string;
    stagesReached?: Partial<Record<ApplicationStatus, string>>;
    interviews?: unknown;
    externalJobId?: string;
    followUpDate?: string;
    reminderEnabled?: boolean;
    interviewDate?: string;
    interviewReminderEnabled?: boolean;
  }> };

  if (!applications || !Array.isArray(applications) || applications.length === 0) {
    throw new ValidationError("No applications provided");
  }

  // Limit bulk import to 200 at a time
  if (applications.length > 200) {
    throw new ValidationError("Maximum 200 applications per import");
  }

  // Validate the whole batch before creating any records.
  const errors: string[] = [];
  applications.forEach((app, index) => {
    const prefix = `Application ${index + 1}: `;
    if (!app || typeof app !== "object" || Array.isArray(app)) {
      errors.push(prefix + "expected an application object");
      return;
    }
    for (const [key, field] of Object.entries(schemas.createApplication)) {
      const error = validateField(key, app[key as keyof typeof app], field);
      if (error) errors.push(prefix + error);
    }
    if (app.stagesReached != null && (typeof app.stagesReached !== "object" || Array.isArray(app.stagesReached) ||
        Object.entries(app.stagesReached).some(([status, date]) => !VALID_STATUSES.includes(status) || !isValidDate(date)))) {
      errors.push(prefix + "invalid stage or stage date");
    }
  });

  if (errors.length > 0) {
    throw new ValidationError(errors.join('; '));
  }

  const prepared = applications.map((app, index) => {
    try {
      const rounds = roundsFromRequest(app) ?? [];
      const salary = salaryFromRequest(app) ?? EMPTY_SALARY;
      const status = (app.status as ApplicationStatus) || "INTERESTED";
      const stages = new Map(Object.entries(app.stagesReached ?? {}));
      if (!stages.has(status)) stages.set(status, new Date().toISOString());
      return { app, rounds, latest: latestRound(rounds), salary, status, stages };
    } catch (error) {
      if (error instanceof ValidationError) throw new ValidationError(`Application ${index + 1}: ${error.message}`);
      throw error;
    }
  });
  const createdJobs = await prisma.$transaction(async (tx) => {
    const jobs: Prisma.JobGetPayload<{ include: typeof withStageAudits }>[] = [];

    for (const { app, rounds, latest, salary, status, stages } of prepared) {
      const job = await tx.job.create({
        data: {
          tenantId,
          createdByUserId: userId,
          company: app.company.trim(),
          role: app.role.trim(),
          status,
          dateApplied: app.dateApplied ? new Date(app.dateApplied) : new Date(),
          description: app.description || null,
          location: app.location || null,
          salary: app.salary || null,
          ...salary,
          link: app.link || null,
          notes: app.notes || null,
          source: app.source || 'manual',
          externalJobId: app.externalJobId || null,
          recruitingService: app.recruitingService || null,
          followUpDate: app.followUpDate ? new Date(app.followUpDate) : null,
          reminderEnabled: app.reminderEnabled || false,
          interviews: roundsToJson(rounds),
          interviewDate: earliestRoundDate(rounds),
          interviewOutcome: latest?.outcome ?? null,
          interviewNotes: latest?.notes || null,
          interviewReminderEnabled: app.interviewReminderEnabled || false,
          stageAudits: { create: Array.from(stages, ([stage, date]) => ({
            tenantId, userId, status: stage as ApplicationStatus, reachedAt: new Date(date),
          })) },
        },
        include: withStageAudits,
      });

      // Create initial status history entry
      await tx.jobStatusHistory.create({
        data: {
          jobId: job.id,
          status: job.status,
          changedAt: new Date(),
          changedByUserId: userId,
          notes: "Application imported",
        },
      });

      jobs.push(job);
    }
    await recordJobActivity(tx, jobs.map(job => ({ tenantId, jobId: job.id, userId, type: "ADDED" as const, toStatus: job.status })));
    await queueApplicationNotification(tx, tenantId, userId, "JOB_ADDED", "Jobs added", `${jobs.length} application${jobs.length === 1 ? "" : "s"} imported`);
    return jobs;
  },
  {
    timeout: 30000,
    maxWait: 10000,
  });

  fileLogger.event("Bulk import", { userId, tenantId, count: createdJobs.length });
  dispatchApplicationNotifications();
  res.status(201).json({
    imported: createdJobs.length,
    applications: createdJobs.map(toJobResponse),
  });
}));

// DELETE /api/tenants/:tenantId/applications/bulk - Bulk delete applications
router.delete("/tenants/:tenantId/applications/bulk", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const userId = req.userId;
  const { ids } = (req.body ?? {}) as { ids: string[] };

  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== "string" || !id.trim())) {
    throw new ValidationError("No application IDs provided");
  }

  // Verify all jobs belong to tenant
  const jobs = await prisma.job.findMany({
    where: { id: { in: ids }, tenantId },
    select: { id: true, createdByUserId: true },
  });

  // Non-owners can only delete applications they created.
  if (req.tenantRole !== TenantRole.owner) {
    const notOwned = jobs.filter((j) => j.createdByUserId !== userId);
    if (notOwned.length > 0) {
      throw new ForbiddenError(
        `You can only delete applications you created. ${notOwned.length} of the selected ${jobs.length} were created by other members.`
      );
    }
  }

  const validIds = jobs.map((j) => j.id);

  const [, result] = await prisma.$transaction([
    prisma.jobStatusHistory.deleteMany({ where: { jobId: { in: validIds } } }),
    prisma.job.deleteMany({ where: { id: { in: validIds } } }),
  ]);

  fileLogger.event("Bulk delete", { userId, tenantId, count: result.count });
  res.json({ deleted: result.count });
}));

// PATCH /api/tenants/:tenantId/applications/bulk - Bulk update application status
router.patch("/tenants/:tenantId/applications/bulk", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const userId = req.userId;
  const { ids, status } = (req.body ?? {}) as { ids: string[]; status: string };

  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== "string" || !id.trim())) {
    throw new ValidationError("No application IDs provided");
  }

  if (!status) {
    throw new ValidationError("Status is required");
  }
  if (!VALID_STATUSES.includes(status)) {
    throw new ValidationError(`Invalid status "${status}"`);
  }

  // Verify all jobs belong to tenant
  const jobs = await prisma.job.findMany({
    where: { id: { in: ids }, tenantId },
    select: { id: true, createdByUserId: true, status: true },
  });

  // Non-owners can only bulk-update applications they created.
  if (req.tenantRole !== TenantRole.owner) {
    const notOwned = jobs.filter((j) => j.createdByUserId !== userId);
    if (notOwned.length > 0) {
      throw new ForbiddenError(
        `You can only modify applications you created. ${notOwned.length} of the selected ${jobs.length} were created by other members.`
      );
    }
  }

  const changed = jobs.filter(job => job.status !== status);
  const validIds = changed.map(job => job.id);
  const changedCount = changed.length;
  if (!changedCount) {
    res.json({ updated: 0 });
    return;
  }
  await prisma.$transaction(async (tx) => {
    // Update all jobs
    await tx.job.updateMany({
      where: { id: { in: validIds } },
      data: { status: status as ApplicationStatus },
    });

    // Create status history entries for each
    await tx.jobStatusHistory.createMany({
      data: validIds.map((jobId) => ({
        jobId,
        status: status as ApplicationStatus,
        changedAt: new Date(),
        changedByUserId: userId,
        notes: `Bulk status change to ${status}`,
      })),
    });
    await recordStagesReached(tx, validIds.map(jobId => ({ tenantId, jobId, userId, status: status as ApplicationStatus })));
    await recordJobActivity(tx, changed.map(job => ({
      tenantId, jobId: job.id, userId, type: "UPDATED" as const, fromStatus: job.status, toStatus: status as ApplicationStatus,
    })));
    await queueApplicationNotification(tx, tenantId, userId, "JOB_UPDATED", "Jobs updated", `${changedCount} application${changedCount === 1 ? "" : "s"} changed to ${status}`);
  });

  fileLogger.event("Bulk status update", { userId, tenantId, count: validIds.length, status });
  dispatchApplicationNotifications();
  res.json({ updated: validIds.length });
}));

// PUT /api/tenants/:tenantId/applications/:id - Update application
router.put("/tenants/:tenantId/applications/:id", requireTenantMember, validate(schemas.updateApplication), asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const id = getParam(req.params.id);
  const userId = req.userId;

  // Verify job exists and belongs to tenant
  const existingJob = await prisma.job.findFirst({
    where: { id, tenantId },
  });

  if (!existingJob) {
    throw new NotFoundError("Application not found");
  }

  if (!canMutateJob(req.tenantRole, userId, existingJob)) {
    throw new ForbiddenError("You can only modify applications you created");
  }

  const { company, role, status, dateApplied, description, location, salary, link, notes, source, externalJobId, followUpDate, reminderEnabled, interviewReminderEnabled, interviewOutcome, interviewNotes, recruitingService } = req.body;

  // Track status change for history
  const statusChanged = status && status !== existingJob.status;

  // Resolve interview rounds. `undefined` means the request didn't touch interviews,
  // so we leave the stored rounds + mirrored legacy fields as-is.
  const requestedRounds = roundsFromRequest(req.body);
  const reqLatest = requestedRounds ? latestRound(requestedRounds) : null;
  const requestedSalary = salaryFromRequest(req.body);

  const job = await prisma.$transaction(async (tx) => {
    if (statusChanged) {
      await recordStagesReached(tx, [{ tenantId, jobId: id, userId, status }]);
    }
    const updated = await tx.job.update({
      where: { id },
      include: withStageAudits,
      data: {
        company: company ?? existingJob.company,
        role: role ?? existingJob.role,
        status: status ?? existingJob.status,
        dateApplied: dateApplied ? new Date(dateApplied) : existingJob.dateApplied,
        description: description !== undefined ? description || null : existingJob.description,
        location: location !== undefined ? location || null : existingJob.location,
        salary: salary !== undefined ? salary || null : existingJob.salary,
        ...requestedSalary,
        link: link !== undefined ? link || null : existingJob.link,
        notes: notes !== undefined ? notes || null : existingJob.notes,
        source: source !== undefined ? source || null : existingJob.source,
        externalJobId: externalJobId !== undefined ? externalJobId || null : existingJob.externalJobId,
        ...followUpChanges(followUpDate, existingJob.followUpDate),
        reminderEnabled: reminderEnabled !== undefined ? reminderEnabled : existingJob.reminderEnabled,
        interviews: requestedRounds !== undefined ? roundsToJson(requestedRounds) : undefined,
        interviewDate: requestedRounds !== undefined ? earliestRoundDate(requestedRounds) : existingJob.interviewDate,
        interviewReminderEnabled: interviewReminderEnabled !== undefined ? interviewReminderEnabled : existingJob.interviewReminderEnabled,
        interviewOutcome: requestedRounds !== undefined ? (reqLatest?.outcome ?? null) : (interviewOutcome !== undefined ? (interviewOutcome || null) : existingJob.interviewOutcome),
        interviewNotes: requestedRounds !== undefined ? (reqLatest?.notes || null) : (interviewNotes !== undefined ? (interviewNotes || null) : existingJob.interviewNotes),
        recruitingService: recruitingService !== undefined ? (recruitingService || null) : existingJob.recruitingService,
      },
    });

    // Record status change in history
    if (statusChanged) {
      await tx.jobStatusHistory.create({
        data: {
          jobId: updated.id,
          status: updated.status,
          changedAt: new Date(),
          changedByUserId: userId,
          notes: `Status changed from ${existingJob.status} to ${updated.status}`,
        },
      });
    }
    if (applicationChanged(existingJob, updated)) {
      await recordJobActivity(tx, [{
        tenantId, jobId: id, userId, type: "UPDATED",
        ...(statusChanged ? { fromStatus: existingJob.status, toStatus: updated.status } : {}),
      }]);
      await queueApplicationNotification(tx, tenantId, userId, "JOB_UPDATED", "Job updated", `${updated.role} at ${updated.company}`);
    }
    return updated;
  });

  fileLogger.event("Application updated", { userId, tenantId, jobId: id, statusChanged: !!statusChanged });

  dispatchApplicationNotifications();
  res.json(toJobResponse(job));
}));

// DELETE /api/tenants/:tenantId/applications/:id - Delete application
router.delete("/tenants/:tenantId/applications/:id", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const id = getParam(req.params.id);
  const userId = req.userId;

  // Verify job exists and belongs to tenant
  const existingJob = await prisma.job.findFirst({
    where: { id, tenantId },
  });

  if (!existingJob) {
    throw new NotFoundError("Application not found");
  }

  if (!canMutateJob(req.tenantRole, userId, existingJob)) {
    throw new ForbiddenError("You can only delete applications you created");
  }

  await prisma.$transaction([
    prisma.jobStatusHistory.deleteMany({ where: { jobId: id } }),
    prisma.job.delete({ where: { id } }),
  ]);

  fileLogger.event("Application deleted", { userId, tenantId, jobId: id, company: existingJob.company, role: existingJob.role });
  res.status(204).send();
}));

// GET /api/tenants/:tenantId/applications/:id/history - Get status history for an application
router.get("/tenants/:tenantId/applications/:id/history", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const id = getParam(req.params.id);

  // Verify job exists and belongs to tenant
  const job = await prisma.job.findFirst({
    where: { id, tenantId },
  });

  if (!job) {
    throw new NotFoundError("Application not found");
  }

  const history = await prisma.jobStatusHistory.findMany({
    where: { jobId: id },
    orderBy: { changedAt: "desc" },
    include: {
      changedByUser: {
        select: { name: true, email: true },
      },
    },
  });

  const formattedHistory = history.map((h) => ({
    id: h.id,
    status: h.status,
    notes: h.notes,
    changedAt: h.changedAt.toISOString(),
    changedBy: h.changedByUser?.name || h.changedByUser?.email || "Unknown",
  }));

  res.json(formattedHistory);
}));

// GET /api/tenants/:tenantId/applications/check-duplicate - Check if job already exists
router.get("/tenants/:tenantId/applications/check-duplicate", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);

  const { externalJobId, link } = req.query;

  if (!externalJobId && !link) {
    res.json({ isDuplicate: false });
    return;
  }

  // Check for existing job with same externalJobId or link
  const existingJob = await prisma.job.findFirst({
    where: {
      tenantId,
      OR: [
        ...(externalJobId ? [{ externalJobId: externalJobId as string }] : []),
        ...(link ? [{ link: link as string }] : []),
      ],
    },
    select: { id: true, company: true, role: true },
  });

  res.json({
    isDuplicate: !!existingJob,
    existingJob: existingJob || undefined,
  });
}));

// GET /api/tenants/:tenantId/reminders/pending - Get jobs with pending reminders
router.get("/tenants/:tenantId/reminders/pending", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);

  const now = new Date();

  // Find jobs where:
  // - reminderEnabled is true
  // - followUpDate is in the past or today
  // - reminderSentAt is null (not sent) or more than 24 hours ago
  const pendingReminders = await prisma.job.findMany({
    where: {
      tenantId,
      createdByUserId: req.userId,
      archiveId: null,
      status: { notIn: ["REJECTED", "GHOSTED", "OFFER"] },
      reminderEnabled: true,
      followUpDate: {
        lte: now,
      },
      OR: [
        { reminderSentAt: null },
        {
          reminderSentAt: {
            lt: new Date(now.getTime() - 24 * 60 * 60 * 1000), // 24 hours ago
          },
        },
      ],
    },
    select: {
      id: true,
      company: true,
      role: true,
      followUpDate: true,
      status: true,
    },
    orderBy: { followUpDate: "asc" },
  });

  res.json(pendingReminders.map((job) => ({
    id: job.id,
    company: job.company,
    role: job.role,
    followUpDate: job.followUpDate?.toISOString(),
    status: job.status,
  })));
}));

// POST /api/tenants/:tenantId/applications/:id/reminder-sent - Mark reminder as sent
router.post("/tenants/:tenantId/applications/:id/reminder-sent", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const id = getParam(req.params.id);
  const userId = req.userId;

  // Verify job exists and belongs to tenant
  const existingJob = await prisma.job.findFirst({
    where: { id, tenantId },
  });

  if (!existingJob) {
    throw new NotFoundError("Application not found");
  }

  if (!canMutateJob(req.tenantRole, userId, existingJob)) {
    throw new ForbiddenError("You can only modify applications you created");
  }

  await prisma.job.update({
    where: { id },
    data: { reminderSentAt: new Date() },
  });

  res.json({ success: true });
}));

// POST /api/tenants/:tenantId/applications/:id/interview-reminder-sent - Mark interview reminder as sent
router.post("/tenants/:tenantId/applications/:id/interview-reminder-sent", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const id = getParam(req.params.id);
  const userId = req.userId;

  const existingJob = await prisma.job.findFirst({
    where: { id, tenantId },
  });

  if (!existingJob) {
    throw new NotFoundError("Application not found");
  }

  if (!canMutateJob(req.tenantRole, userId, existingJob)) {
    throw new ForbiddenError("You can only modify applications you created");
  }

  await prisma.job.update({
    where: { id },
    data: { interviewReminderSentAt: new Date() },
  });

  res.json({ success: true });
}));

function followUpChanges(value: string | null | undefined, previous: Date | null) {
  if (value === undefined) return {};
  const followUpDate = value ? new Date(value) : null;
  return followUpDate?.getTime() === previous?.getTime() ? {} : { followUpDate, reminderSentAt: null };
}

// PATCH /api/tenants/:tenantId/applications/:id/reminder - Update reminder settings
router.patch("/tenants/:tenantId/applications/:id/reminder", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const id = getParam(req.params.id);
  const userId = req.userId;

  // Verify job exists and belongs to tenant
  const existingJob = await prisma.job.findFirst({
    where: { id, tenantId },
  });

  if (!existingJob) {
    throw new NotFoundError("Application not found");
  }

  if (!canMutateJob(req.tenantRole, userId, existingJob)) {
    throw new ForbiddenError("You can only modify applications you created");
  }

  const { followUpDate, reminderEnabled, reminderSentAt } = req.body ?? {};
  for (const date of [followUpDate, reminderSentAt]) {
    if (date != null && date !== "" && !isValidDate(date)) throw new ValidationError("Invalid reminder date");
  }
  if (reminderEnabled !== undefined && typeof reminderEnabled !== "boolean") {
    throw new ValidationError("reminderEnabled must be a boolean");
  }

  const job = await prisma.$transaction(async (tx) => {
    const updated = await tx.job.update({
      where: { id },
      include: withStageAudits,
      data: {
        ...followUpChanges(followUpDate, existingJob.followUpDate),
        reminderEnabled,
        ...(reminderSentAt !== undefined && { reminderSentAt: reminderSentAt ? new Date(reminderSentAt) : null }),
      },
    });
    if (applicationChanged(existingJob, updated)) {
      await recordJobActivity(tx, [{ tenantId, jobId: id, userId, type: "UPDATED" }]);
      await queueApplicationNotification(tx, tenantId, userId, "JOB_UPDATED", "Job updated", `${updated.role} at ${updated.company}`);
    }
    return updated;
  });

  dispatchApplicationNotifications();
  res.json(toJobResponse(job));
}));

// Health check
router.get("/ping", (_req, res) => {
  res.json({ ok: true, route: "applications" });
});

export default router;
