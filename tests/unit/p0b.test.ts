import { describe, it, expect } from "vitest";
import { parseClientIp, normalizeIp } from "@/lib/client-ip";
import { productionGuardErrors } from "@/lib/boot-guard";
import { verdictFor, parseFingerprintList } from "@/lib/verify-verdict";
import { buildCsp, normalizeOrigin } from "@/lib/csp";
import { isBlockedAddress, describeNetworkError, UnsafeUrlError } from "@/lib/ssrf";

describe("client IP from X-Forwarded-For with trusted proxy hops", () => {
  it("takes the entry N hops from the right", () => {
    expect(parseClientIp("203.0.113.9", 1)).toBe("203.0.113.9");
    expect(parseClientIp("198.51.100.1, 203.0.113.9", 1)).toBe("203.0.113.9");
    expect(parseClientIp("198.51.100.1, 203.0.113.9, 10.0.0.2", 2)).toBe("203.0.113.9");
  });
  it("ignores spoofed values the client put in front", () => {
    // Attacker sends "X-Forwarded-For: 1.2.3.4"; our single proxy appends the real address.
    expect(parseClientIp("1.2.3.4, 203.0.113.9", 1)).toBe("203.0.113.9");
    expect(parseClientIp("1.2.3.4, 5.6.7.8, 9.9.9.9, 203.0.113.9", 1)).toBe("203.0.113.9");
  });
  it("never trusts the header when no proxy is trusted", () => {
    expect(parseClientIp("1.2.3.4", 0)).toBeNull();
  });
  it("falls back to the leftmost entry when the chain is shorter than the hop count", () => {
    expect(parseClientIp("203.0.113.9", 3)).toBe("203.0.113.9");
  });
  it("rejects garbage and normalizes forms", () => {
    expect(parseClientIp("not-an-ip", 1)).toBeNull();
    expect(parseClientIp("1.2.3.4, <script>", 1)).toBeNull();
    expect(parseClientIp("", 1)).toBeNull();
    expect(normalizeIp("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(normalizeIp("::ffff:cb00:7109")).toBe("203.0.113.9");
    expect(normalizeIp("[2001:db8::1]")).toBe("2001:db8::1");
    expect(normalizeIp("203.0.113.9:4567")).toBe("203.0.113.9");
  });
});

describe("production boot guard", () => {
  const good = {
    NODE_ENV: "production",
    BETTER_AUTH_SECRET: "G3m2Xk9vQ1rT8pZcW4yL0aN6sD5fH7jK",
    SMTP_HOST: "email-smtp.eu-west-1.amazonaws.com",
    MAIL_FROM: "Xeal <no-reply@xeal.example.com>",
    APP_URL: "https://sign.example.com",
    STORAGE_DRIVER: "s3",
  };
  it("accepts a sane production config", () => {
    expect(productionGuardErrors(good)).toEqual([]);
  });
  it("does nothing outside production", () => {
    expect(productionGuardErrors({ ...good, NODE_ENV: "development", SMTP_HOST: "mailpit" })).toEqual([]);
  });
  it("refuses known default secrets", () => {
    for (const s of ["change-me-to-a-long-random-string-of-32-plus-chars", "dev-only-secret-change-me-0123456789abcdef", ""]) {
      expect(productionGuardErrors({ ...good, BETTER_AUTH_SECRET: s }).join()).toMatch(/BETTER_AUTH_SECRET/);
    }
  });
  it("refuses dev mail sinks, .local senders and http", () => {
    expect(productionGuardErrors({ ...good, SMTP_HOST: "localhost" }).join()).toMatch(/SMTP_HOST/);
    expect(productionGuardErrors({ ...good, SMTP_HOST: "mailpit" }).join()).toMatch(/SMTP_HOST/);
    expect(productionGuardErrors({ ...good, MAIL_FROM: "Xeal <no-reply@xeal.local>" }).join()).toMatch(/MAIL_FROM/);
    expect(productionGuardErrors({ ...good, APP_URL: "http://sign.example.com" }).join()).toMatch(/APP_URL/);
  });
  it("accepts the SES API instead of an SMTP host, and requires its region", () => {
    const ses = { ...good, SMTP_HOST: "", MAIL_TRANSPORT: "ses", SES_REGION: "ap-south-1" };
    expect(productionGuardErrors(ses)).toEqual([]);
    expect(productionGuardErrors({ ...ses, SES_REGION: "" }).join()).toMatch(/SES_REGION/);
    expect(productionGuardErrors({ ...ses, SES_ENDPOINT: "http://localhost:4566" }).join()).toMatch(/SES_ENDPOINT/);
    expect(productionGuardErrors({ ...good, SMTP_HOST: "" }).join()).toMatch(/SMTP_HOST/);
  });
  it("refuses local or unset storage", () => {
    expect(productionGuardErrors({ ...good, STORAGE_DRIVER: "local" }).join()).toMatch(/STORAGE_DRIVER/);
    expect(productionGuardErrors({ ...good, STORAGE_DRIVER: undefined }).join()).toMatch(/STORAGE_DRIVER/);
  });
  it("SMS: none or unset is fine, mock and unknown are refused, msg91 needs its key and template", () => {
    expect(productionGuardErrors({ ...good, SMS_PROVIDER: "none" })).toEqual([]);
    expect(productionGuardErrors({ ...good, SMS_PROVIDER: undefined })).toEqual([]);
    expect(productionGuardErrors({ ...good, SMS_PROVIDER: "mock" }).join()).toMatch(/SMS_PROVIDER is "mock"/);
    expect(productionGuardErrors({ ...good, SMS_PROVIDER: "twilio" }).join()).toMatch(/unknown/);
    const msg91 = { ...good, SMS_PROVIDER: "msg91", MSG91_AUTH_KEY: "123abc", MSG91_TEMPLATE_ID: "tpl_1" };
    expect(productionGuardErrors(msg91)).toEqual([]);
    expect(productionGuardErrors({ ...msg91, MSG91_AUTH_KEY: "" }).join()).toMatch(/MSG91_AUTH_KEY/);
    expect(productionGuardErrors({ ...msg91, MSG91_TEMPLATE_ID: " " }).join()).toMatch(/MSG91_TEMPLATE_ID/);
  });
  it("refuses every development switch", () => {
    for (const k of ["ALLOW_DEV_CERT", "SEED_DEMO", "E2E_RELAXED_RATE_LIMITS", "WEBHOOK_ALLOW_PRIVATE"]) {
      expect(productionGuardErrors({ ...good, [k]: "1" }).join()).toContain(k);
      expect(productionGuardErrors({ ...good, [k]: "" })).toEqual([]);
    }
  });
  it("lists every problem at once", () => {
    expect(productionGuardErrors({ NODE_ENV: "production" }).length).toBeGreaterThanOrEqual(4);
  });
});

describe("verify verdict uses the recorded seal fingerprint", () => {
  const FP_A = "a".repeat(64);
  const FP_OLD = "b".repeat(64);
  const intact = (fp: string | null) => ({ hasSeal: true, signatureValid: true, coversWholeFile: true, signerFingerprint: fp });
  it("authentic when bytes match a record sealed by the recorded certificate, even after rotating certs", () => {
    expect(verdictFor({ record: { sealCertFingerprint: FP_OLD }, seal: intact(FP_OLD), trustedFingerprints: [FP_A] }).verdict).toBe("authentic");
  });
  it("a validly sealed file on record is never 'authentic_unsealed'", () => {
    for (const fp of [FP_A, FP_OLD]) {
      const v = verdictFor({ record: { sealCertFingerprint: fp }, seal: intact(fp), trustedFingerprints: [] }).verdict;
      expect(v).not.toBe("authentic_unsealed");
      expect(v).toBe("authentic");
    }
  });
  it("legacy records without a fingerprint fall back to the trusted list", () => {
    expect(verdictFor({ record: { sealCertFingerprint: null }, seal: intact(FP_A), trustedFingerprints: [FP_A] }).verdict).toBe("authentic");
  });
  it("tampered when the seal no longer matches the bytes", () => {
    expect(verdictFor({ record: null, seal: { ...intact(FP_A), signatureValid: false }, trustedFingerprints: [FP_A] }).verdict).toBe("tampered");
    expect(verdictFor({ record: null, seal: { ...intact(FP_A), coversWholeFile: false }, trustedFingerprints: [FP_A] }).verdict).toBe("tampered");
  });
  it("valid seal from a trusted cert but no record", () => {
    expect(verdictFor({ record: null, seal: intact(FP_OLD), trustedFingerprints: [FP_OLD] }).verdict).toBe("valid_seal_no_record");
  });
  it("unknown for a foreign signature", () => {
    expect(verdictFor({ record: null, seal: intact("c".repeat(64)), trustedFingerprints: [FP_A] }).verdict).toBe("unknown");
  });
  it("parses fingerprint lists in common formats", () => {
    expect(parseFingerprintList(`${FP_A}, ${"AB:".repeat(31)}AB nonsense`)).toEqual([FP_A, "ab".repeat(32)]);
  });
});

describe("CSP", () => {
  it("uses a nonce with strict-dynamic and blocks framing by default", () => {
    const c = buildCsp({ nonce: "abc", dev: false, frameAncestors: [], storageOrigins: ["https://s3.example.com"] });
    expect(c).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(c).not.toContain("unsafe-eval");
    expect(c).toContain("frame-ancestors 'none'");
    expect(c).toContain("connect-src 'self' https://s3.example.com");
    expect(c).toContain("object-src 'none'");
  });
  it("lists the org's embed allowlist as frame-ancestors", () => {
    expect(buildCsp({ nonce: "n", dev: false, frameAncestors: ["https://a.example.com"], storageOrigins: [] })).toContain("frame-ancestors https://a.example.com");
  });
  it("only accepts https origins without paths for the allowlist", () => {
    expect(normalizeOrigin("https://app.example.com/")).toBe("https://app.example.com");
    expect(normalizeOrigin("https://app.example.com/path")).toBeNull();
    expect(normalizeOrigin("http://app.example.com")).toBeNull();
    expect(normalizeOrigin("javascript:alert(1)")).toBeNull();
  });
});

describe("SSRF blocklist", () => {
  it("blocks private, loopback, link-local, CGNAT, reserved and multicast", () => {
    for (const ip of ["10.1.2.3", "127.0.0.1", "169.254.169.254", "172.20.0.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "224.0.0.1", "240.0.0.1", "198.18.0.1", "192.0.2.10"]) {
      expect(isBlockedAddress(ip)).toBe(true);
    }
  });
  it("blocks IPv6 special ranges and IPv4-mapped private addresses", () => {
    for (const ip of ["::1", "fe80::1", "fd00::1", "fc00::1", "ff02::1", "2001:db8::1", "64:ff9b::a00:1", "::ffff:127.0.0.1", "::ffff:a9fe:a9fe", "2002::1"]) {
      expect(isBlockedAddress(ip)).toBe(true);
    }
  });
  it("allows public unicast", () => {
    expect(isBlockedAddress("93.184.216.34")).toBe(false);
    expect(isBlockedAddress("2606:4700:4700::1111")).toBe(false);
  });
  it("never exposes raw connection errors", () => {
    expect(describeNetworkError(Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:8080"), { code: "ECONNREFUSED" }))).toBe("Connection refused");
    expect(describeNetworkError(new UnsafeUrlError("private"))).toBe("Blocked destination");
    expect(describeNetworkError(new Error("getaddrinfo internal.corp"))).toBe("Connection failed");
  });
});

describe("withTrustedClientIp (Better Auth's view of the client)", () => {
  it("sets the trusted header from the proxy hop and drops a client-supplied one", async () => {
    const { withTrustedClientIp, CLIENT_IP_HEADER } = await import("@/lib/client-ip");
    const req = new Request("https://x.test/api/auth/sign-in/email", {
      method: "POST",
      headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.9", [CLIENT_IP_HEADER]: "1.1.1.1", "content-type": "application/json" },
      body: JSON.stringify({ a: 1 }),
    });
    const out = withTrustedClientIp(req, 1);
    expect(out.headers.get(CLIENT_IP_HEADER)).toBe("203.0.113.9");
    expect(await out.json()).toEqual({ a: 1 });
    expect(out.method).toBe("POST");
  });
  it("sets nothing when no proxy is trusted (hops=0), even if the client sends the header", async () => {
    const { withTrustedClientIp, CLIENT_IP_HEADER } = await import("@/lib/client-ip");
    const req = new Request("https://x.test/api/auth/get-session", { headers: { "x-forwarded-for": "6.6.6.6", [CLIENT_IP_HEADER]: "1.1.1.1" } });
    expect(withTrustedClientIp(req, 0).headers.get(CLIENT_IP_HEADER)).toBeNull();
  });
});
