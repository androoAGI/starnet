/* WORK and every machine share this controller and the registered Work
   window. The station is authoritative for saved steps, the job for attempts. */
const WorkflowStrip = (() => {
  'use strict';
  const M = StripModel;
  function create(ui) {
    const { S, esc, thumb, name, floor, get, open, paint, schedule, lineOf, env, demo } = ui;
    let d = null, seq = 0, oldRoom = null;
    const drafts = new Map(), checking = new Map();
    let draftNo=0, allRooms=false, receipt=null;
    const rooms = () => RoomScope.rooms();
    const room = () => RoomScope.activeRoomObj();
    const scope = () => room()?.id || '';
    const current = () => S.view === 'strip' && ui.alive();
    const line = () => d?.key && lineOf(floor(),d.key);
    const running = () => !!(d?.key && (S.out?.line === d.key || d.activeId || d.job?.status === 'running' ||
      S.jobs?.some(j=>j.line === d.key && j.status === 'running')));
    const btn = (act,label,cls='',disabled=false) => '<button type="button" class="'+cls+'" data-strip="'+act+'"'+(disabled?' disabled':'')+'>'+label+'</button>';
    const compact = t => String(t || '').replace(/\s+/g,' ').trim();
    const title = l => l.name || 'Workflow';
    const start = l => l ? (ui.starts(l) || 'Checking…').replace(/^by hand only$/, 'Manual').replace(/^by hand · /,'') : 'Manual';
    const face = (a,w=27) => thumb(a,w,Math.round(w*1.23),'ws-face');
    const warn = s => { d.note = s; d.bad = true; paint(); };
    function park() {
      if (d && d.dirty) drafts.set(d.slot,d);
      seq++;
    }
    function present(next, from) {
      if (S.when?.saving) return;
      park();
      if (next) receipt=null;
      d = next; oldRoom = scope();
      open({view:'strip',line:d?.key || null,job:null,step:null,msg:null,fix:null,scrollTo:'.ws-strip'},from);
      if (d?.key && line()) ui.locate(line());
    }
    function home() {
      if (S.when?.saving) return;
      allRooms=false;
      present(null);
      ui.refresh();
    }
    function base(r, key) {
      return { key,room:r,name:'',i:0,tasks:[],slot:key || 'draft-'+(++draftNo),dirty:false,read:{},pinned:!!scope(),mode:'step',job:null,note:'',bad:false,follow:false };
    }
    function lead(r,exclude=[]) {
      const roster = ui.crew().filter(a => !exclude.includes(a.id));
      const locals = rooms().find(v=>v.id===r)?.crewIds || [];
      return (roster.find(a=>locals.includes(a.id) && a.id!=='agent') || roster.find(a=>a.id!=='agent') || roster[0])?.id || '';
    }
    function fresh(opts={},from) {
      const r = opts.room || scope() || RoomScope.roomOfAgent(opts.aid || lead('')) || rooms()[0]?.id;
      const draft = base(r,null);
      // A new task never replaces another draft or inherits its room.
      draft.tasks = [{aid:opts.aid || lead(r),text:opts.text || ''}];
      draft.name = opts.name || '';
      draft.dirty = !!opts.text;
      draft.example = opts.example;
      draft.pinned = !!(scope() || opts.room);
      draft.pick = !opts.aid;
      present(draft,from);
      ui.focus('#ws-purpose');
    }
    function loadLine(l, index, result=false, id) {
      if (!l || S.when?.saving) return;
      const old = d?.key === l.key && (d.dirty || d.version===M.sig(l)) ? d : drafts.get(l.key);
      const next = old || Object.assign(base(l.roomId,l.key),{tasks:M.tasksOf(l),name:title(l),version:M.sig(l)});
      next.i = Math.max(0,Math.min(index || 0,next.tasks.length-1));
      next.pick = false; next.follow = false; next.history = !!id; next.options=false;
      next.mode = result ? 'final' : 'step';
      next.editing = next.expanded = false;
      next.attempt = null;
      if (!next.dirty && !running()) { next.job=null; next.read={}; next.bad=false; next.note=''; }
      present(next);
      if (id) readJob(id);
      else if (!running() || !d.job) latest();
    }
    function machine(prop) {
      if (S.when?.saving) return true;
      const hit = M.target(floor()?.lines || [],prop);
      if (!hit) return false;
      loadLine(hit.line,hit.index,hit.result);
      return true;
    }
    function roomChanged() {
      if (!current() || S.when?.saving || oldRoom === scope()) return;
      receipt=null;
      if (d && d.room === scope()) { oldRoom=scope(); return; }
      home();
    }
    async function latest() {
      const draft = d, token = ++seq;
      if (!draft?.key) return;
      if (S.out?.line === draft.key) {
        if (S.out.jobId) { d.activeId=S.out.jobId; readJob(S.out.jobId); }
        return;
      }
      const res = await get('/api/line-jobs?line='+encodeURIComponent(draft.key)+'&limit=1').catch(()=>null);
      if (token!==seq || d!==draft || !current()) return;
      const job = res?.j?.jobs?.[0];
      if (res?.status!==200 || !Array.isArray(res?.j?.jobs)) return warn('Couldn’t read the last job. Reopen this workflow to retry.');
      if (job?.id && job.line === draft.key) readJob(job.id);
    }
    async function readJob(id) {
      const draft = d, token = ++seq;
      const job = await ui.loadJob(id);
      if (!current() || seq !== token || d !== draft) return;
      if (!job || job.line !== draft.key || job.id !== id) {
        draft.job=null; draft.activeId=null;
        return warn('Couldn’t verify this job. Check its history.');
      }
      const settled = job.status !== 'running' && (d.activeId === id || (d.job?.id === id && d.job.status === 'running'));
      d.job = job;
      if (settled) {
        d.activeId = null;
        ui.refresh();
        if (job.entry === 'schedule' || job.entry === 'manual') ui.poll();
      }
      if (job.status !== 'running' && d.follow) {
        d.follow = false;
        if (job.status === 'delivered') { d.i = d.tasks.length-1; d.mode = 'final'; }
      }
      schedule();
    }
    function placed(p) {
      // A routine ID also identifies past and future runs. Follow only the
      // specific job on this crate, leaving edits and historical views alone.
      if (p?.kind==='cron' && p.jobId && current() && d?.key && p.lineId===d.key &&
          !S.when && !S.out && !d.dirty && !d.editing && !d.history && !d.activeId &&
          d.job?.id!==p.jobId && d.job?.status!=='running') {
        Object.assign(d, {activeId:p.jobId, follow:true, job:null, read:{}, i:0, mode:'step',
          expanded:false, pick:false, options:false, attempt:null, note:'', bad:false});
        S.msg=null;
        schedule();
        readJob(p.jobId);
        return;
      }
      if (S.out && p?.kind==='sample' && p.lineId===S.out.line && p.jobId) S.out.jobId=p.jobId;
      if (current() && d?.key && p?.kind==='sample' && p.lineId===d.key && p.jobId && S.out?.line===d.key) {
        d.activeId=p.jobId; readJob(p.jobId);
      }
    }
    function finish(key,id) {
      if (!current() || d?.key!==key) return;
      d.activeId=null;
      if (id) readJob(id);
      else { d.follow=false; schedule(); }
    }
    function tick() {
      if (!current() || !d?.key) return;
      const l = line();
      if (!l) return;
      const live = ui.live(l);
      if (d.follow && live.id) {
        const index = d.tasks.findIndex(s=>s.id===live.id);
        if (index>=0 && index!==d.i) { d.i=index; schedule(); }
      }
      const id = d.activeId || (d.job?.status==='running' && d.job.id);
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
        .filter((r,i,all)=>r.dockId===step.id && r.runId && all.findIndex(a=>a.runId===r.runId)===i);
    }
    function status(t,l) {
      if (d.pendingId && !d.dirty) return checking.has(d.pendingId)?'Check save':'Saved';
      if (d.dirty || !d.key) return t.text.trim() ? 'Draft' : '';
      if (l && running() && ui.live(l).id === t.id) return '● Working';
      const r = attempts(t)[0];
      if (!r) return running() ? 'Waiting' : '';
      const rec = d.read[r.runId];
      const ms = (r.endedAt || rec?.end) - (r.at || rec?.start);
      const elapsed = Number.isFinite(ms) && ms>=0 ? ' · '+Math.max(1,Math.round(ms/1000))+'s' : '';
      if (r.state === 'running') return '● Working';
      if (r.state && r.state!=='done') return r.state;
      return (r.reason || r.outcome) && RunOutcome.ofRow(r).ok ? '✓ Done'+elapsed : r.reason || r.outcome || 'Recorded';
    }
    async function readAttempt(r) {
      const draft=d, job=d.job, stream=job?.streamId;
      if (!r?.runId || !r.agentId || !stream || r.state==='running') return;
      const id=r.runId, enc=encodeURIComponent;
      if (d.read[id]) return;
      d.read[id]={loading:true};
      const q='agent='+enc(r.agentId)+'&runId='+enc(id);
      const [tx,runs] = await Promise.all([get('/api/transcript?stream='+enc(stream)+'&'+q+'&limit=500').catch(()=>null),
        get('/api/runs?'+q).catch(()=>null)]);
      if (d!==draft || d.job?.id!==job.id) { delete draft.read[id]; return; }
      const turns=(tx?.status===200 && tx.j?.turns || []).filter(m=>m.sourceRunId===id &&
        (!m.streamId || m.streamId===stream) && (!m.agentId || m.agentId===r.agentId) && typeof m.content==='string');
      const hits=(runs?.status===200 && runs.j?.runs || []).filter(a=>a.runId===id && a.agentId===r.agentId &&
        a.streamId===stream && a.dockId===r.dockId && a.lineId===job.line);
      const row=hits.length===1 ? hits[0] : null;
      const reply=turns.filter(m=>m.role==='assistant' && !m.error && !m.stopped && m.content.trim() && m.content.trim()!=='[SILENT]').at(-1);
      const prompt=turns.find(m=>m.role==='user')?.content || '';
      const input=Pipeline.receivedText(prompt);
      const output=reply?.content || row?.deliveryText || '';
      d.read[id]={input,output, web:!!(row && ui.evidence(row)?.web), files:Array.isArray(row?.artifacts)?row.artifacts:[],root:row?.projectRoot,start:row?.startedAt || row?.ts,end:row?.endedAt};
      if (current()) schedule();
    }
    function openSaved(id) {
      const row=M.pending(floor().st).find(p=>p.id===id);
      if (!row) return home();
      const draft=Object.assign(base(row.room,null),{
        name:row.name,slot:id,pendingId:id,pendingVersion:JSON.stringify(row),pinned:true,
        tasks:row.tasks.map(t=>({...t})),pick:false
      });
      draft.space=M.spaceFor(draft,floor().st,env());
      present(draft);
    }
    const roomName = id => rooms().find(r=>r.id===id)?.name || 'Choose room';
    function directory(f) {
      const roomId=allRooms?'':scope();
      const rows=[];
      const show=receipt || Array.from(checking.values()).reverse().find(o=>!roomId || o.room===roomId);
      const add=(key,r,title,tasks,status,timing,action)=>{
        if (roomId && r!==roomId) return;
        const route=tasks.map(t=>t.aid?name(t.aid):'Choose agent').join(' → ');
        const recent=show?.key===key;
        const flag=checking.has(key) ? (checking.get(key).state==='saving'?'Saving…':'Check save') : status;
        rows.push({recent, html:'<button type="button" '+action+'="'+esc(key)+'"'+(recent?' class="ws-recent"':'')+'>'+
          face(tasks[0]?.aid)+'<span><b>'+esc(title)+'</b><small>'+esc(route)+'</small></span>'+
          '<span>'+esc(r?roomName(r):'Multiple rooms')+(timing?'<small>'+esc(timing)+'</small>':'')+'</span>'+
          '<span>'+esc(flag)+' ›</span></button>'});
      };
      for (const [slot,v] of drafts) {
        if (!v.key) add(slot,v.room,v.name.trim() || M.description(v.tasks),v.tasks,'Unsaved','', 'data-resume');
      }
      for (const row of M.pending(f.st)) {
        if (!drafts.has(row.id)) add(row.id,row.room,row.name,row.tasks,'Needs placement','', 'data-pending');
      }
      for (const l of f.lines.slice().reverse()) {
        const j=S.jobs?.find(j=>j.line===l.key);
        const status=drafts.has(l.key)?'Unsaved changes':j?.status || 'Saved';
        add(l.key,l.roomId,title(l),M.tasksOf(l),status,start(l),'data-route');
      }
      rows.sort((a,b)=>Number(b.recent)-Number(a.recent));
      const held=ui.held?.(f)||[];
      const filter=scope()?btn('scope',allRooms?'This room':'All rooms'):'';
      const head='<div class="ws-toolbar"><strong>'+esc(roomId?roomName(roomId):'All rooms')+'</strong>'+filter+
        btn('results','Results')+btn('new','+ New workflow','ws-primary')+'</div>';
      const notice=rows[0]?.recent ? '<div role="status" class="ws-receipt'+(show.state==='failed'?' ws-warn':'')+'">'+
        '<span>'+esc(show.message)+'</span>'+(show.state==='failed'?'<button data-recheck="'+esc(show.key)+'">Check again</button>':
          show.state==='confirmed' && show.record.row?btn('resolve','Place workflow ›'):'')+'</div>' : '';
      return head+notice+'<div class="ws-list">'+held.map(j=>'<button class="ws-held" data-held="'+esc(j.id)+'">Review pending job · '+esc(j.name || 'Removed workflow')+' ›</button>').join('')+
        (rows.map(r=>r.html).join('') || '<div class="ws-empty"><b>'+ (roomId?'No workflows here yet':'Give your crew a job')+'</b>'+
          (roomId?'Choose All rooms to find your other workflows.':'Choose an agent, tell them what to do, then add another step if you need one.')+'</div>')+'</div>';
    }
    function options(l) {
      const history=(S.jobs||[]).filter(j=>j.line===l.key);
      return '<div class="ws-options"><div class="ws-actions">'+btn('options','‹ Steps')+
        btn('locate','Show in room')+btn('layout','Edit conveyor in Build')+'</div>'+
        '<b>Run history</b><div class="ws-history">'+history.map(j=>{
          const date=j.startedAt?new Date(j.startedAt).toLocaleString():'';
          return '<button data-history="'+esc(j.id)+'">'+esc(date)+' · '+esc(j.status)+' ›</button>';
        }).join('')+(history.length?'':S.jobsErr?'Couldn’t load runs.':'No recent runs.')+'</div></div>';
    }
    function cards(l) {
      const live=running(), selected=d.mode!=='final';
      return '<div class="ws-track">'+d.tasks.map((t,i)=>{
        const label=status(t,l), [state,time]=label.split(' · ');
        return '<button type="button" class="ws-tile'+(label.includes('Working')?' ws-active':'')+'" data-pos="'+i+'" aria-pressed="'+
          (i===d.i && selected)+'">'+face(t.aid,25)+'<span class="ws-summary"><b>'+(i+1)+' · '+esc(name(t.aid))+'</b><span class="ws-description">'+esc(compact(t.text)||'Add a purpose')+
          '</span></span>'+'<small>'+esc(state)+(time?'<span> · '+esc(time)+'</span>':'')+'</small>'+'</button>';
      }).join('<b class="ws-link" aria-hidden="true">→</b>')+
        (d.job && !d.dirty ? btn('final','Result',selected?'':'ws-on'):'')+
        (!live && !d.locked && d.tasks.length<6 ? btn('add','+ Add step','ws-add'):'')+'</div>';
    }
    function content() {
      const j=d.job, t=d.tasks[d.i];
      if (!j || d.dirty) return {};
      if (d.mode==='final') {
        const text=j.status==='delivered' && !j.unapproved && !j.continuation ? ui.plain(j.output) : '';
        const r=text && j.runs?.[0];
        return {label:'Result',text,data:r && d.read[r.runId],final:r,empty:j.status==='running'?'Still working…':j.status==='held'||j.unapproved?'Needs review. Open details.':
          j.error || 'No confirmed result. Open details for this job.'};
      }
      const all=attempts(t);
      const r=all.find(a=>a.runId===d.attempt)||all[0];
      if (!r) return {empty:j.status==='running'?'Waiting for this step.':'No recorded attempt for this step.'};
      const data=d.read[r.runId], input=d.mode==='input';
      const text=(input?data?.input:data?.output)||'';
      return {r,all,data,text,label:input?'Received':'Output',empty:r.state==='running'?'Working…':!data||data.loading?'Reading this step…':
        'No recorded '+(input?'input':'reply')+' for this attempt.'};
    }
    function output() {
      const v=content(), r=v.r, fs=d.mode==='input'?[]:v.data?.files||[];
      const author=r && r.agentId ? ' · '+name(r.agentId) : '';
      return '<div class="ws-output"><div class="ws-actions"><b>'+esc(v.label || 'Output')+'<span class="ws-author">'+esc(author)+'</span>'+'</b>'
        +(v.all?.length>1?'<select aria-label="Attempt" id="ws-attempt">'+v.all.map((a,i)=>'<option value="'+esc(a.runId)+'"'+(a===r?' selected':'')+'>Attempt '+(v.all.length-i)+'</option>').join('')+'</select>':'')
        +(r?btn('switch',d.mode==='input'?'Output':'Received'):'')
        +(v.text?btn('copy','Copy')+btn('expand',d.expanded?'Back':'Open'):r && v.data && !v.data.loading ? btn('retry','Retry'):'')
        +'</div>'
        +'<div class="ws-value" tabindex="0">'+esc(v.text || v.empty || '')+'</div>'
        +(fs.length?'<div class="ws-files">'+fs.map((f,i)=>'<a href="#" data-file-index="'+i+'">'+esc(f.path || f.rel || f.name || 'File')+'</a>').join('')+'</div>':'')+'</div>';
    }
    function needsWeb() {
      const st=floor()?.st;
      if (!st || !d) return -1;
      return d.tasks.findIndex(t=>{
        if (!ui.web(t.text)) return false;
        return t.id ? !st.bayObjects(t.aid,t.id).includes('dish') :
          !st.props().some(p=>st.capForProp(p.t)==='dish' && st.roomAt(p.x,p.y)===d.room);
      });
    }
    function roomBox() {
      if (d.key) return '<span class="ws-room">'+esc(rooms().find(r=>r.id===d.room)?.name || 'Room')+'</span>';
      const missing=!rooms().some(r=>r.id===d.room);
      return '<select aria-label="Workflow room" id="ws-room">'+(missing?'<option value="">Choose room</option>':'')+rooms().map(r=>'<option value="'+esc(r.id)+'"'+(r.id===d.room?' selected':'')+'>'+esc(r.name)+'</option>').join('')+'</select>';
    }
    function editor(t, live) {
      const picking=d.pick && !live && !d.locked;
      const choices=picking ? '<div class="ws-pick" role="group" aria-label="Who should do step '+(d.i+1)+'?">'+ui.crew().map(a=>
        '<button type="button" data-assign-strip="'+esc(a.id)+'" aria-pressed="'+(t.aid===a.id)+'">'+face(a.id,22)+esc(name(a.id))+'</button>').join('')+'</div>' : '';
      const editing=!live && !d.locked && (picking || d.editing || d.dirty || !d.key);
      const result=!!d.job && !d.dirty && !editing;
      const missing=needsWeb();
      return '<div class="ws-bottom'+(missing>=0?' ws-with-need':'')+(result?' ws-split':'')+'"><div class="ws-purpose">'+(choices || '<div class="ws-actions"><b class="ws-step-label">Step '+(d.i+1)+' · '+esc(name(t.aid))+'</b>'+
        (!live && !d.locked ? btn('choose','Change agent')+(editing?'':btn('edit','Edit purpose'))+
          (d.tasks.length>1 && !t.id ? btn('remove','Remove'):''):'')+
        '</div>')
        +(editing?'<textarea aria-label="Step purpose" id="ws-purpose" rows="2" maxlength="2000" placeholder="What should '+esc(name(t.aid))+' do?">'+esc(t.text)+'</textarea>'
          :'<div class="ws-value" tabindex="0">'+esc(t.text || 'No saved purpose')+'</div>')
        +(!live && !d.locked && !d.pendingId && missing>=0?'<div class="ws-need">Step '+(missing+1)+' needs web access. '+btn('dish',d.key?'+ Place Web dish':'Save & place Web dish')+'</div>':'')
        +(d.example && !t.id && !d.i?'<details><summary>Original reply · for reference only</summary>'+esc(d.example)+'</details>':'')+
        '</div>'+(result?output():'')+'</div>';
    }
    function offlineOnly(text) {
      return !!(demo() && text.trim() && !ui.canDemo(text));
    }
    function html(f) {
      if (!d) return '<section class="ws-strip">'+directory(f)+'</section>';
      const l=lineOf(f,d.key), live=running(), t=d.tasks[d.i];
      if (!t || d.key && !l) return '<section class="ws-strip">'+btn('home','‹ Workflows')+' This workflow is no longer on the floor.</section>';
      d.locked=!!l && !M.simple(l);
      const timing=S.when?.strip;
      const change=(!live && !d.locked && !timing);
      const routine=l && ui.routine(l), preview=offlineOnly(d.tasks[0].text);
      const plan=!!d.pendingId && !d.dirty;
      const header='<div class="ws-toolbar">'+btn('home','‹ Workflows','',!!S.when?.saving)+roomBox()+
        '<input id="ws-name" aria-label="Workflow name" maxlength="48" placeholder="'+esc(M.description(d.tasks))+'" value="'+esc(d.name)+'"'+(change?'':' readonly')+'>'
        +(timing?'':(live?(S.out?.line===d.key?btn('stop',S.out.stopping?'Stopping…':'Stop','',S.out.phase!=='run'||S.out.stopping):
          '<span>In progress</span>'):
          (d.locked ? btn('advanced','Route settings ›') : plan? (d.space?btn('place',d.space.rect?'Expand & place':'Place conveyor','ws-primary'):'') :
          btn(routine?'manage':'time',esc(start(l))+(routine?' ›':' ▾'),'ws-clock')+(!d.key || d.dirty || d.editing?btn('save','Save'):'')+
          btn('run',preview?'Offline only':demo()?'▶ Run sample':'▶ Run','ws-primary',preview || !!S.out || !!ui.runningJob()))))+'</div>';
      const webRecord=d.job && !d.dirty && !live && ui.web(d.job.text || '') && attempts(d.tasks[0])[0];
      const proof=webRecord && d.read[webRecord.runId];
      const webNote=webRecord && !demo() ? !proof || proof.loading ? 'Checking web activity…' :
        proof.web ? 'Web results recorded.' : 'No web results verified. Check access before relying on this answer.' : '';
      const note=d.bad?d.note:plan?(checking.has(d.pendingId)?'Save unconfirmed. Return to Workflows to check again.':
        d.space?.rect?'Expand this room by '+d.space.n+' tile'+(d.space.n===1?'':'s')+' or pick another room above.':
        d.space?'A conveyor fits here.':'Choose another room above to place this workflow.'):
        S.msg?.text || d.note || webNote || (live ? ui.live(l).text : preview?'You can save this workflow. Running it needs a connected model.':demo()?'Offline preview · Sample jobs only':
        d.dirty && l ? (routine ? 'Changes affect future runs. Check the saved schedule and its request in Schedules.' :
        'Saving changes affects future runs.') : 'Runs may use model credits.');
      if (d.options && l && !live) return '<section class="ws-strip">'+options(l)+'</section>';
      return '<section class="ws-strip'+(timing?' ws-scheduling':'')+'">'+header+
        (d.bad?'<div role="alert" class="ws-receipt ws-warn">'+esc(note)+'</div>':'')+
        (timing?'<div class="ws-timer">'+ui.clockHTML(S.when)+'</div>':
          d.expanded?output(): cards(l) + (d.mode==='final' && d.job && !d.dirty?output():editor(t,live)))
        +'<footer><span role="status" class="'+(d.bad || S.msg?.bad || (webNote && !proof?.web)?'ws-warn':'')+'">'+(d.bad?'':esc(note))+'</span>'
        +(demo() && !timing && !d.key && !d.tasks[0]?.text && !d.i?btn('fill','Use sample task'):'')
        +(!timing && d.job && !d.dirty?btn('details','Job details ›'):'')
        +(timing || live || plan?'':(d.dirty || !d.key?btn('discard',d.pendingId?'Undo changes':'Discard draft'):btn('options','Layout & history')))+'</footer></section>';
    }
    function changed() {
      d.dirty=true; d.bad=false; d.note=''; S.msg=null; d.mode='step'; d.expanded=false; d.options=false;
    }
    function select(i, pick=false) {
      d.i=i; d.mode='step'; d.expanded=false; d.attempt=null; d.follow=false;
      d.pick=pick; d.editing=false; paint();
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
        info.record.row?'✓ Saved in Work. Choose space for the conveyor.':
        '✓ Saved in '+roomName(info.room)+'. Nothing was run.';
      if (current()) schedule();
    }
    function saved(key,record,roomId) {
      receipt={key,record,room:roomId,state:'saving',message:'Saving to Work…'};
      checking.set(key,receipt);
      drafts.delete(d.slot);
      d.dirty=false;
      allRooms=!!scope() && scope()!==roomId;
      present(null);
      ui.refresh();
      checkReceipt(receipt);
    }
    function saveOnly(expand=false) {
      if (running() || d.locked || ui.building()) return warn('Finish editing the room or wait for the current run.');
      const error=M.validate(d,env());
      if (error) {
        const i=d.tasks.findIndex(t=>!t.text.trim() || !ui.crew().some(a=>a.id===t.aid));
        if (i>=0) select(i,true);
        return warn('Not saved. '+error);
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
    function save(expand=false, explicit=false) {
      if (running() || d.locked || ui.building()) { warn('Finish editing the room or wait for the current run.'); return null; }
      if (d.key && !d.dirty) {
        const l=line();
        if (!l || M.sig(l)!==d.version) { warn('This workflow changed. Reopen it to review the steps.'); return null; }
        if (!l.ready?.ready) { warn('Check the connections with Edit conveyor in Build.'); return null; }
        return l;
      }
      const draft=d, f=floor(), existing=line(), same=existing && M.verify(existing,d.room,d.tasks);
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
      drafts.delete(draft.slot);
      Object.assign(draft,{key:l.key,slot:l.key,pendingId:null,pendingVersion:null,space:null,tasks:M.tasksOf(l),version:M.sig(l),name:title(l),dirty:false,pick:false,
        editing:false,job:same?draft.job:null,activeId:null,note:'',bad:false});
      S.line=l.key; ui.sync(); ui.poll();
      return l;
    }
    function run() {
      if (S.out || ui.runningJob() || running()) return;
      const text=d.tasks[0].text.trim();
      if (!text) { warn('Give the first step a purpose.'); return; }
      if (demo() && !ui.canDemo(text)) return warn('Offline preview. Try “Draft a welcome email for Jo at Sunrise Bakery.”');
      const web=needsWeb();
      if (web>=0) { select(web); warn('Place a Web dish before running this task.'); return; }
      const l=save(); if (!l) return;
      d.job=null; d.history=false; d.read={}; d.i=0; d.mode='step'; d.follow=true; d.note=''; d.expanded=d.pick=d.editing=false;
      seq++; ui.send(l,text);
    }
    let measure, cardWidths;
    function describe(label, task) {
      const full = compact(task.text) || 'Add a purpose';
      const tile = label.closest('[data-pos]');
      const width = label.clientWidth;
      tile.title = full;
      tile.setAttribute('aria-label', [tile.querySelector('b').textContent, full, tile.querySelector('small').textContent].join(' ').trim());
      if (!width) { label.textContent = full; return; }
      measure ||= document.createElement('canvas').getContext('2d');
      const style = getComputedStyle(label);
      measure.font = style.fontWeight+' '+style.fontSize+' '+style.fontFamily;
      const tracking = parseFloat(style.letterSpacing) || 0;
      label.textContent = RoomScope.fitLabel(full, text =>
        measure.measureText(text).width + tracking * text.length <= width - 1);
    }
    function wire(body) {
      cardWidths?.disconnect();
      const strip=body.querySelector('.ws-strip');
      if (!strip) return;
      const on=(q,fn)=>{const n=strip.querySelector(q); if(n)n.oninput=()=>fn(n);};
      const view=d;
      const valid=()=>current() && d===view && strip.isConnected;
      if (d) {
        const rail=strip.querySelector('.ws-track'), card=strip.querySelector('[data-pos="'+d.i+'"]');
        if (rail && typeof ResizeObserver !== 'undefined') {
          cardWidths = new ResizeObserver(entries => {
            if (!valid()) return;
            for (const {target} of entries) describe(target, view.tasks[Number(target.closest('[data-pos]').dataset.pos)]);
          });
          rail.querySelectorAll('.ws-description').forEach(label=>cardWidths.observe(label));
        }
        if (rail && card && card.offsetLeft+card.offsetWidth>rail.clientWidth) rail.scrollLeft=card.offsetLeft-8;
        const t=d.tasks[d.i];
        on('#ws-purpose',n=>{
          const webWas=ui.web(t.text), wasOffline=offlineOnly(t.text), pristine=!d.dirty;
          t.text=n.value; changed();
          const label=strip.querySelector('[data-pos="'+d.i+'"] .ws-description');
          strip.querySelector('#ws-name').placeholder=M.description(d.tasks);
          const sample=strip.querySelector('[data-strip="fill"]');
          if (sample) sample.hidden=!!t.text;
          const hint=strip.querySelector('[data-pos="'+d.i+'"] small');
          if (hint) hint.textContent=t.text.trim()?'Draft':'';
          if (label) describe(label, t);
          if ((!d.i && wasOffline!==offlineOnly(t.text)) || webWas!==ui.web(t.text) || (pristine && (d.key || d.pendingId)) || (!t.text && !sample && demo())) paint();
        });
        on('#ws-name',n=>{const repaint=!d.dirty;d.name=n.value;changed();if(repaint)paint();});
        on('#ws-room',n=>{d.room=n.value;d.pinned=true;changed();paint();});
        on('#ws-attempt',n=>{d.attempt=n.value;paint();});
        if (S.when?.strip) ui.mountTime(S.when,strip.querySelector('[data-clock]'));
        if (d.job && !d.dirty && ui.web(d.job.text || '')) readAttempt(attempts(d.tasks[0])[0]);
        const v=content();
        const record=v.r || v.final;
        if (record && !v.data) readAttempt(record);
        if (record && v.data?.files?.length && typeof Chat!=='undefined' && Chat.workspaceFileRefs) {
          const refs=Chat.workspaceFileRefs(record.agentId,null,v.data.root);
          strip.querySelectorAll('[data-file-index]').forEach(a=>{
            const f=v.data.files[+a.dataset.fileIndex], path=f.path || f.rel;
            if (path && refs?.wire) refs.wire(a,path); else a.removeAttribute('href');
          });
        }
      }
      strip.onclick=ev=>{
        const b=ev.target.closest('button');
        if (!b || !strip.contains(b) || !valid() || S.when?.saving) return;
        const a=b.dataset.strip;
        if (a==='new') return fresh();
        if (a==='scope') { allRooms=!allRooms; receipt=null; return paint(); }
        if (b.hasAttribute('data-recheck') && checking.has(b.dataset.recheck)) return checkReceipt(checking.get(b.dataset.recheck));
        if (a==='resolve' && receipt) return openSaved(receipt.key);
        if (b.hasAttribute('data-held')) return ui.details(b.dataset.held);
        if (b.hasAttribute('data-pending')) return openSaved(b.dataset.pending);
        if (b.hasAttribute('data-resume')) {
          const draft=drafts.get(b.dataset.resume);
          if (draft) present(draft);
          return;
        }
        if (a==='home') return home();
        if (a==='results') return ui.results();
        if (b.hasAttribute('data-route')) return loadLine(lineOf(floor(),b.dataset.route));
        if (!d) return;
        if (a==='advanced' && d.locked && line()) return ui.advanced(line());
        if (a==='options') { d.options=!d.options; return paint(); }
        if (a==='locate' && line()) { d.options=false; ui.locateRoute(line()); return paint(); }
        if (a==='layout' && line()) {
          d.options=false;
          if (!ui.layout(line())) return warn('Couldn’t open this conveyor. Reopen the workflow and try again.');
          return paint();
        }
        if (b.hasAttribute('data-history')) return loadLine(line(),d.i,true,b.dataset.history);
        if (b.hasAttribute('data-pos')) return select(+b.dataset.pos);
        if (a==='final') { d.follow=false; d.mode='final'; d.expanded=d.pick=d.editing=false; return paint(); }
        if (a==='stop') return ui.stop();
        if (a==='details' && d.job) return ui.details(d.job.id);
        if (a==='switch') { d.follow=false; d.mode=d.mode==='input'?'step':'input'; return paint(); }
        if (a==='expand') { d.follow=false; d.expanded=!d.expanded; return paint(); }
        if (a==='retry') { const v=content(); if (v.r) { delete d.read[v.r.runId];readAttempt(v.r); } return; }
        if (a==='copy') return WorkHome.copy(content().text,b);
        if (running()) return;
        if (a==='fill' && !d.tasks[0].text) {
          d.tasks[0].text='Draft a welcome email for Jo at Sunrise Bakery.';
          changed(); return select(0);
        }
        if (a==='discard') {
          const k=d.key, id=d.pendingId;
          drafts.delete(d.slot); d.dirty=false; d=null;
          return k?loadLine(lineOf(floor(),k)):id?openSaved(id):home();
        }
        if (a==='add' && !d.locked && d.tasks.length<6) {
          d.tasks.push({aid:lead(d.room,d.tasks.map(t=>t.aid)) || lead(d.room),text:''});
          changed(); return select(d.tasks.length-1,true);
        }
        if (a==='remove' && d.tasks.length>1 && !d.tasks[d.i].id) {
          d.tasks.splice(d.i,1); changed(); return select(Math.max(0,d.i-1));
        }
        if (a==='choose') return select(d.i,true);
        if (a==='edit') { d.editing=true; paint(); return ui.focus('#ws-purpose'); }
        if (b.hasAttribute('data-assign-strip')) {
          const aid=b.dataset.assignStrip;
          if (!d.i && !d.pinned && !d.key) d.room=RoomScope.roomOfAgent(aid)||d.room;
          d.tasks[d.i].aid=aid; changed(); return select(d.i);
        }
        if (a==='save') return saveOnly();
        if (a==='place' && d.pendingId) return saveOnly(true);
        if (a==='run') return run();
        if (a==='dish') {
          const i=needsWeb(); if(i<0) return;
          const l=save(); if(!l)return;
          ui.locate(l);
          const st=floor().st,s=l.steps[i], spot=RepeatSpace.webSpot(st,s.agentId,s.id);
          if (!spot) return warn('No free space for a dish here. Check Build.');
          const r=st.addProp(spot);
          if (!r.ok) return warn(r.msg || 'Couldn’t place the Web dish.');
          ui.sync(); d.note='Web dish placed. Agent permissions still apply.'; paint(); return;
        }
        if (a==='manage') return ui.manage();
        if (a==='time') {
          const error=M.validate(d,env());
          if (error) return warn(error);
          if (needsWeb()>=0) return warn('Place the Web dish before scheduling.');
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
    return { home,fresh,loadLine,machine,html,wire,park,roomChanged,placed,finish,tick,
      close(){park();d=null;}, current, watching:()=>current() && d?.job?.status==='running',
      hasDraft:key=>drafts.has(key), attached:key=>current() && d?.key===key };
  }
  return { create };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = WorkflowStrip;
