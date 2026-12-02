/**
 * Maps a field box given as fractions of the *displayed* page (origin top-left, after /Rotate)
 * into PDF user space, plus the rotation needed to draw content upright for the viewer.
 */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CropBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function displaySize(crop: CropBox, rotation: number) {
  const swap = rotation === 90 || rotation === 270;
  return { width: swap ? crop.height : crop.width, height: swap ? crop.width : crop.height };
}

/** Display point (points, top-left origin) to user-space point. */
export function displayToUser(dx: number, dy: number, crop: CropBox, rotation: number): { x: number; y: number } {
  const W = crop.width;
  const H = crop.height;
  let ux: number;
  let uy: number;
  switch (rotation) {
    case 90:
      ux = dy;
      uy = dx;
      break;
    case 180:
      ux = W - dx;
      uy = dy;
      break;
    case 270:
      ux = W - dy;
      uy = H - dx;
      break;
    default:
      ux = dx;
      uy = H - dy;
  }
  return { x: crop.x + ux, y: crop.y + uy };
}

/**
 * Returns the anchor (user-space point corresponding to the box's displayed bottom-left corner),
 * the box size in points, and the counter-clockwise rotation (degrees) to apply when drawing.
 */
export function placeBox(box: Box, crop: CropBox, rotation: number) {
  const ds = displaySize(crop, rotation);
  const dx = box.x * ds.width;
  const dy = box.y * ds.height;
  const w = box.w * ds.width;
  const h = box.h * ds.height;
  const anchor = displayToUser(dx, dy + h, crop, rotation);
  return { x: anchor.x, y: anchor.y, width: w, height: h, rotate: rotation };
}
