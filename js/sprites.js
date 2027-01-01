// Turns 8x8 bit art into canvases.
import { TILE } from './ship.js';

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function spriteCanvas(pixels) {
  const c = makeCanvas(TILE, TILE);
  const g = c.getContext('2d');
  for (let i = 0; i < TILE * TILE; i++) {
    if (!pixels?.[i]) continue;
    g.fillStyle = pixels[i];
    g.fillRect(i % TILE, Math.floor(i / TILE), 1, 1);
  }
  return c;
}

export function buildSprites(bits) {
  return Object.fromEntries(Object.values(bits).map((b) => [b.id, spriteCanvas(b.sprite)]));
}

export function drawRotated(g, img, x, y, size, rot) {
  g.save();
  g.translate(x + size / 2, y + size / 2);
  g.rotate((rot * Math.PI) / 2);
  g.drawImage(img, -size / 2, -size / 2, size, size);
  g.restore();
}

/** Adds a 1px outline, so light pixels stay readable on any background. */
export function outlined(img, color = '#1d2238') {
  const c = makeCanvas(img.width + 2, img.height + 2);
  const g = c.getContext('2d');
  for (const [x, y] of [[0, 1], [2, 1], [1, 0], [1, 2]]) g.drawImage(img, x, y);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = color;
  g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = 'source-over';
  g.drawImage(img, 1, 1);
  return c;
}

/** A data: URL icon of a sprite, scaled up with hard pixels. */
export function spriteURL(pixels, scale = 6) {
  const art = outlined(spriteCanvas(pixels));
  const c = makeCanvas(art.width * scale, art.height * scale);
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(art, 0, 0, c.width, c.height);
  return c.toDataURL();
}
