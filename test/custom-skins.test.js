'use strict';
const fs = require('fs');
const path = require('path');
const A = require('./_assert.js');
const CustomSkins = require('../frontend/app/customskins.js');

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const builtins = new Set(['blank', 'bear']);

// single-image shorthand expands to every cardinal direction
const pack = CustomSkins.validatePack({ id: 'Majora', name: 'Majora', image: PNG }, builtins);
A.eq(pack.id, 'majora', 'id is normalized to lowercase');
A.eq(pack.frames['rot.north'], [PNG], 'missing directions fall back to rot.south');
A.eq(pack.scale, 0.25, 'default scale matches built-in skins');

// full pack keeps its own tracks
const full = CustomSkins.validatePack(
  { id: 'link', frames: { 'rot.south': [PNG], 'walk.south': [PNG, PNG] } }, builtins);
A.eq(full.frames['walk.south'].length, 2, 'walk cycle frames are kept');

// validation rejects unsafe / malformed packs
A.throws(() => CustomSkins.validatePack({ id: 'blank', image: PNG }, builtins), 'built-in ids cannot be shadowed');
A.throws(() => CustomSkins.validatePack({ id: '../evil', image: PNG }, builtins), 'path-like ids are rejected');
A.throws(() => CustomSkins.validatePack({ id: 'x', image: 'https://example.com/x.png' }, builtins), 'remote frames are rejected');
A.throws(() => CustomSkins.validatePack({ id: 'x', image: 'assets/sprites/x.png' }, builtins), 'filesystem frames are rejected');
A.throws(() => CustomSkins.validatePack({ id: 'x', frames: { 'rot.south': ['data:text/html;base64,PHNjcmlwdD4='] } }, builtins), 'non-image data URLs are rejected');
A.throws(() => CustomSkins.validatePack({ id: 'x', frames: { 'walk.south': [PNG] } }, builtins), 'a rot.south still is required');
A.throws(() => CustomSkins.validatePack({ id: 'x', image: PNG, scale: 99 }, builtins), 'absurd scales are rejected');

// register + manifest merge: the floor engine and preview see plain manifest tracks
CustomSkins.register({ id: 'majora', name: 'Majora', image: PNG }, { persist: false });
A.ok(CustomSkins.isCustom('majora'), 'registered pack is listed as custom');
const manifest = CustomSkins.install({ sprites: { 'approved_android.rot.south': ['approved_android/rot_south.png'] } });
A.eq(manifest.sprites['custom_majora.rot.south'], [PNG], 'custom tracks merge into the manifest under custom_<id>');
A.ok(manifest.sprites['approved_android.rot.south'], 'built-in tracks are untouched by the merge');
A.ok(CustomSkins.remove('majora'), 'custom skin can be removed');
A.ok(!CustomSkins.isCustom('majora'), 'removed skin is gone');

// wiring: module loads before the sprite engine, both loaders merge + pass data URLs through
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'frontend', 'index.html'), 'utf8');
const assets = fs.readFileSync(path.join(root, 'frontend', 'js', 'assets.js'), 'utf8');
const stage = fs.readFileSync(path.join(root, 'frontend', 'app', 'skinstage.js'), 'utf8');
const app = fs.readFileSync(path.join(root, 'frontend', 'app', 'app.js'), 'utf8');
A.ok(html.indexOf('app/customskins.js') > html.indexOf('app/data-shim.js')
  && html.indexOf('app/customskins.js') < html.indexOf('js/assets.js'),
  'customskins loads after the skin registry and before the sprite engine');
A.ok(/CustomSkins\.install\(man\)/.test(assets), 'assets.js merges custom packs into the manifest');
A.ok(/CustomSkins\.install\(j\)/.test(stage), 'skinstage merges custom packs into its manifest');
A.ok(/data:\|blob:/.test(assets) && /data:\|blob:/.test(stage), 'both loaders pass data URLs through unprefixed');
A.ok(/sk\.thumb/.test(app) && /CustomSkins\.importFile/.test(app), 'picker shows custom thumbs and offers import');

A.report('custom-skins.test');
