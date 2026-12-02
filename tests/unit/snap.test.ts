import { describe, it, expect } from "vitest";
import { snapMove } from "@/components/editor/snap";

describe("snapMove", () => {
  it("snaps a left edge to a nearby field's left edge and reports the guide", () => {
    const moving = { x: 0.404, y: 0.2, w: 0.2, h: 0.05 };
    const other = { x: 0.405, y: 0.6, w: 0.3, h: 0.05 };
    const out = snapMove(moving, [other], 0.01, 0.01);
    expect(out.x).toBeCloseTo(0.405, 6);
    expect(out.y).toBeCloseTo(0.2, 6);
    expect(out.guides.xs).toEqual([0.405]);
    expect(out.guides.ys).toEqual([]);
  });
  it("snaps a center to the page center", () => {
    const out = snapMove({ x: 0.395, y: 0.1, w: 0.2, h: 0.05 }, [], 0.01, 0.01);
    expect(out.x + 0.1).toBeCloseTo(0.5, 6);
    expect(out.guides.xs).toEqual([0.5]);
  });
  it("leaves the position alone when nothing is within the threshold", () => {
    const out = snapMove({ x: 0.1, y: 0.1, w: 0.2, h: 0.05 }, [{ x: 0.8, y: 0.8, w: 0.1, h: 0.05 }], 0.01, 0.01);
    expect(out).toEqual({ x: 0.1, y: 0.1, guides: { xs: [], ys: [] } });
  });
  it("never pushes a field off the page", () => {
    const out = snapMove({ x: 0.79, y: 0.9, w: 0.2, h: 0.05 }, [{ x: 0.0, y: 0.0, w: 1.0, h: 0.95 }], 0.02, 0.02);
    expect(out.x + 0.2).toBeLessThanOrEqual(1);
    expect(out.y + 0.05).toBeLessThanOrEqual(1);
  });
});
