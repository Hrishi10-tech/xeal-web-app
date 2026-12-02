"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";

export interface PageMeta {
  width: number;
  height: number;
}

let pdfjsPromise: Promise<typeof import("pdfjs-dist")> | null = null;
function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((m) => {
      m.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      return m;
    });
  }
  return pdfjsPromise;
}

/**
 * Renders PDF pages as white paper. Page boxes are sized from server metadata so overlays can be placed
 * before the canvas paints. Pages render lazily when they scroll near the viewport.
 */
export function PdfPages({
  url,
  pages,
  renderOverlay,
  className,
  onPagePointerDown,
}: {
  url: string;
  pages: PageMeta[];
  renderOverlay?: (pageIndex: number) => ReactNode;
  className?: string;
  onPagePointerDown?: (pageIndex: number, e: React.PointerEvent<HTMLDivElement>) => void;
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loaded: PDFDocumentProxy | null = null;
    loadPdfjs()
      .then((pdfjs) => pdfjs.getDocument({ url }).promise)
      .then((d) => {
        loaded = d;
        if (!cancelled) setDoc(d);
      })
      .catch((e) => !cancelled && setError(e?.message ?? "Could not load the PDF"));
    return () => {
      cancelled = true;
      void loaded?.destroy();
    };
  }, [url]);

  if (error) return <div className="rounded-card border border-destructive/40 p-6 text-sm text-destructive">{error}</div>;

  return (
    <div className={className ?? "mx-auto flex w-full max-w-[900px] flex-col gap-4"}>
      {pages.map((p, i) => (
        <div
          key={i}
          data-page-index={i}
          className="paper relative w-full select-none overflow-hidden rounded-md"
          style={{ aspectRatio: `${p.width} / ${p.height}` }}
          onPointerDown={onPagePointerDown ? (e) => onPagePointerDown(i, e) : undefined}
        >
          <PageCanvas doc={doc} index={i} />
          <div className="absolute inset-0">{renderOverlay?.(i)}</div>
          <span className="pointer-events-none absolute bottom-1 right-2 text-[10px] text-neutral-400">
            {i + 1} / {pages.length}
          </span>
        </div>
      ))}
    </div>
  );
}

function PageCanvas({ doc, index }: { doc: PDFDocumentProxy | null; index: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = ref.current?.parentElement;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setVisible(true), { rootMargin: "800px" });
    io.observe(el);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => {
      io.disconnect();
      ro.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!doc || !visible || !width || !ref.current) return;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    let cancelled = false;
    (async () => {
      const page = await doc.getPage(index + 1);
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const viewport = page.getViewport({ scale: (width / base.width) * dpr });
      const canvas = ref.current!;
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext("2d")!;
      task = page.render({ canvasContext: ctx, viewport, canvas });
      await task.promise.catch(() => undefined);
      canvas.dataset.rendered = "true";
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, visible, width, index]);

  return <canvas ref={ref} className="absolute inset-0 h-full w-full" aria-label={`Page ${index + 1}`} />;
}
