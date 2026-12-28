import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../db";
import { ForbiddenError, NotFoundError, UnauthorizedError } from "../../utils/errors";

export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const memberFields = { id: true, tenantId: true, userId: true,
  user: { select: { isActive: true, timeZone: true } } } as const;
export type Member = Prisma.TenantUserGetPayload<{ select: typeof memberFields }>;
export type Actor = { member: Member; keyId: string | null; requestId: string };

export async function dashboardMember(tenantId: string, userId: string) {
  const row = await prisma.tenantUser.findUnique({ where: { tenantId_userId: { tenantId, userId } }, select: memberFields });
  if (!row?.user.isActive) throw new ForbiddenError("Access denied to this workspace.");
  return row;
}

export async function authenticate(header?: string) {
  const token = header?.match(/^Bearer (jj_[A-Za-z0-9_-]{43})$/)?.[1];
  const key = token && await prisma.integrationKey.findUnique({ where: { digest: digest(token) },
    select: { id: true, canPropose: true, expiresAt: true, revokedAt: true, membership: { select: memberFields } } });
  if (!key || key.revokedAt || key.expiresAt <= new Date() || !key.membership.user.isActive)
    throw new UnauthorizedError("Invalid or expired integration credential.");
  return key;
}

export async function audit(tx: Prisma.TransactionClient, actor: Actor, operation: string, result: string, jobId?: string) {
  await tx.integrationEvent.create({ data: { membershipId: actor.member.id, keyId: actor.keyId,
    requestId: actor.requestId, operation, result, jobId } });
}

export const keyFields = { id: true, name: true, canPropose: true, createdAt: true,
  expiresAt: true, revokedAt: true, lastUsedAt: true } as const;

export async function changeKey(actor: Actor, options: { name: string; canPropose: boolean; days: number } | null, oldId?: string) {
  const membershipId = actor.member.id;
  return prisma.$transaction(async tx => {
    if (oldId) {
      const removed = await tx.integrationKey.updateMany({ where: { id: oldId, membershipId, revokedAt: null },
        data: { revokedAt: new Date() } });
      if (!removed.count) throw new NotFoundError();
      await audit(tx, { ...actor, keyId: oldId }, "revoke", "revoked");
    }
    if (!options) return { revoked: true };
    const token = "jj_" + randomBytes(32).toString("base64url");
    const credential = await tx.integrationKey.create({ data: { membershipId, name: options.name,
      canPropose: options.canPropose, digest: digest(token), expiresAt: new Date(Date.now() + options.days * 86400000) },
      select: keyFields });
    await audit(tx, { ...actor, keyId: credential.id }, oldId ? "rotate" : "issue", "created");
    return { token, credential };
  });
}
