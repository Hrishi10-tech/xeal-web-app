/**
 * Content Security Policy builder (pure, unit tested).
 * Scripts: per-request nonce + 'strict-dynamic' (Next applies the nonce to its own scripts).
 * Styles: 'unsafe-inline' is required because field overlays are positioned with inline style attributes,
 * which nonces cannot cover; style injection is far lower risk than script injection.
 */
export interface CspOptions {
  nonce: string;
  dev: boolean;
  /** Origins allowed to frame the page; empty = 'none' */
  frameAncestors: string[];
  /** Extra origins for images and fetches: empty in proxy mode; the public S3 endpoint in presign mode */
  storageOrigins: string[];
}

export function buildCsp(o: CspOptions): string {
  const storage = o.storageOrigins.join(" ");
  const directives: [string, string][] = [
    ["default-src", "'self'"],
    ["script-src", `'self' 'nonce-${o.nonce}' 'strict-dynamic'${o.dev ? " 'unsafe-eval'" : ""}`],
    ["style-src", "'self' 'unsafe-inline'"],
    ["img-src", `'self' data: blob: ${storage}`.trim()],
    ["font-src", "'self' data:"],
    ["connect-src", `'self' ${storage}${o.dev ? " ws: wss:" : ""}`.trim()],
    ["worker-src", "'self' blob:"],
    ["frame-src", "'self' blob:"],
    ["object-src", "'none'"],
    ["base-uri", "'self'"],
    ["form-action", "'self'"],
    ["frame-ancestors", o.frameAncestors.length ? o.frameAncestors.join(" ") : "'none'"],
  ];
  if (!o.dev) directives.push(["upgrade-insecure-requests", ""]);
  return directives.map(([k, v]) => (v ? `${k} ${v}` : k)).join("; ");
}

/** Validates an origin for the embed allowlist: https only (http://localhost allowed for development). */
export function normalizeOrigin(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.pathname !== "/" || u.search || u.hash || u.username || u.password) return null;
    if (u.protocol === "https:" || (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1"))) return u.origin;
    return null;
  } catch {
    return null;
  }
}
