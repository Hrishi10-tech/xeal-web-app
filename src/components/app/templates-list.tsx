"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Icon } from "@/components/app/icons";
import { ConfirmDialog, PromptDialog } from "@/components/app/dialogs";
import Link from "next/link";

interface Role {
  roleName: string;
  role: "SIGNER" | "APPROVER" | "CC";
  routingOrder: number;
  fixedName?: string | null;
  fixedEmail?: string | null;
}
export interface TemplateRow {
  id: string;
  name: string;
  title: string;
  roles: Role[];
  pageCount: number;
  createdBy: string;
  publicLink: string | null;
  csvHeader: string[];
}

export function TemplatesList({ items, canPublicLink = true }: { items: TemplateRow[]; canPublicLink?: boolean }) {
  const router = useRouter();
  const [use, setUse] = useState<TemplateRow | null>(null);
  const [bulk, setBulk] = useState<TemplateRow | null>(null);
  const [renaming, setRenaming] = useState<TemplateRow | null>(null);
  const [deleting, setDeleting] = useState<TemplateRow | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  if (items.length === 0) {
    return (
      <div className="rounded-card border border-border bg-surface px-6 py-14 text-center">
        <Icon name="template" className="mx-auto size-8 text-muted-foreground" />
        <p className="mt-3 font-medium">No templates yet</p>
        <p className="mt-1 text-sm text-muted-foreground">Prepare a document, then choose “Save as template” in the editor. Recipients become roles.</p>
      </div>
    );
  }
  return (
    <>
      <ul className="grid gap-3 sm:grid-cols-2" data-testid="template-list">
        {items.map((t) => (
          <li key={t.id} className="flex flex-col gap-3 rounded-card border border-border bg-surface p-5">
            <div>
              <div className="font-medium">{t.name}</div>
              <div className="text-sm text-muted-foreground">
                {t.pageCount} page{t.pageCount === 1 ? "" : "s"} · roles: {t.roles.map((r) => r.roleName).join(", ")}
              </div>
            </div>
            {canPublicLink && <PublicLinkToggle t={t} onChange={() => router.refresh()} />}
            <div className="mt-auto flex flex-wrap gap-2">
              <Button size="sm" className="min-h-11" onClick={() => setUse(t)} data-testid={`use-template-${t.id}`}>
                Use
              </Button>
              <Button size="sm" variant="outline" className="min-h-11" onClick={() => setBulk(t)}>
                Bulk send
              </Button>
              <Button size="sm" variant="ghost" className="min-h-11" asChild>
                <Link href={`/templates/${t.id}`}>
                  <Icon name="eye" className="size-4" /> Preview
                </Link>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="min-h-11"
                disabled={opening === t.id}
                data-testid={`edit-template-${t.id}`}
                onClick={async () => {
                  setOpening(t.id);
                  const res = await fetch(`/api/templates/${t.id}/edit`, { method: "POST" });
                  const j = await res.json().catch(() => ({}));
                  setOpening(null);
                  if (!res.ok) return toast.error(j.error ?? "Could not open the editor");
                  router.push(`/envelopes/${j.envelopeId}/edit`);
                }}
              >
                <Icon name="pen" className="size-4" /> Edit fields
              </Button>
              <Button size="sm" variant="ghost" className="min-h-11" onClick={() => setRenaming(t)} data-testid={`rename-template-${t.id}`}>
                Rename
              </Button>
              <Button size="icon" variant="ghost" className="ml-auto" aria-label={`Delete template ${t.name}`} onClick={() => setDeleting(t)} data-testid={`delete-template-${t.id}`}>
                <Icon name="trash" className="size-4" />
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {use && <UseDialog t={use} onClose={() => setUse(null)} />}
      <PromptDialog
        open={Boolean(renaming)}
        onOpenChange={(o) => !o && setRenaming(null)}
        title="Rename template"
        label="Template name"
        initialValue={renaming?.name ?? ""}
        onSubmit={async (name) => {
          const res = await fetch(`/api/templates/${renaming!.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
          if (!res.ok) {
            toast.error((await res.json().catch(() => ({}))).error ?? "Could not rename");
            return;
          }
          toast.success("Template renamed");
          router.refresh();
        }}
      />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete "${deleting?.name ?? ""}"?`}
        description="Envelopes already created from it are not affected. Its public signing link stops working."
        confirmLabel="Delete template"
        destructive
        onConfirm={async () => {
          const res = await fetch(`/api/templates/${deleting!.id}`, { method: "DELETE" });
          if (!res.ok) {
            toast.error((await res.json().catch(() => ({}))).error ?? "Could not delete");
            return;
          }
          toast.success("Template deleted");
          router.refresh();
        }}
      />
      {bulk && <BulkDialog t={bulk} onClose={() => setBulk(null)} />}
    </>
  );
}

function PublicLinkToggle({ t, onChange }: { t: TemplateRow; onChange: () => void }) {
  const eligible = t.roles.filter((r) => r.role !== "CC").length === 1 && t.roles.some((r) => r.role === "SIGNER");
  if (!eligible) return null;
  return (
    <div className="space-y-2 rounded-xl border border-border bg-raised p-3">
      <label className="flex items-center justify-between text-sm">
        Public signing link
        <Switch
          checked={Boolean(t.publicLink)}
          onCheckedChange={async (enabled) => {
            const res = await fetch(`/api/templates/${t.id}/public-link`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }) });
            if (!res.ok) return toast.error((await res.json().catch(() => ({}))).error ?? "Failed");
            onChange();
          }}
        />
      </label>
      {t.publicLink && (
        <div className="flex gap-2">
          <Input readOnly value={t.publicLink} className="h-11 md:h-9 text-xs" />
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void navigator.clipboard.writeText(t.publicLink!);
              toast.success("Link copied");
            }}
          >
            Copy
          </Button>
        </div>
      )}
    </div>
  );
}

function UseDialog({ t, onClose }: { t: TemplateRow; onClose: () => void }) {
  const router = useRouter();
  const editable = t.roles.filter((r) => !r.fixedEmail);
  const [people, setPeople] = useState(() => Object.fromEntries(editable.map((r) => [r.roleName, { name: "", email: "" }])));
  const [busy, setBusy] = useState(false);
  async function go(send: boolean) {
    setBusy(true);
    const res = await fetch(`/api/templates/${t.id}/use`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ send, recipients: Object.entries(people).map(([roleName, p]) => ({ roleName, ...p })) }),
    });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return toast.error(j.error ?? "Could not create");
    toast.success(j.submitted ? "Submitted for approval" : send ? "Sent" : "Draft created");
    router.push(send ? `/envelopes/${j.id}` : `/envelopes/${j.id}/edit`);
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.name}</DialogTitle>
          <DialogDescription>Fill in who plays each role.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[50dvh] space-y-4 overflow-y-auto">
          {editable.map((r) => (
            <div key={r.roleName} className="space-y-2">
              <Label>
                {r.roleName} <span className="text-xs text-muted-foreground">· {r.role.toLowerCase()}</span>
              </Label>
              <Input placeholder="Full name" value={people[r.roleName].name} onChange={(e) => setPeople((p) => ({ ...p, [r.roleName]: { ...p[r.roleName], name: e.target.value } }))} />
              <Input type="email" placeholder="email@company.com" value={people[r.roleName].email} onChange={(e) => setPeople((p) => ({ ...p, [r.roleName]: { ...p[r.roleName], email: e.target.value } }))} />
            </div>
          ))}
          {t.roles.filter((r) => r.fixedEmail).map((r) => (
            <p key={r.roleName} className="text-xs text-muted-foreground">
              {r.roleName} (CC): {r.fixedEmail}
            </p>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => go(false)}>
            Review first
          </Button>
          <Button disabled={busy} onClick={() => go(true)}>
            Send now
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BulkDialog({ t, onClose }: { t: TemplateRow; onClose: () => void }) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ sent?: number; submitted?: number; failures?: { line: number; error: string }[]; errors?: { line: number; error: string }[] } | null>(null);
  const sampleCsv = `${t.csvHeader.map((h) => `"${h}"`).join(",")}\n`;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Bulk send · {t.name}</DialogTitle>
          <DialogDescription>One envelope per row. Up to 500 rows. Every row is validated before anything is sent.</DialogDescription>
        </DialogHeader>
        <a
          className="text-sm text-primary hover:underline"
          href={`data:text/csv;charset=utf-8,${encodeURIComponent(sampleCsv)}`}
          download={`${t.name.replace(/[^\w-]+/g, "_")}-bulk.csv`}
        >
          Download the CSV header
        </a>
        <p className="font-mono text-xs text-muted-foreground">{t.csvHeader.join(", ")}</p>
        <Input type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        {result && (
          <div className="rounded-xl border border-border bg-raised p-3 text-sm">
            {result.sent !== undefined && result.sent > 0 && <p className="text-primary">Sent {result.sent} envelope(s).</p>}
            {Boolean(result.submitted) && <p className="text-primary">Submitted {result.submitted} envelope(s) for approval. A Manager or Admin can approve the whole batch at once.</p>}
            {[...(result.errors ?? []), ...(result.failures ?? [])].slice(0, 10).map((e) => (
              <p key={e.line} className="text-destructive">
                Line {e.line}: {e.error}
              </p>
            ))}
          </div>
        )}
        <DialogFooter>
          <Button
            disabled={!file || busy}
            onClick={async () => {
              setBusy(true);
              const fd = new FormData();
              fd.set("file", file!);
              const res = await fetch(`/api/templates/${t.id}/bulk`, { method: "POST", body: fd });
              const j = await res.json().catch(() => ({}));
              setBusy(false);
              if (!res.ok && !j.errors) return toast.error(j.error ?? "Bulk send failed");
              setResult(j);
              if (j.sent || j.submitted) router.refresh();
            }}
          >
            {busy ? "Sending…" : "Validate and send"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
