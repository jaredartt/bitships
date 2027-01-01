// The arena simulation. No DOM here, so it can run in tests.
// Units: 1 = one art pixel, a bit is TILE (8) units wide, time in seconds.
import { TILE, CENTER, splitConnected, coinReward } from './ship.js';

const HALF = TILE / 2;
const BIT_R = 3.9;               // collision radius of one bit
const LIN_DRAG = 1.5;
const ANG_DRAG = 3.5;
const CORE_TURN = 10;            // rad/s² the core's gyro can give a tiny ship
const SPIKE_COOLDOWN = 0.45;
const RAM_THRESHOLD = 45;        // impact speed where bumping starts to hurt
const SHIELD_DELAY = 2.2;
const SPAWN_SHIELD = 2.5;

export const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function createWorld({ bits, settings, rng = Math.random }) {
  return {
    bits, settings, rng,
    size: settings.arenaSize,
    ships: [],
    shots: [],
    debris: [],
    events: [],          // consumed by renderer / audio / UI each frame
    time: 0,
    nextId: 1,
  };
}

export function makeShip(world, cells, { x, y, angle = 0, name = 'Pilot', isPlayer = false } = {}) {
  const ship = {
    id: world.nextId++,
    name, isPlayer,
    x, y, vx: 0, vy: 0, angle, w: 0,
    cells: cells.map((c) => {
      const bit = world.bits[c.id];
      return {
        x: c.x, y: c.y, id: c.id, rot: c.rot, bit,
        hp: bit.hp, maxHp: bit.hp,
        cool: 0, flash: 0, throttle: 0,
        shield: bit.kind === 'shield' ? bit.shield : 0,
        shieldWait: 0, shieldDown: false, shieldHit: 0,
      };
    }),
    startCount: cells.length,
    input: { mx: 0, my: 0, aim: null, fire: false },
    dead: false,
    invuln: SPAWN_SHIELD,
    spikeTimers: new Map(),
    lastHitBy: null,
    kills: 0,
    version: 0,          // bumps when the look changes
  };
  ship.core = ship.cells.find((c) => c.bit.kind === 'core');
  recompute(ship);
  world.ships.push(ship);
  return ship;
}

/** Mass, centre of mass, inertia and size; call after bits are lost. */
export function recompute(ship) {
  let m = 0, cx = 0, cy = 0;
  for (const c of ship.cells) {
    c.lx = (c.x - CENTER) * TILE;
    c.ly = (c.y - CENTER) * TILE;
    const cm = Math.max(0.05, c.bit.mass || 0.5);
    m += cm; cx += c.lx * cm; cy += c.ly * cm;
  }
  cx /= m; cy /= m;
  // Keep the ship in place when the centre of mass moves.
  if (ship.mass !== undefined) {
    const dx = cx - ship.cx, dy = cy - ship.cy;
    const cos = Math.cos(ship.angle), sin = Math.sin(ship.angle);
    ship.x += dx * cos - dy * sin;
    ship.y += dx * sin + dy * cos;
  }
  let inertia = 0, radius = 0, reach = 0;
  for (const c of ship.cells) {
    const rx = c.lx - cx, ry = c.ly - cy;
    inertia += Math.max(0.05, c.bit.mass || 0.5) * (rx * rx + ry * ry + (TILE * TILE) / 6);
    const d = Math.hypot(rx, ry);
    radius = Math.max(radius, d + BIT_R);
    if (c.bit.kind === 'shield') reach = Math.max(reach, d + (c.bit.radius || 0));
  }
  Object.assign(ship, { mass: m, cx, cy, inertia, radius, reach: Math.max(radius, reach) });
  ship.version++;
}

export function cellWorld(ship, cell) {
  const rx = cell.lx - ship.cx, ry = cell.ly - ship.cy;
  const cos = Math.cos(ship.angle), sin = Math.sin(ship.angle);
  return { x: ship.x + rx * cos - ry * sin, y: ship.y + rx * sin + ry * cos };
}

/** World direction of a local rot (0 up). */
export function dirWorld(ship, rot) {
  const a = ship.angle + (rot * Math.PI) / 2;
  return { x: Math.sin(a), y: -Math.cos(a) };
}

function drive(world, ship, dt) {
  const { mx, my, aim } = ship.input;
  const mag = Math.min(1, Math.hypot(mx, my));
  const moving = mag > 0.12;

  // Desired heading: aim if given, otherwise where we are going.
  let target = null;
  if (aim !== null && aim !== undefined) target = aim;
  else if (moving) target = Math.atan2(mx, -my);

  let turn = clamp(-ship.w / 4, -1, 1);
  if (target !== null) {
    const err = wrapAngle(target - ship.angle);
    const wanted = clamp(err * 6, -6, 6);
    turn = clamp((wanted - ship.w) / 1.5, -1, 1);
  }

  // Move direction in ship coordinates.
  const cos = Math.cos(ship.angle), sin = Math.sin(ship.angle);
  const lx = moving ? mx * cos + my * sin : 0;
  const ly = moving ? -mx * sin + my * cos : 0;

  let fx = 0, fy = 0, torque = 0;
  const core = ship.core.bit.thrust || 0;
  fx += lx * core;
  fy += ly * core;

  for (const c of ship.cells) {
    if (c.bit.kind !== 'propeller') continue;
    // Nozzle points along rot, so the push is the opposite way.
    const a = (c.rot * Math.PI) / 2;
    const dx = -Math.sin(a), dy = Math.cos(a);
    const rx = c.lx - ship.cx, ry = c.ly - ship.cy;
    const lever = rx * dy - ry * dx;
    let u = moving ? Math.max(0, lx * dx + ly * dy) : 0;
    if (Math.abs(lever) > 2 && Math.abs(turn) > 0.25) u += Math.sign(lever) * turn * (moving ? 0.5 : 0.25);
    u = clamp(u, 0, 1);
    c.throttle += (u - c.throttle) * Math.min(1, dt * 14);
    const f = (c.bit.thrust || 0) * c.throttle;
    fx += dx * f;
    fy += dy * f;
    torque += lever * f;
  }

  const wx = fx * cos - fy * sin;
  const wy = fx * sin + fy * cos;
  ship.vx += (wx / ship.mass) * dt;
  ship.vy += (wy / ship.mass) * dt;
  const gyro = CORE_TURN / (1 + ship.inertia / 9000);
  ship.w += (turn * gyro + (torque / ship.inertia) * 0.6) * dt;
}

function integrate(world, ship, dt) {
  const lin = Math.exp(-LIN_DRAG * dt), ang = Math.exp(-ANG_DRAG * dt);
  ship.vx *= lin; ship.vy *= lin; ship.w *= ang;
  ship.w = clamp(ship.w, -7, 7);
  ship.x += ship.vx * dt;
  ship.y += ship.vy * dt;
  ship.angle = wrapAngle(ship.angle + ship.w * dt);

  const r = ship.radius, s = world.size;
  if (ship.x < r) { ship.x = r; ship.vx = Math.abs(ship.vx) * 0.5; }
  if (ship.y < r) { ship.y = r; ship.vy = Math.abs(ship.vy) * 0.5; }
  if (ship.x > s - r) { ship.x = s - r; ship.vx = -Math.abs(ship.vx) * 0.5; }
  if (ship.y > s - r) { ship.y = s - r; ship.vy = -Math.abs(ship.vy) * 0.5; }
}

export function damageCell(world, ship, cell, amount, attacker) {
  if (ship.dead || cell.hp <= 0 || amount <= 0) return;
  if (ship.invuln > 0) return;
  cell.hp -= amount;
  cell.flash = 0.09;
  ship.version++;
  if (attacker && attacker !== ship) ship.lastHitBy = attacker;
  const p = cellWorld(ship, cell);
  world.events.push({ type: 'hit', x: p.x, y: p.y, ship, attacker, color: cell.bit.fx });
}

function fireLasers(world, ship) {
  for (const c of ship.cells) {
    if (c.bit.kind !== 'laser' || c.cool > 0) continue;
    const p = cellWorld(ship, c);
    const d = dirWorld(ship, c.rot);
    const speed = c.bit.speed || 220;
    world.shots.push({
      x: p.x + d.x * HALF, y: p.y + d.y * HALF,
      vx: d.x * speed + ship.vx * 0.5, vy: d.y * speed + ship.vy * 0.5,
      life: (c.bit.range || 160) / speed,
      damage: c.bit.damage || 0,
      color: c.bit.fx || '#ff3b5c',
      big: (c.bit.damage || 0) >= 14,
      owner: ship,
    });
    c.cool = Math.max(0.05, c.bit.cooldown || 0.5);
    ship.vx -= (d.x * (c.bit.damage || 0) * 0.5) / ship.mass;
    ship.vy -= (d.y * (c.bit.damage || 0) * 0.5) / ship.mass;
    if (ship.invuln > 0.15) ship.invuln = 0.15;     // shooting ends spawn protection
    world.events.push({ type: 'shot', x: p.x, y: p.y, ship, big: c.bit.damage >= 14 });
  }
}

function shotHits(world, shot) {
  for (const ship of world.ships) {
    if (ship === shot.owner || ship.dead) continue;
    const dx = shot.x - ship.x, dy = shot.y - ship.y;
    const reach = ship.reach + 2;
    if (dx * dx + dy * dy > reach * reach) continue;

    for (const c of ship.cells) {
      if (c.bit.kind !== 'shield' || c.shieldDown || c.shield <= 0) continue;
      const p = cellWorld(ship, c);
      if (Math.hypot(shot.x - p.x, shot.y - p.y) <= (c.bit.radius || 16)) {
        c.shield -= shot.damage;
        c.shieldWait = SHIELD_DELAY;
        c.shieldHit = 0.2;
        if (c.shield <= 0) { c.shield = 0; c.shieldDown = true; }
        ship.lastHitBy = shot.owner;
        world.events.push({ type: 'shield', x: shot.x, y: shot.y, ship, color: c.bit.fx });
        return true;
      }
    }
    for (const c of ship.cells) {
      if (c.hp <= 0) continue;
      const p = cellWorld(ship, c);
      if ((shot.x - p.x) ** 2 + (shot.y - p.y) ** 2 <= 4.6 ** 2) {
        damageCell(world, ship, c, shot.damage, shot.owner);
        return true;
      }
    }
  }
  return false;
}

function updateShots(world, dt) {
  const alive = [];
  for (const shot of world.shots) {
    shot.life -= dt;
    const dist = Math.hypot(shot.vx, shot.vy) * dt;
    const steps = Math.max(1, Math.ceil(dist / 3));
    let hit = false;
    for (let i = 0; i < steps && !hit; i++) {
      shot.x += (shot.vx * dt) / steps;
      shot.y += (shot.vy * dt) / steps;
      hit = shotHits(world, shot);
    }
    const out = shot.x < 0 || shot.y < 0 || shot.x > world.size || shot.y > world.size;
    if (!hit && !out && shot.life > 0) alive.push(shot);
  }
  world.shots = alive;
}

function collide(world, a, b) {
  const maxD = a.radius + b.radius;
  if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 > maxD * maxD) return;

  const pb = b.cells.map((c) => cellWorld(b, c));
  const contacts = [];
  let deepest = null;
  for (const ca of a.cells) {
    const p = cellWorld(a, ca);
    if ((p.x - b.x) ** 2 + (p.y - b.y) ** 2 > (b.radius + BIT_R) ** 2) continue;
    for (let i = 0; i < b.cells.length; i++) {
      const q = pb[i];
      const dx = q.x - p.x, dy = q.y - p.y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= (BIT_R * 2) ** 2) continue;
      const d = Math.sqrt(d2) || 0.001;
      const contact = { ca, cb: b.cells[i], depth: BIT_R * 2 - d, nx: dx / d, ny: dy / d, px: (p.x + q.x) / 2, py: (p.y + q.y) / 2 };
      contacts.push(contact);
      if (!deepest || contact.depth > deepest.depth) deepest = contact;
    }
  }
  if (!deepest) return;

  const { nx, ny, px, py, depth } = deepest;
  const total = a.mass + b.mass;
  a.x -= nx * depth * (b.mass / total); a.y -= ny * depth * (b.mass / total);
  b.x += nx * depth * (a.mass / total); b.y += ny * depth * (a.mass / total);

  const rax = px - a.x, ray = py - a.y, rbx = px - b.x, rby = py - b.y;
  const rvx = b.vx - b.w * rby - (a.vx - a.w * ray);
  const rvy = b.vy + b.w * rbx - (a.vy + a.w * rax);
  const vn = rvx * nx + rvy * ny;
  if (vn < 0) {
    const ra = rax * ny - ray * nx, rb = rbx * ny - rby * nx;
    const j = (-(1.4) * vn) / (1 / a.mass + 1 / b.mass + (ra * ra) / a.inertia + (rb * rb) / b.inertia);
    a.vx -= (j * nx) / a.mass; a.vy -= (j * ny) / a.mass; a.w -= (ra * j) / a.inertia;
    b.vx += (j * nx) / b.mass; b.vy += (j * ny) / b.mass; b.w += (rb * j) / b.inertia;

    if (-vn > RAM_THRESHOLD) {
      const dmg = (-vn - RAM_THRESHOLD) * 0.12;
      // Spikes are built for ramming: they take none of the impact.
      if (deepest.ca.bit.kind !== 'spike') damageCell(world, a, deepest.ca, dmg, b);
      if (deepest.cb.bit.kind !== 'spike') damageCell(world, b, deepest.cb, dmg, a);
      world.events.push({ type: 'bump', x: px, y: py, ship: a, other: b });
    }
  }

  for (const c of contacts) {
    spikeHit(world, a, c.ca, b, c.cb);
    spikeHit(world, b, c.cb, a, c.ca);
  }
}

function spikeHit(world, attacker, spike, victim, cell) {
  if (spike.bit.kind !== 'spike' || spike.hp <= 0) return;
  const key = `${victim.id}:${spike.x},${spike.y}`;
  if ((attacker.spikeTimers.get(key) || 0) > world.time) return;
  attacker.spikeTimers.set(key, world.time + SPIKE_COOLDOWN);
  if (attacker.invuln > 0.15) attacker.invuln = 0.15;
  damageCell(world, victim, cell, spike.bit.damage || 0, attacker);
}

function addDebris(world, ship, cell, kick) {
  const p = cellWorld(ship, cell);
  const dx = p.x - ship.x, dy = p.y - ship.y;
  const d = Math.hypot(dx, dy) || 1;
  world.debris.push({
    id: cell.id, x: p.x, y: p.y,
    vx: ship.vx * 0.6 + (dx / d) * kick * (0.5 + world.rng()),
    vy: ship.vy * 0.6 + (dy / d) * kick * (0.5 + world.rng()),
    angle: ship.angle + (cell.rot * Math.PI) / 2,
    w: (world.rng() - 0.5) * 8,
    life: 1.2 + world.rng(),
  });
}

function destroy(world, ship) {
  ship.dead = true;
  const killer = ship.lastHitBy;
  const reward = coinReward(ship.startCount, world.settings);
  if (killer) killer.kills++;
  for (const c of ship.cells) addDebris(world, ship, c, 55);
  world.events.push({ type: 'death', x: ship.x, y: ship.y, ship, killer, reward });
}

function breakBits(world, ship) {
  if (ship.core.hp <= 0) { destroy(world, ship); return; }
  const broken = ship.cells.filter((c) => c.hp <= 0);
  if (!broken.length) return;
  for (const c of broken) {
    const p = cellWorld(ship, c);
    world.events.push({ type: 'break', x: p.x, y: p.y, ship, color: c.bit.fx });
  }
  const rest = ship.cells.filter((c) => c.hp > 0);
  const { kept, removed } = splitConnected(rest, world.bits);
  for (const c of removed) addDebris(world, ship, c, 25);
  ship.cells = kept;
  recompute(ship);
}

export function step(world, dt) {
  world.time += dt;
  for (const ship of world.ships) {
    if (ship.dead) continue;
    if (ship.invuln > 0) ship.invuln -= dt;
    for (const c of ship.cells) {
      if (c.cool > 0) c.cool -= dt;
      if (c.flash > 0) { c.flash -= dt; if (c.flash <= 0) ship.version++; }
      if (c.bit.kind !== 'shield') continue;
      if (c.shieldHit > 0) c.shieldHit -= dt;
      if (c.shieldWait > 0) c.shieldWait -= dt;
      else if (c.shield < c.bit.shield) {
        c.shield = Math.min(c.bit.shield, c.shield + (c.bit.regen || 0) * dt);
        if (c.shieldDown && c.shield >= c.bit.shield * 0.4) c.shieldDown = false;
      }
    }
    drive(world, ship, dt);
    integrate(world, ship, dt);
    if (ship.input.fire) fireLasers(world, ship);
  }

  for (let i = 0; i < world.ships.length; i++) {
    for (let j = i + 1; j < world.ships.length; j++) {
      const a = world.ships[i], b = world.ships[j];
      if (!a.dead && !b.dead) collide(world, a, b);
    }
  }

  updateShots(world, dt);
  for (const ship of world.ships) if (!ship.dead) breakBits(world, ship);
  world.ships = world.ships.filter((s) => !s.dead);

  for (const d of world.debris) {
    d.life -= dt;
    d.x += d.vx * dt; d.y += d.vy * dt; d.angle += d.w * dt;
    d.vx *= 0.98; d.vy *= 0.98;
  }
  world.debris = world.debris.filter((d) => d.life > 0);
}

/** A spot away from other ships. */
export function findSpawn(world, margin = 80) {
  let best = null, bestD = -1;
  for (let i = 0; i < 24; i++) {
    const x = margin + world.rng() * (world.size - margin * 2);
    const y = margin + world.rng() * (world.size - margin * 2);
    let d = Infinity;
    for (const s of world.ships) d = Math.min(d, Math.hypot(s.x - x, s.y - y));
    if (d > bestD) { bestD = d; best = { x, y }; }
    if (d > 300) break;
  }
  return best;
}
