import { z } from "zod";

const bool = z
  .union([z.boolean(), z.string()])
  .optional()
  .transform((v) => v === true || v === "true" || v === "1");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1),
  BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET must be at least 32 chars"),
  GOOGLE_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(""),
  SMTP_HOST: z.string().default("localhost"),
  SMTP_PORT: z.coerce.number().int().default(1025),
  SMTP_SECURE: bool,
  SMTP_USER: z.string().optional().default(""),
  SMTP_PASS: z.string().optional().default(""),
  MAIL_FROM: z.string().default("Xeal <no-reply@xeal.local>"),
  // smtp (default): SMTP_* above. ses: Amazon SES v2 API over HTTPS (port 443), for hosts that block outgoing
  // SMTP ports (e.g. Railway Hobby). Credentials: SES_ACCESS_KEY_ID/SES_SECRET_ACCESS_KEY, else the AWS default
  // chain (EC2/ECS role). SES_ENDPOINT is only for local testing against an SES-compatible stub.
  MAIL_TRANSPORT: z.enum(["smtp", "ses"]).default("smtp"),
  SES_REGION: z.string().optional().default(""),
  SES_ACCESS_KEY_ID: z.string().optional().default(""),
  SES_SECRET_ACCESS_KEY: z.string().optional().default(""),
  SES_ENDPOINT: z.string().optional().default(""),
  STORAGE_DRIVER: z.enum(["s3", "local"]).default("local"),
  STORAGE_LOCAL_DIR: z.string().default("./.data/storage"),
  S3_ENDPOINT: z.string().optional().default(""),
  S3_REGION: z.string().default("us-east-1"),
  S3_BUCKET: z.string().default("xeal"),
  S3_ACCESS_KEY_ID: z.string().optional().default(""),
  S3_SECRET_ACCESS_KEY: z.string().optional().default(""),
  S3_FORCE_PATH_STYLE: bool,
  SIGNED_URL_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  // proxy (default): browsers fetch every object through /api/files on the app's own origin.
  // presign (opt-in, s3 only): browsers fetch from S3_PUBLIC_ENDPOINT directly; needs a bucket CORS rule.
  STORAGE_URL_MODE: z.enum(["proxy", "presign"]).default("proxy"),
  S3_PUBLIC_ENDPOINT: z.string().optional().default(""),
  SIGNING_P12_PATH: z.string().optional().default(""),
  SIGNING_P12_BASE64: z.string().optional().default(""),
  SIGNING_P12_PASSPHRASE: z.string().optional().default(""),
  TSA_URL: z.string().optional().default(""),
  TSA_USERNAME: z.string().optional().default(""),
  TSA_PASSWORD: z.string().optional().default(""),
  WORKER_MODE: z.enum(["inline", "off"]).default("inline"),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(25),
  SIGNING_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  // One-time codes by text message: msg91, mock (development) or none. See src/lib/providers/sms.ts.
  SMS_PROVIDER: z.string().default("mock"),
  MSG91_AUTH_KEY: z.string().optional().default(""),
  MSG91_TEMPLATE_ID: z.string().optional().default(""),
  E2E_RELAXED_RATE_LIMITS: bool,
  // Email delivery
  MAIL_MAX_ATTACHMENT_MB: z.coerce.number().positive().default(8),
  EMAIL_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  EMAIL_RETRY_BASE_SECONDS: z.coerce.number().int().min(1).max(3600).default(30),
  // Network
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(1),
  // Comma-separated SHA-256 certificate fingerprints (hex) also accepted by /verify, e.g. a previous seal cert
  SEAL_TRUSTED_FINGERPRINTS: z.string().optional().default(""),
  // Dev-only switches; the production boot guard refuses to start if any is set
  WEBHOOK_ALLOW_PRIVATE: bool,
  ALLOW_DEV_CERT: bool,
  SEED_DEMO: bool,
  // Who may create an account. Default: invite in production, open elsewhere.
  SIGNUP_MODE: z.enum(["open", "domains", "invite"]).optional(),
  SIGNUP_ALLOWED_DOMAINS: z.string().optional().default(""),
  ADMIN_BOOTSTRAP_EMAIL: z.string().optional().default(""),
  // Comma-separated email addresses of Super Admins: they see and manage every organization.
  SUPERADMIN_EMAILS: z.string().optional().default(""),
  // Shown on the public privacy policy (/privacy): who runs this server and how to reach them.
  LEGAL_NAME: z.string().optional().default(""),
  LEGAL_CONTACT_EMAIL: z.string().optional().default(""),
  LEGAL_ADDRESS: z.string().optional().default(""),
}).superRefine((e, ctx) => {
  if (e.STORAGE_URL_MODE === "presign") {
    if (e.STORAGE_DRIVER !== "s3") ctx.addIssue({ code: "custom", path: ["STORAGE_URL_MODE"], message: "presign requires STORAGE_DRIVER=s3" });
    if (!/^https?:\/\//.test(e.S3_PUBLIC_ENDPOINT)) ctx.addIssue({ code: "custom", path: ["S3_PUBLIC_ENDPOINT"], message: "presign mode requires S3_PUBLIC_ENDPOINT, the bucket endpoint as browsers reach it" });
  }
  if (e.SIGNUP_MODE === "domains" && !e.SIGNUP_ALLOWED_DOMAINS.trim()) {
    ctx.addIssue({ code: "custom", path: ["SIGNUP_ALLOWED_DOMAINS"], message: "SIGNUP_MODE=domains needs SIGNUP_ALLOWED_DOMAINS (comma-separated)" });
  }
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

/** Validated server environment. Throws with a readable message on misconfiguration. */
export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment: ${msg}`);
  }
  cached = parsed.data;
  return cached;
}

export function appUrl(path = ""): string {
  return `${env().APP_URL.replace(/\/$/, "")}${path}`;
}
