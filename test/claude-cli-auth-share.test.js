/* node test/claude-cli-auth-share.test.js — `claude auth status` is asked once at a time (2026-11-22, a 30 s cold start).
   The station's readiness, the provider's catalog, the payer check and the sign-in tile each asked the CLI on their own,
   so a boot launched the 378 MB exe several times at once on a cold disk. Callers asking the same CLI about the same
   identity while a check runs share it; each gets its own copy; the next question after it settles is asked fresh. */
'use strict';
const A = require('./_assert.js');
const { EventEmitter } = require('events');
const { makeCliHost } = require('../sidecar/providers/claude-cli.js');

function fakeCli(answer) {
  const spawned = [];
  function spawn(file, args, o) {
    const c = new EventEmitter();
    const s = () => { const e = new EventEmitter(); e.setEncoding = () => {}; return e; };
    c.stdout = s(); c.stderr = s(); c.exitCode = null; c.pid = 0; c.kill = () => true;
    spawned.push({ file, args, dir: (o && o.env && o.env.CLAUDE_CONFIG_DIR) || '' });
    setTimeout(() => { c.stdout.emit('data', JSON.stringify(answer)); c.exitCode = 0; c.emit('close', 0); }, 40);
    return c;
  }
  return { spawn, spawned };
}
const base = (cli, extra) => Object.assign({ spawn: cli.spawn, bin: 'C:/cli/claude.exe', platform: 'win32', env: { PATH: '' },
  os: { tmpdir: () => 'C:/tmp' }, fs: { statSync: () => ({ isFile: () => true }) } }, extra || {});

(async () => {
  const cli = fakeCli({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' });
  const a = makeCliHost(base(cli)), b = makeCliHost(base(cli)), c = makeCliHost(base(cli));
  const answers = await Promise.all([a.authStatus(), b.authStatus(), c.authStatus(), a.authStatus()]);
  A.eq(cli.spawned.filter(x => x.args.join(' ') === 'auth status').length, 1, 'four callers asking at once launch the CLI once');
  A.ok(answers.every(st => st.installed === true && st.loggedIn === true && st.subscription === 'max'), 'and every caller gets the answer');
  A.ok(answers[0] !== answers[1] && answers[1] !== answers[2], 'each its own copy: one caller changing its answer never changes another\'s');
  await a.authStatus();
  A.eq(cli.spawned.length, 2, 'a question after the shared check settled is asked fresh, never served stale');

  // a different identity is a different question
  const cli2 = fakeCli({ loggedIn: false });
  const primary = makeCliHost(base(cli2)), extra = makeCliHost(base(cli2, { configDir: 'C:/acct/2' }));
  const [p, e] = await Promise.all([primary.authStatus(), extra.authStatus()]);
  A.eq(cli2.spawned.length, 2, 'the primary sign-in and an extra account are asked separately');
  A.eq(cli2.spawned.map(x => x.dir).sort().join('|'), '|C:/acct/2', 'each under its own config folder');
  A.ok(p.loggedIn === false && e.loggedIn === false && p.error && p.error.code === 'provider_not_configured', 'a signed-out answer is still the honest signed-out answer');

  // separate CLI hosts in tests (their own spawn) never share
  const x = fakeCli({ loggedIn: true }), y = fakeCli({ loggedIn: false });
  const [sx, sy] = await Promise.all([makeCliHost(base(x)).authStatus(), makeCliHost(base(y)).authStatus()]);
  A.ok(sx.loggedIn === true && sy.loggedIn === false && x.spawned.length === 1 && y.spawned.length === 1, 'two different CLIs never share an answer');
  A.report('claude-cli-auth-share');
})().catch(e => { console.error(e); process.exit(1); });
