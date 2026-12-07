"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/app/icons";

/** The ⋯ menu on a document row: file it into a folder (works for drafts too). */
export function MoveToFolderMenu({ envelopeId, title, folderId, folders }: { envelopeId: string; title: string; folderId: string | null; folders: { id: string; name: string }[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const move = async (value: string) => {
    const target = value || null;
    if (target === folderId) return;
    setBusy(true);
    const res = await fetch(`/api/envelopes/${envelopeId}/organize`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ folderId: target }) });
    setBusy(false);
    if (!res.ok) return toast.error((await res.json().catch(() => ({}))).error ?? "Could not move it");
    toast.success(target ? `Moved to ${folders.find((f) => f.id === target)?.name ?? "folder"}` : "Removed from its folder");
    router.refresh();
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" disabled={busy} aria-label={`More actions for ${title}`} data-testid={`row-menu-${envelopeId}`}>
          <Icon name="more" className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="flex items-center gap-2">
          <Icon name="folder" className="size-4" /> Move to folder
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {folders.length === 0 ? (
          <p className="px-2 py-1.5 text-sm text-muted-foreground">No folders yet. Create them in Settings → Organization → Folders.</p>
        ) : (
          <DropdownMenuRadioGroup value={folderId ?? ""} onValueChange={move}>
            {folders.map((f) => (
              <DropdownMenuRadioItem key={f.id} value={f.id} data-testid={`move-to-${f.id}`}>
                {f.name}
              </DropdownMenuRadioItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuRadioItem value="" data-testid="move-to-none">
              No folder
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
