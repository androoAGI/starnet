/* test/starnet-door-names.test.js — every StarNet-credit message names a door that EXISTS.
   The SETTINGS console has no "PROVIDERS" section any more: the StarNet card, the STORE (+ ADD CREDITS) and
   the relink live on the AI & MODELS page (stationui.js section id 'providers', label 'AI & MODELS'). A prop
   refusal or a credential error that says "SETTINGS → PROVIDERS" sends the user hunting for a tab that is not
   there (spend-truth lane B5, 2026-10-08). The cloud is a fake fetch; nothing leaves the process.

   2026-12-22: the same holds for every other name the 0.17 menus retired. The last block reads every string of the app,
   the sidecar and the CLI, the README, INSTALL and the public docs, and refuses a retired place in any of them. */
'use strict';
const { readSidecarSource, sidecarSourceFiles } = require('./helpers/source');
const { strings } = require('./helpers/decomment.js');
const A = require('./_assert.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeUserProps } = require('../sidecar/userprops.js');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// the door the messages must name really exists: the AI & MODELS section is the providers pane
const station = read('frontend/app/stationui.js');
A.ok(/\{ id: 'providers', label: 'AI & MODELS'/.test(station), 'SETTINGS has an AI & MODELS section (the providers pane)');
/* the STORE is a string node OF the secProviders template (that whole const statement, up to the next declaration),
   and that template is what the AI & MODELS section builds: the structure, not a byte window, so a longer comment or
   another block inside the pane (the org P05 API KEYS service-key lines) never reads as "the STORE moved out". */
const provAt = station.indexOf('const secProviders =');
const provNext = /\n[ \t]*const [A-Za-z_$][\w$]* =/g;
provNext.lastIndex = provAt + 1;
const provEndM = provAt >= 0 ? provNext.exec(station) : null;
const secProvidersTpl = provEndM ? station.slice(provAt, provEndM.index) : '';
A.ok(secProvidersTpl.length > 0, 'the secProviders template is found as one const statement');
A.ok(/id="credits-buy">＋ ADD CREDITS/.test(station) && secProvidersTpl.includes(`'<div id="credits-store"></div>'`) &&
  /\{ id: 'providers', label: 'AI & MODELS'[^\n]*build: el => frag\(secProviders\(\) \+ secModels\)\(el\)/.test(station),
  'the STORE (+ ADD CREDITS) renders inside that same AI & MODELS pane');
A.ok(!/label: 'PROVIDERS'/.test(station), 'no SETTINGS section is labelled PROVIDERS');

/* ---- NO RETIRED NAME (2026-12-22) ----
   Each name below was a window, a tab or a switch once. A string that still says one sends a person, or the agent that
   repeats it to them, to a door that is not there. Comments, ids and code names are not strings anybody reads. */
{
  const TO = String.raw`\s*(?:›|→|->|>)\s*`;
  const RETIRED = [
    ['AUTOMATE', 'WORK › AUTOMATIONS › SCHEDULES (or WORK for a workflow)', new RegExp(String.raw`\bAUTOMATE${TO}|${TO}AUTOMATE\b`)],
    ['DELIVERABLES', 'WORK › RESULTS › FILES & REVIEWS', /\bDELIVERABLES\b|\bin (?:the )?Deliverables\b|\bDeliverables (?:library|window|page|tab|list)\b/],
    ['MY WORK', 'WORK › RESULTS › FILES & REVIEWS', /\bMY WORK\b/],
    ['GOAL LOOPS', 'WORK › AUTOMATIONS › UNTIL COMPLETE, and the item is a goal', /\bGOAL LOOPS?\b/],
    ['AUTOMATION', 'WORK › AUTOMATIONS', /\b(?:in|check) AUTOMATION\b/],
    ['WORKFLOWS', 'WORK', new RegExp(String.raw`(?<!BUILD MODE › )\bWORKFLOWS${TO}|\b(?:in|use) WORKFLOWS\b|\bWORKFLOWS shows\b`)],
    ['COMMS › Sessions', 'the agent in CREW, with Search above', new RegExp(String.raw`\bCOMMS${TO}(?:Sessions|SESSIONS)\b|\b(?:Sessions|SESSIONS) in COMMS\b|\b(?:under|on the|in the|in) SESSIONS\b|\bUse Sessions\b|\bon the COMMS rail\b`)],
    ['ROUTINES panel', 'WORK › AUTOMATIONS › SCHEDULES', /\bROUTINES (?:panel|window|page|tab)\b|\bin (?:the )?ROUTINES\b/],
    ['PROVIDERS', 'SYSTEM › SETTINGS › AI & MODELS', new RegExp(String.raw`\bPROVIDERS\b|\bSettings${TO}Providers\b`)],
    ['TOOLSETS', 'CONNECT › ABILITIES › TOOLS (or CONNECTED for a service)', /\bTOOLSETS\b/],
    ['Connectors › Keys / Tools', 'CONNECT › ABILITIES › CONNECTED › API KEYS / TOOLS', new RegExp(String.raw`\bConnectors${TO}(?:Keys|Tools)\b`, 'i')],
    ['FULL POWER / FULL BYPASS', 'FULL ACCESS, and the station switch is FULL ACCESS OVERRIDE', /\bFULL POWER\b|\bFull Power\b|\bFULL BYPASS\b|\bFull Bypass\b/],
    ['the RECIPES window', 'TASK LIBRARY (the jobs in it are recipes)', /\b(?:RECIPE LIBRARY|Recipe Library|recipe library isn)\b|(?:\bOPEN|\bALL|▸|❒) RECIPES\b|\b(?:[Tt]hrough|[Oo]pen|[Rr]eopen|in) (?:Recipes|RECIPES)\b/],
    ['BUILD A CUSTOM CLASS', 'the ＋ CUSTOM CLASS tile', /\bBUILD A CUSTOM CLASS\b/],
    ['the LOGBOOK', 'the agent\'s RECORD', /\bLOGBOOK ·/],
    ['WORK › LAST JOBS', 'the run history of the workflow, under ••• in WORK', new RegExp(String.raw`\bWORK${TO}LAST JOBS\b`)],
    ['ABILITIES → EXTENSIONS', 'CONNECT › ABILITIES › EXTENSIONS (an arrow and no CONNECT is the old rail)', /\bABILITIES (?:→|->) (?:EXTENSIONS|Extensions)\b/]
  ];
  // [file, the name it may still say, the text it may say it in, why]
  const ALLOWED = [
    ['frontend/app/app.js', 'FULL POWER / FULL BYPASS', /AUTHORITY — FULL POWER/, 'the agent\'s own system prompt: a saved schedule permission is matched against this line word for word (granted-context.js APPROVAL_LINE)'],
    ['sidecar/scout.js', 'the RECIPES window', /EXISTING RECIPE LIBRARY \(do NOT propose/, 'a heading in the scout\'s own prompt over the recipes it already knows: it names the list, no place']
  ];

  const ENTITY = { amp: '&', rsaquo: '›', rarr: '→', gt: '>', nbsp: ' ', middot: '·', rsquo: '’' };
  // what the words look like once drawn: tags gone (an inline tag joins, a block tag parts), entities read, one space
  const seen = t => t.replace(/<\/?(?:b|i|em|strong|code|kbd|span|a|small)\b[^<>]*>/gi, '').replace(/<[^<>]*>/g, ' ')
    .replace(/&(\w+);/g, (m, n) => ENTITY[n] || m).replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
  const lines = text => text.split('\n').map((t, i) => ({ line: i + 1, text: t }));
  const walk = (dir, ext) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(e => e.isDirectory()
    ? (/^(?:node_modules|\..*)$/.test(e.name) ? [] : walk(dir + '/' + e.name, ext)) : ext.test(e.name) ? [dir + '/' + e.name] : []);
  const page = rel => { const html = read(rel).replace(/<!--[\s\S]*?-->/g, m => m.replace(/[^\n]/g, ' ')); return [...lines(html), { line: 0, text: html }]; };
  const files = [
    ...[...walk('frontend/app', /\.m?js$/), ...walk('bin', /\.m?js$/), ...walk('website/docs', /\.js$/)].map(rel => [rel, strings(read(rel))]),
    ...sidecarSourceFiles().map(f => [f.rel, strings(f.text)]),
    ...walk('website/docs', /\.html$/).concat('frontend/index.html').map(rel => [rel, page(rel)]),
    ...['README.md', 'INSTALL.md'].map(rel => [rel, [...lines(read(rel)), { line: 0, text: read(rel) }]])
  ];
  const used = new Set();
  const stale = (rel, texts) => {
    const out = [];
    for (const t of texts) {
      const say = seen(t.text); if (!say) continue;
      for (const [name, now, rx] of RETIRED) {
        for (const m of say.matchAll(new RegExp(rx.source, rx.flags + 'g'))) {
          // an exception covers the words around THIS hit, never the rest of the string
          const near = say.slice(Math.max(0, m.index - 80), m.index + m[0].length + 80);
          const ok = ALLOWED.find(a => a[0] === rel && a[1] === name && a[2].test(near));
          if (ok) { used.add(ok); continue; }
          out.push(rel + ':' + t.line + ' says ' + name + ', it is ' + now + ': …' + say.slice(Math.max(0, m.index - 50), m.index + m[0].length + 40) + '…');
        }
      }
    }
    // the whole-page pass (line 0) is there for a name broken over two lines; what a line already said is not said twice
    const lined = out.some(x => !x.startsWith(rel + ':0 '));
    return lined ? out.filter(x => !x.startsWith(rel + ':0 ')) : out;
  };
  const found = files.flatMap(([rel, texts]) => stale(rel, texts));
  A.ok(files.length > 900 && files.reduce((n, f) => n + f[1].length, 0) > 40000, 'every string was really read: ' + files.length + ' files');
  A.ok(!found.length, 'no string names a place the menus retired (' + found.length + '):\n  ' + found.join('\n  '));
  A.eq(ALLOWED.filter(a => !used.has(a)).map(a => a[0] + ' ' + a[2]), [], 'every exception is still needed');

  // the check itself: it sees each old name through a join, a tag, an entity and an escape, and leaves the real ones alone
  const says = src => stale('x.js', strings(src)).length;
  for (const old of ["'fix it in the ' +\n  'ROUTINES panel'", "'open <b>WORK</b> › <b>AUTOMATE</b> › WORKFLOWS'", "`${n} waits in MY WORK`", "'Settings \\u2192 PROVIDERS'", "'put NOVA on FULL ' + 'POWER'",
    "'WORK &rsaquo; RESULTS &rsaquo; DELIVERABLES'", "'COMMS › Sessions'", "'or pick it in SESSIONS.'", "'switch it off in Connectors › Keys'", "'Resume it in GOAL LOOPS'", "'in ABILITIES > TOOLSETS'", "'▸ RECIPES'", "'manage it in AUTOMATION'", "'open the job in WORKFLOWS.'", "'WORKFLOWS › LAST JOBS'"])
    A.eq(says(old), 1, 'an old name is refused: ' + old);
  for (const fine of ["// the ROUTINES panel", "/* FULL POWER */ 'FULL ACCESS'", "'AUTOMATE A TASK'", "'Deliverables should be short'", "'YOUR RECIPES'", "'WORK › AUTOMATIONS › SCHEDULES'", "'List StarNet ROUTINES scheduled jobs'", "/FULL POWER/.test(x)", "'sessions run in COMMS'", "'45 built-in recipes'", "'BUILD MODE › WORKFLOWS'"])
    A.eq(says(fine), 0, 'and this is left alone: ' + fine);
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'door-names-'));
  try {
    const make = (cfg, status) => makeUserProps({
      fs, path, dir: path.join(dir, '.userprops'), cloud: () => cfg,
      fetch: async () => ({ status, ok: false, json: async () => ({ error: { message: '', code: '' } }) }),
      now: () => 1000, setTimer: () => 0, clearTimer: () => {}
    });
    const msgs = [];
    // unlinked: refused before any network call, for both the paid start and the preview
    const unlinked = make({ url: '', token: '' }, 500);
    msgs.push(['unlinked start', (await unlinked.start('a lamp')).message]);
    msgs.push(['unlinked preview', (await unlinked.startPreview('a lamp')).message]);
    // the cloud's refusals: out of credit (402), link refused (401/403) — start and preview
    for (const status of [402, 401, 403]) {
      const up = make({ url: 'https://cloud.test', token: 'snd_tok' }, status);
      msgs.push(['start ' + status, (await up.start('a lamp ' + status)).message]);
      msgs.push(['preview ' + status, (await up.startPreview('a lamp ' + status)).message]);
    }
    for (const [what, m] of msgs) {
      A.ok(typeof m === 'string' && m.length > 0, what + ': refusal carries a message');
      A.ok(!/PROVIDERS/.test(m), what + ': never names the missing PROVIDERS tab: ' + m);
      A.ok(/SETTINGS → AI & MODELS/.test(m), what + ': names SETTINGS → AI & MODELS: ' + m);
    }
    // the source keeps no stale door either (a code path this harness did not reach)
    A.ok(!/SETTINGS \\u2192 PROVIDERS|SETTINGS → PROVIDERS/.test(read('sidecar/userprops.js')), 'userprops.js names no SETTINGS → PROVIDERS door anywhere');
    // the starnet credential error (index.js providerCredentialError) points at the real page
    const idx = readSidecarSource();
    A.ok(/if \(id === 'starnet'\) return 'link this station to a StarNet account \(SETTINGS -> AI & MODELS -> STARNET MANAGED\) to run on credits';/.test(idx),
      'a StarNet credential error names SETTINGS -> AI & MODELS -> STARNET MANAGED');
    A.ok(!/SETTINGS -> PROVIDERS -> STARNET MANAGED/.test(idx), 'the old PROVIDERS door is gone from index.js');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  A.report('starnet-door-names');
})().catch(e => { console.error(e); process.exit(1); });
