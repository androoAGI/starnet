/* node test/prep-017-seams.test.js — regression proofs for the 5 cross-merge seam fixes preparing v0.17.0:
   1. GH #97 external webhook job cancel stays open during graceful update drain (while fires return 503 UPDATE_DRAINING).
   2. Antigravity auth / quota_exhausted errors keep Antigravity wording & provider id (never ChatGPT / generic key copy).
   3. Tauri harness_store_provider_key keys off KEYCHAIN_PROVIDERS so keyless "antigravity" never writes an orphan keychain slot.
   4. GH #214 snapshot + reconcileBackgroundAsks preserve outsideContent, outsideSource, exactCommand, tooLongForSession, deadlineAt on reload.
   5. GH #217 onboarding defers CUSTOM setBaseUrl into validateAndSetKey(key, 'custom', model, baseUrl) so rejected keys never persist baseUrl. */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./_assert.js');
const { readSidecarSource } = require('./helpers/source');
const Recovery = require('../sidecar/station-recovery.js');
const { writeFileDurable } = require('../sidecar/durable-write.js');
const { makeUpdatePreparation } = require('../sidecar/update-preparation.js');
const Friendly = require('../frontend/app/friendlyerror.js');

const ROOT = path.resolve(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

(async () => {
  // ---- 1. GH #97 x Update Graceful Drain ----
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-prep017-'));
  try {
    const workspace = path.join(sandbox, 'workspaces');
    fs.mkdirSync(workspace);
    fs.writeFileSync(path.join(workspace, 'agent.save.json'), JSON.stringify({ version: 5, updatedAt: 99, agent: { id: 'agent' } }));

    let t = 10000;
    let rows = [{ runId: 'run-hook', agentId: 'scout', lineId: 'line-a' }];
    let seq = 0;
    const prep = makeUpdatePreparation({
      fs, path, recovery: Recovery, writeDurable: writeFileDurable, workspaceRoot: workspace,
      now: () => t, newId: () => 'prep-' + (++seq), appVersion: () => '0.17.0',
      liveRuns: () => rows.length,
      liveRunList: () => rows.map(r => Object.assign({ source: 'api', startedAt: 9000, state: 'running' }, r)),
      abortRuns: () => { rows = []; },
      onFreeze: () => {}, onThaw: () => {},
      drainSettleMs: 100, drainLeaseMs: 60000, drainPollMs: 25,
      sleep: () => new Promise(resolve => setImmediate(() => { t += 25; resolve(); }))
    });
    const started = await prep.prepare({ waitForRuns: true, targetVersion: '0.17.0', browserStore: { 'starnet.save': '{"v":1}' } });
    A.eq(started.draining, true, 'prepare enters draining state while a run is live');

    const fire = prep.beginRequest('POST', '/api/hooks/trg_abcd1234');
    A.eq([fire.ok, fire.code], [false, 'UPDATE_DRAINING'], 'webhook fire is refused with UPDATE_DRAINING while draining');
    A.notThrows(() => fire.release(), 'refused fire ticket still exposes release()');

    const delCancel = prep.beginRequest('DELETE', '/api/hooks/trg_abcd1234/jobs/job-1234abcd');
    A.eq([delCancel.ok, delCancel.tracked], [true, true], 'DELETE webhook job cancel is allowed & tracked during drain');
    delCancel.release();

    const postCancel = prep.beginRequest('POST', '/api/hooks/trg_abcd1234/jobs/job-1234abcd/cancel');
    A.eq([postCancel.ok, postCancel.tracked], [true, true], 'POST /cancel webhook job stop is allowed & tracked during drain');
    postCancel.release();

    const postStop = prep.beginRequest('POST', '/api/hooks/trg_abcd1234/jobs/job-1234abcd/stop?key=secret');
    A.eq([postStop.ok, postStop.tracked], [true, true], 'POST /stop webhook job stop with query key is allowed & tracked during drain');
    postStop.release();

    prep.cancel();

    // Hard freeze still refuses webhook cancel
    const frozenPrep = makeUpdatePreparation({
      fs, path, recovery: Recovery, writeDurable: writeFileDurable, workspaceRoot: workspace,
      now: () => t, newId: () => 'freeze-' + (++seq), appVersion: () => '0.17.0',
      liveRuns: () => 0, liveRunList: () => [], abortRuns: () => {},
      onFreeze: () => {}, onThaw: () => {}
    });
    const frozenRes = await frozenPrep.prepare({ targetVersion: '0.17.0', browserStore: { 'starnet.save': '{"v":1}' } });
    A.eq([frozenRes.ok, frozenRes.frozen], [true, true], 'immediate prepare freezes the station');
    const frozenCancel = frozenPrep.beginRequest('DELETE', '/api/hooks/trg_abcd1234/jobs/job-1234abcd');
    A.eq([frozenCancel.ok, frozenCancel.code], [false, 'UPDATE_MUTATIONS_FROZEN'], 'hard freeze still refuses webhook cancel');
    frozenPrep.cancel();

    const sidecarSrc = readSidecarSource();
    A.ok(/ticket\.code === 'UPDATE_DRAINING' \? 'StarNet is draining for an update/.test(sidecarSrc),
      'serveTriggerHook reports draining wording when ticket.code is UPDATE_DRAINING');
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }

  // ---- 2. Antigravity x FriendlyError / Pre-run Refusals ----
  {
    const authErr = Friendly.friendlyError(
      'Antigravity is not signed in. Press SIGN IN on the ANTIGRAVITY card (Settings), then send this again.',
      null,
      { code: 'auth', provider: 'antigravity' }
    );
    A.eq(authErr.kind, 'auth', 'antigravity auth error keeps kind auth');
    A.eq(authErr.provider, 'antigravity', 'antigravity auth error identifies provider antigravity');
    A.ok(/Antigravity/i.test(authErr.userMessage) && !/ChatGPT|add a provider key/i.test(authErr.userMessage),
      'antigravity auth copy names Antigravity, never ChatGPT or API keys: ' + authErr.userMessage);

    const quotaErr = Friendly.friendlyError(
      'Antigravity says this Google plan is out of quota for now: exhausted',
      null,
      { code: 'quota_exhausted', provider: 'antigravity' }
    );
    A.eq(quotaErr.kind, 'quota_exhausted', 'antigravity quota error keeps kind quota_exhausted');
    A.eq(quotaErr.provider, 'antigravity', 'antigravity quota error identifies provider antigravity');
    A.ok(/Your Antigravity plan allowance is used up/.test(quotaErr.userMessage) && !/ChatGPT/i.test(quotaErr.userMessage),
      'antigravity quota copy names Antigravity plan, never ChatGPT: ' + quotaErr.userMessage);

    const quotaViaOpt = Friendly.friendlyError('plan limit reached', null, { code: 'quota_exhausted', provider: 'antigravity' });
    A.eq(quotaViaOpt.provider, 'antigravity', 'quota_exhausted falls back to opts.provider for subscription providers');
    A.ok(/Your Antigravity plan allowance is used up/.test(quotaViaOpt.userMessage),
      'quota_exhausted uses opts.provider copy when raw text omits provider name');

    const runnerSrc = read('sidecar', 'agy', 'runner.js');
    A.ok(/endPayload\.failureProvider = 'antigravity'/.test(runnerSrc),
      'sidecar/agy/runner.js stamps failureProvider on agent.run.end failures');
  }

  // ---- 3. Antigravity x Tauri commands_keys.rs ----
  {
    const keysRs = read('src-tauri', 'src', 'commands_keys.rs');
    const credsRs = read('src-tauri', 'src', 'credentials.rs');
    A.ok(/if KEYCHAIN_PROVIDERS\.contains\(&provider_id\)/.test(keysRs),
      'harness_store_provider_key gates OS keychain writes strictly on KEYCHAIN_PROVIDERS');
    A.ok(/"antigravity" \| "agy" \| "google-antigravity" => "antigravity"/.test(credsRs),
      'credentials.rs still recognizes antigravity as a known provider');
    const listMatch = /const KEYCHAIN_PROVIDERS: \[&str; \d+\] = \[([\s\S]*?)\];/.exec(credsRs);
    A.ok(!!listMatch && !/"antigravity"/.test(listMatch[1]),
      'KEYCHAIN_PROVIDERS excludes keyless antigravity');
  }

  // ---- 4. GH #214 Reload Rehydration of Background Worker Asks ----
  {
    const sidecarSrc = readSidecarSource();
    A.ok(/if \(ask && ask\.outsideContent === true\) \{ row\.outsideContent = true; if \(ask\.outsideSource\) row\.outsideSource = ask\.outsideSource; \}/.test(sidecarSrc),
      'handleStateSnapshot serializes outsideContent and outsideSource on pending prompts');

    const chatSrc = read('frontend', 'app', 'chat.js');
    const fnStart = chatSrc.indexOf('  function reconcileBackgroundAsks(snap) {');
    const fnEnd = chatSrc.indexOf('\n  }\n', fnStart) + 5;
    A.ok(fnStart > 0 && fnEnd > fnStart, 'located reconcileBackgroundAsks in frontend/app/chat.js');

    const emitted = [];
    const ctx = vm.createContext({
      reannounced: new Set(),
      settledPromptNotices: new Set(),
      Channels: { allPending: () => [], clearPending: () => {} },
      U: { bus: { emit: (name, ev) => emitted.push({ name, ev }) } },
      fileBackgroundAsk: () => false,
      settlePromptNotice: () => {},
      retireConsentCard: () => {},
      Delegated: {},
      NeedsYou: {},
      App: {},
      console
    });
    vm.runInContext(chatSrc.slice(fnStart, fnEnd) + '\n;this.reconcileBackgroundAsks = reconcileBackgroundAsks;', ctx);
    ctx.reconcileBackgroundAsks({
      ts: 50000,
      prompts: [{
        background: true,
        promptId: 'p-214',
        runId: 'run-lead',
        leadAgentId: 'agent',
        workerAgentId: 'scout',
        workerRunId: 'run-worker',
        workerStreamId: 'ws-worker',
        streamId: 'ws-lead',
        tool: 'shell.exec',
        scope: 'write',
        argsSummary: 'echo hi',
        askedAt: 49000,
        exactCommand: true,
        tooLongForSession: true,
        outsideContent: true,
        outsideSource: 'mcp__gmail__list_threads',
        deadlineAt: 170000
      }]
    });
    A.eq(emitted.length, 1, 'reconcileBackgroundAsks emits one permission.prompt');
    const ev = emitted[0].ev;
    A.eq(ev.outsideContent, true, 'rehydrated background ask preserves outsideContent');
    A.eq(ev.outsideSource, 'mcp__gmail__list_threads', 'rehydrated background ask preserves outsideSource');
    A.eq(ev.exactCommand, true, 'rehydrated background ask preserves exactCommand');
    A.eq(ev.tooLongForSession, true, 'rehydrated background ask preserves tooLongForSession');
    A.eq(ev.deadlineAt, 170000, 'rehydrated background ask preserves deadlineAt');
  }

  // ---- 5. GH #217 Onboarding Atomic CUSTOM baseUrl ----
  {
    const appSrc = read('frontend', 'app', 'app.js');
    A.ok(/if \(providerNeedsBaseUrl\(pickedProvider\) && Harness\.setBaseUrl && !\(pickedProvider === 'custom' && key && Harness\.validateAndSetKey\)\)/.test(appSrc),
      'onboarding skips premature setBaseUrl when validating a CUSTOM key');
    A.ok(/Harness\.validateAndSetKey\(key, pickedProvider, model, pickedProvider === 'custom' \? baseUrl : ''\)/.test(appSrc),
      'onboarding passes CUSTOM baseUrl into validateAndSetKey for atomic save');
  }

  A.report('prep-017-seams.test');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
