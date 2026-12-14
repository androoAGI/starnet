/* A return point inside COMMS. Every view uses the same run, author and file
   identity. The messages and the normal ask UI remain the source of truth. */
const ContextStrip = (() => {
  'use strict';
  const esc = s => U.esc(String(s || ''));
  const compact = s => String(s || '').replace(/\s+/g, ' ').trim();
  const leaf = p => p.split(/[\\/]/).pop();
  const visual = p => /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(p);
  const facts = new Map();
  let host, previous, expanded = false, signature, watching = false;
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
      host.setAttribute('aria-label','Conversation context');
      log.before(host);
    }
    if (previous!==w?.id) {expanded=false;previous=w?.id;}
    const sig=m?.visible?JSON.stringify([w.id,m.rid,m.attn?.key,m.waiting,m.goal,m.label,m.files,m.check,expanded]):'';
    if (sig===signature) return;
    signature=sig; host.hidden=!sig;
    if (!sig) {host.onclick=null;host.replaceChildren();return;}
    const focused=host.contains(document.activeElement) ? document.activeElement.dataset.action : null;
    const more=m.files.length>1 || m.goal;
    const heading=m.waiting || m.goal;
    host.classList.toggle('cf-alert',!!m.waiting);
    host.classList.toggle('cf-full',expanded);
    const link=(f,i)=>'<button type="button" class="cf-open" data-action="file'+i+'" title="'+esc(f.path)+'">'+
      (visual(f.path)?'<img alt="" hidden>':'')+'<span>'+esc(expanded?f.path:leaf(f.path))+'</span><b>Open ↗</b></button>';
    host.innerHTML=(heading?'<div class="cf-brief"><button type="button" data-action="goal" aria-expanded="'+expanded+'">'+
      '<b>'+esc(m.waiting?'Needs you':m.label)+'</b> '+esc(heading)+'</button>'+
      (m.attn?'<button type="button" class="cf-review" data-action="review">Review ›</button>':'')+'</div>':'')+
      (expanded && m.waiting && m.goal?'<div class="cf-original">'+esc(m.label)+' · '+esc(m.goal)+'</div>':'')+
      (m.check!=null?'<div class="cf-check">'+(m.check?'✓ Check passed':'Check failed')+'</div>':'')+
      (m.files.length?'<div class="cf-files">'+m.files.slice(0,expanded?undefined:1).map(link).join('')+
      (!expanded && m.files.length>1?'<button type="button" data-action="more">+'+(m.files.length-1)+' more</button>':'')+
      '</div>':'')+(expanded && (more || m.waiting)?'<button type="button" data-action="less">Show less ▴</button>':'');
    for (const [i,node] of [...host.querySelectorAll('.cf-open')].entries()) thumbnail(node.querySelector('img'),m.files[i]);
    host.onclick=e=>{
      const action=e.target.closest('[data-action]')?.dataset.action;
      if (!action || Workstreams.activeId()!==w.id) return;
      if (action==='review') return review(m.attn);
      if (action.startsWith('file')) {
        const f=m.files[Number(action.slice(4))];
        if (f) open(f);
        return;
      }
      expanded=!expanded; signature=null;draw(w,m);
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
