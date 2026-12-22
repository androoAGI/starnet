'use strict';

// No live credentials or server. Exercise the same bounded body reader, egress reader,
// attachment limits, project instructions and image fallback the group host uses.
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { Readable } = require('node:stream');
const { makeGroupRunFiles } = require('../sidecar/group-run-files.js');
const { makeProjectInstructions } = require('../sidecar/projectbless.js');
const { makeEgressReader } = require('../sidecar/egress-files.js');
const { withoutImageParts } = require('../sidecar/providers/provider.js');
const attachments = require('../sidecar/attachments.js')({ fsp, path });
const { isUntrustedSource } = require('../sidecar/taint.js');
assert.equal(isUntrustedSource({ name: 'group.read', capability: 'compute' }), true, 'shared file reads use the same protections as attachments');
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';

async function run() {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'group-run-files-'));
  try {
    const project = path.join(tmp, 'project'), workspaces = path.join(tmp, 'station'), jail = path.join(workspaces, 'agent');
    await fsp.mkdir(project);
    await fsp.mkdir(jail, { recursive: true });
    const approved = await fsp.realpath(project);
    await fsp.writeFile(path.join(project, 'AGENTS.md'), 'Use the group fixture format.');
    await fsp.writeFile(path.join(project, 'report.txt'), 'approved project');
    await fsp.writeFile(path.join(jail, 'report.txt'), 'own workspace');
    await fsp.writeFile(path.join(jail, 'private.txt'), 'private');
    let granted = true, allowFile = true, listed = true;
    const isBlessedRoot = root => granted && root === approved;
    const reader = makeEgressReader({ fsp, pathMod: path, workspaces, maxBytes: attachments.MAX_BYTES,
      guard: async (name, opts) => {
        if (!allowFile || !isBlessedRoot(path.dirname(name)) || opts.agentId !== 'agent' || opts.prompt !== null) throw new Error('refused');
      } });
    const stats = [], watched = { ...fsp, stat: async p => { stats.push(p); return fsp.stat(p); } };
    const files = makeGroupRunFiles({ fsp: watched, path, isBlessedRoot, isKnownProject: root => listed && root === approved, reader, attachments,
      projectInstructions: makeProjectInstructions({ fsp, pathMod: path }) });
    const g = { messages: [{ id: 'current', author: 'user' }], artifacts: [] };
    const t = { origin: 'current' }, ctx = { messages: [{ role: 'user', content: 'Shared context and current request.' }] };
    const plain = await files.input(g, t, ctx);
    assert.equal(plain.messages, ctx.messages);
    assert.equal(plain.suffix, '');
    assert.equal(plain.projectRoot, '');
    assert.equal(plain.initialTaint, null);
    assert.equal(files.decodeFile(await files.readFile('agent', 'report.txt')).text, 'own workspace');
    await assert.rejects(files.validateProjectRoot(jail), { status: 403 });
    await assert.rejects(files.validateProjectRoot('../project'), { status: 403 });
    g.projectRoot = await files.validateProjectRoot(approved);
    const scoped = await files.input(g, t, ctx);
    assert.equal(scoped.projectRoot, approved);
    assert.ok(scoped.suffix.includes(approved));
    assert.match(scoped.suffix, /Use the group fixture format/);
    const read = name => files.readFile('agent', name, approved);
    assert.equal(files.decodeFile(await read('report.txt')).text, 'approved project');
    await assert.rejects(read('private.txt'), { code: 'ENOENT' });
    await assert.rejects(read('../station/agent/report.txt'), /climbs out/);
    await assert.rejects(read('.env'), /protected file/);
    allowFile = false;
    await assert.rejects(read('report.txt'), /no longer approved/);
    granted = false;
    await assert.rejects(files.input(g, t, ctx), { status: 403 });
    await assert.rejects(read('report.txt'), { status: 403 });
    // approval withdrawn, the project still on the list: not "gone", the group stays refused
    assert.equal(await files.projectGone(approved), '');
    listed = false; assert.equal(await files.projectGone(approved), 'removed', 'taken off the list: the project was removed');
    stats.length = 0; assert.equal(await files.projectGone('\\\\elsewhere\\share'), 'removed'); assert.deepEqual(stats, [], 'a folder nobody approved is never looked at');
    granted = listed = true; assert.equal(await files.projectGone(approved), ''); assert.equal(await files.projectGone(''), '');
    await fsp.rename(project, path.join(tmp, 'moved'));
    assert.equal(await files.projectGone(approved), 'missing');
    await assert.rejects(files.input(g, t, ctx), { status: 403 });
    delete g.projectRoot;
    for (const why of ['missing', 'removed']) {
      const on = await files.input({ ...g, projectGone: { root: approved, why } }, t, ctx);
      assert.equal(on.projectRoot, ''); assert.ok(on.suffix.includes(approved) && /private workspace/.test(on.suffix), 'the agent is told where its files go now');
      assert.equal(/no longer exists/.test(on.suffix), why === 'missing');
    }

    const photo = (id, content = png, agentId = 'user') => ({ id, agentId, ...files.uploadFile('capture.png', content) });
    const fake = photo('text', Buffer.from('an ordinary text file').toString('base64'));
    assert.equal(files.decodeFile(fake).text, 'an ordinary text file');
    assert.throws(() => photo('bad', '#'), /Invalid file encoding/);
    const original = photo('picture');
    assert.ok(files.decodeFile(original).binary);
    g.artifacts = [original, fake, photo('prior'), photo('agent-file', png, 'agent'), photo('unsent')];
    g.messages.unshift({ id: 'previous', author: 'user', artifactIds: ['prior'] });
    g.messages.at(-1).artifactIds = ['picture', 'text', 'agent-file'];
    const vision = await files.input(g, t, ctx);
    assert.equal(vision.initialTaint, require('../sidecar/taint.js').ATTACHMENT_TAINT);
    const parts = vision.messages[0].content;
    assert.equal(parts[0].text, ctx.messages[0].content);
    assert.deepEqual(parts.filter(p => p.type === 'image_url').map(p => p.image_url.url), ['data:image/png;base64,' + png]);
    const textOnly = withoutImageParts(vision.messages, 'text-only');
    assert.match(JSON.stringify(textOnly), /image omitted/);
    assert.ok(!JSON.stringify(textOnly).includes(png));
    assert.equal(typeof ctx.messages[0].content, 'string', 'the transcript stays text');
    delete g.messages.at(-1).artifactIds;
    assert.equal((await files.input(g, t, ctx)).messages, ctx.messages, 'no image replay on later requests');
    assert.equal((await files.input(g, t, ctx)).initialTaint, null);
    assert.equal((await files.input(g, t, { ...ctx, attachedText: true })).initialTaint, require('../sidecar/taint.js').ATTACHMENT_TAINT, 'the words of an attached file guard the run as its pixels do');

    const sendBody = b => files.readRequest(Readable.from([Buffer.from(JSON.stringify(b))]));
    const padded = bytes => {
      const buf = Buffer.alloc(bytes);
      Buffer.from(png, 'base64').copy(buf);
      return buf.toString('base64');
    };
    const max = attachments.MAX_BYTES;
    const upload = await sendBody({ op: 'attach', name: 'large.png', content: padded(max) });
    const large = photo('large', upload.content);
    assert.equal(large.bytes, 8 << 20);
    assert.throws(() => photo('overflow', padded(max + 1)), { status: 413 });
    await assert.rejects(sendBody({ op: 'send', text: 'x'.repeat(2 << 20) }), { status: 413 });
    await assert.rejects(sendBody({ op: 'attach', content: 'x'.repeat(12 << 20) }), { statusCode: 413 });
    g.artifacts = [large, { ...large, id: 'newest' }];
    g.messages.at(-1).artifactIds = ['large', 'newest'];
    const limited = (await files.input(g, t, ctx)).messages[0].content;
    assert.equal(limited.filter(p => p.type === 'image_url').length, 1);
    assert.match(limited[1].text, /"large".*budget/);
    assert.match(limited[2].text, /"newest"/);
    console.log('group-run-files: project grants, file isolation, image scope, model fallback and size limits PASS');
  } finally { await fsp.rm(tmp, { recursive: true, force: true }); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
