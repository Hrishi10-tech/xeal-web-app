import { isIP } from "node:net";

/** Normalizes an IP string: strips brackets/zone, and turns IPv4-mapped IPv6 (::ffff:a.b.c.d) into IPv4. */
export function normalizeIp(raw: string): string | null {
  let ip = raw.trim().replace(/^\[|\]$/g, "").split("%")[0];
  // "1.2.3.4:5678" (some proxies append the port)
  if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(ip)) ip = ip.split(":")[0];
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) ip = mapped[1];
  const hexMapped = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (hexMapped) {
    const hi = parseInt(hexMapped[1], 16);
    const lo = parseInt(hexMapped[2], 16);
    ip = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return isIP(ip) ? ip.toLowerCase() : null;
}

/**
 * Client address from X-Forwarded-For with `hops` trusted proxies in front of the app.
 * Each trusted proxy appends the address it received the connection from, so the client is the entry
 * `hops` positions from the right. Everything to the left of it is client-supplied and never trusted.
 *  - hops = 0: no proxy is trusted; X-Forwarded-For is ignored entirely (returns null).
 *  - fewer entries than hops: the request bypassed a proxy; use the leftmost entry we have.
 */
export function parseClientIp(xff: string | null | undefined, hops: number): string | null {
  if (!xff || hops <= 0) return null;
  const entries = xff.split(",").map((s) => s.trim()).filter(Boolean);
  if (entries.length === 0) return null;
  const idx = Math.max(0, entries.length - hops);
  return normalizeIp(entries[idx]);
}

/** Header carrying the one client address the app trusts. Set by the auth route; never accepted from clients. */
export const CLIENT_IP_HEADER = "x-xeal-client-ip";

/**
 * Copy of the request with CLIENT_IP_HEADER set from X-Forwarded-For and TRUSTED_PROXY_HOPS (any client-sent
 * value is dropped). Better Auth reads only this header, so its rate limits and session IPs use the same
 * address as the rest of Xeal. Its own X-Forwarded-For parsing gives up on multi-entry headers and puts
 * everyone in one shared bucket.
 */
export function withTrustedClientIp(req: Request, hops: number): Request {
  const headers = new Headers(req.headers);
  headers.delete(CLIENT_IP_HEADER);
  const ip = parseClientIp(req.headers.get("x-forwarded-for"), hops);
  if (ip) headers.set(CLIENT_IP_HEADER, ip);
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  return new Request(req.url, {
    method: req.method,
    headers,
    body: hasBody ? req.body : undefined,
    signal: req.signal,
    // Required by Node when forwarding a streamed body
    ...(hasBody ? { duplex: "half" } : {}),
  } as RequestInit);
}
