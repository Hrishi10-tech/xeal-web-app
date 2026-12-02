import { z } from "zod";
import { route, json, parseParams, parseJson, requestContext, enforceRateLimit, clientIp, notFound } from "@/lib/http";
import { prisma } from "@/lib/db";
import { envelopeFromTemplate, ownerContext, templateRoles } from "@/lib/templates";
import { sendEnvelope, mintSigningToken } from "@/lib/envelopes/service";

type Ctx = { params: Promise<{ token: string }> };

/**
 * A visitor of a public signing link becomes the template's signer. A fresh envelope is created and sent
 * (they also get the email), and they are handed a signing link. Identity is still proven by email OTP.
 */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { token } = parseParams(await p, z.object({ token: z.string().min(10).max(64) }));
  await enforceRateLimit(`public:${clientIp(req)}`, 10, 3600);
  const t = await prisma.template.findUnique({ where: { publicLinkToken: token } });
  if (!t || !t.publicLinkEnabled) throw notFound("This link is no longer active.");
  const body = await parseJson(req, z.object({ name: z.string().trim().min(1).max(100), email: z.string().trim().toLowerCase().email().max(254) }));
  await enforceRateLimit(`public-email:${t.id}:${body.email}`, 3, 3600);
  const ctx = await ownerContext(t);
  const roles = templateRoles(t);
  const signer = roles.find((r) => r.role === "SIGNER")!;
  // CC roles carry their fixed person from the template.
  const assignments = [{ roleName: signer.roleName, name: body.name, email: body.email }];
  const env = await envelopeFromTemplate(ctx, t, assignments, requestContext(req), { source: "public_link", title: `${t.title} · ${body.name}` });
  await sendEnvelope(ctx, env.id, requestContext(req));
  const r = await prisma.recipient.findFirstOrThrow({ where: { envelopeId: env.id, role: "SIGNER" } });
  const { url } = await mintSigningToken(r.id, env.expiresAt);
  return json({ signUrl: url }, { status: 201 });
});
