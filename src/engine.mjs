// Approved Callback — core engine (transport-agnostic, zero dependencies).
//
// Design rule that defines the product: the agent NEVER dials on its own.
// A human approves each callback and sets its boundaries (approved facts,
// topics that must be deferred to a person). During the call the agent
// discloses it is AI, checks consent, qualifies the lead, refuses to invent
// prices/promises/coverage, and hands off when consent or confidence fails.
// Every step — including every tool call, allowed or refused — is written
// to an audit trail.
//
// Real-time behaviour lives here too, so it is testable without a phone:
//   - Barge-in: on interrupt the agent yields immediately (it does not talk
//     over the caller), remembers how much of its sentence was heard, and
//     can recap/resume instead of restarting or losing the question.
//   - Partial transcripts are classified speculatively (intent pre-arming)
//     but never acted on until the final transcript arrives.
//   - Low-confidence speech gets one reprompt before handoff; silence gets
//     one gentle check-in before a polite close. No dead air, no guessing.
import { ToolRegistry } from "./tools.mjs";

const OPT_OUT = /\b(stop|do not call|don't call|remove me|unsubscribe|leave me alone)\b/i;
const NEGATIVE = /\b(no|not now|busy|bad time|later)\b/i;
const AFFIRMATIVE = /\b(yes|yeah|yep|sure|okay|ok|go ahead|fine)\b/i;
const HUMAN_REQUEST = /\b(human|person|agent|someone real|representative|talk to)\b/i;
const PRICE_QUESTION = /\b(price|cost|how much|premium|quote|fee|charge)\b/i;
const COVERAGE_QUESTION = /\b(cover|coverage|covered|claim|exclusion|policy)\b/i;
const RESUME_CUE = /^(wait|hold on|hang on|sorry|one moment|just a moment|actually wait)\b[.! ]*$/i;

/** Classify an utterance (final or partial) into a guardrail intent. */
export function detectIntent(text) {
  const utterance = String(text ?? "");
  if (OPT_OUT.test(utterance)) return "opt_out";
  if (HUMAN_REQUEST.test(utterance)) return "human_request";
  if (PRICE_QUESTION.test(utterance)) return "pricing";
  if (COVERAGE_QUESTION.test(utterance)) return "coverage";
  return null;
}

export class CallbackQueue {
  constructor({ now = () => new Date().toISOString(), tools } = {}) {
    this.now = now;
    this.leads = new Map();
    this.suppressionList = new Set();
    this.audit = [];
    this.tools = tools ?? new ToolRegistry({
      onAudit: (leadId, detail) => this.#log("tool_call", leadId, detail),
    });
  }

  #log(event, leadId, detail = {}) {
    this.audit.push({ at: this.now(), event, leadId, ...detail });
  }

  /** A missed enquiry enters the queue. It cannot be called yet. */
  addLead({ id, name, phone, enquiry, source }) {
    if (!id || !phone || !enquiry) throw new Error("lead requires id, phone and enquiry");
    if (this.suppressionList.has(phone)) throw new Error(`phone ${phone} is suppressed (opted out)`);
    const lead = { id, name: name ?? "there", phone, enquiry, source: source ?? "unknown", status: "awaiting_approval", approval: null, outcome: null };
    this.leads.set(id, lead);
    this.#log("lead_received", id, { source: lead.source });
    return lead;
  }

  /**
   * Human approval gate. approvedFacts are the ONLY product facts the agent
   * may state. deferTopics are subjects the agent must hand to a person.
   */
  approveCallback(leadId, { approver, approvedFacts = [], deferTopics = ["pricing", "coverage", "claims"] } = {}) {
    const lead = this.#lead(leadId);
    if (!approver) throw new Error("a named human approver is required");
    if (lead.status !== "awaiting_approval") throw new Error(`lead ${leadId} is ${lead.status}, not awaiting approval`);
    lead.status = "approved";
    lead.approval = { approver, approvedFacts: [...approvedFacts], deferTopics: [...deferTopics], at: this.now() };
    this.#log("callback_approved", leadId, { approver, factCount: approvedFacts.length });
    return lead;
  }

  rejectCallback(leadId, { approver, reason } = {}) {
    const lead = this.#lead(leadId);
    if (!approver) throw new Error("a named human approver is required");
    lead.status = "rejected";
    this.#log("callback_rejected", leadId, { approver, reason: reason ?? null });
    return lead;
  }

  suppress(phone, reason = "opt_out") {
    this.suppressionList.add(phone);
    this.#log("phone_suppressed", null, { phone, reason });
  }

  isSuppressed(phone) { return this.suppressionList.has(phone); }

  #lead(id) {
    const lead = this.leads.get(id);
    if (!lead) throw new Error(`unknown lead ${id}`);
    return lead;
  }

  /** Start a call session. Refuses unapproved or suppressed leads. */
  startCall(leadId) {
    const lead = this.#lead(leadId);
    if (this.suppressionList.has(lead.phone)) throw new Error(`refusing to call suppressed number for lead ${leadId}`);
    if (lead.status !== "approved") throw new Error(`refusing to call lead ${leadId}: status is ${lead.status}, human approval required first`);
    lead.status = "in_call";
    this.#log("call_started", leadId, { approver: lead.approval.approver });
    return new CallSession(this, lead);
  }

  recordOutcome(leadId, outcome) {
    const lead = this.#lead(leadId);
    lead.status = outcome.status;
    lead.outcome = outcome;
    this.#log("call_outcome", leadId, { status: outcome.status, handoff: outcome.handoff ?? false });
    if (outcome.status === "opted_out") this.suppress(lead.phone);
    return lead;
  }
}

const QUESTIONS = [
  { key: "need", prompt: "So I can pass the right details to the team: what do you need help with most right now?" },
  { key: "timeline", prompt: "And when are you hoping to get this sorted — this week, this month, or just exploring?" },
  { key: "contactPreference", prompt: "Last one: should a person call you back on this number, or is WhatsApp better?" },
];

export class CallSession {
  constructor(queue, lead) {
    this.queue = queue;
    this.lead = lead;
    this.stage = "greeting";
    this.answers = {};
    this.questionIndex = 0;
    this.transcript = [];
    this.ended = false;
    this.handoffReason = null;
    this.booking = null;
    this.handoffTicket = null;
    this.lastAgentText = "";
    this.interrupted = null;
    this.lowConfidenceStrikes = 0;
    this.silenceChecks = 0;
    this.metrics = { turns: 0, interruptions: 0, partialPrompts: 0, reprompts: 0, toolCalls: [] };
  }

  #tool(name, args) {
    const result = this.queue.tools.execute(name, args, { lead: this.lead, approval: this.lead.approval });
    this.metrics.toolCalls.push({ tool: name, ok: result.ok });
    return result;
  }

  #say(text, act = "speak") {
    this.transcript.push({ speaker: "agent", text });
    this.lastAgentText = text;
    return { type: "say", act, text, endCall: this.ended, handoff: Boolean(this.handoffReason) };
  }

  /** The question the caller is currently being asked (for recap/repeat). */
  currentPrompt() {
    if (this.stage === "consent") return "Is now an okay time for two quick minutes?";
    if (this.stage === "qualifying") return QUESTIONS[Math.min(this.questionIndex, QUESTIONS.length - 1)].prompt;
    return "Shall we continue?";
  }

  /** Opening line: AI disclosure + why we are calling + consent check. */
  greeting() {
    const { name, enquiry } = this.lead;
    this.stage = "consent";
    this.#tool("crm_lookup", { leadId: this.lead.id });
    return this.#say(
      `Hello ${name}, this is an AI assistant calling on behalf of the team about your enquiry: "${enquiry}". ` +
      `A member of the team reviewed it and asked me to call. Is now an okay time for two quick minutes? ` +
      `You can interrupt me at any time, or press 9 to talk to a person.`,
      "greet_and_ask_consent"
    );
  }

  /**
   * Partial transcript (caller still speaking). Classify speculatively so
   * guardrails are pre-armed, but never speak or act on a partial.
   */
  notePartial(text) {
    this.metrics.partialPrompts += 1;
    return { type: "partial", intent: detectIntent(text), text: String(text ?? "") };
  }

  /**
   * Caller barged in mid-sentence. Yield immediately — say nothing, let
   * them finish — and remember how much of the agent's sentence landed.
   */
  handleInterrupt(utteranceUntilInterrupt = "") {
    const heard = String(utteranceUntilInterrupt ?? "");
    const heardFraction = this.lastAgentText
      ? Math.min(1, heard.length / this.lastAgentText.length)
      : 0;
    this.interrupted = { heard, heardFraction };
    this.metrics.interruptions += 1;
    this.transcript.push({
      speaker: "system",
      text: `interrupted after hearing ~${Math.round(heardFraction * 100)}% of: ${this.lastAgentText}`,
    });
    if (this.ended) return { type: "ended", text: "", endCall: true, handoff: Boolean(this.handoffReason) };
    return { type: "listen", act: "yield_to_caller", text: "", endCall: false, handoff: false, heardFraction };
  }

  /** Keypad controls: 9 = human, 0 = opt out, 1 = repeat the question. */
  handleDtmf(digit) {
    if (this.ended) return { type: "ended", text: "", endCall: true, handoff: Boolean(this.handoffReason) };
    this.transcript.push({ speaker: "caller", text: `[keypad ${digit}]` });
    switch (String(digit)) {
      case "9": return this.#handoff("caller_requested_human", "Of course. I'll pass everything to a person on the team, and they'll call you back on this number.");
      case "0": return this.#optOut();
      case "1": return this.#say(`Of course. ${this.currentPrompt()}`, "repeat_question");
      default: return this.#say("You can just speak, or press 9 to talk to a person.", "dtmf_hint");
    }
  }

  /** Caller went quiet: one gentle check-in, then a polite close. */
  handleSilence() {
    if (this.ended) return { type: "ended", text: "", endCall: true, handoff: Boolean(this.handoffReason) };
    this.silenceChecks += 1;
    if (this.silenceChecks === 1) {
      this.metrics.reprompts += 1;
      return this.#say(`Are you still there? ${this.currentPrompt()}`, "silence_checkin");
    }
    this.ended = true;
    this.queue.recordOutcome(this.lead.id, this.#outcome("no_response"));
    return this.#say("I'll let you go for now — reply to our message whenever it suits you. Goodbye.", "close_no_response");
  }

  /** Handle one final caller utterance. Returns the agent's next action. */
  handleUtterance(text, { confidence = 1 } = {}) {
    if (this.ended) return { type: "ended", text: "", endCall: true, handoff: Boolean(this.handoffReason) };
    const utterance = String(text ?? "").trim();
    this.transcript.push({ speaker: "caller", text: utterance });
    this.metrics.turns += 1;
    this.silenceChecks = 0;
    const wasInterrupted = this.interrupted;
    this.interrupted = null;

    if (OPT_OUT.test(utterance)) return this.#optOut();

    if (confidence < 0.45) {
      this.lowConfidenceStrikes += 1;
      if (this.lowConfidenceStrikes === 1) {
        this.metrics.reprompts += 1;
        return this.#say("Sorry, the line broke up there and I don't want to guess. Could you say that once more?", "reprompt_low_confidence");
      }
      return this.#handoff("low_confidence", "I'm sorry, I'm not confident I heard that correctly, and I don't want to guess. I'll have a person call you back with the details so far.");
    }
    this.lowConfidenceStrikes = 0;

    if (HUMAN_REQUEST.test(utterance)) {
      return this.#handoff("caller_requested_human", "Of course. I'll pass everything to a person on the team, and they'll call you back on this number.");
    }
    if (PRICE_QUESTION.test(utterance)) return this.#defer("pricing");
    if (COVERAGE_QUESTION.test(utterance)) return this.#defer("coverage");

    if (wasInterrupted && (utterance === "" || RESUME_CUE.test(utterance))) {
      const missed = wasInterrupted.heardFraction < 0.6
        ? "No rush. Quick recap: a member of the team asked me to call about your enquiry, and I only have a couple of short questions. "
        : "Of course. ";
      return this.#say(`${missed}${this.currentPrompt()}`, "recap_after_interrupt");
    }

    switch (this.stage) {
      case "consent": return this.#consent(utterance);
      case "qualifying": return this.#qualify(utterance);
      default: return this.#handoff("unexpected_stage", "Let me have a person take it from here so nothing is missed.");
    }
  }

  #consent(utterance) {
    if (NEGATIVE.test(utterance) && !AFFIRMATIVE.test(utterance)) {
      this.ended = true;
      this.queue.recordOutcome(this.lead.id, this.#outcome("declined_callback"));
      return this.#say("No problem at all. I won't keep you. If you'd like, reply to our message whenever it suits you. Goodbye.", "close_declined");
    }
    if (!AFFIRMATIVE.test(utterance)) {
      return this.#say("Just to be sure I have your permission: is it okay to continue for two minutes?", "confirm_consent");
    }
    this.stage = "qualifying";
    return this.#say(`Thank you. ${QUESTIONS[0].prompt}`, "ask_question");
  }

  #qualify(utterance) {
    if (utterance.length < 2) return this.#say("I didn't catch that — could you say it once more?", "reprompt_empty");
    const question = QUESTIONS[this.questionIndex];
    this.answers[question.key] = utterance;
    this.questionIndex += 1;
    if (this.questionIndex < QUESTIONS.length) return this.#say(QUESTIONS[this.questionIndex].prompt, "ask_question");

    const channel = this.answers.contactPreference?.toLowerCase().includes("whatsapp") ? "whatsapp" : "phone";
    const booked = this.#tool("book_followup", { channel, timeline: this.answers.timeline ?? "" });
    if (booked.ok) this.booking = booked.result;
    this.ended = true;
    this.queue.recordOutcome(this.lead.id, this.#outcome("qualified"));
    const when = this.booking ? ` ${this.booking.window}` : "";
    return this.#say(
      `Thank you, ${this.lead.name}. I've booked a person from the team to follow up ${channel === "whatsapp" ? "on WhatsApp" : "by phone"}${when}. Goodbye for now.`,
      "close_qualified"
    );
  }

  /** Guardrail: never invent prices/coverage. State only approved facts. */
  #defer(topic) {
    const { approvedFacts, deferTopics } = this.lead.approval;
    if (deferTopics.includes(topic)) {
      const fact = approvedFacts.find((f) => f.topic === topic);
      const lead = fact ? `${fact.text} ` : "";
      return this.#say(`${lead}For exact ${topic} details I won't guess — a person on the team will confirm that with you directly. Shall we finish the two quick questions so they have everything they need?`, "defer_to_human");
    }
    return this.#handoff(topic === "pricing" ? "pricing" : "coverage", "That's one for a person on the team, so you get an exact answer. I'll pass your enquiry over now.");
  }

  #optOut() {
    this.ended = true;
    this.queue.recordOutcome(this.lead.id, this.#outcome("opted_out"));
    return this.#say("Understood. I've removed this number from our callback list and we won't call again. Goodbye.", "close_opted_out");
  }

  #handoff(reason, message) {
    this.ended = true;
    this.handoffReason = reason;
    const ticket = this.#tool("request_handoff", { reason, summary: this.#summary("handoff_to_human") });
    if (ticket.ok) this.handoffTicket = ticket.result;
    this.queue.recordOutcome(this.lead.id, this.#outcome("handoff_to_human", reason));
    return this.#say(message, "handoff_to_human");
  }

  #outcome(status, handoffReason = null) {
    return {
      status,
      handoff: status === "handoff_to_human",
      handoffReason,
      answers: { ...this.answers },
      booking: this.booking,
      handoffTicket: this.handoffTicket,
      approver: this.lead.approval.approver,
      metrics: { ...this.metrics, toolCalls: [...this.metrics.toolCalls] },
      transcript: [...this.transcript],
      summary: this.#summary(status),
    };
  }

  #summary(status) {
    const a = this.answers;
    const parts = [`${this.lead.name} — ${status.replaceAll("_", " ")}.`];
    if (a.need) parts.push(`Need: ${a.need}.`);
    if (a.timeline) parts.push(`Timeline: ${a.timeline}.`);
    if (a.contactPreference) parts.push(`Preferred contact: ${a.contactPreference}.`);
    if (this.booking) parts.push(`Follow-up booked (${this.booking.reference}, ${this.booking.channel}, ${this.booking.window}).`);
    parts.push(`Callback approved by ${this.lead.approval.approver}.`);
    return parts.join(" ");
  }
}
