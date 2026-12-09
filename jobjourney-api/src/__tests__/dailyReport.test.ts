import request from "supertest";
import nodemailer from "nodemailer";
import app from "../app";
import { prisma } from "../db";
import { addDays, localDateTime, startOfLocalDay } from "../utils/timeZone";
import { buildDailyReport, paceStats, renderDailyReport, reportIsEmpty, runDailyReportCycle, unsubscribeToken } from "../services/dailyReport";

jest.mock("nodemailer", () => {
  const sendMail = jest.fn();
  return { __esModule: true, default: { createTransport: jest.fn(() => ({ sendMail })) }, sendMail };
});
const sendMail = (jest.requireMock("nodemailer") as { sendMail: jest.Mock }).sendMail;

const ZONE = "America/Detroit";
// 9:30 AM in Detroit on Dec 9 2026 (EST, UTC-5); the report covers Dec 8.
const SEND_TIME = new Date("2026-12-09T14:30:00Z");
const DURING_DEC_8 = new Date("2026-12-08T17:00:00Z");

const previousSmtp = process.env.SMTP_HOST;
beforeEach(() => {
  process.env.SMTP_HOST = "smtp.example.com";
  sendMail.mockReset().mockResolvedValue({});
  (nodemailer.createTransport as jest.Mock).mockClear();
});
afterAll(() => {
  if (previousSmtp === undefined) delete process.env.SMTP_HOST; else process.env.SMTP_HOST = previousSmtp;
});

async function account(name = "first") {
  const res = await request(app).post("/auth/signup").send({ email: `${name}@example.com`, password: "password123", name });
  expect(res.status).toBe(200);
  return { token: res.body.token as string, userId: res.body.user.id as string, tenantId: res.body.tenantId as string, auth: `Bearer ${res.body.token}` };
}

async function addJob(user: Awaited<ReturnType<typeof account>>, company: string, status = "APPLIED", role = "Engineer", dateApplied = "2026-12-08") {
  const res = await request(app).post(`/api/tenants/${user.tenantId}/applications`).set("Authorization", user.auth)
    .send({ company, role, status, dateApplied });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

async function enableReport(userId: string, extra: Record<string, unknown> = {}) {
  await prisma.user.update({ where: { id: userId }, data: { dailyReportEnabled: true, timeZone: ZONE, ...extra } });
}

/** Moves all logged activity onto Dec 8 in Detroit, as if it happened then. */
const backdateActivity = () => prisma.jobActivity.updateMany({ data: { createdAt: DURING_DEC_8 } });

describe("time zone math", () => {
  it("finds local midnight across DST changes and in zones ahead of UTC", () => {
    expect(startOfLocalDay("2026-03-08", "America/New_York").toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(startOfLocalDay("2026-03-09", "America/New_York").toISOString()).toBe("2026-03-09T04:00:00.000Z");
    expect(startOfLocalDay("2026-11-01", "America/New_York").toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(startOfLocalDay("2026-12-08", "Asia/Tokyo").toISOString()).toBe("2026-12-07T15:00:00.000Z");
    expect(localDateTime(SEND_TIME, ZONE)).toEqual({ date: "2026-12-09", minutes: 570 });
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("activity log", () => {
  it("records additions, edits and status changes, but not no-op saves", async () => {
    const user = await account();
    const id = await addJob(user, "Acme", "INTERESTED");
    const put = (body: object) => request(app).put(`/api/tenants/${user.tenantId}/applications/${id}`).set("Authorization", user.auth).send(body);
    expect((await put({ status: "APPLIED" })).status).toBe(200);
    expect((await put({ notes: "Referred by Sam" })).status).toBe(200);
    expect((await put({ notes: "Referred by Sam" })).status).toBe(200);
    await request(app).post(`/api/tenants/${user.tenantId}/applications/bulk`).set("Authorization", user.auth)
      .send({ applications: [{ company: "Beta", role: "Dev", status: "APPLIED" }, { company: "Gamma", role: "Dev" }] });
    const jobs = await prisma.job.findMany({ where: { company: { in: ["Beta", "Gamma"] } } });
    await request(app).patch(`/api/tenants/${user.tenantId}/applications/bulk`).set("Authorization", user.auth)
      .send({ ids: jobs.map(j => j.id), status: "APPLIED" });

    const log = await prisma.jobActivity.findMany({ orderBy: { createdAt: "asc" }, include: { job: { select: { company: true } } } });
    expect(log.map(a => [a.job.company, a.type, a.fromStatus, a.toStatus])).toEqual([
      ["Acme", "ADDED", null, "INTERESTED"],
      ["Acme", "UPDATED", "INTERESTED", "APPLIED"],
      ["Acme", "UPDATED", null, null],
      ["Beta", "ADDED", null, "APPLIED"],
      ["Gamma", "ADDED", null, "INTERESTED"],
      ["Gamma", "UPDATED", "INTERESTED", "APPLIED"],
    ]);

    // Deleting a job removes its history.
    await request(app).delete(`/api/tenants/${user.tenantId}/applications/${id}`).set("Authorization", user.auth);
    expect(await prisma.jobActivity.count({ where: { jobId: id } })).toBe(0);
  });
});

describe("building the report", () => {
  it("lists the day's applications, rejections and other status moves", async () => {
    const user = await account();
    const put = (id: string, status: string) =>
      request(app).put(`/api/tenants/${user.tenantId}/applications/${id}`).set("Authorization", user.auth).send({ status });
    const acme = await addJob(user, "Acme");
    await put(await addJob(user, "Beta", "APPLIED", "Designer"), "INTERVIEWING");
    await put(await addJob(user, "Gamma", "APPLIED", "Engineer", "2026-12-01"), "REJECTED");
    await put(await addJob(user, "Delta", "APPLIED", "Engineer", "2026-12-01"), "INTERVIEWING");
    const flipFlop = await addJob(user, "Epsilon", "APPLIED", "Engineer", "2026-12-01");
    await put(flipFlop, "INTERVIEWING");
    await put(flipFlop, "APPLIED");
    await addJob(user, "Zeta", "INTERESTED");
    await backdateActivity();
    // A rejection on Dec 9 (local) isn't part of Dec 8.
    await prisma.jobActivity.create({ data: { tenantId: user.tenantId, jobId: acme, userId: user.userId, type: "UPDATED", fromStatus: "APPLIED", toStatus: "REJECTED", createdAt: new Date("2026-12-09T06:00:00Z") } });

    const report = await buildDailyReport(user.userId, "2026-12-08", ZONE);
    const [workspace] = report.workspaces;
    expect(report.totals).toEqual({ applied: 2, rejected: 1, moved: 1 });
    expect(workspace.applied.map(j => [j.company, j.status])).toEqual([["Acme", "APPLIED"], ["Beta", "INTERVIEWING"]]);
    expect(workspace.rejected.map(j => [j.company, j.fromStatus])).toEqual([["Gamma", "APPLIED"]]);
    expect(workspace.moved.map(j => [j.company, j.fromStatus, j.status])).toEqual([["Delta", "APPLIED", "INTERVIEWING"]]);
    const email = renderDailyReport(report, { name: null, userId: user.userId });
    expect(email.text).toContain("Designer at Beta: Applied, now Interviewing");
    expect(email.text).toContain("Engineer at Gamma: Applied → Rejected");
    expect(email.subject).toBe("Your JobJourney day: Tuesday, December 8 · 2 applied, 1 rejected, 1 status change");

    const next = await buildDailyReport(user.userId, "2026-12-09", ZONE);
    expect(next.totals).toEqual({ applied: 0, rejected: 1, moved: 0 });
  });

  it("counts applications by their applied date, even when they're entered later", async () => {
    const user = await account();
    // Imported on a later day, the way a backlog from another JobJourney gets copied over.
    const res = await request(app).post(`/api/tenants/${user.tenantId}/applications/bulk`).set("Authorization", user.auth).send({ applications: [
      { company: "Applied Dec 8", role: "Dev", status: "APPLIED", dateApplied: "2026-12-08" },
      { company: "Rejected since", role: "Dev", status: "REJECTED", dateApplied: "2026-12-08" },
      { company: "Only interested", role: "Dev", status: "INTERESTED", dateApplied: "2026-12-08" },
      { company: "Applied Dec 7", role: "Dev", status: "APPLIED", dateApplied: "2026-12-07" },
      { company: "Planned for later", role: "Dev", status: "APPLIED", dateApplied: "2026-12-12" },
      { company: "Archived", role: "Dev", status: "APPLIED", dateApplied: "2026-12-08" },
    ] });
    expect(res.status).toBe(201);
    await prisma.jobActivity.updateMany({ data: { createdAt: new Date("2026-12-20T12:00:00Z") } });
    const archive = await prisma.jobSearchArchive.create({ data: { tenantId: user.tenantId, createdByUserId: user.userId, name: "Old search", startDate: new Date("2026-01-01"), endDate: new Date("2026-12-31") } });
    await prisma.job.updateMany({ where: { company: "Archived" }, data: { archiveId: archive.id } });

    const report = await buildDailyReport(user.userId, "2026-12-08", ZONE);
    expect(report.workspaces[0].applied.map(j => [j.company, j.status])).toEqual([["Applied Dec 8", "APPLIED"], ["Rejected since", "REJECTED"]]);
    expect(report.totals).toEqual({ applied: 2, rejected: 0, moved: 0 });
    // Total applied as of Dec 8: not Interested, archived, or dated later.
    expect(report.workspaces[0].pace.totalApplied).toBe(3);
    // The import itself doesn't fill the next report: nothing was applied to or moved that day.
    expect(reportIsEmpty(await buildDailyReport(user.userId, "2026-12-20", ZONE))).toBe(true);
  });

  it("calculates application pace like the dashboard", () => {
    // Wednesday Dec 9; weeks start on Monday Dec 7.
    const pace = paceStats(["2026-11-10", "2026-12-01", "2026-12-07", "2026-12-08", "2026-12-09"], "2026-12-09");
    expect(pace).toMatchObject({ totalApplied: 5, thisWeek: 3, thisMonth: 4 });
    // 5 applications over the 30 days from Nov 10 to Dec 9.
    expect(pace.perDay).toBeCloseTo(5 / 30);
    expect(pace.perWeek).toBeCloseTo(7 / 6);
    expect(pace.perMonth).toBeCloseTo((5 / 30) * (365.25 / 12));
    expect(paceStats([], "2026-12-09")).toEqual({ totalApplied: 0, thisWeek: 0, thisMonth: 0, perDay: 0, perWeek: 0, perMonth: 0 });
  });

  it("covers the whole shared workspace and says who made each change", async () => {
    const owner = await account("owner");
    const partner = await account("partner");
    await prisma.tenantUser.create({ data: { tenantId: owner.tenantId, userId: partner.userId, role: "member" } });
    await addJob(owner, "Acme");
    await addJob({ ...partner, tenantId: owner.tenantId }, "Partner Pick");
    await addJob(partner, "Partner's own search");
    await backdateActivity();

    const report = await buildDailyReport(owner.userId, "2026-12-08", ZONE);
    expect(report.workspaces).toHaveLength(1);
    expect(report.workspaces[0].shared).toBe(true);
    expect(report.workspaces[0].applied.map(j => [j.company, j.by])).toEqual([["Acme", ["owner"]], ["Partner Pick", ["partner"]]]);

    const partnerReport = await buildDailyReport(partner.userId, "2026-12-08", ZONE);
    expect(partnerReport.workspaces.map(w => w.name).sort()).toEqual(["owner Workspace", "partner Workspace"]);
    expect(renderDailyReport(partnerReport, { name: "partner", userId: partner.userId }).html).toContain("owner Workspace");
  });

  it("escapes job text in the email", async () => {
    const user = await account();
    await addJob(user, `<img src=x onerror="alert(1)">`, "APPLIED", "R&D <Lead>");
    await backdateActivity();
    const email = renderDailyReport(await buildDailyReport(user.userId, "2026-12-08", ZONE), { name: "first", userId: user.userId });
    expect(email.html).not.toContain("<img src=x");
    expect(email.html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(email.html).toContain("R&amp;D &lt;Lead&gt;");
    expect(email.text).toContain("R&D <Lead> at <img src=x");
    expect(email.subject).toBe("Your JobJourney day: Tuesday, December 8 · 1 applied");
  });
});

describe("sending on schedule", () => {
  it("sends yesterday's report once, at the user's chosen local time", async () => {
    const user = await account();
    await enableReport(user.userId);
    await addJob(user, "Acme");
    await backdateActivity();

    await runDailyReportCycle(new Date(SEND_TIME.getTime() - 60000));
    expect(sendMail).not.toHaveBeenCalled();

    await runDailyReportCycle(SEND_TIME);
    await runDailyReportCycle(new Date(SEND_TIME.getTime() + 3600000));
    expect(sendMail).toHaveBeenCalledTimes(1);
    const mail = sendMail.mock.calls[0][0];
    expect(mail.to).toBe("first@example.com");
    expect(mail.subject).toContain("December 8");
    expect(mail.text).toContain("Engineer at Acme: Applied");
    expect(mail.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.userId } })).dailyReportLastSentFor).toBe("2026-12-08");
  });

  it("honors a custom send time and skips quiet days, users who opted out, and servers without SMTP", async () => {
    const quiet = await account("quiet");
    const late = await account("late");
    const off = await account("off");
    await enableReport(quiet.userId);
    await enableReport(late.userId, { dailyReportMinute: 18 * 60 });
    await addJob(late, "Acme");
    await addJob(off, "Beta");
    await backdateActivity();

    delete process.env.SMTP_HOST;
    await runDailyReportCycle(SEND_TIME);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: quiet.userId } })).dailyReportLastSentFor).toBeNull();
    process.env.SMTP_HOST = "smtp.example.com";

    await runDailyReportCycle(SEND_TIME);
    expect(sendMail).not.toHaveBeenCalled();
    // The quiet day is marked done, so it isn't rebuilt every minute.
    expect((await prisma.user.findUniqueOrThrow({ where: { id: quiet.userId } })).dailyReportLastSentFor).toBe("2026-12-08");

    await runDailyReportCycle(new Date("2026-12-09T23:00:00Z")); // 6 PM Detroit
    expect(sendMail.mock.calls.map(c => c[0].to)).toEqual(["late@example.com"]);
  });

  it("retries after a failed send without sending twice", async () => {
    const user = await account();
    await enableReport(user.userId);
    await addJob(user, "Acme");
    await backdateActivity();

    sendMail.mockRejectedValueOnce(new Error("SMTP down"));
    await runDailyReportCycle(SEND_TIME);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.userId } })).dailyReportLastSentFor).toBeNull();

    await runDailyReportCycle(new Date(SEND_TIME.getTime() + 60000)); // still backing off
    expect(sendMail).toHaveBeenCalledTimes(1);
    await runDailyReportCycle(new Date(SEND_TIME.getTime() + 16 * 60000));
    await runDailyReportCycle(new Date(SEND_TIME.getTime() + 17 * 60000));
    expect(sendMail).toHaveBeenCalledTimes(2);
  });
});

describe("settings API", () => {
  it("defaults to off at 9:30 and validates changes", async () => {
    const user = await account();
    const settings = await request(app).get("/api/email-reports/settings").set("Authorization", user.auth);
    expect(settings.body).toEqual({ configured: true, enabled: false, minute: 570, timeZone: null, email: "first@example.com" });

    const put = (body: object) => request(app).put("/api/email-reports/settings").set("Authorization", user.auth).send(body);
    expect((await put({ enabled: "yes" })).status).toBe(400);
    expect((await put({ enabled: true, minute: 1440 })).status).toBe(400);
    expect((await put({ enabled: true, minute: 30.5 })).status).toBe(400);
    expect((await put({ enabled: true, timeZone: "Mars/Olympus" })).status).toBe(400);

    const saved = await put({ enabled: true, minute: 8 * 60, timeZone: ZONE });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ enabled: true, minute: 480, timeZone: ZONE });
    expect((await request(app).get("/api/email-reports/settings")).status).toBe(401);
  });

  it("starts tomorrow when turned on after today's send time", async () => {
    const user = await account();
    const zone = "Pacific/Kiritimati";
    const local = localDateTime(new Date(), zone);
    const res = await request(app).put("/api/email-reports/settings").set("Authorization", user.auth)
      .send({ enabled: true, minute: 0, timeZone: zone });
    expect(res.status).toBe(200);
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.userId } });
    expect(stored.dailyReportLastSentFor).toBe(addDays(local.date, -1));
  });

  it("refuses to turn on when the server has no SMTP settings", async () => {
    const user = await account();
    delete process.env.SMTP_HOST;
    const res = await request(app).put("/api/email-reports/settings").set("Authorization", user.auth).send({ enabled: true });
    expect(res.status).toBe(503);
    expect((await request(app).get("/api/email-reports/settings").set("Authorization", user.auth)).body.configured).toBe(false);
    expect((await request(app).put("/api/email-reports/settings").set("Authorization", user.auth).send({ enabled: false })).status).toBe(200);
  });

  it("sends a test email even on a quiet day", async () => {
    const user = await account();
    const res = await request(app).post("/api/email-reports/test").set("Authorization", user.auth).send({ timeZone: ZONE });
    expect(res.status).toBe(200);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0].subject).toMatch(/^\[Test\] Your JobJourney day: /);
    expect(sendMail.mock.calls[0][0].text).toContain("Nothing was applied to or changed status on this day.");

    sendMail.mockRejectedValueOnce(new Error("bad password"));
    expect((await request(app).post("/api/email-reports/test").set("Authorization", user.auth).send({})).status).toBe(502);
  });
});

describe("unsubscribe links", () => {
  it("asks first on GET, unsubscribes on POST, and rejects forged tokens", async () => {
    const user = await account();
    const other = await account("other");
    await enableReport(user.userId);
    await enableReport(other.userId);
    const token = unsubscribeToken(user.userId);

    const confirm = await request(app).get(`/api/email-reports/unsubscribe?token=${token}`);
    expect(confirm.status).toBe(200);
    expect(confirm.text).toContain("<form method=\"post\"");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.userId } })).dailyReportEnabled).toBe(true);

    const forged = `${Buffer.from(other.userId).toString("base64url")}.${token.split(".")[1]}`;
    expect((await request(app).post(`/api/email-reports/unsubscribe?token=${forged}`)).status).toBe(400);
    expect((await request(app).post("/api/email-reports/unsubscribe")).status).toBe(400);

    // One-click unsubscribe from a mail app posts this form body.
    const done = await request(app).post(`/api/email-reports/unsubscribe?token=${token}`).type("form").send("List-Unsubscribe=One-Click");
    expect(done.status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.userId } })).dailyReportEnabled).toBe(false);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: other.userId } })).dailyReportEnabled).toBe(true);
  });

  it("can't be used to sign in", async () => {
    const user = await account();
    const res = await request(app).get("/api/email-reports/settings").set("Authorization", `Bearer ${unsubscribeToken(user.userId)}`);
    expect(res.status).toBe(401);
  });
});
