"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog, PromptDialog } from "@/components/app/dialogs";
import { LocalTime } from "@/components/app/local-time";
import { Icon } from "@/components/app/icons";
import { Switch } from "@/components/ui/switch";
import { assignableRoles, ROLE_LABEL, type OrgRoleName, type Role } from "@/lib/roles";

async function call(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? "Request failed");
  return j;
}

/** Super Admins only: a new, empty organization. */
export function CreateOrganizationButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" className="min-h-11" onClick={() => setOpen(true)} data-testid="create-organization">
        <Icon name="plus" className="size-4" /> Create organization
      </Button>
      <PromptDialog
        open={open}
        onOpenChange={setOpen}
        title="Create an organization"
        description="It starts empty: invite its Admin next. Documents, templates, folders and people are separate per organization."
        label="Organization name"
        confirmLabel="Create"
        onSubmit={async (name) => {
          try {
            await call("/api/orgs", "POST", { name });
            toast.success(`Created ${name}. Invite its Admin next.`);
            router.push("/settings#organization");
            router.refresh();
          } catch (e) {
            toast.error((e as Error).message);
          }
        }}
      />
    </>
  );
}

interface Invitation {
  id: string;
  email: string;
  role: OrgRoleName;
  expiresAt: string;
  createdAt: string;
}

/** Email invitations: send, pending list, resend, revoke. */
export function Invitations({ myRole }: { myRole: Role }) {
  const [items, setItems] = useState<Invitation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<OrgRoleName>("MEMBER");
  const [version, setVersion] = useState(0);
  const [revoking, setRevoking] = useState<Invitation | null>(null);
  const grantable = [...assignableRoles(myRole)].reverse();
  useEffect(() => {
    let alive = true;
    fetch("/api/org/invitations")
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? "Could not load invitations");
        return j;
      })
      .then((j) => alive && setItems(j.items))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [version]);

  return (
    <div className="space-y-3">
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const j = await call("/api/org/invitations", "POST", { email, role });
            toast.success(j.message ?? "Invitation sent");
            setEmail("");
            setVersion((v) => v + 1);
          } catch (err) {
            toast.error((err as Error).message);
          }
        }}
      >
        <Input type="email" placeholder="colleague@company.com" value={email} onChange={(e) => setEmail(e.target.value)} required aria-label="Email to invite" data-testid="invite-email" />
        <select className="min-h-11 rounded-lg border border-input bg-input/30 px-3 text-sm" value={role} onChange={(e) => setRole(e.target.value as OrgRoleName)} aria-label="Role for the invitation">
          {grantable.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </select>
        <Button type="submit" className="min-h-11" data-testid="send-invite">
          <Icon name="mail" className="size-4" /> Invite
        </Button>
      </form>
      {error ? (
        <p className="text-sm text-destructive" role="alert">{error}</p>
      ) : !items ? (
        <p className="text-sm text-muted-foreground" aria-busy="true">Loading invitations…</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No pending invitations.</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border" data-testid="pending-invitations">
          {items.map((i) => (
            <li key={i.id} className="flex flex-col gap-2 p-3 text-sm sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{i.email}</div>
                <div className="text-xs text-muted-foreground">
                  {ROLE_LABEL[i.role]} · expires <LocalTime iso={i.expiresAt} mode="date" />
                </div>
              </div>
              <div className="flex gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-h-11"
                  onClick={async () => {
                    try {
                      await call(`/api/org/invitations/${i.id}/resend`, "POST");
                      toast.success(`Invitation resent to ${i.email}`);
                      setVersion((v) => v + 1);
                    } catch (e) {
                      toast.error((e as Error).message);
                    }
                  }}
                >
                  Resend
                </Button>
                <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setRevoking(i)}>
                  Revoke
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={Boolean(revoking)}
        onOpenChange={(o) => !o && setRevoking(null)}
        title="Revoke this invitation?"
        description={`The link sent to ${revoking?.email ?? ""} stops working.`}
        confirmLabel="Revoke"
        destructive
        onConfirm={async () => {
          try {
            await call(`/api/org/invitations/${revoking!.id}`, "DELETE");
            toast.success("Invitation revoked");
            setVersion((v) => v + 1);
          } catch (e) {
            toast.error((e as Error).message);
          }
        }}
      />
    </div>
  );
}

/** Members' documents wait for a Manager or Admin before signers get them. */
export function ApprovalSetting({ enabled, canEdit }: { enabled: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(enabled);
  return (
    <label className="flex items-start justify-between gap-4 rounded-xl border border-border p-3 text-sm">
      <span>
        <span className="font-medium">Members&apos; documents need approval</span>
        <span className="mt-1 block text-xs text-muted-foreground">
          When on, a Member&apos;s document waits for a Manager or Admin to approve it before it is sent. Managers, Admins and Super Admins always send directly.
        </span>
      </span>
      <Switch
        checked={on}
        disabled={!canEdit}
        aria-label="Members' documents need approval"
        data-testid="approval-required"
        onCheckedChange={async (v) => {
          setOn(v);
          try {
            await call("/api/org", "PATCH", { approvalRequired: v });
            toast.success(v ? "Approval turned on" : "Approval turned off");
            router.refresh();
          } catch (e) {
            setOn(!v);
            toast.error((e as Error).message);
          }
        }}
      />
    </label>
  );
}

export function FoldersAdmin({ folders, canEdit }: { folders: { id: string; name: string; count: number }[]; canEdit: boolean }) {
  const router = useRouter();
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; name: string; count: number } | null>(null);
  const [creating, setCreating] = useState(false);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {folders.length === 0
            ? canEdit
              ? "No folders yet. Create one, then move documents into it from the ⋯ menu on each row in Documents."
              : "No folders yet. A Manager or Admin can create them."
            : "Move documents into a folder from the ⋯ menu on each row in Documents."}
        </p>
        {canEdit && (
          <Button size="sm" variant="outline" onClick={() => setCreating(true)} data-testid="new-folder">
            <Icon name="plus" className="size-4" /> New folder
          </Button>
        )}
      </div>
      {folders.length > 0 && (
      <ul className="divide-y divide-border rounded-xl border border-border" data-testid="folders-admin">
        {folders.map((f) => (
          <li key={f.id} className="flex items-center gap-3 p-3 text-sm">
            <Icon name="folder" className="size-4 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">
              {f.name} <span className="text-xs text-muted-foreground">· {f.count} envelope{f.count === 1 ? "" : "s"}</span>
            </span>
            {canEdit && (
              <>
                <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setRenaming(f)}>
                  Rename
                </Button>
                <Button variant="ghost" size="icon" aria-label={`Delete folder ${f.name}`} onClick={() => setDeleting(f)}>
                  <Icon name="trash" className="size-4" />
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
      )}
      <PromptDialog
        open={creating}
        onOpenChange={setCreating}
        title="New folder"
        label="Folder name"
        confirmLabel="Create folder"
        maxLength={60}
        onSubmit={async (name) => {
          try {
            await call("/api/folders", "POST", { name });
            toast.success(`Folder "${name.trim()}" created`);
            router.refresh();
          } catch (e) {
            toast.error((e as Error).message);
          }
        }}
      />
      <PromptDialog
        open={Boolean(renaming)}
        onOpenChange={(o) => !o && setRenaming(null)}
        title="Rename folder"
        label="Folder name"
        initialValue={renaming?.name ?? ""}
        maxLength={60}
        onSubmit={async (name) => {
          try {
            await call(`/api/folders/${renaming!.id}`, "PATCH", { name });
            toast.success("Folder renamed");
            router.refresh();
          } catch (e) {
            toast.error((e as Error).message);
          }
        }}
      />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete "${deleting?.name ?? ""}"?`}
        description={deleting?.count ? `Its ${deleting.count} envelope${deleting.count === 1 ? "" : "s"} are kept and become unfiled.` : "The folder is empty."}
        confirmLabel="Delete folder"
        destructive
        onConfirm={async () => {
          try {
            await call(`/api/folders/${deleting!.id}`, "DELETE");
            toast.success("Folder deleted");
            router.refresh();
          } catch (e) {
            toast.error((e as Error).message);
          }
        }}
      />
    </div>
  );
}

interface EmailStatus {
  smtp: { ok: boolean; error: string | null; checkedAt: string; host: string; port: number; secure: boolean; from: string };
  last24h: { sent: number; failed: number };
  queued: number;
  recentFailures: { id: string; envelopeId: string | null; toEmail: string; type: string; lastError: string | null; failedAt: string }[];
}

/** Admin email panel: SMTP status, delivery stats and a test email that shows its real outcome. */
export function EmailPanel() {
  const [status, setStatus] = useState<EmailStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [test, setTest] = useState<{ to: string; state: string } | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let alive = true;
    fetch("/api/org/email")
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? "Could not load email status");
        return j;
      })
      .then((j) => alive && setStatus(j))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [version]);

  async function sendTest() {
    try {
      const j = await call("/api/org/email", "POST");
      setTest({ to: j.to, state: "Queued" });
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        const d = await call(`/api/org/email/deliveries/${j.deliveryId}`, "GET");
        if (d.status === "SENT") return setTest({ to: j.to, state: "Delivered to the mail server" });
        if (d.status === "FAILED") return setTest({ to: j.to, state: `Failed: ${d.lastError ?? "unknown error"}` });
        if (d.attempts > 0 && d.lastError) setTest({ to: j.to, state: `Retrying: ${d.lastError}` });
      }
      setTest({ to: j.to, state: "Still queued. Check that the worker is running." });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setVersion((v) => v + 1);
    }
  }

  if (error) return <p className="text-sm text-destructive" role="alert">{error}</p>;
  if (!status) return <p className="text-sm text-muted-foreground" aria-busy="true">Checking the mail server…</p>;
  return (
    <div className="space-y-4" data-testid="email-panel">
      <div className="flex items-start gap-3 rounded-xl border border-border bg-raised p-3 text-sm">
        <Icon name={status.smtp.ok ? "check" : "alert"} className={`mt-0.5 size-5 ${status.smtp.ok ? "text-primary" : "text-destructive"}`} />
        <div className="min-w-0">
          <div className="font-medium" data-testid="smtp-status">{status.smtp.ok ? "Mail server reachable" : "Mail server unreachable"}</div>
          <div className="break-all text-xs text-muted-foreground">
            {status.smtp.host}:{status.smtp.port} {status.smtp.secure ? "(TLS)" : "(STARTTLS when offered)"} · from {status.smtp.from}
          </div>
          {status.smtp.error && <div className="mt-1 text-xs text-destructive">{status.smtp.error}</div>}
        </div>
      </div>
      <dl className="grid grid-cols-3 gap-2 text-center text-sm">
        <div className="rounded-xl border border-border p-3">
          <dt className="text-xs text-muted-foreground">Sent (24h)</dt>
          <dd className="text-lg font-semibold">{status.last24h.sent}</dd>
        </div>
        <div className="rounded-xl border border-border p-3">
          <dt className="text-xs text-muted-foreground">Failed (24h)</dt>
          <dd className={`text-lg font-semibold ${status.last24h.failed ? "text-destructive" : ""}`}>{status.last24h.failed}</dd>
        </div>
        <div className="rounded-xl border border-border p-3">
          <dt className="text-xs text-muted-foreground">Queued</dt>
          <dd className="text-lg font-semibold">{status.queued}</dd>
        </div>
      </dl>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Button className="min-h-11" onClick={sendTest} data-testid="send-test-email">
          <Icon name="send" className="size-4" /> Send test email
        </Button>
        {test && (
          <p className="text-sm text-muted-foreground" data-testid="test-email-result">
            To {test.to}: {test.state}
          </p>
        )}
      </div>
      {status.recentFailures.length > 0 && (
        <div>
          <h4 className="text-sm font-medium">Recent failures</h4>
          <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
            {status.recentFailures.map((f) => (
              <li key={f.id}>
                {f.type} to {f.toEmail}: {f.lastError}{" "}
                {f.envelopeId && (
                  <a className="text-primary underline" href={`/envelopes/${f.envelopeId}`}>
                    open
                  </a>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
