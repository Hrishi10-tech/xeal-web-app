"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/** Renders a UTC timestamp in the viewer's own time zone (client-side only, to avoid hydration mismatch). */
export function LocalTime({ iso, mode = "datetime", className }: { iso: string | Date | null | undefined; mode?: "datetime" | "date" | "relative"; className?: string }) {
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  // Minute-granular clock so the snapshot is stable between renders.
  const now = useSyncExternalStore(subscribe, () => Math.floor(Date.now() / 60000) * 60000, () => 0);
  if (!iso) return <span className={className}>—</span>;
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const utc = d.toISOString();
  if (!mounted) return <time dateTime={utc} className={className}>{utc.slice(0, 10)}</time>;
  let text: string;
  if (mode === "relative") {
    const diff = (now - d.getTime()) / 1000;
    const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
    if (Math.abs(diff) < 60) text = "just now";
    else if (Math.abs(diff) < 3600) text = rtf.format(-Math.round(diff / 60), "minute");
    else if (Math.abs(diff) < 86400) text = rtf.format(-Math.round(diff / 3600), "hour");
    else if (Math.abs(diff) < 86400 * 7) text = rtf.format(-Math.round(diff / 86400), "day");
    else text = d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  } else if (mode === "date") {
    text = d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  } else {
    text = d.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short" });
  }
  return (
    <time dateTime={utc} title={utc} className={className}>
      {text}
    </time>
  );
}
