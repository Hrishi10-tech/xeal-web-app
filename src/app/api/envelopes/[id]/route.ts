import { route, json, parseJson, parseParams, idSchema, conflict, badRequest, requestContext } from "@/lib/http";
import { appendAudit } from "@/lib/audit";
import { requireOrg, requireEnvelope } from "@/lib/rbac";
import { z } from "zod";
import { envelopeDetail, publicRecipient } from "@/lib/envelopes/views";
import { saveDraft, userActor } from "@/lib/envelopes/service";
import { draftSchema } from "@/lib/envelopes/schemas";
import { prisma } from "@/lib/db";

type Ctx = { params: Promise<{ id: string }> };
const params = z.object({ id: idSchema });

export const GET = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, params);
  const ctx = await requireOrg(req.headers);
  await requireEnvelope(ctx, id, "read");
  const e = await envelopeDetail(id);
  return json({ ...e, recipients: e.recipients.map(publicRecipient) });
});

export const PUT = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, params);
  const ctx = await requireOrg(req.headers);
  const envelope = await requireEnvelope(ctx, id, "manage");
  const body = await parseJson(req, draftSchema);
  if (body.folderId) {
    const folder = await prisma.folder.findFirst({ where: { id: body.folderId, orgId: ctx.org.id } });
    if (!folder) throw badRequest("Unknown folder");
  }
  const doc = await prisma.document.findFirstOrThrow({ where: { envelopeId: id } });
  await saveDraft(envelope, body, doc.pageCount);
  const e = await envelopeDetail(id);
  return json({ ...e, recipients: e.recipients.map(publicRecipient) });
});

/** Deletes a draft. Sent envelopes are voided, never deleted (the audit trail must survive). */
export const DELETE = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, params);
  const ctx = await requireOrg(req.headers);
  const envelope = await requireEnvelope(ctx, id, "manage");
  if (envelope.status !== "DRAFT") throw conflict("Only drafts can be deleted. Void a sent envelope instead.");
  // Audit events are append-only (DB trigger + FK RESTRICT), so the row stays; it is hidden everywhere.
  await prisma.$transaction(async (tx) => {
    await tx.envelope.update({ where: { id }, data: { discardedAt: new Date() } });
    await appendAudit(id, "envelope.discarded", userActor(ctx), requestContext(req), {}, tx);
  });
  return json({ ok: true });
});
