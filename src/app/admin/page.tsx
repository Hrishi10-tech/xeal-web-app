import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Wordmark } from "@/components/brand/wordmark";
import { getSession, isSuperAdmin, isSuperAdminUser } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { ROLE_LABEL } from "@/lib/roles";
import { AdminConsole, type AdminLogEntry, type AdminOrg, type AdminPerson } from "@/components/app/admin-console";
import { CreateOrganizationButton } from "@/components/app/settings/workspace-admin";
import { SignOutButton } from "@/components/app/sign-out-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "All organizations" };

/** Super Admin console: every organization and every account on this server, and what Super Admins did. */
export default async function AdminPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!(await isSuperAdminUser(session.user))) notFound();
  const sp = await searchParams;
  const tab = typeof sp.tab === "string" ? sp.tab : undefined;

  const [orgRows, userRows, logRows, waiting] = await Promise.all([
    prisma.org.findMany({
      orderBy: { createdAt: "desc" },
      take: 500,
      include: {
        memberships: { select: { role: true } },
        _count: { select: { envelopes: { where: { discardedAt: null, source: { not: "template_edit" } } }, folders: true } },
      },
    }),
    prisma.user.findMany({
      orderBy: { createdAt: "desc" },
      take: 500,
      select: { id: true, name: true, email: true, emailVerified: true, createdAt: true, memberships: { select: { role: true, org: { select: { name: true } } } } },
    }),
    prisma.platformAuditLog.findMany({ orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.envelope.groupBy({ by: ["orgId"], where: { status: "AWAITING_APPROVAL", discardedAt: null }, _count: { _all: true } }),
  ]);
  const waitingBy = new Map(waiting.map((w) => [w.orgId, w._count._all]));
  const orgName = new Map(orgRows.map((o) => [o.id, o.name]));
  const userEmail = new Map(userRows.map((u) => [u.id, u.email]));
  const count = (o: (typeof orgRows)[number], r: string) => o.memberships.filter((m) => m.role === r).length;

  const orgs: AdminOrg[] = orgRows.map((o) => ({
    id: o.id,
    name: o.name,
    createdAt: o.createdAt.toISOString(),
    admins: count(o, "ADMIN"),
    managers: count(o, "MANAGER"),
    members: count(o, "MEMBER"),
    documents: o._count.envelopes,
    folders: o._count.folders,
    awaiting: waitingBy.get(o.id) ?? 0,
    approvalRequired: o.approvalRequired,
  }));
  const people: AdminPerson[] = userRows.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    confirmed: Boolean(u.emailVerified),
    superAdmin: isSuperAdmin(u, u.memberships.map((m) => m.role)),
    createdAt: u.createdAt.toISOString(),
    orgs: u.memberships.map((m) => ({ name: m.org.name, role: m.role })),
  }));
  const log: AdminLogEntry[] = logRows.map((l) => {
    const d = (l.detail ?? {}) as Record<string, unknown>;
    const who = l.targetId ? (userEmail.get(l.targetId) ?? null) : null;
    const role = (r: unknown) => (typeof r === "string" && r in ROLE_LABEL ? ROLE_LABEL[r as keyof typeof ROLE_LABEL] : String(r ?? ""));
    let summary: string | null = null;
    if (l.action === "envelope.viewed" && typeof d.title === "string") summary = d.title;
    else if (l.action === "member.role_changed") summary = `${who ?? "Someone"}: ${role(d.from)} → ${role(d.to)}`;
    else if (l.action === "member.removed") summary = `${who ?? "Someone"} (${role(d.role)})`;
    const name = l.orgId ? (orgName.get(l.orgId) ?? (typeof d.name === "string" ? d.name : "Deleted organization")) : null;
    return { id: l.id, createdAt: l.createdAt.toISOString(), actorEmail: l.actorEmail, action: l.action, orgName: name, summary };
  });

  const stats = [
    { label: "Organizations", value: orgs.length },
    { label: "People", value: people.length },
    { label: "Documents", value: orgs.reduce((n, o) => n + o.documents, 0) },
    { label: "Awaiting approval", value: orgs.reduce((n, o) => n + o.awaiting, 0), warn: true },
  ];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6">
      <header className="flex flex-wrap items-center gap-3 border-b border-border pb-4">
        <Link href="/dashboard" aria-label="Xeal">
          <Wordmark height={26} />
        </Link>
        <span className="rounded-full border border-primary/50 px-2.5 py-0.5 text-xs text-primary">Super Admin</span>
        <div className="ml-auto flex items-center gap-2">
          <CreateOrganizationButton />
          <SignOutButton />
        </div>
      </header>

      <div>
        <h1 className="text-2xl font-semibold">Console</h1>
        <p className="text-sm text-muted-foreground">Every organization and account on this server.</p>
      </div>

      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="admin-stats">
        {stats.map((s) => (
          <div key={s.label} className="rounded-card border border-border px-4 py-3">
            <dt className="text-xs text-muted-foreground">{s.label}</dt>
            <dd className={`mt-1 text-2xl font-semibold tabular-nums ${s.warn && s.value > 0 ? "text-warning" : ""}`}>{s.value}</dd>
          </div>
        ))}
      </dl>

      <AdminConsole initialTab={tab} orgs={orgs} people={people} log={log} />
    </div>
  );
}
