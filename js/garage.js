// The garage, in the middle of a match: a few seconds, out of everyone's reach,
// to change your ship exactly as the fight left it.
import { el, toast } from './ui.js';
import { GRID, TILE, cellAt } from './ship.js';
import { spriteURL, makeCanvas, isLight } from './sprites.js';
import { liveBits } from './data.js';
import { canAttach, addBit, removeBit, mend, turnBit, settle, looseBits, damaged, buyCost, repairCost, GARAGE_SECONDS } from './levels.js';
import { play } from './audio.js';

const coin = () => el('i', { class: 'coin' });

export function createGarage(root, { data, bits, onDone }) {
  let world = null, ship = null;
  let left = 0, total = GARAGE_SECONDS;
  let part = null;           // the bit chosen to add
  let picked = null;         // the placed bit with its menu open
  const bought = new Set();  // added in this visit: taking them back is free

  const grid = el('canvas', { class: 'grid' });
  const cellMenu = el('div', { class: 'cellmenu', hidden: true });
  const gridWrap = el('div', { class: 'grid-wrap' }, grid, cellMenu);
  const coins = el('b');
  const clock = el('b', { class: 'clock' });
  const bar = el('i');
  const tip = el('p', { class: 'garage-tip' });
  const parts = el('div', { class: 'parts' });
  const ask = el('div', { class: 'modal', hidden: true });

  root.replaceChildren(
    el('header', { class: 'bar' },
      el('h2', {}, 'GARAGE'),
      clock,
      el('div', { class: 'row tight' },
        el('div', { class: 'coins' }, coin(), coins),
        el('button', { class: 'btn small primary', id: 'garage-save', onclick: () => save() }, 'SAVE'))),
    el('div', { class: 'timebar' }, bar),
    el('div', { class: 'garage-body' }, gridWrap, tip, parts),
    ask);

  /** A yes/no question that goes away with the garage. */
  function confirm(title, message, ok, yes) {
    const close = () => { ask.hidden = true; };
    ask.replaceChildren(el('div', { class: 'panel' },
      el('h3', {}, title), el('p', { class: 'sub' }, message),
      el('div', { class: 'row' },
        el('button', { class: 'btn small', onclick: close }, 'CANCEL'),
        el('button', { class: 'btn small danger', onclick: () => { close(); yes(); } }, ok))));
    ask.hidden = false;
  }

  function open(w, s, seconds) {
    world = w; ship = s;
    total = left = Math.max(5, seconds || GARAGE_SECONDS);
    part = picked = null;
    bought.clear();
    ask.hidden = true;
    render();
    showClock();
    requestAnimationFrame(render);     // once the screen has its size
  }

  function finish() {
    if (!ship) return;
    settle(world, ship);
    const done = ship;
    ship = null;
    ask.hidden = true;
    onDone(done);
  }

  function save() {
    const n = looseBits(world, ship).length;
    if (!n) { play('coin'); return finish(); }
    play('nope');
    confirm('NOT ALL CONNECTED', `${n} bit${n > 1 ? 's are' : ' is'} not connected (in red) and will be left behind.`, 'SAVE ANYWAY', finish);
  }

  const showClock = () => {
    clock.textContent = `0:${String(Math.ceil(Math.max(0, left))).padStart(2, '0')}`;
    clock.classList.toggle('low', left <= 5);
    bar.style.width = `${(Math.max(0, left) / total) * 100}%`;
  };

  /** Called every frame; when the time is up you go back as you are. */
  function tick(dt) {
    if (!ship) return;
    left -= dt;
    showClock();
    if (left <= 0) finish();
  }

  function buyAt(x, y) {
    const bit = bits[part];
    const cost = buyCost(bit);
    if (ship.coins < cost) { play('nope'); return toast(`${bit.name} costs ${cost} coin${cost === 1 ? '' : 's'}`); }
    const cell = addBit(world, ship, x, y, part);
    if (!cell) { play('nope'); return toast('Attach it to a working connector or the core'); }
    ship.coins -= cost;
    bought.add(cell);
    play('coin');
    render();
  }

  function repair(cell) {
    const cost = repairCost(world.settings);
    if (ship.coins < cost) { play('nope'); return toast('Not enough coins'); }
    ship.coins -= cost;
    mend(ship, cell);
    play('coin');
    render();
  }

  function remove(cell) {
    const name = cell.bit.name.toUpperCase();
    const refund = bought.has(cell) ? buyCost(cell.bit) : 0;
    confirm(`DELETE ${name}?`, refund ? `You get your ${refund} coin${refund === 1 ? '' : 's'} back.` : 'It is gone for good.', 'DELETE', () => {
      if (!removeBit(ship, cell)) return;
      ship.coins += refund;
      bought.delete(cell);
      picked = null;
      play('break', 0.5);
      render();
    });
  }

  grid.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (!ship) return;
    const r = grid.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) / r.width) * GRID);
    const y = Math.floor(((e.clientY - r.top) / r.height) * GRID);
    const cell = cellAt(ship.cells, x, y);
    if (cell) picked = picked === cell ? null : cell;
    else if (picked) picked = null;
    else if (part) return buyAt(x, y);
    else toast('Pick a bit below first');
    render();
  });

  /** The ship as it is: torn pixels missing, switched-off bits grey. */
  function shipCanvas() {
    const c = makeCanvas(GRID * TILE, GRID * TILE);
    const g = c.getContext('2d');
    for (const cell of ship.cells) {
      for (let i = 0; i < TILE * TILE; i++) {
        const color = cell.art.color[i];
        if (!cell.px[i] || !color) continue;
        g.fillStyle = color;
        g.filter = cell.hp <= 0 ? 'grayscale(1)' : 'none';
        g.globalAlpha = cell.hp <= 0 ? 0.45 : 1;
        g.fillRect(cell.x * TILE + (i % TILE), cell.y * TILE + Math.floor(i / TILE), 1, 1);
      }
    }
    return c;
  }

  function drawGrid() {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const css = Math.max(220, Math.floor(Math.min(gridWrap.clientWidth, gridWrap.clientHeight) - 8)) || 330;
    grid.style.width = grid.style.height = `${css}px`;
    const size = Math.max(TILE, Math.floor((css * dpr) / GRID));
    grid.width = grid.height = size * GRID;
    const g = grid.getContext('2d');
    g.imageSmoothingEnabled = false;
    // The board has the arena colour: white bits would vanish on the white page.
    const arena = data.settings.background;
    const ink = isLight(arena) ? '#12141a' : '#ffffff';
    g.fillStyle = arena;
    g.fillRect(0, 0, grid.width, grid.height);
    g.fillStyle = `${ink}14`;
    for (let i = 1; i < GRID; i++) { g.fillRect(i * size, 0, 1, grid.height); g.fillRect(0, i * size, grid.width, 1); }
    if (part) {
      g.fillStyle = `${ink}80`;
      const d = Math.max(3, Math.round(size / 7));
      for (let y = 0; y < GRID; y++) {
        for (let x = 0; x < GRID; x++) {
          if (canAttach(bits, ship, x, y, part)) g.fillRect(x * size + (size - d) / 2, y * size + (size - d) / 2, d, d);
        }
      }
    }
    g.drawImage(shipCanvas(), 0, 0, grid.width, grid.height);
    const box = (cell, color, width) => {
      g.strokeStyle = color;
      g.lineWidth = width;
      g.strokeRect(cell.x * size + width / 2, cell.y * size + width / 2, size - width, size - width);
    };
    const line = Math.max(2, size / 14);
    for (const cell of looseBits(world, ship)) box(cell, '#d6284a', line);
    // A small mark on whatever can be repaired.
    g.fillStyle = '#d6284a';
    const dot = Math.max(3, Math.round(size / 7));
    for (const cell of ship.cells) {
      if (damaged(cell)) g.fillRect((cell.x + 1) * size - dot - 1, cell.y * size + 1, dot, dot);
    }
    if (picked) box(picked, isLight(arena) ? ink : '#ffd23f', Math.max(2, size / 10));
  }

  function drawMenu() {
    cellMenu.hidden = !picked;
    if (!picked) return;
    const cell = picked;
    const cost = repairCost(world.settings);
    const button = (label, onclick, props = {}) => el('button', { class: 'btn tiny', onclick, ...props }, label);
    const fix = button('REPAIR', () => repair(cell), { disabled: !damaged(cell) || ship.coins < cost });
    fix.append(el('b', {}, String(cost)), coin());
    cellMenu.replaceChildren(...(cell === ship.core ? [fix] : [
      button('TURN', () => { turnBit(ship, cell); play('click'); render(); }),
      fix,
      button('DELETE', () => remove(cell), { class: 'btn tiny danger' }),
    ]));
    // Clear of the whole ship: under it, or over it when there is no room below.
    const wrap = gridWrap.getBoundingClientRect(), r = grid.getBoundingClientRect();
    const size = r.width / GRID;
    const cx = r.left - wrap.left + (cell.x + 0.5) * size;
    const w = cellMenu.offsetWidth, h = cellMenu.offsetHeight;
    const rows = ship.cells.map((c) => c.y);
    const below = r.top - wrap.top + (Math.max(...rows) + 1) * size + 6;
    const above = r.top - wrap.top + Math.min(...rows) * size - h - 6;
    const top = below + h <= wrap.height ? below : above >= 0 ? above : wrap.height - h;
    cellMenu.style.left = `${Math.max(0, Math.min(wrap.width - w, cx - w / 2))}px`;
    cellMenu.style.top = `${top}px`;
  }

  function render() {
    if (!ship) return;
    if (picked && !ship.cells.includes(picked)) picked = null;
    coins.textContent = ship.coins;
    const chosen = part && bits[part];
    tip.textContent = picked ? `${picked.bit.name} · ${Math.round((picked.left / picked.art.total) * 100)}%${picked.hp <= 0 ? ' · broken' : ''}`
      : chosen ? `${chosen.name}: ${chosen.desc || ''}`
        : 'Tap a bit to edit it, or pick one below to add it.';
    const scroll = parts.scrollLeft;
    parts.replaceChildren(...liveBits(data).filter((b) => b.kind !== 'core').map((b) => el('button', {
      class: `part${b.id === part ? ' on' : ''}${ship.coins < buyCost(b) ? ' empty' : ''}`, 'data-part': b.id,
      onclick: () => { part = part === b.id ? null : b.id; picked = null; play('click'); render(); },
    },
    el('img', { src: spriteURL(b.sprite), alt: '' }),
    el('span', {}, b.name),
    el('small', { class: 'price' }, String(buyCost(b)), coin()))));
    parts.scrollLeft = scroll;
    drawGrid();
    drawMenu();
  }

  new ResizeObserver(() => { if (!root.hidden) render(); }).observe(gridWrap);
  return { open, tick, finish };
}
