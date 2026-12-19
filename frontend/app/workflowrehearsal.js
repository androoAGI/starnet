/* A rehearsal belongs to the open editor. It can never become a job or an
   app result. Only an explicit user action advances the chain of text calls. */
const WorkflowRehearsal=(()=>{
  function create({ui,active,paint,warn}) {
    let request=null;
    const plan=d=>d.tasks.map(t=>({aid:t.aid,text:t.text.trim()}));
    const same=(d,p)=>JSON.stringify(plan(d))===JSON.stringify(p);
    const sample=d=>d.mode==='step' && d.showTest && d.rehearsal?.[d.i] || undefined;
    // An external agent runs a complete assignment. It cannot take a model-only
    // turn. Inspect the requested span before charging even its first step.
    function limit(steps){
      const crew=ui.crew?.()||[], root=crew.find(a=>a.id==='agent');
      const registry=typeof SK!=='undefined' && SK.providers?.registry;
      for(const step of steps){
        const agent=crew.find(a=>a.id===(step.aid||step.agentId));
        if(!agent)continue;
        const profile=registry?.getProviderProfile?.((agent.model?agent:root)?.provider);
        if(profile?.externalHarness)return (agent.name||agent.id)+' uses '+profile.name+'. Edit Instructions and use Run. Text tests and coaching are unavailable for this agent.';
      }
      return '';
    }
    function cancel(){request=null;}
    function reset(d){cancel();d.rehearsal=[];d.showTest=false;d.testTo=null;}
    async function run(d,inbox,to,from=0){
      if(request || !active(d) || !inbox || !d.tasks[to])return;
      const all=plan(d), steps=all.slice();
      const gap=steps.findIndex((s,i)=>i>to&&(!s.text||!s.aid));
      if(gap>=0)steps.length=gap;
      const missing=steps.findIndex((s,i)=>i<=to&&(!s.text||!s.aid));
      if(missing>=0)return warn('Check the agent and instructions for step '+(missing+1)+'.');
      if(from && (!d.rehearsal?.[from-1]?.pass || d.rehearsal[from-1].body.inbox!==inbox ||
          !same(d,d.rehearsal[from-1].body.plan)))return warn('The workflow changed. Test from the Inbox again.');
      const issue=limit(steps.slice(from,to+1));
      if(issue)return warn(issue);
      const op=request={d,to};
      d.bad=false;d.note='';d.testTo=null;d.pick=false;d.follow=false;
      d.rehearsal=from?d.rehearsal.slice(0,from):[];d.showTest=true;d.mode='step';d.expanded=false;
      const valid=()=>request===op && active(d) && same(d,all);
      try{
        for(let i=from;i<=to && valid();i++){
          d.i=i;paint();
          const prev=d.rehearsal[i-1];
          const body={plan:steps,inbox,step:i,received:i?prev.out:inbox};
          const res=await ui.post('/api/routing/improve',{op:'rehearse',...body,pass:prev?.pass});
          if(!valid())return;
          const r=res?.j;
          if(res?.status!==200 || !r?.ok || !r.receipt || !r.out)throw Error(r?.error||'No test reply. Try again.');
          d.rehearsal.push({out:r.out,pass:r.pass,body:{...body,output:r.out,receipt:r.receipt}});
        }
        if(valid())d.note='Test complete. Nothing delivered. Choose Improve to coach this step.';
      }catch(e){if(valid())warn(e.message||'Couldn’t finish the test.');}
      finally{if(request===op){cancel();paint();}}
    }
    return {run,reset,cancel,sample,limit,busy:d=>!!d && request?.d===d};
  }
  return {create};
})();
