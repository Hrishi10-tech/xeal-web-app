import { NextResponse, type NextRequest } from "next/server";
import { buildCsp } from "@/lib/csp";
import { prisma } from "@/lib/db";
import { hashToken } from "@/lib/crypto";

/** Storage origins the browser may fetch from: none in proxy mode (the default), the public S3 endpoint in presign mode. */
function storageOrigins(): string[] {
  if (process.env.STORAGE_DRIVER !== "s3" || process.env.STORAGE_URL_MODE !== "presign") return [];
  try {
    return [new URL(process.env.S3_PUBLIC_ENDPOINT ?? "").origin];
  } catch {
    return [];
  }
}

/** Per-org allowlist for embedded signing: resolve the org from the embed token in the path. */
async function embedAncestors(pathname: string): Promise<string[]> {
  const m = pathname.match(/^\/embed\/s\/([A-Za-z0-9_-]{20,100})$/);
  if (!m) return [];
  try {
    const row = await prisma.signingToken.findUnique({
      where: { tokenHash: hashToken(m[1]) },
      select: { purpose: true, recipient: { select: { envelope: { select: { org: { select: { embedAllowedOrigins: true } } } } } } },
    });
    if (!row || row.purpose !== "embed") return [];
    return row.recipient.envelope.org.embedAllowedOrigins;
  } catch {
    return [];
  }
}

export async function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const frameAncestors = request.nextUrl.pathname.startsWith("/embed/") ? await embedAncestors(request.nextUrl.pathname) : [];
  const csp = buildCsp({ nonce, dev: process.env.NODE_ENV === "development", frameAncestors, storageOrigins: storageOrigins() });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|manifest.webmanifest|brand|icons|pdf.worker.min.mjs).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
