import request from "supertest";
import app from "../app";
import { parseSalaryText } from "../utils/salary";

describe("parseSalaryText", () => {
  it.each([
    ["$120K – $240K", { salaryMin: 120000, salaryMax: 240000, salaryCurrency: "USD", salaryPeriod: "YEARLY" }],
    ["$153,400—$230,200 / Annually", { salaryMin: 153400, salaryMax: 230200, salaryCurrency: "USD", salaryPeriod: "YEARLY" }],
    ["$70/hr - $80/hr", { salaryMin: 70, salaryMax: 80, salaryCurrency: "USD", salaryPeriod: "HOURLY" }],
    ["￥9M/yr ~ ￥12M/yr", { salaryMin: 9000000, salaryMax: 12000000, salaryCurrency: "JPY", salaryPeriod: "YEARLY" }],
    ["¥6,000,000–¥12,000,000", { salaryMin: 6000000, salaryMax: 12000000, salaryCurrency: "JPY", salaryPeriod: "YEARLY" }],
    ["350k - 400k / month", { salaryMin: 350000, salaryMax: 400000, salaryCurrency: "JPY", salaryPeriod: "MONTHLY" }],
    ["~400K/m", { salaryMin: 400000, salaryMax: null, salaryCurrency: "JPY", salaryPeriod: "MONTHLY" }],
    ["6Mil - 10Mil", { salaryMin: 6000000, salaryMax: 10000000, salaryCurrency: "JPY", salaryPeriod: "YEARLY" }],
    ["5.5M", { salaryMin: 5500000, salaryMax: null, salaryCurrency: "JPY", salaryPeriod: "YEARLY" }],
    ["120-160K", { salaryMin: 120000, salaryMax: 160000, salaryCurrency: "USD", salaryPeriod: "YEARLY" }],
    ["115000", { salaryMin: 115000, salaryMax: null, salaryCurrency: "USD", salaryPeriod: "YEARLY" }],
    ["€50,000 - €60,000", { salaryMin: 50000, salaryMax: 60000, salaryCurrency: "EUR", salaryPeriod: "YEARLY" }],
    ["CA$90K", { salaryMin: 90000, salaryMax: null, salaryCurrency: "CAD", salaryPeriod: "YEARLY" }],
  ])("parses %s", (text, expected) => {
    expect(parseSalaryText(text)).toEqual(expected);
  });

  it.each(["Unknown", "Not enough", "0", "", null])("returns null for %p", (text) => {
    expect(parseSalaryText(text)).toBeNull();
  });
});

describe("Structured salary on applications", () => {
  let token: string;
  let tenantId: string;

  beforeEach(async () => {
    const res = await request(app)
      .post("/auth/signup")
      .send({ email: "salary@example.com", password: "password123", name: "Salary User" });
    token = res.body.token;
    tenantId = res.body.tenantId;
  });

  const create = (body: Record<string, unknown>) =>
    request(app)
      .post(`/api/tenants/${tenantId}/applications`)
      .set("Authorization", `Bearer ${token}`)
      .send({ company: "Acme", role: "Engineer", ...body });

  const update = (id: string, body: Record<string, unknown>) =>
    request(app)
      .put(`/api/tenants/${tenantId}/applications/${id}`)
      .set("Authorization", `Bearer ${token}`)
      .send(body);

  it("parses free-text salary on create", async () => {
    const res = await create({ salary: "$120K - $150K" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      salary: "$120K - $150K", salaryMin: 120000, salaryMax: 150000, salaryCurrency: "USD", salaryPeriod: "YEARLY",
    });
  });

  it("prefers explicit structured fields over the text", async () => {
    const res = await create({ salary: "about 9M", salaryMin: 9000000, salaryCurrency: "jpy", salaryPeriod: "YEARLY" });
    expect(res.body).toMatchObject({ salaryMin: 9000000, salaryCurrency: "JPY", salaryPeriod: "YEARLY" });
    expect(res.body.salaryMax).toBeUndefined();
  });

  it("keeps unparseable text without structured fields", async () => {
    const res = await create({ salary: "Unknown" });
    expect(res.body.salary).toBe("Unknown");
    expect(res.body.salaryMin).toBeUndefined();
  });

  it("re-parses when only the text changes and leaves salary alone otherwise", async () => {
    const { body: job } = await create({ salary: "$100K" });

    const renamed = await update(job.id, { company: "Acme 2" });
    expect(renamed.body.salaryMin).toBe(100000);

    const changed = await update(job.id, { salary: "¥8,000,000" });
    expect(changed.body).toMatchObject({ salaryMin: 8000000, salaryCurrency: "JPY" });

    const cleared = await update(job.id, { salary: "", salaryMin: null, salaryMax: null });
    expect(cleared.body.salaryMin).toBeUndefined();
    expect(cleared.body.salaryCurrency).toBeUndefined();
  });

  it("rejects an invalid currency or period", async () => {
    expect((await create({ salaryMin: 1000, salaryCurrency: "dollars" })).status).toBe(400);
    expect((await create({ salaryMin: 1000, salaryCurrency: "USD", salaryPeriod: "WEEKLY" })).status).toBe(400);
  });

  it("parses salaries in bulk imports", async () => {
    const res = await request(app)
      .post(`/api/tenants/${tenantId}/applications/bulk`)
      .set("Authorization", `Bearer ${token}`)
      .send({ applications: [{ company: "A", role: "R", salary: "350k - 400k / month" }] });
    expect(res.body.applications[0]).toMatchObject({ salaryMin: 350000, salaryPeriod: "MONTHLY", salaryCurrency: "JPY" });
  });
});
