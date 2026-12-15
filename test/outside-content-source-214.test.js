/* node test/outside-content-source-214.test.js — GitHub #214:
   A post-taint approval card (outsideContent: true) must truthfully name WHICH event set the
   outside-content flag (e.g. recalled memory saved by a prior tainted run, a specific connector call,
   or an unverified replay context) instead of claiming the generic "This chat has read outside content". */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./_assert.js');
const { readSidecarSource, sidecarFunctionSource } = require('./helpers/source');

const root = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const part = (s, a, b) => {
  const i = s.indexOf(a), j = s.indexOf(b, i + a.length);
  if (i < 0 || j < 0) throw new Error('slice ' + a);
  return s.slice(i, j);
};

(async () => {
  // ---- 1. promptConsent forwards outsideSource only for outsideContent prompts (never freshConsent) ----
  {
    const src = readSidecarSource();
    const promptSrc = part(src, '  function promptConsent(call, tool, ask) {', '\n  }\n') + '\n  }\n';
    const seen = [];
    const ctx = vm.createContext({
      askHuman: (fields) => { seen.push(fields); return 'asked'; },
      consentSummary: () => 'sum',
      consentArgsFull: () => null,
      streamId: 's1',
      isExactCommand: require('../sidecar/permissions.js').exactCommand
    });
    vm.runInContext(promptSrc + '\n;this.promptConsent = promptConsent;', ctx);
    const plain = { scope: 'read', capability: 'mcp:clickup' };
    ctx.promptConsent({ name: 'mcp__clickup__search', args: {} }, plain, {
      outsideContent: true,
      outsideSource: 'recalled memory saved by a run that read mcp__gmail__list_threads'
    });
    ctx.promptConsent({ name: 'mcp__clickup__search', args: {} }, plain, { outsideContent: true });
    ctx.promptConsent({ name: 'station.power', args: {} }, { scope: 'write', freshConsent: true }, {
      outsideContent: true,
      outsideSource: 'mcp__clickup__list_workspaces'
    });
    A.eq(seen[0].outsideContent, true, 'post-taint prompt sets outsideContent');
    A.eq(seen[0].outsideSource, 'recalled memory saved by a run that read mcp__gmail__list_threads',
      'post-taint prompt preserves exact outsideSource');
    A.eq(seen[1].outsideSource, '', 'omitted outsideSource passes empty string');
    A.eq(seen[2].outsideContent, false, 'freshConsent card never switches to outsideContent branch');
    A.eq(seen[2].outsideSource, '', 'freshConsent card clears outsideSource');

    // Long outsideSource is bounded to 180 chars
    ctx.promptConsent({ name: 'mcp__clickup__search', args: {} }, plain, {
      outsideContent: true,
      outsideSource: 'x'.repeat(250)
    });
    A.eq(seen[3].outsideSource.length, 180, 'outsideSource is bounded at 180 chars');

    // askHuman attaches outsideSource to the permission.prompt event row
    const askSrc = sidecarFunctionSource('askHuman');
    A.ok(/if \(fields && fields\.outsideContent === true && fields\.outsideSource\) row\.outsideSource = String\(fields\.outsideSource\)\.slice\(0, 180\);/.test(askSrc),
      'askHuman stamps outsideSource on permission.prompt row');
  }

  // ---- 2. chat.js renders exact taint source, unverified wording, and legacy fallback ----
  {
    const chat = read('frontend/app/chat.js');
    A.ok(/ev\.outsideContent === true \? \(ev\.outsideSource \? \{ outsideContent: true, outsideSource: String\(ev\.outsideSource\) \} : \{ outsideContent: true \}\) : \{\}/.test(chat),
      'chat.js preserves outsideSource on pending consent object');

    const line = /why\.textContent = p\.outsideSource \? [^\n]+;/.exec(chat);
    A.ok(!!line, 'found outsideSource hint rendering line in chat.js');
    const renderHint = new Function('p', 'toolWordsOf', 'const why = { textContent: "" };\n' + line[0] + '\nreturn why.textContent;');

    const recalled = renderHint({
      tool: 'mcp__clickup__search',
      outsideContent: true,
      outsideSource: 'recalled memory saved by a run that read mcp__gmail__list_threads'
    }, () => 'connector call');
    A.ok(recalled.includes('This run carries outside content (recalled memory saved by a run that read mcp__gmail__list_threads)')
      && recalled.includes('Always cannot skip that'), 'recalled memory taint names the memory source: ' + recalled);

    const unverified = renderHint({
      tool: 'mcp__clickup__search',
      outsideContent: true,
      outsideSource: 'resumed run (taint unverifiable: run journal unreadable EACCES)'
    }, () => 'connector call');
    A.ok(unverified.includes('StarNet could not verify earlier context (resumed run (taint unverifiable: run journal unreadable EACCES))')
      && !unverified.includes('This chat has read outside content'), 'unverified taint never claims outside content was read: ' + unverified);

    const legacy = renderHint({ tool: 'mcp__clickup__search', outsideContent: true }, () => 'connector call');
    A.ok(legacy.includes('This chat has read outside content (an email, a web page or a connector result)')
      && legacy.includes('Always cannot skip that'), 'legacy fallback without outsideSource keeps original wording: ' + legacy);
  }

  A.report('outside-content-source-214.test');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
