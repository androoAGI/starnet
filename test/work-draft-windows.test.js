'use strict';
/* Two windows over the same unsaved work (2026-12-23). A window wrote back every draft it held, so closing one nobody had typed in
   put its old words over the newer ones, and a draft saved or thrown away in one window came back from the other. And the words typed
   in a workflow's Inbox lived in the page only. Every check here ends the way a person ends: the windows close, StarNet is opened
   again, and the words on the screen are read.
   Real modules, the real key filter, one browser storage. `tell` delivers the browser's own notice to the other windows; a window that
   was asleep never gets it, so every case that matters also runs without it. */
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const workWindow = require('./helpers/work-window');

const KEPT = 'starnet.workflow-drafts.v1', INBOX = 'starnet.workflow-inbox.v1';
const REAL_KEY = 'sk-' + 'proj-' + 'abcdefghij' + 'klmnopqrst' + '0123456789';
const TASKS = [{ aid: 'orion', text: 'Read the notes.' }, { aid: 'luna', text: 'Write the digest.' }];
const wait = ms => new Promise(r => setTimeout(r, ms));
const store = new Map(), windows = new Set();
let full = false, tell = false;
const rows = key => JSON.parse(store.get(key) || '{"drafts":[]}').drafts;
const Workstreams = require('../frontend/app/workstreams.js');
// each window runs its own copy, over its own door to the one storage
const model = new Function('localStorage', 'Workstreams', 'module', fs.readFileSync(path.join(__dirname, '../frontend/app/stripmodel.js'), 'utf8') + ';return StripModel;');

async function open(setup) {
  const heard = {};
  let w = null;
  const localStorage = {
    getItem: k => !w.over && store.has(k) ? store.get(k) : null,
    setItem(k, v) {
      if (w.over) return;
      if (full) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
      if (store.get(k) === String(v)) return;
      store.set(k, String(v)); w.writes++;
      if (tell) for (const other of windows) if (other !== w) setTimeout(() => other.heard.storage({ key: k }), 0);
    }
  };
  w = workWindow({ globals: { StripModel: model(localStorage, Workstreams), QuitGuard: { hold: (who, on, look) => { w.unkept = on; w.look = look; } }, addEventListener: (name, fn) => { heard[name] = fn; } } });
  w.heard = heard; w.writes = 0; w.pickedRoom = null; windows.add(w);
  w.close = () => { heard.pagehide(); w.over = true; windows.delete(w); };
  setup?.(w);
  w.win.openHome(); await w.settle();
  return w;
}
const restart = async setup => { for (const w of [...windows]) w.close(); return open(setup); };
const fresh = () => { for (const w of windows) w.over = true; windows.clear(); store.clear(); full = tell = false; };
const listed = w => w.doc.documentElement.querySelectorAll('[data-resume]');
const resume = (w, n = 0) => w.press('[data-resume="' + listed(w)[n].dataset.resume + '"]');
const resumes = w => listed(w).length;
async function draft(w, text, name = 'Shop digest') {
  await w.press('+ New workflow');
  await w.type('#ws-name', name);
  await w.type('#ws-purpose', text);
  await wait(500);
}
const save = w => { w.key = w.save('Weekly digest', TASKS); };
async function editStep(w, text, step = 0) {
  if (!w.$('[data-pos="' + step + '"]')) await w.press('[data-route="' + w.key + '"]');
  await w.press('[data-pos="' + step + '"]');
  if (!w.$('#ws-purpose')) await w.press('[data-strip="instructions"]');
  await w.type('#ws-purpose', text);
}

(async () => {
  /* ---- one window typed, the other did not ---- */
  let a = await open();
  await draft(a, 'First draft.');
  let b = await open();
  assert.match(b.text(), /Shop digest/, 'the second window lists it');
  await a.type('#ws-purpose', 'New instructions.');
  a.close(); b.close();
  let c = await open(); await resume(c);
  assert.equal(c.$('#ws-purpose').value, 'New instructions.', 'closing the window nobody typed in leaves the newer words');

  // the same with the draft open on the second window's screen
  fresh();
  a = await open(); await draft(a, 'First draft.');
  b = await open(); await resume(b);
  await a.type('#ws-purpose', 'New instructions.');
  a.close(); b.close();
  c = await open(); await resume(c);
  assert.equal(c.$('#ws-purpose').value, 'New instructions.');

  // and when the browser tells the second window, its page follows, without writing anything itself
  fresh(); tell = true;
  a = await open(); await draft(a, 'First draft.');
  b = await open(); await resume(b);
  const before = b.writes;
  await a.type('#ws-purpose', 'New instructions.'); await wait(600);
  assert.equal(b.$('#ws-purpose').value, 'New instructions.', 'the open page follows');
  assert.equal(b.writes, before, 'two windows never answer each other for ever');
  await b.type('#ws-purpose', 'New instructions. And from the second window.'); await wait(600);
  assert.equal(a.$('#ws-purpose').value, 'New instructions. And from the second window.', 'and the other way round');
  await b.type('#ws-purpose', 'New instructions. '); await wait(600);
  assert.equal(a.$('#ws-purpose').value, 'New instructions. ', 'words taken out are gone in both');
  c = await restart();
  assert.equal(resumes(c), 1);

  /* ---- both typed: both versions are kept ---- */
  for (const away of [false, true]) {
    fresh();
    a = await open(); await draft(a, 'First draft.');
    b = await open(); await resume(b);
    if (away) await b.press('‹ Work');
    await a.type('#ws-purpose', 'Version of the first window.');
    if (away) await resume(b);
    await b.type('#ws-purpose', 'Version of the second window.');
    a.close();
    await wait(600);
    assert.match(b.text(), /This was also changed in another window\. Both versions are in Work\./, 'the page says so');
    assert.equal(b.$('#ws-purpose').value, 'Version of the second window.', 'and keeps its own words');
    c = await restart();
    assert.equal(resumes(c), 2, 'both are listed');
    const read = [];
    for (let i = 0; i < 2; i++) { await resume(c, i); read.push(c.$('#ws-purpose').value); await c.press('‹ Work'); }
    assert.deepEqual(read.sort(), ['Version of the first window.', 'Version of the second window.']);
    // closing and opening again and again never makes a third
    for (let i = 0; i < 3; i++) c = await restart();
    assert.equal(resumes(c), 2);
  }

  /* ---- saved or thrown away in one window: it does not come back from the other ---- */
  for (const how of ['save', 'discard']) for (const notice of [false, true]) {
    const say = how + (notice ? ', told' : ', asleep');
    fresh(); tell = notice;
    a = await open(); await draft(a, 'Collect three facts.');
    b = await open(); await resume(b);
    const idle = await open();
    if (how === 'save') await a.press('Save');
    else { await a.press('•••'); await a.press('Discard draft'); }
    await wait(600);
    assert.equal(rows(KEPT).length, 0, say);
    if (notice) {
      assert.match(b.text(), /This draft was saved or cleared in another window\./, say + ': the page that still shows it says so');
      assert.equal(b.$('#ws-purpose').value, 'Collect three facts.', say + ': and takes nothing off the screen');
      assert.equal(resumes(idle), 0, say + ': the list lets go of it');
      await b.press('‹ Work'); await wait(600);
      assert.deepEqual([resumes(b), rows(KEPT).length], [0, 0], say + ': and leaving that page does not bring it back');
    }
    a.close(); b.close(); idle.close();
    assert.equal(rows(KEPT).length, 0, say + ': the windows that closed later wrote nothing back');
    assert.equal(resumes(await open()), 0, say);
  }
  // but words typed in the other window since are nobody else's to throw away
  fresh();
  a = await open(); await draft(a, 'Collect three facts.');
  b = await open(); await resume(b);
  await b.type('#ws-purpose', 'Collect three facts and a picture.');
  await a.press('•••'); await a.press('Discard draft'); await wait(600);
  c = await restart(); await resume(c);
  assert.equal(c.$('#ws-purpose').value, 'Collect three facts and a picture.');
  // a page that was let go of is kept again from the next word on
  fresh(); tell = true;
  a = await open(); await draft(a, 'Collect three facts.');
  b = await open(); await resume(b);
  await a.press('•••'); await a.press('Discard draft'); await wait(600);
  await b.type('#ws-purpose', 'Collect four facts.');
  c = await restart(); await resume(c);
  assert.equal(c.$('#ws-purpose').value, 'Collect four facts.');

  /* ---- the changed steps of one saved workflow ---- */
  fresh();
  a = await open(save); b = await open(save);
  assert.equal(a.key, b.key, 'the same workflow in both');
  await editStep(b, 'Read only the oldest notes.');
  await editStep(a, 'Read only the newest notes.');
  a.close(); await wait(600);
  assert.equal(b.$('#ws-purpose').value, 'Read only the oldest notes.');
  c = await restart(save);
  assert.match(c.$('[data-route="' + c.key + '"]').textContent, /Unsaved changes ›$/);
  assert.match(c.$('[data-resume]').textContent, /Weekly digest.*Other version ›$/, 'the second version stands beside it');
  const seen = [];
  const readStep = async w => { await w.press('[data-pos="0"]'); if (!w.$('#ws-purpose')) await w.press('[data-strip="instructions"]'); seen.push(w.$('#ws-purpose').value); await w.press('‹ Work'); };
  await c.press('[data-route="' + c.key + '"]'); await readStep(c);
  await resume(c); await readStep(c);   // the two trade places
  await resume(c); await readStep(c);
  assert.deepEqual([[...new Set(seen)].sort(), seen[0] === seen[2]], [['Read only the newest notes.', 'Read only the oldest notes.'], true]);
  // saving one leaves the other
  await resume(c); await c.press('[data-pos="0"]'); await c.press('Save changes'); await wait(600);
  assert.equal(rows(KEPT).length, 1);
  c = await restart(save);
  assert.equal([c.$('[data-route="' + c.key + '"]').textContent, c.$('[data-resume]')?.textContent].filter(t => /Unsaved changes ›|Other version ›/.test(t)).length, 1);

  // the workflow is only open to read here while the other window changes it: typing here starts a version of its own
  fresh(); tell = true;
  a = await open(save); b = await open(save);
  await b.press('[data-route="' + b.key + '"]');
  await editStep(a, 'Read only the newest notes.'); await wait(600);
  await editStep(b, 'Read only the oldest notes.'); await b.press('‹ Work'); await wait(600);
  assert.deepEqual(rows(KEPT).map(r => r.tasks[0].text).sort(), ['Read only the newest notes.', 'Read only the oldest notes.']);

  /* ---- the Inbox ---- */
  // words typed for a run are there after a restart, without the key in them
  fresh();
  a = await open(save);
  await a.press('[data-route="' + a.key + '"]'); await a.press('▶ Run…');
  await a.type('#ws-run-input', 'Use the notes of Monday. ' + REAL_KEY);
  a.close();
  assert.equal(store.get(INBOX).includes(REAL_KEY.slice(0, 16)), false, 'a key is not kept');
  const inbox = async w => { if (w.$('#ws-run-input')) return; await w.press('[data-route="' + w.key + '"]'); if (!w.$('#ws-run-input')) await w.press('▶ Run…'); };
  c = await open(save); await inbox(c);
  assert.equal(c.$('#ws-run-input').value, 'Use the notes of Monday. ' + Workstreams.KEY_GONE);
  // cleared in one window, it does not come back from the other
  b = await open(save); await inbox(b);
  await c.press('Clear & back'); await wait(600);
  c.close(); b.close();
  assert.equal(rows(INBOX).length, 0);
  // the run takes them: gone, in both
  fresh();
  a = await open(save); await inbox(a); await a.type('#ws-run-input', 'Use the notes of Monday.'); await wait(500);
  b = await open(save); await inbox(b);
  assert.equal(b.$('#ws-run-input').value, 'Use the notes of Monday.');
  a.reply = url => url.includes('/api/routing/sample') ? wait(700).then(() => ({ ok: false, error: 'Busy.' })) : null;
  await a.press('▶ Run workflow'); await wait(500);
  assert.equal(rows(INBOX).length, 0, 'while the run has them they are not offered');
  await wait(900);
  assert.deepEqual(rows(INBOX).map(r => r.text), ['Use the notes of Monday.'], 'a refused run gives them back');
  a.reply = url => url.includes('/api/routing/sample') ? { ok: true, jobId: 'job1' } : null;
  await a.press('▶ Run workflow'); await wait(600);
  assert.equal(a.posts.some(p => JSON.stringify(p.body).includes('Use the notes of Monday.')), true, 'the run has them');
  a.close(); b.close();
  assert.equal(rows(INBOX).length, 0, 'words a run took are not offered for a second run');
  // Both typed. The two may ask for opposite things (Codex follow-up, 12-23): both are kept, and a person chooses before a run.
  // (Until then the texts were joined, one below the other, and Run sent both.)
  fresh();
  a = await open(save); await inbox(a); b = await open(save); await inbox(b);
  await a.type('#ws-run-input', 'From the first window.'); await b.type('#ws-run-input', 'From the second window.');
  a.close(); await wait(600);
  const other = w => w.doc.documentElement.querySelectorAll('.ws-page .ws-received .ws-value').map(n => n.textContent);
  const both = w => [w.$('#ws-run-input').value, ...other(w)];
  assert.deepEqual(both(b), ['From the second window.', 'From the first window.'], 'the box keeps what was typed in it, the other text stands below it');
  assert.equal(b.$('[data-strip="start-run"]'), null, 'no Run while there are two');
  assert.match(b.text(), /Choose which Inbox text to use first/);
  c = await restart(save); await inbox(c);
  assert.deepEqual(both(c), ['From the second window.', 'From the first window.'], 'both are there after a restart, still apart');
  // each answer, and what the run then gets
  const sent = async (w, press) => {
    w.reply = url => url.includes('/api/routing/sample') ? { ok: true, jobId: 'job1' } : null;
    await w.press(press); assert.deepEqual(other(w), [], 'chosen');
    await w.press('▶ Run workflow'); await wait(500);
    return w.posts.filter(p => p.url.includes('/api/routing/sample')).map(p => p.body.text ?? p.body.input ?? JSON.stringify(p.body));
  };
  const two = async () => {
    fresh(); a = await open(save); await inbox(a); b = await open(save); await inbox(b); await wait(500);   // both boxes stand empty
    await a.type('#ws-run-input', 'Use Boston.'); await wait(500); await b.type('#ws-run-input', 'Do not use Boston.'); await wait(500);
  };
  await two(); assert.deepEqual(both(b), ['Do not use Boston.', 'Use Boston.'], 'one text inside the other is still another request');
  let got = await sent(b, 'Keep the text above'); assert.ok(got.length === 1 && got[0].includes('Do not use Boston.') && !got[0].includes('Use Boston.\n'), got.join());
  await two(); got = await sent(b, 'Use this text'); assert.ok(got.length === 1 && got[0].includes('Use Boston.') && !got[0].includes('Do not'), got.join());
  await two(); got = await sent(b, 'Use both'); assert.ok(got.length === 1 && got[0].includes('Do not use Boston.') && /Use Boston/.test(got[0]), got.join());
  // with the browser's notice both windows show the same two texts, each its own in the box, and neither writes for ever
  fresh(); tell = true; a = await open(save); await inbox(a); b = await open(save); await inbox(b);
  await a.type('#ws-run-input', 'Use Boston.'); await b.type('#ws-run-input', 'Use Chicago.'); await wait(1200);
  assert.deepEqual([both(a), both(b)], [['Use Boston.', 'Use Chicago.'], ['Use Chicago.', 'Use Boston.']]);
  const wrote = a.writes + b.writes; await wait(1200); assert.equal(a.writes + b.writes, wrote, 'they settle');
  await a.type('#ws-run-input', 'Use Boston only.'); await wait(1000);
  assert.deepEqual([both(a), both(b)], [['Use Boston only.', 'Use Chicago.'], ['Use Chicago.', 'Use Boston only.']], 'typing on changes that text, not the count');
  await a.press('Keep the text above'); await wait(1000);
  assert.deepEqual([both(a), both(b)], [['Use Boston only.'], ['Use Boston only.']], 'a choice in one window is the choice in both');
  // both choose their own at the same moment, neither hears of the other in time: nothing is lost, it is asked again
  fresh(); a = await open(save); await inbox(a); b = await open(save); await inbox(b); await wait(500);
  await a.type('#ws-run-input', 'Use Boston.'); await wait(500); await b.type('#ws-run-input', 'Use Chicago.'); await wait(500);
  a.heard.storage({ key: INBOX }); await wait(100);
  assert.deepEqual([both(a), both(b)], [['Use Boston.', 'Use Chicago.'], ['Use Chicago.', 'Use Boston.']]);
  await a.press('Keep the text above'); await b.press('Keep the text above'); await wait(600);
  a.close(); b.close(); c = await open(save); await inbox(c);
  assert.deepEqual(both(c).sort(), ['Use Boston.', 'Use Chicago.']);
  // the same words in both windows are one text; emptying the box leaves the other one
  fresh(); a = await open(save); await inbox(a); b = await open(save); await inbox(b);
  await a.type('#ws-run-input', 'Use Boston.'); await b.type('#ws-run-input', 'Use Boston. '); a.close(); await wait(600);
  assert.deepEqual(other(b), [], 'the same words are not a question');
  await two(); await b.type('#ws-run-input', ''); await wait(500);
  assert.equal(other(b).length, 1, 'the other text is not cleared with this one'); b.close(); a.close();
  c = await open(save); await inbox(c); assert.deepEqual(both(c), ['Use Boston.']);
  // a new workflow with nothing but Inbox words keeps its row
  fresh();
  a = await open(); await a.press('+ New workflow'); await a.press('Inbox'); await a.type('#ws-run-input', 'About whales.');
  b = await open();   // it opened before the words had a row
  a.close(); b.close();
  c = await open(); await resume(c);
  assert.equal(c.$('#ws-run-input').value, 'About whales.');

  /* ---- closing asks "UNSAVED, close again to discard" only about words it would discard (2026-12-23) ---- */
  fresh();
  a = await open(); await draft(a, 'Collect three'); await a.type('#ws-purpose', 'Collect three facts.');
  assert.equal(a.$('#ws-purpose').dataset.dirty, '1', 'the box on the page is the one that was typed in');
  assert.equal(a.asks(), false, 'a step keeps its instructions, so nothing is asked');
  a.win.openHome(); a.ctx.StationUI.closeTerm('workflows'); await a.settle(); a.win.openHome(); await a.settle();
  if (!a.$('#ws-purpose')) await resume(a);
  assert.equal(a.$('#ws-purpose').value, 'Collect three facts.', 'and they are there when Work opens again');
  fresh();
  a = await open(save); await inbox(a); await a.type('#ws-run-input', 'About'); await a.type('#ws-run-input', 'About whales.');
  assert.equal(a.asks(), false, 'nor about the Inbox');
  const box = a.$('#ws-run-input'); box.removeAttribute('data-kept');
  assert.equal(a.asks(), true, 'a box nobody holds the words of is asked about');

  /* ---- what is on the disk already, and a disk that takes nothing ---- */
  fresh();
  a = await open(); await draft(a, 'Collect three facts.'); a.close();
  const doc = JSON.parse(store.get(KEPT));
  for (const row of doc.drafts) delete row.at;   // as the builds of 12-22 wrote it
  store.set(KEPT, JSON.stringify(doc));
  c = await open(); await resume(c);
  assert.equal(c.$('#ws-purpose').value, 'Collect three facts.');
  c = await restart();
  assert.equal(resumes(c), 1, 'and it stays');
  // a plan saved in the station and never placed (0.16.0 kept those there) opens, and its changes are kept
  fresh();
  const plan = w => { w.st.setWorkflowDrafts([{ id: 'plan-1', room: w.room, name: 'Old plan', tasks: [{ aid: 'orion', text: 'Collect three facts.' }] }]); };
  a = await open(plan); await a.press('[data-pending="plan-1"]');
  assert.equal(a.$('#ws-purpose').value, 'Collect three facts.');
  await a.type('#ws-purpose', 'Collect five facts.');
  c = await restart(plan); await resume(c);
  assert.equal(c.$('#ws-purpose').value, 'Collect five facts.');
  // no room: the page keeps the words, says that only it has them, has the close ask, and files them as soon as there is
  fresh(); full = true;
  a = await open(); assert.equal(!!a.unkept, false, 'nothing typed yet, nothing to lose');
  await draft(a, 'Collect three facts.');
  assert.equal(store.has(KEPT), false);
  assert.match(a.text(), /Could not keep your changes on this computer\. Save them before you close StarNet\./);
  assert.deepEqual([a.unkept, a.look()], [true, true], 'closing StarNet asks');
  assert.equal(a.$('#ws-purpose').value, 'Collect three facts.', 'the words stay on the page');
  await a.press('‹ Work');
  assert.match(a.text(), /Could not keep your changes on this computer/, 'the list says so too');
  full = false; await wait(5600);   // tried again by itself
  assert.deepEqual([a.unkept, /Could not keep/.test(a.text()), rows(KEPT).length], [false, false, 1], 'kept as soon as there is room, and the warning goes');
  // the last look, right before a close, tries once more
  full = true; await resume(a); await a.type('#ws-purpose', 'Collect four facts.'); await wait(500);
  assert.equal(a.unkept, true, 'an older version of it on the disk is not this one');
  full = false; assert.equal(a.look(), false);
  await a.type('#ws-purpose', 'Collect three facts.'); await wait(500);
  // the Inbox: it cannot be saved, so the words say what can be done
  const more = await open(save); full = true; await inbox(more); await more.type('#ws-run-input', 'About whales.'); await wait(500);
  assert.match(more.text(), /Could not keep this Inbox text on this computer\. Run it or copy it before you close StarNet\./);
  assert.equal(more.unkept, true); await more.press('Clear & back'); await wait(500);
  assert.equal(more.unkept, false, 'cleared by hand: nothing left to lose'); full = false; more.close();
  c = await restart(); await resume(c);
  assert.equal(c.$('#ws-purpose').value, 'Collect three facts.');

  console.log('work-draft-windows: OK');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
