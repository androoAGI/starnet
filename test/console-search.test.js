'use strict';
/* test/console-search.test.js — the search box of the agent window, SETTINGS and ABILITIES finds every card and heading a
   person can read (12-24). It looked at a fixed list of row classes, so "purpose", "personality", "instructions" and
   "delete" found nothing in the agent window while they stood on the screen. consolesearch.js runs here for real on the
   small DOM of test/helpers/page-dom.js; how it looks is seen in the app. */
const fs = require('node:fs');
const path = require('node:path');
const A = require('./_assert.js');
const { page } = require('./helpers/page-dom.js');
const CS = require('../frontend/app/consolesearch.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const ui = read('frontend/app/stationui.js');

const pane = body => page('<div class="con-pane"><section class="con-sec"><div class="con-sec-body">' + body + '</div></section></div>').document.querySelector('.con-sec');
const AGENT = { label: 'CONFIG', trim: true };
const shown = el => { for (let x = el; x && x.classList; x = x.parentElement) if (x.classList.contains('con-miss')) return false; return true; };

/* ---------- a shut card, its second line, a heading, a memory ---------- */
{
  const p = pane(
    '<details class="cf-group" id="g1"><summary><span class="cf-group-title">PURPOSE</span><span class="cf-group-summary">Finds openings</span></summary><div class="cf-group-body"><div class="cf" id="f1">identity.md</div></div></details>' +
    '<details class="cf-group" id="g2"><summary><span class="cf-group-title">PERSONALITY</span><span class="cf-group-summary">Blunt</span></summary><div class="cf-group-body"><div class="cf" id="f2">Fine-tune the tone</div></div></details>' +
    '<div class="ag-foot-row" id="del"><button>DELETE AGENT</button></div>');
  const $ = s => p.querySelector(s);
  const g1 = $('#g1'), g2 = $('#g2');
  g2.open = true;   // the person had this one open
  A.ok(CS.mark(p, 'purpose', AGENT), 'the title of a shut card is found');
  A.ok(g1.open === true, 'and the card is opened');
  A.ok(shown($('#f1')) && !shown(g2) && !shown($('#del')), 'what is in it is shown, the other cards are not');
  A.ok(CS.mark(p, 'Blunt', AGENT) && !g1.open, 'the second line of a card is found, and the fold the last word opened is shut again');
  A.ok(CS.mark(p, 'tone', AGENT) && shown($('#f2')), 'words inside a card are found');
  A.ok(CS.mark(p, 'delete', AGENT) && shown($('#del')), 'so is a row outside every card');
  A.ok(!CS.mark(p, 'zzqx', AGENT), 'a word that is nowhere is found nowhere');
  CS.mark(p, 'purpose', AGENT); A.ok(g1.open, 'found once more');
  CS.clear(p);
  A.ok(!g1.open && g2.open === true && !p.querySelector('.con-hit') && !p.querySelector('.con-miss'), 'afterwards every fold is as the person left it and nothing is marked');
}

/* ---------- a card in EDIT stays; a field that always stands in a fold of a card is no EDIT ---------- */
{
  const p = pane('<div class="cf cf-on" id="edit"><textarea class="cf-ta"></textarea></div><details class="cf-group" id="g"><summary>MEMORY</summary><div class="mc-row" id="mem"><textarea class="cf-ta mc-edit"></textarea></div></details>' +
    '<div class="sk-card" id="prop"><b>Tidy invoices</b><details><summary>Register task checks (JSON)</summary><textarea class="cf-ta mc-edit"></textarea></details></div>'), $ = s => p.querySelector(s);
  CS.mark(p, 'zzqx', AGENT);
  A.eq([shown($('#edit')), shown($('#mem')), shown($('#prop'))], [true, true, false], 'what you are writing stays in sight, also in a card of its own; a proposal is no hit for a word it does not hold');
  const only = pane('<div class="sk-card"><b>Tidy invoices</b><details><summary>Register task checks (JSON)</summary><textarea class="cf-ta mc-edit"></textarea></details></div>');
  A.eq([CS.mark(only, 'zzqx', AGENT), CS.mark(only, 'invoices', AGENT), CS.mark(only, 'task checks', AGENT), CS.mark(only, 'zzqx', AGENT)], [false, true, true, false], 'with only a proposal on the page a word that is nowhere is found nowhere');
}

/* ---------- what is not on the screen is not found; words kept for the search are ---------- */
{
  const p = pane('<div class="set-row" hidden>secret row</div><select><option>secret choice</option></select><div class="cc-card" data-search="gdrive g suite">Google Workspace</div><div class="cc-card">Stripe</div>');
  A.ok(!CS.mark(p.querySelector('.con-sec-body').parentElement, 'secret choice', { label: 'X' }), 'a choice of a shut list is not on the screen');
  // A user could not connect Google Drive (07-28): "gdrive" found nothing while the Google Workspace card stood there
  A.ok(CS.mark(p, 'gdrive', { label: 'X' }), 'a platform card is found by the words kept for it');
  A.ok(shown(p.querySelectorAll('.cc-card')[0]) && !shown(p.querySelectorAll('.cc-card')[1]), 'and only that card');
  A.ok(CS.mark(p, 'stripe', { label: 'X' }), 'and by its own name');
  A.ok(CS.mark(p, 'overnight', { label: 'AUTONOMY', words: 'night shift, overnight' }) && shown(p.querySelectorAll('.cc-card')[1]), 'another name of the whole page shows the page');
}

/* ---------- the page goes to the card of that name, not to a memory that uses the word ---------- */
{
  const doc = page('<div id="host"><div class="mc-rec con-hit" id="m">After the rebuild follow the instructions</div><details><summary><span class="con-hit" id="t">INSTRUCTIONS</span></summary></details></div>').document;
  doc.querySelectorAll('.con-hit').forEach(e => { e.offsetHeight = 20; });
  A.eq(CS.first(doc.querySelector('#host'), 'instructions').id, 't', 'the card named so comes first');
  A.eq(CS.first(doc.querySelector('#host'), 'rebuild').id, 'm', 'without such a card the first place found');
  // "backup" went to FALLBACK MODELS (12-24): the word inside another one, and in the second line of a shut card, is no name
  const set = page('<div id="host"><div><button class="ez-head con-hit" id="fall"><span class="ez-name">FALLBACK MODELS</span><span class="ez-line">A backup if your AI fails</span></button></div><p class="set-about con-hit" id="p">Keep a backup</p>' +
    '<div><button class="ez-head con-hit" id="back"><span class="ez-name">STATION BACKUP</span><span class="ez-line">Save just your setup</span></button></div></div>').document;
  set.querySelectorAll('.con-hit').forEach(e => { e.offsetHeight = 20; });
  A.eq([CS.first(set.querySelector('#host'), 'backup').id, CS.first(set.querySelector('#host'), 'fallback').id], ['back', 'fall'], 'a card with the word in its name comes before one that only holds its letters');
}

/* ---------- wiring ---------- */
{
  const html = read('frontend/index.html'), app = read('frontend/css/app-windows.css');
  A.ok(html.indexOf('app/consolesearch.js') > 0 && html.indexOf('app/consolesearch.js') < html.indexOf('app/stationui.js'), 'the page loads it before the windows');
  A.ok(/ConsoleSearch\.mark\(pane, q, \{ label: sec\.label, words: sec\.search, trim: key === 'agents' \}\)/.test(ui) && /ConsoleSearch\.clear\(panes\[k\]\)/.test(ui), 'every console window searches with it');
  A.ok(/\.con-searching \.con-miss \{ display: none !important; \}/.test(app), 'what was not found is hidden, also where a card sets its own display');
  // a page that left SETTINGS is named with its door, not "Nothing in settings by that name"
  const moved = /moved: \[\{ words: '([^']*)', say: '([^']*)', go: 'ALERT SETTINGS', open: \(\) => (?:\{ )?openTerm\('notifs', 'alerts'\)/.exec(ui);
  A.ok(moved, 'SETTINGS names the bell for alerts');
  for (const w of ['notification', 'alerts', 'chime', 'sound']) A.ok(moved && moved[1].includes(w), w + ' leads to the bell');
  const about = id => (new RegExp("\\{ id: '" + id + "', label: '[^']*', search: '([^']*)'").exec(ui) || [])[1] || '';
  A.ok(/night shift/.test(about('autonomy')) && /spending limits/.test(about('budget')) && /live voice/.test(about('appearance')), 'pages that were renamed are found by their old names');
}

A.report('console-search.test');
