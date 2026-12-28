import request from "supertest";
import app from "../app";
import * as config from "../config";
import { prisma } from "../db";

jest.mock("nodemailer", () => {
  const sendMail = jest.fn();
  return { __esModule: true, default: { createTransport: jest.fn(() => ({ sendMail })) }, sendMail };
});
const sendMail = (jest.requireMock("nodemailer") as { sendMail: jest.Mock }).sendMail;

const previousSmtp = process.env.SMTP_HOST;
beforeEach(() => {
  process.env.SMTP_HOST = "smtp.example.com";
  sendMail.mockReset().mockResolvedValue({});
});
afterAll(() => {
  if (previousSmtp === undefined) delete process.env.SMTP_HOST; else process.env.SMTP_HOST = previousSmtp;
});

const flush = () => new Promise(resolve => setImmediate(resolve));
const signup = (email: string, name = "Nick Sycz") =>
  request(app).post("/auth/signup").send({ email, password: "password123", name });

it("emails a working reset link to the account's address", async () => {
  await signup("forgetful@example.com");
  const res = await request(app).post("/auth/forgot-password").send({ email: "Forgetful@Example.com" });
  expect(res.status).toBe(200);
  await flush();

  expect(sendMail).toHaveBeenCalledTimes(1);
  const mail = sendMail.mock.calls[0][0];
  const { token } = await prisma.passwordResetToken.findFirstOrThrow({ where: { user: { email: "forgetful@example.com" } } });
  expect(mail.to).toBe("forgetful@example.com");
  expect(mail.subject).toBe("Reset your JobJourney password");
  expect(mail.text).toContain(`/reset-password?token=${token}`);
  expect(mail.html).toContain(`/reset-password?token=${token}`);
  expect(mail.text).toContain("Hi Nick,");

  // The emailed token resets the password once.
  const reset = await request(app).post("/auth/reset-password").send({ token, password: "brand-new-pass" });
  expect(reset.status).toBe(200);
  const login = await request(app).post("/auth/login").send({ email: "forgetful@example.com", password: "brand-new-pass" });
  expect(login.status).toBe(200);
  expect((await request(app).post("/auth/reset-password").send({ token, password: "another-pass" })).status).toBe(400);
});

it("answers the same way for unknown emails and sends nothing", async () => {
  await signup("known@example.com");
  const known = await request(app).post("/auth/forgot-password").send({ email: "known@example.com" });
  const unknown = await request(app).post("/auth/forgot-password").send({ email: "nobody@example.com" });
  await flush();
  expect(unknown.status).toBe(known.status);
  expect(unknown.body).toEqual(known.body);
  expect(sendMail.mock.calls.map(call => call[0].to)).toEqual(["known@example.com"]);
});

it("still responds when the email fails to send", async () => {
  await signup("unlucky@example.com");
  sendMail.mockRejectedValueOnce(new Error("SMTP down"));
  const res = await request(app).post("/auth/forgot-password").send({ email: "unlucky@example.com" });
  await flush();
  expect(res.status).toBe(200);
  expect(sendMail).toHaveBeenCalledTimes(1);
});

it.each(["development", "production"])("limits the no-email reset link fallback in %s", async environment => {
  const development = environment === "development";
  jest.replaceProperty(config, "isDevelopment", development);
  jest.replaceProperty(config, "isProduction", !development);
  delete process.env.SMTP_HOST;
  try {
    await signup("local@example.com");
    const res = await request(app).post("/auth/forgot-password").send({ email: "local@example.com" });
    await flush();
    expect(res.status).toBe(200);
    expect(sendMail).not.toHaveBeenCalled();
    const { token } = await prisma.passwordResetToken.findFirstOrThrow({ where: { user: { email: "local@example.com" } } });
    const output = (console.log as jest.Mock).mock.calls.flat().join(" ");
    if (development) expect(output).toContain(`/reset-password?token=${token}`);
    else expect(output).not.toContain(token);
  } finally {
    jest.restoreAllMocks();
  }
});

it("escapes the account name in the email", async () => {
  await signup("odd@example.com", "<b>Mallory</b>");
  await request(app).post("/auth/forgot-password").send({ email: "odd@example.com" });
  await flush();
  expect(sendMail.mock.calls[0][0].html).toContain("Hi &lt;b&gt;Mallory&lt;/b&gt;,");
});
