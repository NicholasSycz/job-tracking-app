import { Router } from "express";
import type { Prisma, TenantInvite } from "@prisma/client";
import { randomBytes } from "crypto";
import fs from "fs";
import path from "path";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import multer from "multer";
import { prisma } from "../db";
import { requireAuth } from "../middleware/auth";
import { validate, schemas } from "../middleware/validate";
import { asyncHandler } from "../middleware/errorHandler";
import { ValidationError, ConflictError, UnauthorizedError, ForbiddenError, NotFoundError } from "../utils/errors";
import { AuthenticatedRequest } from "../types/auth";
import { fileLogger } from "../utils/fileLogger";
import {
  JWT_SECRET,
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  GOOGLE_CALLBACK_URL,
  FRONTEND_URL,
} from "../config";
import { emailConfigured, sendEmail } from "../services/email";
import { passwordResetLink, renderPasswordResetEmail } from "../services/passwordResetEmail";

const router = Router();

// Avatar upload config
const avatarDir = path.join(__dirname, "../../uploads/avatars");
fs.mkdirSync(avatarDir, { recursive: true });

const avatarUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, avatarDir),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `${(req as AuthenticatedRequest).userId}${ext}`);
    },
  }),
  limits: { fileSize: 2 * 1024 * 1024 }, // 2MB
  fileFilter: (_req, file, cb) => {
    const allowed = [".jpg", ".jpeg", ".png", ".webp"];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) cb(null, true);
    else cb(new Error("Only .jpg, .jpeg, .png, .webp files are allowed"));
  },
});

function signToken(userId: string) {
  return jwt.sign({ userId }, JWT_SECRET, { expiresIn: "7d" });
}

function toAuthUser(user: {
  id: string;
  email: string;
  name: string | null;
  isActive: boolean;
  avatarUrl?: string | null;
}) {
  return {
    id: user.id,
    email: user.email,
    name: user.name ?? user.email.split("@")[0],
    isActive: user.isActive,
    avatarUrl: user.avatarUrl ?? null,
  };
}

// TEST ROUTE
router.get("/ping", (_req, res) => {
  res.json({ ok: true, route: "auth" });
});

// Silently attach `userId` to every non-expired, unaccepted invite addressed to `email`.
// Returns the list of tenant IDs the user newly joined (excludes tenants they were already in).
async function consumePendingInvitesForEmail(userId: string, email: string, db: Prisma.TransactionClient = prisma): Promise<string[]> {
  const lower = email.toLowerCase();
  const now = new Date();
  const invites = await db.tenantInvite.findMany({
    where: { email: lower, acceptedAt: null, expiresAt: { gt: now } },
  });

  const newlyJoined: string[] = [];
  for (const invite of invites) {
    const existing = await db.tenantUser.findUnique({
      where: { tenantId_userId: { tenantId: invite.tenantId, userId } },
    });
    if (!existing) {
      await db.tenantUser.create({
        data: { tenantId: invite.tenantId, userId, role: invite.role },
      });
      newlyJoined.push(invite.tenantId);
    }
    await db.tenantInvite.update({
      where: { id: invite.id },
      data: { acceptedAt: now },
    });
    fileLogger.event("Invite auto-accepted", { userId, tenantId: invite.tenantId, role: invite.role });
  }
  return newlyJoined;
}

async function findValidInvite(inviteToken: string, userEmail: string, db: Prisma.TransactionClient) {
  const invite = await db.tenantInvite.findUnique({ where: { token: inviteToken } });
  if (!invite) {
    throw new ValidationError("Invite is invalid");
  }
  if (invite.acceptedAt) {
    throw new ValidationError("Invite has already been used");
  }
  if (invite.expiresAt < new Date()) {
    throw new ValidationError("Invite has expired");
  }
  if (invite.email.toLowerCase() !== userEmail.toLowerCase()) {
    throw new ForbiddenError("Invite was issued to a different email address");
  }

  return invite;
}

async function consumeInviteForUser(invite: TenantInvite, userId: string, db: Prisma.TransactionClient = prisma): Promise<string> {
  const existing = await db.tenantUser.findUnique({
    where: { tenantId_userId: { tenantId: invite.tenantId, userId } },
  });
  if (!existing) {
    await db.tenantUser.create({
      data: { tenantId: invite.tenantId, userId, role: invite.role },
    });
  }

  await db.tenantInvite.update({
    where: { id: invite.id },
    data: { acceptedAt: new Date() },
  });

  fileLogger.event("Invite accepted", { userId, tenantId: invite.tenantId, role: invite.role });
  return invite.tenantId;
}

// POST /auth/signup
router.post("/signup", validate(schemas.signup), asyncHandler(async (req, res) => {
  const { name, email, password, inviteToken } = req.body as {
    name?: string;
    email: string;
    password: string;
    inviteToken?: string;
  };

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    throw new ConflictError("Email already in use");
  }

  const passwordHash = await bcrypt.hash(password, 10);

  const { user, tenantId, tenantUser } = await prisma.$transaction(async (tx) => {
    // Validate before writing, then keep the account, memberships and invite
    // consumption atomic if any later step fails.
    const invite = inviteToken ? await findValidInvite(inviteToken, email, tx) : null;

    const user = await tx.user.create({
      data: {
        email,
        passwordHash,
        name: name?.trim() ? name.trim() : null,
        isActive: true,
      },
      select: { id: true, email: true, name: true, isActive: true, avatarUrl: true },
    });

    let tenantId = invite ? await consumeInviteForUser(invite, user.id, tx) : null;

    // Auto-join any other tenants that have a pending invite for this email.
    const autoJoined = await consumePendingInvitesForEmail(user.id, user.email, tx);
    if (!tenantId && autoJoined.length > 0) {
      tenantId = autoJoined[0];
    }

    if (!tenantId) {
      // No invites at all: create the user's personal workspace as owner.
      const tenant = await tx.tenant.create({
        data: {
          name: `${user.name ?? "My"} Workspace`,
          tenantUsers: {
            create: { userId: user.id, role: "owner" },
          },
        },
      });
      tenantId = tenant.id;
    }

    const tenantUser = await tx.tenantUser.findUnique({
      where: { tenantId_userId: { tenantId, userId: user.id } },
      select: { role: true },
    });

    return { user, tenantId, tenantUser };
  });

  const token = signToken(user.id);

  fileLogger.event("User signed up", { userId: user.id, email: user.email });
  res.json({ token, user: toAuthUser(user), tenantId, role: tenantUser?.role ?? null });
}));

// POST /auth/invite/accept - authenticated user accepts an invite
router.post(
  "/invite/accept",
  requireAuth,
  validate(schemas.acceptInvite),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = req.userId;
    const { token } = req.body as { token: string };

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true },
    });
    if (!user) {
      throw new NotFoundError("User not found");
    }

    const invite = await findValidInvite(token, user.email, prisma);
    const tenantId = await consumeInviteForUser(invite, user.id);
    res.json({ tenantId });
  })
);

// POST /auth/login
router.post("/login", validate(schemas.login), asyncHandler(async (req, res) => {
  const { email, password } = req.body as {
    email: string;
    password: string;
  };

  const user = await prisma.user.findUnique({ where: { email } });

  if (!user || !user.passwordHash) {
    throw new UnauthorizedError("Invalid email or password");
  }

  if (!user.isActive) {
    throw new ForbiddenError("User account is deactivated");
  }

  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) {
    throw new UnauthorizedError("Invalid email or password");
  }

  // Auto-join any tenants that invited this email since they last logged in.
  await consumePendingInvitesForEmail(user.id, user.email);

  // Get the user's tenant
  const tenantUser = await prisma.tenantUser.findFirst({
    where: { userId: user.id },
    select: { tenantId: true, role: true },
  });

  if (!tenantUser) {
    throw new ValidationError("User has no associated tenant");
  }

  const token = signToken(user.id);

  fileLogger.event("User logged in", { userId: user.id, email: user.email });
  res.json({
    token,
    user: toAuthUser(user),
    tenantId: tenantUser.tenantId,
    role: tenantUser.role,
  });
}));

router.get("/me", requireAuth, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const userId = req.userId;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, name: true, isActive: true, avatarUrl: true },
  });

  if (!user) {
    throw new NotFoundError("User not found");
  }

  // Get the user's tenant
  const tenantUser = await prisma.tenantUser.findFirst({
    where: { userId: user.id },
    select: { tenantId: true, role: true },
  });

  res.json({
    user: toAuthUser(user),
    tenantId: tenantUser?.tenantId ?? null,
    role: tenantUser?.role ?? null,
  });
}));

// PUT /auth/profile - Update user profile
router.put("/profile", requireAuth, validate(schemas.updateProfile), asyncHandler(async (req: AuthenticatedRequest, res) => {
  const userId = req.userId;
  const { name } = req.body as { name?: string };

  const user = await prisma.user.update({
    where: { id: userId },
    data: {
      name: name?.trim() || null,
    },
    select: { id: true, email: true, name: true, isActive: true, avatarUrl: true },
  });

  res.json({
    user: toAuthUser(user),
  });
}));

// POST /auth/avatar - Upload user avatar
router.post("/avatar", requireAuth, avatarUpload.single("avatar"), asyncHandler(async (req: AuthenticatedRequest, res) => {
  const userId = req.userId;

  if (!req.file) {
    throw new ValidationError("No file uploaded");
  }

  // Clean up old avatar files (different extensions)
  const exts = [".jpg", ".jpeg", ".png", ".webp"];
  for (const ext of exts) {
    const oldPath = path.join(avatarDir, `${userId}${ext}`);
    if (oldPath !== req.file.path) {
      fs.unlink(oldPath, () => {}); // ignore errors for non-existent files
    }
  }

  const avatarUrl = `/uploads/avatars/${req.file.filename}`;

  const user = await prisma.user.update({
    where: { id: userId },
    data: { avatarUrl },
    select: { id: true, email: true, name: true, isActive: true, avatarUrl: true },
  });

  res.json({ user: toAuthUser(user) });
}));

// GET /auth/google - Redirect to Google OAuth
router.get("/google", (req, res) => {
  if (!GOOGLE_CLIENT_ID) {
    return res.status(501).json({ error: "Google OAuth not configured" });
  }

  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: GOOGLE_CALLBACK_URL,
    response_type: "code",
    scope: "openid email profile",
    access_type: "offline",
    prompt: "consent",
  });

  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

// GET /auth/google/callback - Handle Google OAuth callback
router.get("/google/callback", async (req, res) => {
  try {
    const { code, error } = req.query;

    if (error) {
      return res.redirect(`${FRONTEND_URL}?error=${encodeURIComponent(error as string)}`);
    }

    if (!code || typeof code !== "string") {
      return res.redirect(`${FRONTEND_URL}?error=missing_code`);
    }

    // Exchange code for tokens
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: GOOGLE_CALLBACK_URL,
        grant_type: "authorization_code",
      }),
    });

    if (!tokenResponse.ok) {
      console.error("Token exchange failed:", await tokenResponse.text());
      return res.redirect(`${FRONTEND_URL}?error=token_exchange_failed`);
    }

    const tokens = await tokenResponse.json() as { access_token: string; refresh_token?: string };

    // Get user info from Google
    const userInfoResponse = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });

    if (!userInfoResponse.ok) {
      return res.redirect(`${FRONTEND_URL}?error=userinfo_failed`);
    }

    const googleUser = await userInfoResponse.json() as {
      id: string;
      email: string;
      name: string;
      picture?: string;
    };

    // Find or create user
    let user = await prisma.user.findFirst({
      where: {
        OR: [
          { googleId: googleUser.id },
          { email: googleUser.email },
        ],
      },
    });

    let tenantId: string | null = null;

    if (user) {
      // Update googleId if not set (user signed up with email first)
      if (!user.googleId) {
        await prisma.user.update({
          where: { id: user.id },
          data: { googleId: googleUser.id },
        });
      }
    } else {
      // Create new user
      user = await prisma.user.create({
        data: {
          email: googleUser.email,
          googleId: googleUser.id,
          name: googleUser.name,
          isActive: true,
        },
      });
    }

    // Auto-join any tenants that have a pending invite for this email.
    const autoJoined = await consumePendingInvitesForEmail(user.id, user.email);

    // Pick an active tenant: prefer an existing membership, fall back to a freshly auto-joined one.
    const tenantUser = await prisma.tenantUser.findFirst({
      where: { userId: user.id },
      select: { tenantId: true },
    });
    if (tenantUser) {
      tenantId = tenantUser.tenantId;
    } else if (autoJoined.length > 0) {
      tenantId = autoJoined[0];
    } else {
      // No existing tenant and no invites: create the user's personal workspace.
      const tenant = await prisma.tenant.create({
        data: {
          name: `${googleUser.name ?? "My"} Workspace`,
          tenantUsers: {
            create: { userId: user.id, role: "owner" },
          },
        },
      });
      tenantId = tenant.id;
    }

    // Generate JWT token
    const token = signToken(user.id);

    fileLogger.event("Google OAuth login", { userId: user.id, email: googleUser.email });

    // Redirect to frontend with token and tenantId
    const params = new URLSearchParams({
      token,
      tenantId,
    });

    res.redirect(`${FRONTEND_URL}?${params.toString()}`);
  } catch (err) {
    console.error("Google OAuth callback error:", err);
    res.redirect(`${FRONTEND_URL}?error=oauth_failed`);
  }
});

// GET /auth/google/status - Check if Google OAuth is configured
router.get("/google/status", (_req, res) => {
  res.json({
    configured: !!GOOGLE_CLIENT_ID && !!GOOGLE_CLIENT_SECRET,
  });
});

// POST /auth/change-password - Change password for the authenticated user
router.post(
  "/change-password",
  requireAuth,
  validate(schemas.changePassword),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = req.userId;
    const { currentPassword, newPassword } = req.body as {
      currentPassword: string;
      newPassword: string;
    };

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true },
    });

    if (!user) {
      throw new NotFoundError("User not found");
    }

    if (!user.passwordHash) {
      // OAuth-only account; no password to verify against.
      throw new ValidationError(
        "This account does not have a password set. Use the password reset flow to create one."
      );
    }

    const ok = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!ok) {
      throw new UnauthorizedError("Current password is incorrect");
    }

    if (currentPassword === newPassword) {
      throw new ValidationError("New password must be different from current password");
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);

    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });

    fileLogger.event("Password changed", { userId: user.id });
    res.json({ message: "Password changed successfully." });
  })
);

// POST /auth/forgot-password - Request password reset
router.post("/forgot-password", validate(schemas.forgotPassword), asyncHandler(async (req, res) => {
  const { email } = req.body as { email: string };

  // Find user by email
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
  });

  // Always return success to prevent email enumeration
  if (!user || !user.passwordHash) {
    // User doesn't exist or is OAuth-only
    res.json({ message: "If an account exists with that email, you will receive a password reset link." });
    return;
  }

  // Generate reset token
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour expiry

  // Delete any existing tokens for this user
  await prisma.passwordResetToken.deleteMany({
    where: { userId: user.id },
  });

  // Create new token
  await prisma.passwordResetToken.create({
    data: {
      token,
      userId: user.id,
      expiresAt,
    },
  });

  if (emailConfigured()) {
    // Sent after responding, so the response time doesn't reveal whether the account exists.
    const message = renderPasswordResetEmail(user.email, user.name, token);
    setImmediate(() => {
      sendEmail(message).catch((error) => {
        console.error(`Password reset email to user ${user.id} failed:`, error instanceof Error ? error.message : error);
      });
    });
  } else {
    // No SMTP configured (local development): print the link instead of emailing it.
    console.log(`\n[PASSWORD RESET] Email isn't configured. Reset link for ${user.email}: ${passwordResetLink(token)}\n`);
  }
  fileLogger.event("Password reset requested", { email });

  res.json({ message: "If an account exists with that email, you will receive a password reset link." });
}));

// POST /auth/reset-password - Reset password with token
router.post("/reset-password", validate(schemas.resetPassword), asyncHandler(async (req, res) => {
  const { token, password } = req.body as { token: string; password: string };

  // Find valid token
  const resetToken = await prisma.passwordResetToken.findUnique({
    where: { token },
    include: { user: true },
  });

  if (!resetToken) {
    throw new ValidationError("Invalid or expired reset token");
  }

  if (resetToken.expiresAt < new Date()) {
    // Token expired - delete it
    await prisma.passwordResetToken.delete({
      where: { id: resetToken.id },
    });
    throw new ValidationError("Reset token has expired. Please request a new one.");
  }

  if (resetToken.usedAt) {
    throw new ValidationError("This reset token has already been used");
  }

  // Hash new password
  const passwordHash = await bcrypt.hash(password, 12);

  // Update password and mark token as used
  await prisma.$transaction([
    prisma.user.update({
      where: { id: resetToken.userId },
      data: { passwordHash },
    }),
    prisma.passwordResetToken.update({
      where: { id: resetToken.id },
      data: { usedAt: new Date() },
    }),
  ]);

  fileLogger.event("Password reset completed", { userId: resetToken.userId });
  res.json({ message: "Password has been reset successfully. You can now log in with your new password." });
}));

export default router;
