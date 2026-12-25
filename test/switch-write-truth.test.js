/* node test/switch-write-truth.test.js — A SWITCH THE DISK DID NOT TAKE IS NOT SWITCHED (12-24). The tool family switch and the memory settings
   answered 200 after a failed write: the page said "off for every agent" and the next start had it on again. The real store and route
   functions from sidecar/index.js, with a disk that is full. */
'use strict';
const A = require('./_assert.js');
const vm = require('vm');
const S = require('./helpers/source.js');
const src = S.readSidecarIndex();
const sentence = (src.match(/const SWITCH_NOT_SAVED = '([^']+)'/) || [])[1];
A.ok(sentence && /nothing was changed/.test(sentence) && /try again/.test(sentence), 'the refusal says what happened and what to do');

function station() {
  const disk = { full: false, toolsets: { disabled: {} }, memory: {} };
  const ctx = vm.createContext({
    SWITCH_NOT_SAVED: sentence, TOOLSETS_FILE: 'toolsets.json', TOGGLEABLE_CAPS: ['web', 'fs'], CAP_REGISTRY: {}, toolsetRows: () => [], deskGate: () => true, console: { warn() {} },
    URL, getProviderProfile: () => true, normalizeProviderId: x => x, AuxGovernor: { parseTokenCeiling: Number, MAX_TOKEN_CEILING: 1e9 },
    loadResilient: () => disk.toolsets, saveResilient: (f, v) => { if (disk.full) throw new Error('ENOSPC'); disk.toolsets = JSON.parse(JSON.stringify(v)); },
    memoryConfigStore: { save: v => { if (disk.full) throw new Error('ENOSPC'); disk.memory = JSON.parse(JSON.stringify(v)); } },
    readBody: async req => JSON.stringify(req.body), handleMemoryConfigGet: (req, res) => { res.writeHead(200); res.end(JSON.stringify({ ok: true, reflectEnabled: ctx.memoryConfig.reflectEnabled })); }
  });
  vm.runInContext(['loadToolsetState', 'saveToolsetState', 'handleToolsetToggle', 'saveMemoryConfig', 'handleMemoryConfigSet'].map(n => S.sidecarFunctionSource(n)).join('\n')
    + '\nvar toolsetDisabled = loadToolsetState();\nvar memoryConfig = { reflectEnabled: true, reflectCooldownMs: 5 };', ctx);
  const call = async (fn, req) => { let code, text; await ctx[fn](req, { writeHead: c => { code = c; }, end: t => { text = t; } }); return { code, j: JSON.parse(text) }; };
  return { disk, ctx, tool: (id, enabled) => call('handleToolsetToggle', { url: '/api/toolsets/' + id, body: { enabled } }), memory: body => call('handleMemoryConfigSet', { body }),
    live: () => JSON.stringify(ctx.toolsetDisabled), stored: () => JSON.stringify(vm.runInContext('loadToolsetState()', ctx)) };
}

(async () => {
  const st = station();
  A.eq((await st.tool('web', false)).code, 200, 'a switch that was stored is confirmed');
  A.eq([st.live(), st.stored()], ['{"web":false}', '{"web":false}'], 'and is live and on disk');
  st.disk.full = true;
  const off = await st.tool('fs', false), on = await st.tool('web', true);
  A.eq([off.code, off.j.ok, off.j.error], [500, undefined, sentence], 'a full disk: turning a family off is refused in words');
  A.eq(on.code, 500, 'and so is turning one on');
  A.eq([st.live(), st.stored()], ['{"web":false}', '{"web":false}'], 'the station runs on what is stored');
  const mem = await st.memory({ reflectEnabled: false, reflectCooldownMs: 60000 });
  A.eq([mem.code, mem.j.error, st.ctx.memoryConfig.reflectEnabled, st.ctx.memoryConfig.reflectCooldownMs], [500, sentence, true, 5], 'the memory settings say it too and keep the stored values');
  st.disk.full = false;
  A.eq([(await st.memory({ reflectEnabled: false })).code, st.disk.memory.reflectEnabled], [200, false], 'with room again both save');
  A.report('switch-write-truth');
})().catch(e => { console.error(e); process.exit(1); });
