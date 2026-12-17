/* One transient workspace per saved step. A preview is never submitted to
 * the ordinary chat, conveyor, memory, schedule or app delivery machinery. */
const WorkflowImprove=(()=>{
  'use strict';
  function create({ui,btn,active,commit,content,warn,canContinue}) {
    const {paint,esc}=ui, threads=new Map();
    let session=null,epoch=0;
    const chat=()=>typeof ImproveChat==='undefined'?null:ImproveChat;
    const live=s=>session===s && active(s.view) && s.job===s.view.job?.id &&
      s.dock===s.view.tasks[s.index]?.id && s.aid===s.view.tasks[s.index]?.aid &&
      s.view.i===s.index && s.run===content().r?.runId;
    function hide(){
      epoch++;
      if(session?.chat) chat()?.close();
      session=null;
    }
    const repaint=s=>{if(live(s)){paint();if(s.chat && live(s))panel(s);}};
    const keyOf=(d,t)=>JSON.stringify([d.key,t.id,t.aid]);
    function forget(d,i){
      if(d.tasks[i]) threads.delete(keyOf(d,d.tasks[i]));
      hide();
    }
    function panel(s){
      const t=s.thread;
      chat()?.open({key:s.key,workflow:s.title,step:s.index+1,agent:s.name,
        instruction:s.current,received:s.ctx.received,produced:s.ctx.produced,files:s.ctx.files,
        messages:t.messages,draft:t.draft,busy:!!t.busy,error:s.error,
        onDraft:text=>{if(live(s))t.draft=text;},
        onSend:text=>coach(s,text),onUse:()=>propose(s),
        onClose:()=>{if(session===s){s.chat=false;chat()?.close();paint();}}});
    }
    async function post(body){
      const r=await ui.post('/api/routing/improve',body);
      if(r?.status!==200||!r.j?.ok)throw Error(r?.j?.error||'Couldn’t verify the step. Reopen the result.');
      return r.j;
    }
    async function open(d,coaching){
      if(!active(d)||session)return;
      const step=d.tasks[d.i],v=content(),draft=!d.job;
      if(!draft && (!v?.r?.runId||!v.text||d.mode!=='step'))return warn('Select a recorded step output.');
      const key=keyOf(d,step);
      const s=session={key,view:d,index:d.i,aid:step.aid,name:ui.name(step.aid),dock:step.id,
        job:d.job?.id,run:v.r?.runId,title:d.name||d.job?.name||'Workflow',
        current:step.text,instruction:step.text,original:v.text||'',tab:'output',
        body:draft?{agentId:step.aid}:{agentId:step.aid,jobId:d.job.id,runId:v.r.runId,dockId:step.id,line:d.key},
        draft,loading:true,chat:false,error:'',tests:[]};
      const id=++epoch;
      d.follow=false; d.options=false; d.expanded=false;
      paint();
      try{
        if(!draft) {
          const ctx=await post({...s.body,op:'context'});
          if(epoch!==id||!live(s))return;
          s.ctx=ctx; s.body.token=ctx.token;
          s.original=ctx.produced;
          s.target=commit?.capture(d,s.index);
          const previous=threads.get(key);
          const t=s.thread=previous?.token===ctx.token?previous:{token:ctx.token,messages:[],draft:''};
          threads.set(key,t);
          if(t.proposed && t.based===s.current){s.instruction=t.proposed;s.proposed=true;s.tab='instruction';}
          s.chat=!!coaching;
        }else {s.thread={messages:[],draft:''};s.tab='instruction';}
        s.loading=false;
        repaint(s);
      }catch(e){if(epoch===id && session===s){hide();warn(e.message);}}
    }
    async function work(s,label,fn){
      if(!live(s)||s.thread.busy)return;
      const t=s.thread;
      s.error='';t.busy=label;repaint(s);
      try{await fn();}
      catch(e){if(live(s))s.error=e.message||'Couldn’t finish the preview.';}
      finally{t.busy='';if(live(s))repaint(s);else if(session?.thread===t)repaint(session);}
    }
    function coach(s,text){
      if(!live(s)||!text.trim()||s.thread.busy)return;
      const t=s.thread, messages=[...t.messages,{role:'user',text:text.trim()}];
      t.draft='';t.messages=messages;
      return work(s,'Replying…',async()=>{
        try{
          const reply=await post({...s.body,op:'coach',instruction:s.current,messages});
          t.proposed=null;
          t.messages=messages.concat({role:'assistant',text:reply.out});
          const current=session;
          if(current?.thread===t) Object.assign(current,{proposed:false,instruction:current.current,tests:[],reviewTail:false,tab:'output'});
        }catch(e){t.messages=messages.slice(0,-1);if(!t.draft)t.draft=text;throw e;}
      });
    }
    function propose(s){
      if(!live(s)||s.thread.messages.at(-1)?.role!=='assistant')return;
      return work(s,'Preparing instructions…',async()=>{
        const res=await post({...s.body,op:'propose',instruction:s.current,messages:s.thread.messages});
        s.thread.proposed=res.out;
        s.thread.based=s.current;
        const current=session;
        if(current?.thread!==s.thread || current.current!==s.current || !live(current))return;
        Object.assign(current,{instruction:res.out,proposed:true,tab:'instruction',tests:[],reviewTail:false,chat:false});
        chat()?.close();
      });
    }
    function test(s){
      if(!s.instruction.trim())return;
      return work(s,'Testing '+s.name+'…',async()=>{
        const r=await post({...s.body,op:s.proposed?'cold':'try',instruction:s.instruction});
        if(!live(s))return;
        s.tests=[r];s.tab='output';s.reviewTail=false;
      });
    }
    function next(s){
      if(!s.reviewTail||!s.tests.length||!s.ctx?.tail.length||!canContinue(s.view))return;
      return work(s,'Continuing…',async()=>{
        while(live(s) && s.tests.length<=s.ctx.tail.length){
          const index=s.tests.length,prev=s.tests[index-1];
          s.thread.busy='Testing '+s.ctx.tail[index-1].name+'…';repaint(s);
          const r=await post({...s.body,op:'next',instruction:s.instruction,index,previous:prev.out,approval:prev.approval});
          if(!live(s))return;
          s.tests.push(r);
        }
        s.reviewTail=false;s.tab='downstream';
      });
    }
    function click(a,d){
      if(a==='improve'||a==='step-try'){open(d,a==='improve');return true;}
      const s=session;
      if(!s||s.view!==d)return false;
      if(a==='ref-back'){
        if(s.reviewTail){s.reviewTail=false;repaint(s);}
        else{hide();paint();}
        return true;
      }
      if(!live(s)||s.loading||s.thread.busy)return true;
      if(a==='ref-chat'){s.chat=true;repaint(s);}
      if(a==='ref-try')test(s);
      if(a==='ref-tail'){s.reviewTail=true;repaint(s);}
      if(a==='ref-next')next(s);
      if(a==='ref-save'&&s.target&&!s.target.error&&!s.draft){
        const instruction=s.instruction,target=s.target;
        hide();commit.apply(target,instruction);
      }
      if(['ref-output','ref-instruction','ref-downstream'].includes(a)){s.tab=a.slice(4);repaint(s);}
      return true;
    }
    function html(d){
      const s=session;
      if(!s||s.view!==d)return '';
      if(!live(s)){hide();return '';}
      const busy=s.thread?.busy;
      const title='Step '+(s.index+1)+' · '+s.name;
      const head='<section class="ws-strip wi-review"><div class="ws-toolbar">'+
        btn('ref-back',s.reviewTail?'‹ Back':'‹ Steps')+'<strong>'+esc(title)+'</strong>'+
        '<span class="wi-tag">Preview only</span></div>';
      if(s.loading)return head+'<p role="status">Reading the recorded attempt…</p></section>';
      const alert=s.error?'<div class="ws-warn" role="alert">'+esc(s.error)+'</div>':'';
      const meter=busy?'<span role="status">'+esc(busy)+'</span>':'';
      if(s.reviewTail){
        const rest=s.ctx.tail.slice(s.tests.length-1);
        return head+'<div class="wi-tail"><b>'+esc([s.tests.at(-1).name,...rest.map(r=>r.name)].join(' → '))+'</b>'+
          '<p>Pass this preview to the remaining steps? Each agent gets the previous answer and its saved instruction. Nothing will be sent or published.</p>'+
          '<div class="ws-value" tabindex="0">'+esc(s.tests.at(-1).out)+'</div></div>'+alert+
          '<div class="ws-actions">'+(meter||btn('ref-next','Continue · '+rest.length+' model call'+(rest.length===1?'':'s'),'ws-primary'))+'</div></section>';
      }
      const first=s.tests[0],saved=s.target?.before??s.ctx?.instruction??'';
      const different=s.instruction.trim()!==saved.trim();
      const tab=(a,label)=>'<button type="button" data-strip="ref-'+a+'" aria-pressed="'+(s.tab===a)+'">'+label+'</button>';
      const block=(tag,text)=>'<div class="wi-sample"><b>'+esc(tag)+'</b><div tabindex="0" class="ws-value">'+esc(text)+'</div></div>';
      const body=s.tab==='instruction'? (s.draft?'':block('Before · saved',saved||'No instruction'))+
          block(s.draft?'Instruction':'After · proposed',s.instruction):
        s.tab==='downstream'?s.tests.slice(1).map(t=>block(t.name,t.out)).join(''):
          (s.original?block(first?'Before':'Last output',s.original):'')+
          (first?block((s.original?'After':'Preview')+' · '+(s.proposed?'cold test':'step test'),first.out):'');
      const nextStep=first && !s.draft && s.ctx.tail.length>=s.tests.length && canContinue(d);
      const apply=!s.draft && different && s.target && !s.target.error;
      const note=s.chat?'Try again uses the current instruction without coaching. One model call.':
        s.proposed?'Test cold uses the original input without coaching or tools. One model call.':
        'One model call per test. Text only, no tools or publishing.';
      return head+'<div class="ws-actions wi-tabs">'+
        ((different||s.proposed||s.draft||s.tests.length>1)&&(s.original||first)?tab('output',first&&s.original?'Compare outputs':'Output'):'')+
        ((different||s.proposed||s.draft)&&(s.original||first)?tab('instruction','Instructions'):'')+
        (s.tests.length>1?tab('downstream','Next steps'):'')+
        (!s.draft&&!s.chat?btn('ref-chat','Coach in COMMS','',!!busy):'')+
        '</div><div class="wi-pair">'+body+'</div>'+alert+(s.target?.error?'<div class="ws-warn">'+esc(s.target.error)+'</div>':'')+
        '<div class="wi-note">'+esc(note)+'</div><div class="ws-actions wi-tools">'+(meter||
        btn('ref-try',s.proposed?'Test cold':s.draft?'Try step':'Try again',apply?'':'ws-primary',!s.instruction.trim())+
        (nextStep?btn('ref-tail','Continue workflow'):'')+
        (apply?btn('ref-save','Save for future runs','ws-primary'):''))+'</div></section>';
    }
    return {html,click,hide,forget,open,isActive:()=>!!session};
  }
  return {create};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=WorkflowImprove;
