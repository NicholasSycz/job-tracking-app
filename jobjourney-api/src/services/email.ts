import nodemailer, { Transporter } from "nodemailer";
import { getSmtpConfig } from "../config";

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
}

let cached: { key: string; transport: Transporter } | null = null;

function transport() {
  const smtp = getSmtpConfig();
  if (!smtp) return null;
  const key = JSON.stringify(smtp);
  if (cached?.key !== key) {
    cached = {
      key,
      transport: nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        ...(smtp.user ? { auth: { user: smtp.user, pass: smtp.pass } } : {}),
      }),
    };
  }
  return { transport: cached.transport, from: smtp.from };
}

export function emailConfigured() {
  return getSmtpConfig() !== null;
}

/** Sends one email. Throws if SMTP isn't configured or the server rejects it. */
export async function sendEmail(message: EmailMessage) {
  const mailer = transport();
  if (!mailer) throw new Error("Email is not configured (set SMTP_HOST)");
  await mailer.transport.sendMail({ from: `JobJourney <${mailer.from}>`, ...message });
}
