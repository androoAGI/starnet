/* node test/browser-press-keys.e2e.test.js — browser.press sends REAL key events, on real Chromium (plan 2.3b, 2026-11-30).
   browser.press used to send a keyDown/keyUp pair carrying only `key`: no virtual key code, no text, no modifiers. Blink
   runs its default key actions from those, so Enter submitted nothing, Tab moved no focus, Backspace deleted nothing and
   "Control+A" was a key literally named "Control+A" — and every call answered "pressed". Driven through the REAL tool
   layer (browser.press's own exec over a headless driver) against a served form page:
   Enter in an input submits exactly once (a scripted form and a navigating one), Enter in a textarea adds a newline and
   does not submit, Tab and Shift+Tab move focus, Escape closes a modal <dialog>, Control+A then Backspace empties a
   field, arrows move the caret, and every answer says only what the page showed afterwards. Skips loudly with no Chromium. */
'use strict';
const A = require('./_assert.js');
const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { makeBrowserTools, _internals: T } = require('../sidecar/tools/builtin/browser.js');

const FORM = '<!doctype html><meta charset=utf-8><title>press keys</title>'
  + '<style>input,textarea{display:block;font-size:18px;width:420px;margin:6px}textarea{height:60px}</style><body>'
  + '<form id=f1><input id=q name=q value="query"><button>Search</button></form>'
  + '<form id=f2><textarea id=ta name=ta>line one</textarea><button>Post</button></form>'
  + '<form id=f3 action="/done" method=get><input id=nav name=nav value="go"><button>Go</button></form>'
  + '<input id=a aria-label="First field"><input id=b aria-label="Second field">'
  + '<input id=c value="prefilled text">'
  + '<input id=arrow value="abc">'
  + '<input id=al onkeydown="if(event.key===&quot;Enter&quot;)confirm(&quot;Sure?&quot;)">'
  + '<button id=opener>open</button><dialog id=dlg><p>A test dialog</p><input id=inside></dialog>'
  + '<script>window.submits={f1:0,f2:0};for(const id of ["f1","f2"])document.getElementById(id).addEventListener("submit",e=>{e.preventDefault();window.submits[id]++;});'
  + 'window.keys=[];addEventListener("keydown",e=>window.keys.push({key:e.key,code:e.code,keyCode:e.keyCode,ctrl:e.ctrlKey,shift:e.shiftKey}),true);</script>';

(async () => {
  if (!T.findChrome()) { console.log('browser-press-keys: no Chromium on this box — skipped'); A.report('browser-press-keys.e2e'); return; }
  let doneHits = 0;
  const server = http.createServer((req, res) => {
    const u = req.url.split('?')[0];
    if (u === '/done') { doneHits++; res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<!doctype html><title>done</title><p>submitted</p>'); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(FORM);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = 'http://127.0.0.1:' + server.address().port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-press-keys-'));
  const d = T.makeCdpDriver({ forceHeadless: true, syntheticInputOnly: true, cdpPort: 0, profileDir: dir, timeoutMs: 20000 });
  d.allowLocal(BASE);
  const B = makeBrowserTools({ driver: d });   // the REAL tool layer: browser.press's schema and exec, over this driver
  const tool = B.tools.find(t => t.name === 'browser.press');
  const press = async (key) => (await tool.run({ key }, { agentId: 'a1', emit: () => {} }));
  const ev = (x) => d.testEval(x);
  const focusOn = (id) => ev('(()=>{const f=document.getElementById(' + JSON.stringify(id) + ');f.focus();if(f.value!=null&&f.setSelectionRange)f.setSelectionRange(f.value.length,f.value.length);return document.activeElement.id})()');
  const active = () => ev('document.activeElement && document.activeElement.id');
  try {
    await d.navigate(BASE + '/');

    // 0. the tool schema and description are unchanged (request bytes stay identical)
    A.eq(JSON.stringify(tool.schema), JSON.stringify({ type: 'object', required: ['key'], properties: { key: { type: 'string' } } }), 'browser.press schema is unchanged');
    A.eq(tool.description, 'Press a keyboard key in the browser.', 'browser.press description is unchanged');

    // 1. Enter in an input submits its form exactly once
    await focusOn('q');
    let r = await press('Enter');
    A.eq(await ev('window.submits'), { f1: 1, f2: 0 }, 'Enter in an input submits its form exactly once (no double submit)');
    A.ok(/^pressed Enter/.test(r.content) && r.summary === 'pressed', 'and answers "pressed Enter" (' + JSON.stringify(r.content) + ')');
    const k = (await ev('window.keys')).filter(x => x.key === 'Enter')[0];
    A.ok(!!k && k.code === 'Enter' && k.keyCode === 13, 'the page saw a real Enter keydown (code Enter, keyCode 13): ' + JSON.stringify(k));

    // 2. Enter in a textarea adds a newline and submits nothing
    await focusOn('ta');
    r = await press('Enter');
    A.eq(await ev('document.getElementById("ta").value'), 'line one\n', 'Enter in a textarea adds a newline');
    A.eq(await ev('window.submits.f2'), 0, 'and does not submit the textarea\'s form');
    A.ok(/now holds 9 characters/.test(r.content), 'the answer reads the textarea back (' + JSON.stringify(r.content) + ')');

    // 3. Tab moves focus to the next field; Shift+Tab moves it back
    await focusOn('a');
    r = await press('Tab');
    A.eq(await active(), 'b', 'Tab moves focus to the next field');
    A.ok(/focus moved to another element/.test(r.content) && /Second field/.test(r.content), 'and the answer says focus moved, naming the new field (' + JSON.stringify(r.content) + ')');
    r = await press('Shift+Tab');
    A.eq(await active(), 'a', 'Shift+Tab moves focus back');

    // 4. Escape closes a modal dialog
    await ev('document.getElementById("dlg").showModal(), document.getElementById("inside").focus(), 1');
    A.eq(await ev('document.getElementById("dlg").open'), true, 'the test dialog is open');
    r = await press('Escape');
    A.eq(await ev('document.getElementById("dlg").open'), false, 'Escape closes the modal dialog');
    A.ok(/the page markup changed/.test(r.content), 'and the answer says the page changed (' + JSON.stringify(r.content) + ')');

    // 5. Control+A then Backspace empties a prefilled field
    await focusOn('c');
    r = await press('Control+A');
    const sel = await ev('(()=>{const f=document.getElementById("c");return [f.selectionStart,f.selectionEnd]})()');
    A.eq(sel, [0, 14], 'Control+A selects the whole field');
    A.ok(/^pressed Control\+a/.test(r.content), 'and answers "pressed Control+a" (' + JSON.stringify(r.content) + ')');
    r = await press('Backspace');
    A.eq(await ev('document.getElementById("c").value'), '', 'then Backspace deletes the selection: the field is empty');
    A.ok(/now holds 0 characters/.test(r.content), 'and the answer says the field now holds 0 characters (' + JSON.stringify(r.content) + ')');

    // 6. arrows move the caret; lower-case and alias spellings work
    await focusOn('arrow');
    await press('ArrowLeft');
    A.eq(await ev('document.getElementById("arrow").selectionStart'), 2, 'ArrowLeft moves the caret one character back');
    await press('home');
    A.eq(await ev('document.getElementById("arrow").selectionStart'), 0, 'Home (any case) moves it to the start');
    await press('ctrl+shift+ArrowRight');
    A.eq(await ev('(()=>{const f=document.getElementById("arrow");return [f.selectionStart,f.selectionEnd]})()'), [0, 3], 'Ctrl+Shift+ArrowRight selects the word');

    // 7. a key press with no effect says so instead of inventing one
    await focusOn('arrow');
    r = await press('Shift');
    A.ok(/focus stayed on the same element/.test(r.content) && /still holds 3 characters/.test(r.content), 'a key that changes nothing is reported as changing nothing (' + JSON.stringify(r.content) + ')');

    // 8. an unknown key name is refused, and nothing reaches the page
    const before = (await ev('window.keys')).length;
    r = await press('NotAKey');
    A.ok(/^not pressed/.test(r.content) && r.summary === 'not pressed', 'an unknown key name is refused (' + JSON.stringify(r.content) + ')');
    A.eq((await ev('window.keys')).length, before, 'and no key event reached the page');

    // 8b. a key whose handler opens confirm(): the call answers promptly and names the dialog instead of hanging
    await focusOn('al');
    let t0 = process.hrtime.bigint();
    r = await press('Enter');
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    A.ok(/JavaScript confirm dialog/.test(r.content) && /browser.dialog/.test(r.content), 'a key that opens confirm() says a dialog waits (' + JSON.stringify(r.content) + ')');
    A.ok(ms < 8000, 'and returns without waiting out the CDP timeout (' + Math.round(ms) + ' ms)');
    const answered = await d.handleDialog('dismiss');
    A.eq(answered && answered.type, 'confirm', 'the dialog is there to answer');
    A.eq(await ev('document.activeElement.id'), 'al', 'and the page is readable again afterwards');

    // 9. Enter in a form that navigates: one request, and the answer says a new page loaded
    await focusOn('nav');
    r = await press('Enter');
    A.eq(doneHits, 1, 'Enter submits the navigating form exactly once (one request to /done)');
    A.ok(/a new page loaded at another address/.test(r.content) && /\/done\?nav=go/.test(r.content), 'and the answer says a new page loaded, with its address (' + JSON.stringify(r.content) + ')');
  } finally {
    try { await d.close(); } catch (_) { /* best effort */ }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* best effort */ }
    server.close();
  }
  A.report('browser-press-keys.e2e');
})().catch(e => { console.log('FAIL: browser-press-keys.e2e threw — ' + (e && e.stack || e)); process.exit(1); });
