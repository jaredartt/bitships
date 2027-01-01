// Screens and the game loop.
import { loadData, bitMap } from './data.js';
import { loadSave, persist, rookieCells } from './save.js';
import { buildSprites, drawRotated, makeCanvas } from './sprites.js';
import { createWorld, makeShip, step, findSpawn, SPAWN_SHIELD } from './world.js';
import { spawnBot, thinkBot, retireBots, isArmed, WEAPONS } from './bots.js';
import { createRenderer } from './render.js';
import { createInput } from './input.js';
import { createGarage } from './garage.js';
import { levelOf, GARAGE_SECONDS, LEVEL_XP } from './levels.js';
import { TILE } from './ship.js';
import * as audio from './audio.js';
import { el, toast } from './ui.js';

const $ = (id) => document.getElementById(id);
const SCREENS = ['menu', 'garage', 'death'];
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

const playerSize = () => (player ? player.cells.length : rookieCells(data, bits).length);

function newArena() {
  world = createWorld({ bits, settings: data.settings });
  player = null;
  respawns = [];
  for (let i = 0; i < data.settings.botCount; i++) spawnBot(world, playerSize());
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
}

/** Back to the menu: the match, and everything won in it, is over. */
function toMenu() {
  audio.unlock();
  audio.play('click');
  world = null;
  player = null;
  show('menu');
  drawMenuShip();
}

function drawMenuShip() {
  const canvas = $('menu-ship');
  const g = canvas.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.clearRect(0, 0, canvas.width, canvas.height);
  const cells = rookieCells(data, bits);
  const xs = cells.map((c) => c.x), ys = cells.map((c) => c.y);
  const art = makeCanvas((Math.max(...xs) - Math.min(...xs) + 1) * TILE, (Math.max(...ys) - Math.min(...ys) + 1) * TILE);
  const ag = art.getContext('2d');
  for (const c of cells) drawRotated(ag, sprites[c.id], (c.x - Math.min(...xs)) * TILE, (c.y - Math.min(...ys)) * TILE, TILE, c.rot);
  g.drawImage(art, Math.round((canvas.width - art.width) / 2), Math.round((canvas.height - art.height) / 2));
}

/** A new match: the same small ship, level 1. */
function launch() {
  audio.unlock();
  newArena();
  const pos = findSpawn(world);
  player = makeShip(world, rookieCells(data, bits), { ...pos, name: 'YOU', isPlayer: true });
  player.coins = data.settings.startCoins | 0;
  player.shop = player.coins > 0;
  renderer.reset(player.x, player.y);
  run = { start: world.time, deadAt: 0, killer: '', armed: isArmed(player) };
  input.setShip(player);
  show('game');
  hudTimer = 0;
  updateHud(0);
  audio.play('coin');
}

/** Off the map while you work on the ship; the match goes on without you. */
function openGarage() {
  if (screen !== 'game' || paused || !player || player.dead || !player.shop) return;
  player.shop = false;
  player.away = true;
  player.input = { mx: 0, my: 0, aim: null, fire: false, arms: null, shields: false, boost: false };
  world.ships = world.ships.filter((s) => s !== player);
  audio.play('click');
  show('garage');
  garage.open(world, player, data.settings.garageSeconds ?? GARAGE_SECONDS);
}

function closeGarage() {
  const pos = findSpawn(world);
  Object.assign(player, { x: pos.x, y: pos.y, vx: 0, vy: 0, w: 0, invuln: SPAWN_SHIELD, away: false, boosting: false });
  player.spikeTimers.clear();
  world.ships.push(player);
  renderer.reset(player.x, player.y);
  run.armed = isArmed(player);
  input.setShip(player);
  show('game');
  hudTimer = 0;
  updateHud(0);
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
  else if (e.type === 'level' && e.ship === player) {
    audio.play('coin', 1);
    toast(`Level ${e.level}! Your garage is ready.`);
  } else if (e.type === 'death') {
    audio.play('boom', volume);
    if (e.killer === player && e.ship !== player) audio.play('coin');
    if (e.ship === player) {
      run.killer = e.killer?.name || '';
      run.deadAt = world.time;
    }
  }
}

function tick() {
  const flying = player && !player.dead && !player.away;
  if (flying) player.input = input.read(shipScreen);
  for (const ship of world.ships) if (ship.brain) thinkBot(world, ship, STEP);
  step(world, STEP);
  for (const e of world.events) onEvent(e);
  world.events.length = 0;

  retireBots(world, flying ? player : renderer.cam);
  if (flying && !player.dead && run.armed && !isArmed(player)) {
    run.armed = false;
    toast('No weapons left! Repair one in the garage, or ram them.');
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
  const ranking = world.ships.slice().sort((a, b) => b.xp - a.xp || b.cells.length - a.cells.length);
  $('leaders').replaceChildren(...ranking.slice(0, 3).map((s, i) => el('li', { class: s === player ? 'me' : '' },
    `${i + 1}`, el('span', {}, s.name), el('b', {}, `Lv ${levelOf(s.xp, data.settings)}`))));
  if (!player) return;
  const per = Math.max(1, data.settings.levelXp ?? LEVEL_XP);
  const level = levelOf(player.xp, data.settings);
  $('level').textContent = `Lv ${level}`;
  $('xp-bar').style.width = `${((player.xp % per) / per) * 100}%`;
  $('xp').textContent = `${player.xp % per}/${per} XP`;
  $('shop').hidden = !player.shop || player.dead;
  $('shop-coins').textContent = player.coins;
  $('pause-level').textContent = `Lv ${level}`;
  $('pause-coins').textContent = player.coins;
  $('pause-cores').textContent = player.kills;
}

function showDeath() {
  const t = Math.max(0, Math.round(run.deadAt - run.start));
  $('death-by').textContent = run.killer ? `by ${run.killer}` : '';
  $('death-level').textContent = levelOf(player.xp, data.settings);
  $('death-xp').textContent = player.xp;
  $('death-kills').textContent = player.kills;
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
  if (!world) return;
  if (!paused) {
    pending += dt;
    while (pending >= STEP) { tick(); pending -= STEP; }
  }
  if (screen === 'garage') { garage.tick(dt); return; }
  const focus = player && !player.dead ? player : null;
  // Without a player the camera stays on the wreck.
  const view = renderer.draw(world, focus || { x: renderer.cam.x, y: renderer.cam.y, radius: 20 }, paused ? 0 : dt);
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
  document.documentElement.style.setProperty('--arena', data.settings.background);
  save = loadSave();
  audio.setMuted(save.muted);
  document.documentElement.style.setProperty('--space', data.settings.background);
  renderer = createRenderer($('arena'), sprites, data.settings);
  input = createInput($('arena'), $('stick'), $('pad'));
  garage = createGarage($('garage'), { data, bits, onDone: closeGarage });
  addEventListener('resize', () => renderer.resize());
  // iOS settles the new size a moment after the phone is turned.
  addEventListener('orientationchange', () => setTimeout(() => renderer.resize(), 300));
  $('pause').addEventListener('click', () => setPaused(true));
  $('resume').addEventListener('click', () => setPaused(false));
  $('shop').addEventListener('click', openGarage);
  addEventListener('keydown', (e) => {
    if (e.code === 'Escape' || e.code === 'KeyP') setPaused(!paused);
    else if (e.code === 'KeyG') openGarage();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) setPaused(true); });
  $('play').addEventListener('click', () => { audio.play('click'); launch(); });
  $('respawn').addEventListener('click', launch);
  $('leave').addEventListener('click', toMenu);
  $('death-menu').addEventListener('click', toMenu);
  const mutes = [$('mute'), $('mute-game')];
  const label = () => { for (const m of mutes) m.textContent = `SOUND: ${save.muted ? 'OFF' : 'ON'}`; };
  for (const mute of mutes) mute.addEventListener('click', () => { save.muted = !save.muted; audio.setMuted(save.muted); persist(save); audio.unlock(); label(); });
  label();
  addEventListener('pointerdown', audio.unlock, { once: true });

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
