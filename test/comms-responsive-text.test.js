'use strict';

const fs = require('node:fs');
const path = require('node:path');
const A = require('./_assert.js');

const root = path.resolve(__dirname, '..');
const appCss = fs.readFileSync(path.join(root, 'frontend', 'css', 'app.css'), 'utf8');
const commsCss = fs.readFileSync(path.join(root, 'frontend', 'css', 'comms.css'), 'utf8');

// Transcript prose and the terse quest/trophy broadcast use separate renderers. The ordinary
// message path already wrapped, while broadcasts forced one intrinsic-width line and made the
// whole COMMS scroller wider than its panel. Keep both paths bounded to the live panel width.
A.ok(/\.cmsg\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s.test(appCss),
  'every COMMS message row may shrink to the transcript width');
A.ok(/\.cmsg \.body\s*\{[^}]*white-space:\s*pre-wrap;[^}]*overflow-wrap:\s*anywhere;[^}]*word-break:\s*break-word;/s.test(appCss),
  'ordinary conversation text wraps, including long unbroken tokens');
A.ok(/\.cmsg\.broadcast \.bc-stack\s*\{[^}]*min-width:\s*0;/s.test(commsCss),
  'the broadcast stack may shrink between its decorative hairlines');
A.ok(/\.cmsg\.broadcast \.bc-line\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;[^}]*white-space:\s*normal;[^}]*overflow-wrap:\s*anywhere;[^}]*word-break:\s*break-word;/s.test(commsCss),
  'quest, trophy, and level broadcasts wrap inside narrow COMMS panels');
A.ok(!/\.cmsg\.broadcast \.bc-line\s*\{[^}]*white-space:\s*nowrap;/s.test(commsCss),
  'broadcast text never restores the intrinsic-width overflow that clipped quest titles');

// Follow-ups in the main log share the reply's reading scale. A caption
// must leave the underlying message intact for copying and other skins.
const focus = fs.readFileSync(path.join(root, 'frontend/css/comms-layout.css'), 'utf8');
// The group tray, composer, and pickers sit outside the two scrolling logs.
// Keep even inherited type and colour variables off those controls.
const transcript = focus.slice(focus.lastIndexOf('html:not(.hud-mode)'));
A.ok(/#chat-panel\s+:is\(#chat-log,\s*#gc-log\)\s*\{/.test(transcript) &&
  !/#(?:chat-input|chat-slash|chat-queued|chat-handoff|group-chat|gc-tray|gc-preview|gc-picker|model-dock|live-voice-panel|cf-context)\b/.test(transcript),
  'the new Focus rules stop at the two message histories');
const strip = fs.readFileSync(path.join(root, 'frontend/app/contextstrip.js'), 'utf8');
const caption = new Function('document', A.fnBody(strip, 'function captionAside(') + '\nreturn captionAside;')({
  createElement: () => ({})
});
function aside(data, nodeType = 3) {
  const body = { firstChild: { data, nodeType, replaceWith(...parts) { body.parts = parts; body.firstChild = parts[0]; } } };
  const row = { querySelector: sel => sel === ':scope > .body' ? body : null };
  caption(row);
  caption(row);
  return body.parts;
}
const message = '✦ one curious thing — which <format> — PDF or CSV?';
const parts = aside(message);
A.eq(parts.map(p => p.textContent).join(''), message, 'the full message survives including literal markup and later dashes');
A.eq(parts[0].textContent, '✦ one curious thing', 'only the existing heading becomes a caption');
A.ok(!aside('A regular reply — still prose') && !aside(message, 1), 'plain messages and structured prompts keep their original nodes');
A.ok(/\.cf-aside-copy\s*\{[^}]*border-left: var\(--focus-aside-rule\)/.test(focus) &&
  /--focus-aside-rule: 1px solid/.test(focus), 'the aside copy starts on a single straight rule');
A.ok(/\.tool-rail:not\(\.open\) > \.tr-sum\.ok \.tr-stat/.test(focus),
  'only a collapsed successful group hides timing, leaving failure counts visible');

A.report('comms-responsive-text.test');
