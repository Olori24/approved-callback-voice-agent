// Local end-to-end simulation — no Twilio account, no phone call, no cost.
// Run: npm run demo
// Shows: approval gate, AI disclosure + consent, barge-in with recap,
// pricing guardrail, qualification, book_followup tool call, CRM outcome,
// audit trail (including tool calls).
import { CallbackQueue } from "./engine.mjs";
import { RelayBridge, summarizeLatency } from "./twilio.mjs";

const queue = new CallbackQueue();

console.log("1) Missed enquiry enters the queue (cannot be called yet)");
queue.addLead({ id: "lead-1", name: "Adaeze", phone: "+2348000000000", enquiry: "motor insurance renewal", source: "website_form" });
try { queue.startCall("lead-1"); } catch (e) { console.log(`   approval gate holds: ${e.message}`); }

console.log("\n2) A human approves the callback and sets its boundaries");
queue.approveCallback("lead-1", {
  approver: "Bolaji (operator)",
  approvedFacts: [{ topic: "pricing", text: "Renewal quotes are confirmed by the team after a quick document check." }],
  deferTopics: ["pricing", "coverage", "claims"],
});

console.log("\n3) The call, over the real Conversation Relay bridge (streamed TTS chunks)");
const sent = [];
const bridge = new RelayBridge(queue, (payload) => sent.push(JSON.parse(payload)), { silenceMs: 0 });
const say = (label, action) => { if (action?.text) console.log(`${label}: ${action.text}`); };

say("AGENT ", await bridge.handleMessage(JSON.stringify({ type: "setup", customParameters: { leadId: "lead-1" } })));
console.log("CALLER: [interrupts mid-greeting] wait—");
const yielded = await bridge.handleMessage(JSON.stringify({ type: "interrupt", utteranceUntilInterrupt: "Hello Adaeze, this is an AI" }));
console.log(`AGENT : [yields instantly, heard ~${Math.round(yielded.heardFraction * 100)}% — does not talk over the caller]`);
console.log("CALLER: wait");
say("AGENT ", await bridge.handleMessage(JSON.stringify({ type: "prompt", voicePrompt: "wait", last: true })));
for (const line of [
  "Yes, go ahead.",
  "How much will the premium cost?",
  "I need to renew my motor insurance before it expires.",
  "This week, it expires on Friday.",
  "WhatsApp is better.",
]) {
  console.log(`CALLER: ${line}`);
  say("AGENT ", await bridge.handleMessage(JSON.stringify({ type: "prompt", voicePrompt: line, last: true })));
}
const chunks = sent.filter((m) => m.type === "text");
console.log(`\n   [${chunks.length} streamed TTS chunks sent, last=${chunks.at(-1).last}; turn latency ${JSON.stringify(summarizeLatency(bridge.turnLatencies))}]`);

console.log("\n4) Structured CRM outcome (note the book_followup tool result)");
console.log(JSON.stringify(queue.leads.get("lead-1").outcome, null, 2));
console.log("\n5) Audit trail");
for (const event of queue.audit) console.log(`   ${event.at}  ${event.event}  ${event.leadId ?? ""}${event.tool ? `  tool=${event.tool} ok=${event.ok}` : ""}`);
