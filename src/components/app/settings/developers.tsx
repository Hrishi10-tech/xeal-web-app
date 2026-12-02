"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Icon } from "@/components/app/icons";
import { LocalTime } from "@/components/app/local-time";

export interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}
export interface WebhookRow {
  id: string;
  url: string;
  events: string[];
  active: boolean;
}

const EVENTS = ["envelope.sent", "envelope.viewed", "envelope.signed", "envelope.completed", "envelope.declined", "envelope.voided", "envelope.expired"];

async function call(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? "Request failed");
  return j;
}

function Secret({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-2 rounded-xl border border-primary/50 bg-raised p-3">
      <div className="text-sm font-medium text-primary">{label}. Copy it now: it will not be shown again.</div>
      <div className="flex gap-2">
        <Input readOnly value={value} className="h-11 md:h-9 font-mono text-xs" />
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            void navigator.clipboard.writeText(value);
            toast.success("Copied");
          }}
        >
          Copy
        </Button>
      </div>
    </div>
  );
}

interface DeliveryRow {
  id: string;
  event: string;
  attempts: number;
  lastStatus: number | null;
  lastError: string | null;
  deliveredAt: string | null;
  createdAt: string;
}

function WebhookDeliveries({ webhookId }: { webhookId: string }) {
  const [items, setItems] = useState<DeliveryRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let alive = true;
    fetch(`/api/org/webhooks/${webhookId}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? "Could not load deliveries");
        return j;
      })
      .then((j) => alive && setItems(j.deliveries))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [webhookId, version]);
  if (error) return <p className="px-3 pb-3 text-xs text-destructive" role="alert">{error}</p>;
  if (!items) return <p className="px-3 pb-3 text-xs text-muted-foreground" aria-busy="true">Loading deliveries…</p>;
  if (items.length === 0) return <p className="px-3 pb-3 text-xs text-muted-foreground">No deliveries yet.</p>;
  return (
    <ul className="divide-y divide-border border-t border-border" data-testid={`webhook-deliveries-${webhookId}`}>
      {items.map((d) => (
        <li key={d.id} className="flex items-center gap-3 px-3 py-2 text-xs" data-delivered={Boolean(d.deliveredAt)}>
          <span className={`size-2 shrink-0 rounded-full ${d.deliveredAt ? "bg-primary" : d.lastError ? "bg-destructive" : "bg-muted-foreground"}`} aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="font-mono">{d.event}</div>
            <div className="text-muted-foreground">
              {d.deliveredAt ? `Delivered (HTTP ${d.lastStatus})` : d.lastError ? `${d.lastError} · ${d.attempts} attempt${d.attempts === 1 ? "" : "s"}` : "Pending"} · <LocalTime iso={d.createdAt} mode="relative" />
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="min-h-11"
            onClick={async () => {
              try {
                await call(`/api/org/webhooks/${webhookId}/deliveries/${d.id}/redeliver`, "POST");
                toast.success("Redelivery queued");
                setVersion((v) => v + 1);
              } catch (e) {
                toast.error((e as Error).message);
              }
            }}
          >
            Redeliver
          </Button>
        </li>
      ))}
    </ul>
  );
}

export function Developers({ apiKeys, webhooks, apiBase }: { apiKeys: ApiKeyRow[]; webhooks: WebhookRow[]; apiBase: string }) {
  const router = useRouter();
  const [keyName, setKeyName] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const [hookUrl, setHookUrl] = useState("");
  const [hookEvents, setHookEvents] = useState<string[]>([]);
  const [newSecret, setNewSecret] = useState<string | null>(null);
  const [openLog, setOpenLog] = useState<string | null>(null);

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">API keys</h3>
        {newKey && <Secret label="New API key" value={newKey} />}
        <ul className="divide-y divide-border rounded-xl border border-border">
          {apiKeys.length === 0 && <li className="p-3 text-sm text-muted-foreground">No keys yet.</li>}
          {apiKeys.map((k) => (
            <li key={k.id} className="flex items-center gap-3 p-3 text-sm">
              <div className="min-w-0 flex-1">
                <div className="font-medium">{k.name}</div>
                <div className="font-mono text-xs text-muted-foreground">
                  xeal_{k.prefix}_… · last used {k.lastUsedAt ? <LocalTime iso={k.lastUsedAt} mode="relative" /> : "never"}
                </div>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  try {
                    await call(`/api/org/api-keys/${k.id}`, "DELETE");
                    toast.success("Key revoked");
                    router.refresh();
                  } catch (e) {
                    toast.error((e as Error).message);
                  }
                }}
              >
                Revoke
              </Button>
            </li>
          ))}
        </ul>
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const j = await call("/api/org/api-keys", "POST", { name: keyName });
              setNewKey(j.key);
              setKeyName("");
              router.refresh();
            } catch (err) {
              toast.error((err as Error).message);
            }
          }}
        >
          <Input placeholder="Key name, e.g. CRM integration" value={keyName} onChange={(e) => setKeyName(e.target.value)} required maxLength={60} />
          <Button type="submit">
            <Icon name="key" className="size-4" /> Create key
          </Button>
        </form>
        <pre className="overflow-x-auto rounded-xl border border-border bg-raised p-3 text-xs text-muted-foreground">{`curl -H "Authorization: Bearer xeal_…" ${apiBase}/api/v1/envelopes

curl -X POST -H "Authorization: Bearer xeal_…" \\
  -F file=@contract.pdf \\
  -F 'data={"title":"Contract","routing":"SEQUENTIAL","send":true,
    "recipients":[{"key":"a","name":"Ada","email":"ada@example.com","role":"SIGNER","routingOrder":1}],
    "fields":[{"recipientKey":"a","type":"SIGNATURE","page":0,"x":0.1,"y":0.8,"w":0.3,"h":0.06,"required":true}]}' \\
  ${apiBase}/api/v1/envelopes`}</pre>
      </div>

      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Webhooks</h3>
        {newSecret && <Secret label="Webhook signing secret" value={newSecret} />}
        <ul className="divide-y divide-border rounded-xl border border-border">
          {webhooks.length === 0 && <li className="p-3 text-sm text-muted-foreground">No webhooks yet.</li>}
          {webhooks.map((w) => (
            <li key={w.id} className="text-sm">
              <div className="flex items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-mono text-xs">{w.url}</div>
                  <div className="text-xs text-muted-foreground">{w.events.length ? w.events.join(", ") : "All events"}</div>
                </div>
                <Button variant="ghost" size="sm" className="min-h-11" aria-expanded={openLog === w.id} onClick={() => setOpenLog((o) => (o === w.id ? null : w.id))} data-testid={`webhook-log-${w.id}`}>
                  Deliveries
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="min-h-11"
                  onClick={async () => {
                    try {
                      await call(`/api/org/webhooks/${w.id}`, "DELETE");
                      router.refresh();
                    } catch (e) {
                      toast.error((e as Error).message);
                    }
                  }}
                >
                  Delete
                </Button>
              </div>
              {openLog === w.id && <WebhookDeliveries webhookId={w.id} />}
            </li>
          ))}
        </ul>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const j = await call("/api/org/webhooks", "POST", { url: hookUrl, events: hookEvents });
              setNewSecret(j.secret);
              setHookUrl("");
              setHookEvents([]);
              router.refresh();
            } catch (err) {
              toast.error((err as Error).message);
            }
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="hook-url">Endpoint URL (https)</Label>
            <Input id="hook-url" type="url" placeholder="https://example.com/xeal-webhook" value={hookUrl} onChange={(e) => setHookUrl(e.target.value)} required />
          </div>
          <div className="flex flex-wrap gap-2">
            {EVENTS.map((ev) => (
              <button
                type="button"
                key={ev}
                onClick={() => setHookEvents((s) => (s.includes(ev) ? s.filter((x) => x !== ev) : [...s, ev]))}
                className={`rounded-full border px-3 py-1 text-xs ${hookEvents.includes(ev) ? "border-primary text-primary" : "border-border text-muted-foreground"}`}
              >
                {ev}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            None selected = all events. Each delivery is signed: header <code>Xeal-Signature: t=&lt;unix&gt;,v1=&lt;hex&gt;</code> where v1 = HMAC-SHA256(secret, &quot;t.body&quot;). Failed deliveries retry with exponential backoff.
          </p>
          <Button type="submit">Add webhook</Button>
        </form>
      </div>
    </div>
  );
}
