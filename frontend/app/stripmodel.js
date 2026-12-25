/* Workflow strip edits are graph operations. Keep all saved entry IDs and
   verify what the station actually compiled before allowing a dispatch. */
const StripModel = (() => {
  'use strict';
  const fail = msg => ({ ok: false, msg });
  // rebase() reads the room, name and steps back out of this by position.
  const sig = l => l && JSON.stringify([l.key,l.roomId,l.name,l.intakes,l.intakeId,l.outboxes,l.flow?.order,l.flow?.gates,
    l.sends,l.senderNames,l.steps.map(s => [s.id,s.agentId,s.role,s.brief,s.hands,s.label,s.workstation?.id])]);
  function target(lines, propId) {
    if (!propId) return null;
    const found = [];
    for (const l of lines) {
      const index = l.steps.findIndex(s => s.id === propId || (!l.route && s.workstation?.id === propId));
      const result = l.outboxes.includes(propId);
      if (result || index >= 0 || (l.intakes || [l.intakeId]).includes(propId))
        found.push({ line: l, index: result ? l.steps.length - 1 : Math.max(0,index), result });
    }
    return found.length === 1 ? found[0] : null;
  }
  const simple = l => l && (l.intakes || [l.intakeId]).length === 1 && l.outboxes.length === 1 &&
    !l.flow?.gates?.length && !l.loops && !l.sends?.length && !l.senderNames?.length && !!l.roomId &&
    l.steps.length >= 1 && l.steps.length <= 6 && l.steps.every(s => (!s.role || s.role === 'GENERALIST') && !s.hands);
  function description(tasks) {
    const first = tasks[0]?.text.trim().split('\n')[0].split(/[.!?]/)[0].trim();
    if (!first) return 'New workflow';
    if (first.length <= 48) return first;
    const head = first.slice(0,47).replace(/\s+\S*$/, '').replace(/[\uD800-\uDBFF]$/, '');
    return head.trim() + '…';
  }
  function tasksOf(l) {
    return l.steps.map(s => ({ id: s.id, aid: s.agentId, text: s.brief }));
  }
  function verify(l, room, tasks) {
    return !!l && l.roomId === room && l.steps.length === tasks.length &&
      l.steps.every((s, i) => (!tasks[i].id || s.id === tasks[i].id) &&
        s.agentId === tasks[i].aid && s.brief === tasks[i].text.trim());
  }
  /* The saved workflow changed under edits that are not saved yet (Build, another window, Undo). The version the edits started
     from tells the two apart: what was edited here stays, everything else comes from the station. Where both changed the same
     step the edit stays too, and the station's step is returned in `others` so both can be read. */
  function rebase(d, l) {
    const v = JSON.parse(d.version), was = v[10].map(s => ({ id:s[0], aid:s[1], text:s[3] })), now = tasksOf(l);
    const find = (list,id) => list.find(t => t.id === id), same = (a,b) => a.aid === b.aid && a.text.trim() === b.text.trim();
    const others = {};
    let back = false, removed = false;
    const tasks = now.flatMap(s => {
      const mine = find(d.tasks,s.id), old = find(was,s.id);
      if (!mine) { back ||= !!old && !same(s,old); return old && same(s,old) ? [] : [s]; }
      const from = old || s, aid = mine.aid === from.aid ? s.aid : mine.aid;
      const text = mine.text.trim() === from.text.trim() ? s.text : mine.text, t = { id:s.id, aid, text };
      if ((aid !== s.aid && s.aid !== from.aid) || (text.trim() !== s.text.trim() && s.text.trim() !== from.text.trim())) others[s.id] = s;
      else if (d.others?.[s.id] && !same(t,s)) others[s.id] = d.others[s.id];
      return [t];
    });
    for (const t of d.tasks) if (!t.id || !find(now,t.id)) {
      if (t.id && find(was,t.id) && same(t,find(was,t.id))) continue;   // removed there, not edited here
      removed ||= !!t.id;
      tasks.push({ aid:t.aid, text:t.text });
    }
    const out = { tasks:tasks.length ? tasks : now, room:l.route && d.room !== v[1] ? d.room : l.roomId, name:d.name === v[2] ? l.name : d.name };
    let dirty = !verify(l,out.room,out.tasks) || out.name !== l.name;
    if (l.route) {
      const row = l.route.row, old = JSON.parse(d.routeVersion), need = !!d.requireInput !== !!old.requireInput;
      const app = d.appId !== old.appId || d.appCreatedAt !== old.appCreatedAt ? d : row;
      Object.assign(out, { requireInput:need ? !!d.requireInput : !!row.requireInput, appId:app.appId, appCreatedAt:app.appCreatedAt });
      dirty ||= out.requireInput !== !!row.requireInput || app === d;
    }
    return { out:{ ...out, dirty, others }, removed, back };
  }
  function validate(d, env) {
    if (!d.room) return 'Choose a room first.';
    if (!d.tasks.length || d.tasks.length > 6) return 'Choose one to six steps.';
    for (let i=0; i<d.tasks.length; i++) {
      const t = d.tasks[i];
      if (!env.crew.some(a => a.id === t.aid)) return 'Choose an agent for step ' + (i+1) + '.';
      if (!t.text.trim()) return 'Give step ' + (i+1) + ' a purpose.';
      if (t.text.trim().length > 2000) return 'Shorten step ' + (i+1) + ' to 2,000 characters.';
    }
    return '';
  }
  // Unplaced workflows belong to the station, alongside the floor. Store
  // only the user's instructions, never UI state, agent output or credentials.
  const pending = st => {
    const items = st.doc?.()?.meta?.workflowDrafts;
    return Array.isArray(items) ? items.filter(p => p && typeof p.id==='string' && typeof p.room==='string' &&
      typeof p.name==='string' && Array.isArray(p.tasks) && p.tasks.length && p.tasks.length<=6 &&
      p.tasks.every(t=>t && typeof t.aid==='string' && typeof t.text==='string')) : [];
  };
  const entry = (d,id) => ({id, room:d.room, name:d.name.trim() || description(d.tasks),
    tasks:d.tasks.map(({aid,text})=>({aid,text:text.trim()}))});
  const currentDraft = (d,st) => !d.pendingId || pending(st).some(p=>
    p.id===d.pendingId && JSON.stringify(p)===d.pendingVersion);
  function saveDraft(d, st, id) {
    if (!currentDraft(d,st)) return fail('The saved draft changed. Reopen it in Work.');
    const row = entry(d,d.pendingId || id);
    const rows = pending(st).filter(p=>p.id!==row.id);
    const saved = st.setWorkflowDrafts([row,...rows]);
    return saved.ok ? {ok:true,row} : saved;
  }
  /* WHAT IS NOT SAVED YET IS STILL THERE AFTER A RESTART (2026-12-22). A new workflow, or changed steps, lived in this page only, so
     closing StarNet lost them without a word. They are kept on this computer for this one station: its words, agents and name, and the
     Inbox words no run has taken yet; never a result. As in a chat's draft, a key is cut out of the words and says so
     (Workstreams.cutKeys). It is cut on both sides of a saved workflow's step, so rebase() takes that step from the station. The
     oldest go first when there are too many.

     TWO WINDOWS OVER ONE SHELF (2026-12-23). A window wrote every draft it held, so closing one nobody had typed in put its old words
     back over the newer ones. Each draft now remembers the row it came from (`kept`), and a row is written only by the window whose
     words differ from that row:
       changed here only → written;   changed there only → taken over;   gone there, untouched here → gone here;
       changed in both → both are kept: this window's under an id of its own, or, in one Inbox, beside the other until a person
       chooses (nothing runs before that). */
  const KEPT='starnet.workflow-drafts.v1', KEPT_INBOX='starnet.workflow-inbox.v1', KEPT_ASKS='starnet.workflow-requests.v1';
  const KEPT_FIELDS=['key','room','name','i','tasks','version','routeVersion','pendingId','pendingVersion','appId','appCreatedAt','requireInput','pinned'];
  const stationKey = st => st?.doc?.()?.meta?.createdAt || 0;
  const text = s => typeof s==='string';
  const wholeDraft = v => {
    try {
      if (!v || ![v.slot,v.room,v.name].every(text) || !Array.isArray(v.tasks) || !v.tasks.length || v.tasks.length>6 ||
          v.tasks.some(t=>!text(t?.aid) || !text(t.text) || (t.id!=null && !text(t.id)))) return false;
      if (v.key==null) return true;
      const steps=JSON.parse(v.version)[10], row=v.routeVersion ? JSON.parse(v.routeVersion) : null;
      return text(v.key) && steps.every(s=>text(s[3])) && (!v.key.startsWith('wf_') || text(row.id));
    } catch (_) { return false; }
  };
  const clean = (k,v) => !text(v) ? v : /ersion$/.test(k) ? JSON.stringify(JSON.parse(v),clean) : Workstreams.cutKeys(v);
  // The words of one box, one text for each version of them.
  const versions = v => [v.text,...(v.others||[])].filter(s=>s.trim());
  const alike = (a,b) => Workstreams.cutKeys(a).trim()===Workstreams.cutKeys(b).trim();
  const others = v => v.others==null || Array.isArray(v.others) && v.others.every(text);
  const fields = (v,names) => Object.fromEntries(names.map(k=>[k,v[k]]));
  // The box keeps the words typed in it while they are still one of the versions.
  const takeText = (v,row) => {
    const all=versions(row), mine=v.typed && text(v.text) ? all.findIndex(s=>alike(s,v.text)) : -1;
    return Object.assign(v,{text:mine<0?all[0]||'':v.text,others:all.filter((_,i)=>i!==Math.max(0,mine)),typed:true});
  };
  // Changed in both windows: every version either of them wrote stays, and one that either of them dropped goes.
  const joinText = (v,row,base) => {
    const mine=versions(v), theirs=versions(row), was=base?versions(base):[], has=(l,s)=>l.some(x=>alike(x,s));
    let all=mine.filter(s=>has(theirs,s) || !has(was,s)).concat(theirs.filter(s=>!has(mine,s) && !has(was,s)));
    if (!all.length) all=mine.concat(theirs);   // each chose its own at the same moment: that is not settled yet
    const box=Math.max(0,all.findIndex(s=>alike(s,v.text)));
    return Object.assign(v,{text:all[box]||'',others:all.filter((_,i)=>i!==box)});
  };
  const SHELVES={
    drafts:{ key:KEPT, max:20, chars:300000,
      whole:v=>wholeDraft(v) && {...v,i:Math.max(0,Math.min(v.i|0,v.tasks.length-1))},
      row:v=>fields(v,KEPT_FIELDS),
      // what a person wrote or chose. The open step and the version the edits started from are carried along, never compared.
      words:v=>JSON.stringify([v.key||null,v.room,v.name,v.tasks.map(t=>[t.id||null,t.aid,t.text]),v.appId??null,v.appCreatedAt??null,v.requireInput===true]),
      take:(v,row)=>Object.assign(v,fields(row,KEPT_FIELDS),{i:Math.min(v.i|0,row.tasks.length-1),dirty:true}),
      same:(v,row)=>(v.key||null)===(row.key||null) },   // saved, or taken off its workflow, since: another draft now
    // slot: the draft or workflow these words were typed in; view: enough of it to show them when nothing else of it is left;
    // others: what was typed in the same Inbox in another window at the same time
    inbox:{ key:KEPT_INBOX, max:40, chars:300000,
      whole:v=>v && text(v.slot) && text(v.text) && others(v) && versions(v).length>0 && (!v.view || wholeDraft({slot:v.slot,...v.view,key:null})) && v,
      row:v=>{ const [first,...rest]=versions(v); return {text:first||'',others:rest.length?rest:undefined,view:v.view && !v.view.pendingId ? fields(v.view,['key','room','name','tasks']) : undefined}; },
      take:(v,row)=>Object.assign(takeText(v,row),{sent:false}),
      words:v=>JSON.stringify(versions(v).map(s=>s.trim()).sort()), same:(v,row)=>v.slot===row.slot, join:joinText },
    // slot: the schedule whose own request these words were typed for (workflowedit.js words()); line: its workflow; from: that request
    asks:{ key:KEPT_ASKS, max:40, chars:200000,
      whole:v=>v && [v.slot,v.line,v.from,v.text].every(text) && others(v) && v,
      row:v=>({...fields(v,['line','from','text']),others:v.others?.length?v.others:undefined}),
      take:(v,row)=>Object.assign(takeText(v,row),{line:row.line,from:row.from,mine:false}),
      words:v=>JSON.stringify([v.line,v.from,versions(v).map(s=>s.trim()).sort()]), same:(v,row)=>v.slot===row.slot, join:joinText }
  };
  function shelf(st, kind) {
    const {key,max,chars,whole,row:pack,words,same,join,take:copy}=SHELVES[kind];
    const packed=(v,slot)=>JSON.parse(JSON.stringify({slot,...pack(v)},clean));
    const take=(v,row)=>Object.assign(copy(v,JSON.parse(JSON.stringify(row))),{kept:row});   // a copy: what is typed next must not change the row it is compared with
    let seen=new Map(), made=0;   // id → the row this window last read or wrote there
    // null = nothing of this station can be read there, which is not the same as "every draft was cleared"
    const read=raw=>{
      try {
        const doc=JSON.parse(raw);
        return doc.station===stationKey(st) && Array.isArray(doc.drafts) ? new Map(doc.drafts.map(whole).filter(Boolean).map(v=>[v.slot,v])) : null;
      } catch (_) { return null; }
    };
    /* `live`: everything this window holds of this kind. `closing`: the last chance to note the open step too.
       → what changed for the page: add [row], to take() · replace [draft], already taken over · gone [draft] · forked [draft] ·
         unkept [draft], whose words are on this page only: closing it would lose them */
    function sync(live=[], closing=false) {
      const out={add:[],replace:[],gone:[],forked:[],unkept:[]};
      if (typeof Workstreams==='undefined' || !Workstreams.cutKeys) return out;
      let raw=null;
      try { raw=localStorage.getItem(key); } catch (_) {}
      const there=read(raw), rows=new Map(there||[]), mine=new Map(), left=new Set();
      const full=!!there && (there.size>=max || raw.length>chars*.9);   // a missing row may only have been the oldest of too many
      const joined=new Map(), put=(v,row)=>{ mine.set(row.slot,{v,row}); rows.set(row.slot,row); };
      for (const v of live) if (v.kept && (seen.get(v.kept.slot)!==v.kept || !same(v,v.kept))) v.kept=null;
      const claimed=new Set(live.map(v=>v.kept?.slot));
      for (const v of [...live].sort((x,y)=>!x.kept-!y.kept)) {
        const id=v.kept?.slot || v.slot, theirs=rows.get(id), free=!mine.has(id);
        const base=v.kept || (!claimed.has(id) && seen.get(id)) || null;   // cleared here and begun again
        const row=packed(v,id), now=words(row), changed=!v.kept || now!==words(v.kept);
        if (changed && v.words!==now) { v.words=now; v.at=Date.now(); }
        row.at=changed?v.at:v.kept.at;
        if (!theirs && !changed && there && !full) { out.gone.push(v); v.kept=null; }
        else if (free && theirs && words(theirs)===now) { closing?put(v,row):mine.set(id,{v,row:theirs}); }
        else if (free && theirs && !changed) { out.replace.push(take(v,theirs)); mine.set(id,{v,row:theirs}); }
        else if (!theirs || free && base && words(theirs)===words(base)) put(v,row);
        else if (join) {
          joined.set(id,theirs); out.replace.push(join(v,theirs,base)); put(v,{...packed(v,id),at:Date.now()});
        } else {
          left.add(id);   // both are kept. A plan waiting for space is saved once, so this one becomes a new workflow
          v.pendingId=v.pendingVersion=null; out.forked.push(v);
          put(v,{...packed(v,'draft-'+Date.now().toString(36)+'-'+(++made)+Math.random().toString(36).slice(2,8)),at:v.at});
        }
      }
      for (const [id,row] of there||[]) if (!mine.has(id)) {
        const was=seen.get(id);
        if (was && words(was)===words(row)) rows.delete(id);   // saved, run or cleared here
        else out.add.push(row);
      }
      let room=chars;
      const kept=[...rows.values()].sort((x,y)=>(x.at||0)-(y.at||0)).slice(-max).reverse().filter(v=>(room-=JSON.stringify(v).length)>=0).reverse();
      const doc=JSON.stringify({station:stationKey(st),drafts:kept}), held=new Set(kept);
      let ok=true;
      if (doc!==raw && (there || kept.length)) try { localStorage.setItem(key,doc); } catch (_) { ok=false; }   // no room or no storage: the page still holds them, and the next change tries again
      if (!ok) { out.add=out.add.filter(row=>!left.has(row.slot)); out.forked=[]; }
      const next=new Map(ok?[]:seen);
      for (const row of out.add) next.set(row.slot,row);
      for (const [id,{v,row}] of mine) {
        if (ok ? held.has(row) : there?.get(id)===row) next.set(id,v.kept=row);
        else if (ok) v.kept=null;
        else if (joined.has(id)) next.set(id,v.kept=joined.get(id));   // not kept, but met: what is chosen here must not meet it again
      }
      seen=next;
      out.unkept=live.filter(v=>!out.gone.includes(v) && !(v.kept && words(packed(v,v.kept.slot))===words(v.kept)));
      return out;
    }
    // `pass`: the page has no place for that row now. It stays where it is and is offered again.
    return { sync, take, pass:row=>{ seen.delete(row.slot); } };
  }
  // A step that failed because of its model says so in the chat's words (friendlyerror.js), never "NOVA failed: openrouter http 402".
  // Any other reason, and one Friendly cannot name, keeps the words the station gave it.
  // The station's reason names an agent by its inner id (sidecar/routing/line-fire.js STOP_WORDS: 'rhea failed: …'): the page says the name (r6bad-7).
  // No lookbehind: a Mac below Safari 16.4 could not read this file at all (macOS 11 is supported, scripts/lib/engine-floor.json).
  const ID_AT=[/^()(\S{1,80})(?= (?:failed|did not finish|was stopped|produced no output|returned nothing)\b)/, /^(the sidecar restarted while )(\S{1,80})(?= was working)/, /( stopped at )(\S{1,80})(?= —)/, /^(the belt from )(\S{1,80})(?= does not reach)/];
  const byName=t=>ID_AT.reduce((s,at)=>s.replace(at, (all, before, id)=>before+((typeof App!=='undefined' && typeof App.agentName==='function' && App.agentName(id)) || id)), t);
  function plainWhy(said) {
    const t=byName(typeof LineVerdict!=='undefined' && LineVerdict.plainGate ? LineVerdict.plainGate(said||'') : String(said||'')), m=/^(.{1,80}?) failed: ([\s\S]+)$/.exec(t);
    if (!m || typeof Friendly==='undefined' || typeof Friendly.friendlyError!=='function') return t;
    try {
      const v=Friendly.friendlyError(m[2]);
      if (v && v.kind && v.kind!=='unknown' && v.userMessage) return m[1]+' could not finish. '+v.userMessage;
      return /\bhttp \d{3}\b/i.test(m[2])?m[1]+' could not finish. The AI provider answered with an error: '+m[2].replace(/[\s.]+$/,'')+'.':t;
    } catch (_) { return t; }
  }
  function recorded(doc, record) {
    const plans=Array.isArray(doc.meta?.workflowDrafts) ? doc.meta.workflowDrafts : [];
    if (record.row) return plans.some(p=>p.id===record.row.id && p.room===record.row.room && p.name===record.row.name &&
      p.tasks?.length===record.row.tasks.length && p.tasks.every((t,i)=>
        t.aid===record.row.tasks[i].aid && t.text===record.row.tasks[i].text));
    const props = new Map(doc.props.map(p=>[p.id,p]));
    const intake=props.get(record.intakeId);
    return !!intake && (intake.label || '')===record.label && props.has(record.outbox) &&
      (!record.prior || !plans.some(p=>p.id===record.prior)) &&
      record.tasks.every(t=>props.get(t.id)?.agentId===t.aid && props.get(t.id).brief===t.text);
  }
  function planFor(d, st, env, name) {
    return env.builder.plan(st.serialize(), { name, where:st.roomById(d.room).name,
      shape:d.tasks.map(()=>'GENERALIST'), steps:d.tasks.map((t,i)=>({step:i+1, agent:t.aid, instructions:t.text.trim()})) }, env);
  }
  // Try a small extension on a copy. Never square off a shaped room, move
  // another room, or spend a floor edit just to show an option.
  function spaceFor(d, st, env) {
    const r=st.roomById(d.room);
    if (d.key || !r || validate(d,env)) return null;
    const fits = copy => {
      const res = planFor(d,copy,env,d.name.trim() || description(d.tasks));
      const part = res.plan?.spec?.parts?.[0];
      return res.ok && res.plan.ready && !part?.room && part?.roomId===d.room && part.lines.length===1 &&
        verify({roomId:d.room,steps:part.lines[0].steps},d.room,d.tasks);
    };
    if (fits(st)) return {place:true};
    if (r.rects?.length!==1) return null;
    const before=r.rects[0];
    for (let n=1;n<=4;n++) for (const edge of ['y2','x2','y1','x1']) {
      const rect={...before,[edge]:before[edge]+(edge.endsWith('1')?-n:n)};
      if (!st.canPlaceRoom([rect],r.kind,r.id).ok) continue;
      const probe=env.WorldModel.create(st.serialize());
      if (probe.resizeRoom(d.room,rect).ok && fits(probe)) return {rect,n};
    }
    return null;
  }
  function save(d, st, env, read, expand=false) {
    if (!currentDraft(d,st)) return fail('The saved draft changed. Reopen it in Work.');
    if (expand) {
      const space=spaceFor(d,st,env);
      if (!space) return fail('No clear space here. Choose another room above.');
      return st.transact(()=>{
        if (space.rect) {
          const resized=st.resizeRoom(d.room,space.rect);
          if (!resized.ok) return resized;
        }
        return save(d,st,env,read);
      },'PLACE WORKFLOW');
    }
    const error = validate(d, env);
    if (error) return fail(error);
    const room = st.roomById(d.room);
    if (!room?.name) return fail('Choose a named room.');
    const name = d.name.trim() || description(d.tasks);
    const prev = d.key && read(st, d.key);
    if (d.key && (!prev || sig(prev) !== d.version)) return fail('This workflow changed. Reopen it before saving.');
    if (prev && (!simple(prev) || prev.steps.some((s,i)=>s.id !== d.tasks[i]?.id)))
      return fail('Use the layout editor for this route. Your conveyor is unchanged.');
    if (prev && verify(prev, d.room, d.tasks) && prev.name === name) return {ok:true, key:prev.key};
    let plan;
    if (!prev) {
      const res = planFor(d,st,env,name);
      if (!res.ok) return fail(res.error || 'No clear path. Choose another room.');
      plan = res.plan;
      const part = plan.spec.parts?.[0];
      if (!plan.ready) return fail(plan.blocking?.join(' · ') || 'Check these assignments.');
      if (plan.spec.parts.length !== 1 || part.room || part.roomId !== d.room || part.lines.length !== 1 ||
          !verify({roomId:part.roomId,steps:part.lines[0].steps},d.room,d.tasks))
        return fail('Couldn’t fit these steps together in this room. Try another room.');
    }
    return st.transact(() => {
      let key = d.key;
      if (!prev) {
        const built = env.builder.apply(st, plan, env);
        if (!built.ok) return fail(built.error || 'Couldn’t place this conveyor.');
        key = built.lines?.[0]?.lineId;
      } else {
        let last;
        for (const [i,t] of d.tasks.entries()) {
          const old = prev.steps[i];
          let id = old?.id;
          if (!old) {
            const r = prev.steps.some(s=>s.workstation)
              ? st.insertBayBetween(last,prev.outbox,{role:'GENERALIST',w:2,h:2,block:true})
              : env.LineEdit.run(st,last,'insertStep',{from:last,to:prev.outbox,role:'GENERALIST'},{tidy:false});
            if (!r.ok || !(r.id || r.focus)) return fail(r.msg || 'No room to extend the conveyor here. Free some space first.');
            id = r.id || r.focus;
          }
          if (old?.agentId !== t.aid) {
            const r = st.assignPropAgent(id,t.aid,{onboard:true});
            if (!r.ok) return r;
          }
          if (old?.brief !== t.text.trim()) {
            const r = st.setPropBrief(id,t.text.trim());
            if (!r.ok) return r;
          }
          last = id;
        }
        if (prev.name !== name) {
          const r = st.setPropLabel(prev.intakeId, name);
          if (!r.ok) return r;
        }
      }
      const l = key && read(st, key);
      if (!verify(l, d.room, d.tasks) || !l.ready?.ready ||
          (prev && (l.intakeId !== prev.intakeId || l.outbox !== prev.outbox)) ||
          l.steps.some(s => { const p = st.propById(s.id); return !p || st.roomAt(p.x,p.y) !== d.room; }))
        return fail('Couldn’t keep every step connected in this room. The previous layout is intact.');
      if (d.pendingId) {
        const cleared=st.setWorkflowDrafts(pending(st).filter(p=>p.id!==d.pendingId));
        if (!cleared.ok) return cleared;
      }
      return { ok:true, key };
    }, prev ? 'EDIT WORKFLOW' : 'CREATE WORKFLOW');
  }
  return { simple, sig, target, validate, description, tasksOf, verify, rebase, save, pending, saveDraft, stationKey, KEPT:[KEPT,KEPT_INBOX,KEPT_ASKS], shelf, spaceFor, recorded, plainWhy };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = StripModel;
