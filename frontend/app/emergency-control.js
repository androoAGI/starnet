/* Recovery for legacy saved automation halts. This control can only resume, never stop. */
'use strict';
(() => {
  const recovery = document.getElementById('automation-resume');
  if (!recovery) return;
  const UNSAVED = 'E-STOP stopped the messages waiting in your chats, but this could not be saved. If StarNet restarts before it can save, they may still run. Check that the disk is not full.';
  const names = { cron: 'routines', nightshift: 'autonomy', loops: 'loops' };
  let state = null, busy = false, sequence = 0, failure = '', toldUnsaved = false, schedulesHeld = null;
  const held = { cron: 'schedules', loops: 'goals', nightshift: 'away work' }, unreadSaid = {};

  async function request(path, body) {
    const response = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: U.timeoutSignal(15000)
    });
    return { response, data: await response.json() };
  }
  function tell(text, kind) { if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify(text, kind); }
  /* A SAVED SWITCH THAT COULD NOT BE READ (12-24, sidecar kept-switch.js): the station took the careful side, stopped or off. NEEDS YOU says so
     once, until a person's own press puts it right. */
  function sayUnread(key, words, section) {
    if (unreadSaid[key] === words || typeof StationUI === 'undefined' || !StationUI.settleNotifs) return;
    unreadSaid[key] = words;
    if (!words) StationUI.settleNotifs(key);
    else if (!StationUI.waitingNotifKeys(key).length) StationUI.notify(words, 'warn', undefined, { kind: 'needs', key, go: { term: 'automation', section } });
  }
  /* A SAVED LIST THAT WAS LOST (12-24): both copies were damaged, so the station moved them aside and began a new one (index.js lostLists: when).
     Said once for each loss (list + when), whatever becomes of the entry in the bell, and also after the page opens again. */
  const LOST_SAID = 'starnet.lists-lost.v1', lostSaid = {};
  const LOST = {
    runs: 'The list of workflow runs was damaged and could not be read, so StarNet started a new one. Earlier runs are no longer in Work, and one that waited for your answer must be started again. Your workflows are unchanged. The damaged file is kept.',
    groups: 'The saved group chats were damaged and could not be read, so their messages and shared files can no longer be opened. Your other chats are unchanged. The damaged file is kept.' };
  function sayLost(lists) {
    if (typeof StationUI === 'undefined' || !StationUI.notify) return;
    for (const k of Object.keys(LOST)) {
      const at = lists?.[k];
      if (!at || lostSaid[k] === at) continue;
      lostSaid[k] = at;
      let kept = {};
      try { kept = JSON.parse(localStorage.getItem(LOST_SAID)) || {}; } catch (_) { kept = {}; }
      if (kept[k] === at) continue;
      try { localStorage.setItem(LOST_SAID, JSON.stringify(Object.assign(kept, { [k]: at }))); } catch (e) { console.warn('[halt] not kept that a lost list was said', e); }
      StationUI.notify(LOST[k], 'warn', undefined, { kind: 'alert', key: 'list-lost-' + k + '-' + at });
    }
  }
  function unread(data) {
    const stay = Object.keys(held).filter(k => data.subsystems[k].halted && data.subsystems[k].unread === true).map(k => held[k]).join(', ');
    sayUnread('stop-unread', stay ? 'The saved E-STOP could not be read, so StarNet keeps this stopped: ' + stay + '. Press RESUME at the top of the screen to go on.' : '', 'routines');
    sayUnread('scheduling-unread', data.switchUnread === true ? 'The saved scheduling switch could not be read, so scheduling is off. Turn it on again in SCHEDULES, or nothing runs by itself.' : '', 'routines');
  }
  function accept(data) {
    if (!data || !data.subsystems || !Object.keys(names).every(k =>
      typeof data.subsystems[k]?.halted === 'boolean')) throw new Error('Pause state could not be verified');
    // Derive from the individual receipts, including partially recovered saves.
    const unsaved = data.keptStopPersisted === false, known = toldUnsaved, stopped = data.subsystems.cron.halted, was = schedulesHeld;
    state = { stopped: Object.keys(names).filter(k => data.subsystems[k].halted), unsaved };
    toldUnsaved = unsaved;
    if (unsaved && !known) tell(UNSAVED, 'bad');
    // schedules stopped or resumed, here or from a chat: what the page says of them is read again now, not at the next minute
    schedulesHeld = stopped; unread(data); sayLost(data.lostLists);
    if (was !== null && was !== stopped && typeof QuerySpine !== 'undefined') QuerySpine.invalidate('cron', { refresh: true })?.catch?.(() => {});
  }
  function render() {
    recovery.hidden = !!state && !state.stopped.length;
    recovery.style.display = recovery.hidden ? 'none' : '';
    const outside = state ? Object.keys(names).filter(k => !state.stopped.includes(k)) : [];
    const partial = state && state.stopped.length && outside.length;
    recovery.textContent = busy ? 'CHECKING…' : !state ? 'CHECK AUTOMATION'
      : partial ? 'RESUME PAUSED (' + state.stopped.length + '/' + Object.keys(names).length + ')' : 'RESUME AUTOMATION';
    recovery.disabled = busy;
    const detail = !state ? 'Pause state unavailable — click to retry'
      : 'Resume previously paused ' + state.stopped.map(k => names[k]).join(', ')
        + (partial ? '. Not paused by E-STOP: ' + outside.map(k => names[k]).join(', ') : '');
    recovery.setAttribute('data-tip', (failure ? failure + '. ' : '') + (state && state.unsaved ? UNSAVED + ' ' : '') + detail);
  }
  async function refresh() {
    if (busy) return;
    const stamp = ++sequence;
    try {
      const { response, data } = await request('/api/halt');
      if (stamp !== sequence) return;
      if (!response.ok) throw new Error('Pause state unavailable');
      accept(data);
      failure = '';
    } catch (_) { if (stamp === sequence) state = null; }
    if (stamp === sequence) render();
  }
  async function resume() {
    if (busy) return;
    if (!state) return refresh();
    if (!state.stopped.length) return;
    busy = true; ++sequence; failure = ''; render();
    try {
      const { response, data } = await request('/api/halt/resume', { confirm: true });
      const failed = Object.keys(data.errors || {}).map(k => names[k] || k);
      if (failed.length) failure = 'Could not resume: ' + failed.join(', ');
      else if (!response.ok || data.ok !== true) failure = 'Resume failed — recheck automation';
      const checked = await request('/api/halt');
      if (!checked.response.ok) throw new Error('Pause state unavailable');
      accept(checked.data);
      if (state.stopped.length && !failure) failure = 'Some automation remains paused — retry Resume';
      tell(failure || 'AUTOMATION RESUMED: existing permissions and job settings preserved', failure ? 'bad' : 'good');
    } catch (_) {
      state = null; failure = 'Could not verify the result — check the connection and retry';
    } finally { busy = false; render(); }
  }
  recovery.addEventListener('click', resume);
  /* idle CPU piece 3 (2026-10-20): through PollGate the read slows to a 30 s floor while the Commander is away instead of
     stopping on document.hidden — a webview that reports hidden while still on screen got NO pause-state reads at all.
     ONE READ ON RETURN (fix round 5): PollGate's wake already runs the overdue beat, and this file's own visibilitychange
     and focus listeners each started another refresh() beside it (no in-flight guard: three /api/halt reads at once,
     two answers thrown away). They read through the loop now (runNow: never a second read beside one in flight); the
     boot read is the loop's first beat. */
  const loop = (typeof PollGate !== 'undefined' && PollGate.every) ? PollGate.every(refresh, { ms: 5000 }) : null;
  const look = () => (loop ? loop.runNow() : refresh());
  window.addEventListener('focus', look);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) look(); });
  if (!loop) { setInterval(() => { if (!document.hidden) refresh(); }, 5000); refresh(); }
})();
