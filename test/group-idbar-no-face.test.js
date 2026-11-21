/* node test/group-idbar-no-face.test.js — a group chat's COMMS idbar shows no single agent's face (11-20).

   THE DEFECT. group-chat.js hides the one-agent pieces of #comms-idbar (portrait, identity, agent picker, model chip) while a
   group is open. VECTOR's chrome portrait well (vector.css, `html body.vx:not(.hud-mode) #screen-game #chat-panel
   .comms-portrait { display: grid }`, 2 ids + 3 classes) out-ranked that hide rule (2 ids + 2 classes), so every VECTOR
   group chat drew an empty black portrait frame top-left (shipped in v0.15.4).

   THE CONTRACT. The group hide rule is `!important` for all four pieces, so no skin's display rule can bring them back; and
   any stylesheet that sets .comms-portrait's display stays a normal (non-important) declaration it can beat. */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const gc = fs.readFileSync(path.join(ROOT, 'frontend/app/group-chat.js'), 'utf8');

const rule = gc.match(/#chat-panel #comms-idbar\.gc-group>:is\(([^)]*)\)\{display:none!important\}/);
assert.ok(rule, 'group-chat.js carries the !important group hide rule for the idbar');
const hidden = rule[1].split(',').map((s) => s.trim()).sort();
assert.deepStrictEqual(hidden, ['#comms-agent-model', '.comms-agent-wrap', '.comms-identity', '.comms-portrait'],
  'the hide rule covers the portrait, identity, agent picker and model chip');

const cssDir = path.join(ROOT, 'frontend/css');
for (const f of fs.readdirSync(cssDir).filter((n) => n.endsWith('.css'))) {
  const css = fs.readFileSync(path.join(cssDir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of css.matchAll(/([^{}]*\.comms-portrait(?![-\w])[^{}]*)\{([^}]*)\}/g)) {
    const decl = m[2].match(/(?:^|;)\s*display\s*:\s*([^;]+)/);
    if (!decl) continue;
    assert.ok(!/!important/.test(decl[1]),
      `${f}: "${m[1].trim()}" sets .comms-portrait display with !important — it would beat the group hide rule`);
  }
}
console.log('group-idbar-no-face: ok');
