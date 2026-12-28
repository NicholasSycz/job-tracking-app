// Optional live local test. Run after building both packages and migrating .env.test.
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const requireApi = createRequire(new URL("../../jobjourney-api/package.json", import.meta.url));
const env = requireApi("dotenv").parse(readFileSync(new URL("../../jobjourney-api/.env.test", import.meta.url)));
const db = new URL(env.DATABASE_URL);
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(db.hostname) && db.pathname.includes("test"));
Object.assign(process.env, { DATABASE_URL: db.href, NODE_ENV: "test", JWT_SECRET: randomUUID() });
const { prisma } = requireApi("./dist/db.js");
const app = requireApi("./dist/app.js").default;
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
const client = new Client({ name: "roundtrip", version: "1" });

async function post(path, body, jwt) {
  const response = await fetch(origin + path, {
    method: "POST", headers: { "Content-Type": "application/json", ...(jwt && { Authorization: "Bearer " + jwt }) },
    body: JSON.stringify(body),
  });
  assert.ok(response.ok, "Unexpected HTTP " + response.status);
  return response.json();
}
async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, name + " failed");
  return result.structuredContent;
}

try {
  const name = "Reviewer-" + randomUUID();
  const { tenantId, token } = await post("/auth/signup", { name, email: name + "@example.org", password: randomUUID() });
  const base = "/api/tenants/" + tenantId + "/integrations";
  const credential = await post(base + "/keys", { name: "Local test", days: 1, canPropose: true }, token);
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["dist/jobjourney-mcp/src/index.js"],
    env: { JOBJOURNEY_ORIGIN: origin, JOBJOURNEY_TOKEN: credential.token } }));
  await client.listTools({});
  const job = { company: "Example", role: "Engineer", link: "https://example.org/jobs/1" };
  const batch = await call("add_application", { job });
  assert.equal(batch.items[0].result, "pending");
  assert.deepEqual((await call("list_applications")).applications, []);
  await post(base + "/batches/" + batch.batchId, { selected: [0] }, token);
  const saved = (await call("search_applications", { query: "Example" })).applications[0];
  assert.equal(saved.status, "INTERESTED");
  assert.equal((await call("get_application", { id: saved.id })).application.role, job.role);
  assert.equal((await call("check_duplicate", job)).match.id, saved.id);
  const bulk = { jobs: [job, { company: job.company, role: "Tester" }] };
  const more = await call("add_applications", bulk);
  await post(base + "/batches/" + more.batchId, { selected: [1] }, token);
  assert.deepEqual((await call("add_applications", bulk)).items.map(i => i.result), ["duplicate", "created"]);
  console.log("All six tools passed against the local JobJourney API.");
} finally {
  await client.close();
  server.close();
  await prisma.$disconnect();
}
