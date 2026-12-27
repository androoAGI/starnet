// node scripts/qa/remote-mobile.mjs — Chrome touch viewports, local relay, fixture station responses.
// Keep this separate from the desktop phone.css checks. No account, model or running station needed.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { connectCDP, evalJS, launchChrome, sleep } from '../lib/cdp.mjs';
import { makeRelay } from '../../relay/server.js';

function fixture() {
  const data = {
    status: { station: 'HOME', agents: [{ name: 'NOVA', agentId: 'nova', state: 'idle' }, { name: 'FORGE', agentId: 'forge', state: 'idle' }] },
    threads: [{ streamId: 's1', agentId: 'nova', title: 'Draft the weekly report', turns: 20 },
      { streamId: 's2', agentId: 'nova', title: 'Plan', turns: 20 },
      { streamId: 's3', agentId: 'forge', title: 'Other agent', turns: 20 }],
    thread: { turns: Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'Message ' + i })) },
    approvals: [], activity: { live: [], done: [] }, routines: []
  };
  data.thread.turns.push({ role: 'assistant', content: 'TASK_QUESTION: Confirm? || Confirm | Cancel' });
  Object.defineProperty(window, 'RemoteStore', { set(store) { store.load = async () => ({ station: { deviceId: 'fixture' } }); this.store = store; }, get() { return this.store; } });
  Object.defineProperty(window, 'PhoneClient', { set(client) {
    this.client = client;
    client.connectRelay = () => ({
      onEvent() {}, onStatus(fn) { window.link = this.status = fn; }, async open() { this.status('open'); }, close() {},
      async call(verb, args) {
        if (verb === 'threads' && window.listReply) return window.listReply;
        if (verb === 'thread' && window.pageEnd) {
          const end = args.beforeRowId ? args.beforeRowId - 1 : window.pageEnd;
          const turns = [end - 1, end].map(rowId => ({ streamId: args.streamId, rowId, role: 'assistant', content: 'Turn ' + rowId }));
          return { ok: true, data: { turns, beforeRowId: end - 1, earlier: end - 2 } };
        }
        if (verb === 'thread' && window.refuseRead) return { ok: false, error: 'Busy' };
        if (verb === 'thread' && window.newReply) {
          const turns = [...data.thread.turns, { role: 'assistant', content: window.newReply }];
          if (window.delayRead) {
            window.delayRead = false;
            await new Promise(resolve => { window.releaseRead = resolve; });
          }
          return { ok: true, data: { turns } };
        }
        if (verb === 'attach') {
          if (window.holdUpload && args.part === 0) await new Promise(resolve => { window.releaseUpload = resolve; });
          return { ok: true, data: { path: '.attachments/icon.png' } };
        }
        if (verb === 'send') {
          window.sent = args;
          if (window.holdSend) await new Promise(resolve => { window.releaseSend = resolve; });
          if (window.holdSend || window.holdUpload) return { ok: true, data: { runId: 'r-' + args.streamId, streamId: args.streamId } };
          return { ok: false, error: 'Fixture refused the task' };
        }
        return { ok: verb in data, data: data[verb] };
      }
    });
  }, get() { return this.client; } });
  window.byId = id => document.getElementById(id);
  window.errors = [];
  window.addEventListener('error', e => window.errors.push(e.message));
}

const root = fileURLToPath(new URL('../../', import.meta.url));
const relay = makeRelay({ appDir: join(root, 'relay/app'), extraFiles: { '/vt323.woff2': join(root, 'frontend/assets/fonts/vt323.woff2') } });
const port = await relay.listen(0, '127.0.0.1');
const profileDir = mkdtempSync(join(tmpdir(), 'remote-mobile-'));
const { proc } = launchChrome({ cdpPort: 0, profileDir });
let cdp;
try {
  let debugPort;
  for (let i = 0; !debugPort && i < 100; i++) {
    await sleep(100);
    try { debugPort = Number(readFileSync(join(profileDir, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch {}
  }
  assert(debugPort, 'Chrome started in the isolated profile');
  cdp = await connectCDP(debugPort);
  const run = expr => evalJS(cdp, expr);
  const settle = () => run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))');
  const size = async (width, height) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
    await settle();
  };
  const waitFor = async expr => {
    for (let i = 0; i < 100; i++) { if (await run('!!(' + expr + ')')) return; await sleep(50); }
    throw Error('Timed out waiting for ' + expr);
  };
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await cdp.send('Page.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + fixture.toString() + ')()' });
  await cdp.send('Page.navigate', { url: 'http://127.0.0.1:' + port });
  await waitFor("document.querySelector('.mate')");
  await run('document.fonts.ready.then(() => true)');
  for (const [w, h] of [[320, 568], [375, 548], [390, 664], [568, 320], [760, 340]]) {
    await size(w, h);
    assert(await run('byId("view").scrollWidth <= byId("view").clientWidth'), 'no sideways drift at ' + w);
    assert(await run('byId("view").clientHeight >= 150'), 'room to read at ' + h);
    assert(await run('document.querySelector(".hero").getBoundingClientRect().bottom <= document.querySelector(".hero + .sect + .sect").getBoundingClientRect().top'), 'station clears latest session');
  }
  await run('byId("compose-text").focus()');
  await size(375, 270);
  await cdp.send('Input.insertText', { text: 'A multiline draft. '.repeat(20) });
  const { root: doc } = await cdp.send('DOM.getDocument');
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: doc.nodeId, selector: '#compose-file' });
  await cdp.send('DOM.setFileInputFiles', { nodeId, files: [join(root, 'relay/app/icon-180.png')] });
  await waitFor("document.querySelector('.staged button')");
  await settle();
  assert(await run('byId("compose-send").getBoundingClientRect().bottom <= 270 && byId("view").clientHeight >= 40'), 'photo and draft fit above keyboard');
  await run('document.querySelector(".staged button").click()');
  await settle();
  const point = await run('(() => { const r = byId("compose-send").getBoundingClientRect(); return {x:r.x+r.width/2, y:r.y+r.height/2}; })()');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await waitFor('window.sent && !byId("toast").hidden');
  assert.equal(await run('window.sent.text'), 'A multiline draft. '.repeat(20).trim(), 'touch reaches Send');
  assert(await run('byId("compose-text").value.trim() === window.sent.text'), 'failed send leaves draft intact');
  await size(375, 548);
  await run('byId("compose-text").blur(); document.querySelector(".list .row").click()');
  await waitFor("document.querySelectorAll('.msg').length >= 20");
  await settle();
  const gap = 'byId("view").scrollHeight - byId("view").clientHeight - byId("view").scrollTop';
  assert(await run(gap) < 2, 'thread opens at end');
  await run('byId("compose-text").focus()');
  await size(375, 270);
  assert(await run(gap) < 2, 'latest message remains in view');
  await run('byId("view").scrollTop = 30');
  await settle();
  await size(375, 548);
  assert.equal(await run('byId("view").scrollTop'), 30, 'reader keeps their place');
  await run('Object.defineProperties(visualViewport, {height:{value:280}, offsetTop:{value:50}}); visualViewport.dispatchEvent(new Event("resize"))');
  await settle();
  assert(await run('byId("bar").getBoundingClientRect().top >= 50 && byId("compose-send").getBoundingClientRect().bottom <= 330'), 'panned visual viewport contains controls');
  // New tasks, replies and quick answers must not share a draft, even for the same agent.
  const draft = () => run('[byId("compose-text").value, document.querySelectorAll(".staged").length]');
  const type = text => run('byId("compose-text").value = ' + JSON.stringify(text) + '; byId("compose-text").dispatchEvent(new Event("input"))');
  const stage = async () => {
    await cdp.send('DOM.setFileInputFiles', { nodeId, files: [join(root, 'relay/app/icon-180.png')] });
    await waitFor("document.querySelector('.staged button')");
  };
  const back = () => run('byId("back").click()');
  const thread = async i => {
    await run('document.querySelectorAll(".list .row")[' + i + '].click()');
    await waitFor("document.querySelector('.qcard button:not(:disabled)')");
  };
  assert.deepEqual(await draft(), ['', 0], 'the failed new task is separate from this reply');
  await type('First reply');
  await stage();
  await run('document.querySelector(".qcard button").click()');
  await waitFor('window.sent.text === "Confirm"');
  assert.deepEqual(await run('window.sent'), { agentId: 'nova', streamId: 's1', text: 'Confirm' });
  assert.deepEqual(await draft(), ['First reply', 1], 'a quick answer leaves staged text and photos untouched');
  await back();
  assert.equal((await draft())[0], 'A multiline draft. '.repeat(20));
  const agent = i => run('byId("compose-to").click(); document.querySelectorAll("#sheet-body .row")[' + i + '].click()');
  await agent(1);
  assert.deepEqual(await draft(), ['', 0], 'another agent cannot inherit the new task');
  await type('For Forge');
  await agent(0);
  assert.equal((await draft())[0], 'A multiline draft. '.repeat(20));
  await run('document.querySelector("[data-tab=sessions]").click()');
  await thread(1);
  assert.deepEqual(await draft(), ['', 0], 'second thread with the same agent starts clean');
  await type('Second reply');
  await back();
  await thread(2);
  assert.deepEqual(await draft(), ['', 0], 'other agent starts clean');
  await back();
  await thread(0);
  assert.deepEqual(await draft(), ['First reply', 1], 'return restores that reply and photo');

  // Switch during the upload. The send must keep its original address, even after navigating away.
  await run('window.holdUpload = true; byId("compose-send").click()');
  await waitFor('window.releaseUpload');
  await back();
  await thread(1);
  await run('window.releaseUpload()');
  await waitFor('window.sent.text === "First reply"');
  assert.deepEqual(await run('window.sent'), { agentId: 'nova', streamId: 's1', text: 'First reply', attachments: ['.attachments/icon.png'] });
  assert.deepEqual(await draft(), ['Second reply', 0], 'upload completion cannot replace the current thread');
  await run('window.holdSend = true; byId("compose-send").click()');
  await waitFor('window.releaseSend');
  await type('More text during send');
  await run('window.releaseSend()');
  await waitFor('!byId("compose-send").disabled');
  await settle();
  assert.deepEqual(await draft(), ['More text during send', 0], 'a late acknowledgment keeps newer edits');
  // Losing the completion event while asleep must not strand the open conversation.
  await run('window.newReply = "Returned while offline"; window.link("closed", {code:4404}); window.dispatchEvent(new Event("online"))');
  await waitFor('byId("lamp").textContent.includes("LINKED")');
  await waitFor('byId("view").innerText.includes("Returned while offline")');
  assert.deepEqual(await draft(), ['More text during send', 0], 'reconnect keeps the active draft');
  await run('byId("view").scrollTop = 30; window.newReply = "Returned during sleep"; document.dispatchEvent(new Event("visibilitychange"))');
  await waitFor('byId("view").innerText.includes("Returned during sleep")');
  assert.equal(await run('byId("view").scrollTop'), 30, 'resume does not pull the reader to the bottom');
  await run('window.delayRead = true; document.dispatchEvent(new Event("visibilitychange"))');
  await waitFor('window.releaseRead');
  await run('window.newReply = "Current reply"; document.dispatchEvent(new Event("visibilitychange"))');
  await waitFor('byId("view").innerText.includes("Current reply")');
  await run('window.releaseRead()');
  await settle();
  assert(await run('byId("view").innerText.includes("Current reply")'), 'older response cannot replace a fresher read');
  await run('window.delayRead = true; document.dispatchEvent(new Event("visibilitychange"))');
  await waitFor('window.delayRead === false');
  await back();
  await run('window.releaseRead()');
  await settle();
  assert.equal(await run('byId("view").dataset.key'), 'sessions', 'late refresh cannot reopen a closed thread');
  await run('window.newReply = ""; window.refuseRead = true; document.querySelectorAll(".list .row")[2].click()');
  await waitFor('byId("view").innerText.includes("Could not refresh")');
  await run('window.refuseRead = false; document.dispatchEvent(new Event("visibilitychange"))');
  await waitFor('document.querySelector(".qcard button:not(:disabled)")');
  await run('window.refuseRead = true; document.dispatchEvent(new Event("visibilitychange"))');
  await waitFor('byId("view").innerText.includes("Could not refresh")');
  assert(await run('document.querySelector(".qcard button").disabled'), 'cannot answer a stale question');
  assert.deepEqual(await run('window.errors'), []);
  await cdp.send('Page.reload');
  await waitFor('document.querySelector(".mate")');
  await agent(1);
  assert.deepEqual(await draft(), ['For Forge', 0], 'reload restores text for the selected agent');
  await run('document.querySelector("[data-tab=sessions]").click()');
  await waitFor('document.querySelectorAll(".list .row").length >= 3');
  await thread(1);
  assert.deepEqual(await draft(), ['More text during send', 0], 'reload restores the edit to its own conversation');
  await run('window.pageEnd = 4; document.dispatchEvent(new Event("visibilitychange"))');
  await waitFor('document.querySelector(".earlier")');
  await run('document.querySelector(".earlier").click()');
  await waitFor('document.querySelectorAll(".msg").length === 4');
  await run('window.pageEnd = 5; document.dispatchEvent(new Event("visibilitychange"))');
  await waitFor('byId("view").innerText.includes("Turn 5")');
  assert.deepEqual(await run('Array.from(document.querySelectorAll(".msg"), m => m.innerText.match(/Turn [0-9]/)?.[0])'),
    ['Turn 1', 'Turn 2', 'Turn 3', 'Turn 4', 'Turn 5'], 'reconnect preserves previously loaded pages without duplicating the overlap');
  assert.deepEqual(await run('window.errors'), []);

  // A working connection with a failed list must never claim the station has no sessions.
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.listReply = {ok:false};' });
  await cdp.send('Page.reload');
  await waitFor('document.querySelector(".mate") && byId("view").innerText.includes("Could not load sessions")');
  assert(await run('!byId("view").innerText.includes("No sessions yet")'), 'Latest distinguishes an error from an empty station');
  const sessions = () => run('document.querySelector("[data-tab=sessions]").click()');
  await sessions();
  await waitFor('byId("view").innerText.includes("Could not load sessions")');
  await run('window.listReply = {ok:true, data:[]}');
  await sessions();
  await waitFor('byId("view").innerText.includes("No sessions yet")');
  await run('window.listReply = null');
  await sessions();
  await waitFor('document.querySelectorAll(".list .row").length === 3');
  await run('window.listReply = {ok:false}');
  await sessions();
  await waitFor('byId("view").innerText.includes("Could not refresh sessions")');
  assert.equal(await run('document.querySelectorAll(".list .row").length'), 3, 'failed refresh labels and retains the previous list');
  await run('window.listReply = null');
  await sessions();
  await waitFor('!byId("view").innerText.includes("Could not refresh sessions") && document.querySelectorAll(".list .row").length === 3');
  // A push can need the owner before the list has loaded. A second refresh must not
  // redirect the reply to whichever agent was selected for a new task.
  await agent(0);
  await run('window.listReply = {ok:true, data:[]}');
  await sessions();
  await waitFor('byId("view").innerText.includes("No sessions yet")');
  const notify = () => run('navigator.serviceWorker.dispatchEvent(new MessageEvent("message", {data:{type:"open", url:"#thread=s3"}}))');
  await run('window.listReply = new Promise(resolve => { window.finishLookup = resolve; }); true');
  await notify();
  await run('window.listReply = new Promise(resolve => { window.finishRefresh = resolve; }); true');
  await sessions();
  await run('window.finishLookup({ok:true, data:[{streamId:"s3", agentId:"forge"}]})');
  await waitFor('!byId("bar-sub").hidden');
  assert.equal(await run('byId("bar-sub").textContent'), 'FORGE', 'push keeps the session owner across concurrent refreshes');
  await run('window.finishRefresh({ok:true, data:[]})');
  await back();
  await run('window.listReply = {ok:false}');
  await notify();
  await waitFor('byId("view").innerText.includes("Could not load sessions")');
  assert(await run('byId("bar-sub").hidden'), 'unknown session owner cannot fall back to the selected agent');
  assert.deepEqual(await run('window.errors'), []);
} finally {
  // Let Chrome release its profile locks before cleaning up on Windows.
  if (proc.exitCode === null && !proc.signalCode) {
    const exited = once(proc, 'exit');
    const fallback = setTimeout(() => proc.kill(), 5000);
    if (cdp) await cdp.send('Browser.close').catch(() => {});
    else proc.kill();
    await exited;
    clearTimeout(fallback);
  }
  cdp?.ws.close();
  await relay.close();
  await rm(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}
console.log('Remote mobile layout, drafts and reconnects OK');
