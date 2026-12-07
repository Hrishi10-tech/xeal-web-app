import { z } from "zod";
import { route, json, parseParams, parseJson, idSchema, requestContext, enforceRateLimit } from "@/lib/http";
import { requireOrg, requireEnvelope, canAccessEnvelope } from "@/lib/rbac";
import { approveEnvelope, rejectEnvelope, withdrawEnvelope, approvalQueueWhere } from "@/lib/envelopes/approval";
import { prisma } from "@/lib/db";

type Ctx = { params: Promise<{ id: string }> };

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve"), wholeBatch: z.boolean().optional() }),
  z.object({ action: z.literal("reject"), reason: z.string().trim().min(1, "Give a reason").max(1000) }),
  z.object({ action: z.literal("withdraw") }),
]);

/** Approve (sends it), reject (back to draft with a reason) or withdraw a document waiting for approval. */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const ctx = await requireOrg(req.headers);
  await requireEnvelope(ctx, id, "manage");
  await enforceRateLimit(`approval:${ctx.user.id}`, 300, 3600);
  const input = await parseJson(req, body);
  const reqCtx = requestContext(req);
  if (input.action === "withdraw") {
    await withdrawEnvelope(ctx, id, reqCtx);
    return json({ ok: true });
  }
  if (input.action === "reject") {
    await rejectEnvelope(ctx, id, input.reason, reqCtx);
    return json({ ok: true });
  }
  // A bulk send is approved in one go: every document of the batch still waiting that this person may decide on.
  const e = await prisma.envelope.findUniqueOrThrow({ where: { id }, select: { bulkBatchId: true } });
  const ids = input.wholeBatch && e.bulkBatchId
    ? (await prisma.envelope.findMany({ where: { ...approvalQueueWhere(ctx), bulkBatchId: e.bulkBatchId }, select: { id: true, orgId: true, createdById: true } }))
    : [{ id, orgId: ctx.org.id, createdById: "" }];
  let approved = 0;
  const failures: { id: string; error: string }[] = [];
  for (const x of ids) {
    try {
      if (x.id !== id && !(await canAccessEnvelope(ctx, x, "manage"))) continue;
      await approveEnvelope(ctx, x.id, reqCtx);
      approved++;
    } catch (err) {
      if (ids.length === 1) throw err;
      failures.push({ id: x.id, error: (err as Error).message });
    }
  }
  return json({ ok: failures.length === 0, approved, failures });
});
