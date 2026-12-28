import { createHash, randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import { GOOGLE_CALLBACK_URL, isProduction } from "../config";

const random = () => randomBytes(32).toString("base64url");
const secure = isProduction || GOOGLE_CALLBACK_URL.startsWith("https://");
const cookieName = secure ? "__Host-jj_google" : "jj_google";
const options = { httpOnly: true, sameSite: "lax", secure, path: "/" } as const;

// Only this server generates these base64url cookies. Reject ambiguous values.
function takeCookie(req: Request, res: Response) {
  const entries = req.headers.cookie?.split(";").map(s => s.trim()).filter(s => s.startsWith(cookieName + "="));
  res.clearCookie(cookieName, options);
  return entries?.length === 1 ? entries[0].slice(cookieName.length + 1) : undefined;
}

export function startGoogleLogin(res: Response) {
  const state = random();
  const verifier = random();
  res.cookie(cookieName, state + "." + verifier, { ...options, maxAge: 600000 });
  return { state, code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url") };
}

export function googleVerifier(req: Request, res: Response) {
  const cookie = takeCookie(req, res);
  if (!cookie || !/^[\w-]{43}\.[\w-]{43}$/.test(cookie)) return null;
  const [state, verifier] = cookie.split(".");
  return req.query.state === state ? verifier : null;
}

// A single API process serves the private installation. Keep a one-use handoff
// in memory so neither the session JWT nor an exchange code travels in the URL.
const handoffs = new Map<string, { userId: string; expires: number }>();
export function completeGoogleLogin(res: Response, userId: string) {
  const key = random();
  handoffs.set(key, { userId, expires: Date.now() + 60000 });
  setTimeout(() => handoffs.delete(key), 60000).unref();
  res.cookie(cookieName, key, { ...options, maxAge: 60000 });
}

export function takeGoogleLogin(req: Request, res: Response) {
  const key = takeCookie(req, res);
  if (!key) return null;
  const entry = handoffs.get(key);
  handoffs.delete(key);
  return entry && entry.expires > Date.now() ? entry.userId : null;
}
