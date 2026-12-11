# Approved Callback — a human-approved AI voice agent

**Licence: MIT** (see [LICENSE](LICENSE))

Most AI calling agents dial first and ask questions later. Approved Callback
does the opposite: **a human approves every callback and sets its boundaries
before the agent is allowed to dial.**

Built for service SMEs — insurance, clinics, law firms, home services — where
a missed enquiry is lost revenue, but an AI inventing a price or a promise is
a liability.

## How it works

1. A missed enquiry (website form, WhatsApp, missed call) enters the queue.
   It **cannot be called yet** — the engine refuses.
2. A named human approves the callback and sets its boundaries: the only
   product facts the agent may state, and the topics (pricing, coverage,
   claims) that must be deferred to a person.
3. The agent calls via **Twilio Conversation Relay**, discloses it is AI,
   explains why it is calling, and checks consent before continuing.
4. It qualifies the lead with three short questions. Interruptions are
   acknowledged; low-confidence speech, opt-outs, requests for a human, and
   price/coverage questions trigger guardrails — never a guessed answer.
5. The call writes a structured CRM outcome (status, answers, summary,
   transcript, approver) and a full audit trail. Opt-outs suppress the number
   permanently.

## Run it (no account, no cost)

```bash
npm test        # 16 tests, zero dependencies
npm run demo    # simulated end-to-end call in your terminal
```

## Connect Twilio Conversation Relay

```bash
npm install ws
PUBLIC_WSS_URL=wss://your-host/relay npm start
```

Point a Twilio phone number's voice webhook at `GET /twiml?leadId=<id>`.
Twilio answers with TwiML connecting the call to Conversation Relay, which
opens a WebSocket to `/relay`; `src/twilio.mjs` bridges Relay JSON messages
(`setup` / `prompt` / `interrupt` / `dtmf`) to the call engine. Keypad **9**
is the "talk to a human" escape hatch. `/health` and `/audit` expose status
and the audit trail.

Note: Conversation Relay is not available on Twilio trial accounts. Hackathon
entrants can request a $25 promo code from the organiser (see submission pack).

## Architecture

- `src/engine.mjs` — approval queue, call state machine, guardrails, audit
  trail. Transport-agnostic, zero dependencies, fully unit-tested.
- `src/twilio.mjs` — TwiML generation and the Conversation Relay bridge.
- `src/server.mjs` — HTTP/WebSocket server (`ws` is an optional dependency).
- `src/demo.mjs` — local simulation with synthetic data.

The qualification dialogue is deliberately deterministic in this prototype so
every guardrail is testable. The production step is an LLM constrained to the
same approval boundaries, with the engine still enforcing consent, opt-out,
deferral and handoff rules around it.

## Honest status

Prototype built 12 December 2026 for the Twilio Voice AI Hackathon. The engine
and Relay bridge are implemented and tested locally (16/16). A live Twilio
call has **not** yet been placed — that needs the entrant's Twilio account,
promo credit and a phone number. All demo data is synthetic. Development was
AI-assisted under the entrant's direction and review.
