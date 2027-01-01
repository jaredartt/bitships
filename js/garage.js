// The garage: buy bits and snap them together into ship presets.
import { el, toast, dialog, menu } from './ui.js';
import { GRID, TILE, CENTER, cellAt, canPlace, autoRot, splitConnected, shipStats, countById, coreCell, isStructural } from './ship.js';
import { drawRotated, spriteURL, makeCanvas, outlined } from './sprites.js';
import { MAX_PRESETS, maxUsed, persist, rookieCells } from './save.js';
import { liveBits } from './data.js';
import { play } from './audio.js';

export function createGarage(root, { data, bits, sprites, save, onBack, onChange }) {
  let tool = 'build';
  let mirror = false;
  let part = 'connector';
  let picked = null;     // the placed cell being inspected
  let warning = '';

  const preset = () => save.presets[save.active];
  const owned = (id) => save.inventory[id] || 0;
  const free = (id) => owned(id) - (countById(preset().cells)[id] || 0);

  const grid = el('canvas', { class: 'grid' });
  const gridWrap = el('div', { class: 'grid-wrap' }, grid);
  const coins = el('b');
  const chips = el('div', { class: 'chips' });
  const stats = el('div', { class: 'stats' });
  const parts = el('div', { class: 'parts' });
  const detail = el('div', { class: 'detail' });
  const tiny = (label, onclick) => el('button', { class: 'btn tiny', onclick }, label);
  const buildBtn = tiny('BUILD', () => { tool = 'build'; render(); });
  const eraseBtn = tiny('ERASE', () => { tool = 'erase'; picked = null; render(); });
  const mirrorBtn = tiny('MIRROR', () => { mirror = !mirror; render(); });
  const rotateBtn = tiny('ROTATE', () => { if (picked) rotate(picked); });
  const removeBtn = tiny('REMOVE', () => { if (picked) take(picked.x, picked.y); });

  root.replaceChildren(
    el('header', { class: 'bar' },
      el('button', { class: 'btn small', onclick: () => leave() }, '‹ BACK'),
      el('h2', {}, 'GARAGE'),
      el('div', { class: 'row tight' },
        el('div', { class: 'coins' }, el('i', { class: 'coin' }), coins),
        el('button', { class: 'btn small primary', onclick: () => saveShip() }, 'SAVE'))),
    el('div', { class: 'garage-body' },
      el('div', { class: 'preset-row' }, chips,
        el('button', {
          class: 'btn tiny', 'aria-label': 'Ship options',
          onclick: () => menu(preset().name, [['RENAME', rename], ['COPY', duplicate], ['FREE ROOKIE', useRookie], ['EMPTY', clearShip], ['DELETE', remove]]),
        }, '⋯')),
      gridWrap,
      el('div', { class: 'tools' }, buildBtn, eraseBtn, mirrorBtn, rotateBtn, removeBtn),
      stats,
      detail,
      parts));

  /** Parts that are not attached to the core, on the ship being edited. */
  const loose = (p = preset()) => splitConnected(p.cells, bits).removed;
  const count = (n) => `${n} part${n > 1 ? 's are' : ' is'} not connected`;

  function saveShip() {
    persist(save);
    const n = loose().length;
    if (!n) { play('coin'); return toast('Ship saved!'); }
    play('nope');
    dialog({ title: 'NOT ALL CONNECTED', message: `${count(n)} to the core (marked in red). Connect or remove them.`, ok: 'OK' });
  }

  async function leave() {
    const bad = save.presets.findIndex((p) => loose(p).length);
    if (bad < 0) return onBack();
    save.active = bad;
    picked = null;
    changed();
    play('nope');
    const n = loose().length;
    if (await dialog({ title: 'NOT ALL CONNECTED', message: `On "${preset().name}", ${count(n)} (in red). They will not fly with you.`, ok: 'LEAVE' })) onBack();
  }

  function changed() {
    persist(save);
    onChange?.();
    render();
  }

  async function rename() {
    const name = await dialog({ title: 'SHIP NAME', value: preset().name, ok: 'SAVE' });
    if (name) { preset().name = name.slice(0, 14); changed(); }
  }

  function duplicate() {
    if (save.presets.length >= MAX_PRESETS) return toast(`Max ${MAX_PRESETS} presets`);
    const copy = { name: `${preset().name} 2`.slice(0, 14), cells: preset().cells.map((c) => ({ ...c })) };
    save.presets.push(copy);
    save.active = save.presets.length - 1;
    picked = null;
    changed();
  }

  async function remove() {
    if (save.presets.length === 1) return toast('You need at least one ship');
    if (!await dialog({ title: 'DELETE SHIP?', message: `"${preset().name}" will be removed. Your bits stay.`, ok: 'DELETE', danger: true })) return;
    save.presets.splice(save.active, 1);
    save.active = Math.max(0, save.active - 1);
    picked = null;
    changed();
  }

  function useRookie() {
    preset().cells = rookieCells(data, bits);
    picked = null;
    changed();
  }

  function clearShip() {
    preset().cells = [coreCell()];
    picked = null;
    changed();
  }

  function mirrored(cell) {
    const x = 2 * CENTER - cell.x;
    if (x === cell.x) return null;
    return { ...cell, x, rot: cell.rot === 1 ? 3 : cell.rot === 3 ? 1 : cell.rot };
  }

  function take(x, y) {
    const cells = preset().cells;
    const targets = [{ x, y }];
    if (mirror && x !== CENTER) targets.push({ x: 2 * CENTER - x, y });
    const rest = cells.filter((c) => c.id === 'core' || !targets.some((t) => t.x === c.x && t.y === c.y));
    if (rest.length === cells.length) return;
    preset().cells = rest;
    picked = null;
    play('break', 0.5);
    changed();
  }

  function place(x, y) {
    const cells = preset().cells;
    if (!bits[part]) return;
    if (!canPlace(cells, bits, x, y)) { play('nope'); return toast('Attach it to a connector or the core'); }
    if (free(part) <= 0) { play('nope'); return toast(`No spare ${bits[part].name}. Buy one below.`); }
    const cell = { x, y, id: part, rot: autoRot(cells, bits, x, y, part) };
    cells.push(cell);
    const twin = mirror && mirrored(cell);
    if (twin && free(part) > 0 && canPlace(cells, bits, twin.x, twin.y)) cells.push(twin);
    picked = isStructural(bits[part]) ? null : cell;
    play('click');
    changed();
  }

  function rotate(cell) {
    cell.rot = (cell.rot + 1) % 4;
    const twin = mirror && mirrored(cell);
    const other = twin && cellAt(preset().cells, twin.x, twin.y);
    if (other && other.id === cell.id) other.rot = twin.rot;
    play('click');
    changed();
  }

  grid.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const r = grid.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) / r.width) * GRID);
    const y = Math.floor(((e.clientY - r.top) / r.height) * GRID);
    const cell = cellAt(preset().cells, x, y);
    if (tool === 'erase') return take(x, y);
    if (!cell) return place(x, y);
    const b = bits[cell.id];
    if (picked === cell && !isStructural(b) && b.kind !== 'shield') return rotate(cell);
    picked = cell;
    render();
  });

  function buy(id) {
    const cost = Math.max(0, Math.round(bits[id].cost));
    if (save.coins < cost) { play('nope'); return toast(`You need ${cost - save.coins} more coin${cost - save.coins === 1 ? '' : 's'}`); }
    save.coins -= cost;
    save.inventory[id] = owned(id) + 1;
    part = id;
    play('coin');
    changed();
  }

  function sell(id) {
    const keep = data.settings.starter[id] || 0;
    if (owned(id) <= keep) return toast('Starter bits cannot be sold');
    if (owned(id) - 1 < maxUsed(save, id)) return toast('All of them are in use on a ship');
    save.inventory[id] = owned(id) - 1;
    save.coins += Math.floor(bits[id].cost * data.settings.sellRefund);
    play('coin');
    changed();
  }

  function drawGrid() {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const css = Math.max(190, Math.floor(Math.min(gridWrap.clientWidth, gridWrap.clientHeight) - 14)) || 330;
    grid.style.width = grid.style.height = `${css}px`;
    const cell = Math.max(TILE, Math.floor((css * dpr) / GRID));
    grid.width = grid.height = cell * GRID;
    const g = grid.getContext('2d');
    g.imageSmoothingEnabled = false;
    const cells = preset().cells;
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, grid.width, grid.height);
    g.fillStyle = '#eef0f3';
    for (let i = 1; i < GRID; i++) { g.fillRect(i * cell, 0, 1, grid.height); g.fillRect(0, i * cell, grid.width, 1); }
    if (tool === 'build') {
      g.fillStyle = '#c3c8d1';
      const d = Math.max(2, Math.round(cell / 8));
      for (let y = 0; y < GRID; y++) {
        for (let x = 0; x < GRID; x++) {
          if (canPlace(cells, bits, x, y)) g.fillRect(x * cell + (cell - d) / 2, y * cell + (cell - d) / 2, d, d);
        }
      }
    }
    if (mirror) {
      g.fillStyle = '#b9bec9';
      for (let y = 0; y < grid.height; y += cell / 2) g.fillRect((CENTER + 0.5) * cell - 1, y, 2, cell / 4);
    }
    const ship = makeCanvas(GRID * TILE, GRID * TILE);
    const sg = ship.getContext('2d');
    for (const c of cells) drawRotated(sg, sprites[c.id], c.x * TILE, c.y * TILE, TILE, c.rot);
    const px = cell / TILE;
    g.drawImage(outlined(ship), -px, -px, grid.width + 2 * px, grid.height + 2 * px);
    g.strokeStyle = '#d6284a';
    g.lineWidth = Math.max(2, cell / 16);
    for (const c of loose()) {
      g.fillStyle = '#d6284a55';
      g.fillRect(c.x * cell, c.y * cell, cell, cell);
      g.strokeRect(c.x * cell + g.lineWidth / 2, c.y * cell + g.lineWidth / 2, cell - g.lineWidth, cell - g.lineWidth);
    }
    if (picked && cells.includes(picked)) {
      g.strokeStyle = '#12141a';
      g.lineWidth = Math.max(2, cell / 12);
      g.strokeRect(picked.x * cell + g.lineWidth / 2, picked.y * cell + g.lineWidth / 2, cell - g.lineWidth, cell - g.lineWidth);
    }
  }

  const facts = (b) => {
    const out = [['HP', b.hp], ['Mass', b.mass]];
    if (b.kind === 'laser' || b.kind === 'turret') out.push(['Damage', b.pellets > 1 ? `${b.damage}x${b.pellets}` : b.damage], ['Reload', `${b.cooldown}s`], ['Range', b.range]);
    if (b.blast) out.push(['Blast', b.blast]);
    if (b.kind === 'pulse') out.push(['Radius', b.radius], ['Reload', `${b.cooldown}s`]);
    if (b.kind === 'cloak') out.push(['Lasts', `${b.duration}s`], ['Reload', `${b.cooldown}s`]);
    if (b.kind === 'defense') out.push(['Range', b.range]);
    if (b.kind === 'repair') out.push(['Pixels', `${b.rate}/s`]);
    if (b.kind === 'spike') out.push(['Damage', b.damage]);
    if (b.kind === 'shield') out.push(['Shield', b.shield], ['Regen', `${b.regen}/s`], ['Radius', b.radius]);
    if (b.kind === 'propeller' || b.kind === 'core') out.push(['Thrust', b.thrust]);
    return out.map(([k, v]) => `${k} ${v}`).join(' · ');
  };

  function render() {
    const cells = preset().cells;
    coins.textContent = save.coins;
    if (picked && !cells.includes(picked)) picked = null;
    if (!bits[part] || bits[part].kind === 'core') part = liveBits(data).find((b) => b.kind !== 'core')?.id;

    chips.replaceChildren(
      ...save.presets.map((p, i) => el('button', {
        class: `chip${i === save.active ? ' on' : ''}`,
        onclick: () => { save.active = i; picked = null; changed(); },
      }, p.name)),
      el('button', {
        class: 'chip add', 'aria-label': 'New ship',
        onclick: () => {
          if (save.presets.length >= MAX_PRESETS) return toast(`Max ${MAX_PRESETS} presets`);
          save.presets.push({ name: `Ship ${save.presets.length + 1}`, cells: [coreCell()] });
          save.active = save.presets.length - 1;
          changed();
        },
      }, '+'));

    buildBtn.classList.toggle('on', tool === 'build');
    eraseBtn.classList.toggle('on', tool === 'erase');
    mirrorBtn.classList.toggle('on', mirror);

    const turnable = picked && !isStructural(bits[picked.id]) && bits[picked.id].kind !== 'shield';
    rotateBtn.disabled = !turnable;
    removeBtn.disabled = !picked || picked.id === 'core';

    const { kept: flying, removed: adrift } = splitConnected(cells, bits);
    const s = shipStats(flying, bits, data.settings);
    const speed = Math.round((s.thrust + (bits.core?.thrust || 0)) / (s.mass * 1.5));
    const engines = flying.some((c) => bits[c.id].kind === 'propeller');
    const weapons = flying.some((c) => ['laser', 'spike', 'turret'].includes(bits[c.id].kind));
    stats.replaceChildren(
      ...[['BITS', s.count], ['HP', Math.round(s.hp)], ['SPEED', speed], ['DPS', Math.round(s.dps)], ['SHIELD', s.shield], ['BOUNTY', s.bounty]]
        .map(([k, v]) => el('div', {}, el('small', {}, k), el('b', {}, String(v)))));
    warning = adrift.length ? `${count(adrift.length)}.` : !engines ? 'No propellers: you will crawl.' : !weapons ? 'No weapons: add a laser or a spike.' : '';
    gridWrap.dataset.warn = warning;

    const b = bits[part];
    if (b) {
      const keep = data.settings.starter[part] || 0;
      detail.replaceChildren(
        el('div', { class: 'detail-text' },
          el('h3', {}, b.name),
          el('p', { class: 'desc' }, b.desc || ''),
          el('p', { class: 'dim' }, facts(b))),
        el('div', { class: 'detail-buttons' },
          el('button', { class: 'btn small primary', onclick: () => buy(part) }, `BUY ${Math.round(b.cost)}`, el('i', { class: 'coin' })),
          el('button', { class: 'btn tiny', disabled: owned(part) <= keep, onclick: () => sell(part) }, 'SELL')));
    }

    const scroll = parts.scrollLeft;
    parts.replaceChildren(...liveBits(data).filter((x) => x.kind !== 'core').map((x) =>
      el('button', {
        class: `part${x.id === part ? ' on' : ''}${free(x.id) <= 0 ? ' empty' : ''}`,
        onclick: () => { part = x.id; tool = 'build'; picked = null; play('click'); render(); },
      },
        el('img', { src: spriteURL(x.sprite), alt: '' }),
        el('span', {}, x.name),
        el('small', {}, `${Math.max(0, free(x.id))}/${owned(x.id)} free`),
        el('small', { class: 'price' }, String(Math.round(x.cost)), el('i', { class: 'coin' })))));
    parts.scrollLeft = scroll;

    drawGrid();
  }

  new ResizeObserver(() => { if (!root.hidden) drawGrid(); }).observe(gridWrap);
  return { show: () => { picked = null; render(); requestAnimationFrame(drawGrid); } };
}
