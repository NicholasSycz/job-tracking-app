import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { AppError } from "../../utils/errors";

export function keyReady() {
  return Buffer.from(process.env.ASSISTANT_ENCRYPTION_KEY || "", "base64").length === 32;
}

// Bind open tabs to this particular connection without revealing the encrypted key.
export function connectionId(credential?: string | null, tavilyCredential?: string | null) {
  if (!credential) return null;
  const hash = createHash("sha256").update(credential);
  if (tavilyCredential) hash.update(":").update(tavilyCredential);
  return hash.digest("base64url");
}

function masterKey() {
  if (!keyReady()) throw new AppError("The server needs an assistant encryption key.", 503, "ASSISTANT_SETUP");
  return Buffer.from(process.env.ASSISTANT_ENCRYPTION_KEY!, "base64");
}

export function seal(apiKey: string, membershipId: string, provider: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey(), iv);
  cipher.setAAD(Buffer.from(membershipId + ":" + provider));
  const data = Buffer.concat([cipher.update(apiKey, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

export function unseal({ credential, membershipId, provider }: {
  credential: string | null; membershipId: string; provider: string;
}) {
  if (!credential) throw new AppError("Connect an AI provider first.", 400, "ASSISTANT_DISCONNECTED");
  const key = masterKey();
  try {
    const data = Buffer.from(credential, "base64");
    const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
    cipher.setAAD(Buffer.from(membershipId + ":" + provider));
    cipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString("utf8");
  } catch {
    throw new AppError("Reconnect your AI provider to renew the saved key.", 400, "ASSISTANT_KEY");
  }
}
