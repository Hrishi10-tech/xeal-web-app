import { z } from "zod";
import { route, json, parseParams, parseJson, idSchema, badRequest } from "@/lib/http";
import { requireOrg, requireEnvelope } from "@/lib/rbac";
import { prisma } from "@/lib/db";

type Ctx = { params: Promise<{ id: string }> };

/** Folder and tags are metadata: editable at any status, never part of the signed content. */
export const PATCH = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const ctx = await requireOrg(req.headers);
  await requireEnvelope(ctx, id, "manage");
  const body = await parseJson(
    req,
    z.object({
      folderId: z.string().max(64).nullable().optional(),
      tags: z.array(z.string().trim().toLowerCase().regex(/^[\w-]{1,40}$/, "Tags are letters, numbers, - and _")).max(20).optional(),
    }),
  );
  if (body.folderId) {
    const f = await prisma.folder.findFirst({ where: { id: body.folderId, orgId: ctx.org.id } });
    if (!f) throw badRequest("Unknown folder");
  }
  await prisma.envelope.update({ where: { id }, data: { folderId: body.folderId, tags: body.tags ? [...new Set(body.tags)] : undefined } });
  return json({ ok: true });
});
