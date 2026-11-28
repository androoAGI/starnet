# Catalogue additions (2026-11-24)

Thirty-six props the approved 160 sheet never had. They were added for the dense-station standard: rooms whose walls,
floor and tables are all dressed.

Fourteen more were added on 2026-11-28 (the six reference-room pieces: research desk, wall console, parts bench, drafting table, square vent, deck light; then eight more: low back-wall cabinets (coffee and serving counters, record and aquarium cabinets,
a plant bookcase, a locker pair, a drawer counter) and a brass wall sconce, copied from Codex's painted target cafe and lounge, low enough to stand
under a window hung on the wall above them. Their originals were 20 image pixels per world pixel, halved for this folder
and given a 6 px clear margin.

## What is here

- `sources/<id>.png`: one authored image per prop, true alpha, at about 10 image pixels per world pixel (14 for the three
  tabletop pieces).
- `extraction.json`: the receipts. Written by `dev/industrial-textures/extract-approved-additions.cjs`, which packages each
  source the way a repair is packaged (alpha core 180, radius 3, tight crop, no resize, no repaint) into
  `frontend/assets/industrial/approved-sheet/<id>.png`.
- The list itself, with each prop's footprint and draw box, is `dev/industrial-textures/station-additions.json`.

## Where the art came from

Generated on 2026-11-23 and 2026-11-24 with Codex's built-in image generation, one prop per image, using live props from
`frontend/assets/industrial/projection-correction` as the style reference. Every prompt carried the same rules:

- the game's fixed high top-down three-quarter camera: broad top planes, short front faces, never the underside
- a thick dark tinted outline, matte painted planes with a fine paper grain, restrained upper-left light
- gunmetal, dark rubber and worn cream, with small amber or cyan indicators only where functional
- no gloss, no glow, no ground shadow, no background
- deck pieces (grates, hatch, stencils) seen straight down, like `hazardpad` and `industrial_floorvent`

The originals were generated at 20 image pixels per world pixel and scaled down uniformly for this folder.

## Adding another

1. Add a row to `dev/industrial-textures/station-additions.json` and its image to `sources/`.
2. `node dev/industrial-textures/extract-approved-additions.cjs`
3. Add its `F.<id>` stand-in and CATALOG row in `frontend/app/propsprites.js`, and its id to the additions group in
   `dev/industrial-textures/build-projection-effects.cjs`.
4. `node dev/industrial-textures/build-approved-manifest.cjs`, then `build-projection-correction.cjs`,
   `build-projection-load-geometry.cjs`, `build-projection-effects.cjs` and `build-prop-catalog-review.cjs`.
5. Raise the counts in `dev/industrial-textures/prop-catalog-review.test.cjs` and `test/approved-sheet-assets.test.js`.
6. `npm run sync:website`, commit, then re-lock the claims surface.
