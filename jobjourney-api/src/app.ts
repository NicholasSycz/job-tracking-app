import "dotenv/config";
import express from "express";
import cors from "cors";

import authRoutes from "./routes/auth";
import integrationRoutes from "./routes/integrations";
import inboxRoutes, { inboxBody } from "./routes/inbox";
import applicationRoutes, { importBody } from "./routes/applications";
import settingsRoutes from "./routes/settings";
import goalsRoutes from "./routes/goals";
import messagesRoutes from "./routes/messages";
import assistantRoutes, { assistantBody } from "./routes/assistant";
import membersRoutes from "./routes/members";
import eventsRoutes from "./routes/events";
import archiveRoutes from "./routes/archives";
import notificationRoutes from "./routes/notifications";
import emailReportRoutes, { unsubscribeRouter } from "./routes/emailReports";
import { errorHandler } from "./middleware/errorHandler";
import { CORS_ORIGINS } from "./config";

const app = express();

// Public unsubscribe links; registered before CORS (see unsubscribeRouter).
app.use("/api/email-reports/unsubscribe", unsubscribeRouter);

app.use(
  cors({
    origin: CORS_ORIGINS,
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

// Routes without rate limiting for tests
app.use("/auth", authRoutes);
app.use("/api", inboxRoutes);
app.use("/api", assistantRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/email-reports", emailReportRoutes);
app.use("/api", applicationRoutes);
app.use("/api", messagesRoutes);
app.use("/api", membersRoutes);
app.use("/api/settings", settingsRoutes);
app.use("/api/goals", goalsRoutes);
app.use("/api", eventsRoutes);
app.use("/api", archiveRoutes);

// Global error handler
app.use(errorHandler);

export default app;
