// Self-repair, the same for every ship. No DOM.
// After a while without damage a ship rebuilds itself, one bit at a time and
// pixel by pixel: the core, then connectors outwards, then everything else.
import { GRID, DIRS, TILE, isStructural } from './ship.js';
import { updateHp, EDGES } from './pixels.js';
import { makeCell, recompute, cellWorld } from './world.js';

export const REGEN_DELAY = 10;   // seconds without damage
export const REGEN_TIME = 1;     // seconds per bit

const N = TILE;

/** The ship as it was built, in the order it grows back. */
export function regrowthPlan(cells, bits) {
  const at = new Map(cells.map((c) => [`${c.x},${c.y}`, c]));
  const core = cells.find((c) => bits[c.id].kind === 'core');
  const plan = [{ x: core.x, y: core.y, id: core.id, rot: core.rot, depth: 0, parent: null, dir: 0 }];
  const seen = new Set([core]);
  for (const entry of plan) {
    if (!isStructural(bits[entry.id])) continue;
    DIRS.forEach(([dx, dy], dir) => {
      const c = at.get(`${entry.x + dx},${entry.y + dy}`);
      if (!c || seen.has(c)) return;
      seen.add(c);
      plan.push({ x: c.x, y: c.y, id: c.id, rot: c.rot, depth: entry.depth + 1, parent: entry, dir });
    });
  }
  const rank = (e) => (isStructural(bits[e.id]) ? 0 : 1);
  return plan.sort((a, b) => rank(a) - rank(b) || a.depth - b.depth);
}

/** The missing pixels of a bit, spreading from what is left (or from its parent). */
function growthOrder(cell, parent, dir) {
  const seen = Uint8Array.from(cell.px);
  const queue = [...cell.px.keys()].filter((i) => cell.px[i]);
  const spread = (from) => {
    for (let k = from; k < queue.length; k++) {
      const x = queue[k] % N, y = (queue[k] / N) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy, i = ny * N + nx;
          if (nx < 0 || ny < 0 || nx >= N || ny >= N || seen[i] || !cell.art.solid[i]) continue;
          seen[i] = 1;
          queue.push(i);
        }
      }
    }
  };
  // How far a pixel is from the side that holds this bit.
  const away = (i) => [(i / N) | 0, N - 1 - (i % N), N - 1 - ((i / N) | 0), i % N][parent ? (dir + 2) % 4 : 0];
  if (!queue.length) {
    const joints = parent ? EDGES[dir].filter(([a, b]) => parent.art.solid[a] && cell.art.solid[b]).map(([, b]) => b) : [];
    const seed = joints[joints.length >> 1]
      ?? [...cell.art.solid.keys()].filter((i) => cell.art.solid[i]).sort((a, b) => away(a) - away(b))[0];
    seen[seed] = 1;
    queue.push(seed);
  }
  spread(0);
  // Drawings made of separate islands: start the others too.
  for (let i = 0; i < N * N; i++) {
    if (!cell.art.solid[i] || seen[i]) continue;
    seen[i] = 1;
    queue.push(i);
    spread(queue.length - 1);
  }
  return queue.filter((i) => !cell.px[i]);
}

function nextJob(world, ship) {
  const find = (e) => ship.grid[e.y * GRID + e.x];
  for (const entry of ship.plan) {
    let cell = find(entry);
    if (cell && cell.left >= cell.art.total) continue;
    const parent = entry.parent && find(entry.parent);
    if (!cell) {
      if (!parent || parent.hp <= 0) continue;
      cell = makeCell(world.bits, entry);
      cell.px.fill(0);
      Object.assign(cell, { left: 0, hp: 0, off: true, shield: 0, shieldDown: cell.bit.kind === 'shield' });
      ship.cells.push(cell);
    }
    return { cell, order: growthOrder(cell, parent, entry.dir), done: 0, time: 0 };
  }
  return null;
}

export function regenerate(world, ship, dt) {
  ship.calm += dt;
  if (ship.calm < (world.settings.regenDelay ?? REGEN_DELAY)) { ship.job = null; return; }
  if (!ship.job || !ship.cells.includes(ship.job.cell)) {
    // Dents that cost no pixel mend at once.
    for (const c of ship.cells) {
      if (c.wear > 0) { c.wear = 0; updateHp(c); }
    }
    ship.job = nextJob(world, ship);
  }
  const job = ship.job;
  if (!job) return;
  const { cell, order } = job;
  job.time += dt;
  const share = job.time / Math.max(0.05, world.settings.regenTime ?? REGEN_TIME);
  const want = Math.min(order.length, Math.ceil(share * order.length - 1e-6));
  if (want > job.done) {
    for (; job.done < want; job.done++) {
      if (!cell.px[order[job.done]]) { cell.px[order[job.done]] = 1; cell.left++; }
    }
    cell.wear = 0;
    updateHp(cell);
    if (cell.hp > 0) cell.off = false;
    cell.fresh = order.slice(Math.max(0, job.done - 5), job.done);   // these glow
    recompute(ship);
  }
  if (job.done >= order.length) {
    cell.fresh = null;
    ship.job = null;
    ship.version++;
    const p = cellWorld(ship, cell);
    world.events.push({ type: 'repair', x: p.x, y: p.y, ship, color: '#54f29a' });
  }
}
