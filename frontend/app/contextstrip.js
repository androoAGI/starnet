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
  // Keep the existing run card, fold and trophy lines in chronological order.
  // VECTOR offers a shortcut in the speaker line. Other views keep their
  // original controls. Never infer success from the position of a message.
  function watchDetails(log) {
    let serial=0;
    const links=new WeakMap();
    function link(head, target, kind, label) {
      const run=kind==='run', made=links.get(target);
      // A settled run is one text under one speaker line: its shortcut follows that line.
      if (made && run && !head.contains(made)) head.querySelector('.who').appendChild(made);
      if (made || head.querySelector('.cf-'+kind)) return;
      const b=document.createElement('button');
      b.type='button';
      b.className='cf-detail cf-'+kind;
      const body=run ? target.nextElementSibling : target;
      if (!body.id) body.id='cf-detail-'+(++serial);
      b.setAttribute('aria-controls',body.id);
      // At a glance: time, steps and model, in the receipt's own words. Its numbers can land after the answer, so they are read on demand.
      const say=()=>{
        const facts=run ? [...target.querySelector('.cp-sum').textContent.split(' · ').slice(1),body.querySelector('.rt-run')?.dataset.model].filter(Boolean).join(' · ') : '';
        b.setAttribute('data-tip',facts || (run ? 'Run details' : label));
        b.setAttribute('aria-label',label+(facts?' · '+facts:''));
      };
      let here=false, home=null;
      const sync=()=>{
        const open=target.classList.contains('open');
        if (open && here && !home) {
          // The details open under the speaker line, where the reader is, never at the far end of a long answer.
          home=document.createComment('run details');
          target.before(home);
          b.closest('.cmsg-head').after(target,body);
        } else if (!open && home) {
          const held=target.contains(document.activeElement);
          if (home.isConnected) home.replaceWith(target,body); else b.closest('.cmsg').after(target,body);
          home=null;
          if (held) b.focus({preventScroll:true});
        }
        if (b.getAttribute('aria-expanded')!==String(open)) b.setAttribute('aria-expanded',String(open));
      };
      say();
      sync();
      if (run) {
        // Same toggle for mouse, keyboard and the original footer.
        target.addEventListener('click',sync);
        target.addEventListener('keydown',sync);
        b.onpointerover=b.onfocus=say;
        b.onclick=()=>{here=true;target.click();here=false;};
        head.querySelector('.who').appendChild(b);
      } else {
        b.onclick=()=>{target.classList.toggle('open');sync();};
        head.appendChild(b);
      }
      links.set(target,b);
      target.classList.add('cf-linked');
    }
    function pair(fold) {
      const card=fold.previousElementSibling;
      if (!card?.matches('.comms-presence.resolved.cp-succeeded.tone-ok.has-fold') || !card.dataset.runId) return;
      // Success with a verification warning or a cut reply stays in view.
      if (card.querySelector('.cp-sum')?.textContent.split(' · ')[0]!=='■ RUN COMPLETE') return;
      let own=false;
      for (let row=card.previousElementSibling;row;row=row.previousElementSibling) {
        if (row.matches('.comms-presence,.user:not(.steer-echo)')) return;
        if (!own && row.querySelector(':scope > .cmsg-repeat')?.dataset.sourceRunId!==card.dataset.runId) continue;
        own=true;   // the answer's last words carry the run's id; the speaker line can stand some paragraphs above them
        if (!row.matches('.cmsg.agent') || row.matches('.ts-repeat,.err,.tool,.brief,.reply,.consent,.deliverable,.nudge,.turnin')) continue;
        const head=row.querySelector(':scope > .cmsg-head');
        const who=head?.querySelector('.who');
        if (who) link(head,card,'run',who.textContent+' · Run details');
        return;
      }
    }
    function trophy(row) {
      const line=row.querySelector('.bc-line[data-trophies]:only-child');
      if (!line) return;
      for (let n=row.previousElementSibling;n;n=n.previousElementSibling) {
        if (n.matches('.user:not(.steer-echo),.cmsg-timebreak')) return;
        if (!n.matches('.cmsg.agent:not(.tool,.nudge,.err,.turnin,.consent,.reply,.deliverable,.ts-repeat)')) continue;
        const head=n.querySelector(':scope > .cmsg-head');
        if (head) link(head,row,'trophy','Show earned trophies');
        return;
      }
    }
    // Plain-text asides have no heading element. Separate their existing
    // introductory phrase from the copy, without rewriting the message or
    // moving any choice, editor, evidence or live question controls.
    function captionAside(row) {
      const body=row.querySelector(':scope > .body');
      const first=body?.firstChild;
      if (first?.nodeType!==3 || row.querySelector('.cf-aside-title')) return;
      const lead=/^((?:✦|▼|◆|⚑) [^\n—]{1,42})( — )/.exec(first.data);
      if (!lead) return;
      const title=document.createElement('span');
      title.className='cf-aside-title';
      title.textContent=lead[1];
      const dash=document.createElement('span');
      dash.className='cf-aside-dash';
      dash.textContent=lead[2];
      const copy=document.createElement('span');
      copy.className='cf-aside-copy';
      copy.textContent=first.data.slice(lead[0].length);
      first.replaceWith(title,dash,copy);
    }
    function inspect(node) {
      if (node.parentNode!==log || !node.classList) return;
      if (node.classList.contains('nudge')) captionAside(node);
      if (node.classList.contains('run-fold')) pair(node);
      if (node.classList.contains('broadcast')) trophy(node);
    }
    // Direct children only. Streaming text and the controls we add below a
    // header must never trigger a rescan of the transcript.
    new MutationObserver(records=>{
      for (const change of records) {
        for (const node of change.removedNodes) {
          if (log.contains(node)) continue; // a moved footer, or one open under its speaker line
          const b=links.get(node);
          if (b) {b.remove();node.classList.remove('cf-linked');links.delete(node);}
        }
        for (const node of change.addedNodes) inspect(node);
      }
    }).observe(log,{childList:true});
    for (const node of log.children) inspect(node);
  }

  // Only fold a plain first request. Pending decisions, checks, task goals
  // and deliverables always retain their own context strip.
  function requestKey() {
    const title=document.querySelector('#comms-title .comms-session:not(.hud-sum)');   // the HUD's ACTIVITY writes its own summary there (hudmode.js): no chat, no request key
    const old=title?.querySelector('.cf-request');
    if (!host?.classList.contains('cf-request-only') || host.hidden || !title) {
      if (old) old.remove();
      if (host?.classList.contains('cf-keyed')) host.classList.remove('cf-keyed');
      return;
    }
    if (old) {
      const shown=String(host.classList.contains('cf-shown'));
      if (old.getAttribute('aria-expanded')!==shown) old.setAttribute('aria-expanded',shown);
      return;
    }
    const b=document.createElement('button');
    b.type='button';b.className='cf-detail cf-request';
    b.title='First request';b.setAttribute('aria-label',b.title);
    b.setAttribute('aria-controls',host.id);
    b.setAttribute('aria-expanded',String(host.classList.contains('cf-shown')));
    b.onclick=()=>b.setAttribute('aria-expanded',String(host.classList.toggle('cf-shown')));
    title.appendChild(b);
    host.classList.add('cf-keyed');
  }

  function watch() {
    if (watching) return;
    watching=true;
    const log=document.getElementById('chat-log');
    if (log && typeof MutationObserver!=='undefined') {
      watchDetails(log);
      const title=document.getElementById('comms-title');
      if (title) new MutationObserver(requestKey).observe(title,{childList:true});
    }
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
    const failed=!busy && w.lastRunOk===false && !/\b(seen|unseen)\b/.test(state.dot || '');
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
  /* What a chat says on the crew panel once there is room for it: the run's own status, else the reply it ended on, else what
     was asked. The same truth as detail(), with the picture it made and whether its check passed. */
  // Its history is read only for a folder no file names or a chat with nothing else to say, and again only when it moved on:
  // forty cards ask every second.
  const told=new WeakMap();
  function past(w,needs,rid,files) {
    const key=JSON.stringify([w.lastActiveAt,w.history?.length,!!Workstreams.needsHydration(w),rid,files.length,facts.get(JSON.stringify([rid,w.agentId || 'agent']))?.goal]);
    let p=told.get(w);
    if (p?.key!==key) {
      const m=model(w,needs);
      p={key,goal:m.goal,roots:new Map(m.files.map(f=>[f.aid+' '+f.path,f.root]))};
      told.set(w,p);
    }
    return p;
  }
  // A message in words, as COMMS shows it: a question kept at the end of a run is its question and its answers, never the line of
  // marks it is saved as, and a direction folded into the reply is the Commander's. A picture is what it is called; with no name,
  // and nothing said beside it, it is its file.
  function words(m) {
    const own=m.role==='user' ? m.content : (typeof Fork!=='undefined' && Fork.readable ? Fork.readable(m.content) : m.content).replace(/(^|\n)\[steering\] [^\n]*/g,'$1');
    let file='';
    const text=own.replace(/!\[([^\]]*)\]\(([^)]*)\)/g,(_,alt,src)=>{file ||= /^data:/.test(src) ? 'Picture' : leaf(src.trim().split(/[\s?#]/)[0]) || 'Picture';return alt;});
    return text.trim() ? text.replace(/\[([^\]]+)\]\([^)]*\)/g,'$1') : file;
  }
  // A reply's own shape, told in one running text: the items of a list, the rows of a table and a heading stay apart (·),
  // the bars, the rules and the fence around code are left out, and so is the source of a picture drawn in the reply
  // (comms-visual.js). A name with an underscore in it keeps it. A card shows 320 characters: what comes long after them is not read.
  function inline(content) {
    const parts=[];
    let open=false, fence='', told=0;
    for (const raw of content.split('\n')) {
      if (told>600) break;
      const line=raw.slice(0,1000).trim();
      // A fence opens alone on its line, but for the name of its language: ```npm test``` in a sentence is words. The next line that
      // starts with one closes it, as in COMMS.
      if (fence ? line[0]===fence[0] && /^(?:\x60{3}|~{3})/.test(line) : /^(?:\x60{3,}[^\x60]*|~{3,}\s*[\w+#.-]*)$/.test(line)) {
        fence=fence ? '' : /^\W+visual\s*$/i.test(line) ? line[0]+'x' : line[0]; open=false; continue;
      }
      if (fence) {   // code is code: nothing in it is a mark
        if (!line || fence[1]) continue;
        if (open) parts[parts.length-1]+=' '+line.replace(/\s+/g,' '); else parts.push(line.replace(/\s+/g,' '));
        open=true; told+=line.length; continue;
      }
      if (!line || /^[|:\s-]+$/.test(line) && line.includes('---') || /^([*_])(?:\s*\1){2,}$/.test(line)) { open=false; continue; }
      const row=/^\|.*\|$/.test(line), item=/^(?:[-*+]|\d+[.)])\s/.test(line);
      const text=(row ? line.split('|').map(c=>c.trim()).filter(Boolean).join(', ') : line.replace(/^(?:#{1,6}\s+|[-*+]\s+|>\s*)/,''))
        .replace(/\*\*|__|\x60/g,'').replace(/(^|[\s(])[*_]+(?=\S)/g,'$1').replace(/(\S)[*_]+(?=[\s).,!?:;]|$)/g,'$1').replace(/\s+/g,' ').trim();
      if (!text) continue;
      told+=text.length;
      if (open && !row && !item && text===line.replace(/\s+/g,' ')) parts[parts.length-1]+=' '+text; else parts.push(text);
      open=!row && !/^#{1,6}\s/.test(line);
    }
    return parts.reduce((all,part)=>!all ? part : all+(/[.!?:;,\u2026][\x22\x27\u201d\u2019)]*$/.test(all.slice(-8)) ? ' ' : ' · ')+part,'');
  }
  // The reply as a card tells it, worked out once per message: forty cards ask every second.
  const replies=new WeakMap();
  function reply(w) {
    const latest=Workstreams.latestVisibleMessage(w);
    if (!latest) return App.railReceipt(w);
    const memo=replies.get(latest);
    if (memo && memo.content===latest.content) return memo.out;
    const out=App.railExcerpt(latest,inline);
    replies.set(latest,{content:latest.content,out});
    return out;
  }
  // worded: the card says Failed itself (crew-wide.css), so its text is free for what the agent said about it. Only something that
  // is asked of the Commander comes before that: "schedule X failed" would say it a second time.
  function card(w,needs,worded=true) {
    const m=snapshot(w,needs);
    if (m.files.some(f=>!f.root && visual(f.path)) || !(m.status || m.reply || m.files.length)) {
      const p=past(w,needs,m.rid,m.files);
      m.goal=p.goal;
      for (const f of m.files) f.root ||= p.roots.get(f.aid+' '+f.path) || '';
    }
    const file=m.files.find(f=>visual(f.path)) || null;
    const asks=m.waiting && !/^(?:routine|failed)$/.test(m.attn?.kind || '');
    const said=(worded && m.failed && m.reply && !asks ? '' : m.status) || (m.reply && (App.railExcerpt ? reply(w) : m.reply)) || (m.files[0] ? leaf(m.files[0].path) : '') || m.goal || '';
    const check=m.busy?undefined:facts.get(JSON.stringify([m.rid,w.agentId || 'agent']))?.check;
    return {file,said,check};
  }
  // COMMS remembers a file that did not come for the whole message. again: how often it was asked for since, so it is read anew.
  function image(f,again=0) {
    return Chat.workspaceFileRefs(f.aid,(f.live?'writing:':'return:')+f.rid+(again?'#'+again:''),f.root || undefined).image(f.path);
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
    if (previous!==w?.id) {host.classList.toggle('cf-shown',false);host.scrollTop=0;previous=w?.id;}
    const sig=m?.visible?JSON.stringify([w.id,m.rid,m.attn?.key,m.waiting,m.goal,m.label,m.files,m.check,expanded]):'';
    if (sig===signature) return;
    // The strip can arrive a frame after history or change when a file lands.
    // Keep the newest reply in sight only if it was already in view.
    const log=document.getElementById('chat-log');
    const atEnd=log && log.scrollHeight-log.clientHeight-log.scrollTop<=1;
    signature=sig; host.hidden=!sig;
    if (typeof document.querySelector==='function') {
      host.classList.toggle('cf-request-only',!!sig && m.label==='First request' && !m.waiting && !m.attn && !m.files.length && m.check==null);
      requestKey();
    }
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
    // A group keeps its question above the message box, with no prompt id of its own.
    const group=m?.attn?.kind==='group', id=group || m?.attn?.p?.promptId, log=id && document.getElementById(group?'gc-tray':'chat-log');
    if (log) {
      const card=group ? log.querySelector(/approval/.test(String(m.attn.what)) ? '#gc-states .gc-state.hold button' : '#gc-questions .gc-q-who') : Array.from(log.querySelectorAll('[data-clarify-prompt],[data-consent-prompt]'))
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
  return {render,model,card,words,detail,remember,forget,image,open,review,visual};
})();
