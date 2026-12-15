/* A return point inside COMMS. Every view uses the same run, author and file
   identity. The messages and the normal ask UI remain the source of truth. */
const ContextStrip = (() => {
  'use strict';
  const esc = s => U.esc(String(s || ''));
  const compact = s => String(s || '').replace(/\s+/g, ' ').trim();
  const leaf = p => p.split(/[\\/]/).pop();
  const visual = p => /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(p);
  const facts = new Map();
  const foldKey='starnet.comms.contextFolded.v1';
  let host, previous, expanded = true, signature, watching = false;
  try {expanded=localStorage.getItem(foldKey)!=='1';} catch (_) { /* Storage may be disabled. */ }
  function remember(type,p) {
    if (!p?.agentId || !p.runId || (type==='check' ? typeof p.passed!=='boolean' : !compact(p.objective))) return;
    const k = JSON.stringify([p.runId,p.agentId]);
    facts.set(k,{...facts.get(k),[type]:type==='check'?p.passed:compact(p.objective)});
    if (facts.size>200) facts.delete(facts.keys().next().value);
  }
  function forget(runIds) {
    for (const key of facts.keys()) if (runIds.has(JSON.parse(key)[0])) facts.delete(key);
  }
  function watch() {
    if (watching) return;
    watching=true;
    const log=document.getElementById('chat-log');
    log?.addEventListener('scroll',()=>{if (log.querySelector('[data-live-ask]')) CrewRail.sync();},{passive:true});
    for (const [topic,type] of [['taskbrief.settled','goal'],['verify.result','check']]) {
      U.bus.on(topic,p=>{remember(type,p);CrewRail.sync();});
    }
  }
  function liveTool(w) {
    const events=Channels.peek(w.id)?.toolEvents || [], ended=new Set();
    for (let i=events.length-1;i>=0;i--) {
      const e=events[i];
      if (e.t==='result') ended.add(e.callId);
      else if (e.t==='call' && e.callId!=null && !ended.has(e.callId)) {
        return (typeof ToolWords!=='undefined' && ToolWords.verb(e.name,'live')) || e.name;
      }
    }
    return '';
  }
  function filesFor(w,rid) {
    if (!rid) return [];
    const files=[];
    for (const d of w.deliverables || []) {
      if (d.runId!==rid || !['file','image','audio','video'].includes(d.kind) || typeof d.title!=='string' || !d.title.trim()) continue;
      const aid=d.agentId || w.agentId || 'agent';
      files.push({aid,rid,path:d.title,root:d.root || '',t:d.t || 0});
    }
    return files.sort((a,b)=>b.t-a.t);
  }
  function snapshot(w,needs) {
    const state=App.railRowState(w), busy=state.busy;
    const rid=busy ? Channels.runIdOf(w.id) : w.runIds?.at(-1);
    const attn=needs.find(q=>q.wsId===w.id);
    const waiting=attn ? compact(attn.kind==='question' ? attn.what : NeedsYou.lineOf(attn)) : state.attn ? state.meta : '';
    const live=busy ? liveTool(w) || state.status || 'Working' : '';
    const files=filesFor(w,rid);
    for(const f of files) f.live=busy;
    const latest=Workstreams.latestVisibleMessage(w);
    const reply=!busy && latest?.role==='assistant' && (!latest.sourceRunId || latest.sourceRunId===rid) ? App.railReceipt(w) : '';
    const failed=!busy && w.lastRunOk===false;
    const status=waiting || live || (failed ? state.status || 'Last run failed' : '');
    return {rid,attn,waiting,live,busy,files,reply,status,failed,latest};
  }
  function detail(w,needs) {
    const m=snapshot(w,needs), f=m.files[0];
    if (m.status) return m.status;
    if (f) return leaf(f.path)+(f.t?' · '+App.railRelTime(f.t):'');
    return m.reply===App.sessionDisplayName(w)?'':m.reply;
  }
  function model(w,needs) {
    const m=snapshot(w,needs);
    const history=Workstreams.needsHydration(w)?null:Workstreams.visibleMessages(w);
    const first=history ? history.find(t=>t.role==='user' && compact(t.content) && !Workstreams.isLowSignal(t.content)) : w.historyDigest?.firstUser;
    const step=first && typeof GoalLoop!=='undefined' ? GoalLoop.stepOfTurn(first) : null;
    const request=first && !Workstreams.isLowSignal(first.content) ? compact(step ?? first.content) : '';
    const fact=facts.get(JSON.stringify([m.rid,w.agentId || 'agent'])) || {};
    const long=(history?.length ?? w.historyDigest?.count ?? 0)>=6;
    const goal=fact.goal || request;
    const label=fact.goal?'Goal':'First request';
    // Use a reply's stamped project only when both writer and run match.
    // A session's current folder can have changed since the file was created.
    for (const f of m.files) if (!f.root && history) {
      const turn=history.findLast(t=>t.role==='assistant' && t.sourceRunId===f.rid &&
        (t.agentId || w.agentId || 'agent')===f.aid);
      if (typeof turn?.projectRoot==='string') f.root=turn.projectRoot;
    }
    const visible=!!(m.waiting || m.files.length || fact.goal || fact.check!=null || (long && goal));
    return {...m,label,goal,visible,check:fact.check};
  }
  function image(f) {
    return Chat.workspaceFileRefs(f.aid,(f.live?'writing:':'return:')+f.rid,f.root || undefined).image(f.path);
  }
  function open(f) {
    if (visual(f.path)) Chat.openLightbox(()=>Chat.fileBlobUrl(f.path,f.aid,f.root || undefined),leaf(f.path),{revoke:true});
    else Chat.openFile(f.path,f.aid,f.root || undefined);
  }
  function thumbnail(img,f) {
    if (!img || !f || !visual(f.path)) return;
    img.hidden=true;
    img.onload=()=>{if(img.isConnected) img.hidden=false;};
    img.onerror=()=>{img.hidden=true;};
    image(f).then(url=>{if(url && img.isConnected) img.src=url;}).catch(()=>{});
  }
  function review(q) {
    if (q && !NeedsYou.openKey(q.key)) CrewRail.sync();
  }
  function draw(w,m) {
    if (!host) {
      const log=document.getElementById('chat-log');
      if (!log) return;
      host=document.createElement('section');
      host.id='cf-context';
      host.hidden=true;
      host.setAttribute('aria-label','Conversation context');
      log.before(host);
    }
    if (previous!==w?.id) {host.scrollTop=0;previous=w?.id;}
    const sig=m?.visible?JSON.stringify([w.id,m.rid,m.attn?.key,m.waiting,m.goal,m.label,m.files,m.check,expanded]):'';
    if (sig===signature) return;
    // The strip can arrive a frame after history or change when a file lands.
    // Keep the newest reply in sight only if it was already in view.
    const log=document.getElementById('chat-log');
    const atEnd=log && log.scrollHeight-log.clientHeight-log.scrollTop<=1;
    signature=sig; host.hidden=!sig;
    if (!sig) {host.onclick=null;host.replaceChildren();return;}
    const focused=host.contains(document.activeElement) ? document.activeElement.dataset.action : null;
    const count=m.files.length;
    const files=count===1?'1 file':count+' files';
    const label=m.waiting?'Needs you':m.goal?m.label:files;
    const heading=m.waiting || (expanded && m.goal) || '';
    // Fold the request and its attachments together. Pending decisions and
    // failed checks stay visible even when the rest of COMMS is compact.
    const brief=m.waiting || m.goal || count;
    host.classList.toggle('cf-alert',!!m.waiting);
    host.classList.toggle('cf-full',expanded);
    const link=(f,i)=>'<button type="button" class="cf-open" data-action="file'+i+'" title="'+esc(f.path)+'">'+
      (visual(f.path)?'<img alt="" hidden>':'')+'<span>'+esc(f.path)+'</span><b>Open ↗</b></button>';
    host.innerHTML=(brief?'<div class="cf-brief"><button type="button" data-action="goal" aria-expanded="'+expanded+'">'+
      '<span class="cf-summary"><b>'+esc(label)+'</b>'+ (heading?' '+esc(heading):'')+'</span>'+
      (!expanded && count && (m.goal || m.waiting)?'<span class="cf-count">'+files+'</span>':'')+'</button>'+
      (m.attn?'<button type="button" class="cf-review" data-action="review">Review ›</button>':'')+'</div>':'')+
      (expanded && m.waiting && m.goal?'<div class="cf-original">'+esc(m.label)+' · '+esc(m.goal)+'</div>':'')+
      (m.check!=null && (expanded || !brief || !m.check)?'<div class="cf-check">'+(m.check?'✓ Check passed':'Check failed')+'</div>':'')+
      (expanded && count?'<div class="cf-files">'+m.files.map(link).join('')+'</div>':'');
    for (const [i,node] of [...host.querySelectorAll('.cf-open')].entries()) thumbnail(node.querySelector('img'),m.files[i]);
    if (atEnd) log.scrollTop=log.scrollHeight;
    host.onclick=e=>{
      const action=e.target.closest('[data-action]')?.dataset.action;
      if (!action || Workstreams.activeId()!==w.id) return;
      if (action==='review') return review(m.attn);
      if (action.startsWith('file')) {
        const f=m.files[Number(action.slice(4))];
        if (f) open(f);
        return;
      }
      if (action!=='goal') return;
      expanded=!expanded;
      try {localStorage.setItem(foldKey,expanded?'0':'1');} catch (_) { /* Keep the choice in memory. */ }
      host.scrollTop=0;
      draw(w,m);
      CrewRail.sync(); // Recheck whether the actual question is now in view.
    };
    if (focused) (Array.from(host.querySelectorAll('button')).find(n=>n.dataset.action===focused) || host.querySelector('button'))?.focus({preventScroll:true});
  }
  function render(w,needs) {
    watch();
    const m=w && model(w,needs);
    // Keep a single visible answer target. Only add Review when the real
    // question or permission card is away from the reader's viewport.
    const id=m?.attn?.p?.promptId, log=id && document.getElementById('chat-log');
    if (log) {
      const card=Array.from(log.querySelectorAll('[data-clarify-prompt],[data-consent-prompt]'))
        .find(n=>(n.dataset.clarifyPrompt || n.dataset.consentPrompt)===String(id));
      if (card) {
        const bounds=log.getBoundingClientRect(), rect=card.getBoundingClientRect();
        if (rect.height>0 && rect.top>=bounds.top-1 && rect.bottom<=bounds.bottom+1) {
          m.attn=null; m.waiting='';m.visible=!!(m.files.length || m.check!=null);
        }
      }
    }
    draw(w,m);
  }
  return {render,model,detail,remember,forget,thumbnail,open,review,visual};
})();
