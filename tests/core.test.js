import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bitMap, mergeData } from '../js/data.js';
import { coinReward, canPlace, sanitizeCells, splitConnected, autoRot, coreCell, CENTER } from '../js/ship.js';
import { starterCells, fitToInventory } from '../js/save.js';
import { createWorld, makeShip, step, damageCell } from '../js/world.js';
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
  assert.equal(cells.filter((c) => c.id === 'propeller').length, 1);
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
  assert.equal(w.debris.length, 2);   // its laser and propeller (the broken box just vanishes)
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
