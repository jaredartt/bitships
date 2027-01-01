// Colour maths. h in degrees, s and v in 0..1.
export function normalizeHex(text) {
  let t = String(text).trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(t)) t = [...t].map((c) => c + c).join('');
  return /^[0-9a-f]{6}$/i.test(t) ? `#${t.toLowerCase()}` : null;
}

export function hexToRgb(hex) {
  const n = parseInt((normalizeHex(hex) || '#000000').slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

export const rgbToHex = (r, g, b) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

export function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d + 6) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  return [h * 60, max ? d / max : 0, max];
}

export function hsvToRgb(h, s, v) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255;
  };
  return [f(5), f(3), f(1)];
}

export const hsvToHex = (h, s, v) => rgbToHex(...hsvToRgb(h, s, v));

/** Square [-1,1]² to unit disc and back (elliptical grid mapping). */
export function squareToDisc(x, y) {
  return [x * Math.sqrt(1 - (y * y) / 2), y * Math.sqrt(1 - (x * x) / 2)];
}
export function discToSquare(u, v) {
  const root = (n) => Math.sqrt(Math.max(0, n));
  const k = 2 * Math.SQRT2;
  const a = 2 + u * u - v * v, b = 2 - u * u + v * v;
  const x = 0.5 * root(a + k * u) - 0.5 * root(a - k * u);
  const y = 0.5 * root(b + k * v) - 0.5 * root(b - k * v);
  return [Math.max(-1, Math.min(1, x)), Math.max(-1, Math.min(1, y))];
}
