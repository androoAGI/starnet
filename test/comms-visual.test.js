'use strict';
/* node test/comms-visual.test.js — PICTURES IN A REPLY (2026-11-30), the pure half.

   A. the fence: a closed ```visual block becomes ONE .md-vis element carrying its source as escaped fallback text; an open
      one (still streaming) is a quiet placeholder; ```html and every other fence stay code blocks; no CommsVisual = code.
   B. the live renderer: a reply with pictures streamed token by token draws, every frame, exactly the full render.
   C. the containment allowlist in frontend/app/comms-visual.js (the DOM half is proven live through the CDP shooter: a
      hostile picture ran no script, kept no link, loaded nothing).
   D. the [PICTURES] note: only the desktop COMMS gets it.

   RED on the base (a41235372): frontend/app/comms-visual.js does not exist and ```visual renders as code. */
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const CommsVisual = require('../frontend/app/comms-visual.js');
const ReplyShape = require('../sidecar/reply-shape.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');

const chat = readFrontendFile('frontend/app/chat.js').replace(/\r\n/g, '\n');
function extract(name) {
  const m = new RegExp('(  function ' + name + '\\([\\s\\S]*?\\n  \\})').exec(chat);
  A.ok(m, 'chat.js still defines ' + name + '()');
  return m ? m[1] : '';
}
const body = /  const REL_PATH = [^\n]*;/.exec(chat)[0] + '\n' +
  ['escapeHtml', 'linkify', 'mdInline', 'hostOf', 'linkHostNote', 'appFileRef', 'fileRefLink', 'fileRefImage', 'reportInline', 'renderFence', 'renderMarkdown'].map(extract).join('\n') +
  '\nreturn renderMarkdown;';
// eslint-disable-next-line no-new-func
const withPictures = new Function('U', 'CommsVisual', body)(require('../frontend/js/util.js'), CommsVisual);
// eslint-disable-next-line no-new-func
const withoutPictures = new Function('U', body)(require('../frontend/js/util.js'));

// A. the fence
const SRC = '<div class="stats"><div class="stat"><b>3</b><span>runs</span></div></div>\n<script>alert(1)</script>';
const closed = withPictures('Answer.\n\n```visual\n' + SRC + '\n```\n\nAsk?');
A.ok(/<span class="md-vis" role="img"[^>]* data-vis-key="[a-z0-9]+-\d+">/.test(closed), 'A1: a closed ```visual block is a .md-vis element with a source key');
A.ok(closed.indexOf('&lt;script&gt;alert(1)&lt;/script&gt;') >= 0 && closed.indexOf('<script>') < 0, 'A2: its source rides only as ESCAPED fallback text (never markup)');
A.eq((closed.match(/class="md-vis"/g) || []).length, 1, 'A3: one picture, one element (the live renderer maps blocks 1:1 to nodes)');
const open = withPictures('Answer.\n\n```visual\n<div class="stats">');
A.ok(/md-vis-pending/.test(open) && open.indexOf('stats') < 0, 'A4: a block still streaming is a placeholder, never a half-drawn picture');
const html = withPictures('```html\n<b>shown as code</b>\n```');
A.ok(/class="md-pre"/.test(html) && !/md-vis/.test(html) && html.indexOf('&lt;b&gt;shown as code') >= 0, 'A5: ```html stays a code block (a model showing CODE never has it rendered)');
A.ok(!/md-vis/.test(withoutPictures('```visual\n<b>x</b>\n```')), 'A6: without CommsVisual loaded (a sliced test, another surface) a picture stays a code block');
A.ok(/md-pre/.test(withPictures('```visual\n' + 'x'.repeat(CommsVisual.MAX_SRC + 1) + '\n```')), 'A7: an oversized picture stays code');
A.eq(CommsVisual.keyOf('a'), CommsVisual.keyOf('a'), 'A8: the key is stable per source');
A.ok(CommsVisual.keyOf('a') !== CommsVisual.keyOf('b'), 'A8: and differs between sources');

// B. streamed token by token, every live frame equals the full render
{
  const text = 'One change landed.\n\n```visual\n<ol class="timeline"><li><time>Oct 12</time><b>merged</b> fix</li></ol>\n```\n\n- a\n- b\n\nClear the lock?';
  let prev = null, wrong = 0, frames = 0;
  for (let at = 1; at <= text.length; at++) {
    const live = { prev };
    const got = withPictures(text.slice(0, at), live), want = withPictures(text.slice(0, at));
    frames++; if (got !== want || live.next.parts.join('') !== want) wrong++;
    prev = live.next;
  }
  A.eq(wrong, 0, 'B1: every live frame of a reply with a picture draws exactly the full render (' + frames + ' frames)');
}

// C. the allowlist (source checks; the DOM half is the live CDP probe)
const vis = fs.readFileSync(path.join(__dirname, '../frontend/app/comms-visual.js'), 'utf8');
A.ok(/new DOMParser\(\)\.parseFromString/.test(vis) && !/\.innerHTML\s*=/.test(vis), 'C1: markup is parsed inert and rebuilt node by node, never assigned as innerHTML');
A.ok(/attachShadow\(\{ mode: 'open' \}\)/.test(vis), 'C2: a picture draws in its own shadow root (styles scoped both ways)');
for (const t of ['script', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'form', 'input', 'button', 'foreignobject', 'use', 'image', 'a', 'animate', 'set'])
  A.ok(new RegExp('\\^\\((?:[a-z]+\\|)*' + t + '(?:\\|[a-z]+)*\\)\\$').test(vis), 'C3: <' + t + '> is dropped whole');
A.ok(/n\.startsWith\('on'\)/.test(vis) && !/'href'/.test(vis) && !/'xlink:href'/.test(vis), 'C4: no event handler and no href survives');
A.ok(/url\\s\*\\\(\|@import\|expression/.test(vis), 'C5: a style with url( / @import / expression( is dropped');
A.ok(/contain:layout paint;overflow:hidden/.test(CommsVisual.KIT), 'C6: the host contains even position:fixed pieces (cannot cover the app)');

// D. the [PICTURES] note rides only where COMMS can draw
A.ok(ReplyShape.picturesRide({ surface: 'interactive', paneClient: 'comms' }), 'D1: a desktop COMMS run carries [PICTURES]');
A.ok(!ReplyShape.picturesRide({ surface: 'interactive', paneClient: 'terminal' }), 'D2: the terminal CLI does not (it would print raw HTML)');
A.ok(!ReplyShape.picturesRide({ surface: 'interactive', paneClient: 'editor' }), 'D3: the editor bridge does not');
A.ok(!ReplyShape.picturesRide({ surface: 'interactive' }), 'D4: an interactive run that does not say it is the desktop COMMS does not (group turns, other hosts)');
A.ok(!ReplyShape.picturesRide({ surface: 'autonomous', ownerTrusted: true, paneClient: 'comms' }), 'D5: a channel DM does not');
A.ok(!ReplyShape.picturesRide({ surface: 'interactive', paneClient: 'comms', internal: true }), 'D6: internal self-talk does not');
A.ok(!ReplyShape.picturesRide({ surface: 'interactive', paneClient: 'comms', delegatedBy: 'lead' }), 'D7: a delegated worker does not');
A.ok(!ReplyShape.picturesRide({ surface: 'interactive', paneClient: 'comms', lean: true }), 'D7b: a small local model\'s lean request does not (it must hold a 16K window)');
const V = ReplyShape.VISUAL_NOTE;
A.ok(V.startsWith('\n\n[PICTURES] ') && !/\d{4}-\d\d-\d\d|run_|tb_/.test(V), 'D8: one byte-stable block (it rides the cached prefix)');
for (const part of ['class="stats"', 'class="stat"', 'class="bars"', 'class="bar"', '--v:', 'class="timeline"', '.card', '.tag', 'gold']) A.ok(V.indexOf(part) >= 0, 'D9: the note teaches the kit part ' + part);
for (const cls of ['.stats', '.stat', '.bars', '.bar', '.timeline', '.card', '.tag', '.grid', '.gold', '.dim']) A.ok(CommsVisual.KIT.indexOf(cls) >= 0, 'D10: the kit styles ' + cls);
A.ok(V.length <= 1800, 'D11: kept short (' + V.length + ' chars)');
const Source = require('./helpers/source.js');
const run = Source.sidecarTopLevelFunction('runOnceCore');
A.ok(/const picturesOn = ReplyShape\.picturesRide\(\{ surface, ownerTrusted, internal, delegatedBy: o\.delegatedBy, grantedRun, paneClient: o\.paneClient, lean: leanRun \}\);/.test(run), 'D12: runOnceCore decides it with the run\'s real flags');
A.ok(/\+ \(replyShapeOn \? ReplyShape\.NOTE : ''\)[^\n]*\n\s*\+ \(picturesOn \? ReplyShape\.VISUAL_NOTE : ''\)/.test(run), 'D13: it rides the cached prefix right after [REPLY SHAPE]');
const all = Source.readSidecarSource();
A.ok(/paneClient: \(body && \(body\.client === 'terminal' \|\| body\.client === 'editor'\)\) \? body\.client : 'comms',/.test(all), 'D14: /api/run names its reader: the terminal and editor clients, else the desktop COMMS');

// E. THE BRIEFING + DASHBOARD (Andrew 12-01 picked "C + D combined"): a finished reply with a picture reads as a briefing
const P = (o) => Object.assign({ vis: false, p: true, words: 10, text: 'x.' }, o);
A.eq(CommsVisual.plan([P(), P(), P({ text: 'Ask?' })]), null, 'E1: a reply with no picture is left exactly as written');
{
  const pl = CommsVisual.plan([P(), P({ vis: true, p: false }), P({ words: 40 }), P({ words: 12 }), P({ text: 'Set it up?' })]);
  A.eq(pl.head, 0, 'E2: the opening paragraph before the picture is the headline');
  A.eq(JSON.stringify(pl.fold), '[2,3]', 'E3: the reasoning after the picture folds');
  A.eq(pl.words, 52, 'E3: and the fold says how many words it holds (a real count)');
  A.eq(pl.next, 4, 'E4: the closing line stays in view');
  A.ok(pl.ask, 'E4: a closing question is an ask (gold)');
}
{
  const pl = CommsVisual.plan([P(), P({ vis: true, p: false }), P({ words: 8 }), P({ text: 'Nothing needs action.' })]);
  A.eq(pl.fold.length, 0, 'E5: less reasoning than FOLD_MIN_WORDS stays in view (folding one short line hides nothing)');
  A.ok(!pl.ask, 'E6: a closing statement is not dressed as a question');
  A.ok(CommsVisual.plan([P({ vis: true, p: false }), P({ text: 'Clear the lock? They need your approval.' })]).ask, 'E6: a closing line that asks mid-way is still an ask');
}
{
  const pl = CommsVisual.plan([P({ vis: true, p: false }), P(), P({ vis: true, p: false }), P({ words: 30 }), P({ text: 'Go?' })]);
  A.eq(pl.head, -1, 'E7: a reply that opens with its picture has no headline to raise');
  A.eq(JSON.stringify(pl.fold), '[3]', 'E8: only what follows the LAST picture folds; text between pictures stays');
}
A.eq(CommsVisual.plan([P(), P({ vis: true, p: false })]).next, -1, 'E9: a reply that ends on its picture has no closing line');
const rp = extract('renderProse');
A.ok(/renderProseLive\(bodyEl, raw, prior, !!\(opts && opts\.live\)\); if \(!\(opts && opts\.live\) && typeof CommsVisual !== 'undefined'\) CommsVisual\.brief\(bodyEl\); return;/.test(rp),
  'E10: the closing render of a streamed reply is briefed; a live frame never is (the live renderer needs blocks 1:1 with nodes)');
A.ok(/CommsVisual\.hydrate\(bodyEl\); CommsVisual\.brief\(bodyEl\);/.test(rp), 'E11: a full render (history, restore) is briefed after its pictures are drawn');
A.ok(/querySelector\(':scope > \.bf-more, :scope > \.bf-next, :scope > \.bf-head'\)\) return false/.test(vis), 'E12: a body is briefed once');
for (const part of ['class="chart"', 'class="area"', 'class="line"', 'class="donut"', '--seg:conic-gradient', 'class="legend"', 'class="meter"', 'DETAILS'])
  A.ok(V.indexOf(part) >= 0, 'E13: the note teaches ' + part);
for (const cls of ['svg.chart', '.area', '.donut', '--seg', '.legend', '.meter', '.split', '--ph2', '--ph3']) A.ok(CommsVisual.KIT.indexOf(cls) >= 0, 'E14: the kit styles ' + cls);
const css = fs.readFileSync(path.join(__dirname, '../frontend/css/comms.css'), 'utf8');
A.ok(/\.bf-more > summary::-webkit-details-marker \{ display: none; \}/.test(css) && /\.bf-more > summary \{[^}]*list-style: none/.test(css), 'E15: the fold key is drawn by the station (no browser marker)');

A.report('comms-visual.test');
