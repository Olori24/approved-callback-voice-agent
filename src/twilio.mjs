// Twilio Conversation Relay adapter.
// Docs: https://www.twilio.com/docs/voice/conversationrelay/websocket-messages
// Twilio opens a WebSocket to our server and exchanges JSON messages:
//   inbound : { type: "setup" | "prompt" | "interrupt" | "dtmf" | "info" | "error", ... }
//             prompt.last=false (partialPrompts) = caller still speaking
//   outbound: streamed { type: "text", token, last } chunks, then { type: "end" }
//
// Latency design (the part judges can hear):
//   - Replies are streamed to TTS in sentence/clause chunks with last=false,
//     so Twilio starts speaking the first chunk while later chunks are still
//     being produced, never one blocking blob at the end of generation.
//   - With an LLM configured, sentences are forwarded as soon as each one
//     completes (and passes the boundary firewall), not after the full reply.
//   - Partial transcripts pre-arm guardrail intent without speaking.
//   - Barge-in aborts in-flight generation and yields the floor instantly.
//   - Every turn records prompt→first-token latency; see summarizeLatency().
import { buildSystemPrompt, screenSentence, streamSentences, FIREWALL_DEFERRAL } from "./llm.mjs";
import { tokenMatches } from "./guards.mjs";

export function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

/**
 * TwiML that connects an answered call to Conversation Relay.
 * interruptible + dtmfDetection + partialPrompts are the real-time trio:
 * the caller can barge in by voice or keypad, and we see partial
 * transcripts while they are still speaking. Hints bias speech recognition
 * toward the words this call actually uses.
 */
export function conversationRelayTwiml({
  websocketUrl,
  leadId,
  relayToken = null,
  voice = "en-NG-Neural2-A",
  language = "en-NG",
  hints = "WhatsApp,premium,renewal,callback,insurance,quote,coverage",
}) {
  if (!websocketUrl?.startsWith("wss://")) throw new Error("Conversation Relay requires a wss:// URL");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<Response>",
    "  <Connect>",
    `    <ConversationRelay url="${escapeXml(websocketUrl)}" voice="${escapeXml(voice)}" language="${escapeXml(language)}"` +
      ` interruptible="true" dtmfDetection="true" partialPrompts="true" hints="${escapeXml(hints)}">`,
    `      <Parameter name="leadId" value="${escapeXml(leadId)}" />`,
    // Single-use session token issued by /twiml after every spend guard
    // passed. The bridge refuses setup without it, so opening the public
    // wss:// URL directly cannot bypass the allowlist, caps or rate limit.
    ...(relayToken ? [`      <Parameter name="relayToken" value="${escapeXml(relayToken)}" />`] : []),
    "    </ConversationRelay>",
    "  </Connect>",
    "</Response>",
  ].join("\n");
}

/**
 * Split reply text into speakable chunks: sentences first, long sentences
 * at clause boundaries. The first chunk is deliberately short so TTS can
 * start almost immediately.
 */
export function chunkForSpeech(text, maxChunk = 150) {
  const sentences = String(text).match(/[^.!?]+[.!?]+["']?\s*|[^.!?]+$/g) ?? [];
  const chunks = [];
  for (const sentence of sentences) {
    let rest = sentence.trim();
    while (rest.length > maxChunk) {
      const cut = Math.max(rest.lastIndexOf(", ", maxChunk), rest.lastIndexOf(" ", maxChunk));
      if (cut <= 0) break;
      chunks.push(rest.slice(0, cut + 1).trim());
      rest = rest.slice(cut + 1).trim();
    }
    if (rest) chunks.push(rest);
  }
  return chunks.filter(Boolean);
}

/** p50/p95/max over recorded turn latencies (ms). */
export function summarizeLatency(turns) {
  const values = turns.map((t) => t.latencyMs).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!values.length) return { turns: 0, p50Ms: null, p95Ms: null, maxMs: null };
  const at = (q) => values[Math.min(values.length - 1, Math.floor(q * values.length))];
  return { turns: values.length, p50Ms: at(0.5), p95Ms: at(0.95), maxMs: values.at(-1) };
}

/**
 * Bridges one Conversation Relay WebSocket to a CallSession.
 * `send` is injected so this is unit-testable without a network.
 * Options: llm (StreamingLlm|null), nowMs, silenceMs, scheduler
 * ({set, clear}, injectable for tests; defaults to setTimeout).
 */
export class RelayBridge {
  constructor(queue, send, { llm = null, nowMs = () => performance.now(), silenceMs = 12000, scheduler, validateRelayToken = null } = {}) {
    this.validateRelayToken = validateRelayToken;
    this.queue = queue;
    this.send = send;
    this.llm = llm;
    this.nowMs = nowMs;
    this.silenceMs = silenceMs;
    this.scheduler = scheduler ?? {
      set: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; },
      clear: (t) => clearTimeout(t),
    };
    this.session = null;
    this.turnLatencies = [];
    this.abortCurrent = null;
    this.silenceTimer = null;
    this.lastCallerSaid = "";
  }

  #sendText(token, last) {
    this.send(JSON.stringify({ type: "text", token, last, interruptible: true }));
  }

  #armSilenceTimer() {
    this.#clearSilenceTimer();
    if (!this.session || this.session.ended || !this.silenceMs) return;
    this.silenceTimer = this.scheduler.set(() => {
      if (!this.session || this.session.ended) return;
      const action = this.session.handleSilence();
      void this.#speak(action, this.nowMs());
      this.#armSilenceTimer();
    }, this.silenceMs);
  }

  #clearSilenceTimer() {
    if (this.silenceTimer !== null) this.scheduler.clear(this.silenceTimer);
    this.silenceTimer = null;
  }

  /**
   * Speak an engine action. Deterministic wording streams in chunks.
   * With an LLM, wording streams sentence-by-sentence through the
   * boundary firewall; any failure before the first sentence falls back
   * to the deterministic wording, so the caller never hears dead air.
   */
  async #speak(action, promptAt = this.nowMs()) {
    if (!action.text) {
      if (action.endCall) this.send(JSON.stringify({ type: "end" }));
      return action;
    }
    let firstTokenAt = null;
    const emit = (chunk, last) => {
      if (firstTokenAt === null) firstTokenAt = this.nowMs();
      this.#sendText(chunk, last);
    };

    if (this.llm && !action.endCall) {
      const spoken = await this.#speakViaLlm(action, emit).catch(() => false);
      if (!spoken) this.#speakDeterministic(action, emit);
    } else {
      this.#speakDeterministic(action, emit);
    }

    if (firstTokenAt !== null) {
      this.turnLatencies.push({ act: action.act ?? action.type, latencyMs: Math.round((firstTokenAt - promptAt) * 1000) / 1000 });
    }
    if (action.endCall) {
      this.#clearSilenceTimer();
      this.send(JSON.stringify({ type: "end" }));
    } else {
      this.#armSilenceTimer();
    }
    return action;
  }

  #speakDeterministic(action, emit) {
    const chunks = chunkForSpeech(action.text);
    chunks.forEach((chunk, i) => emit(i === 0 ? chunk : ` ${chunk}`, i === chunks.length - 1));
  }

  async #speakViaLlm(action, emit) {
    const { lead } = this.session;
    const controller = new AbortController();
    this.abortCurrent = controller;
    let sentAny = false;
    try {
      const tokens = (async function* (stream) {
        for await (const event of stream) {
          if (event.type === "token") yield event.text;
          // Tool calls from the model are executed only through the same
          // fenced registry the engine uses, never directly.
          if (event.type === "tool_calls") {
            for (const call of event.calls) {
              this.queue.tools.execute(call.name, call.arguments, { lead, approval: lead.approval });
            }
          }
        }
      }).call(this, this.llm.streamTurn({
        systemPrompt: buildSystemPrompt({ lead, approval: lead.approval }),
        act: `${action.act}: "${action.text}"`,
        callerSaid: this.lastCallerSaid,
        signal: controller.signal,
      }));

      for await (const sentence of streamSentences(tokens)) {
        const screened = screenSentence(sentence, lead.approval.approvedFacts);
        const speakable = screened.ok ? sentence : FIREWALL_DEFERRAL;
        // Speak each sentence the moment it clears the firewall; the
        // empty final token below closes the turn (last=true).
        emit(sentAny ? ` ${speakable}` : speakable, false);
        sentAny = true;
        if (!screened.ok) break; // stop generation after a blocked sentence
      }
      if (!sentAny) return false;
      emit("", true);
      return true;
    } catch (error) {
      if (sentAny) {
        emit("", true); // already speaking: close the turn cleanly
        return true;
      }
      if (controller.signal.aborted) return true; // caller barged in; yield
      return false;
    } finally {
      if (this.abortCurrent === controller) this.abortCurrent = null;
    }
  }

  async handleMessage(raw) {
    let message;
    try { message = JSON.parse(raw); } catch { return { type: "ignored", reason: "invalid_json" }; }
    const promptAt = this.nowMs();

    switch (message.type) {
      case "setup": {
        if (this.validateRelayToken && !this.validateRelayToken(message.customParameters?.relayToken)) {
          this.send(JSON.stringify({ type: "end" }));
          return { type: "refused", reason: "invalid_relay_token" };
        }
        const leadId = message.customParameters?.leadId;
        try {
          this.session = this.queue.startCall(leadId);
        } catch (error) {
          this.send(JSON.stringify({ type: "end" }));
          return { type: "refused", reason: error.message };
        }
        return this.#speak(this.session.greeting(), promptAt);
      }
      case "prompt": {
        if (!this.session) return { type: "ignored", reason: "no_session" };
        // Partial transcript: pre-arm intent, never speak over the caller.
        if (message.last === false) return this.session.notePartial(message.voicePrompt ?? "");
        this.lastCallerSaid = message.voicePrompt ?? "";
        return this.#speak(
          this.session.handleUtterance(this.lastCallerSaid, { confidence: message.confidence ?? 1 }),
          promptAt
        );
      }
      case "interrupt": {
        if (!this.session) return { type: "ignored", reason: "no_session" };
        this.abortCurrent?.abort(new Error("caller_barged_in"));
        this.#clearSilenceTimer();
        return this.session.handleInterrupt(message.utteranceUntilInterrupt ?? "");
      }
      case "dtmf": {
        if (!this.session) return { type: "ignored", reason: "no_session" };
        return this.#speak(this.session.handleDtmf(message.digit), promptAt);
      }
      case "info":
        return { type: "info", name: message.name ?? null };
      case "error":
        return { type: "error", reason: message.description ?? "relay_error" };
      default:
        return { type: "ignored", reason: `unknown_type_${message.type}` };
    }
  }
}
