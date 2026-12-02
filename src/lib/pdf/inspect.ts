import { PDFDocument } from "pdf-lib";

export interface PageInfo {
  /** Display width/height in points (CropBox, after /Rotate) */
  width: number;
  height: number;
  rotation: number;
}

export class UploadValidationError extends Error {}

const PDF_MAGIC = Buffer.from("%PDF-");

export function hasPdfMagic(buf: Buffer): boolean {
  // Spec allows junk before the header within the first 1024 bytes; we require it near the start.
  const head = buf.subarray(0, 1024);
  return head.indexOf(PDF_MAGIC) !== -1;
}

/** Validates a PDF upload (magic bytes, parseable, not encrypted, has pages) and returns page geometry. */
export async function inspectPdf(buf: Buffer, maxBytes: number): Promise<{ pageCount: number; pages: PageInfo[] }> {
  if (buf.length === 0) throw new UploadValidationError("The file is empty.");
  if (buf.length > maxBytes) throw new UploadValidationError(`The file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`);
  if (!hasPdfMagic(buf)) throw new UploadValidationError("This file is not a PDF.");
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(buf, { updateMetadata: false });
  } catch (err) {
    const msg = (err as Error).message ?? "";
    if (/encrypt/i.test(msg)) throw new UploadValidationError("Password-protected PDFs are not supported.");
    throw new UploadValidationError("The PDF could not be read. It may be damaged.");
  }
  if (doc.isEncrypted) throw new UploadValidationError("Password-protected PDFs are not supported.");
  const pages = doc.getPages().map((p) => {
    const box = p.getCropBox();
    const rotation = ((p.getRotation().angle % 360) + 360) % 360;
    const swap = rotation === 90 || rotation === 270;
    return { width: swap ? box.height : box.width, height: swap ? box.width : box.height, rotation };
  });
  if (pages.length === 0) throw new UploadValidationError("The PDF has no pages.");
  if (pages.length > 500) throw new UploadValidationError("PDFs over 500 pages are not supported.");
  return { pageCount: pages.length, pages };
}
