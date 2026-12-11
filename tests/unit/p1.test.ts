import { describe, it, expect } from "vitest";
import { createHmac } from "node:crypto";
import { signWebhook } from "@/lib/webhooks";
import { generateApiKey, hashApiKey, parseBearer } from "@/lib/api-auth";
import { parseBulkRows, bulkCsvHeader, type TemplateRole } from "@/lib/templates";
import { can, assignableRoles, canAccessEnvelope, isSuperAdmin } from "@/lib/rbac";
import { MockSmsProvider, E164 } from "@/lib/providers/sms";
import { assertPublicHttpUrl } from "@/lib/ssrf";
import { sniff } from "@/lib/upload";

describe("RBAC", () => {
  it("members cannot manage the organization or read others' envelopes", () => {
    expect(can("MEMBER", "org:manage_members")).toBe(false);
    expect(can("MEMBER", "envelope:read_all")).toBe(false);
    expect(can("ADMIN", "envelope:read_all")).toBe(true);
    expect(can("ADMIN", "org:delete")).toBe(false);
    expect(can("SUPER_ADMIN", "org:delete")).toBe(true);
  });
  it("Admins and Super Admins give roles; nobody gives Super Admin", () => {
    expect(assignableRoles("SUPER_ADMIN")).toEqual(["ADMIN", "MANAGER", "MEMBER"]);
    expect(assignableRoles("ADMIN")).toEqual(["ADMIN", "MANAGER", "MEMBER"]);
    expect(assignableRoles("MANAGER")).toEqual([]);
    expect(assignableRoles("MEMBER")).toEqual([]);
  });
  it("a SUPER_ADMIN membership makes a Super Admin, only with a confirmed address", () => {
    const user = { email: "boss@example.com", emailVerified: true };
    expect(isSuperAdmin(user, ["ADMIN", "SUPER_ADMIN"])).toBe(true);
    expect(isSuperAdmin(user, ["ADMIN"])).toBe(false);
    expect(isSuperAdmin({ ...user, emailVerified: false }, ["SUPER_ADMIN"])).toBe(false);
  });
  it("envelope access respects org and ownership", async () => {
    const org = { id: "o1", name: "", slug: "", part11Enabled: false, sessionTimeoutMinutes: 30, brandSenderName: null, brandLogoKey: null };
    const member = { role: "MEMBER" as const, user: { id: "u1", email: "", name: "", twoFactorEnabled: false, emailVerified: true }, org };
    const admin = { ...member, role: "ADMIN" as const, user: { ...member.user, id: "u2" } };
    expect(await canAccessEnvelope(member, { orgId: "o1", createdById: "u1" }, "manage")).toBe(true);
    expect(await canAccessEnvelope(member, { orgId: "o1", createdById: "u9" }, "read")).toBe(false);
    expect(await canAccessEnvelope(admin, { orgId: "o1", createdById: "u9" }, "manage")).toBe(true);
    expect(await canAccessEnvelope(admin, { orgId: "other", createdById: "u2" }, "read")).toBe(false);
  });
});

describe("webhook signatures", () => {
  it("are HMAC-SHA256 over t.body and verifiable by receivers", () => {
    const header = signWebhook("whsec_test", '{"a":1}', 1700000000);
    const [t, v1] = header.split(",").map((p) => p.split("=")[1]);
    expect(t).toBe("1700000000");
    expect(v1).toBe(createHmac("sha256", "whsec_test").update('1700000000.{"a":1}').digest("hex"));
  });
});

describe("API keys", () => {
  it("are parseable from a bearer header and stored only as a hash", () => {
    const k = generateApiKey();
    expect(k.key).toMatch(/^xeal_[A-Za-z0-9]{8}_/);
    expect(k.hash).toBe(hashApiKey(k.key));
    expect(k.hash).not.toContain(k.key);
    expect(parseBearer(new Request("http://x", { headers: { authorization: `Bearer ${k.key}` } }))).toBe(k.key);
    expect(parseBearer(new Request("http://x", { headers: { authorization: "Bearer nope" } }))).toBeNull();
  });
});

describe("bulk CSV", () => {
  const roles: TemplateRole[] = [
    { roleName: "Tenant", role: "SIGNER", routingOrder: 1 },
    { roleName: "Landlord", role: "SIGNER", routingOrder: 2 },
    { roleName: "Archive", role: "CC", routingOrder: 3, fixedName: "Archive", fixedEmail: "archive@x.com" },
  ];
  it("asks only for roles without a fixed person", () => {
    expect(bulkCsvHeader(roles)).toEqual(["Tenant name", "Tenant email", "Landlord name", "Landlord email", "title"]);
  });
  it("maps columns case-insensitively and flags bad rows with their line number", () => {
    const rows = parseBulkRows(
      [
        { "tenant NAME": "Tia", "Tenant email": "tia@x.com", "Landlord name": "Lou", "Landlord email": "lou@x.com", title: "Lease 1" },
        { "Tenant name": "Tom", "Tenant email": "not-an-email", "Landlord name": "Lou", "Landlord email": "lou@x.com" },
      ],
      roles,
    );
    expect(rows[0].error).toBeNull();
    expect(rows[0].title).toBe("Lease 1");
    expect(rows[0].assignments.find((a) => a.roleName === "Archive")?.email).toBe("archive@x.com");
    expect(rows[1].line).toBe(3);
    expect(rows[1].error).toMatch(/Tenant/);
  });
});

describe("providers and validation", () => {
  it("mock SMS provider records messages", async () => {
    const p = new MockSmsProvider();
    await p.send({ to: "+14155550123", body: "code 123456" });
    expect(MockSmsProvider.outbox[0].body).toBe("code 123456");
    expect(E164.test("+14155550123")).toBe(true);
    expect(E164.test("4155550123")).toBe(false);
  });
  it("SSRF guard rejects private and non-https targets", async () => {
    await expect(assertPublicHttpUrl("http://example.com/hook")).rejects.toThrow(/https/);
    await expect(assertPublicHttpUrl("https://127.0.0.1/hook")).rejects.toThrow(/private/);
    await expect(assertPublicHttpUrl("https://169.254.169.254/latest")).rejects.toThrow(/private/);
    await expect(assertPublicHttpUrl("https://10.1.2.3/")).rejects.toThrow(/private/);
    await expect(assertPublicHttpUrl("ftp://example.com")).rejects.toThrow();
  });
  it("sniffs uploads by magic bytes, not by name", () => {
    expect(sniff(Buffer.from("%PDF-1.7 ..."), "x.png")).toBe("pdf");
    expect(sniff(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), "x.pdf")).toBe("png");
    expect(sniff(Buffer.from("MZ executable"), "x.pdf")).toBeNull();
  });
});
