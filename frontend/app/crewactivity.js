/* The folded Crew view is a projection of real decisions, sessions and line jobs.
   History remains in Workstreams. Reading an item never resolves a live decision. */
const CrewActivity = (() => {
  'use strict';
  const rank = { needs:0, working:1, connecting:1, failed:2, ready:2, new:2, read:3 };
  const limit = 2;

  function resultState(w, state) {
    if (state.attn) return 'needs';
    if (state.busy) return state.dot.includes('connecting') ? 'connecting' : 'working';
    if (!Workstreams.unread(w)) return '';
    if (w.lastRunOk === false) return 'failed';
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
    const add = (aid, item) => {
      if (!shown.has(aid) || seen.has(item.key)) return;
      seen.add(item.key);
      if (!groups.has(aid)) groups.set(aid, []);
      groups.get(aid).push(item);
    };
    for (const q of needs) {
      if (q.kind==='held') continue;   // its job is a row below, with the same review behind it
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
      if (wsId) decisions.add(wsId);
      add(owner, {key:'need:'+q.key, need:q.key, wsId, title, detail, label,
        state:/failed$/i.test(label) ? 'failed' : 'needs', at:q.since});
    }
    const covered = new Set(decisions);
    for (const job of jobs) {
      if (scope && (!job.roomId || (RoomScope.displayId(job.roomId) || job.roomId) !== scope)) continue;
      const wsId = home(job.wsId);
      const w = wsId && current.get(wsId);
      if (wsId && decisions.has(wsId) && job.state==='working' && job.runId && Channels.runIdOf(wsId)===job.runId) continue;
      // A durable chat can host more than one run. Match the job to its own receipt.
      if (w && (!job.runId || w.runIds?.at(-1) === job.runId || Channels.runIdOf(wsId) === job.runId || !Channels.isBusy(wsId) && !w.runIds?.length)) covered.add(wsId);
      add(shown.has(job.agentId) ? job.agentId : 'agent',
        {...job, key:'work:'+job.key, job:job.key, wsId});
    }
    for (const w of sessions) {
      if (covered.has(w.id)) continue;
      const state = App.railRowState(w), kind = resultState(w, state);
      if (!kind) continue;
      const aid = w.agentId || 'agent';
      // A group and its delegated workers share one visible conversation.
      const owner = shown.has(aid) ? aid : agents.find(id => App.railHasAgent(w,id));
      if (!owner) continue;
      add(owner,{key:'chat:'+w.id, wsId:w.id, title:App.sessionDisplayName(w), state:kind,
        detail:ContextStrip.detail(w,needs), at:w.lastActiveAt});
    }
    for (const rows of groups.values()) rows.sort((a,b)=>rank[a.state]-rank[b.state] ||
      (a.state==='needs' ? 0 : (b.at||0)-(a.at||0)));
    return groups;
  }
  // Keep the row being read at its old index, even if it finishes or a new job arrives.
  function page(items, anchor, full) {
    const list=items.slice();
    if (anchor) {
      let i=list.findIndex(r=>r.key===anchor.key);
      // A question can become the live chat after answering. Never redirect a
      // held slot to a different decision or another run sharing the same chat.
      if (i<0 && !anchor.job && anchor.wsId) i=list.findIndex(r=>!r.job && !r.need && r.wsId===anchor.wsId);
      const row=i<0 ? {...anchor, state:'read', detail:'', need:null, label:''} : list.splice(i,1)[0];
      list.splice(Math.min(list.length,full?anchor.slot:Math.min(anchor.slot,limit-1)),0,{...row,selected:true});
    }
    const rows=full?list:list.slice(0,limit);
    const rest=list.slice(limit), count=rest.length;
    const same=count && rest.every(r=>r.state===rest[0].state);
    const label=same && ({needs:' waiting',working:' working',ready:' ready',new:' new'})[rest[0].state];
    return {rows, more:!count ? '' : full ? 'Show fewer' : '+'+count+' more'+(label || '')};
  }
  return {collect, page, resultState};
})();
