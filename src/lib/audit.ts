import { prisma } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { buildEvent, verifyChain, type ChainEvent } from "@/lib/audit-chain";

export type AuditType =
  | "envelope.created"
  | "envelope.sent"
  | "envelope.viewed"
  | "envelope.completed"
  | "envelope.voided"
  | "envelope.declined"
  | "envelope.expired"
  | "envelope.corrected"
  | "envelope.discarded"
  | "envelope.submitted"
  | "envelope.approved"
  | "envelope.rejected"
  | "envelope.withdrawn"
  | "recipient.notified"
  | "recipient.viewed"
  | "recipient.access_code_passed"
  | "recipient.access_code_failed"
  | "recipient.otp_sent"
  | "recipient.otp_passed"
  | "recipient.otp_failed"
  | "recipient.consented"
  | "recipient.signed"
  | "recipient.approved"
  | "recipient.declined"
  | "recipient.reassigned"
  | "recipient.reminded"
  | "recipient.resent"
  | "recipient.reauthenticated"
  | "recipient.attachment_added"
  | "document.uploaded"
  | "document.sealed"
  | "document.emailed"
  | "email.sent"
  | "email.failed";

export interface AuditActor {
  type: "user" | "recipient" | "system" | "api";
  id?: string | null;
  email?: string | null;
  name?: string | null;
}

export interface AuditContext {
  ip?: string | null;
  userAgent?: string | null;
}

type Tx = Prisma.TransactionClient;

/**
 * Appends a hash-chained event. Serialized per envelope with a transaction-scoped advisory lock,
 * so concurrent writers can never fork the chain.
 */
export async function appendAudit(
  envelopeId: string,
  type: AuditType,
  actor: AuditActor,
  ctx: AuditContext = {},
  data: Record<string, unknown> = {},
  tx?: Tx,
) {
  const run = async (t: Tx) => {
    await t.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"audit:" + envelopeId}, 0))`;
    const prev = await t.auditEvent.findFirst({
      where: { envelopeId },
      orderBy: { seq: "desc" },
      select: { seq: true, hash: true },
    });
    const ev = buildEvent(prev, {
      envelopeId,
      type,
      actorType: actor.type,
      actorId: actor.id ?? null,
      actorEmail: actor.email ?? null,
      actorName: actor.name ?? null,
      ip: ctx.ip ?? null,
      userAgent: ctx.userAgent ?? null,
      data,
      // Truncate to ms: Postgres timestamptz(3) round-trips exactly.
      createdAt: new Date(Math.floor(Date.now())),
    });
    return t.auditEvent.create({
      data: {
        envelopeId,
        seq: ev.seq,
        type: ev.type,
        actorType: ev.actorType,
        actorId: ev.actorId,
        actorEmail: ev.actorEmail,
        actorName: ev.actorName,
        ip: ev.ip,
        userAgent: ev.userAgent,
        data: ev.data as Prisma.InputJsonValue,
        createdAt: ev.createdAt,
        prevHash: ev.prevHash,
        hash: ev.hash,
      },
    });
  };
  if (tx) return run(tx);
  return prisma.$transaction(run);
}

export async function loadChain(envelopeId: string): Promise<ChainEvent[]> {
  const rows = await prisma.auditEvent.findMany({ where: { envelopeId }, orderBy: { seq: "asc" } });
  return rows.map((r) => ({
    envelopeId: r.envelopeId,
    seq: r.seq,
    type: r.type,
    actorType: r.actorType,
    actorId: r.actorId,
    actorEmail: r.actorEmail,
    actorName: r.actorName,
    ip: r.ip,
    userAgent: r.userAgent,
    data: r.data,
    createdAt: r.createdAt,
    prevHash: r.prevHash,
    hash: r.hash,
  }));
}

export async function verifyEnvelopeChain(envelopeId: string) {
  const events = await loadChain(envelopeId);
  return { ...verifyChain(events), count: events.length, head: events.at(-1)?.hash ?? null };
}
