/* Workflow strip edits are graph operations. Keep all saved entry IDs and
   verify what the station actually compiled before allowing a dispatch. */
const StripModel = (() => {
  'use strict';
  const fail = msg => ({ ok: false, msg });
  const sig = l => l && JSON.stringify([l.key,l.roomId,l.name,l.intakes,l.intakeId,l.outboxes,l.flow?.order,l.flow?.gates,
    l.sends,l.senderNames,l.steps.map(s => [s.id,s.agentId,s.role,s.brief,s.hands,s.label,s.workstation?.id])]);
  function target(lines, propId) {
    if (!propId) return null;
    const found = [];
    for (const l of lines) {
      const index = l.steps.findIndex(s => s.id === propId || s.workstation?.id === propId);
      const result = l.outboxes.includes(propId);
      if (result || index >= 0 || (l.intakes || [l.intakeId]).includes(propId))
        found.push({ line: l, index: result ? l.steps.length - 1 : Math.max(0,index), result });
    }
    return found.length === 1 ? found[0] : null;
  }
  const simple = l => l && (l.intakes || [l.intakeId]).length === 1 && l.outboxes.length === 1 &&
    !l.flow?.gates?.length && !l.loops && !l.sends?.length && !l.senderNames?.length && !!l.roomId &&
    l.steps.length >= 1 && l.steps.length <= 6 && l.steps.every(s => s.role === 'GENERALIST' && !s.hands);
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
  function save(d, st, env, read) {
    const error = validate(d, env);
    if (error) return fail(error);
    const room = st.roomById(d.room);
    if (!room?.name) return fail('Choose a named room.');
    const name = d.name.trim() || description(d.tasks);
    const prev = d.key && read(st, d.key);
    if (d.key && (!prev || sig(prev) !== d.version)) return fail('This workflow changed. Reopen it before saving.');
    if (prev && (!simple(prev) || prev.steps.some((s,i)=>s.id !== d.tasks[i]?.id)))
      return fail('Use Advanced to change this route. Your conveyor is unchanged.');
    if (prev && verify(prev, d.room, d.tasks) && prev.name === name) return {ok:true, key:prev.key};
    let plan;
    if (!prev) {
      const res = env.builder.plan(st.serialize(), { name, where:room.name,
        shape:d.tasks.map(()=>'GENERALIST'), steps:d.tasks.map((t,i)=>({step:i+1, agent:t.aid, instructions:t.text.trim()})) }, env);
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
            const r = st.assignPropAgent(id,t.aid);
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
      return { ok:true, key };
    }, prev ? 'EDIT WORKFLOW' : 'CREATE WORKFLOW');
  }
  return { simple, sig, target, validate, description, tasksOf, verify, save };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = StripModel;
