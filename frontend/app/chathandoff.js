/* Preview an explicit sequence in COMMS. Never start a run from typing,
   Enter, Send, a casual mention, or a different conversation's suggestion. */
const RepeatIntent = (() => {
  'use strict';
  let bound;
  const norm=s=>String(s||'').trim().toLowerCase();
  const escape=s=>s.replace(/[.*+?^$()|[\]{}\\]/g,'\\$&');
  const action=/^(?:(?:please|can you|could you|would you)\s+)*(?:research|find|look up|search|collect|gather|check|review|verify|compare|analyze|analyse|summarize|summarise|outline|plan|prepare|create|make|build|design|draw|illustrate|generate|write|draft|edit|rewrite|shorten|polish|translate|turn|convert|rank|list|read|test|evaluate|organize|organise|produce|give|return|use|take)\b/i;
  function parse(text,crew,lead) {
    if(typeof text!=='string' || text.length>2000 || /[?]|^\s*[/@]|(?:^|\s)@/.test(text)) return null;
    const names=new Map();
    for(const a of crew||[]) {
      if(!a?.id) continue;
      for(const k of [norm(a.name),norm(a.id)]) {
        if(!k || k==='agent') continue;
        names.set(k,names.has(k) && names.get(k)!==a.id?null:a.id);
      }
    }
    if(!names.size) return null;
    const aliases=[...names.keys()].sort((a,b)=>b.length-a.length).map(escape).join('|');
    const named=new RegExp('^('+aliases+')(?:\\s*[:,]\\s*|\\s+)(.+)$','i');
    const boundary=new RegExp('(?:,?\\s+(?:and\\s+)?then\\s+(?:have\\s+)?|,?\\s+and\\s+have\\s+|→|->|(?:[.!;]\\s+|\\n+)(?=(?:'+aliases+')\\s*[:,]))','i');
    const parts=text.trim().split(boundary);
    if(parts.length<2 || parts.length>6) return null;
    const tasks=[];
    for(const part of parts) {
      const m=named.exec(part.trim());
      if(!m && tasks.length) return null;
      const aid=m?names.get(norm(m[1])):lead, purpose=(m?m[2]:part).trim();
      if(!aid || !crew.some(a=>a.id===aid) || !action.test(purpose)) return null;
      tasks.push({aid,text:purpose});
    }
    return new Set(tasks.map(t=>t.aid)).size>1?tasks:null;
  }

  function bind(input,guard) {
    const host=document.getElementById('chat-handoff');
    if(!host || !input || bound) return;
    let shown, dismissed, accepting=false;
    function read() {
      const text=input.value;
      if(!/[.!;→\n]|->|\bthen\b|\band have\b/i.test(text)) return null;
      const c=guard(), w=c?.ws;
      if(!w?.id || w!==Workstreams.active() || w.conversationMode==='group' ||
          w.automation || w.worker || w.parentStreamId || w.archived || typeof WorkflowsWindow==='undefined') return null;
      const crew=WorkflowsWindow.chatCrew?.()||[];
      const tasks=parse(text,crew,w.agentId||'agent');
      if(!tasks) return null;
      const room=typeof RoomScope!=='undefined'?RoomScope.activeRoomId?.():'';
      const labels=tasks.map(t=>crew.find(a=>a.id===t.aid)?.name||t.aid);
      return {w,tasks,labels,text,key:JSON.stringify([w.id,c.focus,room,text,tasks,labels])};
    }
    const same=(a,b)=>!!a && !!b && a.w===b.w && a.key===b.key;
    function hide() {
      shown=null;
      host.hidden=true;
      host.replaceChildren();
    }
    function clear() { dismissed=null; hide(); }
    function show(o) {
      if(!o || same(o,dismissed)) return hide();
      if(same(o,shown)) return;
      shown=o;
      const title=document.createElement('strong'), detail=document.createElement('span'), actions=document.createElement('div');
      title.textContent=o.labels.join(' → ');
      detail.textContent=o.tasks.map(t=>t.text).join(' → ');
      detail.title=detail.textContent;
      for(const [act,label] of [['run','Run once'],['edit','Edit steps'],['chat','Just chat']]) {
        const b=document.createElement('button');
        b.type='button'; b.dataset.handoff=act; b.textContent=label;
        b.onclick=()=>{
          if(accepting || shown!==o) return;
          if(!same(o,read())) return clear();
          if(act==='chat') { dismissed=o; hide(); input.focus(); return; }
          accepting=true;
          try {
            const ok=WorkflowsWindow.confirmHandoff(o.tasks.map(t=>({...t})),act==='run');
            if(!ok) {
              if(shown===o) detail.textContent='Finish your open edit first. Your message is still here.';
              return;
            }
            hide();
            if(input.value===o.text && Workstreams.active()===o.w) {
              input.value='';
              input.dispatchEvent(new Event('input',{bubbles:true}));
            }
          } finally { accepting=false; }
        };
        actions.appendChild(b);
      }
      host.replaceChildren(title,detail,actions); host.hidden=false;
    }
    function intercept(ev) {
      if(ev.defaultPrevented || ev.isComposing || ev.type==='keydown' && (ev.key!=='Enter'||ev.shiftKey)) return;
      const next=read();
      if(!shown && (!next || same(next,dismissed))) return;
      ev.preventDefault(); ev.stopImmediatePropagation();
      if(accepting || ev.repeat) return;
      show(next);
      host.querySelector('[data-handoff="edit"]')?.focus();
    }
    input.addEventListener('input',ev=>{dismissed=null; if(ev.isComposing) hide(); else show(read());});
    input.addEventListener('keydown',intercept,true);
    document.getElementById('chat-send')?.addEventListener('click',intercept,true);
    bound={clear,sync(){if(shown && !same(shown,read())) clear();}};
  }
  return {parse,bind,clear:()=>bound?.clear(),sync:()=>bound?.sync()};
})();
if(typeof module!=='undefined' && module.exports) module.exports=RepeatIntent;
