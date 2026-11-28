#!/usr/bin/env node
/*
 * upgrade-gate.mjs — `npm run test:upgrade`: does the candidate keep an EXISTING station working?
 *
 *   npm run test:upgrade                        latest released tag  ->  this working tree
 *   npm run test:upgrade -- --from v0.15.0      a station last run on 0.15.0 (people skip versions); repeatable
 *   npm run test:upgrade -- --to v0.15.4        judge a ref instead of the working tree
 *   npm run test:upgrade -- --only routine-grants,full-access-reach
 *   npm run test:upgrade:proof                  the gate's own proof: pointed at v0.15.0 -> v0.15.4 it must find the
 *                                               regressions that pair is known to hold (test/upgrade/known-regressions.json)
 *
 * WHY THIS EXISTS. The 0.15.4 audit (2026-11-20) reproduced nine regressions, and every one hit a setting a station
 * ALREADY HAD: a Full Access agent fenced, one old receipt pausing every routine, a model change stripping a routine's
 * grants. Each was a deliberate hardening with a pinned test, green in test:fast and test:http, because those gates boot
 * a fresh station on the candidate. Nothing booted the release, made the state users really hold, and then updated it.
 *
 * WHAT A RUN DOES, per scenario (test/upgrade/scenarios/*.js), each on its own scratch folders:
 *   1. boot the RELEASE (git archive of the tag) and let it write the state through its own routes;
 *   2. stop it, snapshot the folders;
 *   3. boot the RELEASE again on them and observe each check     (what the station did before the update);
 *   4. put the snapshot back at the same path, boot the CANDIDATE, observe the same checks (what it does after).
 * A check true in 3 and false in 4 is BROKE. Verdicts and the green rule: test/upgrade/judge.js.
 *
 * THE RECEIPT. A green run of the working tree, when that tree IS its commit (no tracked file differs from HEAD, wherever
 * in the repository it is), writes .dogfood/gate-receipts/<HEAD>.upgrade.json. scripts/release-preflight.mjs reads it: no
 * receipt for HEAD from the newest released tag = the cut does not proceed.
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rig = require('../test/upgrade/rig.js');
const { allocatePort } = require('../test/helpers/ports.js');
const J = require('../test/upgrade/judge.js');

const LABEL = 'test:upgrade';
const SCENARIO_DIR = join(ROOT, 'test', 'upgrade', 'scenarios');
const RECEIPTS = join(ROOT, '.dogfood', 'gate-receipts');
const RELEASE_CODE = ['sidecar', 'shared', 'frontend/app', 'package.json'];
const SCENARIO_TIMEOUT_MS = 12 * 60 * 1000;

function parseArgs(argv) {
  const out = { from: [], to: 'worktree', only: [], keep: false, json: '', prove: false, verbose: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => (a.includes('=') ? a.slice(a.indexOf('=') + 1) : argv[++i]);
    if (a.startsWith('--from')) out.from.push(val());
    else if (a.startsWith('--to')) out.to = val();
    else if (a.startsWith('--only')) out.only.push(...String(val()).split(',').map(s => s.trim()).filter(Boolean));
    else if (a.startsWith('--json')) out.json = val();
    else if (a === '--keep') out.keep = true;
    else if (a === '--prove') out.prove = true;
    else if (a === '--verbose') out.verbose = true;
    else throw new Error('unknown argument ' + a);
  }
  return out;
}

const semver = t => { const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(t); return m ? [+m[1], +m[2], +m[3]] : null; };
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
// the newest released tag: the highest vX.Y.Z in the repository (a pre-release tag is not what the fleet runs)
function latestTag() {
  const tags = rig.git(ROOT, ['tag', '--list', 'v*']).split(/\r?\n/).map(s => s.trim()).filter(semver);
  if (!tags.length) throw new Error('no vX.Y.Z tag in this repository: fetch tags (git fetch --tags) or name one with --from');
  return tags.sort((a, b) => cmp(semver(a), semver(b))).pop();
}

function loadScenarios(only) {
  const all = readdirSync(SCENARIO_DIR).filter(n => n.endsWith('.js')).sort().map(n => require(join(SCENARIO_DIR, n)));
  for (const s of all) if (!s.id || typeof s.seed !== 'function' || typeof s.observe !== 'function') throw new Error('a scenario in ' + SCENARIO_DIR + ' has no id, seed or observe');
  if (!only.length) return all;
  const unknown = only.filter(id => !all.some(s => s.id === id));
  if (unknown.length) throw new Error('no such scenario: ' + unknown.join(', ') + ' (have: ' + all.map(s => s.id).join(', ') + ')');
  return all.filter(s => only.includes(s.id));
}

// a release's own port can be slow to come free after its process ends; a refused bind is retried on the same port,
// because the page's stored state is bound to the origin and the three boots of a scenario must share one
async function bootOn(tree, sb, port, env, mode) {
  let last;
  for (let i = 0; i < 5; i++) {
    try { return await rig.boot(tree, sb, port, env, { mode }); }
    catch (e) { last = e; if (!/EADDRINUSE|EACCES|could not bind|address already in use/i.test(String(e.message))) throw e; await rig.sleep(800); }
  }
  throw last;
}

async function runScenario(sc, fromTree, toTree, opts) {
  const run = { id: sc.id, title: sc.title };
  const sb = rig.makeSandbox(sc.id);
  const llm = await rig.probeModel(sc.models || ['test/model', 'other/model'], {});
  const ctx = { sb, llm, state: {}, cut: rig.cut, from: fromTree, to: toTree, phase: 'seed', tree: fromTree, evidence: join(ROOT, '.dogfood', 'upgrade-gate', 'evidence', sc.id) };
  let st = null;
  const note = m => { if (opts.verbose) process.stdout.write('    . ' + sc.id + ': ' + m + '\n'); };
  try {
    const port = await allocatePort();
    if (sc.open) await sc.open(ctx);   // a scenario's own loopback services (a sign-in provider's endpoint)
    if (sc.plans) Object.assign(llm.plans, sc.plans(ctx));
    const env = Object.assign(rig.modelEnv(llm), sc.env ? sc.env(ctx) : {});

    // ── 1. the release founds the station and writes the state ──
    try {
      const helper = join(fromTree.dir, 'test', 'helpers', 'station.js');
      if (!existsSync(helper)) throw new Error(fromTree.ref + ' carries no test/helpers/station.js: this gate cannot found a station in that release\'s shape');
      // a scenario about the first run starts on a workspace with no station; every other one on a station the release founded
      if (!sc.fresh) require(helper).seedActiveStation(sb.ws);
      if (sc.prepare) await sc.prepare(ctx);
      st = await bootOn(fromTree.dir, sb, port, env, sc.mode);
      note('seeding on ' + fromTree.label);
      await sc.seed(st, ctx);
      if (st) { await st.stop(); st = null; }
      if (sc.afterSeed) await sc.afterSeed(ctx);
      sb.snapshot();
    } catch (e) { run.error = (e && e.message) || String(e); if (st && opts.verbose) note(st.out().slice(-1500)); return run; }

    // ── 2. what the station does on the release, after an ordinary restart ──
    try {
      ctx.phase = 'from'; ctx.tree = fromTree; llm.reset();
      st = await bootOn(fromTree.dir, sb, port, env, sc.mode);
      note('observing ' + fromTree.label);
      run.from = await sc.observe(st, ctx);
    } catch (e) { run.fromError = (e && e.stack) || String(e); }
    finally { if (st) { await st.stop(); st = null; } }

    // ── 3. the same stored state, the same questions, on the candidate ──
    try {
      sb.restore();
      ctx.phase = 'to'; ctx.tree = toTree; llm.reset();
      st = await bootOn(toTree.dir, sb, port, env, sc.mode);
      note('observing ' + toTree.label);
      run.to = await sc.observe(st, ctx);
    } catch (e) { run.toError = ((e && e.stack) || String(e)) + (st ? '\n--- station output (tail) ---\n' + st.out().slice(-2000) : ''); }
    finally { if (st) { await st.stop(); st = null; } }
    return run;
  } finally {
    if (st) { try { await st.stop(); } catch (_) { /* gone */ } }
    if (sc.close) { try { await sc.close(ctx); } catch (_) { /* gone */ } }
    await llm.close();
    if (opts.keep) process.stdout.write('    kept: ' + sb.root + '\n'); else sb.cleanup();
  }
}

function withTimeout(p, ms, what) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(what + ' did not finish within ' + Math.round(ms / 60000) + ' minutes')), ms); })]).finally(() => clearTimeout(t));
}

function printScenario(s, fromLabel, toLabel) {
  const out = ['', '== ' + s.title + '  [' + s.id + ']'];
  for (const r of s.rows) {
    out.push('  [' + r.verdict.padEnd(8) + '] ' + r.says);
    if (r.error) out.push('             ' + String(r.error).split(/\r?\n/).slice(0, 12).join('\n             '));
    if (r.verdict !== 'HELD' && r.from) out.push('             on ' + fromLabel + ': ' + (r.from.ok ? 'yes' : 'NO') + ' · ' + r.from.detail);
    if (r.verdict !== 'HELD' && r.to) out.push('             on ' + toLabel + ': ' + (r.to.ok ? 'yes' : 'NO') + ' · ' + r.to.detail);
  }
  process.stdout.write(out.join('\n') + '\n');
}

async function gatePair(fromRef, toRef, scenarios, opts) {
  const fromTree = rig.extractTree(ROOT, fromRef);
  fromTree.label = fromRef + ' (' + rig.versionOf(fromTree.dir) + ')';
  let toTree;
  if (toRef === 'worktree') toTree = { dir: ROOT, ref: 'worktree', sha: rig.git(ROOT, ['rev-parse', 'HEAD']).trim() };
  else toTree = rig.extractTree(ROOT, toRef);
  // say so when what runs is NOT the commit named: an uncommitted change is judged, but it is not that commit
  toTree.label = (toRef === 'worktree' ? 'this tree @ ' + toTree.sha.slice(0, 9) + (notTheCommit().length ? ' + uncommitted changes' : '') : toRef) + ' (' + rig.versionOf(toTree.dir) + ')';
  process.stdout.write('\n' + LABEL + ': an existing station on ' + fromTree.label + ', updated to ' + toTree.label + ' — ' + scenarios.length + ' scenario(s)\n');
  const judged = [];
  for (const sc of scenarios) {
    const t0 = Date.now();
    let run;
    try { run = await withTimeout(runScenario(sc, fromTree, toTree, opts), SCENARIO_TIMEOUT_MS, 'scenario ' + sc.id); }
    catch (e) { run = { id: sc.id, title: sc.title, error: (e && e.message) || String(e) }; }
    const j = J.judgeScenario(run);
    j.ms = Date.now() - t0;
    judged.push(j);
    printScenario(j, fromTree.label, toTree.label);
  }
  return { from: fromTree, to: toTree, scenarios: judged, summary: J.summarize(judged) };
}

// what the working tree holds that HEAD does not; [] when the tree IS that commit (rig.notTheCommit: every tracked path that
// differs, wherever it is, and, as before, a file git does not track yet under the code this gate runs)
function notTheCommit() {
  return rig.notTheCommit(ROOT, RELEASE_CODE.concat(['test/upgrade', 'scripts/upgrade-gate.mjs']));
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const scenarios = loadScenarios(a.only);

  if (a.prove) {
    const known = JSON.parse(readFileSync(join(ROOT, 'test', 'upgrade', 'known-regressions.json'), 'utf8'));
    const need = known.broke.filter(id => scenarios.some(s => id.startsWith(s.id + '/')));
    const res = await gatePair(known.from, known.to, scenarios, a);
    const p = J.proves(res.summary, need);
    process.stdout.write('\n-- proof: the regressions ' + known.from + ' -> ' + known.to + ' is known to hold --\n');
    for (const id of need) process.stdout.write('  [' + (p.found.includes(id) ? 'FOUND ' : 'MISSED') + '] ' + id + '\n');
    const extra = res.summary.broke.filter(id => !need.includes(id));
    for (const id of extra) process.stdout.write('  [ALSO  ] ' + id + ' (broke, not in the known list)\n');
    if (res.summary.errors.length) process.stdout.write('  could not be observed: ' + res.summary.errors.join(', ') + '\n');
    const ok = p.ok && !res.summary.errors.length;
    process.stdout.write((ok ? LABEL + ':proof: OK — the gate goes red on ' + known.from + ' -> ' + known.to + ' for all ' + need.length + ' known regression(s)'
      : LABEL + ':proof: RED — the gate ' + (p.missed.length ? 'MISSED ' + p.missed.length + ' known regression(s): ' + p.missed.join(', ') : 'could not observe every scenario')) + '\n');
    process.exit(ok ? 0 : 1);
  }

  const froms = a.from.length ? a.from : [latestTag()];
  const results = [];
  for (const f of froms) results.push(await gatePair(f, a.to, scenarios, a));

  let allGreen = true;
  const lines = [];
  for (const r of results) {
    const s = r.summary;
    if (!s.green) allGreen = false;
    if (s.carried.length) process.stdout.write('\nalready broken on ' + r.from.ref + ', still broken (not this update\'s doing; each needs its own decision):\n  ' + s.carried.join('\n  ') + '\n');
    if (s.repaired.length) process.stdout.write('\nrepaired since ' + r.from.ref + ':\n  ' + s.repaired.join('\n  ') + '\n');
    if (s.broke.length) process.stdout.write('\nthe update from ' + r.from.ref + ' breaks:\n  ' + s.broke.join('\n  ') + '\n');
    lines.push(J.summaryLine(LABEL, s, r.from.ref, r.to.ref === 'worktree' ? r.to.sha.slice(0, 9) : r.to.ref));
  }

  const report = { label: LABEL, at: new Date().toISOString(), green: allGreen, scenarios: scenarios.map(s => s.id), partial: a.only.length > 0,
    pairs: results.map(r => ({ from: r.from.ref, fromSha: r.from.sha, fromVersion: rig.versionOf(r.from.dir), to: r.to.ref, toSha: r.to.sha, counts: r.summary.counts,
      broke: r.summary.broke, errors: r.summary.errors, carried: r.summary.carried, repaired: r.summary.repaired, scenarios: r.scenarios })) };
  if (a.json) { mkdirSync(dirname(resolve(a.json)), { recursive: true }); writeFileSync(resolve(a.json), JSON.stringify(report, null, 2) + '\n'); }

  // the receipt: only for the working tree, only when that tree IS a commit, only for the whole scenario set
  if (a.to === 'worktree') {
    const dirty = notTheCommit();
    const head = results[0].to.sha;
    if (!allGreen) process.stdout.write('\nno receipt: the gate is red\n');
    else if (a.only.length) process.stdout.write('\nno receipt: --only ran a subset of the scenarios\n');
    else if (dirty.length) process.stdout.write('\nno receipt: what ran is not commit ' + head.slice(0, 9) + ': ' + dirty.length + ' path(s) in the working tree differ from it (' + dirty.slice(0, 20).map(l => l.slice(3)).join(', ') + (dirty.length > 20 ? ', and ' + (dirty.length - 20) + ' more' : '') + '). Commit or restore them, then run the gate again.\n');
    else {
      mkdirSync(RECEIPTS, { recursive: true });
      const rec = { commit: head, gate: 'upgrade', green: true, at: report.at, from: results.map(r => ({ tag: r.from.ref, sha: r.from.sha, version: rig.versionOf(r.from.dir) })),
        scenarios: report.scenarios, counts: results.map(r => r.summary.counts), carried: [...new Set(results.flatMap(r => r.summary.carried))], lastLine: lines[lines.length - 1] };
      writeFileSync(join(RECEIPTS, head + '.upgrade.json'), JSON.stringify(rec, null, 2) + '\n');
      process.stdout.write('\nreceipt: .dogfood/gate-receipts/' + head + '.upgrade.json\n');
    }
  }
  process.stdout.write('\n' + lines.join('\n') + '\n');
  process.exit(allGreen ? 0 : 1);
}

main().catch(e => { process.stdout.write('\n' + LABEL + ': RED — the gate itself failed: ' + ((e && e.stack) || e) + '\n'); process.exit(1); });
