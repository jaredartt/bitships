// Ship layout rules. A ship is a list of cells {x, y, id, rot} on a square grid
// with the core fixed in the middle. rot: 0 up, 1 right, 2 down, 3 left.

export const GRID = 11;
export const CENTER = 5;
export const TILE = 8;
export const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];

export const isStructural = (bit) => !!bit && (bit.kind === 'core' || bit.kind === 'connector');

export const cellAt = (cells, x, y) => cells.find((c) => c.x === x && c.y === y);

export const coreCell = () => ({ x: CENTER, y: CENTER, id: 'core', rot: 0 });

export function neighbors(cells, x, y) {
  return DIRS.map(([dx, dy]) => cellAt(cells, x + dx, y + dy));
}

/** A new bit must go on an empty tile touching the core or a connector. */
export function canPlace(cells, bits, x, y) {
  if (x < 0 || y < 0 || x >= GRID || y >= GRID || cellAt(cells, x, y)) return false;
  return neighbors(cells, x, y).some((n) => n && isStructural(bits[n.id]));
}

/** Face away from the box the bit hangs on. Weapons prefer up, engines prefer down. */
export function autoRot(cells, bits, x, y, id) {
  const kind = bits[id]?.kind;
  if (isStructural(bits[id]) || ['shield', 'repair', 'gyro', 'pulse', 'cloak', 'defense', 'turret'].includes(kind)) return 0;
  const around = neighbors(cells, x, y);
  const order = kind === 'propeller' || bits[id]?.mode === 'mine' ? [2, 1, 3, 0] : [0, 1, 3, 2];
  for (const rot of order) {
    const behind = around[(rot + 2) % 4];
    if (behind && isStructural(bits[behind.id])) return rot;
  }
  return 0;
}

/**
 * Splits cells into those still attached to the core and those that fell off.
 * Connectivity only flows through the core and connectors.
 */
export function splitConnected(cells, bits) {
  const core = cells.find((c) => bits[c.id]?.kind === 'core');
  if (!core) return { kept: [], removed: cells.slice() };
  const byPos = new Map(cells.map((c) => [c.y * 100 + c.x, c]));
  const kept = new Set([core]);
  const queue = [core];
  while (queue.length) {
    const c = queue.shift();
    if (!isStructural(bits[c.id])) continue;
    for (const [dx, dy] of DIRS) {
      const n = byPos.get((c.y + dy) * 100 + c.x + dx);
      if (n && !kept.has(n)) { kept.add(n); queue.push(n); }
    }
  }
  return {
    kept: cells.filter((c) => kept.has(c)),
    removed: cells.filter((c) => !kept.has(c)),
  };
}

/** Drop unknown, overlapping or off-grid bits. Loose ones stay: see splitConnected. */
export function sanitizeCells(cells, bits) {
  const seen = new Set();
  const valid = [coreCell()];
  seen.add(CENTER * 100 + CENTER);
  for (const c of cells || []) {
    const bit = bits[c.id];
    const key = c.y * 100 + c.x;
    if (!bit || bit.kind === 'core' || seen.has(key)) continue;
    if (c.x < 0 || c.y < 0 || c.x >= GRID || c.y >= GRID) continue;
    seen.add(key);
    valid.push({ x: c.x, y: c.y, id: c.id, rot: (c.rot | 0) & 3 });
  }
  return valid;
}

export function countById(cells) {
  const out = {};
  for (const c of cells) if (c.id !== 'core') out[c.id] = (out[c.id] || 0) + 1;
  return out;
}

/** Coins for destroying a ship: base + 1 for every N bits on top of the core. */
export function coinReward(bitCount, settings) {
  const per = Math.max(1, settings.bitsPerExtraCoin | 0);
  return Math.max(0, Math.round(settings.coinsPerCore)) + Math.floor(Math.max(0, bitCount - 1) / per);
}

export function shipStats(cells, bits, settings) {
  const s = { count: cells.length, mass: 0, hp: 0, thrust: 0, dps: 0, spike: 0, shield: 0 };
  for (const c of cells) {
    const b = bits[c.id];
    if (!b) continue;
    s.mass += b.mass || 0;
    s.hp += b.hp || 0;
    if (b.kind === 'propeller') s.thrust += b.thrust || 0;
    if (b.kind === 'laser' || b.kind === 'turret') s.dps += ((b.damage || 0) * (b.pellets || 1)) / Math.max(0.05, b.cooldown || 1);
    if (b.kind === 'spike') s.spike += b.damage || 0;
    if (b.kind === 'shield') s.shield += b.shield || 0;
  }
  s.bounty = coinReward(cells.length, settings);
  return s;
}
