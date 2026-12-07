"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Wordmark } from "@/components/brand/wordmark";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";
import { Icon } from "@/components/app/icons";

const NAV = [
  { href: "/dashboard", label: "Documents", icon: "inbox" as const },
  { href: "/templates", label: "Templates", icon: "template" as const },
  { href: "/settings", label: "Settings", icon: "settings" as const },
];
const APPROVALS = { href: "/approvals", label: "Approvals" };

export function AppHeader({
  user,
  org,
  orgs,
  approvalsWaiting = 0,
  superAdmin = false,
}: {
  user: { name: string; email: string };
  org: { id: string; name: string; role: string };
  orgs: { id: string; name: string }[];
  /** Documents waiting for this person's approval. */
  approvalsWaiting?: number;
  superAdmin?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  return (
    <>
      <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4">
          <Link href="/dashboard" aria-label="Xeal dashboard" className="shrink-0">
            <Wordmark height={28} />
          </Link>
          <nav className="ml-4 hidden items-center gap-1 md:flex" aria-label="Main">
            {[NAV[0], NAV[1], APPROVALS, NAV[2]].map((n) => {
              const active = pathname === n.href || pathname.startsWith(n.href + "/");
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  className={cn(
                    "rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground",
                    active && "bg-raised text-primary",
                  )}
                  aria-current={active ? "page" : undefined}
                >
                  {n.label}
                  {n.href === APPROVALS.href && approvalsWaiting > 0 && (
                    <span className="ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-warning px-1.5 text-xs text-background" data-testid="approvals-count">
                      {approvalsWaiting}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <Button asChild size="sm" className="hidden sm:inline-flex">
              <Link href="/envelopes/new">
                <Icon name="plus" className="size-4" /> New
              </Link>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  className="flex size-10 items-center justify-center rounded-full border border-border bg-raised text-sm font-semibold text-foreground hover:border-primary"
                  aria-label="Account menu"
                >
                  {user.name.slice(0, 1).toUpperCase()}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel>
                  <div className="truncate text-sm">{user.name}</div>
                  <div className="truncate text-xs font-normal text-muted-foreground">{user.email}</div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Organization</DropdownMenuLabel>
                {orgs.map((o) => (
                  <DropdownMenuItem
                    key={o.id}
                    onSelect={async () => {
                      await fetch("/api/org/switch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId: o.id }) });
                      router.refresh();
                    }}
                  >
                    <span className={cn("truncate", o.id === org.id && "text-primary")}>{o.name}</span>
                    {o.id === org.id && <Icon name="check" className="ml-auto size-4 text-primary" />}
                  </DropdownMenuItem>
                ))}
                {superAdmin && (
                  <DropdownMenuItem asChild>
                    <Link href="/admin" data-testid="super-admin-console">
                      All organizations (Super Admin)
                    </Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href="/approvals">
                    Approvals{approvalsWaiting > 0 ? ` (${approvalsWaiting})` : ""}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/settings">Settings</Link>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={async () => {
                    await authClient.signOut();
                    router.push("/login");
                    router.refresh();
                  }}
                >
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>
      {/* Mobile bottom navigation */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
        aria-label="Mobile"
      >
        {[NAV[0], { href: "/envelopes/new", label: "New", icon: "plus" as const }, NAV[1], NAV[2]].map((n) => {
          const active = pathname === n.href || pathname.startsWith(n.href + "/");
          return (
            <Link
              key={n.href}
              href={n.href}
              className={cn("flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium text-muted-foreground", active && "text-primary")}
            >
              <Icon name={n.icon} className="size-5" />
              {n.label}
            </Link>
          );
        })}
      </nav>
    </>
  );
}
