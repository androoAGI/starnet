'use strict';
/* test/apps-doors.test.js — a link in the Apps windows opens the place it names, in front, and an open question ends (12-24).
   Taken from stationui.js as it is and run on the small DOM of test/helpers/page-dom.js. Sizes are set by hand here; where
   things land on the glass is seen in the app. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./_assert.js');
const { page } = require('./helpers/page-dom.js');
const { functionSourceIn } = require('./helpers/source.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const ui = read('frontend/app/stationui.js');
const fn = (...names) => names.map(n => { const s = functionSourceIn(ui, n); A.ok(s, 'can lift ' + n); return s; }).join('\n');
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));
const term = (id, body) => '<div class="term" id="' + id + '" tabindex="-1">' + (body || '') + '</div>';

function desk(html, extra) {
  const doc = page(html).document;
  let z = 10; const did = [];
  const ctx = vm.createContext(Object.assign({ document: doc, console, setTimeout, clearTimeout, CSS: { escape: s => String(s) }, did, $: s => doc.querySelector(s),
    open: {}, suspended: {}, consoleSection: {}, typing: {}, TERM_ALIAS: {}, SECTION_ALIAS: {}, BUILDERS: {}, WORK_LABELS: {}, workTrail: [],
    U: { zTop: () => ++z }, esc: String, sfx() {}, notify: t => did.push('says ' + t), syncBB() {}, syncFamilyTabs() {}, familyOf: () => '', windowDirty: () => false,
    rerender: (k, swap) => did.push('draws ' + k + (swap === false ? ' and keeps the fields' : '')), resumeTerm(k) { delete ctx.suspended[k]; did.push('resumes ' + k); },
    suspendTerm(k) { ctx.suspended[k] = true; }, closeTerm(k) { did.push('closes ' + k); if (ctx.open[k]) ctx.open[k].remove(); delete ctx.open[k]; }, swapInPlace: (s, f) => f(),
    toggleTerm(k) { const w = doc.createElement('div'); w.className = 'term'; w.innerHTML = '<div class="term-head"></div>'; w.style.zIndex = ++z; doc.body.appendChild(w); ctx.open[k] = w; did.push('opens ' + k); },
    mkEl: (tag, cls, inner) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (inner != null) e.innerHTML = inner; return e; } }, extra));
  return { doc, ctx, did, run: (src, out) => vm.runInContext('(() => {' + src + '\nreturn ' + out + ';})()', ctx) };
}

(async () => {
  /* ---------- a door to a window that stands behind another ---------- */
  {
    const { doc, ctx, run, did } = desk(term('set', '<input id="in">') + term('auto', '<button id="key">CHANGE</button>'));
    const set = doc.querySelector('#set'), auto = doc.querySelector('#auto');
    set.style.zIndex = 3; auto.style.zIndex = 5; Object.assign(ctx.open, { settings: set, automation: auto }); ctx.BUILDERS.settings = []; doc.querySelector('#key').focus();
    const openTerm = run(fn('openTerm', 'revealInTerm', 'topIn'), 'openTerm');
    openTerm('settings', 'autonomy');
    A.ok(+set.style.zIndex > +auto.style.zIndex, 'the window it opens comes to the front');
    A.ok(doc.activeElement === set, 'and has the keyboard');
    A.eq([ctx.consoleSection.settings, did.join()], ['autonomy', 'draws settings'], 'on the page the door names');
    doc.querySelector('#in').focus(); openTerm('settings', 'usage');
    A.ok(doc.activeElement.id === 'in', 'a field in it that is being typed in keeps the keyboard');
    ctx.windowDirty = () => true; set.classList.add('console'); openTerm('settings', 'autonomy');
    A.ok(did.pop() === 'draws settings and keeps the fields', 'typed words go along to the other page');
  }

  /* ---------- a card inside shut folds, that is drawn late ---------- */
  {
    const { doc, ctx, run } = desk('<div class="term" id="w"><div class="con-pane"></div></div>');
    const w = doc.querySelector('#w'), pane = doc.querySelector('.con-pane'); ctx.open.agents = w; ctx.consoleSection.agents = 'config';
    const reveal = run(fn('revealInTerm', 'topIn'), 'revealInTerm');
    const draw = () => { pane.innerHTML = '<details id="a"><details id="b"><div id="card"><input id="host"></div></details></details>'; const c = doc.querySelector('#card'); c.offsetHeight = 40; c.offsetTop = 300; c.offsetParent = pane; doc.querySelector('#host').offsetHeight = 20; doc.querySelector('#host').offsetTop = 310; doc.querySelector('#host').offsetParent = pane; };
    reveal('agents', '#card', 'cf-jumped'); await tick(80); draw(); await tick(150);
    A.ok(doc.querySelector('#a').open && doc.querySelector('#b').open, 'every fold around it is opened');
    A.eq(pane.scrollTop, 292, 'the page stands on it');
    A.ok(doc.querySelector('#card').classList.contains('cf-jumped'), 'and it is marked');
    await tick(1500); A.ok(!doc.querySelector('#card').classList.contains('cf-jumped'), 'for a moment');
    reveal('agents', '#host'); await tick(60); A.eq(doc.activeElement.id, 'host', 'a field gets the keyboard');
    // the person goes to another page while the list is still being read: nothing pulls them back
    pane.innerHTML = ''; pane.scrollTop = 0; reveal('agents', '#card'); await tick(80); ctx.consoleSection.agents = 'brief'; draw(); await tick(200);
    A.ok(!doc.querySelector('#a').open && pane.scrollTop === 0, 'a person who went on by hand is left alone');
  }

  /* ---------- the bell steps aside for what it opened ---------- */
  {
    const { doc, ctx, run, did } = desk(term('bell') + term('goals'), { toast() {} });
    const bell = doc.querySelector('#bell'), goals = doc.querySelector('#goals');
    bell.style.zIndex = 8; goals.style.zIndex = 9; Object.assign(ctx.open, { notifs: bell, automation: goals });
    const B = run(fn('bellAside', 'goToNotif'), '{ bellAside, goToNotif }');
    B.bellAside(); A.ok(!ctx.open.notifs && doc.activeElement === goals, 'the bell closes and the opened window has the keyboard');
    ctx.open.notifs = bell; doc.body.appendChild(bell); bell.style.zIndex = 12; did.length = 0; B.bellAside();
    A.ok(ctx.open.notifs === bell && !did.length, 'when nothing came in front of it, it stays');
    ctx.openTerm = (k, s) => { did.push(k + '/' + s); goals.style.zIndex = 20; }; did.length = 0;
    A.ok(B.goToNotif({ term: 'automation', section: 'loops' }) && !ctx.open.notifs, 'a stored note that names a window does the same');
    A.eq(did, ['automation/loops', 'closes notifs'], 'first the window, then the bell');
    const tray = require('../frontend/app/easy-play.js');
    let click, talks = 0, windows = 0, answer;
    const link = { dataset: { nyKey: 'loop:1' }, addEventListener(name, f) { if (name === 'click') click = f; } };
    tray.mountNotifInbox({ querySelector: () => null, querySelectorAll: sel => sel === '.nf.nf-live.nf-door' ? [link] : [] },
      { view: 'all', live: [], history: [], sfx() {}, NY: { openKey: () => answer }, onConversation() { talks++; }, onWindow() { windows++; } });
    answer = { conversation: false }; click(); A.eq([talks, windows], [0, 1], 'a goal\'s results open a window: the bell is asked to step aside');
    answer = { conversation: true }; click(); A.eq([talks, windows], [1, 1], 'a chat keeps its own way back');
    answer = false; click(); A.eq([talks, windows], [1, 1], 'a row that opened nothing leaves the bell');
    A.ok(/onWindow: bellAside,/.test(ui), 'stationui gives the bell that answer');
  }

  /* ---------- ‹ WORK ---------- */
  {
    const { doc, ctx, run, did } = desk('', { WorkflowsWindow: { openHome() { did.push('home'); ctx.toggleTerm('workflows'); }, returned() { did.push('returned'); } } });
    Object.assign(ctx.BUILDERS, { workflows: [], tasks: [], deliverables: [] }); Object.assign(ctx.WORK_LABELS, { workflows: 'WORK' });
    const go = run(fn('navigateWork', 'openTerm'), 'navigateWork');
    ctx.toggleTerm('workflows'); go('workflows', 'tasks'); did.length = 0;
    doc.querySelector('.work-back').click();
    A.ok(!did.includes('home') && did.includes('returned') && !ctx.suspended.workflows, 'Work stood behind: it comes back as it was left');
    go('workflows', 'tasks'); ctx.closeTerm('workflows'); did.length = 0;
    ctx.open.tasks.querySelector('.work-back').click();
    A.ok(did.includes('home') && ctx.open.workflows, 'Work was closed: the key opens its home page');
    did.length = 0; ctx.closeTerm('workflows'); go('deliverables', 'workflows');
    A.ok(!did.includes('home') && ctx.open.workflows, 'a road that opens one workflow (an OUTBOX) is not sent home');
  }

  /* ---------- REMOTE SSH: the place where the other computer is entered ---------- */
  {
    const permCrewOpen = new Set(), permExactOpen = new Set();
    const { ctx, run, did } = desk('', { permCrewOpen, permExactOpen, openTerm: (k, s) => did.push(k + '/' + s), revealInTerm: (k, a) => did.push(a) });
    const R = run(fn('openRemoteTarget', 'sandboxChip'), '{ openRemoteTarget, sandboxChip }');
    R.openRemoteTarget('nova');
    A.eq(did, ['settings/permissions', '.exec-ssh[data-exec-agent="nova"] [data-ssh-host]'], 'the key opens SETTINGS, PERMISSIONS on that agent\'s field');
    A.ok(permCrewOpen.has('nova') && permExactOpen.has('nova'), 'with its row and More options open');
    const box = R.sandboxChip({ environment: { backendMatched: false, requestedBackend: 'ssh', refusing: false, mismatchReason: 'No answer' } });
    A.ok(/Enter the other computer under More options in SETTINGS › PERMISSIONS/.test(box) && !/below/.test(box), 'the red box names the place; nothing is "below"');
    A.ok(/'ENTER THE OTHER COMPUTER'/.test(ui) || /ENTER THE OTHER COMPUTER<\/button>/.test(ui), 'and carries the key');
    A.ok(/id === 'remote-ssh' && remoteSet === false/.test(ui), 'choosing REMOTE SSH without another computer opens the field instead of failing');
  }

  /* ---------- questions end ---------- */
  {
    const { doc, ctx } = desk('<button id="c" class="arm">SURE?</button>', { ArmConfirm: { DEFAULT_TIMEOUT: 60 } });
    const src = /const askOn = .*;/.exec(ui); A.ok(src, 'can lift askOn');
    const askOn = vm.runInContext('(() => {' + src[0] + ' return askOn;})()', ctx), chip = doc.querySelector('#c');
    let ends = 0; const end = () => { ends++; chip.classList.remove('arm'); };
    askOn(chip, end); await tick(30); A.eq(ends, 0, 'an open question waits'); await tick(60); A.eq(ends, 1, 'and ends by itself');
    chip.classList.add('arm'); askOn(chip, end); chip.classList.remove('arm'); await tick(90); A.eq(ends, 1, 'an answered one is not ended twice');
    const asks = ui.match(/askOn\((chip|c), \w+\)/g) || [];
    A.ok(asks.length >= 3, 'UNHINGED, files beyond projects and FULL ACCESS all end (' + asks.length + ')');
    A.eq(require('../frontend/app/armconfirm.js').DEFAULT_TIMEOUT, 4000, 'after the four seconds of every other question');
  }

  /* ---------- words that name real places, and what the glass must show ---------- */
  {
    A.ok(!/Set this agent to ASK in its dossier/.test(ui + read('frontend/app/easy-dossier.js')), 'the dossier does not send people to the dossier');
    const { run } = desk('', { present: [{ id: 'agent', name: 'ULTRON' }] });
    const crewName = run(fn('crewName'), 'crewName');
    A.eq([crewName('agent'), crewName('gone')], ['ULTRON', 'this agent'], 'an agent is called by its name, never by its inside id');
    A.ok(/'Only this agent: just ' \+ crewName\(agentId\)/.test(ui), 'also where a learned skill is shared');
    A.ok(/lastreport: \['autonomy', '#ns-report-btn'\]/.test(ui) && /openTerm\('settings', 'lastreport'\)/.test(read('frontend/app/nightnudge.js')), 'the note about drafts opens LAST REPORT, not the top of AUTONOMY');
    const app = read('frontend/css/app-windows.css'), nav = read('frontend/css/station-navigation.css'), set = read('frontend/css/settings.css');
    A.ok(/\.term-unsaved-bar[^{]*\{[^}]*z-index: 8/.test(app), 'the unsaved bar lies over the page, not behind it');
    // a list that kept 184px pushed CONFIG (and at the largest text every tab) out of sight; 17vh is what the list had before
    A.ok(/\.agent-dossier \.con-rail-top \{ flex: 0 1000 auto;[^}]*min-height: min\(84px, 17vh\); \}/.test(nav) && !/\.con-rail-top[^{]*nth-child[^{]*\{ min-height/.test(nav), 'the agent list takes what is free and gives way before the tabs do, down to two rows');
    A.ok(/\.prov-fold-names \{ letter-spacing: 0; overflow-wrap: break-word; \}/.test(set), 'SUBSCRIPTIONS stays one word at the largest text');
  }
  A.report('apps-doors.test');
})().catch(e => { console.error(e); process.exit(1); });
