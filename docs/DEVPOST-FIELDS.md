# Devpost submission fields: final, paste-ready

Hackathon: https://twilio.devpost.com/ · Rules: https://twilio.devpost.com/rules
Deadline: **26 Jan 2027, 02:00 WAT** (internal target: submitted by
24 Jan 2027, 02:00 WAT). Keep the project live through judging to
16 Feb 2027. Everything below is paste-ready except the two bracketed
values, which exist only after the live call and recording
(docs/CREDIT-ARRIVAL-CHECKLIST.md, docs/DEMO-RECORDING-SCRIPT.md).

## Fields

**Project name**

```text
Approved Callback
```

**Tagline** (elevator pitch field)

```text
The AI voice agent that cannot dial without a human.
```

**Track**

```text
Track 1, Voice AI Agent
```

**Repository**

```text
https://github.com/Olori24/approved-callback-voice-agent
```

**Demo video**: public YouTube, under 3 minutes, live call first:

```text
[PASTE YOUTUBE URL AFTER UPLOAD, verify public in a private window]
```

**Try it out / dialable number:**

```text
[PASTE TWILIO NUMBER IN INTERNATIONAL FORMAT, e.g. +1 XXX XXX XXXX]
```

**Built with** (one tag per line if the form takes tags):

```text
Twilio Conversation Relay
Node.js
WebSocket (ws)
TwiML
Fenced tool calling
Optional streaming LLM (OpenAI-compatible) behind a boundary firewall
Render
```

## Project description (paste as-is)

```markdown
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
p50 under 0.01 ms / p95 under 0.05 ms (transcript to first chunk, excl.
Twilio STT/TTS/network); live per-turn latency is reported at /api/metrics.

### Challenges
Making the safety rules structural rather than prompt-deep: the engine
refuses unapproved or suppressed numbers even on the wire, before any
speech; tool calls are fenced to the approved lead; model sentences pass a
firewall before they are spoken; and each admitted call carries a
single-use session token from the guarded webhook into the WebSocket
bridge, so the public socket URL cannot be opened directly to bypass the
allowlist, rate limit or daily spend cap. And making safety feel natural: yielding
instantly on barge-in, recapping instead of restarting, reprompting once
on a bad line instead of guessing or ejecting the caller.

### What's next
Live-call tuning on a real number (voice, hints, latency), real CRM/booking
integrations behind the same fenced tools, and multi-language callbacks -
keeping the rule that a person approves every callback.

Development was AI-assisted under the entrant's direction and review. All demo
data is synthetic.
```

## "Try it" instructions for judges (paste under the number, if a field allows)

```text
Dial the number above. You will reach a synthetic demo lead ("Adaeze",
motor insurance renewal) that a human has pre-approved in the dashboard.
The agent discloses it is AI and checks consent. Try interrupting it
mid-sentence, ask it the price, press 9 for a human handoff, or say
"stop" to opt out. Calls are capped at 3 minutes; if the daily demo cap
is reached, please try again the next day.
```

## Submission checklist

- [x] Public repo with MIT licence at top level
- [x] 50/50 tests passing (CI Node 20/22); re-verify from fresh public clone after each push
- [x] Architecture write-up: docs/ARCHITECTURE.md (diagram, latency budget, tool fences)
- [x] Simulation demo video + screenshots prepared locally (demo-assets/)
- [x] Bolaji registered on Devpost solo, Track 1 (12 Dec 2026)
- [x] $25 promo credit eligibility confirmed 14 Dec 2026; identity verification passed 15 Dec 2026; credit expected within three business days (recorded, code never in chat)
- [x] Deployment configs verified locally: render.yaml / railway.json / Dockerfile / verify script (docs/DEPLOYMENT.md)
- [x] Demo recording script final: docs/DEMO-RECORDING-SCRIPT.md
- [x] Local hardening 13 Dec 2026: relay session token binding, fail-closed kill switch, env spend ceilings, POST-only webhook, dashboard body cap, preflight script (npm run preflight); contents dash-free, secret-shape scan clean
- [x] Credit-arrival runbook final: docs/CREDIT-ARRIVAL-CHECKLIST.md
- [ ] Promo code redeemed; Twilio account upgraded (not Trial); balance confirmed
- [ ] Server deployed on Render Free; /health + verify script PASS; keep-alive ping running
- [ ] Voice number bought with promo credit; Console spend guards set (triggers, geo, no auto-recharge, no card)
- [ ] Number voice webhook set to https://YOUR-HOST/twiml?leadId=lead-demo-1 (**POST**, not GET)
- [ ] Live test calls completed (full flow + DTMF 9 handoff); audit outcome + call cost checked
- [ ] Demo video recorded (live call in first 15s, under 3 min), uploaded public to YouTube, verified in private window
- [ ] Devpost entry submitted before 26 Jan 2027, 02:00 WAT (target 24 Jan)
- [ ] Allowlist cleared for judging; number + server + keep-alive kept live through 16 Feb 2027
- [ ] If won: winner forms/W-8BEN within 10 business days; bank details only on organiser's secure payout page
