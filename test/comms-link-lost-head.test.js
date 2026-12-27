/* node test/comms-link-lost-head.test.js — while the station does not answer, the COMMS title bar still says COMMS (0.17 review, C18, 2026-12-24).

   "station unreachable" may not give up its width (ORG P26), so on a laptop, where the title bar is half as wide, the panel's own
   name gave way: it read "COMI" with red words over it. Now the name is whole, the chat's name steps aside, and the red words are
   whole beside it: both of them, or just "unreachable" where both do not fit. With and without the desktop app's HUD key.
   Measured, not pinned: the page's own markup and sheets (helpers/page-cascade.js). It draws nothing; the bench pictures do. */
'use strict';
const A = require('./_assert.js');
const { openPage, el, split } = require('./helpers/page-cascade.js');

function head({ w, h, hud, chat = 0, status = 'status-down', hudMode = false }) {
  const win = { w, h, widths: {} }, page = openPage(win), find = page.find;
  Object.assign(find('body').style, { '--sn-unzoom': '1', '--sn-tk': '1' });
  const screen = find('#screen-game'); screen.className += ' active'; find('#left').className += ' cf-on';
  if (hudMode) find('html').className += ' hud-mode';
  if (chat) screen.style['--chat-w'] = chat + 'px';
  const tracks = hudMode ? [w + 'px'] : split(page.value(screen, 'grid-template-columns'), /\s/);
  const panel = win.widths['chat-panel'] = page.length(screen, tracks[tracks.length - 1]);
  const bar = find('#chat-panel').kids.find(n => n.tag === 'h3'), title = find('#comms-title'), right = bar.querySelector('.h3-right'), red = find('#chat-status'), key = find('#comms-hud');
  const chatName = el('span', { class: 'comms-session' }); title.append(chatName);
  red.className = status; if (hud) delete key.attrs.hidden;
  const px = (n, prop, whole) => page.px(n, prop, whole) || 0, sides = (n, prop) => px(n, prop + '-left', panel) + px(n, prop + '-right', panel);
  const wide = (n, letters) => letters * (px(n, 'font-size') * 0.4 + px(n, 'letter-spacing'));   // VT323: every letter .4em
  const inner = panel - sides(bar, 'margin') - sides(bar, 'padding') - px(bar, 'column-gap'), word = wide(title, 5);
  const keyW = hud ? px(key, 'width') + px(key, 'margin-left') + px(right, 'column-gap') : 0, gives = n => page.value(n, 'flex-shrink') !== '0';
  if (gives(right)) win.widths['cf-link'] = inner - word;
  const indent = page.value(red, 'text-indent') || '0', drop = /-8ch/.test(indent) ? 8 : 0, need = wide(red, 19 - drop);
  const box = gives(right) ? inner - word : Math.min(need + keyW, inner * 0.7);
  return { name: Math.min(word, gives(title) ? Math.max(0, inner - box) : word) / word, words: (box - keyW) / need, drop, size: px(red, 'font-size'), chatName: page.value(chatName, 'display') };
}

const cut = [];
for (const [w, h] of [[1280, 720], [1366, 768], [1440, 900], [1920, 1032]]) for (const hud of [false, true]) {
  const m = head({ w, h, hud }), at = w + 'x' + h + (hud ? ' with the HUD key' : '');
  if (m.name < 0.995) cut.push(at + ': COMMS has ' + Math.round(m.name * 100) + '% of its room');
  if (m.words < 0.97) cut.push(at + ': the red words have ' + Math.round(m.words * 100) + '%');
  if (m.size < 14) cut.push(at + ': ' + m.size + 'px');
}
A.eq(cut, [], 'the name and the red words are whole');
A.eq([head({ w: 1920, h: 1032 }).drop, head({ w: 1280, h: 720 }).drop], [0, 8], 'both words where there is room, the last one where there is not');
A.eq([head({ w: 1920, h: 1032 }).chatName, head({ w: 1920, h: 1032, status: 'status-online status-idle' }).chatName !== 'none'], ['none', true], 'the chat\'s name steps aside while the link is lost and is back with it');
A.ok(head({ w: 420, h: 640, hudMode: true }).chatName !== 'none', 'the HUD keeps its own title bar');
A.report('comms-link-lost-head.test');
