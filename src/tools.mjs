// Tool calling layer — the only way the agent can touch the outside world.
//
// Every tool is declared with a JSON-Schema definition (the same shape an
// LLM function-calling API consumes), validated before execution, and
// fenced by the human approval boundaries for the call:
//   - crm_lookup can only read the lead this call was approved for
//     (no cross-lead snooping, even if the model asks).
//   - book_followup can only book a human follow-up, on a channel the
//     caller chose. It cannot quote, promise or sell anything.
//   - request_handoff creates a human ticket; it never resolves the
//     caller's question itself.
// Unknown tools, unknown arguments and out-of-enum values are rejected
// before anything executes. Every attempt (allowed or refused) is audited.

export const TOOL_SCHEMAS = [
  {
    type: "function",
    function: {
      name: "crm_lookup",
      description:
        "Look up the CRM record for the lead this approved callback is about. " +
        "Returns the enquiry, its source and call status. Cannot access any other lead.",
      parameters: {
        type: "object",
        properties: {
          leadId: { type: "string", description: "Must match the approved lead for this call." },
        },
        required: ["leadId"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "book_followup",
      description:
        "Book a human follow-up after qualification. Books a callback window only — " +
        "it cannot quote prices, confirm coverage or make any promise to the caller.",
      parameters: {
        type: "object",
        properties: {
          channel: { type: "string", enum: ["phone", "whatsapp"] },
          timeline: { type: "string", description: "Caller's own words about when they need this sorted." },
        },
        required: ["channel"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "request_handoff",
      description:
        "Hand the call to a person with a structured ticket (reason, summary, answers so far). " +
        "Use for pricing/coverage questions, low confidence, or when the caller asks for a human.",
      parameters: {
        type: "object",
        properties: {
          reason: {
            type: "string",
            enum: [
              "caller_requested_human",
              "low_confidence",
              "pricing",
              "coverage",
              "claims",
              "unexpected_stage",
              "no_response",
            ],
          },
          summary: { type: "string" },
        },
        required: ["reason"],
        additionalProperties: false,
      },
    },
  },
];

const SCHEMA_BY_NAME = new Map(TOOL_SCHEMAS.map((t) => [t.function.name, t.function]));

/** Deterministic short reference code (no randomness — testable, auditable). */
export function referenceCode(prefix, seed) {
  let hash = 0;
  for (const ch of String(seed)) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return `${prefix}-${hash.toString(36).toUpperCase().padStart(6, "0").slice(-6)}`;
}

function validateArgs(name, args) {
  const schema = SCHEMA_BY_NAME.get(name);
  if (!schema) return `unknown tool: ${name}`;
  if (args === null || typeof args !== "object" || Array.isArray(args)) return "arguments must be an object";
  const { properties, required } = schema.parameters;
  for (const key of Object.keys(args)) {
    if (!(key in properties)) return `unexpected argument: ${key}`;
  }
  for (const key of required) {
    if (args[key] === undefined || args[key] === "") return `missing required argument: ${key}`;
  }
  for (const [key, value] of Object.entries(args)) {
    const rule = properties[key];
    if (rule.type === "string" && typeof value !== "string") return `argument ${key} must be a string`;
    if (rule.enum && !rule.enum.includes(value)) return `argument ${key} must be one of: ${rule.enum.join(", ")}`;
  }
  return null;
}

/**
 * In-memory CRM/tool store for the prototype. In production each handler
 * is swapped for the real CRM/booking API; the validation and boundary
 * fences above stay exactly where they are.
 */
export class ToolRegistry {
  constructor({ onAudit = () => {} } = {}) {
    this.onAudit = onAudit;
    this.bookings = [];
    this.handoffTickets = [];
    this.calls = []; // every attempt, allowed or refused
  }

  /**
   * Execute one tool call inside an approved call context.
   * context: { lead, approval } — the fences are checked against these,
   * never against anything the model supplied.
   */
  execute(name, args = {}, context = {}) {
    const { lead, approval } = context;
    const record = { tool: name, args: { ...args }, ok: false };
    const finish = (result) => {
      record.ok = result.ok;
      if (!result.ok) record.error = result.error;
      this.calls.push(record);
      this.onAudit(lead?.id ?? null, { tool: name, ok: result.ok, error: result.error ?? null });
      return result;
    };

    const invalid = validateArgs(name, args);
    if (invalid) return finish({ ok: false, error: invalid });
    if (!lead || !approval) return finish({ ok: false, error: "tool calls require an approved call context" });

    switch (name) {
      case "crm_lookup": {
        if (args.leadId !== lead.id) {
          return finish({ ok: false, error: "crm_lookup is fenced to the approved lead for this call" });
        }
        return finish({
          ok: true,
          result: {
            leadId: lead.id,
            name: lead.name,
            enquiry: lead.enquiry,
            source: lead.source,
            status: lead.status,
            approvedBy: approval.approver,
          },
        });
      }
      case "book_followup": {
        const timeline = (args.timeline ?? "").toLowerCase();
        const window = /today|tomorrow|this week|urgent|friday|monday|tuesday|wednesday|thursday/.test(timeline)
          ? "within two working days"
          : /month|soon/.test(timeline)
            ? "within five working days"
            : "at a time that suits them — no pressure";
        const booking = {
          reference: referenceCode("ACB", `${lead.id}:${args.channel}`),
          leadId: lead.id,
          channel: args.channel,
          window,
          approvedBy: approval.approver,
        };
        this.bookings.push(booking);
        return finish({ ok: true, result: booking });
      }
      case "request_handoff": {
        const ticket = {
          reference: referenceCode("ACH", `${lead.id}:${args.reason}`),
          leadId: lead.id,
          reason: args.reason,
          summary: args.summary ?? null,
          priority: args.reason === "caller_requested_human" ? "high" : "normal",
          approvedBy: approval.approver,
        };
        this.handoffTickets.push(ticket);
        return finish({ ok: true, result: ticket });
      }
      default:
        return finish({ ok: false, error: `unknown tool: ${name}` });
    }
  }
}
