import request from "supertest";
import app from "../app";

describe("Bulk Operations", () => {
  let token: string;
  let tenantId: string;

  beforeEach(async () => {
    const res = await request(app)
      .post("/auth/signup")
      .send({ email: "bulk@example.com", password: "password123" });
    token = res.body.token;
    tenantId = res.body.tenantId;
  });

  describe("POST /api/tenants/:tenantId/applications/bulk (import)", () => {
    it("round-trips interview rounds, first stage dates, pay and recruiter details", async () => {
      const row = {
        company: "Acme", role: "Engineer", status: "REJECTED", recruitingService: "Example Agency",
        salaryMin: 402000, salaryMax: 503000, salaryCurrency: "JPY", salaryPeriod: "MONTHLY",
        interviews: [{ id: "round-1", type: "coding_challenge", scheduledAt: "2025-01-12T10:00:00.000Z",
          outcome: "PASSED", notes: "Pair exercise" }],
        stagesReached: { INTERVIEWING: "2025-01-13T11:00:00.000Z", REJECTED: "2025-01-17T13:00:00.000Z" },
      };
      const result = await request(app).post(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`).send({ applications: [row] }).expect(201);
      expect(result.body.applications[0]).toMatchObject({ ...row, interviewOutcome: "PASSED", interviewNotes: "Pair exercise" });
    });

    it("rejects malformed rows and dates without importing a partial batch", async () => {
      const uri = `/api/tenants/${tenantId}/applications`;
      const valid = { company: "Acme", role: "Engineer" };
      for (const invalid of [null, { ...valid, dateApplied: "2025-02-30" }, { ...valid, interviews: [{ scheduledAt: "invalid" }] },
        { ...valid, stagesReached: { INTERVIEWING: "bad-date" } }, { ...valid, reminderEnabled: "false" }]) {
        await request(app).post(uri + "/bulk").set("Authorization", `Bearer ${token}`)
          .send({ applications: [valid, invalid] }).expect(400);
      }
      await request(app).get(uri).set("Authorization", `Bearer ${token}`).expect(200, []);
    });

    it("accepts a normal JSON export over 100 KB", async () => {
      const applications = Array.from({ length: 15 }, (_, i) => ({
        company: "Co " + i, role: "Dev", description: "x".repeat(8500),
      }));
      await request(app).post(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`).send({ applications }).expect(201);
    });

    it("imports a single application", async () => {
      const res = await request(app)
        .post(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`)
        .send({ applications: [{ company: "Acme", role: "Engineer" }] });
      expect(res.status).toBe(201);
      expect(res.body.imported).toBe(1);
      expect(res.body.applications).toHaveLength(1);
    });

    it("imports multiple applications", async () => {
      const apps = Array.from({ length: 10 }, (_, i) => ({
        company: `Company ${i}`,
        role: "Dev",
        status: "APPLIED",
      }));
      const res = await request(app)
        .post(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`)
        .send({ applications: apps });
      expect(res.status).toBe(201);
      expect(res.body.imported).toBe(10);
    });

    it("imports exactly 200 applications (limit)", async () => {
      const apps = Array.from({ length: 200 }, (_, i) => ({
        company: `Co ${i}`,
        role: "Dev",
      }));
      const res = await request(app)
        .post(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`)
        .send({ applications: apps });
      expect(res.status).toBe(201);
      expect(res.body.imported).toBe(200);
    }, 30000);

    it("rejects import of 201 applications", async () => {
      const apps = Array.from({ length: 201 }, (_, i) => ({
        company: `Co ${i}`,
        role: "Dev",
      }));
      const res = await request(app)
        .post(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`)
        .send({ applications: apps });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain("200");
    });

    it("rejects empty applications array", async () => {
      const res = await request(app)
        .post(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`)
        .send({ applications: [] });
      expect(res.status).toBe(400);
    });

    it("rejects missing company", async () => {
      const res = await request(app)
        .post(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`)
        .send({ applications: [{ role: "Dev" }] });
      expect(res.status).toBe(400);
    });

    it("rejects invalid status in any application", async () => {
      const res = await request(app)
        .post(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`)
        .send({
          applications: [
            { company: "Good Co", role: "Dev" },
            { company: "Bad Co", role: "Dev", status: "INVALID" },
          ],
        });
      expect(res.status).toBe(400);
    });

    it("creates a status history entry for each imported application", async () => {
      const res = await request(app)
        .post(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`)
        .send({ applications: [{ company: "Acme", role: "Eng", status: "APPLIED" }] });

      const appId = res.body.applications[0].id;
      const history = await request(app)
        .get(`/api/tenants/${tenantId}/applications/${appId}/history`)
        .set("Authorization", `Bearer ${token}`);
      expect(history.body).toHaveLength(1);
      expect(history.body[0].notes).toBe("Application imported");
    });

    it("defaults status to INTERESTED when not provided", async () => {
      const res = await request(app)
        .post(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`)
        .send({ applications: [{ company: "Acme", role: "Dev" }] });
      expect(res.body.applications[0].status).toBe("INTERESTED");
    });
  });

  describe("DELETE /api/tenants/:tenantId/applications/bulk", () => {
    let appIds: string[];

    beforeEach(async () => {
      const res = await request(app)
        .post(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`)
        .send({
          applications: [
            { company: "A", role: "Dev" },
            { company: "B", role: "Dev" },
            { company: "C", role: "Dev" },
          ],
        });
      appIds = res.body.applications.map((a: { id: string }) => a.id);
    });

    it("deletes a partial set", async () => {
      const res = await request(app)
        .delete(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`)
        .send({ ids: appIds.slice(0, 2) });
      expect(res.status).toBe(200);
      expect(res.body.deleted).toBe(2);
      const list = await request(app)
        .get(`/api/tenants/${tenantId}/applications`)
        .set("Authorization", `Bearer ${token}`);
      expect(list.body).toHaveLength(1);
    });

    it("deletes all at once", async () => {
      const res = await request(app)
        .delete(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`)
        .send({ ids: appIds });
      expect(res.body.deleted).toBe(3);
    });

    it("rejects empty ids array", async () => {
      const res = await request(app)
        .delete(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`)
        .send({ ids: [] });
      expect(res.status).toBe(400);
    });
  });

  describe("PATCH /api/tenants/:tenantId/applications/bulk (status update)", () => {
    let appIds: string[];

    beforeEach(async () => {
      const res = await request(app)
        .post(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`)
        .send({
          applications: [
            { company: "A", role: "Dev", status: "APPLIED" },
            { company: "B", role: "Dev", status: "APPLIED" },
          ],
        });
      appIds = res.body.applications.map((a: { id: string }) => a.id);
    });

    it("leaves unchanged jobs out of update counts and status history", async () => {
      const uri = `/api/tenants/${tenantId}/applications`;
      const result = await request(app).patch(uri + "/bulk").set("Authorization", `Bearer ${token}`)
        .send({ ids: appIds, status: "APPLIED" }).expect(200);
      expect(result.body.updated).toBe(0);
      const history = await request(app).get(uri + "/" + appIds[0] + "/history").set("Authorization", `Bearer ${token}`);
      expect(history.body).toHaveLength(1);
    });

    it("updates all specified applications to new status", async () => {
      const res = await request(app)
        .patch(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`)
        .send({ ids: appIds, status: "REJECTED" });
      expect(res.status).toBe(200);
      expect(res.body.updated).toBe(2);
      const list = await request(app)
        .get(`/api/tenants/${tenantId}/applications`)
        .set("Authorization", `Bearer ${token}`);
      expect(list.body.every((a: { status: string }) => a.status === "REJECTED")).toBe(true);
    });

    it("creates status history entries for each updated application", async () => {
      await request(app)
        .patch(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`)
        .send({ ids: appIds, status: "GHOSTED" });

      const history = await request(app)
        .get(`/api/tenants/${tenantId}/applications/${appIds[0]}/history`)
        .set("Authorization", `Bearer ${token}`);
      const statuses = history.body.map((h: { status: string }) => h.status);
      expect(statuses).toContain("GHOSTED");
    });

    it("rejects missing status", async () => {
      const res = await request(app)
        .patch(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`)
        .send({ ids: appIds });
      expect(res.status).toBe(400);
    });

    it("rejects empty ids array", async () => {
      const res = await request(app)
        .patch(`/api/tenants/${tenantId}/applications/bulk`)
        .set("Authorization", `Bearer ${token}`)
        .send({ ids: [], status: "APPLIED" });
      expect(res.status).toBe(400);
    });
  });
});
