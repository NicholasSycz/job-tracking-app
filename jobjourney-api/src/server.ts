import "dotenv/config";
import express from "express";
import cors from "cors";
import path from "path";

import authRoutes from "./routes/auth";
import integrationRoutes from "./routes/integrations";
import inboxRoutes, { inboxBody } from "./routes/inbox";
import { startInboxWorker } from "./services/inbox/sync";
import applicationRoutes, { importBody } from "./routes/applications";
import settingsRoutes from "./routes/settings";
import goalsRoutes from "./routes/goals";
import messagesRoutes from "./routes/messages";
import membersRoutes from "./routes/members";
import eventsRoutes from "./routes/events";
import archiveRoutes from "./routes/archives";
import notificationRoutes from "./routes/notifications";
import emailReportRoutes, { unsubscribeRouter } from "./routes/emailReports";
import { startNotificationWorker } from "./services/notificationWorker";
import { startDailyReportWorker } from "./services/dailyReport";
import { errorHandler } from "./middleware/errorHandler";
import { PORT, isOriginAllowed, validateConfig } from "./config";
import { authLimiter, apiLimiter } from "./middleware/rateLimit";
import { requestLogger } from "./middleware/logger";
import { createChatServer, participants } from "./services/chat";
import assistantRoutes, { assistantBody } from "./routes/assistant";
import { startAssistantWorker } from "./services/assistant/search";

// Validate configuration on startup
validateConfig();

const app = express();

// Request logging - must be early to capture all requests
app.use(requestLogger);

// Public unsubscribe links from the daily email, ahead of CORS (see unsubscribeRouter).
app.use("/api/email-reports/unsubscribe", apiLimiter, unsubscribeRouter);

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (like mobile apps or curl)
      if (!origin) return callback(null, true);

      if (isOriginAllowed(origin)) {
        callback(null, true);
      } else {
        callback(new Error("Not allowed by CORS"));
      }
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: true,
  })
);

app.use("/api", integrationRoutes);
app.use("/api/tenants/:tenantId/assistant", assistantBody);
app.use("/api/tenants/:tenantId/inbox", inboxBody);
app.post("/api/tenants/:tenantId/applications/bulk", ...importBody);
app.use(express.json());

// Serve uploaded files (avatars, etc.)
app.use("/uploads", express.static(path.join(__dirname, "../uploads")));

// Apply rate limiters
// Session restoration and configuration checks aren't login attempts.
app.use("/auth", (req, res, next) => {
  const read = req.method === "GET" && ["/me", "/google/status"].includes(req.path);
  return (read ? apiLimiter : authLimiter)(req, res, next);
}, authRoutes);
app.use("/api/notifications", apiLimiter, notificationRoutes);
app.use("/api/email-reports", apiLimiter, emailReportRoutes);
app.use("/api", apiLimiter, inboxRoutes, assistantRoutes, applicationRoutes, messagesRoutes, membersRoutes);
app.use("/api/settings", apiLimiter, settingsRoutes);
app.use("/api/goals", apiLimiter, goalsRoutes);
app.use("/api", apiLimiter, eventsRoutes);
app.use("/api", apiLimiter, archiveRoutes);

// Global error handler - must be last
app.use(errorHandler);

const server = createChatServer(app).listen(PORT, () => {
  console.log(`API running on http://localhost:${PORT}`);
});
const stopNotifications = startNotificationWorker();
const stopDailyReports = startDailyReportWorker();
const stopAssistant = startAssistantWorker((tenantId, userId) => {
  participants(app, tenantId, [{ userId }])?.emit("assistant:finished");
});
const stopInbox = startInboxWorker();
server.on("close", () => { stopNotifications(); stopDailyReports(); stopAssistant(); stopInbox(); });
