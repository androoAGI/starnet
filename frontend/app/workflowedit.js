/* In-place schedule review. The only screen is the existing Work strip. */
const WorkflowEdit=(()=>{
  'use strict';
  // A text box turns a Windows line break into its own. That is nobody's edit (sidecar/workflow-edit.js words() reads it the same way).
  const lines=s=>String(s||'').replace(/\r\n?/g,'\n');
  const stand=t=>t?JSON.stringify([t.from,t.text,t.others||[]]):'';
  /* A SCHEDULE'S OWN REQUEST goes out along with step 1. The review shows it beside that step, and when the step changes, somebody
     chooses what runs ask for. What was typed for it and not applied yet belongs to that schedule, never to a draft of the steps: the
     two cannot take each other along. It outlives a repaint, Back, a refused save and a restart (StripModel.shelf 'asks'):
       slot: the schedule · line: its workflow · from: the request it was typed for · others: typed for it in another window meanwhile ·
       mine: typed in this window. `saw` is what this window showed of each, or typed: only those may go without a question. */
  function words(changed=()=>{}) {
    const all=new Map(), saw=new Map();
    // What is kept on this computer has no key in it, neither the typed words nor the request they were typed for (Workstreams.cutKeys).
    const cut=s=>typeof Workstreams!=='undefined' && Workstreams.cutKeys?Workstreams.cutKeys(s):String(s||'');
    const of=j=>{const t=all.get(j.id);return t && (t.from===j.request || t.from===cut(j.request))?t:null;};
    const drop=id=>{if(all.delete(id)) changed();};
    // Typed for the request as it was before somebody replaced it: not in the box, but there to read and to take.
    const others=j=>{const t=all.get(j.id);return !t?[]:of(j)?t.others||[]:[t.text,...(t.others||[])].filter(s=>s.trim() && lines(s)!==lines(j.request));};
    const seen=j=>stand(all.get(j.id)), saws=j=>saw.set(j.id,seen(j));
    const put=(line,j,text,rest)=>{all.set(j.id,Object.assign(all.get(j.id)||{slot:j.id,typed:true},{line,from:j.request,text,others:rest.length?rest:null,mine:true}));saws(j);changed();};
    const idle=t=>lines(t.text)===lines(t.from) && !t.others?.length;
    return {all,of,others,seen,saws,idle,
      type(line,j,text,unseen) {   // unseen: another window's words came in that this box did not show yet
        const t=of(j), rest=others(j);
        if(unseen && t?.text.trim() && t.text!==text) rest.unshift(t.text);
        put(line,j,text,rest);   // typed back to the saved request too: that is an edit the other window follows. It goes with Back (idle)
      },
      use(line,j,i) {   // the two texts trade places. 'saved': back to the request that is saved
        const rest=others(j), text=i==='saved'?j.request:rest[i];
        if(text!=null) put(line,j,text,[of(j)?.text||'',...rest.filter((_,n)=>n!==i)].filter(s=>s.trim() && lines(s)!==lines(j.request)));
      },
      forget(line) {for(const t of [...all.values()]) if(t.line===line && saw.get(t.slot)===stand(t)) drop(t.slot);},   // Undo changes
      done(sent) {for(const [id,was] of sent) if(was && stand(all.get(id))===was) drop(id);},   // not what another window typed meanwhile
      // Nothing asks for these any more: the schedule was removed or runs step 1 only, or they say what is saved already.
      clear(line,jobs=[]) {for(const t of [...all.values()]) if(t.line===line && (idle(t) || !jobs.some(j=>j.id===t.slot && (of(j) || others(j).length)))) drop(t.slot);}};
  }
  function create({ui,active,btn,esc,name,warn,finished,backed,autoConfirm,moved,notice,typed=words()}) {
    let review=null;
    const WORDS=8000;
    const own=r=>r.receipt.summary.filter(j=>j.custom);
    const wordsFor=j=>typed.of(j)?.text ?? j.request;
    function readTyped(r) {
      if(typeof document==='undefined') return;
      own(r).forEach((j,i)=>{
        const n=document.getElementById('ws-request-'+i);
        // Only what was typed since this box was drawn or last read. Another window's words may have come in since.
        if(!n || n.dataset.job!==j.id || lines(n.value)===lines(n.wsRead ?? n.defaultValue)) return;
        const unseen=lines(n.wsRead ?? n.defaultValue)!==lines(wordsFor(j));
        n.wsRead=n.value;
        if(lines(n.value)===lines(wordsFor(j))) return;
        if(changed(r,j)) r.pick.delete(j.id);
        typed.type(r.view.key,j,n.value,unseen); r.met.set(j.id,typed.seen(j));
      });
    }
    function wire(strip) {
      const r=review;
      if(r?.receipt && !r.busy) for(const n of strip.querySelectorAll('.ws-own-request textarea')) n.oninput=()=>{if(review===r && !r.busy) readTyped(r);};
    }
    // A choice is one between the texts that stood there (met): what another window typed since asks again.
    const changed=(r,j)=>r.met.get(j.id)!==typed.seen(j);
    const picked=(r,j)=>changed(r,j)?'':r.pick.get(j.id)||'';
    // What the save sends for each one: {requests}, or the one still to choose: {left, say}.
    function choices(r) {
      const requests={}, same=j=>lines(wordsFor(j)).trim()===lines(j.request).trim();
      for(const [i,j] of own(r).entries()) {
        const pick=picked(r,j);
        if(pick==='step') requests[j.id]={use:'step'};
        else if(typed.others(j).length && !pick) return {left:i,say:'Choose what runs ask for first.'};
        else if(changed(r,j)) return {left:i,say:(r.met.has(j.id)?'This request changed in another window.':'This request was typed earlier and is not saved yet.')+' Choose what runs ask for.'};
        else if(!wordsFor(j).trim()) return {left:i,say:'Write the request, or use step 1 only.'};
        else if(!same(j)) {
          if(typeof Workstreams!=='undefined' && Workstreams.KEY_GONE && wordsFor(j).includes(Workstreams.KEY_GONE)) return {left:i,say:'A key is missing in this request. Paste it again.'};
          requests[j.id]={use:'own',text:wordsFor(j)};
        }
        else if(pick==='own') requests[j.id]={use:'own'};
        else if(j.ask) return {left:i,say:'Choose what runs ask for first.'};
      }
      return {requests};
    }
    const taskList=d=>d.tasks.map(t=>({aid:t.aid,text:t.text.trim()}));
    const stamp=d=>JSON.stringify([d.routeVersion,d.key,d.room,d.name,taskList(d),d.appId,d.appCreatedAt]);
    // The steps under this review were changed, saved or undone by another window since it opened.
    const stale=r=>!!r.view.left && !r.left?'left':stamp(r.view)!==r.version?'steps':'';
    const valid=r=>review===r && active(r.view) && !stale(r);
    const back=()=>{const v=review.view;typed.clear(v.key,own(review));review=null;backed?.(v);ui.paint();};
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
    // `waits`: a schedule waits because the steps changed without a review. They are reviewed as they are, with nothing typed.
    async function check(d,row,apply,waits=false) {
      if(review?.busy) return;
      const tasks=taskList(d);
      if(!waits && row.tasks[0].id===d.tasks[0].id && JSON.stringify(taskList(row))===JSON.stringify(tasks)) return apply();
      const r=review={view:d,version:stamp(d),tasks,apply,left:!!d.left,busy:true,pick:new Map(),met:new Map(),early:new Set(),say:''};
      ui.paint();
      try {
        let refused=Error('This workflow changed. Open it again in Work.');
        const receipt=await send({op:'review',id:d.key,tasks}).catch(e=>{refused=e;});
        if(!valid(r) || !receipt || !ui.routes.recorded({meta:{workflows:[receipt.before]}},row)) {
          if(!await overtaken(r,row) || !moved || !valid(r)) throw refused;
          review=null; return moved(d);
        }
        if(!receipt.summary.length) {   // no schedule is left to ask it
          typed.clear(d.key);
          review=null;return apply();
        }
        if(!receipt.stamp || (d.appId||'')!==(row.appId||'') || d.appCreatedAt!==row.appCreatedAt)
          throw Error('Keep the current app while editing a schedule. Change the app separately.');
        Object.assign(r,{receipt,busy:false});
        typed.clear(d.key,own(r));
        // Words that wait from before stand in the box, named as not saved. Only those typed in this window go along without a choice.
        for(const j of own(r)) {
          const t=typed.of(j);
          if(t && lines(t.text)!==lines(j.request)) r.early.add(j.id);
          if(!t || t.mine) r.met.set(j.id,typed.seen(j));
        }
        const settled=autoConfirm?.(receipt);
        if(settled && !own(r).some(j=>j.ask || typed.seen(j)))return confirm(r);
        ui.paint(); ui.focus('[data-strip="edit-back"]');
      } catch(e) {
        if(review===r) {review=null;if(active(d)) warn(e.message || 'Check the schedule before saving.');}
      }
    }
    async function confirm(r) {
      if(review!==r || !r.receipt || r.busy) return;
      if(stale(r)) return ui.paint();   // the page says why
      if(!active(r.view)) {r.say='This workflow is running or open in Build Mode. Apply this when that is finished.';return ui.paint();}
      const {requests,left,say}=choices(r);
      if(say) {r.say=say;ui.paint();ui.focus('#ws-request-'+left);return;}
      r.busy=true; ui.paint();
      const sent=own(r).map(j=>[j.id,typed.seen(j)]);
      let ticket,applied=false;
      try {
        const held=await send({op:'hold',id:r.view.key,tasks:r.tasks,stamp:r.receipt.stamp,requests});
        ticket=held.ticket;
        if(!ticket || !valid(r)) throw Error('The workflow changed. Review it again.');
        applied=!!(await r.apply());
        if(!applied) throw Error('Could not confirm this save.');
        const done=await send({op:'finish',ticket});
        ticket=null;
        typed.done(sent);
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
    const toggle=(action,label,on)=>btn(action,label).replace('<button','<button aria-pressed="'+on+'"');
    // The request of each schedule that has one, under step 1.
    function requestHTML(r,over) {
      const all=own(r);
      return all.map((j,i)=>{
        const step=picked(r,j)==='step', id='ws-request-'+i, others=step?[]:typed.others(j);
        // the box holds words that are not saved: from before, or typed in another window (also while this review stands open)
        const early=(r.early.has(j.id) || typed.of(j)?.mine===false) && lines(wordsFor(j))!==lines(j.request);
        if(!step) typed.saws(j);
        const alone=r.receipt.summary.length===1, who=alone?'Your schedule':'“'+j.name+'”';
        const other=(say,s,n)=>(say?'<b>'+say+'</b>':'')+'<div class="ws-own-other" tabindex="0">'+esc(s)+'</div>'+
          (over?'':'<div class="ws-own-choice">'+btn('edit-use:'+i+':'+n,'Use this text')+'</div>');
        return '<div class="ws-own-request">'+(step?'<div>'+esc(who+' asks for step 1 only.')+'</div>':
          '<label for="'+id+'">'+esc(early?'Typed for '+(alone?'your schedule':who)+', not saved yet:':who+(j.earlier?' also asks for:':' also sends its own request:'))+'</label><textarea id="'+id+'" data-job="'+esc(j.id)+
          '" rows="2" maxlength="'+WORDS+'">'+esc(wordsFor(j))+'</textarea>'+
          (early && !over?other('Saved now',j.request,'saved'):'')+
          others.map((s,n)=>other(n?'':typed.of(j)?'Also typed, not saved yet':'Typed before this request changed',s,n)).join(''))+
          (over?'':'<div class="ws-own-choice">'+toggle('edit-own:'+i,early?'Keep the typed text':others.length?'Keep the text above':'Keep this request',picked(r,j)==='own')+
          toggle('edit-step:'+i,'Use step 1 only',step)+'</div>')+'</div>';
      }).join('');
    }
    function html(d) {
      if(!review || review.view!==d) return '';
      const r=review;
      if(r.busy) return '<section class="ws-strip ws-floor-review"><div role="status" class="ws-floor-summary">'+
        (r.receipt?'Updating future runs…':'Checking schedules…')+'</div></section>';
      readTyped(r);
      const jobs=r.receipt.summary, paused=jobs.filter(j=>!j.enabled).length;
      const owed=jobs.filter(j=>j.owed), times=jobs.filter(j=>j.enabled && j.at && !j.owed).map(j=>Date.parse(j.at));
      const soon=times.length?new Date(Math.min(...times)).toLocaleString([],{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'';
      const info=[jobs.length===1?'Keeps your schedule.':'Keeps all '+jobs.length+' schedules.'];
      if(soon) info.push('Scheduled for '+soon+'.');
      // a one-time schedule whose time passed while it waited: applying the review is what starts it
      if(owed.length) info.push((jobs.length===1?'Its time passed while it waited: it runs ':owed.length===1?'One was due while it waited: it runs ':owed.length+' were due while they waited: they run ')+
        ({off:'once scheduling is on again.',spend:'once the spending check in SETTINGS › USAGE allows it.',desk:'once every agent of it has a desk or computer.',circle:'once the circle of belts in Build Mode is cut.'}[owed[0].owed] || 'as soon as you apply this.'));
      if(paused) info.push(paused===1?'One stays paused.':paused+' stay paused.');
      if(jobs.some(j=>j.ask)) info.push('Step 1 changes: choose what runs ask for.');
      if(jobs.some(j=>j.approvals)) info.push('Changed steps need new tool approvals. Previous approvals will be removed.');
      const over=stale(r);   // nothing can be applied from here any more, and what was typed stays to read
      if(r.over && !over) r.say='';   // the other window set it back
      r.over=over;
      if(over) r.say=over==='steps'?'The steps changed in another window. Go back and review them again.':
        'This change was saved or undone in another window. Go back to see it.'+(own(r).some(j=>typed.seen(j))?' Copy what you typed here if you still need it.':'');
      return '<section class="ws-strip ws-floor-review"><div class="ws-toolbar">'+btn('edit-back','‹ Back')+
        '<strong>Apply to future runs?</strong></div>'+(notice?.()||'')+(over?'':'<div class="ws-floor-summary" role="status">'+esc(info.join(' '))+'</div>')+
        (r.say?'<div class="ws-floor-summary ws-own-missing" role="alert">'+esc(r.say)+'</div>':'')+
        '<ol class="ws-scheduled-steps" tabindex="0" aria-label="Steps for future runs">'+
        (over==='steps'?taskList(r.view):r.tasks).map((t,i)=>'<li><b>'+esc(name(t.aid))+'</b> '+esc(t.text)+(i?'':requestHTML(r,over))+'</li>').join('')+'</ol>'+
        (over?'':'<div class="ws-actions">'+btn('edit-apply','Apply changes','ws-primary')+'</div>')+'</section>';
    }
    function click(action,d) {
      if(!review || review.view!==d) return false;
      if(!review.busy && action==='edit-back') {readTyped(review);back();}
      const pick=!review?.busy && /^edit-(own|step):(\d+)$/.exec(action), job=pick && own(review)[pick[2]];
      const swap=!review?.busy && /^edit-use:(\d+):(\d+|saved)$/.exec(action), into=swap && own(review)[swap[1]];
      if(into) {
        readTyped(review); typed.use(review.view.key,into,swap[2]==='saved'?'saved':+swap[2]); review.met.set(into.id,typed.seen(into)); review.early.add(into.id); review.pick.set(into.id,'own'); review.say='';
        ui.paint(); ui.focus('#ws-request-'+swap[1]);
      }
      if(job) {
        readTyped(review); review.pick.set(job.id,pick[1]); review.met.set(job.id,typed.seen(job)); review.say='';
        ui.paint(); ui.focus('[data-strip="'+action+'"]');
      }
      if(!review?.busy && action==='edit-apply') {readTyped(review);confirm(review);}
      return true;
    }
    // Words typed here that stand in the review on the page (shown): another window's save or Undo does not take them off it.
    const holds=(id,shown=review?.view)=>!!review?.receipt && review.view===shown && own(review).some(j=>j.id===id) && !!typed.all.get(id)?.mine;
    return {check,html,click,wire,holds};
  }
  return {create,words};
})();
if(typeof module!=='undefined' && module.exports) module.exports=WorkflowEdit;
