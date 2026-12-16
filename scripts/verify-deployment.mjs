#!/usr/bin/env node
// Verify a deployed Approved Callback server end to end, without Twilio:
//   node scripts/verify-deployment.mjs https://your-app.onrender.com
//   node scripts/verify-deployment.mjs http://localhost:8080 --skip-ws
// Checks: /health (and cold-start time), /twiml returns Conversation Relay
// TwiML with a wss:// URL, then a real WebSocket session against /relay
// (setup -> greeting -> "yes" -> question -> DTMF 9 human handoff).
// NOTE: the WSS check consumes one daily-cap call slot on the server.
// Exit code 0 = all checks passed, 1 = a check failed.
const base = (process.argv[2] ?? "").replace(/\/$/, "");
const skipWs = process.argv.includes("--skip-ws");
if (!base) {
  console.error("Usage: node scripts/verify-deployment.mjs <base-url> [--skip-ws]");
  process.exit(1);
}

let failures = 0;
const pass = (msg) => console.log(`PASS  ${msg}`);
const fail = (msg) => { failures += 1; console.log(`FAIL  ${msg}`); };

// 1. Health + cold-start timing. Twilio gives a voice webhook ~15s total,
//    so a health response slower than that means the first caller after a
//    spin-down would hear an error. See docs/DEPLOYMENT.md (keep-alive).
{
  const t0 = Date.now();
  try {
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(90_000) });
    const ms = Date.now() - t0;
    const body = await res.json().catch(() => ({}));
    if (res.ok && body.ok) pass(`/health 200 in ${ms}ms (callsEnabled=${body.callsEnabled}, callsRemainingToday=${body.callsRemainingToday})`);
    else fail(`/health returned ${res.status}: ${JSON.stringify(body)}`);
    if (ms > 15_000) console.log(`WARN  cold start ${ms}ms exceeds Twilio's ~15s voice-webhook budget, keep-alive ping is not working`);
    else if (ms > 3_000) console.log(`WARN  slow response ${ms}ms, possible cold start`);
  } catch (err) {
    fail(`/health unreachable: ${err.message}`);
  }
}

// 2. TwiML must connect the call to Conversation Relay over wss://.
let wssUrl = null;
let relayToken = null;
{
  try {
    const res = await fetch(`${base}/twiml?leadId=lead-demo-1`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ From: "+10000000000", To: "+10000000001", CallSid: "CA-verify" }),
      signal: AbortSignal.timeout(30_000),
    });
    const twiml = await res.text();
    wssUrl = twiml.match(/<ConversationRelay url="([^"]+)"/)?.[1] ?? null;
    relayToken = twiml.match(/<Parameter name="relayToken" value="([^"]+)"/)?.[1] ?? null;
    if (res.ok && wssUrl?.startsWith("wss://")) pass(`/twiml returns ConversationRelay TwiML (wss: ${wssUrl})`);
    else if (twiml.includes("<Say>")) fail("/twiml refused the call (kill switch, allowlist, or cap), check env vars");
    else fail(`/twiml unexpected response ${res.status}: ${twiml.slice(0, 200)}`);
  } catch (err) {
    fail(`/twiml unreachable: ${err.message}`);
  }
}

// 3. Real WebSocket session against /relay, speaking the Relay protocol.
if (!skipWs && wssUrl) {
  if (typeof WebSocket === "undefined") {
    fail("global WebSocket unavailable, use Node >= 22 for the WSS check, or pass --skip-ws");
  } else {
    const relayUrl = base.replace(/^http/, "ws") + "/relay";
    const messages = [];
    const waiters = [];
    const socket = new WebSocket(relayUrl);
    const nextMessage = (timeoutMs = 10_000) => new Promise((resolve, reject) => {
      if (messages.length) return resolve(messages.shift());
      const timer = setTimeout(() => reject(new Error("timed out waiting for relay message")), timeoutMs);
      waiters.push((msg) => { clearTimeout(timer); resolve(msg); });
    });
    // The bridge may stream speech in chunks (last:false); reassemble each
    // utterance into one message before handing it to the checks.
    let pendingText = "";
    socket.addEventListener("message", (event) => {
      let msg = JSON.parse(event.data);
      if (msg.type === "text" && msg.last === false) { pendingText += msg.token; return; }
      if (msg.type === "text" && pendingText) { msg = { ...msg, token: pendingText + msg.token }; pendingText = ""; }
      if (waiters.length) waiters.shift()(msg);
      else messages.push(msg);
    });
    try {
      await new Promise((resolve, reject) => {
        socket.addEventListener("open", resolve, { once: true });
        socket.addEventListener("error", () => reject(new Error(`cannot open ${relayUrl}`)), { once: true });
        setTimeout(() => reject(new Error("WSS connect timed out")), 30_000);
      });
      pass(`WSS connected to ${relayUrl}`);

      socket.send(JSON.stringify({ type: "setup", customParameters: { leadId: "lead-demo-1", ...(relayToken ? { relayToken } : {}) } }));
      const greeting = await nextMessage();
      if (greeting.type === "text" && /AI assistant/.test(greeting.token)) pass(`greeting discloses AI: "${greeting.token.slice(0, 80)}…"`);
      else fail(`unexpected greeting: ${JSON.stringify(greeting)}`);

      socket.send(JSON.stringify({ type: "prompt", voicePrompt: "yes, go ahead", confidence: 0.95 }));
      const question = await nextMessage();
      if (question.type === "text" && question.token.length > 0) pass(`consent accepted, agent asks: "${question.token.slice(0, 80)}…"`);
      else fail(`unexpected reply to consent: ${JSON.stringify(question)}`);

      socket.send(JSON.stringify({ type: "dtmf", digit: "9" }));
      const handoff = await nextMessage();
      if (handoff.type === "text" && /person/.test(handoff.token)) pass("DTMF 9 triggers human handoff");
      else fail(`unexpected DTMF 9 reply: ${JSON.stringify(handoff)}`);
      const end = await nextMessage().catch(() => null);
      if (end?.type === "end") pass("relay session ends cleanly after handoff");
    } catch (err) {
      fail(`WSS session: ${err.message}`);
    } finally {
      try { socket.close(); } catch {}
    }
  }
} else if (skipWs) {
  console.log("SKIP  WSS session check (--skip-ws)");
}

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
