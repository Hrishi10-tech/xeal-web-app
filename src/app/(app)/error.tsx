"use client";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/app/icons";

/** Error state for app pages: never a blank screen. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-card border border-destructive/40 bg-surface px-6 py-12 text-center" role="alert" data-testid="page-error">
      <Icon name="alert" className="size-8 text-destructive" />
      <h1 className="text-lg font-semibold">Something went wrong</h1>
      <p className="text-sm text-muted-foreground">This page could not load. Your documents are safe. Try again, and if it keeps happening, contact your admin.</p>
      {error.digest && <p className="font-mono text-xs text-muted-foreground">Reference: {error.digest}</p>}
      <Button className="mt-2 min-h-11" onClick={reset}>
        <Icon name="refresh" className="size-4" /> Try again
      </Button>
    </div>
  );
}
