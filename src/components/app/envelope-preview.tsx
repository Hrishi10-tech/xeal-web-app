"use client";

import { useState } from "react";
import { PdfPages, type PageMeta } from "@/components/pdf/pdf-pages";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/app/icons";

export interface PreviewField {
  id: string;
  type: string;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  recipientIndex: number;
  filled: boolean;
}

const LABEL: Record<string, string> = {
  SIGNATURE: "Signature",
  INITIALS: "Initials",
  DATE_SIGNED: "Date",
  NAME: "Name",
  EMAIL: "Email",
  COMPANY: "Company",
  TEXT: "Text",
  CHECKBOX: "",
  DROPDOWN: "Choice",
};

/** Read-only document preview with placed fields, collapsed by default to keep the page light on phones. */
export function EnvelopePreview({ url, pages, fields, defaultOpen = false }: { url: string; pages: PageMeta[]; fields: PreviewField[]; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <Button variant="outline" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="toggle-preview">
        <Icon name="eye" className="size-4" /> {open ? "Hide document" : "Preview document"}
      </Button>
      {open && (
        <div className="mt-4 rounded-card border border-border bg-raised p-2 sm:p-4">
          <PdfPages
            url={url}
            pages={pages}
            renderOverlay={(pageIndex) =>
              fields
                .filter((f) => f.page === pageIndex)
                .map((f) => (
                  <div
                    key={f.id}
                    className={
                      "absolute flex items-center gap-1 overflow-hidden rounded-[4px] border-2 px-1 text-[10px] font-medium text-neutral-800 " +
                      (f.filled ? "border-[#3DDC97] bg-[#3DDC97]/15" : "border-dashed border-neutral-500 bg-neutral-200/60")
                    }
                    style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` }}
                    aria-label={`${LABEL[f.type] || f.type} for recipient ${f.recipientIndex}`}
                  >
                    <span className="shrink-0 rounded bg-neutral-900 px-1 text-[9px] leading-4 text-white">{f.recipientIndex}</span>
                    <span className="truncate">{LABEL[f.type]}</span>
                  </div>
                ))
            }
          />
        </div>
      )}
    </div>
  );
}
