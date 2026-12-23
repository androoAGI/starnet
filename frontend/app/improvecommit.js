/* Apply one reviewed instruction to the saved step. A test or a suggestion
   never passes through this writer. Undo is another guarded instruction edit. */
const ImproveCommit=(()=>{
  'use strict';
  const stale='This workflow changed. Reopen it in Work and review the step again.';
  const uncertain='Save unconfirmed. Check the workflow in Work before editing again.';
  const fail=error=>({error});
  const stamp=d=>JSON.stringify([d.key,d.version,d.routeVersion,d.name,d.room,d.appId,d.appCreatedAt,
    d.tasks,d.i,d.dirty,!!d.requireInput,d.pendingId,d.job?.id,d.job?.line,d.job?.status,d.attempt]);
  function create({ui,active,btn,warn,changed,kept,notice}) {
    const M=typeof StripModel!=='undefined'?StripModel:require('./stripmodel');
    const Edit=typeof WorkflowEdit!=='undefined'?WorkflowEdit:require('./workflowedit');
    const {esc,name}=ui;
    const issued=new WeakSet();
    let pending=null,last=null;

    function capture(view,index=view?.i) {
      if(!view?.key || view.pendingId) return fail('Save this workflow in Work before changing future runs.');
      if(ui.demo()) return fail('Open a regular station to save changes.');
      if(!active(view)) return fail('Finish editing the room or wait for this workflow to finish.');
      const f=ui.floor(), l=ui.lineOf(f,view.key), step=l?.steps[index], row=l?.route?.row;
      if(l && !l.outbox) return fail('Connect this route to an Outbox in Build before saving.');
      if(!Number.isInteger(index) || !step?.id || !step.agentId ||
          view.version!==M.sig(l) || (view.job?.line && view.job.line!==l.key) ||
          f.lines.filter(x=>x.key===l.key).length!==1 ||
          f.lines.flatMap(x=>x.steps).filter(s=>s.id===step.id).length!==1) return fail(stale);
      if(row) {
        if(!['saved','past','once'].includes(row.mode) || view.routeVersion!==JSON.stringify(row) ||
            f.st.doc().meta.workflows.filter(w=>w?.id===l.key).length!==1) return fail(stale);
      } else {
        const p=f.st.propById(step.id);
        if(view.routeVersion || p?.t!=='bay' || p.agentId!==step.agentId || (p.brief||'')!==step.brief ||
            f.st.props().filter(p=>p.id===step.id).length!==1) return fail(stale);
      }
      if(view.tasks.length!==l.steps.length || view.name!==(l.name||'Workflow') || view.room!==l.roomId ||
          !!view.requireInput!==!!row?.requireInput ||
          (view.appId||'')!==(row?.appId||'') || view.appCreatedAt!==row?.appCreatedAt ||
          view.tasks.some((t,i)=>t.id!==l.steps[i].id || t.aid!==l.steps[i].agentId ||
            i!==index && t.text!==l.steps[i].brief))
        return fail('Save or discard your other changes in Work before improving this step.');
      const target=Object.freeze({view,index,id:step.id,aid:step.agentId,before:step.brief,
        text:view.tasks[index].text,mode:row?.mode||'floor',version:stamp(view)});
      issued.add(target);
      return target;
    }
    function current(op) {
      const t=op.target;
      return pending===op && active(t.view) && stamp(t.view)===t.version;
    }
    function stop(op,msg) {
      if(pending!==op) return;
      pending=null;
      if(active(op.target.view)) warn(msg);
      else ui.paint();
    }
    function done(op,receipt) {
      if(pending!==op) return;
      const {target:t,undo,next}=op, d=t.view;
      const live=ui.lineOf(ui.floor(),d.key);
      if(!current(op) || M.sig(live)!==M.sig(next) || JSON.stringify(live?.route?.row)!==JSON.stringify(next.route?.row))
        return stop(op,stale);
      pending=null;
      d.tasks[t.index].text=op.text;
      d.version=M.sig(next);
      if(next.route) d.routeVersion=JSON.stringify(next.route.row);
      d.dirty=false;
      if(op.draft && !undo) kept?.();
      last=undo?null:{view:d,index:t.index,before:t.before,mode:t.mode,version:d.version,
        routeVersion:d.routeVersion,summary:op.summary};
      const warning=receipt?.paused?'A run came due while saving. Check the paused schedule before resuming.':'';
      changed(d,{undo,index:t.index,warning});
      ui.poll(); ui.paint();
    }
    // The workflow list stays in its original order. Keep the app, layout,
    // custom fields, other step text and IDs exactly as stored.
    async function write(op) {
      const {target:t,text,mode}=op, d=t.view;
      if(!current(op) || capture(d,t.index).error) throw Error(stale);
      const f=ui.floor(), st=f.st, l=ui.lineOf(f,d.key);
      let result,record;
      if(l.route) {
        const row={...l.route.row,mode,tasks:op.tasks};
        if(!ui.env().Pipeline.workflowRows([row]).length) throw Error(stale);
        result=st.setWorkflows(st.doc().meta.workflows.map(w=>w?.id===row.id?row:w));
        record={workflow:row};
      } else {
        result=st.setPropBrief(t.id,text);
        record=floorRecord(st,l);
      }
      if(!result?.ok) throw Error(result?.msg || 'Could not change this step. Reopen it in Work.');
      op.wrote=true;
      ui.sync();
      const next=op.next=ui.lineOf(ui.floor(),d.key);
      if(!next || next.steps[t.index]?.id!==t.id || next.steps[t.index].brief!==text ||
          !await ui.confirmWorkflow(record)) throw Error(uncertain);
      // A held schedule is confirmed only by finish, after the station save.
      if(!op.held) done(op);
      return true;
    }
    function floorRecord(st,l) {
      const label=st.propById(l.intakeId)?.label || '';
      return {intakeId:l.intakeId,outbox:l.outbox,label,tasks:l.steps.map(s=>{
        const p=st.propById(s.id);
        return {id:s.id,aid:p.agentId,text:p.brief};
      })};
    }

    async function saved(op,l) {
      const d=op.target.view;
      if(op.tasks.some(t=>t.text!==t.text.trim())) throw Error('Trim the other steps in Work before editing this schedule.');
      // Words typed for a schedule's own request stand on the open draft, not on this copy: another window's come in there too.
      // Undo never sends any along: nobody sees them there.
      op.draft=Object.defineProperty({...d,tasks:op.tasks},'requests',op.undo?{value:undefined,writable:true}:
        {get:()=>d.requests,set:v=>{d.requests=v;}});
      op.edit=Edit.create({
        ui:{...ui,post:(url,body)=>{
          // Never release a hold against the old row when a local change
          // could still reach disk after an interrupted save.
          if(op.wrote && body.workflowEdit.cancel) throw Error(uncertain);
          return ui.post(url,body);
        }},
        active:()=>pending===op,btn,esc,name,warn:msg=>stop(op,msg),
        backed:()=>{if(pending===op) pending=null;},
        kept,notice,
        finished:(_,receipt)=>done(op,receipt),
        autoConfirm:receipt=>{
          op.held=true;
          op.summary=JSON.stringify(receipt.summary.map(({id,enabled,at,custom})=>[id,enabled,at,custom]));
          return op.undo && current(op) && last?.summary===op.summary && !receipt.summary.some(j=>j.approvals || j.owed);
        }
      });
      await op.edit.check(op.draft,l.route.row,()=>write(op));
    }

    // Floor schedules keep their own prompts. They cannot use a saved
    // workflow's hold token. Re-read them at confirmation and refuse any
    // grant, active fire, pending retry or near-due occurrence.
    async function other(op,l) {
      const [cron,res]=await Promise.all([ui.get('/api/cron'),ui.get('/api/save?agent=agent')]);
      if(!current(op)) throw Error(stale);
      const doc=res?.j?.save?.station;
      if(res?.status!==200 || !doc || !(l.route?ui.routes.recorded(doc,l.route.row):
          M.recorded(doc,floorRecord(ui.floor().st,l)))) throw Error(stale);
      if(cron?.status!==200 || cron.j?.degraded || !Array.isArray(cron.j?.jobs))
        throw Error('Could not check schedules. Check Work and try again.');
      const jobs=cron.j.jobs.filter(j=>j?.state!=='completed' && (j?.dockId?
        l.steps.some(s=>s.id===j.dockId):!l.route && j?.runsLine &&
          l.steps.some(s=>s.agentId===j.agentId && !l.flow?.docks?.[s.id]?.secondary)));
      if(jobs.length && l.route) throw Error('This workflow has a schedule. Check it in Schedules before changing how it runs.');
      if(jobs.some(j=>j.unattendedGrants?.length || j.script || j.blockedConfig || j.state==='blocked_config'))
        throw Error('Check the schedule’s tool approvals and settings in Schedules before changing this step.');
      // The scheduler owns whether a time can actually fire. Missing
      // projections on an active schedule must never count as a safe gap.
      const hold=cron.j.scheduler?.held, paused=hold==='off'||hold==='halted';
      if(jobs.some(j=>j.enabled!==false && !(paused && j.nextFireAt===null) && !Number.isFinite(Date.parse(j.nextFireAt))))
        throw Error('Could not verify the next run. Check the schedule in Work.');
      if(jobs.some(j=>j.inFlight || j.inFlightRunId || j.fireClaim || j.retryCount || j.retryAnchorAt ||
          j.enabled!==false && j.nextFireAt!==null && Date.parse(j.nextFireAt)<=Date.now()+15000))
        throw Error('A scheduled run is active or due. Wait for it to finish or pause it in Schedules.');
      const summary=JSON.stringify(jobs.map(j=>[j.id,j.dockId,j.agentId,j.runsLine,j.prompt,j.enabled,j.state,j.nextFireAt,j.schedule,hold]));
      if(op.summary && op.summary!==summary) throw Error('The schedule changed. Review this step again.');
      if(jobs.length && !op.summary && !(op.undo && last?.summary===summary)) {
        op.summary=summary;
        op.review=true;
        op.requests=jobs.map(j=>String(j.prompt||'').trim()).filter((p,i,all)=>p && all.indexOf(p)===i);
        ui.paint(); ui.focus('[data-strip="edit-back"]');
        return;
      }
      op.summary=summary;
      await write(op);
    }
    async function start(target,value,undo=false) {
      if(pending) return;
      if(!issued.delete(target)) return warn(target?.error || stale);
      const text=typeof value==='string'?value.trim():'';
      if((!text && !undo) || text.length>2000) return warn('Use 1 to 2,000 characters for this instruction.');
      if(text===target.before) return warn('The saved instruction is already the same.');
      const d=target.view;
      if(stamp(d)!==target.version || capture(d,target.index).error) return warn(stale);
      const l=ui.lineOf(ui.floor(),d.key);
      const mode=undo?last.mode:'saved';
      const tasks=l.route?.row.tasks.map((t,i)=>i===target.index?{...t,text}:t);
      const op=pending={target,text,mode,tasks,undo};
      ui.paint();
      try {
        if(target.mode==='saved' && mode==='saved') await saved(op,l);
        else await other(op,l);
      } catch(e) {stop(op,op.wrote?uncertain:e.message || stale);}
    }
    function canUndo(d) {
      return !!(d && !pending && !d.dirty && last?.view===d && last.version===d.version &&
        last.routeVersion===d.routeVersion);
    }
    function undo(d) {
      if(!canUndo(d)) return warn(stale);
      return start(capture(d,last.index),last.before,true);
    }
    function html(d) {
      const op=pending;
      if(!op || op.target.view!==d) return '';
      if(op.edit) {
        const review=op.edit.html(op.draft);
        if(review) return review;
      }
      const title=op.wrote?'Saving this step…':'Checking schedules…';
      const body=op.review?'<div class="ws-toolbar">'+btn('edit-back','‹ Back')+
        '<strong>Apply to future runs?</strong></div><div class="ws-floor-summary">Only this step changes. '+
        'Scheduled requests stay as written'+esc(op.requests.map((p,i)=>(i?', ':': ')+'“'+(p.length>160?p.slice(0,159)+'…':p)+'”').join(''))+
        '. Check them in Schedules.</div>'+
        '<ol class="ws-scheduled-steps" tabindex="0"><li><b>Step '+(op.target.index+1)+' · '+
        esc(name(op.target.aid))+'</b> '+esc(op.text)+'</li></ol><div class="ws-actions">'+
        btn('edit-apply','Apply changes','ws-primary')+'</div>':'<div class="ws-floor-summary" role="status">'+title+'</div>';
      return '<section class="ws-strip ws-floor-review">'+body+'</section>';
    }
    function click(action,d) {
      const op=pending;
      if(!op || op.target.view!==d) return false;
      if(action==='edit-apply' && !current(op)) stop(op,stale);
      else if(op.edit) op.edit.click(action,op.draft);
      else if(op.review && action==='edit-back') { pending=null;ui.paint(); }
      else if(op.review && action==='edit-apply') {
        op.review=false;ui.paint();
        other(op,ui.lineOf(ui.floor(),d.key)).catch(e=>stop(op,op.wrote?uncertain:e.message || stale));
      }
      return true;
    }
    const wire=strip=>pending?.edit?.wire(strip);
    function reset() {pending=null;last=null;}
    return {wire,capture,apply:(target,text)=>start(target,text),canUndo,undo,html,click,reset,
      open:v=>!!pending?.edit && pending.target.view===v};
  }
  return {create};
})();
if(typeof module!=='undefined' && module.exports) module.exports=ImproveCommit;
