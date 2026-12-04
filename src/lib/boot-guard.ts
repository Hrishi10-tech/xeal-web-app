/**
 * Production boot guard. Pure: takes an env-like record, returns the reasons the app must not start.
 * Called at server and worker start when NODE_ENV=production.
 */

/** Secrets that appear in this repository (examples, dev compose, Docker build). Never valid in production. */
export const KNOWN_DEFAULT_SECRETS = new Set([
  "change-me-to-a-long-random-string-of-32-plus-chars",
  "dev-only-secret-change-me-0123456789abcdef",
  "build-time-placeholder-secret-not-used-at-runtime",
  "unit-test-secret-unit-test-secret-0123",
]);

const DEV_SWITCHES = ["ALLOW_DEV_CERT", "SEED_DEMO", "E2E_RELAXED_RATE_LIMITS", "WEBHOOK_ALLOW_PRIVATE"] as const;

const truthy = (v: string | undefined) => v !== undefined && v !== "" && v !== "0" && v.toLowerCase() !== "false";

export function productionGuardErrors(e: Record<string, string | undefined>): string[] {
  if (e.NODE_ENV !== "production") return [];
  const errors: string[] = [];
  const secret = e.BETTER_AUTH_SECRET ?? "";
  if (!secret || KNOWN_DEFAULT_SECRETS.has(secret) || /change[-_ ]?me/i.test(secret)) {
    errors.push("BETTER_AUTH_SECRET is missing or a known default. Generate one: openssl rand -base64 32");
  }
  if (e.MAIL_TRANSPORT === "ses") {
    if (!(e.SES_REGION ?? "").trim()) errors.push("MAIL_TRANSPORT is ses but SES_REGION is empty. Set the region where your sending domain is verified.");
    if (e.SES_ENDPOINT) errors.push("SES_ENDPOINT is set. It is for local testing against an SES stub; unset it in production.");
  } else {
    const smtpHost = (e.SMTP_HOST ?? "").trim().toLowerCase();
    if (!smtpHost || smtpHost === "localhost" || smtpHost === "127.0.0.1" || smtpHost === "::1" || smtpHost === "mailpit" || smtpHost.startsWith("mailpit.")) {
      errors.push(`SMTP_HOST "${e.SMTP_HOST ?? ""}" is a development mail sink. Configure a real SMTP relay.`);
    }
  }
  const from = (e.MAIL_FROM ?? "").trim().toLowerCase().replace(/>$/, "");
  if (!from || from.endsWith(".local")) errors.push(`MAIL_FROM "${e.MAIL_FROM ?? ""}" must use a real domain you control (not .local).`);
  const appUrl = e.APP_URL ?? "";
  if (!/^https:\/\//i.test(appUrl)) errors.push(`APP_URL "${appUrl}" must be an https:// URL in production.`);
  // Unset STORAGE_DRIVER defaults to "local": files would land inside the container and vanish on redeploy.
  if (e.STORAGE_DRIVER !== "s3") {
    errors.push(`STORAGE_DRIVER "${e.STORAGE_DRIVER ?? ""}" must be "s3" in production (local disk is lost on redeploy).`);
  }
  // Unset means "none" in production (SMS off, email codes only).
  const sms = (e.SMS_PROVIDER ?? "").trim().toLowerCase();
  if (sms === "mock") errors.push('SMS_PROVIDER is "mock", which only writes codes to the log. Use "msg91" or "none".');
  else if (sms === "msg91") {
    if (!(e.MSG91_AUTH_KEY ?? "").trim()) errors.push("SMS_PROVIDER is msg91 but MSG91_AUTH_KEY is empty. Copy the auth key from MSG91.");
    if (!(e.MSG91_TEMPLATE_ID ?? "").trim()) errors.push("SMS_PROVIDER is msg91 but MSG91_TEMPLATE_ID is empty. Use the ID of the approved one-time-code template.");
  } else if (sms && sms !== "none") errors.push(`SMS_PROVIDER "${e.SMS_PROVIDER}" is unknown. Use "msg91" or "none".`);
  for (const k of DEV_SWITCHES) if (truthy(e[k])) errors.push(`${k} is set. It is for development only; unset it in production.`);
  return errors;
}

/** Throws (with every reason) when production configuration is unsafe. */
export function assertProductionSafe(e: Record<string, string | undefined> = process.env) {
  const errors = productionGuardErrors(e);
  if (errors.length) {
    const msg = `Refusing to start in production:\n  - ${errors.join("\n  - ")}`;
    throw new Error(msg);
  }
}
