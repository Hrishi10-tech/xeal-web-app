import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseRange } from "@/lib/http-range";
import { proxyUrl, verifySignedFileUrl, storage, setStorage } from "@/lib/storage";
import { buildCsp } from "@/lib/csp";

describe("parseRange", () => {
  it("serves the whole object without a Range header", () => {
    expect(parseRange(null, 100)).toBeNull();
    expect(parseRange("", 100)).toBeNull();
  });
  it("parses bounded, open-ended and suffix ranges", () => {
    expect(parseRange("bytes=0-4", 100)).toEqual({ start: 0, end: 4 });
    expect(parseRange("bytes=90-", 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange("bytes=-500", 100)).toEqual({ start: 0, end: 99 });
  });
  it("clamps an end past the object to the last byte", () => {
    expect(parseRange("bytes=50-1000", 100)).toEqual({ start: 50, end: 99 });
  });
  it("is unsatisfiable when the start is past the end of the object", () => {
    expect(parseRange("bytes=100-", 100)).toBe("unsatisfiable");
    expect(parseRange("bytes=-0", 100)).toBe("unsatisfiable");
    expect(parseRange("bytes=0-1", 0)).toBe("unsatisfiable");
  });
  it("ignores multi-range, other units and malformed headers (answers in full)", () => {
    expect(parseRange("bytes=0-1,5-6", 100)).toBeNull();
    expect(parseRange("items=0-1", 100)).toBeNull();
    expect(parseRange("bytes=5-2", 100)).toBeNull();
    expect(parseRange("bytes=abc", 100)).toBeNull();
  });
});

describe("signed /api/files URLs", () => {
  const q = (u: string) => new URL(u).searchParams;
  it("are on the app origin and verify with their key, filename and type", () => {
    const u = proxyUrl("docs/org/abc.pdf", { filename: "Lease.pdf", contentType: "application/pdf" });
    expect(u.startsWith("http://localhost:3000/api/files?")).toBe(true);
    expect(verifySignedFileUrl(q(u))).toEqual({ key: "docs/org/abc.pdf", filename: "Lease.pdf", contentType: "application/pdf" });
  });
  it("reject a changed key, filename or type", () => {
    const u = proxyUrl("docs/org/abc.pdf", { contentType: "application/pdf" });
    for (const [k, v] of [["k", "docs/org/other.pdf"], ["f", "x.html"], ["t", "text/html"]]) {
      const p = q(u);
      p.set(k, v);
      expect(verifySignedFileUrl(p)).toBeNull();
    }
  });
  it("reject an expired URL", () => {
    const u = proxyUrl("a.pdf", { ttlSeconds: -1 });
    expect(verifySignedFileUrl(q(u))).toBeNull();
  });
});

describe("local driver head/stream", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "xeal-storage-"));
    process.env.STORAGE_LOCAL_DIR = dir;
    setStorage(null);
  });
  afterAll(async () => {
    setStorage(null);
    await rm(dir, { recursive: true, force: true });
  });
  it("reports size, streams a byte range, and returns null for a missing object", async () => {
    const s = storage();
    await s.put("t/a.bin", Buffer.from("0123456789"), { contentType: "application/octet-stream" });
    expect(await s.head("t/a.bin")).toEqual({ size: 10 });
    expect(await s.head("t/missing.bin")).toBeNull();
    const text = await new Response(await s.stream("t/a.bin", { start: 2, end: 5 })).text();
    expect(text).toBe("2345");
    expect(await new Response(await s.stream("t/a.bin")).text()).toBe("0123456789");
    expect(await s.signedUrl("t/a.bin")).toMatch(/^http:\/\/localhost:3000\/api\/files\?/);
  });
});

describe("CSP storage origins", () => {
  it("adds nothing in proxy mode", () => {
    const csp = buildCsp({ nonce: "n", dev: false, frameAncestors: [], storageOrigins: [] });
    expect(csp).toContain("img-src 'self' data: blob:;");
    expect(csp).toContain("connect-src 'self';");
  });
});
