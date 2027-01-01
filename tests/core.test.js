import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bitMap, mergeData } from '../js/data.js';
import { canPlace, sanitizeCells, splitConnected, autoRot, coreCell, CENTER } from '../js/ship.js';
import { actionsFor, fitButtons, createInput } from '../js/input.js';
import { starterCells, fitToStock, rookieCells } from '../js/save.js';
import { levelOf, award, canAttach, addBit, removeBit, mend, turnBit, settle, looseBits } from '../js/levels.js';
import { shopBot } from '../js/bots.js';
import { createWorld, makeShip, step, damageCell, pixelAt, cellWorld, finalDamage } from '../js/world.js';
import { generateShip, spawnBot, thinkBot } from '../js/bots.js';

const data = JSON.parse(fs.readFileSync(new URL('../data/gamedata.json', import.meta.url)));
const bits = bitMap(data);
const C = CENTER;
const seeded = (s = 1) => () => ((s = (s * 16807) % 2147483647) / 2147483647);
const world = () => createWorld({ bits, settings: data.settings, rng: seeded(7) });
const runFor = (w, seconds) => { for (let t = 0; t < seconds; t += 1 / 60) step(w, 1 / 60); };

test('every bit has 64 pixels', () => {
  for (const b of Object.values(bits)) assert.equal(b.sprite.length, 64, b.id);
});

test('ten XP make a level, and each level pays a coin and opens the garage', () => {
  const w = world();
  const a = makeShip(w, starterCells(), { x: 300, y: 300 });
  const b = makeShip(w, [coreCell()], { x: 600, y: 600 });
  assert.equal(levelOf(9, data.settings), 1);
  award(w, a, b, 9);
  assert.deepEqual([a.coins, a.shop], [0, false]);
  award(w, a, b, 1);
  assert.deepEqual([levelOf(a.xp, data.settings), a.coins, a.shop], [2, 1, true]);
  award(w, a, b, 25);
  assert.equal(a.coins, 3);
  award(w, a, a, 50);
  assert.equal(a.xp, 35, 'nothing for hurting yourself');
});

test('bits only attach to the core or connectors', () => {
  const cells = [coreCell(), { x: C, y: C - 1, id: 'laser', rot: 0 }];
  assert.equal(canPlace(cells, bits, C, C - 2), false);
  assert.equal(canPlace(cells, bits, C + 1, C), true);
  assert.equal(autoRot(cells, bits, C, C + 1, 'propeller'), 2);
});

test('losing a connector drops what hangs from it', () => {
  const cells = [coreCell(), { x: C + 2, y: C, id: 'laser', rot: 1 }];
  assert.equal(splitConnected(cells, bits).removed.length, 1);
  assert.equal(sanitizeCells(starterCells(), bits).length, 8);
});

test('the starting ship never has more bits than the starter allows', () => {
  const cells = fitToStock(starterCells(), { connector: 1, propeller: 2, laser: 3 }, bits);
  assert.equal(cells.filter((c) => c.id === 'connector').length, 1);
  // The parts left hanging would not fly.
  assert.equal(cells.filter((c) => c.id === 'propeller').length, 2);
  assert.equal(splitConnected(cells, bits).kept.filter((c) => c.id === 'propeller').length, 1);
});

test('newer edits win when merging draft and published data', () => {
  const draft = { settings: { ...data.settings, background: '#000000', updatedAt: 5 },
    bits: { laser: { ...data.bits.laser, damage: 99, updatedAt: 5 } } };
  const merged = mergeData(data, draft);
  assert.equal(merged.settings.background, '#000000');
  assert.equal(merged.bits.laser.damage, 99);
  assert.equal(merged.bits.spike.damage, data.bits.spike.damage);
});

test('propellers push the ship and it turns towards the aim', () => {
  const w = world();
  const s = makeShip(w, starterCells(), { x: 900, y: 900 });
  s.input = { mx: 0, my: -1, aim: null, fire: false };
  runFor(w, 2);
  assert.ok(s.y < 820, `moved up to ${s.y}`);
  assert.ok(Math.abs(s.angle) < 0.1);
  s.input = { mx: 0, my: 0, aim: Math.PI / 2, fire: false };
  runFor(w, 2);
  assert.ok(Math.abs(s.angle - Math.PI / 2) < 0.2, `angle ${s.angle}`);
});

test('lasers destroy a core and credit the killer', () => {
  const w = world();
  const a = makeShip(w, starterCells(), { x: 900, y: 900, isPlayer: true });
  const b = makeShip(w, [coreCell()], { x: 900, y: 820 });
  a.invuln = b.invuln = 0;
  a.input.fire = true;
  a.input.aim = 0;
  const deaths = [];
  for (let i = 0; i < 60 * 12 && !deaths.length; i++) {
    step(w, 1 / 60);
    deaths.push(...w.events.filter((e) => e.type === 'death'));
    w.events.length = 0;
    b.x = 900; b.y = 820; b.vx = b.vy = 0;
  }
  assert.equal(deaths[0]?.killer, a);
  assert.equal(a.xp, 5, 'five XP for a core');
  assert.equal(b.dead, true);
});

test('breaking a connector leaves debris', () => {
  const w = world();
  const s = makeShip(w, starterCells(), { x: 500, y: 500 });
  s.invuln = 0;
  damageCell(w, s, s.cells.find((c) => c.id === 'connector'), 999, null);
  step(w, 1 / 60);
  assert.equal(s.cells.length, 5);
  assert.ok(w.debris.length >= 2);   // its laser, its propeller and what is left of the box
});

test('bot designs are valid and armed', () => {
  const rng = seeded(3);
  for (let size = 4; size <= 34; size++) {
    const cells = generateShip(bits, size, rng);
    assert.ok(cells.length <= size);
    assert.equal(splitConnected(cells, bits).removed.length, 0);
    assert.ok(cells.some((c) => ['laser', 'spike'].includes(bits[c.id].kind)), `armed ${size}`);
    assert.ok(cells.some((c) => bits[c.id].kind === 'propeller'), `engine ${size}`);
  }
});

test('a full arena of bots fights without blowing up the numbers', () => {
  const w = world();
  for (let i = 0; i < data.settings.botCount; i++) spawnBot(w, 6);
  let deaths = 0;
  for (let i = 0; i < 60 * 90; i++) {
    for (const s of w.ships) thinkBot(w, s, 1 / 60);
    step(w, 1 / 60);
    deaths += w.events.filter((e) => e.type === 'death').length;
    w.events.length = 0;
    while (w.ships.length < data.settings.botCount) spawnBot(w, 6);
  }
  for (const s of w.ships) assert.ok(Number.isFinite(s.x + s.y + s.vx + s.vy + s.angle));
  assert.ok(deaths > 0, 'bots should destroy each other sometimes');
});

const lone = (w, id) => {
  const s = makeShip(w, [coreCell(), { x: C, y: C - 1, id, rot: 0 }], { x: 500, y: 500 });
  s.invuln = 0;
  return s;
};
const lost = (s, i = 1) => s.cells[i].art.total - s.cells[i].left;

test('a hit eats pixels on the side it comes from', () => {
  const w = world();
  const s = lone(w, 'connector');
  const cell = s.cells[1];
  const p = cellWorld(s, cell);
  damageCell(w, s, cell, 10, null, { x: p.x - 4, y: p.y, dx: 200, dy: 0 });
  const gone = [...cell.px.keys()].filter((i) => !cell.px[i] && cell.art.solid[i]);
  assert.ok(gone.length >= 8, `${gone.length} pixels`);
  assert.ok(gone.every((i) => i % 8 <= 4), 'only the left side is damaged');
  assert.equal(pixelAt(s, p.x - 3.5, p.y), null, 'there is a hole now');
  assert.ok(pixelAt(s, p.x + 3.5, p.y), 'the far side is intact');
});

test('tougher bits lose fewer pixels, stronger hits take more', () => {
  const w = world();
  const hit = (id, dmg) => { const s = lone(w, id); damageCell(w, s, s.cells[1], dmg, null); return lost(s); };
  assert.ok(hit('plate', 20) < hit('connector', 20));
  assert.ok(hit('connector', 22) > hit('connector', 6));
  assert.ok(hit('connector', 6) > 0);
});

test('cutting a joint drops what is beyond it', () => {
  const w = world();
  const s = makeShip(w, [coreCell(), { x: C + 1, y: C, id: 'connector', rot: 0 }, { x: C + 2, y: C, id: 'laser', rot: 1 }], { x: 500, y: 500 });
  s.invuln = 0;
  const box = s.cells[1];
  // Saw straight through the middle of the box.
  for (let y = 0; y < 8; y++) { box.px[y * 8 + 3] = 0; box.px[y * 8 + 4] = 0; box.left -= 2; }
  s.dirty = true;
  step(w, 1 / 60);
  assert.equal(s.cells.length, 2, 'the laser floated away');
  assert.ok([...s.cells[1].px.keys()].every((i) => !s.cells[1].px[i] || i % 8 < 3), 'only the near half stays');
  assert.equal(w.debris.length, 2);
});

test('weak hits still wear a tough bit down in the end', () => {
  const w = world();
  const s = lone(w, 'plate');
  for (let i = 0; i < 300 && s.cells.length > 1; i++) { damageCell(w, s, s.cells[1], 1, null); step(w, 1 / 60); }
  assert.equal(s.cells.length, 1);
});

test('the damage roll is the Pokémon one: 85-100%, sometimes x1.5', () => {
  const rng = seeded(5);
  const rolls = Array.from({ length: 5000 }, () => finalDamage(100, rng));
  const normal = rolls.filter((r) => !r.crit).map((r) => r.damage);
  assert.equal(Math.min(...normal), 85);
  assert.equal(Math.max(...normal), 100);
  const crits = rolls.length - normal.length;
  assert.ok(crits > 120 && crits < 300, `${crits} critical hits`);
  assert.ok(rolls.every((r) => !r.crit || r.damage >= 127));
});

test('a hit reports how much of the bit it took, for the camera shake', () => {
  const w = world();
  const impact = (id, dmg) => {
    const s = lone(w, id);
    w.events.length = 0;
    damageCell(w, s, s.cells[1], dmg, null);
    return w.events.find((e) => e.type === 'hit').impact;
  };
  assert.ok(impact('connector', 22) > impact('connector', 7));
  assert.ok(impact('connector', 22) > impact('plate', 22));
});

test('a bit works down to 30% of its pixels, then is just pixels', () => {
  const w = world();
  const s = makeShip(w, [coreCell(), { x: C, y: C - 1, id: 'laser', rot: 0 }], { x: 500, y: 500 });
  s.invuln = 0;
  const gun = s.cells[1];
  const total = gun.art.total;
  const share = () => gun.left / total;
  while (gun.hp > 0) { assert.ok(share() >= 0.3, `working at ${share()}`); damageCell(w, s, gun, gun.pixelHp * 1.2, null); }
  assert.ok(share() < 0.3, `off at ${share()}`);
  step(w, 1 / 60);
  assert.equal(s.cells.length, 2, 'its pixels stay on the ship');
  assert.ok(gun.left > 0);
  w.shots.length = 0;
  s.input.fire = true;
  step(w, 1 / 60);
  assert.equal(w.shots.length, 0, 'a switched-off laser does not fire');
  const before = gun.left;
  damageCell(w, s, gun, gun.pixelHp * 3, null);
  assert.ok(before - gun.left >= 2 && before - gun.left <= 5, 'same toughness per pixel');
});

test('a core under 30% means the ship is destroyed', () => {
  const w = world();
  const s = makeShip(w, [coreCell()], { x: 500, y: 500 });
  s.invuln = 0;
  while (s.core.hp > 0) damageCell(w, s, s.core, 10, null);
  step(w, 1 / 60);
  assert.equal(s.dead, true);
});

test('destroying a connector throws off everything that hung from it', () => {
  const w = world();
  const s = makeShip(w, [
    coreCell(),
    { x: C + 1, y: C, id: 'connector', rot: 0 }, { x: C + 2, y: C, id: 'connector', rot: 0 },
    { x: C + 2, y: C - 1, id: 'laser', rot: 0 }, { x: C + 3, y: C, id: 'laser', rot: 1 },
  ], { x: 500, y: 500 });
  s.invuln = 0;
  const box = s.cells[1];
  while (box.hp > 0) damageCell(w, s, box, box.pixelHp, null);
  assert.ok(box.left > 0, 'its pixels are still there');
  step(w, 1 / 60);
  assert.deepEqual(s.cells.map((c) => c.id), ['core', 'connector']);
  assert.ok(w.debris.length >= 3, 'the rest is floating away');
});

test('a bolt drills forward and carries on with what was not stopped', () => {
  const w = world();
  const s = makeShip(w, [coreCell(), { x: C + 1, y: C, id: 'connector', rot: 0 }, { x: C + 2, y: C, id: 'connector', rot: 0 }], { x: 500, y: 500 });
  s.invuln = 0;
  const [, near, far] = s.cells;
  const p = cellWorld(s, far);
  // A huge bolt from the right: through the outer box and on into the inner one.
  w.shots.push({ x: p.x + 12, y: p.y, vx: -200, vy: 0, life: 1, damage: 60, color: '#fff', big: false, owner: null });
  for (let i = 0; i < 20; i++) step(w, 1 / 60);
  assert.ok(far.left < far.art.total, 'outer box holed');
  assert.ok(near.left < near.art.total, 'the bolt kept going');
  const rows = [...far.px.keys()].filter((i) => far.art.solid[i] && !far.px[i]).map((i) => Math.floor(i / 8));
  assert.ok(Math.min(...rows) >= 1 && Math.max(...rows) <= 6, 'a channel, not the whole side');
});

test('a weak bolt is stopped by the first thing it meets', () => {
  const w = world();
  const s = makeShip(w, [coreCell(), { x: C + 1, y: C, id: 'connector', rot: 0 }, { x: C + 2, y: C, id: 'plate', rot: 0 }], { x: 500, y: 500 });
  s.invuln = 0;
  const [, box, plate] = s.cells;
  const p = cellWorld(s, plate);
  w.shots.push({ x: p.x + 12, y: p.y, vx: -200, vy: 0, life: 1, damage: 7, color: '#fff', big: false, owner: null });
  for (let i = 0; i < 20; i++) step(w, 1 / 60);
  assert.ok(plate.left < plate.art.total);
  assert.equal(box.left, box.art.total);
  assert.equal(w.shots.length, 0);
});

test('what a breaking shield does not stop goes through', () => {
  const w = world();
  const s = makeShip(w, [coreCell(), { x: C, y: C - 1, id: 'shield', rot: 0 }], { x: 500, y: 500 });
  s.invuln = 0;
  const gen = s.cells[1];
  gen.shield = 5;
  s.input.shields = true;
  const p = cellWorld(s, gen);
  w.shots.push({ x: p.x, y: p.y - 22, vx: 0, vy: 200, life: 1, damage: 30, color: '#fff', big: false, owner: null });
  for (let i = 0; i < 20; i++) step(w, 1 / 60);
  assert.equal(gen.shieldDown, true);
  assert.ok(gen.left < gen.art.total);
});

test('every match starts with the same armed ship', () => {
  const rookie = rookieCells(data, bits);
  assert.equal(rookie.length, 8);
  assert.ok(rookie.some((c) => bits[c.id].kind === 'laser'));
});

test('each weapon type fires from its own button', () => {
  const w = world();
  const s = makeShip(w, [coreCell(), { x: C, y: C - 1, id: 'laser', rot: 0 }, { x: C + 1, y: C, id: 'cannon', rot: 0 }], { x: 500, y: 500 });
  s.input.arms = { cannon: true };
  step(w, 1 / 60);
  assert.deepEqual(w.shots.map((sh) => sh.damage), [22]);
  assert.deepEqual(actionsFor(s).map((a) => a.key), ['use:laser', 'use:cannon']);
});

test('shields only work while raised, and run down', () => {
  const w = world();
  const s = makeShip(w, [coreCell(), { x: C, y: C - 1, id: 'shield', rot: 0 }], { x: 500, y: 500 });
  const gen = s.cells[1];
  step(w, 1 / 60);
  assert.equal(gen.up, false);
  s.input.shields = true;
  for (let i = 0; i < 60; i++) step(w, 1 / 60);
  assert.ok(gen.up && gen.shield < gen.bit.shield, 'it drains while up');
  s.input.shields = false;
  for (let i = 0; i < 120; i++) step(w, 1 / 60);
  assert.equal(gen.shield, gen.bit.shield);
});

test('boost pushes harder and uses fuel', () => {
  const speed = (boost) => {
    const w = world();
    const s = makeShip(w, [coreCell(), { x: C, y: C + 1, id: 'propeller', rot: 2 }], { x: 900, y: 900 });
    s.input = { mx: 0, my: -1, aim: null, fire: false, boost };
    for (let i = 0; i < 60; i++) step(w, 1 / 60);
    return [Math.hypot(s.vx, s.vy), s.fuel];
  };
  const [slow, full] = speed(false), [fast, used] = speed(true);
  assert.ok(fast > slow * 1.4, `${fast} vs ${slow}`);
  assert.equal(full, 1);
  assert.ok(used < 0.7);
});

const pair = (w, mine, theirs = [coreCell()]) => {
  const a = makeShip(w, [coreCell(), ...mine], { x: 500, y: 600, name: 'A' });
  const b = makeShip(w, theirs, { x: 500, y: 520, name: 'B' });
  a.invuln = b.invuln = 0;
  return [a, b];
};
const up = (id, x = 0, y = -1, rot = 0) => ({ x: C + x, y: C + y, id, rot });
const pixels = (s) => s.cells.reduce((n, c) => n + c.left, 0);

test('every weapon can hurt a ship', () => {
  for (const id of ['rocket', 'missile', 'scatter', 'gatling', 'railgun', 'flamer', 'tesla', 'turret']) {
    const w = world();
    const [a, b] = pair(w, [up(id)]);
    if (id === 'flamer') b.y = 565;
    const before = pixels(b);
    a.input.fire = true;
    runFor(w, 2.5);
    assert.ok(b.dead || pixels(b) < before, `${id} did nothing`);
  }
});

test('a rocket blast damages several bits and throws pixels outwards', () => {
  const w = world();
  const [a, b] = pair(w, [up('rocket')], [coreCell(), up('connector', -1, 0), up('connector', 1, 0)]);
  a.input.fire = true;
  const carved = [];
  for (let i = 0; i < 90; i++) {
    step(w, 1 / 60);
    for (const e of w.events) if (e.type === 'carve') carved.push(e);
    a.input.fire = false;
    w.events.length = 0;
  }
  assert.ok(new Set(carved.map((e) => `${e.x},${e.y}`)).size >= 2, 'more than one bit');
  assert.ok(carved.some((e) => Math.hypot(e.vx, e.vy) > 100), 'flung out');
  assert.ok(b.dead || pixels(b) < 192);
});

test('a mine waits behind the ship until someone comes', () => {
  const w = world();
  const [a, b] = pair(w, [up('minelayer', 0, 1, 2)]);
  b.y = 200;
  a.input.fire = true;
  step(w, 1 / 60);
  a.input.fire = false;
  runFor(w, 2);
  const [mine] = w.shots;
  assert.ok(mine.kind === 'mine' && mine.y > a.y);
  b.x = mine.x; b.y = mine.y;
  runFor(w, 0.2);
  assert.equal(w.shots.length, 0);
  assert.ok(pixels(b) < 64);
});

test('repulsor pushes, EMP silences, cloak hides, point defense shoots down', () => {
  let w = world();
  let [a, b] = pair(w, [up('repulsor')]);
  b.y = 540;
  a.input.arms = { repulsor: true };
  step(w, 1 / 60);
  assert.ok(b.vy < -100, 'pushed away');

  w = world();
  [a, b] = pair(w, [up('emp')], [coreCell(), up('laser')]);
  a.input.arms = { emp: true };
  step(w, 1 / 60);
  b.input.fire = true;
  runFor(w, 1);
  assert.equal(w.shots.length, 0, 'stunned ships cannot fire');

  w = world();
  [a] = pair(w, [up('cloak'), up('laser', 1, 0)]);
  a.input.arms = { cloak: true };
  step(w, 1 / 60);
  assert.ok(a.cloak > 3);
  a.input.fire = true;
  step(w, 1 / 60);
  assert.equal(a.cloak, 0, 'firing reveals');

  w = world();
  [a, b] = pair(w, [up('defense')], [coreCell(), up('laser', 0, 1, 2)]);
  const whole = pixels(a);
  b.input.fire = true;
  runFor(w, 0.4);
  assert.equal(pixels(a), whole, 'the bolt never arrived');
});

test('a repair bay grows pixels back', () => {
  const w = world();
  const [a] = pair(w, [up('repair', 1, 0), up('connector', 0, -1)]);
  const box = a.cells[2];
  damageCell(w, a, box, 10, null);
  const hurt = box.left;
  runFor(w, 3);
  assert.ok(box.left > hurt, `${hurt} -> ${box.left}`);
});

test('buttons never overlap, even with every gadget aboard', () => {
  for (const [width, height] of [[320, 568], [390, 664], [844, 390], [568, 320]]) {
    const cx = width - 62, cy = height - 110;
    const stick = { x: 86, y: height - 110, r: 70 };
    const { small, spots } = fitButtons(14, { cx, cy, main: 76, small: 62, width, height, top: 60, blocked: [stick, { x: width / 2, y: height / 2, r: 58, soft: true }] });
    assert.equal(spots.length, 14, `${width}x${height}: ${spots.length}`);
    assert.ok(small >= 46, `${width}x${height}: ${small}`);
    if (width !== 568) for (const p of spots) assert.ok(Math.hypot(p.x - width / 2, p.y - height / 2) >= 58 + small / 2, 'the ship stays visible');
    assert.equal(fitButtons(5, { cx, cy, main: 76, small: 62, width, height, top: 60, blocked: [stick] }).small, 62, 'full size whenever they fit');
    const all = [{ x: cx, y: cy, r: 38 }, stick, ...spots.map((p) => ({ ...p, r: small / 2 }))];
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) assert.ok(Math.hypot(all[i].x - all[j].x, all[i].y - all[j].y) >= all[i].r + all[j].r, `${i}/${j}`);
    }
  }
});

test('a newer thumb takes over a stick that was left stuck', () => {
  const listeners = {};
  const on = (type, fn) => { (listeners[type] ??= []).push(fn); };
  globalThis.matchMedia = () => ({ matches: true });
  globalThis.addEventListener = on;
  globalThis.document = { addEventListener: on };
  const knob = { style: {} };
  const node = () => ({ addEventListener: on, setPointerCapture() {}, children: [], clientWidth: 400, firstElementChild: knob, hidden: false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) });
  const surface = { ...node(), addEventListener: (t, fn) => on(`surface:${t}`, fn) };
  const pad = { ...node(), hidden: true, addEventListener: (t, fn) => on(`pad:${t}`, fn) };
  const input = createInput(surface, node(), pad);
  input.enable(true);
  const fire = (type, e) => { for (const fn of listeners[type] || []) fn({ preventDefault() {}, pointerType: 'touch', ...e }); };
  fire('surface:pointerdown', { pointerId: 1, clientX: 100, clientY: 50 });       // pushed right, never lifted
  assert.ok(input.read(null).mx > 0.9);
  fire('surface:pointerdown', { pointerId: 2, clientX: 0, clientY: 50 });
  assert.ok(input.read(null).mx < -0.9, 'the new thumb steers');
  fire('touchend', { touches: [] });                                             // lost pointerup
  assert.equal(input.read(null).mx, 0);
});

const whole = (c) => c.left === c.art.total && c.hp === c.maxHp && !c.off;

test('after ten calm seconds working bits heal one by one, connectors first', () => {
  const w = world();
  const ship = makeShip(w, [coreCell(), up('connector', 0, -1), up('connector', 0, -2), up('laser', 1, 0)], { x: 500, y: 500 });
  ship.invuln = 0;
  const [core, near, far, side] = ship.cells;
  for (const c of [side, far, near]) damageCell(w, ship, c, c.bit.hp * 0.35, null);
  assert.ok([near, far, side].every((c) => c.hp > 0 && !whole(c)));
  runFor(w, 9.5);
  assert.ok([near, far, side].every((c) => !whole(c)), 'nothing before ten seconds');
  const order = [];
  let partial = false;
  const before = near.left;
  for (let i = 0; i < 60 * 5; i++) {
    step(w, 1 / 60);
    for (const [name, c] of [['near', near], ['far', far], ['side', side]]) if (whole(c) && !order.includes(name)) order.push(name);
    if (near.left > before && near.left < near.art.total) partial = true;
  }
  assert.deepEqual(order, ['near', 'far', 'side']);
  assert.ok(partial, 'pixels appear little by little');
  assert.ok(whole(core));
});

test('a destroyed bit never grows back, whether it stayed or fell off', () => {
  const w = world();
  const foe = makeShip(w, [coreCell()], { x: 900, y: 900 });
  const ship = makeShip(w, [coreCell(), up('connector', 0, -1), up('laser', 0, -2), up('laser', 1, 0)], { x: 500, y: 500 });
  ship.invuln = 0;
  const [, box, , side] = ship.cells;
  damageCell(w, ship, box, 500, foe);
  damageCell(w, ship, side, side.bit.hp * 1.25, foe);
  runFor(w, 0.1);
  assert.equal(ship.cells.includes(box), false);
  assert.equal(foe.xp, 3, 'the connector, what hung from it and the side laser');
  const left = side.left;
  assert.ok(side.hp === 0 && left > 0);
  runFor(w, 20);
  assert.deepEqual([ship.cells.length, side.left, side.hp], [2, left, 0]);
});

test('one bit takes a second, and damage starts the wait again', () => {
  const w = world();
  const ship = makeShip(w, [coreCell(), up('connector', 0, -1)], { x: 500, y: 500 });
  ship.invuln = 0;
  const box = ship.cells[1];
  damageCell(w, ship, box, 20, null);
  const hurt = box.left;
  runFor(w, 10.5);
  assert.ok(box.left > hurt && box.left < box.art.total, `half way: ${box.left}`);
  damageCell(w, ship, box, 3, null);
  const again = box.left;
  runFor(w, 5);
  assert.equal(box.left, again);
  runFor(w, 6.1);
  assert.equal(box.left, box.art.total);
});

test('in the garage: repair, turn 45 degrees, add and delete', () => {
  const w = world();
  const ship = makeShip(w, [coreCell(), up('connector', 0, -1), up('laser', 0, -2)], { x: 500, y: 500 });
  ship.invuln = 0;
  const [core, box, gun] = ship.cells;
  damageCell(w, ship, gun, gun.bit.hp * 1.25, null);
  assert.equal(gun.hp, 0);

  const holes = [...gun.px];
  for (let i = 0; i < 8; i++) {
    turnBit(ship, gun);
    assert.equal(gun.rot, ((i + 1) % 8) / 2);
    assert.equal(gun.hp, 0, 'turning never heals');
  }
  assert.deepEqual([...gun.px], holes, 'a full circle changes nothing');

  mend(ship, gun);
  assert.ok(whole(gun));
  turnBit(ship, gun);
  assert.ok(whole(gun), 'a turned bit is still whole');
  assert.equal(gun.rot, 0.5);

  assert.equal(canAttach(bits, ship, C, C - 3, 'laser'), false, 'guns hold nothing');
  assert.ok(addBit(w, ship, C + 1, C, 'propeller'));
  assert.equal(addBit(w, ship, C + 1, C, 'propeller'), null);
  assert.equal(removeBit(ship, core), false);
  removeBit(ship, box);
  assert.deepEqual(looseBits(w, ship), [gun]);
  settle(w, ship);
  assert.equal(ship.cells.includes(gun), false);
  assert.equal(ship.cells.length, 2);
});

test('a shot fired after turning 45 degrees flies diagonally', () => {
  const w = world();
  const ship = makeShip(w, [coreCell(), up('laser', 0, -1)], { x: 500, y: 500 });
  turnBit(ship, ship.cells[1]);
  ship.input.fire = true;
  step(w, 1 / 60);
  const [shot] = w.shots;
  assert.ok(shot.vx > 100 && shot.vy < -100, `${shot.vx} ${shot.vy}`);
});

test('bots spend their coins: repairs first, then something new', () => {
  const w = world();
  const bot = spawnBot(w, 8);
  const gun = bot.cells.find((c) => c.bit.kind === 'laser' || c.bit.kind === 'spike');
  bot.invuln = 0;
  damageCell(w, bot, gun, gun.bit.hp * 1.25, null);
  assert.equal(gun.hp, 0);
  bot.coins = 1;
  assert.ok(shopBot(w, bot));
  assert.ok(whole(gun) && bot.coins === 0);
  const count = bot.cells.length;
  for (let i = 0; i < 200 && bot.cells.length === count; i++) { bot.coins = 30; shopBot(w, bot); }
  assert.equal(bot.cells.length, count + 1);
  assert.ok(bot.coins < 30);
});
