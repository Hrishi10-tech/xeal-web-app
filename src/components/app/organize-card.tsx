"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Icon } from "@/components/app/icons";

export function OrganizeCard({
  envelopeId,
  folderId,
  tags,
  folders,
  canManage,
}: {
  envelopeId: string;
  folderId: string | null;
  tags: string[];
  folders: { id: string; name: string }[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [tagText, setTagText] = useState(tags.join(", "));
  const [newFolder, setNewFolder] = useState("");
  const patch = async (body: unknown) => {
    const res = await fetch(`/api/envelopes/${envelopeId}/organize`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Could not save");
    router.refresh();
  };
  return (
    <div className="rounded-card border border-border bg-surface p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <Icon name="folder" className="size-4" /> Organize
      </h2>
      <div className="mt-3 space-y-3">
        <select
          className="h-10 w-full rounded-lg border border-input bg-input/30 px-3 text-sm"
          value={folderId ?? ""}
          disabled={!canManage}
          onChange={(e) => patch({ folderId: e.target.value || null }).catch((err) => toast.error(err.message))}
          aria-label="Folder"
        >
          <option value="">No folder</option>
          {folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        {canManage && (
          <form
            className="flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await fetch("/api/folders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: newFolder }) });
              const j = await res.json().catch(() => ({}));
              if (!res.ok) return toast.error(j.error ?? "Could not create folder");
              setNewFolder("");
              await patch({ folderId: j.id });
            }}
          >
            <Input className="h-11 md:h-9" aria-label="New folder name" placeholder="New folder" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} maxLength={60} required />
            <Button size="sm" variant="outline" type="submit">
              Add
            </Button>
          </form>
        )}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const list = tagText.split(/[,\s]+/).map((t) => t.trim().replace(/^#/, "")).filter(Boolean);
            patch({ tags: list }).then(() => toast.success("Tags saved"), (err) => toast.error(err.message));
          }}
        >
          <Input className="h-11 md:h-9" aria-label="Tags" placeholder="tags, comma separated" value={tagText} onChange={(e) => setTagText(e.target.value)} disabled={!canManage} />
          {canManage && (
            <Button size="sm" variant="outline" type="submit">
              Save
            </Button>
          )}
        </form>
      </div>
    </div>
  );
}
