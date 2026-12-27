/* One transient workspace per saved step. A preview is never submitted to
 * the ordinary chat, conveyor, memory, schedule or app delivery machinery. */
const WorkflowImprove=(()=>{
  'use strict';
  function create({ui,btn,active,commit,content,warn,previewLimit=()=>'',canContinue,editDraft}) {
    const {paint,esc}=ui, threads=new Map();
    let session=null,epoch=0;
    const chat=()=>typeof ImproveChat==='undefined'?null:ImproveChat;
    const live=s=>session===s && active(s.view) && s.job===s.view.job?.id &&
      s.dock===s.view.tasks[s.index]?.id && s.aid===s.view.tasks[s.index]?.aid &&
      s.view.i===s.index && s.run===content().r?.runId && s.sample===content().sample;
    function hide(){
      epoch++;
      if(session?.chat) chat()?.close();
      session=null;
    }
    const repaint=s=>{if(live(s)){paint();if(s.chat && live(s))panel(s);}};
    const keyOf=(d,t)=>JSON.stringify([d.key||d.slot,t.id||d.i,t.aid,d.showTest?'test':'run']);
    function forget(d,i){
      if(d.tasks[i])for(const showTest of [true,false]) threads.delete(keyOf({...d,showTest},d.tasks[i]));
      hide();
    }
    function panel(s){
      const t=s.thread;
      chat()?.open({panel:ui.coachMount?.(),key:s.key,workflow:s.title,step:s.index+1,agent:s.name,
        instruction:s.instruction,received:s.ctx.received,produced:s.tests[0]?.out||s.ctx.produced,files:s.ctx.files,
        messages:t.messages,draft:t.draft,busy:!!t.busy,error:s.error||t.messages.at(-1)?.cut||'',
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
      const step=d.tasks[d.i],v=content(),sample=v.sample,draft=!d.job&&!sample;
      if(!draft && !sample && (!v?.r?.runId||!v.text||d.mode!=='step'))return warn('Select a recorded step output.');
      const key=keyOf(d,step);
      const s=session={key,sample,view:d,index:d.i,aid:step.aid,name:ui.name(step.aid),dock:step.id,
        job:d.job?.id,run:v.r?.runId,title:d.name||d.job?.name||'Workflow',
        current:step.text,instruction:step.text,original:v.text||'',tab:'output',
        body:sample?sample.body:draft?{agentId:step.aid}:{agentId:step.aid,jobId:d.job.id,runId:v.r.runId,dockId:step.id,line:d.key},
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
          const t=s.thread=previous?.token===ctx.token?previous:{token:ctx.token,messages:[],draft:'',versions:[]};
          threads.set(key,t);
          if(threads.size>24)threads.delete(threads.keys().next().value);
          if(t.proposed && t.based===s.current){s.instruction=t.proposed;s.proposed=true;s.tab='instruction';}
          if(t.selected && t.based===s.current) restore(s,t.selected);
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
          const reply=await post({...s.body,op:'coach',instruction:t.basis||s.instruction,
            ...((s.tests[0]||t.tested)?{tested:s.tests[0]?.out||t.tested}:{}),messages});
          t.proposed=null; t.selected=null;
          if(s.tests[0])t.tested=s.tests[0].out;
          t.basis ||= s.instruction;
          t.messages=messages.concat({role:'assistant',text:reply.out,cut:reply.cut});
          const current=session;
          if(current?.thread===t) Object.assign(current,{proposed:false,instruction:current.current,tests:[],reviewTail:false,tab:'output'});
        }catch(e){t.messages=messages.slice(0,-1);if(!t.draft)t.draft=text;throw e;}
      });
    }
    function propose(s){
      if(!live(s)||s.thread.messages.at(-1)?.role!=='assistant')return;
      return work(s,'Preparing instructions…',async()=>{
        const res=await post({...s.body,op:'propose',instruction:s.thread.basis||s.instruction,messages:s.thread.messages});
        s.thread.proposed=res.out; s.thread.selected=null; s.thread.basis=res.out; s.thread.tested=null;
        s.thread.based=s.current; s.thread.short={text:res.out,cut:res.cut};
        const current=session;
        if(current?.thread!==s.thread || current.current!==s.current || !live(current))return;
        Object.assign(current,{instruction:res.out,proposed:true,tab:'instruction',tests:[],reviewTail:false,chat:false});
        chat()?.close();
      });
    }
    function restore(s,v){
      s.thread.selected=v; s.thread.basis=v.instruction; s.thread.tested=v.tests[0].out;
      Object.assign(s,{instruction:v.instruction,proposed:v.proposed,tests:v.tests,tab:'output',reviewTail:false});
    }
    function test(s){
      if(!s.instruction.trim())return;
      return work(s,'Testing '+s.name+'…',async()=>{
        const r=await post({...s.body,op:s.proposed?'cold':'try',instruction:s.instruction});
        if(!live(s))return;
        s.tests=[r];s.tab='output';s.reviewTail=false;
        if(!s.draft){
          const v={tests:s.tests,instruction:s.instruction,proposed:s.proposed};
          s.thread.based=s.current;
          s.thread.versions.push(v);
          if(s.thread.versions.length>8)s.thread.versions.shift();
          s.thread.selected=v; s.thread.basis=v.instruction; s.thread.tested=r.out;
        }
      });
    }
    const tailLimit=s=>previewLimit(s.ctx.tail.slice(s.tests.length-1));
    function next(s){
      if(!s.reviewTail||!s.tests.length||!s.ctx?.tail.length||!canContinue(s.view))return;
      const issue=tailLimit(s);
      if(issue){s.reviewTail=false;s.error=issue;return repaint(s);}
      return work(s,'Continuing…',async()=>{
        while(live(s) && s.tests.length<=s.ctx.tail.length){
          const index=s.tests.length,prev=s.tests[index-1];
          s.thread.busy='Testing '+s.ctx.tail[index-1].name+'…';repaint(s);
          const r=await post({...s.body,op:'next',instruction:s.instruction,index,previous:prev.out,approval:prev.approval});
          if(!live(s))return;
          s.tests.push(r);
          if(r.cut)break;   // the next step is not given half an answer unasked: Continue workflow goes on from here
        }
        s.reviewTail=false;s.tab='downstream';
      });
    }
    function edit(text) {
      const s=session;
      if(!s||!live(s)||!s.proposed||s.tab!=='instruction'||s.thread.busy||s.chat)return;
      const before=s.target?.before??s.current;
      const refresh=!!s.tests.length || !!text.trim()!==!!s.instruction.trim() ||
        (text.trim()===before)!==(s.instruction.trim()===before);
      Object.assign(s,{instruction:text,tests:[],reviewTail:false});
      Object.assign(s.thread,{selected:null,proposed:text,basis:text,tested:null});
      if(refresh)paint();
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
      if(a?.startsWith('ref-version-')){
        const v=s.thread.versions[Number(a.slice(12))];
        if(v){if(s.chat){chat()?.close();s.chat=false;}restore(s,v);repaint(s);}
      }
      if(a==='ref-draft'&&editDraft&&s.sample&&s.target?.error&&s.instruction.trim()){
        hide();editDraft(d,s.instruction);return true;
      }
      if(a==='ref-try')test(s);
      if(a==='ref-tail'){s.reviewTail=true;s.chat=false;chat()?.close();repaint(s);}
      if(a==='ref-next')next(s);
      if(a==='ref-save'&&s.instruction.trim()&&s.target&&!s.target.error&&!s.draft){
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
      const head='<section class="ws-strip wi-review'+(s.chat?' wi-coaching':'')+'"><div class="ws-toolbar">'+
        btn('ref-back',s.reviewTail?'‹ Back':'‹ Steps')+'<strong>'+esc(title)+'</strong>'+
        '<span class="wi-tag">Preview only</span></div>';
      if(s.loading)return head+'<p role="status">Reading the recorded attempt…</p></section>';
      // what is on screen ended early: said beside it (0.17 review D2)
      const cut=s.reviewTail?s.tests.at(-1).cut:s.tab==='downstream'?s.tests.slice(1).find(t=>t.cut)?.cut:
        s.tab==='output'?s.tests[0]?.cut:s.thread.short?.text===s.instruction?s.thread.short.cut:'';
      const warning=!s.chat&&s.error||cut;   // the coach shows its own errors
      const alert=warning?'<div class="ws-warn" role="alert">'+esc(warning)+'</div>':'';
      const meter=busy?'<span role="status">'+esc(busy)+'</span>':'';
      if(s.reviewTail){
        const rest=s.ctx.tail.slice(s.tests.length-1);
        return head+'<div class="wi-tail"><b>'+esc([s.tests.at(-1).name,...rest.map(r=>r.name)].join(' → '))+'</b>'+
          '<p>Test the remaining steps? Each agent gets the original request, the previous answer and its instructions. No tools or delivery.</p>'+
          '<div class="ws-value" tabindex="0">'+esc(s.tests.at(-1).out)+'</div></div>'+alert+
          '<div class="ws-actions">'+(meter||btn('ref-next','Continue · '+rest.length+' model call'+(rest.length===1?'':'s'),'ws-primary'))+'</div></section>';
      }
      const draftOnly=!!(s.sample&&s.target?.error&&editDraft);
      const first=s.tests[0],saved=draftOnly?s.current:s.target?.before??s.ctx?.instruction??'';
      const different=!!s.instruction.trim() && s.instruction.trim()!==saved.trim();
      const tab=(a,label)=>'<button type="button" data-strip="ref-'+a+'" aria-pressed="'+(s.tab===a)+'">'+label+'</button>';
      const block=(tag,text,recorded=false)=>'<div class="wi-sample"><b>'+esc(tag)+'</b><div tabindex="0" '+(s.tab==='instruction'?'':recorded?'data-md data-ws-result ':'data-md ')+'class="ws-value">'+esc(text)+'</div></div>';
      const body=s.tab==='instruction'? (s.draft?'':block(draftOnly?'Current draft':'Before · saved',saved||'No instruction'))+
          (s.proposed&&!s.chat?'<label class="wi-sample"><b>Proposed instructions · edit before testing</b>'+
            '<textarea class="ws-value" maxlength="2000" id="wi-instruction"'+(busy?' readonly':'')+'>'+esc(s.instruction)+'</textarea></label>':
            block(s.draft?'Instruction':'After · proposed',s.instruction)):
        s.tab==='downstream'?s.tests.slice(1).map(t=>block(t.name,t.out)).join(''):
          (s.original?block(first?'Before':'Last output',s.original,!!s.run && !s.sample):'')+
          (first?block(s.original?'After':'Preview',first.out):'');
      const nextStep=first && !s.draft && s.ctx.tail.length>=s.tests.length && canContinue(d);
      const limit=nextStep?tailLimit(s):'';
      const draftEdit=draftOnly && different;
      const apply=!s.draft && different && s.target && !s.target.error;
      // The key Draft instructions stands in the coach once there is a reply to draft from. Nothing names it before.
      const answered=s.chat&&s.thread.messages.some(m=>m.role==='assistant');
      const note=s.chat?(s.ctx.files?.length?'The coach sees the reply and the file names only. ':'')+
          (answered?'When the reply looks right, choose Draft instructions.':'Tell '+s.name+' what to fix.'):
        s.proposed?'Runs once with the new instructions. Text only, no tools. Nothing is saved.':
        'One model call per test. Text only, no tools or publishing.';
      const versions=s.thread.versions||[];
      const history=versions.length>1 || versions.length && !first?
        '<div class="wi-history">Tests '+versions.map((v,i)=>btn('ref-version-'+i,String(i+1),v===s.thread.selected?'ws-on':'',!!busy)).join('')+'</div>':'';
      return head+'<div class="wi-stage"><div class="wi-inspect"><div class="ws-actions wi-tabs">'+
        ((different||s.proposed||s.draft||s.tests.length>1)&&(s.original||first)?tab('output',first&&s.original?'Compare outputs':'Output'):'')+
        ((different||s.proposed||s.draft)&&(s.original||first)?tab('instruction','Instructions'):'')+
        (s.tests.length>1?tab('downstream','Next steps'):'')+
        (!s.draft&&!s.chat?btn('ref-chat','Coach again','',!!busy):'')+
        '</div>'+history+'<div class="wi-pair">'+body+'</div>'+alert+(s.target?.error&&!draftOnly?'<div class="ws-warn">'+esc(s.target.error)+'</div>':'')+
        '<div class="wi-note">'+esc(note)+'</div><div class="ws-actions wi-tools">'+(meter||
        btn('ref-try',s.proposed?'Test':s.draft?'Try step':'Test step',apply||s.chat?'':'ws-primary',!s.instruction.trim())+
        (limit?'<span class="ws-limit">'+esc(limit)+'</span>':nextStep?btn('ref-tail','Continue workflow'):'')+
        (draftEdit?btn('ref-draft','Use in draft','ws-primary'):apply?btn('ref-save','Save for future runs','ws-primary'):''))+'</div></div>'+
        (s.chat?'<aside class="wi-host"></aside>':'')+'</div></section>';
    }
    return {html,click,edit,hide,forget,open,isActive:()=>!!session};
  }
  return {create};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=WorkflowImprove;
