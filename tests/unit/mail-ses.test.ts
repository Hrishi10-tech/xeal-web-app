import { describe, it, expect, vi, beforeAll } from "vitest";
import type { SESv2Client as SESv2ClientType, SendEmailCommand as SendEmailCommandType } from "@aws-sdk/client-sesv2";

// env() is read once per test file, so configure the SES transport before the mail module is imported.
process.env.MAIL_TRANSPORT = "ses";
process.env.SES_REGION = "ap-south-1";
process.env.SES_ACCESS_KEY_ID = "AKIAUNITTESTONLY0000";
process.env.SES_SECRET_ACCESS_KEY = "unit-test-secret-not-real";
process.env.MAIL_FROM = "Xeal <sign@xeal.example.com>";

let send: ReturnType<typeof vi.spyOn>;
let SendEmailCommand: typeof SendEmailCommandType;
let mail: typeof import("@/lib/mail");

beforeAll(async () => {
  const sdk = await import("@aws-sdk/client-sesv2");
  SendEmailCommand = sdk.SendEmailCommand;
  // No network: every SES API call lands here.
  send = vi.spyOn(sdk.SESv2Client.prototype as SESv2ClientType, "send");
  mail = await import("@/lib/mail");
});

describe("mail over the Amazon SES API (MAIL_TRANSPORT=ses)", () => {
  it("sends the raw MIME message through SendEmail and reports every recipient as accepted", async () => {
    send.mockResolvedValueOnce({ MessageId: "0109019abc-unit" } as never);
    const res = await mail.sendMail({ to: ["ada@example.com", "bob@example.com"], subject: "Please sign", html: "<p>Hi</p>", text: "Hi", fromName: "Acme Legal" });

    expect(res.accepted).toEqual(["ada@example.com", "bob@example.com"]);
    expect(res.messageId).toBe("<0109019abc-unit@ap-south-1.amazonses.com>");

    const command = send.mock.calls.at(-1)![0] as InstanceType<typeof SendEmailCommandType>;
    expect(command).toBeInstanceOf(SendEmailCommand);
    expect(command.input.Destination?.ToAddresses).toEqual(["ada@example.com", "bob@example.com"]);
    expect(command.input.FromEmailAddress).toContain("sign@xeal.example.com");
    const raw = Buffer.from(command.input.Content!.Raw!.Data!).toString("utf8");
    expect(raw).toContain("Subject: Please sign");
    expect(raw).toMatch(/From: Acme Legal <sign@xeal\.example\.com>/);
  });

  it("surfaces SES errors so the outbox retries and records them", async () => {
    send.mockRejectedValueOnce(Object.assign(new Error("Throttling: Maximum sending rate exceeded."), { name: "ThrottlingException" }));
    await expect(mail.sendMail({ to: "ada@example.com", subject: "x", html: "x", text: "x" })).rejects.toThrow(/Maximum sending rate/);
  });

  it("verification passes when SES is reachable and only rejects the probe message", async () => {
    send.mockRejectedValueOnce(Object.assign(new Error("Email address is not verified."), { name: "MessageRejected" }));
    expect((await mail.verifySmtp(0)).ok).toBe(true);
  });

  it("verification fails on bad credentials or missing permission", async () => {
    send.mockRejectedValueOnce(Object.assign(new Error("User is not authorized to perform ses:SendRawEmail"), { name: "AccessDeniedException" }));
    const status = await mail.verifySmtp(0);
    expect(status.ok).toBe(false);
    expect(status.error).toMatch(/not authorized to perform ses:SendRawEmail/);
  });

  it("error text keeps ordinary words but still hides credential-like values", () => {
    expect(mail.sanitizeSmtpError(new Error("535 login failed, password hunter2 rejected"))).not.toContain("hunter2");
    expect(mail.sanitizeSmtpError(new Error("User is not authorized to perform ses:SendRawEmail"))).toContain("not authorized");
  });
});
