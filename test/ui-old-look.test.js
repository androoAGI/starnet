'use strict';

/* ui-old-look.test.js — the older looks do not come back.
 *
 * Andrew, 2026-11-30: "Old UI keeps surfacing ... make the UI fully updated everywhere. No more missing spots."
 * A live sweep (every window, tab, fold, menu, pop-up, full screen and HUD view) found the families below still
 * on screen. vector-identity.test.js keeps the look's own sheet honest; this one pins the SOURCE so each family
 * stays flushed in every sheet and script, including the surfaces a tour cannot reach:
 *   1. no dashed or dotted edge anywhere (the UI law: inactive = opacity + a faint SOLID line);
 *   2. no colour pictograph in a UI string (it draws in full colour beside VT323);
 *   3. the small print the sweep measured stays at 14px or more;
 *   4. no chrome is typed in characters: the battle pass draws its boxes, meters, rules and lamps.
 */

const fs = require('node:fs');
const { readAppCss } = require('./helpers/frontend-source.js');
const path = require('node:path');
const A = require('./_assert.js');

const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const blank = m => m.replace(/[^\n]/g, ' ');

// ---- 1. no dashed or dotted edge in any stylesheet ----------------------------------------------------
const cssDir = 'frontend/css';
const sheets = fs.readdirSync(path.join(root, cssDir)).filter(f => f.endsWith('.css'));
A.ok(sheets.length >= 45, 'the scan reads the whole sheet folder (' + sheets.length + ' sheets)');
const dashed = [];
for (const f of sheets) {
  const code = read(cssDir + '/' + f).replace(/\/\*[\s\S]*?\*\//g, blank);
  code.split('\n').forEach((l, i) => { if (/\b(dashed|dotted)\b/.test(l)) dashed.push(f + ':' + (i + 1)); });
}
A.eq(dashed.join(' | '), '', 'no stylesheet draws a dashed or dotted edge: an inactive or empty state is a faint solid line');
// the states the dash alone used to tell apart still have a cue of their own
const appCss = readAppCss(), wfCss = read('frontend/css/workflow-panel.css');
A.ok(/\.q-node-ahead \.q-node-dot \{ border-style: solid; opacity: \.55; \}/.test(appCss), 'a quest node still ahead is dimmed');
A.ok(/\.refit-linetile\.nofit \{ border-style: solid; border-color: rgba\(var\(--ph-rgb\), \.14\); \}/.test(appCss), 'a line the floor cannot fit keeps a fainter edge');
A.ok(/\.wf-node\.none \{ border-style: solid; border-color: rgba\(var\(--ph-rgb\), \.16\); \}/.test(wfCss), 'a missing machine is a faint place');
A.ok(/\.wf-hop\.revise \{ border-style: solid; border-color: rgba\(var\(--gold-rgb\), \.5\); \}/.test(wfCss), 'a hop sent back for another pass carries the verdict’s gold edge');
// an inline style or a script-written style is the same edge
const SKIP_DIR = /(^|\/)(assets|plugin-kit|dev|agent-demo)$/;
const SKIP_FILE = /review|audit|atlas|calibration|demo|check\.html|crtlab|worldlab|kepler|skin-study/;
const srcFiles = [];
(function walk(dir) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir + '/' + e.name;
    if (e.isDirectory()) { if (!SKIP_DIR.test(rel)) walk(rel); }
    else if (/\.(js|html)$/.test(e.name) && !SKIP_FILE.test(e.name)) srcFiles.push(rel);
  }
})('frontend');
A.ok(srcFiles.length >= 150, 'the scan reads the app’s scripts and pages (' + srcFiles.length + ' files)');
const codeOf = rel => read(rel).replace(/\/\*[\s\S]*?\*\//g, blank).replace(/<!--[\s\S]*?-->/g, blank).split('\n').map(l => l.replace(/(^|[\s;{}),])\/\/.*$/, '$1'));
const inlineDash = [];
for (const f of srcFiles) codeOf(f).forEach((l, i) => { if (/(border|outline)[\w-]*\s*:\s*[^;'"]*\b(dashed|dotted)\b/.test(l) || /\.style\.\w*(border|outline)\w*\s*=\s*['"][^'"]*\b(dashed|dotted)\b/i.test(l)) inlineDash.push(f + ':' + (i + 1)); });
A.eq(inlineDash.join(' | '), '', 'and no script or page writes one inline');

// ---- 2. no colour pictograph in a UI string ----------------------------------------------------------
// Emoji_Presentation = the characters a browser draws as a colour picture unless told otherwise. Comments may name them.
const pict = [];
for (const f of srcFiles) codeOf(f).forEach((l, i) => { const m = [...l].filter(ch => /\p{Emoji_Presentation}/u.test(ch)); if (m.length) pict.push(f + ':' + (i + 1) + ' ' + [...new Set(m)].join('')); });
A.eq(pict.join(' | '), '', 'no UI string carries a colour pictograph: the words carry the meaning, or a typed mark the station already uses');

// ---- 3. the small print the sweep measured ---------------------------------------------------------------
const sizeOf = (css, sel) => { const at = css.indexOf('\n' + sel + ' {'); if (at < 0) return NaN; const m = /font-size:\s*([0-9.]+)px/.exec(css.slice(at, css.indexOf('}', at))); return m ? Number(m[1]) : NaN; };
const mktCss = read('frontend/css/marketplace.css');
const MKT = ['.mkt-lbl-hint', '.mkt-lbl', '.mkt-opt', '.mkt-intake-opt', '.mkt-intake-skip', '.mkt-consent-strip', '.mkt-fam-ico', '.mkt-fam-ttl', '.mkt-fam-meter', '.mkt-fam-note', '.mkt-fam-caret', '.mkt-fam-consent',
  '.mkt-fam-k', '.mkt-fam-v', '.mkt-fam-priv', '.mkt-scoutlog-caret', '.mkt-scoutlog-ttl', '.mkt-scoutlog-sum', '.mkt-slog-out', '.mkt-slog-kind', '.mkt-slog-ttl', '.mkt-slog-time', '.mkt-slog-reason'];
A.eq(MKT.filter(s => !(sizeOf(mktCss, s) >= 14)).join(' | '), '', 'the library’s familiarity panel, scout log and recipe options read at 14px or more');
A.eq(['.proj-add-lbl', '.proj-add button.proj-add-cancel', '.proj-add-hint'].filter(s => !(sizeOf(appCss, s) >= 14)).join(' | '), '', 'the add-project card’s label, cancel and hint read at 14px or more in every look');
A.ok(sizeOf(read('frontend/css/overseer-setup.css'), '#screen-connect #ov-name-length') >= 14, 'the first screen’s name counter reads at 14px or more');
A.eq(['.mkt-sect-h', '.mkt-recruit .mkt-sect-h', '.mkt-recipe-detail-tabs button', '.mkt-recipe-detail-panel .mkt-lbl-hint', '.mkt-recipe-instructions pre'].filter(s => !(sizeOf(mktCss, s) >= 14)).join(' | '), '',
  'the library’s section heads, recipe detail tabs, option hints and the role’s instructions read at 14px or more');
A.ok(sizeOf(read('frontend/css/pipglass.css'), 'body.glass-demo:not(.hud-mode) .term .mkt-sect-h') >= 14, 'and the glass layer does not shrink a section head again');
A.ok(sizeOf(read('frontend/css/pipglass.css'), 'body.glass-demo:not(.hud-mode) #screen-game #chat-panel .tool-chip .tc-stat') >= 14, 'a finished tool row’s duration stamp in COMMS reads at 14px or more');
const tutCss = read('frontend/css/tutorial.css');
A.eq(['.tut-coach-who', '.tut-brief-foot'].filter(s => !(sizeOf(tutCss, s) >= 14)).join(' | '), '', 'the tutorial’s speaker line and the briefing’s foot read at 14px or more');


// ---- 4. no chrome typed in characters: the battle pass -------------------------------------------------------
// It drew a boxed tier, [###...] bars, rules of dashes and a flame of brackets in ASCII. Each is an element the sheet draws now.
const sui = read('frontend/app/stationui.js');
const pass = sui.slice(sui.indexOf('function bpRule('), sui.indexOf("+ '</section>';", sui.indexOf('function passHtml()')));
A.ok(pass.length > 2000 && pass.includes('function passHtml()'), 'the scan reads the pass’s own builder (' + pass.length + ' chars)');
A.ok(!/<pre/.test(pass), 'the pass holds no <pre> drawing');
A.ok(!/BattlePass\.bar\(/.test(pass) && !/\.repeat\(/.test(pass), 'no bar or rule is typed out of repeated characters');
A.ok(!/\[ CLAIM \]|\[ OFFLINE \]|\[x\]|\[#\]|\[ \]|\^ YOU ARE HERE|\+ FRAME:|'=='|'>>'|'--'/.test(pass), 'no bracket key, tick box, pointer or link is typed in characters');
A.ok(pass.includes("function bpMeter(pct, cls)") && pass.includes('<span class="bp-meter \' + cls + \'" aria-hidden="true"><i style="width:\' + w + \'%"></i></span>'), 'a meter is a track with a fill sized from the real percentage');
A.ok(pass.includes('<div class="bp-tier" aria-hidden="true"><span>TIER</span><b>\' + pad(m.tier) + \'</b></div>') && pass.includes('<i class="bp-rule-line"></i>') && pass.includes('<span class="bp-flame" aria-hidden="true"></span>') && pass.includes('<b class="bp-cell"></b>') && pass.includes('<span class="bp-check" aria-hidden="true"></span>'),
  'the tier badge, the rules, the streak lamp, the week cells and the challenge ticks are drawn parts');
A.ok(pass.includes('<button class="consent-btn bp-claim" data-tier="\' + t.tier + \'">CLAIM</button>'), 'CLAIM is a station key');
const qCss = read('frontend/css/quests.css');
A.ok(!/\.quests-win \.bp pre/.test(qCss) && /\.quests-win \.bp-meter > i \{/.test(qCss) && /\.quests-win \.bp-rule-line \{[^}]*border-top: 1px solid/.test(qCss), 'and the sheet draws them: a meter fill, a ruled line');
A.eq(['hull', 'starline', 'deep-field', 'double'].filter(f => !new RegExp('\\.bp-frame-' + f + ' \\.bp-rule-line \\{').test(qCss)).join(' | '), '', 'every frame a tier can earn still changes the pass’s rules: the reward stays visible');
A.eq((qCss.match(/\.quests-win \.bp[\w-]*[^{]*\{[^}]*font-size:\s*(?:[0-9]|1[0-3])(?:\.\d+)?px/g) || []).join(' | '), '', 'and nothing in the pass reads under 14px');
A.report('ui-old-look');
