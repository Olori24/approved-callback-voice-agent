# Twilio configuration: steps for Bolaji (account owner only)

Do not send Account SID, Auth Token, API keys or passwords in chat. Fikayo does
not need them. Enter secrets only in Twilio Console or your hosting provider's
secret settings.

## 1. Request the hackathon promo code first

- Register for the hackathon at https://twilio.devpost.com/ in your own name.
- Follow the organiser's promo-code instructions on that page and request the
  $25 code immediately. Fulfilment pauses 23 Dec 2026-4 Jan 2027; hard
  deadline 22 Jan 2027, 12:00pm PT. First-come, first-served.
- Apply the code in Twilio Console billing when it arrives. Conversation Relay
  is not available on trial accounts, so the account must be upgraded with the
  promo credit before a live call can work.

## 2. Buy/assign a voice-capable phone number

Twilio Console → Phone Numbers → Manage → Buy a number:
- Capabilities: Voice (required). SMS optional.
- Choose a number you are comfortable publishing as the demo dial-in number,
  or keep it private and use an outbound-call trigger for judging instead.
- Cost comes from promo credit. Do not add a payment card unless you decide to.

## 3. Deploy the server (Fikayo prepares, you approve host)

Full plan, host comparison, guards and runbook: [DEPLOYMENT.md](DEPLOYMENT.md).
Primary host: Render Free (`render.yaml`), no card; Railway Free as backup.

The app needs a public HTTPS/WSS host:
- Start command: `npm start` (build: `npm install --omit=dev`)
- Environment: `PORT` is host-provided; `PUBLIC_WSS_URL` is auto-derived
  on Render/Railway/Fly. Guard vars: see `.env.example`. Always set `DASHBOARD_TOKEN`
  and `AUDIT_TOKEN` (distinct values) plus `ALLOWED_CALLER_NUMBERS`
  while testing, an unset dashboard token leaves lead approval open.
- Verify: `https://YOUR-HOST/health` returns OK, then run
  `node scripts/verify-deployment.mjs https://YOUR-HOST` (it POSTs to
  `/twiml` like Twilio does; opening `/twiml` in a browser returns 405
  by design, the webhook is POST only). Run `npm run preflight` locally
  first for the file, secret-shape and env checks.

## 4. Point the number's voice webhook at the app

Twilio Console → Phone Numbers → Manage → Active numbers → your number →
Voice Configuration:
- "A call comes in": Webhook
- URL: `https://YOUR-HOST/twiml?leadId=lead-demo-1`
- HTTP method: POST (lets allowlist/signature guards see the caller)
- Save.

When someone dials the number, Twilio fetches that URL, receives TwiML
connecting the call to Conversation Relay, and Relay opens a WebSocket to
`wss://YOUR-HOST/relay`. The agent discloses it is AI and checks consent.
Keypad 9 is the human escape hatch.

## 5. Test call

- Dial the number from your phone. Expect the AI disclosure greeting.
- Say yes, answer the three questions, interrupt once, ask the price once.
- Confirm the outcome on the dashboard and at `https://YOUR-HOST/audit`
  (send header `x-audit-token` if `AUDIT_TOKEN` is set).
- Record this call for the sub-3-minute Devpost demo video.

## Non-secret information Fikayo needs later

- The public host URL once deployed (e.g. https://your-app.example.com).
- Whether the demo number will be public on Devpost, and if so the number.
- Confirmation the promo code was applied (not the code itself).
- Confirmation the test call connected and what the agent said.

Never share: Auth Token, API secret, Account SID in chat, billing details,
bank/ID/tax information. Those stay in Twilio/Devpost secure pages only.
