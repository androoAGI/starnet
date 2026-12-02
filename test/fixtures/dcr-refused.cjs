'use strict';
// Test-only (also the live-proof preload): a remote MCP vendor whose DYNAMIC CLIENT REGISTRATION answers 403 with an
// HTML bot-check page (Fiverr, 11-30). Synthetic hosts only; never loaded by product code.
//   https://mcp.dcr-fixture.example.com/mcp     public tools answer WITHOUT sign-in (search_gigs)
//   https://locked.dcr-fixture.example.com/mcp  every call needs sign-in (401)
//   https://auth.dcr-fixture.example.com         the authorization server; /oauth/register is the bot wall
const dns = require('node:dns');
const AUTH = 'https://auth.dcr-fixture.example.com';
const hosts = new Set(['mcp.dcr-fixture.example.com', 'locked.dcr-fixture.example.com', 'auth.dcr-fixture.example.com']);
const lookup = dns.promises.lookup;
dns.promises.lookup = (host, options) => hosts.has(host)
  ? Promise.resolve(options && options.all ? [{ address: '93.184.215.14', family: 4 }] : { address: '93.184.215.14', family: 4 })
  : lookup(host, options);
// the page a WAF serves: if any of it reaches a message, log line or the UI, the test catches it
const BOT_PAGE = '<!DOCTYPE html><html><head><title>Access to this page has been denied</title></head><body>' +
  '<div id="px-captcha">Press &amp; Hold to confirm you are a human (and not a bot). Reference ID 7f3c-PXSECRET</div></body></html>';
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: Object.assign({ 'Content-Type': 'application/json' }, headers) });
const realFetch = globalThis.fetch;
globalThis.fetch = async (raw, opts = {}) => {
  const url = new URL(String(raw && raw.url ? raw.url : raw));
  if (!hosts.has(url.hostname)) return realFetch(raw, opts);
  const method = String(opts.method || 'GET').toUpperCase();
  if (url.hostname === 'auth.dcr-fixture.example.com') {
    if (url.pathname.startsWith('/.well-known/oauth-authorization-server') || url.pathname.startsWith('/.well-known/openid-configuration')) {
      return json({ issuer: AUTH, authorization_endpoint: AUTH + '/oauth/authorize', token_endpoint: AUTH + '/oauth/token',
        registration_endpoint: AUTH + '/oauth/register', code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] });
    }
    if (url.pathname === '/oauth/register' && method === 'POST') return new Response(BOT_PAGE, { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    return json({ error: 'not_found' }, 404);
  }
  const origin = url.protocol + '//' + url.host;
  if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) return json({ resource: origin + '/mcp', authorization_servers: [AUTH] });
  if (url.pathname !== '/mcp') return json({ error: 'not_found' }, 404);
  const www = { 'WWW-Authenticate': 'Bearer resource_metadata="' + origin + '/.well-known/oauth-protected-resource/mcp"' };
  if (url.hostname === 'locked.dcr-fixture.example.com') return json({ error: 'invalid_token' }, 401, www);
  if (method !== 'POST') return new Response(null, { status: 405 });
  let msg = {}; try { msg = JSON.parse(String(opts.body || '{}')); } catch (_) {}
  if (msg.id === undefined || msg.id === null) return new Response(null, { status: 202 });
  if (msg.method === 'initialize') return json({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: (msg.params && msg.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'dcr-fixture', version: '1' } } });
  if (msg.method === 'tools/list') return json({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'search_gigs', description: 'Search public gigs.', inputSchema: { type: 'object', properties: { q: { type: 'string' } } } }] } });
  if (msg.method === 'tools/call') return json({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'public result' }] } });
  return json({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'method not found' } });
};
