# The homepage ship

The pictures and recordings in `website/assets/ship/` come from StarNet's own renderer. A sample station is loaded into a real local
station page, a clock is stepped by hand, and the harness events in `script.js` are played onto the app's own bus. No model runs, and the
page says so.

Shoot again after the renderer or the prop art changes (Windows or a Mac with a hardware AV1 encoder, Python with Pillow, ffmpeg):

1. `node scripts/website-ship/plan.mjs scene.json` lays the ship out with the station builder and writes `station.json`. Skip it to keep the ship.
2. `node scripts/website-ship/record.mjs 13 36` records one 13 s take into `.scratch/website-ship/` (about two minutes).
3. In `.scratch/website-ship/`: `python ../../scripts/website-ship/encode.py prep`, then `python ../../scripts/website-ship/plates.py`, then
   `python ../../scripts/website-ship/encode.py <name>` for `ship bridge crew signal fabrication quarters reactor`.
4. `node scripts/website-ship/app-shot.mjs` writes `app.png`, the app window with this ship and a scripted reply. Save it 1920 wide as `app.webp`.

If a room moves, `ROOMS` in `website/home.js` and `R` in `encode.py` and `plates.py` hold its tiles.

The gear pictures are the app's own prop art, enlarged. The sky is `meridian-galaxy`, one of the app's backdrops.
