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
    const commands=ui.testControl||ui;
    // Step control replies are short. A stalled connection (even mid-body)
    // must not hold Stop or a status refresh hostage to the model's runtime.
    async function control(read,ms=8000){
      const c=typeof AbortController==='function'?new AbortController():null;
      let timer;
      try {
        return await Promise.race([read(c?.signal),new Promise(resolve=>{
          timer=setTimeout(()=>{resolve(null);c?.abort();},ms);
        })]);
      } catch {return null;}
      finally {clearTimeout(timer);}
    }
    function stop(op) {
      if(!op.id || op.ended)return;
      if(op.stopping)return op.stopping;
      op.stopping=(async()=>{
        const r=await control(signal=>commands.post(endpoint+'/'+encodeURIComponent(op.id)+'/stop',{},signal));
        if(r?.j?.ok && r.j.session?.id===op.id && r.j.session?.state==='stopped') op.ended=true;
        else if(request===op)warn('Stop unconfirmed. The test may still be running. Try Stop again.');
        else ui.testAlert?.('Stop unconfirmed. Check the current agent before retrying.');
      })().finally(()=>{op.stopping=null;});
      return op.stopping;
    }
    function cancel(){
      const op=request;
      request=null;
      if(op?.live)void stop(op);
      else op?.ctrl?.abort();   // the station ends the call when its page goes: a stopped reply is not written to its end, and the step is free again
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
        if(line.route && !await control(()=>ui.confirmWorkflow({workflow:line.route.row}),20000))throw Error('Could not confirm the test steps. Nothing started.');
        const gate=await control(async()=>({result:await ui.planGate()}),20000);
        if(!gate)throw Error('Could not verify the test route. Nothing started.');
        if(gate.result?.refuse)throw Error(gate.result.refuse);
        if(!current() || op.stop || !active(d))throw Error('Test cancelled before it started.');
        const requestId=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
        op.id='st_wf_'+requestId;
        const url=endpoint+'/'+op.id;
        const res=await control(signal=>commands.post(endpoint,{line:line.key,pause:'through',text:inbox,through,requestId},signal));
        let s=res?.j?.session;
        if(res?.j?.ok===false){op.ended=true;throw Error(res.j.error||'Test declined.');}
        for(let probe=0;!s&&current()&&!op.ended&&probe<3;probe++){
          if(probe)await new Promise(resolve=>setTimeout(resolve,500));
          const check=await control(signal=>commands.get(url,signal));
          if(check?.j?.ok)s=check.j.session;
        }
        if(op.ended)throw Error('Test stopped.');
        if(!s||s.id!==op.id||s.lineId!==line.key)throw Error('Test start could not be verified. Check the agent before retrying.');
        if(!current()||op.stop)await stop(op);
        let missed=0;
        for(;;){
          if(!current()){await stop(op);return;}
          if(op.ended)throw Error('Test stopped.');
          if(s.hops.length>through.length || s.hops.some((h,i)=>h.agentId!==through[i].agentId||h.dockId!==through[i].dockId))
            throw Error('The tested agents changed. Check Activity before retrying.');
          const at=Math.min(to,s.state==='running'?s.hops.length:Math.max(0,s.hops.length-1));
          if(d.i!==at){d.i=at;paint();}
          if(s.state!=='running'){
            op.ended=['done','failed','stopped'].includes(s.state);
            if(s.state!=='done'||s.outcome!=='stopped_short'||s.hops.length!==through.length || !s.jobId)
              throw Error(s.error||s.stop?.why||'The test stopped before this step finished.');
            // The engine intentionally ends before Outbox delivery. Only
            // accept this precise boundary and durable success for every hop.
            const job=await control(signal=>ui.loadJob(s.jobId,signal));
            if(!current())return;
            const last=through[to];
            if(job?.entry!=='steptest'||job.id!==s.jobId||job.streamId!==s.streamId||job.line!==line.key||
               job.status!=='problem'||job.outcome!=='stopped_short'||job.stop?.code!=='no_outbox'||
               job.stop.dockId!==last.dockId||job.stop.agentId!==last.agentId||
               job.runs?.length!==through.length||s.hops.some((h,i)=>{
                 const r=job.runs[to-i];
                 return !h.runId || h.error || h.runId!==r?.runId || r.dockId!==h.dockId ||
                   r.agentId!==h.agentId || r.outcome!=='succeeded'||!RunOutcome.ofRow(r).ok;
               }))throw Error('Could not verify every test step. Check the agent’s history.');
            d.bad=false;d.note='';
            d.rehearsal=s.hops.map(h=>({live:true,hop:h,job,inbox,out:h.output||'',
              body:{agentId:h.agentId,dockId:h.dockId,line:s.lineId,jobId:s.jobId,runId:h.runId}}));
            return;
          }
          await new Promise(resolve=>setTimeout(resolve,500));
          if(!current())return;
          const next=await control(signal=>commands.get(url,signal));
          if(!next?.j?.ok || next.j.session?.id!==op.id || next.j.session.lineId!==line.key){
            if(op.ended)throw Error('Test stopped.');
            if(++missed===4){warn('Connection lost. The test may still be running. Reconnecting…');await stop(op);}
            if(missed>4)await new Promise(resolve=>setTimeout(resolve,1500));
            continue;
          }
          missed=0;s=next.j.session;
        }
      } catch(e){
        if(current()){
          await stop(op);
          if(current())warn(op.id&&!op.ended?'Test status unknown. Check the agent before retrying.':e.message||'Test could not be verified.');
        }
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
      const op=request={d,to,ctrl:typeof AbortController==='function'?new AbortController():null};
      d.bad=false;d.note='';d.testTo=null;d.pick=false;d.follow=false;
      d.rehearsal=from?d.rehearsal.slice(0,from):[];d.showTest=true;d.mode='step';d.expanded=false;
      const valid=()=>request===op && active(d) && same(d,all);
      try{
        for(let i=from;i<=to && valid();i++){
          d.i=i;paint();
          const prev=d.rehearsal[i-1];
          const body={plan:steps,inbox,step:i,received:i?prev.out:inbox};
          const res=await ui.post('/api/routing/improve',{op:'rehearse',...body,pass:prev?.pass},op.ctrl?.signal);
          if(!valid())return;
          const r=res?.j;
          if(res?.status!==200 || !r?.ok || !r.receipt || !r.out)throw Error(r?.error||'No test reply. Try again.');
          d.rehearsal.push({out:r.out,cut:r.cut,pass:r.pass,body:{...body,output:r.out,receipt:r.receipt}});
          if(r.cut)break;   // the next step is not given half an answer unasked: Test remaining steps goes on from here
        }
      }catch(e){if(valid())warn(e.message||'Couldn’t finish the test.');}
      finally{if(request===op){cancel();paint();}}
    }
    return {run,live,interrupt,reset,cancel,sample,limit,busy:d=>!!d && request?.d===d};
  }
  return {create};
})();
