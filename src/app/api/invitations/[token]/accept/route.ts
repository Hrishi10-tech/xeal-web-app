import { z } from "zod";
import { cookies } from "next/headers";
import { route, json, parseParams, unauthorized, HttpError, enforceRateLimit, clientIp } from "@/lib/http";
import { getSession, ORG_COOKIE } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { resolveInvitation } from "@/lib/invitations";

type Ctx = { params: Promise<{ token: string }> };

/** Accept an invitation. The signed-in user must have a confirmed email equal to the invited address. */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { token } = parseParams(await p, z.object({ token: z.string().min(20).max(100) }));
  await enforceRateLimit(`accept:${clientIp(req)}`, 20, 3600);
  const session = await getSession(req.headers);
  if (!session) throw unauthorized("Sign in to accept the invitation");
  const r = await resolveInvitation(token);
  if (!r || r.state !== "pending") throw new HttpError(410, "This invitation is no longer valid. Ask for a new one.", "invite_invalid");
  if (session.user.email.toLowerCase() !== r.inv.email) throw new HttpError(403, `This invitation was sent to ${r.inv.email}. Sign in with that address.`, "invite_wrong_user");
  if (!session.user.emailVerified) throw new HttpError(403, "Confirm your email address before joining a workspace.", "email_unverified");
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.invitation.updateMany({ where: { id: r.inv.id, acceptedAt: null, revokedAt: null }, data: { acceptedAt: new Date(), tokenHash: null } });
    if (claimed.count === 0) throw new HttpError(410, "This invitation was already used.", "invite_invalid");
    const existing = await tx.membership.findUnique({ where: { orgId_userId: { orgId: r.inv.orgId, userId: session.user.id } } });
    if (!existing) await tx.membership.create({ data: { orgId: r.inv.orgId, userId: session.user.id, role: r.inv.role } });
  });
  (await cookies()).set(ORG_COOKIE, r.inv.orgId, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
  return json({ ok: true, orgId: r.inv.orgId });
});
