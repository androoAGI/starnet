// the work on the floor, said in the harness's own events (the same ones station-chapters.js emits)
window.__work = () => { const E = (n, p) => U.bus.emit(n, p), live = new Map(), bays = {}; let seq = 0;
  for (const p of App.station().props()) if (p.t === 'bay' && p.agentId) bays[p.agentId] = p.id;
  const start = (id, trig) => { const r = 'h-r' + (++seq); live.set(r, id); E('agent.run.start', { agentId: id, runId: r, trigger: trig || 'event', ...(bays[id] ? { dockId: bays[id] } : {}) }); return r; };
  const end = r => { const id = live.get(r); if (!id) return; live.delete(r); E('agent.run.end', { agentId: id, runId: r, reason: 'done', ok: true }); };
  const call = (id, r, name) => { const c = 'h-c' + (++seq); E('agent.tool_call', { agentId: id, name, callId: c, runId: r }); __at(800, () => E('agent.tool_result', { agentId: id, callId: c, runId: r, isError: false })); };
  const tools = ['web_search', 'fs.read', 'web_fetch', 'fs.write']; let n = 0;
  const beat = () => { for (const [r, id] of live) E('agent.token', { agentId: id, runId: r }); __at(220, beat); };
  const desks = ['agent', 'vesper', 'luna', 'orion', 'kai', 'ember', 'sol', 'wren', 'tess', 'hugo', 'iris', 'polo', 'rook', 'mara', 'dot', 'lyra', 'bolt', 'grim', 'otto', 'ada', 'remy', 'luz', 'fitz', 'june'], roam = ['dot', 'bolt', 'lyra'], base = {};
  for (const id of [...desks, ...Object.keys(bays)]) base[id] = start(id); beat();
  const tick = () => { const id = roam[n % roam.length]; call(id, base[id], tools[n % 4]); n++; __at(2600, tick); }; tick();
  // each line: a job lands in the tray, every station works it, hands the crate to the next, and the last one ships it
  const line = (stages, first) => { const round = () => { E('workitem.placed', { agentId: stages[0][0], dockId: bays[stages[0][0]], kind: 'cron', workitemId: 'h-w' + (++seq), preview: 'job' });
      stages.forEach((group, i) => group.forEach((id, k) => { const t = 3000 + i * 3000 + k * 300; __at(t, () => { const r = start(id, 'chain'); __at(500, () => call(id, r, tools[(i + k) % 4])); __at(2300, () => { const nx = stages[i + 1];
        if (nx) for (const to of nx) E('workitem.placed', { agentId: to, dockId: bays[to], kind: 'chain', from: id, fromDock: bays[id], workitemId: 'h-w' + (++seq), preview: 'job' }); end(r); }); }); }));
      __at(3000, round); }; __at(first, round); };
  line([['quill', 'juno', 'moss'], ['ivo']], 0); line([['forge', 'nyx'], ['ash']], 700); line([['byte'], ['pip'], ['vale'], ['echo']], 1400); line([['zed'], ['cora']], 2100);
};
