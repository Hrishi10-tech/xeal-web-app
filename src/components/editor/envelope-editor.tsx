"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { PdfPages, type PageMeta } from "@/components/pdf/pdf-pages";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Icon } from "@/components/app/icons";
import { cn } from "@/lib/utils";
import { FIELD_META, FIELD_ORDER, type FieldType } from "@/components/editor/field-meta";
import { ConfirmDialog, PromptDialog } from "@/components/app/dialogs";
import { snapMove, type Guides } from "@/components/editor/snap";
import { PhoneInput, phoneError } from "@/components/editor/phone-input";

type Role = "SIGNER" | "APPROVER" | "CC";

export interface EditorRecipient {
  key: string;
  id?: string;
  name: string;
  email: string;
  role: Role;
  routingOrder: number;
  accessCode?: string;
  hasAccessCode?: boolean;
  isSelf?: boolean;
  phone?: string | null;
}

export interface EditorField {
  key: string;
  recipientKey: string;
  type: FieldType;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  required: boolean;
  label?: string | null;
  options?: string[];
}

export interface EditorInitial {
  id: string;
  title: string;
  message: string | null;
  routing: "SEQUENTIAL" | "PARALLEL";
  expiresAt: string | null;
  reminderEveryDays: number | null;
  notifyOnSign: boolean;
  selfSign: boolean;
  recipients: EditorRecipient[];
  fields: EditorField[];
  documentUrl: string;
  pages: PageMeta[];
  me: { name: string; email: string };
  /** Editing a template (roles instead of people; "Update template" instead of Send) */
  templateEdit?: { id: string; name: string } | null;
  /** A Member in an organization that requires approval: Send becomes "Submit for approval". */
  approval?: boolean;
  /** The last approver sent it back with this reason. */
  rejection?: { by: string; reason: string } | null;
}

const PLACEHOLDER_DOMAIN = "@template.xeal.invalid";
const isPlaceholder = (email: string) => email.endsWith(PLACEHOLDER_DOMAIN);

let seq = 0;
const newKey = (p: string) => `${p}_${Date.now().toString(36)}_${(seq++).toString(36)}`;
const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);
/** Wall clock for coalescing history entries; only ever called from event handlers. */
const clock = () => Date.now();

export function EnvelopeEditor({ initial }: { initial: EditorInitial }) {
  const router = useRouter();
  const [title, setTitle] = useState(initial.title);
  const [message, setMessage] = useState(initial.message ?? "");
  const [routing, setRouting] = useState(initial.routing);
  const [expiresAt, setExpiresAt] = useState(initial.expiresAt ? initial.expiresAt.slice(0, 10) : "");
  const [reminderDays, setReminderDays] = useState<number | null>(initial.reminderEveryDays);
  const [notifyOnSign, setNotifyOnSign] = useState(initial.notifyOnSign);
  const [recipients, setRecipients] = useState<EditorRecipient[]>(() =>
    initial.recipients.length
      ? initial.recipients
      : [{ key: newKey("r"), name: "", email: "", role: "SIGNER", routingOrder: 1 }],
  );
  const [fields, setFields] = useState<EditorField[]>(initial.fields);
  const [selected, setSelected] = useState<string | null>(null);
  // Undo/redo over field layout. One entry per discrete change or per drag/resize gesture.
  const history = useRef<{ past: EditorField[][]; future: EditorField[][]; lastPush: number }>({ past: [], future: [], lastPush: 0 });
  const [historySize, setHistorySize] = useState({ past: 0, future: 0 });
  const fieldsRef = useRef(fields);
  useEffect(() => {
    fieldsRef.current = fields;
  }, [fields]);
  const pushHistory = (coalesceMs = 0) => {
    const h = history.current;
    const now = clock();
    if (coalesceMs && now - h.lastPush < coalesceMs) return;
    h.past.push(fieldsRef.current);
    if (h.past.length > 100) h.past.shift();
    h.future = [];
    h.lastPush = now;
    setHistorySize({ past: h.past.length, future: 0 });
  };
  const undo = () => {
    const h = history.current;
    const prev = h.past.pop();
    if (!prev) return;
    h.future.push(fieldsRef.current);
    setFields(prev);
    setSelected((sel) => (prev.some((f) => f.key === sel) ? sel : null));
    setHistorySize({ past: h.past.length, future: h.future.length });
  };
  const redo = () => {
    const h = history.current;
    const next = h.future.pop();
    if (!next) return;
    h.past.push(fieldsRef.current);
    setFields(next);
    setHistorySize({ past: h.past.length, future: h.future.length });
  };
  const [guides, setGuides] = useState<Guides | null>(null);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [activeRecipientRaw, setActiveRecipient] = useState<string>(initial.recipients[0]?.key ?? recipients[0].key);
  const [armed, setArmed] = useState<FieldType | null>(null);
  const [tab, setTab] = useState<"recipients" | "fields" | "settings">(initial.selfSign ? "fields" : "recipients");
  const [busy, setBusy] = useState<"save" | "send" | null>(null);
  const [minDate] = useState(() => new Date(Date.now() + 86400000).toISOString().slice(0, 10));
  const snapshot = JSON.stringify([title, message, routing, expiresAt, reminderDays, notifyOnSign, recipients.map((r) => [r.name, r.email, r.role, r.routingOrder, r.accessCode]), fields]);
  const [savedSnapshot, setSavedSnapshot] = useState(snapshot);
  const dirty = snapshot !== savedSnapshot;

  const actors = recipients.filter((r) => r.role !== "CC");
  // Signing it yourself reaches nobody else, so it never waits for approval.
  const needsApproval = Boolean(initial.approval) && !recipients.every((r) => r.email.trim().toLowerCase() === initial.me.email.trim().toLowerCase());
  const recipientIndex = useMemo(() => new Map(recipients.map((r, i) => [r.key, i])), [recipients]);
  const selectedField = fields.find((f) => f.key === selected) ?? null;

  const activeRecipient = actors.some((r) => r.key === activeRecipientRaw) ? activeRecipientRaw : (actors[0]?.key ?? activeRecipientRaw);

  // ───────── field placement ─────────
  const placeField = (type: FieldType, pageIndex: number, fx: number, fy: number) => {
      const owner = actors.find((r) => r.key === activeRecipient) ?? actors[0];
      if (!owner) {
        toast.error("Add a signer first");
        return;
      }
      const meta = FIELD_META[type];
      const page = initial.pages[pageIndex];
      const w = meta.w;
      const h = meta.square ? (meta.w * page.width) / page.height : meta.h;
      const f: EditorField = {
        key: newKey("f"),
        recipientKey: owner.key,
        type,
        page: pageIndex,
        x: clamp(fx - w / 2, 0, 1 - w),
        y: clamp(fy - h / 2, 0, 1 - h),
        w,
        h,
        required: type !== "CHECKBOX",
        options: type === "DROPDOWN" ? ["Option 1", "Option 2"] : undefined,
      };
      pushHistory();
      setFields((prev) => [...prev, f]);
      setSelected(f.key);
  };

  const onPagePointerDown = (pageIndex: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (!armed) {
      if (e.target === e.currentTarget || (e.target as HTMLElement).tagName === "CANVAS") setSelected(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    placeField(armed, pageIndex, (e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height);
    setArmed(null);
  };

  // Drag from palette (mouse and touch) onto a page.
  const [ghost, setGhost] = useState<{ type: FieldType; x: number; y: number } | null>(null);
  const startPaletteDrag = (type: FieldType, e: React.PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const startX = e.clientX;
    const startY = e.clientY;
    let dragging = false;
    const move = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 6) dragging = true;
      if (dragging) setGhost({ type, x: ev.clientX, y: ev.clientY });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setGhost(null);
      if (!dragging) {
        setArmed((a) => (a === type ? null : type));
        return;
      }
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("[data-page-index]") as HTMLElement | null;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      placeField(type, Number(el.dataset.pageIndex), (ev.clientX - rect.left) / rect.width, (ev.clientY - rect.top) / rect.height);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const updateField = (key: string, patch: Partial<EditorField>) => setFields((prev) => prev.map((f) => (f.key === key ? { ...f, ...patch } : f)));
  /** Property edits from the panel: one history entry per burst of typing. */
  const editField = (key: string, patch: Partial<EditorField>) => {
    pushHistory(1000);
    updateField(key, patch);
  };
  const removeField = (key: string) => {
    pushHistory();
    setFields((prev) => prev.filter((f) => f.key !== key));
    setSelected(null);
  };
  const duplicateField = (key: string) => {
    const f = fieldsRef.current.find((x) => x.key === key);
    if (!f) return;
    pushHistory();
    const copy: EditorField = { ...f, key: newKey("f"), x: clamp(f.x + 0.02, 0, 1 - f.w), y: clamp(f.y + f.h + 0.01, 0, 1 - f.h), options: f.options ? [...f.options] : undefined };
    setFields((prev) => [...prev, copy]);
    setSelected(copy.key);
  };

  // Move / resize a placed field with pointer events.
  const startFieldGesture = (f: EditorField, mode: "move" | "resize", e: React.PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    e.preventDefault();
    setSelected(f.key);
    const pageEl = (e.currentTarget as HTMLElement).closest("[data-page-index]") as HTMLElement;
    const rect = pageEl.getBoundingClientRect();
    const sx = e.clientX;
    const sy = e.clientY;
    const start = { ...f };
    const others = fieldsRef.current.filter((o) => o.page === f.page && o.key !== f.key);
    let recorded = false;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / rect.width;
      const dy = (ev.clientY - sy) / rect.height;
      if (!recorded && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 2) {
        pushHistory();
        recorded = true;
      }
      if (!recorded) return;
      if (mode === "move") {
        const raw = { x: clamp(start.x + dx, 0, 1 - start.w), y: clamp(start.y + dy, 0, 1 - start.h), w: start.w, h: start.h };
        const snapped = ev.altKey ? { x: raw.x, y: raw.y, guides: { xs: [], ys: [] } } : snapMove(raw, others, 6 / rect.width, 6 / rect.height);
        setGuides(snapped.guides.xs.length || snapped.guides.ys.length ? { page: f.page, ...snapped.guides } : null);
        updateField(f.key, { x: snapped.x, y: snapped.y });
      } else {
        const meta = FIELD_META[f.type];
        const w = clamp(start.w + dx, 0.02, 1 - start.x);
        const h = meta.square ? (w * initial.pages[f.page].width) / initial.pages[f.page].height : clamp(start.h + dy, 0.015, 1 - start.y);
        updateField(f.key, { w, h: Math.min(h, 1 - start.y) });
      }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setGuides(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const keyHandlers = useRef({ undo, redo, duplicateField, removeField });
  useEffect(() => {
    keyHandlers.current = { undo, redo, duplicateField, removeField };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { undo, redo, duplicateField, removeField } = keyHandlers.current;
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
        return;
      }
      if (!selected) return;
      if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        duplicateField(selected);
      }
      if (e.key === "Delete" || e.key === "Backspace") removeField(selected);
      if (e.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected]);

  // ───────── save & send ─────────
  const payload = () => ({
    title: title.trim() || "Untitled",
    message: message.trim() || null,
    routing,
    expiresAt: expiresAt ? new Date(`${expiresAt}T23:59:59`).toISOString() : null,
    reminderEveryDays: reminderDays,
    notifyOnSign,
    recipients: recipients.map((r) => ({
      key: r.key,
      id: r.id,
      name: r.name.trim(),
      email: r.email.trim(),
      role: r.role,
      routingOrder: routing === "PARALLEL" ? 1 : r.routingOrder,
      accessCode: r.accessCode?.trim() || null,
      keepAccessCode: Boolean(r.hasAccessCode && !r.accessCode),
      phone: r.phone?.trim() || null,
    })),
    fields: fields.map((f) => ({
      recipientKey: f.recipientKey,
      type: f.type,
      page: f.page,
      x: f.x,
      y: f.y,
      w: f.w,
      h: f.h,
      required: f.required,
      label: f.label ?? null,
      options: f.options,
    })),
  });

  async function save(silent = false) {
    for (const r of recipients) {
      if (!r.name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email.trim())) {
        toast.error("Every recipient needs a name and a valid email.");
        setTab("recipients");
        return false;
      }
      const phoneErr = r.role !== "CC" ? phoneError(r.phone) : null;
      if (phoneErr) {
        toast.error(`${r.name.trim()}: ${phoneErr}`);
        setTab("recipients");
        return false;
      }
    }
    setBusy("save");
    const res = await fetch(`/api/envelopes/${initial.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload()) });
    setBusy(null);
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      toast.error(j.error ?? "Could not save");
      return false;
    }
    const j = await res.json();
    // Re-key local state with server IDs so later saves keep access codes.
    const server = [...(j.recipients as { id: string; email: string; role: Role; hasAccessCode: boolean }[])];
    setRecipients((prev) =>
      prev.map((r) => {
        const i = server.findIndex((s) => s.email === r.email.trim().toLowerCase() && s.role === r.role);
        const s = i >= 0 ? server.splice(i, 1)[0] : undefined;
        return { ...r, id: s?.id, hasAccessCode: s?.hasAccessCode, accessCode: undefined };
      }),
    );
    setSavedSnapshot(snapshot);
    if (!silent) toast.success("Draft saved");
    return true;
  }

  async function send() {
    if (!(await save(true))) return;
    setBusy("send");
    const res = await fetch(`/api/envelopes/${initial.id}/send`, { method: "POST" });
    setBusy(null);
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(j.error ?? "Could not send");
      return;
    }
    if (j.signUrl) {
      window.location.assign(j.signUrl);
      return;
    }
    if (j.submitted) {
      toast.success(j.noApprovers ? "Submitted. This organization has no Manager or Admin yet, so a Super Admin will approve it." : "Submitted for approval. You will get an email when it is approved or sent back.");
      router.push(`/envelopes/${initial.id}`);
      router.refresh();
      return;
    }
    toast.success("Sent. Xeal the deal.");
    router.push(`/envelopes/${initial.id}`);
    router.refresh();
  }

  const tpl = initial.templateEdit ?? null;

  async function updateTemplate() {
    if (!tpl || !(await save(true))) return;
    setBusy("send");
    const res = await fetch(`/api/templates/${tpl.id}/apply`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ envelopeId: initial.id }) });
    setBusy(null);
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(j.error ?? "Could not update the template");
      return;
    }
    toast.success(`Template "${tpl.name}" updated`);
    router.push("/templates");
    router.refresh();
  }

  async function deleteDraft() {
    const res = await fetch(`/api/envelopes/${initial.id}`, { method: "DELETE" });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(j.error ?? "Could not delete the draft");
      return;
    }
    toast.success(tpl ? "Changes discarded" : "Draft deleted");
    router.push(tpl ? "/templates" : "/dashboard");
    router.refresh();
  }

  async function saveAsTemplate(name: string): Promise<void> {
    if (!(await save(true))) return;
    const res = await fetch("/api/templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ envelopeId: initial.id, name }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(j.error ?? "Could not save template");
      return;
    }
    toast.success("Template saved. Recipient names became role names.");
  }

  // ───────── render ─────────
  const ownerLabel = (key: string) => {
    const i = recipientIndex.get(key) ?? 0;
    const r = recipients[i];
    return r?.name?.trim() || `Recipient ${i + 1}`;
  };

  const fieldOverlay = (pageIndex: number) =>
    fields
      .filter((f) => f.page === pageIndex)
      .map((f) => {
        const meta = FIELD_META[f.type];
        const mine = f.recipientKey === activeRecipient;
        const isSel = f.key === selected;
        const idx = (recipientIndex.get(f.recipientKey) ?? 0) + 1;
        return (
          <div
            key={f.key}
            data-field-type={f.type}
            role="button"
            tabIndex={0}
            aria-label={`${meta.label} for ${ownerLabel(f.recipientKey)}`}
            onPointerDown={(e) => startFieldGesture(f, "move", e)}
            className={cn(
              "absolute flex cursor-move touch-none items-center gap-1 overflow-hidden rounded-md border-2 px-1 text-[10px] font-medium text-neutral-800 sm:text-xs",
              mine ? "border-[#3DDC97] bg-[#3DDC97]/25" : "border-dashed border-neutral-500 bg-neutral-200/70",
              isSel && "ring-2 ring-[#3DDC97] ring-offset-1 ring-offset-white",
            )}
            style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` }}
          >
            {!meta.square && (
              <>
                <span className="shrink-0 rounded bg-neutral-900 px-1 text-[9px] leading-4 text-white">{idx}</span>
                <span className="truncate">{f.label || meta.label}{f.required ? "*" : ""}</span>
              </>
            )}
            {isSel && (
              // 44px invisible hit area around a small visible handle, so resizing works with a finger.
              <span
                onPointerDown={(e) => startFieldGesture(f, "resize", e)}
                className="absolute -bottom-5 -right-5 flex size-11 cursor-se-resize touch-none items-center justify-center"
                aria-label="Resize field"
                data-testid="resize-handle"
              >
                <span className="size-3.5 rounded-sm border-2 border-white bg-[#3DDC97]" />
              </span>
            )}
          </div>
        );
      });

  const guideOverlay = (pageIndex: number) =>
    guides && guides.page === pageIndex ? (
      <>
        {guides.xs.map((x) => (
          <div key={`gx${x}`} className="pointer-events-none absolute inset-y-0 w-px bg-[#3DDC97]" style={{ left: `${x * 100}%` }} data-testid="snap-guide" />
        ))}
        {guides.ys.map((y) => (
          <div key={`gy${y}`} className="pointer-events-none absolute inset-x-0 h-px bg-[#3DDC97]" style={{ top: `${y * 100}%` }} data-testid="snap-guide" />
        ))}
      </>
    ) : null;

  return (
    <div className="space-y-4">
      {initial.rejection && (
        <div className="flex items-start gap-3 rounded-card border border-warning/50 bg-surface p-4 text-sm" role="status" data-testid="rejection-banner">
          <Icon name="alert" className="mt-0.5 size-5 shrink-0 text-warning" />
          <div>
            <div className="font-medium">{initial.rejection.by} sent this document back</div>
            <p className="mt-1 whitespace-pre-line text-muted-foreground">{initial.rejection.reason}</p>
            <p className="mt-1 text-xs text-muted-foreground">Make the changes, then submit it again.</p>
          </div>
        </div>
      )}
      {/* Top bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Envelope title" className="text-base font-semibold sm:max-w-md" maxLength={200} />
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          <Button variant="ghost" size="icon" onClick={undo} disabled={historySize.past === 0} aria-label="Undo" title="Undo (Ctrl/Cmd+Z)" data-testid="undo">
            <Icon name="undo" className="size-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={redo} disabled={historySize.future === 0} aria-label="Redo" title="Redo (Ctrl/Cmd+Shift+Z)" data-testid="redo">
            <Icon name="undo" className="size-4 -scale-x-100" />
          </Button>
          <Button variant="ghost" onClick={() => setDeleteOpen(true)} disabled={busy !== null} data-testid="delete-draft">
            <Icon name="trash" className="size-4" /> {tpl ? "Discard changes" : "Delete"}
          </Button>
          {!initial.selfSign && !tpl && (
            <Button variant="ghost" onClick={() => setTemplateOpen(true)} disabled={busy !== null} data-testid="save-as-template">
              <Icon name="template" className="size-4" /> Save as template
            </Button>
          )}
          <Button variant="outline" onClick={() => save()} disabled={busy !== null}>
            {busy === "save" ? "Saving…" : dirty ? "Save draft" : "Saved"}
          </Button>
          {tpl ? (
            <Button onClick={updateTemplate} disabled={busy !== null} data-testid="update-template">
              <Icon name="template" className="size-4" />
              {busy === "send" ? "Saving…" : "Update template"}
            </Button>
          ) : (
            <Button onClick={send} disabled={busy !== null} data-testid="send-envelope">
              <Icon name="send" className="size-4" />
              {busy === "send" ? "Sending…" : needsApproval ? "Submit for approval" : initial.selfSign ? "Continue to sign" : "Send"}
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        {/* Side panel */}
        <aside className="space-y-4 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:self-start lg:overflow-y-auto">
          <div className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-surface p-1" role="tablist">
            {(["recipients", "fields", "settings"] as const).map((t) => (
              <button
                key={t}
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={cn("rounded-lg py-2 text-sm font-medium capitalize text-muted-foreground", tab === t && "bg-raised text-primary")}
              >
                {t}
              </button>
            ))}
          </div>

          {tab === "recipients" && (
            <section className="space-y-3 rounded-card border border-border bg-surface p-4">
              {!initial.selfSign && (
                <div className="flex items-center justify-between rounded-xl border border-border bg-raised p-3">
                  <div>
                    <div className="text-sm font-medium">Signing order</div>
                    <div className="text-xs text-muted-foreground">{routing === "SEQUENTIAL" ? "One step at a time, by order" : "Everyone at once"}</div>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    Parallel
                    <Switch checked={routing === "SEQUENTIAL"} onCheckedChange={(v) => setRouting(v ? "SEQUENTIAL" : "PARALLEL")} aria-label="Sequential routing" />
                    Sequential
                  </div>
                </div>
              )}
              {recipients.map((r, i) => (
                <div key={r.key} className="space-y-2 rounded-xl border border-border p-3" data-testid={`recipient-${i}`}>
                  <div className="flex items-center gap-2">
                    {routing === "SEQUENTIAL" && !initial.selfSign && (
                      <Input
                        type="number"
                        min={1}
                        max={50}
                        value={r.routingOrder}
                        onChange={(e) => setRecipients((p) => p.map((x) => (x.key === r.key ? { ...x, routingOrder: clamp(Number(e.target.value) || 1, 1, 50) } : x)))}
                        className="h-11 md:h-9 w-14 px-2 text-center"
                        aria-label="Signing order"
                      />
                    )}
                    <select
                      value={r.role}
                      disabled={initial.selfSign}
                      onChange={(e) => setRecipients((p) => p.map((x) => (x.key === r.key ? { ...x, role: e.target.value as Role } : x)))}
                      className="h-11 md:h-9 rounded-lg border border-input bg-input/30 px-2 text-sm"
                      aria-label="Role"
                    >
                      <option value="SIGNER">Signer</option>
                      <option value="APPROVER">Approver</option>
                      <option value="CC">CC (copy)</option>
                    </select>
                    {!initial.selfSign && recipients.length > 1 && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="ml-auto"
                        aria-label="Remove recipient"
                        onClick={() => {
                          setRecipients((p) => p.filter((x) => x.key !== r.key));
                          setFields((p) => p.filter((f) => f.recipientKey !== r.key));
                        }}
                      >
                        <Icon name="trash" className="size-4" />
                      </Button>
                    )}
                  </div>
                  <Input
                    placeholder={tpl ? "Role name, e.g. Tenant" : "Full name"}
                    value={r.name}
                    disabled={initial.selfSign}
                    onChange={(e) => setRecipients((p) => p.map((x) => (x.key === r.key ? { ...x, name: e.target.value } : x)))}
                    aria-label={tpl ? "Role name" : "Recipient name"}
                  />
                  {tpl && isPlaceholder(r.email) && r.role !== "CC" ? (
                    <p className="text-xs text-muted-foreground">The person for this role is chosen each time the template is used.</p>
                  ) : (
                    <Input
                      placeholder="email@company.com"
                      type="email"
                      value={isPlaceholder(r.email) ? "" : r.email}
                      disabled={initial.selfSign}
                      onChange={(e) => setRecipients((p) => p.map((x) => (x.key === r.key ? { ...x, email: e.target.value } : x)))}
                      aria-label="Recipient email"
                    />
                  )}
                  {!initial.selfSign && r.role !== "CC" && (
                    <PhoneInput
                      value={r.phone ?? ""}
                      onChange={(phone) => setRecipients((p) => p.map((x) => (x.key === r.key ? { ...x, phone } : x)))}
                    />
                  )}
                  {!initial.selfSign && r.role !== "CC" && (
                    <Input
                      placeholder={r.hasAccessCode ? "Access code set (type to change)" : "Access code (optional)"}
                      value={r.accessCode ?? ""}
                      onChange={(e) => setRecipients((p) => p.map((x) => (x.key === r.key ? { ...x, accessCode: e.target.value } : x)))}
                      aria-label="Access code"
                      className="h-11 md:h-9"
                    />
                  )}
                </div>
              ))}
              {!initial.selfSign && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setRecipients((p) => [
                        ...p,
                        { key: newKey("r"), name: "", email: tpl ? `role-${p.length + 1}-${Date.now().toString(36)}${PLACEHOLDER_DOMAIN}` : "", role: "SIGNER", routingOrder: Math.max(0, ...p.map((x) => x.routingOrder)) + 1 },
                      ])
                    }
                  >
                    <Icon name="plus" className="size-4" /> {tpl ? "Add role" : "Add recipient"}
                  </Button>
                  {!tpl && !recipients.some((r) => r.email === initial.me.email) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setRecipients((p) => {
                          // Fill an untouched blank row (a new document starts with one) instead of leaving it
                          // behind, where it would block saving with "Every recipient needs a name…".
                          const blank = p.find((x) => !x.name.trim() && !x.email.trim());
                          if (blank) return p.map((x) => (x.key === blank.key ? { ...x, name: initial.me.name, email: initial.me.email } : x));
                          return [
                            ...p,
                            { key: newKey("r"), name: initial.me.name, email: initial.me.email, role: "SIGNER", routingOrder: Math.max(0, ...p.map((x) => x.routingOrder)) + 1 },
                          ];
                        })
                      }
                    >
                      Add me
                    </Button>
                  )}
                </div>
              )}
              <Button variant="secondary" className="w-full" onClick={() => setTab("fields")}>
                Next: place fields <Icon name="arrowRight" className="size-4" />
              </Button>
            </section>
          )}

          {tab === "fields" && (
            <section className="space-y-4 rounded-card border border-border bg-surface p-4">
              <div>
                <Label className="text-xs text-muted-foreground">Placing fields for</Label>
                <div className="mt-2 flex flex-wrap gap-2">
                  {actors.map((r) => (
                    <button
                      key={r.key}
                      onClick={() => setActiveRecipient(r.key)}
                      className={cn(
                        "flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm",
                        activeRecipient === r.key ? "border-primary text-primary" : "border-border text-muted-foreground",
                      )}
                      data-testid={`active-recipient-${recipientIndex.get(r.key)}`}
                    >
                      <span className="rounded bg-raised px-1.5 text-xs text-foreground">{(recipientIndex.get(r.key) ?? 0) + 1}</span>
                      {ownerLabel(r.key)}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">Drag onto the page, or tap then tap the page</Label>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {FIELD_ORDER.map((t) => (
                    <button
                      key={t}
                      onPointerDown={(e) => startPaletteDrag(t, e)}
                      data-testid={`palette-${t}`}
                      className={cn(
                        "flex min-h-14 touch-none flex-col items-center justify-center gap-1 rounded-xl border border-border bg-raised px-1 py-2.5 text-[11px] text-muted-foreground hover:border-primary/60 hover:text-foreground",
                        armed === t && "border-primary text-primary",
                      )}
                      aria-pressed={armed === t}
                    >
                      <Icon name={FIELD_META[t].icon} className="size-5" />
                      {FIELD_META[t].label}
                    </button>
                  ))}
                </div>
                {armed && <p className="mt-2 text-xs text-primary">Tap the page to place a {FIELD_META[armed].label.toLowerCase()} field.</p>}
              </div>

              {selectedField && (
                <div className="space-y-3 rounded-xl border border-primary/40 p-3" data-testid="field-properties">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">{FIELD_META[selectedField.type].label}</span>
                    <span className="flex gap-1">
                      <Button variant="ghost" size="icon" onClick={() => duplicateField(selectedField.key)} aria-label="Duplicate field" title="Duplicate (Ctrl/Cmd+D)" data-testid="duplicate-field">
                        <Icon name="plus" className="size-4" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => removeField(selectedField.key)} aria-label="Delete field">
                        <Icon name="trash" className="size-4" />
                      </Button>
                    </span>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Assigned to</Label>
                    <select
                      className="h-11 md:h-9 w-full rounded-lg border border-input bg-input/30 px-2 text-sm"
                      value={selectedField.recipientKey}
                      onChange={(e) => editField(selectedField.key, { recipientKey: e.target.value })}
                    >
                      {actors.map((r) => (
                        <option key={r.key} value={r.key}>
                          {ownerLabel(r.key)}
                        </option>
                      ))}
                    </select>
                  </div>
                  {selectedField.type !== "SIGNATURE" && selectedField.type !== "DATE_SIGNED" && (
                    <label className="flex items-center justify-between text-sm">
                      Required
                      <Switch checked={selectedField.required} onCheckedChange={(v) => editField(selectedField.key, { required: v })} />
                    </label>
                  )}
                  {["TEXT", "COMPANY", "DROPDOWN", "CHECKBOX"].includes(selectedField.type) && (
                    <div className="space-y-1">
                      <Label className="text-xs">Label</Label>
                      <Input className="h-11 md:h-9" value={selectedField.label ?? ""} onChange={(e) => editField(selectedField.key, { label: e.target.value })} maxLength={100} />
                    </div>
                  )}
                  {selectedField.type === "DROPDOWN" && (
                    <div className="space-y-1">
                      <Label className="text-xs">Options (one per line)</Label>
                      <Textarea
                        rows={4}
                        value={(selectedField.options ?? []).join("\n")}
                        onChange={(e) => editField(selectedField.key, { options: e.target.value.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 50) })}
                      />
                    </div>
                  )}
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                {fields.length} field{fields.length === 1 ? "" : "s"} placed. Every signer needs a signature field.
              </p>
            </section>
          )}

          {tab === "settings" && (
            <section className="space-y-4 rounded-card border border-border bg-surface p-4">
              {!initial.selfSign && (
                <div className="space-y-2">
                  <Label htmlFor="msg">Message to recipients</Label>
                  <Textarea id="msg" rows={4} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={5000} placeholder="Please review and sign." />
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="exp">Expires on</Label>
                <Input id="exp" type="date" value={expiresAt} min={minDate} onChange={(e) => setExpiresAt(e.target.value)} />
                <p className="text-xs text-muted-foreground">Unsigned envelopes expire at the end of this day.</p>
              </div>
              {!initial.selfSign && (
                <div className="space-y-2">
                  <Label htmlFor="rem">Automatic reminders</Label>
                  <select
                    id="rem"
                    className="h-11 w-full rounded-lg border border-input bg-input/30 px-3 text-sm"
                    value={reminderDays ?? ""}
                    onChange={(e) => setReminderDays(e.target.value ? Number(e.target.value) : null)}
                  >
                    <option value="">Off</option>
                    <option value="1">Every day</option>
                    <option value="2">Every 2 days</option>
                    <option value="3">Every 3 days</option>
                    <option value="7">Every week</option>
                  </select>
                </div>
              )}
              {!initial.selfSign && (
                <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
                  <span>
                    <span className="block font-medium">Tell me when someone signs</span>
                    <span className="block text-xs text-muted-foreground">An email to you each time a recipient signs or approves.</span>
                  </span>
                  <Switch checked={notifyOnSign} onCheckedChange={setNotifyOnSign} aria-label="Tell me when someone signs" />
                </label>
              )}
            </section>
          )}
        </aside>

        {/* Document */}
        <div className={cn("relative rounded-card border border-border bg-raised p-2 sm:p-4", armed && "cursor-crosshair")}>
          <PdfPages
            url={initial.documentUrl}
            pages={initial.pages}
            renderOverlay={(i) => (
              <>
                {fieldOverlay(i)}
                {guideOverlay(i)}
              </>
            )}
            onPagePointerDown={onPagePointerDown}
          />
        </div>
      </div>

      {/* Phone: quick actions for the selected field without scrolling back to the panel */}
      {selectedField && (
        <div className="fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-sm items-center justify-between gap-1 rounded-2xl border border-border bg-raised p-1.5 lg:hidden" role="toolbar" aria-label="Selected field">
          <span className="truncate px-2 text-sm font-medium">{FIELD_META[selectedField.type].label}</span>
          <span className="flex gap-1">
            <Button variant="ghost" size="icon" onClick={undo} disabled={historySize.past === 0} aria-label="Undo">
              <Icon name="undo" className="size-4" />
            </Button>
            <Button variant="ghost" size="icon" onClick={() => duplicateField(selectedField.key)} aria-label="Duplicate field">
              <Icon name="plus" className="size-4" />
            </Button>
            <Button variant="ghost" size="icon" onClick={() => removeField(selectedField.key)} aria-label="Delete field">
              <Icon name="trash" className="size-4" />
            </Button>
            <Button variant="ghost" size="icon" onClick={() => setSelected(null)} aria-label="Done">
              <Icon name="check" className="size-4" />
            </Button>
          </span>
        </div>
      )}

      <PromptDialog
        open={templateOpen}
        onOpenChange={setTemplateOpen}
        title="Save as template"
        description="Recipients become roles. You can reuse the document, fields and roles for new envelopes, bulk sends and public links."
        label="Template name"
        initialValue={title}
        confirmLabel="Save template"
        onSubmit={saveAsTemplate}
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={tpl ? "Discard template changes?" : "Delete this draft?"}
        description={tpl ? "The template stays as it was." : "The draft is removed from your documents. Nothing was sent, so no one is notified."}
        confirmLabel={tpl ? "Discard changes" : "Delete draft"}
        destructive
        onConfirm={deleteDraft}
      />

      {ghost && (
        <div
          className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-1/2 rounded-md border-2 border-primary bg-primary/30 px-2 py-1 text-xs font-medium text-foreground"
          style={{ left: ghost.x, top: ghost.y }}
        >
          {FIELD_META[ghost.type].label}
        </div>
      )}
    </div>
  );
}
