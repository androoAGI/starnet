/* The folded Crew view is a projection of real decisions, sessions and line jobs.
   History remains in Workstreams. Reading an item never resolves a live decision. */
const CrewActivity = (() => {
  'use strict';
  const rank = { needs:0, working:1, connecting:1, failed:2, ready:2, new:2, read:3 };
  const limit = 2;
  // The one short word a wait wears at the right edge of its row, from the station's own label for it.
  const WORDS = [[/ to review$/i,'Review'],[/stopped$/i,'Stopped'],[/did not finish$/i,'Unfinished'],[/failed$/i,'Failed'],
    [/(question|reply needed)$/i,'Question'],[/^approval/i,'Approval']];
  function tagOf(label) {
    const hit=WORDS.find(([re])=>re.test(label));
    return hit ? hit[1] : label && label.length<=11 ? label : 'Waiting';
  }
  // An agent stopped mid-run for its answer, on a timer. A finished build or a held job waits as long as it likes.
  const urgent = new Set(['approval','question','group','stepin']);

  function resultState(w, state) {
    if (state.attn) return 'needs';
    if (state.busy) return state.dot.includes('connecting') ? 'connecting' : 'working';
    if (!Workstreams.unread(w)) return '';
    // its row's own lamp says whether the failure still stands: not once its schedule ran well since, or is gone (AutoSessions.overtaken)
    if (w.lastRunOk === false) return state.dot.includes('failed') ? 'failed' : 'new';
    const last = w.runIds?.at(-1);
    return last && w.lastRunOk === true && RunOutcome.ofWord(w.lastRunReason).outcome === 'succeeded' &&
      w.deliverables?.some(d => d.runId === last && d.title &&
      ['file','image','audio','video'].includes(d.kind)) ? 'ready' : 'new';
  }

  function collect({sessions, needs, jobs, agents, scope}) {
    const groups = new Map(), decisions = new Set(), seen = new Set();
    const home = id => id && Workstreams.homeOf(id);
    const current = new Map(sessions.map(w => [w.id, w]));
    const shown = new Set(agents);
    // A pin keeps the chat in sight under whatever stands for it: its question, its job or itself. One row each, the first.
    const named = new Set(), pinned = w => !!w?.pinned && !w.archived;
    const add = (aid, item) => {
      if (!shown.has(aid) || seen.has(item.key)) return;
      seen.add(item.key);
      if (!groups.has(aid)) groups.set(aid, []);
      groups.get(aid).push(item);
    };
    for (const q of needs) {
      if (q.kind==='held' && !q.schedule) continue;   // its job is a row below, with the same review behind it
      const wsId = home(q.wsId || (q.build?.runId && typeof WorkshopStore !== 'undefined' &&
        WorkshopStore.sessionIdOf?.(q.build.runId)));
      const w = wsId && Workstreams.get(wsId);
      if (scope && w && !current.has(wsId) && !RoomScope.strictlyInRoom(w)) continue;
      const aid = q.aid || w?.agentId || 'agent';
      if (scope && !w && q.aid && !RoomScope.showsAgent(aid)) continue;
      const owner = shown.has(aid) ? aid : shown.has(w?.agentId) ? w.agentId : 'agent';
      const label = NeedsYou.kindLabel(q);
      const title = w ? App.sessionDisplayName(w) : q.rail?.text || q.where || label;
      const detail = q.rail?.verb || q.what || label;
      // "Review" beside a build's name is the whole message: "keep or discard" under each one only repeats it.
      add(owner, {key:'need:'+q.key, need:q.key, wsId, title, detail, label, tag:tagOf(label), said:q.kind==='build', urgent:urgent.has(q.kind), pinned:pinned(w) && !named.has(wsId),
        state:/failed$/i.test(label) ? 'failed' : 'needs', at:q.since});
      if (wsId) {decisions.add(wsId);named.add(wsId);}
    }
    const covered = new Set(decisions);
    for (const job of jobs) {
      if (scope && (!job.roomId || (RoomScope.displayId(job.roomId) || job.roomId) !== scope)) continue;
      const wsId = home(job.wsId);
      const w = wsId && current.get(wsId);
      if (wsId && decisions.has(wsId) && job.state==='working' && job.runId && Channels.runIdOf(wsId)===job.runId) continue;
      // A durable chat can host more than one run. Match the job to its own receipt.
      const own = w && (!job.runId || w.runIds?.at(-1) === job.runId || Channels.runIdOf(wsId) === job.runId || !Channels.isBusy(wsId) && !w.runIds?.length);
      if (own) covered.add(wsId);
      const held = own && pinned(w) && !named.has(wsId);
      if (held) named.add(wsId);
      add(shown.has(job.agentId) ? job.agentId : 'agent',
        {...job, key:'work:'+job.key, job:job.key, wsId, pinned:held, ...(job.state==='needs' ? {tag:tagOf(job.word || '')} : {})});
    }
    for (const w of sessions) {
      if (covered.has(w.id)) continue;
      const state = App.railRowState(w), kind = resultState(w, state) || (pinned(w) ? 'read' : '');
      if (!kind) continue;
      const aid = w.agentId || 'agent';
      // A group and its delegated workers share one visible conversation.
      const owner = shown.has(aid) ? aid : agents.find(id => App.railHasAgent(w,id));
      if (!owner) continue;
      const detail=ContextStrip.detail(w,needs);
      add(owner,{key:'chat:'+w.id, wsId:w.id, title:App.sessionDisplayName(w), state:kind, detail, at:w.lastActiveAt, pinned:pinned(w),
        ...(kind==='needs' ? {tag:tagOf(state.meta || ''), said:detail===state.meta, urgent:true} : {})});
    }
    for (const rows of groups.values()) rows.sort((a,b)=>rank[a.state]-rank[b.state] ||
      (a.state==='needs' ? 0 : (b.at||0)-(a.at||0)));
    return groups;
  }
  // Under a card nobody opened: live work, what waits on the Commander, the chats pinned to stay in sight, and the chat being read. Results that are only new, and
  // failures already in NEEDS YOU, stay folded: on a used station they held every card open with chats months old.
  // `reading` is the chat in COMMS, however it was opened: whatever stands for it here (its question, its job, itself) is its row, else it gets one.
  function rest(items, anchor, reading) {
    const keep = r => rank[r.state] < 2 || r.pinned || (anchor && (r.key === anchor.key || (!anchor.job && r.wsId === anchor.wsId)));
    if (!reading) return items.filter(keep);
    const its = items.filter(r => r.wsId === reading.id), it = its.find(keep) || its[0];
    const rows = items.filter(r => r === it || keep(r)).map(r => r === it ? {...r, reading:true} : r);
    if (!it) rows.push({key:'chat:'+reading.id, wsId:reading.id, title:App.sessionDisplayName(reading), state:'read', detail:'', at:reading.lastActiveAt, reading:true});
    return rows;
  }
  // What a folded card does not show, for the lamp on its head and in words.
  function inside(items, shown) {
    const hidden = items.filter(r => !shown.some(s => s.key === r.key)), n = test => hidden.filter(test).length;
    const waiting = n(r => r.state === 'needs'), live = n(r => rank[r.state] === 1), failed = n(r => r.state === 'failed'), fresh = n(r => r.state === 'new' || r.state === 'ready');
    return [waiting ? 'needs' : live ? 'live' : failed ? 'failed' : fresh ? 'new' : '',
      [waiting && waiting + ' waiting for you', live && live + ' working', failed && failed + ' failed', fresh && fresh + ' new'].filter(Boolean).join(', ')];
  }
  // The first two rows, then every pinned chat and the one being read, then what is folded: those are in sight whatever else the agent does.
  const inSight=r=>!!(r.pinned || r.reading);
  function pinsInSight(list) {
    const tail=list.slice(limit);
    return [...list.slice(0,limit),...tail.filter(inSight),...tail.filter(r=>!inSight(r))];
  }
  // Keep the row being read at its old index, even if it finishes or a new job arrives.
  function page(items, anchor, full) {
    let list=pinsInSight(items);
    if (anchor) {
      let i=list.findIndex(r=>r.key===anchor.key);
      // A question can become the live chat after answering. Never redirect a
      // held slot to a different decision or another run sharing the same chat.
      if (i<0 && !anchor.job && anchor.wsId) i=list.findIndex(r=>!r.job && !r.need && r.wsId===anchor.wsId);
      // The open chat itself asks: its question takes the slot. The chat stood there twice, once as "now" and once as "Approval".
      if (i<0 && !anchor.job && !anchor.need && anchor.wsId) i=list.findIndex(r=>r.need && !r.job && r.wsId===anchor.wsId);
      // A job stands for the open chat: that is its one row.
      if (i<0 && !anchor.job && anchor.wsId) i=list.findIndex(r=>r.reading && r.wsId===anchor.wsId);
      // held after its news was read: under the name the chat has now, not the one it had when it was pressed
      const w=i<0 && !anchor.job && anchor.wsId && Workstreams.get(anchor.wsId);
      const row=i<0 ? {...anchor, ...(w ? {title:App.sessionDisplayName(w)} : {}), state:'read', detail:'', need:null, label:''} : list.splice(i,1)[0];
      // a pinned one is in sight at any place, the others only in the first rows
      list.splice(Math.min(list.length,full || inSight(row)?anchor.slot:Math.min(anchor.slot,limit-1)),0,{...row,selected:true});
    }
    list=pinsInSight(list);
    const cut=limit+list.slice(limit).filter(inSight).length;
    const rows=full?list:list.slice(0,cut);
    const rest=list.slice(cut), count=rest.length;
    const same=count && rest.every(r=>r.state===rest[0].state);
    const label=same && ({needs:' waiting',working:' working',failed:' failed',ready:' ready',new:' new'})[rest[0].state];
    // "12 new" is all of them; with a new one already in view above, the rest are "12 more new".
    const beside=label && list.slice(0,cut).some(r=>r.state===rest[0].state);
    return {rows, cut, more:!count ? '' : count+(label && !beside ? '' : ' more')+(label || '')};
  }
  return {collect, page, rest, inside, resultState, limit};
})();
