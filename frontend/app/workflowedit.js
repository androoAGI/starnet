/* In-place schedule review. The only screen is the existing Work strip. */
const WorkflowEdit=(()=>{
  'use strict';
  // A text box turns a Windows line break into its own. That is nobody's edit (sidecar/workflow-edit.js words() reads it the same way).
  const lines=s=>String(s||'').replace(/\r\n?/g,'\n');
  const stand=t=>t?JSON.stringify([t.from,t.text,t.others||[]]):'';
  /* A SCHEDULE'S OWN REQUEST goes out along with step 1. The review shows it beside that step, and when the step changes, somebody
     chooses what runs ask for. What was typed for it and not applied yet belongs to that schedule, never to a draft of the steps: the
     two cannot take each other along. It outlives a repaint, Back, a refused save and a restart (StripModel.shelf 'asks'):
       slot: the schedule · line: its workflow · from: the request it was typed for · others: typed for it in another window meanwhile */
  function words(changed=()=>{}) {
    const all=new Map();
    // What is kept on this computer has no key in it, neither the typed words nor the request they were typed for (Workstreams.cutKeys).
    const cut=s=>typeof Workstreams!=='undefined' && Workstreams.cutKeys?Workstreams.cutKeys(s):String(s||'');
    const of=j=>{const t=all.get(j.id);return t && (t.from===j.request || t.from===cut(j.request))?t:null;};
    const drop=id=>{if(all.delete(id)) changed();};
    return {all,of,
      others:j=>of(j)?.others||[],
      type(line,j,text) {
        const t=of(j);
        if(lines(text)===lines(j.request) && !t?.others?.length) return drop(j.id);   // typed back to the saved request: nothing to keep
        all.set(j.id,Object.assign(all.get(j.id)||{slot:j.id,typed:true},{line,from:j.request,text,others:t?.others||null}));
        changed();
      },
      use(j,i) {   // the two texts trade places
        const t=of(j), text=t?.others?.[i];
        if(text==null) return;
        Object.assign(t,{text,others:[t.text,...t.others.filter((_,n)=>n!==i)].filter(s=>s.trim())}); changed();
      },
      seen:j=>stand(all.get(j.id)),
      done(sent) {for(const [id,was] of sent) if(was && stand(all.get(id))===was) drop(id);},   // not what another window typed meanwhile
      // Nobody asks for these any more: the edit was undone, or the schedule was removed or got another request.
      clear(line,jobs=[]) {for(const t of [...all.values()]) if(t.line===line && !jobs.some(j=>j.id===t.slot && of(j))) drop(t.slot);}};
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
        n.wsRead=n.value;
        if(lines(n.value)!==lines(wordsFor(j))) typed.type(r.view.key,j,n.value);
      });
    }
    function wire(strip) {
      const r=review;
      if(r?.receipt && !r.busy) for(const n of strip.querySelectorAll('.ws-own-request textarea')) n.oninput=()=>{if(review===r && !r.busy) readTyped(r);};
    }
    // A choice is one between the texts that stood there: another window's text that came in since asks again.
    const met=j=>JSON.stringify(typed.others(j));
    const picked=(r,j)=>{const p=r.pick.get(j.id);return p?.met===met(j)?p.use:'';};
    // What the save sends for each one: {requests}, or the one still to choose: {left, say}.
    function choices(r) {
      const requests={}, same=j=>lines(wordsFor(j)).trim()===lines(j.request).trim();
      for(const [i,j] of own(r).entries()) {
        const pick=picked(r,j);
        if(pick==='step') requests[j.id]={use:'step'};
        else if(typed.others(j).length && !pick) return {left:i,say:'Choose what runs ask for first.'};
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
    // `waits`: a schedule waits because the steps changed without a review. They are reviewed as they are, with nothing typed.
    async function check(d,row,apply,waits=false) {
      if(review?.busy) return;
      const tasks=taskList(d);
      if(!waits && row.tasks[0].id===d.tasks[0].id && JSON.stringify(taskList(row))===JSON.stringify(tasks)) return apply();
      const r=review={view:d,version:stamp(d),tasks,apply,busy:true,pick:new Map(),say:''};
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
        const settled=autoConfirm?.(receipt);
        if(settled && !own(r).some(j=>j.ask))return confirm(r);
        ui.paint(); ui.focus('[data-strip="edit-back"]');
      } catch(e) {
        if(review===r) {review=null;if(active(d)) warn(e.message || 'Check the schedule before saving.');}
      }
    }
    async function confirm(r) {
      if(!valid(r) || !r.receipt || r.busy) return;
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
    function requestHTML(r) {
      const all=own(r);
      return all.map((j,i)=>{
        const step=picked(r,j)==='step', id='ws-request-'+i, others=step?[]:typed.others(j);
        const who=r.receipt.summary.length===1?'Your schedule':'“'+j.name+'”';
        return '<div class="ws-own-request">'+(step?'<div>'+esc(who+' asks for step 1 only.')+'</div>':
          '<label for="'+id+'">'+esc(who+(j.earlier?' also asks for:':' also sends its own request:'))+'</label><textarea id="'+id+'" data-job="'+esc(j.id)+
          '" rows="2" maxlength="'+WORDS+'">'+esc(wordsFor(j))+'</textarea>'+
          (others.length?'<b>Also typed in another window</b>'+others.map((s,n)=>'<div class="ws-own-other" tabindex="0">'+esc(s)+'</div>'+
            '<div class="ws-own-choice">'+btn('edit-use:'+i+':'+n,'Use this text')+'</div>').join(''):''))+
          '<div class="ws-own-choice">'+toggle('edit-own:'+i,others.length?'Keep the text above':'Keep this request',picked(r,j)==='own')+
          toggle('edit-step:'+i,'Use step 1 only',step)+'</div></div>';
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
      return '<section class="ws-strip ws-floor-review"><div class="ws-toolbar">'+btn('edit-back','‹ Back')+
        '<strong>Apply to future runs?</strong></div>'+(notice?.()||'')+'<div class="ws-floor-summary" role="status">'+esc(info.join(' '))+'</div>'+
        (r.say?'<div class="ws-floor-summary ws-own-missing" role="alert">'+esc(r.say)+'</div>':'')+
        '<ol class="ws-scheduled-steps" tabindex="0" aria-label="Steps for future runs">'+
        r.tasks.map((t,i)=>'<li><b>'+esc(name(t.aid))+'</b> '+esc(t.text)+(i?'':requestHTML(r))+'</li>').join('')+'</ol><div class="ws-actions">'+
        btn('edit-apply','Apply changes','ws-primary')+'</div></section>';
    }
    function click(action,d) {
      if(!review || review.view!==d) return false;
      if(!review.busy && action==='edit-back') {readTyped(review);back();}
      const pick=!review?.busy && /^edit-(own|step):(\d+)$/.exec(action), job=pick && own(review)[pick[2]];
      const swap=!review?.busy && /^edit-use:(\d+):(\d+)$/.exec(action), into=swap && own(review)[swap[1]];
      if(into) {
        readTyped(review); typed.use(into,+swap[2]); review.pick.delete(into.id); review.say='';
        ui.paint(); ui.focus('#ws-request-'+swap[1]);
      }
      if(job) {
        readTyped(review); review.pick.set(job.id,{use:pick[1],met:met(job)}); review.say='';
        ui.paint(); ui.focus('[data-strip="'+action+'"]');
      }
      if(!review?.busy && action==='edit-apply') {readTyped(review);confirm(review);}
      return true;
    }
    return {check,html,click,wire};
  }
  return {create,words};
})();
if(typeof module!=='undefined' && module.exports) module.exports=WorkflowEdit;
