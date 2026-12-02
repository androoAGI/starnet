'use strict';
// Test process only: a FAKE GitHub (device sign-in granting `repo,read:org`, no 'workflow') and a fake GitHub MCP server
// whose writes under .github/workflows/ are refused the way GitHub refuses them without the 'workflow' permission:
// create_or_update_file -> HTTP 403 on the transport, push_files -> an MCP tool error (isError). Never reaches the network.
const dns = require('node:dns');
const lookup = dns.promises.lookup;
const hosts = ['github.com', 'api.github.com', 'api.githubcopilot.com'];
dns.promises.lookup = function (host, options) {
  return hosts.includes(host) ? Promise.resolve([{ address: '93.184.216.34', family: 4 }]) : lookup.call(this, host, options);
};
const WORKFLOW = /^\.github\/workflows\//;
const originalFetch = globalThis.fetch;
const json = (body, status) => new Response(JSON.stringify(body), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async function (raw, options = {}) {
  const u = new URL(String(raw));
  if (!hosts.includes(u.hostname)) return originalFetch(raw, options);
  if (u.pathname === '/login/device/code') return json({ device_code: 'FIXTURE_DEVICE', user_code: 'ABCD-EFGH', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 });
  if (u.pathname === '/login/oauth/access_token') return json({ access_token: 'FIXTURE_ACCESS', refresh_token: 'FIXTURE_REFRESH', expires_in: 28800, scope: 'repo,read:org', token_type: 'bearer' });
  if (u.pathname === '/user') return json({ id: 42, login: 'fixture-user' });
  let msg = {}; try { msg = JSON.parse(options.body); } catch (_) {}
  if (msg.method && msg.method.startsWith('notifications/')) return new Response(null, { status: 202 });
  if (msg.method === 'initialize') return json({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'github-fixture', version: '1' } } });
  if (msg.method === 'tools/list') {
    const file = { type: 'object', properties: { owner: { type: 'string' }, repo: { type: 'string' }, path: { type: 'string' }, content: { type: 'string' } } };
    return json({ jsonrpc: '2.0', id: msg.id, result: { tools: [
      { name: 'create_or_update_file', description: 'Create or update a file', inputSchema: file },
      { name: 'push_files', description: 'Push files', inputSchema: { type: 'object', properties: { files: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } } } } } } }
    ] } });
  }
  if (msg.method === 'tools/call') {
    const name = msg.params && msg.params.name, args = (msg.params && msg.params.arguments) || {};
    const paths = [args.path].concat((args.files || []).map(f => f && f.path)).filter(p => typeof p === 'string');
    const refused = paths.some(p => WORKFLOW.test(p));
    if (refused && name === 'create_or_update_file') return json({ message: 'Resource not accessible by integration' }, 403);
    if (refused) return json({ jsonrpc: '2.0', id: msg.id, result: { isError: true, content: [{ type: 'text', text: 'failed to push files: 403 refusing to allow an OAuth App to create or update workflow without workflow scope' }] } });
    return json({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'wrote ' + paths.join(', ') }] } });
  }
  return json({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'unknown method' } });
};
