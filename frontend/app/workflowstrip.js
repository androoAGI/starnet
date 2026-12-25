/* WORK and every machine share this controller and the registered Work
   window. The station is authoritative for saved steps, the job for attempts. */
const WorkflowStrip = (() => {
  'use strict';
  const M = StripModel;
  function create(ui) {
    const { S, esc, thumb, name, floor, get, open, paint, schedule, lineOf, env, demo } = ui;
    let d = null, seq = 0, oldRoom = null;
    const drafts = new Map(), checking = new Map(), inboxes = new Map();
    const R=ui.routes;
    let draftNo=Date.now(), allRooms=false, receipt=null, undoKey='', matchKeys=null;
    let shelf={open:false,sure:null,op:null,gone:null,note:''}, shelfTimer=null;   // the archived workflows at the end of the list
    let shown=null;   // the page as it was drawn last
    let page='', activity=null, request=0, floorReview=null;
    async function monitor() {
      const token=++request, here=()=>current() && page==='activity' && token===request;
      shelfSay(''); page='activity'; activity=null; paint();
      const snapshot=await WorkActivity.read(get);
      if (!here()) return;
      activity=snapshot; paint();
      // Automation can be stopped or resumed beside this page (the key in the top bar, a chat): it asks again every few seconds and
      // draws only what changed, with the keyboard where it was.
      const says=x=>WorkActivity.html({...x,at:''},esc,name,btn);
      const again=()=>typeof setTimeout==='function' && setTimeout(async()=>{
        if (!here()) return;
        const next=typeof PollGate!=='undefined' && PollGate.away?.()?activity:await WorkActivity.read(get);
        if (!here()) return;
        if (says(next)!==says(activity)) {
          const n=shown?.contains(document.activeElement) && document.activeElement.dataset, k=n && ['record','strip'].find(x=>n[x]);
          activity=next; paint();
          if (k) ui.focus('[data-'+k+'="'+n[k]+'"]');
        }
        again();
      },4000);
      again();
    }
    // Unsaved work survives a restart, and a second window never puts older words over newer ones (StripModel.shelf). Filed a moment
    // after a change, when another window filed something, and as this one closes.
    let station=null, filing=0, retry=0, shelves=null;
    // What this computer would not take (its storage is full, or there is too much of it): on this page only, so Work says so, the
    // close asks (quitguard.js), and it is tried again every few seconds.
    let unkept=new Set();
    const versions=input=>input?.others||[], written=input=>!!input && (!!input.text.trim() || versions(input).length>0);
    // What was typed for a schedule's own request in a review (workflowedit.js): it belongs to that schedule, not to a draft.
    const asks=typeof WorkflowEdit!=='undefined' && WorkflowEdit.words?WorkflowEdit.words(()=>soon()):null;
    const drop=v=>{ if (drafts.get(v.slot)===v) drafts.delete(v.slot); };
    const slotFor=key=>drafts.has(key) || d?.slot===key && d.dirty ? 'draft-'+(++draftNo) : key;
    // A second version of a workflow's draft waits under a slot of its own (slot is not its key).
    function aside(v) { drop(v); v.slot='draft-'+(++draftNo); drafts.set(v.slot,v); }
    function recall(st) {
      if (!st || (station && M.stationKey(st)===M.stationKey(station))) return;
      if (station) { drafts.clear(); inboxes.clear(); asks?.all.clear(); }   // another station
      station=st; shelves={drafts:M.shelf(st,'drafts'),inbox:M.shelf(st,'inbox'),asks:M.shelf(st,'asks')};
      settle(false);
    }
    function settle(closing) {
      let moved=false;
      const say=(v,text)=>{ moved=v.bad=true; v.note=text; };
      const shown=v=>{ moved=true; trials?.reset(v); if (v===d && line()) catchUp(v,line()); };
      const work=shelves.drafts.sync([...drafts.values()].filter(v=>v.dirty && v!==d).concat(d?.dirty && !d.left?d:[]),closing);
      for (const v of work.replace) { v.others=null; shown(v); }
      for (const v of work.gone) {
        if (v===d) { v.left=true; say(v,'This draft was saved or cleared in another window.'); }
        else { moved=true; drop(v); }
      }
      for (const v of work.forked) {
        if (!v.key) {
          const from=v.slot, listed=drafts.get(from)===v;
          if (listed) drafts.delete(from);
          v.slot=v.kept?.slot || 'draft-'+(++draftNo);
          if (listed) drafts.set(v.slot,v);
          moveInput(from,v.slot);
        }
        say(v,'This was also changed in another window. Both versions are in Work.');
      }
      // a workflow's own row takes the workflow's place, a second version of it does not
      for (const row of work.add.sort((x,y)=>(x.slot!==x.key)-(y.slot!==y.key))) {
        const here=!row.key && (d?.slot===row.slot?d:drafts.get(row.slot));   // nothing was typed in it here yet
        const v=shelves.drafts.take(here && !here.dirty?here:Object.assign(base(row.room,row.key),{slot:slotFor(row.key || row.slot),i:row.i}),row);
        v.left=false; drafts.set(v.slot,v); shown(v);
      }
      if (d && held()) held().view=d;
      for (const [slot,input] of inboxes) input.slot=slot;
      const words=shelves.inbox.sync([...inboxes.values()].filter(v=>v.typed && !v.sent && written(v)),closing);
      if (words.replace.length) moved=true;
      for (const v of words.gone) {
        moved=true; v.text=''; v.others=null;
        const alone=drafts.get(v.slot);
        if (alone && alone!==d && !alone.dirty) drafts.delete(v.slot);
      }
      for (const row of words.add) {
        const input=inboxes.get(row.slot);
        if (input?.sent) { shelves.inbox.pass(row); continue; }   // a run is taking what stands here
        moved=true;
        const view=row.view && Object.assign(base(row.view.room,row.view.key),row.view,{slot:row.slot,mode:'inbox'});
        inboxes.set(row.slot,shelves.inbox.take(input || {view},row));
        if (view && !view.key && !drafts.has(row.slot) && d?.slot!==row.slot) drafts.set(row.slot,view);
      }
      const typed=shelves.asks.sync([...(asks?.all.values()||[])],closing);
      for (const v of typed.gone) if (edits?.holds?.(v.slot,d) || commit?.holds?.(v.slot,d)) soon(); else asks.all.delete(v.slot);
      for (const row of typed.add) asks?.all.set(row.slot,shelves.asks.take(asks.all.get(row.slot) || {slot:row.slot},row));
      if (typed.replace.length || typed.gone.length || typed.add.length) moved=true;
      const before=unkept;
      // Words typed for a schedule that is gone can be saved nowhere: nobody is asked about them.
      unkept=new Set([...work.unkept,...words.unkept,...typed.unkept.filter(v=>ui.scheduled?.(v.slot)!==false && !asks.idle(v))]);
      if (unkept.size!==before.size || [...unkept].some(v=>!before.has(v))) moved=true;
      if (typeof QuitGuard!=='undefined') QuitGuard.hold('work',unkept.size>0,()=>{ file(); return unkept.size>0; });
      return moved;
    }
    function file(closing) {
      clearTimeout(filing); clearTimeout(retry); filing=retry=0;
      if (station && settle(closing===true) && current()) schedule();
      if (unkept.size && closing!==true) retry=setTimeout(file,5000);
    }
    const soon=()=>{ if (typeof setTimeout==='function') filing ||= setTimeout(file,400); };
    if (typeof addEventListener==='function') {
      addEventListener('pagehide',()=>file(true));
      addEventListener('storage',e=>{ if (e.key==null || M.KEPT.includes(e.key)) file(); });
    }
    const auto=()=>R && d && (!d.key || !!d.routeVersion);
    const routeMode=l=>l?.route?.row.mode;
    const reusable=l=>routeMode(l)==='saved';
    // Its schedule names this page as the way out: the steps are not the ones approved for it, so the save key opens their review.
    const reviewWaits=l=>!!l && auto() && reusable(l) && !demo() && !!edits && !!ui.waits?.(l);
    // Those steps are the floor's, also on a page that stood open while they changed. Typed words are never replaced.
    function showWaiting(l) {
      const row=l?.route?.row;
      if (!row || d.dirty || running() || testing() || S.when?.strip || !reviewWaits(l) || d.routeVersion===JSON.stringify(row)) return;
      Object.assign(d,{tasks:M.tasksOf(l),name:title(l),version:M.sig(l),routeVersion:JSON.stringify(row),requireInput:row.requireInput===true,
        appId:row.appId,appCreatedAt:row.appCreatedAt,bad:false,note:''});
      d.i=Math.min(d.i,d.tasks.length-1);
    }
    const projection=()=>typeof FloorRoutes==='undefined'?null:FloorRoutes;
    const rooms = () => RoomScope.rooms();
    // Resolve only for display. A saved draft still addresses its original floor section.
    const display = id => RoomScope.displayId?.(id) || id;
    const room = () => RoomScope.activeRoomObj();
    const scope = () => room()?.id || '';
    const current = () => S.view === 'strip' && ui.alive();
    const line = () => d?.key && lineOf(floor(),d.key);
    const pending=key=>key && (ui.pending?ui.pending(key):S.out?.line===key?S.out:null);
    const manual=key=>{
      const job=key && ui.runningJob?.(key);
      return job?.line===key?job:null;
    };
    // the job on the page, when a schedule, a trigger or another workflow started it: it has a Stop of its own
    const started=()=>!pending(d.key) && !manual(d.key) && S.jobs?.find(j=>j.line===d.key && j.status==='running' && (j.id===d.job?.id || j.id===d.activeId))?.id;
    const running = () => !!(d?.key && (pending(d.key) || d.activeId || d.job?.status === 'running' ||
      S.jobs?.some(j=>j.line === d.key && j.status === 'running')));
    const btn = (act,label,cls='',disabled=false) => '<button type="button" class="'+cls+'" data-strip="'+act+'"'+(disabled?' disabled':'')+'>'+label+'</button>';
    const compact = t => String(t || '').replace(/\s+/g,' ').trim();
    const title = l => l.name || 'Workflow';
    const start = l => l ? ui.nextRun?.(l) || (ui.starts(l) || 'Checking…').replace(/^by hand only$/, 'Manual').replace(/^by hand · /,'') : 'Manual';
    // Use the station portrait, framed on the head like the Crew rail.
    const face = (a,w=30) => '<span class="ws-porthole" aria-hidden="true"'+crewInk(a)+'>'+
      thumb(a,w*2,Math.round(w*2.5),'ws-portrait',true)+'</span>';
    const warn = s => { d.note = s; d.bad = true; S.told = true; paint(); };
    const edits=typeof WorkflowEdit!=='undefined' && ui.post && WorkflowEdit.create({
      ui,btn,esc,name,warn:text=>{page='';floorReview=null;warn(text);},active:view=>current() && view===d && !running() && !ui.building(),
      // Another window's save is on this page now. The open words catch up with it, as they do when it is opened again.
      moved(view){
        const l=line(), i=l.steps.findIndex(s=>s.id===view.tasks[view.i].id);
        loadLine(l,i<0?view.i:i);
        if(d.dirty && !d.note) {d.note=KEPT;paint();}
      },
      typed:asks||undefined,notice:()=>notKept()
    });
    const unkeptHere=()=>unkept.has(d) || !!d?.key && [...(asks?.all.values()||[])].some(v=>v.line===d.key && unkept.has(v));
    const notKept=()=>unkeptHere()?'<div role="alert" class="ws-save-notice ws-warn">'+NOT_KEPT+'</div>':'';
    const canImprove=view=>current() && !!view && view===d && !running() && !manual(view.key) &&
      !ui.building() && !S.when && !checking.has(view.key);
    const trials=typeof WorkflowRehearsal!=='undefined' && ui.post ? WorkflowRehearsal.create({ui,active:canImprove,paint,warn}):null;
    const testing=()=>!!trials?.busy(d);
    const previewLimit=steps=>trials?.limit?.(steps)||'';
    const commit=typeof ImproveCommit!=='undefined' && ui.post && ImproveCommit.create({
      ui,active:canImprove,btn,warn,typed:asks||undefined,notice:()=>notKept(),changed(view,{undo,warning,index}){
        if(!view.dirty)drop(view);
        receipt=null;S.msg=null;
        improve?.forget(view,index); trials?.reset(view);
        view.mode='instructions';
        view.bad=!!warning;view.note=warning || (undo?'Previous instruction restored.':'Saved for future runs.');
        paint();
      }
    });
    const improve=typeof WorkflowImprove!=='undefined' && ui.post ? WorkflowImprove.create({
      ui,btn,active:canImprove,commit,content,warn,previewLimit,canContinue:view=>!!view.rehearsal?.[view.i]||!!line()?.route||M.simple(line()),
      editDraft(view,text){view.tasks[view.i].text=text;changed();paint();}
    }):null;
    const apps = typeof WorkflowApps === 'undefined' || typeof AppsUI === 'undefined' ? null :
      WorkflowApps.create({apps:AppsUI,esc,paint,focus:ui.focus,assign:setDestination,
        post:(url,body)=>Harness.api.post(url,body),
        current:view=>current() && d===view && !running() && !S.when?.strip});
    const waitingForApp = () => apps?.pending(d?.job) && d.appChecks<5;
    function setDestination(a) {
      const l=line();
      if (!auto() || d.locked || running() || ui.building()) return warn('Finish editing the room or wait for the current run.');
      const target={appId:a?.id,appCreatedAt:a?.createdAt};
      d.pick=false;
      if (target.appId===d.appId && target.appCreatedAt===d.appCreatedAt) return paint();
      if (reusable(l) && !d.dirty) {
        const res=R.destination(floor().st,env().Pipeline,d,target);
        if (!res.ok) return warn(res.msg);
        Object.assign(d,target,{routeVersion:JSON.stringify(res.row),bad:false,note:''});
        ui.sync(); ui.poll();
        const message=a?'Future results will also go to '+a.name+'.':'Future results will stay in Work only.';
        saved(l.key,{workflow:res.row,message},l.roomId);
      } else {
        Object.assign(d,target); changed(); paint();
      }
      ui.focus('[data-work-app="target"]');
    }
    // Run input belongs to its workflow, never to a saved step or schedule. It outlives
    // the open view: only a run that took it, or the person, clears it.
    const held=()=>d && inboxes.get(d.slot);
    const unsent=key=>{const input=inboxes.get(key);return !!input && !input.sent && written(input);};
    function openInput() {
      const input=held() || {text:'',sent:false};
      inboxes.set(d.slot,input);
      // The run that took it ended while Work was elsewhere. Leave the words editable.
      if (!running()) input.sent=false;
      return input;
    }
    function moveInput(from,to) {
      const input=inboxes.get(from);
      if (!input || from===to) return;
      inboxes.delete(from); inboxes.set(to,input);
    }
    function park() {
      if (d) {
        const input=held(), kept=!!input && (input.sent || written(input));
        if (kept) input.view=d; else inboxes.delete(d.slot);
        // A new workflow with nothing but Inbox text still needs a way back to it.
        if (!d.key && !d.pendingId && !d.dirty) kept?drafts.set(d.slot,d):drop(d);
      }
      trials?.cancel();
      improve?.hide();commit?.reset?.();
      if(floorReview) {floorReview=null;page='';projection()?.clear();}
      apps?.close();
      shelfSay('');
      if (d?.dirty) d.left?drop(d):drafts.set(d.slot,d);
      soon();
      seq++;
    }
    // Words with no saved workflow behind them: a new one, or one that was removed or archived while they waited.
    // (An archived one with unsaved steps keeps its own row: saving them brings it back.)
    function loose(f) {
      const all=new Map(drafts);
      for (const [slot,{view}] of inboxes) if (view?.key && !all.has(slot) && unsent(slot)) all.set(slot,view);
      return new Map([...all].filter(([slot,v])=>!v.key || slot!==v.key || !f.lines.some(l=>l.key===v.key && (routeMode(l)!=='archived' || drafts.has(l.key)))));
    }
    // What was removed cannot be saved again, so its words go on as a new workflow.
    function resume(v) {
      const l=v.key && v.slot!==v.key && lineOf(floor(),v.key);
      if (l && routeMode(l)!=='archived') {   // the other version of this workflow's changes: the two trade places
        const now=drafts.get(v.key);
        drop(v); if (now) aside(now);
        v.slot=v.key; drafts.set(v.key,v);
        return loadLine(l,v.i);
      }
      if (v.key) {
        const from=v.slot;
        drafts.delete(from);
        Object.assign(v,{key:null,slot:'draft-'+(++draftNo),dirty:true,routeVersion:null,version:null,others:null,job:null,activeId:null,
          mode:v.dirty && v.mode!=='inbox'?'instructions':'inbox',options:false,expanded:false,follow:false,note:'',bad:false});
        drafts.set(v.slot,v); moveInput(from,v.slot);
      }
      present(v);
    }
    function present(next, from, quiet=false) {
      if (S.when?.saving) return;
      park(); page=''; request++;
      if (next) receipt=null;
      d = next; oldRoom = scope();
      if(d?.mode==='inbox')openInput();
      open({view:'strip',line:d?.key || null,job:null,step:null,msg:null,fix:null,scrollTo:'.ws-strip'},from);
      if (quiet) { projection()?.clear(); return; }
      if (auto() && d.dirty && projection()) projection().preview(floor().st,d);
      else if (d?.key && line()?.route && projection()) projection().track(line(),d.i);
      else if (d?.key && line()) ui.locate(line());
      else if (R && d && !d.pick) projection()?.preview(floor().st,d);
      else projection()?.clear();
    }
    function home() {
      if (S.when?.saving) return;
      allRooms=!!ui.fromBuild?.(); matchKeys=null;
      if(d?.key && receipt?.key===d.key && !receipt.record.grow) receipt=null;
      present(null);
      ui.refresh();
    }
    // The same list for a page that is being drawn already (workflows.js landHome): nothing here opens the window or paints.
    function land() {
      allRooms=!!ui.fromBuild?.(); matchKeys=null;
      park(); d=null; page=''; request++; oldRoom=scope();
      projection()?.clear();
    }
    function base(r, key) {
      return { key,room:r,name:'',i:0,tasks:[],slot:key || 'draft-'+(++draftNo),dirty:false,read:{},pinned:!!scope(),mode:'step',job:null,note:'',bad:false,follow:false };
    }
    function lead(r,exclude=[],fallback='') {
      const roster = ui.crew().filter(a => !exclude.includes(a.id));
      const locals = rooms().find(v=>v.id===display(r))?.crewIds || [];
      const local=roster.find(a=>locals.includes(a.id) && a.id!=='agent');
      // With no unused local specialist, keep the selected agent until the
      // user picks someone else. Do not silently recruit from another room.
      return local?.id || (fallback && ui.crew().find(a=>a.id===fallback)?.id) ||
        roster.find(a=>a.id!=='agent')?.id || roster[0]?.id || '';
    }
    /* "What should it make?" on an empty new workflow (0.16.0's SET IT UP FOR ME): one short model call writes the steps.
       They land on this page as an unsaved draft. Nothing is saved or run, and Undo gives the empty page and the words back. */
    let wish='', asking=null;   // asking: the page whose one call is out. No other page can send a second one meanwhile
    const blank=()=>!!d && !d.key && !d.pendingId && !d.dirty && !d.job && d.mode!=='inbox' && !d.pick && !timingNow() && d.tasks.length===1 && !d.tasks[0].text;
    const timingNow=()=>!!S.when;
    function wishHTML() {
      return '<div class="ws-wish"><label class="ws-flow" for="ws-wish">What should it make?</label><span>One short model call writes the steps for you. Nothing runs yet.</span>'+
        '<textarea id="ws-wish" data-kept rows="1" maxlength="600" placeholder="e.g. a weekly digest of AI news for my newsletter"'+(asking===d?' readonly':'')+'>'+esc(wish)+'</textarea>'+
        btn('set-up',asking?'Setting it up…':'Set it up for me','',!!asking || !wish.trim())+
        (d.refused?'<p role="alert" class="ws-warn">'+esc(d.refused)+'</p>':'')+'</div>';
    }
    async function setUp() {
      const page=d, want=wish.trim();
      if (!want || asking) return;
      asking=page; page.refused=''; paint();
      let made=null;
      try { made=await ui.draftSteps(want); } catch (_) { made=null; }
      asking=null;
      const here=current() && d===page && blank();
      if (!made || made.error || !made.steps?.length) {
        const why='Couldn’t set it up: '+String(made?.error || 'the station gave no steps').replace(/ — try again, or pick one below$/,'').replace(/[.\s]+$/,'')+'. '+(made?.cost?made.cost+' ':'')+'Try again, or write the steps yourself.';
        if (!here) return tell(why,true);
        page.refused=why; return paint();
      }
      // Paid for, so it is never lost: whoever left, or began to write here, finds it in Work as an unsaved workflow.
      const to=here?page:base(page.room,null);
      writeSteps(to,page,made,'The steps are written'+(made.by?' · '+made.by:''),want);
      if (made.job && !inboxes.get(to.slot)?.typed) inboxes.set(to.slot,{text:made.job,typed:true,sent:false});   // kept like typed words
      if (wish.trim()===want) wish='';   // a sentence written since is the next one
      if (here) return showSteps();
      drafts.set(to.slot,to); soon();
      tell('“'+made.name+'” is set up. It waits in Work as an unsaved workflow.',false,to.slot);
    }
    // What came of a call is said where the person is now, and as a station notice where this page has no line for it.
    function tell(text,bad=false,slot='') {
      if (current() && (!d || !S.msg && !d.bad)) {
        if (d) S.msg={text,bad}; else if (bad) shelfSay(text);
        paint();
        // The list shows a new draft by itself, unless it lists another room.
        if (!d && slot && Array.from(shown?.querySelectorAll('[data-resume]') || []).some(k=>k.dataset.resume===slot) || shown?.textContent.includes(text)) return;
        if (d) S.msg=null; else shelfSay('');
      }
      ui.notify?.(text,bad?'warn':'');
    }
    // The first step keeps the agent of the page, the next ones get the agents that Add step would give them.
    function writeSteps(to,page,made,said,want) {
      const aid=page.tasks[0].aid, tasks=[];
      for (const text of made.steps) tasks.push({text,aid:!tasks.length?aid:lead(page.room,tasks.map(t=>t.aid),tasks.at(-1).aid) || lead(page.room)});
      Object.assign(to,{tasks,name:made.name,dirty:true,i:0,pinned:page.pinned,setUp:{want,said,aid,job:made.job}});
    }
    function showSteps() {
      soon(); trials?.reset(d); projection()?.preview(floor().st,d);
      paint(); ui.focus('#ws-purpose');
    }
    /* A ready-made workflow from Templates: its steps with their standard instructions, no model call. They say how to work and not
       on what, so a run asks for the Inbox text. */
    function useReady(id) {
      const made=ui.readyMade().find(x=>x.id===id);
      page='';
      if (!made) return paint();
      if (!blank()) fresh({room:d.room,aid:d.tasks[0].aid});   // what stands here stays in Work as its own draft
      writeSteps(d,d,made,'“'+made.name+'” is filled in',wish);
      d.requireInput=true;
      showSteps();
    }
    const countSteps=n=>n+' step'+(n===1?'':'s');
    function undoSetUp() {
      const input=inboxes.get(d.slot);
      if (!wish.trim()) wish=d.setUp.want;
      if (input && (!input.typed || input.text===d.setUp.job)) inboxes.delete(d.slot);   // its own first job, never typed words
      drop(d); Object.assign(d,{tasks:[{aid:d.setUp.aid,text:''}],name:'',dirty:false,i:0,mode:'step',requireInput:false,setUp:null});
      soon(); trials?.reset(d); projection()?.preview(floor().st,d);
      paint(); ui.focus('#ws-wish');
    }
    function fresh(opts={},from) {
      const r = opts.room || scope() || RoomScope.roomOfAgent(opts.aid || lead('')) || rooms()[0]?.id;
      const draft = base(r,null);
      // A new task never replaces another draft or inherits its room.
      draft.tasks = opts.tasks || [{aid:opts.aid || lead(r),text:opts.text || ''}];
      draft.name = opts.name || '';
      draft.dirty = !!(opts.text || opts.tasks);
      draft.example = opts.example;
      draft.pinned = !!(scope() || opts.room);
      draft.pick = false;
      present(draft,from);
      if (opts.runNow) run(); else ui.focus('#ws-purpose');
    }
    const KEPT='This workflow changed after you started editing. Your edits are kept.';
    const NOT_KEPT='Could not keep your changes on this computer. Save them before you close StarNet.';
    // The saved workflow changed since these edits began. Bring that change in, keep the edits, and say where the two met.
    function catchUp(v,l) {
      const version=M.sig(l), row=l.route && JSON.stringify(l.route.row), before=v.others;
      if (!v.dirty) {v.others=null;return;}
      if (row?v.routeVersion===row:v.version===version) return;
      const {out,removed,back}=M.rebase(v,l), quiet=v.version===version, open=v.tasks[v.i]?.id;
      Object.assign(v,out,{version,routeVersion:row||null,bad:false,note:''});
      const at=v.tasks.findIndex(t=>open && t.id===open);
      if (at>=0) v.i=at;   // the step that was open stays the open one
      trials?.reset(v);
      if (!v.dirty) {drop(v);return;}
      if (quiet) return;
      const met=v.tasks.flatMap((t,i)=>v.others[t.id] && v.others[t.id]!==before?.[t.id]?[i+1]:[]), many=met.length>1;
      const said=[
        !M.simple(l) && 'This workflow can now only be changed in Route settings. Your words are kept here, ready to copy.',
        met.length && 'Step'+(many?'s ':' ')+met.join(' and ')+' also changed somewhere else. Your version'+(many?'s are':' is')+
          ' kept, and the other'+(many?'s are below them.':' one is below it.'),
        removed && 'A step you edited was removed. Your words are kept as a new last step.',
        back && 'A step you removed has changed, so it is back.'
      ].filter(Boolean).join(' ');
      v.bad=!!said; v.note=said || KEPT;
    }
    function loadLine(l, index, result=false, id, picked=null) {
      if (!l || S.when?.saving) return;
      if (!station) recall(floor()?.st);
      const old = d?.key === l.key && (d.dirty || d.version===M.sig(l)) ? d : drafts.get(l.key);
      const next = old || Object.assign(base(l.roomId,l.key),{tasks:M.tasksOf(l),name:title(l),version:M.sig(l)});
      catchUp(next,l);
      if (l.route && !next.dirty) {
        const row=l.route.row;
        Object.assign(next,{requireInput:row.requireInput===true,routeVersion:JSON.stringify(row),appId:row.appId,appCreatedAt:row.appCreatedAt});
      }
      // A row in Crew names the step that ran. It may no longer be the last one.
      next.i = result && !picked ? next.tasks.length-1 : Math.max(0,Math.min(index ?? (next.dirty?next.i:0),next.tasks.length-1));
      next.pick = false; next.follow = false; next.history = !!id; next.options=false;
      // Words that are not saved open where they stand, not behind the output of the last run.
      next.mode = result && !M.simple(l) ? 'final' : !result && !id && !picked && (next.dirty || next.others?.[next.tasks[next.i].id]) ? 'instructions' : 'step';
      next.showTest=false;next.received=false;next.testTo=null;
      next.emptyOutput=!!(result||id||picked);next.pin=null;next.requestResult=!!result;
      if(!next.dirty)trials?.reset(next);
      next.expanded = false;
      next.attempt = null;
      if (!next.dirty && !running()) { next.job=null; next.read={}; next.bad=false; next.note=''; }
      if (picked) {
        Object.assign(next,{job:picked.job,activeId:null,attempt:picked.runId,read:{},note:'',bad:false});
        present(next,null,true); return;
      }
      present(next);
      if (id) readJob(id);
      else if (!running() || !d.job) latest(index==null && !result);
    }
    function machine(prop,opts={}) {
      if (S.when?.saving) return true;
      const candidates=(floor()?.lines || []).filter(l=>!l.route || reusable(l) || pending(l.key) ||
        (routeMode(l)==='once' && manual(l.key)));
      const selected=candidates.find(l=>l.key===d?.key);
      const matches=candidates.filter(l=>M.target([l],prop));
      const hit=(selected && M.target([selected],prop)) || M.target(candidates,prop);
      if (!hit && matches.length>1) {
        return chooseRoutes(new Map(matches.map(l=>[l.key,prop])));
      }
      if (!hit) return false;
      const index=hit.line.steps.findIndex(s=>s.id===opts.step);
      loadLine(hit.line,index<0?hit.index:index,hit.result,opts.jobId);
      if(opts.runId && opts.jobId && index>=0 && !d.dirty) {
        d.pin={job:opts.jobId,run:opts.runId,dock:opts.step};
        d.attempt=opts.runId; d.mode='step';d.emptyOutput=true;
      }
      // Build's saved test is a suggestion. It never replaces words typed here.
      if(opts.text && !d.dirty && !held()?.typed)inboxes.set(d.slot,{text:opts.text,sent:false});
      if(!opts.jobId && prop===hit.line.intakeId && M.simple(hit.line) && !demo())inbox();
      return true;
    }
    function chooseRoutes(keys) {
      if (S.when?.saving) return true;
      home(); receipt=null; allRooms=true; matchKeys=keys; paint(); return true;
    }
    // Choosing a room filters the list. An open workflow stays where it is, with its
    // words and its running test, and its header names the room you chose.
    function roomChanged() {
      if (!current() || S.when?.saving || oldRoom === scope()) return;
      if (!d && page!=='activity') { receipt=null; return home(); }
      oldRoom=scope();
      if (!projection()?.moving?.()) schedule();
    }
    async function latest(unasked) {   // unasked: the workflow was opened, no step of it was named
      const draft = d, token = ++seq;
      if (!draft?.key) return;
      const outgoing=pending(draft.key);
      if (outgoing) {
        if (outgoing.jobId) { d.activeId=outgoing.jobId; readJob(outgoing.jobId); }
        return;
      }
      const res = await get('/api/line-jobs?line='+encodeURIComponent(draft.key)+'&limit=100').catch(()=>null);
      if (token!==seq || d!==draft || !current()) return;
      if (res?.status!==200 || !Array.isArray(res?.j?.jobs)) return warn('Couldn’t read the last job. Reopen this workflow to retry.');
      const job = res.j.jobs.find(j=>j.entry!=='steptest');
      if (job?.id && job.line === draft.key) readJob(job.id, unasked);
    }
    const fell = job => ['failed','problem','interrupted'].includes(job.status);
    const reasonOf = error => { const t = M.plainWhy(error); return t && t[0].toUpperCase()+t.slice(1)+(/[.!?…]$/.test(t)?'':'.'); };   // one wording for the line above and the output box: the same reason stands once
    const endedAt = job => d.tasks.findIndex(t=>t.id===(job.stop?.dockId || (job.runs?.[0] || job.stages?.at(-1))?.dockId));
    async function readJob(id, opened) {
      const draft = d, token = ++seq;
      const job = await ui.loadJob(id);
      if (!current() || seq !== token || d !== draft) return;
      if (!job || job.line !== draft.key || job.id !== id) {
        draft.job=null; draft.activeId=null;
        return warn('Couldn’t verify this job. Check its history.');
      }
      const settled = job.status !== 'running' && (d.activeId === id || (d.job?.id === id && d.job.status === 'running'));
      d.appChecks = apps?.pending(job) ? (d.job?.id===id ? d.appChecks || 0 : 0)+1 : 0;
      d.job = job;
      if(d.requestResult){
        d.requestResult=false;
        const last=job.runs?.[0]||job.stages?.at(-1);
        const owner=d.tasks[d.i];
        if (d.mode==='step' && d.i===d.tasks.length-1 && job.status==='delivered' &&
            (job.continuation || !last?.dockId || last.dockId!==owner.id || (last.agentId&&last.agentId!==owner.aid))) d.mode='final';
      }
      if(d.pin?.job===id){
        const pin=d.pin;d.pin=null;
        const step=d.tasks.find(t=>t.id===pin.dock);
        if(!step || !attempts(step).some(a=>a.runId===pin.run && a.agentId===step.aid)){
          d.job=null;d.attempt=null;d.activeId=null;
          return warn('That test is unavailable. Choose a new test.');
        }
      }
      if (settled) {
        d.activeId = null;
        ui.refresh();
        if (job.entry === 'schedule' || job.entry === 'manual') ui.poll();
      }
      if (job.status !== 'running' && d.follow) {
        d.follow = false;
        if (job.status!=='delivered') {
          // The person's own Stop is no fault: the line at the foot says where it stopped.
          const halted=job.status==='stopped' && !RunOutcome.saveInterrupted?.(job) && job.stop?.code!=='station_fault';
          d.bad=!halted; d.note=halted?'':reasonOf(job.error)||'No delivery. Check Job details.'; d.mode='step';
          const at=endedAt(job);
          if (at>=0) { d.i=at; d.attempt=null; }
        }
        if (job.status === 'delivered') { d.i = d.tasks.length-1; d.mode = d.locked || job.continuation ? 'final' : 'step'; d.attempt=null; }
      }
      // It failed while nobody looked: the page opens on the step it failed at, where the reason stands, as it does for one that watched (r6bad-9).
      if (opened && (fell(job) || job.status==='held') && d.mode!=='inbox' && !d.i && !d.attempt && !d.dirty && !d.pick && endedAt(job)>=0) { d.i=endedAt(job); d.mode='step'; }
      schedule();
    }
    function placed(p) {
      if(p?.steptest)return;
      // A routine ID also identifies past and future runs. Follow only the
      // specific job on this crate, leaving edits and historical views alone.
      if (p?.kind==='cron' && p.jobId && current() && d?.key && p.lineId===d.key &&
          !S.when && !testing() && !d.showTest && d.mode!=='inbox' && !improve?.isActive() && !commit?.html?.(d) && !pending(d.key) && !d.dirty && !d.pick && !d.history && !d.activeId &&
          d.job?.id!==p.jobId && d.job?.status!=='running') {
        apps?.close();
        Object.assign(d, {activeId:p.jobId, follow:true, job:null, read:{}, i:0, mode:'step',
          expanded:false, pick:false, options:false, attempt:null, note:'', bad:false});
        S.msg=null;
        schedule();
        readJob(p.jobId);
        return;
      }
      const outgoing=p?.kind==='sample' && pending(p.lineId);
      if (outgoing && p.jobId && (!outgoing.jobId || outgoing.jobId===p.jobId)) outgoing.jobId=p.jobId;
      if (current() && d?.key && p?.kind==='sample' && p.lineId===d.key && p.jobId && outgoing?.jobId===p.jobId) {
        d.activeId=p.jobId; readJob(p.jobId);
      }
    }
    function reconcile(jobs) {
      if (!R || !jobs?.length) return;
      const f=floor();
      if (!f?.st) return;
      for(const j of jobs) {
        if (!j?.line?.startsWith('wf_') || pending(j.line) || j.status==='running') continue;
        const l=lineOf(f,j.line);
        if (routeMode(l)==='once') finish(l.key,j.id);
      }
    }
    // `why`: the station did answer, with a reason of its own. That reason is what this page then says.
    function lost(key,id,requestId,why=false) {
      const input=inboxes.get(key), unconfirmed=!!(input?.sent && requestId && input.requestId===requestId);
      // No automatic resend. Leave the exact submission editable, even if
      // there was no placed event to tell us which job to look for.
      if (unconfirmed) input.sent=false;
      if (current() && d?.key===key) {
        if(!id) d.follow=false;   // no job is known to have begun, so the page waits for none
        if(!id && (unconfirmed || d.again || !why)) {if(unconfirmed)d.mode='inbox';warn('Run unconfirmed. Check the run history before sending again.');}
        d.again=null;
        if(id) {d.activeId=id; readJob(id);}
      }
      ui.refresh();
    }
    // The station did not take the second run of a job: that job stays on this page, with its key.
    function backTo(view) {
      const id=view.again; view.again=null;
      if (id) readJob(id);
    }
    function finish(key,id) {
      const selected=current() && d?.key===key;
      // The answer can arrive after the person left this workflow.
      const input=inboxes.get(key), sent=!!input?.sent;
      if (sent && id) inboxes.delete(key);
      else if (sent) input.sent=false;
      if (R && key?.startsWith('wf_')) {
        // Follow only what this finish changes. Steps that changed during the run (Undo in Build) still count as changed.
        const row=()=>JSON.stringify(lineOf(floor(),key)?.route?.row), upToDate=d?.key===key && d.routeVersion===row();
        R.finish(floor().st,env().Pipeline,key);
        if (upToDate) d.routeVersion=row();
        projection()?.finish(key);
        if (!id) {
          const l=lineOf(floor(),key);
          if (routeMode(l)==='past') {
            const draft=d?.key===key?d:base(l.roomId,null);
            Object.assign(draft,{appId:l.route.row.appId,appCreatedAt:l.route.row.appCreatedAt,
              name:title(l),tasks:M.tasksOf(l),key:null,slot:'draft-'+(++draftNo),dirty:true,routeVersion:null,follow:false});
            drafts.set(draft.slot,draft);
            moveInput(key,draft.slot);
          }
        }
      }
      if (!selected) {
        if (d?.key===key) { d.activeId=id || null; if (!id) d.follow=false; }   // another page is in front: this one knows it when it is back
        return;
      }
      d.activeId=null;
      if (sent && !id) d.mode='inbox'; // keep the input visible on a confirmed refusal
      if (d.mode==='inbox') openInput(); // the box is on screen, so it takes the next words
      if (id) { d.again=null; readJob(id); }
      else { d.follow=false; backTo(d); schedule(); }
    }
    function tick() {
      if (!current() || !d?.key) return;
      const l = line();
      if (!l) return;
      const live = ui.live(l), clock = shown?.isConnected && shown.querySelector('[data-live]');
      if (clock && clock.textContent!==live.text) clock.textContent=live.text;   // the time counts on without a redraw
      if (d.follow && live.id) {
        const index = d.tasks.findIndex(s=>s.id===live.id);
        if (index>=0 && index!==d.i) { d.i=index; if(l.route) projection()?.focus(l,index); schedule(); }
      }
      const id = d.activeId || ((d.job?.status==='running' || waitingForApp()) && d.job.id);
      if (id && !d.loading && Date.now()-(d.polled||0)>1300) {
        d.polled=Date.now(); d.loading=true;
        const draft=d;
        readJob(id).finally(()=>{ draft.loading=false; });
      }
    }
    function attempts(step) {
      if (!step?.id || !d.job) return [];
      const job = d.job;
      return [...(job.stages || [])].reverse().concat(job.runs || [])
        .filter((r,i,all)=>r.dockId===step.id && (!r.agentId || r.agentId===step.aid) && r.runId && all.findIndex(a=>a.runId===r.runId)===i);
    }
    function status(t,l) {
      if (d.pendingId && !d.dirty) return checking.has(d.pendingId)?'Check save':'Saved';
      if (d.dirty || !d.key) return '';
      if (l && running() && ui.live(l).id === t.id) return '● Working';
      const r = attempts(t)[0];
      if (!r) return running() ? 'Waiting' : '';
      const rec = d.read[r.runId];
      const ms = (r.endedAt || rec?.end) - (r.at || rec?.start);
      const elapsed = Number.isFinite(ms) && ms>=0 ? ' · '+Math.max(1,Math.round(ms/1000))+'s' : '';
      if (r.state === 'running') return '● Working';
      const word = endWord(r);
      return word==='done' ? '✓ Done'+elapsed : word ? word.charAt(0).toUpperCase()+word.slice(1) : 'Recorded';
    }
    // How a step ended, in one word: done, failed, stopped, step limit… Never the station's own code for it.
    const endWord = r => r.outcome || r.reason ? RunOutcome.look(RunOutcome.ofRow(r)).word :
      r.state && r.state!=='done' ? RunOutcome.look(RunOutcome.ofWord(r.state)).word : '';
    // What a run that did not deliver came to, in one line. A test of single steps and a job that waits for a person have their own words.
    function endLine(j) {
      if (!j || j.line!==d.key || j.status==='delivered' || j.entry==='steptest' || !ended(j)) return '';
      const last=j.runs?.[0] || j.stages?.at(-1), look=RunOutcome.jobLook(j).word, end=last?endWord(last):'';
      const i=d.tasks.findIndex(t=>t.id===(j.stop?.dockId || last?.dockId)), n=d.tasks.length;
      const at=n<2 || i<0?'':' at step '+(i+1)+' of '+n;
      const who=S.jobs?.find(o=>o.line===d.key && o.entry!=='steptest')?.id===j.id?'Last run ':'This run ';
      const verb=look==='stopped'?'stopped'+at:look==='interrupted'?'was interrupted'+at:look==='blocked'?'was held back'+at:!last?'didn’t start':
        ['failed','done',''].includes(end)?'failed'+at:'ended'+at+': '+end;
      return [who+verb,ui.spent?.(j)].filter(Boolean).join(' · ');
    }
    async function readAttempt(r, sample) {
      const draft=d, job=sample?.job || d.job, stream=job?.streamId;
      if (!r?.runId || !r.agentId || !stream || r.state==='running') return;
      const id=r.runId, enc=encodeURIComponent;
      if (d.read[id]) return;
      d.read[id]={loading:true};
      const q='agent='+enc(r.agentId)+'&runId='+enc(id);
      const [tx,runs] = await Promise.all([get('/api/transcript?stream='+enc(stream)+'&'+q+'&limit=500').catch(()=>null),
        get('/api/runs?'+q).catch(()=>null)]);
      if (d!==draft || (sample?.live ? !d.rehearsal?.includes(sample) : d.job?.id!==job.id)) { delete draft.read[id]; return; }
      const turns=(tx?.status===200 && tx.j?.turns || []).filter(m=>m.sourceRunId===id &&
        (!m.streamId || m.streamId===stream) && (!m.agentId || m.agentId===r.agentId) && typeof m.content==='string');
      const hits=(runs?.status===200 && runs.j?.runs || []).filter(a=>a.runId===id && a.agentId===r.agentId &&
        a.streamId===stream && a.dockId===r.dockId && a.lineId===job.line);
      const row=hits.length===1 && !hits[0].identityFallback ? hits[0] : null;
      const reply=turns.filter(m=>m.role==='assistant' && !m.error && !m.stopped && m.content.trim() && m.content.trim()!=='[SILENT]').at(-1);
      const prompt=turns.find(m=>m.role==='user')?.content || '';
      const recorded=Pipeline.recordedInput(prompt), input=recorded?.received || '';
      const empty=[r.reason,r.outcome,row?.reason,row?.outcome].includes('empty');
      const raw=reply?.content || row?.deliveryText || '';
      const output=empty || !raw.trim() || raw.trim()==='[SILENT]'?'':raw;
      const files=Array.isArray(row?.artifacts)?row.artifacts.filter(f=>f && f.kind!=='message' && (f.path||f.rel)):[];
      d.read[id]={input,original:recorded?.original,output,empty,unread:tx?.status!==200 || runs?.status!==200,web:!!(row && ui.evidence(row)?.web),
        files,verified:!!row,root:row?.projectRoot,start:row?.startedAt || row?.ts,end:row?.endedAt};
      if (current()) schedule();
    }
    function openSaved(id) {
      const row=M.pending(floor().st).find(p=>p.id===id);
      if (!row) return home();
      const draft=Object.assign(base(row.room,null),{
        name:row.name,slot:id,pendingId:id,pendingVersion:JSON.stringify(row),pinned:true,
        tasks:row.tasks.map(t=>({...t})),pick:false
      });
      if(!R) draft.space=M.spaceFor(draft,floor().st,env());
      present(draft);
    }
    const roomName = id => rooms().find(r=>r.id===display(id))?.name || '';   // '' : no such room (deleted, or none chosen yet)
    const workflowRoom = id => id ? rooms().find(r=>r.id===display(id))?.name || 'Unavailable' : 'Multiple rooms';
    function directory(f) {
      const roomId=allRooms?'':scope();
      const rows=[];
      const show=receipt || Array.from(checking.values()).reverse().find(o=>!roomId || display(o.room)===roomId);
      const here=(key,r)=>!roomId || display(r)===roomId || !!f.lines.find(l=>l.key===key)?.route?.rooms.some(id=>display(id)===roomId);
      const chain=tasks=>tasks.map(t=>t.aid?'<span'+crewInk(t.aid)+'>'+esc(name(t.aid))+'</span>':'Choose agent').join(' → ');
      const add=(key,r,title,tasks,status,timing,action,routeKey=key)=>{
        if (!here(routeKey,r) || (matchKeys && !matchKeys.has(routeKey))) return;
        const route=chain(tasks);
        const recent=show?.key===key;
        const flag=checking.has(key) ? (checking.get(key).state==='saving'?'Saving…':'Check save') : status;
        rows.push({recent, html:'<button type="button" '+action+'="'+esc(key)+'"'+(recent?' class="ws-recent"':'')+'>'+
          face(tasks[0]?.aid)+'<span><b>'+esc(title)+'</b><small class="ws-chain">'+route+'</small></span>'+
          '<span>Workflow room · '+esc(workflowRoom(r))+(timing?'<small>'+esc(timing)+'</small>':'')+'</span>'+
          '<span>'+esc(flag)+' ›</span></button>'});
      };
      for (const [slot,v] of loose(f)) add(slot,v.room,v.name.trim() || M.description(v.tasks),v.tasks,v.key && v.slot!==v.key?'Other version':'Unsaved','', 'data-resume');
      for (const row of M.pending(f.st)) {
        if (!drafts.has(row.id)) add(row.id,row.room,row.name,row.tasks,'Needs placement','', 'data-pending');
      }
      for (const l of [...f.lines.filter(l=>l.route),...f.lines.filter(l=>!l.route).reverse()]) {
        const j=S.jobs?.find(j=>j.entry!=='steptest' && j.line===l.key), mode=routeMode(l);
        const working=j?.status==='running'||pending(l.key), over=mode==='past' && !working;
        // A workflow that is over stays listed while words typed in it are waiting.
        if ((mode==='archived' || over && !unsent(l.key)) && !drafts.has(l.key)) continue;
        const state=j?.continuation ? WorkHome.checkpointStatus(j) : j?.status;
        const status=mode==='once' && !j && !pending(l.key)?'Check run':drafts.has(l.key)?'Unsaved changes':working?'Working':over?'Unsaved':
          state==='held'||state==='pending'||j?.unapproved||j?.from?.unapproved?WorkHome.word(j):
          j?.status==='delivered' && j.appDelivery?.state==='failed'?'App save failed':
          !l.ready.ready?missing(l).word:shapeChanged(l,l.route?.row.tasks.length)?'Update conveyor':l.route?.displaced?'Check layout':j?WorkHome.word(j):'Saved';
        add(l.key,l.displayRoom || l.roomId,title(l),M.tasksOf(l),status,start(l),'data-route');
      }
      rows.sort((a,b)=>Number(b.recent)-Number(a.recent));
      const held=ui.held?.(f)||[];
      const filter=scope()?btn('scope',allRooms?'This room':'All rooms'):'';
      const head=matchKeys?'<div class="ws-toolbar ws-directory-toolbar">'+btn('home','‹ Work')+'<strong>Choose a workflow</strong></div>':
        '<div class="ws-toolbar ws-directory-toolbar"><strong>'+esc(roomId?roomName(roomId):'All rooms')+'</strong>'+filter+
        btn('results','Results')+btn('new','+ New workflow','ws-primary')+'</div>';
      const planned=(ui.planned?.() || []).filter(t=>t.lane==='todo').length;
      const reviews=typeof LoopsReview==='undefined'?0:LoopsReview.waiting().reduce((n,l)=>n+l.count,0);
      const foot=matchKeys?'':'<footer class="ws-links">'+btn('tasks','Tasks'+(planned?' · '+planned+' planned':'')+' ›')+
        (ui.recipes?btn('library','Task library ›'):'')+
        btn('activity',reviews?'Automations · Review '+reviews+' ›':'Automations ›',reviews?'ws-review':'')+'</footer>';
      const notice=rows[0]?.recent ? '<div role="status" class="ws-save-notice'+(show.state==='failed'?' ws-warn':'')+'">'+
        '<span>'+esc(show.message)+'</span>'+(show.state==='failed'?'<button data-recheck="'+esc(show.key)+'">Check again</button>':
          show.state==='confirmed' && show.record.row?btn('resolve','Place workflow ›'):
          show.state==='confirmed' && show.record.grow?btn('undo-grow','Undo expansion'):'')+'</div>' : '';
      const old=matchKeys?[]:archived(f).filter(l=>here(l.key,l.roomId));
      const undo=matchKeys?'':shelf.note?'<div class="ws-save-notice ws-warn" role="alert"><span>'+esc(shelf.note)+'</span></div>':
        shelf.gone?'<div class="ws-save-notice" role="status"><span>Deleted “'+esc(shelf.gone.name || 'Workflow')+'”. Its results are still in Work.</span>'+btn('undo-delete','Undo')+'</div>':
        undoKey?'<div class="ws-save-notice" role="status"><span>Archived. Your results are still in Work.</span>'+btn('undo-archive','Undo')+'</div>' : '';
      const recent=!matchKeys && S.jobs?.find(j=>{
        if(j.entry==='steptest')return false;
        const l=lineOf(f,j.line);
        return l?.route && routeMode(l)!=='archived' && j.status!=='running' && (!roomId || roomId===display(l.roomId) || l.route.rooms.some(id=>display(id)===roomId));
      });
      const kept=unkept.size?'<div role="alert" class="ws-save-notice ws-warn"><span>'+NOT_KEPT+'</span></div>':'';
      const last=recent && !notice && !undo ? '<button class="ws-last" data-result="'+esc(recent.id)+'"><span>Last run · '+esc(lineOf(f,recent.line).name)+'</span><b>View result ›</b></button>' : '';
      return (ui.fromBuild?.()?btn('build-return','‹ Back to Build'):'')+head+kept+notice+undo+last+'<div class="ws-list">'+held.map(j=>'<button class="ws-held" data-held="'+esc(j.id)+'">Review pending job · '+esc(j.name || 'Removed workflow')+' ›</button>').join('')+
        (rows.map(r=>r.html).join('') || '<div class="ws-empty"><b>'+(matchKeys?'No matching workflows':roomId?'No workflows here yet':'No saved workflows yet')+'</b>'+
          (matchKeys?'Return to Work to see the latest list.':roomId?'Choose New workflow or look in All rooms.':'Choose New workflow. Pick an agent and describe the first step.')+
          (!matchKeys && R && demo() && ['orion','luna'].every(id=>ui.crew().some(a=>a.id===id))?btn('etsy','Try the Etsy example →','ws-example'):'')+'</div>')+
        (old.length?'<button type="button" class="ws-shelf" id="ws-archived" data-strip="archived" aria-expanded="'+shelf.open+'">'+(shelf.open?'▾ hide archived':'▸ '+old.length+' archived')+'</button>'+
          (shelf.open?old.map(l=>{ const sure=shelf.sure?.id===l.key && shelf.sure.row===JSON.stringify(oldRow(l.key)), busy=shelf.op?.id===l.key; return '<div class="ws-old">'+face(l.route.row.tasks[0].aid)+'<span><b>'+esc(title(l))+'</b><small class="ws-chain">'+chain(l.route.row.tasks)+'</small></span>'+
            '<span class="ws-old-keys"><button type="button" class="bb sm" data-bring="'+esc(l.key)+'">Bring back</button>'+
            '<button type="button" class="bb sm danger'+(sure?' armed':'')+'" id="ws-doom-'+esc(l.key)+'" data-doom="'+esc(l.key)+'"'+(busy?' disabled':'')+(sure?' aria-label="Sure? Delete “'+esc(title(l))+'”"':'')+'>'+
              (busy?'Checking…':sure?'Sure? Delete':'Delete')+'</button></span></div>'; }).join(''):''):'')+'</div>'+foot;
    }
    /* An archived workflow stays in the station until it is brought back or deleted. Deleting takes it away as Build takes a whole
       line away: its results stay, and Undo puts it back. */
    const archived=f=>f.lines.filter(l=>l.route && routeMode(l)==='archived' && !drafts.has(l.key));
    const oldRow=id=>R.rows(floor().st,env().Pipeline).find(w=>w.id===id && w.mode==='archived');
    function bringBack(id) {
      const row=oldRow(id), res=row && R.change(floor().st,env(),{...row,routeVersion:JSON.stringify(row)},'saved',row.id);
      if(!res?.ok) { home(); shelfSay(res?.msg || CHANGED); return paint(); }
      ui.sync(); return loadLine(lineOf(floor(),row.id));
    }
    const CHANGED='This workflow changed. Look at it again first.';
    // A new sentence, or leaving the list, ends a question that waits for its second press and a delete that is still being checked.
    function shelfSay(note,sure=null) {
      if(shelfTimer) clearTimeout(shelfTimer);
      shelfTimer=null;
      Object.assign(shelf,{note,sure,op:null});
      if(sure) shelfTimer=setTimeout(()=>{ if(shelf.sure===sure) { shelf.sure=null; if(current() && !d) unarm(sure.id); } },5000);
    }
    // Only that key takes its first word back. Drawing the whole page again took the keyboard from whoever had gone on to another key.
    function unarm(id) {
      const n=shown?.querySelector('#ws-doom-'+id);
      if(!n?.classList.contains('armed')) return;
      n.classList.remove('armed'); n.removeAttribute('aria-label'); n.textContent='Delete';
    }
    // The yes is for the workflow exactly as it was shown. What changed since, a job, or a check that could not be read: nothing is deleted.
    async function deleteOld(id) {
      const shown=JSON.stringify(oldRow(id)), sure=shelf.sure;
      if(!shown) { shelfSay(''); return paint(); }
      if(sure?.id!==id) { undoKey='';shelf.gone=null;shelfSay('',{id,row:shown}); paint(); return ui.focus('[data-doom="'+id+'"]'); }
      const refuse=note=>{ shelfSay(note); paint(); if(adrift()) toOld(id); };
      if(sure.row!==shown) return refuse(CHANGED);
      shelfSay('');
      const op=shelf.op={id}; paint();
      const due=await schedules(id), read=due===false && await get('/api/line-jobs?line='+encodeURIComponent(id)+'&limit=100').catch(()=>null);
      if(shelf.op!==op || !current() || d) return;
      if(due!==false) return refuse(dueSays(due,'deleting it'));
      if(read?.status!==200 || !Array.isArray(read.j?.jobs)) return refuse('Couldn’t check this workflow’s jobs, so nothing was deleted. Try again.');
      if(pending(id) || read.j.jobs.some(j=>j.line===id && ['running','held','paused'].includes(j.status)))
        return refuse('A job of this workflow is not finished. Finish or stop it first.');
      const row=oldRow(id);
      if(JSON.stringify(row)!==shown) return refuse(CHANGED);
      const st=floor().st;
      st.setWorkflows(st.doc().meta.workflows.filter(w=>w.id!==id));
      shelfSay(''); shelf.gone=row; ui.sync(); paint(); ui.focus('[data-strip="undo-delete"]');
    }
    const adrift=()=>!shown?.contains(document.activeElement);
    // The key that was pressed is gone: the keyboard goes on at that workflow's row, or at the line that opens the archive.
    function toOld(id) { ui.focus(shown?.querySelector('#ws-doom-'+id)?'#ws-doom-'+id:'#ws-archived'); }
    function undelete() {
      const st=floor().st, row=shelf.gone, all=st.doc().meta.workflows || [];
      shelf.gone=null;
      if(row && !all.some(w=>w.id===row.id)) { st.setWorkflows([...all,row]); shelf.open=true; ui.sync(); }
      paint(); if(row) toOld(row.id);
    }
    // Preview is read-only. The only path that builds anything is Place & save.
    const shapeChanged=(l,n)=>!!l?.route?.row.layout && l.route.row.layout.n!==n;
    function floorButton(l) {
      if(!auto() || d.locked || running()) return '';
      return btn('floor-preview',shapeChanged(l,d.tasks.length)?'Update conveyor':l?.route?.row.layout?'Conveyor settings':'Preview conveyor','ws-floor-action');
    }
    function floorPreview(physical) {
      const l=line(), st=floor().st;
      page=''; d.options=false; d.pick=false;
      if(!auto() || d.locked || running() || ui.building() || (d.key && checking.has(d.key)))
        return warn('Finish the current change first.');
      const error=M.validate(d,env());
      if(error) return warn(error);
      const missing=d.tasks.find(t=>!R.desk(st,t.aid));
      // Losing a computer must not strand the workflow's conveyor or its schedule.
      const plan=physical && missing
        ? {ok:false,msg:needsDesk('Assign '+name(missing.aid)+' a computer or workstation in Build to use this conveyor.','‹ Steps, then ')}
        : R.preview(st,env(),reusable(l) && !d.dirty ? l.route.row:d,d.key || R.key(),physical);
      floorReview={plan,physical};
      d.bad=false;d.note='';page='floor';
      if(plan.ok) projection()?.previewFloor(st,plan,d.key);
      else projection()?.clear();
      paint(); ui.focus('[data-strip="floor-back"]');
    }
    function floorPanel(l) {
      const {plan:p,physical}=floorReview;
      const n=d.tasks.length, old=l?.route?.row.layout, growth=p.grow;
      const label=physical?'Conveyor preview':'Animated handoffs';
      const placement=n+' dedicated workstation'+(n===1?'':'s')+' in '+roomName(d.room);
      const message=!p.ok?p.msg:physical?
        (growth?'Expand '+growth.name+' by '+growth.n+' tile'+(growth.n===1?'':'s')+' to fit '+placement+'.':placement+'. Your personal desks stay where they are.'):
        (old?'Remove this workflow’s stations and belts. ':'')+'Use existing computers. Your other conveyors stay in place.';
      const unchanged=physical && old && !d.dirty && !l.route.displaced && JSON.stringify(old)===JSON.stringify(p.layout);
      const confirm=physical?(growth?'Expand & place':d.dirty || !l?'Place & save':'Place conveyor'):old?'Use animated handoffs':'Save without conveyor';
      return '<section class="ws-strip ws-floor-review">'+
        '<div class="ws-toolbar">'+btn('floor-back','‹ Steps')+'<strong>'+label+'</strong></div>'+
        '<div class="ws-track">'+d.tasks.map((t,i)=>'<span class="ws-floor-person"'+crewInk(t.aid)+'>'+face(t.aid,26)+
          '<b>'+(i+1)+' · '+esc(name(t.aid))+'</b></span>').join('<b class="ws-link" aria-hidden="true">→</b>')+'</div>'+
        '<div role="status" class="ws-floor-summary">'+esc(message)+'</div>'+
        '<div class="ws-actions">'+
        (physical && old?btn('floor-off','Switch to animated…'):'')+
        (p.ok && !unchanged?btn('floor-confirm',confirm,'ws-primary'):!p.ok && !old?btn('floor-skip','Keep animated','ws-primary'):'')+
        '</div></section>';
    }
    function leaveFloor() {
      page='';floorReview=null;
      if(d.dirty || !line()?.route) projection()?.preview(floor().st,d);
      else projection()?.track(line(),d.i);
      paint();
    }
    function confirmFloor(approved=false) {
      const reviewed=floorReview?.plan;
      if(!reviewed?.ok || !auto() || d.locked || running() || ui.building() || (d.key && checking.has(d.key))) return;
      const prev=line(), st=floor().st;
      if(d.dirty && reusable(prev) && !approved && edits && !demo())
        return edits.check(d,prev.route.row,()=>confirmFloor(true));
      if(d.dirty && prev && ui.routine(prev) && !approved) return leaveFloor();
      const same=reusable(prev) && !d.dirty;
      const problem=M.validate(d,env());
      if(problem || (d.pendingId && !M.pending(st).some(p=>p.id===d.pendingId && JSON.stringify(p)===d.pendingVersion))) {
        leaveFloor(); return warn(problem || 'This draft changed. Open it again in Work.');
      }
      const spec=same?{...prev.route.row,routeVersion:d.routeVersion}:{...d,title:M.description(d.tasks)};
      const res=R.change(st,env(),spec,'saved',reviewed.row.id,reviewed);
      if(!res.ok) {leaveFloor();return warn(res.msg);}
      const l=lineOf(floor(),res.key);
      if(!l || !R.recorded(st.doc(),res.row)) {leaveFloor();return warn('Check this workflow in Work. Nothing ran.');}
      floorReview=null;
      drop(d); moveInput(d.slot,l.key);
      Object.assign(d,{key:l.key,slot:l.key,name:l.name,tasks:M.tasksOf(l),version:M.sig(l),routeVersion:JSON.stringify(res.row),
        pendingId:null,pendingVersion:null,grow:null,space:null,pick:false,bad:false,note:'',setUp:null,job:same?d.job:null,activeId:null});
      S.line=l.key;ui.sync();ui.poll();
      const message=res.grow?'Conveyor placed. Expanded '+res.grow.name+' by '+res.grow.n+' tile'+(res.grow.n===1?'':'s')+'.':
        res.row.layout?'Conveyor placed. Nothing was run.':'Animated handoffs on. Nothing was run.';
      return saved(l.key,{workflow:res.row,message},l.roomId);
    }
    function options(l) {
      const edit=d.dirty || !l;
      const stepRoom=l?.route?.rooms?.[d.i];
      const locate=stepRoom?'Show step '+(d.i+1)+' in '+esc(workflowRoom(stepRoom)):l?.route?'Show workflow room':'Show Inbox';
      const top='<div class="ws-toolbar">'+btn('editor','‹ Steps')+'<strong class="ws-own">'+esc(d.name.trim() || l && title(l) || 'New workflow')+'</strong>'+
        (edit?btn('discard',d.pendingId || l?'Undo changes':'Discard draft'):
          btn('locate',locate)+(l.route ? (reusable(l)?btn('archive','Archive workflow'):'') : btn('layout','Edit conveyor in Build')))+
        floorButton(l)+(d.job && !edit?btn('details','Job details ›'):'')+'</div>';
      if (edit) return top+'<div class="ws-options">'+(d.pendingId || l?'<div>Undo changes puts back the last saved version.</div>':'')+
        (!l && !d.pendingId && d.tasks.length===1?btn('templates','Templates'):'')+
        (d.example?'<div class="ws-reference"><b>Original reply · for reference only</b>\n'+esc(d.example)+'</div>':'')+'</div>';
      const history=(S.jobs||[]).filter(j=>j.line===l.key);
      const steps=l.route?.rooms?.map(id=>id?workflowRoom(id):'Unavailable') || [];
      return top+'<div class="ws-options">'+
        (new Set(steps).size>1?'<div>Step rooms · '+esc(steps.join(' → '))+'</div>':'')+
        '<b>Run history</b><div class="ws-history">'+history.map(j=>{
          const date=j.startedAt?new Date(j.startedAt).toLocaleString([],{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'';
          if(j.entry==='steptest')return '<button data-details="'+esc(j.id)+'">'+esc(date)+' · Step test ›</button>';
          // Which run was which: the first line of its request, and what it cost.
          const asked=String(ui.asked?.(j) || j.text || '').trim().split('\n')[0].trim();
          return '<button data-history="'+esc(j.id)+'"><span>'+esc([date,WorkHome.word(j),ui.cost?.(j)].filter(Boolean).join(' · '))+'</span>'+
            '<small>'+esc(asked.length>140?asked.slice(0,140).replace(/[\uD800-\uDBFF]$/,'')+'…':asked)+'</small><i aria-hidden="true">›</i></button>';
        }).join('')+(history.length?'':S.jobsErr?'Couldn’t load runs.':'No recent runs.')+'</div></div>';
    }
    function crewInk(aid) {
      const color=ui.crew().find(a=>a.id===aid)?.color;
      return /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color)?' style="--crew-ink:'+color+'"':'';
    }
    // What a step is there for (Researcher, Reviewer, or the name it was given in Build). A step made here has none: its instructions say it.
    function roleOf(t,l) {
      const s=t.id && l?.steps.find(s=>s.id===t.id), role=s?.role;
      return s?.label || (role && role!=='GENERALIST'?role.charAt(0).toUpperCase()+role.slice(1).toLowerCase():'');
    }
    // Who a step is called after: its agent, or what it is there for while nobody was chosen.
    function who(t) {
      return t.aid?name(t.aid):roleOf(t,floor().lines.find(l=>l.steps.some(s=>s.id===t.id))).toUpperCase() || name(t.aid);
    }
    function describe(t,i,label,choose,l) {
      const role=t.aid?roleOf(t,l || line()):'';
      return 'Step '+(i+1)+(role?' · '+role:'')+' · '+who(t)+(label?' · '+label:'')+(choose?' · Change agent':'')+(t.text?' · '+compact(t.text):'');
    }
    function cards(l) {
      const editable=!running() && !testing() && !d.locked;
      const box=(act,art,text)=>'<button type="button" class="ws-tile ws-port" data-strip="'+act+
        '" aria-pressed="'+(act===d.mode)+'"><img alt="" src="assets/industrial/dispatch-polish/'+art+'.png"><b>'+text+'</b></button>';
      const arrow='<b class="ws-link" aria-hidden="true">→</b>';
      return '<nav class="ws-path" aria-label="Workflow steps"><div class="ws-track">'+
        ((!d.locked||l?.ready?.ready)&&!demo()?box('inbox','intake','Inbox')+arrow:'')+d.tasks.map((t,i)=>{
        const active=i===d.i && !['inbox','final'].includes(d.mode), choose=active && editable;
        const label=status(t,l), state=d.rehearsal?.[i]?'Tested':label.startsWith('✓')?'✓':label==='Waiting'?'…':label;
        const detail=esc(describe(t,i,label,choose,l)), role=t.aid?roleOf(t,l):'';
        return '<button type="button" class="ws-tile'+(label.includes('Working')?' ws-active':'')+'" data-pos="'+i+'" aria-pressed="'+active+'"'+
          (choose?' aria-expanded="'+!!d.pick+'"':'')+' aria-label="'+detail+'"'+(role?' title="'+esc(name(t.aid)+' · '+role)+'"':' data-cut="'+esc(who(t))+'"')+crewInk(t.aid)+'>'+
          '<span class="ws-number">'+(i+1)+'</span>'+face(t.aid,30)+'<b>'+esc(who(t))+'</b>'+
          (state?'<small>'+esc(state)+'</small>':'')+'</button>';
      }).join(arrow)+arrow+box('final','outbox','Outbox')+'</div>'+
        (editable && d.tasks.length<6 ? '<button type="button" class="ws-add" data-strip="add" aria-label="Add step" data-cut="Add step">+<span>Add step</span></button>':'')+
        (editable && !d.key && !d.pendingId && d.tasks.length===1 && !d.tasks[0].text?btn('templates','Templates'):'')+'</nav>';
    }
    function content() {
      const j=d.job, t=d.tasks[d.i];
      const sample=trials?.sample(d);
      if(sample?.live) return {sample,r:sample.hop,data:d.read[sample.hop.runId],text:sample.out,
        empty:'No text reply. Check the files and tool activity.'};
      if(sample)return {sample,text:sample.out};
      if(testing())return {empty:'Testing '+name(t.aid)+'…'};
      if(d.mode==='step' && d.showTest)return {empty:'No confirmed reply for this step.'};
      if (!j&&d.follow)return {empty:'Waiting for the first reply…'};
      if (!j) return {empty:d.mode==='final'?'Run the workflow to deliver a result here. Tests stay on each step.':'Test this step or run the workflow to see a reply.'};
      // An edited instruction can still be compared to its prior output.
      // Never attach a different person's or a removed step's result to a draft.
      if(d.dirty && !attempts(t).length)return {empty:d.mode==='final'?
        'Save and run the edited workflow to see its final result.':'No recorded reply for this step. Test it or save and run the workflow.'};
      const all=attempts(t), r=all.find(a=>a.runId===d.attempt)||all[0];
      const data=r && d.read[r.runId], input=d.mode==='input';
      // A route with gates has a job result of its own. For a linear workflow
      // the latest final step owns the delivery, even without a transcript.
      const deliveredBy=j.runs?.[0] || j.stages?.at(-1);
      const ownsDelivery=!deliveredBy || (!!deliveredBy.dockId && deliveredBy.dockId===t.id &&
        (!deliveredBy.agentId||t.aid===deliveredBy.agentId) && (!r||!deliveredBy.runId||deliveredBy.runId===r.runId)) && !j.writerRunId;   // (a reviewer who only approved shows their own reply)
      const separate=d.mode==='final', last=!d.locked && d.i===d.tasks.length-1 && ownsDelivery &&
        (!d.dirty || t.id && t.id===line()?.steps.at(-1)?.id);
      // Job-level review never releases a step transcript, file or retry control. Once decided and delivered, the job's text
      // stands in the Outbox and every step shows its own reply, as after a run without a decision.
      const decided=!!j.continuation && WorkHome.checkpointStatus(j,true)==='delivered';
      if (decided && separate) return {text:ui.plain(j.output),jobLevel:true,finalResult:true,empty:'Open job details.'};
      if (j.continuation && !decided) {
        const status=WorkHome.checkpointStatus(j,true);
        if (status==='running') return {review:true,empty:'Still working…'};
        if (status!=='pending') return {review:true,empty:'No confirmed result. Open job details.'};
      }
      if (j.status==='held' || j.unapproved || j.from?.unapproved || j.continuation && !decided || j.entryIssue || j.continuationIssue)
        return {review:true,empty:(j.status==='held'?WorkHome.word(j):'Needs review')+'. Open job details.'};
      if (separate || (last && !decided && j.status==='delivered' && !input && r===all[0])) {
        const raw=j.status==='delivered'?ui.plain(j.output):'';
        const text=raw?.trim()==='[SILENT]'?'':raw;
        // A branch may end at a different tile. Resolve the receipt by run, never by list position.
        const source=separate?(j.status==='delivered' && deliveredBy?.runId && deliveredBy.agentId && deliveredBy.dockId?deliveredBy:null):r;
        const info=source && d.read[source.runId];
        return {text,finalResult:true,jobLevel:separate || !r,r:source,all:separate?[]:all,data:info,
          empty:j.status==='running'?'Still working…':reasonOf(j.error) || (info?.files?.length?'Files recorded without a text reply.':'No confirmed result. Open job details.')};
      }
      if (!r) return {empty:j.status==='running'?'Waiting for this step.':reasonOf(j.error) || 'No recorded attempt for this step.'};
      const text=(input?data?.input:data?.output)||'';
      return {r,all,data,text,empty:r.state==='running'?'Working…':j.streamId && (!data || data.loading)?'Reading this step…':
        data?.unread?'Couldn’t read this step.':
        !input && fell(j) && j.error && r===all[0] && endedAt(j)===d.i && !data?.files?.length?reasonOf(j.error):   // the run ended here: why
        !input && data?.empty?'This step ended without a final reply.':
        !input && data?.files?.length?'Files recorded without a text reply.':
        !input && [r.state,r.reason,r.outcome].includes('cancelled')?'This step was stopped. No reply to show.':
        'No recorded '+(input?'input':'reply')+' for this attempt.'};
    }
    // Names the reply on screen. A refresh keeps the reader's place in the same one, and another one starts at its top.
    const replyId=v=>' data-of="'+esc(v.r?.runId||'')+'"';
    function received(v) {
      if(v.review||v.jobLevel||d.mode==='final')return '';
      const sample=v.sample || d.showTest && d.rehearsal?.[d.i];
      const data=sample?.live?{input:sample.hop.input,original:d.i?sample.inbox:null}:
        sample?{input:sample.body.received,original:d.i?sample.body.inbox:null}:v.data;
      let text=data?.input;
      const same=!d.i&&text && text.trim()===d.tasks[0].text.trim();
      const detail=!text ? (data?.loading?'Reading the recorded input…':v.r?'No received text recorded.':
        'Test or run to see what this agent received.') :
        (same?'This matches the instructions.\n':'')+esc(text)+
        (data.original!=null?'\n\n<b>Original Inbox</b>\n'+esc(data.original):'');
      return '<details class="ws-received"'+(d.received?' open':'')+'><summary>View received data</summary>'+
        '<div class="ws-value"'+replyId(v)+' tabindex="0">'+detail+'</div>'+(text?btn('copy-received','Copy received text'):'')+'</details>';
    }
    function stepTabs() {
      const tab=(key,text)=>'<button type="button" id="ws-show-'+key+'" data-strip="'+key+'" aria-pressed="'+(key===d.mode)+'">'+text+'</button>';
      return tab('instructions','Instructions')+tab('step',d.dirty && d.job && !d.showTest?'Last output':'Output');
    }
    function output() {
      const v=content(), r=v.r, fs=v.data?.files||[];
      const canCoach=improve && v.text && (v.sample||r&&d.mode==='step'&&!v.jobLevel) && !running() && !demo();
      const limit=canCoach?previewLimit([d.tasks[d.i]]):'';
      return '<div class="ws-output"><div class="ws-actions">'+
        (d.mode==='final'?'<b>Outbox · '+(d.dirty?'Last run':'Final result')+'</b>':stepTabs())+
        (v.sample?.live?'<b>Live test · '+v.sample.hop.tools+' tool call'+(v.sample.hop.tools===1?'':'s')+'</b>':v.sample?'<b>Text preview</b>':'')+
        (d.mode!=='final'&&d.job && (d.showTest||d.rehearsal?.[d.i])?btn('source',d.showTest?'Show run':'Show test'):'')+
        (v.all?.length>1?'<select aria-label="Attempt" id="ws-attempt">'+v.all.map((a,i)=>'<option value="'+esc(a.runId)+'"'+(a===r?' selected':'')+'>Attempt '+(v.all.length-i)+'</option>').join('')+'</select>':'')+
        '<span class="ws-tools">'+(apps && v.finalResult && v.text && !running()?apps.result(d.job,waitingForApp(),d.dirty):'')+
          (canCoach&&!limit?btn('improve','Improve · Coach '+esc(name(d.tasks[d.i].aid)),'wi-open ws-primary'):'')+
          (d.mode==='final'&&r&&!v.review&&d.tasks.some(t=>t.id===r.dockId&&t.aid===r.agentId)?btn('last-step','Open last step'):'')+
          (v.text?btn('copy','Copy'):'')+
          (d.expanded || v.text?btn('expand',d.expanded?'Back':'Open'):'')+
          (!v.text && r && (v.data?.unread || v.data && !v.data.loading && RunOutcome.ofRow(r).ok) && !running()&&!testing()?btn('retry','Read again'):'')+
          (!v.text && (v.sample?.job || d.job) && !running()&&!testing()?btn('details','Job details ›'):'')+'</span></div>'+
        '<div class="ws-value" id="ws-output"'+replyId(v)+' tabindex="0"'+(v.text?' data-md'+(r?' data-ws-result':''):'')+'>'+esc(v.text || v.empty || '')+'</div>'+
        (v.finalResult && d.job?.status==='delivered' && ui.spent?.(d.job)?'<div class="ws-spent">'+esc(ui.spent(d.job))+'</div>':'')+
        (limit?'<div class="ws-limit">'+esc(limit)+'</div>':'')+
        (fs.length?'<div class="ws-output-files">'+fs.map((f,i)=>'<a href="#" data-file-index="'+i+'">'+esc(f.path || f.rel || f.name || 'File')+'</a>').join('')+'</div>':'')+'</div>';
    }
    // What this desk or computer lets run by itself: this workflow, and the conveyor the computer stands on.
    function mayRun(p) {
      const kinds=floor().lines.filter(l=>l.key===d.key || p && l.steps.some(s=>s.id===p.id)).flatMap(l=>ui.armed?.(l)||[]);
      return kinds.length?'Enabled '+[...new Set(kinds)].join(' and ')+' may run.':'';
    }
    function homeIssue(st) {
      if(!st?.homeWorkstation || typeof Workstation==='undefined' || !Workstation.homeChoice) return null;
      for(const [i,t] of d.tasks.entries()) {
        if(!t.aid || st.homeWorkstation(t.aid)) continue;
        const bays=st.props().filter(p=>p.t==='bay' && p.agentId===t.aid && !p.deskId &&
          (auto() || p.id===t.id)).map(p=>({p,choice:Workstation.homeChoice(st,p,mayRun(p))})).filter(a=>a.choice?.label);
        if(bays.length) return {i,aid:t.aid,bays};
        if(auto() && R.placeDesk && ui.crew().some(a=>a.id===t.aid))
          return {i,aid:t.aid,bays,manual:d.deskStatus?.full && d.deskStatus.aid===t.aid && d.deskStatus.seq===st.getSeq()};
      }
      return null;
    }
    // The button in that notice, in the words it shows.
    const deskKey=issue=>(issue.bays.find(b=>b.p.id===d.homePick) || issue.bays[0])?.choice.label ||
      (issue.manual?'Place in Build':'+ Place desk');
    // Nothing runs while an agent has no computer. Say who, and name the button on this page that fixes it.
    function needsDesk(otherwise,first='') {
      const issue=homeIssue(floor().st);
      if(issue && !issue.bays.length && !roomName(d.room)) return name(issue.aid)+' needs a desk. Choose a room for this workflow first.';
      return issue?name(issue.aid)+' needs a '+(issue.bays.length?'computer':'desk')+'. Press '+first+deskKey(issue)+'.':otherwise;
    }
    function homeBanner(issue,st) {
      if(!issue) return '';
      const {i,aid,bays}=issue;
      if(!bays.length) {
        const manual=issue.manual, who=(i===d.i?'':'Step '+(i+1)+' · ')+name(aid);
        if(!roomName(d.room)) return '<div class="ws-need ws-home" role="status"><span>'+esc(who+' needs a desk. Choose a room for this workflow first. '+mayRun()).trim()+'</span></div>';
        const text=manual?(d.deskStatus.apart?'No hallway or door leads to '+roomName(d.room)+'. Add one in Build, or choose a spot for '+name(aid)+' there yourself.':
          'No clear desk space in '+roomName(d.room)+'. Choose a spot for '+name(aid)+' in Build.'):
          (who+' needs a desk in '+roomName(d.room)+'. '+mayRun()).trim();
        return '<div class="ws-need ws-home" role="status"><span>'+esc(text)+'</span>'+
          '<button type="button" data-strip="'+(manual?'build-desk':'place-desk')+'" data-operator="'+esc(aid)+'" data-room="'+esc(d.room)+
          '" data-step="'+i+'" data-seq="'+st.getSeq()+'">'+deskKey(issue)+'</button></div>';
      }
      const selected=bays.find(b=>b.p.id===d.homePick) || bays[0];
      const {p,choice}=selected;
      const place=b=>roomName(st.roomAt(b.p.x,b.p.y)) || 'Another room';
      const picker=bays.length<2?'':'<select id="ws-home" aria-label="Choose a workstation for '+esc(name(aid))+'">'+
        bays.map((b,k)=>'<option value="'+esc(b.p.id)+'"'+(p.id===b.p.id?' selected':'')+'>'+esc(place(b))+' · '+(k+1)+'</option>').join('')+'</select>';
      return '<div class="ws-need ws-home" role="status"><span>'+esc(name(aid))+' needs a computer. '+
        esc(choice.note)+'</span>'+picker+'<button type="button" data-strip="home-bay" data-operator="'+esc(aid)+'" data-home="'+esc(p.id)+'" data-step="'+i+'" data-seq="'+st.getSeq()+'">'+esc(choice.label)+'</button></div>';
    }
    /* What keeps a saved workflow from running: one word for its row in the list, one line for its page, and where that is chosen.
       A workflow drawn in Build answers for its whole route (workflowline.js readiness), one made here for its agents' computers. */
    function missing(l) {
      const none=l.steps.filter(s=>!s.agentId || !ui.crew().some(a=>a.id===s.agentId)), more=l.ready.blocking || [];
      const said=t=>String(t).replace(/^STEP (\d+)(?: \([^)]*\))?/,'step $1').replace(/[.\s]+$/,'')+'.'+(more.length>1?' '+(more.length-1)+' more after that.':'');
      if (none.length) return {word:'Choose an agent',at:l.steps.indexOf(none[0]),key:none.length>1?'Choose agents':'Choose agent',
        text:'Choose '+(none.length>1?'agents for steps ':'an agent for step ')+none.map(s=>s.n).join(', ').replace(/, (\d+)$/,' and $1')+' before it can run.'};
      const desk=l.route || l.steps.some(s=>!s.desk);
      return {word:desk?'Needs computer':'Needs setup',key:'Finish setup ›',
        text:'Before it can run: '+said(more[0]?.what || (desk?'give each agent a computer in Build':'check its route'))};
    }
    function missingBanner(l) {
      const m=missing(l);
      return '<div class="ws-need" role="status"><span>'+esc(m.text)+'</span>'+btn('setup',m.key)+'</div>';
    }
    function setup(l) {
      const at=missing(l).at;
      if (at==null || d.locked && d.dirty) return ui.advanced(l);   // desks and belts are chosen on that page
      select(at,true);
      return ui.focus('.ws-pick button');
    }
    function placeDesk(b) {
      const st=floor().st, issue=homeIssue(st);
      if(!issue || issue.bays.length || issue.aid!==b.operator || issue.i!==Number(b.step) || d.room!==b.room ||
          st.getSeq()!==Number(b.seq) || running() || d.locked || S.when || ui.building()) return paint();
      if(b.strip==='build-desk') {
        if(issue.manual) App.openDeskPlacement(issue.aid);
        return;
      }
      const target=rooms().find(r=>r.id===display(d.room));
      if(!target) return warn('Choose a room for this desk.');
      const result=R.placeDesk(st,issue.aid,target.memberIds || [target.id]);
      d.bad=false; d.note=''; S.msg=null;
      d.deskStatus={aid:issue.aid,seq:st.getSeq(),full:result.full,apart:result.apart};
      if(result.full) return paint();
      if(!result.ok) return warn(result.msg || 'Couldn’t place the desk. Check Build.');
      ui.sync();
      if(typeof Chat!=='undefined') Chat.retireDeskPrompt?.();
      if(receipt?.state==='confirmed') receipt=null;
      d.deskStatus.message=name(issue.aid)+'’s desk placed in '+target.name+'.';
      if(d.dirty || !d.key) projection()?.preview(st,d);
      else if(line()?.route) projection()?.track(line(),d.i);
      paint(); ui.focus('#ws-purpose');
    }
    function chooseHome(button) {
      const st=floor().st,issue=homeIssue(st),b=button.dataset;
      const target=issue?.bays.find(v=>v.p.id===b.home);
      if(!target || issue.aid!==b.operator || issue.i!==Number(b.step) || st.getSeq()!==Number(b.seq) ||
          target.choice.label!==button.textContent || running() || d.locked || ui.building())
        return warn('The workstation changed. Check it before continuing.');
      const result=st.setHomeWorkstation(issue.aid,b.home);
      if(!result.ok) return warn(result.msg || 'Choose a workstation again.');
      ui.sync();d.bad=false;d.homePick=null;d.note=name(issue.aid)+' can use this workstation for chats and workflows.';paint();
    }
    function roomBox(l) {
      // The workflow, the selected station room and the current step can all differ.
      // A saved workflow whose room was deleted chooses another one here, as a new one does; Save keeps it.
      const gone=!!l?.route && d.key===l.key && !d.locked && !running() && workflowRoom(l.displayRoom || l.roomId)==='Unavailable';
      const id=l && !gone ? l.displayRoom || l.roomId : d.room;
      const selected=display(id), active=room();
      const other=active && active.id!==selected?'<span>Selected room · '+esc(active.name)+'</span>':'';
      let field='<span>Workflow room · '+esc(workflowRoom(id))+'</span>';
      if (gone || !d.key) {
        const list=rooms(), missing=!list.some(r=>r.id===selected);
        field='<label>Workflow room <select aria-label="Workflow room" id="ws-room">'+(missing?'<option value="">Choose room</option>':'')+
          list.map(r=>'<option value="'+esc(r.id===selected?d.room:r.id)+'"'+(r.id===selected?' selected':'')+'>'+esc(r.name)+'</option>').join('')+'</select></label>';
      }
      return '<div class="ws-room-context">'+field+other+'</div>';
    }
    function editor(t, live, issue, l) {
      const editable=!live && !d.locked, result=d.job && (!d.dirty || attempts(t).length);
      // A step of a workflow drawn in Build takes its first agent here too; every other change of it stays in Route settings.
      const empty=!live && d.locked && !d.dirty && !t.aid;
      const choices=d.pick && (editable || empty) ? '<div class="ws-pick" role="group" aria-label="Who should do step '+(d.i+1)+'?">'+ui.crew().map(a=>
        '<button type="button" data-assign-strip="'+esc(a.id)+'" aria-pressed="'+(t.aid===a.id)+'"'+crewInk(a.id)+'>'+face(a.id,22)+esc(name(a.id))+'</button>').join('')+
        (d.i>0 && ui.crew().length===1?'<span class="dim">Add another agent in Crew → Recruit</span>':'')+'</div>' : '';
      const next=d.tasks[d.i+1],me=who(t),web=t.id && l && ui.webNote?.(l,{id:t.id,agentId:t.aid});
      const flow=next?'Passes to '+who(next):d.locked?'See route settings':'Passes to Outbox';
      const head='<div class="ws-current">'+face(t.aid,28)+'<b>'+esc((d.i+1)+' · '+me)+'</b><span>'+esc([t.aid?roleOf(t,l):'',flow].filter(Boolean).join(' · '))+'</span>'+
        (editable || empty?btn('change-agent',d.pick?'Close picker':empty?'Choose agent':'Change agent'):'')+
        (editable && d.tasks.length>1 && (!t.id || auto())?btn('remove','Remove step'):'')+'</div>';
      const v=content();
      const receive=received(v);
      const limit=previewLimit(d.tasks.slice(0,d.i+1));
      const test=trials && !d.locked && !demo() && !live && !running() ?
        '<div class="ws-actions ws-test">'+(d.testTo===d.i?
          '<span>Inbox → '+esc(me)+' · '+(d.i+1)+' step'+(d.i?'s':'')+'. Live tools can change files or send messages and use credits. Stops here without Outbox delivery.</span>'+
          btn('skip-test','Cancel')+(limit?'':btn('go-test','Text only · no tools'))+btn('go-live','Run with tools','ws-primary'):
          btn('test-here','Test to here','ws-primary'))+'</div>':'';
      if (d.mode==='step' && (result||v.sample||d.showTest||d.emptyOutput||d.follow))
        return head+choices+output()+(!v.text?test:resumeTest(v.sample))+receive;
      d.mode='instructions';
      return head+choices+'<div class="ws-actions ws-views">'+stepTabs()+'</div>'+
        '<label class="ws-flow" for="ws-purpose">What should '+esc(me)+' do each time?</label>'+
        '<textarea aria-label="Step purpose" id="ws-purpose" data-kept rows="2" maxlength="2000" placeholder="Give this agent instructions for every run."'+
        (editable?'':' readonly')+'>'+esc(t.text)+'</textarea>'+
        (web?'<div class="ws-flow">'+esc(web)+'</div>':'')+
        (d.others?.[t.id]?'<div class="ws-received"><b>Other version of this step · '+esc(name(d.others[t.id].aid))+'</b>'+
          '<div class="ws-value" tabindex="0">'+esc(d.others[t.id].text)+'</div></div>':'')+
        test+receive;
    }
    function resumeTest(sample){
      if(!sample?.pass || d.i!==d.rehearsal.length-1 || d.tasks.length<=d.i+1 || sample.body.plan.length!==d.tasks.length)return '';
      const count=d.tasks.length-d.i-1,limit=previewLimit(d.tasks.slice(d.i+1));
      return '<div class="ws-actions ws-test">'+(limit?esc(limit):d.testTo==='rest'?
        'Pass this test to '+esc(name(d.tasks[d.i+1].aid))+' · '+count+' text call'+(count===1?'':'s')+'. No tools or delivery.'+
          btn('skip-test','Cancel')+btn('go-rest','Continue test','ws-primary'):
        btn('rest','Test remaining steps'))+'</div>';
    }
    function offlineOnly(text) {
      return !!(demo() && text.trim() && !ui.canDemo(text));
    }
    function choices(title, rows) {
      return '<section class="ws-strip ws-studio"><div class="ws-toolbar">'+btn('editor','‹ Back')+'<strong>'+esc(title)+'</strong></div>'+
        '<div class="ws-choices">'+rows.map(([id,label,detail,tip])=>'<button type="button" data-strip="'+esc(id)+'"'+(tip?' title="'+esc(tip)+'"':'')+'><b>'+esc(label)+'</b><small>'+esc(detail)+'</small></button>').join('')+'</div></section>';
    }
    const inputLimit=2000; // /api/routing/sample caps text at this length
    // The shared sample hub interprets a leading slash as a chat command.
    // Keep pasted paths and commands as data. Show the heading and its cost.
    function reviewedInput(value) {
      const text=value.trim() || d.tasks[0].text.trim();
      const heading=text.startsWith('/')?'Run input\n':'';
      const length=Math.max(value.length,text.length+heading.length);
      const over=length>inputLimit;
      const count=(heading?'Adds “Run input” heading · ':'')+
        (over?'Over limit by '+(length-inputLimit):(value.trim()?length:0)+' / '+inputLimit);
      return {text:heading+text,over,count};
    }
    // Over, however it ended. What waits for a person or still runs has its own keys.
    const ended=j=>!['running','held'].includes(j?.status) && !j?.continuation && !j?.unapproved && !j?.from?.unapproved && !j?.entryIssue && !j?.continuationIssue;
    function lastInput(){
      const j=d.job;
      return j?.line===d.key && ended(j) && typeof j.text==='string' && j.text.trim() &&
        j.inputStatus!=='preview' && j.inputStatus!=='review' && j.text!==d.tasks[0]?.text && j.text.length<=inputLimit ? j.text:'';
    }
    function inboxText(){return held()?.text||'';}
    function inbox(){
      d.options=d.pick=d.expanded=d.follow=false;d.testTo=null;
      d.bad=false; d.note=''; S.msg=null;
      openInput();
      d.mode='inbox';
      paint(); ui.focus('#ws-run-input');
    }
    // Typed in this Inbox in another window at the same time. The two may ask for opposite things, so nothing runs until one is chosen.
    const CHOOSE='Choose which Inbox text to use first.';
    const ADD_TEXT='Add Inbox text, then select the step to test.';
    function otherTexts(others,text,waiting) {
      return !others.length?'':'<div class="ws-received"><b>Also typed in another window</b>'+others.map((s,i)=>
        '<div class="ws-value" tabindex="0">'+esc(s)+'</div><div class="ws-own-choice">'+btn('inbox-use:'+i,'Use this text','',waiting)+'</div>').join('')+
        '<div class="ws-own-choice">'+btn('inbox-mine','Keep the text above','',waiting||!text.trim())+btn('inbox-all',text.trim()?'Use both':'Use all','',waiting||!text.trim()&&others.length<2)+'</div></div>';
    }
    function chooseText(action) {
      const input=held(), others=versions(input), pick=/^inbox-use:(\d+)$/.exec(action);
      if (!others.length || input.sent) return;
      if (pick && others[pick[1]]!=null) input.text=others[pick[1]];
      else if (action==='inbox-all') input.text=[input.text,...others].filter(s=>s.trim()).join('\n\n');
      else if (action!=='inbox-mine' || !input.text.trim()) return;   // an emptied box is no text to keep
      input.others=null; input.typed=true; d.bad=false; d.note='';
      soon(); trials?.reset(d); paint(); ui.focus('#ws-run-input');
    }
    function runPanel(l) {
      const text=inboxText(), {over,count}=reviewedInput(text), required=!!d.requireInput||d.locked;
      const waiting=running()||!!manual(d.key)||checking.has(d.key);
      const team=d.tasks.map(t=>esc(name(t.aid))).join(' → ');
      const others=versions(held()), reuse=others.length?'':lastInput();
      const needSave=d.dirty&&reusable(l);
      return '<div class="ws-run-review"><div class="ws-actions"><b>Inbox</b>'+
        (reuse?btn('reuse-input','Use last Inbox','',waiting||!!text):'')+btn('cancel-run','Clear & back','',!text||waiting||others.length>0)+'</div>'+
        '<label for="ws-run-input">What should the team work on? <span id="ws-run-count" aria-live="polite">'+count+'</span></label>'+
        '<textarea id="ws-run-input" data-kept aria-label="Input for this run" aria-describedby="ws-run-help ws-run-count" aria-invalid="'+over+'" rows="3"'+
        (waiting?' readonly':'')+(required?' required':'')+' placeholder="Paste feedback or describe this run…">'+esc(text)+'</textarea>'+
        otherTexts(others,text,waiting)+
        '<div class="ws-actions">'+(auto()&&!d.locked?'<label class="ws-required"><input id="ws-require" type="checkbox"'+
          (required?' checked':'')+(waiting?' disabled':'')+'> Require Inbox text for manual runs</label>':'')+
        (needSave?'<span>Save changes before running.</span>':others.length?'<span>'+CHOOSE+'</span>':btn('start-run','▶ Run workflow','ws-primary',over || waiting || required&&!text.trim()))+'</div>'+
        '<div id="ws-run-help">'+(required?'Inbox text is required. ':'Leave blank to use the first step’s instructions. ')+
        'Runs use your model. Stop cancels the rest when it can.</div>'+
        (d.locked?'':'<details class="ws-guide"><summary>How the handoff works</summary><b>'+team+'</b>'+
        '<p>Each agent gets the Inbox text and its own instructions. Later steps also get the previous reply. “INPUT NEEDED” won’t pause a run. Stop can’t undo completed work.</p></details>')+'</div>';
    }
    // Its machines stand on the floor, so its INBOX in Build can take more than a schedule. An offline station has no such starts.
    const moreStarts=l=>!!l && !l.route && !demo();
    function html(f) {
      recall(f?.st);
      if (!d) return '<section class="ws-strip">'+(page==='activity'?WorkActivity.html(activity,esc,name,btn):directory(f))+'</section>';
      const l=lineOf(f,d.key), live=running();
      showWaiting(l);
      const t=d.tasks[d.i];
      if (!t || d.key && !l) {
        improve?.hide();
        return '<section class="ws-strip">'+btn('home','‹ Work')+' This workflow is no longer on the floor.</section>';
      }
      d.locked=!!l && !M.simple(l);
      const timing=S.when?.strip;
      const applying=commit?.html?.(d);
      if(applying)return applying;
      const coaching=improve?.html(d);
      if(coaching)return coaching;
      const review=edits?.html?.(d);
      if(review) return review;
      const picker=apps?.picker(d);
      if (picker) return picker;
      const change=(!live && !testing() && !d.locked && !timing);
      const routine=l && ui.routine(l), preview=offlineOnly(d.tasks[0].text);
      if (page==='floor' && floorReview) {
        if(change) return floorPanel(l);
        page='';floorReview=null;projection()?.clear();
      }
      if (page==='repeat' && !live && !timing) {
        const step=d.i;
        const who=name(d.tasks[step].aid);
        const starts=moreStarts(l)?[['automatic',d.locked && !routine?'Start it by itself':'More ways to start it',
          'On a schedule, or when a message, an email, a file or a webhook arrives. Opens its Inbox in Build.']]:[];
        if (d.locked) return choices('How should it repeat?',(routine?[['manage','Manage schedule','Change, pause or remove the times it runs.']]:[]).concat(starts));
        return choices('How should it repeat?',[
          [routine?'manage':'time',routine?'Manage schedule':'On a schedule',d.tasks.length>1?'Run all '+d.tasks.length+' steps at the times you choose.':'Choose the days and time for '+who+' to run this task.'],
          ['goal','Until complete · '+who,(d.tasks.length>1?'Step '+(step+1)+' only. ':'')+'Set a goal, a stopping rule and a daily budget.'],...starts
        ]);
      }
      if (page==='templates' && !live) return choices('Start from a template',[
        ...(demo()?[['sample','Welcome email','Write a short email for a new customer.']]:[]),
        ...(ui.readyMade?.() || []).map(x=>['ready:'+x.id,x.name,countSteps(x.steps.length),x.tip]),
        ['brief','Daily news brief','Research a topic and summarize the sources.'],
        ['design','Research → design','Find Etsy trends and turn them into three designs.'],
        ...(ui.moreReadyMade?[['more-ready','More ready-made workflows in Build','With reviews, side branches or a spending limit. Opens the library in Build.']]:[]),
        ['recipes','Task library','Browse ready-made jobs to run or schedule.']
      ]);
      const plan=!R && !!d.pendingId && !d.dirty;
      const once=auto() && !reusable(l), readyToKeep=once && !!d.job && !d.dirty;
      const when=routine?'Schedule ›':'Repeat…';
      const keep=readyToKeep?'Save workflow':d.dirty && shapeChanged(l,d.tasks.length)?'Update conveyor':d.dirty && l?'Save changes':reviewWaits(l)?'Review steps':'Save';
      const runLabel=reusable(l) && !demo()?'▶ Run…':l && !once?'▶ Run':'▶ Run once';
      const ack=!d.dirty && !live && !timing && (checking.get(d.key) || (receipt?.key===d.key && receipt));
      const waits=change && !d.dirty && reviewWaits(l), stalled=l && !d.dirty && !live && !demo() && ui.waitsWhy?.(l) || '';
      const save=change && !plan && (!d.key || d.dirty || once || waits);
      const needsSave=d.dirty && reusable(l);
      const retry=!trials && improve && !demo() && !d.locked && !timing && !live && d.dirty && t.text.trim() &&
        (d.job?d.mode==='step' && !!content().text && !!content().r:!d.i);
      const issue=change && !d.expanded?homeIssue(f.st):null, update=shapeChanged(l,d.tasks.length);
      const more='<button type="button" data-strip="options" aria-label="More workflow options" title="'+
        (d.dirty || !l?d.example?'Original reply and draft options':'Draft options':'Layout &amp; history')+'">•••</button>';
      const outgoing=pending(d.key), resumed=live && manual(d.key);
      const stoppable=resumed?.id && (d.job?.id===resumed.id || d.activeId===resumed.id);
      const header='<div class="ws-toolbar">'+btn('home',ui.fromBuild?.()?'‹ Workflows':'‹ Work','',!!S.when?.saving)+
        '<input id="ws-name" aria-label="Workflow name" maxlength="48" placeholder="'+(l?'Workflow name':'New workflow')+'" value="'+esc(d.name)+'"'+(change?'':' readonly')+'>'+roomBox(l)+
        (timing?'':testing()?btn('stop-test','Stop test'):live?(outgoing?btn('stop',outgoing.stopping?'Stopping…':'Stop','',outgoing.phase!=='run'||outgoing.stopping):
          stoppable || started()?btn('stop','Stop'):'<span>In progress</span>'):
          d.locked ? (l.ready.ready && (routine || moreStarts(l))?btn('repeat',when,'ws-clock'):'')+btn('advanced','Route settings ›')+(l.ready.ready && d.mode!=='inbox'?btn('run','▶ Run…','ws-primary',!!outgoing || !!manual(d.key)):'')+more : plan? (d.space?btn('place',d.space.rect?'Expand & place':'Place conveyor','ws-primary'):'') :
          btn('repeat',when,'ws-clock')+(save?btn('save',keep,readyToKeep || preview || needsSave || waits?'ws-primary':''):'')+
          (retry?btn('step-try',d.job?'Try again':'Try step'):'')+
          (needsSave || preview || issue || d.mode==='inbox'?'':btn('run',runLabel,readyToKeep?'':'ws-primary',!!outgoing || !!manual(d.key) || !!ack && ack.state!=='confirmed'))+more)+'</div>';
      const webRecord=d.job && !d.dirty && !live && !d.showTest && ui.web((d.job.text||'')+' '+d.tasks[0].text) && attempts(d.tasks[0])[0];
      const proof=webRecord && d.read[webRecord.runId];
      const webNote=webRecord && !demo() ? !proof || proof.loading ? 'Checking web activity…' :
        proof.web ? 'Web results recorded.' : 'No web results verified.'+(d.job.status==='delivered'?' Check access before relying on this answer.':'') : '';
      // what was just done or waits is said first, the missing web results after it: they stood alone here and nobody read that a schedule was saved
      const withWeb=said=>said && proof && !proof.loading && !proof.web?said.replace(/[.\s]+$/,'')+'. No web results verified.':said;
      const hint=!auto() || timing || live || preview || issue?'':update?'Steps changed':routine && d.dirty?'Review future runs when you save.':
        reusable(l) && !l.ready.ready?needsDesk('Assign each agent a computer or workstation in Build.','Back, then '):
        l?.route?.displaced?'Layout blocked. Using animated handoffs.':'';
      const deskNote=d.deskStatus && d.deskStatus.seq===f.st.getSeq() && d.deskStatus.message;
      const tested=!testing() && trials?.sample(d);
      const testNote=tested && (tested.cut || (tested.live ? tested.hop.denied?.length?'Some tools were denied. Check this agent’s access.':
        ui.web(t.text+' '+(d.i?'':tested.inbox)) && !d.read[tested.hop.runId]?.web ? !d.read[tested.hop.runId]||d.read[tested.hop.runId].loading?'Checking web activity…':'Web activity unverified. Check the sources.':
        'Live test · No Outbox delivery.' : 'Text only · No tools ran.'));
      const clock=live?ui.live(l).text:'';
      const note=d.bad?d.note:testing()?d.note||'Wait for the test to finish or stop it to make changes.':tested?testNote:update?'Steps changed':ack && !(waits && ack.state==='confirmed')?ack.message:plan?(checking.has(d.pendingId)?'Save unconfirmed. Return to Workflows to check again.':
        d.space?.rect?'Expand this room by '+d.space.n+' tile'+(d.space.n===1?'':'s')+' or pick another room above.':
        d.space?'A conveyor fits here.':'Choose another room above to place this workflow.'):
        withWeb(S.msg?.text || d.note || (d.setUp && d.dirty && !d.key?'✓ '+d.setUp.said+'. Nothing has run.':'') || (waits?'The steps changed after its schedule was set, so the schedule waits. Review the steps to start it again.':stalled)) || testNote || deskNote || webNote || hint || (live ? clock : preview?'Offline demo · Running this task needs a connected model.':
        d.dirty && l && !once ? (routine ? 'Save to review these changes for future runs.' :
        'Saving changes affects future runs.') : !demo() && !timing && (!d.key || d.dirty)?'Runs may use model credits.':'');
      const floorAction=!timing && !testing() && !d.bad && !issue && !(update && needsSave) && (!ack || update) && !d.pick && !d.expanded && (!d.job || update) &&
        d.tasks.every(t=>t.text.trim()) ? floorButton(l):'';
      if (d.options && !live && !timing) return '<section class="ws-strip ws-studio">'+options(l)+'</section>';
      const destination=apps && change && auto() && !(d.dirty && l && ui.routine(l)) ? apps.target(d) : '';
      // A warning stands above the steps. It takes the words of the last line, never its keys.
      const over=!live && !testing() && !timing && !d.dirty && !d.showTest && !tested?endLine(d.job):'';
      const again=over && d.mode!=='inbox' && runsAgain(l)?btn('run-again','Run again'):'';
      const keys=again+(d.setUp && change && d.dirty && !d.key?btn('undo-set-up','Undo'):'')+(!live&&!testing()&&commit?.canUndo?.(d)?btn('undo-improve','Undo'):'')+floorAction+destination+(ui.fromBuild?.()?btn('build-return','‹ Build Mode'):'')+
        (ack?.state==='failed'?'<button data-recheck="'+esc(ack.key)+'">Check again</button>':ack?.state==='confirmed' && ack.record.grow?btn('undo-grow','Undo expansion'):'');
      const said=over && (d.bad?ack?.state!=='failed':!ack && !update && !S.msg?.text && !d.note && !waits && !stalled && !deskNote)?over:!d.bad?note:ack?.state==='failed'?ack.message:'';
      // Why a run failed stands in the output box of its step. The same words are not said a second time above the steps.
      const told=d.bad && !timing && (d.mode==='step' || d.mode==='final') && !content().text && content().empty===note;
      return '<section class="ws-strip ws-studio'+(timing?' ws-scheduling':!d.key && !plan?' ws-writing':!live && !plan && !d.job?' ws-ready':'')+'">'+header+
        (d.bad && !told?'<div role="alert" class="ws-save-notice ws-warn">'+esc(note)+'</div>':'')+
        (unkeptHere() || unkept.has(held())?'<div role="alert" class="ws-save-notice ws-warn">'+(unkeptHere()?NOT_KEPT:'Could not keep this Inbox text on this computer. Run it or copy it before you close StarNet.')+'</div>':'')+
        (timing?'<div class="ws-timer">'+ui.clockHTML(S.when)+'</div>':
          d.expanded?output():(ui.draftSteps && blank()?wishHTML():'')+'<div class="ws-workbench">'+cards(l)+'<div class="ws-page">'+
            (d.mode==='inbox'?runPanel(l):d.mode==='final'?output():editor(t,live||testing(),issue,l))+'</div></div>')+(issue?homeBanner(issue,f.st):l && !l.ready.ready && !live && !testing() && !timing && !d.dirty && !d.pick && !d.expanded && (!l.route || missing(l).at!=null)?missingBanner(l):'')+
        (!said && !keys?'':'<footer><span role="status"'+(clock && said===clock?' aria-live="off" data-live':'')+' class="'+(over && said===over?'':ack?.state==='failed' || S.msg?.bad || (webNote && !proof?.web && (said===webNote || /No web results verified\.$/.test(said))) || !d.bad && tested?.cut?'ws-warn':'')+'">'+esc(said)+'</span>'+keys+'</footer>')+'</section>';
    }
    function changed() {
      const other=drafts.get(d.slot);
      if (other && other!==d) aside(other);   // another window's draft of the workflow this page was only showing
      soon(); receipt=null; d.deskStatus=null; d.left=false; d.dirty=true; d.setUp=null; d.bad=false; d.note=''; S.msg=null; trials?.reset(d); d.mode='instructions'; d.expanded=false; d.options=false;
    }
    function select(i, pick=false, runId=null) {
      // The Outbox links to a specific delivery even when this step has a newer test.
      d.i=i; d.attempt=runId; d.showTest=!runId && !!d.rehearsal?.[i];
      d.mode=pick||d.dirty&&!runId&&!d.showTest?'instructions':'step';
      d.received=d.emptyOutput=false; d.testTo=null; d.expanded=false; d.follow=false;
      if (auto() && (d.dirty || !d.key)) projection()?.preview(floor().st,d);
      else if (line()?.route && !pick) projection()?.track(line(),i);
      d.pick=pick; paint();
      if (!d.key || d.dirty) ui.focus('#ws-purpose');
    }
    async function checkReceipt(info) {
      info.state='saving';
      info.message='Saving to Work…';
      if (current()) schedule();
      let ok=false;
      try { ok=await ui.confirmWorkflow(info.record); } catch (_) { ok=false; }
      if (checking.get(info.key)!==info) return;
      if (ok) checking.delete(info.key);
      info.state=ok?'confirmed':'failed';
      info.message=!ok?'Save unconfirmed. Keep this window open.':
        info.record.message || (info.record.row?'✓ Saved in Work. Choose space for the conveyor.':
        '✓ Saved'+(roomName(info.room)?' in '+roomName(info.room):'')+'. Nothing was run.');
      if (current()) schedule();
      if (ok && !info.record.grow && !info.record.row && typeof setTimeout==='function') {
        setTimeout(()=>{
          if (receipt!==info) return;
          receipt=null;
          if (current()) schedule();
        },3500);
      }
      return ok;
    }
    function saved(key,record,roomId) {
      matchKeys=null; undoKey=''; shelf.gone=null; shelfSay('');
      receipt={key,record,room:roomId,state:'saving',message:'Saving to Work…'};
      checking.set(key,receipt);
      drop(d); moveInput(d.slot,key);
      d.dirty=false;
      allRooms=!!scope() && scope()!==display(roomId);
      // Save in place. Keep the selected step and its editor in view while the
      // station confirms the write. A legacy unplaced plan has its own view.
      if (record.row) present(null);
      else {
        if(!d.job&&d.mode!=='inbox')d.mode='instructions'; d.expanded=false; d.options=false;
        page=''; S.msg=null; oldRoom=scope();
        if (record.workflow) projection()?.track(line(),d.i);
        paint();
      }
      ui.refresh();
      return checkReceipt(receipt);
    }
    function saveOnly(expand=false,approved=false) {
      if (running() || d.locked || ui.building()) return warn('Finish editing the room or wait for the current run.');
      const error=M.validate(d,env());
      if (error) {
        const i=d.tasks.findIndex(t=>!t.text.trim() || !ui.crew().some(a=>a.id===t.aid));
        if (i>=0) select(i,true);
        return warn('Not saved. '+error);
      }
      if (auto()) {
        const existing=line()?.route?.row, was=existing && JSON.parse(JSON.stringify(existing));
        if(existing?.layout && (existing.room!==d.room || existing.layout.n!==d.tasks.length))
          return floorPreview(true);
        const waits=!d.dirty && reviewWaits(line());
        if(!approved && edits && (d.dirty || waits) && existing?.mode==='saved' && !demo())
          return edits.check(d,existing,()=>saveOnly(expand,true),waits);
        const l=save(false,true,false,approved);
        if (!l) return;
        const row=l.route.row;
        const message=!l.ready.ready?'Saved in Work. '+needsDesk('Assign the missing computer before running.'):
          shapeChanged(l,d.tasks.length)?'Steps changed · Update conveyor':l.route.displaced?'Saved. Layout blocked. Using animated handoffs.':
          l.route.physical?'Saved. Kept the conveyor.':'Saved in Work. No floor changes.';
        return saved(l.key,{workflow:row,was,message},l.roomId);
      }
      const before=d.pendingId;
      const l=save(expand,true);
      if (l) {
        const label=floor().st.propById(l.intakeId)?.label || '';
        const record={intakeId:l.intakeId,outbox:l.outbox,label,tasks:M.tasksOf(l),prior:before};
        ui.locate(l);
        return saved(l.key,record,l.roomId);
      }
      if (d.key || expand) return;
      const st=floor().st;
      const kept=M.saveDraft(d,st,d.pendingId || 'plan-'+crypto.getRandomValues(new Uint32Array(4)).join('-'));
      if (!kept.ok) return warn('Not saved. '+kept.msg);
      saved(kept.row.id,{row:kept.row},d.room);
    }
    function writeWorkflow(once,approved) {
      const st=floor().st,e=env(),problem=M.validate(d,e);
      if (problem) { warn(problem); return null; }
      const missing=d.tasks.find(t=>!R.desk(st,t.aid));
      if (missing && (once || S.when)) {warn(needsDesk('Assign '+name(missing.aid)+' a computer first.',S.when?'CANCEL, then ':'')); return null;}
      const prev=line();
      if (d.key && (!prev?.route || JSON.stringify(prev.route.row)!==d.routeVersion)) {warn('This workflow changed. Reopen it in Work.');return null;}
      if (d.pendingId && !M.pending(st).some(p=>p.id===d.pendingId && JSON.stringify(p)===d.pendingVersion)) {
        warn('This workflow changed. Reopen it in Work.');return null;
      }
      if (reusable(prev) && !d.dirty) return prev;
      if (reusable(prev) && !approved && (ui.routine(prev) || edits && !demo())) {warn('Save your changes before continuing.');return null;}
      const fork=once && !!prev && !reusable(prev);
      const key=fork || !d.key ? R.key() : d.key;
      const temp=once && !reusable(prev);
      const spec={...d,title:M.description(d.tasks),routeVersion:fork?null:d.routeVersion,pendingId:temp?null:d.pendingId};
      const res=R.change(st,e,spec,temp?'once':'saved',key);
      if (!res.ok) { warn(res.msg || 'Couldn’t keep these changes.'); return null; }
      const l=lineOf(floor(),key);
      if (!l || !R.recorded(st.doc(),res.row)) { warn('Check your steps in Work. Nothing ran.'); return null; }
      drop(d); moveInput(d.slot,key);
      const same=d.key===key && !d.dirty;
      Object.assign(d,{key,slot:key,name:l.name,tasks:M.tasksOf(l),version:M.sig(l),routeVersion:JSON.stringify(res.row),
        pendingId:null,pendingVersion:null,grow:res.grow,space:null,dirty:false,pick:false,bad:false,note:'',setUp:null,
        job:same?d.job:null,activeId:null});
      S.line=l.key; ui.sync(); ui.poll();
      return l;
    }
    function save(expand=false, explicit=false, once=false, approved=false) {
      if (running() || d.locked || ui.building()) { warn('Finish editing the room or wait for the current run.'); return null; }
      if (auto()) return writeWorkflow(once,approved);
      if (d.key && !d.dirty) {
        const l=line();
        if (!l || M.sig(l)!==d.version) { warn('This workflow changed. Reopen it to review the steps.'); return null; }
        if (!l.ready?.ready) { warn('Check the connections with Edit conveyor in Build.'); return null; }
        return l;
      }
      const draft=d, f=floor(), existing=line(), same=existing && M.verify(existing,d.room,d.tasks);
      if (existing && typeof Workstation !== 'undefined' && Workstation.reassignment) {
        const changes=existing.steps.filter((s,i)=>s.agentId!==d.tasks[i]?.aid)
          .map(s=>({id:s.id,aid:d.tasks.find(t=>t.id===s.id)?.aid}));
        if (changes.length && Workstation.schedules(changes.map(c=>c.id)).length) {
          if (!explicit || once) {warn('This changes a scheduled workstation. Save the change before running.');return null;}
          const warning=Workstation.reassignment(changes,'strip');
          if (warning) {warn(warning);return null;}
        }
      }
      const res=M.save(draft,f.st,env(),(st,k)=>lineOf(floor(),k),expand);
      if (!res?.ok) {
        if (d.key || expand || !explicit) warn(!d.key && !expand && !M.validate(d,env()) ?
          'No conveyor placed. Save your steps first, then choose space.' :
          'Not placed. '+(res?.msg || res?.error || 'Check these steps.'));
        return null;
      }
      const l=lineOf(floor(),res.key);
      if (!l || !M.verify(l,draft.room,draft.tasks)) { warn('Check the layout before running. Nothing was sent.'); return null; }
      if (draft.pendingId) checking.delete(draft.pendingId);
      drop(draft); moveInput(draft.slot,l.key);
      Object.assign(draft,{key:l.key,slot:l.key,pendingId:null,pendingVersion:null,space:null,tasks:M.tasksOf(l),version:M.sig(l),name:title(l),dirty:false,pick:false,
        job:same?draft.job:null,activeId:null,note:'',bad:false,setUp:null});
      S.line=l.key; ui.sync(); ui.poll();
      return l;
    }
    function testLive(input) {
      const tasks=d.tasks.slice(0,d.i+1), st=floor().st;
      const missing=tasks.findIndex(t=>!t.text.trim() || !ui.crew().some(a=>a.id===t.aid));
      if(missing>=0)return warn('Check the agent and instructions for step '+(missing+1)+'.');
      let l=line(),finish;
      if(auto() && (d.dirty || !reusable(l))){
        // A draft test must not publish edits to a scheduled workflow or
        // require unfinished downstream steps. Give the prefix a one-off route.
        const e=env(),key=R.key();
        const unseated=tasks.find(t=>!R.desk(st,t.aid));
        if(unseated)return warn(needsDesk('Choose a workstation for '+name(unseated.aid)+' first.'));
        const res=R.change(st,e,{name:d.name,title:M.description(tasks),room:d.room,tasks},'once',key);
        if(!res.ok)return warn(res.msg||'Could not prepare the test.');
        finish=()=>{R.finish(st,e.Pipeline,key);ui.sync();};
        l=lineOf(floor(),key);
        ui.sync();
      } else if(d.dirty)return warn('Save the conveyor changes before running a live test.');
      if(!l || !l.ready?.ready){finish?.();const why='Check the step assignments before testing.';return warn(auto()?needsDesk(why):why);}
      return trials.live(d,input,d.i,l,finish);
    }
    function run(confirm=false) {
      if (d.key && !d.dirty && checking.has(d.key)) return;
      if (running() || manual(d.key)) return warn('This workflow is already running.');
      const entry=held();
      const review=!demo() && (reusable(line()) && !d.dirty || d.mode==='inbox' || d.locked || !!trials && !d.locked && (!!entry || d.requireInput || d.key && !auto()));
      if (confirm && (!review || !entry || entry.sent || d.mode!=='inbox')) return;
      if (confirm && versions(entry).length) return warn(CHOOSE);
      if (confirm && (d.requireInput || d.locked) && !inboxText().trim()) return warn('Add Inbox text first.');
      const input=confirm && reviewedInput(entry.text);
      if (input?.over) return;
      if (review && !confirm) return inbox();
      const text=confirm?input.text:d.tasks[0].text.trim();
      if (!text) { warn('Give the first step a purpose.'); return; }
      if (demo() && !ui.canDemo(text)) return warn('Offline preview. Try “Draft a welcome email for Jo at Sunrise Bakery.”');
      if (auto() && reusable(line()) && d.dirty) return warn('Save changes before running this workflow.');
      const l=d.locked?line():save(false,false,true); if (!l) return;   // its steps are changed in Route settings, so there is nothing to save here
      if (confirm) entry.sent=true;
      const requestId=begin(l,text);
      if(!requestId) {   // nothing was sent, and the page says why
        d.follow=false;
        if(confirm) {entry.sent=false;d.mode='inbox';}
        schedule();
      } else if(confirm && entry.sent)entry.requestId=requestId;
    }
    function begin(l,text,retryOf) {
      receipt=null;
      trials?.reset(d);
      if (l.route) projection()?.start(l);
      d.job=null; d.history=false; d.read={}; d.i=0; d.mode='step'; d.follow=true; d.bad=false; d.note=''; d.expanded=d.pick=d.showTest=false; d.attempt=null;
      seq++; return ui.send(l,text,retryOf);
    }
    // A run that ended without a delivery can go out once more with the same request. A run with a saved checkpoint, or a delivery
    // nobody confirmed, is decided on its own page: sending that work again there would pay for it twice.
    function runsAgain(l) {
      const j=d.job;
      return !!l && !!j && j.line===d.key && ended(j) && j.status!=='delivered' && !RunOutcome.saveInterrupted?.(j) && !!ui.canResend?.(j) && !!j.text?.trim() && !offlineOnly(j.text) &&
        !d.dirty && (!d.locked || l.ready?.ready) && !S.when && !running() && !testing() && !manual(d.key) && !checking.has(d.key) && !ui.building() && (!l.route || routeMode(l)!=='archived');
    }
    function again() {
      const j=d.job;
      if (!runsAgain(line())) return;
      if (d.requireInput && j.text.trim()===d.tasks[0].text.trim()) {inbox();return warn('Add Inbox text first.');}
      const l=d.locked?line():save(false,false,true); if (!l) return;   // a workflow with a review or a branch has no steps to save here
      const same=l.key===j.line;   // a one-time run is sent as a new one, like every other run of it
      if (same) d.again=j.id;
      // Its request is not step 1's, and the new run has no other record of it yet: it goes out from the Inbox, so a refusal or a lost
      // answer leaves it there. Words typed there stay, and are not sent.
      const input=!same && j.text.trim()!==d.tasks[0].text.trim() && !written(held())?{text:j.text,typed:true,sent:true}:null;
      if (input) inboxes.set(d.slot,input);
      const requestId=begin(l,j.text,same?j.id:null);
      if (!requestId) {
        d.follow=false;
        if (input) {input.sent=false;d.mode='inbox';}
        backTo(d);schedule();
      } else if (input?.sent) input.requestId=requestId;
    }
    // Whether a schedule still starts this workflow (null: no answer; 'lost': the station lost its list, so an empty one proves nothing).
    async function schedules(key) {
      const jobs=await get('/api/cron').catch(()=>null);
      // a one-time schedule that had its turn is over however it ended: the scheduler never fires it again by itself (cron.js planTick)
      const over=j=>j.state==='completed' || j.enabled===false && j.schedule?.kind==='once' && !!j.lastRunAt && ['stopped','error'].includes(j.state);
      return !Array.isArray(jobs?.j?.jobs)?null:jobs.j.degraded?'lost':jobs.j.jobs.some(j=>String(j.dockId).startsWith(key+'_d') && !over(j));
    }
    const dueSays=(due,doing)=>due==='lost'?'Your saved schedules can’t be read, so one may still start this workflow. Open Schedules to recover them.':
      due?'Remove this workflow’s schedule before '+doing+'.':'Couldn’t check schedules. Try again.';
    async function archive(view) {
      const l=line(), due=await schedules(l.key);
      if(d!==view || !current() || running() || d.dirty) return;
      if (due!==false) {
        d.options=false;
        return warn(dueSays(due,'archiving'));
      }
      const res=R.change(floor().st,env(),d,'archived',l.key);
      if (!res.ok) { d.options=false; return warn(res.msg); }
      ui.sync(); receipt=null; undoKey=l.key; shelf.gone=null; shelfSay('');
      home();
    }
    function wire(body) {
      soon();
      const strip=shown=body.querySelector('.ws-strip');
      if (!strip) return;
      edits?.wire?.(strip); commit?.wire?.(strip);
      // The in-flight handler only accepts Stop. Match that in the rendered
      // controls, including keyboard edits that could cancel a draft test.
      if (testing()) {
        for (const el of strip.querySelectorAll('button, select, input:not([readonly]), textarea:not([readonly])')) {
          if (el.dataset.strip!=='stop-test') el.disabled=true;
        }
      }
      const on=(q,fn)=>{const n=strip.querySelector(q); if(n)n.oninput=()=>{if(valid()&&!testing())fn(n);};};
      const view=d;
      const valid=()=>current() && d===view && strip.isConnected;
      if (d) {
        const detail=strip.querySelector('details.ws-received');
        if(detail)detail.ontoggle=()=>{if(valid())d.received=detail.open;};
        const rail=strip.querySelector('.ws-track'), card=strip.querySelector('[data-pos="'+d.i+'"]');
        if (rail && card && card.offsetTop+card.offsetHeight>rail.clientHeight && rail.scrollHeight>rail.clientHeight) rail.scrollTop=card.offsetTop-8;
        if (rail && card && card.offsetLeft+card.offsetWidth>rail.clientWidth) rail.scrollLeft=card.offsetLeft-8;
        const t=d.tasks[d.i];
        on('#wi-instruction',n=>improve?.edit(n.value));
        on('#ws-require',n=>{
          if(!valid()||running())return;
          d.requireInput=n.checked;changed();d.mode='inbox';paint();ui.focus('#ws-run-input');
        });
        on('#ws-wish',n=>{ wish=n.value; const key=strip.querySelector('[data-strip="set-up"]'); if(key)key.disabled=!!asking || !wish.trim(); });
        on('#ws-run-input',n=>{
          const input=held();
          if (!valid() || !input || input.sent) return;
          input.text=n.value;input.typed=true;soon();trials?.reset(d);
          if(d.bad&&d.note===ADD_TEXT&&n.value.trim()) {d.bad=false;d.note='';strip.querySelector('.ws-save-notice.ws-warn')?.remove();}
          const {over,count}=reviewedInput(n.value);
          n.setAttribute('aria-invalid',String(over));
          strip.querySelector('#ws-run-count').textContent=count;
          const start=strip.querySelector('[data-strip="start-run"]');
          if(start)start.disabled=over || !!(d.requireInput||d.locked)&&!n.value.trim() || !!manual(d.key) || checking.has(d.key);
          const clear=strip.querySelector('[data-strip="cancel-run"]');
          if(clear)clear.disabled=!n.value || versions(input).length>0;
          const mineKey=strip.querySelector('[data-strip="inbox-mine"]'), all=strip.querySelector('[data-strip="inbox-all"]'), empty=!n.value.trim();
          if(mineKey)mineKey.disabled=empty;
          if(all) {all.disabled=empty&&versions(input).length<2;all.textContent=empty?'Use all':'Use both';}
          const reuse=strip.querySelector('[data-strip="reuse-input"]');
          if(reuse)reuse.disabled=!!n.value;
        });
        // Ctrl+Enter (Cmd+Enter on a Mac) presses the Run key, whatever that key allows right now. Enter alone stays a new line.
        const runBox=strip.querySelector('#ws-run-input');
        if (runBox) runBox.onkeydown=ev=>{
          if (ev.key!=='Enter' || !(ev.ctrlKey || ev.metaKey) || ev.shiftKey || ev.isComposing || !valid()) return;
          ev.preventDefault();
          const start=strip.querySelector('[data-strip="start-run"]');
          if (!ev.repeat && !testing() && start && !start.disabled) run(true);
        };
        on('#ws-purpose',n=>{
          const webWas=ui.web(t.text), wasOffline=offlineOnly(t.text), pristine=!d.dirty, hadText=!!t.text;
          t.text=n.value; changed();
          if (pristine || (!d.i && wasOffline!==offlineOnly(t.text)) || webWas!==ui.web(t.text) || hadText!==!!t.text) return paint();
          if (card) card.ariaLabel=describe(t,d.i,'',true);
        });
        const nameBox=strip.querySelector('#ws-name');
        if (nameBox) nameBox.dataset.cut=d.name;
        on('#ws-name',n=>{const repaint=!d.dirty;n.dataset.cut=d.name=n.value;changed();if(repaint)paint();});
        on('#ws-room',n=>{d.room=n.value;d.pinned=true;changed();paint();});
        on('#ws-attempt',n=>{d.attempt=n.value;d.follow=false;paint();});
        if (S.when?.strip) ui.mountTime(S.when,strip.querySelector('[data-clock]'));
        if (d.job && !d.dirty && ui.web((d.job.text||'')+' '+d.tasks[0].text)) readAttempt(attempts(d.tasks[0])[0]);
        const v=content();
        const record=v.r;
        if (record && !v.data) readAttempt(record,v.sample);
        if (record?.agentId && v.data?.verified && typeof Chat!=='undefined' && Chat.workspaceFileRefs) {
          const refs=Chat.workspaceFileRefs(record.agentId,'workflow:'+record.runId,v.data.root);
          const result=strip.querySelector('[data-ws-result]');
          if(result)result.__workflowFiles=refs;
          strip.querySelectorAll('[data-file-index]').forEach(a=>{
            const f=v.data.files[+a.dataset.fileIndex], path=f.path || f.rel;
            if (path && refs?.wire) refs.wire(a,path); else a.removeAttribute('href');
          });
        }
      }
      const homeSelect=strip.querySelector('#ws-home');
      if(homeSelect) homeSelect.onchange=()=>{if(valid()){d.homePick=homeSelect.value;paint();ui.focus('#ws-home');}};
      // A hover hint never repeats what can be read: a name or a label has one only while it is cut off or hidden.
      strip.onpointerover=ev=>{
        const n=ev.target.closest('[data-cut]'), text=n?.querySelector('b') || n?.querySelector('span') || n;
        if (!n) return;
        n.removeAttribute('data-tip');
        if (n.dataset.cut && text && (!text.offsetWidth || text.scrollWidth>text.clientWidth)) n.setAttribute('title',n.dataset.cut); else n.removeAttribute('title');
      };
      strip.onclick=ev=>{
        const b=ev.target.closest('button');
        if (!b || !strip.contains(b) || !valid() || S.when?.saving) return;
        if (testing()) {
          if(b.dataset.strip==='stop-test'){
            if(trials.interrupt?.()){d.note='Stopping test…';paint();return;}
            trials.cancel();d.note='Test stopped. An in-flight call may still use quota.';paint();
          }
          return;
        }
        if (apps && b.dataset.workApp) return apps.click(b.dataset.workApp,view);
        const a=b.dataset.strip;
        if(a!=='home' && (edits?.click?.(a,view) || commit?.click?.(a,view) || improve?.click(a,view)))return;
        if(a==='undo-improve' && commit?.canUndo?.(view))return commit.undo(view);
        if (a==='build-return') return ui.backToBuild();
        if (a==='new') return fresh();
        if (a==='tasks') return ui.tasks();
        if (a==='library') return ui.recipes();
        if (a==='activity'||a==='refresh-activity') return monitor();
        if (a==='schedules'||a==='goals'||b.dataset.manager) {
          const section=b.dataset.manager || (a==='goals'?'loops':'routines');
          return ui.manage(section,b.dataset.record);
        }
        if (a==='etsy' && demo()) return fresh({aid:'orion',name:'Etsy design lab',tasks:[
          {aid:'orion',text:'Research Etsy trends for printable wall art.'},
          {aid:'luna',text:'Turn the findings into three designs.'}
        ]});
        if (a==='undo-grow' && receipt?.record.grow) {
          const st=floor().st, g=receipt.record.grow;
          const unchanged=JSON.stringify(st.roomById(g.id)?.rects)===JSON.stringify([g.rect]);
          const ok=unchanged && st.resizeRoom(g.id,g.before).ok;
          receipt.record.grow=null;
          receipt.message=ok?'Room restored. Your workflow is still in Work.':'Room changed. Check the layout in Build.';
          if (ok) ui.sync();
          return paint();
        }
        if (a==='scope') { allRooms=!allRooms; receipt=null; shelfSay(''); return paint(); }
        if (b.hasAttribute('data-recheck') && checking.has(b.dataset.recheck)) return checkReceipt(checking.get(b.dataset.recheck));
        if (a==='resolve' && receipt) return openSaved(receipt.key);
        if (b.hasAttribute('data-held')) return ui.details(b.dataset.held);
        if (b.hasAttribute('data-details')) return ui.details(b.dataset.details);
        if (b.hasAttribute('data-pending')) return openSaved(b.dataset.pending);
        if (b.hasAttribute('data-resume')) {
          const draft=loose(floor()).get(b.dataset.resume);
          return draft?resume(draft):paint();
        }
        if (a==='home') return home();
        if (a==='results') return ui.results(allRooms);
        if (b.hasAttribute('data-result')) {
          const j=S.jobs?.find(j=>j.id===b.dataset.result),l=j && lineOf(floor(),j.line);
          if (l) return loadLine(l,l.steps.length-1,true,j.id);
          if (j) return ui.details(j.id);
          return;
        }
        if (a==='undo-archive' && undoKey) { const id=undoKey; undoKey=''; return bringBack(id); }
        if (a==='undo-delete') return undelete();
        if (a==='archived') { shelf.open=!shelf.open; shelfSay(''); paint(); if(shelf.open) shown?.querySelector('.ws-old')?.scrollIntoView?.({block:'nearest'}); return ui.focus('[data-strip="archived"]'); }
        if (b.hasAttribute('data-bring')) { undoKey=''; shelfSay(''); shelf.gone=null; return bringBack(b.dataset.bring); }
        if (b.hasAttribute('data-doom')) return deleteOld(b.dataset.doom);
        if (b.hasAttribute('data-route')) {
          const l=lineOf(floor(),b.dataset.route), j=S.jobs?.find(j=>j.entry!=='steptest' && j.line===l?.key);
          if (l && matchKeys?.has(l.key)) {
            const hit=M.target([l],matchKeys.get(l.key));
            if (hit) return loadLine(l,hit.index,hit.result);
          }
          if (l?.route && j?.status==='delivered' && !drafts.has(l.key)) loadLine(l,l.steps.length-1,true,j.id); else loadLine(l);
          if (routeMode(l)==='past' && !d.dirty && unsent(l.key) && !running()) inbox();
          return;
        }
        if (!d) return;
        if (a==='repeat' || a==='templates' || a==='editor') {
          d.options=false; page=a==='editor'?'':a; paint(); return;
        }
        if (a==='recipes') return ui.recipes();
        if (a==='sample' || a==='brief' || a==='design') {
          const first=d.tasks[0].aid;
          const other=lead(d.room,[first]) || first;
          const two=a!=='sample';
          const tasks=[{aid:first,text:a==='sample'?'Draft a welcome email for Jo at Sunrise Bakery.':
            a==='brief'?'Find today’s most relevant AI news. Include dated source links.':'Research Etsy trends for printable wall art.'}];
          if (two) tasks.push({aid:other,text:a==='brief'?'Write a five-point briefing with links to the sources.':'Turn the findings into three designs.'});
          return fresh({room:d.room,aid:first,name:a==='brief'?'Daily AI briefing':two?'Etsy design lab':'Welcome email',tasks});
        }
        if (a==='goal') {
          const step=d.tasks[d.i];
          page=''; park(); paint();
          if (!step.text.trim()) return warn('Describe the goal in the step first.');
          return ui.goal({...step,workflow:d.name.trim() || M.description(d.tasks),index:d.i,
            previous:d.i && d.tasks[d.i-1].aid!==step.aid?name(d.tasks[d.i-1].aid):'',count:d.tasks.length});
        }
        if (a==='advanced' && d.locked && line()) return ui.advanced(line());
        if (a==='set-up' && ui.draftSteps && blank()) return setUp();
        if (a?.startsWith('ready:') && page==='templates' && !running()) return useReady(a.slice(6));
        if (a==='more-ready') { if (!ui.moreReadyMade()) warn('Couldn’t open Build. Press BUILD in the station and open Conveyors.'); return; }
        if (a==='undo-set-up' && d.setUp && !running()) return undoSetUp();
        if (a==='setup' && line() && !line().ready.ready && !running()) return setup(line());
        if (a==='automatic' && line() && !line().route) { page=''; paint(); if (!ui.automatic(line())) warn('Couldn’t open its Inbox in Build. Reopen the workflow and try again.'); return; }
        if (a==='archive' && reusable(line()) && !running()) return archive(d);
        if (a==='options') { d.options=!d.options; d.pick=false; return paint(); }
        if (a==='locate' && line()) {
          const l=line(); d.options=false;
          if (l.route && projection()) projection().focus(l,d.i); else ui.locateRoute(l);
          return paint();
        }
        if (a==='layout' && line()) {
          d.options=false;
          if (!ui.layout(line())) return warn('Couldn’t open this conveyor. Reopen the workflow and try again.');
          return paint();
        }
        if (b.hasAttribute('data-history')) return loadLine(line(),d.i,true,b.dataset.history);
        if(a==='inbox' && !running())return inbox();
        if(a==='change-agent'){ d.pick=!d.pick; paint();return; }
        if(a==='last-step'){
          const r=content().r, i=r?d.tasks.findIndex(t=>t.id===r.dockId && t.aid===r.agentId):-1;
          if(i>=0)select(i,false,r.runId);
          return;
        }
        if(a==='source'){d.showTest=!d.showTest;d.received=false;return paint();}
        if(a==='rest' || a==='go-rest'){
          const sample=trials?.sample(d);
          if(!sample || !resumeTest(sample) || !canImprove(d))return;
          if(a==='go-rest'&&d.testTo==='rest')return trials.run(d,sample.body.inbox,d.tasks.length-1,d.i+1);
          d.testTo='rest';return paint();
        }
        if(a==='skip-test'){d.testTo=null;return paint();}
        if(a==='test-here'||a==='go-test'||a==='go-live'){
          if(!trials||!canImprove(d)||d.locked||demo())return;
          if(versions(held()).length){inbox();return warn(CHOOSE);}
          const input=reviewedInput(inboxText());
          if(input.over||!input.text||(d.requireInput&&!inboxText().trim())){
            inbox();return warn(input.over?'Shorten the Inbox text.':ADD_TEXT);
          }
          if(a==='go-live'&&d.testTo===d.i)return testLive(input.text);
          if(a==='go-test'&&d.testTo===d.i)return trials.run(d,input.text,d.i);
          d.testTo=d.i;d.pick=false;return paint();
        }
        if (b.hasAttribute('data-pos')) {
          const i=+b.dataset.pos;
          if (i!==d.i || d.mode==='final' || d.mode==='inbox' || running() || d.locked) return select(i);
          d.pick=!d.pick;
          paint();
          return ui.focus(d.pick?'.ws-pick [aria-pressed="true"]':'.ws-tile[aria-pressed="true"]');
        }
        if (a==='final') { d.follow=false;d.showTest=false;d.testTo=null; d.attempt=null; d.i=d.tasks.length-1; if(line()?.route) projection()?.track(line(),d.i); d.mode='final'; d.expanded=d.pick=false; return paint(); }
        if (a==='stop') {
          const key=d.key,out=pending(key),live=manual(key);
          if (out) return ui.stop(key,out.jobId);
          if (live?.id && (live.id===d.job?.id || live.id===d.activeId)) return ui.stop(key,live.id);
          return started()?ui.stopStarted(started()):ui.refresh();
        }
        if (a==='details' && (content().sample?.job || d.job)) return ui.details((content().sample?.job || d.job).id);
        if (a==='step' || a==='instructions') {
          d.follow=d.pick=d.expanded=false; d.mode=a;d.emptyOutput=a==='step';d.testTo=null;
          paint();return ui.focus('#ws-show-'+a);
        }
        if (a==='expand') { d.follow=false; d.pick=false; d.expanded=!d.expanded; return paint(); }
        if (a==='copy-received') {const s=d.showTest&&d.rehearsal?.[d.i];return WorkHome.copy(s?.hop?.input||s?.body?.received||content().data?.input||'',b);}
        if (a==='run-again') return again();
        if (a==='retry') { const v=content(); if (v.r) { delete d.read[v.r.runId];readAttempt(v.r,v.sample);paint(); } return; }
        if (a==='copy') return WorkHome.copy(content().text,b);
        if (running()) return;
        if (a==='discard') {
          const k=d.key, id=d.pendingId, i=d.i;
          if (!k && !id) inboxes.delete(d.slot);
          drop(d); d.dirty=false; d=null;
          // Words for a schedule's request go along only when this window showed them, and no other version of these steps is left
          // and no schedule waits for its review: those have their own use for them.
          if(k && ![...drafts.values()].some(v=>v.key===k) && !ui.waits?.(lineOf(floor(),k))) asks?.forget(k);
          return k?loadLine(lineOf(floor(),k),i):id?openSaved(id):home();
        }
        if (a==='add' && !d.locked && d.tasks.length<6) {
          d.tasks.push({aid:lead(d.room,d.tasks.map(t=>t.aid),d.tasks[d.i].aid) || lead(d.room),text:''});
          changed(); return select(d.tasks.length-1,true);
        }
        if (a==='remove' && d.tasks.length>1 && (auto() || !d.tasks[d.i].id)) {
          d.tasks.splice(d.i,1); changed(); return select(Math.max(0,d.i-1));
        }
        if (b.hasAttribute('data-assign-strip') && d.pick && d.locked) {
          if (d.dirty || d.tasks[d.i].aid || !line() || !ui.assign?.(d.tasks[d.i].id,b.dataset.assignStrip)) return paint();
          loadLine(line(),d.i);
          return line() && !line().ready.ready && missing(line()).at!=null?setup(line()):ui.focus('.ws-tile[aria-pressed="true"]');
        }
        if (b.hasAttribute('data-assign-strip') && d.pick && !d.locked) {
          const aid=b.dataset.assignStrip;
          if (aid===d.tasks[d.i].aid) { d.pick=false; paint(); return ui.focus('#ws-purpose'); }
          if (!d.i && !d.pinned && !d.key) d.room=RoomScope.roomOfAgent(aid)||d.room;
          d.tasks[d.i].aid=aid; changed(); return select(d.i);
        }
        if (a==='floor-preview') return floorPreview(true);
        if (a==='floor-back' && floorReview) return leaveFloor();
        if (a==='floor-off' && floorReview) return floorPreview(false);
        if (a==='floor-confirm' && floorReview) return confirmFloor();
        if (a==='floor-skip' && floorReview) {leaveFloor();if(!reusable(line()) || d.dirty) return saveOnly();return;}
        if (a==='save') return saveOnly();
        if (a==='place' && d.pendingId) return saveOnly(true);
        if (a==='run') return run();
        if(a==='reuse-input' && held() && !inboxText() && lastInput()){
          trials?.reset(d);Object.assign(held(),{text:lastInput(),typed:true});paint();return ui.focus('#ws-run-input');
        }
        if (a==='inbox-mine' || a==='inbox-all' || /^inbox-use:/.test(a)) return chooseText(a);
        if (a==='cancel-run') { inboxes.delete(d.slot);trials?.reset(d);return select(d.i); }
        if (a==='start-run') return run(true);
        if (a==='place-desk' || a==='build-desk') return placeDesk(b.dataset);
        if (a==='home-bay') return chooseHome(b);
        if (a==='manage') { page=''; paint(); return ui.manage('routines',ui.routine(line())?.id); }
        if (a==='time') {
          page='';
          const error=M.validate(d,env());
          if (error) return warn(error);
          if (homeIssue(floor().st)) return warn(needsDesk());
          return ui.beginTime(d);
        }
        if (b.dataset.act==='save-time') {
          const w=S.when; if (!w?.strip || !w.valid || !w.cron || demo()) return;
          const l=save(); if (!l) return;
          return ui.saveTime(w,l);
        }
        if (b.dataset.act==='cancel-time') { S.when=null; paint(); }
      };
    }
    return { home,land,monitor,fresh,loadLine,machine,chooseRoutes,html,wire,park,roomChanged,placed,finish,lost,reconcile,tick,
      returned() {
        if (!current()) return;
        if (page==='activity') return monitor();
        if (!d) ui.refresh();
        else if (d.again && !running()) backTo(d);
        ui.poll(); paint();
      },
      close(){request++;park();d=null;projection()?.clear();}, current, watching:()=>current() && (d?.job?.status==='running' || !!waitingForApp()),
      // The page a person is on. A refresh leaves it the same.
      at:()=>[d?d.slot:allRooms||scope(),d?.i,d?.mode,d?.expanded].join(),
      showing:(id,run)=>d?.job?.id===id && !!(!run || content().r?.runId===run ||
        (d.attempt===run && !content().r) || (content().finalResult && d.job.runs?.[0]?.runId===run)),
      editing:key=>d?.key===key && d.dirty,
      // A job's own page has no editor and no Inbox for a workflow made here. It opens them in Work.
      edit(l,i) {
        loadLine(l,i);
        if (!current() || d?.key!==l.key) return;
        d.mode='instructions'; paint();
      },
      // Given words fill an empty Inbox. They never replace what is typed in it.
      write(l,text='') {
        const there=inboxes.get(l.key), typed=there?.text.trim();
        if (text && (typed && typed!==text.trim() || versions(there).length)) return false;
        loadLine(l);
        if (!current() || d?.key!==l.key) return true;
        if (!demo()) inbox();
        if (text && !demo()) { Object.assign(held(),{text,typed:true}); paint(); }
        return true;
      },
      resultOnScreen:()=>d?.job && !d.dirty && ['step','final'].includes(d.mode) && content().finalResult ? d.job : null,
      hasDraft:key=>drafts.has(key), attached:key=>current() && d?.key===key };
  }
  return { create };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = WorkflowStrip;
