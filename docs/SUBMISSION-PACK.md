# Twilio Voice AI Hackathon: submission pack (ready for Bolaji's approval)

Status 13 Dec 2026: Bolaji registered solo (Track 1), $25 promo credit
requested (code email pending at the 13 Dec check), public repo live,
local hardening complete (50/50 tests, see docs/DEVPOST-FIELDS.md).
Nothing
deployed, no number bought, nothing submitted or paid. Canonical paste-ready
fields + checklist: docs/DEVPOST-FIELDS.md; minute-by-minute runbook:
docs/CREDIT-ARRIVAL-CHECKLIST.md. This pack is the earlier long-form draft.

## Verified facts (primary pages, checked 12 Dec 2026)

- Pages: https://twilio.devpost.com/ and https://twilio.devpost.com/rules
- Deadline: **25 Jan 2027, 5:00pm PT = 26 Jan 2027, 2:00am WAT**
- Prizes: $30,000 pool, Track 1 Voice AI Agent $7,500 / $3,000; Track 2
  Voice-First NPC $7,500 / $3,000; six Honorable Mentions $1,500.
- Nigeria is **not excluded**; entry is free, no purchase necessary.
- Required tech: Twilio Conversation Relay / Agent Connect / Media Streams /
  Elastic SIP Trunking. Bring your own LLM.
- **Cost trap:** Conversation Relay is not on trial accounts. Registered
  entrants may request one **$25 promo code by 22 Jan 2027, 12:00pm PT**,
  first-come first-served, ~3 business days processing, fulfilment pauses
  **23 Dec 2026-4 Jan 2027**. Register and request early.
- Submission: working agent, text description, **public repo with open-source
  licence at top**, public YouTube demo **under 3 minutes**, dialable phone
  number or hosted outbound-call trigger, project kept live through judging
  (4-16 Feb 2027). Winners claim within 10 business days; payment within 60
  days of completed winner forms; non-US winners may need W-8BEN and bear
  wiring/currency fees.
- AI coding assistants: no ban/disclosure rule in the rules read; original
  work and authorised third-party use required. We disclose AI-assisted
  development anyway.

## Project name

**Approved Callback**: the AI voice agent that cannot dial without a human.

## Devpost description (paste-ready)

### Inspiration
Service businesses lose money on missed enquiries, but owners rightly fear an
AI that invents prices, coverage or promises on the phone. We built the
opposite of a robocall: an agent that is not allowed to dial until a named
human approves the callback and sets its boundaries.

### What it does
A missed enquiry enters a queue. A human approves the callback in the
dashboard, the only product facts the agent may state, and the topics it
must defer (pricing, coverage, claims). The agent then calls through Twilio
Conversation Relay, discloses it is AI, checks consent, and qualifies the
lead in three short questions. The caller can interrupt at any moment: the
agent yields instantly and recaps what was missed instead of restarting.
Price and coverage questions get only approved facts plus a human follow-up
- never a guessed number. Fenced tool calls do the work (crm_lookup,
book_followup, request_handoff); opt-outs suppress the number permanently;
low-confidence speech gets one honest reprompt before handoff; every call
writes a structured CRM outcome, booking/ticket reference and audit trail.

### How we built it
A zero-dependency Node.js policy engine (approval queue,
consent/qualification state machine, guardrails, audit trail) bridged to
Twilio Conversation Relay over WebSocket. Replies stream to TTS in sentence
chunks; partial transcripts pre-arm guardrails; barge-in aborts generation
and yields the floor; DTMF 9/0/1 gives human/opt-out/repeat. An optional
streaming LLM (any OpenAI-compatible API) phrases the engine's intended
act through a boundary firewall that blocks unapproved prices and promises,
with deterministic fallback, the model can improve wording, never exceed
the human's approval. 50 unit tests (CI, Node 20/22) cover the approval
gate, consent, guardrails, tools, firewall, streaming, barge-in, silence,
dashboard and the Relay bridge. Engine-side turn latency measured locally:
p50 0.003 ms / p95 0.024 ms (transcript to first chunk, excl. Twilio
STT/TTS/network); live per-turn latency is reported at /api/metrics.

### Challenges
Making the safety rules structural rather than prompt-deep: the engine
refuses unapproved or suppressed numbers even on the wire, before any
speech; tool calls are fenced to the approved lead; model sentences pass a
firewall before they are spoken. And making safety feel natural: yielding
instantly on barge-in, recapping instead of restarting, reprompting once
on a bad line instead of guessing or ejecting the caller.

### What's next
Live-call tuning on a real number (voice, hints, latency), real CRM/booking
integrations behind the same fenced tools, and multi-language callbacks -
keeping the rule that a person approves every callback.

Development was AI-assisted under the entrant's direction and review. All demo
data is synthetic.

## Demo video script (under 3 minutes, live call in first 15 seconds)

1. **0:00-0:15**: Phone rings. Agent: "Hello Adaeze, this is an AI assistant
   calling on behalf of the team about your enquiry…" On-screen: "It asked
   permission before it dialled."
2. **0:15-0:40**: Show the queue: enquiry arrives, call button disabled
   until a human approves and sets boundaries (approved facts, deferred
   topics).
3. **0:40-1:40**: Live call continues: consent, caller interrupts
   mid-sentence, agent yields instantly then recaps; three qualification
   questions; caller asks the price, agent states only the approved fact
   and defers the exact figure to a person. Press 9 once to show the human
   escape hatch (or 0 for opt-out on a second short clip).
4. **1:40-2:20**: Dashboard: structured CRM outcome with booking
   reference, audit trail incl. tool calls, latency metrics. Show an
   opt-out suppressing a number.
5. **2:20-2:50**: Architecture in one diagram; who it is for; close:
   "Approved Callback. The AI does the calling. A human stays in charge."

## Bolaji-only steps (in order)

1. ~~Register on Devpost~~ Done 12 Dec 2026 (solo, Track 1).
2. ~~Request the $25 promo code~~ Done 12 Dec 2026; redeem when the code
   email arrives (fulfilment pauses 23 Dec-4 Jan).
3. ~~Approve public repo~~ Done, github.com/Olori24/approved-callback-voice-agent
   (MIT; no private NSOS/InsureFlow code included).
4. With promo credit active: buy/assign a Twilio number, deploy the server,
   set `PUBLIC_WSS_URL`, place the first live test call. Fikayo prepares
   deployment config and the call script; Bolaji owns the account/number.
5. Record the sub-3-minute demo (live call first), upload public to YouTube.
6. Submit on Devpost before **26 Jan 2027, 2:00am WAT**; keep the number and
   server live through judging (to 16 Feb 2027).
7. If a prize is won: complete winner forms + W-8BEN within 10 business days
   and enter bank details **only on the organiser's secure payout page** -
   never in chat. Payment follows within 60 days of completed forms.

## Remaining build work for Fikayo (after approval)

- [x] Deployable server config + spend guards (docs/DEPLOYMENT.md)
- [x] Approval dashboard (queue, approve/reject, audit, metrics)
- [x] Optional LLM layer constrained to approved facts + firewall
- [x] Architecture write-up (docs/ARCHITECTURE.md) + CI + latency bench
- [ ] Live-call tuning once number/host exist (voice, hints, real latency)
- [ ] Demo recording support: script timing, captions, thumbnail
