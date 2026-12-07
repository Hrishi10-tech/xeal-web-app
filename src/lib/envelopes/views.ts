import { prisma } from "@/lib/db";
import type { Prisma, EnvelopeStatus } from "@/generated/prisma/client";
import type { OrgContext } from "@/lib/rbac";
import { envelopeScope } from "@/lib/rbac";

export const STATUS_FILTERS = ["DRAFT", "AWAITING_APPROVAL", "SENT", "VIEWED", "PARTIALLY_SIGNED", "COMPLETED", "DECLINED", "VOIDED", "EXPIRED"] as const;

export interface ListQuery {
  q?: string;
  status?: EnvelopeStatus | "ACTION" | "ALL";
  folderId?: string;
  tag?: string;
  page?: number;
  pageSize?: number;
}

export async function listEnvelopes(ctx: OrgContext, query: ListQuery) {
  const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), 100);
  const page = Math.max(query.page ?? 1, 1);
  const where: Prisma.EnvelopeWhereInput = { ...envelopeScope(ctx) };
  if (query.status && query.status !== "ALL") {
    where.status = query.status === "ACTION" ? { in: ["SENT", "VIEWED", "PARTIALLY_SIGNED"] } : query.status;
  }
  if (query.folderId) where.folderId = query.folderId;
  if (query.tag) where.tags = { has: query.tag };
  if (query.q?.trim()) {
    const q = query.q.trim().slice(0, 100);
    where.OR = [
      { title: { contains: q, mode: "insensitive" } },
      { id: q },
      { recipients: { some: { OR: [{ email: { contains: q, mode: "insensitive" } }, { name: { contains: q, mode: "insensitive" } }] } } },
    ];
  }
  const [items, total, counts] = await Promise.all([
    prisma.envelope.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        recipients: { select: { id: true, name: true, email: true, role: true, status: true, routingOrder: true }, orderBy: { routingOrder: "asc" } },
        createdBy: { select: { name: true } },
        folder: { select: { id: true, name: true } },
      },
    }),
    prisma.envelope.count({ where }),
    prisma.envelope.groupBy({ by: ["status"], where: envelopeScope(ctx), _count: { _all: true } }),
  ]);
  const countByStatus = Object.fromEntries(counts.map((c) => [c.status, c._count._all])) as Record<string, number>;
  return { items, total, page, pageSize, countByStatus };
}

export async function envelopeDetail(id: string) {
  return prisma.envelope.findUniqueOrThrow({
    where: { id },
    include: {
      documents: true,
      recipients: {
        orderBy: [{ routingOrder: "asc" }, { createdAt: "asc" }],
        include: { attachments: { select: { id: true, name: true, sizeBytes: true, sha256: true } } },
      },
      fields: { orderBy: [{ page: "asc" }, { y: "asc" }] },
      createdBy: { select: { id: true, name: true, email: true } },
      folder: true,
    },
  });
}

/** Strip secrets before sending recipients to the browser. */
export function publicRecipient<T extends { accessCodeHash: string | null; otpHash: string | null }>(r: T) {
  const { accessCodeHash, otpHash, ...rest } = r;
  void otpHash;
  return { ...rest, hasAccessCode: Boolean(accessCodeHash) };
}
