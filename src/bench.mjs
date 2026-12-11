// Local latency benchmark — engine + chunking only, no network, no Twilio.
// Run: npm run bench
// This measures the part we control: final transcript in → first speakable
// chunk out. Twilio STT/TTS and network time sit on top of this in a live
// call and are reported per-turn by /api/metrics during real calls.
import { CallbackQueue } from "./engine.mjs";
import { RelayBridge, summarizeLatency } from "./twilio.mjs";

const TURNS = [
  "Yes, go ahead.",
  "Wait — how much will the premium cost?",
  "I need to renew my motor insurance before it expires.",
  "This week, it expires on Friday.",
  "WhatsApp is better.",
];

async function runOnce() {
  const queue = new CallbackQueue();
  queue.addLead({ id: "bench", name: "Adaeze", phone: "+2348000000000", enquiry: "motor insurance renewal", source: "bench" });
  queue.approveCallback("bench", {
    approver: "bench-operator",
    approvedFacts: [{ topic: "pricing", text: "Renewal quotes are confirmed by the team after a quick document check." }],
  });
  const bridge = new RelayBridge(queue, () => {}, { silenceMs: 0 });
  await bridge.handleMessage(JSON.stringify({ type: "setup", customParameters: { leadId: "bench" } }));
  for (const turn of TURNS) {
    await bridge.handleMessage(JSON.stringify({ type: "prompt", voicePrompt: turn, last: true }));
  }
  return bridge.turnLatencies;
}

const all = [];
for (let i = 0; i < 200; i += 1) all.push(...(await runOnce()));
const summary = summarizeLatency(all);
console.log(`Approved Callback — local turn latency (transcript → first TTS chunk)`);
console.log(`turns measured : ${summary.turns}`);
console.log(`p50            : ${summary.p50Ms} ms`);
console.log(`p95            : ${summary.p95Ms} ms`);
console.log(`max            : ${summary.maxMs} ms`);
console.log(`Note: excludes Twilio speech-to-text, text-to-speech and network time.`);
