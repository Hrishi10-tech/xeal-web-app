import { describe, it, expect, vi } from "vitest";
import { Msg91SmsProvider, MSG91_FLOW_URL, createSmsProvider, otpSms, SMS_VAR_MAX } from "@/lib/providers/sms";

const KEY = "unit-test-auth-key-123";
const reply = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

describe("one-time-code SMS text (must match the DLT template)", () => {
  it("fills the registered wording", () => {
    const m = otpSms("482913", "Supplier Agreement");
    expect(m.body).toBe('482913 is your OTP to sign "Supplier Agreement". It expires in 10 minutes. Do not share it. -Xelements Health');
    expect(m.vars).toEqual({ otp: "482913", title: "Supplier Agreement" });
  });
  it("cuts the title to the 30-character DLT variable limit, plain ASCII, single-line", () => {
    const m = otpSms("1", "Master Services Agreement between\nAcme and Techindia");
    expect(m.vars.title.length).toBeLessThanOrEqual(SMS_VAR_MAX);
    expect(m.vars.title).toBe("Master Services Agreement betw");
    expect(m.body).not.toMatch(/[\n…]/);
  });
});

describe("MSG91 provider", () => {
  it("posts the template, the number without + and the variables, with the auth key header", async () => {
    const f = reply(200, { type: "success", message: "3567686a4e4b303230313935" });
    const p = new Msg91SmsProvider({ authKey: KEY, templateId: "tpl_otp" }, f);
    const res = await p.send({ to: "+919812345678", ...otpSms("482913", "NDA") });
    expect(res.providerMessageId).toBe("3567686a4e4b303230313935");
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(MSG91_FLOW_URL);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authkey).toBe(KEY);
    expect(JSON.parse(init.body as string)).toEqual({
      template_id: "tpl_otp",
      short_url: "0",
      recipients: [{ mobiles: "919812345678", otp: "482913", title: "NDA" }],
    });
  });

  it("throws MSG91's reason on an error reply, without the auth key", async () => {
    const p = new Msg91SmsProvider({ authKey: KEY, templateId: "tpl_otp" }, reply(200, { type: "error", message: `Template not approved for key ${KEY}` }));
    const err = await p.send({ to: "+919812345678", body: "x" }).catch((e: Error) => e);
    expect(String(err)).toMatch(/MSG91 refused the message \(HTTP 200: Template not approved/);
    expect(String(err)).not.toContain(KEY);
  });

  it("throws on an HTTP error such as a bad key", async () => {
    const p = new Msg91SmsProvider({ authKey: KEY, templateId: "t" }, reply(401, { type: "error", message: "Authentication failure" }));
    await expect(p.send({ to: "+919812345678", body: "x" })).rejects.toThrow(/HTTP 401: Authentication failure/);
  });

  it("reports an unreachable service without leaking details", async () => {
    const f = vi.fn(async () => {
      throw new TypeError(`fetch failed ${KEY}`);
    }) as unknown as typeof fetch;
    const err = await new Msg91SmsProvider({ authKey: KEY, templateId: "t" }, f).send({ to: "+919812345678", body: "x" }).catch((e: Error) => e);
    expect(String(err)).toMatch(/MSG91 could not be reached/);
    expect(String(err)).not.toContain(KEY);
  });

  it("refuses numbers that are not international format before calling MSG91", async () => {
    const f = reply(200, { type: "success", message: "x" });
    await expect(new Msg91SmsProvider({ authKey: KEY, templateId: "t" }, f).send({ to: "9812345678", body: "x" })).rejects.toThrow(/international format/);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("choosing the SMS provider", () => {
  it("defaults to mock in development and none in production", () => {
    expect(createSmsProvider({ NODE_ENV: "development" }).name).toBe("mock");
    expect(createSmsProvider({ NODE_ENV: "production" }).name).toBe("none");
  });
  it("msg91 with its settings; turned off when one is missing or the name is unknown", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(createSmsProvider({ SMS_PROVIDER: "msg91", MSG91_AUTH_KEY: "k", MSG91_TEMPLATE_ID: "t" }).name).toBe("msg91");
    expect(createSmsProvider({ SMS_PROVIDER: "MSG91", MSG91_AUTH_KEY: "k", MSG91_TEMPLATE_ID: "t" }).name).toBe("msg91");
    expect(createSmsProvider({ SMS_PROVIDER: "msg91", MSG91_AUTH_KEY: "k" }).name).toBe("none");
    expect(createSmsProvider({ SMS_PROVIDER: "carrier-pigeon" }).name).toBe("none");
    expect(errors).toHaveBeenCalledTimes(2);
    errors.mockRestore();
  });
});
