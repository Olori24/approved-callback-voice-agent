#!/usr/bin/env node
// Local preflight for Approved Callback. No network, no account, no spend:
//   npm run preflight
// Hard failures (exit 1): missing required files, a secret-shaped string in
// a tracked text file, an em/en dash in contents (house rule), Node < 20.
// Warnings (exit 0): env values that must be set on the host before the
// number is published. Manual blockers are listed at the end; this script
// cannot clear them and does not try.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
let failures = 0;
let warnings = 0;
const pass = (msg) => console.log(`PASS  ${msg}`);
const fail = (msg) => { failures += 1; console.log(`FAIL  ${msg}`); };
const warn = (msg) => { warnings += 1; console.log(`WARN  ${msg}`); };

// 1. Runtime.
const major = Number(process.versions.node.split(".")[0]);
if (major >= 20) pass(`Node ${process.versions.node} (>= 20)`);
else fail(`Node ${process.versions.node} is below the required >= 20`);

// 2. Required files for deploy and submission.
const required = [
  "package.json", "LICENSE", "README.md", "render.yaml", "railway.json",
  "Dockerfile", ".env.example", "src/server.mjs", "src/engine.mjs",
  "src/twilio.mjs", "src/guards.mjs", "scripts/verify-deployment.mjs",
  "docs/DEPLOYMENT.md", "docs/CREDIT-ARRIVAL-CHECKLIST.md",
  "docs/DEMO-RECORDING-SCRIPT.md", "docs/DEVPOST-FIELDS.md",
];
const missing = required.filter((f) => !existsSync(join(root, f)));
if (missing.length === 0) pass(`all ${required.length} required files present`);
else fail(`missing files: ${missing.join(", ")}`);

// 3. Content scans over text files (node_modules and demo media excluded).
const textExt = /\.(md|mjs|json|yaml|yml|toml)$/;
const skipDirs = new Set(["node_modules", "demo-assets", ".git"]);
const textFiles = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (skipDirs.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (textExt.test(name) || name === ".env.example" || name === "Dockerfile") textFiles.push(path);
  }
})(root);

const dashPattern = new RegExp("[\\u2014\\u2013]");
const secretPatterns = [
  /\bAC[0-9a-f]{32}\b/,                       // Twilio Account SID shape
  /\bSK[0-9a-f]{32}\b/,                       // Twilio API key SID shape
  /\bsk-[A-Za-z0-9_-]{20,}\b/,                // OpenAI-style key shape
  /\bghp_[A-Za-z0-9]{20,}\b/,                 // GitHub token shape
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];
let dashHits = 0;
let secretHits = 0;
for (const file of textFiles) {
  const text = readFileSync(file, "utf8");
  const rel = file.slice(root.length);
  if (dashPattern.test(text)) { dashHits += 1; fail(`em/en dash in ${rel} (house rule: no em dashes in contents)`); }
  for (const pattern of secretPatterns) {
    if (pattern.test(text)) { secretHits += 1; fail(`secret-shaped string in ${rel} matching ${pattern}`); }
  }
}
if (dashHits === 0) pass(`no em/en dashes in ${textFiles.length} text files`);
if (secretHits === 0) pass("no secret-shaped strings in text files");

// 4. Env sanity for the values this process can see. On the host these are
//    set in dashboard secret settings; locally they are usually unset.
const env = process.env;
if (!env.DASHBOARD_TOKEN) warn("DASHBOARD_TOKEN unset here: set a distinct value in host secrets before publishing the number, or anyone can approve leads");
else pass("DASHBOARD_TOKEN is set (value not printed)");
if (!env.AUDIT_TOKEN) warn("AUDIT_TOKEN unset here: set a distinct value in host secrets so /audit is not public");
else pass("AUDIT_TOKEN is set (value not printed)");
if (env.DASHBOARD_TOKEN && env.AUDIT_TOKEN && env.DASHBOARD_TOKEN === env.AUDIT_TOKEN) {
  warn("DASHBOARD_TOKEN and AUDIT_TOKEN are identical: use distinct values");
}
if (!env.ALLOWED_CALLER_NUMBERS) warn("ALLOWED_CALLER_NUMBERS empty (open to any caller): set it to your own number while testing, clear only for judging");
else pass("ALLOWED_CALLER_NUMBERS is set (numbers not printed)");
if (!env.TWILIO_AUTH_TOKEN) warn("TWILIO_AUTH_TOKEN unset: /twiml signature validation is off until it is set in host secrets (optional, test on the first live call)");
if (env.LLM_API_KEY && !env.LLM_MODEL) warn("LLM_API_KEY set without LLM_MODEL: LLM layer stays off, deterministic wording is used");
const daily = Number.parseInt(env.MAX_CALLS_PER_DAY ?? "", 10);
if (Number.isFinite(daily) && daily > 50) warn(`MAX_CALLS_PER_DAY=${daily} exceeds the hard ceiling and will be clamped to 50 by the server`);

console.log("\nManual blockers this script cannot clear (account-owner steps):");
console.log("  1. $25 promo credit email arrives; redeem it; account leaves Trial.");
console.log("  2. Deploy on Render Free (Railway backup); set host secrets; keep-alive ping on.");
console.log("  3. Buy a voice number with promo credit; Console spend guards; webhook POST to /twiml?leadId=lead-demo-1.");
console.log("  4. Live test calls (full flow, price question, DTMF 9, opt-out).");
console.log("  5. Record the sub-3-minute demo with the live call first; upload public to YouTube.");
console.log("  6. Submit on Devpost before 26 Jan 2027, 02:00 WAT; keep number and server live through 16 Feb 2027.");

console.log(`\nPreflight: ${failures} failure(s), ${warnings} warning(s).`);
process.exit(failures === 0 ? 0 : 1);
