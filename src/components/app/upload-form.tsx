"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/app/icons";
import { cn } from "@/lib/utils";

export function UploadForm({ maxMb }: { maxMb: number }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<"send" | "self">("send");
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);

  const pick = (f: File | undefined | null) => {
    if (!f) return;
    if (f.size > maxMb * 1024 * 1024) {
      toast.error(`Files must be under ${maxMb} MB`);
      return;
    }
    setFile(f);
  };

  async function upload() {
    if (!file) return;
    setBusy(true);
    const fd = new FormData();
    fd.set("file", file);
    fd.set("selfSign", String(mode === "self"));
    const res = await fetch("/api/envelopes", { method: "POST", body: fd });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      toast.error(j.error ?? "Upload failed");
      return;
    }
    router.push(`/envelopes/${j.id}/edit`);
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2">
        {(
          [
            { id: "send", title: "Send for signature", body: "Add people, set the order, place fields.", icon: "send" },
            { id: "self", title: "Sign it myself", body: "Fill and sign a document on your own.", icon: "pen" },
          ] as const
        ).map((o) => (
          <button
            key={o.id}
            onClick={() => setMode(o.id)}
            data-testid={`mode-${o.id}`}
            className={cn(
              "flex items-start gap-3 rounded-card border bg-surface p-4 text-left transition-colors",
              mode === o.id ? "border-primary" : "border-border hover:border-muted-foreground/40",
            )}
            aria-pressed={mode === o.id}
          >
            <Icon name={o.icon} className={cn("mt-0.5 size-5", mode === o.id ? "text-primary" : "text-muted-foreground")} />
            <span>
              <span className="block font-medium">{o.title}</span>
              <span className="block text-sm text-muted-foreground">{o.body}</span>
            </span>
          </button>
        ))}
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          pick(e.dataTransfer.files?.[0]);
        }}
        onClick={() => input.current?.click()}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-3 rounded-card border border-dashed bg-surface px-6 py-14 text-center transition-colors",
          over ? "border-primary bg-primary/5" : "border-border hover:border-muted-foreground/50",
        )}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
      >
        <Icon name="upload" className="size-8 text-primary" />
        {file ? (
          <>
            <div className="font-medium">{file.name}</div>
            <div className="text-sm text-muted-foreground">{(file.size / 1024 / 1024).toFixed(2)} MB · tap to change</div>
          </>
        ) : (
          <>
            <div className="font-medium">Drop a PDF here or tap to choose</div>
            <div className="text-sm text-muted-foreground">PDF or DOCX, up to {maxMb} MB</div>
          </>
        )}
        <input
          ref={input}
          type="file"
          accept="application/pdf,.pdf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          className="hidden"
          data-testid="file-input"
          onChange={(e) => pick(e.target.files?.[0])}
        />
      </div>

      <div className="flex justify-end">
        <Button size="lg" onClick={upload} disabled={!file || busy} data-testid="upload-continue">
          {busy ? "Uploading…" : "Continue"} <Icon name="arrowRight" className="size-4" />
        </Button>
      </div>
    </div>
  );
}
