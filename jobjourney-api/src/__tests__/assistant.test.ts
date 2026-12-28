import { randomBytes } from "node:crypto";
import request from "supertest";
import app from "../app";
import { prisma } from "../db";
import { runAssistantCycle } from "../services/assistant/search";
import { localDateTime } from "../utils/timeZone";

const apiKey = "sk-fake-never-sent";
const groqKey = "gsk_fake-never-sent";
const tavilyKey = "tvly-fake-never-sent";
const plan = {
  role: "Engineer", location: "Tokyo", preferences: "Hybrid", enabled: false,
  timeZone: "Asia/Tokyo", minute: 540, days: [1, 2, 3, 4, 5], maxResults: 5,
};
const job = {
  company: "Acme", role: "Engineer", location: "Tokyo", salary: "$120k - $150k",
  link: "https://jobs.example.com/jobs/123", description: "Build dashboards",
};
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
const groqReply = (content: string, finish_reason = "stop") => response({
  choices: [{ finish_reason, message: { content, reasoning: "Private reasoning" } }],
});
const tavilyResults = () => response({ results: [
  { url: "http://127.0.0.1/private", title: "Invalid source" },
  { url: job.link + "?utm_source=test", title: job.role, content: job.company + " is hiring in Tokyo." },
  { url: job.link, title: "Same source" },
  { url: "https://jobs.example.com/careers", title: "Generic careers page" },
] });
const openAI = () => response({
  status: "completed",
  output: [
    { type: "web_search_call", status: "completed", action: { sources: [
      { url: job.link + "?utm_source=web" }, { url: "https://jobs.example.com/jobs/search?q=dev" },
      { url: "https://127.0.0.1/job/1" }, { url: job.link + "4" },
    ] } },
    { type: "message", content: [{ type: "output_text", text: JSON.stringify([
      job, { ...job, role: "Different", link: job.link + "/" },
      { ...job, company: "ACME ", link: job.link + "4" },
      { ...job, company: "Invented", link: "https://fake.example.com/jobs/333" },
      { ...job, company: "Private", link: "https://127.0.0.1/job/1" },
      { ...job, company: "Board", link: "https://jobs.example.com/jobs/search?q=dev" },
    ]) + " [1](https://jobs.example.com)" }] },
  ],
});

describe("JobJourney assistant", () => {
  let auth: { Authorization: string };
  let base: string;
  let tenantId: string;
  let connectionId: string | null;
  let planVersion: string | null;
  let provider: jest.SpiedFunction<typeof fetch>;
  const originalKey = process.env.ASSISTANT_ENCRYPTION_KEY;
  const originalModel = process.env.OPENAI_ASSISTANT_MODEL;
  const originalGroqModel = process.env.GROQ_ASSISTANT_MODEL;
  const signup = async (name: string) => (await request(app).post("/auth/signup")
    .send({ name, email: name + "@example.com", password: "password123" })).body;
  const connect = (name = "openai", model?: string) => request(app).put(base + "/connection").set(auth)
    .send({ provider: name, apiKey, connectionId, model }).expect(res => {
      connectionId = res.body.connectionId;
      planVersion = res.body.planVersion;
    });
  const changeModel = (model: string, expectedModel = "gpt-5.4-mini") => request(app).put(base + "/model").set(auth)
    .send({ connectionId, planVersion, model, expectedModel });
  const groqConnection = (keys: { apiKey?: string; tavilyApiKey?: string }) => request(app).put(base + "/connection").set(auth)
    .send({ provider: "groq", connectionId, ...keys }).expect(res => {
      if (res.ok) { connectionId = res.body.connectionId; planVersion = res.body.planVersion; }
    });
  const configure = (data = plan) => request(app).put(base + "/settings").set(auth)
    .send({ ...data, connectionId, planVersion }).expect(res => { if (res.ok) planVersion = res.body.planVersion; });
  const search = () => request(app).post(base + "/search").set(auth).send({ connectionId, planVersion });
  const status = () => request(app).get(base).set(auth);

  beforeEach(async () => {
    connectionId = null;
    planVersion = null;
    process.env.ASSISTANT_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    delete process.env.OPENAI_ASSISTANT_MODEL;
    delete process.env.GROQ_ASSISTANT_MODEL;
    provider = jest.spyOn(global, "fetch").mockRejectedValue(new Error("Unexpected provider request"));
    const user = await signup("Owner");
    tenantId = user.tenantId;
    base = "/api/tenants/" + tenantId + "/assistant";
    auth = { Authorization: "Bearer " + user.token };
  });
  afterEach(() => {
    provider.mockRestore();
    if (originalKey === undefined) delete process.env.ASSISTANT_ENCRYPTION_KEY;
    else process.env.ASSISTANT_ENCRYPTION_KEY = originalKey;
    if (originalModel === undefined) delete process.env.OPENAI_ASSISTANT_MODEL;
    else process.env.OPENAI_ASSISTANT_MODEL = originalModel;
    if (originalGroqModel === undefined) delete process.env.GROQ_ASSISTANT_MODEL;
    else process.env.GROQ_ASSISTANT_MODEL = originalGroqModel;
  });

  it("keeps keys private to the membership and deletes settings on disconnect", async () => {
    await request(app).get(base).expect(401);
    await request(app).put(base + "/connection").set(auth).send({ provider: "openai", apiKey: "sk-ant-wrong-provider" }).expect(400);
    await request(app).put(base + "/connection").set(auth).send({ provider: "anthropic", apiKey: "sk-proj-wrong-provider" }).expect(400);
    expect(await prisma.assistant.count()).toBe(0);
    await connect().expect(200);
    const row = await prisma.assistant.findFirstOrThrow();
    expect(row.credential).toBeTruthy();
    expect(row.credential).not.toContain(apiKey);
    const info = await status().expect(200);
    expect(info.body).toMatchObject({ ready: true, connected: true, provider: "openai" });
    expect(info.text).not.toContain(apiKey);
    expect(info.text).not.toContain(row.credential);
    const other = await signup("Other");
    const otherAuth = { Authorization: "Bearer " + other.token };
    await request(app).get(base).set(otherAuth).expect(403);
    const { userId } = await prisma.tenantUser.findFirstOrThrow({ where: { tenantId: other.tenantId } });
    await prisma.tenantUser.create({ data: { tenantId, userId, role: "member" } });
    expect((await request(app).get(base).set(otherAuth).expect(200)).body.connected).toBe(false);
    await request(app).post(base + "/search").set(otherAuth).expect(400);
    await request(app).delete(base + "/connection").set(auth).send({ connectionId }).expect(200);
    connectionId = null;
    expect(await prisma.assistant.count()).toBe(0);
    expect(provider).not.toHaveBeenCalled();
    delete process.env.ASSISTANT_ENCRYPTION_KEY;
    await connect().expect(503);
  });

  it("switches models for chat and both search modes while preserving the key and active schedule", async () => {
    await connect().expect(200);
    const due = new Date("2099-01-01T00:00:00Z");
    const scheduled = { ...plan, enabled: true, days: [due.getUTCDay()] };
    await configure(scheduled).expect(200);
    const original = await prisma.assistant.findFirstOrThrow();
    const changed = await changeModel("gpt-5.4").expect(200);
    expect(changed.body).toMatchObject({ model: "gpt-5.4", connectionId, planVersion, settings: scheduled });
    expect((await status()).body.model).toBe("gpt-5.4");
    const saved = await prisma.assistant.findFirstOrThrow();
    expect(saved.credential).toBe(original.credential);
    expect(saved.scheduleStartsOn).toBe(original.scheduleStartsOn);
    expect(provider).not.toHaveBeenCalled();
    const messages = [{ role: "user", content: "Advice?" }];
    const stale = { connectionId, planVersion, expectedModel: "gpt-5.4-mini" };
    await changeModel("gpt-5.5").expect(409);
    await request(app).post(base + "/chat").set(auth).send({ ...stale, messages }).expect(409);
    await request(app).post(base + "/search").set(auth).send(stale).expect(409);
    provider.mockResolvedValueOnce(response({ output: [{ type: "output_text", text: "Try this." }] }));
    await request(app).post(base + "/chat").set(auth).send({ connectionId, messages, expectedModel: "gpt-5.4" }).expect(200);
    provider.mockImplementation(async () => openAI());
    await search().expect(200);
    await runAssistantCycle(due);
    expect(provider.mock.calls.map(([, options]) => JSON.parse(String(options?.body)).model))
      .toEqual(["gpt-5.4", "gpt-5.4", "gpt-5.4"]);
    await changeModel("gpt-5.4-mini", "gpt-5.4").expect(200);
    expect((await prisma.assistant.findFirstOrThrow()).model).toBeNull();
  });

  it("restricts choices to the provider, supports server defaults and resets on a provider change", async () => {
    process.env.OPENAI_ASSISTANT_MODEL = "custom-openai";
    const { modelOptions } = (await status()).body;
    expect(modelOptions.openai[0]).toBe("custom-openai");
    expect(modelOptions.openai).toContain("gpt-5.4-mini");
    expect(modelOptions.anthropic).not.toContain("custom-openai");
    await request(app).put(base + "/connection").set(auth).send({ apiKey, provider: "openai", model: "claude-sonnet-4-6" }).expect(400);
    await connect("anthropic", "claude-sonnet-4-6").expect(200);
    await changeModel("gpt-5.4", "claude-sonnet-4-6").expect(400);
    await changeModel("not-a-model", "claude-sonnet-4-6").expect(400);
    expect((await connect("anthropic").expect(200)).body.model).toBe("claude-sonnet-4-6");
    expect((await connect().expect(200)).body.model).toBe("custom-openai");
    expect(provider).not.toHaveBeenCalled();
  });

  it("does not change the model while a search is running", async () => {
    await connect().expect(200);
    await configure().expect(200);
    provider.mockImplementationOnce(async () => {
      await changeModel("gpt-5.4").expect(409);
      return openAI();
    });
    await search().expect(200);
    expect((await status()).body.model).toBe("gpt-5.4-mini");
  });

  it("supports Groq chat alone, validates key ownership and keeps both saved keys private", async () => {
    await groqConnection({ apiKey: tavilyKey }).expect(400);
    await groqConnection({ apiKey: groqKey, tavilyApiKey: groqKey }).expect(400);
    await request(app).put(base + "/connection").set(auth).send({ provider: "openai", apiKey: groqKey }).expect(400);
    const connected = await groqConnection({ apiKey: groqKey }).expect(200);
    expect(connected.body).toMatchObject({ provider: "groq", model: "openai/gpt-oss-20b", tavilyConnected: false });
    expect(connected.body.modelOptions.groq).toContain("openai/gpt-oss-120b");
    await changeModel("gpt-5.4", "openai/gpt-oss-20b").expect(400);
    await configure({ ...plan, enabled: true }).expect(400);
    await configure().expect(200);
    await search().expect(400);
    expect(provider).not.toHaveBeenCalled();
    const oldId = connectionId;
    const before = await prisma.assistant.findFirstOrThrow();
    const chat = { connectionId, resume: "Résumé details", messages: [{ role: "user", content: "Review this" }] };
    provider.mockResolvedValueOnce(groqReply("Highlight impact."));
    await request(app).post(base + "/chat").set(auth).send(chat).expect(200, { answer: "Highlight impact." });
    expect(provider).toHaveBeenCalledTimes(1);
    const [url, options] = provider.mock.calls[0];
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(options?.headers).toMatchObject({ Authorization: "Bearer " + groqKey });
    expect(options?.body).toContain(chat.resume);
    expect(JSON.parse(String(options?.body))).not.toHaveProperty("response_format");
    await groqConnection({ tavilyApiKey: tavilyKey }).expect(200);
    expect(connectionId).not.toBe(oldId);
    await request(app).post(base + "/chat").set(auth).send(chat).expect(409);
    const row = await prisma.assistant.findFirstOrThrow();
    expect(row.credential).toBe(before.credential);
    expect(row.tavilyCredential).toBeTruthy();
    const info = await status().expect(200);
    expect(info.body.tavilyConnected).toBe(true);
    for (const secret of [groqKey, tavilyKey, chat.resume]) {
      expect(JSON.stringify(row)).not.toContain(secret);
      expect(info.text).not.toContain(secret);
    }
    expect(info.text).not.toContain(row.tavilyCredential!);
    expect(info.text).not.toContain(row.credential!);
    await groqConnection({ apiKey: groqKey + "-rotated" }).expect(200);
    expect((await prisma.assistant.findFirstOrThrow()).tavilyCredential).toBe(row.tavilyCredential);
    await connect("anthropic").expect(200);
    expect((await prisma.assistant.findFirstOrThrow()).tavilyCredential).toBeNull();
  });

  it("uses one basic Tavily query and the selected Groq model for manual and scheduled imports", async () => {
    await groqConnection({ apiKey: groqKey, tavilyApiKey: tavilyKey }).expect(200);
    await changeModel("openai/gpt-oss-120b", "openai/gpt-oss-20b").expect(200);
    const due = new Date("2099-01-01T00:00:00Z");
    await configure({ ...plan, enabled: true, days: [due.getUTCDay()] }).expect(200);
    const answer = JSON.stringify({ jobs: [1, 2, 5].map(source => ({
      ...job, source, link: "https://untrusted.example.com/hallucinated", role: source === 1 ? job.role : "Wrong job",
    })) });
    provider.mockResolvedValueOnce(tavilyResults()).mockResolvedValueOnce(groqReply(answer))
      .mockResolvedValueOnce(tavilyResults()).mockResolvedValueOnce(groqReply(answer));
    expect((await search().expect(200)).body.added).toMatchObject([{ role: job.role, link: job.link }]);
    await runAssistantCycle(due);
    expect((await status()).body.lastResults).toEqual({ added: [], skipped: 1 });
    expect(provider).toHaveBeenCalledTimes(4);
    for (const i of [0, 2]) {
      const [searchUrl, query] = provider.mock.calls[i];
      expect(searchUrl).toBe("https://api.tavily.com/search");
      expect(query?.headers).toMatchObject({ Authorization: "Bearer " + tavilyKey });
      expect(JSON.parse(String(query?.body))).toMatchObject({ query: "Engineer Tokyo job opening apply",
        search_depth: "basic", auto_parameters: false, include_raw_content: false });
      expect(JSON.stringify(query)).not.toContain(plan.preferences);
      expect(JSON.stringify(query)).not.toContain(groqKey);
      const [url, options] = provider.mock.calls[i + 1];
      expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
      expect(options?.headers).toMatchObject({ Authorization: "Bearer " + groqKey });
      expect(JSON.stringify(options)).not.toContain(tavilyKey);
      const input = JSON.parse(String(options?.body));
      expect(input).toMatchObject({ model: "openai/gpt-oss-120b", response_format: { type: "json_schema", json_schema: { strict: true } } });
      const data = JSON.parse(input.messages[1].content);
      expect(data.preferences).toBe(plan.preferences);
      expect(data.postings).toHaveLength(1);
      expect(data.postings[0]).toMatchObject({ source: 1, title: job.role });
    }
    expect(await prisma.job.count()).toBe(1);
    expect(await prisma.job.findFirstOrThrow()).toMatchObject({ status: "INTERESTED", link: job.link, salaryMin: 120000 });
  });

  it("skips Groq for empty searches and safely handles exhausted quotas, bad sources and incomplete replies", async () => {
    await groqConnection({ apiKey: groqKey, tavilyApiKey: tavilyKey }).expect(200);
    await configure().expect(200);
    provider.mockResolvedValueOnce(response({ results: [] }));
    await search().expect(200, { added: [], skipped: 0 });
    provider.mockResolvedValueOnce(response({ detail: { error: tavilyKey } }, 432));
    expect((await search().expect(502)).body.error).toContain("Tavily search credits");
    expect((await status()).text).not.toContain(tavilyKey);
    expect(provider).toHaveBeenCalledTimes(2);
    provider.mockResolvedValueOnce(tavilyResults()).mockResolvedValueOnce(response({ error: { message: groqKey } }, 429));
    expect((await search().expect(502)).body.error).toContain("Groq is rate limiting");
    expect((await status()).text).not.toContain(groqKey);
    for (const invalid of [groqReply(JSON.stringify({ jobs: [{ ...job, source: 100 }] })), groqReply("{}", "length"), groqReply("oops")]) {
      provider.mockResolvedValueOnce(tavilyResults()).mockResolvedValueOnce(invalid);
      await search().expect(502);
    }
    expect(await prisma.job.count()).toBe(0);
    expect((await status()).body.running).toBe(false);
  });

  it("adds only sourced postings to Interested and preserves later status on a repeat search", async () => {
    await connect().expect(200);
    await configure().expect(200);
    provider.mockImplementation(async () => openAI());
    const result = await search().expect(200);
    expect(result.body).toMatchObject({ added: [{ link: job.link, role: job.role }], skipped: 2 });
    const [url, options] = provider.mock.calls[0];
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect(options?.headers).toMatchObject({ Authorization: "Bearer " + apiKey });
    expect(JSON.parse(String(options?.body))).toMatchObject({ model: "gpt-5.4-mini", store: false,
      tools: [{ type: "web_search" }], tool_choice: "required", include: ["web_search_call.action.sources"] });
    const saved = await prisma.job.findFirstOrThrow({ include: { stageAudits: true, statusHistory: true } });
    expect(saved).toMatchObject({
      ...job, tenantId, status: "INTERESTED", source: "ai_assistant", salaryMin: 120000, salaryMax: 150000,
      stageAudits: [{ status: "INTERESTED" }], statusHistory: [{ status: "INTERESTED" }],
    });
    await prisma.job.update({ where: { id: saved.id }, data: { status: "APPLIED" } });
    expect((await search().expect(200)).body).toEqual({ added: [], skipped: 3 });
    expect(await prisma.job.count()).toBe(1);
    expect((await prisma.job.findFirstOrThrow()).status).toBe("APPLIED");
  });

  it("limits Claude chat to the supplied context and keeps it out of later searches", async () => {
    await connect("anthropic").expect(200);
    await configure().expect(200);
    const claudeSearch = () => response({ content: [
      { type: "web_search_tool_result", content: [{ type: "web_search_result", url: job.link }] },
      { type: "text", text: JSON.stringify([job]) },
    ] });
    provider.mockResolvedValueOnce(claudeSearch());
    const result = await search().expect(200);
    const jobId = result.body.added[0].id;
    const chat = { connectionId, resume: "Private résumé", messages: [{ role: "user", content: "Improve my summary" }] };
    await request(app).post(base + "/chat").set(auth).send({ ...chat, jobId: "not-mine" }).expect(400);
    provider.mockResolvedValueOnce(response({ content: [{ type: "text", text: "Lead with your results." }] }));
    const reply = await request(app).post(base + "/chat").set(auth).send({ ...chat, jobId }).expect(200);
    expect(reply.body.answer).toBe("Lead with your results.");
    const [url, options] = provider.mock.calls[1];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(options?.headers).toMatchObject({ "x-api-key": apiKey });
    expect(options?.body).toContain(chat.resume);
    expect(options?.body).toContain(job.description);
    expect(JSON.parse(String(options?.body))).not.toHaveProperty("tools");
    provider.mockResolvedValueOnce(claudeSearch());
    await search().expect(200);
    expect(provider.mock.calls[2][1]?.body).toContain("web_search");
    expect(provider.mock.calls[2][1]?.body).not.toContain(chat.resume);
    expect(provider.mock.calls[2][1]?.body).not.toContain(chat.messages[0].content);
    expect(JSON.stringify(await prisma.assistant.findFirstOrThrow())).not.toContain(chat.resume);
    await connect().expect(200);
    await request(app).post(base + "/chat").set(auth).send(chat).expect(409);
    expect(provider).toHaveBeenCalledTimes(3);
  });

  it("prevents an in-flight search from adding jobs after disconnect", async () => {
    await connect().expect(200);
    await configure().expect(200);
    provider.mockImplementationOnce(async () => {
      await request(app).delete(base + "/connection").set(auth).send({ connectionId }).expect(200);
      return openAI();
    });
    await search().expect(409);
    expect(await prisma.job.count()).toBe(0);
  });

  it("prevents stale tabs from reactivating a paused schedule, running a changed plan or removing a new key", async () => {
    await connect().expect(200);
    await configure({ ...plan, enabled: true }).expect(200);
    const stale = { connectionId, planVersion };
    await configure().expect(200);
    await request(app).put(base + "/settings").set(auth).send({ ...plan, ...stale, enabled: true }).expect(409);
    await request(app).post(base + "/search").set(auth).send(stale).expect(409);
    expect((await status()).body.settings.enabled).toBe(false);
    await connect("anthropic").expect(200);
    await request(app).delete(base + "/connection").set(auth).send(stale).expect(409);
    await request(app).put(base + "/connection").set(auth).send({ ...stale, provider: "openai", apiKey }).expect(409);
    expect((await status()).body.provider).toBe("anthropic");
    expect(provider).not.toHaveBeenCalled();
  });

  it("runs once on the chosen local weekday, including concurrent workers, and stops when disabled", async () => {
    await connect().expect(200);
    const due = new Date("2099-01-01T00:00:00Z"); // 09:00 in Tokyo
    const scheduled = { ...plan, enabled: true, days: [due.getUTCDay()] };
    await configure({ ...scheduled, days: [] }).expect(400);
    await configure({ ...scheduled, timeZone: "unknown" }).expect(400);
    await configure(scheduled).expect(200);
    provider.mockImplementation(async () => openAI());
    const notify = jest.fn();
    await runAssistantCycle(new Date(due.getTime() - 60000), notify);
    expect(provider).not.toHaveBeenCalled();
    await Promise.all([runAssistantCycle(due, notify), runAssistantCycle(due, notify)]);
    await runAssistantCycle(new Date("2099-01-01T02:00:00Z"), notify);
    await runAssistantCycle(new Date("2099-01-02T00:00:00Z"), notify);
    expect(provider).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(tenantId, expect.any(String));
    await runAssistantCycle(new Date("2099-01-08T00:30:00Z"), notify);
    expect(provider).toHaveBeenCalledTimes(2);
    await configure().expect(200);
    await runAssistantCycle(new Date("2099-01-15T00:00:00Z"), notify);
    expect(provider).toHaveBeenCalledTimes(2);
  });

  it("uses the current default for chat and reports unavailable model overrides without silent retries", async () => {
    const connected = await connect().expect(200);
    expect(connected.body.model).toBe("gpt-5.4-mini");
    const chat = () => request(app).post(base + "/chat").set(auth)
      .send({ connectionId, messages: [{ role: "user", content: "Help me prepare" }] });
    provider.mockResolvedValueOnce(response({ status: "completed", output: [
      { type: "message", content: [{ type: "output_text", text: "Pick a project." }] },
    ] }));
    await chat().expect(200, { answer: "Pick a project." });
    const input = JSON.parse(String(provider.mock.calls[0][1]?.body));
    expect(input).toMatchObject({ model: connected.body.model, store: false });
    expect(input).not.toHaveProperty("tools");
    process.env.OPENAI_ASSISTANT_MODEL = " gpt-5-mini ";
    provider.mockResolvedValueOnce(response({ error: {
      code: "model_not_found", type: "invalid_request_error", message: "Do not reveal " + apiKey,
    } }, 404));
    const failed = await chat().expect(502);
    expect(failed.body.error).toContain("gpt-5-mini");
    expect(failed.body.error).toContain("OPENAI_ASSISTANT_MODEL");
    expect(failed.text).not.toContain(apiKey);
    expect(JSON.parse(String(provider.mock.calls[1][1]?.body)).model).toBe("gpt-5-mini");
    expect(provider).toHaveBeenCalledTimes(2);
  });

  it("reports an old search failure without attributing it to the current model", async () => {
    await connect().expect(200);
    const { membershipId } = await prisma.assistant.findFirstOrThrow();
    await prisma.assistant.update({ where: { membershipId }, data: {
      lastError: "The AI provider rejected the request. Check model and tool availability.",
      lastRunAt: new Date(),
    } });
    const state = await status().expect(200);
    expect(state.body.lastError).toContain("previous search");
    expect(state.body.lastError).not.toContain("model");
    expect(state.body.lastResults).toBeNull();
    expect(provider).not.toHaveBeenCalled();
  });

  it("distinguishes exhausted credits from rate limits and clears the previous failure on success", async () => {
    await connect().expect(200);
    await configure().expect(200);
    provider.mockResolvedValueOnce(response({ error: { type: "insufficient_quota",
      code: "credit_balance_exhausted", message: "Private billing details " + apiKey } }, 429));
    const failed = await search().expect(502);
    expect(failed.body.code).toBe("ASSISTANT_CREDITS");
    expect(failed.body.error).toContain("run out of credits");
    const state = await status();
    expect(state.body.lastError).toBe(failed.body.error);
    expect(state.text).not.toContain(apiKey);
    expect(state.body.running).toBe(false);
    expect(await prisma.job.count()).toBe(0);
    provider.mockResolvedValueOnce(response({ error: { code: "rate_limit_exceeded" } }, 429));
    expect((await search().expect(502)).body.error).toContain("rate limiting");
    provider.mockResolvedValueOnce(openAI());
    await search().expect(200);
    expect((await status()).body.lastError).toBeNull();
    expect(provider).toHaveBeenCalledTimes(3);
  });

  it("identifies tool and server errors without exposing provider content in search history", async () => {
    await connect().expect(200);
    await configure().expect(200);
    provider.mockResolvedValueOnce(response({ error: { code: "unsupported_parameter",
      param: "tools[0]." + apiKey, message: apiKey } }, 400));
    expect((await search().expect(502)).body.error).toContain("rejected web search");
    expect((await status()).text).not.toContain(apiKey);
    provider.mockResolvedValueOnce(new Response("<html>" + apiKey + "</html>", { status: 503 }));
    const failed = await search().expect(502);
    expect(failed.body.error).toContain("temporarily unavailable");
    expect(failed.text).not.toContain(apiKey);
  });

  it("rejects incomplete searches and keeps provider error details private", async () => {
    await connect().expect(200);
    await configure().expect(200);
    provider.mockResolvedValueOnce(response({ output: [{ type: "message", content: [{ type: "output_text", text: "[]" }] }] }));
    await search().expect(502);
    provider.mockResolvedValueOnce(response({ error: apiKey }, 401));
    const failed = await search().expect(502);
    expect(failed.text).not.toContain(apiKey);
    const info = await status();
    expect(info.body.running).toBe(false);
    expect(info.body.lastError).toContain("denied");
    expect(info.text).not.toContain(apiKey);
    expect(await prisma.job.count()).toBe(0);
  });

  it("honors a later time today if an earlier schedule was skipped, without running twice", async () => {
    await connect().expect(200);
    const now = new Date();
    const timeZone = ["UTC", "Asia/Tokyo"].find(zone => {
      const { minutes } = localDateTime(now, zone);
      return minutes > 10 && minutes < 1400;
    })!;
    const { date, minutes } = localDateTime(now, timeZone);
    const scheduled = { ...plan, enabled: true, days: [new Date(date).getUTCDay()], timeZone };
    const after = (n: number) => new Date(now.getTime() + n * 60000);
    provider.mockImplementation(async () => openAI());
    await configure({ ...scheduled, minute: minutes - 5 }).expect(200);
    await runAssistantCycle(now);
    expect(provider).not.toHaveBeenCalled();
    await configure({ ...scheduled, minute: minutes + 5 }).expect(200);
    await runAssistantCycle(after(5));
    expect(provider).toHaveBeenCalledTimes(1);
    await configure({ ...scheduled, minute: minutes + 10 }).expect(200);
    await runAssistantCycle(after(10));
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it("preserves the provider's exact posting path and query while normalizing duplicates", async () => {
    await connect().expect(200);
    await configure().expect(200);
    const url = job.link + "/?z=1&a=2+3";
    provider.mockResolvedValueOnce(response({ output: [
      { type: "web_search_call", action: { sources: [{ url }] } },
      { type: "message", content: [{ type: "output_text", text: JSON.stringify([
        { ...job, link: job.link + "?a=2+3&z=1" }, { ...job, role: "Another title", link: url },
      ]) }] },
    ] }));
    const result = await search().expect(200);
    expect(result.body).toMatchObject({ added: [{ link: url }], skipped: 1 });
    expect((await prisma.job.findFirstOrThrow()).link).toBe(url);
  });
});
