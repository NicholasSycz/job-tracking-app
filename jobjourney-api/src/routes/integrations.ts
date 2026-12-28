import { randomUUID } from "node:crypto";
import { json, Router, type Request, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { prisma } from "../db";
import { requireAuth } from "../middleware/auth";
import { asyncHandler } from "../middleware/errorHandler";
import { participants } from "../services/chat";
import { Actor, audit, authenticate, changeKey, dashboardMember, keyFields } from "../services/integrations/access";
import { decide, propose } from "../services/integrations/batches";
import { inputs, outputs, bulkEnvelope, Tool } from "../services/integrations/contract";
import { findMatch, history, signature } from "../services/integrations/matching";
import { getApplication, listApplications } from "../services/integrations/read";
import { getParam } from "../types/auth";
import { AppError, ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from "../utils/errors";

const router = Router();
const base = "/tenants/:tenantId/integrations";
const parse = json({ limit: "384kb" });
const body: RequestHandler = (req, res, next) => {
  res.set("Cache-Control", "no-store");
  req.requestId ??= randomUUID();
  if (Object.keys(req.query).length) return next(new ValidationError("Use the JSON body."));
  parse(req, res, err => next(err ? new ValidationError("Invalid or oversized request.") : undefined));
};
function validate<T>(schema: z.ZodType<T>, data: unknown): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new ValidationError("Check required fields, types and allowed values.");
  return parsed.data;
}

async function run(name: Tool, actor: Actor, raw: unknown) {
  const m = actor.member;
  switch (name) {
    case "list_applications":
    case "search_applications":
      return listApplications(m, validate(inputs[name], raw));
    case "get_application":
      return getApplication(m, validate(inputs[name], raw).id);
    case "check_duplicate": {
      const fields = validate(inputs[name], raw);
      const key = signature(fields);
      if (!key.urls.length && !key.external && !(key.company && key.role))
        throw new ValidationError("Provide a posting URL, source and ID, or company and role.");
      return { match: findMatch(await history(prisma, m), fields) };
    }
    case "add_application": {
      const { job, requestId } = validate(inputs[name], raw);
      return propose(actor, name, [job], requestId);
    }
    case "add_applications": {
      const { jobs, requestId } = validate(bulkEnvelope, raw);
      return propose(actor, name, jobs, requestId);
    }
  }
}

const limits = { windowMs: 60000, standardHeaders: true, legacyHeaders: false,
  message: { error: "Too many integration requests. Try again in a minute." } };
const byAddress = rateLimit({ ...limits, limit: 120 });
const dashboardLimit = rateLimit({ ...limits, limit: 120 });
const byCredential = rateLimit({ ...limits, limit: 30, keyGenerator: (_req, res) => res.locals.actor.keyId,
  handler: async (_req, res) => {
    await audit(prisma, res.locals.actor, "limit", "rate_limited");
    res.status(429).json(limits.message);
  } });

// Integration credentials are accepted only here. No client-specified user or workspace.
router.post("/integrations/tools/:tool", byAddress, body, asyncHandler(async (req, res, next) => {
  const key = await authenticate(req.get("Authorization"));
  const actor: Actor = { member: key.membership, keyId: key.id, requestId: req.requestId! };
  res.locals.actor = actor;
  res.locals.canPropose = key.canPropose;
  next();
}), byCredential, asyncHandler(async (req, res) => {
  const actor: Actor = res.locals.actor;
  const name = getParam(req.params.tool) as Tool;
  if (!Object.prototype.hasOwnProperty.call(inputs, name)) throw new NotFoundError();
  const adding = name === "add_application" || name === "add_applications";
  try {
    if (adding && !res.locals.canPropose) throw new ForbiddenError("Proposal permission required.");
    const now = new Date();
    const used = await prisma.integrationKey.updateMany({
      where: { id: actor.keyId!, membershipId: actor.member.id, revokedAt: null, expiresAt: { gt: now },
        membership: { user: { isActive: true } }, ...(adding && { canPropose: true }) },
      data: { lastUsedAt: now },
    });
    if (!used.count) throw new UnauthorizedError("Invalid or expired integration credential.");
    const result = await run(name, actor, req.body);
    const safe = outputs[name].safeParse(result);
    if (!safe.success) throw new AppError("Invalid integration response.");
    if (!adding) {
      const match = "match" in result ? result.match : null;
      await audit(prisma, actor, name, match?.exact ? "duplicate" : match ? "possible" : "ok",
        "application" in result ? result.application.id : match?.id);
    }
    res.json(safe.data);
  } catch (err) {
    await audit(prisma, actor, name, err instanceof AppError ? err.code : "failed");
    throw err;
  }
}));

// All management and approval operations require a normal dashboard session.
router.use(base, dashboardLimit, requireAuth, body);
async function dashboard(req: Request): Promise<Actor> {
  return { member: await dashboardMember(getParam(req.params.tenantId), req.userId!), keyId: null, requestId: req.requestId! };
}
router.get(base, asyncHandler(async (req, res) => {
  const { member: { id: membershipId } } = await dashboard(req);
  const [credentials, events, batches] = await Promise.all([
    prisma.integrationKey.findMany({ where: { membershipId }, select: keyFields, orderBy: { createdAt: "desc" } }),
    prisma.integrationEvent.findMany({ where: { membershipId }, omit: { membershipId: true },
      orderBy: { createdAt: "desc" }, take: 30 }),
    prisma.opportunityBatch.findMany({ where: { membershipId, decidedAt: null, expiresAt: { gt: new Date() },
      OR: [{ keyId: null }, { key: { revokedAt: null, expiresAt: { gt: new Date() } } }] },
      select: { id: true, createdAt: true, expiresAt: true, keyId: true }, orderBy: { createdAt: "desc" } }),
  ]);
  res.json({ credentials, events, batches });
}));

const options = z.strictObject({ name: z.string().trim().min(1).max(80).regex(/^[^\0]*$/),
  canPropose: z.boolean(), days: z.int().min(1).max(365) });
router.post(base + "/keys", asyncHandler(async (req, res) => {
  res.status(201).json(await changeKey(await dashboard(req), validate(options, req.body)));
}));
router.post(base + "/keys/:id/rotate", asyncHandler(async (req, res) => {
  res.json(await changeKey(await dashboard(req), validate(options, req.body), validate(z.uuid(), req.params.id)));
}));
router.delete(base + "/keys/:id", asyncHandler(async (req, res) => {
  res.json(await changeKey(await dashboard(req), null, validate(z.uuid(), req.params.id)));
}));

router.post(base + "/import", asyncHandler(async (req, res) => {
  const actor = await dashboard(req);
  const { jobs } = validate(bulkEnvelope, req.body);
  res.json(await propose(actor, "json_import", jobs, randomUUID()));
}));
router.get(base + "/batches/:id", asyncHandler(async (req, res) => {
  const { member } = await dashboard(req);
  const row = await prisma.opportunityBatch.findFirst({ where: { id: validate(z.uuid(), req.params.id), membershipId: member.id },
    select: { id: true, items: true, expiresAt: true, decidedAt: true, keyId: true,
      key: { select: { name: true, revokedAt: true, expiresAt: true } } } });
  if (!row || (!row.decidedAt && (row.expiresAt <= new Date() || row.key?.revokedAt ||
    (row.key && row.key.expiresAt <= new Date())))) throw new NotFoundError("Review expired or unavailable.");
  res.json(row);
}));
router.post(base + "/batches/:id", asyncHandler(async (req, res) => {
  const actor = await dashboard(req);
  const { selected } = validate(z.strictObject({ selected: z.array(z.int().min(0).max(9)).max(10) }), req.body);
  const { result, created } = await decide(actor, validate(z.uuid(), req.params.id), selected);
  if (created)
    participants(req.app, actor.member.tenantId, [actor.member])?.emit("assistant:finished");
  res.json(result);
}));
router.get(base + "/research/:id", asyncHandler(async (req, res) => {
  const { member } = await dashboard(req);
  const job = await prisma.job.findFirst({
    where: { tenantId: member.tenantId, createdByUserId: member.userId, id: validate(z.uuid(), req.params.id) },
    select: { research: { select: { membershipId: true, details: true } } },
  });
  if (!job) throw new NotFoundError();
  res.json(job.research?.membershipId === member.id ? job.research.details : {});
}));

// Do not send unexpected DB/validation exception text or request data to the logger.
router.use((err: unknown, _req: Request, _res: import("express").Response, next: import("express").NextFunction) => {
  next(err instanceof AppError ? err : new AppError("Integration operation failed."));
});
export default router;
