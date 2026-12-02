import { z } from "zod";
import { route, json, parseParams, idSchema, notFound } from "@/lib/http";
import { requireOrg, requireEnvelope } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { storage } from "@/lib/storage";
import { safeFilename } from "@/lib/utils-server";

type Ctx = { params: Promise<{ id: string }> };

/** Returns a short-lived signed URL for the original or the sealed PDF. */
export const GET = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const kind = new URL(req.url).searchParams.get("kind") === "sealed" ? "sealed" : "original";
  const ctx = await requireOrg(req.headers);
  const envelope = await requireEnvelope(ctx, id, "read");
  const doc = await prisma.document.findFirst({ where: { envelopeId: id } });
  if (!doc) throw notFound();
  const key = kind === "sealed" ? envelope.sealedKey : doc.storageKey;
  if (!key) throw notFound("The sealed PDF is not ready yet.");
  const filename = kind === "sealed" ? `${safeFilename(envelope.title)} (signed).pdf` : safeFilename(doc.name);
  const url = await storage().signedUrl(key, { filename, contentType: "application/pdf" });
  return json({ url, sha256: kind === "sealed" ? envelope.sealedSha256 : doc.sha256 });
});
