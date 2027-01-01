// Per-pixel destruction. No DOM.
//
// Ideas borrowed from Cortex Command (cortex-command-community on GitHub):
// every pixel has a strength, an impact spends energy to get through pixels,
// knocked-off pixels fly away, and bits left hanging in the air fall off.
// The code here is our own.
import { TILE, DIRS, isStructural } from './ship.js';

const N = TILE;
/** A bit keeps working while at least this share of its pixels is alive. */
export const WORKS_AT = 0.3;

/** How many pixels a bit of `total` pixels must lose to stop working. */
export const pixelsToDisable = (total) => total - Math.ceil(total * WORKS_AT - 1e-9) + 1;

const cache = new WeakMap();

/** The 8x8 art of a bit as it sits on a ship (rotated), plus its original islands. */
export function bitArt(bit, rot) {
  let byRot = cache.get(bit.sprite);
  if (!byRot) cache.set(bit.sprite, (byRot = []));
  const key = rot * 2;            // rot counts quarter turns; halves are 45°
  if (byRot[key]) return byRot[key];
  const color = Array(N * N);
  const a = (rot * Math.PI) / 2, cos = Math.cos(a), sin = Math.sin(a);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      // Where this pixel comes from in the drawing (turned back by rot).
      const dx = x + 0.5 - N / 2, dy = y + 0.5 - N / 2;
      const sx = Math.floor(dx * cos + dy * sin + N / 2), sy = Math.floor(-dx * sin + dy * cos + N / 2);
      color[y * N + x] = (sx >= 0 && sy >= 0 && sx < N && sy < N && bit.sprite[sy * N + sx]) || '';
    }
  }
  // A blank drawing still needs a body to be hit.
  const blank = color.every((c) => !c);
  const solid = Uint8Array.from(color, (c) => (blank || c ? 1 : 0));
  const total = solid.reduce((a, b) => a + b, 0);
  return (byRot[key] = { color, solid, total, islands: components(solid) });
}

/** Groups of touching pixels (diagonals count). */
export function components(mask) {
  const label = new Int8Array(N * N).fill(-1);
  const groups = [];
  for (let start = 0; start < N * N; start++) {
    if (!mask[start] || label[start] >= 0) continue;
    const group = [start];
    label[start] = groups.length;
    for (let k = 0; k < group.length; k++) {
      const x = group[k] % N, y = (group[k] / N) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy, i = ny * N + nx;
          if (nx < 0 || ny < 0 || nx >= N || ny >= N || !mask[i] || label[i] >= 0) continue;
          label[i] = groups.length;
          group.push(i);
        }
      }
    }
    groups.push(group);
  }
  return groups;
}

export function initPixels(cell) {
  const art = bitArt(cell.bit, cell.rot);
  cell.art = art;
  cell.px = Uint8Array.from(art.solid);
  cell.left = art.total;
  cell.need = Math.max(1, pixelsToDisable(art.total));
  cell.pixelHp = Math.max(0.01, (cell.bit.hp || 1) / cell.need);
  cell.wear = 0;
  cell.maxHp = cell.bit.hp || 1;
  updateHp(cell);
}

/** hp is what is left before the bit stops working; at 0 it is just pixels. */
export function updateHp(cell) {
  const gone = cell.art.total - cell.left;
  cell.hp = gone >= cell.need ? 0 : Math.max(0.001, cell.maxHp - gone * cell.pixelHp - cell.wear);
}

/**
 * Spends `energy` eating pixels, starting at (u, v) and going along (du, dv):
 * a crater that reaches deeper than it is wide. Tough bits have dearer pixels,
 * stronger weapons bring more energy. With a `radius` (bolts) only that narrow
 * path is eaten, front to back, and whatever energy gets to the end of it is
 * returned as `spare` to carry on. Without one (blows) the whole bit takes it.
 */
export function carve(cell, energy, u, v, du, dv, rng = Math.random, radius = 0) {
  const order = [];
  for (let i = 0; i < N * N; i++) {
    if (!cell.px[i]) continue;
    const x = (i % N) + 0.5 - u, y = ((i / N) | 0) + 0.5 - v;
    const along = x * du + y * dv;
    const across = x * dv - y * du;
    if (radius) {
      if (Math.abs(across) > radius || along < -3.5) continue;
      order.push([along + Math.abs(across) * 0.4 + rng() * 0.7, i]);
    } else {
      order.push([Math.hypot(along * 0.6, across) + (along < -1 ? 3 : 0) + rng() * 0.7, i]);
    }
  }
  order.sort((a, b) => a[0] - b[0]);

  const removed = [];
  cell.wear += energy;
  for (const [, i] of order) {
    if (cell.wear < cell.pixelHp) break;
    cell.px[i] = 0;
    cell.left--;
    cell.wear -= cell.pixelHp;
    removed.push(i);
  }
  // Energy carries on once there is nothing left in the way to stop it.
  let spare = 0;
  if (removed.length === order.length && cell.wear >= 1) { spare = cell.wear; cell.wear = 0; }
  updateHp(cell);
  return { removed, spare };
}

const key = (x, y) => y * 100 + x;

/** Pixel pairs along the shared edge: a on one side, b on its neighbour in `dir`. */
function edgePairs(dir) {
  return Array.from({ length: N }, (_, k) => [
    [k, (N - 1) * N + k],          // neighbour above: our top row, its bottom row
    [k * N + N - 1, k * N],        // right
    [(N - 1) * N + k, k],          // below
    [k * N, k * N + N - 1],        // left
  ][dir]);
}
export const EDGES = [0, 1, 2, 3].map(edgePairs);

/**
 * Finds pixels no longer physically attached to the core. Damage can split a
 * bit: each piece only stays if it still touches something that leads home.
 * Returns a Map of cell -> indices of loose pixels.
 */
export function findLoose(cells, bits) {
  const at = new Map(cells.map((c) => [key(c.x, c.y), c]));
  const pieces = new Map();       // cell -> list of pixel groups
  for (const c of cells) {
    // The biggest remain of each island in the drawing forms the main body, so
    // art with deliberate gaps holds together; chips broken off stand alone.
    let main = [];
    const chips = [];
    for (const island of c.art.islands) {
      const alive = new Uint8Array(N * N);
      for (const i of island) alive[i] = c.px[i];
      const parts = components(alive).sort((a, b) => b.length - a.length);
      if (parts[0]) main = main.concat(parts[0]);
      chips.push(...parts.slice(1));
    }
    pieces.set(c, (main.length ? [main, ...chips] : chips).map((pixels) => ({ pixels, has: new Set(pixels), reached: false })));
  }

  const core = cells.find((c) => bits[c.id]?.kind === 'core');
  const queue = [];
  const reach = (cell, piece) => { if (piece && !piece.reached) { piece.reached = true; queue.push([cell, piece]); } };
  if (core) reach(core, pieces.get(core)[0]);

  while (queue.length) {
    const [cell, piece] = queue.shift();
    // A destroyed connector (under 30%) holds nothing, even if pixels still touch.
    if (!isStructural(bits[cell.id]) || cell.hp <= 0) continue;
    DIRS.forEach(([dx, dy], dir) => {
      const next = at.get(key(cell.x + dx, cell.y + dy));
      if (!next) return;
      const drawnTouching = EDGES[dir].some(([a, b]) => cell.art.solid[a] && next.art.solid[b]);
      for (const other of pieces.get(next)) {
        if (drawnTouching) {
          if (EDGES[dir].some(([a, b]) => piece.has.has(a) && other.has.has(b))) reach(next, other);
        } else if (piece === pieces.get(cell)[0] && other === pieces.get(next)[0]) {
          reach(next, other);     // drawings that never touch: joined by the grid
        }
      }
    });
  }

  const loose = new Map();
  for (const [cell, list] of pieces) {
    const lost = list.filter((p) => !p.reached).flatMap((p) => p.pixels);
    if (lost.length) loose.set(cell, lost);
  }
  return loose;
}

/** Small collision circles (one per quarter that still has pixels), cell-local. */
export function quarters(cell) {
  const out = [];
  for (let q = 0; q < 4; q++) {
    let n = 0, sx = 0, sy = 0;
    for (let y = 0; y < N / 2; y++) {
      for (let x = 0; x < N / 2; x++) {
        const px = x + (q % 2) * (N / 2), py = y + ((q / 2) | 0) * (N / 2);
        if (cell.px[py * N + px]) { n++; sx += px + 0.5; sy += py + 0.5; }
      }
    }
    if (n) out.push({ x: sx / n - N / 2, y: sy / n - N / 2, r: 1.2 + Math.min(1, n / 10) });
  }
  return out;
}
