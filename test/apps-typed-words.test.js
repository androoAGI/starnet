'use strict';
/* test/apps-typed-words.test.js — words typed in the Apps windows are kept, and are only called unsaved when they are (12-24).
   Taken from stationui.js as it is and run on the small DOM of test/helpers/page-dom.js:
     - a field its own form emptied again (TASKS after ADD) is not unsaved; really typed words are,
     - a pin, a SAVE next door or a station event draws the page again: the open editor takes its words back,
     - a page that could not be read says so and can be asked again; a late answer never lands on another agent's page,
     - a starter on YOU never takes the place of typed words, and a starter nobody finished is not saved. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./_assert.js');
const { page, event } = require('./helpers/page-dom.js');
const { functionSourceIn } = require('./helpers/source.js');
const Dossier = require('../frontend/app/dossier.js');
const ui = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'stationui.js'), 'utf8');
const between = (from, to) => { const s = ui.indexOf(from), e = ui.indexOf(to, s + from.length); A.ok(s >= 0 && e > s, 'can isolate ' + from.trim().slice(0, 60)); return ui.slice(s, e); };
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

const WORDS = between('  const typing = {};', '  function requestCloseTerm(') + '\n' + functionSourceIn(ui, 'windowDirty') + '\n';
const FIELD = between("    w.addEventListener('beforeinput'", "    head.addEventListener('mousedown'");
function station(html, extra) {
  const doc = page(html).document;
  const ctx = vm.createContext(Object.assign({ document: doc, console, setTimeout, clearTimeout, setImmediate, encodeURIComponent, Promise, Map,
    Event: function (type, o) { return event(type, o); }, $: s => doc.querySelector(s), esc: s => String(s), sfx() {}, notify: (t) => ctx.notes.push(t), notes: [], present: [], sel: 0,
    mkEl: (tag, cls, inner) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (inner != null) e.innerHTML = inner; return e; } }, extra));
  const run = (src, out) => vm.runInContext('(() => {' + src + '\nreturn ' + out + ';})()', ctx);
  return { doc, ctx, run };
}
/* one key at a time, as a browser sends it */
function type(el, text) { for (const ch of text) { el.dispatchEvent(event('beforeinput')); el.value += ch; el.dispatchEvent(event('input')); } }
function setTo(el, text) { el.dispatchEvent(event('beforeinput')); el.value = text; el.dispatchEvent(event('input')); }

(async () => {
  /* ---------- unsaved, or not ---------- */
  {
    const { doc, run } = station('<div class="term"><div class="term-body"><textarea id="t"></textarea><textarea id="saved">Old words</textarea><input type="password" id="p"></div></div>');
    const w = doc.querySelector('.term'), t = doc.querySelector('#t'), saved = doc.querySelector('#saved'), p = doc.querySelector('#p');
    p.type = 'password'; for (const x of [t, saved, p]) x.defaultValue = x.value;
    const { dirty } = run(WORDS + 'const w = $(".term");\n' + FIELD, '{ dirty: () => windowDirty(w) }');
    A.ok(!dirty(), 'an untouched window is clean');
    type(t, 'Buy milk'); A.ok(dirty(), 'typed words are unsaved');
    t.value = '';   // ADD sent them and emptied the field itself: no input event
    A.ok(!dirty(), 'sent and emptied by its own form: nothing is unsaved');
    type(t, 'Next'); A.ok(dirty(), 'the next words are unsaved again');
    setTo(t, ''); A.ok(!dirty(), 'typed and taken out again: nothing is unsaved');
    setTo(saved, ''); A.ok(dirty(), 'saved words the person emptied are a change');
    setTo(saved, 'Old words'); A.ok(!dirty(), 'and typing them back is none');
    type(p, 'k'); A.ok(dirty(), 'a key half typed is unsaved');
  }

  /* ---------- a limit typed on USAGE or under RUNTIME LIMITS (st-system-11): the page marks its own number fields ---------- */
  {
    const { doc, run } = station('<div class="term"><div id="budget-form"><input id="bg-perRun" value="25"></div><div id="adv-form"><input class="adv-in" id="adv-maxIters" value="0"></div><input id="other" value="1"></div>');
    const cap = doc.querySelector('#bg-perRun'), iter = doc.querySelector('#adv-maxIters');
    cap.addEventListener('input', () => { cap.dataset.dirty = '1'; });
    const { dirty } = run(WORDS + 'const w = $(".term"), form = $("#adv-form");\n' + between("form.addEventListener('input', ev => { if (ev.target.classList.contains('adv-in'))", '   // unsaved work: windowDirty') + '\n' + FIELD, '{ dirty: () => windowDirty(w) }');
    A.ok(!dirty(), 'untouched limits are clean');
    setTo(cap, '7'); A.ok(dirty(), 'a spending limit typed and not saved is unsaved work');
    setTo(cap, '25'); A.ok(!dirty(), 'typed back to the limit in force: nothing to lose');
    setTo(iter, '50'); A.ok(dirty(), 'so is a runtime limit');
    setTo(iter, '0'); A.ok(!dirty(), 'and typed back it is none');
  }

  /* ---------- an agent deleted elsewhere takes its own editor along, not the one being typed in ---------- */
  {
    const crew = [{ id: 'nova' }, { id: 'vesper' }, { id: 'rhea' }], gone = between('    if (present.length) { const there', '    if (!present.length)');
    const { ctx, run } = station('<div class="term"></div>', { agEdit: {}, agEditBase: {} });
    const S = run(WORDS + 'typing.agents = new Map(); const pass = () => {' + gone + '};', '{ typing, pass }');
    S.typing.agents.set('style:rhea', { was: '', text: '' });   // RHEA was only looked at
    S.typing.agents.set('file:vesper:purpose', { was: '', text: 'Half a sentence' }); ctx.agEdit.purpose = true; ctx.agEditBase.purpose = { id: 'vesper', text: '' };
    ctx.present = crew.slice(0, 2); S.pass();
    A.eq([Object.keys(ctx.agEdit), [...S.typing.agents.keys()]], [['purpose'], ['file:vesper:purpose']], 'RHEA is deleted: the editor open on VESPER stays, with its words');
    ctx.agEdit.__name = true; ctx.agEditBase.__name = { id: 'vesper' }; ctx.present = crew.slice(0, 1); S.pass();
    A.eq([ctx.agEdit, S.typing.agents.size], [{}, 0], 'VESPER is deleted: its editor and its open name field go');
  }

  /* ---------- the open editor of a memory ---------- */
  {
    const rec = (id, body, more) => Object.assign({ id, body, kind: 'fact', trust: .5, createdAt: 1 }, more);
    let answers = { records: [rec('m1', 'Likes tea'), rec('m2', 'Lives in Oslo')], declined: [], pending: [] }, broken = null, gates = {};
    const asked = [];
    const get = url => { asked.push(url); const what = /memory\/(\w+)\?agent=(\w+)/.exec(url), a = answers; if (broken === what[1]) return Promise.reject(Error('500'));
      const body = { [what[1]]: what[2] === 'nova' || what[1] !== 'records' ? a[what[1]] : [rec('x1', 'Pixel note')] }; return gates[what[2]] ? gates[what[2]].then(() => body) : Promise.resolve(body); };
    const { doc, ctx, run } = station('<div class="term"><span id="mc-count"></span><div id="mc-list"></div></div>', {
      Harness: { api: { get }, memoryPin: async () => ({ ok: true }), memoryEdit: async () => ({ ok: true }) }, MEM_KIND: {}, originChip: () => null, drawDeclined() {}, drawPending() {}, loadReflectionConfig: async () => true });
    const S = run(WORDS + ['sayUnread', 'loadMemoryCore', 'renderMemoryList', 'memCard', 'editMemCard'].map(n => functionSourceIn(ui, n)).join('\n'), '{ load: loadMemoryCore, dirty: () => windowDirty({ _typing: typing.agents }) }');
    const nova = { id: 'nova', name: 'NOVA' }, pixel = { id: 'pixel', name: 'PIXEL' }, list = () => doc.querySelector('#mc-list');
    const key = (word, i = 0) => list().querySelectorAll('button').filter(b => b.textContent === word)[i];
    S.load(nova); await tick();
    A.eq(list().querySelectorAll('.mc-rec').length, 2, 'the memories are listed');
    key('Edit').click();
    const words = () => (list().querySelector('.mc-edit') || {}).value;
    A.eq(words(), 'Likes tea', 'Edit opens on the saved words');
    setTo(list().querySelector('.mc-edit'), 'Likes green tea');
    key('Pin').click(); await tick(5);
    A.eq(words(), 'Likes green tea', 'pinning the other memory keeps what is being typed');
    S.load(nova); await tick();
    A.eq(words(), 'Likes green tea', 'so does a station event that draws the list again');
    answers = Object.assign({}, answers, { records: [answers.records[1]] }); S.load(nova); await tick();
    A.ok(words() === 'Likes green tea' && !key('Save') && /no longer saved/.test(list().textContent), 'a memory forgotten elsewhere keeps the words on the page and says why they cannot be saved');
    key('Cancel').click(); await tick();
    A.eq(words(), undefined, 'Cancel is the end of it');
    key('Edit').click(); setTo(list().querySelector('.mc-edit'), 'Lives in Bergen'); key('Save').click(); await tick(5);
    A.eq(words(), undefined, 'and so is Save');

    // the station does not answer
    broken = 'records'; list().innerHTML = ''; S.load(nova); await tick();
    A.ok(/Could not read what NOVA remembers\./.test(list().textContent) && !/NO MEMORIES YET/.test(list().textContent), 'a list that could not be read is not called empty');
    A.ok(key('TRY AGAIN'), 'and can be asked again');
    broken = null; key('TRY AGAIN').click(); await tick();
    A.ok(list().querySelectorAll('.mc-rec').length === 1 && !key('TRY AGAIN'), 'the second try draws it');
    broken = 'pending'; S.load(nova); await tick();
    A.ok(list().querySelectorAll('.mc-rec').length === 1 && /Part of this page could not be read\./.test(list().textContent), 'one part missing is said, and the memories stay');
    broken = null;

    // another agent is picked while the first answer is on its way
    let late; gates.nova = new Promise(r => { late = r; });
    S.load(nova); S.load(pixel); await tick();
    A.ok(/Pixel note/.test(list().textContent), 'the second agent is drawn');
    late(); await tick(5);
    A.ok(/Pixel note/.test(list().textContent) && !/Oslo/.test(list().textContent), 'the first agent\'s late answer does not land on this page');
  }

  /* ---------- the details on YOU ---------- */
  {
    const saved = [];
    const { ctx, run } = station('', { Dossier, CDS: () => ({ upsert: (dim, b) => saved.push(b.text) }), rerender() {} });
    const Y = run(WORDS + between('  const cdTextMax = ', '\n  // QUEST LOG'), '{ add: cdAddRow, edit: cdEdit }');
    const row = Y.add('goals'); row.children[0].click();
    const ta = () => row.querySelector('textarea'), chip = i => row.querySelectorAll('.cd-starter')[i], key = w => row.querySelectorAll('button').filter(b => b.textContent === w)[0];
    chip(0).click(); A.eq(ta().value, 'Right now I’m trying to ', 'a starter fills the empty field');
    key('Save').click(); A.ok(saved.length === 0 && /Finish the sentence/.test(ctx.notes.join()), 'a starter nobody finished is not saved, and the reason is said');
    chip(1).click(); A.eq(ta().value, 'This quarter I want to ', 'another starter takes the place of the bare one');
    setTo(ta(), 'This quarter I want to ship'); chip(0).click();
    A.eq(ta().value, 'This quarter I want to ship\nRight now I’m trying to ', 'typed words stay: the starter goes under them');
    const again = Y.add('goals');
    A.eq(again.querySelector('textarea').value, ta().value, 'the page drawn again takes the unfinished words back');
    setTo(ta(), 'Ship it'); key('Save').click(); A.eq(saved, ['Ship it'], 'finished words are saved');
    A.ok(!Y.add('goals').querySelector('textarea'), 'and the editor is gone with them');
  }

  /* ---------- a starter alone is nothing typed; what is gone takes its unsaved mark along (review of 12-24) ---------- */
  {
    let details = [{ id: 'b1', text: 'Sell bread', source: 'commander' }];
    const ds = { summary: () => ({ familiarity: 0 }), dims: () => [{ key: 'people' }, { key: 'goals' }], beliefs: dim => dim === 'goals' ? details : [] };
    const noop = () => {}, agEdit = { purpose: true }, agEditBase = { purpose: { id: 'atlas', text: 'Charts' } };
    const { doc, ctx, run } = station('<div class="term"><div id="body"></div></div>', { Dossier, CDS: () => ds, rerender: noop, navigateWork: noop, agEdit, agEditBase: { purpose: { id: 'atlas', text: 'Charts' } }, activity: () => '', lanes: [], agSkillsPage: noop,
      mountConsole: () => doc.createElement('div'), wireHead: noop, wireConfig: noop, loadEffectiveAccess: noop, wireMemoryLive: noop, loadMemoryCore: noop, loadPractice: noop, drawPortrait: noop });
    const Y = run('const w = $(".term");\n' + FIELD + WORDS + between('  const cdTextMax = ', '\n  // QUEST LOG') + functionSourceIn(ui, 'buildAgents') + '\n' + functionSourceIn(ui, 'buildCommander'),
      '{ add: cdAddRow, edit: cdEdit, hold: holdTyping, agents: buildAgents, you: buildCommander, dirty: k => { w._typing = typing[k]; return windowDirty(w); } }');
    const draw = (fn) => { try { fn(doc.querySelector('#body')); } catch (_) { /* the rest of the page is not this test's */ } };
    const row = doc.querySelector('.term').appendChild(Y.add('people')); row.children[0].click();
    row.querySelector('textarea').defaultValue = '';
    const ta = row.querySelector('textarea'), chip = row.querySelectorAll('.cd-starter')[1];
    chip.click();
    A.ok(ta.value.trim() && !Y.dirty('commander'), 'a starter that was only pressed ("I work with") is not unsaved');
    setTo(ta, ta.value + 'Ann'); A.ok(Y.dirty('commander'), 'the words after it are');
    setTo(ta, ''); A.ok(!Y.dirty('commander'), 'an empty field is not');

    const field = v => Object.assign(doc.createElement('textarea'), { value: v });
    const goal = field('Sell bread'); Y.hold('commander', 'goals:b1', goal); setTo(goal, 'Sell bread by June');
    draw(Y.you); A.ok(Y.dirty('commander'), 'a detail being changed is unsaved, also when YOU is drawn again');
    details = []; draw(Y.you);
    row.remove();
    A.ok(!Y.dirty('commander'), 'the detail was removed elsewhere: nothing is called unsaved any more');

    ctx.present = [{ id: 'nova', name: 'NOVA' }, { id: 'atlas', name: 'ATLAS' }];
    const file = field('Charts'); Y.hold('agents', 'file:atlas:purpose', file); setTo(file, 'Charts and maps');
    const mem = field('Tea'); Y.hold('agents', 'mem:nova:m1', mem); setTo(mem, 'Green tea');
    draw(Y.agents); A.ok(Y.dirty('agents') && agEdit.purpose, 'both agents are there: both are kept');
    ctx.present = [{ id: 'nova', name: 'NOVA' }]; draw(Y.agents);
    A.ok(Y.dirty('agents'), 'ATLAS is deleted: what is typed on NOVA is still unsaved');
    A.ok(!agEdit.purpose, 'and its open editor does not open on the next agent');
    setTo(mem, 'Tea'); A.ok(!Y.dirty('agents'), 'ATLAS left no unsaved mark behind');
  }

  /* ---------- wiring ---------- */
  A.ok(/body\.querySelectorAll\('\.cf-acts \[data-save\]'\)\.forEach\(b => holdTyping\('agents', fileId\(b\.dataset\.save\)/.test(ui), 'the instruction files on CONFIG are held the same way');
  A.ok(/w\._typing = typing\[key\] = new Map\(\);/.test(ui), 'a window starts with nothing held, and closing it asks what is');
  A.report('apps-typed-words.test');
})().catch(e => { console.error(e); process.exit(1); });
