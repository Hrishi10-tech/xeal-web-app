import type { SVGProps } from "react";

export const XEAL_GREEN = "#3DDC97";

const D =
  "M196.75 202.49L273.34 290.52A34 34 0 0 0 298.99 302.20L383.80 302.20L298.20 203.81A68 68 0 0 0 195.60 203.81L120.16 290.52A34 34 0 0 1 94.51 302.20L16.20 302.20L131.56 169.60A16 16 0 0 0 131.56 148.60M196.75 115.71L273.34 27.68A34 34 0 0 1 298.99 16.00L383.80 16.00L298.20 114.39A68 68 0 0 1 195.60 114.39L120.16 27.68A34 34 0 0 0 94.51 16.00L16.20 16.00L131.56 148.60A16 16 0 0 1 135.49 159.10";

export const XEAL_MARK_PATH = D;

/** The Xeal "X" as inline SVG so it stays sharp at any size. */
export function XealMark({
  stroke = XEAL_GREEN,
  title = "Xeal",
  className,
  ...props
}: SVGProps<SVGSVGElement> & { title?: string }) {
  return (
    <svg
      viewBox="-1 -1 402 320.2"
      fill="none"
      role="img"
      aria-label={title}
      className={className}
      {...props}
    >
      <title>{title}</title>
      <path d={D} stroke={stroke} strokeWidth={32} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
