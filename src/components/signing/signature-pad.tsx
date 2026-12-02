"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Icon } from "@/components/app/icons";
import { cn } from "@/lib/utils";

const INK = "#111111";

/** Crops transparent margins and returns a PNG data URL. */
function trimCanvas(src: HTMLCanvasElement): string | null {
  const ctx = src.getContext("2d")!;
  const { width, height } = src;
  const data = ctx.getImageData(0, 0, width, height).data;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  const pad = 8;
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(width - 1, maxX + pad);
  maxY = Math.min(height - 1, maxY + pad);
  const out = document.createElement("canvas");
  out.width = maxX - minX + 1;
  out.height = maxY - minY + 1;
  out.getContext("2d")!.drawImage(src, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
  return out.toDataURL("image/png");
}

function DrawTab({ onChange }: { onChange: (v: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const c = ref.current!;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const rect = c.getBoundingClientRect();
    c.width = Math.floor(rect.width * dpr);
    c.height = Math.floor(rect.height * dpr);
    const ctx = c.getContext("2d")!;
    ctx.scale(dpr, dpr);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.6;
  }, []);

  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  return (
    <div className="space-y-2">
      <div className="relative rounded-xl border border-border bg-white">
        <canvas
          ref={ref}
          data-testid="signature-canvas"
          className="h-44 w-full touch-none rounded-xl sm:h-48"
          onPointerDown={(e) => {
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            drawing.current = true;
            last.current = pos(e);
            const ctx = ref.current!.getContext("2d")!;
            ctx.beginPath();
            ctx.arc(last.current.x, last.current.y, 1.2, 0, Math.PI * 2);
            ctx.fillStyle = INK;
            ctx.fill();
          }}
          onPointerMove={(e) => {
            if (!drawing.current || !last.current) return;
            const p = pos(e);
            const ctx = ref.current!.getContext("2d")!;
            const mid = { x: (last.current.x + p.x) / 2, y: (last.current.y + p.y) / 2 };
            ctx.beginPath();
            ctx.moveTo(last.current.x, last.current.y);
            ctx.quadraticCurveTo(last.current.x, last.current.y, mid.x, mid.y);
            ctx.lineTo(p.x, p.y);
            ctx.stroke();
            last.current = p;
            if (empty) setEmpty(false);
          }}
          onPointerUp={() => {
            drawing.current = false;
            last.current = null;
            onChange(trimCanvas(ref.current!));
          }}
          onPointerCancel={() => (drawing.current = false)}
        />
        <div className="pointer-events-none absolute inset-x-6 bottom-10 border-b border-neutral-300" />
        {empty && <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-neutral-400">Draw here</span>}
      </div>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          const c = ref.current!;
          c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
          setEmpty(true);
          onChange(null);
        }}
      >
        <Icon name="undo" className="size-4" /> Clear
      </Button>
    </div>
  );
}

async function renderTyped(text: string): Promise<string | null> {
  if (!text.trim()) return null;
  await document.fonts.load('700 96px "Caveat"');
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d")!;
  ctx.font = '700 96px "Caveat"';
  const w = Math.ceil(ctx.measureText(text).width) + 40;
  c.width = Math.min(w, 2400);
  c.height = 150;
  ctx.font = '700 96px "Caveat"';
  ctx.fillStyle = INK;
  ctx.textBaseline = "middle";
  ctx.fillText(text, 20, 78, c.width - 40);
  return trimCanvas(c);
}

function TypeTab({ defaultText, onChange }: { defaultText: string; onChange: (v: string | null) => void }) {
  const [text, setText] = useState(defaultText);
  useEffect(() => {
    let alive = true;
    renderTyped(text).then((v) => alive && onChange(v));
    return () => {
      alive = false;
    };
  }, [text, onChange]);
  return (
    <div className="space-y-3">
      <Input value={text} onChange={(e) => setText(e.target.value.slice(0, 60))} aria-label="Type your name" data-testid="typed-signature-input" />
      <div className="flex h-36 items-center justify-center overflow-hidden rounded-xl border border-border bg-white px-4">
        <span className="truncate text-5xl text-neutral-900" style={{ fontFamily: '"Caveat", cursive', fontWeight: 700 }}>
          {text || " "}
        </span>
      </div>
    </div>
  );
}

function UploadTab({ onChange }: { onChange: (v: string | null) => void }) {
  const [preview, setPreview] = useState<string | null>(null);
  return (
    <div className="space-y-3">
      <label className="flex h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-raised text-sm text-muted-foreground">
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt="Uploaded signature" className="max-h-28 max-w-full rounded bg-white p-2" />
        ) : (
          <>
            <Icon name="image" className="size-6" /> Choose a PNG or JPG of your signature
          </>
        )}
        <input
          type="file"
          accept="image/png,image/jpeg"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f || f.size > 4 * 1024 * 1024) return;
            const bmp = await createImageBitmap(f);
            // Re-encode through a canvas: strips metadata, normalises to PNG, and caps the size.
            const scale = Math.min(1, 1200 / bmp.width, 400 / bmp.height);
            const c = document.createElement("canvas");
            c.width = Math.round(bmp.width * scale);
            c.height = Math.round(bmp.height * scale);
            const ctx = c.getContext("2d")!;
            ctx.drawImage(bmp, 0, 0, c.width, c.height);
            // Make near-white pixels transparent so the signature sits cleanly on the page.
            const img = ctx.getImageData(0, 0, c.width, c.height);
            for (let i = 0; i < img.data.length; i += 4) {
              if (img.data[i] > 235 && img.data[i + 1] > 235 && img.data[i + 2] > 235) img.data[i + 3] = 0;
            }
            ctx.putImageData(img, 0, 0);
            const v = trimCanvas(c);
            setPreview(v);
            onChange(v);
          }}
        />
      </label>
    </div>
  );
}

/** Draw, type or upload. Calls onAdopt with a PNG data URL. */
export function SignatureCreator({
  kind,
  defaultText,
  onAdopt,
}: {
  kind: "signature" | "initials";
  defaultText: string;
  onAdopt: (dataUrl: string) => void;
}) {
  const [tab, setTab] = useState<"draw" | "type" | "upload">("type");
  const [value, setValue] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-raised p-1" role="tablist">
        {(["type", "draw", "upload"] as const).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => {
              setTab(t);
              setValue(null);
            }}
            className={cn("rounded-lg py-2 text-sm font-medium capitalize text-muted-foreground", tab === t && "bg-background text-primary")}
            data-testid={`sig-tab-${t}`}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === "draw" && <DrawTab onChange={setValue} />}
      {tab === "type" && <TypeTab defaultText={defaultText} onChange={setValue} />}
      {tab === "upload" && <UploadTab onChange={setValue} />}
      <Button className="w-full" size="lg" disabled={!value} onClick={() => value && onAdopt(value)} data-testid="adopt-signature">
        Adopt and {kind === "initials" ? "initial" : "sign"}
      </Button>
      <p className="text-center text-xs text-muted-foreground">
        By adopting, you agree this mark is your electronic {kind === "initials" ? "initials" : "signature"}.
      </p>
    </div>
  );
}
