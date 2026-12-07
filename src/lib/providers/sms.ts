/**
 * SMS for one-time codes. SMS_PROVIDER picks the sender:
 *  - msg91: MSG91 (India). Sends an approved DLT template through MSG91's v5 Flow API; needs MSG91_AUTH_KEY and
 *    MSG91_TEMPLATE_ID. The template's text must be the one in otpSms() below.
 *  - mock:  development only, writes the message to the log (the production boot guard refuses it).
 *  - none:  SMS off; signers get email codes only. The production default.
 * To add a vendor, implement SmsProvider and add it to createSmsProvider().
 */
export interface SmsMessage {
  to: string; // E.164, e.g. +919812345678
  body: string;
  /** Template variables for providers that send a registered template (MSG91), keyed by the template's ##names##. */
  vars?: Record<string, string>;
}

export interface SmsSendResult {
  providerMessageId: string;
}

export interface SmsProvider {
  readonly name: string;
  send(msg: SmsMessage): Promise<SmsSendResult>;
}

/** DLT allows at most 30 characters per variable. */
export const SMS_VAR_MAX = 30;

/**
 * The one-time-code SMS. Its text is the registered DLT template, so it must not change without registering the
 * new text first. On the DLT portal it reads:
 *   {#var#} is your OTP to sign "{#var#}". It expires in 10 minutes. Do not share it. -Xelements Health
 * and in MSG91 the same template uses ##otp## and ##title##.
 */
export function otpSms(code: string, title: string): { body: string; vars: { otp: string; title: string } } {
  const t = title.replace(/\s+/g, " ").trim();
  // Plain cut, no "…": a non-GSM character would switch the SMS to Unicode, which DLT matching can reject.
  const short = t.slice(0, SMS_VAR_MAX).trimEnd();
  return {
    body: `${code} is your OTP to sign "${short}". It expires in 10 minutes. Do not share it. -Xelements Health`,
    vars: { otp: code, title: short },
  };
}

/** Development provider: logs the message and keeps the last 50 in memory (never use in production). */
export class MockSmsProvider implements SmsProvider {
  readonly name = "mock";
  static outbox: (SmsMessage & { at: Date; id: string })[] = [];
  async send(msg: SmsMessage) {
    const id = `mock_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    MockSmsProvider.outbox.unshift({ ...msg, at: new Date(), id });
    MockSmsProvider.outbox.length = Math.min(MockSmsProvider.outbox.length, 50);
    console.log(`[xeal] [sms:mock] to ${msg.to}: ${msg.body}`);
    return { providerMessageId: id };
  }
}

export class DisabledSmsProvider implements SmsProvider {
  readonly name = "none";
  async send(): Promise<SmsSendResult> {
    throw new Error("SMS is not configured on this server");
  }
}

export const MSG91_FLOW_URL = "https://control.msg91.com/api/v5/flow";

/** MSG91 v5 Flow API: one recipient, the approved template, our own variables. The auth key never appears in errors. */
export class Msg91SmsProvider implements SmsProvider {
  readonly name = "msg91";
  constructor(
    private readonly cfg: { authKey: string; templateId: string; timeoutMs?: number },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(msg: SmsMessage): Promise<SmsSendResult> {
    if (!E164.test(msg.to)) throw new Error("MSG91: the phone number must be in international format, e.g. +919812345678");
    let res: Response;
    try {
      res = await this.fetchImpl(MSG91_FLOW_URL, {
        method: "POST",
        headers: { authkey: this.cfg.authKey, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          template_id: this.cfg.templateId,
          short_url: "0",
          recipients: [{ mobiles: msg.to.slice(1), ...(msg.vars ?? {}) }],
        }),
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 15_000),
      });
    } catch (err) {
      const reason = (err as Error)?.name === "TimeoutError" ? "timed out" : "could not be reached";
      throw new Error(`MSG91 ${reason}`);
    }
    const data = (await res.json().catch(() => ({}))) as { type?: string; message?: unknown };
    const text = typeof data.message === "string" ? data.message.replaceAll(this.cfg.authKey, "•••") : "";
    if (!res.ok || data.type !== "success") throw new Error(`MSG91 refused the message (HTTP ${res.status}${text ? `: ${text}` : ""})`);
    return { providerMessageId: text };
  }
}

/** Builds the provider for SMS_PROVIDER. Unknown names turn SMS off (and the production boot guard refuses them). */
export function createSmsProvider(e: Record<string, string | undefined> = process.env): SmsProvider {
  const name = (e.SMS_PROVIDER || (e.NODE_ENV === "production" ? "none" : "mock")).trim().toLowerCase();
  switch (name) {
    case "mock":
      return new MockSmsProvider();
    case "none":
      return new DisabledSmsProvider();
    case "msg91": {
      const authKey = (e.MSG91_AUTH_KEY ?? "").trim();
      const templateId = (e.MSG91_TEMPLATE_ID ?? "").trim();
      if (!authKey || !templateId) {
        console.error("[xeal] SMS_PROVIDER=msg91 needs MSG91_AUTH_KEY and MSG91_TEMPLATE_ID; SMS is off");
        return new DisabledSmsProvider();
      }
      return new Msg91SmsProvider({ authKey, templateId });
    }
    default:
      console.error(`[xeal] Unknown SMS_PROVIDER "${name}" (use msg91, mock or none); SMS is off`);
      return new DisabledSmsProvider();
  }
}

let instance: SmsProvider | null = null;
export function smsProvider(): SmsProvider {
  if (!instance) instance = createSmsProvider();
  return instance;
}

export function smsEnabled() {
  return smsProvider().name !== "none";
}

export const E164 = /^\+[1-9]\d{7,14}$/;
