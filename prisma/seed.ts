/**
 * Seeds a demo organization: two Admins, a Manager and a Member, and a sample NDA as a draft with fields placed.
 * Idempotent: re-running skips users that already exist.
 *
 *   npm run db:seed
 *   demo login: demo@xeal.local / xeal-demo-password
 */
import "dotenv/config";
import { readFileSync } from "node:fs";
import path from "node:path";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { createEnvelopeFromPdf, saveDraft } from "@/lib/envelopes/service";
import type { OrgContext } from "@/lib/rbac";

const PASSWORD = "xeal-demo-password";
const USERS = [
  { name: "Dana Demo", email: "demo@xeal.local", role: "ADMIN" as const },
  { name: "Alex Admin", email: "admin@xeal.local", role: "ADMIN" as const },
  { name: "Mona Manager", email: "manager@xeal.local", role: "MANAGER" as const },
  { name: "Max Member", email: "member@xeal.local", role: "MEMBER" as const },
];

async function ensureUser(name: string, email: string) {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return existing;
  await auth.api.signUpEmail({ body: { name, email, password: PASSWORD } });
  // Demo accounts are pre-verified so the demo works without an inbox.
  return prisma.user.update({ where: { email }, data: { emailVerified: true } });
}

async function main() {
  const users = [];
  for (const u of USERS) users.push(await ensureUser(u.name, u.email));
  const owner = users[0];
  // Demo Co: the demo account's first organization (a fresh server gives the first account one), else a new one.
  const first = await prisma.membership.findFirst({ where: { userId: owner.id }, orderBy: { createdAt: "asc" } });
  const org = first
    ? await prisma.org.update({ where: { id: first.orgId }, data: { name: "Demo Co" } })
    : await prisma.org.create({ data: { name: "Demo Co", slug: `demo-co-${owner.id.slice(-6).toLowerCase()}`, approvalRequired: true } });
  for (const [i, u] of users.entries()) {
    await prisma.membership.upsert({
      where: { orgId_userId: { orgId: org.id, userId: u.id } },
      update: {},
      create: { orgId: org.id, userId: u.id, role: USERS[i].role },
    });
  }

  const already = await prisma.envelope.count({ where: { orgId: org.id } });
  if (already === 0) {
    const ctx: OrgContext = {
      user: { id: owner.id, email: owner.email, name: owner.name, twoFactorEnabled: false, emailVerified: true },
      sessionId: "seed",
      org: { id: org.id, name: org.name, slug: org.slug, part11Enabled: false, sessionTimeoutMinutes: 30, brandSenderName: null, brandLogoKey: null },
      role: "ADMIN",
    };
    const pdf = readFileSync(path.join(process.cwd(), "assets/sample/sample-agreement.pdf"));
    const envelope = await createEnvelopeFromPdf(ctx, { buf: pdf, filename: "sample-agreement.pdf", title: "Mutual NDA with Acme" }, { ip: "127.0.0.1", userAgent: "seed" });
    await saveDraft(
      envelope,
      {
        title: "Mutual NDA with Acme",
        message: "Hi! Please review and sign our mutual NDA.",
        routing: "SEQUENTIAL",
        reminderEveryDays: 2,
        recipients: [
          { key: "a", name: "Ada Acme", email: "ada@acme.example", role: "SIGNER", routingOrder: 1 },
          { key: "b", name: "Dana Demo", email: owner.email, role: "SIGNER", routingOrder: 2 },
          { key: "c", name: "Legal Team", email: "legal@demo.example", role: "CC", routingOrder: 3 },
        ],
        fields: [
          { recipientKey: "a", type: "SIGNATURE", page: 1, x: 0.1, y: 0.42, w: 0.3, h: 0.06, required: true },
          { recipientKey: "a", type: "DATE_SIGNED", page: 1, x: 0.56, y: 0.45, w: 0.2, h: 0.03, required: true },
          { recipientKey: "a", type: "NAME", page: 1, x: 0.1, y: 0.5, w: 0.3, h: 0.03, required: true },
          { recipientKey: "b", type: "SIGNATURE", page: 1, x: 0.1, y: 0.61, w: 0.3, h: 0.06, required: true },
          { recipientKey: "b", type: "DATE_SIGNED", page: 1, x: 0.56, y: 0.64, w: 0.2, h: 0.03, required: true },
        ],
      },
      2,
    );
    console.log(`seeded draft envelope ${envelope.id}`);
  }
  console.log(`demo org "${org.name}" ready. Sign in as demo@xeal.local / ${PASSWORD}`);
  console.log(`other users: admin@xeal.local, member@xeal.local (same password)`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
