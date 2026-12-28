import { createHash } from "node:crypto";
import request from "supertest";
import app from "../app";
import * as config from "../config";
import { prisma } from "../db";

const origin = new URL(config.FRONTEND_URL).origin;
const profile = { email: "signed-in@example.com", email_verified: true, sub: "google-subject", name: "Test User" };
const callback = "/auth/google/callback";

beforeEach(() => {
  jest.replaceProperty(config, "GOOGLE_CLIENT_ID", "test-client");
  jest.replaceProperty(config, "GOOGLE_CLIENT_SECRET", "test-secret");
  jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected network call"));
});
afterEach(() => jest.restoreAllMocks());

async function begin() {
  const response = await request(app).get("/auth/google").expect(302);
  const cookie = response.get("Set-Cookie")![0];
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("SameSite=Lax");
  const params = new URL(response.get("Location")!).searchParams;
  expect(params.get("code_challenge_method")).toBe("S256");
  return { cookie: cookie.split(";")[0], state: params.get("state")!, challenge: params.get("code_challenge") };
}

async function finish(data = profile) {
  const login = await begin();
  const provider = jest.mocked(globalThis.fetch);
  provider.mockResolvedValueOnce(Response.json({ access_token: "test-google-token" }))
    .mockResolvedValueOnce(Response.json(data));
  const response = await request(app).get(callback).set("Cookie", login.cookie)
    .query({ code: "test-code", state: login.state }).expect(302);
  const params = provider.mock.calls[0][1]!.body as URLSearchParams;
  expect(createHash("sha256").update(params.get("code_verifier")!).digest("base64url")).toBe(login.challenge);
  return response;
}

it("rejects a missing or mismatched browser state before contacting Google", async () => {
  const first = await begin();
  const other = await begin();
  for (const cookie of ["", other.cookie]) {
    const res = await request(app).get(callback).set("Cookie", cookie)
      .query({ code: "test-code", state: first.state }).expect(302);
    expect(res.get("Location")).toContain("error=oauth_failed");
  }
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

it("keeps the JWT out of redirects and exchanges a browser handoff exactly once", async () => {
  const redirect = await finish();
  expect(redirect.get("Location")).toBe(config.FRONTEND_URL + "?google=complete");
  expect(redirect.get("Cache-Control")).toBe("no-store");
  const cookie = redirect.get("Set-Cookie")!.pop()!.split(";")[0];
  const redeem = () => request(app).post("/auth/google/session").set("Origin", origin);
  await redeem().expect(401);
  await redeem().set("Cookie", cookie).set("Origin", "https://other.example").expect(403);
  const session = await redeem().set("Cookie", cookie).expect(200);
  expect(session.get("Cache-Control")).toBe("no-store");
  await redeem().set("Cookie", cookie).expect(401);
  const me = () => request(app).get("/auth/me").set("Authorization", "Bearer " + session.body.token);
  const account = (await me().expect(200)).body;
  expect(account.user.email).toBe(profile.email);
  expect(account.tenantId).toBe(session.body.tenantId);
  await prisma.user.update({ where: { id: account.user.id }, data: { isActive: false } });
  await me().expect(403);
});

it.each(["unverified", "disabled", "already linked"])("refuses an %s Google account match", async reason => {
  const user = await prisma.user.create({ data: {
    email: profile.email, isActive: reason !== "disabled", googleId: reason === "already linked" ? "other" : null,
  } });
  const response = await finish({ ...profile, email_verified: reason !== "unverified" });
  expect(response.get("Location")).toContain("error=oauth_failed");
  expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).googleId).toBe(user.googleId);
  expect(await prisma.tenantUser.count()).toBe(0);
});
