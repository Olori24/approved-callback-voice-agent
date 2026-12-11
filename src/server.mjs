// HTTP + WebSocket server for Twilio Conversation Relay.
// Run: npm install ws && PUBLIC_WSS_URL=wss://your-host/relay npm start
// Without `ws` installed the TwiML endpoint still works and the relay
// endpoint explains what is missing — the engine itself has zero deps.
import { createServer } from "node:http";
import { CallbackQueue } from "./engine.mjs";
import { RelayBridge, conversationRelayTwiml } from "./twilio.mjs";

const port = Number(process.env.PORT ?? 8080);
const publicWssUrl = process.env.PUBLIC_WSS_URL ?? `wss://localhost:${port}/relay`;

export const queue = new CallbackQueue();

// Demo seed (synthetic data only). In production, leads arrive from the CRM
// and a human approves each callback in the dashboard before any dialling.
queue.addLead({ id: "lead-demo-1", name: "Adaeze", phone: "+2348000000000", enquiry: "motor insurance renewal", source: "website_form" });
queue.approveCallback("lead-demo-1", {
  approver: "demo-operator",
  approvedFacts: [{ topic: "pricing", text: "Renewal quotes are confirmed by the team after a quick document check." }],
});

const server = createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/twiml") {
    const leadId = url.searchParams.get("leadId") ?? "lead-demo-1";
    res.writeHead(200, { "content-type": "text/xml" });
    res.end(conversationRelayTwiml({ websocketUrl: publicWssUrl, leadId }));
    return;
  }
  if (url.pathname === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, leads: queue.leads.size, auditEvents: queue.audit.length }));
    return;
  }
  if (url.pathname === "/audit") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(queue.audit, null, 2));
    return;
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "not_found" }));
});

try {
  const { WebSocketServer } = await import("ws");
  const wss = new WebSocketServer({ server, path: "/relay" });
  wss.on("connection", (socket) => {
    const bridge = new RelayBridge(queue, (payload) => socket.send(payload));
    socket.on("message", (data) => bridge.handleMessage(data.toString()));
  });
  console.log("Conversation Relay WebSocket listening on /relay");
} catch {
  console.log("Optional dependency `ws` not installed — TwiML/health/audit endpoints only. Run: npm install ws");
}

server.listen(port, () => console.log(`Approved Callback server on http://localhost:${port} (TwiML: /twiml?leadId=lead-demo-1)`));
