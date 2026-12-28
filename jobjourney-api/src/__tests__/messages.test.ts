import { AddressInfo } from "node:net";
import request from "supertest";
import { io, Socket } from "socket.io-client";
import jwt from "jsonwebtoken";
import app from "../app";
import { prisma } from "../db";
import { JWT_SECRET } from "../config";
import { createChatServer } from "../services/chat";

const server = createChatServer(app);
let origin: string;
const sockets: Socket[] = [];
let tenantId: string;
let base: string;
let conversationId: string;

beforeAll(async () => {
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
});

beforeEach(async () => {
  const tenant = await prisma.tenant.create({
    data: {
      name: "Chat",
      tenantUsers: {
        create: ["a", "b", "c"].map(id => ({
          role: id === "a" ? "owner" : "member",
          user: { create: { id, email: id + "@example.test" } },
        })),
      },
    },
  });
  tenantId = tenant.id;
  const chat = await prisma.conversation.create({
    data: { tenantId, participants: { create: [{ userId: "a" }, { userId: "b" }] } },
  });
  conversationId = chat.id;
  base = "/api/tenants/" + tenantId;
});

afterEach(() => { sockets.splice(0).forEach(socket => socket.disconnect()); });
afterAll(async () => { await app.locals.chat.close(); });

const token = (userId: string) => jwt.sign({ userId }, JWT_SECRET, { expiresIn: "5m" });
const auth = (id: string) => ({ Authorization: "Bearer " + token(id) });
const thread = () => base + "/conversations/" + conversationId;
const messages = () => thread() + "/messages";

function once(socket: Socket, event: string) {
  return new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Missing " + event)), 3000);
    socket.once(event, data => { clearTimeout(timer); resolve(data); });
  });
}

function client(id: string, workspace = tenantId, transport = "websocket") {
  const socket = io(origin, {
    path: "/api/socket.io", transports: [transport], autoConnect: false,
    reconnection: false, auth: { token: token(id), tenantId: workspace },
  });
  sockets.push(socket);
  return socket;
}

async function connect(socket: Socket) {
  const ready = once(socket, "presence");
  socket.connect();
  return ready;
}

test("rejects invalid sessions and sockets for another workspace", async () => {
  const invalid = client("a");
  invalid.auth = { token: "invalid", tenantId };
  for (const socket of [invalid, client("a", "other-workspace")]) {
    const error = once(socket, "connect_error");
    socket.connect();
    expect((await error).message).toBe("Chat authentication failed");
  }
});

test("simultaneous starts by both members create only one direct thread", async () => {
  const start = (from: string, to: string) => request(app).post(base + "/conversations")
    .set(auth(from)).send({ recipientUserId: to });
  const requests = await Promise.all([start("a", "c"), start("c", "a"), start("c", "a"), start("a", "c")]);
  expect(requests.map(r => r.status).sort()).toEqual([200, 200, 200, 201]);
  expect(new Set(requests.map(r => r.body.id)).size).toBe(1);
});

test("messages after a read receipt stay unread even when the clock repeats", async () => {
  const createdAt = new Date(Date.now() + 60000);
  const previous = await prisma.message.create({ data: { body: "Earlier", senderId: "a", conversationId, createdAt } });
  await prisma.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: createdAt } });
  await request(app).post(thread() + "/read").set(auth("b")).send({ messageId: previous.id }).expect(200);
  const sent = await request(app).post(messages()).set(auth("a")).send({ body: "Later" }).expect(201);
  expect(Date.parse(sent.body.createdAt)).toBeGreaterThan(createdAt.getTime());
  await request(app).get(base + "/messages/unread-count").set(auth("b")).expect(200, { count: 1 });
});

test("removed members retain no live access and their old thread rejects new messages", async () => {
  await request(app).delete(base + "/members/b").set(auth("a")).expect(204);
  await request(app).post(messages()).set(auth("a")).send({ body: "Are you still there?" }).expect(403);
  await request(app).get(messages()).set(auth("b")).expect(403);
  expect(await prisma.message.count()).toBe(0);
});

test("a second tab stays online and polling clients recover the latest messages on reconnect", async () => {
  const a = client("a");
  const b = client("b", tenantId, "polling");
  const tab = client("b");
  await connect(a);
  await connect(b);
  await connect(tab);
  const offline = once(a, "presence");
  b.disconnect();
  const live = once(tab, "message");
  await request(app).post(messages()).set(auth("a")).send({ body: "Still here" }).expect(201);
  expect(await live).toMatchObject({ body: "Still here" });
  tab.disconnect();
  expect(await offline).toEqual(["a"]);
  await request(app).post(messages()).set(auth("a")).send({ body: "While offline" }).expect(201);
  await connect(b);
  const history = await request(app).get(messages()).set(auth("b")).expect(200);
  expect(history.body[1].body).toBe("While offline");
  const next = once(b, "message");
  await request(app).post(messages()).set(auth("a")).send({ body: "Welcome back" }).expect(201);
  expect(await next).toMatchObject({ body: "Welcome back" });
});

test("delivers only to participants, syncs read receipts, and disconnects removed users", async () => {
  const a = client("a"), b = client("b"), c = client("c");
  await connect(a);
  expect(await connect(b)).toEqual(expect.arrayContaining(["a", "b"]));
  await connect(c);
  const unrelated = jest.fn();
  c.on("message", unrelated).on("typing", unrelated).on("read", unrelated);
  const typing = once(b, "typing");
  a.emit("typing", conversationId, true);
  expect(await typing).toMatchObject({ conversationId, userId: "a", active: true });
  const incoming = once(b, "message");
  const sent = await request(app).post(messages()).set(auth("a")).send({ body: "Hello" }).expect(201);
  expect(await incoming).toEqual(sent.body);
  const receipt = once(a, "read");
  await request(app).post(thread() + "/read").set(auth("b")).send({ messageId: sent.body.id }).expect(200);
  expect(await receipt).toEqual({ userId: "b", conversationId, lastReadAt: sent.body.createdAt });
  const removed = once(b, "message");
  await request(app).delete(base + "/messages/" + sent.body.id).set(auth("a")).expect(204);
  expect(await removed).toMatchObject({ id: sent.body.id, deletedAt: expect.any(String), body: "" });
  await request(app).get(messages()).set(auth("c")).expect(403);
  expect(unrelated).not.toHaveBeenCalled();
  const disconnected = once(b, "disconnect");
  await request(app).delete(base + "/members/b").set(auth("a")).expect(204);
  expect(await disconnected).toBe("io server disconnect");
  const error = once(b, "connect_error");
  b.connect();
  expect((await error).message).toBe("Chat authentication failed");
});

test("history starts with the newest page and avoids duplicates across timestamp ties", async () => {
  await prisma.message.createMany({ data: Array.from({ length: 101 }, (_, i) => ({
    id: String(i).padStart(3, "0"), senderId: "a", conversationId, body: "Message " + i,
    createdAt: new Date(1700000000000 + Math.floor(i / 2)),
  })) });
  const get = (query = "") => request(app).get(messages() + query).set(auth("b")).expect(200);
  const latest = (await get()).body;
  expect(latest).toHaveLength(50);
  expect(latest[49].id).toBe("100");
  const earlier = (await get("?before=" + latest[0].id)).body;
  const oldest = (await get("?before=" + earlier[0].id)).body;
  expect([...oldest, ...earlier, ...latest].map(m => Number(m.id))).toEqual(Array.from({length:101}, (_,i) => i));
  await request(app).get(messages() + "?before=missing").set(auth("a")).expect(400);
  for (const messageId of ["099", "010"]) {
    await request(app).post(thread() + "/read").set(auth("b")).send({ messageId }).expect(200);
  }
  const unread = await request(app).get(base + "/messages/unread-count").set(auth("b")).expect(200);
  expect(unread.body.count).toBe(1);
  await request(app).post(messages()).set(auth("b")).send({ body: "  " }).expect(400);
});
