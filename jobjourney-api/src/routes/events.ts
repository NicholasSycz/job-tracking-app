import { Router } from "express";
import { TenantRole, EventType } from "@prisma/client";
import { prisma } from "../db";
import { requireAuth } from "../middleware/auth";
import { requireTenantMember } from "../middleware/tenantAuth";
import { AuthenticatedRequest, getParam } from "../types/auth";
import { asyncHandler } from "../middleware/errorHandler";
import { isValidDate } from "../middleware/validate";
import { ForbiddenError, NotFoundError, ValidationError } from "../utils/errors";

const router = Router();

router.use(requireAuth);

const VALID_EVENT_TYPES = Object.values(EventType);

function checkOptionalFields(description: unknown, jobId: unknown) {
  if (description != null && typeof description !== "string") throw new ValidationError("Notes must be text.");
  if (jobId != null && typeof jobId !== "string") throw new ValidationError("Invalid linked application.");
}

function eventTimes(start: unknown, end: unknown) {
  if (!isValidDate(start)) throw new ValidationError("A valid start time is required.");
  const startAt = new Date(start);
  if (end == null || end === "") return { startAt, endAt: null };
  if (!isValidDate(end)) throw new ValidationError("Enter a valid end time.");
  const endAt = new Date(end);
  if (endAt <= startAt) throw new ValidationError("End time must be after start time.");
  return { startAt, endAt };
}

function toEventResponse(event: {
  id: string;
  tenantId: string;
  createdByUserId: string;
  title: string;
  description: string | null;
  startAt: Date;
  endAt: Date | null;
  type: EventType;
  jobId: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: event.id,
    tenantId: event.tenantId,
    createdByUserId: event.createdByUserId,
    title: event.title,
    description: event.description ?? undefined,
    startAt: event.startAt.toISOString(),
    endAt: event.endAt?.toISOString() ?? undefined,
    type: event.type,
    jobId: event.jobId ?? undefined,
    createdAt: event.createdAt.toISOString(),
    updatedAt: event.updatedAt.toISOString(),
  };
}

function canMutate(role: TenantRole | undefined, userId: string, event: { createdByUserId: string }) {
  return role === TenantRole.owner || event.createdByUserId === userId;
}

// GET /api/tenants/:tenantId/events
router.get("/tenants/:tenantId/events", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const { month, year } = req.query;
  if ((month !== undefined || year !== undefined) &&
      (typeof month !== "string" || !/^(0?[1-9]|1[0-2])$/.test(month) ||
       typeof year !== "string" || !/^[1-9]\d{3}$/.test(year))) {
    throw new ValidationError("Supply a valid month and year.");
  }

  const dateFilter = month && year
    ? { gte: new Date(parseInt(year as string), parseInt(month as string) - 1, 1), lt: new Date(parseInt(year as string), parseInt(month as string), 1) }
    : undefined;

  const where = { tenantId, ...(dateFilter ? { startAt: dateFilter } : {}) };

  const events = await prisma.calendarEvent.findMany({
    where,
    orderBy: { startAt: "asc" },
  });

  res.json(events.map(toEventResponse));
}));

// POST /api/tenants/:tenantId/events
router.post("/tenants/:tenantId/events", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const userId = req.userId;
  const { title, description, startAt, endAt, type, jobId } = req.body ?? {};
  checkOptionalFields(description, jobId);

  if (!title || typeof title !== "string" || !title.trim()) {
    throw new ValidationError("title is required");
  }
  if (!startAt) {
    throw new ValidationError("startAt is required");
  }
  const times = eventTimes(startAt, endAt);
  if (type && !VALID_EVENT_TYPES.includes(type)) {
    throw new ValidationError(`type must be one of: ${VALID_EVENT_TYPES.join(", ")}`);
  }
  if (jobId) {
    const job = await prisma.job.findFirst({ where: { id: jobId, tenantId } });
    if (!job) throw new NotFoundError("Linked job not found");
  }

  const event = await prisma.calendarEvent.create({
    data: {
      tenantId,
      createdByUserId: userId,
      title: title.trim(),
      description: description || null,
      ...times,
      type: type || EventType.OTHER,
      jobId: jobId || null,
    },
  });

  res.status(201).json(toEventResponse(event));
}));

// PUT /api/tenants/:tenantId/events/:id
router.put("/tenants/:tenantId/events/:id", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const id = getParam(req.params.id);
  const userId = req.userId;

  const existing = await prisma.calendarEvent.findFirst({ where: { id, tenantId } });
  if (!existing) throw new NotFoundError("Event not found");
  if (!canMutate(req.tenantRole, userId, existing)) throw new ForbiddenError("You can only modify events you created");

  const { title, description, startAt, endAt, type, jobId } = req.body ?? {};
  checkOptionalFields(description, jobId);

  if (title !== undefined && (typeof title !== "string" || !title.trim())) throw new ValidationError("title is required");
  const times = eventTimes(startAt === undefined ? existing.startAt.toISOString() : startAt,
    endAt === undefined ? existing.endAt?.toISOString() : endAt);
  if (type !== undefined && !VALID_EVENT_TYPES.includes(type)) {
    throw new ValidationError(`type must be one of: ${VALID_EVENT_TYPES.join(", ")}`);
  }
  if (jobId) {
    const job = await prisma.job.findFirst({ where: { id: jobId, tenantId } });
    if (!job) throw new NotFoundError("Linked job not found");
  }

  const event = await prisma.calendarEvent.update({
    where: { id },
    data: {
      title: title !== undefined ? title.trim() : existing.title,
      description: description !== undefined ? (description || null) : existing.description,
      ...times,
      type: type ?? existing.type,
      jobId: jobId !== undefined ? (jobId || null) : existing.jobId,
    },
  });

  res.json(toEventResponse(event));
}));

// DELETE /api/tenants/:tenantId/events/:id
router.delete("/tenants/:tenantId/events/:id", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const id = getParam(req.params.id);
  const userId = req.userId;

  const existing = await prisma.calendarEvent.findFirst({ where: { id, tenantId } });
  if (!existing) throw new NotFoundError("Event not found");
  if (!canMutate(req.tenantRole, userId, existing)) throw new ForbiddenError("You can only delete events you created");

  await prisma.calendarEvent.delete({ where: { id } });
  res.status(204).send();
}));

export default router;
