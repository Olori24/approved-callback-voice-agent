import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  DailyCap, RateLimiter, boolEnv, evaluateCall, intEnv, parseAllowlist,
  refusalTwiml, tokenMatches, validateTwilioSignature,
} from "../src/guards.mjs";

test("boolEnv parses kill-switch values", () => {
  assert.equal(boolEnv(undefined, true), true);
  assert.equal(boolEnv("false", true), false);
  assert.equal(boolEnv("OFF", true), false);
  assert.equal(boolEnv("true", false), true);
});

test("rate limiter allows up to the limit then refuses", () => {
  let t = 0;
  const rl = new RateLimiter({ limit: 2, windowMs: 60_000, now: () => t });
  assert.equal(rl.allow("1.2.3.4"), true);
  assert.equal(rl.allow("1.2.3.4"), true);
  assert.equal(rl.allow("1.2.3.4"), false);
  assert.equal(rl.allow("5.6.7.8"), true); // per-IP
  t = 61_000;
  assert.equal(rl.allow("1.2.3.4"), true); // window slides
});

test("daily cap consumes, refuses at limit, resets next UTC day", () => {
  let day = new Date("2027-02-10T12:00:00Z");
  const cap = new DailyCap({ limit: 2, now: () => day });
  assert.equal(cap.tryConsume(), true);
  assert.equal(cap.tryConsume(), true);
  assert.equal(cap.tryConsume(), false);
  assert.equal(cap.remaining(), 0);
  day = new Date("2027-02-11T00:00:01Z");
  assert.equal(cap.tryConsume(), true);
});

const baseArgs = () => ({
  callsEnabled: true,
  from: "+2348012345678",
  allowlist: parseAllowlist(""),
  rateLimiter: new RateLimiter({ limit: 10, windowMs: 60_000 }),
  ip: "1.2.3.4",
  dailyCap: new DailyCap({ limit: 15 }),
  activeCalls: 0,
  maxConcurrent: 2,
});

test("evaluateCall: kill switch refuses before anything else", () => {
  const args = baseArgs();
  args.callsEnabled = false;
  assert.deepEqual(evaluateCall(args), { allowed: false, reason: "kill_switch" });
  assert.equal(args.dailyCap.remaining(), 15); // no slot consumed
});

test("evaluateCall: allowlist blocks unknown callers, admits listed ones", () => {
  const args = baseArgs();
  args.allowlist = parseAllowlist("+2348012345678, +14155550123");
  assert.equal(evaluateCall(args).allowed, true);
  args.from = "+19995550123";
  assert.deepEqual(evaluateCall(args), { allowed: false, reason: "caller_not_allowlisted" });
});

test("evaluateCall: concurrency and daily caps refuse", () => {
  const args = baseArgs();
  args.activeCalls = 2;
  assert.deepEqual(evaluateCall(args), { allowed: false, reason: "concurrency_cap" });
  const args2 = baseArgs();
  args2.dailyCap = new DailyCap({ limit: 1 });
  assert.equal(evaluateCall(args2).allowed, true);
  assert.deepEqual(evaluateCall(args2), { allowed: false, reason: "daily_cap" });
});

test("refusal TwiML hangs up without a Relay session", () => {
  const twiml = refusalTwiml();
  assert.match(twiml, /<Say>/);
  assert.match(twiml, /<Hangup\/>/);
  assert.doesNotMatch(twiml, /ConversationRelay/);
});

test("Twilio signature validation accepts genuine, rejects forged", () => {
  const authToken = "test-token-not-a-real-secret";
  const url = "https://example.onrender.com/twiml?leadId=lead-demo-1";
  const params = { CallSid: "CA123", From: "+2348012345678", To: "+14155550123" };
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const signature = createHmac("sha1", authToken).update(Buffer.from(data, "utf-8")).digest("base64");
  assert.equal(validateTwilioSignature({ authToken, signature, url, params }), true);
  assert.equal(validateTwilioSignature({ authToken, signature, url, params: { ...params, From: "+19995550123" } }), false);
  assert.equal(validateTwilioSignature({ authToken, signature: "forged", url, params }), false);
  assert.equal(validateTwilioSignature({ authToken: null, signature, url, params }), false);
});

test("audit token comparison", () => {
  assert.equal(tokenMatches("s3cret", "s3cret"), true);
  assert.equal(tokenMatches("s3cret", "wrong"), false);
  assert.equal(tokenMatches("s3cret", undefined), false);
  assert.equal(tokenMatches(null, "s3cret"), false);
});

test("boolEnv fails closed on unrecognised values (kill-switch typo)", () => {
  assert.equal(boolEnv("flase", true), false);
  assert.equal(boolEnv("enabled", true), false);
  assert.equal(boolEnv("yes", false), true);
  assert.equal(boolEnv("0", true), false);
  assert.equal(boolEnv("", true), true);
});

test("intEnv clamps to the spend ceiling and falls back when invalid", () => {
  assert.equal(intEnv("1500", 15, { max: 50 }), 50);
  assert.equal(intEnv("20", 15, { max: 50 }), 20);
  assert.equal(intEnv("abc", 15, { max: 50 }), 15);
  assert.equal(intEnv("0", 15, { max: 50 }), 15);
  assert.equal(intEnv(undefined, 180, { max: 300 }), 180);
});

test("rate limiter prunes aged-out keys instead of growing forever", () => {
  let t = 0;
  const rl = new RateLimiter({ limit: 5, windowMs: 1000, now: () => t, maxKeys: 3 });
  for (const ip of ["10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4"]) rl.allow(ip);
  assert.equal(rl.hits.size, 4);
  t = 5000; // every stored hit has aged out
  rl.allow("10.0.0.9");
  assert.equal(rl.hits.size, 1);
});
