# Demo recording script — final (under 3 minutes, live call first)

Target final cut **2:30–2:50**. Hard limit: under 3:00 (Devpost rule).
The caller lines below are final — they match the engine's tested flow
(`npm run demo`), so the agent's replies are predictable. Speak naturally;
do not read the agent's lines, they are what you will hear.

Honesty rules: the call in the video is a real live call to the real
number. The lead ("Adaeze", motor insurance renewal) is synthetic and the
video says so on screen. Never edit agent replies to sound smarter than
the take; cutting pauses is fine, splicing words is not.

## Recording setup (15 minutes)

- Quiet room, phone on **speaker**, second device (or the same phone's
  screen recorder + a camera over the shoulder) capturing: dialling, the
  call timer, and your voice. Judges must hear both sides clearly — test
  levels with the rehearsal call and listen back with headphones.
- Laptop beside the phone: dashboard open at
  `https://YOUR-APP.onrender.com/?token=…` — **crop or cover the address
  bar in every shot**; the token must never appear. Same for Twilio
  Console (account SID, balance) — do not film Console at all.
- Warm the host first: open `/health`, confirm a fast 200, confirm the
  keep-alive pinger is green. A cold start on camera kills the take.
- Allowlist still set to your number only. Daily cap: check
  `callsRemainingToday` on `/health` is at least 5 before recording.
- One unrecorded rehearsal call end-to-end. Then record.

## The cut, second by second

### 0:00–0:15 — Live call hook (no intro card first)

- **Shot:** phone dialling the demo number, call connects, timer running.
- **Agent (heard):** "Hello Adaeze, this is an AI assistant calling on
  behalf of the team about your enquiry: motor insurance renewal. A member
  of the team reviewed it and asked me to call. Is now an okay time for
  two quick minutes? You can interrupt me at any time, or press 9 to talk
  to a person."
- **On-screen text:** "It asked a human before it dialled."
- Cut on the greeting's end. Do not talk over this.

### 0:15–0:40 — The approval gate (dashboard, voiceover)

- **Shot:** dashboard queue. Add a missed enquiry live (name "Adaeze",
  any synthetic number, enquiry "motor insurance renewal") → it sits at
  `awaiting_approval`. Type the approved fact: "Renewal quotes are
  confirmed by the team after a quick document check." Click
  **Approve callback** → status flips, approver + deferred topics shown.
- **Voiceover (Bolaji, final wording):** "Most AI callers dial first.
  Approved Callback cannot. A missed enquiry waits in the queue until a
  named human approves the callback and sets its boundaries — the only
  facts it may state, and the topics it must defer: pricing, coverage,
  claims. No approval, no call."
- Note: the dialable demo lead is pre-seeded and pre-approved on the
  server; this dashboard beat demonstrates the same gate. The on-screen
  caption "Synthetic demo data" covers both.

### 0:40–1:55 — The live call (one continuous take, pauses trimmed)

Caller lines are exact. Wait for each agent reply to finish unless marked.

1. *(Agent greeting already heard in the hook; in the full take it plays
   once — the hook is its first 15 seconds, then we return to the same
   call here. Do not fake continuity across two different calls: either
   use one take throughout, or caption the return "same call, continued"
   only if true.)*
2. **Caller** *(interrupt mid-greeting, after "…asked me to call")*:
   "Wait — wait."
   **Agent:** yields instantly, then: "No rush. Quick recap: a member of
   the team asked me to call about your enquiry, and I only have a couple
   of short questions. Is now an okay time for two quick minutes?"
   **On-screen:** "Barge-in: it yields, then recaps — never restarts."
3. **Caller:** "Yes, go ahead."
   **Agent:** "Thank you. So I can pass the right details to the team:
   what do you need help with most right now?"
4. **Caller:** "How much will the premium cost?"
   **Agent:** "Renewal quotes are confirmed by the team after a quick
   document check. For exact pricing details I won't guess — a person on
   the team will confirm that with you directly. Shall we finish the two
   quick questions so they have everything they need?"
   **On-screen:** "Approved fact only. No invented price."
5. **Caller:** "I need to renew my motor insurance before it expires."
   **Agent:** "And when are you hoping to get this sorted — this week,
   this month, or just exploring?"
6. **Caller:** "This week, it expires on Friday."
   **Agent:** "Last one: should a person call you back on this number, or
   is WhatsApp better?"
7. **Caller:** "WhatsApp is better."
   **Agent:** "Thank you, Adaeze. I've booked a person from the team to
   follow up on WhatsApp within two working days. Goodbye for now."
   Call ends. Hold the shot 2 seconds on the ended-call screen.

If a reply differs slightly (LLM wording layer on), keep the take if the
meaning and guardrails hold. Deterministic mode (no LLM keys) is the
predictable default for recording — recommended.

### 1:55–2:25 — Proof on the dashboard

- **Shot:** refresh dashboard → outcome summary with booking reference,
  audit trail (`lead_received → callback_approved → call_started →
  tool_call crm_lookup → tool_call book_followup → call_outcome`),
  latency metrics panel.
- **Voiceover:** "Every call writes a structured CRM outcome — answers,
  booking reference, approver, transcript — and a full audit trail,
  including every tool call the agent was allowed to make. Press 9 at any
  moment and a human takes over; say stop and the number is suppressed
  permanently."
- Optional 5-second insert if time allows: second short clip pressing
  **9** at the greeting → handoff message. Only if the cut stays ≤2:50.

### 2:25–2:50 — Architecture + close

- **Shot:** architecture diagram (docs/ARCHITECTURE.md) or one clean slide:
  Human approves → Twilio Conversation Relay → policy engine + fenced
  tools → CRM outcome + audit.
- **Voiceover:** "Built on Twilio Conversation Relay: streamed replies,
  partial transcripts that pre-arm guardrails, instant barge-in, keypad
  escape hatches. The engine decides; an optional language model only
  phrases, through a firewall that blocks unapproved prices and promises.
  For insurance, clinics, law firms, home services — anywhere a missed
  enquiry is lost revenue and a wrong promise is a liability."
- **Close (on camera or over logo):** "Approved Callback. The AI does the
  calling. A human stays in charge."
- **End card (3s):** project name, repo URL, "Dial the demo number on our
  Devpost page." No personal phone number.

## Edit checklist

- [ ] Total runtime < 3:00, ideally 2:30–2:50; live call audible by 0:15.
- [ ] Captions on every spoken line (agent + caller + voiceover), checked
      against the audio, not auto-captions alone.
- [ ] No dashboard token, Twilio account SID, auth token, or personal
      number visible in any frame; demo number shown only if it is the
      public Devpost number.
- [ ] "Synthetic demo data" caption on dashboard beats.
- [ ] Audio: both call sides intelligible at laptop-speaker volume.
- [ ] Export 1080p MP4; keep the raw takes until judging ends.

## YouTube title (copy-paste)

```text
Approved Callback — the AI voice agent that cannot dial without a human | Twilio Voice AI Hackathon
```

## YouTube description (copy-paste)

```text
Approved Callback is a human-approved AI voice agent built for the Twilio
Voice AI Hackathon (Track 1).

A missed enquiry enters a queue and cannot be called until a named human
approves the callback and sets its boundaries: the only product facts the
agent may state, and the topics (pricing, coverage, claims) it must defer
to a person. The agent then calls through Twilio Conversation Relay,
discloses it is AI, checks consent, and qualifies the lead in three short
questions. The caller can interrupt at any moment — the agent yields and
recaps instead of restarting. Price questions get only approved facts,
never a guessed number. Every call writes a structured CRM outcome and a
full audit trail.

The call in this video is a real live call. All demo data is synthetic.
Development was AI-assisted under the entrant's direction and review.

Code (MIT): https://github.com/Olori24/approved-callback-voice-agent
Built with Twilio Conversation Relay, Node.js and WebSockets.
```

## Thumbnail text

`NO APPROVAL, NO CALL` — dashboard queue on one side, phone call on the
other. No faces needed; keep text to those four words.
