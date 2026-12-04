import { z } from "zod";
import { cookies } from "next/headers";
import { route, json, parseParams, unauthorized, HttpError, enforceRateLimit, clientIp } from "@/lib/http";
import { getSession, ORG_COOKIE } from "@/lib/rbac";
import { acceptInvitation, resolveInvitation } from "@/lib/invitations";

type Ctx = { params: Promise<{ token: string }> };

/** Accept an invitation. The signed-in user must have a confirmed email equal to the invited address. */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { token } = parseParams(await p, z.object({ token: z.string().min(20).max(100) }));
  await enforceRateLimit(`accept:${clientIp(req)}`, 20, 3600);
  const session = await getSession(req.headers);
  if (!session) throw unauthorized("Sign in to accept the invitation");
  const r = await resolveInvitation(token);
  if (!r) throw new HttpError(410, "This invitation is no longer valid. Ask for a new one.", "invite_invalid");
  const { orgId } = await acceptInvitation(r.inv.id, { id: session.user.id, email: session.user.email, emailVerified: Boolean(session.user.emailVerified) });
  (await cookies()).set(ORG_COOKIE, orgId, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
  return json({ ok: true, orgId });
});
