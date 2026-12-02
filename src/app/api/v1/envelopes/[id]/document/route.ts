import { z } from "zod";
import { route, json, parseParams, idSchema, notFound } from "@/lib/http";
import { requireApiKey } from "@/lib/api-auth";
import { apiRequireEnvelope } from "@/lib/api-v1";
import { prisma } from "@/lib/db";
import { storage } from "@/lib/storage";
import { safeFilename } from "@/lib/utils-server";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/v1/envelopes/:id/document?kind=sealed|original → { url, sha256, expiresIn } */
export const GET = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const ctx = await requireApiKey(req);
  const env = await apiRequireEnvelope(ctx, id, "read");
  const kind = new URL(req.url).searchParams.get("kind") === "original" ? "original" : "sealed";
  const doc = await prisma.document.findFirstOrThrow({ where: { envelopeId: id } });
  const key = kind === "sealed" ? env.sealedKey : doc.storageKey;
  if (!key) throw notFound("The sealed PDF is not ready yet");
  const url = await storage().signedUrl(key, { filename: kind === "sealed" ? `${safeFilename(env.title)} (signed).pdf` : safeFilename(doc.name), contentType: "application/pdf" });
  return json({ url, sha256: kind === "sealed" ? env.sealedSha256 : doc.sha256, expiresIn: 300 });
});
