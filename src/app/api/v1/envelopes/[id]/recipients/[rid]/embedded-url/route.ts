import { z } from "zod";
import { route, json, parseParams, idSchema, conflict, notFound, requestContext } from "@/lib/http";
import { requireApiKey } from "@/lib/api-auth";
import { apiRequireEnvelope } from "@/lib/api-v1";
import { prisma } from "@/lib/db";
import { canRecipientAct } from "@/lib/routing";
import { randomToken, hashToken } from "@/lib/crypto";
import { appUrl } from "@/lib/env";
import { appendAudit } from "@/lib/audit";

type Ctx = { params: Promise<{ id: string; rid: string }> };

/**
 * Embedded signing. Your app has already authenticated the person, so the link skips the email OTP
 * (recorded in the audit trail as an API identity assertion). Links are single-recipient, 15 minutes.
 * Load the URL in an iframe; Xeal posts `{ type: "xeal:signing", event: "completed" | "declined" }` to the parent.
 */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { id, rid } = parseParams(await p, z.object({ id: idSchema, rid: idSchema }));
  const ctx = await requireApiKey(req);
  const env = await apiRequireEnvelope(ctx, id, "manage");
  if (!["SENT", "VIEWED", "PARTIALLY_SIGNED"].includes(env.status)) throw conflict("Envelope is not in progress");
  const recipients = await prisma.recipient.findMany({ where: { envelopeId: id } });
  const r = recipients.find((x) => x.id === rid);
  if (!r) throw notFound("Recipient not found");
  if (!canRecipientAct(env.routing, recipients, rid)) throw conflict("It is not this recipient's turn");
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + 15 * 60_000);
  await prisma.signingToken.create({ data: { recipientId: r.id, tokenHash: hashToken(token), purpose: "embed", expiresAt } });
  await appendAudit(id, "recipient.notified", { type: "api", id: ctx.apiKeyId, email: ctx.user.email, name: "API" }, requestContext(req), { recipientId: r.id, channel: "embedded" });
  return json({ url: appUrl(`/embed/s/${token}`), expiresAt });
});
