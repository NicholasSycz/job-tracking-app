import request from "supertest";
import { randomBytes } from "node:crypto";
import app from "../app";
import { prisma } from "../db";
import { detect } from "../services/inbox/detect";
import { runInboxCycle } from "../services/inbox/sync";
import { unseal } from "../services/assistant/credentials";

const receivedAt = new Date("2026-01-02T08:00:00Z");
const mail = { id: "one", preview: "", from: "", receivedAt };
it.each([
  ["Thank you for applying to Acme for Software Engineer", "APPLIED"],
  ["Invitation to interview for Software Engineer at Acme", "INTERVIEWING"],
  ["Acme technical assessment", "CODING_CHALLENGE"],
  ["We are not moving forward with your application", "REJECTED"],
  ["Offer letter for Software Engineer at Acme", "OFFER"],
  ["New opportunity for Software Engineer at Acme", "INTERESTED"],
  ["Your payment receipt", undefined],
  ["Your payment was unsuccessful", undefined],
  ["We will not be charging you for this subscription", undefined],
  ["Interview: Software Engineer at Acme", "INTERVIEWING"],
  ["Job alert for technical interview tips", undefined],
])("classifies %s", (subject, status) => {
  expect(detect({ ...mail, subject }, [])?.status).toBe(status);
});

it("avoids guessing between two roles or inventing time zones", () => {
  const jobs = [{ id: "a", company: "Acme", role: "Designer" }, { id: "b", company: "Acme", role: "Engineer" }];
  const ambiguous = detect({ ...mail, subject: "Acme interview invitation on March 12, 2027 at 9:00 AM" }, jobs);
  expect(ambiguous).toMatchObject({ jobId: null, scheduledAt: null });
  expect(detect({ ...mail, subject: "Interview for Engineer at Acme" }, jobs.slice(0, 1))?.jobId).toBeNull();
  expect(detect({ ...mail, subject: "Interview for Engineer at Acme on March 12, 2027 at 9:00 AM JST" }, jobs))
    .toMatchObject({ jobId: "b", scheduledAt: new Date("2027-03-12T00:00:00Z") });
});

describe("Smart Inbox", () => {
  const original = process.env;
  const signup = async (name: string) => (await request(app).post("/auth/signup")
    .send({ name, email: name + "@example.com", password: "password123" }).expect(200)).body;
  let auth: { Authorization: string };
  let base: string;
  let tenantId: string;
  let jobs: string;
  let provider: jest.SpiedFunction<typeof fetch>;
  const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const post = (url: string, body = {}) => request(app).post(base + url).set(auth).send(body);
  const inbox = (tab = "") => request(app).get(base + tab).set(auth).expect(200);
  const first = async (history = false) => (await inbox(history ? "?tab=history" : "")).body.items[0];
  const act = (item: { id: string; updatedAt: string }, action: string, fields = {}) =>
    post("/items/" + item.id, { version: item.updatedAt, action, ...fields });
  const apply = { jobId: null, status: "APPLIED", company: "Acme", role: "Developer", dateApplied: "2026-01-02" };
  beforeEach(async () => {
    process.env = { ...original, ASSISTANT_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      INBOX_GOOGLE_CLIENT_ID: "google", INBOX_GOOGLE_CLIENT_SECRET: "google-secret",
      INBOX_MICROSOFT_CLIENT_ID: "ms", INBOX_MICROSOFT_CLIENT_SECRET: "ms-secret" };
    provider = jest.spyOn(global, "fetch").mockRejectedValue(new Error("Unexpected external call"));
    const user = await signup("owner");
    tenantId = user.tenantId;
    auth = { Authorization: "Bearer " + user.token };
    base = "/api/tenants/" + tenantId + "/inbox";
    jobs = "/api/tenants/" + tenantId + "/applications";
  });
  afterEach(() => { provider.mockRestore(); process.env = original; });

  it("keeps pasted text private and requires explicit, versioned review", async () => {
    const input = { subject: "Application received for Developer at Acme", text: "private text" };
    await post("/paste", input).expect(201);
    await post("/paste", input).expect(409);
    const item = await first();
    expect(item).toMatchObject({ company: "Acme", role: "Developer", decision: "pending" });
    expect(JSON.stringify(await prisma.inboxSuggestion.findMany())).not.toContain(input.text);
    expect(await prisma.job.count()).toBe(0);
    await act(item, "dismiss").expect(204);
    await act(item, "accept", apply).expect(409);
    await act(await first(true), "restore").expect(204);
    const fresh = await first();
    const results = await Promise.all([act(fresh, "accept", apply), act(fresh, "accept", apply)]);
    expect(results.map(r => r.status).sort()).toEqual([204, 409]);
    expect(await prisma.job.count()).toBe(1);
    const accepted = await first(true);
    expect(accepted.undo).toBeUndefined();
    await act(accepted, "undo").expect(204);
    expect(await prisma.job.count()).toBe(0);
    expect(await prisma.jobActivity.count()).toBe(0);
    expect(provider).not.toHaveBeenCalled();
  });

  it("adds a challenge on the calendar and reverses only its own round and stage", async () => {
    const job = (await request(app).post(jobs).set(auth).send({ company: "Acme", role: "Designer", status: "APPLIED",
      interviewDate: "2026-01-01T17:00:00Z", interviewNotes: "Earlier round" }).expect(201)).body;
    await post("/paste", { subject: "Coding challenge at Acme", text: "By 2026-01-04T12:00:00+09:00" }).expect(201);
    const item = await first();
    expect(item).toMatchObject({ jobId: job.id, scheduledAt: "2026-01-04T03:00:00.000Z" });
    const update = { jobId: job.id, expectedStatus: "APPLIED", status: item.status, scheduledAt: item.scheduledAt };
    await act(item, "accept", { ...update, expectedStatus: "OFFER" }).expect(409);
    await act(item, "accept", update).expect(204);
    const get = async () => (await request(app).get(jobs).set(auth).expect(200)).body[0];
    expect((await get()).interviews).toMatchObject([{ notes: "Earlier round" }, { type: "coding_challenge", scheduledAt: item.scheduledAt }]);
    expect(await prisma.jobStageAudit.count()).toBe(2);
    await act(await first(true), "undo").expect(204);
    expect(await get()).toMatchObject({ status: "APPLIED", interviews: job.interviews, stagesReached: job.stagesReached });
    expect(await prisma.jobStatusHistory.count()).toBe(1);
    expect(await prisma.jobStageAudit.count()).toBe(1);
  });

  it("does not undo subsequent edits or delete their history", async () => {
    await post("/paste", { subject: "Job opportunity", text: "" }).expect(201);
    await act(await first(), "accept", apply).expect(204);
    const item = await first(true);
    await request(app).put(jobs + "/" + item.jobId).set(auth).send({ status: "OFFER" }).expect(200);
    await act(item, "undo").expect(409);
    expect(await prisma.jobStatusHistory.count()).toBe(2);
    expect((await first(true)).decision).toBe("accepted");
  });

  it("isolates mail even from other members and never changes another person's job", async () => {
    const other = await signup("member");
    const theirs = { Authorization: "Bearer " + other.token };
    await request(app).get(base).expect(401);
    await request(app).get(base).set(theirs).expect(403);
    await prisma.tenantUser.create({ data: { tenantId, userId: other.user.id, role: "member" } });
    const job = (await request(app).post(jobs).set(theirs).send({ company: "Acme", role: "Dev" }).expect(201)).body;
    await post("/paste", { subject: "Acme interview invitation", text: "" }).expect(201);
    const item = await first();
    expect(item.jobId).toBeNull();
    expect((await request(app).get(base).set(theirs)).body.pending).toBe(0);
    await request(app).post(base + "/items/" + item.id).set(theirs).send({ action: "dismiss" }).expect(404);
    await act(item, "accept", { ...apply, jobId: job.id, expectedStatus: job.status }).expect(409);
  });

  async function connect(name: string) {
    const start = (await post("/" + name + "/connect").expect(200)).body;
    const params = new URL(start.url).searchParams;
    expect(params.get("code_challenge_method")).toBe("S256");
    expect(params.get("scope")).toContain(name === "gmail" ? "gmail.readonly" : "Mail.Read");
    const finish = "/" + name + "/finish";
    const body = { code: "test-code", state: start.state };
    await post(finish, { ...body, state: "mismatch" }).expect(409);
    provider.mockResolvedValueOnce(respond({ access_token: "temporary", refresh_token: "first-token" }));
    await post(finish, body).expect(200);
    await post(finish, body).expect(409);
    const response = await inbox();
    expect(response.text).not.toMatch(/first-token|credential|verifier|temporary|secret/);
    return response.body.accounts.find((a: { provider: string }) => a.provider === name).id;
  }

  it("syncs Gmail once per message, rotates the token and disconnects cleanly", async () => {
    const accountId = await connect("gmail");
    const page = () => provider.mockResolvedValueOnce(respond({ access_token: "access", refresh_token: "rotated" }))
      .mockResolvedValueOnce(respond({ messages: [{ id: "one" }] }))
      .mockResolvedValueOnce(respond({ id: "one", internalDate: String(Date.now()),
        snippet: "PRIVATE mail content", payload: { headers: [{ name: "Subject", value: "Acme job offer" }] } }));
    page();
    await runInboxCycle();
    const saved = await prisma.inboxAccount.findFirstOrThrow();
    expect(saved.credential).not.toContain("rotated");
    expect(unseal({ membershipId: saved.id, provider: "inbox:gmail", credential: saved.credential })).toBe("rotated");
    expect((await inbox()).text).not.toContain("PRIVATE");
    const item = await first();
    expect(item.status).toBe("OFFER");
    await act(item, "dismiss").expect(204);
    page();
    await post("/gmail/sync", { accountId }).expect(200, { added: 0, more: false });
    expect((await inbox()).body.pending).toBe(0);
    await request(app).delete(base + "/gmail").set(auth).send({ accountId }).expect(204);
    expect(await prisma.inboxAccount.count()).toBe(0);
    expect(await prisma.inboxSuggestion.count()).toBe(0);
    expect(await prisma.job.count()).toBe(0);
  });

  it("skips deleted messages and does not overlap scheduled runs", async () => {
    await connect("gmail");
    provider.mockResolvedValueOnce(respond({ access_token: "access" }))
      .mockResolvedValueOnce(respond({ messages: [{ id: "deleted" }, { id: "exists" }] }))
      .mockResolvedValueOnce(respond({}, 404))
      .mockResolvedValueOnce(respond({ id: "exists", internalDate: String(Date.now()), snippet: "Job offer at Acme" }));
    await Promise.all([runInboxCycle(), runInboxCycle()]);
    await runInboxCycle();
    expect(provider).toHaveBeenCalledTimes(5);
    expect((await inbox()).body.pending).toBe(1);
  });

  it("discards in-flight results if a mailbox is disconnected", async () => {
    const accountId = await connect("outlook");
    provider.mockResolvedValueOnce(respond({ access_token: "access" }))
      .mockImplementationOnce(async () => {
        await request(app).delete(base + "/outlook").set(auth).send({ accountId }).expect(204);
        return respond({ value: [{ id: "late", receivedDateTime: receivedAt, subject: "Interview invitation" }] });
      });
    await post("/outlook/sync", { accountId }).expect(409);
    expect(await prisma.inboxSuggestion.count()).toBe(0);
    expect(await prisma.inboxAccount.count()).toBe(0);
  });

  it("paginates Outlook messages and ignores unrelated mail", async () => {
    const accountId = await connect("outlook");
    const next = "https://graph.microsoft.com/v1.0/me/messages?$skip=50";
    const refresh = () => provider.mockResolvedValueOnce(respond({ access_token: "access" }));
    refresh().mockResolvedValueOnce(respond({ value: [{ id: "a", subject: "Weather", receivedDateTime: receivedAt }],
      "@odata.nextLink": next }));
    await post("/outlook/sync", { accountId }).expect(200, { added: 0, more: true });
    refresh().mockResolvedValueOnce(respond({ value: [{ id: "b", subject: "Acme", receivedDateTime: receivedAt,
      bodyPreview: "Thank you for applying to Acme" }] }));
    await post("/outlook/sync", { accountId }).expect(200, { added: 1, more: false });
    expect(provider).toHaveBeenLastCalledWith(next, expect.anything());
    expect((await first()).status).toBe("APPLIED");
    provider.mockResolvedValueOnce(respond({ error: "invalid_grant", error_description: "sensitive" }, 400));
    await post("/outlook/sync", { accountId }).expect(400);
    expect((await inbox()).text).not.toContain("sensitive");
    expect((await prisma.inboxAccount.findFirstOrThrow()).nextSyncAt).toBeNull();
  });
});
