"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { LocalTime } from "@/components/app/local-time";
import { ConfirmDialog } from "@/components/app/dialogs";
import { Icon } from "@/components/app/icons";

export function ProfileForm({ name }: { name: string }) {
  const router = useRouter();
  const [v, setV] = useState(name);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const { error } = await authClient.updateUser({ name: v.trim() });
        setBusy(false);
        if (error) return toast.error(error.message ?? "Could not save");
        toast.success("Name updated");
        router.refresh();
      }}
    >
      <Label htmlFor="profile-name">Your name</Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input id="profile-name" value={v} onChange={(e) => setV(e.target.value)} maxLength={100} required autoComplete="name" />
        <Button type="submit" className="min-h-11" disabled={busy || !v.trim() || v.trim() === name} data-testid="save-profile">
          Save
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">Shown to recipients as the sender, and on the Certificate of Completion.</p>
    </form>
  );
}

export function ChangePasswordForm() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [revokeOthers, setRevokeOthers] = useState(true);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const { error } = await authClient.changePassword({ currentPassword: current, newPassword: next, revokeOtherSessions: revokeOthers });
        setBusy(false);
        if (error) return toast.error(error.message ?? "Could not change the password");
        setCurrent("");
        setNext("");
        toast.success(revokeOthers ? "Password changed. Other devices were signed out." : "Password changed");
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="pw-current">Current password</Label>
        <Input id="pw-current" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="pw-new">New password</Label>
        <Input id="pw-new" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" minLength={10} required />
        <p className="text-xs text-muted-foreground">At least 10 characters.</p>
      </div>
      <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
        Sign out my other devices
        <Switch checked={revokeOthers} onCheckedChange={setRevokeOthers} aria-label="Sign out other devices" />
      </label>
      <Button type="submit" className="min-h-11" disabled={busy || next.length < 10 || !current} data-testid="change-password">
        Change password
      </Button>
    </form>
  );
}

interface SessionRow {
  id: string;
  token: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdAt: string | Date;
  updatedAt: string | Date;
}

function describeAgent(ua?: string | null) {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

export function SessionsList({ currentSessionId }: { currentSessionId: string }) {
  const [items, setItems] = useState<SessionRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let alive = true;
    authClient.listSessions().then(({ data, error }) => {
      if (!alive) return;
      if (error) setError(error.message ?? "Could not load sessions");
      else setItems((data ?? []) as SessionRow[]);
    });
    return () => {
      alive = false;
    };
  }, [version]);

  if (error) return <p className="text-sm text-destructive" role="alert">{error}</p>;
  if (!items) return <p className="text-sm text-muted-foreground" aria-busy="true">Loading sessions…</p>;
  const others = items.filter((s) => s.id !== currentSessionId);
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-border rounded-xl border border-border" data-testid="sessions-list">
        {items.map((s) => (
          <li key={s.id} className="flex items-center gap-3 p-3 text-sm">
            <Icon name="phone" className="size-4 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="font-medium">
                {describeAgent(s.userAgent)} {s.id === currentSessionId && <span className="text-xs text-primary">· this device</span>}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                {s.ipAddress ?? "unknown IP"} · active <LocalTime iso={new Date(s.updatedAt).toISOString()} mode="relative" />
              </div>
            </div>
            {s.id !== currentSessionId && (
              <Button
                variant="ghost"
                size="sm"
                className="min-h-11"
                onClick={async () => {
                  const { error } = await authClient.revokeSession({ token: s.token });
                  if (error) return toast.error(error.message ?? "Could not sign out that device");
                  toast.success("Device signed out");
                  setVersion((v) => v + 1);
                }}
              >
                Sign out
              </Button>
            )}
          </li>
        ))}
      </ul>
      {others.length > 0 && (
        <Button variant="outline" className="min-h-11" onClick={() => setConfirmAll(true)}>
          Sign out all other devices
        </Button>
      )}
      <ConfirmDialog
        open={confirmAll}
        onOpenChange={setConfirmAll}
        title="Sign out all other devices?"
        description={`${others.length} other session${others.length === 1 ? "" : "s"} will need to sign in again.`}
        confirmLabel="Sign them out"
        onConfirm={async () => {
          const { error } = await authClient.revokeOtherSessions();
          if (error) {
            toast.error(error.message ?? "Could not sign out other devices");
            return;
          }
          toast.success("Other devices signed out");
          setVersion((v) => v + 1);
        }}
      />
    </div>
  );
}
