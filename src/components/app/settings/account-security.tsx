"use client";

import { useState } from "react";
import QRCode from "qrcode";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function AccountSecurity({ twoFactorEnabled, hasPassword }: { twoFactorEnabled: boolean; hasPassword: boolean }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [setup, setSetup] = useState<{ qr: string; uri: string; backupCodes: string[] } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  if (!hasPassword) {
    return <p className="text-sm text-muted-foreground">You sign in with Google. Two-factor is managed by your Google account.</p>;
  }

  if (twoFactorEnabled) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-primary">Two-factor authentication is on.</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input type="password" placeholder="Current password" value={password} onChange={(e) => setPassword(e.target.value)} className="sm:max-w-xs" />
          <Button
            variant="destructive"
            disabled={!password || busy}
            onClick={async () => {
              setBusy(true);
              const { error } = await authClient.twoFactor.disable({ password });
              setBusy(false);
              if (error) return toast.error(error.message ?? "Could not disable");
              toast.success("Two-factor turned off");
              router.refresh();
            }}
          >
            Turn off
          </Button>
        </div>
      </div>
    );
  }

  if (setup) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">Scan with an authenticator app (1Password, Google Authenticator, Authy), then enter the 6-digit code.</p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={setup.qr} alt="TOTP QR code" className="size-44 rounded-xl bg-white p-2" />
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">Can’t scan? Show setup key</summary>
          <code className="mt-2 block break-all">{setup.uri}</code>
        </details>
        <div className="rounded-xl border border-border bg-raised p-3">
          <div className="text-sm font-medium">Backup codes</div>
          <p className="text-xs text-muted-foreground">Store these somewhere safe. Each works once.</p>
          <div className="mt-2 grid grid-cols-2 gap-1 font-mono text-xs">
            {setup.backupCodes.map((c) => (
              <span key={c}>{c}</span>
            ))}
          </div>
        </div>
        <div className="flex gap-2">
          <Input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" placeholder="123456" className="max-w-[10rem] text-center tracking-widest" />
          <Button
            disabled={code.length !== 6 || busy}
            onClick={async () => {
              setBusy(true);
              const { error } = await authClient.twoFactor.verifyTotp({ code });
              setBusy(false);
              if (error) return toast.error(error.message ?? "Invalid code");
              toast.success("Two-factor is on");
              setSetup(null);
              router.refresh();
            }}
          >
            Confirm
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Protect your account with a time-based code from an authenticator app.</p>
      <div className="space-y-2">
        <Label htmlFor="pw-2fa">Confirm your password</Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input id="pw-2fa" type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="sm:max-w-xs" />
          <Button
            disabled={!password || busy}
            onClick={async () => {
              setBusy(true);
              const { data, error } = await authClient.twoFactor.enable({ password });
              setBusy(false);
              if (error || !data) return toast.error(error?.message ?? "Could not start setup");
              if (!("totpURI" in data)) return toast.error("Authenticator setup is not available");
              const qr = await QRCode.toDataURL(data.totpURI, { margin: 1, width: 360 });
              setSetup({ qr, uri: data.totpURI, backupCodes: data.backupCodes });
              setPassword("");
            }}
          >
            Set up two-factor
          </Button>
        </div>
      </div>
    </div>
  );
}
