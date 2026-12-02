import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import type { LookupFunction } from "node:net";
import { normalizeIp } from "@/lib/client-ip";

/** Every non-public range (RFC 6890 special-purpose registries, plus multicast and reserved). */
const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  // No ::ffff:0:0/96 entry: Node's BlockList matches every IPv4 check against it. Mapped addresses are
  // normalized to IPv4 (normalizeIp) before checking, so they hit the IPv4 rules above.
  ["64:ff9b::", 96], // NAT64
  ["64:ff9b:1::", 48],
  ["100::", 64], // discard
  ["2001::", 23], // IETF protocol assignments (incl. Teredo)
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["fec0::", 10], // site-local (deprecated)
  ["ff00::", 8], // multicast
] as const) blocked.addSubnet(net, prefix, "ipv6");

/** True when the address is not a public unicast address. */
export function isBlockedAddress(raw: string): boolean {
  const ip = normalizeIp(raw);
  if (!ip) return true;
  return blocked.check(ip, isIP(ip) === 4 ? "ipv4" : "ipv6");
}

export class UnsafeUrlError extends Error {}

export interface ResolvedTarget {
  url: URL;
  address: string;
  family: 4 | 6;
}

/**
 * Resolves the host once and validates every address. Returns the pinned address to connect to, so a
 * second DNS answer (rebinding) can never redirect the request. https only (unless WEBHOOK_ALLOW_PRIVATE=1).
 */
export async function resolvePublicTarget(raw: string): Promise<ResolvedTarget> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError("Invalid URL");
  }
  const allowPrivate = process.env.WEBHOOK_ALLOW_PRIVATE === "1";
  if (url.protocol !== "https:" && !(allowPrivate && url.protocol === "http:")) throw new UnsafeUrlError("Webhook URL must use https");
  if (url.username || url.password) throw new UnsafeUrlError("Webhook URL must not contain credentials");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const literal = normalizeIp(host);
  const addrs = literal ? [{ address: literal, family: isIP(literal) }] : await lookup(host, { all: true, verbatim: true }).catch(() => []);
  if (addrs.length === 0) throw new UnsafeUrlError("Webhook host does not resolve");
  const normalized = addrs.map((a) => ({ address: normalizeIp(a.address) ?? a.address, family: isIP(normalizeIp(a.address) ?? a.address) as 4 | 6 }));
  if (!allowPrivate && normalized.some((a) => isBlockedAddress(a.address))) throw new UnsafeUrlError("Webhook URL resolves to a private or reserved address");
  return { url, address: normalized[0].address, family: normalized[0].family };
}

/** Back-compat helper for validation at creation time. */
export async function assertPublicHttpUrl(raw: string) {
  await resolvePublicTarget(raw);
}

export interface PinnedResponse {
  status: number;
}

/**
 * POSTs to the validated, pinned address. TLS still verifies the certificate against the original hostname
 * (SNI and Host stay the hostname); only the TCP destination is fixed. No redirects are followed.
 */
export function postPinned(target: ResolvedTarget, body: string, headers: Record<string, string>, timeoutMs = 10_000): Promise<PinnedResponse> {
  const pinnedLookup: LookupFunction = (_hostname, options, cb) => {
    if ((options as { all?: boolean }).all) (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address: target.address, family: target.family }]);
    else cb(null, target.address, target.family);
  };
  const req = target.url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const r = req(
      target.url,
      { method: "POST", headers: { ...headers, "Content-Length": Buffer.byteLength(body).toString() }, lookup: pinnedLookup, timeout: timeoutMs },
      (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode ?? 0 }));
      },
    );
    r.on("timeout", () => r.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })));
    r.on("error", reject);
    r.end(body);
  });
}

/** Maps a network error to a short category; raw messages (which can leak internal details) are never stored. */
export function describeNetworkError(err: unknown): string {
  const e = err as { code?: string };
  if (err instanceof UnsafeUrlError) return "Blocked destination";
  switch (e?.code) {
    case "ETIMEDOUT":
    case "ESOCKETTIMEDOUT":
    case "UND_ERR_CONNECT_TIMEOUT":
      return "Timed out";
    case "ECONNREFUSED":
      return "Connection refused";
    case "ECONNRESET":
    case "EPIPE":
      return "Connection reset";
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return "Host not found";
    default:
      if (e?.code && /CERT|SSL|TLS/i.test(e.code)) return "TLS error";
      return "Connection failed";
  }
}
