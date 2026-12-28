import { createHash, randomBytes } from "node:crypto";
import type { InboxAccount } from "@prisma/client";
import { FRONTEND_URL } from "../../config";
import { prisma } from "../../db";
import { AppError, ConflictError, ValidationError } from "../../utils/errors";
import { keyReady, seal, unseal } from "../assistant/credentials";

export const providers = ["gmail", "outlook"] as const;
export type Provider = typeof providers[number];
export function providerName(value: unknown): Provider {
  if (value === "gmail" || value === "outlook") return value;
  throw new ValidationError("Choose Gmail or Outlook.");
}

const microsoft = "https://login.microsoftonline.com/common/oauth2/v2.0/";
const google = "https://gmail.googleapis.com/gmail/v1/users/me/messages";
const graph = "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages";
export const hash = (value: string) => createHash("sha256").update(value).digest("base64url");

function config(provider: Provider) {
  const gmail = provider === "gmail";
  const prefix = gmail ? "INBOX_GOOGLE_" : "INBOX_MICROSOFT_";
  const id = process.env[prefix + "CLIENT_ID"];
  const secret = process.env[prefix + "CLIENT_SECRET"];
  if (!id || !secret || !keyReady()) return null;
  const url = new URL(FRONTEND_URL);
  if (url.protocol !== "https:" && !(url.hostname === "localhost" && url.protocol === "http:")) return null;
  return {
    id, secret, redirect: url.origin + "/",
    scope: gmail ? "https://www.googleapis.com/auth/gmail.readonly" : "offline_access https://graph.microsoft.com/Mail.Read",
    authorize: gmail ? "https://accounts.google.com/o/oauth2/v2/auth" : microsoft + "authorize",
    token: gmail ? "https://oauth2.googleapis.com/token" : microsoft + "token",
  };
}

export const available = (provider: Provider) => !!config(provider);
function required(provider: Provider) {
  const settings = config(provider);
  if (!settings) throw new AppError("Mailbox access needs server configuration.", 503, "MAIL_SETUP");
  return settings;
}

export async function startConnection(membershipId: string, provider: Provider) {
  const settings = required(provider);
  const state = "jj_inbox_" + randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const ticket = { stateHash: hash(state), verifier, expiresAt: new Date(Date.now() + 600000) };
  const row = await prisma.inboxAccount.upsert({
    where: { membershipId_provider: { membershipId, provider } },
    create: { membershipId, provider, ...ticket }, update: ticket,
  });
  if (row.credential) throw new ConflictError("Disconnect this mailbox before linking another.");
  const params = new URLSearchParams({
    client_id: settings.id, redirect_uri: settings.redirect, response_type: "code", scope: settings.scope,
    state, code_challenge: hash(verifier), code_challenge_method: "S256",
    ...(provider === "gmail" ? { access_type: "offline", prompt: "consent" } : { prompt: "select_account" }),
  });
  return { url: settings.authorize + "?" + params, state, redirect: settings.redirect };
}

const reconnect = () => new AppError("Mailbox access expired. Disconnect and reconnect to resume syncing.", 400, "MAIL_EXPIRED");
const unavailable = () => new AppError("Mailbox unavailable. Check consent and try syncing again.", 502, "MAIL_UNAVAILABLE");

async function token(provider: Provider, fields: Record<string, string>) {
  const c = required(provider);
  try {
    const response = await fetch(c.token, {
      method: "POST", signal: AbortSignal.timeout(15000), redirect: "error",
      body: new URLSearchParams({ client_id: c.id, client_secret: c.secret, ...fields }),
    });
    const data = await response.json() as { access_token?: string; refresh_token?: string; error?: string };
    if (data.error === "invalid_grant") throw reconnect();
    if (!response.ok || !data.access_token) throw unavailable();
    return { access: data.access_token, refresh: data.refresh_token };
  } catch (err) {
    throw err instanceof AppError ? err : unavailable();
  }
}

// Bind saved tokens to the mailbox row and a separate namespace from AI credentials.
const encrypted = (value: string, row: InboxAccount) => seal(value, row.id, "inbox:" + row.provider);

export async function finishConnection(membershipId: string, provider: Provider, state: unknown, code: unknown) {
  if (typeof state !== "string" || typeof code !== "string" || !code || code.length > 8192) {
    throw new ValidationError("Invalid mailbox authorization.");
  }
  const where = { membershipId, provider, stateHash: hash(state), expiresAt: { gt: new Date() }, credential: null };
  const row = await prisma.inboxAccount.findFirst({ where });
  if (!row?.verifier || !(await prisma.inboxAccount.updateMany({
    where: { ...where, id: row.id, verifier: row.verifier }, data: { verifier: null },
  })).count) throw new ConflictError("This request expired or was used already. Connect again.");
  const result = await token(provider, { grant_type: "authorization_code", code, code_verifier: row.verifier,
    redirect_uri: required(provider).redirect });
  if (!result.refresh) throw new ValidationError("Offline access was not granted. Retry and allow background access.");
  const saved = await prisma.inboxAccount.updateMany({ where: { ...where, id: row.id }, data: {
    credential: encrypted(result.refresh, row), stateHash: null, expiresAt: null, nextSyncAt: new Date(), lastError: null,
  } });
  if (!saved.count) throw new ConflictError("The connection changed. Please check your inbox.");
}

export async function refreshAccess(account: InboxAccount, runId: string) {
  const provider = providerName(account.provider);
  required(provider);
  let refresh: string;
  try {
    refresh = unseal({ ...account, membershipId: account.id, provider: "inbox:" + provider });
  } catch { throw reconnect(); }
  const result = await token(provider, { grant_type: "refresh_token", refresh_token: refresh });
  // Save rotated credentials even if reading the next page fails.
  if (result.refresh) {
    const saved = await prisma.inboxAccount.updateMany({
      where: { id: account.id, runId }, data: { credential: encrypted(result.refresh, account) },
    });
    if (!saved.count) throw new ConflictError("The mailbox was disconnected.");
  }
  return result.access;
}

export interface MailPreview { id: string; subject: string; from: string; preview: string; receivedAt: Date }
async function read<T>(url: string, access: string): Promise<T> {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(12000),
    headers: { Authorization: "Bearer " + access,
      ...(url.startsWith("https://graph.microsoft.com/") ? { Prefer: 'IdType="ImmutableId"' } : {}) } });
  if (response.status === 404) throw new AppError("Message unavailable.", 404, "MAIL_MISSING");
  if (response.status === 401 || response.status === 403) throw reconnect();
  if (!response.ok) throw unavailable();
  return await response.json() as T;
}

interface GmailMessage {
  id: string; internalDate: string; snippet?: string;
  payload?: { headers?: { name: string; value: string }[] };
}
interface OutlookMessage {
  id: string; receivedDateTime: string; subject?: string; bodyPreview?: string;
  from?: { emailAddress?: { name?: string; address?: string } };
}

export async function readPage(provider: Provider, access: string, since: Date, until: Date, cursor: string | null) {
  const messages: MailPreview[] = [];
  if (provider === "outlook") {
    const params = new URLSearchParams({
      "$select": "id,receivedDateTime,subject,from,bodyPreview", "$top": "50",
      "$filter": "receivedDateTime ge " + since.toISOString() + " and receivedDateTime lt " + until.toISOString(),
      "$orderby": "receivedDateTime desc",
    });
    const url = cursor || graph + "?" + params;
    if (new URL(url).origin !== "https://graph.microsoft.com") throw unavailable();
    const page = await read<{ value: OutlookMessage[]; "@odata.nextLink"?: string }>(url, access);
    for (const item of page.value) {
      const sender = item.from?.emailAddress;
      messages.push({ id: item.id, subject: item.subject || "", from: [sender?.name, sender?.address].join(" "),
        preview: item.bodyPreview || "", receivedAt: new Date(item.receivedDateTime) });
    }
    return { messages, next: page["@odata.nextLink"] || null };
  }

  const q = "in:inbox after:" + Math.floor(since.getTime() / 1000) + " before:" + Math.ceil(until.getTime() / 1000)
    + ' {application applied applying interview offer assessment challenge recruiter opportunity "moving forward" "move forward" "other candidates" HackerRank CodeSignal}';
  const params = new URLSearchParams({ q, maxResults: "20", ...(cursor && { pageToken: cursor }) });
  const page = await read<{ messages?: { id: string }[]; nextPageToken?: string }>(google + "?" + params, access);
  const ids = page.messages ?? [];
  // Only request selected fields. No attachment data or full message bodies.
  for (let i = 0; i < ids.length; i += 4) {
    await Promise.all(ids.slice(i, i + 4).map(async ({ id }) => {
      let item: GmailMessage;
      try {
        item = await read<GmailMessage>(google + "/" + encodeURIComponent(id)
          + "?fields=id,internalDate,snippet,payload(headers)", access);
      } catch (err) {
        // A message can be deleted between listing the inbox and reading the preview.
        if (err instanceof AppError && err.code === "MAIL_MISSING") return;
        throw err;
      }
      const header = (key: string) => item.payload?.headers?.find(h => h.name.toLowerCase() === key)?.value ?? "";
      messages.push({ id, subject: header("subject"), from: header("from"),
        preview: item.snippet || "", receivedAt: new Date(Number(item.internalDate)) });
    }));
  }
  return { messages, next: page.nextPageToken || null };
}
