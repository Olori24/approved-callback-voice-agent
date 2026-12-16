// Human approval dashboard, the other half of the product.
//
// The agent cannot dial until a person approves here: queue on the left,
// boundaries (approved facts + deferred topics) set at approval time,
// audit trail and outcomes below. Zero dependencies, one self-contained
// page. Phone numbers are masked in every API response. If
// DASHBOARD_TOKEN is set, API calls must send it as x-dashboard-token.
import { summarizeLatency } from "./twilio.mjs";
import { tokenMatches } from "./guards.mjs";

export function maskPhone(phone) {
  const digits = String(phone ?? "");
  return digits.length <= 4 ? "•••" : `${digits.slice(0, 4)}•••${digits.slice(-2)}`;
}

export function publicLead(lead) {
  return {
    id: lead.id,
    name: lead.name,
    phone: maskPhone(lead.phone),
    enquiry: lead.enquiry,
    source: lead.source,
    status: lead.status,
    approval: lead.approval
      ? { approver: lead.approval.approver, approvedFacts: lead.approval.approvedFacts, deferTopics: lead.approval.deferTopics }
      : null,
    outcome: lead.outcome
      ? { status: lead.outcome.status, summary: lead.outcome.summary, booking: lead.outcome.booking, handoffTicket: lead.outcome.handoffTicket, metrics: lead.outcome.metrics }
      : null,
  };
}

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Approved Callback: approval queue</title>
<style>
body{font-family:system-ui,sans-serif;margin:0;background:#0c1a14;color:#f4efe4}
header{padding:20px 28px;border-bottom:3px solid #c9a227}
h1{margin:0;font-size:26px} .sub{color:#b9c9bf;margin-top:4px}
main{display:grid;grid-template-columns:1fr 1fr;gap:18px;padding:22px 28px}
@media(max-width:800px){main{grid-template-columns:1fr}}
.card{background:#12261c;border:1px solid #24513a;border-radius:12px;padding:16px}
.lead{border:1px solid #24513a;border-radius:10px;padding:12px;margin:10px 0;background:#0f2118}
.badge{display:inline-block;padding:2px 9px;border-radius:99px;font-size:12px;background:#c9a227;color:#0c1a14;font-weight:700}
.badge.wait{background:#7a2e1d;color:#fff}.badge.done{background:#2e7d5b;color:#fff}
button{background:#c9a227;border:0;border-radius:8px;padding:8px 14px;font-weight:700;cursor:pointer;margin-right:8px}
button.reject{background:transparent;color:#f4efe4;border:1px solid #7a2e1d}
input,textarea{width:100%;box-sizing:border-box;margin:6px 0;padding:8px;border-radius:8px;border:1px solid #24513a;background:#0c1a14;color:#f4efe4}
pre{white-space:pre-wrap;font-size:12px;color:#b9c9bf;max-height:320px;overflow:auto}
.rule{color:#8fe3c0;font-weight:700}
</style></head><body>
<header><h1>Approved Callback</h1>
<div class="sub">The AI voice agent that cannot dial without a human. <span class="rule">No approval, no call.</span></div></header>
<main>
<section class="card"><h2>Callback queue</h2><div id="leads">Loading…</div>
<h3>Add a missed enquiry</h3>
<input id="name" placeholder="Name"><input id="phone" placeholder="Phone (E.164)">
<input id="enquiry" placeholder="Enquiry, e.g. motor insurance renewal">
<button id="add">Add to queue</button></section>
<section class="card"><h2>Audit trail</h2><pre id="audit">Loading…</pre>
<h2>Turn latency (prompt → first spoken token)</h2><pre id="metrics">No calls yet.</pre></section>
</main>
<script>
const token = new URLSearchParams(location.search).get("token") || "";
const headers = {"content-type":"application/json", ...(token?{"x-dashboard-token":token}:{})};
const el = (tag, text, cls) => { const n=document.createElement(tag); if(text)n.textContent=text; if(cls)n.className=cls; return n; };
async function refresh(){
  const leads = await (await fetch("/api/leads",{headers})).json();
  const box = document.getElementById("leads"); box.replaceChildren();
  for(const lead of leads){
    const div = el("div",null,"lead");
    const badge = el("span",lead.status,"badge"+(lead.status==="awaiting_approval"?" wait":lead.outcome?" done":""));
    div.append(el("strong",lead.name+" "),badge,el("div",lead.enquiry+" · "+lead.phone+" · via "+lead.source));
    if(lead.approval) div.append(el("div","Approved by "+lead.approval.approver+" · defers: "+lead.approval.deferTopics.join(", ")));
    if(lead.outcome) div.append(el("div",lead.outcome.summary));
    if(lead.status==="awaiting_approval"){
      const facts = el("textarea"); facts.placeholder="Approved fact the agent may state (optional)";
      const approve = el("button","Approve callback");
      approve.onclick = async () => {
        await fetch("/api/leads/"+encodeURIComponent(lead.id)+"/approve",{method:"POST",headers,
          body:JSON.stringify({approver:"dashboard-operator",approvedFacts:facts.value?[{topic:"pricing",text:facts.value}]:[]})});
        refresh();
      };
      const reject = el("button","Reject","reject");
      reject.onclick = async () => {
        await fetch("/api/leads/"+encodeURIComponent(lead.id)+"/reject",{method:"POST",headers,
          body:JSON.stringify({approver:"dashboard-operator",reason:"rejected in dashboard"})});
        refresh();
      };
      div.append(facts,approve,reject);
    }
    box.append(div);
  }
  const audit = await (await fetch("/api/audit",{headers})).json();
  document.getElementById("audit").textContent = audit.map(e=>e.at+"  "+e.event+"  "+(e.leadId||"")).join("\\n");
  const metrics = await (await fetch("/api/metrics",{headers})).json();
  document.getElementById("metrics").textContent = JSON.stringify(metrics,null,2);
}
document.getElementById("add").onclick = async () => {
  await fetch("/api/leads",{method:"POST",headers,body:JSON.stringify({
    id:"lead-"+Date.now(), name:document.getElementById("name").value,
    phone:document.getElementById("phone").value, enquiry:document.getElementById("enquiry").value,
    source:"dashboard"})});
  refresh();
};
refresh(); setInterval(refresh, 5000);
</script></body></html>`;

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
};

function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json", ...SECURITY_HEADERS });
  res.end(JSON.stringify(body, null, 2));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64_000) throw new Error("request body too large");
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

/**
 * Returns true if the request was handled. Mount before other routes:
 *   if (await handleDashboard(req, res, { queue, bridges })) return;
 * `bridges` is a live array of RelayBridge instances for latency metrics.
 */
export async function handleDashboard(req, res, { queue, bridges = [], token = process.env.DASHBOARD_TOKEN } = {}) {
  const url = new URL(req.url, "http://localhost");
  const isApi = url.pathname.startsWith("/api/");
  if (url.pathname !== "/" && url.pathname !== "/dashboard" && !isApi) return false;

  if (isApi && token && !tokenMatches(token, req.headers["x-dashboard-token"])) {
    sendJson(res, 401, { error: "dashboard_token_required" });
    return true;
  }
  try {
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/dashboard")) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", ...SECURITY_HEADERS });
      res.end(PAGE);
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/leads") {
      sendJson(res, 200, [...queue.leads.values()].map(publicLead));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/leads") {
      const lead = queue.addLead(await readJson(req));
      sendJson(res, 201, publicLead(lead));
      return true;
    }
    const action = url.pathname.match(/^\/api\/leads\/([^/]+)\/(approve|reject)$/);
    if (req.method === "POST" && action) {
      const [, id, verb] = action;
      const body = await readJson(req);
      const lead = verb === "approve"
        ? queue.approveCallback(decodeURIComponent(id), body)
        : queue.rejectCallback(decodeURIComponent(id), body);
      sendJson(res, 200, publicLead(lead));
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/audit") {
      sendJson(res, 200, queue.audit);
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/metrics") {
      const turns = bridges.flatMap((b) => b.turnLatencies ?? []);
      sendJson(res, 200, {
        latency: summarizeLatency(turns),
        bookings: queue.tools.bookings.length,
        handoffTickets: queue.tools.handoffTickets.length,
        toolCalls: queue.tools.calls.length,
        suppressedNumbers: queue.suppressionList.size,
      });
      return true;
    }
    sendJson(res, 404, { error: "not_found" });
    return true;
  } catch (error) {
    sendJson(res, 400, { error: error.message });
    return true;
  }
}
