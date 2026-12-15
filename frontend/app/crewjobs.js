/* Crew follows confirmed line jobs, including ones with no chat. A local
   read receipt never changes the station's approval, rating or job ledger. */
const CrewJobs = (() => {
  'use strict';
  const get = path => Harness.api.get(path,{timeoutMs:6000});
  const rank = {needs:0,working:1,failed:2,ready:3};
  const live = new Map(), finished = new Map(), viewed = new Set(), ended = new Set();
  let initialized=false, timer, inFlight=false, again=false, failures=0, epoch=0;
  let since=0, storage='', list=[], opening=0;
  const settled = j => j.status!=='running' && j.status!=='held' && j.status!=='paused';
  const stamp = j => j.id+'@'+j.endedAt;
  function save() {
    try { localStorage.setItem(storage,JSON.stringify({since,viewed:[...viewed].slice(-180)})); } catch (_) {}
  }
  function station() {
    const st=App.station(), created=st?.doc?.()?.meta?.createdAt;
    if (!created) return null;
    const id='starnet.crew-jobs.'+created;
    if (storage!==id) {
      epoch++; storage=id; since=Date.now();
      viewed.clear(); finished.clear(); live.clear(); ended.clear(); publish([]);
      try {
        const old=JSON.parse(localStorage.getItem(id));
        if (old && old.since>0 && Number.isFinite(old.since) && Array.isArray(old.viewed)) {
          since=Math.min(since,old.since);
          for (const key of old.viewed.slice(-180)) viewed.add(key);
        }
      } catch (_) {}
      save();
    }
    return st;
  }
  function publish(rows) {
    rows.sort((a,b)=>rank[a.state]-rank[b.state] || b.at-a.at || a.key.localeCompare(b.key));
    if (JSON.stringify(list)===JSON.stringify(rows)) return;
    list=rows;
    if (typeof CrewRail!=='undefined') CrewRail.sync();
  }
  function seen(job) {
    if (!initialized || !storage || !job?.id || !job.endedAt || !settled(job)) return;
    const key=stamp(job);
    if (viewed.has(key)) return;
    viewed.add(key);
    if (viewed.size>180) viewed.delete(viewed.values().next().value);
    save(); finished.delete(job.id);
    publish(list.filter(x=>x.jobId!==job.id));
  }
  function row(j,r,state) {
    if (!r?.agentId || (state==='working' && !r.runId)) return null;
    const st=App.station(), input=j.line?.startsWith('line-') && st?.propById?.(j.line.slice(5));
    const title=(j.name || input?.label || j.text || st?.lineName?.(j.line) || '').replace(/\s+/g,' ').trim().slice(0,120) || 'Workflow';
    const detail=state==='needs'?'Review workflow':state==='working'?String(st?.propById?.(r.dockId)?.brief || 'Workflow'):state==='failed'?'Check workflow':'';
    return {key:'job:'+j.id+':'+(r.runId || 'review'),jobId:j.id,runId:r.runId || '',agentId:r.agentId,
      line:j.line,dockId:r.dockId || '',wsId:j.streamId || '',at:j.endedAt || r.at || j.startedAt || 0,
      title,detail,state};
  }
  function collect(j,confirmed) {
    if (j.status==='running') {
      const stages=[...(j.stages || [])];
      const b=j.entryAdmission?.binding;
      if (b?.entryRunId && !j.entryIssue && !j.entryAdmission.observation && !stages.some(r=>r.runId===b.entryRunId))
        stages.push({...b.entryNode,runId:b.entryRunId,state:'running'});
      return stages.filter(r=>{
        const current=confirmed.get(r.runId);
        return r.state==='running' && !ended.has(r.runId) && current?.agentId===r.agentId &&
          (!current.dockId || current.dockId===r.dockId);
      }).map(r=>row(j,r,'working')).filter(Boolean);
    }
    const latest=j.runs?.[0] || j.stages?.at(-1);
    if (j.status==='held') return [row(j,latest || {agentId:'agent'},'needs')].filter(Boolean);
    if (!settled(j) || !j.endedAt || j.endedAt<since || viewed.has(stamp(j))) return [];
    if (j.status==='stopped') return [];
    const ok=j.status==='delivered' && (!j.outcome || j.outcome==='delivered') && !j.stop && !j.error &&
      !j.unapproved && !j.from?.unapproved && !j.entryIssue && !j.continuationIssue &&
      (!j.entryAdmission || j.continuation) && (!j.continuation || j.continuation.phase==='complete') &&
      j.runs?.length && j.output?.trim() && j.output.trim()!=='[SILENT]';
    return [row(j,latest || j.stop || {agentId:'agent'},ok?'ready':j.status==='failed'?'failed':'needs')].filter(Boolean);
  }
  function location(st,x) {
    const p=st.propById?.(x.dockId);
    if (p?.agentId===x.agentId) return st.roomAt(p.x,p.y);
    if (x.line?.startsWith('wf_') && typeof WorkRoutes!=='undefined') {
      const w=WorkRoutes.rows(st,Pipeline).find(v=>v.id===x.line);
      if (w) {
        const assigned=w.layout && WorkRoutes.routes(st,Pipeline).find(r=>r.row.id===w.id);
        if(assigned?.physical) return w.room;
        const seat=WorkRoutes.desk(st,x.agentId);
        return seat?st.roomAt(seat.x,seat.y):w.room;
      }
    }
    return null;
  }
  function queue(ms=220) {
    if (timer!=null) return;
    timer=setTimeout(()=>{timer=null;refresh();},ms);
  }
  async function refresh() {
    if (inFlight) { again=true; return; }
    const st=station();
    if (!st) {queue(1500);return;}
    inFlight=true;
    const token=epoch;
    try {
      const res=await get('/api/line-jobs?limit=100');
      if (!Array.isArray(res?.jobs) || res.ok===false) throw Error('No job list');
      const rows=[], need=[], keep=new Set();
      for (const j of res.jobs) {
        if (!j.id || j.entry==='steptest' || j.status==='paused' || j.status==='stopped') continue;
        if (settled(j) && (!j.endedAt || j.endedAt<since || viewed.has(stamp(j)))) continue;
        keep.add(j.id);
        const cached=finished.get(j.id);
        if (cached && cached.stamp===stamp(j) && settled(j)) rows.push(...cached.rows);
        else need.push(j);
      }
      for (const id of finished.keys()) if (!keep.has(id)) finished.delete(id);
      // Confirm live operators before fetching older unread receipts.
      need.sort((a,b)=>Number(settled(a))-Number(settled(b)));
      const confirmed=new Map();
      if (need.some(j=>j.status==='running')) {
        const snap=await get('/api/state/snapshot').catch(()=>null);
        for (const r of snap?.runs || []) if (!r.internal && r.dockId) confirmed.set(r.runId,r);
        if (!snap) for (const [rid,r] of live) if (Date.now()-r.at<30000) confirmed.set(rid,r);
      }
      // Two reads at a time. Cache only the compact, terminal rows.
      let retry=false;
      async function next() {
        while (need.length && token===epoch) {
          const j=need.shift(), response=await get('/api/line-jobs/'+encodeURIComponent(j.id)).catch(()=>null);
          const job=response?.job;
          if (job?.id!==j.id || job.line!==j.line || response.ok===false) {retry=true;continue;}
          const items=collect(job,confirmed);
          if (token!==epoch) return;
          if (settled(job)) finished.set(j.id,{stamp:stamp(job),rows:items});
          rows.push(...items);
        }
      }
      await Promise.all([next(),next()]);
      if (token!==epoch || App.station()!==st) {again=true;return;}
      failures=retry?failures+1:0;
      const fresh=rows.filter(x=>x.state==='working'?!ended.has(x.runId):!viewed.has(x.jobId+'@'+x.at));
      publish(fresh.map(x=>({...x,roomId:location(st,x)})));
      if (retry) queue(failures<3?1200:30000);
      else if (res.jobs.some(j=>j.status==='running')) queue(5000);
    } catch (_) {
      publish(list.filter(x=>x.state!=='working'));
      queue(++failures<3?1200:30000);
    } finally {
      inFlight=false;
      if (again) {again=false; wake();}
    }
  }
  function wake() { clearTimeout(timer);timer=null;queue(); }
  function init() {
    if (initialized) return;
    initialized=true;
    U.bus.on('agent.run.start',p=>{
      if (!p?.dockId || !p.runId || p.trigger==='directive') return;
      live.set(p.runId,{agentId:p.agentId,dockId:p.dockId,at:Date.now()});
      if (live.size>150) live.delete(live.keys().next().value);
      wake();
    });
    U.bus.on('agent.run.end',p=>{
      if (!p?.runId || (!live.delete(p.runId) && !list.some(x=>x.runId===p.runId))) return;
      ended.add(p.runId);
      if (ended.size>150) ended.delete(ended.values().next().value);
      publish(list.filter(x=>x.state!=='working' || x.runId!==p.runId));
      wake();
    });
    U.bus.on('workitem.delivered',p=>{if(p?.finalQueueId==='outbox') wake();});
    U.bus.on('station.changed',()=>{
      const prior=epoch, st=station();
      if (prior!==epoch) wake();
      else if (st && list.length) publish(list.map(x=>({...x,roomId:location(st,x)})));
    });
    if (typeof PollGate!=='undefined' && PollGate.every) PollGate.every(refresh,{ms:60000,immediate:false});
    refresh();
  }
  async function open(key) {
    const x=list.find(item=>item.key===key);
    if (!x || typeof WorkflowsWindow==='undefined') return false;
    const seq=++opening;
    try {
      return !!await WorkflowsWindow.openCrewJob(x,()=>seq===opening && list.some(item=>item.key===key));
    } catch (_) { return false; }
    finally { wake(); }
  }
  function viewing(key) {
    const hit=/^job:(job-[a-z0-9]+):(.+)$/.exec(key);
    return !!(hit && typeof WorkflowsWindow!=='undefined' &&
      WorkflowsWindow.viewingCrewJob(hit[1],hit[2]==='review'?'':hit[2]));
  }
  return {init,items:()=>list.slice(),open,seen,wake,viewing};
})();
