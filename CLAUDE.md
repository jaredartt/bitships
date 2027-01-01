# BITSHIPS

Browser game (plain ES modules, no build step, no dependencies), served by GitHub Pages. The owner only uses a phone and does not touch code. Reply in Spanish; all in-game text is in English.

- UI: minimalist white. Lexend Regular for text, Press Start 2P only for titles. The arena colour is an admin setting.
- `js/world.js`, `js/weapons.js`, `js/regen.js`, `js/levels.js`, `js/ship.js`, `js/pixels.js`, `js/bots.js` are DOM-free and covered by `npm test` (node --test).
- `data/gamedata.json` is also written by the admin page (Publish button): pull before editing it and never overwrite the owner's art or numbers. Entries merge by `updatedAt`.
- The owner's rule: any gameplay change applies to every ship, bots included (bots must also use new bits).
- The owner paints the bit art themselves in `admin.html`; the defaults are placeholders.
- Files cached offline are listed in `sw.js` (SHELL); add new ones there.
- The live site is the `gh-pages` branch (https://jaredartt.github.io/bitships/); the admin's Publish button commits there too. The owner asked for all changes to be uploaded to `main` as well. To ship a change: `git fetch origin main gh-pages`, merge both (`gh-pages` may hold the owner's published art), test, then `git push origin HEAD:main` and `git push origin HEAD:gh-pages`.

## Graphify (the owner asked for this)

For every request that is not a casual question, use graphify before searching or reading code.

- If `graphify` is missing (fresh cloud container): `uv tool install graphifyy` (the official package has a double y), with `~/.local/bin` on PATH.
- Build or refresh the graph with `graphify update .` at the start of the task, and again after changing code. It parses the code locally; do not run the semantic pass over docs or images.
- Ask it with `graphify query "<question>"`, `graphify explain "<name>"`, `graphify callers <name>`, `graphify def <name>` or `graphify outline <file>`, then read only the lines it points to.
- `graphify-out/` is generated: keep it out of git.
