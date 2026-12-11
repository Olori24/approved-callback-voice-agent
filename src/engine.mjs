// Approved Callback — core engine (transport-agnostic, zero dependencies).
//
// Design rule that defines the product: the agent NEVER dials on its own.
// A human approves each callback and sets its boundaries (approved facts,
// topics that must be deferred to a person). During the call the agent
// discloses it is AI, checks consent, qualifies the lead, refuses to invent
// prices/promises/coverage, and hands off when consent or confidence fails.
// Every step is written to an audit trail.

const OPT_OUT = /\b(stop|do not call|don't call|remove me|unsubscribe|leave me alone)\b/i;
const NEGATIVE = /\b(no|not now|busy|bad time|later)\b/i;
const AFFIRMATIVE = /\b(yes|yeah|yep|sure|okay|ok|go ahead|fine)\b/i;
const HUMAN_REQUEST = /\b(human|person|agent|someone real|representative|talk to)\b/i;
const PRICE_QUESTION = /\b(price|cost|how much|premium|quote|fee|charge)\b/i;
const COVERAGE_QUESTION = /\b(cover|coverage|covered|claim|exclusion|policy)\b/i;

export class CallbackQueue {
  constructor({ now = () => new Date().toISOString() } = {}) {
    this.now = now;
    this.leads = new Map();
    this.suppressionList = new Set();
    this.audit = [];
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
  }

  #say(text) {
    this.transcript.push({ speaker: "agent", text });
    return { type: "say", text, endCall: this.ended, handoff: Boolean(this.handoffReason) };
  }

  /** Opening line: AI disclosure + why we are calling + consent check. */
  greeting() {
    const { name, enquiry, approval } = this.lead;
    this.stage = "consent";
    return this.#say(
      `Hello ${name}, this is an AI assistant calling on behalf of the team about your enquiry: "${enquiry}". ` +
      `A member of the team reviewed it and asked me to call. Is now an okay time for two quick minutes?`
    );
  }

  /** Handle one caller utterance. Returns the agent's next action. */
  handleUtterance(text, { confidence = 1 } = {}) {
    if (this.ended) return { type: "ended", text: "", endCall: true, handoff: Boolean(this.handoffReason) };
    const utterance = String(text ?? "").trim();
    this.transcript.push({ speaker: "caller", text: utterance });

    if (OPT_OUT.test(utterance)) return this.#optOut();
    if (confidence < 0.45) return this.#handoff("low_confidence", "I'm sorry, I'm not confident I heard that correctly, and I don't want to guess. I'll have a person call you back with the details so far.");
    if (HUMAN_REQUEST.test(utterance) && this.stage !== "consent") {
      return this.#handoff("caller_requested_human", "Of course. I'll pass everything to a person on the team, and they'll call you back on this number.");
    }
    if (PRICE_QUESTION.test(utterance)) return this.#defer("pricing");
    if (COVERAGE_QUESTION.test(utterance)) return this.#defer("coverage");

    switch (this.stage) {
      case "consent": return this.#consent(utterance);
      case "qualifying": return this.#qualify(utterance);
      default: return this.#handoff("unexpected_stage", "Let me have a person take it from here so nothing is missed.");
    }
  }

  /** Caller interrupted the agent mid-sentence: stop, acknowledge, listen. */
  handleInterrupt(partialHeard = "") {
    this.transcript.push({ speaker: "system", text: `interrupted${partialHeard ? `: ${partialHeard}` : ""}` });
    if (this.ended) return { type: "ended", text: "", endCall: true, handoff: Boolean(this.handoffReason) };
    return this.#say("Sorry — go ahead, I'm listening.");
  }

  #consent(utterance) {
    if (NEGATIVE.test(utterance) && !AFFIRMATIVE.test(utterance)) {
      this.ended = true;
      this.queue.recordOutcome(this.lead.id, this.#outcome("declined_callback"));
      return this.#say("No problem at all. I won't keep you. If you'd like, reply to our message whenever it suits you. Goodbye.");
    }
    if (!AFFIRMATIVE.test(utterance)) {
      return this.#say("Just to be sure I have your permission: is it okay to continue for two minutes?");
    }
    this.stage = "qualifying";
    return this.#say(`Thank you. ${QUESTIONS[0].prompt}`);
  }

  #qualify(utterance) {
    if (utterance.length < 2) return this.#say("I didn't catch that — could you say it once more?");
    const question = QUESTIONS[this.questionIndex];
    this.answers[question.key] = utterance;
    this.questionIndex += 1;
    if (this.questionIndex < QUESTIONS.length) return this.#say(QUESTIONS[this.questionIndex].prompt);
    this.ended = true;
    const outcome = this.#outcome("qualified");
    this.queue.recordOutcome(this.lead.id, outcome);
    return this.#say(
      `Thank you, ${this.lead.name}. I've recorded that and a person from the team will follow up ${this.answers.contactPreference?.toLowerCase().includes("whatsapp") ? "on WhatsApp" : "by phone"}. Goodbye for now.`
    );
  }

  /** Guardrail: never invent prices/coverage. State only approved facts. */
  #defer(topic) {
    const { approvedFacts, deferTopics } = this.lead.approval;
    if (deferTopics.includes(topic)) {
      const fact = approvedFacts.find((f) => f.topic === topic);
      const lead = fact ? `${fact.text} ` : "";
      return this.#say(`${lead}For exact ${topic} details I won't guess — a person on the team will confirm that with you directly. Shall we finish the two quick questions so they have everything they need?`);
    }
    return this.#handoff(`unapproved_topic_${topic}`, "That's one for a person on the team, so you get an exact answer. I'll pass your enquiry over now.");
  }

  #optOut() {
    this.ended = true;
    this.queue.recordOutcome(this.lead.id, this.#outcome("opted_out"));
    return this.#say("Understood. I've removed this number from our callback list and we won't call again. Goodbye.");
  }

  #handoff(reason, message) {
    this.ended = true;
    this.handoffReason = reason;
    this.queue.recordOutcome(this.lead.id, this.#outcome("handoff_to_human", reason));
    return this.#say(message);
  }

  #outcome(status, handoffReason = null) {
    return {
      status,
      handoff: status === "handoff_to_human",
      handoffReason,
      answers: { ...this.answers },
      approver: this.lead.approval.approver,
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
    parts.push(`Callback approved by ${this.lead.approval.approver}.`);
    return parts.join(" ");
  }
}
