import { ApplicationStatus } from "../types";
import { request, tenantUrl } from "./apiService";

export type MailProvider = "gmail" | "outlook";
export interface Account {
  provider: MailProvider;
  ready: boolean;
  id: string | null;
  syncing: boolean;
  more: boolean;
  lastSyncAt?: string;
  lastError?: string;
}
export interface Suggestion {
  id: string;
  provider: MailProvider | "paste";
  subject: string;
  company: string;
  role: string;
  receivedAt: string;
  status: ApplicationStatus;
  scheduledAt: string | null;
  jobId: string | null;
  decision: "pending" | "dismissed" | "accepted";
  updatedAt: string;
}
export type InboxPage = { items: Suggestion[]; pending: number; accounts: Account[]; more: boolean };
export type ReviewAction = "accept" | "dismiss" | "undo" | "restore";

const call = <T>(suffix: string, body?: object, method = body ? "POST" : "GET") =>
  request<T>(tenantUrl("/inbox" + suffix), { method, body, fallback: "Could not update Smart Inbox." });

const stateKey = "jj_mail_state";

// Capture the same-tab OAuth response before useAuth handles login redirects.
// A provider cancellation should leave the signed-in JobJourney session intact.
function captureReturn() {
  const params = new URLSearchParams(location.search);
  const state = params.get("state");
  if (!state?.startsWith("jj_inbox_")) return;
  history.replaceState({}, "", "/?view=inbox");
  const match = sessionStorage.getItem(stateKey);
  const provider: MailProvider | null = match === "gmail:" + state ? "gmail" : match === "outlook:" + state ? "outlook" : null;
  if (provider) sessionStorage.removeItem(stateKey);
  return { provider, state, code: params.get("code") };
}
let returned = captureReturn();
export function takeMailboxReturn() {
  const value = returned;
  returned = undefined;
  return value;
}

export const inbox = {
  page: (tab: string, offset: number) => call<InboxPage>("?tab=" + tab + "&offset=" + offset),
  paste: (subject: string, text: string) => call("/paste", { subject, text }),
  review: (item: Suggestion, action: ReviewAction, edits?: object) =>
    call("/items/" + item.id, { ...edits, action, version: item.updatedAt }),
  sync: (account: Account) => call<{ added: number; more: boolean }>("/" + account.provider + "/sync", { accountId: account.id }),
  remove: (account?: Account) => call("/" + (account?.provider ?? "paste"), { accountId: account?.id }, "DELETE"),
  async connect(provider: MailProvider) {
    const result = await call<{ state: string; url: string; redirect: string }>("/" + provider + "/connect", {});
    if (result.redirect !== location.origin + "/") {
      throw new Error("Open JobJourney at its configured frontend address before connecting.");
    }
    sessionStorage.setItem(stateKey, provider + ":" + result.state);
    location.assign(result.url);
  },
  finish: (provider: MailProvider, state: string, code: string) => call("/" + provider + "/finish", { state, code }),
};
