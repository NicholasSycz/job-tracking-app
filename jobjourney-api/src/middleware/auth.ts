import { Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { AuthRequest } from "../types/auth";
import { JWT_SECRET } from "../config";
import { prisma } from "../db";

// HTTP and Socket.IO both consume the expiring session issued by signToken.
export function verifySession(token: string) {
  const payload = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });
  if (typeof payload === "string" || typeof payload.userId !== "string" || !payload.userId.trim() ||
      typeof payload.exp !== "number" || !Number.isSafeInteger(payload.exp)) {
    throw new Error("Invalid session");
  }
  return { userId: payload.userId as string, exp: payload.exp };
}

export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing or invalid Authorization header" });
  }

  try {
    req.userId = verifySession(authHeader.slice("Bearer ".length)).userId;
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
  const user = await prisma.user.findUnique({ where: { id: req.userId }, select: { isActive: true } });
  if (!user?.isActive) return res.status(403).json({ error: "Account unavailable" });
  next();
}
