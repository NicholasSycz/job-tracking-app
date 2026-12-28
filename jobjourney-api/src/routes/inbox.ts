import { json, Router, type RequestHandler } from "express";
import { prisma } from "../db";
import { requireAuth } from "../middleware/auth";
import { asyncHandler } from "../middleware/errorHandler";
import { AuthenticatedRequest, getParam } from "../types/auth";
import { AppError, ConflictError, ForbiddenError, ValidationError } from "../utils/errors";
import { available, providers, providerName, startConnection, finishConnection } from "../services/inbox/providers";
import { activeJobs, getMailbox, sync } from "../services/inbox/sync";
import { detect } from "../services/inbox/detect";
import { review } from "../services/inbox/review";

const base = "/tenants/:tenantId/inbox";
const router = Router();

// Don't forward raw JSON parser errors, pasted text or OAuth codes to the shared logger.
const parse = json({ limit: "64kb" });
export const inboxBody: RequestHandler = (req, res, next) => {
  res.set("Cache-Control", "no-store");
  parse(req, res, err => next(err ? new ValidationError("Invalid or oversized inbox request.") : undefined));
};
router.use(base, requireAuth);

async function member(req: AuthenticatedRequest) {
  const row = await prisma.tenantUser.findUnique({
    where: { tenantId_userId: { tenantId: getParam(req.params.tenantId), userId: req.userId } },
    select: { id: true, tenantId: true, userId: true, user: { select: { isActive: true } } },
  });
  if (!row?.user.isActive) throw new ForbiddenError("Access denied to this workspace.");
  return row;
}

router.get(base, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const { id: membershipId } = await member(req);
  const history = req.query.tab === "history";
  const offset = Number(req.query.offset ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) throw new ValidationError("Invalid page.");
  const [accounts, rows, pending] = await Promise.all([
    prisma.inboxAccount.findMany({ where: { membershipId, credential: { not: null } },
      select: { id: true, provider: true, lastSyncAt: true, lastError: true, runId: true, nextSyncAt: true, windowEnd: true } }),
    prisma.inboxSuggestion.findMany({ where: { membershipId, decision: history ? { not: "pending" } : "pending" },
      omit: { membershipId: true, undo: true, fingerprint: true },
      orderBy: [history ? { updatedAt: "desc" } : { receivedAt: "desc" }, { id: "desc" }], skip: offset, take: 21 }),
    prisma.inboxSuggestion.count({ where: { membershipId, decision: "pending" } }),
  ]);
  res.json({
    items: rows.slice(0, 20), more: rows.length > 20, pending,
    accounts: providers.map(provider => {
      const account = accounts.find(a => a.provider === provider);
      return { provider, ready: available(provider), id: account?.id ?? null, lastSyncAt: account?.lastSyncAt,
        lastError: account?.lastError, more: !!account?.windowEnd,
        syncing: !!(account?.runId && account.nextSyncAt && account.nextSyncAt > new Date()) };
    }),
  });
}));

router.post(base + "/paste", asyncHandler(async (req: AuthenticatedRequest, res) => {
  const m = await member(req);
  const { subject, text } = req.body ?? {};
  if (typeof subject !== "string" || !subject.trim() || subject.length > 240 || typeof text !== "string" || text.length > 10000) {
    throw new ValidationError("Enter a subject and up to 10,000 characters of email text.");
  }
  const mail = { subject, preview: text, from: "", receivedAt: new Date(),
    id: [subject.trim(), text.trim()].join("\n") };
  const item = detect(mail, await activeJobs(m), true)!;
  const saved = await prisma.inboxSuggestion.createMany({ data: { ...item, membershipId: m.id, provider: "paste" }, skipDuplicates: true });
  if (!saved.count) throw new ConflictError("Already added. Check your review queue or history.");
  res.status(201).json({ added: 1 });
}));

router.post(base + "/:provider/connect", asyncHandler(async (req: AuthenticatedRequest, res) => {
  const m = await member(req);
  res.json(await startConnection(m.id, providerName(req.params.provider)));
}));

router.post(base + "/:provider/finish", asyncHandler(async (req: AuthenticatedRequest, res) => {
  const m = await member(req);
  await finishConnection(m.id, providerName(req.params.provider), req.body?.state, req.body?.code);
  res.json({ connected: true });
}));

router.post(base + "/:provider/sync", asyncHandler(async (req: AuthenticatedRequest, res) => {
  const m = await member(req);
  const account = await getMailbox(m.id, providerName(req.params.provider));
  if (!account || req.body?.accountId !== account.id) throw new ConflictError("Refresh to check this mailbox connection.");
  res.json(await sync(account));
}));

router.delete(base + "/:provider", asyncHandler(async (req: AuthenticatedRequest, res) => {
  const { id: membershipId } = await member(req);
  const provider = req.params.provider === "paste" ? "paste" : providerName(req.params.provider);
  await prisma.$transaction(async tx => {
    if (provider !== "paste") {
      const accountId = req.body?.accountId;
      if (typeof accountId !== "string" || !(await tx.inboxAccount.deleteMany({
        where: { id: accountId, membershipId, provider },
      })).count) throw new ConflictError("Mailbox connection changed. Refresh your inbox.");
    }
    await tx.inboxSuggestion.deleteMany({ where: { membershipId, provider } });
  });
  res.status(204).end();
}));

router.post(base + "/items/:id", asyncHandler(async (req: AuthenticatedRequest, res) => {
  await review(await member(req), getParam(req.params.id), req.body ?? {});
  res.status(204).end();
}));

// Prisma errors can contain subject lines or token parameters. Keep them private.
router.use(base, ((err, _req, _res, next) => {
  next(err instanceof AppError ? err : new AppError("Inbox request failed. Please retry.", 500, "INBOX_FAILURE"));
}) as import("express").ErrorRequestHandler);

export default router;
