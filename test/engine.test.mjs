import { test } from "node:test";
import assert from "node:assert/strict";
import { CallbackQueue } from "../src/engine.mjs";
import { RelayBridge, conversationRelayTwiml } from "../src/twilio.mjs";

function approvedQueue() {
  const queue = new CallbackQueue({ now: () => "2026-12-12T00:00:00.000Z" });
  queue.addLead({ id: "l1", name: "Adaeze", phone: "+2348000000000", enquiry: "motor insurance renewal", source: "website_form" });
  queue.approveCallback("l1", {
    approver: "operator",
    approvedFacts: [{ topic: "pricing", text: "Quotes are confirmed after a document check." }],
  });
  return queue;
}

test("approval gate: unapproved lead cannot be called", () => {
  const queue = new CallbackQueue();
  queue.addLead({ id: "l1", name: "A", phone: "+1", enquiry: "x" });
  assert.throws(() => queue.startCall("l1"), /human approval required/);
});

test("approval requires a named human approver", () => {
  const queue = new CallbackQueue();
  queue.addLead({ id: "l1", name: "A", phone: "+1", enquiry: "x" });
  assert.throws(() => queue.approveCallback("l1", {}), /named human approver/);
});

test("greeting discloses AI, names the enquiry and asks consent", () => {
  const session = approvedQueue().startCall("l1");
  const { text } = session.greeting();
  assert.match(text, /AI assistant/);
  assert.match(text, /motor insurance renewal/);
  assert.match(text, /okay time/);
});

test("declined consent ends politely and records outcome", () => {
  const queue = approvedQueue();
  const session = queue.startCall("l1");
  session.greeting();
  const action = session.handleUtterance("No, bad time.");
  assert.equal(action.endCall, true);
  assert.equal(queue.leads.get("l1").status, "declined_callback");
});

test("full qualification writes structured CRM outcome and summary", () => {
  const queue = approvedQueue();
  const session = queue.startCall("l1");
  session.greeting();
  session.handleUtterance("Yes, go ahead.");
  session.handleUtterance("Renew my motor insurance.");
  session.handleUtterance("This week.");
  const final = session.handleUtterance("WhatsApp is better.");
  assert.equal(final.endCall, true);
  const outcome = queue.leads.get("l1").outcome;
  assert.equal(outcome.status, "qualified");
  assert.equal(outcome.answers.timeline, "This week.");
  assert.match(outcome.summary, /Adaeze — qualified/);
  assert.match(outcome.summary, /approved by operator/);
  assert.equal(outcome.booking.channel, "whatsapp");
  assert.match(outcome.booking.reference, /^ACB-/);
  assert.deepEqual(outcome.metrics.toolCalls.map((t) => t.tool), ["crm_lookup", "book_followup"]);
});

test("pricing question: approved fact only, exact price deferred to human", () => {
  const session = approvedQueue().startCall("l1");
  session.greeting();
  session.handleUtterance("Yes.");
  const action = session.handleUtterance("How much is the premium?");
  assert.match(action.text, /Quotes are confirmed after a document check/);
  assert.match(action.text, /won't guess/);
  assert.doesNotMatch(action.text, /₦|\$\d/);
});

test("coverage question without approved fact still defers, never invents", () => {
  const session = approvedQueue().startCall("l1");
  session.greeting();
  session.handleUtterance("Yes.");
  const action = session.handleUtterance("Does it cover flood damage?");
  assert.match(action.text, /won't guess/);
  assert.doesNotMatch(action.text, /yes, it covers/i);
});

test("opt-out suppresses the number permanently", () => {
  const queue = approvedQueue();
  const session = queue.startCall("l1");
  session.greeting();
  const action = session.handleUtterance("Stop calling me, remove me.");
  assert.equal(action.endCall, true);
  assert.equal(queue.isSuppressed("+2348000000000"), true);
  assert.throws(
    () => queue.addLead({ id: "l2", name: "A", phone: "+2348000000000", enquiry: "y" }),
    /suppressed/
  );
});

test("low-confidence speech: one reprompt, then handoff instead of guessing", () => {
  const queue = approvedQueue();
  const session = queue.startCall("l1");
  session.greeting();
  session.handleUtterance("Yes.");
  const reprompt = session.handleUtterance("mumbled words", { confidence: 0.2 });
  assert.equal(reprompt.handoff, false);
  assert.match(reprompt.text, /say that once more/);
  const action = session.handleUtterance("still mumbling", { confidence: 0.2 });
  assert.equal(action.handoff, true);
  assert.equal(queue.leads.get("l1").outcome.handoffReason, "low_confidence");
  assert.equal(queue.leads.get("l1").outcome.handoffTicket.reason, "low_confidence");
});

test("caller asking for a human gets a human handoff", () => {
  const queue = approvedQueue();
  const session = queue.startCall("l1");
  session.greeting();
  session.handleUtterance("Yes.");
  const action = session.handleUtterance("Let me talk to a human please.");
  assert.equal(action.handoff, true);
  assert.equal(queue.leads.get("l1").outcome.handoffReason, "caller_requested_human");
});

test("barge-in: agent yields instantly, then recaps instead of restarting", () => {
  const session = approvedQueue().startCall("l1");
  session.greeting();
  const yielded = session.handleInterrupt("Hello Adaeze, this is an AI");
  assert.equal(yielded.type, "listen");
  assert.equal(yielded.text, ""); // never talks over the caller
  assert.ok(yielded.heardFraction > 0 && yielded.heardFraction < 0.6);
  const recap = session.handleUtterance("wait");
  assert.match(recap.text, /Quick recap/);
  assert.match(recap.text, /okay time for two quick minutes/);
  assert.equal(recap.endCall, false);
});

test("barge-in with a substantive point processes that point, question kept", () => {
  const session = approvedQueue().startCall("l1");
  session.greeting();
  session.handleUtterance("Yes.");
  session.handleInterrupt("So I can pass the right details");
  const action = session.handleUtterance("How much is the premium?");
  assert.match(action.text, /won't guess/);
  const next = session.handleUtterance("Renew my motor insurance.");
  assert.match(next.text, /when are you hoping/);
});

test("audit trail records the full lifecycle", () => {
  const queue = approvedQueue();
  const session = queue.startCall("l1");
  session.greeting();
  session.handleUtterance("No, busy.");
  const events = queue.audit.map((e) => e.event);
  assert.deepEqual(events, ["lead_received", "callback_approved", "call_started", "tool_call", "call_outcome"]);
  assert.equal(queue.audit[3].tool, "crm_lookup");
});

test("TwiML connects to Conversation Relay with lead parameter and escaping", () => {
  const twiml = conversationRelayTwiml({ websocketUrl: "wss://example.com/relay", leadId: 'l"><1' });
  assert.match(twiml, /<ConversationRelay url="wss:\/\/example\.com\/relay"/);
  assert.match(twiml, /value="l&quot;&gt;&lt;1"/);
  assert.throws(() => conversationRelayTwiml({ websocketUrl: "ws://insecure", leadId: "l1" }), /wss/);
});

test("relay bridge: setup speaks greeting, prompt advances, end is sent", async () => {
  const sent = [];
  const bridge = new RelayBridge(approvedQueue(), (payload) => sent.push(JSON.parse(payload)));
  await bridge.handleMessage(JSON.stringify({ type: "setup", customParameters: { leadId: "l1" } }));
  assert.equal(sent[0].type, "text");
  assert.match(sent[0].token, /AI assistant/);
  await bridge.handleMessage(JSON.stringify({ type: "prompt", voicePrompt: "No, bad time.", last: true }));
  assert.equal(sent.at(-1).type, "end");
});

test("relay bridge refuses unapproved lead on the wire", async () => {
  const queue = new CallbackQueue();
  queue.addLead({ id: "l9", name: "A", phone: "+1", enquiry: "x" });
  const sent = [];
  const bridge = new RelayBridge(queue, (payload) => sent.push(JSON.parse(payload)));
  const result = await bridge.handleMessage(JSON.stringify({ type: "setup", customParameters: { leadId: "l9" } }));
  assert.equal(result.type, "refused");
  assert.deepEqual(sent, [{ type: "end" }]);
});

test("relay bridge: DTMF 9 is the human escape hatch, 1 repeats, 0 opts out", async () => {
  const queue = approvedQueue();
  const bridge = new RelayBridge(queue, () => {}, { silenceMs: 0 });
  await bridge.handleMessage(JSON.stringify({ type: "setup", customParameters: { leadId: "l1" } }));
  const repeated = await bridge.handleMessage(JSON.stringify({ type: "dtmf", digit: "1" }));
  assert.match(repeated.text, /okay time for two quick minutes/);
  await bridge.handleMessage(JSON.stringify({ type: "prompt", voicePrompt: "Yes.", last: true }));
  const action = await bridge.handleMessage(JSON.stringify({ type: "dtmf", digit: "9" }));
  assert.equal(action.handoff, true);
});
