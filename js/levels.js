// Experience, levels, coins and changes to a ship in the middle of a match.
// The same rules for you and for the bots. No DOM.
import { GRID, DIRS, TILE, isStructural, cellAt, autoRot } from './ship.js';
import { bitArt, updateHp, findLoose, pixelsToDisable, EDGES } from './pixels.js';
import { makeCell, recompute } from './world.js';

export const XP_BIT = 1;          // for each bit you destroy
export const XP_CORE = 5;         // for each core you destroy
export const LEVEL_XP = 10;
export const LEVEL_COINS = 1;
export const REPAIR_COST = 1;
export const GARAGE_SECONDS = 20;

const N = TILE;

export const levelOf = (xp, settings) => 1 + Math.floor(xp / Math.max(1, settings.levelXp ?? LEVEL_XP));
export const repairCost = (settings) => Math.max(0, Math.round(settings.repairCost ?? REPAIR_COST));
export const buyCost = (bit) => Math.max(0, Math.round(bit.cost));

/** Gives `ship` experience for what it did to `victim`. */
export function award(world, ship, victim, amount) {
  if (!ship || ship === victim || ship.dead || !(amount > 0)) return;
  const before = levelOf(ship.xp, world.settings);
  ship.xp += amount;
  const level = levelOf(ship.xp, world.settings);
  world.events.push({ type: 'xp', x: victim.x, y: victim.y, ship, amount });
  if (level > before) {
    ship.coins += (level - before) * (world.settings.levelCoins ?? LEVEL_COINS);
    ship.shop = true;       // one visit to the garage, whenever you like
    world.events.push({ type: 'level', x: ship.x, y: ship.y, ship, level });
  }
}

export const damaged = (cell) => cell.left < cell.art.total;

/** Whether `id`, turned `rot`, can be bolted onto the tile x, y right now. */
export function canAttach(bits, ship, x, y, id, rot) {
  if (x < 0 || y < 0 || x >= GRID || y >= GRID || cellAt(ship.cells, x, y)) return false;
  const art = bitArt(bits[id], rot ?? autoRot(ship.cells, bits, x, y, id));
  return DIRS.some(([dx, dy], dir) => {
    const parent = cellAt(ship.cells, x + dx, y + dy);
    if (!parent || parent.hp <= 0 || !isStructural(parent.bit)) return false;
    // The side facing the new bit must still have something to weld it to.
    const joints = EDGES[(dir + 2) % 4];
    const touching = joints.filter(([a, b]) => parent.art.solid[a] && art.solid[b]);
    return !touching.length || touching.some(([a]) => parent.px[a]);
  });
}

/** Bolts a new bit on. Returns it, or null if it does not fit there. */
export function addBit(world, ship, x, y, id) {
  const rot = autoRot(ship.cells, world.bits, x, y, id);
  if (!canAttach(world.bits, ship, x, y, id, rot)) return null;
  const cell = makeCell(world.bits, { x, y, id, rot });
  ship.cells.push(cell);
  recompute(ship);
  return cell;
}

export function removeBit(ship, cell) {
  if (cell === ship.core) return false;
  ship.cells.splice(ship.cells.indexOf(cell), 1);
  recompute(ship);
  return true;
}

/** Brings a bit back to new, even one that had stopped working. */
export function mend(ship, cell) {
  cell.px = Uint8Array.from(cell.art.solid);
  cell.left = cell.art.total;
  cell.wear = 0;
  cell.off = false;
  cell.fresh = null;
  delete cell.unturned;
  updateHp(cell);
  recompute(ship);
}

/**
 * Turns a bit another 45 degrees. The same share of it stays missing, with the
 * holes in the same places of the drawing, and a full circle changes nothing.
 */
export function turnBit(ship, cell) {
  const from = cell.unturned ?? (cell.unturned = { rot: cell.rot, px: Uint8Array.from(cell.px), art: cell.art });
  const rot = (cell.rot + 0.5) % 4;
  const art = bitArt(cell.bit, rot);
  let px;
  if (rot === from.rot) {
    px = Uint8Array.from(from.px);
  } else {
    const holes = [...from.art.solid.keys()].filter((i) => from.art.solid[i] && !from.px[i]);
    const a = ((from.rot - rot) * Math.PI) / 2;
    const cos = Math.cos(a), sin = Math.sin(a);
    // Each pixel looks up where it was before turning; the ones nearest a hole go.
    const near = [...art.solid.keys()].filter((i) => art.solid[i]).map((i) => {
      const x = (i % N) + 0.5 - N / 2, y = ((i / N) | 0) + 0.5 - N / 2;
      const u = x * cos - y * sin + N / 2, v = x * sin + y * cos + N / 2;
      const gap = Math.min(Infinity, ...holes.map((h) => Math.hypot(u - (h % N) - 0.5, v - ((h / N) | 0) - 0.5)));
      return [gap, i];
    }).sort((p, q) => p[0] - q[0]);
    let lost = Math.round((holes.length / from.art.total) * art.total);
    const need = pixelsToDisable(art.total);      // it keeps working, or stays broken
    lost = holes.length < pixelsToDisable(from.art.total) ? Math.min(lost, need - 1) : Math.max(lost, need);
    px = Uint8Array.from(art.solid);
    for (const [, i] of near.slice(0, lost)) px[i] = 0;
  }
  const keep = cell.unturned;
  Object.assign(cell, { rot, art, px, left: px.reduce((s, v) => s + v, 0) });
  cell.need = Math.max(1, pixelsToDisable(art.total));
  cell.pixelHp = Math.max(0.01, (cell.bit.hp || 1) / cell.need);
  updateHp(cell);
  cell.off = cell.hp <= 0;
  cell.unturned = keep;
  recompute(ship);
}

/** Bits that would fall off if the ship flew like this. */
export function looseBits(world, ship) {
  return [...findLoose(ship.cells, world.bits)]
    .filter(([cell, pixels]) => pixels.length * 2 >= cell.left)
    .map(([cell]) => cell);
}

/** Leaving the garage: whatever is not held on stays behind. */
export function settle(world, ship) {
  for (let changed = true; changed;) {
    changed = false;
    for (const [cell, pixels] of findLoose(ship.cells, world.bits)) {
      for (const i of pixels) cell.px[i] = 0;
      cell.left -= pixels.length;
      if (cell.left <= 0) ship.cells.splice(ship.cells.indexOf(cell), 1);
      else updateHp(cell);
      changed = true;
    }
  }
  for (const c of ship.cells) {
    c.off = c.hp <= 0;
    delete c.unturned;
  }
  ship.job = null;
  recompute(ship);
}
