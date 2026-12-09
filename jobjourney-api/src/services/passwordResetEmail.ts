import { FRONTEND_URL } from "../config";
import { EmailMessage } from "./email";

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export function passwordResetLink(token: string) {
  return `${FRONTEND_URL}/reset-password?token=${token}`;
}

/** The email with a one-hour password reset link. */
export function renderPasswordResetEmail(to: string, name: string | null, token: string): EmailMessage {
  const link = passwordResetLink(token);
  const greeting = name ? `Hi ${name.split(" ")[0]},` : "Hi,";
  const font = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
  return {
    to,
    subject: "Reset your JobJourney password",
    text: [
      greeting,
      "",
      "Someone (hopefully you) asked to reset the password for your JobJourney account.",
      "Open this link within the next hour to choose a new password:",
      "",
      link,
      "",
      "If you didn't ask for this, you can ignore this email. Your password won't change.",
    ].join("\n"),
    html: `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reset your JobJourney password</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f5f9;padding:24px 12px;"><tr><td align="center">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#ffffff;border-radius:16px;padding:28px;">
      <tr><td>
        <div style="${font}font-size:13px;font-weight:700;color:#059669;letter-spacing:.04em;">JobJourney</div>
        <h1 style="${font}font-size:22px;color:#0f172a;margin:6px 0 16px;">Reset your password</h1>
        <p style="${font}font-size:15px;line-height:1.55;color:#334155;margin:0 0 12px;">${escapeHtml(greeting)}</p>
        <p style="${font}font-size:15px;line-height:1.55;color:#334155;margin:0 0 22px;">Someone (hopefully you) asked to reset the password for your JobJourney account. This link works for the next hour.</p>
        <p style="margin:0 0 22px;"><a href="${escapeHtml(link)}" style="${font}display:inline-block;background:#059669;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:12px 22px;border-radius:12px;">Choose a new password</a></p>
        <p style="${font}font-size:13px;line-height:1.5;color:#64748b;margin:0 0 6px;">If the button doesn't work, paste this into your browser:</p>
        <p style="${font}font-size:13px;line-height:1.5;color:#475569;margin:0 0 22px;word-break:break-all;">${escapeHtml(link)}</p>
        <p style="${font}font-size:13px;line-height:1.5;color:#64748b;margin:0;">If you didn't ask for this, ignore this email. Your password won't change.</p>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`,
  };
}
