import request from "supertest";
import app from "../app";
import { prisma } from "../db";
import { dashboardMember } from "../services/integrations/access";
import { decide as submitReview } from "../services/integrations/batches";

const signup = async (name: string) => (await request(app).post("/auth/signup")
  .send({ name, email: name + "@example.com", password: "password123" }).expect(200)).body;
const bearer = (token: string) => ({ Authorization: "Bearer " + token });
const options = { name: "Desktop", days: 30, canPropose: true };
const listing = { company: "Atlas", role: "Developer", link: "https://jobs.example.org/view?id=18&utm_campaign=test",
  location: "Tokyo", externalJobId: "18", source: "Atlas", salaryMin: 8000000, salaryPeriod: "YEARLY",
  salaryCurrency: "JPY", fitAssessment: "Private feedback" };

describe("opportunity integrations", () => {
  let auth: ReturnType<typeof bearer>;
  let base: string, jobs: string, token: string, keyId: string, userId: string, tenantId: string;
  const post = (path: string, data: object, headers = auth) => request(app).post(base + path).set(headers).send(data);
  const management = () => request(app).get(base).set(auth).expect(200);
  const tool = (name: string, input: object = {}, secret = token) =>
    request(app).post("/api/integrations/tools/" + name).set(bearer(secret)).send(input);
  const stage = async (job: object = listing, requestId?: string) =>
    (await tool("add_application", { job, requestId }).expect(200)).body.batchId;
  const decide = (id: string, selected = [0]) => post("/batches/" + id, { selected });

  beforeEach(async () => {
    const owner = await signup("owner");
    tenantId = owner.tenantId;
    userId = owner.user.id;
    auth = bearer(owner.token);
    base = "/api/tenants/" + tenantId + "/integrations";
    jobs = "/api/tenants/" + tenantId + "/applications";
    const result = (await post("/keys", options).expect(201)).body;
    token = result.token;
    keyId = result.credential.id;
  });

  it("separates bearer identities, expires, rotates and revokes credentials", async () => {
    await tool("list_applications", {}, "invalid").expect(401);
    await tool("list_applications", {}, auth.Authorization.split(" ")[1]).expect(401);
    await request(app).get(jobs).set(bearer(token)).expect(401);
    await request(app).get(base).set(bearer(token)).expect(401);
    await request(app).get(base).expect(401);
    const id = await stage();
    const page = (await management()).body;
    expect(page.credentials[0].lastUsedAt).toBeTruthy();
    expect(JSON.stringify(page)).not.toContain(token);
    expect(page.credentials[0].digest).toBeUndefined();
    expect((await prisma.integrationKey.findUniqueOrThrow({ where: { id: keyId } })).digest).not.toBe(token);
    const rotated = (await post("/keys/" + keyId + "/rotate", { ...options, canPropose: false }).expect(200)).body;
    await tool("list_applications").expect(401);
    await decide(id).expect(403);
    await tool("list_applications", {}, rotated.token).expect(200);
    await tool("add_application", { job: listing }, rotated.token).expect(403);
    await request(app).delete(base + "/keys/" + rotated.credential.id).set(auth).expect(200);
    await tool("get_application", {}, rotated.token).expect(401);
    const fresh = (await post("/keys", options)).body;
    await prisma.integrationKey.update({ where: { id: fresh.credential.id }, data: { expiresAt: new Date(0) } });
    await tool("list_applications", {}, fresh.token).expect(401);
  });

  it("does not leak jobs or personal data between members in the same workspace", async () => {
    const other = await signup("other");
    const theirs = bearer(other.token);
    await request(app).get(base).set(theirs).expect(403);
    await prisma.tenantUser.create({ data: { userId: other.user.id, tenantId, role: "member" } });
    const foreign = (await request(app).post(jobs).set(theirs).send(listing).expect(201)).body;
    await tool("get_application", { id: foreign.id }).expect(404);
    expect((await tool("list_applications").expect(200)).body.applications).toEqual([]);
    expect((await tool("check_duplicate", { link: listing.link }).expect(200)).body.match).toBeNull();
    const id = await stage();
    await post("/batches/" + id, { selected: [0] }, theirs).expect(404);
    await request(app).get(base + "/batches/" + id).set(theirs).expect(404);
    await request(app).delete(base + "/keys/" + keyId).set(theirs).expect(404);
    const result = (await decide(id).expect(200)).body.items[0];
    await request(app).get(base + "/research/" + result.jobId).set(theirs).expect(404);
    await prisma.user.update({ where: { id: userId }, data: { isActive: false } });
    await tool("list_applications").expect(401);
    await prisma.tenantUser.delete({ where: { tenantId_userId: { tenantId, userId } } });
    await tool("list_applications").expect(401);
  });

  it("requires dashboard approval and records only Interested, keeping research private", async () => {
    const id = await stage();
    expect(await prisma.job.count()).toBe(0);
    await post("/batches/" + id, { selected: [0] }, bearer(token)).expect(401);
    await decide(id, [9]).expect(400);
    const result = (await decide(id).expect(200)).body.items[0];
    expect(result.result).toBe("created");
    const job = await prisma.job.findUniqueOrThrow({ where: { id: result.jobId }, include: { statusHistory: true, stageAudits: true } });
    expect(job).toMatchObject({ status: "INTERESTED", createdByUserId: userId, salaryMin: 8000000, salaryCurrency: "JPY",
      link: "https://jobs.example.org/view?id=18", notes: null, statusHistory: [{ status: "INTERESTED" }], stageAudits: [{ status: "INTERESTED" }] });
    const shared = (await request(app).get(jobs).set(auth)).body;
    expect(shared[0].id).toBe(job.id);
    expect(JSON.stringify(shared)).not.toContain(listing.fitAssessment);
    const detail = (await tool("get_application", { id: job.id }).expect(200)).body.application;
    expect(detail.notes).toBeUndefined();
    expect(detail.fitAssessment).toBeUndefined();
    expect((await request(app).get(base + "/research/" + job.id).set(auth)).body.fitAssessment).toBe(listing.fitAssessment);
    expect(await prisma.jobActivity.count()).toBe(1);
    expect((await management()).body.events).toContainEqual(expect.objectContaining({
      operation: "review", result: "created", keyId, jobId: job.id, requestId: expect.any(String),
    }));
    expect((await tool("add_application", { job: listing })).body.items[0]).toEqual(result);
  });

  it("filters, pages and matches archived jobs by canonical URL, source ID and normalized role", async () => {
    const one = (await request(app).post(jobs).set(auth).send({ ...listing, status: "REJECTED" }).expect(201)).body;
    await request(app).post(jobs).set(auth).send({ company: "Atlas", role: "Tester" }).expect(201);
    const first = (await tool("search_applications", { query: "atlas", limit: 1 }).expect(200)).body;
    expect(first.nextOffset).toBe(1);
    const next = (await tool("list_applications", { company: "ATLAS", offset: 1, limit: 1 })).body;
    expect(next.nextOffset).toBeNull();
    expect(next.applications[0].id).not.toBe(first.applications[0].id);
    expect((await tool("search_applications", { role: "dev", status: "REJECTED" })).body.applications[0].id).toBe(one.id);
    const archive = await prisma.jobSearchArchive.create({ data: { tenantId, name: "Old", createdByUserId: userId,
      startDate: new Date(), endDate: new Date() } });
    await prisma.job.update({ where: { id: one.id }, data: { archiveId: archive.id } });
    expect((await tool("list_applications", { includeArchived: true })).body.applications).toHaveLength(2);
    expect((await tool("list_applications")).body.applications).toHaveLength(1);
    for (const fields of [{ link: "https://jobs.example.org/view?gclid=test&id=18" }, { source: "atlas", externalJobId: "18" }]) {
      expect((await tool("check_duplicate", fields)).body.match).toMatchObject({ id: one.id, exact: true, status: "REJECTED" });
    }
    expect((await tool("check_duplicate", { company: " Ａtlas ", role: " developer ", location: "Tokyo" })).body.match.exact).toBe(false);
    expect((await tool("check_duplicate", { company: "Atlas", role: "Backend" })).body.match).toBeNull();
    expect((await tool("check_duplicate", { link: "https://jobs.example.org/view?id=19" })).body.match).toBeNull();
  });

  it("returns per-row outcomes and keeps different openings at one company", async () => {
    const jobs = [listing, { ...listing, company: "" }, listing, { company: "Atlas", role: "QA" },
      { company: "Skip", role: "Design" }, { ...listing, status: "APPLIED" }];
    const batch = (await tool("add_applications", { jobs }).expect(200)).body;
    expect(batch.items.map(i => i.result)).toEqual(["pending", "rejected", "duplicate", "pending", "pending", "rejected"]);
    const result = (await decide(batch.batchId, [0, 3]).expect(200)).body;
    expect(result.items.map(i => i.result)).toEqual(["created", "rejected", "duplicate", "created", "dismissed", "rejected"]);
    expect(await prisma.job.count()).toBe(2);
    expect((await management()).body.events.some(e => e.result === "duplicate")).toBe(true);
    const fallback = (await post("/import", { jobs: [listing] }).expect(200)).body;
    expect(fallback.items[0].result).toBe("duplicate");
  });

  it("serializes competing approvals and replays retries without side effects", async () => {
    const [a, b, c] = await Promise.all([stage(listing, "a"), stage(listing, "a"), stage(listing, "b")]);
    expect(a).toBe(b);
    await tool("add_application", { job: { ...listing, role: "Other" }, requestId: "a" }).expect(409);
    const replies = await Promise.all([decide(a).expect(200), decide(b).expect(200), decide(c).expect(200)]);
    expect(replies[0].body).toEqual(replies[1].body);
    expect(new Set(replies.map(r => r.body.items[0].result))).toEqual(new Set(["created", "duplicate"]));
    expect(await prisma.job.count()).toBe(1);
    expect(await prisma.jobActivity.count()).toBe(1);
  });

  it("allows a reviewed similar role and preserves the original listing and incomplete salary", async () => {
    await decide(await stage()).expect(200);
    const job = { company: "Atlas", role: "Developer", location: "Tokyo", salaryMax: 140000,
      link: "https://jobs.example.org/apply?id=91", originalUrl: "https://board.example.org/#/vacancies/91" };
    const second = (await tool("add_application", { job }).expect(200)).body;
    expect(second.items[0]).toMatchObject({ result: "pending", match: { exact: false } });
    const created = (await decide(second.batchId).expect(200)).body.items[0];
    expect(created.result).toBe("created");
    const saved = (await tool("get_application", { id: created.jobId }).expect(200)).body.application;
    expect(saved).toMatchObject({ salaryMax: 140000, salaryMin: null, salaryPeriod: null, salaryCurrency: null });
    const check = await tool("check_duplicate", { link: job.originalUrl }).expect(200);
    expect(check.body.match).toMatchObject({ exact: true, id: created.jobId });
    const other = await tool("check_duplicate", { link: "https://board.example.org/#/vacancies/92" }).expect(200);
    expect(other.body.match).toBeNull();
  });

  it("handles invalid rows, multiple similar roles and exact repeats within the same review", async () => {
    const alternate = { ...listing, link: "https://jobs.example.org/view?id=99", externalJobId: "99" };
    const payload = { jobs: [listing, alternate, alternate, { company: "No title" }] };
    const preview = (await tool("add_applications", payload).expect(200)).body;
    expect(preview.items.map(row => row.result)).toEqual(["pending", "pending", "duplicate", "rejected"]);
    expect(preview.items[1].reason).toContain("Similar");
    expect((await decide(preview.batchId, [0, 1]).expect(200)).body.items[1].result).toBe("created");
    expect(await prisma.job.count()).toBe(2);
  });

  it("rejects untrusted fields, malformed input, expired batches and oversized pages", async () => {
    for (const fields of [{ company: "" }, { role: null }, { link: "javascript:alert(1)" }, { link: "https://a:b@example.com/" },
      { link: "https://127.0.0.1/" }, { status: "APPLIED" }, { approved: true }, { tenantId }, { salaryMin: -1 }]) {
      await tool("add_application", { job: { ...listing, ...fields } }).expect(400);
    }
    await tool("list_applications", { limit: 51 }).expect(400);
    await tool("check_duplicate", {}).expect(400);
    await tool("delete_application").expect(404);
    const id = await stage();
    await prisma.opportunityBatch.update({ where: { id }, data: { expiresAt: new Date(0) } });
    await decide(id).expect(409);
    expect(await prisma.job.count()).toBe(0);
  });

  it("limits each credential even in development", async () => {
    for (let i = 0; i < 30; ++i) await tool("list_applications").expect(200);
    await tool("list_applications").expect(429);
    // The user must still be able to revoke a throttled connection.
    await request(app).delete(base + "/keys/" + keyId).set(auth).expect(200);
  });

  it("checks current access for an already authenticated reviewer and rejects conflicting decisions", async () => {
    const id = await stage();
    const actor = { member: await dashboardMember(tenantId, userId), keyId: null, requestId: "local-review" };
    await prisma.user.update({ where: { id: userId }, data: { isActive: false } });
    await expect(submitReview(actor, id, [0])).rejects.toMatchObject({ statusCode: 403 });
    expect(await prisma.job.count()).toBe(0);
    await prisma.user.update({ where: { id: userId }, data: { isActive: true } });
    await decide(id, []).expect(200);
    await decide(id, [0]).expect(409);
    expect(await prisma.job.count()).toBe(0);
    const expiring = await stage(listing, "new-review");
    await prisma.integrationKey.update({ where: { id: keyId }, data: { expiresAt: new Date(0) } });
    await decide(expiring).expect(403);
    expect(await prisma.job.count()).toBe(0);
  });

  it("keeps private URL components out of reads and search matches while preserving job IDs", async () => {
    const link = "https://jobs.example.org/view?id=23&internalNote=hiddenvalue#privatevalue";
    const created = (await request(app).post(jobs).set(auth).send({ company: "Example", role: "QA", link }).expect(201)).body;
    const detail = (await tool("get_application", { id: created.id }).expect(200)).body.application;
    expect(detail.link).toBe("https://jobs.example.org/view?id=23");
    const signed = "https://jobs.example.org/#/listing/29?access_token=hiddenvalue";
    await request(app).post(jobs).set(auth).send({ company: "Sample", role: "Dev", link: signed }).expect(201);
    const list = (await tool("list_applications").expect(200)).body;
    expect(JSON.stringify(list)).not.toContain("hiddenvalue");
    expect((await tool("search_applications", { query: "hiddenvalue" }).expect(200)).body.applications).toEqual([]);
    expect((await tool("search_applications", { link: detail.link }).expect(200)).body.applications[0].id).toBe(created.id);
    for (const url of [signed, "https://jobs.example.org/listing/29?refreshToken=private", "https://jobs.local./view?id=28"]) {
      await tool("add_application", { job: { ...listing, link: url } }).expect(400);
    }
    const route = "https://jobs.example.org/#/listing/42?jobId=42";
    const id = await stage({ company: "Amber", role: "Tester", link: route + "&utm_campaign=ignored" });
    await decide(id).expect(200);
    expect((await tool("check_duplicate", { link: route }).expect(200)).body.match.exact).toBe(true);
  });
});
