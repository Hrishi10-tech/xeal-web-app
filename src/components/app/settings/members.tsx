"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/app/icons";
import { assignableRoles, ORG_ROLES, ROLE_DESCRIPTION, ROLE_LABEL, type Role } from "@/lib/roles";

interface Member {
  id: string;
  role: Role;
  user: { id: string; name: string; email: string; twoFactorEnabled: boolean | null };
}

async function call(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? "Request failed");
  return j;
}

export function Members({ members, myRole, myUserId }: { members: Member[]; myRole: Role; myUserId: string }) {
  const router = useRouter();
  const grantable = assignableRoles(myRole);
  const canManage = grantable.length > 0;
  // A Super Admin's membership is set in the database only.
  const touchable = (target: Role) => target !== "SUPER_ADMIN" && grantable.includes(target);

  return (
    <div className="space-y-4">
      <ul className="divide-y divide-border rounded-xl border border-border">
        {members.map((m) => (
          <li key={m.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">
                {m.user.name} {m.user.id === myUserId && <span className="text-xs text-muted-foreground">(you)</span>}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                {m.user.email}
                {m.user.twoFactorEnabled ? " · 2FA on" : ""}
              </div>
            </div>
            {canManage && touchable(m.role) ? (
              <div className="flex items-center gap-2">
                <select
                  className="h-11 md:h-9 rounded-lg border border-input bg-input/30 px-2 text-sm"
                  value={m.role}
                  onChange={async (e) => {
                    try {
                      await call(`/api/org/members/${m.id}`, "PATCH", { role: e.target.value });
                      toast.success("Role updated");
                      router.refresh();
                    } catch (err) {
                      toast.error((err as Error).message);
                    }
                  }}
                  aria-label={`Role for ${m.user.name}`}
                >
                  {grantable.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </option>
                  ))}
                </select>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${m.user.name}`}
                  onClick={async () => {
                    try {
                      await call(`/api/org/members/${m.id}`, "DELETE");
                      toast.success("Removed");
                      router.refresh();
                    } catch (err) {
                      toast.error((err as Error).message);
                    }
                  }}
                >
                  <Icon name="trash" className="size-4" />
                </Button>
              </div>
            ) : (
              <span className="text-xs text-muted-foreground">{ROLE_LABEL[m.role]}</span>
            )}
          </li>
        ))}
      </ul>
      <ul className="space-y-1 text-xs text-muted-foreground">
        {ORG_ROLES.map((r) => (
          <li key={r}>
            <span className="text-foreground">{ROLE_LABEL[r]}:</span> {ROLE_DESCRIPTION[r]}
          </li>
        ))}
        <li>
          <span className="text-foreground">{ROLE_LABEL.SUPER_ADMIN}:</span> every organization on this Xeal server (set in the database or by the server, not here)
        </li>
      </ul>
    </div>
  );
}
