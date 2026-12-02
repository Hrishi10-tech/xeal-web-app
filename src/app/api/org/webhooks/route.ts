import { z } from "zod";
import { route, json, parseJson, badRequest } from "@/lib/http";
import { requirePermission } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { randomToken } from "@/lib/crypto";
import { WEBHOOK_EVENTS } from "@/lib/webhooks";
import { assertPublicHttpUrl } from "@/lib/ssrf";

export const POST = route(async (req) => {
  const ctx = await requirePermission("org:manage_api", req.headers);
  const body = await parseJson(req, z.object({ url: z.string().trim().url().max(500), events: z.array(z.enum(WEBHOOK_EVENTS)).max(WEBHOOK_EVENTS.length).default([]) }));
  await assertPublicHttpUrl(body.url).catch((e: Error) => {
    throw badRequest(e.message);
  });
  const secret = `whsec_${randomToken(24)}`;
  const w = await prisma.webhook.create({ data: { orgId: ctx.org.id, url: body.url, events: body.events, secret } });
  // Signing secret is shown once.
  return json({ id: w.id, secret }, { status: 201 });
});
