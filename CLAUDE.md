# BITSHIPS

Browser game (plain ES modules, no build step, no dependencies), served by GitHub Pages. The owner only uses a phone and does not touch code. Reply in Spanish; all in-game text is in English.

- UI: minimalist white. Lexend Regular for text, Press Start 2P only for titles. The arena colour is an admin setting.
- `js/world.js`, `js/ship.js`, `js/pixels.js`, `js/bots.js` are DOM-free and covered by `npm test` (node --test).
- `data/gamedata.json` is also written by the admin page (Publish button): pull before editing it and never overwrite the owner's art or numbers. Entries merge by `updatedAt`.
- The owner paints the bit art themselves in `admin.html`; the defaults are placeholders.
- Files cached offline are listed in `sw.js` (SHELL); add new ones there.
- The live site is the `gh-pages` branch (https://jaredartt.github.io/bitships/); the admin's Publish button commits there too. The owner asked for all changes to be uploaded to `main` as well. To ship a change: `git fetch origin main gh-pages`, merge both (`gh-pages` may hold the owner's published art), test, then `git push origin HEAD:main` and `git push origin HEAD:gh-pages`.
