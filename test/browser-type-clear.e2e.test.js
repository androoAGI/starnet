/* node test/browser-type-clear.e2e.test.js — browser.type { clear: true } on REAL Chromium (2026-11-30).
   A customer (Windows 0.15.4) and GH #189 (TikTok's rich caption editor) hit the same wall: the agent could not
   REPLACE a prefilled field. type() clicked to focus and inserted at the caret, so 'new' into an input holding 'old'
   produced 'oldnew' and the call still said "typed". `clear: true` selects the field's existing content first so the
   insert replaces it, and every type now reads the settled field back so the agent can see what the field holds.
   Driven through the real session (ref -> driver) against served fixtures: input, textarea, contenteditable, empty
   replacement, accented/emoji text, a React-style controlled input, read-only and disabled fields (left unchanged and
   said so), a password field (its value is never echoed), a cross-origin frame's input, and the DEFAULT path still
   appending exactly as before. Skips loudly when no Chromium is installed. */
'use strict';
const A = require('./_assert.js');
const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { makeBrowserTools, _internals: T } = require('../sidecar/tools/builtin/browser.js');

const PAGE = (body, head) => '<!doctype html><meta charset=utf-8><title>type clear</title>' + (head || '')
  + '<style>input,textarea,[contenteditable]{display:block;font-size:18px;width:420px;margin:6px}textarea{height:60px}</style><body>' + body + '</body>';
const FIELDS = PAGE(
  '<input id=i value="old">' +
  '<textarea id=t>old text\nsecond line</textarea>' +
  '<div id=ce contenteditable=true role=textbox tabindex=0><p>old <b>rich</b> text</p><p>another block</p></div>' +
  '<input id=u value="unicode-slot">' +
  '<input id=r value="locked" readonly>' +
  '<input id=x value="switched-off" disabled>' +
  '<input id=ctl>' +
  '<input id=pw type=password value="hunter2">' +
  '<input id=app value="keep">' +
  '<textarea id=empty>to be emptied</textarea>' +
  '<input id=tool value="via the tool">',
  /* React-style CONTROLLED input: the page owns the value in state, re-renders it through the native value setter,
     and only learns of a change from an input event (what React's onChange is built on). */
  '<script>addEventListener("DOMContentLoaded",()=>{' +
  'const el=document.getElementById("ctl");const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set;' +
  'window.ctl={state:"prefilled",inputs:0};set.call(el,window.ctl.state);' +
  'el.addEventListener("input",()=>{window.ctl.inputs++;window.ctl.state=el.value;set.call(el,window.ctl.state);});' +
  'window.events=[];for(const id of ["i","app"])document.getElementById(id).addEventListener("input",e=>window.events.push(id+":"+e.inputType+":"+e.data));' +
  '});</script>');

(async () => {
  if (!T.findChrome()) { console.log('browser-type-clear: no Chromium on this box — skipped'); A.report('browser-type-clear.e2e'); return; }
  let BASE = '';
  const server = http.createServer((req, res) => {
    const u = req.url.split('?')[0];
    let body = FIELDS;
    if (u === '/crossframe') body = PAGE('<p>Outer</p><iframe src="' + BASE.replace('127.0.0.1', 'localhost') + '/framefield" style="width:500px;height:120px;border:0"></iframe>',
      '<script>window.frameValue=null;addEventListener("message",e=>{window.frameValue=e.data;});</script>');
    if (u === '/framefield') body = PAGE('<input id=f value="old">',
      '<script>addEventListener("DOMContentLoaded",()=>{const f=document.getElementById("f");f.addEventListener("input",()=>parent.postMessage(f.value,"*"));});</script>');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(body);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  BASE = 'http://127.0.0.1:' + server.address().port;
  const dirs = [];
  const drivers = [];
  const open = (chrome) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-type-clear-')); dirs.push(dir);
    const d = T.makeCdpDriver(Object.assign({ forceHeadless: true, syntheticInputOnly: true, cdpPort: 0, profileDir: dir, timeoutMs: 20000 }, chrome ? { chrome } : {}));
    d.allowLocal(BASE); d.allowLocal(BASE.replace('127.0.0.1', 'localhost'));
    drivers.push(d);
    const B = makeBrowserTools({ driver: d });   // the REAL tool layer: browser.type's schema and exec, over this driver
    return { d, s: B.session, tool: B.tools.find(t => t.name === 'browser.type') };
  };
  // the ref of the element whose box is the one the page reports for #id (snapshot text is not unique enough)
  const refOf = async (s, d, id) => {
    const r = await d.testEval('(()=>{const b=document.getElementById(' + JSON.stringify(id) + ').getBoundingClientRect();return {x:Math.round(b.left),y:Math.round(b.top)}})()');
    const n = (await s.snapshot(80)).find(m => m.x === r.x && m.y === r.y);
    if (!n) throw new Error('no snapshot node for #' + id);
    return n.ref;
  };
  const val = (d, id) => d.testEval('document.getElementById(' + JSON.stringify(id) + ').value');
  try {
  {
    const { d, s, tool } = open();
    await d.navigate(BASE + '/');

    // 0. the tool schema gains ONE optional property and nothing else
    A.eq(JSON.stringify(tool.schema), JSON.stringify({ type: 'object', required: ['ref', 'text'], properties: { ref: { type: 'string' }, text: { type: 'string' }, clear: { type: 'boolean' } } }), 'browser.type takes an optional boolean clear; ref and text stay the only required fields');
    A.ok(/clear:true empties the field first\./.test(tool.description), 'and its description says what clear does in one clause');

    // 1. the reported bug: a prefilled input is REPLACED, not appended to
    let out = await s.type(await refOf(s, d, 'i'), 'new', { clear: true });
    A.eq(await val(d, 'i'), 'new', 'clear:true replaces a prefilled input (the tag produced "oldnew")');
    A.ok(/^typed/.test(out), 'the answer still starts with "typed" (' + JSON.stringify(out) + ')');
    A.ok(/"new"/.test(out), 'and reads the settled value back so the agent can verify it');

    // 2. textarea, multi-line content
    await s.type(await refOf(s, d, 't'), 'replacement', { clear: true });
    A.eq(await val(d, 't'), 'replacement', 'clear:true replaces every line of a textarea');

    // 3. contenteditable (the rich-editor case, #189): every block goes. (tabindex makes it a snapshot target: a BARE
    //    contenteditable is not in browser.snapshot today, a separate gap this lane does not widen.)
    out = await s.type(await refOf(s, d, 'ce'), 'fresh caption', { clear: true });
    A.eq(await d.testEval('document.getElementById("ce").innerText.trim()'), 'fresh caption', 'clear:true replaces a contenteditable\'s whole content');
    A.ok(/^typed/.test(out) && /fresh caption/.test(out), 'and the answer previews the editor\'s text (' + JSON.stringify(out) + ')');

    // 4. accented + emoji text arrives intact
    const intl = 'café ñandú — 日本語 😀👍🏽';
    await s.type(await refOf(s, d, 'u'), intl, { clear: true });
    A.eq(await val(d, 'u'), intl, 'accented, CJK and emoji text replaces the field exactly');

    // 5. empty replacement = clear the field
    out = await s.type(await refOf(s, d, 'empty'), '', { clear: true });
    A.eq(await val(d, 'empty'), '', 'clear:true with empty text empties the field');
    A.ok(/^typed/.test(out) && /""/.test(out), 'and says the field is now empty (' + JSON.stringify(out) + ')');

    // 6. React-style controlled input: the page's own state follows, through a real input event
    await s.type(await refOf(s, d, 'ctl'), 'controlled', { clear: true });
    const ctl = await d.testEval('window.ctl');
    A.eq(await val(d, 'ctl'), 'controlled', 'a controlled input shows the replacement');
    A.eq(ctl && ctl.state, 'controlled', 'and the page\'s STATE holds it (not "prefilledcontrolled")');
    A.ok(ctl && ctl.inputs > 0, 'because input events fired (' + (ctl && ctl.inputs) + ')');

    // 7. read-only and disabled: nothing changes, and the answer says so
    out = await s.type(await refOf(s, d, 'r'), 'hacked', { clear: true });
    A.eq(await val(d, 'r'), 'locked', 'a read-only field is left unchanged');
    A.ok(/^not typed/.test(out) && /read-only/.test(out), 'and the answer says it was not typed (' + JSON.stringify(out) + ')');
    out = await s.type(await refOf(s, d, 'x'), 'hacked', { clear: true });
    A.eq(await val(d, 'x'), 'switched-off', 'a disabled field is left unchanged');
    A.ok(/^not typed/.test(out) && /disabled/.test(out), 'and the answer says it was not typed (' + JSON.stringify(out) + ')');

    // 8. a password field is replaced, and its value is never echoed back
    out = await s.type(await refOf(s, d, 'pw'), 's3cret-pass', { clear: true });
    A.eq(await val(d, 'pw'), 's3cret-pass', 'a password field is replaced');
    A.ok(!/s3cret|hunter2/.test(out) && /password/.test(out), 'and the answer never contains the password (' + JSON.stringify(out) + ')');

    // 9a. through the TOOL call itself: clear rides the args, and a refusal is summarised as one
    let r = await tool.run({ ref: await refOf(s, d, 'tool'), text: 'replaced via the tool', clear: true }, { agentId: 'a1', emit: () => {} });
    A.eq(await val(d, 'tool'), 'replaced via the tool', 'browser.type { clear: true } replaces through the tool layer');
    A.eq(r.summary, 'typed', 'and is summarised "typed"');
    r = await tool.run({ ref: await refOf(s, d, 'r'), text: 'nope', clear: true }, { agentId: 'a1', emit: () => {} });
    A.ok(r.summary === 'not typed' && /^not typed/.test(r.content), 'a read-only field is summarised "not typed", never "typed" (' + r.summary + ')');

    // 9. the DEFAULT path (no clear) still appends exactly as before: the caret lands where the click put it
    const before = await d.testEval('window.events.length');
    out = await s.type(await refOf(s, d, 'app'), 'more');
    A.eq(await val(d, 'app'), 'keepmore', 'type without clear still APPENDS (behavior unchanged)');
    A.eq((await d.testEval('window.events')).slice(before).map(e => e.split(':')[1]).filter(t => t !== 'insertText'), [], 'and only inserts text (no delete or select-all input happened)');
    A.ok(/^typed/.test(out) && /"keepmore"/.test(out), 'and its answer now shows the field holds "keepmore" (' + JSON.stringify(out) + ')');
    out = await s.type(await refOf(s, d, 'app'), 'X', { clear: false });
    A.eq(await val(d, 'app'), 'keepmoreX', 'clear:false is the default behavior');
  }

  // 10. CROSS-ORIGIN frame (an embedded checkout / sign-in): the field lives in an out-of-process frame
  const full = T.resolveChrome(true);
  if (!full || !full.path || full.headless) console.log('   (no full Chrome on this box — cross-origin frame clear not covered)');
  else {
    const { d, s } = open(full.path);
    await d.navigate(BASE + '/crossframe');
    A.eq(await d.testEval('(()=>{try{return !!document.querySelector("iframe").contentDocument}catch(e){return "THREW"}})()'), false, 'the frame really is cross-origin');
    const node = (await s.snapshot(40)).find(n => n.frame && n.role === 'textbox');
    A.ok(!!node, 'the cross-origin input is in the snapshot');
    if (node) {
      const out = await s.type(node.ref, 'framed', { clear: true });
      A.eq(await d.testEval('window.frameValue'), 'framed', 'clear:true replaces an input inside a cross-origin frame (the frame reports "framed")');
      A.ok(/^typed/.test(out) && /"framed"/.test(out), 'and the answer reads it back from the frame (' + JSON.stringify(out) + ')');
    }
  }
  } finally {
    for (const d of drivers) { try { await d.close(); } catch (_) { /* best effort */ } }
    for (const dir of dirs) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* best effort */ } }
    server.close();
  }
  A.report('browser-type-clear.e2e');
})().catch(e => { console.log('FAIL: browser-type-clear.e2e threw — ' + (e && e.stack || e)); process.exit(1); });
