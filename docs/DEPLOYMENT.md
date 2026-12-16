# Deployment readiness: Approved Callback

Researched 12 Dec 2026 against provider docs/pricing. Free tiers change often:
re-check the linked pages on the day you sign up. **Nothing here requires
spending money or adding a card.** No account has been created and nothing has
been deployed; the steps marked *Bolaji* are account-owner actions.

## Decision

**Primary: Render Free web service** (`render.yaml` in repo root), Frankfurt
region, plus a free external keep-alive ping every 10 minutes.
**Backup: Railway Free** (`railway.json`), deployed only if Render fails -
its URL can also be Twilio's *fallback* voice URL.
**Not now:** Fly.io/Koyeb (card required), Vercel/Cloudflare/Deno (require
rewriting the Node `ws` server; see table).

Why Render, for this app and this entrant:

- **No credit card, worldwide signup**, and when the free allowance runs
  out Render *suspends* the service instead of billing. For a zero-upfront
  rule that failure mode matters more than raw limits.
- Runs the existing Node HTTP+WebSocket server unchanged; WSS is native,
  HTTPS/WSS certificates are automatic (Twilio requires `wss://`).
- 750 free instance-hours/workspace/month. One service kept warm 24/7 uses
  720h (30-day month) to 744h (31-day month), inside the allowance **only
  if it is the workspace's sole free web service**. Do not add a second one.

### The one real risk: cold start vs Twilio's webhook budget

Free Render services spin down after 15 minutes without inbound traffic;
the next request wakes them in "about one minute" per Render (one Lagos
measurement, 26 Nov 2026, saw ~13s for a dependency-free Node app, treat
that as a floor). Twilio allows roughly **15 seconds total** for a voice
webhook response. A judge dialling a sleeping service would likely hear an
error instead of the agent. Mitigations, in order:

1. **Keep-alive ping:** a free external scheduler (e.g. cron-job.org or
   UptimeRobot free tier) GETs `https://YOUR-APP.onrender.com/health` every
   10 minutes. Inbound traffic resets Render's idle timer. Cost: it burns
   the 750 hours as calculated above, acceptable Dec-Feb, monitored weekly
   (Render dashboard → workspace usage). If usage passes ~650h before day 25
   of a month, drop the ping to every 14 minutes or waking hours only.
2. **Verify script warns:** `scripts/verify-deployment.mjs` times `/health`
   and flags anything over 15s.
3. **Railway fallback URL** in Twilio (below): Railway wakes in ~4s
   (same Lagos measurement), inside Twilio's budget, though its first
   request can occasionally 502.
4. Before recording the demo and on judging days, manually open `/health`
   and run the verify script first.

## Free-tier comparison (Dec 2026)

| Host | Free offer | Sleep / cold start | WSS for this Node server | Card? | Nigeria signup | Verdict |
|---|---|---|---|---|---|---|
| **Render** | 750 instance-h/mo/workspace, 0.1 CPU/512MB, suspends at limit | Sleeps after 15 min idle; wake ~13s-1 min | Native, drop-in | **No** | Worldwide, no card | **Primary** + keep-alive |
| **Railway** | $5 usage/mo free (raised from $1 on 4 Dec 2026), 1 vCPU/0.5GB, 1 project/3 services; new accounts also get a 30-day trial ($5, always-on) | Free services sleep after 5-10 min without *outbound* traffic; wake ~4s, first request may 502 | Native, drop-in | **No** | GitHub verification; limited trial if unverifiable | **Backup/fallback**. $5 barely covers 0.5GB RAM 24/7 with nothing left for CPU, so it cannot stay warm all month, but sleeping + fast wake suits a fallback. Timing tip: if you ever make Railway primary, create the account ~30 days before judging ends so the always-on trial covers judging |
| Fly.io | $1/7-day trial without card; $5/mo Free plan (since 23 Nov 2026) **with** card | Machines auto-stop/suspend, fast start | Native (Docker) | **Yes** for the $5 plan; crossing $5 removes the allowance and bills the whole month from $0, no hard cap | Card is the barrier (Nigerian cards often fail USD/recurring checks) | Reject: card + billing cliff. `fly.toml` kept for portability |
| Koyeb | 1 free instance 0.1 vCPU/512MB, Frankfurt or Washington | Scales to zero after 1h; wake 1-5s | Native | **Yes**, $29 pre-auth hold; new accounts start on $29/mo Pro | Card + hold | Reject |
| Vercel | Hobby free; WebSockets in Functions GA since 20 Oct 2026 (Fluid compute) | No sleep, but each WS connection is a function invocation capped at **300s on Hobby** | Works, but requires restructuring into Vercel Functions; in-memory queue state is per-instance | No | Worldwide | Reject for now: rewrite + 5-min cap risk mid-call. Revisit post-hackathon |
| Cloudflare Workers + Durable Objects | 100k requests/day, 13,000 GB-s/day, 5GB SQLite; hard stop at limits | No cold start; WS hibernation API | Excellent, but Workers runtime ≠ Node `ws`; engine would need porting and per-connection state serialisation | No | Worldwide | Best *future* home; too much rewrite before the deadline |
| Deno Deploy | 1M requests, 20GiB egress, 10 CPU-h/mo | Idle shutdown ~20-30s | Deno runtime, not Node | Full free quotas need card verification; service announced to shut down Apr 2027 | Card for full limits | Reject |

Sources: Render free/spin-down https://render.com/articles/do-render-apps-sleep-or-have-cold-starts ·
Railway free plan https://docs.railway.com/pricing/free-plan and
https://railway.com/changelog/2026-12-04-free-plan-5-dollars ·
Render-vs-Railway Lagos cold-start measurements
https://dev.to/leksitech/render-vs-railway-free-tiers-they-both-sleep-for-opposite-reasons-measured-5a7d ·
Fly.io free-plan return/cliff https://flaviocopes.pages.dev/hosting-free-tiers/ ·
Koyeb card/hold https://freetier.wiki/services/koyeb/ ·
Vercel WS duration caps https://www.prisma.io/compute/websocket-connections-dropping ·
Cloudflare DO pricing https://developers.cloudflare.com/durable-objects/platform/pricing ·
Deno limits/shutdown https://freetier.wiki/services/deno-deploy/ ·
Twilio Relay pricing https://www.twilio.com/en-us/products/conversational-ai/pricing ·
Twilio usage triggers https://support.twilio.com/hc/en-us/articles/55716593836315-How-do-I-get-notified-when-my-Twilio-usage-passes-a-threshold

## Config files added

- `render.yaml`: Render Blueprint (free plan, Frankfurt, health check,
  guard env vars; secrets marked `sync: false` = set in dashboard only).
- `railway.json`: Railway deploy config (health check, restart policy).
- `Dockerfile` + `.dockerignore`: portable image (Node 22, non-root,
  healthcheck) for Railway/Fly/any Docker host.
- `fly.toml`: documented but not recommended (see table).
- `.env.example`: every env var, no real values.
- `scripts/verify-deployment.mjs`: health/TwiML/WSS verification (below).
- `src/guards.mjs` + `test/guards.test.mjs`: spend/abuse guards.

`PUBLIC_WSS_URL` no longer needs manual setting on Render/Railway/Fly: the
server derives it from `RENDER_EXTERNAL_URL` / `RAILWAY_PUBLIC_DOMAIN` /
`FLY_APP_NAME`. Set it explicitly only on other hosts.

## Environment variables

| Var | Default | Purpose |
|---|---|---|
| `PORT` | host-provided | Listen port. Never set manually on Render/Railway |
| `PUBLIC_WSS_URL` | auto-derived | `wss://…/relay` put into TwiML |
| `PUBLIC_BASE_URL` | from proxy headers | Base URL used for Twilio signature checks |
| `CALLS_ENABLED` | `true` | **Kill switch.** `false` = every caller gets a polite refusal, no Relay session. Unrecognised values fail closed (refuse) |
| `MAX_CALL_SECONDS` | `180` | Hard cap per Relay session, then polite goodbye + end. Clamped to max 300 |
| `MAX_CONCURRENT_CALLS` | `2` | Simultaneous Relay sessions. Clamped to max 5 |
| `MAX_CALLS_PER_DAY` | `15` | Daily cap (UTC, in-memory, resets on restart). Clamped to max 50 |
| `TWIML_RATE_LIMIT_PER_MIN` | `10` | Per-IP `/twiml` rate limit. Clamped to max 60 |
| `ALLOWED_CALLER_NUMBERS` | empty = open | Comma-separated E.164 allowlist. **Set to your number while testing; clear only for judging** |
| `TWILIO_AUTH_TOKEN` | unset | If set, `/twiml` rejects requests without a valid `X-Twilio-Signature`. Set only in host secret settings |
| `AUDIT_TOKEN` | unset | If set, `/audit` requires header `x-audit-token` |
| `DASHBOARD_TOKEN` | unset | If set, dashboard `/api/*` requires header `x-dashboard-token`. **Always set in production**, unset, anyone can add/approve leads via the API. Dashboard page takes it as `?token=`; never show that URL on camera |
| `DEMO_REARM` | `true` | Re-approves the synthetic demo lead between calls so judges can dial repeatedly. Demo only, never for real leads/opt-outs |

## Anti-fraud / spend guards

A public demo number is a meter running at Conversation Relay
**$0.07/min + voice minutes** (US inbound local ≈ $0.0085/min), so one
3-minute capped call costs at most ≈ **$0.24**. Layers, cheapest first:

1. **In-app (implemented, tested):** kill switch (fail closed: an
   unrecognised `CALLS_ENABLED` value refuses calls), caller allowlist,
   per-IP rate limit, concurrency cap (2), daily cap (15 → worst case
   ≈ $3.60/day of Relay+voice even under abuse), 180s duration cap,
   200-message flood guard, optional Twilio signature validation,
   token-protected `/audit` and dashboard API. Env caps are clamped to
   hard ceilings (300s per call, 5 concurrent, 50 calls/day, 60
   webhook hits/min/IP) so a mis-typed env var cannot remove a ceiling.
   `/twiml` is POST only, unknown or unapproved leads are refused before
   a daily-cap slot is consumed, and each admitted call carries a
   single-use relay token (120s expiry) that the WebSocket bridge
   requires at setup, so the public `wss://` URL cannot be opened
   directly to bypass these guards or burn LLM credit.
   Refused calls return `<Say>`+`<Hangup>` TwiML, no Relay minute billed.
2. **Twilio Console (Bolaji, checklist below):** usage triggers (alerts -
   they notify, they do **not** cap), geo permissions, no auto-recharge,
   no card on file if avoidable so the $25 promo is a hard ceiling.
3. **Host:** Render free suspends rather than bills; no card on file.

### Twilio Console checklist (do once, before publishing the number)

- [ ] Billing → Account usage → **Usage Triggers**: create monthly
      total-price triggers at **$5, $10, $15, $20** → email notification.
      (One notification per trigger per period; they alert, not cap.)
- [ ] Balance notification threshold set low (e.g. $5 remaining).
- [ ] **Auto-recharge OFF**; do not add a payment card unless you decide to.
      Promo credit only = spend cannot exceed $25.
- [ ] Voice → Geo permissions: disable outbound calling to all countries
      except any you truly need (this demo is inbound-only; outbound to
      premium/international numbers is the classic fraud drain). Inbound
      judging calls are unaffected.
- [ ] SMS geo permissions: disable all (demo uses no SMS; prevents SMS
      pumping if the number is probed).
- [ ] Never share Account SID/Auth Token in chat; Auth Token goes only into
      the host's secret env settings if signature validation is enabled.

### $25 promo budget sketch (US local number, inbound demo)

| Item | Estimate |
|---|---|
| Number rental ~$1.15/mo × Dec-Feb (3 charges if bought in Dec) | ≈ $3.45 |
| Test/demo calls: 30 calls × 2 min × ($0.07 + $0.0085) | ≈ $4.71 |
| Judging: 20 calls × 3 min × $0.0785 | ≈ $4.71 |
| **Total** | **≈ $12.90 of $25**, comfortable headroom |

Buying the number later (e.g. early Jan) saves one monthly rental; buying
early de-risks availability. Either fits the credit. Confirm actual number
price in Console before buying, prices vary by country/type.

## Verification

```bash
npm run preflight                                    # local scans + env warnings + blocker list
npm test                                             # 50 tests
node scripts/verify-deployment.mjs http://localhost:8080        # local
node scripts/verify-deployment.mjs https://YOUR-APP.onrender.com # deployed
```

The script checks `/health` (with cold-start timing warning), POSTs to
`/twiml` and asserts Conversation Relay TwiML with a `wss://` URL, then
opens a real WebSocket to `/relay`: setup → AI-disclosure greeting →
"yes" → first question → DTMF 9 → human handoff → clean end. It consumes
one daily-cap slot; if an allowlist is set, the script's test caller is
refused, run it before setting the allowlist, or temporarily clear it.

## Step-by-step: from promo credit to judging (Bolaji-only steps marked)

**Now (before credit arrives)**
1. *Bolaji:* Register on Devpost; create Twilio account; request the $25
   promo code immediately (fulfilment pauses 23 Dec 2026-4 Jan 2027;
   hard deadline 22 Jan 2027 12:00pm PT, first-come first-served).
2. *Bolaji:* Create a free Render account (GitHub signup, no card). Connect
   this repo (public, MIT) → New → Blueprint → `render.yaml` is picked up.
   Set `ALLOWED_CALLER_NUMBERS` to your own number and choose distinct
   `AUDIT_TOKEN` and `DASHBOARD_TOKEN` values in the dashboard. Deploy.
3. Verify: `node scripts/verify-deployment.mjs https://YOUR-APP.onrender.com`
  All PASS. Set up the free 10-minute `/health` keep-alive ping.
   (Optional backup: deploy the same repo to Railway free; verify it too.)

**When the $25 credit arrives**
4. *Bolaji:* Redeem the promo code in Twilio Console billing; confirm the
   account is upgraded (Conversation Relay does not work on trial accounts)
   and balance shows the credit. Do the Console checklist above (usage
   triggers $5/$10/$15/$20, geo permissions, auto-recharge off).
5. *Bolaji:* Buy a voice-capable number (Console → Phone Numbers → Buy).
   Prefer a US local number for cheapest rental/inbound unless a Nigerian
   number is available at a sane price; check the monthly price before
   confirming. Keep the number private until submission if you prefer.
6. *Bolaji:* Configure the number: Voice → "A call comes in" → Webhook,
   URL `https://YOUR-APP.onrender.com/twiml?leadId=lead-demo-1`,
   **HTTP POST** (POST lets the allowlist/signature guards see `From`).
   If Railway backup exists, set it as the fallback voice URL.
   Optionally set `TWILIO_AUTH_TOKEN` in Render secrets for signature
   validation, then re-run the verify script with `--skip-ws` plus a real
   test call, since unsigned script POSTs will (correctly) get 403.
7. *Bolaji:* Test call from your allowlisted phone: expect AI disclosure,
   consent check, three questions. Also test: interrupt mid-sentence, ask
   the price (approved fact + deferral), press 9 (human handoff), say
   "stop" (opt-out; demo re-arms for the next caller). Check `/audit`
   with your token. Note actual per-call cost in Console usage.
8. Record the sub-3-minute demo (live call in first 15 seconds), upload
   public to YouTube, submit on Devpost before **26 Jan 2027, 2:00am WAT**
   with the dialable number.

**Through judging (4-16 Feb 2027)**
9. Clear `ALLOWED_CALLER_NUMBERS` (judges' numbers are unknown) but keep
   daily cap 15, duration cap 180s, concurrency 2. Keep the keep-alive
   ping running; check Render instance-hours and Twilio balance/triggers
   twice a week. Run the verify script each morning of judging week
   (it uses one daily slot, raise `MAX_CALLS_PER_DAY` to 20 that week if
   needed; worst-case abuse cost stays ≈ $4.80/day).
10. If anything looks like abuse (usage-trigger email, cap exhausted
    early): set `CALLS_ENABLED=false` on Render (takes effect on redeploy,
    ~1 min), investigate, re-enable. That is the kill switch.
11. After judging ends 16 Feb 2027: set `CALLS_ENABLED=false`, stop the
    keep-alive ping, and release the Twilio number if you don't want the
    monthly rental to continue eating remaining credit.

## Runbooks

- Minute-by-minute from credit email to submitted entry:
  [CREDIT-ARRIVAL-CHECKLIST.md](CREDIT-ARRIVAL-CHECKLIST.md)
- Final demo recording script (exact caller lines, timed cut, YouTube
  title/description): [DEMO-RECORDING-SCRIPT.md](DEMO-RECORDING-SCRIPT.md)
- Paste-ready Devpost fields: [DEVPOST-FIELDS.md](DEVPOST-FIELDS.md)

## Honest limitations

- In-memory state: audit trail and daily counter reset on restart/spin-down;
  fine for a demo, not production. A database is the production step.
- Keep-alive depends on a third-party free pinger and Render's current
  policy; the Railway fallback and manual warm-up cover its failure.
- Cold-start numbers are one Lagos measurement plus Render's "about a
  minute"; your mileage will vary. The verify script measures your deploy.
- Signature validation is implemented and unit-tested locally but not yet
  against a live Twilio webhook, the first test call (step 7) proves it;
  if it 403s, check `PUBLIC_BASE_URL` matches the exact webhook URL.
- No live Twilio call has been placed yet; that needs Bolaji's account,
  promo credit and number (steps above).
