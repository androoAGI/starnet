/* Text previews are model-only. A live test uses the existing step-test
   engine, with a server-enforced last dock and its own recorded run IDs. */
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
    const endpoint='/api/routing/steptest';
    async function stop(op) {
      if(!op.id || op.stopping)return;
      op.stopping=true;
      try {
        const r=await ui.post(endpoint+'/'+encodeURIComponent(op.id)+'/stop',{});
        if(!r?.j?.ok)throw Error(r?.j?.error);
      } catch {
        op.stopping=false;
        if(request===op)warn('Stop was not confirmed. Check the current step and try again.');
      }
    }
    function cancel(){
      const op=request;
      request=null;
      if(op?.live)void stop(op);
    }
    function interrupt(){
      if(!request?.live)return false;
      request.stop=true;
      void stop(request);
      return true;
    }
    function reset(d){cancel();d.rehearsal=[];d.showTest=false;d.testTo=null;}
    async function live(d,inbox,to,line,finish){
      if(request||!active(d)||!line||!inbox||!d.tasks[to])return;
      const all=plan(d),through=line.steps.slice(0,to+1).map(s=>({dockId:s.id,agentId:s.agentId,brief:(s.brief||'').trim()}));
      const op=request={d,to,live:true};
      const current=()=>request===op && same(d,all);
      Object.assign(d,{bad:false,note:'',testTo:null,pick:false,follow:false,rehearsal:[],showTest:true,mode:'step',expanded:false,i:0});
      paint();
      try {
        if(through.length!==to+1 || through.some((t,i)=>t.agentId!==all[i].aid || t.brief!==all[i].text))
          throw Error('The steps changed. Reopen this workflow before testing.');
        if(line.route && !await ui.confirmWorkflow({workflow:line.route.row}))throw Error('Could not confirm the test steps. Nothing started.');
        const gate=await ui.planGate();
        if(gate?.refuse)throw Error(gate.refuse);
        if(!current() || op.stop || !active(d))throw Error('Test cancelled before it started.');
        const res=await ui.post(endpoint,{line:line.key,pause:'through',text:inbox,through});
        let s=res?.j?.session;
        if(!res?.j?.ok||!s?.id||s.lineId!==line.key)throw Error(res?.j?.error||'Test start could not be verified. Check Activity before retrying.');
        op.id=s.id;
        if(!current()||op.stop)await stop(op);
        let missed=0;
        for(;;){
          if(!current())return;
          if(s.hops.length>through.length || s.hops.some((h,i)=>h.agentId!==through[i].agentId||h.dockId!==through[i].dockId))
            throw Error('The tested agents changed. Check Activity before retrying.');
          while(d.rehearsal.length<s.hops.length){
            const i=d.rehearsal.length,h=s.hops[i];
            if(h.error || !h.runId)break;
            const body={agentId:h.agentId,dockId:h.dockId,line:s.lineId,jobId:s.jobId,runId:h.runId};
            d.rehearsal.push({live:true,body,out:h.output||'',hop:h,inbox,job:{id:s.jobId,line:s.lineId,streamId:s.streamId}});
          }
          const at=Math.min(to,s.state==='running'?s.hops.length:Math.max(0,s.hops.length-1));
          if(d.i!==at){d.i=at;paint();}
          if(s.state!=='running'){
            if(s.state!=='done'||d.rehearsal.length!==to+1)throw Error(s.error||s.stop?.why||'The test stopped before this step finished.');
            return;
          }
          await new Promise(resolve=>setTimeout(resolve,500));
          if(!current())return;
          const next=await ui.get(endpoint+'/'+encodeURIComponent(op.id)).catch(()=>null);
          if(!next?.j?.ok || next.j.session?.id!==op.id || next.j.session.lineId!==line.key){
            if(++missed<4)continue;
            throw Error('Lost the test connection. Check Activity before retrying.');
          }
          missed=0;s=next.j.session;
        }
      } catch(e){
        if(current()){await stop(op);if(current())warn(e.message||'Test could not be verified. Check Activity.');}
      } finally {
        if(request===op){request=null;paint();}
        finish?.();
      }
    }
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
      }catch(e){if(valid())warn(e.message||'Couldn’t finish the test.');}
      finally{if(request===op){cancel();paint();}}
    }
    return {run,live,interrupt,reset,cancel,sample,limit,busy:d=>!!d && request?.d===d};
  }
  return {create};
})();
