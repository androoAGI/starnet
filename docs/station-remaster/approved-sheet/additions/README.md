# Catalogue additions (2026-11-24)

Thirty-six props the approved 160 sheet never had. They were added for the dense-station standard: rooms whose walls,
floor and tables are all dressed.

More were added on 2026-11-28, each copied by Codex from its own painted target room (or his reference rooms) so the
builder can furnish rooms the way those paintings do. Their originals were 20 image pixels per world pixel, halved for this
folder and given a 6 px clear margin:

- from his reference rooms: research desk, wall console, parts bench, drafting table, square vent, amber deck light
- from the target cafe and lounge: coffee and serving counters, record and aquarium cabinets, a plant bookcase, a locker pair,
  a drawer counter (all low enough to stand under a hung window) and a brass wall sconce
- from the target cafe, lounge, quarters, gym and workshop: mess table, reading chair, record shelf, bedside drawer,
  washstand, slim locker, study desk, crew berth, towel cubby, water cooler, plate tree, rest bench, fab bench, electronics
  bench, tool cart, and three pieces hung on the wall face: gym rack, pegboard, wall schematic
- from the target den, library, arcade, garden, office, meeting room, comms room and stores (round 10 paintings): 64
  pieces, from the den's wood stove, wingbacks and laid tea table to the arcade's billiard table, the garden's citrus
  planter, the office's crew desks, the boardroom table, the plotting table and the packing bench; rugs lie flat and four
  boards and screens hang on the wall face (schedule board, briefing screen, wave scope, scoreboard); the west-facing
  conference chair is the east-facing one flipped
- from the target arcade and meeting room (2026-11-29): rocket and racing arcade cabinets, a planet pinball, a grand
  jukebox, and the two flat rugs under the billiard table and the boardroom table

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
