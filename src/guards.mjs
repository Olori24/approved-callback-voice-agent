// Anti-fraud / spend guards for the public demo deployment.
// Pure and unit-testable: no I/O, no dependencies. Configured by env vars
// in server.mjs (see docs/DEPLOYMENT.md and .env.example).
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Parse a positive integer env var, falling back when unset/invalid and
 * clamping to `max` when given. The clamp is a spend guard: a typo such as
 * MAX_CALLS_PER_DAY=1500 must not silently remove the daily ceiling.
 */
export function intEnv(value, fallback, { max = Infinity } = {}) {
  const n = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(n, max);
}

/**
 * Strict boolean env parsing, fail closed. Recognised true values:
 * true/1/yes/on. Recognised false values: false/0/no/off. An unrecognised
 * non-empty value (for example a typo in the kill switch) returns false,
 * never true, so a mis-typed CALLS_ENABLED cannot leave calls open.
 */
export function boolEnv(value, fallback = true) {
  if (value === undefined || value === "") return fallback;
  const v = String(value).trim().toLowerCase();
  if (/^(true|1|yes|on)$/.test(v)) return true;
  if (/^(false|0|no|off)$/.test(v)) return false;
  return false;
}

/** Comma-separated E.164 allowlist. Empty = open to any caller. */
export function parseAllowlist(value) {
  return new Set(String(value ?? "").split(",").map((s) => s.trim()).filter(Boolean));
}

/**
 * Sliding-window rate limiter keyed by caller IP.
 * `now` is injectable for tests.
 */
export class RateLimiter {
  constructor({ limit, windowMs, now = () => Date.now(), maxKeys = 1000 }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.now = now;
    this.maxKeys = maxKeys;
    this.hits = new Map();
  }

  /** Drop keys whose hits have all aged out, so the map cannot grow forever. */
  #prune(t) {
    for (const [key, stamps] of this.hits) {
      const recent = stamps.filter((ts) => t - ts < this.windowMs);
      if (recent.length === 0) this.hits.delete(key);
      else this.hits.set(key, recent);
    }
  }

  /** Returns true if this hit is allowed (and records it). */
  allow(key) {
    const t = this.now();
    if (this.hits.size > this.maxKeys) this.#prune(t);
    const recent = (this.hits.get(key) ?? []).filter((ts) => t - ts < this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(t);
    this.hits.set(key, recent);
    return true;
  }
}

/**
 * Daily call counter (UTC day). In-memory by design for the demo: it resets
 * on restart, so it is a spend brake, not a billing ledger. Twilio usage
 * triggers are the authoritative backstop (see docs/DEPLOYMENT.md).
 */
export class DailyCap {
  constructor({ limit, now = () => new Date() }) {
    this.limit = limit;
    this.now = now;
    this.day = null;
    this.count = 0;
  }

  #roll() {
    const day = this.now().toISOString().slice(0, 10);
    if (day !== this.day) { this.day = day; this.count = 0; }
  }

  /** Consume one call slot. Returns false when today's cap is reached. */
  tryConsume() {
    this.#roll();
    if (this.count >= this.limit) return false;
    this.count += 1;
    return true;
  }

  remaining() {
    this.#roll();
    return Math.max(0, this.limit - this.count);
  }
}

/**
 * Decide whether an inbound call may reach Conversation Relay.
 * Returns { allowed: true } or { allowed: false, reason }.
 * Order matters: kill switch first, cheapest checks first.
 */
export function evaluateCall({ callsEnabled, from, allowlist, rateLimiter, ip, dailyCap, activeCalls, maxConcurrent }) {
  if (!callsEnabled) return { allowed: false, reason: "kill_switch" };
  if (allowlist.size > 0 && !allowlist.has(from)) return { allowed: false, reason: "caller_not_allowlisted" };
  if (!rateLimiter.allow(ip)) return { allowed: false, reason: "rate_limited" };
  if (activeCalls >= maxConcurrent) return { allowed: false, reason: "concurrency_cap" };
  if (!dailyCap.tryConsume()) return { allowed: false, reason: "daily_cap" };
  return { allowed: true };
}

/** Polite TwiML for a refused call: no Relay session, so no Relay minute is billed. */
export function refusalTwiml() {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<Response>",
    "  <Say>Sorry, the Approved Callback demo is not taking calls right now. Please try again later.</Say>",
    "  <Hangup/>",
    "</Response>",
  ].join("\n");
}

/**
 * Validate Twilio's X-Twilio-Signature (HMAC-SHA1, base64).
 * Twilio signs the full request URL; for POST it appends each form
 * parameter as key+value in alphabetical key order. For GET the
 * parameters are already in the URL query string.
 * Docs: https://www.twilio.com/docs/usage/security#validating-requests
 */
export function validateTwilioSignature({ authToken, signature, url, params = {} }) {
  if (!authToken || !signature) return false;
  let data = url;
  for (const key of Object.keys(params).sort()) data += key + params[key];
  const expected = createHmac("sha1", authToken).update(Buffer.from(data, "utf-8")).digest("base64");
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Constant-time token comparison for the /audit endpoint. */
export function tokenMatches(expected, provided) {
  if (!expected || !provided) return false;
  const a = Buffer.from(String(expected));
  const b = Buffer.from(String(provided));
  return a.length === b.length && timingSafeEqual(a, b);
}
