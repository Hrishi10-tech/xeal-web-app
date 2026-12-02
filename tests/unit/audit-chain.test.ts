import { describe, it, expect } from "vitest";
import { buildEvent, verifyChain, canonicalJson, GENESIS_HASH, type ChainEvent } from "@/lib/audit-chain";

function chain(n: number): ChainEvent[] {
  const out: ChainEvent[] = [];
  for (let i = 0; i < n; i++) {
    out.push(
      buildEvent(out.at(-1) ?? null, {
        envelopeId: "env_1",
        type: i === 0 ? "envelope.created" : "recipient.signed",
        actorType: "recipient",
        actorId: `r${i}`,
        actorEmail: `r${i}@example.com`,
        actorName: `R ${i}`,
        ip: "203.0.113.7",
        userAgent: "test",
        data: { i, nested: { b: 2, a: 1 } },
        createdAt: new Date(Date.UTC(2026, 11, 1, 10, 0, i)),
      }),
    );
  }
  return out;
}

describe("canonical JSON", () => {
  it("is key-order independent", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } })).toBe(canonicalJson({ a: { c: [3, { y: 2, z: 1 }], d: 2 }, b: 1 }));
  });
  it("drops undefined values", () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
  });
});

describe("hash chain", () => {
  it("links from the genesis hash", () => {
    const c = chain(3);
    expect(c[0].prevHash).toBe(GENESIS_HASH);
    expect(c[1].prevHash).toBe(c[0].hash);
    expect(c.map((e) => e.seq)).toEqual([1, 2, 3]);
  });

  it("verifies an untouched chain", () => {
    expect(verifyChain(chain(5))).toEqual({ valid: true });
  });

  it("detects an edited event", () => {
    const c = chain(5);
    c[2] = { ...c[2], ip: "198.51.100.1" };
    const v = verifyChain(c);
    expect(v.valid).toBe(false);
    expect(v.brokenAt).toBe(3);
    expect(v.reason).toMatch(/altered/);
  });

  it("detects edited data even when the hash is recomputed for that one event", () => {
    const c = chain(4);
    const forged = buildEvent({ seq: 1, hash: c[0].hash }, { ...c[1], data: { i: 999 } });
    c[1] = forged;
    const v = verifyChain(c);
    expect(v.valid).toBe(false);
    expect(v.brokenAt).toBe(3); // the next event's prevHash no longer matches
  });

  it("detects a deleted event", () => {
    const c = chain(4);
    c.splice(1, 1);
    expect(verifyChain(c).valid).toBe(false);
  });

  it("detects reordering by sequence gap or prevHash mismatch", () => {
    const c = chain(3);
    const swapped = [c[0], { ...c[2], seq: 2 }, { ...c[1], seq: 3 }];
    expect(verifyChain(swapped).valid).toBe(false);
  });

  it("is order-insensitive in input (sorts by seq)", () => {
    const c = chain(3).reverse();
    expect(verifyChain(c).valid).toBe(true);
  });
});
