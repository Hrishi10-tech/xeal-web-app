import { prisma } from "@/lib/db";
import { notFound } from "@/lib/http";
import type { OrgContext } from "@/lib/rbac";
import { canAccessEnvelope } from "@/lib/rbac";

/** Public API representation of an envelope (no secrets). */
export async function apiEnvelope(id: string) {
  const e = await prisma.envelope.findUniqueOrThrow({
    where: { id },
    include: { recipients: { orderBy: [{ routingOrder: "asc" }, { createdAt: "asc" }] }, documents: true },
  });
  return {
    id: e.id,
    title: e.title,
    status: e.status,
    routing: e.routing,
    createdAt: e.createdAt,
    sentAt: e.sentAt,
    completedAt: e.completedAt,
    expiresAt: e.expiresAt,
    voidReason: e.voidReason,
    document: { name: e.documents[0]?.name, pages: e.documents[0]?.pageCount, sha256: e.documents[0]?.sha256 },
    sealedSha256: e.sealedSha256,
    recipients: e.recipients.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      role: r.role,
      routingOrder: r.routingOrder,
      status: r.status,
      sentAt: r.sentAt,
      viewedAt: r.viewedAt,
      completedAt: r.completedAt,
      declinedAt: r.declinedAt,
      declineReason: r.declineReason,
    })),
  };
}

export async function apiRequireEnvelope(ctx: OrgContext, id: string, mode: "read" | "manage") {
  const e = await prisma.envelope.findUnique({ where: { id } });
  if (!e || e.discardedAt || !(await canAccessEnvelope(ctx, e, mode))) throw notFound("Envelope not found");
  return e;
}
