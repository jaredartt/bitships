# BITSHIPS

Browser game (plain ES modules, no build step, no dependencies), served by GitHub Pages. The owner only uses a phone and does not touch code. Reply in Spanish; all in-game text is in English.

- UI: minimalist white. Lexend Regular for text, Press Start 2P only for titles. The arena colour is an admin setting.
- `js/world.js`, `js/ship.js`, `js/bots.js` are DOM-free and covered by `npm test` (node --test).
- `data/gamedata.json` is also written by the admin page (Publish button): pull before editing it and never overwrite the owner's art or numbers. Entries merge by `updatedAt`.
- The owner paints the bit art themselves in `admin.html`; the defaults are placeholders.
- Files cached offline are listed in `sw.js` (SHELL); add new ones there.
- The publish branch is set in `js/publish.js` (DEFAULT_TARGET) and must match the GitHub Pages source branch.
