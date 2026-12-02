"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/app/icons";
import { LocalTime } from "@/components/app/local-time";
import { cn } from "@/lib/utils";

interface Result {
  sha256: string;
  verdict: "authentic" | "valid_seal_no_record" | "tampered" | "authentic_unsealed" | "unknown";
  record: null | { envelopeId: string; title: string; organization: string; completedAt: string; signers: number; auditChainValid: boolean; auditEvents: number };
  seal: {
    hasSeal: boolean;
    signatureValid: boolean;
    coversWholeFile: boolean;
    digestMatches: boolean;
    timestamped: boolean;
    sealedByThisInstance: boolean;
    signingTime?: string;
    signer?: { subject: string; issuer: string; fingerprint: string; selfSigned: boolean };
    error?: string;
  };
}

const VERDICT = {
  authentic: { title: "Authentic and unmodified", body: "This file matches our record, and its digital seal is intact.", icon: "shield", cls: "border-primary text-primary" },
  tampered: { title: "Modified after sealing", body: "This file has a seal, but its contents changed after it was sealed. Do not rely on it.", icon: "alert", cls: "border-destructive text-destructive" },
  valid_seal_no_record: { title: "Valid Xeal seal", body: "The seal is intact and was made by a trusted Xeal certificate, but this server has no record of the file. It may come from another Xeal deployment.", icon: "shield", cls: "border-primary text-primary" },
  authentic_unsealed: { title: "Matches our record, but has no seal", body: "The hash matches a completed envelope, but the file carries no digital seal.", icon: "alert", cls: "border-warning text-warning" },
  unknown: { title: "No matching record", body: "We have no completed envelope with this exact file. It may have been altered, or it was not sealed by Xeal.", icon: "alert", cls: "border-warning text-warning" },
} as const;

function Row({ ok, label }: { ok: boolean; label: string }) {
  return (
    <li className="flex items-center gap-2 text-sm">
      <Icon name={ok ? "check" : "x"} className={cn("size-4", ok ? "text-primary" : "text-destructive")} />
      {label}
    </li>
  );
}

export function VerifyForm() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-6">
      <label className="flex cursor-pointer flex-col items-center gap-3 rounded-card border border-dashed border-border bg-surface px-6 py-12 text-center hover:border-muted-foreground/50">
        <Icon name="shield" className="size-8 text-primary" />
        <span className="font-medium">{busy ? "Checking…" : "Choose a signed PDF"}</span>
        <span className="text-sm text-muted-foreground">The file is hashed and checked. It is not stored.</span>
        <input
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          data-testid="verify-input"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setBusy(true);
            setError(null);
            setResult(null);
            const fd = new FormData();
            fd.set("file", f);
            const res = await fetch("/api/verify", { method: "POST", body: fd });
            const j = await res.json().catch(() => ({}));
            setBusy(false);
            if (!res.ok) return setError(j.error ?? "Could not check this file");
            setResult(j);
            e.target.value = "";
          }}
        />
      </label>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {result && (
        <div className="space-y-4" data-testid="verify-result" data-verdict={result.verdict}>
          <div className={cn("flex items-start gap-3 rounded-card border bg-surface p-5", VERDICT[result.verdict].cls)}>
            <Icon name={VERDICT[result.verdict].icon} className="mt-0.5 size-6 shrink-0" />
            <div>
              <div className="font-semibold">{VERDICT[result.verdict].title}</div>
              <p className="mt-1 text-sm text-muted-foreground">{VERDICT[result.verdict].body}</p>
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-card border border-border bg-surface p-5">
              <h2 className="text-sm font-semibold">Seal</h2>
              <ul className="mt-3 space-y-2">
                <Row ok={result.seal.hasSeal} label="Digital seal present" />
                <Row ok={result.seal.signatureValid} label="Signature cryptographically valid" />
                <Row ok={result.seal.coversWholeFile} label="No bytes changed or added after sealing" />
                <Row ok={result.seal.sealedByThisInstance} label="Sealed by a trusted Xeal certificate" />
                <Row ok={result.seal.timestamped} label="Trusted timestamp (RFC 3161)" />
              </ul>
              {result.seal.signer && (
                <p className="mt-3 text-xs text-muted-foreground">
                  Certificate: {result.seal.signer.subject} · issued by {result.seal.signer.issuer}
                  {result.seal.signer.selfSigned ? " (self-signed)" : ""}
                </p>
              )}
            </div>
            <div className="rounded-card border border-border bg-surface p-5">
              <h2 className="text-sm font-semibold">Record</h2>
              {result.record ? (
                <dl className="mt-3 space-y-2 text-sm">
                  <div>
                    <dt className="text-muted-foreground">Document</dt>
                    <dd>{result.record.title}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Organization</dt>
                    <dd>{result.record.organization}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Completed</dt>
                    <dd>
                      <LocalTime iso={result.record.completedAt} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Audit trail</dt>
                    <dd className={result.record.auditChainValid ? "text-primary" : "text-destructive"}>
                      {result.record.auditChainValid ? `Intact (${result.record.auditEvents} events)` : "Broken"}
                    </dd>
                  </div>
                </dl>
              ) : (
                <p className="mt-3 text-sm text-muted-foreground">No envelope on record with this hash.</p>
              )}
              <p className="mt-3 break-all font-mono text-[11px] text-muted-foreground">SHA-256 {result.sha256}</p>
            </div>
          </div>
          <Button variant="outline" onClick={() => setResult(null)}>
            Check another file
          </Button>
        </div>
      )}
    </div>
  );
}
