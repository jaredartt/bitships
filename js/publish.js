// Saves the admin's changes into the GitHub repo, so every device sees them.
// Needs a fine-grained token with "Contents: read and write" on this repo only.
import { mergeData, readJSON, writeJSON } from './data.js';

const KEY = 'bitships.github.v1';
const PATH = 'data/gamedata.json';
export const DEFAULT_TARGET = { owner: 'jaredartt', repo: 'bitships', branch: 'claude/ecstatic-hawking-aeq2ig' };

export const loadTarget = () => ({ ...DEFAULT_TARGET, token: '', ...readJSON(KEY) });
export const saveTarget = (target) => writeJSON(KEY, target);

const toBase64 = (text) => {
  let bin = '';
  for (const byte of new TextEncoder().encode(text)) bin += String.fromCharCode(byte);
  return btoa(bin);
};
const fromBase64 = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, '')), (c) => c.charCodeAt(0)));

export const serialize = (data) => `${JSON.stringify(data, null, 1)
  .replace(/\[\s*((?:"[^"]*",?\s*){64})\]/g, (m, inner) => `[${inner.replace(/\s+/g, '')}]`)}\n`;

export async function publish(target, local) {
  const url = `https://api.github.com/repos/${target.owner}/${target.repo}/contents/${PATH}`;
  const headers = { Authorization: `Bearer ${target.token}`, Accept: 'application/vnd.github+json' };
  const explain = async (res) => {
    if (res.status === 401) return 'GitHub rejected the token';
    if (res.status === 403) return 'The token has no permission to write (Contents: read and write)';
    if (res.status === 404) return 'Repo or branch not found, or the token cannot see it';
    return `GitHub said ${res.status}: ${(await res.json().catch(() => ({}))).message || ''}`;
  };
  const current = await fetch(`${url}?ref=${encodeURIComponent(target.branch)}`, { headers, cache: 'no-store' });
  if (!current.ok) throw new Error(await explain(current));
  const file = await current.json();
  // Newer edits win, so publishing from a second device does not undo the first.
  const merged = mergeData(JSON.parse(fromBase64(file.content)), local);
  const res = await fetch(url, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      message: 'Update game data from the admin editor',
      content: toBase64(serialize(merged)),
      sha: file.sha,
      branch: target.branch,
    }),
  });
  if (!res.ok) throw new Error(await explain(res));
  return merged;
}
