import { pageOrg } from "@/lib/page-auth";
import { prisma } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { can } from "@/lib/rbac";
import { AccountSecurity } from "@/components/app/settings/account-security";
import { ProfileForm, ChangePasswordForm, SessionsList } from "@/components/app/settings/account-forms";
import { Members } from "@/components/app/settings/members";
import { WorkspaceName, ComplianceForm } from "@/components/app/settings/workspace-form";
import { CreateOrganizationButton, Invitations, FoldersAdmin, EmailPanel, ApprovalSetting } from "@/components/app/settings/workspace-admin";
import { ROLE_LABEL } from "@/lib/roles";
import { BrandingForm } from "@/components/app/settings/branding-form";
import { Developers } from "@/components/app/settings/developers";
import { EmbedOrigins } from "@/components/app/settings/embed-origins";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

function Section({ title, description, children, id }: { title: string; description?: string; children: React.ReactNode; id: string }) {
  return (
    <section id={id} className="scroll-mt-24 rounded-card border border-border bg-surface p-5 sm:p-6" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="font-semibold">
        {title}
      </h2>
      {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Sub({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </div>
  );
}

export default async function SettingsPage() {
  const ctx = await pageOrg();
  const [user, accounts, members, org, apiKeys, webhooks, folders] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: ctx.user.id } }),
    prisma.account.findMany({ where: { userId: ctx.user.id }, select: { providerId: true } }),
    prisma.membership.findMany({
      where: { orgId: ctx.org.id },
      include: { user: { select: { id: true, name: true, email: true, twoFactorEnabled: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.org.findUniqueOrThrow({ where: { id: ctx.org.id } }),
    can(ctx.role, "org:manage_api") ? prisma.apiKey.findMany({ where: { orgId: ctx.org.id, revokedAt: null }, orderBy: { createdAt: "desc" } }) : Promise.resolve([]),
    can(ctx.role, "org:manage_api") ? prisma.webhook.findMany({ where: { orgId: ctx.org.id }, orderBy: { createdAt: "desc" } }) : Promise.resolve([]),
    prisma.folder.findMany({ where: { orgId: ctx.org.id }, orderBy: { name: "asc" }, include: { _count: { select: { envelopes: { where: { discardedAt: null } } } } } }),
  ]);
  const canSettings = can(ctx.role, "org:manage_settings");
  const canMembers = can(ctx.role, "org:manage_members");
  const hasPassword = accounts.some((a) => a.providerId === "credential");
  const nav: [string, string][] = [
    ["account", "Account"],
    ["organization", "Organization"],
    ...(canSettings ? ([["email", "Email"]] as [string, string][]) : []),
    ["branding", "Branding"],
    ["compliance", "Compliance"],
    ["developers", "Developers"],
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Settings</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {ctx.org.name} · you are {ctx.role === "ADMIN" ? "an" : "a"} {ROLE_LABEL[ctx.role]}
          </p>
        </div>
        {ctx.superAdmin && <CreateOrganizationButton />}
      </div>
      <nav className="-mx-4 flex gap-2 overflow-x-auto px-4 text-sm" aria-label="Settings sections">
        {nav.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-border px-4 text-muted-foreground hover:text-foreground">
            {label}
          </a>
        ))}
      </nav>

      <Section id="account" title="Account" description={user.email}>
        <div className="space-y-8">
          <ProfileForm name={user.name} />
          {hasPassword && (
            <Sub title="Password">
              <ChangePasswordForm />
            </Sub>
          )}
          <Sub title="Two-factor authentication">
            <AccountSecurity twoFactorEnabled={Boolean(user.twoFactorEnabled)} hasPassword={hasPassword} />
          </Sub>
          <Sub title="Active sessions">
            <SessionsList currentSessionId={ctx.sessionId} />
          </Sub>
        </div>
      </Section>

      <Section id="organization" title="Organization" description="Name, approval, people, invitations and folders. Roles are enforced on every request.">
        <div className="space-y-8">
          <WorkspaceName name={org.name} canEdit={canSettings} />
          <Sub title="Approval">
            <ApprovalSetting enabled={org.approvalRequired} canEdit={canSettings} />
          </Sub>
          <Sub title="People">
            <Members members={members.map((m) => ({ id: m.id, role: m.role, user: m.user }))} myRole={ctx.role} myUserId={ctx.user.id} />
          </Sub>
          {canMembers && (
            <Sub title="Invitations">
              <Invitations myRole={ctx.role} />
            </Sub>
          )}
          <Sub title="Folders">
            <FoldersAdmin folders={folders.map((f) => ({ id: f.id, name: f.name, count: f._count.envelopes }))} canEdit={can(ctx.role, "folder:manage")} />
          </Sub>
        </div>
      </Section>

      {canSettings && (
        <Section id="email" title="Email" description="Delivery health for this organization. Every email is logged and retried; failures appear on the envelope with a Retry button.">
          <EmailPanel />
        </Section>
      )}

      <Section id="branding" title="Branding" description="Your logo and sender name on signer pages and emails. Xeal is the default.">
        <BrandingForm senderName={org.brandSenderName ?? ""} hasLogo={Boolean(org.brandLogoKey)} canEdit={canSettings} />
      </Section>

      <Section id="compliance" title="Compliance">
        <ComplianceForm enabled={org.part11Enabled} timeout={org.sessionTimeoutMinutes} canEdit={canSettings} />
      </Section>

      <Section id="developers" title="Developers" description="REST API keys, webhooks and embedded signing.">
        {can(ctx.role, "org:manage_api") ? (
          <div className="space-y-8">
            <Developers
              apiKeys={apiKeys.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, createdAt: k.createdAt.toISOString(), lastUsedAt: k.lastUsedAt?.toISOString() ?? null }))}
              webhooks={webhooks.map((w) => ({ id: w.id, url: w.url, events: w.events, active: w.active }))}
              apiBase={appUrl()}
            />
            <EmbedOrigins origins={org.embedAllowedOrigins} />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Ask an admin for API access.</p>
        )}
      </Section>
    </div>
  );
}
