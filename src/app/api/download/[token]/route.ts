import { z } from "zod";
import { route, parseParams, enforceRateLimit, clientIp, notFound } from "@/lib/http";
import { resolveDownloadToken } from "@/lib/download";
import { storage } from "@/lib/storage";
import { safeFilename } from "@/lib/utils-server";

type Ctx = { params: Promise<{ token: string }> };

/** Redirects to a short-lived signed URL for the sealed PDF. */
export const GET = route<Ctx>(async (req, { params: p }) => {
  const { token } = parseParams(await p, z.object({ token: z.string().min(20).max(100) }));
  await enforceRateLimit(`download:${clientIp(req)}`, 60, 3600);
  const r = await resolveDownloadToken(token);
  if (!r) throw notFound("This download link is not valid or has expired.");
  const url = await storage().signedUrl(r.envelope.sealedKey!, { filename: `${safeFilename(r.envelope.title)} (signed).pdf`, contentType: "application/pdf", ttlSeconds: 300 });
  return Response.redirect(url, 302);
});
