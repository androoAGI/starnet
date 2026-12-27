/* ToolWords — a station tool call said as a verb (comms-say-once-1210, from the output study: Hermes reads "Read calc.py 0.2s",
   Codex "Ran", Claude Code "Read 31 lines"). COMMS used to name every call by its tool id ("fs.read notes.md") and every burst by a
   list of ids ("fs.read, fs.list").

   verb(name, state) -> 'Reading' (state 'live'), 'Read' ('done': it ran), 'Read' ('base': it failed, was denied or held), or null
     for a tool this module does not know (the caller shows the tool id, as before). Only built-in tools and known Antigravity
     kinds are worded. A connector's tool (mcp__…) or a plugin's (plugin__…) keeps its id, whatever it is called.
   target(name, digest) -> what the call was on, from the caller's own argument digest ("." in a folder listing is the workspace).
   tally(names) -> "Read 2 files, listed 1 folder": the calls that RAN, counted by kind in the order they first ran, at most 3 kinds
     and the rest as "+N more". A call the module does not know counts as a tool ("used 1 tool"). '' for no calls. The caller says
     apart what failed or did not run: a call that failed never counts as read, written or run here. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ToolWords = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // [live, done, base, kind]: a kind is how the tally counts it, [verb, one, many]
  const KIND = {
    read: ['read', 'file', 'files'], list: ['listed', 'folder', 'folders'], find: ['ran', 'file search', 'file searches'],
    write: ['wrote', 'file', 'files'], add: ['added to', 'file', 'files'], edit: ['edited', 'file', 'files'],
    web: ['ran', 'web search', 'web searches'], page: ['fetched', 'page', 'pages'], call: ['made', 'web request', 'web requests'],
    cmd: ['ran', 'command', 'commands'], code: ['ran', 'code snippet', 'code snippets'], browse: ['took', 'browser step', 'browser steps'],
    make: ['made', 'image', 'images'], look: ['looked at', 'image', 'images'], skill: ['consulted', 'skill', 'skills'],
    recall: ['searched', 'past chat', 'past chats'], note: ['read', 'note', 'notes'], noted: ['wrote', 'note', 'notes'],
    hand: ['handed off', 'task', 'tasks'], manual: ['read', 'manual page', 'manual pages'], agy: ['used', 'tool', 'tools']
  };
  const W = {
    // ACP reports broad kinds. An execution can be an MCP call, so count these as tool uses.
    'agy.execute': ['Running', 'Ran', 'Run', 'agy'],
    'agy.read': ['Reading', 'Read', 'Read', 'agy'],
    'agy.edit': ['Editing', 'Edited', 'Edit', 'agy'],
    'agy.delete': ['Deleting', 'Deleted', 'Delete', 'agy'],
    'agy.move': ['Moving', 'Moved', 'Move', 'agy'],
    'agy.search': ['Searching', 'Searched', 'Search', 'agy'],
    'agy.fetch': ['Fetching', 'Fetched', 'Fetch', 'agy'],
    'agy.think': ['Thinking', 'Thought', 'Think', 'agy'],
    'agy.other': ['Using a tool', 'Used a tool', 'Use a tool', 'agy'],
    'fs.read': ['Reading', 'Read', 'Read', 'read'],
    'fs.list': ['Listing', 'Listed', 'List', 'list'],
    'fs.search': ['Searching', 'Searched', 'Search', 'find'],
    'fs.write': ['Writing', 'Wrote', 'Write', 'write'],
    'fs.append': ['Adding to', 'Added to', 'Add to', 'add'],
    'fs.edit': ['Editing', 'Edited', 'Edit', 'edit'],
    'fs.patch': ['Editing', 'Edited', 'Edit', 'edit'],
    'web.search': ['Searching the web for', 'Searched the web for', 'Search the web for', 'web'],
    'web.fetch': ['Fetching', 'Fetched', 'Fetch', 'page'],
    'web.request': ['Calling', 'Called', 'Call', 'call'],
    'shell.exec': ['Running', 'Ran', 'Run', 'cmd'],
    'terminal.start': ['Running', 'Ran', 'Run', 'cmd'],
    'code.run': ['Running code', 'Ran code', 'Run code', 'code'],
    'browser.navigate': ['Opening', 'Opened', 'Open', 'browse'],
    'browser.click': ['Clicking', 'Clicked', 'Click', 'browse'],
    'browser.type': ['Typing into', 'Typed into', 'Type into', 'browse'],
    'browser.snapshot': ['Reading the page', 'Read the page', 'Read the page', 'browse'],
    'browser.get.text': ['Reading the page', 'Read the page', 'Read the page', 'browse'],
    'browser.screenshot': ['Taking a screenshot', 'Took a screenshot', 'Take a screenshot', 'browse'],
    'image.generate': ['Making an image', 'Made an image', 'Make an image', 'make'],
    'image.analyze': ['Looking at', 'Looked at', 'Look at', 'look'],
    'skill.view': ['Reading skill', 'Read skill', 'Read skill', 'skill'],
    'recall.conversation': ['Searching past chats for', 'Searched past chats for', 'Search past chats for', 'recall'],
    'notebook.read': ['Reading notes', 'Read notes', 'Read notes', 'note'],
    'notebook.write': ['Writing a note', 'Wrote a note', 'Write a note', 'noted'],
    'manual.read': ['Reading the manual', 'Read the manual', 'Read the manual', 'manual'],
    'team.dispatch': ['Handing off to', 'Handed off to', 'Hand off to', 'hand']
  };
  const BROWSER = ['Using the browser', 'Used the browser', 'Use the browser', 'browse'];   // any other browser.* step
  const STATE = { live: 0, done: 1, base: 2 };
  // the station's own tool, by its dotted name (fs_read and fs.read are one tool); a connector's or a plugin's is never ours
  function canon(name) {
    const s = String(name || '');
    return /^(?:mcp|plugin)__/.test(s) ? '' : s.replace(/_/g, '.');
  }
  function entry(name) {
    const c = canon(name);
    return W[c] || (/^browser\./.test(c) ? BROWSER : null);
  }
  function verb(name, state) { const e = entry(name); return e ? e[STATE[state] == null ? 1 : STATE[state]] : null; }
  function target(name, digest) {
    const d = String(digest == null ? '' : digest).trim();
    const e = entry(name);
    if (e && e[3] === 'agy') {
      // ACP titles already say "Run a build" or "Read notes.txt · notes.txt" (title plus location).
      const verbs = canon(name) === 'agy.edit' ? [e[0], e[2], 'Write'] : [e[0], e[2]];
      const prefix = verbs.find(v => d.startsWith(v + ' '));
      const t = prefix ? d.slice(prefix.length + 1) : d;
      const parts = t.split(' · ');
      return parts.length === 2 && parts[0] === parts[1] ? parts[0] : t;
    }
    return /^fs\.(?:list|search)$/.test(canon(name)) && /^\.?[\\/]?$/.test(d) ? 'the workspace' : d;
  }
  function tally(names) {
    const counts = new Map();
    let other = 0;
    for (const n of (Array.isArray(names) ? names : [])) {
      const e = entry(n);
      if (!e) { other++; continue; }
      counts.set(e[3], (counts.get(e[3]) || 0) + 1);
    }
    const kinds = [...counts.entries()];
    const said = kinds.slice(0, 3).map(([k, n]) => KIND[k][0] + ' ' + n + ' ' + (n === 1 ? KIND[k][1] : KIND[k][2]));
    const rest = kinds.slice(3).reduce((t, [, n]) => t + n, 0) + (said.length ? other : 0);
    if (!said.length && other) said.push('used ' + other + (other === 1 ? ' tool' : ' tools'));
    if (rest) said.push('+' + rest + ' more');
    const s = said.join(', ');
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
  }
  // what a whole run did, for its footer: did([{ name, state: 'ok' | 'err' | 'skip' }]) -> "read 2 files, listed 1 folder · 1 failed
  // · 1 not run" (skip = denied or held: it did not run). No call ran: its step count stands in for the verbs ("2 steps · 2 failed")
  function did(calls) {
    const list = Array.isArray(calls) ? calls : [], by = st => list.filter(c => c && c.state === st);
    const n = list.length, failed = by('err').length, skipped = by('skip').length, ran = tally(by('ok').map(c => c.name));
    return [ran ? ran.charAt(0).toLowerCase() + ran.slice(1) : n ? n + (n === 1 ? ' step' : ' steps') : '',
      failed ? failed + ' failed' : '', skipped ? skipped + ' not run' : ''].filter(Boolean).join(' · ');
  }
  return { verb, target, tally, did, canon };
});
