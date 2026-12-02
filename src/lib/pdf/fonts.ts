import { readFile } from "node:fs/promises";
import path from "node:path";
import type { PDFDocument, PDFFont } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";

let regular: Buffer | null = null;
let bold: Buffer | null = null;
let wordmark: Buffer | null = null;

const assetsDir = () => path.join(process.cwd(), "assets");

export async function embedInter(doc: PDFDocument): Promise<{ regular: PDFFont; bold: PDFFont }> {
  doc.registerFontkit(fontkit);
  regular ??= await readFile(path.join(assetsDir(), "fonts/inter-latin-400-normal.woff"));
  bold ??= await readFile(path.join(assetsDir(), "fonts/inter-latin-700-normal.woff"));
  return {
    regular: await doc.embedFont(regular, { subset: true }),
    bold: await doc.embedFont(bold, { subset: true }),
  };
}

export async function wordmarkBlackPng(): Promise<Buffer> {
  wordmark ??= await readFile(path.join(assetsDir(), "xeal-wordmark-black.png"));
  return wordmark;
}

/** Replace characters the embedded Latin font cannot draw, so stamping never throws. */
export function drawable(font: PDFFont, text: string): string {
  const supported = new Set(font.getCharacterSet());
  return Array.from(text)
    .map((ch) => (ch === "\n" || supported.has(ch.codePointAt(0)!) ? ch : "?"))
    .join("");
}
