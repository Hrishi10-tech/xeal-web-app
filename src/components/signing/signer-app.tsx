"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { PdfPages, type PageMeta } from "@/components/pdf/pdf-pages";
import { BrandLogo } from "@/components/brand/wordmark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/app/icons";
import { SignatureCreator } from "@/components/signing/signature-pad";
import { ESIGN_DISCLOSURE } from "@/lib/consent";
import { cn } from "@/lib/utils";

type FieldType = "SIGNATURE" | "INITIALS" | "DATE_SIGNED" | "NAME" | "EMAIL" | "COMPANY" | "TEXT" | "CHECKBOX" | "DROPDOWN";

interface SignField {
  id: string;
  type: FieldType;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  required: boolean;
  label: string | null;
  options: string[];
}

interface State {
  step: "error" | "access_code" | "verify" | "consent" | "waiting" | "sign";
  code?: string;
  message?: string;
  download?: boolean;
  title?: string | null;
  signedByMe?: boolean;
  senderName?: string | null;
  envelope?: { id: string; title: string; message: string | null; part11: boolean };
  sender?: { name: string; email: string };
  brand?: { senderName: string; logoUrl: string | null };
  recipient?: { name: string; email: string; role: "SIGNER" | "APPROVER" | "CC" };
  otpSent?: boolean;
  phone?: string | null;
  document?: { url: string; pages: PageMeta[]; pageCount: number; name: string };
  fields?: SignField[];
  completedFields?: { id: string; type: FieldType; page: number; x: number; y: number; w: number; h: number; value: string }[];
  authMethod?: string;
  needsReauth?: boolean;
}

const LABEL: Record<FieldType, string> = {
  SIGNATURE: "Signature",
  INITIALS: "Initials",
  DATE_SIGNED: "Date signed",
  NAME: "Full name",
  EMAIL: "Email",
  COMPANY: "Company",
  TEXT: "Text",
  CHECKBOX: "Checkbox",
  DROPDOWN: "Choose",
};

async function api(token: string, path: string, body?: unknown) {
  const res = await fetch(`/api/sign/${token}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(j.error ?? "Something went wrong"), { code: j.code });
  return j;
}

export function SignerApp({ token, embedded = false }: { token: string; embedded?: boolean }) {
  const [state, setState] = useState<State | null>(null);
  const [done, setDoneRaw] = useState<null | "signed" | "declined" | "reassigned">(null);
  const setDone = useCallback(
    (k: "signed" | "declined" | "reassigned") => {
      setDoneRaw(k);
      // Embedded signing: tell the host page what happened.
      if (embedded && window.parent !== window) {
        window.parent.postMessage({ type: "xeal:signing", event: k === "signed" ? "completed" : k, envelopeId: state?.envelope?.id }, "*");
      }
    },
    [embedded, state?.envelope?.id],
  );
  const [version, setVersion] = useState(0);
  const load = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    let alive = true;
    fetch(`/api/sign/${token}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j: State) => alive && setState(j))
      .catch(() => alive && setState({ step: "error", code: "network", message: "Could not reach Xeal. Check your connection." }));
    return () => {
      alive = false;
    };
  }, [token, version]);

  const header = (
    <header className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
        <BrandLogo logoUrl={state?.brand?.logoUrl} name={state?.brand?.senderName} height={24} />
        {state?.envelope && <span className="hidden truncate text-sm text-muted-foreground sm:block">{state.envelope.title}</span>}
        {state?.step === "sign" && !done && <SignerMenu token={token} state={state} onDone={setDone} />}
      </div>
    </header>
  );

  if (!state) return <Shell header={header}><Centered><p className="text-muted-foreground">Loading…</p></Centered></Shell>;
  if (done) return <Shell header={header}><DoneScreen kind={done} state={state} token={token} /></Shell>;
  if (state.step === "error") {
    return (
      <Shell header={header}>
        <EndState token={token} state={state} />
      </Shell>
    );
  }
  return (
    <Shell header={header}>
      {state.step === "access_code" && <AccessCodeStep token={token} state={state} onNext={load} />}
      {state.step === "verify" && <VerifyStep token={token} state={state} onNext={load} />}
      {state.step === "consent" && <ConsentStep token={token} state={state} onNext={load} />}
      {state.step === "waiting" && (
        <Centered>
          <Icon name="clock" className="size-10 text-primary" />
          <h1 className="mt-4 text-xl font-semibold">Not your turn yet</h1>
          <p className="mt-2 max-w-sm text-sm text-muted-foreground">Someone earlier in the signing order still needs to act. We will email you when it is your turn.</p>
        </Centered>
      )}
      {state.step === "sign" && <SignStep token={token} state={state} onDone={() => setDone("signed")} onReload={load} />}
    </Shell>
  );
}

function Shell({ header, children }: { header: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      {header}
      <div className="flex-1">{children}</div>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto flex min-h-[70dvh] max-w-md flex-col items-center justify-center px-4 text-center">{children}</div>;
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-md px-4 py-10">
      <div className="rounded-card border border-border bg-surface p-6">{children}</div>
    </div>
  );
}

function Intro({ state }: { state: State }) {
  return (
    <div className="mb-6">
      <p className="text-sm text-muted-foreground">
        {state.sender?.name} sent you a document to {state.recipient?.role === "APPROVER" ? "approve" : "sign"}
      </p>
      <h1 className="mt-1 text-xl font-semibold">{state.envelope?.title}</h1>
      {state.envelope?.message && <p className="mt-3 whitespace-pre-line border-l-2 border-primary pl-3 text-sm">{state.envelope.message}</p>}
    </div>
  );
}

function AccessCodeStep({ token, state, onNext }: { token: string; state: State; onNext: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Card>
      <Intro state={state} />
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await api(token, "/access-code", { code });
            onNext();
          } catch (err) {
            toast.error((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="ac">Access code</Label>
          <Input id="ac" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" required />
          <p className="text-xs text-muted-foreground">The sender shared this code with you separately.</p>
        </div>
        <Button type="submit" className="w-full" size="lg" disabled={busy}>
          Continue
        </Button>
      </form>
    </Card>
  );
}

function VerifyStep({ token, state, onNext }: { token: string; state: State; onNext: () => void }) {
  const [sent, setSent] = useState(Boolean(state.otpSent));
  const [channel, setChannel] = useState<"email" | "sms">("email");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async (ch: "email" | "sms" = channel) => {
    setBusy(true);
    try {
      await api(token, "/otp/send", { channel: ch });
      setChannel(ch);
      setSent(true);
      toast.success("Code sent");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <Intro state={state} />
      <h2 className="font-medium">Confirm it is you</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {sent && channel === "sms" ? `We texted a 6-digit code to ${state.phone}.` : `We will email a 6-digit code to ${state.recipient?.email}.`}
      </p>
      {!sent ? (
        <div className="mt-5 space-y-2">
          <Button className="w-full" size="lg" onClick={() => send("email")} disabled={busy} data-testid="send-otp">
            <Icon name="mail" className="size-4" /> Email me a code
          </Button>
          {state.phone && (
            <Button className="w-full" size="lg" variant="outline" onClick={() => send("sms")} disabled={busy} data-testid="send-otp-sms">
              <Icon name="phone" className="size-4" /> Text me at {state.phone}
            </Button>
          )}
        </div>
      ) : (
        <form
          className="mt-5 space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await api(token, "/otp/verify", { code, channel });
              onNext();
            } catch (err) {
              toast.error((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="••••••"
            className="h-14 text-center text-2xl tracking-[0.5em]"
            aria-label="Verification code"
            data-testid="otp-input"
          />
          <Button type="submit" className="w-full" size="lg" disabled={busy || code.length !== 6} data-testid="verify-otp">
            Verify
          </Button>
          <button type="button" className="w-full text-sm text-primary hover:underline" onClick={() => send()} disabled={busy}>
            Send a new code
          </button>
        </form>
      )}
    </Card>
  );
}

function ConsentStep({ token, state, onNext }: { token: string; state: State; onNext: () => void }) {
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Card>
      <Intro state={state} />
      <h2 className="font-medium">Electronic record and signature disclosure</h2>
      <div className="mt-3 max-h-64 space-y-3 overflow-y-auto rounded-xl border border-border bg-raised p-4 text-sm text-muted-foreground" data-testid="disclosure">
        {ESIGN_DISCLOSURE.map((p, i) => (
          <p key={i}>{p}</p>
        ))}
      </div>
      <label className="mt-4 flex items-start gap-3 text-sm">
        <Checkbox checked={agree} onCheckedChange={(v) => setAgree(v === true)} data-testid="consent-checkbox" className="mt-0.5" />
        I agree to use electronic records and signatures.
      </label>
      <Button
        className="mt-5 w-full"
        size="lg"
        disabled={!agree || busy}
        data-testid="consent-continue"
        onClick={async () => {
          setBusy(true);
          try {
            await api(token, "/consent");
            onNext();
          } catch (err) {
            toast.error((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        Continue
      </Button>
    </Card>
  );
}

function SignStep({ token, state, onDone, onReload }: { token: string; state: State; onDone: () => void; onReload: () => void }) {
  const fields = useMemo(() => state.fields ?? [], [state.fields]);
  const [values, setValues] = useState<Record<string, string>>(() => {
    const v: Record<string, string> = {};
    for (const f of fields) {
      if (f.type === "NAME") v[f.id] = state.recipient?.name ?? "";
      if (f.type === "EMAIL") v[f.id] = state.recipient?.email ?? "";
      if (f.type === "CHECKBOX") v[f.id] = "false";
    }
    return v;
  });
  const [adopted, setAdopted] = useState<{ signature?: string; initials?: string }>({});
  const [editing, setEditing] = useState<SignField | null>(null);
  const [finishOpen, setFinishOpen] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const today = useMemo(() => new Date().toLocaleDateString("en-US", { year: "numeric", month: "short", day: "2-digit" }), []);

  const isFilled = useCallback(
    (f: SignField) => {
      if (f.type === "DATE_SIGNED") return true;
      if (f.type === "CHECKBOX") return values[f.id] === "true";
      return Boolean(values[f.id]?.length);
    },
    [values],
  );
  const required = fields.filter((f) => f.required);
  const remaining = required.filter((f) => !isFilled(f));
  const nextField = remaining[0] ?? null;

  const focusField = (f: SignField) => {
    const el = document.querySelector(`[data-field-id="${f.id}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => activate(f), 250);
  };

  const activate = (f: SignField) => {
    if (f.type === "DATE_SIGNED") return;
    if (f.type === "CHECKBOX") {
      setValues((v) => ({ ...v, [f.id]: v[f.id] === "true" ? "false" : "true" }));
      return;
    }
    if ((f.type === "SIGNATURE" && adopted.signature) || (f.type === "INITIALS" && adopted.initials)) {
      if (values[f.id]) {
        setEditing(f);
        return;
      }
      setValues((v) => ({ ...v, [f.id]: (f.type === "SIGNATURE" ? adopted.signature : adopted.initials)! }));
      return;
    }
    setEditing(f);
  };

  const initialsDefault = (state.recipient?.name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p[0]!.toUpperCase())
    .join("")
    .slice(0, 4);

  const overlay = (pageIndex: number) => (
    <>
      {(state.completedFields ?? [])
        .filter((f) => f.page === pageIndex)
        .map((f) => (
          <div key={f.id} className="pointer-events-none absolute flex items-center" style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` }}>
            {f.type === "SIGNATURE" || f.type === "INITIALS" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={f.value} alt="" className="h-full max-w-full object-contain object-left" />
            ) : f.type === "CHECKBOX" ? (
              f.value === "true" && <Icon name="check" className="h-full w-auto text-neutral-900" />
            ) : (
              <span className="truncate text-[min(1.6vw,13px)] text-neutral-900">{f.value}</span>
            )}
          </div>
        ))}
      {fields
        .filter((f) => f.page === pageIndex)
        .map((f) => {
          const v = values[f.id];
          const filled = isFilled(f);
          const isNext = nextField?.id === f.id;
          return (
            <button
              key={f.id}
              data-field-id={f.id}
              data-field-type={f.type}
              data-filled={filled}
              onClick={() => activate(f)}
              className={cn(
                "absolute flex items-center overflow-hidden rounded-[4px] border-2 text-left transition-colors",
                filled ? "border-transparent bg-transparent" : "border-[#3DDC97] bg-[#3DDC97]/20",
                isNext && !filled && "animate-pulse",
                f.type === "DATE_SIGNED" && "border-dashed border-neutral-400 bg-transparent",
              )}
              style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` }}
              aria-label={`${f.label || LABEL[f.type]}${f.required ? " (required)" : ""}`}
            >
              {(f.type === "SIGNATURE" || f.type === "INITIALS") && v ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={v} alt={LABEL[f.type]} className="h-full max-w-full object-contain object-left" />
              ) : f.type === "CHECKBOX" ? (
                v === "true" ? <Icon name="check" className="h-full w-full text-neutral-900" /> : null
              ) : f.type === "DATE_SIGNED" ? (
                <span className="truncate px-1 text-[min(1.6vw,13px)] text-neutral-700">{today}</span>
              ) : v ? (
                <span className="truncate px-1 text-[min(1.6vw,13px)] text-neutral-900">{v}</span>
              ) : (
                <span className="truncate px-1 text-[min(1.5vw,11px)] font-medium text-neutral-800">
                  {f.label || LABEL[f.type]}
                  {f.required ? " *" : ""}
                </span>
              )}
            </button>
          );
        })}
    </>
  );

  return (
    <div className="pb-32" ref={scroller}>
      <div className="mx-auto max-w-5xl px-2 py-4 sm:px-4">
        <div className="mb-3 px-2">
          <h1 className="text-lg font-semibold sm:text-xl">{state.envelope?.title}</h1>
          <p className="text-sm text-muted-foreground">
            {fields.length === 0 ? "Review the document, then finish." : `Fill the highlighted fields. ${required.length - remaining.length} of ${required.length} required done.`}
          </p>
        </div>
        <div className="rounded-card border border-border bg-raised p-1.5 sm:p-4">
          {state.document && <PdfPages url={state.document.url} pages={state.document.pages} renderOverlay={overlay} />}
        </div>
      </div>

      {/* Guided action bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="h-1.5 overflow-hidden rounded-full bg-raised">
              <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${required.length ? ((required.length - remaining.length) / required.length) * 100 : 100}%` }} />
            </div>
            <div className="mt-1 text-xs text-muted-foreground" data-testid="remaining-count">
              {remaining.length ? `${remaining.length} required field${remaining.length === 1 ? "" : "s"} left` : "All required fields done"}
            </div>
          </div>
          {nextField ? (
            <Button size="lg" onClick={() => focusField(nextField)} data-testid="next-field">
              Next <Icon name="arrowRight" className="size-4" />
            </Button>
          ) : (
            <Button size="lg" onClick={() => setFinishOpen(true)} data-testid="finish">
              <Icon name="check" className="size-4" /> Finish
            </Button>
          )}
        </div>
      </div>

      <Sheet open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <SheetContent side="bottom" className="mx-auto max-h-[92dvh] max-w-xl overflow-y-auto rounded-t-[20px] border-border bg-surface px-4 pb-8">
          {editing && (
            <>
              <SheetHeader className="px-0">
                <SheetTitle>{editing.type === "SIGNATURE" ? "Your signature" : editing.type === "INITIALS" ? "Your initials" : editing.label || LABEL[editing.type]}</SheetTitle>
                <SheetDescription>{editing.required ? "Required" : "Optional"}</SheetDescription>
              </SheetHeader>
              <FieldEditor
                field={editing}
                value={values[editing.id] ?? ""}
                defaultText={editing.type === "INITIALS" ? initialsDefault : state.recipient?.name ?? ""}
                onSave={(v) => {
                  if (editing.type === "SIGNATURE") {
                    setAdopted((a) => ({ ...a, signature: v }));
                    // Apply to every empty signature field of this signer
                    setValues((prev) => {
                      const next = { ...prev, [editing.id]: v };
                      return next;
                    });
                  } else if (editing.type === "INITIALS") {
                    setAdopted((a) => ({ ...a, initials: v }));
                    setValues((prev) => ({ ...prev, [editing.id]: v }));
                  } else {
                    setValues((prev) => ({ ...prev, [editing.id]: v }));
                  }
                  setEditing(null);
                }}
              />
            </>
          )}
        </SheetContent>
      </Sheet>

      <FinishDialog
        open={finishOpen}
        onOpenChange={setFinishOpen}
        token={token}
        state={state}
        values={values}
        fields={fields}
        onDone={onDone}
        onReload={onReload}
      />
    </div>
  );
}

function FieldEditor({ field, value, defaultText, onSave }: { field: SignField; value: string; defaultText: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  if (field.type === "SIGNATURE" || field.type === "INITIALS") {
    return <SignatureCreator kind={field.type === "INITIALS" ? "initials" : "signature"} defaultText={defaultText} onAdopt={onSave} />;
  }
  if (field.type === "DROPDOWN") {
    return (
      <div className="grid gap-2 pt-2">
        {field.options.map((o) => (
          <Button key={o} variant={v === o ? "default" : "outline"} className="justify-start" onClick={() => onSave(o)}>
            {o}
          </Button>
        ))}
      </div>
    );
  }
  return (
    <form
      className="space-y-4 pt-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(v.trim());
      }}
    >
      <Input
        autoFocus
        value={v}
        onChange={(e) => setV(e.target.value)}
        type={field.type === "EMAIL" ? "email" : "text"}
        maxLength={field.type === "EMAIL" ? 254 : 200}
        data-testid="field-text-input"
        autoComplete={field.type === "NAME" ? "name" : field.type === "EMAIL" ? "email" : field.type === "COMPANY" ? "organization" : "off"}
      />
      <Button type="submit" className="w-full" size="lg" disabled={field.required && !v.trim()} data-testid="field-save">
        Done
      </Button>
    </form>
  );
}

function FinishDialog({
  open,
  onOpenChange,
  token,
  state,
  values,
  fields,
  onDone,
  onReload,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  token: string;
  state: State;
  values: Record<string, string>;
  fields: SignField[];
  onDone: () => void;
  onReload: () => void;
}) {
  const part11 = state.envelope?.part11;
  const [meaning, setMeaning] = useState<"AUTHORED" | "REVIEWED" | "APPROVED" | "">(state.recipient?.role === "APPROVER" ? "APPROVED" : "");
  const [reauthCode, setReauthCode] = useState("");
  const [reauthSent, setReauthSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const approver = state.recipient?.role === "APPROVER";

  async function submit() {
    setBusy(true);
    try {
      if (part11) {
        await api(token, "/otp/verify", { code: reauthCode, purpose: "reauth" });
      }
      await api(token, "/submit", {
        values: fields.filter((f) => f.type !== "DATE_SIGNED").map((f) => ({ fieldId: f.id, value: values[f.id] ?? "" })),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        meaning: part11 ? meaning || null : null,
      });
      onOpenChange(false);
      onDone();
    } catch (err) {
      toast.error((err as Error).message);
      if ((err as { code?: string }).code === "not_your_turn") onReload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{approver ? "Approve this document?" : "Sign this document?"}</DialogTitle>
          <DialogDescription>
            {approver
              ? "Your approval is recorded with your verified identity, IP address and time."
              : "Your signature is applied, the document moves to the next person, and the final sealed PDF is emailed to everyone."}
          </DialogDescription>
        </DialogHeader>
        {part11 && (
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Meaning of signature</Label>
              <div className="grid grid-cols-3 gap-2">
                {(["AUTHORED", "REVIEWED", "APPROVED"] as const).map((m) => (
                  <Button key={m} type="button" variant={meaning === m ? "default" : "outline"} size="sm" onClick={() => setMeaning(m)}>
                    {m[0] + m.slice(1).toLowerCase()}
                  </Button>
                ))}
              </div>
            </div>
            <div className="space-y-2">
              <Label>Re-authenticate to sign</Label>
              {!reauthSent ? (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={async () => {
                    try {
                      await api(token, "/otp/send");
                      setReauthSent(true);
                    } catch (e) {
                      toast.error((e as Error).message);
                    }
                  }}
                >
                  Email me a signing code
                </Button>
              ) : (
                <Input value={reauthCode} onChange={(e) => setReauthCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" placeholder="6-digit code" />
              )}
            </div>
          </div>
        )}
        <SignerAttachments token={token} />
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Review again
          </Button>
          <Button onClick={submit} disabled={busy || (part11 && (!meaning || reauthCode.length !== 6))} data-testid="confirm-sign">
            {busy ? "Submitting…" : approver ? "Approve" : "Sign and finish"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SignerAttachments({ token }: { token: string }) {
  const [items, setItems] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-2 rounded-xl border border-border bg-raised p-3">
      <div className="text-sm font-medium">Attachments (optional)</div>
      <p className="text-xs text-muted-foreground">Add supporting files the sender asked for. PDF, PNG or JPG, up to 10 MB each.</p>
      {items.map((a) => (
        <div key={a.id} className="flex items-center gap-2 text-xs">
          <Icon name="file" className="size-4 text-primary" /> {a.name}
        </div>
      ))}
      <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-primary">
        <Icon name="upload" className="size-4" /> {busy ? "Uploading…" : "Add a file"}
        <input
          type="file"
          className="hidden"
          accept="application/pdf,image/png,image/jpeg"
          data-testid="signer-attachment-input"
          disabled={busy}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setBusy(true);
            const fd = new FormData();
            fd.set("file", f);
            const res = await fetch(`/api/sign/${token}/attachments`, { method: "POST", body: fd });
            const j = await res.json().catch(() => ({}));
            setBusy(false);
            e.target.value = "";
            if (!res.ok) return toast.error(j.error ?? "Upload failed");
            setItems((x) => [...x, { id: j.id, name: j.name }]);
          }}
        />
      </label>
    </div>
  );
}

function SignerMenu({ token, state, onDone }: { token: string; state: State; onDone: (k: "declined" | "reassigned") => void }) {
  const [mode, setMode] = useState<null | "decline" | "reassign">(null);
  const [reason, setReason] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="ml-auto" data-testid="signer-menu">
            More <Icon name="chevronDown" className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setMode("decline")}>Decline to sign</DropdownMenuItem>
          {!state.envelope?.part11 && <DropdownMenuItem onSelect={() => setMode("reassign")}>Assign to someone else</DropdownMenuItem>}
          {state.document && (
            <DropdownMenuItem onSelect={() => window.open(state.document!.url, "_blank", "noopener")}>Download original PDF</DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={mode !== null} onOpenChange={(o) => !o && setMode(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{mode === "decline" ? "Decline to sign" : "Assign to someone else"}</DialogTitle>
            <DialogDescription>
              {mode === "decline" ? "The sender will see your reason. Nobody else can sign this envelope after you decline." : "They receive a new link, and yours stops working."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {mode === "reassign" && (
              <>
                <Input placeholder="Full name" value={name} onChange={(e) => setName(e.target.value)} />
                <Input placeholder="email@company.com" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </>
            )}
            <Textarea placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} data-testid="decline-reason" />
          </div>
          <DialogFooter>
            <Button
              variant={mode === "decline" ? "destructive" : "default"}
              disabled={busy || reason.trim().length < 3}
              onClick={async () => {
                setBusy(true);
                try {
                  if (mode === "decline") {
                    await api(token, "/decline", { reason });
                    onDone("declined");
                  } else {
                    await api(token, "/reassign", { name, email, reason });
                    onDone("reassigned");
                  }
                  setMode(null);
                } catch (e) {
                  toast.error((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
              data-testid="confirm-decline"
            >
              {mode === "decline" ? "Decline" : "Reassign"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const END_STATES: Record<string, { icon: "check" | "alert" | "x" | "clock" | "refresh"; tone: "ok" | "warn" | "muted"; title: string; body: string }> = {
  completed: { icon: "check", tone: "ok", title: "This document is complete", body: "Everyone has signed. The sealed PDF with its Certificate of Completion was emailed to you." },
  signed_waiting: { icon: "check", tone: "ok", title: "You have signed", body: "We are waiting for the others. Once everyone has signed you will get the sealed PDF by email, and this link will let you download it." },
  voided: { icon: "x", tone: "muted", title: "The sender voided this document", body: "It can no longer be signed. No action is needed from you." },
  declined: { icon: "x", tone: "muted", title: "This document was declined", body: "Someone declined to sign, so it will not be completed. No action is needed from you." },
  expired: { icon: "clock", tone: "warn", title: "This document has expired", body: "The signing deadline passed. Contact the sender if it still needs your signature." },
  link_expired: { icon: "clock", tone: "warn", title: "This link has expired", body: "Ask the sender to resend the request; you will get a fresh link by email." },
  revoked: { icon: "refresh", tone: "warn", title: "This link was replaced", body: "A newer email has the working link. Use the most recent email from the sender." },
  invalid: { icon: "alert", tone: "warn", title: "This link is not valid", body: "Check that you opened the full link from your email. If it still fails, contact the sender." },
  network: { icon: "alert", tone: "warn", title: "We could not reach Xeal", body: "Check your connection and reload the page." },
};

/** A clear screen for every way a signing link can end, with the signed copy when it is ready. */
function EndState({ token, state }: { token: string; state: State }) {
  const key = state.code === "completed" && state.signedByMe && !state.download ? "signed_waiting" : state.code ?? "invalid";
  const s = END_STATES[key] ?? { icon: "alert", tone: "warn", title: state.message ?? "This link cannot be used", body: "If you think this is a mistake, contact the sender." };
  return (
    <Centered>
      <div data-testid="signer-end-state" data-state={key} className="flex flex-col items-center">
        <Icon name={s.icon} className={cn("size-12", s.tone === "ok" ? "text-primary" : s.tone === "warn" ? "text-warning" : "text-muted-foreground")} />
        {state.title && <p className="mt-4 text-sm text-muted-foreground">{state.title}</p>}
        <h1 className="mt-1 text-2xl font-semibold" data-testid="signer-error">
          {s.title}
        </h1>
        <p className="mt-2 max-w-sm text-sm text-muted-foreground">{s.body}</p>
        {state.download && (
          <Button asChild size="lg" className="mt-6 w-full max-w-xs">
            <a href={`/api/download/${token}`} data-testid="signer-download">
              <Icon name="download" className="size-4" /> Download signed copy
            </a>
          </Button>
        )}
        {key === "network" && (
          <Button size="lg" variant="outline" className="mt-6" onClick={() => window.location.reload()}>
            Reload
          </Button>
        )}
      </div>
    </Centered>
  );
}

function DoneScreen({ kind, state, token }: { kind: "signed" | "declined" | "reassigned"; state: State; token: string }) {
  // After the last signature, sealing takes a few seconds; offer the signed copy as soon as it exists.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (kind !== "signed") return;
    let alive = true;
    let tries = 0;
    const tick = async () => {
      tries++;
      const j = await fetch(`/api/sign/${token}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
      if (!alive) return;
      if (j?.download) setReady(true);
      else if (tries < 20) setTimeout(tick, 1500);
    };
    const t = setTimeout(tick, 1500);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [kind, token]);
  return (
    <Centered>
      <Icon name={kind === "signed" ? "check" : kind === "declined" ? "x" : "users"} className={cn("size-12", kind === "signed" ? "text-primary" : "text-muted-foreground")} />
      <h1 className="mt-4 text-2xl font-semibold" data-testid="signer-done">
        {kind === "signed" ? (state.recipient?.role === "APPROVER" ? "Approved" : "Signed. Xeal the deal.") : kind === "declined" ? "You declined" : "Reassigned"}
      </h1>
      <p className="mt-2 max-w-sm text-sm text-muted-foreground">
        {kind === "signed"
          ? ready
            ? "Everyone has signed. Download the sealed PDF below; it is also on its way by email."
            : "Once everyone has signed, you will get the sealed PDF and its Certificate of Completion by email."
          : kind === "declined"
            ? "The sender has been notified. Nobody else can sign this document now."
            : "We sent the new person a link. Your link no longer works."}
      </p>
      {ready && (
        <Button asChild size="lg" className="mt-6 w-full max-w-xs">
          <a href={`/api/download/${token}`} data-testid="signer-download">
            <Icon name="download" className="size-4" /> Download signed copy
          </a>
        </Button>
      )}
    </Centered>
  );
}
