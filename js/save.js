// What a match starts with, and the little that is remembered between matches.
import { SAVE_KEY, readJSON, writeJSON } from './data.js';
import { coreCell, sanitizeCells, splitConnected, CENTER } from './ship.js';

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

/** Never more of each bit than the starter allows. */
export function fitToStock(cells, stock, bits) {
  const used = {};
  const allowed = cells.filter((c) => {
    if (c.id === 'core') return true;
    used[c.id] = (used[c.id] || 0) + 1;
    return used[c.id] <= (stock[c.id] || 0);
  });
  return sanitizeCells(allowed, bits);
}

/** The ship every match starts with. */
export function rookieCells(data, bits) {
  return splitConnected(fitToStock(starterCells(), data.settings.starter, bits), bits).kept;
}

export function loadSave() {
  const raw = readJSON(SAVE_KEY) || {};
  return { muted: !!raw.muted };
}

export const persist = (save) => writeJSON(SAVE_KEY, save);
