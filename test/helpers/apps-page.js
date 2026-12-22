/* test/helpers/apps-page.js — the real frontend/app/apps.js in a bare page: what it would create, send and say.
   appsPage(payload, { crew }) -> { ui, posts, sent, link(appId, agentId) }   payload is what GET /api/apps answers. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

function appsPage(payload, opts) {
  const posts = [], sent = [], kept = new Map(), chats = new Map();
  let active = 'general';
  const context = {
    console, setInterval() {}, setTimeout() {},
    document: { readyState: 'loading', addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; } },
    localStorage: { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => { kept.set(k, String(v)); } },
    fetch: async (url, o) => {
      if (o && o.method === 'POST') { posts.push(url); return { ok: true, json: async () => ({ ok: true, app: { id: 'made', name: 'made' } }) }; }
      return { ok: true, json: async () => payload };
    },
    SK: { providers: { registry: require('../../frontend/app/provider-registry.js') } },
    Harness: { getProv: () => 'openrouter' },
    App: { agents: () => (opts && opts.crew) || [], openWorkstream: (id) => { active = id; } },
    Workstreams: { get: (id) => chats.get(id) || null, activeId: () => active, create: (title) => { const ws = { id: 'w' + (chats.size + 1), title, agentId: 'agent' }; chats.set(ws.id, ws); active = ws.id; return ws; } },
    Chat: { load() {}, sendOrQueue: (text) => { sent.push(text); return { ok: true, state: 'started' }; } }
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../frontend/app/apps.js'), 'utf8'), context);
  const link = (appId, agentId) => { const ws = { id: 'chat-' + agentId, title: 'App', agentId }; chats.set(ws.id, ws); kept.set('starnet.appSessions', JSON.stringify({ [appId]: ws.id })); };
  return { ui: context.AppsUI, posts, sent, link };
}
module.exports = { appsPage };
