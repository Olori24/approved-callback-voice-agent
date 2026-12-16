import { test } from "node:test";
import assert from "node:assert/strict";
import { CallbackQueue, detectIntent } from "../src/engine.mjs";
import { RelayBridge, chunkForSpeech, conversationRelayTwiml, summarizeLatency } from "../src/twilio.mjs";
import { ToolRegistry, TOOL_SCHEMAS } from "../src/tools.mjs";
import { StreamingLlm, buildSystemPrompt, parseSseData, screenSentence, streamSentences } from "../src/llm.mjs";
import { handleDashboard, maskPhone, publicLead } from "../src/dashboard.mjs";

function approvedQueue() {
  const queue = new CallbackQueue({ now: () => "2026-12-12T00:00:00.000Z" });
  queue.addLead({ id: "l1", name: "Adaeze", phone: "+2348000000000", enquiry: "motor insurance renewal", source: "website_form" });
  queue.approveCallback("l1", {
    approver: "operator",
    approvedFacts: [{ topic: "pricing", text: "Quotes are confirmed after a document check." }],
  });
  return queue;
}
const msg = (o) => JSON.stringify(o);

// ---------- tool calling ----------
test("tool schemas are LLM function-calling shaped", () => {
  assert.deepEqual(TOOL_SCHEMAS.map((t) => t.function.name), ["crm_lookup", "book_followup", "request_handoff"]);
  for (const t of TOOL_SCHEMAS) assert.equal(t.type, "function");
});

test("crm_lookup is fenced to the approved lead", () => {
  const queue = approvedQueue();
  const lead = queue.leads.get("l1");
  const ctx = { lead, approval: lead.approval };
  assert.equal(queue.tools.execute("crm_lookup", { leadId: "l1" }, ctx).ok, true);
  const snooping = queue.tools.execute("crm_lookup", { leadId: "someone-else" }, ctx);
  assert.equal(snooping.ok, false);
  assert.match(snooping.error, /fenced/);
});

test("tool validation rejects unknown tools, args and enum values", () => {
  const queue = approvedQueue();
  const lead = queue.leads.get("l1");
  const ctx = { lead, approval: lead.approval };
  assert.equal(queue.tools.execute("send_sms", {}, ctx).ok, false);
  assert.equal(queue.tools.execute("book_followup", { channel: "email" }, ctx).ok, false);
  assert.equal(queue.tools.execute("book_followup", { channel: "phone", price: 5000 }, ctx).ok, false);
  assert.equal(queue.tools.execute("book_followup", {}, ctx).ok, false);
  assert.equal(queue.tools.execute("book_followup", { channel: "phone" }, {}).ok, false);
  // every refusal is audited
  assert.ok(queue.audit.filter((e) => e.event === "tool_call" && e.ok === false).length >= 5);
});

test("book_followup books a window, never a promise", () => {
  const registry = new ToolRegistry();
  const lead = { id: "l1", name: "A", enquiry: "x", source: "s", status: "in_call" };
  const approval = { approver: "op", approvedFacts: [], deferTopics: [] };
  const { result } = registry.execute("book_followup", { channel: "whatsapp", timeline: "this week" }, { lead, approval });
  assert.equal(result.window, "within two working days");
  assert.match(result.reference, /^ACB-/);
});

// ---------- LLM layer ----------
test("system prompt carries boundaries and approved facts only", () => {
  const queue = approvedQueue();
  const lead = queue.leads.get("l1");
  const prompt = buildSystemPrompt({ lead, approval: lead.approval });
  assert.match(prompt, /Quotes are confirmed after a document check/);
  assert.match(prompt, /never invent a price/);
  assert.match(prompt, /pricing, coverage, claims/);
});

test("boundary firewall blocks invented prices and promises", () => {
  const facts = [{ topic: "pricing", text: "Quotes are confirmed after a document check." }];
  assert.equal(screenSentence("That will be ₦45,000 for the year.", facts).ok, false);
  assert.equal(screenSentence("You are covered for flood damage, guaranteed.", facts).ok, false);
  assert.equal(screenSentence("Quotes are confirmed after a document check.", facts).ok, true);
  assert.equal(screenSentence("Shall we finish the two quick questions?", facts).ok, true);
});

test("streamSentences yields each sentence as soon as it completes", async () => {
  async function* tokens() { yield "Hello Ada"; yield "eze. How are"; yield " you today? Great"; }
  const out = [];
  for await (const s of streamSentences(tokens())) out.push(s);
  assert.deepEqual(out, ["Hello Adaeze.", "How are you today?", "Great"]);
});

test("SSE parsing and streaming client (mock fetch, no spend)", async () => {
  assert.equal(parseSseData("data: [DONE]"), null);
  const body = (async function* () {
    yield new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Hello "}}]}\n');
    yield new TextEncoder().encode('data: {"choices":[{"delta":{"content":"there."}}]}\n');
    yield new TextEncoder().encode('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"book_followup","arguments":"{\\"channel\\":\\"phone\\"}"}}]}}]}\n');
    yield new TextEncoder().encode("data: [DONE]\n");
  })();
  const llm = new StreamingLlm({
    baseUrl: "https://example.invalid/v1", model: "test-model",
    fetchImpl: async () => ({ ok: true, body }),
  });
  const events = [];
  for await (const e of llm.streamTurn({ systemPrompt: "s", act: "greet" })) events.push(e);
  assert.deepEqual(events[0], { type: "token", text: "Hello " });
  assert.equal(events.at(-1).type, "tool_calls");
  assert.equal(events.at(-1).calls[0].name, "book_followup");
  assert.deepEqual(events.at(-1).calls[0].arguments, { channel: "phone" });
  assert.equal(StreamingLlm.fromEnv({}), null); // unconfigured = deterministic
});

test("bridge streams LLM sentences through the firewall, blocks a price", async () => {
  const queue = approvedQueue();
  const sent = [];
  const fakeLlm = {
    async *streamTurn() {
      yield { type: "token", text: "Thanks for your time. " };
      yield { type: "token", text: "Your premium is ₦45,000 exactly. " };
      yield { type: "token", text: "Shall we continue?" };
    },
  };
  const bridge = new RelayBridge(queue, (p) => sent.push(JSON.parse(p)), { llm: fakeLlm, silenceMs: 0 });
  await bridge.handleMessage(msg({ type: "setup", customParameters: { leadId: "l1" } }));
  sent.length = 0;
  await bridge.handleMessage(msg({ type: "prompt", voicePrompt: "Yes.", last: true }));
  const spoken = sent.filter((m) => m.type === "text").map((m) => m.token).join("");
  assert.match(spoken, /Thanks for your time/);
  assert.doesNotMatch(spoken, /₦45,000/);
  assert.match(spoken, /won't guess/);
  assert.equal(sent.at(-1).last, true);
});

test("bridge falls back to deterministic wording when the LLM fails", async () => {
  const queue = approvedQueue();
  const sent = [];
  const brokenLlm = { async *streamTurn() { throw new Error("llm_http_500"); } };
  const bridge = new RelayBridge(queue, (p) => sent.push(JSON.parse(p)), { llm: brokenLlm, silenceMs: 0 });
  await bridge.handleMessage(msg({ type: "setup", customParameters: { leadId: "l1" } }));
  sent.length = 0;
  await bridge.handleMessage(msg({ type: "prompt", voicePrompt: "Yes.", last: true }));
  const spoken = sent.filter((m) => m.type === "text").map((m) => m.token).join("");
  assert.match(spoken, /what do you need help with/);
});

// ---------- real-time bridge behaviour ----------
test("TwiML enables interruptible, DTMF detection, partial prompts, hints", () => {
  const twiml = conversationRelayTwiml({ websocketUrl: "wss://example.com/relay", leadId: "l1" });
  assert.match(twiml, /interruptible="true"/);
  assert.match(twiml, /dtmfDetection="true"/);
  assert.match(twiml, /partialPrompts="true"/);
  assert.match(twiml, /hints="[^"]*WhatsApp/);
});

test("replies stream as chunks: last=false until the final chunk", async () => {
  const queue = approvedQueue();
  const sent = [];
  const bridge = new RelayBridge(queue, (p) => sent.push(JSON.parse(p)), { silenceMs: 0 });
  await bridge.handleMessage(msg({ type: "setup", customParameters: { leadId: "l1" } }));
  const texts = sent.filter((m) => m.type === "text");
  assert.ok(texts.length >= 3, `expected streamed chunks, got ${texts.length}`);
  assert.ok(texts.slice(0, -1).every((m) => m.last === false));
  assert.equal(texts.at(-1).last, true);
  assert.ok(texts.every((m) => m.interruptible === true));
  assert.equal(bridge.turnLatencies.length, 1);
});

test("chunkForSpeech splits long sentences at clause boundaries", () => {
  const chunks = chunkForSpeech("Thank you. " + "word ".repeat(40).trim() + ", and then some more words here to finish the thought properly today.");
  assert.equal(chunks[0], "Thank you.");
  assert.ok(chunks.every((c) => c.length <= 160));
});

test("partial prompts pre-arm intent but never speak or act", async () => {
  const queue = approvedQueue();
  const sent = [];
  const bridge = new RelayBridge(queue, (p) => sent.push(JSON.parse(p)), { silenceMs: 0 });
  await bridge.handleMessage(msg({ type: "setup", customParameters: { leadId: "l1" } }));
  sent.length = 0;
  const partial = await bridge.handleMessage(msg({ type: "prompt", voicePrompt: "stop call", last: false }));
  assert.equal(partial.intent, "opt_out");
  assert.equal(sent.length, 0); // nothing spoken on a partial
  assert.equal(queue.isSuppressed("+2348000000000"), false); // not acted on yet
  assert.equal(detectIntent("how much is it"), "pricing");
});

test("silence: one check-in, then polite close with no_response outcome", async () => {
  const queue = approvedQueue();
  const sent = [];
  let timerFn = null;
  const scheduler = { set: (fn) => { timerFn = fn; return 1; }, clear: () => { timerFn = null; } };
  const bridge = new RelayBridge(queue, (p) => sent.push(JSON.parse(p)), { silenceMs: 1000, scheduler });
  await bridge.handleMessage(msg({ type: "setup", customParameters: { leadId: "l1" } }));
  timerFn(); // first silence
  await new Promise((r) => setImmediate(r));
  assert.match(sent.filter((m) => m.type === "text").map((m) => m.token).join(" "), /Are you still there/);
  timerFn(); // second silence
  await new Promise((r) => setImmediate(r));
  assert.equal(queue.leads.get("l1").status, "no_response");
  assert.equal(sent.at(-1).type, "end");
});

test("human request at consent stage hands off (not re-asked for consent)", () => {
  const session = approvedQueue().startCall("l1");
  session.greeting();
  const action = session.handleUtterance("Actually, talk to a human please.");
  assert.equal(action.handoff, true);
});

test("summarizeLatency reports p50/p95", () => {
  const turns = Array.from({ length: 100 }, (_, i) => ({ latencyMs: i + 1 }));
  const s = summarizeLatency(turns);
  assert.equal(s.turns, 100);
  assert.ok(s.p50Ms >= 50 && s.p95Ms >= 95 && s.maxMs === 100);
});

// ---------- dashboard ----------
test("dashboard masks phones and never exposes the raw number", () => {
  assert.equal(maskPhone("+2348000000000"), "+234•••00");
  const queue = approvedQueue();
  const pub = publicLead(queue.leads.get("l1"));
  assert.doesNotMatch(JSON.stringify(pub), /8000000000/);
});

test("dashboard API: add, approve, metrics, with token guard", async () => {
  const queue = new CallbackQueue();
  const call = async (method, url, body, headers = {}) => {
    const req = { method, url, headers, [Symbol.asyncIterator]: async function* () { if (body) yield Buffer.from(JSON.stringify(body)); } };
    let status; let payload = "";
    const res = { writeHead: (s) => { status = s; }, end: (p) => { payload = p ?? ""; } };
    const handled = await handleDashboard(req, res, { queue, token: "secret-token" });
    return { handled, status, body: payload ? JSON.parse(payload) : null };
  };
  assert.equal((await call("GET", "/api/leads")).status, 401);
  const auth = { "x-dashboard-token": "secret-token" };
  const added = await call("POST", "/api/leads", { id: "x1", name: "Bola", phone: "+2348111111111", enquiry: "clinic booking" }, auth);
  assert.equal(added.status, 201);
  assert.equal(added.body.status, "awaiting_approval");
  const approved = await call("POST", "/api/leads/x1/approve", { approver: "op", approvedFacts: [] }, auth);
  assert.equal(approved.body.status, "approved");
  const metrics = await call("GET", "/api/metrics", null, auth);
  assert.equal(metrics.body.latency.turns, 0);
  assert.equal((await call("GET", "/twiml")).handled, false);
});

// ---------- relay session token binding ----------
test("TwiML carries the single-use relay token when issued", () => {
  const twiml = conversationRelayTwiml({ websocketUrl: "wss://example.test/relay", leadId: "l1", relayToken: "tok-abc_123" });
  assert.match(twiml, /<Parameter name="relayToken" value="tok-abc_123" \/>/);
  const bare = conversationRelayTwiml({ websocketUrl: "wss://example.test/relay", leadId: "l1" });
  assert.doesNotMatch(bare, /relayToken/);
});

test("bridge refuses setup without a valid relay token, accepts with one", async () => {
  const sent = [];
  const bridge = new RelayBridge(approvedQueue(), (p) => sent.push(JSON.parse(p)), {
    validateRelayToken: (token) => token === "the-issued-token",
  });
  const refused = await bridge.handleMessage(msg({ type: "setup", customParameters: { leadId: "l1" } }));
  assert.deepEqual(refused, { type: "refused", reason: "invalid_relay_token" });
  assert.equal(sent.at(-1).type, "end");
  const forged = await bridge.handleMessage(msg({ type: "setup", customParameters: { leadId: "l1", relayToken: "forged" } }));
  assert.equal(forged.reason, "invalid_relay_token");
  const accepted = await bridge.handleMessage(msg({ type: "setup", customParameters: { leadId: "l1", relayToken: "the-issued-token" } }));
  assert.match(accepted.text, /AI assistant/);
});
