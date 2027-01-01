// Admin tools: paint bits, tune numbers, set the world, publish. Not part of the game.
import { loadData, fetchPublished, liveBits, bitMap, clone, writeJSON, readJSON, DRAFT_KEY, SAVE_KEY } from './data.js';
import { loadSave, persist, newSave } from './save.js';
import { spriteCanvas, drawRotated, spriteURL } from './sprites.js';
import { openColorPicker, colorField } from './colorpicker.js';
import { loadTarget, saveTarget, publish, serialize } from './publish.js';
import { el, toast, dialog } from './ui.js';
import { bitArt, pixelsToDisable } from './pixels.js';
import { TILE } from './ship.js';

const N = TILE;
const KINDS = ['connector', 'laser', 'spike', 'turret', 'shield', 'defense', 'pulse', 'cloak', 'repair', 'gyro', 'propeller'];
const FIELDS = {
  common: [['cost', 'Cost (coins)', 1], ['hp', 'Resistance (HP)', 1], ['mass', 'Mass (weight)', 0.1]],
  core: [['thrust', 'Thrust', 10]],
  connector: [],
  laser: [['damage', 'Damage per shot', 1], ['cooldown', 'Reload (seconds)', 0.05], ['range', 'Range', 10], ['speed', 'Bolt speed', 10],
    ['pellets', 'Bolts per shot', 1], ['spread', 'Spread', 0.05], ['blast', 'Blast radius', 1], ['homing', 'Homing (turn speed)', 0.5], ['accel', 'Acceleration', 10]],
  turret: [['damage', 'Damage per shot', 1], ['cooldown', 'Reload (seconds)', 0.05], ['range', 'Range', 10], ['speed', 'Bolt speed', 10]],
  defense: [['range', 'Range', 5], ['cooldown', 'Reload (seconds)', 0.05]],
  pulse: [['radius', 'Ring radius', 5], ['cooldown', 'Reload (seconds)', 0.5], ['push', 'Push force (repulsor)', 10], ['stun', 'Stun seconds (EMP)', 0.5]],
  cloak: [['duration', 'Lasts (seconds)', 0.5], ['cooldown', 'Reload (seconds)', 0.5]],
  repair: [['rate', 'Pixels per second', 0.5]],
  gyro: [],
  spike: [['damage', 'Damage per hit', 1], ['hitEvery', 'Seconds between hits (0 = normal)', 0.05]],
  shield: [['shield', 'Shield strength', 5], ['regen', 'Regen per second', 1], ['radius', 'Bubble radius', 1]],
  propeller: [['thrust', 'Thrust', 10]],
};
const DEFAULTS = { damage: 5, cooldown: 0.5, range: 160, speed: 240, pellets: 1, spread: 0, blast: 0, homing: 0, accel: 0, hitEvery: 0,
  shield: 30, regen: 5, radius: 16, thrust: 300, push: 200, stun: 2, duration: 4, rate: 3 };

let data;
let selected = 'core';
let tab = 'Bits';
let color = '#3ce0ff';
let tool = 'pencil';
let symmetry = false;
const undo = new Map();   // bit id -> {past: [], future: []}

const main = document.getElementById('admin');

function save() {
  if (!writeJSON(DRAFT_KEY, data)) toast('Could not save on this device');
}
function touch(bit) { bit.updatedAt = Date.now(); save(); }
function touchSettings() { data.settings.updatedAt = Date.now(); save(); }

const hist = (id) => { if (!undo.has(id)) undo.set(id, { past: [], future: [] }); return undo.get(id); };
function snapshot(bit) {
  const h = hist(bit.id);
  h.past.push([...bit.sprite]);
  if (h.past.length > 60) h.past.shift();
  h.future.length = 0;
}

function numberRow(label, value, step, onChange) {
  const input = el('input', { type: 'number', inputmode: 'decimal', step: 'any', min: '0' });
  input.value = value;
  const set = (n) => {
    const clean = Math.max(0, Math.round(n * 100) / 100);
    input.value = clean;
    onChange(clean);
  };
  input.addEventListener('change', () => set(Number(input.value) || 0));
  return el('div', { class: 'field' }, el('label', {}, label),
    el('div', { class: 'stepper' },
      el('button', { type: 'button', class: 'btn tiny', onclick: () => set(Number(input.value) - step) }, '−'),
      input,
      el('button', { type: 'button', class: 'btn tiny', onclick: () => set(Number(input.value) + step) }, '+')));
}

function textRow(label, value, onChange) {
  const input = el('input', { type: 'text' });
  input.value = value ?? '';
  input.addEventListener('change', () => onChange(input.value));
  return el('div', { class: 'field wide' }, el('label', {}, label), input);
}

/* ---------- Bits ---------- */

function pixelEditor(bit) {
  const board = el('canvas', { class: 'board' });
  board.width = board.height = 320;
  const g = board.getContext('2d');
  const previews = el('div', { class: 'previews' });
  const CELL = board.width / N;

  function redraw() {
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const c = bit.sprite[y * N + x];
        g.fillStyle = c || ((x + y) % 2 ? '#ffffff' : '#eceef2');
        g.fillRect(x * CELL, y * CELL, CELL, CELL);
      }
    }
    g.fillStyle = '#00000018';
    for (let i = 1; i < N; i++) { g.fillRect(i * CELL, 0, 1, board.height); g.fillRect(0, i * CELL, board.width, 1); }
    if (symmetry) { g.fillStyle = '#6a3fc0'; g.fillRect(board.width / 2 - 1, 0, 2, board.height); }

    const img = spriteCanvas(bit.sprite);
    const shot = (size, rot) => {
      const c = el('canvas');
      c.width = c.height = size;
      const cg = c.getContext('2d');
      cg.imageSmoothingEnabled = false;
      drawRotated(cg, img, 0, 0, size, rot);
      return c;
    };
    // Previews sit on the arena colour, as the bit will look in game.
    previews.style.background = data.settings.background;
    previews.replaceChildren(shot(16, 0), ...[0, 1, 2, 3].map((r) => shot(40, r)));
    const chip = document.querySelector(`[data-bit="${bit.id}"] img`);
    if (chip) chip.src = spriteURL(bit.sprite);
  }

  function set(x, y, value) {
    bit.sprite[y * N + x] = value;
    if (symmetry) bit.sprite[y * N + (N - 1 - x)] = value;
  }
  function fill(x, y, value) {
    const from = bit.sprite[y * N + x];
    if (from === value) return;
    const stack = [[x, y]];
    while (stack.length) {
      const [cx, cy] = stack.pop();
      if (cx < 0 || cy < 0 || cx >= N || cy >= N || bit.sprite[cy * N + cx] !== from) continue;
      bit.sprite[cy * N + cx] = value;
      stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
    }
    if (symmetry) for (let i = 0; i < N * N; i++) if (bit.sprite[i] === value) set(i % N, Math.floor(i / N), value);
  }

  let last = null;
  const at = (e) => {
    const r = board.getBoundingClientRect();
    return [Math.floor(((e.clientX - r.left) / r.width) * N), Math.floor(((e.clientY - r.top) / r.height) * N)];
  };
  const inside = ([x, y]) => x >= 0 && y >= 0 && x < N && y < N;
  board.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const p = at(e);
    if (!inside(p)) return;
    const [x, y] = p;
    if (tool === 'pick') {
      if (bit.sprite[y * N + x]) color = bit.sprite[y * N + x];
      tool = 'pencil';
      return render();
    }
    board.setPointerCapture(e.pointerId);
    snapshot(bit);
    if (tool === 'fill') fill(x, y, color);
    else set(x, y, tool === 'eraser' ? '' : color);
    last = tool === 'fill' ? null : p;
    redraw();
  });
  board.addEventListener('pointermove', (e) => {
    if (!last || !board.hasPointerCapture(e.pointerId)) return;
    const p = at(e);
    if (!inside(p)) return;
    // Join the dots so fast strokes have no gaps.
    const steps = Math.max(Math.abs(p[0] - last[0]), Math.abs(p[1] - last[1]), 1);
    for (let i = 1; i <= steps; i++) {
      set(Math.round(last[0] + ((p[0] - last[0]) * i) / steps), Math.round(last[1] + ((p[1] - last[1]) * i) / steps), tool === 'eraser' ? '' : color);
    }
    last = p;
    redraw();
  });
  const end = () => { last = null; touch(bit); };
  board.addEventListener('pointerup', end);
  board.addEventListener('pointercancel', end);

  function transform(map) {
    snapshot(bit);
    const src = [...bit.sprite];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const [sx, sy] = map(x, y);
      bit.sprite[y * N + x] = src[sy * N + sx];
    }
    touch(bit);
    redraw();
  }
  function travel(from, to) {
    const h = hist(bit.id);
    if (!h[from].length) return;
    h[to].push([...bit.sprite]);
    bit.sprite = h[from].pop();
    touch(bit);
    redraw();
  }

  const btn = (label, onclick, on = false) => el('button', { type: 'button', class: `btn tiny${on ? ' on' : ''}`, onclick }, label);
  const choose = (name, label) => btn(label, () => { tool = name; render(); }, tool === name);
  const used = [...new Set(bit.sprite.filter(Boolean))].slice(0, 16);

  redraw();
  return el('div', { class: 'editor' },
    board,
    el('div', { class: 'row tight' },
      colorField(color, (c) => { color = c; tool = 'pencil'; }, 'Pixel colour'),
      ...used.map((c) => el('button', {
        type: 'button', class: `swatch${c === color ? ' on' : ''}`, style: `background:${c}`, 'aria-label': c,
        onclick: () => { color = c; tool = 'pencil'; render(); },
      }))),
    el('div', { class: 'row tight' }, choose('pencil', 'PENCIL'), choose('eraser', 'ERASER'), choose('fill', 'FILL'), choose('pick', 'PICK'),
      btn('MIRROR', () => { symmetry = !symmetry; render(); }, symmetry)),
    el('div', { class: 'row tight' },
      btn('UNDO', () => travel('past', 'future')),
      btn('REDO', () => travel('future', 'past')),
      btn('←', () => transform((x, y) => [(x + 1) % N, y])),
      btn('→', () => transform((x, y) => [(x + N - 1) % N, y])),
      btn('↑', () => transform((x, y) => [x, (y + 1) % N])),
      btn('↓', () => transform((x, y) => [x, (y + N - 1) % N])),
      btn('FLIP ↔', () => transform((x, y) => [N - 1 - x, y])),
      btn('FLIP ↕', () => transform((x, y) => [x, N - 1 - y])),
      btn('ROTATE', () => transform((x, y) => [y, N - 1 - x])),
      btn('CLEAR', () => { snapshot(bit); bit.sprite.fill(''); touch(bit); redraw(); })),
    previews,
    el('p', { class: 'dim' }, 'Paint it facing UP: lasers shoot up, spikes point up, propeller flames come out the top.'));
}

function newBit(kind) {
  const source = liveBits(data).find((b) => b.id === selected && b.kind === kind) || liveBits(data).find((b) => b.kind === kind);
  const id = `bit-${Date.now().toString(36)}`;
  const base = source ? clone(source) : { kind, cost: 1, hp: 20, mass: 1, fx: '#ffffff', sprite: Array(N * N).fill('') };
  for (const [key] of FIELDS[kind]) base[key] ??= DEFAULTS[key];
  data.bits[id] = {
    ...base, id, name: source ? `${source.name} II` : `New ${kind}`, deleted: false,
    order: Math.max(...Object.values(data.bits).map((b) => b.order ?? 0)) + 1,
  };
  touch(data.bits[id]);
  selected = id;
  render();
}

function bitsView() {
  const list = liveBits(data);
  if (!list.some((b) => b.id === selected)) selected = 'core';
  const bit = data.bits[selected];
  const kindSelect = el('select', { 'aria-label': 'Kind of new bit' }, KINDS.map((k) => el('option', { value: k }, k)));
  const prop = (key) => (value) => { bit[key] = value; touch(bit); if (key === 'hp') render(); };

  return [
    el('div', { class: 'bit-list' }, list.map((b) => el('button', {
      class: `part${b.id === selected ? ' on' : ''}`, 'data-bit': b.id,
      onclick: () => { selected = b.id; render(); },
    }, el('img', { src: spriteURL(b.sprite), alt: '' }), el('span', {}, b.name)))),
    el('div', { class: 'columns' },
      pixelEditor(bit),
      el('div', { class: 'form' },
        el('h3', {}, bit.kind.toUpperCase()),
        textRow('Name', bit.name, (v) => { bit.name = v.trim().slice(0, 20) || bit.name; touch(bit); render(); }),
        textRow('Description', bit.desc, prop('desc')),
        [...FIELDS.common, ...FIELDS[bit.kind]]
          .filter(([key]) => !(bit.kind === 'core' && key === 'cost'))
          .map(([key, label, step]) => numberRow(label, bit[key] ?? 0, step, prop(key))),
        el('p', { class: 'dim' }, `Each pixel takes ${(bit.hp / Math.max(1, pixelsToDisable(bitArt(bit, 0).total))).toFixed(1)} damage to break off. More resistance = fewer pixels lost per hit. Below 30% of its pixels the bit stops working.`),
        el('div', { class: 'field' }, el('label', {}, 'Effect colour'), colorField(bit.fx || '#ffffff', prop('fx'), 'Effect colour')),
        bit.id !== 'core' && el('button', {
          class: 'btn small danger',
          onclick: async () => {
            if (!await dialog({ title: 'DELETE BIT?', message: `"${bit.name}" disappears from the game and from ships using it.`, ok: 'DELETE', danger: true })) return;
            bit.deleted = true;
            touch(bit);
            selected = 'core';
            render();
          },
        }, 'DELETE THIS BIT'),
        el('div', { class: 'newbit' }, el('h3', {}, 'ADD A BIT'), kindSelect,
          el('button', { class: 'btn small primary', onclick: () => newBit(kindSelect.value) }, '+ CREATE')))),
  ];
}

/* ---------- World ---------- */

function worldView() {
  const s = data.settings;
  const prop = (key) => (value) => { s[key] = value; touchSettings(); };
  const preview = el('div', { class: 'bg-preview' });
  const paint = () => { preview.style.background = s.background; preview.style.color = s.starColor; };
  paint();
  preview.textContent = '·  ✦   ·    ·  ✦  ·';

  const starter = liveBits(data).filter((b) => b.id !== 'core').map((b) => numberRow(b.name, s.starter[b.id] || 0, 1, (n) => {
    if (n) s.starter[b.id] = Math.round(n); else delete s.starter[b.id];
    touchSettings();
  }));

  return [el('div', { class: 'form' },
    el('h3', {}, 'COLOURS'),
    el('div', { class: 'field' }, el('label', {}, 'Background'), colorField(s.background, (c) => { s.background = c; touchSettings(); paint(); }, 'Background')),
    el('div', { class: 'field' }, el('label', {}, 'Stars'), colorField(s.starColor, (c) => { s.starColor = c; touchSettings(); paint(); }, 'Stars')),
    preview,
    el('h3', {}, 'ARENA'),
    numberRow('Arena size', s.arenaSize, 200, (n) => prop('arenaSize')(Math.max(600, n))),
    numberRow('Number of bots', s.botCount, 1, (n) => prop('botCount')(Math.min(40, Math.round(n)))),
    numberRow('Smallest bot (bits)', s.botMinBits, 1, (n) => prop('botMinBits')(Math.max(2, Math.round(n)))),
    numberRow('Biggest bot (bits)', s.botMaxBits, 1, (n) => prop('botMaxBits')(Math.min(90, Math.round(n)))),
    numberRow('Bot skill (0 to 1)', s.botSkill, 0.1, (n) => prop('botSkill')(Math.min(1, n))),
    numberRow('Regrowth: seconds without damage', s.regenDelay ?? 10, 1, (n) => prop('regenDelay')(Math.max(0, n))),
    numberRow('Regrowth: seconds per bit', s.regenTime ?? 1, 0.1, (n) => prop('regenTime')(Math.max(0.1, n))),
    numberRow('Camera shake (0 = off)', s.shake ?? 1, 0.1, (n) => prop('shake')(Math.min(2, n))),
    el('h3', {}, 'COINS'),
    numberRow('Coins per core', s.coinsPerCore, 1, prop('coinsPerCore')),
    numberRow('+1 coin every N bits', s.bitsPerExtraCoin, 1, (n) => prop('bitsPerExtraCoin')(Math.max(1, Math.round(n)))),
    numberRow('Sell refund (0 to 1)', s.sellRefund, 0.1, (n) => prop('sellRefund')(Math.min(1, n))),
    numberRow('Starting coins', s.startCoins, 1, prop('startCoins')),
    el('h3', {}, 'FREE STARTER BITS'),
    starter)];
}

/* ---------- Data ---------- */

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function player() {
  return loadSave(data, bitMap(data));
}

function dataView() {
  const target = loadTarget();
  const field = (label, key, type = 'text') => {
    const input = el('input', { type, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    input.value = target[key];
    input.addEventListener('input', () => { target[key] = input.value.trim(); saveTarget(target); });
    return el('div', { class: 'field wide' }, el('label', {}, label), input);
  };
  const file = el('input', { type: 'file', accept: '.json,application/json' });
  file.addEventListener('change', async () => {
    try {
      const imported = JSON.parse(await file.files[0].text());
      if (!imported.game?.bits || !imported.game?.settings) throw new Error('not a BITSHIPS backup');
      const now = Date.now();
      for (const b of Object.values(imported.game.bits)) b.updatedAt = now;
      imported.game.settings.updatedAt = now;
      data = imported.game;
      save();
      if (imported.player) writeJSON(SAVE_KEY, imported.player);
      toast('Backup restored');
      render();
    } catch (error) {
      toast(`Import failed: ${error.message}`);
    }
  });

  const coins = el('b', {}, String(player().coins));
  const give = (n) => { const p = player(); p.coins += n; persist(p); coins.textContent = p.coins; toast(`+${n} coins`); };

  return [el('div', { class: 'form' },
    el('h3', {}, 'PUBLISH TO ALL DEVICES'),
    el('p', { class: 'dim' }, 'Your edits already work on this device. Publishing writes them into the GitHub repo. It needs a fine-grained token with "Contents: Read and write" for this repo only. It stays on this device.'),
    el('a', { class: 'btn small', href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener' }, 'CREATE TOKEN ON GITHUB'),
    field('Token', 'token', 'password'),
    el('details', {}, el('summary', {}, 'Repository'), field('Owner', 'owner'), field('Repo', 'repo'), field('Branch', 'branch')),
    el('button', { class: 'btn primary', onclick: doPublish }, 'PUBLISH NOW'),

    el('h3', {}, 'BACKUP'),
    el('button', {
      class: 'btn small',
      onclick: () => download('bitships-backup.json', serialize({ game: data, player: readJSON(SAVE_KEY) })),
    }, 'EXPORT ART, STATS AND PROGRESS'),
    el('label', { class: 'dim' }, 'Restore a backup:'), file,
    el('button', {
      class: 'btn small danger',
      onclick: async () => {
        if (!await dialog({ title: 'DISCARD EDITS?', message: 'Unpublished art and numbers on this device are lost.', ok: 'DISCARD', danger: true })) return;
        localStorage.removeItem(DRAFT_KEY);
        data = await fetchPublished();
        undo.clear();
        render();
      },
    }, 'DISCARD UNPUBLISHED EDITS'),

    el('h3', {}, 'PLAYER (TESTING)'),
    el('p', {}, 'Coins: ', coins),
    el('div', { class: 'row' },
      el('button', { class: 'btn small', onclick: () => give(10) }, '+10'),
      el('button', { class: 'btn small', onclick: () => give(100) }, '+100')),
    el('button', {
      class: 'btn small danger',
      onclick: async () => {
        if (!await dialog({ title: 'RESET PROGRESS?', message: 'Coins, bought bits and ships go back to the start.', ok: 'RESET', danger: true })) return;
        persist(newSave(data, bitMap(data)));
        toast('Progress reset');
        render();
      },
    }, 'RESET PROGRESS'))];
}

async function doPublish() {
  const target = loadTarget();
  if (!target.token) {
    tab = 'Data';
    render();
    return toast('Paste your GitHub token first');
  }
  toast('Publishing…');
  try {
    data = await publish(target, data);
    save();
    toast('Published! Live in about a minute.');
    render();
  } catch (error) {
    toast(error.message);
  }
}

function render() {
  const views = { Bits: bitsView, World: worldView, Data: dataView };
  const scroll = main.scrollTop;
  const listScroll = main.querySelector('.bit-list')?.scrollLeft || 0;
  main.replaceChildren(
    el('header', { class: 'bar' },
      el('a', { class: 'btn small', href: './' }, '‹ GAME'),
      el('h2', {}, 'ADMIN'),
      el('button', { class: 'btn small primary', onclick: doPublish }, 'PUBLISH')),
    el('nav', { class: 'chips' }, Object.keys(views).map((name) =>
      el('button', { class: `chip${name === tab ? ' on' : ''}`, onclick: () => { tab = name; render(); } }, name.toUpperCase()))),
    el('div', { class: 'admin-body' }, views[tab]()));
  main.scrollTop = scroll;
  const list = main.querySelector('.bit-list');
  if (list) list.scrollLeft = listScroll;
}

loadData().then((loaded) => { data = loaded; render(); })
  .catch((error) => toast(`Could not load: ${error.message}`));
