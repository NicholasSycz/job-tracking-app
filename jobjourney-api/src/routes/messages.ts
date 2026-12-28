import { Router } from "express";
import { Prisma, TenantRole } from "@prisma/client";
import { prisma } from "../db";
import { requireAuth } from "../middleware/auth";
import { requireTenantMember } from "../middleware/tenantAuth";
import { AuthenticatedRequest, getParam } from "../types/auth";
import { asyncHandler } from "../middleware/errorHandler";
import { ForbiddenError, NotFoundError, ValidationError } from "../utils/errors";
import { validate, schemas } from "../middleware/validate";
import { fileLogger } from "../utils/fileLogger";
import { participants } from "../services/chat";

const router = Router();

router.use(requireAuth);

async function verifyParticipant(conversationId: string, userId: string, tenantId: string) {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, tenantId },
    include: { participants: true },
  });
  if (!conversation) {
    throw new NotFoundError("Conversation not found");
  }
  const me = conversation.participants.find((p) => p.userId === userId);
  if (!me) {
    throw new ForbiddenError("Not a participant in this conversation");
  }
  return { conversation, me };
}

// Participant rows outlive workspace membership. Lock the active pair in a
// consistent order so simultaneous starts and removals cannot race a send.
async function lockMembers(tx: Prisma.TransactionClient, tenantId: string, ids: string[]) {
  const members = await tx.$queryRaw<{ id: string }[]>`
    SELECT m."id" FROM "TenantUser" m
    JOIN "User" u ON u."id" = m."userId" AND u."isActive"
    WHERE m."tenantId" = ${tenantId} AND m."userId" IN (${Prisma.join(ids)})
    ORDER BY m."id" FOR UPDATE OF m
  `;
  if (members.length !== ids.length) throw new ForbiddenError("A participant is no longer in this workspace.");
}

function toMessageResponse(m: {
  id: string;
  conversationId: string;
  senderId: string;
  body: string;
  createdAt: Date;
  deletedAt: Date | null;
}) {
  return {
    id: m.id,
    conversationId: m.conversationId,
    senderId: m.senderId,
    body: m.deletedAt ? "" : m.body,
    createdAt: m.createdAt.toISOString(),
    deletedAt: m.deletedAt?.toISOString() ?? null,
  };
}

// GET /api/tenants/:tenantId/conversations
router.get("/tenants/:tenantId/conversations", requireTenantMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const tenantId = getParam(req.params.tenantId);
  const userId = req.userId;

  const myParticipations = await prisma.conversationParticipant.findMany({
    where: {
      userId,
      conversation: { tenantId },
    },
    include: {
      conversation: {
        include: {
          participants: {
            include: {
              user: {
                select: { id: true, email: true, name: true, avatarUrl: true },
              },
            },
          },
          messages: {
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: 1,
          },
        },
      },
    },
  });

  const conversations = await Promise.all(
    myParticipations.map(async (p) => {
      const otherParticipants = p.conversation.participants
        .filter((cp) => cp.userId !== userId)
        .map((cp) => ({
          id: cp.user.id,
          email: cp.user.email,
          name: cp.user.name,
          avatarUrl: cp.user.avatarUrl,
        }));

      const lastMessage = p.conversation.messages[0];

      const unreadCount = await prisma.message.count({
        where: {
          conversationId: p.conversationId,
          senderId: { not: userId },
          deletedAt: null,
          ...(p.lastReadAt ? { createdAt: { gt: p.lastReadAt } } : {}),
        },
      });

      return {
        id: p.conversation.id,
        tenantId: p.conversation.tenantId,
        otherParticipants,
        lastReadAt: p.lastReadAt?.toISOString() ?? null,
        otherLastReadAt: p.conversation.participants.find(other => other.userId !== userId)?.lastReadAt?.toISOString() ?? null,
        lastMessage: lastMessage
          ? toMessageResponse(lastMessage)
          : null,
        lastMessageAt: p.conversation.lastMessageAt?.toISOString() ?? null,
        unreadCount,
      };
    })
  );

  conversations.sort((a, b) => {
    const ta = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
    const tb = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
    return tb - ta;
  });

  res.json(conversations);
}));

// POST /api/tenants/:tenantId/conversations - find or create 1:1 conversation
router.post(
  "/tenants/:tenantId/conversations",
  requireTenantMember,
  validate(schemas.createConversation),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const tenantId = getParam(req.params.tenantId);
    const userId = req.userId;
    const { recipientUserId } = req.body as { recipientUserId: string };

    if (recipientUserId === userId) {
      throw new ValidationError("Cannot start a conversation with yourself");
    }
    const { conversation, existing } = await prisma.$transaction(async tx => {
      await lockMembers(tx, tenantId, [userId, recipientUserId]);
      const include = {
        participants: { include: { user: { select: { id: true, email: true, name: true, avatarUrl: true } } } },
      } as const;
      const found = await tx.conversation.findFirst({
        where: {
          tenantId,
          AND: [
            { participants: { some: { userId } } },
            { participants: { some: { userId: recipientUserId } } },
            { participants: { every: { userId: { in: [userId, recipientUserId] } } } },
          ],
        },
        orderBy: { createdAt: "asc" },
        include,
      });
      if (found) return { conversation: found, existing: true };
      const created = await tx.conversation.create({
        data: { tenantId, participants: { create: [{ userId }, { userId: recipientUserId }] } },
        include,
      });
      return { conversation: created, existing: false };
    });
    if (!existing) {
      const conversationId = conversation.id;
      fileLogger.event("Conversation created", { userId, tenantId, conversationId, recipientUserId });
      participants(req.app, tenantId, conversation.participants)?.emit("conversation", conversationId);
    }
    const otherParticipants = conversation.participants.filter(p => p.userId !== userId).map(p => p.user);
    res.status(existing ? 200 : 201).json({
      id: conversation.id,
      tenantId: conversation.tenantId,
      otherParticipants,
      lastMessage: null,
      lastMessageAt: conversation.lastMessageAt?.toISOString() ?? null,
      unreadCount: 0,
    });
  })
);

// GET /api/tenants/:tenantId/conversations/:id/messages
router.get(
  "/tenants/:tenantId/conversations/:id/messages",
  requireTenantMember,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const tenantId = getParam(req.params.tenantId);
    const conversationId = getParam(req.params.id);
    const userId = req.userId;

    await verifyParticipant(conversationId, userId, tenantId);

    const { before } = req.query;
    if (before !== undefined && (typeof before !== "string" || !before)) {
      throw new ValidationError("Invalid message cursor");
    }
    const cursor = before ? await prisma.message.findFirst({
      where: { id: before, conversationId },
      select: { id: true, createdAt: true },
    }) : null;
    if (before && !cursor) throw new ValidationError("Invalid message cursor");
    const messages = await prisma.message.findMany({
      where: {
        conversationId,
        ...(cursor && { OR: [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: cursor.id } },
        ] }),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
    });
    res.json(messages.reverse().map(toMessageResponse));
  })
);

// POST /api/tenants/:tenantId/conversations/:id/messages
router.post(
  "/tenants/:tenantId/conversations/:id/messages",
  requireTenantMember,
  validate(schemas.createMessage),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const tenantId = getParam(req.params.tenantId);
    const conversationId = getParam(req.params.id);
    const userId = req.userId;
    const { body } = req.body as { body: string };

    if (!body.trim()) throw new ValidationError("Message cannot be empty");
    const { conversation } = await verifyParticipant(conversationId, userId, tenantId);

    const message = await prisma.$transaction(async tx => {
      await lockMembers(tx, tenantId, conversation.participants.map(p => p.userId));
      const latest = await tx.conversation.findUniqueOrThrow({
        where: { id: conversationId }, select: { lastMessageAt: true },
      });
      // Read receipts use timestamps. Keep each new message strictly after the
      // previous one even on a clock adjustment or two sends in one millisecond.
      const now = new Date(Math.max(Date.now(), (latest.lastMessageAt?.getTime() ?? 0) + 1));
      const created = await tx.message.create({
        data: { conversationId, senderId: userId, body: body.trim(), createdAt: now },
      });
      await tx.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: now } });
      return created;
    });

    const saved = toMessageResponse(message);
    participants(req.app, tenantId, conversation.participants)?.emit("message", saved);
    res.status(201).json(saved);
  })
);

// POST /api/tenants/:tenantId/conversations/:id/read
router.post(
  "/tenants/:tenantId/conversations/:id/read",
  requireTenantMember,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const tenantId = getParam(req.params.tenantId);
    const conversationId = getParam(req.params.id);
    const userId = req.userId;

    const { conversation } = await verifyParticipant(conversationId, userId, tenantId);
    // Only advance through a message the client displayed, never through a newer arrival.
    const messageId = req.body?.messageId;
    if (typeof messageId !== "string" || !messageId) throw new ValidationError("Missing message ID");
    const seen = await prisma.message.findFirst({
      where: { id: messageId, conversationId, senderId: { not: userId }, deletedAt: null },
      select: { createdAt: true },
    });
    if (!seen) throw new NotFoundError("Message not found");
    const { count } = await prisma.conversationParticipant.updateMany({
      where: { conversationId, userId, OR: [{ lastReadAt: null }, { lastReadAt: { lt: seen.createdAt } }] },
      data: { lastReadAt: seen.createdAt },
    });
    if (count) participants(req.app, tenantId, conversation.participants)?.emit("read", {
      conversationId, userId, lastReadAt: seen.createdAt.toISOString(),
    });
    res.json({ success: true });
  })
);

// DELETE /api/tenants/:tenantId/messages/:id - soft-delete own message (or any message if owner)
router.delete(
  "/tenants/:tenantId/messages/:id",
  requireTenantMember,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const tenantId = getParam(req.params.tenantId);
    const id = getParam(req.params.id);
    const userId = req.userId;

    const message = await prisma.message.findFirst({
      where: {
        id,
        conversation: { tenantId },
      },
      include: { conversation: { select: { participants: { select: { userId: true } } } } },
    });
    if (!message) {
      throw new NotFoundError("Message not found");
    }
    if (message.senderId !== userId && req.tenantRole !== TenantRole.owner) {
      throw new ForbiddenError("You can only delete your own messages");
    }
    if (message.deletedAt) {
      res.status(204).send();
      return;
    }

    const deleted = await prisma.message.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    participants(req.app, tenantId, message.conversation.participants)?.emit("message", toMessageResponse(deleted));

    fileLogger.event("Message deleted", { userId, tenantId, messageId: id });
    res.status(204).send();
  })
);

// GET /api/tenants/:tenantId/messages/unread-count
router.get(
  "/tenants/:tenantId/messages/unread-count",
  requireTenantMember,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const tenantId = getParam(req.params.tenantId);
    const userId = req.userId;

    const participations = await prisma.conversationParticipant.findMany({
      where: {
        userId,
        conversation: { tenantId },
      },
      select: { conversationId: true, lastReadAt: true },
    });

    if (participations.length === 0) {
      res.json({ count: 0 });
      return;
    }

    // Single query: count all unread messages across all conversations at once
    const result = await prisma.$queryRaw<[{ count: bigint }]>`
      SELECT COUNT(*) AS count
      FROM "Message" m
      INNER JOIN "ConversationParticipant" cp
        ON cp."conversationId" = m."conversationId" AND cp."userId" = ${userId}
      INNER JOIN "Conversation" c
        ON c."id" = m."conversationId" AND c."tenantId" = ${tenantId}
      WHERE m."senderId" != ${userId}
        AND m."deletedAt" IS NULL
        AND (cp."lastReadAt" IS NULL OR m."createdAt" > cp."lastReadAt")
    `;

    res.json({ count: Number(result[0].count) });
  })
);

export default router;
