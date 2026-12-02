import { z } from "zod";
import { route, json, parseParams, idSchema } from "@/lib/http";
import { requireOrg, requireEnvelope } from "@/lib/rbac";
import { prisma } from "@/lib/db";

type Ctx = { params: Promise<{ id: string }> };

/** Email activity for an envelope (newest first). */
export const GET = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const ctx = await requireOrg(req.headers);
  await requireEnvelope(ctx, id, "read");
  const items = await prisma.emailDelivery.findMany({
    where: { envelopeId: id },
    orderBy: { queuedAt: "desc" },
    select: { id: true, recipientId: true, toEmail: true, toName: true, type: true, status: true, attempts: true, lastError: true, messageId: true, queuedAt: true, sentAt: true, failedAt: true },
  });
  return json({ items });
});
