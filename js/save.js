// The player's progress: coins, owned bits and ship presets.
// Bits are shared between presets, since only one ship flies at a time.
import { SAVE_KEY, readJSON, writeJSON } from './data.js';
import { coreCell, sanitizeCells, splitConnected, countById, CENTER } from './ship.js';

export const MAX_PRESETS = 8;

export function starterCells() {
  const c = CENTER;
  return [
    coreCell(),
    { x: c, y: c - 1, id: 'laser', rot: 0 },
    { x: c - 1, y: c, id: 'connector', rot: 0 },
    { x: c + 1, y: c, id: 'connector', rot: 0 },
    { x: c - 1, y: c - 1, id: 'laser', rot: 0 },
    { x: c + 1, y: c - 1, id: 'laser', rot: 0 },
    { x: c - 1, y: c + 1, id: 'propeller', rot: 2 },
    { x: c + 1, y: c + 1, id: 'propeller', rot: 2 },
  ];
}

/** The free ship: whatever of the starter layout the starter bits can build. */
export function rookieCells(data, bits) {
  return splitConnected(fitToInventory(starterCells(), data.settings.starter, bits), bits).kept;
}

export function newSave(data, bits) {
  return {
    coins: data.settings.startCoins | 0,
    inventory: { ...data.settings.starter },
    presets: [{ name: 'Rookie', cells: rookieCells(data, bits) }],
    active: 0,
    kills: 0,
    deaths: 0,
    muted: false,
  };
}

/** Make sure a preset never uses bits the player does not own. */
export function fitToInventory(cells, inventory, bits) {
  const used = {};
  const allowed = cells.filter((c) => {
    if (c.id === 'core') return true;
    used[c.id] = (used[c.id] || 0) + 1;
    return used[c.id] <= (inventory[c.id] || 0);
  });
  return sanitizeCells(allowed, bits);
}

export function loadSave(data, bits) {
  const raw = readJSON(SAVE_KEY);
  if (!raw || !Array.isArray(raw.presets) || !raw.presets.length) return newSave(data, bits);
  const save = { ...newSave(data, bits), ...raw };
  // The starter bits are free for good, so nobody is ever left without a ship.
  save.inventory = { ...save.inventory };
  for (const [id, n] of Object.entries(data.settings.starter)) save.inventory[id] = Math.max(save.inventory[id] || 0, n);
  save.presets = save.presets.map((p, i) => ({
    name: String(p.name || `Ship ${i + 1}`).slice(0, 14),
    cells: fitToInventory(p.cells || [], save.inventory, bits),
  }));
  save.active = Math.min(Math.max(0, save.active | 0), save.presets.length - 1);
  return save;
}

export const persist = (save) => writeJSON(SAVE_KEY, save);

export function maxUsed(save, id, skip = -1) {
  return Math.max(0, ...save.presets.map((p, i) => (i === skip ? 0 : countById(p.cells)[id] || 0)));
}
