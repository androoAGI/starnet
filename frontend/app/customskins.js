/* STARNET — customskins.js : load your own agent skins.
   A custom skin is a local sprite pack the user imports (a single PNG/WebP/GIF,
   or a JSON pack with per-state/direction frame lists). Packs are validated,
   stored in localStorage as data URLs, registered in DATA.SKINS, and merged
   into the sprite manifest at load — so the floor engine (js/assets.js) and
   the picker preview (app/skinstage.js) render them exactly like built-ins,
   with no server upload and no new trust surface: frames must be inline
   data:image URLs, never remote or filesystem paths.

   Pack format (JSON):
     { "id": "majora", "name": "Majora", "scale": 0.25,
       "frames": { "rot.south": ["data:image/png;base64,…"],
                   "walk.south": ["data:…", "data:…"], … } }
   Shorthand: { "id": "majora", "name": "Majora", "image": "data:image/png;base64,…" }
   States/directions mirror the built-in manifest keys ("<state>.<dir>").
   Missing directions fall back to rot.south at import time. */
'use strict';

(function expose(root, factory) {
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.CustomSkins = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function makeCustomSkins(root) {
  const STORE_KEY = 'starnet.customSkins.v1';
  const MAX_PACK_BYTES = 2 * 1024 * 1024;   // per pack, serialized
  const MAX_FRAMES = 256;
  const ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
  const TRACK_RE = /^[a-z][a-z0-9_]*\.(north|south|east|west|northeast|northwest|southeast|southwest)$/;
  const DATA_IMG_RE = /^data:image\/(png|webp|gif);base64,[A-Za-z0-9+/=]+$/;
  const packs = new Map();                  // id -> validated pack

  function fail(msg) { throw new Error('custom skin: ' + msg); }

  // Validate + normalize a pack. Pure (no DOM/storage) so it is unit-testable.
  // `builtins` = ids that may not be shadowed (DATA.SKINS keys at call time).
  function validatePack(raw, builtins) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('pack must be an object');
    const id = String(raw.id || '').trim().toLowerCase();
    if (!ID_RE.test(id)) fail('id must be 1-32 chars of a-z, 0-9, _ or -');
    if (builtins && builtins.has(id) && !packs.has(id)) fail('id "' + id + '" is a built-in skin');
    const name = String(raw.name || id).trim().slice(0, 40) || id;
    const scale = raw.scale == null ? 0.25 : Number(raw.scale);
    if (!(scale > 0.05 && scale <= 2)) fail('scale must be between 0.05 and 2');
    const frames = {};
    const src = raw.frames && typeof raw.frames === 'object' ? raw.frames
      : (raw.image ? { 'rot.south': [raw.image] } : null);
    if (!src) fail('pack needs "frames" or an "image"');
    let total = 0;
    for (const [track, list] of Object.entries(src)) {
      if (!TRACK_RE.test(track)) fail('bad track "' + track + '" (want "<state>.<dir>")');
      if (!Array.isArray(list) || !list.length) fail('track "' + track + '" needs frames');
      frames[track] = list.map(f => {
        if (typeof f !== 'string' || !DATA_IMG_RE.test(f)) fail('frames must be data:image/png|webp|gif URLs');
        return f;
      });
      total += frames[track].length;
    }
    if (!frames['rot.south']) fail('pack needs at least a "rot.south" frame');
    if (total > MAX_FRAMES) fail('too many frames (max ' + MAX_FRAMES + ')');
    // every cardinal direction gets a still, so the body never vanishes turning
    for (const dir of ['north', 'east', 'west']) {
      if (!frames['rot.' + dir]) frames['rot.' + dir] = frames['rot.south'];
    }
    const pack = { id, name, scale, frames };
    if (raw.sourceStandingHeight > 0) pack.sourceStandingHeight = Number(raw.sourceStandingHeight);
    if (JSON.stringify(pack).length > MAX_PACK_BYTES) fail('pack too large (max 2MB)');
    return pack;
  }

  function setFor(id) { return 'custom_' + id; }

  // Merge every registered pack into a sprite manifest ({sprites:{…}}), in place.
  // Called by assets.js init() and skinstage.js before they plan/load tracks.
  function install(manifest) {
    if (!manifest || typeof manifest !== 'object') return manifest;
    if (!manifest.sprites || typeof manifest.sprites !== 'object') manifest.sprites = {};
    for (const pack of packs.values()) {
      for (const [track, list] of Object.entries(pack.frames)) {
        manifest.sprites[setFor(pack.id) + '.' + track] = list.slice();
      }
    }
    return manifest;
  }

  function persist() {
    try {
      if (root && root.localStorage) root.localStorage.setItem(STORE_KEY, JSON.stringify([...packs.values()]));
    } catch (e) { /* storage full/blocked: skin still works this session */ }
  }

  // Register a pack into DATA.SKINS (when present) so every picker lists it.
  function register(raw, opts) {
    const builtins = new Set(root && root.DATA && root.DATA.SKINS ? Object.keys(root.DATA.SKINS) : []);
    const pack = validatePack(raw, builtins);
    packs.set(pack.id, pack);
    if (root && root.DATA && root.DATA.SKINS) {
      root.DATA.SKINS[pack.id] = {
        name: pack.name, set: setFor(pack.id), scale: pack.scale, custom: true,
        thumb: pack.frames['rot.south'][0],
        ...(pack.sourceStandingHeight ? { sourceStandingHeight: pack.sourceStandingHeight } : {}),
      };
    }
    if (!opts || opts.persist !== false) persist();
    return pack;
  }

  function remove(id) {
    const had = packs.delete(id);
    if (had && root && root.DATA && root.DATA.SKINS && root.DATA.SKINS[id] && root.DATA.SKINS[id].custom) {
      delete root.DATA.SKINS[id];
    }
    if (had) persist();
    return had;
  }

  function list() { return [...packs.values()].map(p => ({ id: p.id, name: p.name, custom: true })); }
  function isCustom(id) { return packs.has(id); }

  // Restore persisted packs. Invalid entries are skipped, never fatal.
  function restore() {
    let saved = [];
    try { saved = JSON.parse((root && root.localStorage && root.localStorage.getItem(STORE_KEY)) || '[]'); } catch (e) { saved = []; }
    for (const raw of Array.isArray(saved) ? saved : []) {
      try { register(raw, { persist: false }); } catch (e) { /* skip corrupt pack */ }
    }
    return list();
  }

  // Import from a user-picked File: a .json pack, or a single image (becomes
  // the rot still in every direction; name/id derive from the filename).
  function importFile(file) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error('custom skin: no file'));
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('custom skin: could not read file'));
      if (/\.json$/i.test(file.name || '') || file.type === 'application/json') {
        reader.onload = () => {
          try { resolve(register(JSON.parse(String(reader.result)))); }
          catch (e) { reject(e); }
        };
        reader.readAsText(file);
      } else if (/^image\/(png|webp|gif)$/.test(file.type || '')) {
        reader.onload = () => {
          try {
            const base = String(file.name || 'custom').replace(/\.[^.]+$/, '');
            const id = base.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'custom';
            resolve(register({ id, name: base.slice(0, 40) || id, image: String(reader.result) }));
          } catch (e) { reject(e); }
        };
        reader.readAsDataURL(file);
      } else {
        reject(new Error('custom skin: pick a PNG/WebP/GIF image or a JSON skin pack'));
      }
    });
  }

  // Browser boot: restore before assets.js init() plans the manifest.
  if (root && root.document && root.DATA) restore();

  return { validatePack, register, remove, list, isCustom, install, restore, importFile, setFor, STORE_KEY };
});
