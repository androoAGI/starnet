/* node test/screen-words.test.js — ONE WORD FOR ONE THING, on every screen a person reads (0.17.0, 12-24).

   A schedule is called a schedule, never a "routine" (Andrew, 12-10); a chat is a chat, never a "workstream"; the page is SYSTEM › UPDATES,
   never an "Update Center"; and an approval that ends with the run says "task", never "session" (the station drops it when the run ends:
   sidecar/index.js grantsSession). Read here: the string literals of the page, the phone page and the terminal, the HTML of both pages, the
   slash catalog, the station's confirmation dialogs and the one-line results a tool row shows.

   Not read here: ids, event and route names (a literal without a space in it), comments, and the texts a MODEL is sent (they keep their
   words, so the prompt recordings do not move). A literal that only looks like screen text is named below with its reader. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const { decomment } = require('./helpers/decomment.js');
const S = require('./helpers/source.js');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const walk = dir => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(dir + '/' + e.name) : /\.js$/.test(e.name) ? [dir + '/' + e.name] : []);
const literals = src => { const out = []; decomment(src, (a, b) => out.push(src.slice(a, b))); return out; };
// what is left of a literal once its tags, selectors and commands are out
const said = s => s.replace(/<[^>]*>?/g, ' ').replace(/[#.][\w-]+/g, ' ').replace(/\/(?:routines?|cron)\b/g, ' ');

const SCREENS = [...walk('frontend/app'), ...walk('frontend/js'), 'relay/app/app.js', ...walk('bin')]
  .filter(f => !/^frontend\/app\/recipe-catalog\//.test(f));   // the job texts an agent is given
A.ok(SCREENS.length > 150 && SCREENS.includes('frontend/app/chat.js') && SCREENS.includes('bin/lib/tui.js'), 'the page, the phone page and the terminal are read: ' + SCREENS.length + ' files');

const EXCEPT = [
  ['frontend/app/voice-live.js', 'no workstreams are readable yet', 'told to the voice model'],
  ['frontend/app/autosessions.js', '— routine ran, nothing to report —', 'the quiet mark 0.16 and older saved: recognised, never written'],
  ['frontend/app/onboarding.js', 'A trip, a routine, or something else', "a person's own routine, not a schedule"],
  ['frontend/app/places.js', 'routines: any job on a schedule', 'the manual a model reads (sidecar/manual.js)'],
  ['frontend/app/places.js', 'the form for a new scheduled routine', 'the manual a model reads'],
  ['frontend/app/personas.js', 'perform a comic routine', 'a persona a model is given'],
  ['frontend/app/wakemind.js', 'Do not infer an identity, routine', 'an instruction to a model'],
  ['frontend/app/wakemind.js', 'assume routines, accounts or tools', 'an instruction to a model'],
];
const used = new Set();
const excepted = (f, s) => EXCEPT.some((e, i) => e[0] === f && s.includes(e[1]) && used.add(i));
function found(rx) {
  const hits = [];
  for (const f of SCREENS) for (const s of literals(read(f))) { const w = said(s); if (/\S\s+\S/.test(w.trim()) && rx.test(w) && !excepted(f, s)) hits.push(f + ': ' + s.trim().slice(0, 90)); }
  for (const f of ['frontend/index.html', 'relay/app/index.html']) {
    const w = read(f).replace(/<!--[\s\S]*?-->|<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ');
    for (const m of w.matchAll(/>([^<]+)<|(?:title|data-tip|aria-label|placeholder)="([^"]*)"/g)) if (rx.test(m[1] || m[2] || '')) hits.push(f + ': ' + (m[1] || m[2]).trim().slice(0, 90));
  }
  return hits;
}

A.eq(found(/\bworkstreams?\b/i), [], 'no screen says "workstream": a chat is a chat');
A.eq(found(/\broutines?\b(?!\s+approvals?\b)/i), [], 'no screen calls a schedule a "routine" ("routine approvals" are the everyday ones, another word)');
A.eq(found(/\bupdate cent(?:er|re)\b/i), [], 'no screen names an "Update Center": the page is SYSTEM › UPDATES');
A.eq(found(/\bvunknown\b/i), [], 'no screen shows a version "vunknown"');
A.eq(EXCEPT.filter((e, i) => !used.has(i)).map(e => e[1]), [], 'every exception named above is still there');
// a label of one word is seen by the check above only inside a longer literal, so the known ones are named
for (const [f, label] of [['frontend/app/widgets.js', "lbl: 'ROUTINES'"], ['frontend/app/hudmode.js', "'ROUTINE'"], ['bin/lib/tui.js', "strip: 'ROUTINES'"], ['relay/app/app.js', "section('Routines')"], ['frontend/app/stationui.js', "|| 'workstream')"]])
  A.ok(!read(f).includes(label), f + ' no longer shows the label ' + label);

// ---- the slash catalog (the page's menu, /help and the messaging channels read it) ----
{
  const Slash = require('../sidecar/slash.js');
  const src = read('sidecar/slash.js');
  const texts = [...src.matchAll(/\b(?:desc|description):\s*(['"])((?:\\.|(?!\1).)*)\1/g)].map(m => m[2]);
  A.ok(Slash && texts.length > 40, 'the catalog is read: ' + texts.length + ' descriptions');
  A.eq(texts.filter(t => /\bworkstreams?\b|\broutines?\b/i.test(t)), [], 'no command description says "workstream" or "routine"');
}

// ---- a tool row's one line (summary) and the station's own dialogs ----
{
  const summaries = walk('sidecar/tools/builtin').flatMap(f => decomment(read(f)).split('\n').filter(l => /\bsummary:/.test(l)).map(l => f + ': ' + l.slice(l.indexOf('summary:')).trim()));
  A.ok(summaries.length > 100, 'the tool rows are read: ' + summaries.length);
  A.eq(summaries.filter(l => literals(l).some(s => /\s/.test(s) && /\bworkstreams?(?:\(s\))?\b|\broutines?\b/i.test(s))), [], 'no tool row says "workstream" or "routine"');

  const dialogs = S.sidecarFunctionSource('deskConfirmWords') || S.readSidecarIndex().slice(S.readSidecarIndex().indexOf("case 'consent-session':") - 9000, S.readSidecarIndex().indexOf("case 'routine-grants':") + 1200);
  A.ok(/case 'consent-session'/.test(dialogs) && /case 'routine-grants'/.test(dialogs), 'the confirmation dialogs are read');
  const words = literals(decomment(dialogs)).filter(s => /\s/.test(s.trim()));
  A.eq(words.filter(s => /\broutines?\b(?!\s+approvals?\b)/i.test(s)), [], 'no confirmation calls a schedule a "routine"');
}

// ---- what the station itself says: the reason under a suggestion, and the answer when a schedule is already there ----
{
  const why = decomment(read('sidecar/nightfocus.js')) + '\n' + S.readSidecarIndex().split('\n').filter(l => /b\.duplicate\) return \{ ok: false/.test(l)).join('\n');
  A.ok(/you asked for this /.test(why) && /a similar schedule already exists/.test(why), 'both are read');
  A.eq(literals(why).filter(s => /\s/.test(s.trim()) && /\broutines?\b/i.test(s)), [], 'neither calls a schedule a "routine"');
}

// ---- "for this task": what the station keeps until the run ends is never promised for the session ----
{
  const PROMISE = /\b(?:approved?|allow(?:ed)?)\b[^.;]{0,24}\bfor (?:this|the) session\b|without asking[^.;]{0,24}(?:until|for)[^.;]{0,16}\bsession\b/i;
  const files = [...SCREENS, 'sidecar/acp/core.js', 'sidecar/remote/approvals.js'];
  A.eq(files.flatMap(f => literals(read(f)).filter(s => PROMISE.test(s)).map(s => f + ': ' + s.slice(0, 90))), [], 'no answer to an ask says "for this session"');
  A.eq(literals(decomment(S.readSidecarIndex())).filter(s => PROMISE.test(s) || /^\s*without asking, for the rest of this session/.test(s)), [], '…nor does the dialog that confirms it');
  const chat = read('frontend/app/chat.js');
  A.ok(chat.includes("mk('This task', 'session', '', '✓ approved for this task (this exact command)'"), 'the key on the card says "This task", the word the phone page uses');
  A.ok(read('relay/app/app.js').includes('"This task" lets it do this again until the task ends.'), 'the phone page says the same');
  // what makes it true: the grants of a run go when the run ends
  A.ok(/const grantsSession = new Map\(\);\s*\/\/ runId -> /.test(S.readSidecarIndex()) && (S.readSidecarIndex().match(/grantsSession\.delete\((?:runId|rid)\)/g) || []).length >= 4, 'the station drops these grants with the run');
}

A.report('screen-words.test');
