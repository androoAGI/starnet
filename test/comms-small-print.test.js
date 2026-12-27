/* node test/comms-small-print.test.js — COMMS and the small HUD window: what a person reads is whole, and what they press answers
   (0.17 review: AGY-06, 23, 24, C14, C16, C17 and the words, 2026-12-24).

   Runs the real page parts (helpers/chat-rig.js, page-dom.js) and reads the real sheets (helpers/page-cascade.js). It draws nothing. */
'use strict';
const A = require('./_assert.js');
const Dom = require('./helpers/page-dom.js'), rig = require('./helpers/chat-rig.js');
const { openPage, el } = require('./helpers/page-cascade.js');
const { functionSourceIn } = require('./helpers/source.js'), { readFrontendFile } = require('./helpers/frontend-source.js');

(async () => {
  { // AGY-06: the HUD's ACTIVITY shows no part of a chat
    const page = openPage({ w: 420, h: 640, widths: { 'chat-panel': 420 } }), panel = page.find('#chat-panel');
    page.find('html').className += ' hud-mode hud-view-activity'; page.find('#screen-game').className += ' active';
    panel.append(el('section', { id: 'cf-context' }), el('button', { id: 'comms-newpill', class: 'comms-newpill show' }));
    for (const n of panel.kids) if (n.attrs) delete n.attrs.hidden;
    const parts = ['#cf-context', '#chat-handoff', '#chat-log', '#chat-queued', '#chat-inputrow', '#comms-idbar', '#comms-workpath', '#comms-newpill'];
    A.eq(parts.filter(s => page.value(page.find(s), 'display') !== 'none'), [], 'ACTIVITY hides every part of the chat, the request strip and the suggested steps too');
    // and its summary, which borrows the chat name's place, gets no First request key
    const { document } = Dom.page('<h3><span id="comms-title">ACTIVITY<span class="comms-session hud-sum"> · 1 NEEDS YOU</span></span></h3><section id="cf-context" class="cf-request-only"></section>');
    const key = () => { new Function('document', 'host', functionSourceIn(readFrontendFile('app/contextstrip.js'), 'requestKey') + '\nrequestKey();')(document, document.getElementById('cf-context')); return !!document.querySelector('.cf-request'); };
    A.eq(key(), false, 'no request key in the HUD\'s summary');
    document.querySelector('.comms-session').className = 'comms-session';
    A.eq(key(), true, 'beside a chat\'s name it is there');
  }
  { // AGY-23: the model key's tip stands inside the message bar, at every text size
    const place = (tipLeft, bar, zoom) => {
      const set = {}, box = { offsetWidth: bar.width / zoom, getBoundingClientRect: () => ({ left: bar.left, width: bar.width }) };
      const tip = { closest: s => s === '#chat-inputrow' ? box : null, getBoundingClientRect: () => ({ left: tipLeft }), style: { setProperty: (k, v) => { set[k] = parseFloat(v); }, removeProperty: k => { delete set[k]; } } };
      new Function('tip', functionSourceIn(readFrontendFile('app/modeldock.js'), 'placeTip') + '\nplaceTip(tip);')(tip);
      return tipLeft + (set['--mdt-shift'] || 0) * zoom >= bar.left + 5 && (set['--mdt-shift'] || 0);
    };
    A.eq([place(1543, { left: 1564, width: 330 }, 1), place(1500, { left: 1640, width: 270 }, 1.135) > 100, place(1700, { left: 1564, width: 330 }, 1)], [27, true, 0], 'pushed in from the left edge, and left alone where it fits');
    A.ok(/placeTip\(tip\);/.test(functionSourceIn(readFrontendFile('app/modeldock.js'), 'showTip')), 'every time it is shown');
  }
  { // AGY-24: nothing a person must read under 14px
    const page = openPage({ w: 1440, h: 900, widths: { 'chat-panel': 360 } }), log = page.find('#chat-log'), row = page.find('#chat-inputrow');
    page.find('#screen-game').className += ' active';
    log.innerHTML = '<div class="run-fold"><div class="run-telemetry">x</div></div><div class="cmsg user"><div class="chat-attach-view"><a class="filechip">f</a></div></div>';
    const chip = el('div', { class: 'chat-attach-chip' }), tip = el('div', { class: 'model-dock-tip show' }), off = el('i', { class: 'model-dock-group-offline' });
    page.find('#chat-panel').append(el('button', { class: 'comms-newpill show' })); chip.innerHTML = '<span class="nm">f</span>'; tip.innerHTML = '<div class="mdt-row mdt-model">m</div><div class="mdt-row mdt-prov">p</div><div class="mdt-row mdt-tier">t</div><div class="mdt-row mdt-mean">e</div><div class="mdt-hint">h</div>';
    row.append(chip, tip, off, el('span', { id: 'voice-interruption' }));
    const small = [];
    for (const s of ['.comms-newpill', '.run-telemetry', '.filechip', '.nm', '.model-dock-group-offline', '#chat-charcount', '#voice-interruption', '.mdt-model', '.mdt-prov', '.mdt-tier', '.mdt-mean', '.mdt-hint']) { const px = page.px(page.find(s), 'font-size'); if (!(px >= 14)) small.push(s + ' ' + px); }
    A.eq(small, [], 'the small print is 14px or more');
    // C16: the bracket of a key hangs on its last word
    const loose = [];
    for (const f of ['comms-convo', 'comms-layout', 'comms', 'silver']) for (const line of readFrontendFile('css/' + f + '.css').split('\n')) if (/content: ' \]'/.test(line) && !/tb-when/.test(line)) loose.push(f + ': ' + line.trim().slice(0, 60));
    A.eq(loose, [], 'no key\'s closing bracket can stand alone on a line');
  }
  { // C14: the portrait leads to its agent's page, by mouse and by keyboard
    const p = await rig.open(), opened = []; p.ctx.StationUI = Object.assign(p.ctx.StationUI || {}, { openAgent: i => opened.push(p.App.agents()[i].id) });
    const face = p.document.querySelector('.comms-portrait');
    await p.go(p.chat('Budget', 'agent')); face.click();
    await p.go(p.chat('Numbers', 'mira')); face.dispatchEvent(Dom.event('keydown', { key: 'Enter' })); face.dispatchEvent(Dom.event('keydown', { key: ' ' })); face.dispatchEvent(Dom.event('keydown', { key: 'a' }));
    A.eq(opened, ['agent', 'mira', 'mira'], 'the page of the agent on the line');
    const name = p.App.agents().find(a => a.id === 'mira').name;
    A.eq([face.getAttribute('role'), face.getAttribute('tabindex'), face.getAttribute('aria-label'), face.getAttribute('data-tip')], ['button', '0', 'Open ' + name + '’s page', 'Open ' + name + '’s page'], 'and it says so');
  }
  { // the words
    const chat = readFrontendFile('app/chat.js');
    A.ok(/input\.placeholder = 'correct anything here'; input\.setAttribute\('aria-label', 'correct anything — it folds straight into the run'\)/.test(chat), 'C17: a hint that fits, the whole sentence for a screen reader');
    A.eq(chat.split('\n').filter(l => /(localLine|sayHere|reply|line)\(['"`][^'"`]*\b(workstreams?|\(HTTP)\b/i.test(l) && !/^\s*\/\//.test(l)).map(l => l.trim().slice(0, 90)), [], 'COMMS says chat, and never a bare code');
    A.eq(chat.split('\n').filter(l => /(return |reply\(|localLine\()[^;]*'[^']*\b(routines?|scheduler)\b[^']*'/i.test(l) && !/automateDoor|\{ kind: 'routine'/.test(l)).map(l => l.trim().slice(0, 90)), [], 'COMMS says schedule, never routine');
    const p = await rig.open(); await p.go(p.chat('Budget', 'agent')); await p.send('/new');
    A.ok(/Started a new chat\./.test(p.document.getElementById('chat-log').textContent), 'as /new does');
  }
  A.report('comms-small-print.test');
})().catch(e => { console.error('FAIL: ' + (e && e.stack || e)); process.exit(1); });
