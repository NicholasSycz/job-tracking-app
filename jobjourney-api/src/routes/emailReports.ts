import { Router, Response } from "express";
import { prisma } from "../db";
import { requireAuth } from "../middleware/auth";
import { asyncHandler } from "../middleware/errorHandler";
import { AuthenticatedRequest } from "../types/auth";
import { AppError, NotFoundError, ValidationError } from "../utils/errors";
import { isValidTimeZone, localDateTime } from "../utils/timeZone";
import { emailConfigured } from "../services/email";
import { reportDateFor, reportTimeZone, sendDailyReport, verifyUnsubscribeToken } from "../services/dailyReport";

const router = Router();

// ---------- Public: unsubscribe links from the email ----------
// Mounted at /api/email-reports/unsubscribe ahead of the CORS check: the confirm page is served by
// this API, so its form posts with the API's own origin, and mail apps post one-click requests with none.
export const unsubscribeRouter = Router();

function page(res: Response, status: number, title: string, body: string) {
  res.status(status).type("html").send(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · JobJourney</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <main style="max-width:420px;margin:24px;padding:32px;background:#fff;border-radius:16px;text-align:center;">
    <div style="font-size:13px;font-weight:700;color:#059669;">JobJourney</div>
    <h1 style="font-size:22px;color:#0f172a;margin:8px 0 12px;">${title}</h1>
    ${body}
  </main>
</body></html>`);
}

const invalidLink = (res: Response) =>
  page(res, 400, "This link doesn't work", `<p style="color:#475569;">Turn off the daily report in JobJourney under Settings → Daily email report instead.</p>`);

// GET only asks for confirmation: link scanners in some inboxes open every link in an email.
unsubscribeRouter.get("/", (req, res) => {
  const token = req.query.token;
  if (!verifyUnsubscribeToken(token)) return invalidLink(res);
  page(res, 200, "Stop the daily report?", `
    <p style="color:#475569;">You'll no longer get the daily email. You can turn it back on any time in Settings.</p>
    <form method="post" action="?token=${encodeURIComponent(String(token))}">
      <button type="submit" style="margin-top:8px;padding:12px 20px;border:0;border-radius:12px;background:#059669;color:#fff;font-weight:700;font-size:15px;cursor:pointer;">Unsubscribe</button>
    </form>`);
});

// POST does it, from the confirm button or a mail app's one-click unsubscribe.
unsubscribeRouter.post("/", asyncHandler(async (req, res) => {
  const userId = verifyUnsubscribeToken(req.query.token);
  if (!userId) return invalidLink(res);
  await prisma.user.updateMany({ where: { id: userId }, data: { dailyReportEnabled: false } });
  page(res, 200, "You're unsubscribed", `<p style="color:#475569;">You won't get the daily report anymore.</p>`);
}));

// ---------- Signed-in settings ----------

router.use(requireAuth);

const settingsSelect = { email: true, dailyReportEnabled: true, dailyReportMinute: true, timeZone: true } as const;
type SettingsRow = { email: string; dailyReportEnabled: boolean; dailyReportMinute: number; timeZone: string | null };
const toSettings = (user: SettingsRow) => ({
  configured: emailConfigured(),
  enabled: user.dailyReportEnabled,
  minute: user.dailyReportMinute,
  timeZone: user.timeZone,
  email: user.email,
});

router.get("/settings", asyncHandler(async (req: AuthenticatedRequest, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.userId }, select: settingsSelect });
  if (!user) throw new NotFoundError("User not found");
  res.json(toSettings(user));
}));

router.put("/settings", asyncHandler(async (req: AuthenticatedRequest, res) => {
  const { enabled, minute, timeZone } = req.body ?? {};
  if (typeof enabled !== "boolean") throw new ValidationError("enabled must be true or false");
  if (minute !== undefined && (!Number.isInteger(minute) || minute < 0 || minute > 1439)) {
    throw new ValidationError("minute must be a whole number of minutes between 0 and 1439");
  }
  if (timeZone !== undefined && !isValidTimeZone(timeZone)) throw new ValidationError("Unknown time zone");

  const current = await prisma.user.findUnique({
    where: { id: req.userId },
    select: { dailyReportEnabled: true, dailyReportMinute: true, timeZone: true, dailyReportLastSentFor: true },
  });
  if (!current) throw new NotFoundError("User not found");
  if (enabled && !emailConfigured()) {
    throw new AppError("Email isn't set up on your JobJourney server yet", 503, "EMAIL_NOT_CONFIGURED");
  }

  const next = { timeZone: timeZone ?? current.timeZone, minute: minute ?? current.dailyReportMinute };
  let lastSentFor = current.dailyReportLastSentFor;
  if (enabled && !current.dailyReportEnabled) {
    // Turned on after today's send time: start tomorrow rather than mailing yesterday right away.
    const zone = reportTimeZone(next);
    const reportDate = reportDateFor(new Date(), zone);
    if (localDateTime(new Date(), zone).minutes >= next.minute && (!lastSentFor || lastSentFor < reportDate)) lastSentFor = reportDate;
  }

  const user = await prisma.user.update({
    where: { id: req.userId },
    data: { dailyReportEnabled: enabled, dailyReportMinute: next.minute, timeZone: next.timeZone, dailyReportLastSentFor: lastSentFor },
    select: settingsSelect,
  });
  res.json(toSettings(user));
}));

// Sends yesterday's report right now, even if it's empty, so users can check it arrives.
router.post("/test", asyncHandler(async (req: AuthenticatedRequest, res) => {
  if (!emailConfigured()) throw new AppError("Email isn't set up on your JobJourney server yet", 503, "EMAIL_NOT_CONFIGURED");
  const { timeZone } = req.body ?? {};
  const user = await prisma.user.findUnique({ where: { id: req.userId }, select: { id: true, email: true, name: true, timeZone: true } });
  if (!user) throw new NotFoundError("User not found");
  const zoned = { ...user, timeZone: isValidTimeZone(timeZone) ? timeZone : user.timeZone };
  try {
    await sendDailyReport(zoned, reportDateFor(new Date(), reportTimeZone(zoned)), { test: true });
  } catch (error) {
    console.error("Test daily report failed:", error instanceof Error ? error.message : error);
    throw new AppError("Couldn't send the test email. Check the server's SMTP settings.", 502, "EMAIL_FAILED");
  }
  res.json({ success: true, email: user.email });
}));

export default router;
