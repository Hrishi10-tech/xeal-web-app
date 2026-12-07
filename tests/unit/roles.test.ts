import { describe, it, expect } from "vitest";
import { can, envelopeAccessRule, needsApproval, lastAdminRefusal, parseEmailList, type Role } from "@/lib/roles";

const ROLES: Role[] = ["SUPER_ADMIN", "ADMIN", "MANAGER", "MEMBER"];

describe("roles: who sees what", () => {
  it("own documents: everyone can read and manage them", () => {
    for (const r of ROLES) {
      expect(envelopeAccessRule(r, { isOwn: true, creatorIsStaff: false }, "read")).toBe(true);
      expect(envelopeAccessRule(r, { isOwn: true, creatorIsStaff: false }, "manage")).toBe(true);
    }
  });
  it("a Member's document: Super Admin, Admin and Manager, not another Member", () => {
    const m = { isOwn: false, creatorIsStaff: false };
    expect(envelopeAccessRule("SUPER_ADMIN", m, "manage")).toBe(true);
    expect(envelopeAccessRule("ADMIN", m, "manage")).toBe(true);
    expect(envelopeAccessRule("MANAGER", m, "read")).toBe(true);
    expect(envelopeAccessRule("MANAGER", m, "manage")).toBe(true);
    expect(envelopeAccessRule("MEMBER", m, "read")).toBe(false);
  });
  it("an Admin's or Manager's document: Super Admin and Admin only", () => {
    const s = { isOwn: false, creatorIsStaff: true };
    expect(envelopeAccessRule("SUPER_ADMIN", s, "read")).toBe(true);
    expect(envelopeAccessRule("ADMIN", s, "read")).toBe(true);
    expect(envelopeAccessRule("MANAGER", s, "read")).toBe(false);
    expect(envelopeAccessRule("MEMBER", s, "read")).toBe(false);
  });
});

describe("roles: who changes what", () => {
  it("approving: Manager and above", () => {
    expect(ROLES.filter((r) => can(r, "envelope:approve"))).toEqual(["SUPER_ADMIN", "ADMIN", "MANAGER"]);
  });
  it("people and settings: Admin and above; Part 11 off and deleting: Super Admin only", () => {
    expect(ROLES.filter((r) => can(r, "org:manage_members"))).toEqual(["SUPER_ADMIN", "ADMIN"]);
    expect(ROLES.filter((r) => can(r, "org:manage_settings"))).toEqual(["SUPER_ADMIN", "ADMIN"]);
    expect(ROLES.filter((r) => can(r, "org:compliance_off"))).toEqual(["SUPER_ADMIN"]);
    expect(ROLES.filter((r) => can(r, "platform:admin"))).toEqual(["SUPER_ADMIN"]);
  });
  it("public links and folders: Manager and above", () => {
    expect(ROLES.filter((r) => can(r, "template:public_link"))).toEqual(["SUPER_ADMIN", "ADMIN", "MANAGER"]);
    expect(ROLES.filter((r) => can(r, "folder:manage"))).toEqual(["SUPER_ADMIN", "ADMIN", "MANAGER"]);
  });
});

describe("roles: approval", () => {
  it("only Members wait, only when the organization requires it, never for signing it yourself", () => {
    expect(needsApproval({ role: "MEMBER", approvalRequired: true, onlyRecipientIsSender: false })).toBe(true);
    expect(needsApproval({ role: "MEMBER", approvalRequired: false, onlyRecipientIsSender: false })).toBe(false);
    expect(needsApproval({ role: "MEMBER", approvalRequired: true, onlyRecipientIsSender: true })).toBe(false);
    for (const r of ["SUPER_ADMIN", "ADMIN", "MANAGER"] as Role[]) expect(needsApproval({ role: r, approvalRequired: true, onlyRecipientIsSender: false })).toBe(false);
  });
});

describe("roles: an organization keeps an Admin", () => {
  it("refuses removing or demoting the last Admin, unless a Super Admin does it", () => {
    expect(lastAdminRefusal({ actor: "ADMIN", targetRole: "ADMIN", newRole: "MEMBER", otherAdmins: 0 })).toMatch(/at least one Admin/);
    expect(lastAdminRefusal({ actor: "ADMIN", targetRole: "ADMIN", newRole: null, otherAdmins: 0 })).toMatch(/at least one Admin/);
    expect(lastAdminRefusal({ actor: "ADMIN", targetRole: "ADMIN", newRole: "MEMBER", otherAdmins: 1 })).toBeNull();
    expect(lastAdminRefusal({ actor: "ADMIN", targetRole: "MEMBER", newRole: null, otherAdmins: 0 })).toBeNull();
    expect(lastAdminRefusal({ actor: "SUPER_ADMIN", targetRole: "ADMIN", newRole: null, otherAdmins: 0 })).toBeNull();
  });
});

describe("roles: SUPERADMIN_EMAILS", () => {
  it("is comma or space separated and case-insensitive", () => {
    expect([...parseEmailList(" A@x.com, b@Y.com ;c@z.com\nd@w.com,,")]).toEqual(["a@x.com", "b@y.com", "c@z.com", "d@w.com"]);
    expect(parseEmailList("").size).toBe(0);
  });
});
