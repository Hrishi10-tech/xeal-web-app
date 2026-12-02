"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/** CSP frame-ancestors allowlist for embedded signing (/embed). Empty = embedding disabled. */
export function EmbedOrigins({ origins }: { origins: string[] }) {
  const router = useRouter();
  const [text, setText] = useState(origins.join("\n"));
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-2">
      <Label htmlFor="embed-origins">Sites allowed to embed signing</Label>
      <Textarea id="embed-origins" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="https://app.example.com" className="font-mono text-xs" />
      <p className="text-xs text-muted-foreground">One origin per line. Embedded signing pages can be framed only by these sites; leave empty to block all embedding.</p>
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const res = await fetch("/api/org", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ embedAllowedOrigins: text.split(/\s+/).filter(Boolean) }) });
          setBusy(false);
          const j = await res.json().catch(() => ({}));
          if (!res.ok) return toast.error(j.error ?? "Could not save");
          toast.success("Embed allowlist saved");
          router.refresh();
        }}
      >
        Save allowlist
      </Button>
    </div>
  );
}
