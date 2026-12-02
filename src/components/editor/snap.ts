/** Snap guides for the field editor (pure). Coordinates are page fractions, origin top-left. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Guides {
  page: number;
  xs: number[];
  ys: number[];
}

/**
 * Snaps a moving rect's left/center/right and top/middle/bottom to the same lines of other fields on the page
 * (and to the page center) when within the threshold. Returns the snapped position and the guide lines to draw.
 */
export function snapMove(r: Rect, others: Rect[], tx: number, ty: number): { x: number; y: number; guides: { xs: number[]; ys: number[] } } {
  const vLines = [0.5, ...others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w])];
  const hLines = [0.5, ...others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h])];
  const pick = (edges: number[], lines: number[], t: number) => {
    let best: { delta: number; line: number } | null = null;
    for (const e of edges) {
      for (const l of lines) {
        const d = l - e;
        if (Math.abs(d) <= t && (!best || Math.abs(d) < Math.abs(best.delta))) best = { delta: d, line: l };
      }
    }
    return best;
  };
  const sx = pick([r.x, r.x + r.w / 2, r.x + r.w], vLines, tx);
  const sy = pick([r.y, r.y + r.h / 2, r.y + r.h], hLines, ty);
  const x = Math.min(Math.max(r.x + (sx?.delta ?? 0), 0), 1 - r.w);
  const y = Math.min(Math.max(r.y + (sy?.delta ?? 0), 0), 1 - r.h);
  return { x, y, guides: { xs: sx ? [sx.line] : [], ys: sy ? [sy.line] : [] } };
}
