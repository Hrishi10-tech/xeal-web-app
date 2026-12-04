import { z } from "zod";
import { cookies } from "next/headers";
import { route, json, parseParams, parseJson, unauthorized, enforceRateLimit, clientIp } from "@/lib/http";
import { getSession, ORG_COOKIE } from "@/lib/rbac";
import { acceptInvitation, declineInvitation } from "@/lib/invitations";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Join or decline one of the signed-in user's own pending invitations, from the dashboard banner. No emailed
 * token is needed: the invitation must be addressed to the user's confirmed email, which proves the same mailbox.
 */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: z.string().min(1).max(64) }));
  const { action } = await parseJson(req, z.object({ action: z.enum(["accept", "decline"]) }));
  await enforceRateLimit(`accept:${clientIp(req)}`, 20, 3600);
  const session = await getSession(req.headers);
  if (!session) throw unauthorized("Sign in first");
  const user = { id: session.user.id, email: session.user.email, emailVerified: Boolean(session.user.emailVerified) };
  if (action === "decline") {
    await declineInvitation(id, user);
    return json({ ok: true });
  }
  const { orgId } = await acceptInvitation(id, user, { ownOnly: true });
  (await cookies()).set(ORG_COOKIE, orgId, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
  return json({ ok: true, orgId });
});
