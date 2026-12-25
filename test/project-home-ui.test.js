'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
// Small DOM executes the actual controller; HTTP timing is controlled, not UI state.
class Element {
  constructor(tag) { this.tagName = tag; this.children = []; this.dataset = {}; this.className = ''; this.value = ''; const el = this; this.classList = { add(c) { if (!el.className.split(' ').includes(c)) el.className = (el.className + ' ' + c).trim(); }, remove(c) { el.className = el.className.split(' ').filter(x => x !== c).join(' '); } }; }
  append(...nodes) { for (const node of nodes) { if(node.parent) node.remove(); node.parent = node.parentNode = this; this.children.push(node); } }
  appendChild(node) { this.append(node); return node; }
  insertBefore(node, next) { if (node.parent) node.remove(); node.parent = node.parentNode = this; const index = this.children.indexOf(next); if (index < 0) this.children.push(node); else this.children.splice(index, 0, node); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  remove() { if(this.parent) this.parent.children = this.parent.children.filter(n => n !== this); this.parent = this.parentNode = null; }
  setAttribute() {}
  removeAttribute() {}   // org P26: project-home hands the COMMS title back through data-session / data-tip
  focus() {}
  scrollIntoView() {}
  set innerHTML(html) {
    const stack = [this]; this.children = [];
    for (const match of html.matchAll(/<\/?([a-z0-9]+)([^>]*)>/g)) {
      if (match[0].startsWith('</')) { stack.pop(); continue; }
      const node = new Element(match[1]); node.className = (match[2].match(/class="([^"]*)"/) || [,''])[1]; stack.at(-1).append(node);
      if (!['input', 'br'].includes(match[1])) stack.push(node);
    }
  }
  querySelectorAll(selector) {
    if (selector.includes(' ')) { const [head, tail] = selector.split(' '); return this.querySelectorAll(head).flatMap(n => n.querySelectorAll(tail)); }
    const walk = n => n.children.flatMap(c => [c, ...walk(c)]);
    return walk(this).filter(n => selector[0] === '.' ? n.className.split(' ').includes(selector.slice(1)) : n.tagName === selector.split(':')[0] && (!selector.endsWith(':checked') || n.checked));
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0]; }
}
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
(async () => {
  const stage = new Element('div'), comms = new Element('aside'), log = new Element('div'), title = new Element('span'), idbar = new Element('div'), body = new Element('body'), timers = new Map(), sessions = new Map();
  const group = new Element('section'), groupNotice = new Element('div'); group.append(new Element('div'), groupNotice);
  let serial = 0, active = '', opens = 0, request;
  const data = root => ({ project: { root, blessed: true, preferredAgents: [] }, session: { id: root + '-home' }, crew: [{ id: 'agent', name: 'Lead' }, { id: 'mira', name: 'Mira' }], activity: [{ id: root + '-worker', agentId: 'mira', prompt: 'Research the project', status: 'running', working: true, canInterrupt: true, generation: 1 }] });
  request = async url => ({ ok: true, json: async () => data(url.includes('root=') ? decodeURIComponent(url.split('root=')[1]) : 'alpha') });
  const ctx = vm.createContext({ console, AbortController, document: { body, createElement: t => new Element(t), getElementById: id => ({ 'stage-wrap': stage, 'chat-panel': comms, 'chat-log': log, 'comms-title': title, 'comms-idbar': idbar, 'group-chat': group, 'gc-notice': groupNotice })[id] },
    setTimeout(fn, ms) { const id = ++serial; timers.set(id, { fn, ms }); return id; }, clearTimeout(id) { timers.delete(id); }, fetch: (...args) => request(...args),
    Workstreams: { get: id => sessions.get(id), adopt: row => sessions.set(row.id, row), activeId: () => active }, App: { persist() {}, openWorkstream(id) { active = id; opens++; } } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../frontend/app/project-home.js'), 'utf8') + '\nthis.controller = ProjectHome;', ctx);
  comms.appendChild(log);
  await ctx.controller.open('alpha'); const [views, panel] = comms.children;
  assert.equal(stage.children.length, 0, 'project controls never enter the world view');
  assert.equal(comms.children[2], log, 'project controls sit before the unchanged transcript');
  assert.equal(idbar.querySelector('.ph-actions'), undefined, 'project navigation leaves the agent controls their full width');
  assert.equal(views.querySelector('.ph-back').textContent, 'CHAT');
  views.querySelector('.ph-crew-toggle').onclick();
  assert.equal(panel.querySelector('.ph-crew').hidden, false);
  assert.equal(log.hidden, true);
  views.querySelector('.ph-back').onclick();
  assert.equal(panel.hidden, true, 'activity view starts hidden');
  assert.equal(log.hidden, false, 'conversation remains the default');
  const sessionName = () => title.children.at(-1).textContent;
  assert.equal(title.textContent, 'COMMS');
  assert.equal(sessionName(), ' · alpha');
  title.replaceChildren();
  ctx.controller.paintTitle();
  assert.equal(sessionName(), ' · alpha', 'restore the project readout immediately after HUD Activity');
  assert.equal(log.querySelectorAll('.ph-inline').length, 1, 'worker update lives in transcript');
  log.querySelector('.ph-inline').onclick();
  assert.equal(log.hidden, true, 'full activity temporarily replaces transcript');
  assert.equal(panel.hidden, false);
  views.querySelector('.ph-back').onclick();
  assert.equal(log.hidden, false, 'back restores transcript');
  assert.equal(active, 'alpha-home'); assert.equal(opens, 1);
  const card = panel.querySelector('.ph-card'); card.open = true;
  const draft = card.querySelector('textarea'); draft.value = 'My unsent direction';
  const checkbox = panel.querySelector('input'); checkbox.checked = true; checkbox.onchange();
  assert.equal(panel.querySelector('.ph-crew-count').textContent, '1 selected', 'count follows a draft before saving');
  const titleNode = title.children.at(-1);
  const poll = Array.from(timers.values()).find(t => t.ms === 2500); await poll.fn();
  assert.equal(title.children.at(-1), titleNode, 'a poll preserves the title and its attached controls');
  assert.equal(panel.querySelector('.ph-crew-count').textContent, '1 selected', 'a poll cannot roll the count back');
  assert.equal(card, panel.querySelector('.ph-card'), 'polling keeps the existing activity DOM');
  assert.equal(draft.value, 'My unsent direction'); assert.equal(card.open, true);
  assert.equal(panel.querySelector('input').checked, true, 'polling does not overwrite unsaved crew choice');
  assert.equal(opens, 1, 'polling never steals COMMS focus');
  request = async () => ({ ok: true, json: async () => ({ ...data('alpha'), activity: [{ ...data('alpha').activity[0], id: 'newer-work' }, ...data('alpha').activity] }) });
  await poll.fn();
  assert.notEqual(panel.querySelectorAll('.ph-card')[0], card, 'new activity appears first consistently with reload order');
  assert.equal(panel.querySelectorAll('.ph-card')[1], card, 'existing open activity keeps its DOM and draft');
  await ctx.controller.open('alpha');
  assert.equal(panel.querySelectorAll('input').length, 1, 'reopening a project rebuilds crew choices even when its signature is unchanged');
  let resolveAlpha;
  request = (_url, opts) => JSON.parse(opts.body || '{}').root === 'alpha' ? new Promise(resolve => { resolveAlpha = resolve; }) : Promise.resolve({ ok: true, json: async () => data('beta') });
  const slow = ctx.controller.open('alpha'); await ctx.controller.open('beta');
  resolveAlpha({ ok: true, json: async () => data('alpha') }); await slow;
  assert.equal(active, 'beta-home', 'late project response cannot reopen the previous conversation');
  assert.equal(panel.querySelectorAll('input').length, 1, 'switching projects with identical crew choices preserves the controls');
  request = async () => ({ ok: true, json: async () => ({ ...data('revoked'), project: { root: 'revoked', blessed: false }, session: null }) });
  await ctx.controller.open('revoked');
  assert.equal(sessionName(), ' · beta', 'a revoked project without a conversation cannot relabel the previous conversation');
  request = async () => { throw new Error('offline'); };
  await ctx.controller.open('unavailable');
  assert.equal(sessionName(), ' · beta', 'a failed project open must not relabel the previous conversation');
  assert.equal(views.hidden, true, 'failed project controls cannot target an unopened project');
  assert.equal(ctx.controller.owns(), false, 'a failed open cannot claim the project selection');
  let resolveSwitch; request = () => new Promise(resolve => { resolveSwitch = resolve; });
  const switching = ctx.controller.open('alpha'); ctx.controller.onSession('user-selected-session');
  resolveSwitch({ ok: true, json: async () => data('alpha') }); await switching;
  assert.equal(active, 'beta-home', 'choosing another session cancels a pending project open');
  let resolveClosed; request = () => new Promise(resolve => { resolveClosed = resolve; });
  const pending = ctx.controller.open('alpha'); ctx.controller.close(); resolveClosed({ ok: true, json: async () => data('alpha') }); await pending; await settle();
  assert.equal(panel.hidden, true); assert.equal(active, 'beta-home', 'closing cancels pending focus changes');
  // FORGOTTEN UNDER AN OPEN HOME (sweep/sessions 2026-10-20): PROJECTS › Forget removes the row while its home is open.
  // The workspace read then answers 404 "Project not found." — the station's answer, not an outage — so the home closes
  // instead of polling forever under "Showing the last confirmed state; reconnecting…".
  request = async () => ({ ok: true, json: async () => ({ ...data('gamma'), crew: [{ id: 'agent', name: 'Lead' }] }) });
  await ctx.controller.open('gamma');
  assert.equal(sessionName(), ' · gamma');
  assert.equal(panel.querySelector('.ph-history .ph-empty').hidden, true, 'previous work remains visible with no current crew');
  assert.ok(!panel.querySelector('.ph-crew .ph-empty').hidden, 'the empty roster can still explain recruitment');
  request = async () => ({ ok: false, status: 404, json: async () => ({ error: 'Project not found.' }) });
  const gammaPoll = [...timers.entries()].filter(([, t]) => t.ms === 2500).pop();
  const before = serial;
  await gammaPoll[1].fn(); await settle();
  assert.equal(ctx.controller.owns(), false, 'a forgotten project releases COMMS');
  assert.ok(![...timers.entries()].some(([id, t]) => id > before && t.ms === 2500), 'a forgotten project is not polled again');
  assert.ok(!/reconnecting/.test(String((panel.querySelector('.ph-notice') || {}).textContent || '')), 'a 404 is never presented as a connection problem');
  /* A PROJECT'S GROUP CHAT (0.17 sweep B8): the group's transcript is its own section and #chat-log is not on screen, so the
     project views replace THAT section, and the notices and running work show in it, never in the hidden one-agent log. */
  request = async () => ({ ok: true, json: async () => ({ ...data('delta'), session: { id: 'delta-home', conversationMode: 'group' } }) });
  await ctx.controller.open('delta');
  const viewing = () => comms.className.split(' ').includes('ph-view');
  assert.equal(viewing(), false, 'the conversation is the default in a group too');
  views.querySelector('.ph-crew-toggle').onclick();
  assert.equal(viewing(), true, 'CREW takes the place of the group conversation');
  views.querySelector('.ph-back').onclick();
  assert.equal(viewing(), false, 'CHAT brings the group conversation back');
  assert.equal(log.querySelectorAll('.ph-inline').length, 0, 'nothing is written to the log a group hides');
  assert.equal(group.querySelectorAll('.ph-inline').length, 1, 'work in progress shows in the group');
  assert.equal(group.children.indexOf(group.querySelector('.ph-updates')), group.children.indexOf(groupNotice) - 1, 'next to the line the group says things in');
  const deltaPoll = [...timers.values()].filter(t => t.ms === 2500).pop();
  request = async () => { throw new Error('offline'); };
  await deltaPoll.fn(); await settle();
  assert.match(group.querySelector('.ph-inline-notice').textContent, /Activity could not refresh/, 'a project notice is said where the group shows it');
  views.querySelector('.ph-history-toggle').onclick();
  // the chat became a group, or one agent again, under the open project: the updates follow it
  sessions.get('delta-home').conversationMode = 'direct';
  request = async () => ({ ok: true, json: async () => ({ ...data('delta'), session: { id: 'delta-home' } }) });
  await [...timers.values()].filter(t => t.ms === 2500).pop().fn(); await settle();
  assert.equal(log.querySelectorAll('.ph-inline').length, 1, 'a one-agent chat has them in its transcript again');
  assert.equal(group.querySelectorAll('.ph-inline').length, 0);
  ctx.controller.close();
  assert.equal(viewing(), false, 'closing the project uncovers the conversation');
  // 12-22: StarNet closed in a project's conversation opened again without its CHAT, CREW and ACTIVITY keys
  {
    const keys = () => ctx.controller.owns() && !views.hidden;
    request = async url => { if (!url.includes('root=')) return { ok: true, json: async () => data('echo') }; return { ok: true, json: async () => data(decodeURIComponent(url.split('root=')[1])) }; };
    active = 'some-other-chat'; assert.equal(await ctx.controller.resume('echo'), false); assert.equal(ctx.controller.owns(), false, 'another conversation is on screen: the remembered folder means nothing');
    assert.equal(await ctx.controller.resume(''), false, 'no remembered folder: nothing happens');
    active = 'echo-home'; assert.equal(await ctx.controller.resume('echo'), true); assert.equal(keys(), true, 'the project\'s own conversation gets its keys back');
    ctx.controller.close();
    let down = 1; const up = request; request = async url => { if (down-- > 0) throw new Error('not listening yet'); return up(url); };
    const again = ctx.controller.resume('echo'); await settle(); [...timers.values()].filter(t => t.ms === 1500).pop().fn();
    assert.equal(await again, true, 'a station that is still starting is asked again');
    ctx.controller.close();
  }
  /* AGY-15: a project that could not open, asked for from a group chat, left its sentence standing over every group chat after it.
     It belongs to the conversation it was asked from: it goes when another one opens, by the way that says so and by the ways that do not. */
  {
    const said = () => (group.querySelector('.ph-inline-notice') || {}).textContent || '';
    sessions.set('group-one', { id: 'group-one', conversationMode: 'group' }); sessions.set('group-two', { id: 'group-two', conversationMode: 'group' });
    const fail = async () => { active = 'group-one'; request = async () => { throw new Error('offline'); }; await ctx.controller.open('foxtrot'); await settle(); };
    await fail();
    assert.match(said(), /Could not open project\. offline/, 'the failure is said in the group it was asked from');
    ctx.controller.onSession('group-one');
    assert.match(said(), /Could not open project/, 'picking the same chat again keeps it');
    active = 'group-two'; ctx.controller.onSession('group-two');
    assert.equal(said(), '', 'the next group chat does not open under it');
    await fail();
    const wait = () => [...timers.values()].filter(t => t.ms === 2500).pop();
    await wait().fn();
    assert.match(said(), /Could not open project/, 'it stays while its own chat is open');
    active = 'group-two'; await wait().fn();
    assert.equal(said(), '', 'a chat opened without telling the project page clears it too');
    assert.equal(group.querySelector('.ph-updates'), undefined, 'nothing of the project page is left in the group');
  }
  /* 12-24: a crew choice made while an earlier save was still on its way was called saved, or thrown away with the answer;
     and a look at the station that was sent before a save drew the crew of before it. 12-25: a tick is kept at once (it waited for a
     SAVE CREW key below the fold, and leaving the page dropped it without a word); a refused one is said and drawn back. */
  {
    let stored = ['mira'], hold = null, refuse = false;
    const answer = () => ({ ...data('crewed'), project: { root: 'crewed', blessed: true, preferredAgents: stored.slice() }, crew: [{ id: 'agent', name: 'Lead' }, { id: 'mira', name: 'Mira' }, { id: 'finn', name: 'Finn' }] });
    request = async (_url, opts) => {
      const body = opts && opts.body ? JSON.parse(opts.body) : {}; if (body.preferredAgents && refuse) throw new Error('The station did not answer.'); if (body.preferredAgents) stored = body.preferredAgents;
      const now = answer(); if (hold) { const wait = hold; hold = null; await wait; } return { ok: true, json: async () => now };
    };
    const later = () => { let go; hold = new Promise(r => { go = r; }); return go; };
    await ctx.controller.open('crewed');
    const boxes = () => panel.querySelectorAll('.ph-crew-list input'), on = () => boxes().filter(b => b.checked).map(b => b.value).join();
    const set = (id, v) => { const b = boxes().find(x => x.value === id); b.checked = v; return b.onchange(); };
    const note = () => panel.querySelector('.ph-crew-note').textContent;
    const poll = () => [...timers.values()].filter(t => t.ms === 2500).pop().fn();
    assert.equal(panel.querySelector('.ph-save'), undefined, 'there is no second key to press');
    let go = later(); const first = set('finn', true), second = set('mira', false); assert.equal(note(), 'Saving…'); go(); await first;
    assert.equal(note(), 'Saving…', 'the first answer does not speak for the later choice'); assert.equal(on(), 'finn', 'the later choice stays on the screen');
    await second; assert.equal(note(), 'Saved'); assert.deepEqual(stored, ['finn'], 'each tick is kept, in the order they were made');
    await poll(); assert.equal(on(), 'finn', 'also after the next look at the station');
    go = later(); const look = poll(); await settle(); const third = set('mira', true); await third; go(); await look;
    assert.equal(on(), 'mira,finn', 'a look from before the save does not draw the old crew'); assert.equal(note(), 'Saved');
    refuse = true; await set('finn', false); refuse = false;
    assert.equal(note(), 'Not saved. The station did not answer. Choose again to retry.');
    await poll(); assert.equal(on(), 'mira,finn', 'a refused choice is drawn back to the crew the station kept');
    // every tick is saved and draws the list again: the keyboard stays on the agent it ticked
    let at = null; const focus = Element.prototype.focus; Element.prototype.focus = function () { at = this; };
    Object.defineProperty(ctx.document, 'activeElement', { configurable: true, get: () => at });
    at = boxes().find(b => b.value === 'finn'); const was = at; await set('finn', false);
    assert.ok(at !== was && at === boxes().find(b => b.value === 'finn') && at.checked === false, 'the drawn-again box of the same agent has the keyboard');
    at = null; await set('finn', true); assert.equal(at, null, 'a list the keyboard is not in does not take it'); Element.prototype.focus = focus;
    go = later(); set('mira', false); const last = set('finn', false); ctx.controller.close(); go(); await last;
    assert.deepEqual(stored, [], 'a tick made right before leaving is kept too');
    ctx.controller.close();
  }
  {
    const css = fs.readFileSync(path.join(__dirname, '../frontend/css/project-home.css'), 'utf8');
    assert.match(css, /#chat-panel\.ph-view #group-chat \{ display:none !important; \}/, 'the open view hides the group section');
  }
  console.log('project home UI: draft preservation, unsaved crew, stable focus, rapid project switching and close races PASS');
})().catch(error => { console.error(error); process.exitCode = 1; });
