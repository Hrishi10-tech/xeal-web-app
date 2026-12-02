/**
 * SMS provider interface for one-time codes. Implement `SmsProvider` for a real vendor (Twilio, MSG91,
 * Gupshup, SNS...) and register it in `smsProvider()` under a new SMS_PROVIDER value.
 */
export interface SmsMessage {
  to: string; // E.164, e.g. +919812345678
  body: string;
}

export interface SmsSendResult {
  providerMessageId: string;
}

export interface SmsProvider {
  readonly name: string;
  send(msg: SmsMessage): Promise<SmsSendResult>;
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

let instance: SmsProvider | null = null;
export function smsProvider(): SmsProvider {
  if (instance) return instance;
  // The mock only logs codes, so it is never a production default: there, SMS stays off until a real
  // provider is registered. Signers then see only the email code.
  const name = process.env.SMS_PROVIDER || (process.env.NODE_ENV === "production" ? "none" : "mock");
  instance = name === "mock" ? new MockSmsProvider() : new DisabledSmsProvider();
  return instance;
}

export function smsEnabled() {
  return smsProvider().name !== "none";
}

export const E164 = /^\+[1-9]\d{7,14}$/;
