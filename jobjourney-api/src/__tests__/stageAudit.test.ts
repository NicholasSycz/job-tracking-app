import request from "supertest";
import app from "../app";
import { prisma } from "../db";

describe("Job stage audit", () => {
  let token: string;
  let tenantId: string;

  beforeEach(async () => {
    const res = await request(app)
      .post("/auth/signup")
      .send({ email: "stages@example.com", password: "password123", name: "Stage User" });
    token = res.body.token;
    tenantId = res.body.tenantId;
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const base = () => `/api/tenants/${tenantId}/applications`;

  async function createJob(status: string, company = "Acme") {
    const res = await request(app).post(base()).set(auth()).send({ company, role: "Engineer", status });
    expect(res.status).toBe(201);
    return res.body as { id: string; stagesReached: Record<string, string> };
  }

  async function setStatus(id: string, status: string) {
    const res = await request(app).put(`${base()}/${id}`).set(auth()).send({ status });
    expect(res.status).toBe(200);
    return res.body as { status: string; stagesReached: Record<string, string> };
  }

  it("accepts the CODING_CHALLENGE status", async () => {
    const job = await createJob("CODING_CHALLENGE");
    expect(Object.keys(job.stagesReached)).toEqual(["CODING_CHALLENGE"]);
  });

  it("keeps interview and coding challenge stages after the job is rejected", async () => {
    const job = await createJob("APPLIED");
    await setStatus(job.id, "CODING_CHALLENGE");
    await setStatus(job.id, "INTERVIEWING");
    const rejected = await setStatus(job.id, "REJECTED");

    expect(rejected.status).toBe("REJECTED");
    expect(Object.keys(rejected.stagesReached).sort()).toEqual(["APPLIED", "CODING_CHALLENGE", "INTERVIEWING", "REJECTED"]);

    const list = await request(app).get(base()).set(auth());
    expect(list.body[0].stagesReached.INTERVIEWING).toBeDefined();
  });

  it("records only the first time a status is reached", async () => {
    const job = await createJob("APPLIED");
    const first = (await setStatus(job.id, "INTERVIEWING")).stagesReached.INTERVIEWING;
    await setStatus(job.id, "APPLIED");
    const again = await setStatus(job.id, "INTERVIEWING");

    expect(again.stagesReached.INTERVIEWING).toBe(first);
    expect(await prisma.jobStageAudit.count({ where: { jobId: job.id, status: "INTERVIEWING" } })).toBe(1);
  });

  it("records stages for bulk status updates and bulk imports", async () => {
    const a = await createJob("APPLIED", "A");
    const b = await createJob("INTERVIEWING", "B");
    const bulk = await request(app).patch(`${base()}/bulk`).set(auth()).send({ ids: [a.id, b.id], status: "INTERVIEWING" });
    expect(bulk.status).toBe(200);
    await request(app).patch(`${base()}/bulk`).set(auth()).send({ ids: [a.id, b.id], status: "GHOSTED" });

    const imported = await request(app).post(`${base()}/bulk`).set(auth())
      .send({ applications: [{ company: "C", role: "Dev", status: "CODING_CHALLENGE" }] });
    expect(imported.status).toBe(201);
    expect(Object.keys(imported.body.applications[0].stagesReached)).toEqual(["CODING_CHALLENGE"]);

    const audits = await prisma.jobStageAudit.findMany({ where: { tenantId, status: "INTERVIEWING" } });
    expect(audits.map(x => x.jobId).sort()).toEqual([a.id, b.id].sort());
  });

  it("rejects an invalid status in a bulk update", async () => {
    const a = await createJob("APPLIED");
    const res = await request(app).patch(`${base()}/bulk`).set(auth()).send({ ids: [a.id], status: "NOPE" });
    expect(res.status).toBe(400);
  });

  it("removes the audit rows when the job is deleted", async () => {
    const job = await createJob("INTERVIEWING");
    const res = await request(app).delete(`${base()}/${job.id}`).set(auth());
    expect(res.status).toBe(204);
    expect(await prisma.jobStageAudit.count({ where: { jobId: job.id } })).toBe(0);
  });
});
