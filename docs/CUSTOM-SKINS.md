# Custom skins

Load your own agent skin from the create screen: in the APPEARANCE picker, tap
**+** and pick either a single image or a JSON skin pack. The skin is stored
locally (browser `localStorage`, key `starnet.customSkins.v1`), appears in the
picker like a built-in, and survives reloads. Nothing is uploaded.

## Single image

Pick a PNG, WebP, or GIF (transparent background works best). It becomes the
standing pose in every direction. The skin id/name come from the filename.

## JSON pack (animated / directional)

```json
{
  "id": "majora",
  "name": "Majora",
  "scale": 0.25,
  "frames": {
    "rot.south":  ["data:image/png;base64,…"],
    "rot.north":  ["data:image/png;base64,…"],
    "walk.south": ["data:image/png;base64,…", "data:image/png;base64,…"],
    "walk.east":  ["data:image/png;base64,…", "data:image/png;base64,…"]
  }
}
```

- Track keys are `<state>.<dir>`, mirroring `frontend/assets/sprites/manifest.json`
  (states like `rot`, `walk`, `blink`, `sit`; dirs `north/south/east/west` + diagonals).
- `rot.south` is required; missing cardinal directions fall back to it.
- Frames must be inline `data:image/png|webp|gif;base64,…` URLs — remote and
  filesystem paths are rejected, so a pack can never make the station fetch
  or read anything.
- `id` is 1–32 chars of `a-z 0-9 _ -` and cannot shadow a built-in skin.
- `scale` (optional, default `0.25`, same as built-ins) is the draw downscale.
- Pack size cap: 2MB serialized, 256 frames.

Programmatic use: `CustomSkins.register(pack)`, `CustomSkins.list()`,
`CustomSkins.remove(id)`, `CustomSkins.importFile(file)`.
