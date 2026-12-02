import { z } from "zod";
import { route, json, parseParams, parseJson, idSchema, conflict, notFound, requestContext } from "@/lib/http";
import { requireOrg, requireEnvelope } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { canRecipientAct } from "@/lib/routing";
import { randomToken, hashToken } from "@/lib/crypto";
import { appUrl } from "@/lib/env";
import { appendAudit } from "@/lib/audit";
import { userActor } from "@/lib/envelopes/service";

type Ctx = { params: Promise<{ id: string; rid: string }> };

/** In-person signing: the signed-in host hands their device to the signer after checking their ID. */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { id, rid } = parseParams(await p, z.object({ id: idSchema, rid: idSchema }));
  const ctx = await requireOrg(req.headers);
  const env = await requireEnvelope(ctx, id, "manage");
  const { idChecked, idDescription } = await parseJson(req, z.object({ idChecked: z.literal(true), idDescription: z.string().trim().min(2).max(120) }));
  if (!["SENT", "VIEWED", "PARTIALLY_SIGNED"].includes(env.status)) throw conflict("Envelope is not in progress");
  const recipients = await prisma.recipient.findMany({ where: { envelopeId: id } });
  const r = recipients.find((x) => x.id === rid);
  if (!r) throw notFound("Recipient not found");
  if (!canRecipientAct(env.routing, recipients, rid)) throw conflict("It is not this recipient's turn");
  const token = randomToken(32);
  await prisma.signingToken.create({ data: { recipientId: r.id, tokenHash: hashToken(token), purpose: "in_person", expiresAt: new Date(Date.now() + 30 * 60_000) } });
  await appendAudit(id, "recipient.notified", userActor(ctx), requestContext(req), { recipientId: r.id, channel: "in_person", hostAttestedId: idChecked, idDescription });
  return json({ url: appUrl(`/s/${token}`) });
});
