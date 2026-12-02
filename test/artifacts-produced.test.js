/* node test/artifacts-produced.test.js — EVERY FILE A RUN MADE RIDES THE HAND-OFF (crew hand-off lane 2026-11-30; GitHub #185/#189).

   A hand-off delivers what a run's artifact ledger (sidecar/artifacts.js) proves it produced. The ledger only knew fs.* and
   image_generate, so a screenshot, a PDF, a download, a voice clip or an FCPXML a worker made never reached the next stage.
   A tool now names what it saved as `produced: [{ kind, path:<absolute> }]`; the registry carries that field (and only that
   one, bounded) onto the result; the collector records it. Asserted: the registry seam, the collector, a failed call adding
   nothing, and each producer's source naming its absolute file (browser shot / vision / pdf / download, voice, fcpxml). */
'use strict';
const A = require('./_assert.js');
const { makeRegistry } = require('../sidecar/tools/registry.js');
const { makeArtifactCollector } = require('../sidecar/artifacts.js');
const { sidecarSourceFiles } = require('./helpers/source.js');

const call = (name, args, id) => ({ id: id || 'c1', name, args: args || {}, argsRaw: JSON.stringify(args || {}), parseError: null });
const tool = (name, run) => ({ name, description: name, capability: 'compute', scope: 'read', impact: 'none', schema: { type: 'object', properties: {} }, run });

(async () => {
  const reg = makeRegistry();
  const shot = 'C:\\ws\\worker\\shots\\shot-abc.png';
  reg.register(tool('makes.shot', async () => ({ content: 'Screenshot saved', summary: 'shot', produced: [{ kind: 'image', path: shot, bytes: 1200 }] })));
  reg.register(tool('makes.many', async () => ({ content: 'many', produced: Array.from({ length: 30 }, (_, i) => ({ kind: 'file', path: '/w/f' + i + '.txt' })) })));
  reg.register(tool('fails.after', async () => ({ content: 'REFUSED', isError: true, produced: [{ kind: 'file', path: '/w/nope.txt' }] })));
  reg.register(tool('plain', async () => ({ content: 'nothing made' })));

  const r1 = await reg.dispatch(call('makes.shot'), { agentId: 'a', runId: 'r' });
  A.eq(r1.produced, [{ kind: 'image', path: shot, bytes: 1200 }], 'the registry carries a tool\'s own produced list onto its result');
  const r2 = await reg.dispatch(call('makes.many'), { agentId: 'a', runId: 'r' });
  A.eq(r2.produced.length, 16, 'bounded at 16 per call');
  const r3 = await reg.dispatch(call('plain'), { agentId: 'a', runId: 'r' });
  A.eq(r3.produced, undefined, 'a tool that made nothing carries no field');
  const r4 = await reg.dispatch(call('fails.after'), { agentId: 'a', runId: 'r' });

  const c = makeArtifactCollector();
  c.observe({ toolName: 'makes.shot', args: {}, result: r1 });
  c.observe({ toolName: 'plain', args: {}, result: r3 });
  c.observe({ toolName: 'fails.after', args: {}, result: r4 });
  c.observe({ toolName: 'fs.write', args: { path: 'notes.md', content: 'abc' }, result: { ok: true, content: 'Wrote notes.md' } });
  A.eq(c.list(), [{ kind: 'image', path: shot, bytes: 1200 }, { kind: 'file', path: 'notes.md', bytes: 3 }], 'the ledger records the produced file beside fs.write, and nothing from a failed call');
  c.observe({ toolName: 'x', args: {}, result: { ok: true, produced: [{ kind: 'message', path: '/x' }, { kind: 'file', path: '' }, null] } });
  A.eq(c.count(), 2, 'only file/image entries with a path count');

  // every producer names its absolute file (source pins: a refactor that drops the field fails here, not in a user's pipeline)
  const src = rel => (sidecarSourceFiles().find(f => f.rel === rel) || {}).text || '';
  const browser = src('sidecar/tools/builtin/browser.js');
  A.ok(/summary: 'shot → ' \+ shot\.rel,\s*\n\s*produced: \[\{ kind: 'image', path: shot\.abs/.test(browser), 'browser.screenshot names its file');
  A.ok(/produced: shot \? \[\{ kind: 'image', path: shot\.abs/.test(browser), 'browser.vision names the frame it saved');
  A.ok(/produced: \[\{ kind: 'file', path: doc\.abs/.test(browser), 'browser.pdf names its file');
  A.ok(/produced: done && placed\.length \? \[\{ kind: 'file', path: placed\[0\] \}\]/.test(browser), 'a completed download names its host-verified file');
  A.ok((browser.match(/return \{ rel, abs, shown: placeShelf/g) || []).length === 2, 'saveShot and savePdf return the absolute path');
  A.ok(/produced: \[\{ kind: 'file', path: abs, bytes: buffer\.length \}\]/.test(src('sidecar/tools/builtin/voice.js')), 'voice_generate names its clip');
  A.ok(/produced: \[\{ kind: 'file', path: abs \}\]/.test(src('sidecar/tools/builtin/resolve.js')), 'the FCPXML timeline names its file');
  A.report('artifacts-produced.test');
})().catch(e => { console.log('FAIL: artifacts-produced.test threw — ' + (e && e.stack || e)); process.exit(1); });
