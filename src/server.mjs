// HTTP + WebSocket server for Twilio Conversation Relay.
// Run: npm install && npm start   (see docs/DEPLOYMENT.md for hosting)
//
// Spend/abuse guards are env-configured (defaults are demo-safe):
//   CALLS_ENABLED=false          kill switch: refuse every call politely
//   MAX_CALL_SECONDS=180         hard cap per Relay session
//   MAX_CONCURRENT_CALLS=2       simultaneous Relay sessions
//   MAX_CALLS_PER_DAY=15         daily cap (UTC, in-memory)
//   TWIML_RATE_LIMIT_PER_MIN=10  per-IP limit on /twiml
//   ALLOWED_CALLER_NUMBERS=      comma-separated E.164 allowlist (empty = open)
//   TWILIO_AUTH_TOKEN=           if set, /twiml requires a valid Twilio signature
//   AUDIT_TOKEN=                 if set, /audit requires header x-audit-token
//   DEMO_REARM=true              re-approve the synthetic demo lead between calls
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { CallbackQueue } from "./engine.mjs";
import { RelayBridge, conversationRelayTwiml } from "./twilio.mjs";
import { handleDashboard } from "./dashboard.mjs";
import { StreamingLlm } from "./llm.mjs";
import {
  DailyCap, RateLimiter, boolEnv, evaluateCall, intEnv, parseAllowlist,
  refusalTwiml, tokenMatches, validateTwilioSignature,
} from "./guards.mjs";

const port = Number(process.env.PORT ?? 8080);

// Derive the public WSS URL from the host when PUBLIC_WSS_URL is not set,
// so first deploy works without a chicken-and-egg env edit.
function derivePublicWssUrl() {
  if (process.env.PUBLIC_WSS_URL) return process.env.PUBLIC_WSS_URL;
  if (process.env.RENDER_EXTERNAL_URL) return `${process.env.RENDER_EXTERNAL_URL.replace(/^http/, "ws")}/relay`;
  if (process.env.RAILWAY_PUBLIC_DOMAIN) return `wss://${process.env.RAILWAY_PUBLIC_DOMAIN}/relay`;
  if (process.env.FLY_APP_NAME) return `wss://${process.env.FLY_APP_NAME}.fly.dev/relay`;
  return `wss://localhost:${port}/relay`;
}
const publicWssUrl = derivePublicWssUrl();

// Hard ceilings clamp env values (see intEnv): even a mis-typed env var
// cannot raise the demo past 300s per call, 5 concurrent, 50 calls a day.
const config = {
  callsEnabled: boolEnv(process.env.CALLS_ENABLED, true),
  maxCallSeconds: intEnv(process.env.MAX_CALL_SECONDS, 180, { max: 300 }),
  maxConcurrentCalls: intEnv(process.env.MAX_CONCURRENT_CALLS, 2, { max: 5 }),
  demoRearm: boolEnv(process.env.DEMO_REARM, true),
  allowlist: parseAllowlist(process.env.ALLOWED_CALLER_NUMBERS),
  twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || null,
  auditToken: process.env.AUDIT_TOKEN || null,
};
const rateLimiter = new RateLimiter({ limit: intEnv(process.env.TWIML_RATE_LIMIT_PER_MIN, 10, { max: 60 }), windowMs: 60_000 });
const dailyCap = new DailyCap({ limit: intEnv(process.env.MAX_CALLS_PER_DAY, 15, { max: 50 }) });
let activeCalls = 0;
const bridges = [{ turnLatencies: [] }]; // [0] archives latency from closed calls; live bridges follow
const llm = StreamingLlm.fromEnv(); // null unless LLM_API_KEY+LLM_MODEL set (deterministic mode)
const startedAt = Date.now();

// Single-use Relay session tokens. /twiml issues one only after the kill
// switch, allowlist, rate limit, concurrency and daily cap all pass, and
// embeds it in the TwiML as a ConversationRelay Parameter. The WebSocket
// bridge refuses setup without a live token, so the public wss:// URL
// cannot be used directly to bypass the spend guards (or burn LLM credit).
const relayTokens = new Map(); // token -> expiry epoch ms
const RELAY_TOKEN_TTL_MS = 120_000;
function issueRelayToken() {
  const now = Date.now();
  for (const [token, expiry] of relayTokens) if (expiry <= now) relayTokens.delete(token);
  const token = randomBytes(24).toString("base64url");
  relayTokens.set(token, now + RELAY_TOKEN_TTL_MS);
  return token;
}
function consumeRelayToken(token) {
  if (!token || typeof token !== "string") return false;
  const expiry = relayTokens.get(token);
  relayTokens.delete(token); // single use, valid or not
  return expiry !== undefined && expiry > Date.now();
}

export const queue = new CallbackQueue();

// Demo seed (synthetic data only). In production, leads arrive from the CRM
// and a human approves each callback in the dashboard before any dialling.
const DEMO_LEAD = { id: "lead-demo-1", name: "Adaeze", phone: "+2348000000000", enquiry: "motor insurance renewal", source: "website_form" };
const DEMO_APPROVAL = {
  approver: "demo-operator",
  approvedFacts: [{ topic: "pricing", text: "Renewal quotes are confirmed by the team after a quick document check." }],
};
queue.addLead(DEMO_LEAD);
queue.approveCallback(DEMO_LEAD.id, DEMO_APPROVAL);

/**
 * Judges may dial more than once, but the engine (correctly) refuses a lead
 * that is not freshly approved. For the synthetic demo lead only, reset it
 * between calls. NEVER do this for a real lead or a real opt-out.
 */
function rearmDemoLead() {
  if (!config.demoRearm || activeCalls > 0) return;
  const lead = queue.leads.get(DEMO_LEAD.id);
  if (!lead || lead.status === "approved") return;
  queue.suppressionList.delete(DEMO_LEAD.phone); // synthetic number, demo only
  queue.leads.delete(DEMO_LEAD.id);
  queue.addLead(DEMO_LEAD);
  queue.approveCallback(DEMO_LEAD.id, DEMO_APPROVAL);
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 64_000) tooLarge = true; // Twilio webhooks are small; refuse floods
      else if (!tooLarge) chunks.push(chunk);
    });
    req.on("end", () => resolve(tooLarge ? null : Buffer.concat(chunks).toString("utf-8")));
    req.on("error", () => resolve(null));
  });
}

function publicRequestUrl(req) {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL.replace(/\/$/, "") + req.url;
  const proto = req.headers["x-forwarded-proto"] ?? "http";
  const host = req.headers["x-forwarded-host"] ?? req.headers.host ?? "localhost";
  return `${proto}://${host}${req.url}`;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");

  if (url.pathname === "/twiml") {
    // POST only: the allowlist and signature guards read the caller from
    // the signed form body. A GET webhook would let anyone spoof From.
    if (req.method !== "POST") {
      res.writeHead(405, { "content-type": "application/json", allow: "POST" });
      res.end(JSON.stringify({ error: "method_not_allowed", hint: "Configure the Twilio voice webhook as HTTP POST." }));
      return;
    }
    const rawBody = await readBody(req);
    if (rawBody === null) {
      res.writeHead(413, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "body_too_large" }));
      return;
    }
    const params = Object.fromEntries(new URLSearchParams(rawBody));
    if (config.twilioAuthToken) {
      const ok = validateTwilioSignature({
        authToken: config.twilioAuthToken,
        signature: req.headers["x-twilio-signature"],
        url: publicRequestUrl(req),
        params,
      });
      if (!ok) {
        res.writeHead(403, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_signature" }));
        return;
      }
    }
    const from = params.From ?? "";
    const ip = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "unknown").split(",")[0].trim();
    // Refuse unknown or unapproved leads before consuming a daily-cap
    // slot, so probing with bogus leadIds cannot exhaust the judges' cap.
    rearmDemoLead();
    const leadId = url.searchParams.get("leadId") ?? "lead-demo-1";
    const lead = queue.leads.get(leadId);
    if (!lead || lead.status !== "approved" || queue.suppressionList.has(lead.phone)) {
      console.log(`call refused: lead_not_callable (${leadId})`);
      res.writeHead(200, { "content-type": "text/xml" });
      res.end(refusalTwiml());
      return;
    }
    const verdict = evaluateCall({
      callsEnabled: config.callsEnabled,
      from,
      allowlist: config.allowlist,
      rateLimiter,
      ip,
      dailyCap,
      activeCalls,
      maxConcurrent: config.maxConcurrentCalls,
    });
    res.writeHead(200, { "content-type": "text/xml" });
    if (!verdict.allowed) {
      console.log(`call refused: ${verdict.reason}`);
      res.end(refusalTwiml());
      return;
    }
    res.end(conversationRelayTwiml({ websocketUrl: publicWssUrl, leadId, relayToken: issueRelayToken() }));
    return;
  }

  if (url.pathname === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      ok: true,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      callsEnabled: config.callsEnabled,
      activeCalls,
      callsRemainingToday: dailyCap.remaining(),
      leads: queue.leads.size,
      auditEvents: queue.audit.length,
    }));
    return;
  }

  if (url.pathname === "/audit") {
    if (config.auditToken && !tokenMatches(config.auditToken, req.headers["x-audit-token"])) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(queue.audit, null, 2));
    return;
  }

  if (await handleDashboard(req, res, { queue, bridges })) return;

  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "not_found" }));
});

try {
  const { WebSocketServer } = await import("ws");
  const wss = new WebSocketServer({ server, path: "/relay" });
  wss.on("connection", (socket) => {
    if (!config.callsEnabled || activeCalls >= config.maxConcurrentCalls) {
      socket.send(JSON.stringify({ type: "end" }));
      socket.close();
      return;
    }
    activeCalls += 1;
    const bridge = new RelayBridge(queue, (payload) => socket.send(payload), { llm, validateRelayToken: consumeRelayToken });
    bridges.push(bridge);
    // Hard duration cap: end the Relay session even if the caller stays silent.
    const capTimer = setTimeout(() => {
      try { socket.send(JSON.stringify({ type: "text", token: "Thank you for trying the demo. A person will follow up. Goodbye.", last: true })); } catch {}
      try { socket.send(JSON.stringify({ type: "end" })); } catch {}
      socket.close();
    }, config.maxCallSeconds * 1000);
    let messages = 0;
    socket.on("message", (data) => {
      messages += 1;
      if (messages > 200) { socket.close(); return; } // protocol flood guard
      bridge.handleMessage(data.toString());
    });
    socket.on("close", () => { clearTimeout(capTimer); activeCalls -= 1; bridges[0].turnLatencies.push(...bridge.turnLatencies); const i = bridges.indexOf(bridge); if (i > 0) bridges.splice(i, 1); });
    socket.on("error", () => { clearTimeout(capTimer); });
  });
  console.log("Conversation Relay WebSocket listening on /relay");
} catch {
  console.log("Optional dependency `ws` not installed, TwiML/health/audit endpoints only. Run: npm install");
}

server.listen(port, () => console.log(
  `Approved Callback server on http://localhost:${port} (TwiML: /twiml?leadId=lead-demo-1, WSS: ${publicWssUrl}, callsEnabled=${config.callsEnabled})`,
));
