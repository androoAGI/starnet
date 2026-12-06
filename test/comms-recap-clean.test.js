/* node test/comms-recap-clean.test.js — Native COMMS output cleanliness locks:
   1) argDigest turns browser.test.input {"action":"key_up","key":"KeyW"} into "key_up KeyW" (never raw JSON).
   2) recapArtifactLine gates folderButton on tauriCore() so browsers render ONE copy-path key, never two.
   3) recapCard cleanly folds ephemeral browser verification captures (shots/shot-<hex>.png) behind
      <details class="recap-shots"> when real deliverables exist, keeps screenshot-only runs direct, and
      replaces mid-word truncated user prompts with "◈ delivered · N files".
   4) wireBgExit stays quiet on intentional stops / clean exits, prints zero raw bg_<uuid> strings,
      and reports non-zero exits honestly as "background process exited" (never assuming a "server"). */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const A = require('./_assert.js');
const { functionSourceIn } = require('./helpers/source.js');

const chat = fs.readFileSync(path.join(__dirname, '../frontend/app/chat.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../frontend/css/comms-convo.css'), 'utf8');

// ---- 1. argDigest: browser.test.input action/key digest ----
{
  const src = [
    'const ARG_KEYS = ' + (/const ARG_KEYS = (\[[^\]]+\]);/.exec(chat)[1]) + ';',
    'const ARG_PAIR = ' + (/const ARG_PAIR = ([^;]+);/.exec(chat)[1]) + ';',
    functionSourceIn(chat, 'argPairs'),
    functionSourceIn(chat, 'argDigest')
  ].join('\n');
  const argDigest = new Function('shortName', 'brief', 'App', src + '\nreturn argDigest;')(
    t => String(t || '').replace(/_/g, '.'),
    s => String(s || ''),
    undefined
  );
  A.eq(argDigest('{"action":"key_up","key":"KeyW"}', 'browser.test.input'), 'key_up KeyW',
    'digests browser.test.input action + key cleanly instead of raw JSON');
  A.eq(argDigest('{"action":"click"}', 'browser.test.input'), 'click',
    'digests action-only tool args cleanly');
  A.eq(argDigest('{"path":"parkour/game.js","action":"edit"}', 'fs.edit'), 'parkour/game.js',
    'keeps existing path priority ahead of action');
}

// ---- 2. recapArtifactLine: single copy-path key in browser ----
{
  A.ok(/if \(a\.kind !== 'message' && tauriCore\(\)\) d\.appendChild\(folderButton\(agentId, path\)\);/.test(chat),
    'recapArtifactLine gates folderButton on tauriCore() so browser mode never doubles COPY PATH');
}

// ---- 3. recapCard: clean file count header + verification capture fold ----
{
  const src = functionSourceIn(chat, 'recapCard');
  const makeEl = tag => ({
    tag, className: '', textContent: '', children: [],
    classList: { _s: new Set(), add(c) { this._s.add(c); }, contains(c) { return this._s.has(c); } },
    appendChild(c) { this.children.push(c); return c; }
  });
  const runRecap = (entry, arts) => {
    let body = null;
    const fn = new Function('row', 'RunOutcome', 'document', 'brief', 'recapArtifactLine', 'RECAP_MAX_ROWS', 'log', 'fmtRecapCost', 'fmtMs', 'autoscroll', src + '\nreturn recapCard;');
    fn(
      () => { const d = makeEl('div'); body = makeEl('div'); return { d, body }; },
      undefined,
      { createElement: makeEl },
      s => s,
      a => { const l = makeEl('div'); l.className = 'recap-line'; l.textContent = a.path; return l; },
      12, null, () => 'subscription', () => '', () => {}
    )(entry, arts, 'agent', 0, 'r1');
    return body;
  };

  // Multi-file build + 2 browser verification shots
  const b1 = runRecap(
    { reason: 'done', title: 'I want to build a brand new videogame it is my biggest goal...' },
    [
      { kind: 'file', path: 'parkour/index.html', bytes: 1900 },
      { kind: 'file', path: 'parkour/game.js', bytes: 9400 },
      { kind: 'file', path: 'parkour_test/sim.mjs', bytes: 3500 },
      { kind: 'image', path: 'shots/shot-4c6f7656d987.png', bytes: 28700 },
      { kind: 'image', path: 'shots/shot-bea74f3dcdfa.png', bytes: 11300 }
    ]
  );
  A.eq(b1.children[0].textContent, '◈ delivered · 3 files', 'clean delivered header counts real files instead of truncating prompt');
  const shotFold = b1.children.find(c => c.tag === 'details' && c.className === 'recap-shots');
  A.ok(!!shotFold, 'groups browser verification captures into native <details class="recap-shots">');
  A.eq(shotFold.children[0].textContent, '2 verification captures', 'summary honestly counts folded verification captures');
  A.eq(shotFold.children.length, 3, 'summary + 2 capture rows inside fold');

  // Screenshot-only request keeps captures directly visible
  const b2 = runRecap(
    { reason: 'done', title: 'Take a screenshot of localhost' },
    [{ kind: 'image', path: 'shots/shot-4c6f7656d987.png', bytes: 28700 }]
  );
  A.ok(!b2.children.some(c => c.tag === 'details'), 'screenshot-only run shows the screenshot directly without hiding it');
}

// ---- 4. wireBgExit: quiet on intentional/clean stops, honest copy, zero raw bgId UUIDs ----
{
  const src = functionSourceIn(chat, 'wireBgExit');
  A.ok(/if \(p\.killed \|\| code === 0\) return;/.test(src), 'wireBgExit stays quiet on intentional stops and clean code-0 exits');
  A.ok(!/background process ' \+ String\(p\.bgId\)/.test(src), 'wireBgExit never prints raw bgId UUIDs into COMMS');
  A.ok(src.includes('background process exited') && !src.includes('background server stopped unexpectedly'),
    'wireBgExit reports non-zero exits honestly as "background process exited" without assuming a server');
}

// ---- 5. CSS hygiene (comms-convo.css) ----
{
  A.ok(/\.cmsg\.recap \.recap-shots/.test(css), 'comms-convo.css styles native .recap-shots fold');
  A.ok(!/border[^;]*dashed|border[^;]*dotted/i.test(css), 'zero dashed or dotted borders in comms-convo.css');
}

A.report('comms-recap-clean.test');
