import { json, RequestHandler, Router } from "express";
import { createHash } from "node:crypto";
import type { Assistant } from "@prisma/client";
import { prisma } from "../db";
import { requireAuth } from "../middleware/auth";
import { asyncHandler } from "../middleware/errorHandler";
import { AuthenticatedRequest, getParam } from "../types/auth";
import { ConflictError, ForbiddenError, ValidationError } from "../utils/errors";
import { addDays, isValidTimeZone, localDateTime } from "../utils/timeZone";
import { connectionId, keyReady, seal } from "../services/assistant/credentials";
import { advise, modelFor, modelOptions, Turn } from "../services/assistant/provider";
import { runSearch, withMembership } from "../services/assistant/search";

const router = Router();
const base = "/tenants/:tenantId/assistant";

// Leave room for multi-byte résumé text and five turns. Body parser errors may
// contain the raw input, so replace them before they reach the shared logger.
const parse = json({ limit: "384kb" });
export const assistantBody: RequestHandler = (req, res, next) => {
  parse(req, res, err => next(err ? new ValidationError("Invalid or oversized assistant request.") : undefined));
};

async function member(req: AuthenticatedRequest) {
  const record = await prisma.tenantUser.findUnique({
    where: { tenantId_userId: { tenantId: getParam(req.params.tenantId), userId: req.userId } },
    select: { id: true, user: { select: { isActive: true } }, assistant: { include: withMembership } },
  });
  if (!record?.user.isActive) throw new ForbiddenError("Access denied to this workspace.");
  return record;
}

function searchPlan(row: Assistant) {
  return { role: row.role, location: row.location, preferences: row.preferences, maxResults: row.maxResults,
    enabled: row.enabled, timeZone: row.timeZone, days: row.days, minute: row.minute };
}

// Background runs change updatedAt. Only invalidate a form when the saved plan changed.
function planVersion(row: Assistant) {
  return createHash("sha256").update(JSON.stringify(searchPlan(row))).digest("base64url");
}

function status(row: Assistant | null) {
  const provider = row?.provider ?? "openai";
  // Older searches discarded the provider error. Don't attribute that failure
  // to the current model when someone reopens the assistant after an upgrade.
  const lastError = row?.lastError === "The AI provider rejected the request. Check model and tool availability."
    ? "The provider rejected the previous search. No further details were saved."
    : row?.lastError ?? null;
  return {
    ready: keyReady(), connected: !!row?.credential, connectionId: connectionId(row?.credential, row?.tavilyCredential),
    tavilyConnected: !!row?.tavilyCredential,
    provider, model: modelFor(provider, row?.model),
    modelOptions: { openai: modelOptions("openai"), anthropic: modelOptions("anthropic"), groq: modelOptions("groq") },
    settings: row && searchPlan(row), planVersion: row && planVersion(row),
    running: !!row?.leaseUntil && row.leaseUntil > new Date(),
    lastRunAt: row?.lastRunAt ?? null, lastError,
    lastResults: row?.lastError ? null : row?.lastResults ?? null,
  };
}

async function activeConnection(req: AuthenticatedRequest, checkPlan = false) {
  const { assistant } = await member(req);
  if (!assistant?.credential) throw new ValidationError("Connect a provider first.");
  if (req.body?.connectionId !== connectionId(assistant.credential, assistant.tavilyCredential)) {
    throw new ConflictError("Your AI connection changed. Refresh before continuing.");
  }
  if (req.body.expectedModel !== undefined && req.body.expectedModel !== modelFor(assistant.provider, assistant.model)) {
    throw new ConflictError("Your model changed in another tab. Refresh before continuing.");
  }
  if (checkPlan && req.body?.planVersion !== planVersion(assistant)) {
    throw new ConflictError("Your search settings changed in another tab. Refresh and try again.");
  }
  return assistant;
}

function selectedModel(provider: string, value: unknown) {
  const options = modelOptions(provider);
  if (typeof value !== "string" || !options.includes(value)) {
    throw new ValidationError("Select a model from the list for your provider.");
  }
  return value === options[0] ? null : value;
}

function checkedKey(value: unknown, service: string) {
  const key = typeof value === "string" ? value.trim() : "";
  if (!/^\S{12,512}$/.test(key)) throw new ValidationError("Enter a valid API key.");
  if (service === "groq" && !key.startsWith("gsk_")) throw new ValidationError("Enter a Groq key starting with gsk_.");
  if (service === "tavily" && !key.startsWith("tvly-")) throw new ValidationError("Enter a Tavily key starting with tvly-.");
  if ((service !== "groq" && key.startsWith("gsk_")) || (service !== "tavily" && key.startsWith("tvly-")) ||
      (service === "openai" && key.startsWith("sk-ant-")) || (service === "anthropic" && key.startsWith("sk-proj-"))) {
    throw new ValidationError("That key appears to belong to a different provider. Check the selected provider.");
  }
  return key;
}

function field(value: unknown, name: string, max: number, required = false) {
  if (typeof value !== "string" || value.length > max || (required && !value.trim())) {
    throw new ValidationError("Check " + name + " (up to " + max + " characters).");
  }
  return value.trim();
}

router.get(base, requireAuth, asyncHandler(async (req: AuthenticatedRequest, res) => {
  res.set("Cache-Control", "no-store").json(status((await member(req)).assistant));
}));

router.put(base + "/connection", requireAuth, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const { id, assistant } = await member(req);
  const { provider, apiKey, tavilyApiKey } = req.body ?? {};
  if ((req.body?.connectionId ?? null) !== connectionId(assistant?.credential, assistant?.tavilyCredential)) {
    throw new ConflictError("Your AI connection changed. Refresh before replacing the key.");
  }
  if (provider !== "openai" && provider !== "anthropic" && provider !== "groq") {
    throw new ValidationError("Choose OpenAI, Anthropic or Groq.");
  }
  if (provider !== "groq" && tavilyApiKey !== undefined) throw new ValidationError("Tavily search is only available with Groq.");
  // Keep the other key when a member updates just one half of an existing Groq connection.
  const currentGroq = provider === "groq" && assistant?.provider === "groq" ? assistant : null;
  const tavilyCredential = tavilyApiKey === undefined ? currentGroq?.tavilyCredential ?? null
    : seal(checkedKey(tavilyApiKey, "tavily"), id, "tavily");
  const credential = currentGroq?.credential && apiKey === undefined && tavilyApiKey !== undefined
    ? currentGroq.credential : seal(checkedKey(apiKey, provider), id, provider);
  const model = req.body.model === undefined
    ? (assistant && assistant.provider === provider ? assistant.model : null)
    : selectedModel(provider, req.body.model);
  const [row] = assistant
    ? await prisma.assistant.updateManyAndReturn({
        where: { membershipId: id, credential: assistant.credential, tavilyCredential: assistant.tavilyCredential, model: assistant.model },
        data: { provider, model, credential, tavilyCredential, enabled: false, runId: null, leaseUntil: null },
      })
    : await prisma.assistant.createManyAndReturn({ data: [{ membershipId: id, provider, model, credential, tavilyCredential }], skipDuplicates: true });
  if (!row) throw new ConflictError("Your AI connection changed. Refresh before continuing.");
  res.json(status(row));
}));

router.put(base + "/model", requireAuth, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const assistant = await activeConnection(req, true);
  if (typeof req.body.expectedModel !== "string") throw new ValidationError("Provide the current model.");
  const model = selectedModel(assistant.provider, req.body.model);
  if (assistant.leaseUntil && assistant.leaseUntil > new Date()) {
    throw new ConflictError("Wait for the current search to finish before changing models.");
  }
  const [row] = await prisma.assistant.updateManyAndReturn({
    where: { membershipId: assistant.membershipId, updatedAt: assistant.updatedAt },
    data: { model },
  });
  if (!row) throw new ConflictError("Your assistant changed. Refresh and try again.");
  res.json(status(row));
}));

router.delete(base + "/connection", requireAuth, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const { membershipId, credential, tavilyCredential } = await activeConnection(req);
  const { count } = await prisma.assistant.deleteMany({ where: { membershipId, credential, tavilyCredential } });
  if (!count) throw new ConflictError("Your AI connection changed. Refresh before disconnecting.");
  res.json(status(null));
}));

router.put(base + "/settings", requireAuth, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const assistant = await activeConnection(req, true);
  const body = req.body ?? {};
  const role = field(body.role, "job title", 160, true);
  const location = field(body.location, "location", 160);
  const preferences = field(body.preferences, "preferences", 1200);
  const { days, minute, enabled, maxResults, timeZone } = body;
  if (enabled && assistant.provider === "groq" && !assistant.tavilyCredential) {
    throw new ValidationError("Add a Tavily API key to enable automatic job searches with Groq.");
  }
  if (!Array.isArray(days) || days.length > 7 || (enabled && !days.length) ||
      days.some(day => !Number.isInteger(day) || day < 0 || day > 6) ||
      !Number.isInteger(minute) || minute < 0 || minute >= 1440 || typeof enabled !== "boolean" ||
      !Number.isInteger(maxResults) || maxResults < 1 || maxResults > 10 || !isValidTimeZone(timeZone)) {
    throw new ValidationError("Check search days, time, time zone and job limit.");
  }
  let scheduleStartsOn = assistant.scheduleStartsOn;
  const local = localDateTime(new Date(), timeZone);
  const today = new Date(local.date).getUTCDay();
  if (enabled && (!assistant.enabled || assistant.minute !== minute || assistant.timeZone !== timeZone ||
      (!assistant.days.includes(today) && days.includes(today)))) {
    scheduleStartsOn = local.minutes >= minute ? addDays(local.date, 1) : local.date;
  }
  if (assistant.leaseUntil && assistant.leaseUntil > new Date() && !(assistant.enabled && !enabled)) {
    throw new ConflictError("A search is already running. Wait for it to finish.");
  }
  const [row] = await prisma.assistant.updateManyAndReturn({
    where: { membershipId: assistant.membershipId, updatedAt: assistant.updatedAt },
    data: { role, location, preferences, enabled, maxResults, timeZone, minute, days: [...new Set<number>(days)],
      scheduleStartsOn, runId: null, leaseUntil: null },
  });
  if (!row) throw new ConflictError("Your assistant changed. Refresh and try again.");
  res.json(status(row));
}));

router.post(base + "/search", requireAuth, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const result = await runSearch(await activeConnection(req, true));
  res.json(result);
}));

router.post(base + "/chat", requireAuth, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const assistant = await activeConnection(req);
  const { messages, resume = "", jobId } = req.body ?? {};
  if (!Array.isArray(messages) || !messages.length || messages.length > 11 || messages.length % 2 !== 1) {
    throw new ValidationError("Provide a question and up to five prior turns.");
  }
  const turns: Turn[] = messages.map((item, i) => {
    if (item?.role !== (i % 2 === 0 ? "user" : "assistant")) throw new ValidationError("Invalid conversation.");
    return { role: item.role, content: field(item.content, "message", item.role === "user" ? 4000 : 12000, true) };
  });
  const cv = field(resume, "résumé", 16000);
  const last = turns[turns.length - 1];
  if (cv) last.content += "\n\nRésumé for review:\n" + cv;
  if (jobId) {
    const job = await prisma.job.findFirst({
      where: { id: field(jobId, "job", 100, true), tenantId: assistant.membership.tenantId, archiveId: null },
      select: { company: true, role: true, location: true, description: true },
    });
    if (!job) throw new ValidationError("Choose a current job in this workspace.");
    last.content += "\n\nTarget role:\n" + JSON.stringify({ ...job, description: job.description?.slice(0, 6000) });
  }
  const answer = await advise(assistant, turns);
  res.set("Cache-Control", "no-store").json({ answer });
}));

export default router;
