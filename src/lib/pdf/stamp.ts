import { PDFDocument, rgb, degrees, type PDFFont, type PDFPage } from "pdf-lib";
import { embedInter, drawable } from "@/lib/pdf/fonts";
import { placeBox } from "@/lib/pdf/geometry";

export interface StampField {
  type: "SIGNATURE" | "INITIALS" | "DATE_SIGNED" | "NAME" | "EMAIL" | "COMPANY" | "TEXT" | "CHECKBOX" | "DROPDOWN";
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  value: string | null;
}

/** Part 11 manifestation printed under each signature: printed name, date/time, meaning. */
export interface SignatureManifest {
  printedName: string;
  signedAt: string;
  meaning?: string;
}

const INK = rgb(0.06, 0.06, 0.08);

function dataUrlToBytes(dataUrl: string): { bytes: Buffer; kind: "png" | "jpg" } | null {
  const m = dataUrl.match(/^data:image\/(png|jpe?g);base64,(.+)$/);
  if (!m) return null;
  return { bytes: Buffer.from(m[2], "base64"), kind: m[1] === "png" ? "png" : "jpg" };
}

function fitText(font: PDFFont, text: string, maxW: number, maxH: number) {
  let size = Math.min(maxH * 0.62, 14);
  while (size > 5 && font.widthOfTextAtSize(text, size) > maxW - 4) size -= 0.5;
  return size;
}

/**
 * Draws every filled field onto the PDF permanently (flattening). Returns new PDF bytes.
 * Signature and initials values are PNG/JPEG data URLs; checkbox is "true"/"false"; others are text.
 */
export async function stampFields(
  original: Buffer,
  fields: StampField[],
  manifests?: Map<number, SignatureManifest>,
): Promise<Buffer> {
  const doc = await PDFDocument.load(original);
  const fonts = await embedInter(doc);
  const pages = doc.getPages();

  for (const [i, f] of fields.entries()) {
    if (f.value == null || f.value === "") continue;
    const page: PDFPage | undefined = pages[f.page];
    if (!page) continue;
    const crop = page.getCropBox();
    const rotation = ((page.getRotation().angle % 360) + 360) % 360;
    const box = placeBox(f, crop, rotation);

    if (f.type === "SIGNATURE" || f.type === "INITIALS") {
      const img = dataUrlToBytes(f.value);
      if (!img) continue;
      const embedded = img.kind === "png" ? await doc.embedPng(img.bytes) : await doc.embedJpg(img.bytes);
      const manifest = manifests?.get(i);
      const imgAreaH = manifest ? box.height * 0.72 : box.height;
      const scale = Math.min(box.width / embedded.width, imgAreaH / embedded.height);
      const w = embedded.width * scale;
      const hgt = embedded.height * scale;
      // Signatures sit on the bottom of their box (where the signature line usually is). With a Part 11
      // manifest, the image sits directly above the printed name/date/meaning caption.
      const offY = manifest ? box.height - imgAreaH : 0; // distance from box bottom
      const r = degrees(box.rotate);
      const pos = rotateOffset(box, 0, offY);
      page.drawImage(embedded, { x: pos.x, y: pos.y, width: w, height: hgt, rotate: r });
      if (manifest) {
        const line = drawable(fonts.regular, `${manifest.printedName} · ${manifest.signedAt}${manifest.meaning ? ` · ${manifest.meaning}` : ""}`);
        const size = fitText(fonts.regular, line, box.width, box.height * 0.28);
        const tp = rotateOffset(box, 1, 1);
        page.drawText(line, { x: tp.x, y: tp.y, size, font: fonts.regular, color: INK, rotate: r });
      }
      continue;
    }

    if (f.type === "CHECKBOX") {
      if (f.value !== "true") continue;
      const s = Math.min(box.width, box.height);
      const p1 = rotateOffset(box, s * 0.2, s * 0.5);
      const p2 = rotateOffset(box, s * 0.42, s * 0.22);
      const p3 = rotateOffset(box, s * 0.82, s * 0.8);
      const thickness = Math.max(1.2, s * 0.12);
      page.drawLine({ start: p1, end: p2, thickness, color: INK });
      page.drawLine({ start: p2, end: p3, thickness, color: INK });
      continue;
    }

    const text = drawable(fonts.regular, f.value.replace(/\s+/g, " ").trim());
    const size = fitText(fonts.regular, text, box.width, box.height);
    const baseline = (box.height - size) / 2 + size * 0.22;
    const tp = rotateOffset(box, 2, baseline);
    page.drawText(text, { x: tp.x, y: tp.y, size, font: fonts.regular, color: INK, rotate: degrees(box.rotate) });
  }

  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

/**
 * Offset (dx right, dy up, in the box's own upright frame) from the box anchor into user space.
 */
function rotateOffset(box: { x: number; y: number; rotate: number }, dx: number, dy: number) {
  const rad = (box.rotate * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { x: box.x + dx * cos - dy * sin, y: box.y + dx * sin + dy * cos };
}
