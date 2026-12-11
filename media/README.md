# Picture packs

Pictures for matrix panels, offered in the panel under **Matrix > Get more**. The panel ships with this folder, and it also reads `index.json` from this folder on GitHub, so packs added here show up for everyone without an app update.

- Each pack is a folder of GIFs (any size; 32 × 32 works well, the panel fits them to each matrix).
- `index.json` lists the packs and their pictures.
- The packs here are original pixel art drawn by `make-packs.js` and are MIT licensed like the app. Run `node media/make-packs.js` to redraw them.

To add a pack, put its GIFs in a new folder, add it to `index.json` (id = folder name, file = GIF name), and open a pull request. Only add pictures you made or are allowed to share.
