/* In-place schedule review. The only screen is the existing Work strip. */
const WorkflowEdit=(()=>{
  'use strict';
  function create({ui,active,btn,esc,name,warn,finished,backed,autoConfirm,moved}) {
    let review=null;
    const taskList=d=>d.tasks.map(t=>({aid:t.aid,text:t.text.trim()}));
    const stamp=d=>JSON.stringify([d.routeVersion,d.key,d.room,d.name,taskList(d),d.appId,d.appCreatedAt]);
    const valid=r=>review===r && active(r.view) && stamp(r.view)===r.version;
    const back=()=>{const v=review.view;review=null;backed?.(v);ui.paint();};
    async function send(request) {
      const res=await ui.post('/api/cron/update',{workflowEdit:request});
      if(res?.status!==200 || !res.j?.ok) throw Error(res?.j?.error || 'Could not confirm schedules. Try again.');
      return res.j;
    }
    // Another window may have saved this workflow after this page loaded. Take that row in, or opening
    // it again compares this page with itself for ever. True when it did.
    async function overtaken(r,row) {
      const doc=await ui.stationFile?.(), now=doc && ui.routes.rows({doc:()=>doc},ui.env().Pipeline).find(w=>w.id===row.id);
      if(!now || !valid(r) || ui.routes.recorded(doc,row)) return false;
      ui.floor().st.adoptWorkflow(now); ui.sync();
      // The station merges a save by what this page changed since the last one. Without this one, setting
      // something back to how this page had it before counts as no change.
      await ui.stationFile();
      return true;
    }
    async function check(d,row,apply) {
      if(review?.busy) return;
      const tasks=taskList(d);
      if(row.tasks[0].id===d.tasks[0].id && JSON.stringify(taskList(row))===JSON.stringify(tasks)) return apply();
      const r=review={view:d,version:stamp(d),tasks,apply,busy:true};
      ui.paint();
      try {
        let refused=Error('This workflow changed. Open it again in Work.');
        const receipt=await send({op:'review',id:d.key,tasks}).catch(e=>{refused=e;});
        if(!valid(r) || !receipt || !ui.routes.recorded({meta:{workflows:[receipt.before]}},row)) {
          if(!await overtaken(r,row) || !moved || !valid(r)) throw refused;
          review=null; return moved(d);
        }
        if(!receipt.summary.length) {review=null;return apply();}
        if(!receipt.stamp || (d.appId||'')!==(row.appId||'') || d.appCreatedAt!==row.appCreatedAt)
          throw Error('Keep the current app while editing a schedule. Change the app separately.');
        Object.assign(r,{receipt,busy:false});
        if(autoConfirm?.(receipt))return confirm(r);
        ui.paint(); ui.focus('[data-strip="edit-back"]');
      } catch(e) {
        if(review===r) {review=null;if(active(d)) warn(e.message || 'Check the schedule before saving.');}
      }
    }
    async function confirm(r) {
      if(!valid(r) || !r.receipt || r.busy) return;
      r.busy=true; ui.paint();
      let ticket,applied=false;
      try {
        const held=await send({op:'hold',id:r.view.key,tasks:r.tasks,stamp:r.receipt.stamp});
        ticket=held.ticket;
        if(!ticket || !valid(r)) throw Error('The workflow changed. Review it again.');
        applied=!!(await r.apply());
        if(!applied) throw Error('Could not confirm this save.');
        const done=await send({op:'finish',ticket});
        ticket=null;
        if(review===r) review=null;
        finished?.(r.view,done);
        ui.poll();
        if(active(r.view)) {
          if(done.paused) warn('A run came due while saving. Check the paused schedule before resuming.');
          else ui.paint();
        }
      } catch(e) {
        if(ticket && !applied) {
          try {await send({op:'finish',ticket,cancel:true});ticket=null;} catch (_) { /* Keep the unconfirmed hold. */ }
        }
        if(review===r) review=null;
        ui.poll();
        if(active(r.view)) warn(ticket?'Check the schedule before resuming. Its update could not be confirmed.':e.message);
      }
    }
    function html(d) {
      if(!review || review.view!==d) return '';
      const r=review;
      if(r.busy) return '<section class="ws-strip ws-floor-review"><div role="status" class="ws-floor-summary">'+
        (r.receipt?'Updating future runs…':'Checking schedules…')+'</div></section>';
      const jobs=r.receipt.summary, paused=jobs.filter(j=>!j.enabled).length;
      const times=jobs.filter(j=>j.enabled && j.at).map(j=>Date.parse(j.at));
      const soon=times.length?new Date(Math.min(...times)).toLocaleString([],{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'';
      const info=[jobs.length===1?'Keeps your schedule.':'Keeps all '+jobs.length+' schedules.'];
      if(soon) info.push('Scheduled for '+soon+'.');
      if(paused) info.push(paused===1?'One stays paused.':paused+' stay paused.');
      if(jobs.some(j=>j.custom)) info.push('Custom requests stay as written.');
      if(jobs.some(j=>j.approvals)) info.push('Changed steps need new tool approvals. Previous approvals will be removed.');
      return '<section class="ws-strip ws-floor-review"><div class="ws-toolbar">'+btn('edit-back','‹ Back')+
        '<strong>Apply to future runs?</strong></div><div class="ws-floor-summary" role="status">'+esc(info.join(' '))+'</div>'+
        '<ol class="ws-scheduled-steps" tabindex="0" aria-label="Steps for future runs">'+
        r.tasks.map(t=>'<li><b>'+esc(name(t.aid))+'</b> '+esc(t.text)+'</li>').join('')+'</ol><div class="ws-actions">'+
        btn('edit-apply','Apply changes','ws-primary')+'</div></section>';
    }
    function click(action,d) {
      if(!review || review.view!==d) return false;
      if(!review.busy && action==='edit-back') back();
      if(!review?.busy && action==='edit-apply') confirm(review);
      return true;
    }
    return {check,html,click};
  }
  return {create};
})();
if(typeof module!=='undefined' && module.exports) module.exports=WorkflowEdit;
