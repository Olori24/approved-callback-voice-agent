# Credit-arrival checklist: minute by minute

Status snapshot: 15 Dec 2026. Bolaji is registered solo (Track 1); Devpost
confirmed $25 credit eligibility 14 Dec 2026 and Didit identity
verification passed 15 Dec 2026 (recorded from Bolaji screenshot); $25
credit expected within three business days of that pass. Nothing is
deployed, no number bought, nothing submitted. 50/50 tests and preflight
(0 failures, 4 expected env warnings) rerun 15 Dec. Deadline:
**26 Jan 2027, 02:00 WAT**. Judging: 4-16 Feb 2027.

Two clocks run below. **Clock A** starts when the credit email lands and gets
a live, tested number in about 60-90 minutes. **Clock B** is recording and
submission, do it the same day if the test call is clean, otherwise within
48 hours, and in all cases submit at least 48 hours before the deadline.
Steps marked *Bolaji* are account-owner actions; Fikayo never sees codes,
tokens, or bank details.

## Before the email arrives (do now, ~20 min, no spend)

- [x] Local hardening done 13 Dec 2026: 50/50 tests, relay session token
      binding, fail-closed kill switch, env spend ceilings, POST-only
      webhook, `npm run preflight` clean (env warnings only, expected
      until host secrets are set). Push the local changes to the public
      repo before deploying from it, the deploy must match this state.

- [ ] *Bolaji:* Create the free Render account (GitHub signup, no card).
      Do **not** deploy yet if you prefer one sitting, but deploying early
      is free and removes the biggest unknown from Clock A.
- [ ] *Bolaji (optional but recommended):* Render → New → Blueprint →
      connect `Olori24/approved-callback-voice-agent` → `render.yaml`.
      When prompted for `sync: false` values set:
      `ALLOWED_CALLER_NUMBERS` = your own number in E.164 (`+234…`),
      `AUDIT_TOKEN` and `DASHBOARD_TOKEN` = two different long random
      strings you keep in your password manager. Leave `TWILIO_AUTH_TOKEN`
      blank until step A6.
- [ ] Verify the deploy (Fikayo can run this from the public URL):
      `node scripts/verify-deployment.mjs https://YOUR-APP.onrender.com`
      Expect PASS on `/health`, `/twiml`, WSS greeting, consent, DTMF 9.
      Note: the script's test caller is `+10000000000`, so it is refused
      while your allowlist is set, run it **before** setting the allowlist,
      or clear the allowlist for the 2 minutes the script runs, then restore
      it. It also consumes one of the 15 daily call slots.
- [ ] *Bolaji:* Free keep-alive: cron-job.org or UptimeRobot free tier →
      GET `https://YOUR-APP.onrender.com/health` every 10 minutes.
      Confirm the first pings return 200. This is what stops a judge (or
      you, mid-recording) hitting Render's ~1-minute cold start, which
      exceeds Twilio's ~15-second voice-webhook budget.
- [ ] Open the dashboard once: `https://YOUR-APP.onrender.com/?token=YOUR_DASHBOARD_TOKEN`
      and confirm the synthetic lead "Adaeze" shows as approved. Never show
      this URL (token in the address bar) on camera.
- [ ] Decide the demo number question in advance: publish the dialable
      number on Devpost (simplest, judges can dial), the guards cap abuse
      at ~$3.60/day worst case. Keep it private only if you build an
      outbound trigger instead; that is extra work with no benefit here.

## Clock A: credit email arrives (T+0 to ~T+90)

| Time | Step | Done when |
|---|---|---|
| T+0-5 | *Bolaji:* Open the organiser email, copy the promo code. Do not paste it in chat. | Code in hand |
| T+5-15 | *Bolaji:* Twilio Console → Billing → apply/redeem the promo code. Confirm: balance shows ~$25 **and** account no longer says Trial (Conversation Relay refuses trial accounts). If balance shows but account still says Trial, wait 10 min and refresh; if still Trial after 1 hour, contact Twilio support with the redemption confirmation, do not buy a number yet. | Upgraded + balance visible |
| T+15-25 | *Bolaji:* Spend guards in Console (docs/DEPLOYMENT.md checklist): usage triggers at $5/$10/$15/$20 to your email; low-balance alert ~$5; **auto-recharge OFF**; no payment card added (promo-only = hard $25 ceiling); Voice geo permissions: outbound off for every country; SMS geo permissions: all off. | Triggers listed, geo locked |
| T+25-40 | *Bolaji:* Phone Numbers → Buy a number. Filters: Voice capability. Prefer US local (cheapest rental ≈$1.15/mo and inbound ≈$0.0085/min at Dec-2026 prices, confirm the price shown before confirming; if it is not ~$1-2/mo, stop and re-check). Buy with promo balance. | Number owned, price noted |
| T+40-50 | *Bolaji:* Active numbers → your number → Voice Configuration → "A call comes in": Webhook, URL `https://YOUR-APP.onrender.com/twiml?leadId=lead-demo-1`, **HTTP POST** (not GET, POST is what lets the allowlist/signature guards see the caller). Save. If a Railway backup exists, set its `/twiml?leadId=lead-demo-1` as the fallback voice URL, also POST. | Webhook saved |
| T+50-55 | Warm the host: open `/health` in a browser (200, fast) and confirm the keep-alive pinger is green. Confirm `ALLOWED_CALLER_NUMBERS` still contains only your number. | Health fast |
| T+55-70 | *Bolaji:* **Live test call 1** from your allowlisted phone, on speaker, following docs/DEMO-RECORDING-SCRIPT.md caller lines. Expect: AI disclosure → interrupt/recap → consent → price question deferred → 3 questions → WhatsApp follow-up booked → goodbye. | Full flow heard |
| T+70-80 | Check evidence: dashboard outcome + audit trail show the booking reference; `/api/metrics` shows turn latencies; Twilio Console → Usage shows the call cost (expect roughly $0.15-0.25 for ~2-3 min). Screenshot the usage line for your records (no account IDs in anything public). | Outcome + cost confirmed |
| T+80-90 | *Bolaji:* **Test call 2 (guardrails):** dial again, press **9** at the greeting → human handoff message, call ends. Optional call 3: say "stop calling me" → opt-out; the synthetic demo lead re-arms itself for the next caller (`DEMO_REARM=true`), so judges are unaffected. | Handoff proven |

### If a test call fails: triage in this order

1. **Error tone / "application error" immediately:** webhook URL typo, GET
   instead of POST, or host asleep. Re-open `/health`, re-check the URL
   character by character, re-dial.
2. **Polite refusal instead of the agent:** allowlist mismatch (your number
   must be exact E.164), `CALLS_ENABLED=false`, or daily cap exhausted
   (check `callsRemainingToday` on `/health`).
3. **Greeting plays, then silence/dead air:** Relay could not open the
   WebSocket. Check Render logs for the `/relay` connection; confirm the
   TwiML contains `wss://YOUR-APP.onrender.com/relay` (verify script
   prints it).
4. **403s after enabling `TWILIO_AUTH_TOKEN`:** `PUBLIC_BASE_URL` must match
   the exact public origin; unset the token to restore service, fix, retry.
   Signature validation is optional for the hackathon, do not let it block
   recording.
5. **Anything else:** Twilio Console → Monitor → Logs → Calls shows the
   exact webhook response Twilio received. That log line, plus Render logs,
   is what Fikayo needs (no secrets) to diagnose.

## Clock B: record and submit (same day or within 48h)

| Time | Step |
|---|---|
| B+0-15 | Set up recording per docs/DEMO-RECORDING-SCRIPT.md: quiet room, phone on speaker, dashboard open (token hidden from frame), script printed. Warm `/health`. One unrecorded rehearsal call. |
| B+15-45 | Record takes. Keep the first clean full take; do not chase perfection. Target final cut 2:30-2:50, hard limit under 3:00. |
| B+45-75 | Edit: live call in first 15 seconds, captions on every spoken line, no token/account/number-you-don't-want-public visible in any frame. Export 1080p. |
| B+75-90 | *Bolaji:* Upload to YouTube **public** (title/description in the demo script doc). Play it back logged-out or in a private window to prove it is public and under 3 minutes. |
| B+90-120 | *Bolaji:* Devpost → create project → paste every field from docs/DEVPOST-FIELDS.md → add YouTube URL + dialable number → **submit**. Then open the submitted page in a private window and dial the number once from a non-allowlisted phone if possible (clear the allowlist first, see below). |
| B+120 | Screenshot the submission confirmation. Tell Fikayo: submitted, video URL, number public or not. No codes/tokens. |

## After submission: keep it alive to 16 Feb 2027

- [ ] Clear `ALLOWED_CALLER_NUMBERS` before judging (judges' numbers are
      unknown); keep `MAX_CALLS_PER_DAY=15` (raise to 20 in judging week if
      the verify script needs slots), `MAX_CALL_SECONDS=180`,
      `MAX_CONCURRENT_CALLS=2`, `DEMO_REARM=true`.
- [ ] Keep-alive ping stays on; check Render instance-hours and Twilio
      balance/triggers twice a week. One warm free service ≈720-744h/mo,
      inside the 750h allowance only if it is the workspace's sole free
      web service.
- [ ] Morning of each judging day (4-16 Feb): open `/health`, run the
      verify script (mind the daily slot + allowlist), confirm balance > $5.
- [ ] Abuse response: set `CALLS_ENABLED=false` on Render (live after
      redeploy, ~1 min), investigate, re-enable.
- [ ] After 16 Feb: `CALLS_ENABLED=false`, stop the pinger, release the
      number so rental stops eating remaining credit.
- [ ] If a prize is won: winner forms/W-8BEN within 10 business days; bank
      details only on the organiser's secure payout page, never in chat.

## Hard dates

- Promo fulfilment pause: 23 Dec 2026-4 Jan 2027 (request already in).
- Promo request hard deadline: 22 Jan 2027, 12:00pm PT (already met).
- **Submission: 26 Jan 2027, 02:00 WAT**, internal target: submitted by
  24 Jan 2027, 02:00 WAT at the latest.
- Judging / keep live: 4-16 Feb 2027.
