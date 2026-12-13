import { Router } from "express";
import { prisma } from "../db";
import { requireAuth } from "../middleware/auth";
import { requireTenantMember, requireTenantOwner } from "../middleware/tenantAuth";
import { AuthenticatedRequest, getParam } from "../types/auth";
import { asyncHandler } from "../middleware/errorHandler";
import { NotFoundError, ValidationError } from "../utils/errors";
import { validate } from "../middleware/validate";
import { fileLogger } from "../utils/fileLogger";
import { toJobResponse } from "./applications";
import { withStageAudits } from "../services/jobStageAudit";

const router = Router();

router.use(requireAuth);

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Parse an inclusive YYYY-MM-DD range into [start, endExclusive). dateApplied is
 * stored as UTC midnight, so comparing against UTC day boundaries is exact.
 */
function parseRange(startDate: unknown, endDate: unknown): { start: Date; end: Date } {
  if (typeof startDate !== "string" || !DATE_ONLY.test(startDate) ||
      typeof endDate !== "string" || !DATE_ONLY.test(endDate)) {
    throw new ValidationError("startDate and endDate must be YYYY-MM-DD dates");
  }
  const start = new Date(`${startDate}T00:00:00.000Z`);
  const end = new Date(`${endDate}T00:00:00.000Z`);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    throw new ValidationError("startDate and endDate must be valid dates");
  }
  if (start > end) {
    throw new ValidationError("startDate must be on or before endDate");
  }
  return { start, end: new Date(end.getTime() + DAY_MS) };
}

function currentJobsInRange(tenantId: string, start: Date, end: Date) {
  return { tenantId, archiveId: null, dateApplied: { gte: start, lt: end } };
}

function toArchiveResponse(archive: {
  id: string;
  name: string;
  notes: string | null;
  startDate: Date;
  endDate: Date;
  createdAt: Date;
  _count: { jobs: number };
}) {
  return {
    id: archive.id,
    name: archive.name,
    notes: archive.notes ?? undefined,
    startDate: archive.startDate.toISOString().split("T")[0],
    endDate: archive.endDate.toISOString().split("T")[0],
    createdAt: archive.createdAt.toISOString(),
    jobCount: archive._count.jobs,
  };
}

const withJobCount = { _count: { select: { jobs: true } } } as const;

async function findArchive(tenantId: string, id: string) {
  const archive = await prisma.jobSearchArchive.findFirst({ where: { id, tenantId } });
  if (!archive) {
    throw new NotFoundError("Archive not found");
  }
  return archive;
}

// GET /api/tenants/:tenantId/archives - List past job searches
router.get("/tenants/:tenantId/archives", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);

  const archives = await prisma.jobSearchArchive.findMany({
    where: { tenantId },
    orderBy: { endDate: "desc" },
    include: withJobCount,
  });

  res.json(archives.map(toArchiveResponse));
}));

// GET /api/tenants/:tenantId/archives/preview?startDate&endDate - How many current jobs a range would archive
router.get("/tenants/:tenantId/archives/preview", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const { start, end } = parseRange(req.query.startDate, req.query.endDate);

  const count = await prisma.job.count({ where: currentJobsInRange(tenantId, start, end) });
  res.json({ count });
}));

// POST /api/tenants/:tenantId/archives - Archive every current job applied within the range
router.post("/tenants/:tenantId/archives", requireTenantOwner, validate({
  name: { type: "string" as const, required: true, minLength: 1, maxLength: 100 },
  notes: { type: "string" as const, required: false, maxLength: 2000 },
}), asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const userId = req.userId;
  const { name, notes, startDate, endDate } = req.body as {
    name: string;
    notes?: string;
    startDate: string;
    endDate: string;
  };
  const { start, end } = parseRange(startDate, endDate);

  const archive = await prisma.$transaction(async (tx) => {
    const created = await tx.jobSearchArchive.create({
      data: {
        tenantId,
        createdByUserId: userId,
        name: name.trim(),
        notes: notes?.trim() || null,
        startDate: start,
        endDate: new Date(end.getTime() - DAY_MS),
      },
    });

    const moved = await tx.job.updateMany({
      where: currentJobsInRange(tenantId, start, end),
      data: { archiveId: created.id },
    });
    if (moved.count === 0) {
      // Rolls back the archive row too.
      throw new ValidationError("No current applications fall within that date range");
    }

    return tx.jobSearchArchive.findUniqueOrThrow({ where: { id: created.id }, include: withJobCount });
  });

  fileLogger.event("Job search archived", { userId, tenantId, archiveId: archive.id, count: archive._count.jobs });
  res.status(201).json(toArchiveResponse(archive));
}));

// GET /api/tenants/:tenantId/archives/:id/applications - Jobs filed in an archive
router.get("/tenants/:tenantId/archives/:id/applications", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const archive = await findArchive(tenantId, getParam(req.params.id));

  const jobs = await prisma.job.findMany({
    where: { tenantId, archiveId: archive.id },
    orderBy: { dateApplied: "desc" },
    include: withStageAudits,
  });

  res.json(jobs.map(toJobResponse));
}));

// POST /api/tenants/:tenantId/archives/:id/restore - Move jobs back to the current search.
// With `ids`, restores just those; otherwise restores all. An emptied archive is deleted.
router.post("/tenants/:tenantId/archives/:id/restore", requireTenantOwner, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const userId = req.userId;
  const archive = await findArchive(tenantId, getParam(req.params.id));
  const { ids } = (req.body ?? {}) as { ids?: unknown };

  if (ids !== undefined && (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => typeof id === "string"))) {
    throw new ValidationError("ids must be a non-empty array of application IDs");
  }

  const where = {
    tenantId,
    archiveId: archive.id,
    ...(ids ? { id: { in: ids as string[] } } : {}),
  };

  const result = await prisma.$transaction(async (tx) => {
    const jobs = await tx.job.findMany({ where, orderBy: { dateApplied: "desc" }, include: withStageAudits });
    await tx.job.updateMany({ where: { id: { in: jobs.map((j) => j.id) } }, data: { archiveId: null } });

    const remaining = await tx.job.count({ where: { archiveId: archive.id } });
    if (remaining === 0) {
      await tx.jobSearchArchive.delete({ where: { id: archive.id } });
    }
    return { jobs, archiveDeleted: remaining === 0 };
  });

  fileLogger.event("Job search restored", { userId, tenantId, archiveId: archive.id, count: result.jobs.length });
  res.json({
    restored: result.jobs.length,
    archiveDeleted: result.archiveDeleted,
    applications: result.jobs.map(toJobResponse),
  });
}));

export default router;
