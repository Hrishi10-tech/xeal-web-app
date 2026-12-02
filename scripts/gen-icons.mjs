// Generates favicon, apple-touch-icon and PWA icons from brand/xeal-app-icon-1024.png
import sharp from "sharp";
import { writeFileSync, mkdirSync } from "node:fs";

const src = "brand/xeal-app-icon-1024.png";
mkdirSync("public/icons", { recursive: true });

const sizes = [16, 32, 48];
const pngs = await Promise.all(sizes.map((s) => sharp(src).resize(s, s).ensureAlpha().png().toBuffer()));
// ICO container with embedded PNGs
const header = Buffer.alloc(6 + 16 * pngs.length);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(pngs.length, 4);
let offset = header.length;
pngs.forEach((buf, i) => {
  const s = sizes[i];
  const o = 6 + i * 16;
  header.writeUInt8(s >= 256 ? 0 : s, o);
  header.writeUInt8(s >= 256 ? 0 : s, o + 1);
  header.writeUInt8(0, o + 2);
  header.writeUInt8(0, o + 3);
  header.writeUInt16LE(1, o + 4);
  header.writeUInt16LE(32, o + 6);
  header.writeUInt32LE(buf.length, o + 8);
  header.writeUInt32LE(offset, o + 12);
  offset += buf.length;
});
writeFileSync("src/app/favicon.ico", Buffer.concat([header, ...pngs]));
await sharp(src).resize(180, 180).png().toFile("src/app/apple-icon.png");
await sharp(src).resize(512, 512).png().toFile("src/app/icon.png");
for (const s of [192, 512]) await sharp(src).resize(s, s).png().toFile(`public/icons/icon-${s}.png`);
// Maskable: icon already has generous black padding, safe zone ok
await sharp(src).resize(512, 512).png().toFile("public/icons/maskable-512.png");
console.log("icons generated");
// Trimmed wordmark for UI (no transparent padding)
await sharp("brand/xeal-wordmark-transparent.png").trim().toFile("public/brand/xeal-wordmark-trimmed.png");
