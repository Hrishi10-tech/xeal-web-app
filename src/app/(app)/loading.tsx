/** Shown while any app page loads (dashboard, templates, envelope, settings). */
export default function Loading() {
  return (
    <div className="space-y-4" aria-busy="true" aria-live="polite" data-testid="page-loading">
      <span className="sr-only">Loading…</span>
      <div className="h-8 w-48 animate-pulse rounded-lg bg-raised" />
      <div className="h-4 w-72 animate-pulse rounded bg-raised" />
      <div className="space-y-px overflow-hidden rounded-card border border-border">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="h-16 animate-pulse bg-surface" />
        ))}
      </div>
    </div>
  );
}
