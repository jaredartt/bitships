// Guns, projectiles and gadgets. No DOM.
// A bit's numbers decide how it behaves, so the admin page can tune them and
// make new variants: pellets, spread, blast, homing, accel, mode...
import { TILE } from './ship.js';
import { updateHp } from './pixels.js';
import { cellWorld, dirWorld, pixelAt, damageCell, finalDamage, wrapAngle, recompute } from './world.js';

const HALF = TILE / 2;
const SHIELD_DELAY = 2.2;
const MAX_MINES = 4;
const MINE_LIFE = 14;

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Enemy ships that can be seen, nearest first. */
function foes(world, ship, from, range) {
  return world.ships
    .filter((s) => s !== ship && !s.dead && !(s.cloak > 0) && dist(s, from) <= range + s.radius)
    .sort((a, b) => dist(a, from) - dist(b, from));
}

function reveal(ship) {
  ship.cloak = 0;
  if (ship.invuln > 0.15) ship.invuln = 0.15;     // attacking ends spawn protection
}

/* ---------- firing ---------- */

function bolt(world, ship, cell, p, angle, extra = {}) {
  const bit = cell.bit;
  const speed = bit.speed || 220;
  const dx = Math.sin(angle), dy = -Math.cos(angle);
  const shot = {
    x: p.x + dx * HALF, y: p.y + dy * HALF,
    vx: dx * speed + ship.vx * 0.5, vy: dy * speed + ship.vy * 0.5,
    life: (bit.range || 160) / speed,
    damage: bit.damage || 0,
    color: bit.fx || '#ff3b5c',
    big: (bit.damage || 0) >= 14,
    owner: ship,
    kind: 'bolt', blast: bit.blast || 0, homing: bit.homing || 0, accel: bit.accel || 0, age: 0,
    ...extra,
  };
  world.shots.push(shot);
  return shot;
}

function dropMine(world, ship, cell, p) {
  const d = dirWorld(ship, cell.rot);
  const mine = bolt(world, ship, cell, p, Math.atan2(d.x, -d.y), { kind: 'mine', life: MINE_LIFE, big: true });
  mine.vx = d.x * (cell.bit.speed || 20) + ship.vx * 0.3;
  mine.vy = d.y * (cell.bit.speed || 20) + ship.vy * 0.3;
  const mines = world.shots.filter((s) => s.kind === 'mine' && s.owner === ship);
  if (mines.length > MAX_MINES) mines[0].life = 0;
}

/** Lightning: no aiming needed, it jumps to the closest enemy bit (and one more). */
function tesla(world, ship, cell, p) {
  const range = cell.bit.range || 80;
  const near = [];
  for (const foe of foes(world, ship, p, range)) {
    for (const c of foe.cells) {
      const q = cellWorld(foe, c);
      const d = dist(p, q);
      if (d <= range && c.left > 0) near.push({ foe, c, q, d });
    }
  }
  if (!near.length) return false;
  near.sort((a, b) => a.d - b.d);
  let from = p;
  for (const [i, t] of near.slice(0, 2).entries()) {
    world.events.push({ type: 'zap', x: from.x, y: from.y, x2: t.q.x, y2: t.q.y, color: cell.bit.fx, ship });
    damageCell(world, t.foe, t.c, (cell.bit.damage || 0) * (i ? 0.6 : 1), ship, { x: from.x, y: from.y, dx: t.q.x - from.x, dy: t.q.y - from.y });
    from = t.q;
  }
  return true;
}

function shoot(world, ship, cell) {
  const bit = cell.bit;
  const p = cellWorld(ship, cell);
  const d = dirWorld(ship, cell.rot);
  const angle = Math.atan2(d.x, -d.y);
  if (bit.mode === 'tesla') {
    if (!tesla(world, ship, cell, p)) return false;
  } else if (bit.mode === 'mine') {
    dropMine(world, ship, cell, p);
  } else {
    const pellets = Math.max(1, Math.round(bit.pellets || 1));
    const spread = bit.spread || 0;
    const kind = bit.mode === 'flame' ? 'flame' : bit.homing ? 'missile' : bit.blast ? 'rocket' : (bit.speed || 0) >= 600 ? 'rail' : 'bolt';
    for (let i = 0; i < pellets; i++) {
      bolt(world, ship, cell, p, angle + (world.rng() - 0.5) * spread, { kind });
    }
    const kick = Math.min(40, (bit.damage || 0) * pellets * 0.5);
    ship.vx -= (d.x * kick) / ship.mass;
    ship.vy -= (d.y * kick) / ship.mass;
  }
  world.events.push({ type: 'shot', x: p.x, y: p.y, ship, big: bit.damage >= 14, sound: bit.mode || (bit.blast ? 'rocket' : '') });
  return true;
}

/* ---------- gadgets ---------- */

/** Repulsor and EMP: a ring around the ship. */
function pulse(world, ship, cell) {
  const bit = cell.bit;
  const radius = bit.radius || 70;
  const p = cellWorld(ship, cell);
  for (const foe of world.ships) {
    if (foe === ship || foe.dead || dist(foe, ship) > radius + foe.radius) continue;
    if (bit.effect === 'emp') {
      foe.stun = Math.max(foe.stun, bit.stun || 2);
    } else {
      const d = dist(foe, ship) || 1;
      foe.vx += ((foe.x - ship.x) / d) * (bit.push || 200);
      foe.vy += ((foe.y - ship.y) / d) * (bit.push || 200);
    }
  }
  if (bit.effect !== 'emp') {
    // Incoming fire is thrown back and becomes yours.
    for (const s of world.shots) {
      if (s.owner === ship || dist(s, ship) > radius) continue;
      const d = dist(s, ship) || 1;
      const speed = Math.max(60, Math.hypot(s.vx, s.vy));
      s.vx = ((s.x - ship.x) / d) * speed;
      s.vy = ((s.y - ship.y) / d) * speed;
      s.owner = ship;
    }
    for (const piece of world.debris) {
      const d = dist(piece, ship) || 1;
      if (d > radius) continue;
      piece.vx += ((piece.x - ship.x) / d) * 120;
      piece.vy += ((piece.y - ship.y) / d) * 120;
    }
  }
  world.events.push({ type: 'pulse', x: p.x, y: p.y, radius, color: bit.fx, ship, emp: bit.effect === 'emp' });
}

function turret(world, ship, cell) {
  if (ship.invuln > 0) return;
  const p = cellWorld(ship, cell);
  const [foe] = foes(world, ship, p, cell.bit.range || 130);
  if (!foe) return;
  const core = cellWorld(foe, foe.core);
  cell.aim = Math.atan2(core.x - p.x, -(core.y - p.y));
  bolt(world, ship, cell, p, cell.aim + (world.rng() - 0.5) * 0.15);
  cell.cool = Math.max(0.05, cell.bit.cooldown || 0.7);
  world.events.push({ type: 'shot', x: p.x, y: p.y, ship, big: false });
}

/** Point defence: burns one incoming projectile at a time. */
function defend(world, ship, cell) {
  const p = cellWorld(ship, cell);
  const range = cell.bit.range || 40;
  let best = null, bestD = range;
  for (const s of world.shots) {
    if (s.owner === ship || s.life <= 0) continue;
    const d = dist(s, p);
    if (d < bestD) { bestD = d; best = s; }
  }
  if (!best) return;
  best.life = 0;
  best.spent = true;
  cell.cool = Math.max(0.05, cell.bit.cooldown || 0.3);
  world.events.push({ type: 'zap', x: p.x, y: p.y, x2: best.x, y2: best.y, color: cell.bit.fx, ship, thin: true });
}

/** Grows one lost pixel back, next to one that is still there. */
function regrow(cell) {
  const { px, art } = cell;
  for (let i = 0; i < px.length; i++) {
    if (px[i] || !art.solid[i]) continue;
    const x = i % TILE, y = Math.floor(i / TILE);
    const joined = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]
      .some(([a, b]) => a >= 0 && b >= 0 && a < TILE && b < TILE && px[b * TILE + a]);
    if (!joined) continue;
    px[i] = 1;
    cell.left++;
    cell.wear = 0;
    updateHp(cell);
    return true;
  }
  return false;
}

function repair(world, ship, cell, dt) {
  cell.charge += (cell.bit.rate || 3) * dt;
  while (cell.charge >= 1) {
    cell.charge -= 1;
    // The most damaged neighbour goes first (itself included).
    const target = ship.cells
      .filter((c) => Math.abs(c.x - cell.x) <= 1 && Math.abs(c.y - cell.y) <= 1 && c.left < c.art.total)
      .sort((a, b) => a.left / a.art.total - b.left / b.art.total)[0];
    if (!target || !regrow(target)) return;
    if (target.hp > 0) target.off = false;
    ship.version++;
    ship.healed = true;
    if (world.rng() < 0.25) {
      const q = cellWorld(ship, target);
      world.events.push({ type: 'repair', x: q.x, y: q.y, color: cell.bit.fx, ship });
    }
  }
}

/** Everything a ship's bits do on their own or when their button is held. */
export function runGear(world, ship, dt) {
  if (ship.stun > 0) return;
  const input = ship.input;
  for (const c of ship.cells) {
    if (c.hp <= 0) continue;
    const kind = c.bit.kind;
    if (kind === 'repair') { repair(world, ship, c, dt); continue; }
    if (c.cool > 0) continue;
    const pressed = !!input.arms?.[c.id];
    if (kind === 'laser') {
      if (!input.fire && !pressed) continue;
      if (!shoot(world, ship, c)) continue;
      c.cool = Math.max(0.05, c.bit.cooldown || 0.5);
      reveal(ship);
    } else if (kind === 'turret') {
      turret(world, ship, c);
    } else if (kind === 'defense') {
      defend(world, ship, c);
    } else if (kind === 'pulse' && pressed) {
      pulse(world, ship, c);
      c.cool = c.bit.cooldown || 5;
      reveal(ship);
    } else if (kind === 'cloak' && pressed) {
      ship.cloak = c.bit.duration || 4;
      c.cool = c.bit.cooldown || 12;
      world.events.push({ type: 'pulse', x: ship.x, y: ship.y, radius: ship.radius + 4, color: c.bit.fx, ship });
    }
  }
  if (ship.healed && (ship.healedAt || 0) < world.time) {
    ship.healed = false;
    ship.healedAt = world.time + 0.25;
    recompute(ship);
  }
}

/* ---------- projectiles ---------- */

/** A blast hurts every enemy bit around it, pixels flying outwards. */
export function explode(world, x, y, radius, damage, owner, color) {
  world.events.push({ type: 'boom', x, y, radius, color, ship: owner });
  const at = { x, y };
  for (const ship of world.ships) {
    if (ship === owner || ship.dead || dist(ship, at) > radius + ship.radius) continue;
    const shield = ship.cells.find((c) => c.up && dist(cellWorld(ship, c), at) <= (c.bit.radius || 16) + 2);
    if (shield) { soak(world, ship, shield, damage, owner, x, y); continue; }
    for (const c of [...ship.cells]) {
      const q = cellWorld(ship, c);
      const d = dist(q, at);
      if (d > radius + HALF) continue;
      damageCell(world, ship, c, damage * (1 - 0.6 * (d / (radius + HALF))), owner,
        { x, y, dx: q.x - x || 1, dy: q.y - y, blast: true });
    }
  }
  for (const piece of world.debris) {
    const d = dist(piece, at) || 1;
    if (d > radius * 1.6) continue;
    piece.vx += ((piece.x - x) / d) * 90;
    piece.vy += ((piece.y - y) / d) * 90;
  }
}

/** A raised shield takes the hit; returns what it could not hold. */
function soak(world, ship, cell, amount, attacker, x, y) {
  const { damage, crit } = finalDamage(amount, world.rng);
  const spare = (damage - cell.shield) * (amount / damage);
  cell.shield -= damage;
  cell.shieldWait = SHIELD_DELAY;
  cell.shieldHit = 0.2;
  if (cell.shield <= 0) { cell.shield = 0; cell.shieldDown = true; cell.up = false; }
  ship.lastHitBy = attacker;
  world.events.push({ type: 'shield', x, y, ship, color: cell.bit.fx, damage, crit, impact: damage / cell.bit.shield });
  return spare;
}

/** Returns true when the projectile is used up. */
function shotHits(world, shot) {
  for (const ship of world.ships) {
    if (ship === shot.owner || ship.dead) continue;
    const dx = shot.x - ship.x, dy = shot.y - ship.y;
    const reach = ship.reach + (shot.kind === 'mine' ? 9 : 2);
    if (dx * dx + dy * dy > reach * reach) continue;

    if (shot.kind === 'mine') {
      if (shot.age < 0.6 || !ship.cells.some((c) => dist(cellWorld(ship, c), shot) < 11)) continue;
      explode(world, shot.x, shot.y, shot.blast, shot.damage, shot.owner, shot.color);
      return true;
    }

    const shield = ship.cells.find((c) => c.up && dist(cellWorld(ship, c), shot) <= (c.bit.radius || 16));
    if (shield) {
      if (shot.blast) { explode(world, shot.x, shot.y, shot.blast, shot.damage, shot.owner, shot.color); return true; }
      const spare = soak(world, ship, shield, shot.damage, shot.owner, shot.x, shot.y);
      if (spare < 1) return true;
      shot.damage = spare;       // the shield broke and did not stop it all
      return false;
    }

    // A projectile has some width; only real pixels stop it, holes let it through.
    const speed = Math.hypot(shot.vx, shot.vy) || 1;
    const half = shot.big ? 1.4 : 0.8;
    for (const side of [0, -half, half]) {
      const x = shot.x - (shot.vy / speed) * side, y = shot.y + (shot.vx / speed) * side;
      const found = pixelAt(ship, x, y);
      if (!found) continue;
      if (shot.blast) { explode(world, shot.x, shot.y, shot.blast, shot.damage, shot.owner, shot.color); return true; }
      const spare = damageCell(world, ship, found.cell, shot.damage, shot.owner,
        { x: shot.x, y: shot.y, dx: shot.vx, dy: shot.vy, radius: shot.kind === 'rail' ? 1.6 : shot.big ? 3 : 2 });
      if (spare < 1) return true;
      shot.damage = spare;       // enough punch left to keep going
      return false;
    }
  }
  return false;
}

function steer(world, shot, dt) {
  if (shot.homing) {
    const [foe] = foes(world, shot.owner, shot, 180);
    if (foe) {
      const core = cellWorld(foe, foe.core);
      const speed = Math.hypot(shot.vx, shot.vy);
      const now = Math.atan2(shot.vx, -shot.vy);
      const want = Math.atan2(core.x - shot.x, -(core.y - shot.y));
      const turn = Math.max(-shot.homing * dt, Math.min(shot.homing * dt, wrapAngle(want - now)));
      shot.vx = Math.sin(now + turn) * speed;
      shot.vy = -Math.cos(now + turn) * speed;
    }
  }
  if (shot.accel) {
    const speed = Math.hypot(shot.vx, shot.vy) || 1;
    shot.vx += (shot.vx / speed) * shot.accel * dt;
    shot.vy += (shot.vy / speed) * shot.accel * dt;
  }
  if (shot.kind === 'mine') {
    const drag = Math.exp(-1.5 * dt);
    shot.vx *= drag; shot.vy *= drag;
  }
}

export function updateShots(world, dt) {
  const shots = world.shots;
  const alive = [];
  for (const shot of shots) {
    if (shot.spent) continue;
    shot.life -= dt;
    shot.age = (shot.age || 0) + dt;
    steer(world, shot, dt);
    const travel = Math.hypot(shot.vx, shot.vy) * dt;
    const steps = Math.max(1, Math.ceil(travel / 3));
    let hit = false;
    for (let i = 0; i < steps && !hit; i++) {
      shot.x += (shot.vx * dt) / steps;
      shot.y += (shot.vy * dt) / steps;
      hit = shotHits(world, shot);
    }
    const out = shot.x < 0 || shot.y < 0 || shot.x > world.size || shot.y > world.size;
    if (!hit && shot.blast && (shot.life <= 0 || out)) explode(world, shot.x, shot.y, shot.blast, shot.damage, shot.owner, shot.color);
    else if (!hit && !out && shot.life > 0) alive.push(shot);
  }
  world.shots = alive;
}
