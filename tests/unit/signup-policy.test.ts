import { describe, it, expect } from "vitest";
import { decideSignup, resolveSignupMode, parseDomainList, emailDomain, type SignupFacts } from "@/lib/signup-policy";

const base: SignupFacts = { mode: "invite", email: "a@acme.com", allowedDomains: [], bootstrapEmail: "", userCount: 5, hasPendingInvitation: false };

describe("resolveSignupMode", () => {
  it("defaults to invite in production and open elsewhere", () => {
    expect(resolveSignupMode({ NODE_ENV: "production" })).toBe("invite");
    expect(resolveSignupMode({ NODE_ENV: "development" })).toBe("open");
    expect(resolveSignupMode({ NODE_ENV: "test" })).toBe("open");
  });
  it("an explicit SIGNUP_MODE wins", () => {
    expect(resolveSignupMode({ NODE_ENV: "production", SIGNUP_MODE: "open" })).toBe("open");
    expect(resolveSignupMode({ NODE_ENV: "development", SIGNUP_MODE: "domains" })).toBe("domains");
  });
});

describe("domain parsing", () => {
  it("normalizes, dedupes and strips @", () => {
    expect(parseDomainList(" Acme.com, @acme.com ,,beta.io ")).toEqual(["acme.com", "beta.io"]);
    expect(emailDomain("Ann@ACME.com")).toBe("acme.com");
  });
});

describe("decideSignup", () => {
  it("open lets anyone in", () => {
    expect(decideSignup({ ...base, mode: "open" })).toEqual({ allowed: true, reason: "open" });
  });
  it("invite refuses strangers with a clear message", () => {
    const d = decideSignup(base);
    expect(d.allowed).toBe(false);
    if (!d.allowed) expect(d.message).toMatch(/invitation/);
  });
  it("a pending invitation is accepted in every mode", () => {
    for (const mode of ["invite", "domains"] as const) {
      expect(decideSignup({ ...base, mode, allowedDomains: ["other.com"], hasPendingInvitation: true })).toEqual({ allowed: true, reason: "invitation" });
    }
  });
  it("domains matches the exact domain only", () => {
    const f = { ...base, mode: "domains" as const, allowedDomains: ["acme.com"] };
    expect(decideSignup({ ...f, email: "Ann@ACME.com" })).toEqual({ allowed: true, reason: "domain" });
    expect(decideSignup({ ...f, email: "ann@evil-acme.com" }).allowed).toBe(false);
    expect(decideSignup({ ...f, email: "ann@sub.acme.com" }).allowed).toBe(false);
    expect(decideSignup({ ...f, email: "ann@acme.com.evil.io" }).allowed).toBe(false);
    const d = decideSignup({ ...f, email: "x@gmail.com" });
    if (!d.allowed) expect(d.message).toContain("@acme.com");
  });
  it("the bootstrap address may create only the first account", () => {
    const f = { ...base, bootstrapEmail: "Admin@Acme.com" };
    expect(decideSignup({ ...f, email: "admin@acme.com", userCount: 0 })).toEqual({ allowed: true, reason: "bootstrap" });
    expect(decideSignup({ ...f, email: "admin@acme.com", userCount: 1 }).allowed).toBe(false);
    expect(decideSignup({ ...f, email: "someone@acme.com", userCount: 0 }).allowed).toBe(false);
  });
  it("no bootstrap address configured means no bootstrap", () => {
    expect(decideSignup({ ...base, email: "", userCount: 0 }).allowed).toBe(false);
  });
});
