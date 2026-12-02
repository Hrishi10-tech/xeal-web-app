// Builds assets/sample/sample-agreement.pdf (2 pages) used by the seed script and tests.
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { writeFileSync } from "node:fs";

const doc = await PDFDocument.create();
const font = await doc.embedFont(StandardFonts.Helvetica);
const bold = await doc.embedFont(StandardFonts.HelveticaBold);
doc.setTitle("Mutual Non-Disclosure Agreement (sample)");
const lorem =
  "The parties wish to explore a business relationship and, in connection with it, may disclose confidential information to each other. Each party agrees to hold the other party's confidential information in strict confidence, to use it only to evaluate the relationship, and to return or destroy it on request.";
function wrap(text, size, max) {
  const words = text.split(" ");
  const lines = [];
  let line = "";
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(t, size) > max) {
      lines.push(line);
      line = w;
    } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}
for (let p = 0; p < 2; p++) {
  const page = doc.addPage([612, 792]);
  let y = 730;
  page.drawText(p === 0 ? "Mutual Non-Disclosure Agreement" : "Signatures", { x: 60, y, size: 20, font: bold });
  y -= 30;
  page.drawText("SAMPLE DOCUMENT FOR XEAL", { x: 60, y, size: 9, font, color: rgb(0.4, 0.4, 0.4) });
  y -= 30;
  const paras = p === 0 ? 6 : 2;
  for (let i = 0; i < paras; i++) {
    page.drawText(`${i + 1 + p * 6}.`, { x: 60, y, size: 11, font: bold });
    for (const ln of wrap(lorem, 11, 470)) {
      page.drawText(ln, { x: 80, y, size: 11, font });
      y -= 15;
    }
    y -= 10;
  }
  if (p === 1) {
    for (const [i, who] of ["Disclosing Party", "Receiving Party"].entries()) {
      const by = 380 - i * 150;
      page.drawText(who, { x: 60, y: by + 70, size: 12, font: bold });
      page.drawLine({ start: { x: 60, y: by + 20 }, end: { x: 300, y: by + 20 }, thickness: 0.8 });
      page.drawText("Signature", { x: 60, y: by + 8, size: 8, font, color: rgb(0.4, 0.4, 0.4) });
      page.drawLine({ start: { x: 340, y: by + 20 }, end: { x: 540, y: by + 20 }, thickness: 0.8 });
      page.drawText("Date", { x: 340, y: by + 8, size: 8, font, color: rgb(0.4, 0.4, 0.4) });
      page.drawLine({ start: { x: 60, y: by - 15 }, end: { x: 300, y: by - 15 }, thickness: 0.8 });
      page.drawText("Printed name", { x: 60, y: by - 27, size: 8, font, color: rgb(0.4, 0.4, 0.4) });
    }
  }
}
writeFileSync("assets/sample/sample-agreement.pdf", await doc.save());
console.log("wrote assets/sample/sample-agreement.pdf");
