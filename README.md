# Approved Callback: a human-approved AI voice agent

**Licence: MIT** (see [LICENSE](LICENSE))

Most AI calling agents dial first and ask questions later. Approved Callback
does the opposite: **a human approves every callback and sets its boundaries
before the agent is allowed to dial.**

Built for service SMEs, insurance, clinics, law firms, home services, where
a missed enquiry is lost revenue, but an AI inventing a price or a promise is
a liability.

## How it works

1. A missed enquiry (website form, WhatsApp, missed call) enters the queue.
   It **cannot be called yet**, the engine refuses.
2. A named human approves the callback and sets its boundaries: the only
   product facts the agent may state, and the topics (pricing, coverage,
   claims) that must be deferred to a person.
3. The agent calls via **Twilio Conversation Relay**, discloses it is AI,
   explains why it is calling, and checks consent before continuing.
4. It qualifies the lead with three short questions. The caller can barge
   in at any moment, the agent yields instantly, then recaps what was
   missed instead of restarting. Partial transcripts pre-arm guardrails
   without acting early; low-confidence speech gets one honest reprompt
   before handoff; opt-outs, requests for a human (or keypad **9**), and
   price/coverage questions trigger guardrails, never a guessed answer.
5. Tool calls do the work, fenced by the approval: `crm_lookup` (only the
   approved lead), `book_followup` (books a human follow-up window, never a
   promise), `request_handoff` (structured human ticket). Every attempt,
   allowed or refused, is audited.
6. The call writes a structured CRM outcome (status, answers, booking
   reference, summary, transcript, approver, turn metrics) and a full audit
   trail. Opt-outs suppress the number permanently.

## Run it (no account, no cost)

```bash
npm test        # 50 tests, zero dependencies
npm run demo    # simulated end-to-end call (barge-in, guardrail, booking)
npm run bench   # local turn latency: transcript -> first TTS chunk
npm run preflight  # files, secret-shape and dash scans, env warnings, blockers
```

## Connect Twilio Conversation Relay

```bash
npm install
npm start   # PUBLIC_WSS_URL auto-derived on Render/Railway/Fly
node scripts/verify-deployment.mjs https://your-host   # health/TwiML/WSS check
```

Full hosting plan (Render Free primary, Railway backup, cold-start
mitigation, spend guards, promo-credit runbook): [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

Point a Twilio phone number's voice webhook at `POST /twiml?leadId=<id>`
(POST only, GET is refused so the caller number cannot be spoofed in a
query string). After every spend guard passes, `/twiml` embeds a
single-use relay token in the TwiML; the WebSocket bridge refuses setup
without it, so the public `wss://` URL cannot be opened directly to
bypass the allowlist, caps or rate limit.
Twilio answers with TwiML connecting the call to Conversation Relay, which
opens a WebSocket to `/relay`; `src/twilio.mjs` bridges Relay JSON messages
(`setup` / `prompt` incl. partials / `interrupt` / `dtmf`) to the call
engine and streams replies back as sentence chunks (`last=false`…`true`) so
speech starts immediately. TwiML enables `interruptible`, `dtmfDetection`,
`partialPrompts` and recognition `hints`. Keypad **9** = human, **0** = opt
out, **1** = repeat. `/` is the human approval dashboard, `/api/metrics`
reports prompt→first-token latency (p50/p95), `/health` and `/audit` expose
status and the audit trail.

Optional LLM wording layer: set `LLM_API_KEY` + `LLM_MODEL` (any
OpenAI-compatible endpoint, `LLM_BASE_URL` to override). The engine still
decides *what* happens; the model only phrases it, sentence-streamed
through a boundary firewall that blocks unapproved prices/promises. Slow,
failing or unconfigured model ⇒ deterministic wording, same guardrails.

Note: Conversation Relay is not available on Twilio trial accounts. Hackathon
entrants can request a $25 promo code from the organiser (see submission pack).

## Architecture

- `src/engine.mjs`: approval queue, call state machine, guardrails,
  barge-in/recap, silence and confidence handling, audit trail.
  Transport-agnostic, zero dependencies, fully unit-tested.
- `src/tools.mjs`: fenced tool registry (`crm_lookup`, `book_followup`,
  `request_handoff`) with LLM-shaped JSON schemas and validation.
- `src/llm.mjs`: optional streaming LLM adapter + boundary firewall.
- `src/twilio.mjs`: TwiML generation and the Conversation Relay bridge
  (streamed chunks, partial prompts, abort-on-barge-in, latency metrics).
- `src/dashboard.mjs`: human approval dashboard + API (phones masked).
- `src/server.mjs`: HTTP/WebSocket server (`ws` is an optional dependency).
- `src/demo.mjs` / `src/bench.mjs`: local simulation and latency bench.

Full write-up with diagram and latency budget:
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Local bench (1,200 turns):
engine-side p50 under 0.01 ms / p95 under 0.05 ms from final transcript
to first speakable chunk across local runs, excluding Twilio STT/TTS
and network.

## Honest status

Prototype built 12 December 2026 for the Twilio Voice AI Hackathon,
hardened locally on 13 December 2026 (relay session token binding,
fail-closed kill switch, env spend ceilings, POST-only webhook, preflight
script). Engine, Relay bridge, tools, dashboard and LLM adapter are
implemented and tested locally (50/50, CI on Node 20/22). The $25 promo
credit was still pending at the 13 December check, nothing is deployed,
and a live Twilio call has **not** yet been
placed, that needs the entrant's Twilio account, promo credit and a phone
number; the LLM path is tested against a mock streaming endpoint, not a
paid model. All demo data is synthetic. Development was AI-assisted under
the entrant's direction and review.
