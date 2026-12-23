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
     closing StarNet lost them without a word. They are kept on this computer for this one station: its words, agents and name, never
     Inbox text or a result. As in a chat's draft, a key is cut out of the words and says so (Workstreams.cutKeys). It is cut on both
     sides of a saved workflow's step, so rebase() takes that step from the station. The oldest go first when there are too many. */
  const KEPT='starnet.workflow-drafts.v1', KEPT_MAX=20, KEPT_CHARS=300000;
  const KEPT_FIELDS=['slot','key','room','name','i','tasks','version','routeVersion','pendingId','pendingVersion','appId','appCreatedAt','requireInput','pinned'];
  const stationKey = st => st?.doc?.()?.meta?.createdAt || 0;
  const wholeDraft = v => {
    try {
      if (!v || [v.slot,v.room,v.name].some(s=>typeof s!=='string') || !Array.isArray(v.tasks) || !v.tasks.length || v.tasks.length>6 ||
          v.tasks.some(t=>typeof t?.aid!=='string' || typeof t.text!=='string' || (t.id!=null && typeof t.id!=='string'))) return false;
      if (v.key==null) return true;
      const steps=JSON.parse(v.version)[10], row=v.routeVersion ? JSON.parse(v.routeVersion) : null;
      return typeof v.key==='string' && steps.every(s=>typeof s[3]==='string') && (!v.key.startsWith('wf_') || typeof row.id==='string');
    } catch (_) { return false; }
  };
  function keptDrafts(st) {
    try {
      const kept=JSON.parse(localStorage.getItem(KEPT));
      return kept.station===stationKey(st) && Array.isArray(kept.drafts) ? kept.drafts.filter(wholeDraft)
        .map(v=>({...v, i:Math.max(0,Math.min(v.i|0,v.tasks.length-1))})) : [];
    } catch (_) { return []; }
  }
  // `known` names every draft this window has read or written. Another window's stay as they are.
  function keepDrafts(st, known, drafts) {
    if (typeof Workstreams==='undefined' || !Workstreams.cutKeys) return;
    const clean = (k,v) => typeof v!=='string' ? v : /ersion$/.test(k) ? JSON.stringify(JSON.parse(v),clean) : Workstreams.cutKeys(v);
    let room=KEPT_CHARS;
    try {
      const rows=[...keptDrafts(st).filter(v=>!known.has(v.slot)), ...drafts.map(v=>JSON.parse(JSON.stringify(Object.fromEntries(KEPT_FIELDS.map(k=>[k,v[k]])),clean)))]
        .slice(-KEPT_MAX).reverse().filter(v=>(room-=JSON.stringify(v).length)>=0).reverse();
      if (rows.length) localStorage.setItem(KEPT,JSON.stringify({station:stationKey(st),drafts:rows}));
      else if (known.size) localStorage.removeItem(KEPT);
    } catch (_) {}   // no room or no storage: the page still holds them
  }
  // A step that failed because of its model says so in the chat's words (friendlyerror.js), never "NOVA failed: openrouter http 402".
  // Any other reason, and one Friendly cannot name, keeps the words the station gave it.
  function plainWhy(said) {
    const t=typeof LineVerdict!=='undefined' && LineVerdict.plainGate ? LineVerdict.plainGate(said||'') : String(said||''), m=/^(.{1,80}?) failed: ([\s\S]+)$/.exec(t);
    if (!m || typeof Friendly==='undefined' || typeof Friendly.friendlyError!=='function') return t;
    try { const v=Friendly.friendlyError(m[2]); return v && v.kind && v.kind!=='unknown' && v.userMessage ? m[1]+' could not finish. '+v.userMessage : t; } catch (_) { return t; }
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
  return { simple, sig, target, validate, description, tasksOf, verify, rebase, save, pending, saveDraft, stationKey, keptDrafts, keepDrafts, spaceFor, recorded, plainWhy };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = StripModel;
