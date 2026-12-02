import { createHash } from "node:crypto";

/** Pure hash-chain helpers (no DB) so they are unit-testable. */

export const GENESIS_HASH = "0".repeat(64);

export interface ChainEventInput {
  envelopeId: string;
  seq: number;
  type: string;
  actorType: string;
  actorId: string | null;
  actorEmail: string | null;
  actorName: string | null;
  ip: string | null;
  userAgent: string | null;
  data: unknown;
  createdAt: Date;
}

export interface ChainEvent extends ChainEventInput {
  prevHash: string;
  hash: string;
}

/** Deterministic JSON: object keys sorted recursively. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

export function computeEventHash(prevHash: string, e: ChainEventInput): string {
  const body = canonicalJson({
    envelopeId: e.envelopeId,
    seq: e.seq,
    type: e.type,
    actorType: e.actorType,
    actorId: e.actorId,
    actorEmail: e.actorEmail,
    actorName: e.actorName,
    ip: e.ip,
    userAgent: e.userAgent,
    data: e.data ?? {},
    createdAt: e.createdAt.toISOString(),
  });
  return createHash("sha256").update(prevHash).update("\n").update(body).digest("hex");
}

export function buildEvent(prev: { hash: string; seq: number } | null, input: Omit<ChainEventInput, "seq">): ChainEvent {
  const seq = prev ? prev.seq + 1 : 1;
  const prevHash = prev ? prev.hash : GENESIS_HASH;
  const full: ChainEventInput = { ...input, seq };
  return { ...full, prevHash, hash: computeEventHash(prevHash, full) };
}

export interface ChainVerification {
  valid: boolean;
  /** seq of the first broken event, when invalid */
  brokenAt?: number;
  reason?: string;
}

export function verifyChain(events: ChainEvent[]): ChainVerification {
  const sorted = [...events].sort((a, b) => a.seq - b.seq);
  let prevHash = GENESIS_HASH;
  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i];
    if (e.seq !== i + 1) return { valid: false, brokenAt: e.seq, reason: "sequence gap" };
    if (e.prevHash !== prevHash) return { valid: false, brokenAt: e.seq, reason: "prevHash mismatch" };
    const expected = computeEventHash(prevHash, e);
    if (expected !== e.hash) return { valid: false, brokenAt: e.seq, reason: "hash mismatch (event altered)" };
    prevHash = e.hash;
  }
  return { valid: true };
}
