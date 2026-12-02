import { describe, it, expect } from "vitest";
import { isSweepable, canClaim, canRetry, afterFailure, backoffSeconds, SYNCHRONOUS_TYPES } from "@/lib/email/policy";

const now = new Date("2026-12-01T12:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);
const ahead = (ms: number) => new Date(now.getTime() + ms);

describe("outbox sweeper", () => {
  it("re-enqueues QUEUED rows overdue by more than 2 minutes", () => {
    expect(isSweepable({ status: "QUEUED", queuedAt: ago(121_000), nextAttemptAt: null, lockedUntil: null }, now)).toBe(true);
  });
  it("leaves fresh rows to the normal dispatch", () => {
    expect(isSweepable({ status: "QUEUED", queuedAt: ago(30_000), nextAttemptAt: null, lockedUntil: null }, now)).toBe(false);
  });
  it("respects a scheduled retry (nextAttemptAt) instead of the original queue time", () => {
    expect(isSweepable({ status: "QUEUED", queuedAt: ago(3600_000), nextAttemptAt: ahead(60_000), lockedUntil: null }, now)).toBe(false);
    expect(isSweepable({ status: "QUEUED", queuedAt: ago(3600_000), nextAttemptAt: ago(130_000), lockedUntil: null }, now)).toBe(true);
  });
  it("never touches a row whose lease is held by a worker", () => {
    expect(isSweepable({ status: "QUEUED", queuedAt: ago(3600_000), nextAttemptAt: null, lockedUntil: ahead(10_000) }, now)).toBe(false);
  });
  it("picks up a row whose lease expired (crashed worker)", () => {
    expect(isSweepable({ status: "QUEUED", queuedAt: ago(3600_000), nextAttemptAt: null, lockedUntil: ago(1) }, now)).toBe(true);
  });
  it("never re-enqueues final states", () => {
    for (const status of ["SENT", "FAILED", "CANCELLED"] as const) {
      expect(isSweepable({ status, queuedAt: ago(3600_000), nextAttemptAt: null, lockedUntil: null }, now)).toBe(false);
    }
  });
});

describe("idempotent delivery", () => {
  it("a SENT delivery can never be claimed again", () => {
    expect(canClaim({ status: "SENT", lockedUntil: null }, now)).toBe(false);
  });
  it("FAILED and CANCELLED are final until an explicit retry", () => {
    expect(canClaim({ status: "FAILED", lockedUntil: null }, now)).toBe(false);
    expect(canClaim({ status: "CANCELLED", lockedUntil: null }, now)).toBe(false);
  });
  it("two workers cannot hold the same delivery", () => {
    expect(canClaim({ status: "QUEUED", lockedUntil: ahead(60_000) }, now)).toBe(false);
    expect(canClaim({ status: "QUEUED", lockedUntil: null }, now)).toBe(true);
  });
  it("emails that carry secrets are never sent by the worker", () => {
    expect([...SYNCHRONOUS_TYPES].sort()).toEqual(["otp", "password_reset", "verify_email"]);
  });
});

describe("retry policy", () => {
  it("backs off exponentially and caps at an hour", () => {
    expect([1, 2, 3, 4].map((n) => backoffSeconds(n, 30))).toEqual([30, 120, 480, 1920]);
    expect(backoffSeconds(10, 30)).toBe(3600);
  });
  it("fails for good after the last attempt", () => {
    expect(afterFailure(1, 5, 30)).toEqual({ kind: "retry", delaySeconds: 30 });
    expect(afterFailure(4, 5, 30)).toEqual({ kind: "retry", delaySeconds: 1920 });
    expect(afterFailure(5, 5, 30)).toEqual({ kind: "failed" });
  });
});

describe("canRetry (manual Retry)", () => {
  const now = new Date("2026-01-01T12:00:00Z");
  const later = new Date(now.getTime() + 60_000);
  const earlier = new Date(now.getTime() - 1);
  it("resets FAILED deliveries", () => {
    expect(canRetry({ status: "FAILED", lockedUntil: null }, now)).toBe(true);
  });
  it("never resets a QUEUED delivery a worker is sending (live lease)", () => {
    expect(canRetry({ status: "QUEUED", lockedUntil: later }, now)).toBe(false);
  });
  it("resets a QUEUED delivery with no lease or an expired one", () => {
    expect(canRetry({ status: "QUEUED", lockedUntil: null }, now)).toBe(true);
    expect(canRetry({ status: "QUEUED", lockedUntil: earlier }, now)).toBe(true);
  });
  it("never touches SENT or CANCELLED", () => {
    expect(canRetry({ status: "SENT", lockedUntil: null }, now)).toBe(false);
    expect(canRetry({ status: "CANCELLED", lockedUntil: null }, now)).toBe(false);
  });
});
