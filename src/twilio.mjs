// Twilio Conversation Relay adapter.
// Docs: https://www.twilio.com/docs/voice/twiml/connect/conversationrelay
// Twilio opens a WebSocket to our server and exchanges JSON messages:
//   inbound : { type: "setup" | "prompt" | "interrupt" | "dtmf" | "error", ... }
//   outbound: { type: "text", token, last } and { type: "end" }

export function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

/** TwiML that connects an answered call to Conversation Relay. */
export function conversationRelayTwiml({ websocketUrl, leadId, voice = "en-NG-Neural2-A", language = "en-NG" }) {
  if (!websocketUrl?.startsWith("wss://")) throw new Error("Conversation Relay requires a wss:// URL");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<Response>",
    "  <Connect>",
    `    <ConversationRelay url="${escapeXml(websocketUrl)}" voice="${escapeXml(voice)}" language="${escapeXml(language)}">`,
    `      <Parameter name="leadId" value="${escapeXml(leadId)}" />`,
    "    </ConversationRelay>",
    "  </Connect>",
    "</Response>",
  ].join("\n");
}

/**
 * Bridges one Conversation Relay WebSocket to a CallSession.
 * `send` is injected so this is unit-testable without a network.
 */
export class RelayBridge {
  constructor(queue, send) {
    this.queue = queue;
    this.send = send;
    this.session = null;
  }

  #speak(action) {
    if (action.text) this.send(JSON.stringify({ type: "text", token: action.text, last: true }));
    if (action.endCall) this.send(JSON.stringify({ type: "end" }));
    return action;
  }

  handleMessage(raw) {
    let message;
    try { message = JSON.parse(raw); } catch { return { type: "ignored", reason: "invalid_json" }; }

    switch (message.type) {
      case "setup": {
        const leadId = message.customParameters?.leadId;
        try {
          this.session = this.queue.startCall(leadId);
        } catch (error) {
          // Unapproved/suppressed/unknown lead: end immediately, say nothing
          // that could leak information. The approval gate holds on the wire.
          this.send(JSON.stringify({ type: "end" }));
          return { type: "refused", reason: error.message };
        }
        return this.#speak(this.session.greeting());
      }
      case "prompt": {
        if (!this.session) return { type: "ignored", reason: "no_session" };
        return this.#speak(this.session.handleUtterance(message.voicePrompt ?? "", { confidence: message.confidence ?? 1 }));
      }
      case "interrupt": {
        if (!this.session) return { type: "ignored", reason: "no_session" };
        return this.#speak(this.session.handleInterrupt(message.utteranceUntilInterrupt ?? ""));
      }
      case "dtmf": {
        if (!this.session) return { type: "ignored", reason: "no_session" };
        // Keypad 9 = "talk to a human" escape hatch, announced in greeting flows.
        if (message.digit === "9") return this.#speak(this.session.handleUtterance("talk to a human"));
        return { type: "ignored", reason: "dtmf" };
      }
      case "error":
        return { type: "error", reason: message.description ?? "relay_error" };
      default:
        return { type: "ignored", reason: `unknown_type_${message.type}` };
    }
  }
}
