'use strict';
/* test/backup-import-sniff.test.js — both import doors name WHAT the picked file is before parsing it (Mac -> Windows
   import, 11-30: every failure read "file is not valid JSON", a read the reader refused included).
   RESTORE BACKUP (Backup.importFile) and SETTINGS › APP & BACKUP › IMPORT STATION (the real stationui.js change handler,
   sliced out and run) each get: a zip, a macOS "._" AppleDouble file, an empty file, a cut-off copy, a reader error and a
   recovery bundle, each with its own words; a leading byte-order mark is dropped; a valid backup still imports. */
const fs = require('node:fs'), path = require('node:path');
const A = require('./_assert.js');

const values = new Map();
global.localStorage = { getItem: k => (values.has(k) ? values.get(k) : null), setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k) };
let textReads = 0, textFails = null;
// the browser reader at its boundary: a Blob reads its real bytes as UTF-8; a plain string (the older tests' shape) reads as itself
global.FileReader = class {
  readAsText(file) {
    textReads++;
    if (textFails) { this.error = textFails; Promise.resolve().then(() => { if (this.onerror) this.onerror(); }); return; }
    // a pick the reader cannot open (the unreadable fixture has no bytes behind it) fails the way the browser does
    const text = typeof file === 'string' ? Promise.resolve(file) : typeof file.text === 'function' ? file.text() : Promise.reject({ name: 'NotReadableError' });
    text.then(t => { this.result = t; this.onload(); }, e => { this.error = e; if (this.onerror) this.onerror(); });   // no onerror wired = the pick fails silently
  }
};
const Backup = require('../frontend/app/backup.js');

const bytes = (...xs) => new Uint8Array(xs);
const backupDoc = { schema: Backup.SCHEMA, version: Backup.VERSION, agentName: 'ORION', store: { 'starnet.save': JSON.stringify({ name: 'ORION' }), 'starnet.theme': 'amber' } };
const backupText = JSON.stringify(backupDoc, null, 2);
const zip = new File([bytes(0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0, 8, 0), 'starnet-backup.json'], 'starnet-backup.zip');
const appleDouble = new File([bytes(0x00, 0x05, 0x16, 0x07, 0x00, 0x02, 0x00, 0x00), 'Mac OS X        ', bytes(0, 0, 0, 2)], '._starnet-backup.json');
const empty = new File([], 'starnet-backup.json');
const cut = backupText.slice(0, Math.floor(backupText.length / 2));
const truncated = new File([cut], 'starnet-backup.json');
const recoveryText = JSON.stringify({ schema: 'starnet.station-recovery', version: 1, createdAt: 1, files: [{ path: 'a', value: 'x'.repeat(4096) }] }, null, 2);
const recovery = new File([recoveryText], 'starnet-recovery.json');
const unreadableHead = { name: 'starnet-backup.json', size: 900, slice: () => ({ arrayBuffer: async () => { throw Object.assign(new Error('The requested file could not be read'), { name: 'NotReadableError' }); } }) };

(async () => {
  /* ---- door 1: RESTORE BACKUP (Backup.importFile) ---- */
  const imp = async f => Backup.importFile(f);
  let r = await imp(zip);
  A.ok(!r.ok && /zip archive/.test(r.error) && /Unzip it first/.test(r.error), 'a zip says it is a zip and to unzip it first: ' + r.error);
  r = await imp(appleDouble);
  A.ok(!r.ok && /macOS metadata file/.test(r.error) && r.error.includes('"starnet-backup.json"') && r.error.includes('without the "._" prefix'),
    'an AppleDouble "._" file names the real file to pick: ' + r.error);
  r = await imp(empty);
  A.ok(!r.ok && /empty \(0 bytes\)/.test(r.error), 'an empty file says empty with its byte count: ' + r.error);
  r = await imp(truncated);
  A.ok(!r.ok && r.error.includes('cut off (' + Buffer.byteLength(cut) + ' bytes'), 'a cut-off copy says so with its byte count: ' + r.error);
  r = await imp(unreadableHead);
  A.ok(!r.ok && /could not be read \(NotReadableError\)/.test(r.error) && !/JSON/.test(r.error), 'a refused read is a read error, never "not valid JSON": ' + r.error);
  textFails = { name: 'NotReadableError', message: 'gone' };
  r = await imp(new File([backupText], 'starnet-backup.json'));
  textFails = null;
  A.ok(!r.ok && /could not be read \(NotReadableError\)/.test(r.error) && !/JSON/.test(r.error), 'a reader error while reading the text is a read error too: ' + r.error);
  const readsBefore = textReads;
  r = await imp(recovery);
  A.ok(!r.ok && /recovery bundle/.test(r.error) && r.error.includes('SETTINGS › APP & BACKUP › RECOVERY BUNDLE') && /station recovery tool/.test(r.error),
    'a recovery bundle points at the recovery tool: ' + r.error);
  A.eq(textReads, readsBefore, 'a recovery bundle is recognised from its first bytes, never read whole');
  r = await imp(JSON.stringify({ schema: 'starnet.station-recovery', version: 1 }));
  A.ok(!r.ok && /recovery bundle/.test(r.error), 'a compact recovery bundle is named after parsing too: ' + r.error);
  r = await imp('hello, not json');
  A.eq(r, { ok: false, error: 'file is not valid JSON' }, 'plain garbage keeps today\'s words');

  // r7page-3 (12-24): each button's file, given to the other button, was "not a StarNet backup file"
  r = await imp(JSON.stringify({ starnetExport: 1, exportedAt: 1, app: {}, sections: {} }));
  A.ok(!r.ok && /STATION BACKUP/.test(r.error) && /IMPORT STATION/.test(r.error), 'a station backup is named, with the button that takes it: ' + r.error);

  values.clear();
  r = await imp('﻿' + backupText);
  A.ok(r.ok === true, 'a leading byte-order mark is dropped before parsing: ' + JSON.stringify(r));
  values.clear();
  r = await imp(new File([backupText], 'starnet-backup.json'));
  A.ok(r.ok === true && r.agentName === 'ORION' && r.records === 2, 'a valid backup still imports: ' + JSON.stringify(r));
  A.eq(values.get('starnet.theme'), 'amber', 'its records land as before');
  values.clear();
  r = await imp(backupText);
  A.ok(r.ok === true && r.records === 2, 'the plain-text path the older tests use still imports');
  A.eq(Backup.validate({ schema: 'nope' }), 'not a StarNet backup file', 'validate() is unchanged');

  /* ---- door 2: SETTINGS › APP & BACKUP › IMPORT STATION (the actual change handler) ---- */
  const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'stationui.js'), 'utf8');
  const marker = "fileIn.addEventListener('change', () => {";
  const body = A.fnBody(src, marker);
  A.ok(body && body.length < 8000, 'the IMPORT STATION change handler is sliced on its own (' + (body ? body.length : 0) + ' chars)');
  const door = async file => {
    const out = { msgs: [], posts: [] };
    const fileIn = { files: [file], value: 'picked', addEventListener: (ev, fn) => { out.handler = fn; } };
    const Harness = { api: { post: async (route, payload) => { out.posts.push({ route, payload }); return { ok: false, j: { error: 'fixture stop' } }; } } };
    const install = new Function('fileIn', 'setMsg', 'sfx', 'Backup', 'Harness', 'FileReader', body + ');');
    install(fileIn, t => out.msgs.push(t), () => {}, Backup, Harness, global.FileReader);
    out.handler();
    for (let i = 0; i < 20; i++) await new Promise(res => setImmediate(res));
    out.last = out.msgs[out.msgs.length - 1];
    return out;
  };
  let d = await door(zip);
  A.ok(/zip archive/.test(d.last) && !d.posts.length, 'IMPORT STATION: a zip says unzip it first and posts nothing: ' + d.last);
  d = await door(appleDouble);
  A.ok(/macOS metadata file/.test(d.last) && d.last.includes('"starnet-backup.json"') && !d.posts.length, 'IMPORT STATION: an AppleDouble file names the real file: ' + d.last);
  d = await door(empty);
  A.ok(/empty \(0 bytes\)/.test(d.last), 'IMPORT STATION: an empty file says so: ' + d.last);
  d = await door(truncated);
  A.ok(d.last && d.last.includes('cut off (' + Buffer.byteLength(cut) + ' bytes'), 'IMPORT STATION: a cut-off copy says so: ' + d.last);
  d = await door(unreadableHead);
  A.ok(/could not be read \(NotReadableError\)/.test(d.last) && !/valid StarNet backup/.test(d.last), 'IMPORT STATION: a refused read is a read error: ' + d.last);
  d = await door(recovery);
  A.ok(/recovery bundle/.test(d.last) && !d.posts.length, 'IMPORT STATION: a recovery bundle points at the recovery tool (and is never posted): ' + d.last);
  d = await door(new File(['hello'], 'x.json'));
  A.eq(d.last, 'that is not a valid StarNet backup file', 'IMPORT STATION: plain garbage keeps this door\'s words');
  d = await door(new File([backupText], 'starnet-backup.json'));
  A.ok(/EXPORT AGENT/.test(d.last) && /RESTORE BACKUP/.test(d.last) && !d.posts.length, 'IMPORT STATION: an agent backup is named, with the button that takes it: ' + d.last);
  const envelope = { starnetExport: 1, exportedAt: 1, sections: {} };
  d = await door(new File(['﻿' + JSON.stringify(envelope)], 'station.json'));
  A.ok(d.posts.length === 1 && d.posts[0].route === '/api/config/import' && JSON.stringify(d.posts[0].payload.envelope) === JSON.stringify(envelope),
    'IMPORT STATION: a valid configuration export (BOM or not) is posted exactly as before');
  A.report('backup-import-sniff');
})().catch(e => { A.ok(false, 'threw: ' + (e && e.stack || e)); A.report('backup-import-sniff'); });
