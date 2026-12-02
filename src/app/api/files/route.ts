import { verifySignedFileUrl, storage } from "@/lib/storage";
import { parseRange } from "@/lib/http-range";

/**
 * Serves stored objects to browsers for every storage driver, through short-lived HMAC-signed URLs
 * (`proxyUrl`). The object store never has to be reachable from the internet. Streams the body, answers
 * single byte ranges, and is never cached. Next drops Content-Length from route-handler responses (it sends
 * chunked), so the size is only visible in Content-Range on 206/416.
 */
const TYPES: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };

function contentTypeFor(key: string, signed?: string, stored?: string) {
  if (signed) return signed;
  const ext = key.split(".").pop()?.toLowerCase() ?? "";
  return TYPES[ext] ?? stored ?? "application/octet-stream";
}

async function serve(req: Request, includeBody: boolean): Promise<Response> {
  const v = verifySignedFileUrl(new URL(req.url).searchParams);
  if (!v) return new Response("Link expired or invalid", { status: 403, headers: { "Cache-Control": "no-store" } });
  const s = storage();
  const info = await s.head(v.key).catch(() => null);
  if (!info) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

  const headers = new Headers({
    "Content-Type": contentTypeFor(v.key, v.contentType, info.contentType),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes",
  });
  if (v.filename) headers.set("Content-Disposition", `inline; filename="${v.filename.replace(/[^\w.\- ()]/g, "_")}"`);

  const range = parseRange(req.headers.get("range"), info.size);
  if (range === "unsatisfiable") {
    headers.set("Content-Range", `bytes */${info.size}`);
    return new Response(null, { status: 416, headers });
  }
  if (range) {
    headers.set("Content-Range", `bytes ${range.start}-${range.end}/${info.size}`);
    return new Response(includeBody ? await s.stream(v.key, range) : null, { status: 206, headers });
  }
  return new Response(includeBody ? await s.stream(v.key) : null, { status: 200, headers });
}

export async function GET(req: Request) {
  return serve(req, true);
}

export async function HEAD(req: Request) {
  return serve(req, false);
}
