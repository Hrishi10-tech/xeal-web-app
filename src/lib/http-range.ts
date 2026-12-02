/**
 * Single-range parsing for `Range: bytes=…` (RFC 9110 §14). Pure and unit tested.
 *  - null: no usable Range header, serve the whole object (200). Multi-range requests are answered in full too,
 *    which RFC 9110 allows.
 *  - "unsatisfiable": answer 416 with `Content-Range: bytes * /size`.
 *  - { start, end }: inclusive byte offsets, answer 206.
 */
export type ByteRange = { start: number; end: number };

export function parseRange(header: string | null | undefined, size: number): ByteRange | "unsatisfiable" | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null; // other units, multiple ranges or malformed: ignore
  const [, a, b] = m;
  if (a === "" && b === "") return null;
  if (size === 0) return "unsatisfiable";
  if (a === "") {
    // Suffix range: the last N bytes
    const n = Number(b);
    if (n === 0) return "unsatisfiable";
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(a);
  if (start >= size) return "unsatisfiable";
  const end = b === "" ? size - 1 : Math.min(Number(b), size - 1);
  if (end < start) return null;
  return { start, end };
}
