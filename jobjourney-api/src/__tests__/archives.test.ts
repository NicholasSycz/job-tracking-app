import request from "supertest";
import app from "../app";

describe("Archive Routes", () => {
  let token: string;
  let tenantId: string;

  const createJob = (company: string, dateApplied: string) =>
    request(app)
      .post(`/api/tenants/${tenantId}/applications`)
      .set("Authorization", `Bearer ${token}`)
      .send({ company, role: "Engineer", status: "APPLIED", dateApplied });

  const archive = (body: Record<string, unknown>) =>
    request(app)
      .post(`/api/tenants/${tenantId}/archives`)
      .set("Authorization", `Bearer ${token}`)
      .send(body);

  const listCurrent = () =>
    request(app)
      .get(`/api/tenants/${tenantId}/applications`)
      .set("Authorization", `Bearer ${token}`);

  beforeEach(async () => {
    const res = await request(app)
      .post("/auth/signup")
      .send({ email: "archives@example.com", password: "password123", name: "Archiver" });
    token = res.body.token;
    tenantId = res.body.tenantId;

    await createJob("Old A", "2025-01-01");
    await createJob("Old B", "2025-06-30");
    await createJob("New C", "2025-07-01");
  });

  it("keeps archived and closed jobs out of extension reminder checks", async () => {
    const api = `/api/tenants/${tenantId}`;
    const auth = { Authorization: `Bearer ${token}` };
    for (const [company, status, dateApplied] of [["Archived", "APPLIED", "2025-01-01"], ["Closed", "REJECTED", "2025-07-01"],
      ["Active", "INTERVIEWING", "2025-07-01"]]) {
      await request(app).post(api + "/applications").set(auth).send({
        company, status, dateApplied, role: "Developer", followUpDate: "2025-07-05", reminderEnabled: true,
      }).expect(201);
    }
    await archive({ name: "History", startDate: "2025-01-01", endDate: "2025-06-30" }).expect(201);
    const reminders = await request(app).get(api + "/reminders/pending").set(auth).expect(200);
    expect(reminders.body.map((row: { company: string }) => row.company)).toEqual(["Active"]);
  });

  it("previews how many current jobs a range covers", async () => {
    const res = await request(app)
      .get(`/api/tenants/${tenantId}/archives/preview?startDate=2025-01-01&endDate=2025-06-30`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.count).toBe(2);
  });

  it("archives jobs in the inclusive range and hides them from the current list", async () => {
    const res = await archive({ name: "2025 H1", startDate: "2025-01-01", endDate: "2025-06-30" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: "2025 H1", startDate: "2025-01-01", endDate: "2025-06-30", jobCount: 2 });

    const current = await listCurrent();
    expect(current.body.map((j: { company: string }) => j.company)).toEqual(["New C"]);

    const archived = await request(app)
      .get(`/api/tenants/${tenantId}/archives/${res.body.id}/applications`)
      .set("Authorization", `Bearer ${token}`);
    expect(archived.body.map((j: { company: string }) => j.company).sort()).toEqual(["Old A", "Old B"]);

    const list = await request(app)
      .get(`/api/tenants/${tenantId}/archives`)
      .set("Authorization", `Bearer ${token}`);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].jobCount).toBe(2);
  });

  it("does not move jobs that are already archived", async () => {
    await archive({ name: "First", startDate: "2025-01-01", endDate: "2025-06-30" });
    const res = await archive({ name: "Overlap", startDate: "2025-01-01", endDate: "2025-12-31" });
    expect(res.body.jobCount).toBe(1);
  });

  it("rejects a range with no current jobs and leaves no archive behind", async () => {
    const res = await archive({ name: "Empty", startDate: "2020-01-01", endDate: "2020-12-31" });
    expect(res.status).toBe(400);

    const list = await request(app)
      .get(`/api/tenants/${tenantId}/archives`)
      .set("Authorization", `Bearer ${token}`);
    expect(list.body).toEqual([]);
  });

  it("validates the name and date range", async () => {
    expect((await archive({ startDate: "2025-01-01", endDate: "2025-06-30" })).status).toBe(400);
    expect((await archive({ name: "Bad", startDate: "2025-07-01", endDate: "2025-01-01" })).status).toBe(400);
    expect((await archive({ name: "Bad", startDate: "nope", endDate: "2025-01-01" })).status).toBe(400);
  });

  it("restores selected jobs and keeps the archive while others remain", async () => {
    const created = await archive({ name: "2025 H1", startDate: "2025-01-01", endDate: "2025-06-30" });
    const archived = await request(app)
      .get(`/api/tenants/${tenantId}/archives/${created.body.id}/applications`)
      .set("Authorization", `Bearer ${token}`);
    const oldA = archived.body.find((j: { company: string }) => j.company === "Old A");

    const res = await request(app)
      .post(`/api/tenants/${tenantId}/archives/${created.body.id}/restore`)
      .set("Authorization", `Bearer ${token}`)
      .send({ ids: [oldA.id] });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ restored: 1, archiveDeleted: false });
    expect(res.body.applications[0].company).toBe("Old A");

    const current = await listCurrent();
    expect(current.body).toHaveLength(2);
  });

  it("restores everything and deletes the emptied archive", async () => {
    const created = await archive({ name: "2025 H1", startDate: "2025-01-01", endDate: "2025-06-30" });

    const res = await request(app)
      .post(`/api/tenants/${tenantId}/archives/${created.body.id}/restore`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.body).toMatchObject({ restored: 2, archiveDeleted: true });

    expect((await listCurrent()).body).toHaveLength(3);
    const list = await request(app)
      .get(`/api/tenants/${tenantId}/archives`)
      .set("Authorization", `Bearer ${token}`);
    expect(list.body).toEqual([]);
  });

  it("returns 404 for another tenant's archive", async () => {
    const created = await archive({ name: "2025 H1", startDate: "2025-01-01", endDate: "2025-06-30" });
    const other = await request(app)
      .post("/auth/signup")
      .send({ email: "other@example.com", password: "password123", name: "Other" });

    const res = await request(app)
      .post(`/api/tenants/${other.body.tenantId}/archives/${created.body.id}/restore`)
      .set("Authorization", `Bearer ${other.body.token}`);
    expect(res.status).toBe(404);
  });
});
