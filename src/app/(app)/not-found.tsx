import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/app/icons";

export default function NotFound() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-card border border-border bg-surface px-6 py-12 text-center">
      <Icon name="search" className="size-8 text-muted-foreground" />
      <h1 className="text-lg font-semibold">Not found</h1>
      <p className="text-sm text-muted-foreground">It may have been deleted, or you may not have access to it.</p>
      <Button asChild className="mt-2 min-h-11">
        <Link href="/dashboard">Back to documents</Link>
      </Button>
    </div>
  );
}
