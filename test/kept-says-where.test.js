/* node test/kept-says-where.test.js — KEEP IT SAYS WHERE THE FILES WENT (0.17.0, walked by hand).
   Files & reviews wrote "Kept Harbor page in <folder>" and wiped it at once by reading the list again; the drawer closed, and the kept row
   opened later named only the files. The sentence stays (like the last clear's UNDO), DISCARD's too, and the kept row names its folder. The
   whole path stays on the tip: a printed path was cut from this card (see wireLocations in deliverables.js). */
'use strict';
const A = require('./_assert.js');
const { page } = require('./helpers/page-dom.js');
const D = require('../frontend/app/deliverables.js');

const FOLDER = 'C:\\Users\\me\\Desktop\\StarNet deliverables\\harbor-page-1a2b3c4d';
const later = ms => new Promise(r => setTimeout(r, ms));
const build = (status, more) => Object.assign({ id: 'workshop:agent:r1', agentId: 'agent', runId: 'r1', title: 'Harbor page', authored: true, status, kind: 'files', summary: 'A page.', files: [{ path: 'notes.md', bytes: 5, openUrl: status === 'discarded' ? null : '/api/file?agent=agent&path=notes.md' }], createdAt: Date.now(), actions: { open: true, keep: status === 'pending', discard: status === 'pending' } }, more);

(async () => {
  const had = { document: global.document, fetch: global.fetch, ArmConfirm: global.ArmConfirm };
  const show = async (decision, answer) => {
    const { document } = page('<div id="b"></div>'); global.document = document;
    let row = build('pending'), slow = 0;
    global.ArmConfirm = { wire: (b, o) => { b.addEventListener('click', () => o.onConfirm()); return () => {}; } };
    global.fetch = async url => { if (url === '/api/workshop/decide') { row = build(decision === 'keep' ? 'kept' : 'discarded', { keptIn: answer.destPath }); return { ok: true, status: 200, json: async () => Object.assign({ ok: true, decision }, answer) }; }
      await later(slow); return { ok: true, status: 200, json: async () => ({ items: [row], total: 1, projects: [], kinds: [], summary: { total: 1, pending: 0 } }) }; };
    const body = document.querySelector('#b'); D.mount(body); await later(10);
    const click = async sel => { const b = body.querySelector(sel); A.ok(b, 'there is ' + sel); if (b) b.click(); await later(20); };
    await click('.dlv-head'); await click('[data-act="' + decision + '"]');
    return { body, click, undone: () => { row = build('pending'); }, line: () => body.querySelector('#dl-msg').textContent };
  };
  try {
    const kept = await show('keep', { destPath: FOLDER });
    A.eq(kept.line(), 'Kept Harbor page in ' + FOLDER, 'the sentence with the folder is still there after the list was read again');
    await kept.click('#dl-refresh'); A.eq(kept.line(), 'Kept Harbor page in ' + FOLDER, 'and after a REFRESH');
    await kept.click('.dlv-head');
    const more = kept.body.querySelector('.dlv-more'), says = [...more.querySelectorAll('p')].map(p => p.textContent).join(' ');
    A.ok(/Kept in the folder harbor-page-1a2b3c4d, in StarNet deliverables\./.test(says), 'the kept row names its folder: ' + says);
    A.ok(!more.textContent.includes('C:\\') && [...more.querySelectorAll('[data-tip-path]')].some(e => String(e.getAttribute('data-tip')).replace(/\u200b/g, '').includes(FOLDER)), 'the whole path is on the tip, not on the card');
    kept.undone(); await kept.click('#dl-refresh'); A.eq(kept.line(), '', 'once that keep is undone the sentence is gone');
    const gone = await show('discard', {}); A.eq(gone.line(), 'Discarded Harbor page', 'a discard is said too');
    A.ok(!/Kept in/.test(gone.body.textContent), 'and names no folder');
  } finally { for (const k of Object.keys(had)) { if (had[k] === undefined) delete global[k]; else global[k] = had[k]; } }

  A.report('kept-says-where');
})().catch(e => { console.error(e); process.exit(1); });
