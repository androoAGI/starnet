/* node test/channel-model.http.test.js — /model from a chat holds (0.17 review F5, 2026-12-22).

   /model sent from Telegram, Discord or Slack wrote the station's roster only. The app hydrates its crew from its own save
   and pushes that crew on its next change, so the model the Commander had just set was undone; the terminal's /model with
   no app open had the same gap. And the name was checked against OpenRouter's list whatever provider the agent runs on, so
   a real model of any other provider was refused. Against a REAL sidecar through its dev chat (the same hub every channel
   uses), with a fake model list and no model call:
     A. no app open: the terminal's /model and a chat's /model land in the roster AND in the app's save;
     B. the app open: the page is asked, in the terminal's own command, and applies it; the reply follows its answer;
     C. an app that does not answer is never reported as changed, nor as unchanged: the reply says what the station has now;
     D. the name is checked against the agent's own provider: another provider's model is not refused for being unknown to
        OpenRouter, an unknown OpenRouter name still is, and a provider with no key is refused in words. */
'use strict';
const A = require('./_assert.js');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const apitickets = require('../sidecar/apitickets.js');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { seedActiveStation } = require('./helpers/station.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// the app's window on the station's bus (its EventSource signs in with a one-time ticket)
function page(fx, onCommand) {
  const p = '/api/channels/events?ticket=' + encodeURIComponent(apitickets.mint(fx.token, 'sse', apitickets.SCOPE_SSE, { now: Date.now() }));
  const req = http.request({ host: '127.0.0.1', port: fx.port, path: p, headers: { Accept: 'text/event-stream', Origin: fx.baseUrl } }, res => {
    res.setEncoding('utf8'); let buf = '';
    res.on('data', d => {
      buf += d; let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const data = buf.slice(0, i).split('\n').filter(l => l.startsWith('data: ')).map(l => l.slice(6)).join('\n'); buf = buf.slice(i + 2);
        let j = null; try { j = JSON.parse(data); } catch (_) { continue; }
        if (j && j.name === 'station.command') onCommand(j.payload || {});
      }
    });
  });
  req.on('error', () => {}); req.end();
  return { close: () => req.destroy() };
}
const row = (id, model, provider) => ({ agentId: id, name: id.toUpperCase(), system: 'S', model, provider, role: '', approvalMode: 'ask', executionProfile: 'station-gear', skills: [] });

(async () => {
  const list = http.createServer((req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ data: ['test/model', 'test/other', 'test/third', 'test/fourth', 'test/fifth'].map(id => ({ id, context_length: 128000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] })) })); });
  await new Promise(r => list.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + list.address().port + '/api/v1';
  const fx = SidecarFixture.create({ prefix: 'sk-channel-model-', env: { SKYNET_DEV: '1', STARNET_DEV: '1', STARNET_REMOTE_RELAY: 'off',
    SKYNET_OPENROUTER_BASE: base, STARNET_OPENROUTER_BASE: base, SKYNET_OPENROUTER_KEY: 'sk-or-v1-chat-fake', STARNET_OPENROUTER_KEY: 'sk-or-v1-chat-fake' } });
  let win = null;
  try {
    const seeded = seedActiveStation(fx.workspace).save;
    await fx.start();
    const push = agents => fx.json('POST', '/api/roster', { agents, updatedAt: Date.now() });
    const onStation = async id => { const a = ((await fx.json('GET', '/api/runtime/agent')).body.agents || []).find(x => x.agentId === id) || {}; return [a.model, a.provider]; };
    const inSave = async id => { const s = (await fx.json('GET', '/api/save?agent=agent')).body.save || {}; const a = (id === 'agent' ? s.agent : (s.agents || []).find(x => x.id === id)) || {}; return [a.model, a.provider]; };
    const say = async text => {
      const before = ((await fx.json('GET', '/api/dev/replies?chatId=c1')).body.replies || []).length;
      const r = await fx.json('POST', '/api/dev/inbound', { text, chatId: 'c1' });
      A.eq(r.status, 200, 'the chat takes ' + text);
      const replies = ((await fx.json('GET', '/api/dev/replies?chatId=c1')).body.replies || []);
      return String((replies[replies.length - 1] || {}).text || '') + (replies.length || before ? '' : '(no reply)');
    };
    const rev = Number(((await fx.json('GET', '/api/save?agent=agent')).body.save || {})._saveRevision) || 0;
    const saved = await fx.json('POST', '/api/save', Object.assign({}, seeded, { _saveRevision: rev, _saveClient: 'the-app', updatedAt: Date.now(),
      agent: Object.assign({}, seeded.agent, { name: 'HERO', model: 'test/model', provider: 'openrouter' }), agents: [{ id: 'rook', name: 'ROOK', model: 'test/model', provider: 'openrouter', approvalMode: 'ask' }] }));
    A.ok(saved.body && saved.body.ok, 'fixture: the app saved its crew: ' + saved.text);
    await push([row('agent', 'test/model', 'openrouter'), row('rook', 'test/model', 'openrouter')]);

    // A. no app open
    const term = await fx.json('POST', '/api/agent/model', { agentId: 'rook', model: 'test/other', provider: 'openrouter' });
    A.eq([term.status, term.body.via, term.body.save], [200, 'roster', 'patched'], 'the terminal\'s /model with no app open: the app\'s save takes it too: ' + term.text);
    A.eq([await onStation('rook'), await inSave('rook')], [['test/other', 'openrouter'], ['test/other', 'openrouter']], 'the station and the app\'s save agree');
    A.ok(/Now talking to ROOK/.test(await say('/talk rook')), 'fixture: the chat talks to rook');
    A.ok(/ROOK's model is now test\/third/.test(await say('/model test/third')), 'a chat\'s /model is confirmed');
    A.eq([await onStation('rook'), await inSave('rook')], [['test/third', 'openrouter'], ['test/third', 'openrouter']], 'and it is what the app will open with, so its next change keeps it');
    A.eq((await inSave('agent'))[0], 'test/model', 'nobody else\'s model moved');

    // B. the app is open: it applies the change itself
    const asked = [];
    win = page(fx, c => { if (c.verb !== 'station.control') return; asked.push(c.args || {});
      push([row('agent', 'test/model', 'openrouter'), row('rook', c.args.model, c.args.provider)]).then(() => fx.json('POST', '/api/station/ack', { id: c.id, ok: true, result: { model: c.args.model } })); });
    await sleep(400);
    const said = await say('/model test/fourth');
    A.eq(asked.map(a => [a.action, a.agent, a.model, a.provider]), [['agent.model', 'rook', 'test/fourth', 'openrouter']], 'the open app is asked, as the terminal asks it');
    A.ok(/ROOK's model is now test\/fourth/.test(said), 'and the reply follows its answer: ' + said);
    win.close(); await sleep(300);

    // B2. the app applied it, then its own save was refused: the next message runs on the new model, so the reply never says "still the old one"
    win = page(fx, c => { if (c.verb !== 'station.control') return;
      push([row('agent', 'test/model', 'openrouter'), row('rook', c.args.model, c.args.provider)]).then(() => fx.json('POST', '/api/station/ack', { id: c.id, ok: false, error: 'the agent save was refused; do not report the model change as done' })); });
    await sleep(400);
    const unsaved = await say('/model test/fifth');
    A.ok(/the agent save was refused\. The station has ROOK on test\/fifth right now/.test(unsaved) && !/do not report|It is still/.test(unsaved), 'a refused save that is in force says what the station runs on: ' + unsaved);
    win.close(); await sleep(300);
    await push([row('agent', 'test/model', 'openrouter'), row('rook', 'test/fourth', 'openrouter')]);

    // C. an open app that never answers
    win = page(fx, () => {});
    await sleep(400);
    const silent = await say('/model test/other');
    A.ok(/did not confirm/.test(silent) && /ROOK on test\/fourth right now/.test(silent) && !/is now|It is still/.test(silent), 'no answer: neither changed nor unchanged is claimed, only what the station has: ' + silent);
    win.close(); win = null; await sleep(300);

    // D. whose names count
    const wrong = await say('/model test/nope');
    A.ok(/not in the available model catalog/.test(wrong), 'an unknown OpenRouter name is still caught: ' + wrong);
    await push([row('agent', 'test/model', 'openrouter'), row('rook', 'qwen3:8b', 'ollama')]);
    const own = await say('/model qwen3:14b');
    A.ok(/ROOK's model is now qwen3:14b/.test(own), 'a model of the agent\'s own provider is not refused for being unknown to OpenRouter: ' + own);
    A.eq(await onStation('rook'), ['qwen3:14b', 'ollama'], 'and it stays on that provider');
    await push([row('agent', 'test/model', 'openrouter'), row('rook', 'gpt-5.1', 'openai')]);
    const keyless = await say('/model gpt-5.2');
    A.ok(/Could not change the model/.test(keyless) && /not connected/.test(keyless), 'a provider with no key: refused in words: ' + keyless);
    A.eq(await onStation('rook'), ['gpt-5.1', 'openai'], 'and nothing changed');
  } catch (e) {
    A.ok(false, 'channel-model threw: ' + ((e && e.stack) || e));
  } finally { if (win) win.close(); await fx.dispose(); await new Promise(r => list.close(r)); }
  A.report('channel-model.http.test');
})();
