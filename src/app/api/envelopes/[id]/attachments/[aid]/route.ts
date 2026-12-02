import { z } from "zod";
import { route, json, parseParams, idSchema, notFound } from "@/lib/http";
import { requireOrg, requireEnvelope } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { storage } from "@/lib/storage";

type Ctx = { params: Promise<{ id: string; aid: string }> };

export const GET = route<Ctx>(async (req, { params: p }) => {
  const { id, aid } = parseParams(await p, z.object({ id: idSchema, aid: idSchema }));
  const ctx = await requireOrg(req.headers);
  await requireEnvelope(ctx, id, "read");
  const a = await prisma.signerAttachment.findFirst({ where: { id: aid, recipient: { envelopeId: id } } });
  if (!a) throw notFound();
  return json({ url: await storage().signedUrl(a.storageKey, { filename: a.name, contentType: a.contentType }) });
});
