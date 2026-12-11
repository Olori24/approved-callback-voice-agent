// Local end-to-end simulation — no Twilio account, no phone call, no cost.
// Run: npm run demo
import { CallbackQueue } from "./engine.mjs";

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

console.log("\n3) The call");
const session = queue.startCall("lead-1");
const script = [
  null, // greeting
  "Yes, go ahead.",
  "Wait — how much will the premium cost?",
  "I need to renew my motor insurance before it expires.",
  "This week, it expires on Friday.",
  "WhatsApp is better.",
];
for (const line of script) {
  const action = line === null ? session.greeting() : session.handleUtterance(line);
  if (line) console.log(`CALLER: ${line}`);
  console.log(`AGENT : ${action.text}`);
}

console.log("\n4) Structured CRM outcome");
console.log(JSON.stringify(queue.leads.get("lead-1").outcome, null, 2));
console.log("\n5) Audit trail");
for (const event of queue.audit) console.log(`   ${event.at}  ${event.event}  ${event.leadId ?? ""}`);
