/* The station-wide view reads the same records as the two managers. All
   mutations, review, history and stop controls remain in those managers. */
const WorkActivity = (() => {
  'use strict';
  async function read(get) {
    async function one(path,field) {
      try {
        const {status,j}=await get(path);
        if (status===200 && Array.isArray(j?.[field])) return j;
      } catch (_) {}
      return null;
    }
    const [cron,goals]=await Promise.all([one('/api/cron','jobs'),one('/api/loops','loops')]);
    return {cron,goals,at:new Date().toLocaleTimeString([],{hour:'numeric',minute:'2-digit',second:'2-digit'})};
  }
  function records({cron,goals},name,now=Date.now()) {
    const list=[];
    for (const j of cron?.jobs || []) {
      const next = new Date(j.nextFireAt).getTime();
      const status = j.inFlight===true ? 'Running' : !j.enabled ?
        j.state==='completed' ? 'Completed' : j.state==='stopped' ? 'Stopped' : 'Paused' :
        cron.halted ? 'Emergency stop' : cron.degraded ? 'Check scheduler' : !cron.enabled ? 'Scheduling off' :
        next>now ? 'Next '+new Date(next).toLocaleString([],{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : 'Check next run';
      list.push({section:'routines',id:j.id,label:j.name || 'Schedule',status,rank:j.inFlight===true?1:j.enabled?2:4,
        who:j.runsLine?'Workflow':j.agentId?name(j.agentId):'Schedule'});
    }
    for (const l of goals?.loops || []) {
      const review = l.pendingCount>0;
      const status = [l.state==='running'?'Running':goals.halted?'Emergency stop':
        ({done:'Complete',paused:'Paused',stopped:'Stopped',budget:'Daily limit reached',dormant:'Idle',halted:'Emergency stop'})[l.binding||l.state] ||
        (goals.armed===false?'Not active':'Check progress'),review?'Review '+l.pendingCount:''].filter(Boolean).join(' · ');
      list.push({section:'loops',id:l.id,label:l.name || 'Goal',status,rank:review?0:l.state==='running'?1:3,
        who:l.agentId?name(l.agentId):'Until complete'});
    }
    return list.sort((a,b)=>a.rank-b.rank);
  }
  function html(data,esc,name,btn) {
    const head = '<div class="ws-toolbar">'+btn('home','‹ Work')+'<strong>All automations</strong>'+btn('refresh-activity','Refresh','',!data)+'</div>';
    const links = '<footer class="ws-links">'+btn('schedules','Schedules ›')+btn('goals','Until complete ›')+'</footer>';
    if (!data) return head+'<div role="status">Checking all rooms…</div>'+links;
    const rows=records(data,name);
    const missing=[!data.cron && 'schedules',!data.goals && 'goals'].filter(Boolean);
    const note = missing.length ? 'Couldn’t read '+missing.join(' or ')+'. Try Refresh.' :
      data.cron.degraded ? 'Check scheduling before relying on the next run.' :
      data.cron.halted || data.goals.halted ? 'Emergency stop is on. Check the controls below.' :
      rows.length ? 'Checked '+data.at+' · Open a job to review, pause or change it.' : 'No schedules or goals yet. Open a workflow and choose Repeat.';
    return head+'<div role="status">'+esc(note)+'</div><div class="ws-choices">'+rows.map(r=>
      '<button type="button" data-manager="'+r.section+'" data-record="'+esc(r.id)+'"'+(r.rank===0?' class="ws-review"':'')+'>'+
      '<b>'+esc(r.label)+'</b><small>'+esc([r.who,r.section==='loops'?'Until complete':'Schedule',r.status].join(' · '))+'</small></button>').join('')+'</div>'+links;
  }
  return {read,records,html};
})();
if (typeof module!=='undefined' && module.exports) module.exports=WorkActivity;
