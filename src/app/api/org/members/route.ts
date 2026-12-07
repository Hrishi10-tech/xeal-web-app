import { route, json, HttpError } from "@/lib/http";
import { requirePermission } from "@/lib/rbac";
import { prisma } from "@/lib/db";

export const GET = route(async (req) => {
  const ctx = await requirePermission("org:read", req.headers);
  const members = await prisma.membership.findMany({
    where: { orgId: ctx.org.id },
    include: { user: { select: { id: true, name: true, email: true, twoFactorEnabled: true } } },
    orderBy: { createdAt: "asc" },
  });
  return json({ members: members.map((m) => ({ id: m.id, role: m.role, user: m.user })), myRole: ctx.role });
});

/**
 * Adding members directly by email was removed: it revealed whether an address had a Xeal account.
 * Use POST /api/org/invitations, which answers the same either way.
 */
export const POST = route(async () => {
  throw new HttpError(410, "Invite people by email instead (Settings → Organization → Invite).", "use_invitations");
});
