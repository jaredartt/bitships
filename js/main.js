// Screens and the game loop.
import { loadData, bitMap } from './data.js';
import { loadSave, persist, fitToInventory, rookieCells } from './save.js';
import { buildSprites, drawRotated, makeCanvas, outlined } from './sprites.js';
import { createWorld, makeShip, step, findSpawn } from './world.js';
import { spawnBot, thinkBot, retireBots, isArmed, WEAPONS } from './bots.js';
import { createRenderer } from './render.js';
import { createInput } from './input.js';
import { createGarage } from './garage.js';
import { GRID, TILE, splitConnected } from './ship.js';
import * as audio from './audio.js';
import { el, toast } from './ui.js';

const $ = (id) => document.getElementById(id);
const SCREENS = ['menu', 'lobby', 'garage', 'death'];
const STEP = 1 / 60;
const SHOT_SOUNDS = { rocket: 'rocket', flame: 'flame', mine: 'click', tesla: 'zap' };

let data, bits, sprites, save, renderer, input, garage;
let world = null;
let player = null;
let screen = 'menu';
let paused = false;
let run = null;           // stats of the current life
let respawns = [];
let shipScreen = null;

function updateCoins() {
  for (const node of document.querySelectorAll('[data-coins]')) node.textContent = save.coins;
}

const playerSize = () => save.presets[save.active].cells.length;

function newArena() {
  world = createWorld({ bits, settings: data.settings });
  player = null;
  respawns = [];
  for (let i = 0; i < data.settings.botCount; i++) spawnBot(world, playerSize());
  renderer.reset(world.ships[0]?.x ?? world.size / 2, world.ships[0]?.y ?? world.size / 2);
}

function setPaused(on) {
  paused = on && screen === 'game';
  $('pause-menu').hidden = !paused;
  input.enable(screen === 'game' && !paused);
  if (paused) input.read(null);
}

function show(name) {
  screen = name;
  paused = false;
  $('pause-menu').hidden = true;
  for (const s of SCREENS) $(s).hidden = s !== name;
  $('hud').hidden = name !== 'game';
  input.enable(name === 'game');
  updateCoins();
}

function go(name) {
  audio.unlock();
  audio.play('click');
  if (name === 'garage' || name === 'menu') {
    // Leaving the match: the arena keeps running behind the menu without you.
    if (player && !player.dead) world.ships = world.ships.filter((s) => s !== player);
    player = null;
  }
  show(name);
  if (name === 'menu') drawMenuShip();
  if (name === 'garage') garage.show();
  if (name === 'lobby') openLobby();
}

function drawMenuShip() {
  const canvas = $('menu-ship');
  const g = canvas.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.clearRect(0, 0, canvas.width, canvas.height);
  const cells = save.presets[save.active].cells;
  const xs = cells.map((c) => c.x), ys = cells.map((c) => c.y);
  const art = makeCanvas((Math.max(...xs) - Math.min(...xs) + 1) * TILE, (Math.max(...ys) - Math.min(...ys) + 1) * TILE);
  const ag = art.getContext('2d');
  for (const c of cells) drawRotated(ag, sprites[c.id], (c.x - Math.min(...xs)) * TILE, (c.y - Math.min(...ys)) * TILE, TILE, c.rot);
  const img = outlined(art);
  g.drawImage(img, Math.round((canvas.width - img.width) / 2), Math.round((canvas.height - img.height) / 2));
}

function openLobby() {
  newArena();
  $('lobby-count').textContent = world.ships.length;
  $('lobby-list').replaceChildren(...world.ships.slice().sort((a, b) => b.cells.length - a.cells.length)
    .map((s) => el('li', {}, el('span', {}, s.name), el('b', {}, `${s.cells.length} bits`))));
  renderPresetChips();
}

function renderPresetChips() {
  $('lobby-presets').replaceChildren(...save.presets.map((p, i) => el('button', {
    class: `chip${i === save.active ? ' on' : ''}`,
    onclick: () => { save.active = i; persist(save); audio.play('click'); renderPresetChips(); },
  }, `${p.name} · ${p.cells.length}`)));
}

function launch() {
  audio.unlock();
  if (!world) newArena();
  let { kept: cells, removed: loose } = splitConnected(fitToInventory(save.presets[save.active].cells, save.inventory, bits), bits);
  // A ship that cannot fight cannot earn coins: lend the free one instead.
  const unarmed = !cells.some((c) => WEAPONS.includes(bits[c.id].kind));
  if (unarmed) cells = rookieCells(data, bits);
  const pos = findSpawn(world);
  player = makeShip(world, cells, { ...pos, name: 'YOU', isPlayer: true });
  renderer.reset(player.x, player.y);
  run = { coins: 0, start: world.time, deadAt: 0, killer: '', armed: isArmed(player) };
  $('kills').textContent = '0';
  input.setShip(player);
  show('game');
  hudTimer = 0;
  updateHud(0);
  if (unarmed) toast('Your ship has no weapons: flying the free Rookie.');
  else if (loose.length) toast(`Not all parts are connected: ${loose.length} stayed behind.`);
  audio.play('coin');
}

function onEvent(e) {
  renderer.handle(e, player);
  if (screen !== 'game' && screen !== 'death') return;
  const dist = Math.hypot(e.x - renderer.cam.x, e.y - renderer.cam.y);
  const volume = e.ship === player ? 1 : Math.max(0, 1 - dist / 260) * 0.6;
  if (e.type === 'shot') audio.play(SHOT_SOUNDS[e.sound] || (e.big ? 'bigShot' : 'shot'), volume);
  else if (e.type === 'boom') audio.play('boom', volume * 0.7);
  else if (e.type === 'zap') audio.play('zap', volume * 0.7);
  else if (e.type === 'pulse') audio.play('pulse', volume);
  else if (e.type === 'hit') audio.play('hit', volume);
  else if (e.type === 'shield') audio.play('shield', volume);
  else if (e.type === 'break') audio.play('break', volume);
  else if (e.type === 'death') {
    audio.play('boom', volume);
    const mine = e.killer === player && e.ship !== player;
    if (mine) {
      save.coins += e.reward;
      save.kills++;
      run.coins += e.reward;
      persist(save);
      updateCoins();
      $('kills').textContent = player.kills;
      audio.play('coin');
    }
    if (e.ship === player) {
      save.deaths++;
      persist(save);
      run.killer = e.killer?.name || '';
      run.deadAt = world.time;
    }
  }
}

function tick() {
  if (player && !player.dead) {
    const i = input.read(shipScreen);
    player.input = i;
  }
  for (const ship of world.ships) if (ship.brain) thinkBot(world, ship, STEP);
  step(world, STEP);
  for (const e of world.events) onEvent(e);
  world.events.length = 0;

  retireBots(world, player && !player.dead ? player : renderer.cam);
  if (player && !player.dead && run.armed && !isArmed(player)) {
    run.armed = false;
    toast('No weapons! Stay out of fire to grow them back.');
  }
  const bots = world.ships.filter((s) => s.brain).length;
  while (bots + respawns.length < data.settings.botCount) respawns.push(world.time + 2 + Math.random() * 3);
  while (respawns.length && respawns[0] <= world.time) { respawns.shift(); spawnBot(world, playerSize()); }
}

let hudTimer = 0;
function updateHud(dt) {
  hudTimer -= dt;
  if (hudTimer > 0) return;
  hudTimer = 0.25;
  const ranking = world.ships.slice().sort((a, b) => b.kills - a.kills || b.cells.length - a.cells.length);
  $('leaders').replaceChildren(...ranking.slice(0, 3).map((s, i) => el('li', { class: s === player ? 'me' : '' },
    `${i + 1}`, el('span', {}, s.name), el('b', {}, String(s.kills)))));
}

function showDeath() {
  const t = Math.max(0, Math.round(run.deadAt - run.start));
  $('death-by').textContent = run.killer ? `by ${run.killer}` : '';
  $('death-kills').textContent = player.kills;
  $('death-coins').textContent = run.coins;
  $('death-time').textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  player = null;
  show('death');
}

let previous = 0;
let pending = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - previous) / 1000 || 0);
  previous = now;
  if (screen === 'garage' || !world) return;
  if (!paused) {
    pending += dt;
    while (pending >= STEP) { tick(); pending -= STEP; }
  }
  const focus = player && !player.dead ? player : null;
  // Without a player the camera drifts after a bot (or stays on the wreck).
  const view = renderer.draw(world, focus || (screen === 'menu' || screen === 'lobby' ? world.ships[0] : { x: renderer.cam.x, y: renderer.cam.y, radius: 20 }), paused ? 0 : dt);
  shipScreen = focus ? view.toScreen(focus.x, focus.y) : null;
  if (screen === 'game') {
    updateHud(dt);
    if (player && !player.dead) input.refresh(player);
    if (player?.dead && world.time - run.deadAt > 1.4) showDeath();
  }
}

addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });

async function boot() {
  data = await loadData();
  bits = bitMap(data);
  sprites = buildSprites(bits);
  save = loadSave(data, bits);
  persist(save);
  audio.setMuted(save.muted);
  document.documentElement.style.setProperty('--space', data.settings.background);
  renderer = createRenderer($('arena'), sprites, data.settings);
  input = createInput($('arena'), $('stick'), $('pad'));
  garage = createGarage($('garage'), {
    data, bits, sprites, save,
    onBack: () => go('menu'),
    onChange: updateCoins,
  });
  addEventListener('resize', () => renderer.resize());
  // iOS settles the new size a moment after the phone is turned.
  addEventListener('orientationchange', () => setTimeout(() => renderer.resize(), 300));
  $('pause').addEventListener('click', () => setPaused(true));
  $('resume').addEventListener('click', () => setPaused(false));
  addEventListener('keydown', (e) => { if (e.code === 'Escape' || e.code === 'KeyP') setPaused(!paused); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) setPaused(true); });
  for (const b of document.querySelectorAll('[data-go]')) b.addEventListener('click', () => go(b.dataset.go));
  $('launch').addEventListener('click', launch);
  $('respawn').addEventListener('click', launch);
  $('leave').addEventListener('click', () => go('menu'));
  const mutes = [$('mute'), $('mute-game')];
  const label = () => { for (const m of mutes) m.textContent = `SOUND: ${save.muted ? 'OFF' : 'ON'}`; };
  for (const mute of mutes) mute.addEventListener('click', () => { save.muted = !save.muted; audio.setMuted(save.muted); persist(save); audio.unlock(); label(); });
  label();
  addEventListener('pointerdown', audio.unlock, { once: true });

  newArena();
  show('menu');
  drawMenuShip();
  requestAnimationFrame(frame);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.storage?.persist?.().catch(() => {});
}

boot().catch((error) => {
  console.error(error);
  toast(`Could not start: ${error.message}`);
});
