// Self-repair, the same for every ship. No DOM.
// After a while without damage the bits that still work heal, one at a time and
// pixel by pixel: the core, then connectors outwards, then everything else.
// A bit that stopped working, or fell off, never comes back on its own.
import { DIRS, TILE, isStructural } from './ship.js';
import { updateHp } from './pixels.js';
import { recompute, cellWorld } from './world.js';

export const REGEN_DELAY = 10;   // seconds without damage
export const REGEN_TIME = 1;     // seconds per bit

const N = TILE;

/** The bits of a ship in the order they heal. */
export function regrowthPlan(cells, bits) {
  const at = new Map(cells.map((c) => [`${c.x},${c.y}`, c]));
  const core = cells.find((c) => bits[c.id].kind === 'core');
  const depth = new Map([[core, 0]]);
  const queue = [core];
  for (const cell of queue) {
    if (!isStructural(bits[cell.id])) continue;
    for (const [dx, dy] of DIRS) {
      const next = at.get(`${cell.x + dx},${cell.y + dy}`);
      if (!next || depth.has(next)) continue;
      depth.set(next, depth.get(cell) + 1);
      queue.push(next);
    }
  }
  const rank = (c) => (isStructural(bits[c.id]) ? 0 : 1);
  return queue.sort((a, b) => rank(a) - rank(b) || depth.get(a) - depth.get(b));
}

/** The missing pixels of a bit, spreading from what is left. */
function growthOrder(cell) {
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
  const cell = regrowthPlan(ship.cells, world.bits).find((c) => c.hp > 0 && c.left < c.art.total);
  return cell ? { cell, order: growthOrder(cell), done: 0, time: 0 } : null;
}

export function regenerate(world, ship, dt) {
  ship.calm += dt;
  if (ship.calm < (world.settings.regenDelay ?? REGEN_DELAY)) { ship.job = null; return; }
  if (!ship.job || !ship.cells.includes(ship.job.cell) || ship.job.cell.hp <= 0) {
    // Dents that cost no pixel mend at once.
    for (const c of ship.cells) {
      if (c.wear > 0 && c.hp > 0) { c.wear = 0; updateHp(c); }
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
