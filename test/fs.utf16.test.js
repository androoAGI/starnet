'use strict';
/* node test/fs.utf16.test.js: a UTF-16 text file (Windows tools write them) stays one when an agent changes a part of it (0.17 release hold).

   fs.edit and fs.patch read every file as UTF-8 and wrote it back that way: a one-letter change left damaged text. fs.read showed such a file the
   same way, so the words an agent copied from it were not in the file. The real tools on real files; what is on the disk is read by its own mark. */
const A = require('./_assert.js');
const fs = require('node:fs'), fsp = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { makeFsTools } = require('../sidecar/tools/builtin/fs.js');
const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-utf16-'))), home = path.join(ROOT, 'hero'), at = f => path.join(home, f);
const LE = { mark: Buffer.from([0xFF, 0xFE]), to: s => Buffer.from('\ufeff' + s, 'utf16le') }, BE = { mark: Buffer.from([0xFE, 0xFF]), to: s => Buffer.from('\ufeff' + s, 'utf16le').swap16() };
const put = (f, bytes) => { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), bytes); }, on = f => fs.readFileSync(at(f));
// each is a job of its own: a fresh set of tools remembers nothing of the one before
const job = () => { const t = makeFsTools({ fsp, pathMod: path, root: ROOT }), run = tool => args => tool.run(args, { agentId: 'hero' }).then(r => r.content, e => 'REFUSED: ' + e.message);
  return { read: run(t.readTool), write: run(t.writeTool), append: run(t.appendTool), edit: run(t.editTool), patch: lines => run(t.patchTool)({ patch: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n') }) }; };

(async () => {
  try {
    for (const [name, as] of [['UTF-16', LE], ['UTF-16, high byte first', BE]]) {
      const text = 'Prüfung w\r\nzweite Zeile 😀\r\ndritte\r\n', is = (f, want, said) => A.eq([on(f).subarray(0, 2).equals(as.mark), on(f).equals(as.to(want))], [true, true], name + ': ' + said);
      put('a.txt', as.to(text)); let a = job();
      A.eq((await a.read({ path: 'a.txt' })).replace('\ufeff', ''), text, name + ': fs.read shows its words');
      A.ok(/^Edited a\.txt \(1 replacement\)\./.test(await a.edit({ path: 'a.txt', find: 'w\r\n', replace: 'W\r\n' })), name + ': a one-letter change is made');
      is('a.txt', text.replace('w\r', 'W\r'), 'it is still that text, in its own encoding, with its mark');
      await a.edit({ path: 'a.txt', find: 'zweite Zeile 😀', replace: 'Grüße 😀😀' }); is('a.txt', 'Prüfung W\r\nGrüße 😀😀\r\ndritte\r\n', 'so are whole words, accents and emoji');
      await a.edit({ path: 'a.txt', find: '\ufeffPrüfung', replace: 'Test' }); is('a.txt', 'Test W\r\nGrüße 😀😀\r\ndritte\r\n', 'the mark stays, also when the change takes it along');
      await a.append({ path: 'a.txt', content: 'Ende\r\n' }); is('a.txt', 'Test W\r\nGrüße 😀😀\r\ndritte\r\nEnde\r\n', 'an append after it fits');

      put('b.txt', as.to('eins\nzwei\ndrei\n')); a = job(); await a.read({ path: 'b.txt' });
      A.ok(/^Applied patch: 1 file changed\./.test(await a.patch(['*** Update File: b.txt', '@@', '-eins', '+ein Ü', ' zwei'])), name + ': fs.patch changes it');
      is('b.txt', 'ein Ü\nzwei\ndrei\n', 'and writes it back as it was');
      await a.patch(['*** Update File: b.txt', '*** Move to: ' + (as === LE ? 'le/c.txt' : 'be/c.txt'), '@@', ' zwei', '-drei', '+vier']); is(as === LE ? 'le/c.txt' : 'be/c.txt', 'ein Ü\nzwei\nvier\n', 'also under another name');
      A.eq(fs.existsSync(at('b.txt')), false, name + ': and the old name is gone');
      put('d.txt', as.to('eins\n')); await job().patch(['*** Move File: d.txt -> e.txt', '*** Add File: d.txt', '+neu ü', '*** Update File: e.txt', '@@', '-eins', '+zwei']);
      A.eq([on('d.txt').toString('utf8').trim(), on('e.txt').equals(as.to('zwei\n'))], ['neu ü', true], name + ': moved, changed there and replaced here in one patch, each has its own encoding'); fs.unlinkSync(at('d.txt')); fs.unlinkSync(at('e.txt'));
    }

    // what cannot be read whole is left alone, and the agent is told what to do instead
    const half = Buffer.concat([LE.to('halb a'), Buffer.from([0x61])]), wide = Buffer.from([0xFF, 0xFE, 0, 0, 0x61, 0, 0, 0, 0x62, 0, 0, 0]);
    for (const [bytes, what] of [[half, 'UTF-16 text that ends in half a character'], [wide, 'UTF-32 text']]) {
      put('h.txt', bytes); const a = job(); await a.read({ path: 'h.txt' });
      const no = 'REFUSED: nothing was changed: h.txt is ' + what + ', so replacing a part of it would damage it. Write the whole text with fs.write instead.';
      A.eq([await a.edit({ path: 'h.txt', find: 'a', replace: 'A', replace_all: true }), await a.patch(['*** Update File: h.txt', '@@', '-a', '+A'])], [no, no], what + ': a part of it is not replaced');
      A.ok(/^REFUSED: nothing was added: h\.txt is /.test(await a.append({ path: 'h.txt', content: 'x' })), what + ': nor is anything added');
      A.ok(on('h.txt').equals(bytes), what + ': it is as it was');
      await a.patch(['*** Move File: h.txt -> moved.txt']);
      A.ok(fs.existsSync(at('moved.txt')) && on('moved.txt').equals(bytes), what + ': it can still be given another name, unchanged');
      await job().patch(['*** Delete File: moved.txt']); A.eq(fs.existsSync(at('moved.txt')), false, what + ': and deleted');
    }

    const picture = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0xE9, 0xFF, 0x00, 0x80]); put('p.png', picture); await job().patch(['*** Move File: p.png -> q.png']);
    A.ok(on('q.png').equals(picture), 'a file that is no text at all is moved as it is');

    // an older Windows text (one letter, one byte): every byte that is not changed stays, accents too
    const win = s => Buffer.from(s, 'latin1'), OLD = 'caf\xe9;1\r\n\x80 5;2\r\nna\xefve;3\r\ntotal;6\r\n', SAY = n => 'REFUSED: nothing was changed: ' + n + ' is text in an older encoding, not UTF-8. Only plain letters, digits and signs can be found or put in it: leave accents and symbols out of the part you change, or write the whole text with fs.write instead.';
    put('list.csv', win(OLD)); const o = job(); A.eq(await o.read({ path: 'list.csv' }), win(OLD).toString('utf8'), 'an older Windows text is read as ever');
    A.ok(/^Edited list\.csv \(1 replacement\)\./.test(await o.edit({ path: 'list.csv', find: ';2', replace: ';20' })) && on('list.csv').equals(win(OLD.replace(';2', ';20'))), 'one number is changed, and not one accent');
    A.ok(/^Applied patch/.test(await o.patch(['*** Update File: list.csv', '*** Move to: list2.csv', '@@', '-total;6', '+total;24'])) && on('list2.csv').equals(win(OLD.replace(';2', ';20').replace(';6', ';24'))), 'nor by a patch, under a new name');
    const was = on('list2.csv'); A.eq([await o.edit({ path: 'list2.csv', find: ';3', replace: ';3 é' }), await o.edit({ path: 'list2.csv', find: 'café', replace: 'x' }), await o.patch(['*** Update File: list2.csv', '@@', '-total;24', '+é'])], [SAY('list2.csv'), SAY('list2.csv'), SAY('list2.csv')], 'an accent in the change itself is refused, with what to do'); A.ok(on('list2.csv').equals(was), 'and nothing is changed');
    // A0 is a letter in an old DOS text and a space for JavaScript: a patch beside such a line dropped it
    const dos = 'La casa est\xa0\r\nzwei\r\n'; put('dos.txt', win(dos)); const d = job(); await d.read({ path: 'dos.txt' });
    A.ok(/^REFUSED: UPDATE dos\.txt .*Could not find a match/.test(await d.patch(['*** Update File: dos.txt', '@@', ' La casa est', '-zwei', '+drei'])) && on('dos.txt').equals(win(dos)), 'a line whose last letter is missing in the patch is not that line');
    await d.patch(['*** Update File: dos.txt', '@@', '-  zwei ', '+drei']); A.ok(on('dos.txt').equals(win(dos.replace('zwei', 'drei'))), 'spaces at the edges may still differ');
    // UTF-8 with one broken letter: accents and symbols can be found and put in as ever, and the broken letter stays as it is
    const near = (a, b) => Buffer.concat([Buffer.from('grün à\n' + a + ' ✓\n'), Buffer.from([0x62, 0xE9, 0x0A]), Buffer.from(b + '\n')]); put('near.md', near('Prüfung', 'ende')); const m = job(); await m.read({ path: 'near.md' });
    await m.edit({ path: 'near.md', find: 'Prüfung ✓', replace: 'Größe ✓' }); A.ok(on('near.md').equals(near('Größe', 'ende')), 'a file with one broken letter takes an accent in an edit');
    await m.patch(['*** Update File: near.md', '@@', ' grün à', '-Größe ✓', '+Länge ✓']); A.ok(on('near.md').equals(near('Länge', 'ende')), 'and in a patch, beside a letter that ends in A0');
    await o.append({ path: 'list2.csv', content: 'last;9\r\n' }); A.ok(on('list2.csv').equals(Buffer.concat([was, Buffer.from('last;9\r\n')])), 'an append only adds');

    // UTF-8 is as ever, with and without its mark, and so is a whole new text
    put('u.txt', '\ufeffgrün\r\nzwei\r\n'); const a = job(); await a.read({ path: 'u.txt' });
    await a.edit({ path: 'u.txt', find: 'zwei', replace: 'drei' }); A.ok(on('u.txt').equals(Buffer.from('\ufeffgrün\r\ndrei\r\n')), 'UTF-8 stays UTF-8');
    await a.patch(['*** Update File: u.txt', '@@', '-drei', '+vier']); A.ok(/vier/.test(on('u.txt').toString('utf8')) && /grün/.test(on('u.txt').toString('utf8')), 'for a patch too');
    put('w.txt', LE.to('alt')); await a.read({ path: 'w.txt' }); await a.write({ path: 'w.txt', content: 'neu ü' }); A.ok(on('w.txt').equals(Buffer.from('neu ü')), 'fs.write of a whole text writes UTF-8');
  } finally { fs.rmSync(ROOT, { recursive: true, force: true }); }
  A.report('fs.utf16.test');
})().catch(e => { console.log('FAIL: fs.utf16.test threw - ' + (e && e.stack || e)); process.exit(1); });
