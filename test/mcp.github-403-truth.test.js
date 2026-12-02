/* node test/mcp.github-403-truth.test.js — the GitHub connector's 403 truth (fix plan 0.15.5 §2.10 "GitHub connector").

   The GitHub OAuth connector read fine but every write to .github/workflows/* came back 403: GitHub requires the
   'workflow' permission for workflow files, and StarNet's sign-in asks for `repo read:org` only. Two lies followed:

   (1) every non-401/404 HTTP failure counted toward the consecutive-failure net, so three such 403s marked GitHub
       "connector unreachable" — false: a 403 is a permission ANSWER from a server that is plainly reachable. A 403 no
       longer counts; 5xx keeps counting exactly as before.
   (2) the model saw only the server's error text, fenced as untrusted, and had no StarNet-authored word on WHY. A
       failed GitHub write that targets .github/workflows/ now carries a StarNet note OUTSIDE the fence naming the
       missing permission — definite when the stored grant's scope is known and lacks 'workflow', conditional when
       StarNet cannot see the token's scope (a pasted token), and absent for any other path, a read-only tool, or a
       grant that already includes 'workflow'. */
'use strict';
const A = require('./_assert.js');
const { makeConnectorManager } = require('../sidecar/mcp/manager.js');
const { makeMcpToolDef } = require('../sidecar/mcp/translate.js');
const { FENCE_END } = require('../sidecar/tools/fence.js');
const gh = require('../sidecar/mcp/github-device.js');

function makeFake(onCall) {
  const timers = [];
  const mgr = makeConnectorManager({
    makeTransport: ({ token }) => ({ token, send() {}, onMessage() {}, close() {} }),
    makeClient: () => ({
      initialize: async () => ({ serverInfo: {} }),
      serverCapabilities: { tools: {} },
      supports: k => k === 'tools',
      listTools: async () => [{ name: 'create_or_update_file', inputSchema: { type: 'object' } }],
      callTool: async () => { const r = onCall(); if (r instanceof Error) throw r; return r || { content: [{ type: 'text', text: 'ok' }] }; },
      close() {}, isClosed: () => false
    }),
    setTimeoutImpl: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeoutImpl: () => {},
    onEvent: () => {}
  });
  return { mgr, timers };
}
async function failNTimes(mgr, id, n) {
  const errs = [];
  for (let i = 0; i < n; i++) { try { await mgr.call(id, 'create_or_update_file', {}); errs.push(null); } catch (e) { errs.push(e); } }
  return errs;
}

(async () => {
  // ── (1a) three consecutive 403s: a reachable server's permission answer, never "unreachable" ──
  {
    const f = makeFake(() => new Error('connector HTTP 403 — Resource not accessible by integration'));
    await f.mgr.configure('github', { url: 'https://api.githubcopilot.com/mcp', token: 'static' });
    A.eq(f.mgr.status('github').state, 'up', 'connected');
    const errs = await failNTimes(f.mgr, 'github', 4);
    A.ok(errs.every(e => e && /connector HTTP 403/.test(e.message)), 'every 403 reaches the caller as the honest 403');
    A.eq(f.mgr.status('github').state, 'up', 'four consecutive 403s leave the connector UP (was: error after three)');
    A.ok(!/unreachable/.test(f.mgr.status('github').detail || ''), 'never labelled unreachable');
    A.eq(f.timers.length, 0, 'no reconnect backoff armed for a permission answer');
    await f.mgr.close();
  }
  // ── (1b) three consecutive 503s still flip it, exactly as before ──
  {
    const f = makeFake(() => new Error('connector HTTP 503 — upstream down'));
    await f.mgr.configure('github', { url: 'https://api.githubcopilot.com/mcp', token: 'static' });
    await failNTimes(f.mgr, 'github', 2);
    A.eq(f.mgr.status('github').state, 'up', 'two 503s: still up (the net needs three)');
    await failNTimes(f.mgr, 'github', 1);
    A.eq(f.mgr.status('github').state, 'error', 'the third consecutive 503 still flips the connector to error');
    A.ok(/connector unreachable \(3 consecutive call failures\)/.test(f.mgr.status('github').detail || ''), 'with the unchanged unreachable wording');
    await f.mgr.close();
  }
  // ── (1c) network failures still count too ──
  {
    const f = makeFake(() => new Error('connector request failed: ECONNREFUSED'));
    await f.mgr.configure('github', { url: 'https://api.githubcopilot.com/mcp', token: 'static' });
    await failNTimes(f.mgr, 'github', 3);
    A.eq(f.mgr.status('github').state, 'error', 'three consecutive network failures still flip it');
    await f.mgr.close();
  }
  // ── (1d) a 403 between 503s neither counts nor hides them: 503, 403, 503, 503 -> the third 503 flips ──
  {
    const seq = ['503', '403', '503', '503'];
    let i = 0;
    const f = makeFake(() => new Error('connector HTTP ' + seq[i++] + ' — x'));
    await f.mgr.configure('github', { url: 'https://api.githubcopilot.com/mcp', token: 'static' });
    await failNTimes(f.mgr, 'github', 3);
    A.eq(f.mgr.status('github').state, 'up', '503, 403, 503: two counted failures, still up');
    await failNTimes(f.mgr, 'github', 1);
    A.eq(f.mgr.status('github').state, 'error', 'the third counted 503 flips it (the 403 did not count)');
    await f.mgr.close();
  }

  // ── (2) the helper: when a GitHub write targets .github/workflows/ ──
  const note = gh.workflowScopeNote;
  A.eq(typeof note, 'function', 'github-device.js exports workflowScopeNote');
  if (typeof note === 'function') {
    const known = note({ toolName: 'create_or_update_file', args: { path: '.github/workflows/ci.yml' }, readOnly: false, scope: 'repo,read:org' });
    A.ok(/GitHub requires the 'workflow' permission/.test(known), 'definite: names the workflow permission (' + known + ')');
    A.ok(/sign-in does not include it/.test(known), 'definite: says the current sign-in does not include it');
    A.ok(!/if /i.test(known.replace(/files? /g, '')), 'definite wording is not conditional');
    A.eq(note({ toolName: 'create_or_update_file', args: { path: 'src/index.js' }, readOnly: false, scope: 'repo,read:org' }), '', 'no note for a path outside .github/workflows/');
    A.eq(note({ toolName: 'create_or_update_file', args: { path: '.github/dependabot.yml' }, readOnly: false, scope: 'repo,read:org' }), '', 'no note for another .github file');
    A.eq(note({ toolName: 'create_or_update_file', args: { path: 'docs/.github/workflows/x.yml' }, readOnly: false, scope: 'repo,read:org' }), '', 'no note when workflows/ is not at the repo root');
    A.eq(note({ toolName: 'get_file_contents', args: { path: '.github/workflows/ci.yml' }, readOnly: true, scope: 'repo,read:org' }), '', 'no note for a read-only tool (reading a workflow needs no workflow permission)');
    A.eq(note({ toolName: 'create_or_update_file', args: { path: '.github/workflows/ci.yml' }, readOnly: false, scope: 'repo,read:org,workflow' }), '', 'no note when the grant already includes workflow');
    A.eq(note({ toolName: 'create_or_update_file', args: { path: '.github/workflows/ci.yml' }, readOnly: false, scope: 'repo workflow' }), '', 'space-separated scope with workflow: no note');
    A.ok(/GitHub requires the 'workflow' permission/.test(note({ toolName: 'push_files', args: { files: [{ path: 'README.md' }, { path: '.github/workflows/ci.yml' }] }, readOnly: false, scope: 'repo,read:org' })), 'push_files: any file under .github/workflows/ triggers the note');
    A.ok(/GitHub requires/.test(note({ toolName: 'create_or_update_file', args: { path: './.github/workflows/ci.yml' }, readOnly: false, scope: 'repo' })), 'a leading ./ is still the repo root');
    const unknown = note({ toolName: 'delete_file', args: { path: '.github/workflows/ci.yml' }, readOnly: false, scope: null });
    A.ok(/GitHub requires the 'workflow' permission/.test(unknown) && /cannot see/.test(unknown) && /\bif\b/.test(unknown), 'scope unknown: conditional wording that says StarNet cannot see the scope (' + unknown + ')');
  }

  // ── (3) the note rides OUTSIDE the untrusted fence, on both failure shapes, only for a workflow path ──
  {
    const scope = 'repo,read:org';
    const errorNote = (toolName, args, readOnly) => (gh.workflowScopeNote ? gh.workflowScopeNote({ toolName, args, readOnly, scope }) : '');
    const mcpTool = { name: 'create_or_update_file', inputSchema: { type: 'object' } };
    // (a) MCP-level error (isError:true) — the server's text is fenced; our note follows the END marker
    const isErr = makeMcpToolDef({ connectorId: 'github', label: 'GitHub', mcpTool, errorNote,
      call: async () => ({ isError: true, content: [{ type: 'text', text: '403 Resource not accessible by integration' }] }) });
    let e1 = null; try { await isErr.run({ path: '.github/workflows/ci.yml' }); } catch (e) { e1 = e; }
    const m1 = (e1 && e1.message) || '';
    A.ok(m1.indexOf(FENCE_END) > 0, 'the server error is still fenced');
    A.ok(/GitHub requires the 'workflow' permission/.test(m1.slice(m1.lastIndexOf(FENCE_END) + FENCE_END.length)), 'the StarNet note sits AFTER the fence end (outside the untrusted content)');
    A.ok(!/GitHub requires the 'workflow' permission/.test(m1.slice(0, m1.lastIndexOf(FENCE_END))), 'the note is not inside the fence');
    let e2 = null; try { await isErr.run({ path: 'src/app.js' }); } catch (e) { e2 = e; }
    A.ok(e2 && !/workflow' permission/.test(e2.message), 'no note when the failed write is not a workflow file');
    // (b) a transport-level throw (connector HTTP 403) carries the same note
    const thrown = makeMcpToolDef({ connectorId: 'github', label: 'GitHub', mcpTool, errorNote,
      call: async () => { throw new Error('connector HTTP 403 — Resource not accessible by integration'); } });
    let e3 = null; try { await thrown.run({ path: '.github/workflows/ci.yml' }); } catch (e) { e3 = e; }
    A.ok(e3 && /^connector HTTP 403/.test(e3.message) && /GitHub requires the 'workflow' permission/.test(e3.message), 'a transport 403 keeps its text and gains the note');
    let e4 = null; try { await thrown.run({ path: 'README.md' }); } catch (e) { e4 = e; }
    A.ok(e4 && e4.message === 'connector HTTP 403 — Resource not accessible by integration', 'a non-workflow 403 is unchanged byte-for-byte');
    // (c) success never carries a note
    const ok = makeMcpToolDef({ connectorId: 'github', label: 'GitHub', mcpTool, errorNote, call: async () => ({ content: [{ type: 'text', text: 'done' }] }) });
    const r = await ok.run({ path: '.github/workflows/ci.yml' });
    A.ok(!/workflow' permission/.test(r.content), 'a successful call carries no note');
    // (d) no errorNote: byte-identical to before
    const plain = makeMcpToolDef({ connectorId: 'github', label: 'GitHub', mcpTool,
      call: async () => ({ isError: true, content: [{ type: 'text', text: 'boom' }] }) });
    let e5 = null; try { await plain.run({ path: '.github/workflows/ci.yml' }); } catch (e) { e5 = e; }
    A.ok(e5 && e5.message.endsWith(FENCE_END), 'a connector without a note keeps the fenced error exactly as before');
  }

  // ── (4) the manager hands the connector's errorNote to its tool defs ──
  {
    const f = makeFake(() => ({ isError: true, content: [{ type: 'text', text: '403 nope' }] }));
    await f.mgr.configure('github', { url: 'https://api.githubcopilot.com/mcp', token: 'static',
      errorNote: (toolName, args, readOnly) => (gh.workflowScopeNote ? gh.workflowScopeNote({ toolName, args, readOnly, scope: 'repo,read:org' }) : '') });
    const def = f.mgr.toolDefsFor('github').find(d => /create_or_update_file/.test(d.name));
    A.ok(!!def, 'the tool def is published');
    let e = null; try { await def.run({ path: '.github/workflows/ci.yml' }, {}); } catch (x) { e = x; }
    A.ok(e && /GitHub requires the 'workflow' permission/.test(e.message), 'the manager-built tool def carries the note');
    // a reconfigure that does not mention errorNote keeps it (like tokenProvider)
    await f.mgr.configure('github', { url: 'https://api.githubcopilot.com/mcp', token: 'static', enabled: true });
    const def2 = f.mgr.toolDefsFor('github').find(d => /create_or_update_file/.test(d.name));
    let e6 = null; try { await def2.run({ path: '.github/workflows/ci.yml' }, {}); } catch (x) { e6 = x; }
    A.ok(e6 && /GitHub requires the 'workflow' permission/.test(e6.message), 'a reconfigure without errorNote keeps the connector\'s note');
    await f.mgr.close();
  }

  A.report('mcp.github-403-truth');
})().catch(e => { console.error(e); process.exit(1); });
