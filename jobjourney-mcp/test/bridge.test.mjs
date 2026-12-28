import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

test("stdio discovery, validated tools, safe upstream requests and error handling", async t => {
  const token = "jj_" + "a".repeat(43);
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push({ method: req.method, path: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
    res.setHeader("Content-Type", "application/json");
    if (req.url.endsWith("search_applications")) return res.end(JSON.stringify({ applications: [], nextOffset: null }));
    if (req.url.endsWith("add_application")) return res.end(JSON.stringify({
      batchId: "review", reviewUrl: "http://localhost:3000/?view=settings&review=review",
      expiresAt: new Date().toISOString(), items: [{ index: 0, result: "pending" }],
    }));
    if (req.url.endsWith("list_applications")) return res.end(JSON.stringify({ applications: [], secret: token }));
    if (req.url.endsWith("check_duplicate")) res.writeHead(307, { Location: "/unexpected" });
    else res.writeHead(403);
    res.end(token);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const client = new Client({ name: "test", version: "1" });
  const env = { JOBJOURNEY_ORIGIN: "http://127.0.0.1:" + server.address().port, JOBJOURNEY_TOKEN: token };
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["dist/jobjourney-mcp/src/index.js"], env }));
  t.after(() => client.close());
  const { tools } = await client.listTools({});
  assert.deepEqual(tools.map(t => t.name).sort(), ["add_application", "add_applications", "check_duplicate",
    "get_application", "list_applications", "search_applications"]);
  assert.ok(tools.every(tool => tool.description && tool.inputSchema && tool.outputSchema));
  const call = (name, args) => client.callTool({ name, arguments: args });
  const search = await call("search_applications", { query: "Engineering", limit: 3 });
  assert.deepEqual(search.structuredContent, { applications: [], nextOffset: null });
  assert.deepEqual(requests[0], { method: "POST", path: "/api/integrations/tools/search_applications",
    auth: "Bearer " + token, body: { query: "Engineering", limit: 3 } });
  const job = { company: "Example", role: "Engineer" };
  const result = await call("add_application", { job });
  assert.equal(result.structuredContent.items[0].result, "pending");
  const invalid = await call("add_application", { job: { ...job, status: "APPLIED" } }).catch(e => ({ isError: true, message: e.message }));
  assert.equal(invalid.isError, true);
  assert.equal(requests.length, 2);
  for (const [name, input] of [["list_applications", {}], ["check_duplicate", job], ["add_applications", { jobs: [job] }]]) {
    const response = await call(name, input);
    assert.equal(response.isError, true);
    assert.ok(!JSON.stringify(response).includes(token));
  }
  assert.equal(requests.length, 5);
});
