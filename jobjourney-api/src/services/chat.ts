import type { Application, Express } from "express";
import { createServer } from "node:http";
import jwt from "jsonwebtoken";
import { Server } from "socket.io";
import { isOriginAllowed, JWT_SECRET } from "../config";
import { prisma } from "../db";

interface Session {
  tenantId: string;
  userId: string;
  expiresAt: number;
}

interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  body: string;
  createdAt: string;
  deletedAt: string | null;
}

interface ChatEvents {
  "assistant:finished": () => void;
  message: (message: ChatMessage) => void;
  conversation: (id: string) => void;
  read: (data: { conversationId: string; userId: string; lastReadAt: string }) => void;
  typing: (data: { conversationId: string; userId: string; active: boolean }) => void;
  presence: (ids: string[]) => void;
}

type ChatServer = Server<{ typing: (id: string, active: boolean) => void }, ChatEvents, {}, Session>;
const userRoom = (tenantId: string, userId: string) => JSON.stringify([tenantId, userId]);

// Only the server can choose recipients. REST handlers publish after committing.
export function participants(app: Application, tenantId: string, members: { userId: string }[]) {
  if (!members.length) return;
  const io: ChatServer | undefined = app.locals.chat;
  return io?.to(members.map(m => userRoom(tenantId, m.userId)));
}

export function disconnectMember(app: Application, tenantId: string, userId: string) {
  const io: ChatServer | undefined = app.locals.chat;
  io?.in(userRoom(tenantId, userId)).disconnectSockets(true);
}

export function createChatServer(app: Express) {
  const http = createServer(app);
  const io: ChatServer = new Server(http, {
    path: "/api/socket.io",
    serveClient: false,
    maxHttpBufferSize: 16384,
    cors: { origin: (origin, done) => done(null, !origin || isOriginAllowed(origin)) },
    allowRequest: (req, done) => done(null, !req.headers.origin || isOriginAllowed(req.headers.origin)),
  });
  app.locals.chat = io;
  io.use(async (socket, next) => {
    try {
      const { token, tenantId } = socket.handshake.auth;
      if (typeof token !== "string" || typeof tenantId !== "string" || !tenantId) throw Error();
      const payload = jwt.verify(token, JWT_SECRET);
      if (typeof payload === "string" || typeof payload.userId !== "string" || !payload.exp) throw Error();
      const userId = payload.userId;
      const member = await prisma.tenantUser.findUnique({
        where: { tenantId_userId: { tenantId, userId } },
        select: { user: { select: { isActive: true } } },
      });
      if (!member?.user.isActive) throw Error();
      socket.data = { tenantId, userId, expiresAt: payload.exp * 1000 };
      next();
    } catch {
      next(new Error("Chat authentication failed"));
    }
  });

  // A user remains online until their last tab disconnects.
  const online = new Map<string, Set<string>>();
  io.on("connection", socket => {
    const { tenantId, userId, expiresAt } = socket.data;
    const expires = setTimeout(() => socket.disconnect(true), Math.max(0, expiresAt - Date.now()));
    const room = userRoom(tenantId, userId);
    const workspace = "workspace:" + tenantId;
    socket.join([room, workspace]);
    const users = online.get(tenantId) ?? new Set<string>();
    online.set(tenantId, users);
    if (!users.has(userId)) {
      users.add(userId);
      io.to(workspace).emit("presence", [...users]);
    } else {
      socket.emit("presence", [...users]);
    }
    socket.on("disconnect", () => {
      clearTimeout(expires);
      if (io.sockets.adapter.rooms.has(room)) return;
      users.delete(userId);
      if (!users.size) online.delete(tenantId);
      else io.to(workspace).emit("presence", [...users]);
    });

    let nextTyping = 0;
    socket.on("typing", async (conversationId, active) => {
      if (typeof conversationId !== "string" || conversationId.length > 100 || typeof active !== "boolean") return;
      if (Date.now() < nextTyping) return;
      nextTyping = Date.now() + 250;
      try {
        const conversation = await prisma.conversation.findFirst({
          where: { id: conversationId, tenantId, participants: { some: { userId } } },
          select: { participants: { where: { userId: { not: userId } }, select: { userId: true } } },
        });
        if (socket.connected && conversation?.participants.length) {
          participants(app, tenantId, conversation.participants)?.emit("typing", { conversationId, userId, active });
        }
      } catch {
        // Typing is ephemeral. Clients expire it automatically.
      }
    });
  });
  return http;
}
