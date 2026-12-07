"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Icon } from "@/components/app/icons";
import { LocalTime } from "@/components/app/local-time";
import { ROLE_LABEL, type OrgRoleName } from "@/lib/roles";

/** Opens an organization as a Super Admin (logged), then goes to its documents. */
export function OpenOrgButton({ orgId, label = "Open" }: { orgId: string; label?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      data-testid={`open-org-${orgId}`}
      onClick={async () => {
        setBusy(true);
        const res = await fetch("/api/org/switch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orgId }) });
        setBusy(false);
        if (!res.ok) return toast.error((await res.json().catch(() => ({}))).error ?? "Could not open it");
        router.push("/dashboard");
        router.refresh();
      }}
    >
      {label}
    </Button>
  );
}

export type AdminOrg = {
  id: string;
  name: string;
  createdAt: string;
  admins: number;
  managers: number;
  members: number;
  documents: number;
  folders: number;
  awaiting: number;
  approvalRequired: boolean;
};
export type AdminPerson = {
  id: string;
  name: string;
  email: string;
  confirmed: boolean;
  superAdmin: boolean;
  createdAt: string;
  orgs: { name: string; role: OrgRoleName }[];
};
export type AdminLogEntry = { id: string; createdAt: string; actorEmail: string; action: string; orgName: string | null; summary: string | null };

const TABS = ["organizations", "people", "activity"] as const;
type Tab = (typeof TABS)[number];

const ACTION_LABEL: Record<string, string> = {
  "org.created": "Created organization",
  "org.opened": "Opened organization",
  "envelope.viewed": "Viewed document",
  "member.role_changed": "Changed role",
  "member.removed": "Removed person",
};

const th = "px-4 py-2.5 font-medium";
const td = "px-4 py-3 align-top";

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

function has(q: string, ...xs: (string | null | undefined)[]) {
  const s = q.trim().toLowerCase();
  return !s || xs.some((x) => x?.toLowerCase().includes(s));
}

function SearchBox({ value, onChange, placeholder, label }: { value: string; onChange: (v: string) => void; placeholder: string; label: string }) {
  return (
    <div className="relative w-full sm:w-72">
      <Icon name="search" className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label} className="pl-8" />
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-card border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">{children}</p>;
}

/** The Super Admin console's three tabs. The open tab is kept in the address (?tab=) so a refresh stays put. */
export function AdminConsole({ initialTab, orgs, people, log }: { initialTab?: string; orgs: AdminOrg[]; people: AdminPerson[]; log: AdminLogEntry[] }) {
  const [tab, setTab] = useState<Tab>(TABS.includes(initialTab as Tab) ? (initialTab as Tab) : "organizations");
  const [orgQ, setOrgQ] = useState("");
  const [peopleQ, setPeopleQ] = useState("");
  const [logQ, setLogQ] = useState("");

  const shownOrgs = useMemo(() => orgs.filter((o) => has(orgQ, o.name)), [orgs, orgQ]);
  const shownPeople = useMemo(() => people.filter((p) => has(peopleQ, p.name, p.email, ...p.orgs.map((o) => o.name))), [people, peopleQ]);
  const shownLog = useMemo(() => log.filter((l) => has(logQ, l.actorEmail, l.orgName, l.summary, ACTION_LABEL[l.action] ?? l.action)), [log, logQ]);

  const change = (v: string) => {
    setTab(v as Tab);
    const url = new URL(window.location.href);
    if (v === "organizations") url.searchParams.delete("tab");
    else url.searchParams.set("tab", v);
    window.history.replaceState(null, "", url);
  };

  return (
    <Tabs value={tab} onValueChange={change} className="gap-4">
      <TabsList variant="line" className="w-full justify-start border-b border-border">
        <TabsTrigger value="organizations" className="flex-none px-3" data-testid="admin-tab-orgs">
          <Icon name="building" /> Organizations <span className="text-xs text-muted-foreground">{orgs.length}</span>
        </TabsTrigger>
        <TabsTrigger value="people" className="flex-none px-3" data-testid="admin-tab-people">
          <Icon name="users" /> People <span className="text-xs text-muted-foreground">{people.length}</span>
        </TabsTrigger>
        <TabsTrigger value="activity" className="flex-none px-3" data-testid="admin-tab-activity">
          <Icon name="shield" /> Activity <span className="text-xs text-muted-foreground">{log.length}</span>
        </TabsTrigger>
      </TabsList>

      <TabsContent value="organizations" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-muted-foreground">Opening an organization you do not belong to is recorded under Activity.</p>
          <SearchBox value={orgQ} onChange={setOrgQ} placeholder="Search organizations" label="Search organizations" />
        </div>
        {shownOrgs.length === 0 ? (
          <Empty>{orgs.length === 0 ? "No organizations yet. Create the first one above." : "No organization matches that search."}</Empty>
        ) : (
          <div className="overflow-x-auto rounded-card border border-border">
            <table className="w-full min-w-[640px] text-sm" data-testid="admin-orgs">
              <thead className="bg-raised text-left text-xs text-muted-foreground">
                <tr>
                  <th className={th}>Organization</th>
                  <th className={th}>People</th>
                  <th className={th}>Documents</th>
                  <th className={th}>Approval</th>
                  <th className={th}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {shownOrgs.map((o) => (
                  <tr key={o.id} className="hover:bg-raised/50">
                    <td className={td}>
                      <div className="font-medium">{o.name}</div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        Created <LocalTime iso={o.createdAt} mode="date" /> · {plural(o.folders, "folder")}
                      </div>
                    </td>
                    <td className={td}>
                      <div>{o.admins + o.managers + o.members}</div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        {o.admins === 0 ? <span className="text-warning">No Admin yet</span> : plural(o.admins, "Admin")} · {plural(o.managers, "Manager")} · {plural(o.members, "Member")}
                      </div>
                    </td>
                    <td className={td}>
                      <div>{o.documents}</div>
                      {o.awaiting > 0 && <div className="mt-0.5 text-xs text-warning">{o.awaiting} awaiting approval</div>}
                    </td>
                    <td className={td}>
                      <Badge variant={o.approvalRequired ? "secondary" : "outline"}>{o.approvalRequired ? "Required" : "Off"}</Badge>
                    </td>
                    <td className={`${td} text-right`}>
                      <OpenOrgButton orgId={o.id} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TabsContent>

      <TabsContent value="people" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-muted-foreground">Everyone with an account on this server.</p>
          <SearchBox value={peopleQ} onChange={setPeopleQ} placeholder="Search name, email or organization" label="Search people" />
        </div>
        {shownPeople.length === 0 ? (
          <Empty>No one matches that search.</Empty>
        ) : (
          <div className="overflow-x-auto rounded-card border border-border">
            <table className="w-full min-w-[640px] text-sm" data-testid="admin-users">
              <thead className="bg-raised text-left text-xs text-muted-foreground">
                <tr>
                  <th className={th}>Person</th>
                  <th className={th}>Organizations</th>
                  <th className={th}>Status</th>
                  <th className={th}>Joined</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {shownPeople.map((p) => (
                  <tr key={p.id} className="hover:bg-raised/50">
                    <td className={td}>
                      <div className="font-medium">{p.name}</div>
                      <div className="mt-0.5 text-xs break-all text-muted-foreground">{p.email}</div>
                    </td>
                    <td className={td}>
                      {p.orgs.length === 0 ? (
                        <span className="text-muted-foreground">None</span>
                      ) : (
                        <ul className="flex flex-wrap gap-1.5">
                          {p.orgs.map((o) => (
                            <li key={o.name}>
                              <Badge variant="outline" className="font-normal">
                                {o.name} <span className="text-muted-foreground">· {ROLE_LABEL[o.role]}</span>
                              </Badge>
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className={td}>
                      <div className="flex flex-wrap gap-1.5">
                        {p.superAdmin && <Badge>Super Admin</Badge>}
                        {p.confirmed ? <Badge variant="secondary">Confirmed</Badge> : <Badge variant="outline" className="border-warning/60 text-warning">Not confirmed</Badge>}
                      </div>
                    </td>
                    <td className={`${td} whitespace-nowrap text-muted-foreground`}>
                      <LocalTime iso={p.createdAt} mode="date" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TabsContent>

      <TabsContent value="activity" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-muted-foreground">What Super Admins did, newest first (last 100).</p>
          <SearchBox value={logQ} onChange={setLogQ} placeholder="Search activity" label="Search activity" />
        </div>
        {shownLog.length === 0 ? (
          <Empty>{log.length === 0 ? "Nothing yet." : "Nothing matches that search."}</Empty>
        ) : (
          <div className="overflow-x-auto rounded-card border border-border">
            <table className="w-full min-w-[640px] text-sm" data-testid="admin-log">
              <thead className="bg-raised text-left text-xs text-muted-foreground">
                <tr>
                  <th className={th}>When</th>
                  <th className={th}>What</th>
                  <th className={th}>Organization</th>
                  <th className={th}>By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {shownLog.map((l) => (
                  <tr key={l.id} className="hover:bg-raised/50">
                    <td className={`${td} whitespace-nowrap text-muted-foreground`}>
                      <LocalTime iso={l.createdAt} mode="relative" />
                    </td>
                    <td className={td}>
                      <div className="font-medium">{ACTION_LABEL[l.action] ?? l.action}</div>
                      {l.summary && <div className="mt-0.5 text-xs text-muted-foreground">{l.summary}</div>}
                    </td>
                    <td className={td}>{l.orgName ?? <span className="text-muted-foreground">—</span>}</td>
                    <td className={`${td} break-all text-muted-foreground`}>{l.actorEmail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TabsContent>
    </Tabs>
  );
}
