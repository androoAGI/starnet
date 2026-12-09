/* node test/website-app-sync.test.js — verify website embed metadata, transform, and zero tracked mirror bloat.
 *
 * scripts/stage-website-deploy.mjs stages website-deploy/app/ directly from frontend/, so the repo
 * tracks only website/app/demo-boot.js and website/app/demo.css (no 1.47 GB mirror copy).
 * scripts/sync-website-app.mjs --check verifies provider-registry parity, demo-boot starter layout,
 * the index.html embed transform, and that no stale mirrored frontend/ files linger in website/app/.
 */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'sync-website-app.mjs');

(async () => {
  const res = spawnSync(process.execPath, [SCRIPT, '--check'], { cwd: ROOT, encoding: 'utf8' });
  const out = String(res.stdout || '') + String(res.stderr || '');
  A.eq(res.status, 0, 'website embed metadata & registry are in sync — if this fails, run: npm run sync:website\n' + out);

  // The deliberate embed transforms on frontend/index.html must hold:
  const { embedIndexHtml, WEBSITE_ONLY } = await import(pathToFileURL(SCRIPT).href);
  const rawIdx = fs.readFileSync(path.join(ROOT, 'frontend', 'index.html'), 'utf8');
  const idx = embedIndexHtml(rawIdx);
  A.eq(/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(idx), false, 'the public embed makes zero third-party font requests');
  A.ok(/<script src="demo-boot\.js\?v=20261014-crew-scene"><\/script>/.test(idx),
    'the embed still boots its captured demo save with an explicit cache revision');
  A.ok(/<link rel="stylesheet" href="demo\.css\?v=20260921">/.test(idx), 'the embed carries its cache-versioned camera styling');
  A.ok(idx.indexOf('demo-boot.js') < idx.indexOf('<script src="app/'), 'demo-boot runs BEFORE the first app script, so the demo save seeds ahead of any store read');

  // Only the embed-only files live under website/app/ in the repo (no mirrored frontend/ duplicate).
  const entries = fs.readdirSync(path.join(ROOT, 'website', 'app')).sort();
  A.eq(entries, [...WEBSITE_ONLY].sort(), 'website/app/ holds ONLY the embed-only assets (demo-boot.js, demo.css)');
  A.eq(fs.existsSync(path.join(ROOT, 'frontend', 'app', 'chat.js')), true, 'frontend/ carries the real app sources staged by stage-website-deploy.mjs');

  A.report('website-app-sync.test');
})().catch(e => { console.error(e); process.exit(1); });
