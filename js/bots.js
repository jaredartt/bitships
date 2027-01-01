// Offline opponents: ship designs and a simple but lively brain.
import { CENTER, GRID, coreCell, canPlace, autoRot, cellAt, splitConnected } from './ship.js';
import { makeShip, findSpawn, wrapAngle, cellWorld } from './world.js';
import { addBit, canAttach, mend, damaged, buyCost, repairCost } from './levels.js';

const NAMES = ['Zorg', 'PixelPete', 'Nova', 'Bitzilla', 'Kraken', 'Sputnik', 'Vex', 'Orbit', 'Glitch', 'Comet',
  'Razor', 'Moth', 'Quasar', 'Blip', 'Tank', 'Viper', 'Echo', 'Nibbler', 'Astra', 'Dr.Spike', 'Lazlo', 'Mango',
  'Turbo_T', 'Ghost', 'Pickle', 'Saturn', 'Crank', 'Yuki', 'Bolt', 'Noodle', 'Hex', 'Rusty'];

export const WEAPONS = ['laser', 'spike', 'turret'];
const pick = (rng, list) => list[Math.floor(rng() * list.length)];

/** Bigger ships get access to pricier bits. */
function pickOfKind(rng, bits, kind, size) {
  const list = Object.values(bits).filter((b) => b.kind === kind).sort((a, b) => a.cost - b.cost);
  if (!list.length) return null;
  const luxury = Math.min(0.75, Math.max(0, (size - 8) / 30));
  if (rng() < luxury) return pick(rng, list);
  return list[0];
}

/** Builds a mirrored ship of roughly `size` bits. */
export function generateShip(bits, size, rng = Math.random) {
  const cells = [coreCell()];
  const mirrorX = (x) => 2 * CENTER - x;
  const add = (x, y, id, rot) => {
    if (cells.length >= size || !canPlace(cells, bits, x, y)) return false;
    const r = rot ?? autoRot(cells, bits, x, y, id);
    cells.push({ x, y, id, rot: r });
    const mx = mirrorX(x);
    if (mx !== x && cells.length < size && canPlace(cells, bits, mx, y)) {
      cells.push({ x: mx, y, id, rot: r === 1 ? 3 : r === 3 ? 1 : r });
    }
    return true;
  };
  const spots = (test) => {
    const out = [];
    for (let y = 1; y < GRID - 1; y++) {
      for (let x = 1; x <= CENTER; x++) if (canPlace(cells, bits, x, y) && test(x, y)) out.push({ x, y });
    }
    return out;
  };
  const attach = (kind, rot, test = () => true) => {
    const bit = pickOfKind(rng, bits, kind, size);
    if (!bit) return false;
    if (bit.mode === 'mine' && rot !== undefined) rot = 2;      // mines drop behind
    const open = spots((x, y) => {
      if (!test(x, y)) return false;
      if (rot === undefined) return true;
      // The tile behind the bit must be something to hang on.
      const [dx, dy] = [[0, 1], [-1, 0], [0, -1], [1, 0]][rot];
      const behind = cellAt(cells, x + dx, y + dy);
      return !!behind && ['core', 'connector'].includes(bits[behind.id].kind);
    });
    if (!open.length) return false;
    const s = pick(rng, open);
    return add(s.x, s.y, bit.id, rot);
  };

  const style = rng() < 0.22 ? 'rammer' : 'gunner';
  // Tiny ships mount engine and weapon straight on the core.
  if (size < 8) {
    attach('propeller', 2);
    attach(style === 'rammer' ? 'spike' : 'laser', 0);
  }

  // Skeleton of connectors.
  const boxes = Math.max(1, Math.round((size - 1) * 0.38));
  let guard = 0;
  while (cells.filter((c) => bits[c.id].kind === 'connector').length < boxes && guard++ < 60) {
    attach('connector', undefined, (x, y) => Math.abs(x - CENTER) <= 3 && Math.abs(y - CENTER) <= 3);
  }

  if (size >= 8) {
    attach('propeller', 2);
    attach(style === 'rammer' ? 'spike' : 'laser', 0);
  }
  const weights = style === 'rammer'
    ? [['spike', 5], ['propeller', 3], ['connector', 2], ['shield', 1], ['laser', 1]]
    : [['laser', 4], ['propeller', 2], ['connector', 2], ['spike', 2], ['shield', 1]];
  // Only big ships carry the fancy gadgets, one of each at most.
  const extras = size >= 14 ? ['turret', 'defense', 'repair', 'gyro', 'pulse', 'cloak'] : [];
  for (const kind of extras) {
    if (rng() < 0.18) attach(kind);
  }
  const bag = weights.flatMap(([k, n]) => Array(n).fill(k));
  guard = 0;
  while (cells.length < size && guard++ < 200) {
    const kind = pick(rng, bag);
    if (kind === 'shield' && cells.filter((c) => bits[c.id].kind === 'shield').length >= 2) continue;
    let rot;
    if (kind === 'propeller') rot = rng() < 0.85 ? 2 : 3;
    else if (kind === 'laser') rot = rng() < 0.85 ? 0 : pick(rng, [2, 3]);
    else if (kind === 'spike') rot = rng() < 0.6 ? 0 : pick(rng, [2, 3]);
    else if (kind === 'shield') rot = 0;
    attach(kind, kind === 'shield' || kind === 'connector' ? undefined : rot);
  }
  return splitConnected(cells, bits).kept;
}

function botSize(world, playerSize) {
  const { botMinBits: lo, botMaxBits: hi } = world.settings;
  const rng = world.rng;
  // Half the bots are near the player's size, so there is always a fair fight.
  const n = rng() < 0.55
    ? playerSize - 5 + Math.floor(rng() * 7)
    : lo + Math.floor(rng() ** 2 * (hi - lo + 1));
  return Math.max(Math.min(lo, hi), Math.min(Math.max(lo, hi), n));
}

export function spawnBot(world, playerSize) {
  const taken = new Set(world.ships.map((s) => s.name));
  const free = NAMES.filter((n) => !taken.has(n));
  const pos = findSpawn(world);
  const ship = makeShip(world, generateShip(world.bits, botSize(world, playerSize), world.rng), {
    ...pos, angle: world.rng() * Math.PI * 2,
    name: free.length ? pick(world.rng, free) : `Bot ${world.nextId}`,
  });
  ship.brain = {
    think: world.rng() * 0.3,
    target: null,
    skill: Math.max(0, Math.min(1, (world.settings.botSkill ?? 0.5) + (world.rng() - 0.5) * 0.4)),
    wander: world.rng() * Math.PI * 2,
    orbit: world.rng() < 0.5 ? -1 : 1,
    noise: 0,
  };
  return ship;
}

function chooseTarget(world, ship) {
  let best = null, bestScore = Infinity;
  for (const other of world.ships) {
    if (other === ship || other.dead || other.cloak > 0) continue;
    const d = Math.hypot(other.x - ship.x, other.y - ship.y);
    if (d > 260) continue;
    let score = d + (other.cells.length - ship.cells.length) * 6;
    if (other === ship.lastHitBy) score -= 90;
    // Bots go a bit easier on the player than on each other.
    if (other.isPlayer) score += 40 * (1 - ship.brain.skill);
    if (other.invuln > 0) score += 300;
    if (score < bestScore) { bestScore = score; best = other; }
  }
  return best;
}

export const isArmed = (ship) => ship.cells.some((c) => c.hp > 0 && WEAPONS.includes(c.bit.kind));

/** A bot spends its coins: first on what is broken, then on something new. */
export function shopBot(world, ship) {
  if (ship.coins <= 0) return false;
  const broken = ship.cells.filter((c) => c.hp <= 0 && damaged(c))
    .sort((a, b) => WEAPONS.includes(b.bit.kind) - WEAPONS.includes(a.bit.kind));
  const repair = repairCost(world.settings);
  if (broken.length) {
    if (ship.coins < repair) return false;
    ship.coins -= repair;
    mend(ship, broken[0]);
    return true;
  }
  if (ship.cells.length >= world.settings.botMaxBits) return false;
  const brain = ship.brain;
  // It picks something to save up for, then waits until it can pay it.
  const stock = Object.values(world.bits).filter((b) => b.kind !== 'core');
  brain.wish ??= pick(world.rng, stock).id;
  const bit = world.bits[brain.wish];
  if (!bit) { brain.wish = null; return false; }
  if (ship.coins < buyCost(bit)) return false;
  const spots = [];
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) if (canAttach(world.bits, ship, x, y, bit.id)) spots.push({ x, y });
  }
  brain.wish = null;
  if (!spots.length) {
    brain.wish = stock.find((b) => b.kind === 'connector')?.id ?? null;      // needs room first
    return false;
  }
  const spot = pick(world.rng, spots);
  addBit(world, ship, spot.x, spot.y, bit.id);
  ship.coins -= buyCost(bit);
  return true;
}

/** Quietly swap out bots that lost every weapon, once the player is not looking. */
export function retireBots(world, focus) {
  world.ships = world.ships.filter((s) => {
    if (!s.brain || s.brain.disarmed < 15) return true;
    return !!focus && Math.hypot(s.x - focus.x, s.y - focus.y) < 420;
  });
}

export function thinkBot(world, ship, dt) {
  const brain = ship.brain;
  brain.disarmed = isArmed(ship) ? 0 : (brain.disarmed || 0) + dt;
  brain.think -= dt;
  if (brain.target?.cloak > 0 || brain.target?.away) brain.target = null;
  if (brain.think <= 0) {
    brain.think = 0.25 + world.rng() * 0.3;
    brain.target = chooseTarget(world, ship);
    brain.noise = (world.rng() - 0.5) * (1 - brain.skill) * 0.7;
    brain.wander += (world.rng() - 0.5) * 1.2;
    if (world.rng() < 0.06) brain.orbit *= -1;
    if (ship.calm > 3) shopBot(world, ship);      // not in the middle of a fight
  }
  const input = ship.input;
  const t = brain.target && !brain.target.dead ? brain.target : null;

  let gunRange = 0, hasSpikes = false;
  for (const c of ship.cells) {
    if (c.hp <= 0) continue;
    if (c.bit.kind === 'laser' && c.rot === 0 && c.bit.mode !== 'mine') gunRange = Math.max(gunRange, c.bit.range || 160);
    if (c.bit.kind === 'spike') hasSpikes = true;
  }

  let mx = 0, my = 0, aim = null, fire = false, shields = false, boost = false, arms = null;
  if (t) {
    const core = cellWorld(t, t.core);
    const dx = core.x - ship.x, dy = core.y - ship.y;
    const d = Math.hypot(dx, dy) || 1;
    const lead = gunRange ? (d / 240) * brain.skill : 0;
    aim = Math.atan2(dx + t.vx * lead, -(dy + t.vy * lead)) + brain.noise;
    const fleeing = ship.core.hp < ship.core.maxHp * 0.35;
    shields = d < 230;
    boost = fleeing;
    for (const c of ship.cells) {
      const use = (c.bit.kind === 'pulse' && d < (c.bit.radius || 70)) || (c.bit.kind === 'cloak' && fleeing);
      if (use) (arms ??= {})[c.id] = true;
    }
    if (fleeing) {
      mx = -dx / d; my = -dy / d;
    } else if (gunRange) {
      const want = gunRange * 0.6;
      const push = Math.max(-1, Math.min(1, (d - want) / 40));
      mx = (dx / d) * push - (dy / d) * brain.orbit * 0.5;
      my = (dy / d) * push + (dx / d) * brain.orbit * 0.5;
    } else {
      mx = dx / d; my = dy / d;
    }
    fire = !!gunRange && d < gunRange + 20 && Math.abs(wrapAngle(aim - ship.angle)) < 0.35;
    if (!gunRange && !hasSpikes) { mx = -dx / d; my = -dy / d; aim = null; }
    // Unarmed at the front but armed elsewhere: just keep shooting.
    if (!gunRange && ship.cells.some((c) => c.bit.kind === 'laser' && c.hp > 0)) fire = d < 170;
  } else {
    mx = Math.sin(brain.wander) * 0.7;
    my = -Math.cos(brain.wander) * 0.7;
  }

  // Stay away from the walls.
  const m = 120;
  if (ship.x < m) mx += 1;
  if (ship.y < m) my += 1;
  if (ship.x > world.size - m) mx -= 1;
  if (ship.y > world.size - m) my -= 1;

  const len = Math.hypot(mx, my);
  if (len > 1) { mx /= len; my /= len; }
  // Gentler bots are a touch slower.
  const pace = 0.65 + brain.skill * 0.35;
  input.mx = mx * pace; input.my = my * pace; input.aim = aim; input.fire = fire;
  input.shields = shields; input.boost = boost; input.arms = arms;
}
