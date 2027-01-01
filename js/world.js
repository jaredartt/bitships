// The arena simulation. No DOM here, so it can run in tests.
// Units: 1 = one art pixel, a bit is TILE (8) units wide, time in seconds.
import { TILE, CENTER, GRID, coinReward } from './ship.js';
import { initPixels, carve, findLoose, quarters, updateHp } from './pixels.js';

const HALF = TILE / 2;
const BIT_R = 3.9;               // rough radius of one bit
const LIN_DRAG = 1.5;
const ANG_DRAG = 3.5;
const CORE_TURN = 10;            // rad/s² the core's gyro can give a tiny ship
const SPIKE_COOLDOWN = 0.45;
const RAM_THRESHOLD = 45;        // impact speed where bumping starts to hurt
const SHIELD_DELAY = 2.2;
const SPAWN_SHIELD = 2.5;

/** Seconds a fresh wound takes to fade from hot orange to scorched. */
export const FLASH = 0.35;

/** A raised shield lasts this long if nothing hits it. */
const SHIELD_SECONDS = 9;
/** Boost: how much harder the engines push, how long a full tank lasts and refills. */
const BOOST_POWER = 1.8;
const BOOST_SECONDS = 2.5;
const BOOST_REFILL = 6;

const CRIT_CHANCE = 1 / 24;
const CRIT_POWER = 1.5;

/**
 * The Pokémon damage roll (Generation VI onward): a random 85% to 100% in
 * sixteen steps, and a 1-in-24 critical hit worth x1.5. In Pokémon the result
 * is then weighed against defence; here that is the bit's resistance, which
 * sets how much damage each pixel takes to break off.
 */
export function finalDamage(attack, rng = Math.random) {
  const crit = rng() < CRIT_CHANCE;
  const roll = (85 + Math.floor(rng() * 16)) / 100;
  return { damage: attack * roll * (crit ? CRIT_POWER : 1), crit };
}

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
      const cell = {
        x: c.x, y: c.y, id: c.id, rot: c.rot, bit,
        cool: 0, flash: 0, throttle: 0,
        shield: bit.kind === 'shield' ? bit.shield : 0,
        shieldWait: 0, shieldDown: false, shieldHit: 0, up: false,
      };
      initPixels(cell);
      return cell;
    }),
    startCount: cells.length,
    // fire: every weapon; arms: { bitId: true } for some of them.
    input: { mx: 0, my: 0, aim: null, fire: false, arms: null, shields: false, boost: false },
    fuel: 1,
    boosting: false,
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
    c.integrity = c.left / c.art.total;
    c.cm = Math.max(0.05, (c.bit.mass || 0.5) * c.integrity);
    c.quarters = quarters(c);
    const cm = c.cm;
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
    inertia += c.cm * (rx * rx + ry * ry + (TILE * TILE) / 6);
    const d = Math.hypot(rx, ry);
    radius = Math.max(radius, d + BIT_R);
    if (c.bit.kind === 'shield' && c.hp > 0) reach = Math.max(reach, d + (c.bit.radius || 0));
  }
  ship.grid = Array(GRID * GRID);
  for (const c of ship.cells) ship.grid[c.y * GRID + c.x] = c;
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
  const moving = mag > 0.12 || ship.boosting;
  const power = ship.boosting ? BOOST_POWER : 1;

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
  let lx = moving ? mx * cos + my * sin : 0;
  let ly = moving ? -mx * sin + my * cos : 0;
  if (ship.boosting && mag <= 0.12) { lx = 0; ly = -1; }     // boost alone goes forward

  let fx = 0, fy = 0, torque = 0;
  const core = (ship.core.bit.thrust || 0) * power;
  fx += lx * core;
  fy += ly * core;

  for (const c of ship.cells) {
    if (c.bit.kind !== 'propeller') continue;
    if (c.hp <= 0) { c.throttle = 0; continue; }
    // Nozzle points along rot, so the push is the opposite way.
    const a = (c.rot * Math.PI) / 2;
    const dx = -Math.sin(a), dy = Math.cos(a);
    const rx = c.lx - ship.cx, ry = c.ly - ship.cy;
    const lever = rx * dy - ry * dx;
    let u = moving ? Math.max(0, lx * dx + ly * dy) : 0;
    if (Math.abs(lever) > 2 && Math.abs(turn) > 0.25) u += Math.sign(lever) * turn * (moving ? 0.5 : 0.25);
    u = clamp(u, 0, 1);
    c.throttle += (u - c.throttle) * Math.min(1, dt * 14);
    const f = (c.bit.thrust || 0) * c.throttle * c.integrity * power;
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

/** The ship pixel under a world point, if there is one. */
export function pixelAt(ship, wx, wy) {
  const cos = Math.cos(ship.angle), sin = Math.sin(ship.angle);
  const rx = wx - ship.x, ry = wy - ship.y;
  const lx = rx * cos + ry * sin + ship.cx, ly = -rx * sin + ry * cos + ship.cy;
  const gx = Math.floor(lx / TILE + 0.5) + CENTER, gy = Math.floor(ly / TILE + 0.5) + CENTER;
  if (gx < 0 || gy < 0 || gx >= GRID || gy >= GRID) return null;
  const cell = ship.grid[gy * GRID + gx];
  if (!cell || cell.left <= 0) return null;
  const u = lx - (gx - CENTER) * TILE + HALF, v = ly - (gy - CENTER) * TILE + HALF;
  const i = Math.min(TILE - 1, Math.floor(v)) * TILE + Math.min(TILE - 1, Math.floor(u));
  // The core is a ball of energy: a hit through a hole in it still counts, so
  // it cannot be tunnelled once and then shot through for ever.
  const solid = cell.bit.kind === 'core' ? cell.art.solid[i] : cell.px[i];
  return solid ? { cell, u, v } : null;
}

/** World position and colour of some pixels of a cell. */
function pixelsWorld(ship, cell, indices) {
  const cos = Math.cos(ship.angle), sin = Math.sin(ship.angle);
  return indices.map((i) => {
    const lx = cell.lx - ship.cx + (i % TILE) + 0.5 - HALF;
    const ly = cell.ly - ship.cy + Math.floor(i / TILE) + 0.5 - HALF;
    return { x: ship.x + lx * cos - ly * sin, y: ship.y + lx * sin + ly * cos, color: cell.art.color[i] };
  });
}

/**
 * Hurts one bit. `hit` says where and which way (world coordinates); without it
 * the damage comes from the top. A bolt passes its `radius`; what the bit did
 * not stop comes back, in the same units as `amount`.
 */
export function damageCell(world, ship, cell, amount, attacker, hit) {
  if (ship.dead || cell.left <= 0 || amount <= 0) return 0;
  if (ship.invuln > 0) return 0;
  const cos = Math.cos(ship.angle), sin = Math.sin(ship.angle);
  let u = HALF, v = 0, du = 0, dv = 1, vx = 0, vy = 0;
  if (hit) {
    const p = cellWorld(ship, cell);
    const rx = hit.x - p.x, ry = hit.y - p.y;
    u = clamp(rx * cos + ry * sin + HALF, 0, TILE);
    v = clamp(-rx * sin + ry * cos + HALF, 0, TILE);
    const len = Math.hypot(hit.dx, hit.dy) || 1;
    du = (hit.dx * cos + hit.dy * sin) / len;
    dv = (-hit.dx * sin + hit.dy * cos) / len;
    vx = hit.dx; vy = hit.dy;
  }
  const { damage, crit } = finalDamage(amount, world.rng);
  // The core soaks up everything: it cannot be drilled once and then ignored.
  const radius = cell.bit.kind === 'core' ? 0 : hit?.radius || 0;
  const { removed, spare } = carve(cell, damage, u, v, du, dv, world.rng, radius);
  cell.flash = FLASH;
  ship.version++;
  ship.dirty = true;
  if (attacker && attacker !== ship) ship.lastHitBy = attacker;
  const p = cellWorld(ship, cell);
  // impact: share of this bit's resistance that the blow took away.
  world.events.push({ type: 'hit', x: p.x, y: p.y, ship, attacker, color: cell.bit.fx, damage, crit, impact: damage / cell.maxHp });
  if (removed.length) {
    world.events.push({ type: 'carve', x: p.x, y: p.y, ship, pixels: pixelsWorld(ship, cell, removed), vx, vy });
  }
  // Undo this hit's roll, so the next bit does not roll on top of it.
  return spare * (amount / damage);
}

function fireLasers(world, ship) {
  for (const c of ship.cells) {
    if (c.bit.kind !== 'laser' || c.hp <= 0 || c.cool > 0) continue;
    if (!ship.input.fire && !ship.input.arms?.[c.id]) continue;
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

/** Returns true when the bolt is used up. */
function shotHits(world, shot) {
  for (const ship of world.ships) {
    if (ship === shot.owner || ship.dead) continue;
    const dx = shot.x - ship.x, dy = shot.y - ship.y;
    const reach = ship.reach + 2;
    if (dx * dx + dy * dy > reach * reach) continue;

    for (const c of ship.cells) {
      if (!c.up) continue;
      const p = cellWorld(ship, c);
      if (Math.hypot(shot.x - p.x, shot.y - p.y) <= (c.bit.radius || 16)) {
        const { damage, crit } = finalDamage(shot.damage, world.rng);
        const spare = (damage - c.shield) * (shot.damage / damage);
        c.shield -= damage;
        c.shieldWait = SHIELD_DELAY;
        c.shieldHit = 0.2;
        if (c.shield <= 0) { c.shield = 0; c.shieldDown = true; c.up = false; }
        ship.lastHitBy = shot.owner;
        world.events.push({ type: 'shield', x: shot.x, y: shot.y, ship, color: c.bit.fx, damage, crit, impact: damage / c.bit.shield });
        if (spare < 1) return true;
        shot.damage = spare;       // the shield broke and did not stop it all
        return false;
      }
    }

    // The bolt has some width; only real pixels stop it, holes let it through.
    const speed = Math.hypot(shot.vx, shot.vy) || 1;
    const half = shot.big ? 1.4 : 0.8;
    for (const side of [0, -half, half]) {
      const x = shot.x - (shot.vy / speed) * side, y = shot.y + (shot.vx / speed) * side;
      const found = pixelAt(ship, x, y);
      if (!found) continue;
      const spare = damageCell(world, ship, found.cell, shot.damage, shot.owner,
        { x: shot.x, y: shot.y, dx: shot.vx, dy: shot.vy, radius: shot.big ? 3 : 2 });
      if (spare < 1) return true;
      shot.damage = spare;       // enough punch left to keep going
      return false;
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

  const circles = (ship, cell, at) => {
    const cos = Math.cos(ship.angle), sin = Math.sin(ship.angle);
    return cell.quarters.map((q) => ({ x: at.x + q.x * cos - q.y * sin, y: at.y + q.x * sin + q.y * cos, r: q.r }));
  };
  const pb = b.cells.map((c) => cellWorld(b, c));
  const qb = [];
  const contacts = [];
  let deepest = null;
  for (const ca of a.cells) {
    const p = cellWorld(a, ca);
    if ((p.x - b.x) ** 2 + (p.y - b.y) ** 2 > (b.radius + BIT_R * 1.5) ** 2) continue;
    let qa = null;
    for (let i = 0; i < b.cells.length; i++) {
      if ((pb[i].x - p.x) ** 2 + (pb[i].y - p.y) ** 2 >= 121) continue;
      qa ??= circles(a, ca, p);
      qb[i] ??= circles(b, b.cells[i], pb[i]);
      let best = null;
      for (const m of qa) {
        for (const n of qb[i]) {
          const dx = n.x - m.x, dy = n.y - m.y;
          const d = Math.hypot(dx, dy) || 0.001;
          const depth = m.r + n.r - d;
          if (depth > 0 && (!best || depth > best.depth)) {
            best = { ca, cb: b.cells[i], depth, nx: dx / d, ny: dy / d, px: (m.x + n.x) / 2, py: (m.y + n.y) / 2 };
          }
        }
      }
      if (!best) continue;
      contacts.push(best);
      if (!deepest || best.depth > deepest.depth) deepest = best;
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
      // Spikes are built for ramming: they take none of the impact while whole.
      const braced = (c) => c.bit.kind === 'spike' && c.hp > 0;
      if (!braced(deepest.ca)) damageCell(world, a, deepest.ca, dmg, b, { x: px, y: py, dx: -nx * -vn, dy: -ny * -vn });
      if (!braced(deepest.cb)) damageCell(world, b, deepest.cb, dmg, a, { x: px, y: py, dx: nx * -vn, dy: ny * -vn });
      world.events.push({ type: 'bump', x: px, y: py, ship: a, other: b });
    }
  }

  for (const c of contacts) {
    spikeHit(world, a, c.ca, b, c.cb, { x: c.px, y: c.py, dx: c.nx * 90, dy: c.ny * 90 });
    spikeHit(world, b, c.cb, a, c.ca, { x: c.px, y: c.py, dx: -c.nx * 90, dy: -c.ny * 90 });
  }
}

function spikeHit(world, attacker, spike, victim, cell, hit) {
  if (spike.bit.kind !== 'spike' || spike.hp <= 0) return;
  const key = `${victim.id}:${spike.x},${spike.y}`;
  if ((attacker.spikeTimers.get(key) || 0) > world.time) return;
  attacker.spikeTimers.set(key, world.time + SPIKE_COOLDOWN);
  if (attacker.invuln > 0.15) attacker.invuln = 0.15;
  damageCell(world, victim, cell, spike.bit.damage || 0, attacker, hit);
}

/** Turns some pixels of a ship into a piece that drifts and spins away. */
function addChunk(world, ship, cell, indices, kick) {
  const pts = pixelsWorld(ship, cell, indices).filter((p) => p.color);
  if (!pts.length) return;
  if (pts.length < 4) {
    world.events.push({ type: 'carve', x: pts[0].x, y: pts[0].y, ship, pixels: pts, vx: 0, vy: 0 });
    return;
  }
  const x = pts.reduce((a, p) => a + p.x, 0) / pts.length;
  const y = pts.reduce((a, p) => a + p.y, 0) / pts.length;
  const cos = Math.cos(ship.angle), sin = Math.sin(ship.angle);
  const dx = x - ship.x, dy = y - ship.y;
  const d = Math.hypot(dx, dy) || 1;
  world.debris.push({
    x, y,
    vx: ship.vx * 0.6 - ship.w * dy + (dx / d) * kick * (0.4 + world.rng()),
    vy: ship.vy * 0.6 + ship.w * dx + (dy / d) * kick * (0.4 + world.rng()),
    angle: ship.angle,
    w: ((world.rng() - 0.5) * 30) / Math.sqrt(pts.length),
    life: 2.5 + world.rng() * 2,
    // Offsets in ship orientation, so the piece starts exactly where it was.
    pixels: pts.map((p) => ({ x: (p.x - x) * cos + (p.y - y) * sin, y: -(p.x - x) * sin + (p.y - y) * cos, color: p.color })),
  });
}

const alivePixels = (cell) => [...cell.px.keys()].filter((i) => cell.px[i]);

function destroy(world, ship) {
  ship.dead = true;
  const killer = ship.lastHitBy;
  const reward = coinReward(ship.startCount, world.settings);
  if (killer) killer.kills++;
  for (const c of ship.cells) {
    // Every bit cracks in two along a random line.
    const a = world.rng() * Math.PI;
    const left = [], right = [];
    for (const i of alivePixels(c)) {
      const side = ((i % TILE) - 3.5) * Math.cos(a) + (Math.floor(i / TILE) - 3.5) * Math.sin(a);
      (side < 0 ? left : right).push(i);
    }
    addChunk(world, ship, c, left, 55);
    addChunk(world, ship, c, right, 55);
  }
  world.events.push({ type: 'death', x: ship.x, y: ship.y, ship, killer, reward });
}

/** After damage: drop destroyed bits and whatever is no longer attached. */
function breakBits(world, ship) {
  if (!ship.dirty) return;
  ship.dirty = false;
  if (ship.core.hp <= 0) { destroy(world, ship); return; }
  let changed = true;
  while (changed) {
    changed = false;
    // Bits with no pixels at all are gone.
    for (const c of ship.cells.filter((cell) => cell.left <= 0)) {
      ship.cells.splice(ship.cells.indexOf(c), 1);
      changed = true;
    }
    for (const [c, indices] of findLoose(ship.cells, world.bits)) {
      addChunk(world, ship, c, indices, 18);
      for (const i of indices) c.px[i] = 0;
      c.left -= indices.length;
      if (c.left <= 0) ship.cells.splice(ship.cells.indexOf(c), 1);
      else updateHp(c);
      changed = true;
    }
    if (ship.core.hp <= 0) { destroy(world, ship); return; }
  }
  // Under 30% a bit switches off. Its pixels stay, as tough as before.
  for (const c of ship.cells) {
    if (c.hp > 0 || c.off) continue;
    c.off = true;
    c.shield = 0;
    c.throttle = 0;
    const p = cellWorld(ship, c);
    world.events.push({ type: 'break', x: p.x, y: p.y, ship, color: c.bit.fx });
  }
  recompute(ship);
}

function moveDebris(world, dt) {
  const drag = Math.exp(-0.7 * dt);
  for (const d of world.debris) {
    d.life -= dt;
    d.x += d.vx * dt; d.y += d.vy * dt; d.angle += d.w * dt;
    d.vx *= drag; d.vy *= drag;
    if (d.x < 0 || d.x > world.size) { d.vx = -d.vx; d.x = clamp(d.x, 0, world.size); }
    if (d.y < 0 || d.y > world.size) { d.vy = -d.vy; d.y = clamp(d.y, 0, world.size); }
    // Ships shove loose pieces out of the way.
    for (const s of world.ships) {
      const dx = d.x - s.x, dy = d.y - s.y;
      if (dx * dx + dy * dy > s.radius * s.radius || !pixelAt(s, d.x, d.y)) continue;
      const len = Math.hypot(dx, dy) || 1;
      d.vx = s.vx + (dx / len) * 35;
      d.vy = s.vy + (dy / len) * 35;
      d.w += (world.rng() - 0.5) * 4;
      break;
    }
  }
  world.debris = world.debris.filter((d) => d.life > 0);
  if (world.debris.length > 160) world.debris.splice(0, world.debris.length - 160);
}

export function step(world, dt) {
  world.time += dt;
  for (const ship of world.ships) {
    if (ship.dead) continue;
    if (ship.invuln > 0) ship.invuln -= dt;
    const engines = ship.cells.some((c) => c.bit.kind === 'propeller' && c.hp > 0);
    // An emptied tank has to refill a little before it fires again.
    ship.boosting = !!ship.input.boost && engines && ship.fuel > (ship.boosting ? 0 : 0.2);
    ship.fuel = clamp(ship.fuel + (ship.boosting ? -dt / BOOST_SECONDS : dt / BOOST_REFILL), 0, 1);
    for (const c of ship.cells) {
      if (c.cool > 0) c.cool -= dt;
      if (c.flash > 0) { c.flash = Math.max(0, c.flash - dt); ship.version++; }   // redraw while it fades
      if (c.bit.kind !== 'shield') continue;
      if (c.shieldHit > 0) c.shieldHit -= dt;
      if (c.shieldWait > 0) c.shieldWait -= dt;
      // Up: it slowly runs down. Down: it recharges.
      c.up = !!ship.input.shields && c.hp > 0 && !c.shieldDown && c.shield > 0;
      if (c.up) {
        c.shield = Math.max(0, c.shield - (c.bit.shield / SHIELD_SECONDS) * dt);
        if (c.shield <= 0) { c.shieldDown = true; c.up = false; }
      } else if (c.shieldWait <= 0 && c.shield < c.bit.shield) {
        c.shield = Math.min(c.bit.shield, c.shield + (c.bit.regen || 0) * dt);
        if (c.shieldDown && c.shield >= c.bit.shield * 0.4) c.shieldDown = false;
      }
    }
    drive(world, ship, dt);
    integrate(world, ship, dt);
    if (ship.input.fire || ship.input.arms) fireLasers(world, ship);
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

  moveDebris(world, dt);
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
