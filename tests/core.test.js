import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bitMap, mergeData } from '../js/data.js';
import { coinReward, canPlace, sanitizeCells, splitConnected, autoRot, coreCell, CENTER } from '../js/ship.js';
import { actionsFor } from '../js/input.js';
import { starterCells, fitToInventory, loadSave, rookieCells } from '../js/save.js';
import { createWorld, makeShip, step, damageCell, pixelAt, cellWorld, finalDamage } from '../js/world.js';
import { generateShip, spawnBot, thinkBot } from '../js/bots.js';

const data = JSON.parse(fs.readFileSync(new URL('../data/gamedata.json', import.meta.url)));
const bits = bitMap(data);
const C = CENTER;
const seeded = (s = 1) => () => ((s = (s * 16807) % 2147483647) / 2147483647);
const world = () => createWorld({ bits, settings: data.settings, rng: seeded(7) });
const run = (w, seconds) => { for (let t = 0; t < seconds; t += 1 / 60) step(w, 1 / 60); };

test('every bit has 64 pixels', () => {
  for (const b of Object.values(bits)) assert.equal(b.sprite.length, 64, b.id);
});

test('coin reward: 1 per core, +1 for every 5 extra bits', () => {
  const s = data.settings;
  assert.deepEqual([1, 5, 6, 10, 11, 21].map((n) => coinReward(n, s)), [1, 1, 2, 2, 3, 5]);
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

test('a preset cannot use more bits than owned', () => {
  const cells = fitToInventory(starterCells(), { connector: 1, propeller: 2, laser: 3 }, bits);
  assert.equal(cells.filter((c) => c.id === 'connector').length, 1);
  // The parts left hanging stay on the preset, but they would not fly.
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
  run(w, 2);
  assert.ok(s.y < 820, `moved up to ${s.y}`);
  assert.ok(Math.abs(s.angle) < 0.1);
  s.input = { mx: 0, my: 0, aim: Math.PI / 2, fire: false };
  run(w, 2);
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
  assert.equal(deaths[0].reward, 1);
  assert.equal(coinReward(a.startCount, data.settings), 2);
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

test('the starter bits can never run out, and they make an armed ship', () => {
  globalThis.localStorage = {
    getItem: () => JSON.stringify({ coins: 0, inventory: { connector: 0 }, presets: [{ name: 'Empty', cells: [coreCell()] }], active: 0 }),
    setItem() {},
  };
  const save = loadSave(data, bits);
  delete globalThis.localStorage;
  assert.deepEqual(save.inventory, data.settings.starter);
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
  assert.deepEqual(actionsFor(s).map((a) => a.key), ['fire:laser', 'fire:cannon']);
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
