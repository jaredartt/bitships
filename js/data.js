// Game data (bits + world settings) and the player's save.
// Published data lives in data/gamedata.json; the admin page keeps a local draft
// on this device. Both are merged entry by entry: the most recent edit wins.

export const DRAFT_KEY = 'bitships.draft.v1';
export const SAVE_KEY = 'bitships.save.v1';

const storage = () => (typeof localStorage === 'undefined' ? null : localStorage);

export function readJSON(key) {
  try { return JSON.parse(storage()?.getItem(key) ?? 'null'); } catch { return null; }
}

export function writeJSON(key, value) {
  try { storage()?.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

export const clone = (v) => JSON.parse(JSON.stringify(v));

export function mergeData(published, draft) {
  const out = clone(published);
  if (!draft || !draft.bits) return out;
  if (draft.settings && (draft.settings.updatedAt ?? 0) > (out.settings.updatedAt ?? 0)) {
    out.settings = { ...out.settings, ...clone(draft.settings) };
  }
  for (const [id, bit] of Object.entries(draft.bits)) {
    const base = out.bits[id];
    if (!base || (bit.updatedAt ?? 0) > (base.updatedAt ?? 0)) out.bits[id] = clone(bit);
  }
  return out;
}

export async function fetchPublished() {
  const res = await fetch(new URL('../data/gamedata.json', import.meta.url), { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Could not load game data (${res.status})`);
  return res.json();
}

export async function loadData() {
  return mergeData(await fetchPublished(), readJSON(DRAFT_KEY));
}

/** Bits that exist (not deleted), in menu order. */
export function liveBits(data) {
  return Object.values(data.bits)
    .filter((b) => !b.deleted)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

export function bitMap(data) {
  return Object.fromEntries(liveBits(data).map((b) => [b.id, b]));
}
