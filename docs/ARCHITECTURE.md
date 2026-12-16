# Architecture: Approved Callback

**The AI does the calling. A human stays in charge.**

Most voice agents are a prompt with a phone number: the model decides what
to say, what to promise and when to dial. Approved Callback inverts that.
A deterministic policy engine owns every decision that carries risk -
whether a call may happen at all, consent, opt-out, price/coverage
deferral, handoff, and the AI model, when configured, only chooses the
*wording* of the engine's intended act, streamed through a boundary
firewall built from the human's approval. The model can make the call
sound better. It cannot make the call do something unapproved.

## System diagram

```mermaid
flowchart LR
    subgraph Human["Human operator"]
        DASH["Approval dashboard<br/>queue · boundaries · audit"]
    end
    subgraph Engine["Policy engine (zero dependencies)"]
        Q["CallbackQueue<br/>approval gate · suppression"]
        S["CallSession<br/>consent · qualification<br/>barge-in · silence · DTMF"]
        T["Tool registry<br/>crm_lookup · book_followup<br/>request_handoff (fenced)"]
        A["Audit trail<br/>every step + tool call"]
    end
    subgraph Voice["Twilio Conversation Relay"]
        TW["TwiML: interruptible<br/>dtmfDetection · partialPrompts · hints"]
        WS["WebSocket bridge<br/>streamed TTS chunks<br/>latency metrics"]
    end
    subgraph Model["Optional LLM (any OpenAI-compatible API)"]
        LLM["Streaming chat + tool schemas"]
        FW["Boundary firewall<br/>blocks unapproved prices/promises"]
    end
    CALLER(("Caller"))
    DASH -->|"approve + set boundaries"| Q
    Q --> S
    S --> T
    S --> A
    CALLER <-->|"PSTN"| TW
    TW <--> WS
    WS <--> S
    WS -.->|"wording only, sentence-streamed"| LLM
    LLM -.-> FW
    FW -.->|"screened sentences"| WS
```

## The approval boundary

Before any dial, a named human approves three things, stored on the lead:

1. **That this callback may happen**: the engine refuses `startCall` for
   any lead not in `approved` state, and the Relay bridge enforces the same
   refusal on the wire (unapproved setup → immediate `end`, nothing spoken).
2. **The only product facts the agent may state** (`approvedFacts`).
3. **Topics that must be deferred to a person** (`deferTopics`, default
   pricing / coverage / claims).

Those boundaries then fence everything downstream: the system prompt is
built from them, the firewall screens model output against them, and tool
calls are validated against them.

## Tool calling, fenced

Tools are declared with JSON-Schema definitions in the exact shape LLM
function-calling APIs consume (`src/tools.mjs`), so the same registry
serves the deterministic engine today and a model tomorrow:

| Tool | What it does | The fence |
|---|---|---|
| `crm_lookup` | Reads the CRM record for this call | Only the approved lead, cross-lead reads are refused, even if the model asks |
| `book_followup` | Books a human follow-up window + reference code | Books a callback only; cannot quote, confirm coverage or promise anything |
| `request_handoff` | Creates a structured human ticket | Hands over with context; never resolves the question itself |

Unknown tools, unknown arguments and out-of-enum values are rejected before
execution. Every attempt, allowed or refused, lands in the audit trail.

## Real-time behaviour

- **Streaming speech.** Replies go to Twilio as sentence/clause chunks
  (`last=false` … `last=true`), so TTS starts on the first chunk instead of
  waiting for a complete reply. With an LLM, each sentence is forwarded the
  moment it completes *and* clears the firewall.
- **Barge-in.** TwiML sets `interruptible="true"`. On an `interrupt`
  message the bridge aborts in-flight LLM generation and the engine yields
  the floor instantly, it never talks over the caller. The engine records
  how much of its sentence was heard (`utteranceUntilInterrupt`); if the
  caller only meant "wait", the next turn recaps what they missed and
  re-asks the current question instead of restarting the call.
- **Partial transcripts.** `partialPrompts="true"` delivers
  `prompt` messages with `last=false` while the caller is still speaking.
  The engine classifies intent speculatively (opt-out / human / pricing /
  coverage) to pre-arm guardrails, but never speaks or acts on a partial -
  recognition revises itself, and acting early is how agents mishear.
- **DTMF.** `dtmfDetection="true"`: **9** = talk to a person (any stage,
  including consent), **0** = opt out and suppress, **1** = repeat the
  question. Announced in the greeting.
- **Confidence & silence.** Low-confidence speech gets one honest reprompt
  ("the line broke up… say that once more?") before handoff, no guessing,
  no instant ejection. Silence gets one gentle check-in, then a polite
  close recorded as `no_response`. No dead air.
- **Speech hints.** TwiML `hints` bias recognition toward the vocabulary
  this call uses (WhatsApp, premium, renewal…).

## Latency budget

The part we control, final transcript in → first speakable chunk out, is
measured, not asserted:

- `npm run bench` (1,200 simulated turns, local): **p50 0.003 ms,
  p95 0.024 ms** engine-side. This excludes Twilio STT/TTS and network.
- In live calls the bridge records prompt→first-token latency per turn;
  `GET /api/metrics` reports p50/p95/max alongside bookings, handoff
  tickets and tool-call counts. The dashboard shows it live.
- With an LLM, sentence-level streaming plus a hard generation timeout and
  deterministic fallback mean the caller never waits on a slow model: if
  nothing speakable arrives, the engine's own wording is spoken instead.

## The LLM layer (optional, off by default)

Set `LLM_API_KEY` + `LLM_MODEL` (and optionally `LLM_BASE_URL` for any
OpenAI-compatible endpoint) and `src/llm.mjs` streams wording for the
engine's intended act, with the tool schemas attached. Model tool calls
execute only through the same fenced registry. Every sentence passes
`screenSentence`: money figures and promise/coverage claims are blocked
unless verbatim in the approved facts, replaced with a deferral, and
generation stops. Unconfigured, slow or failing model ⇒ deterministic
wording, same guardrails. No key is needed to run, test or demo this repo.

## Design choices worth judging

- **Consent before content.** AI disclosure, why we're calling, permission
  check, in the first breath, with the human escape hatch announced.
- **Honesty as a feature.** "For exact pricing details I won't guess" is
  the product working as designed, not a limitation.
- **Structured outcomes, not transcripts-in-a-drawer.** Every call writes
  status, answers, booking/ticket reference, approver, metrics and
  summary: the CRM update a service SME actually needs.
- **Guarded socket, not just a guarded webhook.** The POST-only `/twiml`
  webhook runs the kill switch, allowlist, rate limit and daily spend cap,
  then embeds a single-use relay token (120s expiry) in the TwiML. The
  WebSocket bridge refuses setup without it, so the public `wss://` URL
  cannot be opened directly to bypass the guards. Env caps are clamped to
  hard ceilings and the kill switch fails closed on unrecognised values.
- **Privacy by default.** Dashboard API masks phone numbers; opt-outs
  suppress permanently; demo data is synthetic.

## Honest status

Engine, Relay bridge, tools, dashboard and LLM adapter are implemented and
unit-tested locally (see README for the count). A live Twilio call has not
yet been placed, that needs the entrant's upgraded Twilio account (promo
credit), a number and a public host; see `docs/DEPLOYMENT.md` and
`docs/TWILIO-CONFIGURATION.md`. The LLM path is tested against a mock
streaming endpoint, not a paid model. Development was AI-assisted under
the entrant's direction and review.
