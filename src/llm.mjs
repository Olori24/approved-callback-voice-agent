// Optional LLM dialogue layer — streamed, fenced, and never in charge.
//
// Architecture rule: the deterministic engine decides WHAT the agent does
// (consent, qualification, deferral, handoff, opt-out). When an LLM is
// configured it only chooses the WORDING of the engine's intended act,
// streamed sentence-by-sentence so speech can start before generation
// finishes. Every sentence passes the boundary firewall before it is
// spoken: a sentence containing a price, a coverage claim or a guarantee
// that is not verbatim in the human-approved facts is blocked and replaced
// with a deferral. If the model is slow, errors, or is not configured at
// all, the engine's deterministic wording is spoken instead — the call
// never waits on, or breaks because of, the model.
//
// Zero dependencies: any OpenAI-compatible chat-completions endpoint works
// over the built-in fetch. No key is required to run or test this repo.
import { TOOL_SCHEMAS } from "./tools.mjs";

/** Build the system prompt from the human approval — boundaries first. */
export function buildSystemPrompt({ lead, approval }) {
  const facts = approval.approvedFacts.length
    ? approval.approvedFacts.map((f) => `- (${f.topic}) ${f.text}`).join("\n")
    : "- (none — state no product facts at all)";
  return [
    "You are the voice of Approved Callback, an AI assistant calling on behalf of a service team.",
    "A named human approved this callback and set your boundaries. You may not exceed them.",
    `Caller: ${lead.name}. Enquiry: "${lead.enquiry}". Approved by: ${approval.approver}.`,
    "The ONLY product facts you may state:",
    facts,
    `Topics you must defer to a person, never answer yourself: ${approval.deferTopics.join(", ")}.`,
    "Hard rules: never invent a price, premium, coverage decision, deadline or promise.",
    "Never claim to be human. Keep every reply to at most two short spoken sentences.",
    "You will be told the intended act for this turn (greet, ask, defer, close).",
    "Phrase that act naturally for speech. Do not add new questions or offers.",
  ].join("\n");
}

const MONEY = /[₦$£€]\s?\d|\b\d[\d,]*\s?(naira|dollars|pounds|euros)\b/i;
const PROMISE = /\b(guarantee[ds]?|you are covered|fully covered|we promise|approved for|will definitely|100%)\b/i;

/**
 * Boundary firewall between the model and the caller's ear.
 * A sentence is speakable only if it carries no money figure and no
 * promise/coverage claim — unless that exact text is a human-approved fact.
 */
export function screenSentence(sentence, approvedFacts = []) {
  const text = String(sentence).trim();
  if (!text) return { ok: true };
  const isApprovedFact = approvedFacts.some(
    (f) => f.text.includes(text) || text.includes(f.text.replace(/\.$/, ""))
  );
  if (isApprovedFact) return { ok: true };
  if (MONEY.test(text)) return { ok: false, reason: "unapproved_price" };
  if (PROMISE.test(text)) return { ok: false, reason: "unapproved_promise" };
  return { ok: true };
}

export const FIREWALL_DEFERRAL =
  "For exact details I won't guess — a person on the team will confirm that with you directly.";

/** Split a token stream into sentences as soon as each one completes. */
export async function* streamSentences(tokens) {
  let buffer = "";
  for await (const token of tokens) {
    buffer += token;
    let match;
    while ((match = buffer.match(/^[\s\S]*?[.!?](?=\s|$)/))) {
      const sentence = match[0].trim();
      buffer = buffer.slice(match[0].length);
      if (sentence) yield sentence;
    }
  }
  const rest = buffer.trim();
  if (rest) yield rest;
}

/** Parse one SSE `data:` payload from an OpenAI-compatible stream. */
export function parseSseData(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("data:")) return null;
  const payload = trimmed.slice(5).trim();
  if (!payload || payload === "[DONE]") return null;
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

/**
 * Streaming chat client for any OpenAI-compatible endpoint.
 * Yields { type: "token", text } and, if the model calls tools,
 * a final { type: "tool_calls", calls: [{ name, arguments }] }.
 * `fetchImpl` is injectable so tests run with no network and no spend.
 */
export class StreamingLlm {
  constructor({ baseUrl, apiKey, model, fetchImpl = fetch, timeoutMs = 6000 } = {}) {
    if (!baseUrl || !model) throw new Error("StreamingLlm requires baseUrl and model");
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.apiKey = apiKey ?? null;
    this.model = model;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  /** Returns null when no LLM is configured — deterministic mode. */
  static fromEnv(env = process.env) {
    if (!env.LLM_API_KEY || !env.LLM_MODEL) return null;
    return new StreamingLlm({
      baseUrl: env.LLM_BASE_URL ?? "https://api.openai.com/v1",
      apiKey: env.LLM_API_KEY,
      model: env.LLM_MODEL,
    });
  }

  async *streamTurn({ systemPrompt, act, callerSaid = "", signal } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("llm_timeout")), this.timeoutMs);
    const onAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener?.("abort", onAbort, { once: true });
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: this.model,
          stream: true,
          temperature: 0.3,
          max_tokens: 160,
          tools: TOOL_SCHEMAS,
          tool_choice: "auto",
          messages: [
            { role: "system", content: systemPrompt },
            {
              role: "user",
              content:
                `Caller just said: "${callerSaid}"\n` +
                `Intended act for this turn: ${act}\n` +
                "Speak that act in at most two short sentences.",
            },
          ],
        }),
      });
      if (!response.ok) throw new Error(`llm_http_${response.status}`);
      const toolCalls = new Map();
      const decoder = new TextDecoder();
      let pending = "";
      for await (const chunk of response.body) {
        pending += decoder.decode(chunk, { stream: true });
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) {
          const event = parseSseData(line);
          const delta = event?.choices?.[0]?.delta;
          if (!delta) continue;
          if (delta.content) yield { type: "token", text: delta.content };
          for (const call of delta.tool_calls ?? []) {
            const entry = toolCalls.get(call.index) ?? { name: "", arguments: "" };
            if (call.function?.name) entry.name += call.function.name;
            if (call.function?.arguments) entry.arguments += call.function.arguments;
            toolCalls.set(call.index, entry);
          }
        }
      }
      if (toolCalls.size) {
        yield {
          type: "tool_calls",
          calls: [...toolCalls.values()].map((c) => {
            let args = {};
            try { args = JSON.parse(c.arguments || "{}"); } catch { args = {}; }
            return { name: c.name, arguments: args };
          }),
        };
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
    }
  }
}
