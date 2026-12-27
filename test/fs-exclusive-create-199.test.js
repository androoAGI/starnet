/* node test/fs-exclusive-create-199.test.js — GH #199: atomic exclusive create (O_CREAT|O_EXCL via flag:'wx')
   on fs.patch Add File and Move File destinations. Proves a concurrent external file creation landing
   between the drift check and writeFile is refused by the OS kernel with EEXIST rather than silently overwritten. */
'use strict';
const A = require('./_assert.js');
const fsp = require('node:fs/promises');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { makeFsTools } = require('../sidecar/tools/builtin/fs.js');

const ROOT = path.join(os.tmpdir(), 'starnet-fs-wx-199-' + process.pid);
const ctx = { agentId: 'ag' };
const patch = body => '*** Begin Patch\n' + body + '\n*** End Patch';

async function rejectedError(p) {
  try { await p; return null; } catch (e) { return e; }
}

// Inject an external writer that creates `targetName` right AFTER the drift check (inside mkdir/before writeFile),
// exercising the exact TOCTOU window that plain writeFile('w') silently clobbered.
function makeRacingFsp(targetName, raceBytes) {
  let raced = false;
  const flagsSeen = [];
  const wrapped = new Proxy(fsp, {
    get(tg, prop) {
      if (prop === 'writeFile') {
        return async (filePath, data, opts) => {
          flagsSeen.push({ base: path.basename(String(filePath)), flag: opts && opts.flag });
          if (!raced && path.basename(String(filePath)) === targetName) {
            raced = true;
            await tg.writeFile(filePath, raceBytes, { flag: 'wx' });
          }
          return tg.writeFile(filePath, data, opts);
        };
      }
      return tg[prop];
    }
  });
  return { fsp: wrapped, flagsSeen };
}

(async () => {
  await fsp.mkdir(ROOT, { recursive: true });
  try {
    // 1. Add File colliding with a concurrent external writer (different bytes): EEXIST, external bytes untouched.
    {
      const race = makeRacingFsp('raced-diff.txt', 'external-winner\n');
      const { patchTool, readTool } = makeFsTools({ fsp: race.fsp, pathMod: path, root: ROOT });
      const err = await rejectedError(patchTool.run({ patch: patch('*** Add File: raced-diff.txt\n+agent-loser') }, ctx));
      A.ok(!!err, 'Add File rejects when an external process creates the file in the TOCTOU window');
      A.eq(err && err.code, 'EEXIST', 'rejection preserves OS EEXIST code');
      A.ok(/exclusive create refused \(EEXIST\)/.test(err && err.message), 'error names exclusive create refusal: ' + (err && err.message));
      A.eq(err && err.mutationReceipt && err.mutationReceipt.state, 'failed', 'receipt is truthfully failed (never partially-applied)');
      A.eq(err && err.mutationReceipt && err.mutationReceipt.writtenBytes, 0, 'receipt reports 0 bytes written by this patch');
      A.eq((await readTool.run({ path: 'raced-diff.txt' }, ctx)).content, 'external-winner\n', 'external creator bytes survive untouched');
      A.eq(race.flagsSeen.find(x => x.base === 'raced-diff.txt').flag, 'wx', 'Add File passed { flag: "wx" } to writeFile');
    }

    // 2. Add File colliding with IDENTICAL bytes: must STILL refuse EEXIST (never falsely read-back-verified!).
    {
      const race = makeRacingFsp('raced-same.txt', 'exact-same');
      const { patchTool } = makeFsTools({ fsp: race.fsp, pathMod: path, root: ROOT });
      const err = await rejectedError(patchTool.run({ patch: patch('*** Add File: raced-same.txt\n+exact-same') }, ctx));
      A.ok(!!err, 'Add File rejects EEXIST even when the external file has identical bytes');
      A.eq(err && err.code, 'EEXIST', 'same-content collision still surfaces EEXIST');
      A.eq(err && err.mutationReceipt && err.mutationReceipt.state, 'failed', 'same-content collision receipt is failed, not read-back-verified');
    }

    // 3. Move File colliding on destination: EEXIST refuses BEFORE source is deleted, leaving BOTH files intact.
    {
      const race = makeRacingFsp('move-dst.txt', 'external-dst');
      const { writeTool, patchTool, readTool } = makeFsTools({ fsp: race.fsp, pathMod: path, root: ROOT });
      await writeTool.run({ path: 'move-src.txt', content: 'original-src' }, ctx);
      const err = await rejectedError(patchTool.run({ patch: patch('*** Move File: move-src.txt -> move-dst.txt') }, ctx));
      A.eq(err && err.code, 'EEXIST', 'Move File rejects with EEXIST when destination is created concurrently');
      A.eq(err && err.mutationReceipt && err.mutationReceipt.state, 'failed', 'Move File EEXIST receipt is failed');
      A.eq((await readTool.run({ path: 'move-src.txt' }, ctx)).content, 'original-src', 'source file is untouched when move destination collides');
      A.eq((await readTool.run({ path: 'move-dst.txt' }, ctx)).content, 'external-dst', 'concurrently created destination survives untouched');
    }

    // 4. Multi-file patch (Update existing + Add raced): exclusive create runs FIRST, so existing file is untouched.
    {
      const race = makeRacingFsp('multi-add.txt', 'external-add');
      const { writeTool, patchTool, readTool } = makeFsTools({ fsp: race.fsp, pathMod: path, root: ROOT });
      await writeTool.run({ path: 'multi-existing.txt', content: 'keep-me' }, ctx);
      const err = await rejectedError(patchTool.run({ patch: patch([
        '*** Update File: multi-existing.txt',
        '-keep-me',
        '+should-not-land',
        '*** Add File: multi-add.txt',
        '+agent-add'
      ].join('\n')) }, ctx));
      A.eq(err && err.code, 'EEXIST', 'multi-file patch fails with EEXIST on raced add');
      A.eq(err && err.mutationReceipt && err.mutationReceipt.state, 'failed', 'multi-file patch receipt is failed (0 files mutated)');
      A.eq((await readTool.run({ path: 'multi-existing.txt' }, ctx)).content, 'keep-me', 'earlier Update File in patch is untouched because exclusive create ran first');
      A.eq((await readTool.run({ path: 'multi-add.txt' }, ctx)).content, 'external-add', 'external file survives untouched');
    }

    // 5. Same-patch Delete + Add of an existing file still succeeds (initialContent != null -> non-exclusive overwrite).
    {
      const { writeTool, patchTool, readTool } = makeFsTools({ fsp, pathMod: path, root: ROOT });
      await writeTool.run({ path: 'recreate.txt', content: 'old' }, ctx);
      const ok = await patchTool.run({ patch: patch('*** Delete File: recreate.txt\n*** Add File: recreate.txt\n+fresh') }, ctx);
      A.eq(ok.mutationReceipt.state, 'read-back-verified', 'same-patch delete+add on existing file succeeds');
      A.eq((await readTool.run({ path: 'recreate.txt' }, ctx)).content, 'fresh', 'recreated file has new content');
    }

    // 6. Real concurrent Promise.all race between two separate makeFsTools instances on real disk: exactly 1 winner.
    {
      let singleWinners = 0;
      for (let i = 0; i < 12; i++) {
        const name = 'concurrent-' + i + '.txt';
        const t1 = makeFsTools({ fsp, pathMod: path, root: ROOT });
        const t2 = makeFsTools({ fsp, pathMod: path, root: ROOT });
        const [r1, r2] = await Promise.allSettled([
          t1.patchTool.run({ patch: patch('*** Add File: ' + name + '\n+winner-one') }, ctx),
          t2.patchTool.run({ patch: patch('*** Add File: ' + name + '\n+winner-two') }, ctx)
        ]);
        const wins = [r1, r2].filter(r => r.status === 'fulfilled');
        const losses = [r1, r2].filter(r => r.status === 'rejected');
        const content = (await t1.readTool.run({ path: name }, ctx)).content;
        const expectedWinner = r1.status === 'fulfilled' ? 'winner-one' : 'winner-two';
        if (wins.length === 1 && losses.length === 1 && content === expectedWinner) singleWinners++;
      }
      A.eq(singleWinners, 12, '12/12 real concurrent Add File races produce exactly 1 winner whose bytes survive');
    }
  } finally {
    fs.rmSync(ROOT, { recursive: true, force: true });
  }
  A.report('fs-exclusive-create-199');
})().catch(e => { console.error(e); process.exitCode = 1; });
