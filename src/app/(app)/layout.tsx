import { AppHeader } from "@/components/app/app-header";
import { pageOrg } from "@/lib/page-auth";
import { prisma } from "@/lib/db";
import { SessionTimeout } from "@/components/app/session-timeout";
import { VerifyEmailBanner } from "@/components/app/verify-email-banner";
import { approvalQueueWhere } from "@/lib/envelopes/approval";
import { can } from "@/lib/roles";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await pageOrg();
  const memberships = await prisma.membership.findMany({ where: { userId: ctx.user.id }, include: { org: true }, orderBy: { createdAt: "asc" } });
  const orgs = memberships.map((m) => ({ id: m.org.id, name: m.org.name }));
  // A Super Admin looking into an organization they do not belong to still sees it in the switcher.
  if (!orgs.some((o) => o.id === ctx.org.id)) orgs.unshift({ id: ctx.org.id, name: `${ctx.org.name} (visiting)` });
  const approvalsWaiting = can(ctx.role, "envelope:approve") ? await prisma.envelope.count({ where: approvalQueueWhere(ctx) }) : 0;
  return (
    <div className="flex min-h-dvh flex-col">
      <AppHeader
        user={{ name: ctx.user.name, email: ctx.user.email }}
        org={{ id: ctx.org.id, name: ctx.org.name, role: ctx.role }}
        orgs={orgs}
        approvalsWaiting={approvalsWaiting}
        superAdmin={Boolean(ctx.superAdmin)}
      />
      {!ctx.user.emailVerified && <VerifyEmailBanner email={ctx.user.email} />}
      {ctx.org.part11Enabled && <SessionTimeout minutes={ctx.org.sessionTimeoutMinutes} />}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-28 pt-6 md:pb-12">{children}</main>
    </div>
  );
}
