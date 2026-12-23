/* Editing a Work schedule crosses two stores. Freeze the exact jobs during
   the normal station save. Only the confirmed, matching revision can release
   them. A crashed window leaves work paused, never a new unattended trigger. */
'use strict';
const crypto=require('node:crypto');
const Store=require('./cron-store');
const Mint=require('./mint-ledger');
const Pipeline=require('../frontend/app/pipeline');
const {note:failNote}=require('./failopen.js');
const key=/^wf_[a-f0-9]{24}$/;
const changed='The workflow or schedule changed. Reopen it in Work and review the steps.';
const renamed='This schedule names another agent than the first step of its workflow has now. Open its MANAGE › EDIT TASK in SCHEDULES and save to put that right.';
const interrupted='Could not confirm the schedule. Check it in Work before resuming.';
const reservations=new Map();
const stale=()=>{ throw new Refusal(changed); };
class Refusal extends Error {}
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Intake receipts are regenerated when the host writes the jobs file. They are never dispatch inputs.
const frozen=jobs=>jobs.map(({intakeBinding,...job})=>job);
const steps=tasks=>tasks.map(t=>({aid:t.aid,text:t.text}));
const fingerprint=row=>digest([row.id,steps(row.tasks)]);
const lineOf=job=>String(job?.dockId||'').slice(0,27);
const forLine=(jobs,id)=>jobs.filter(j=>j.runsLine===true && j.state!=='completed' && String(j.dockId||'').startsWith(id+'_d'));
function saved(id,read) {
  const state=read(), raw=state?.doc?.station?.meta?.workflows;
  if(state?.status!=='ok' || !Array.isArray(raw) || raw.filter(w=>w?.id===id).length!==1) stale();
  const row=Pipeline.workflowRows(raw).find(r=>r.id===id);
  if(row?.mode!=='saved') stale();
  return row;
}
function expire(now) {
  for(const [token,r] of reservations) if(r.until<=now) reservations.delete(token);
}
// Called by the common Run Now and timer preflight. A floor-only change,
// rename or app selection does not change what an operator is asked to do.
function assertReady(job,read,now) {
  if(!job?.runsLine) return;
  const id=String(job.dockId||'').slice(0,27);
  // Put away in Work: there is nothing to review. The station refuses the run and says that it was archived.
  if(key.test(id) && Pipeline.workflowRows(read()?.doc?.station?.meta?.workflows).find(r=>r.id===id)?.mode==='archived') return;
  // Steps that are not the approved ones come first: the review in Work puts all of it right, the agent too.
  if(job.workflowBinding && (!key.test(id) || job.workflowBinding!==fingerprint(saved(id,read)))) stale();
  if(key.test(id)) {
    // The step decides who starts. A schedule that names somebody else can never run: say so before it spends a run on it.
    const first=Pipeline.workflowRows(read()?.doc?.station?.meta?.workflows).find(r=>r.id===id)?.tasks[0];
    if(first && first.id===job.dockId && first.aid!==job.agentId) throw new Refusal(renamed);
  }
  if(!job.workflowBinding) {
    if(!key.test(id)) return;
    // A schedule starts at the first step. If an Undo put another step in
    // front of the one it names, never run the workflow from the middle.
    const row=Pipeline.workflowRows(read()?.doc?.station?.meta?.workflows).find(r=>r.id===id);
    if(row?.tasks.findIndex(t=>t.id===job.dockId)>0) stale();
    return;
  }
  expire(now);
  if([...reservations.values()].some(r=>r.id===id)) throw new Refusal('Saving this workflow. Wait for it to finish.');
}
// Manual submissions and schedule saves share one per-line exclusion boundary.
// A legacy unaddressed sample could pick any intake. A named sample only
// conflicts with a hold on its own line. Compare every submitted step against
// the armed plan, including downstream instructions that kept the same agent.
function manualConflict(line,plan,expectedSteps,now) {
  expire(now);
  if([...reservations.values()].some(r=>!line || r.id===line))
    return 'Saving this workflow. Wait for it to finish.';
  if(expectedSteps===undefined) return null;
  const bays=(plan.dockBays||[]).filter(b=>b.workflow && b.lineId===line);
  if(!key.test(line) || !Array.isArray(expectedSteps) || !bays.length || bays.length!==expectedSteps.length ||
     bays.some((b,i)=>{
       const s=expectedSteps[i];
       return b.agentId!==s?.aid || b.brief!==s.text || s.id!==undefined && b.propId!==s.id;
     }))
    return changed;
  return null;
}
/* A SCHEDULE'S OWN REQUEST. A schedule made in WORK asks for its first step's words. One can also carry a request of its own, sent along
   with that step. When the step changes, the two may no longer agree, so nobody but the person decides which one runs ask for: the
   review shows the request, and the save is refused until its choice comes with it, whatever sent it. */
const MAX_REQUEST=8000;
const words=text=>String(text||'').replace(/\r\n?/g,'\n').trim();
/* Words that were step 1's when the schedule was tied to its steps are no request of its own: they follow step 1 at the next review.
   workflowWords marks them ('step'). One from before that mark was kept may only have its automatic name, which was made of its words: whether
   somebody wrote them is not known ('earlier'), so the pages do not say it, and what it sends changes only by a choice. */
const mark=(job,first)=>{
  const {workflowWords,...rest}=job;
  return words(job.prompt)===words(first.text)?{...rest,workflowWords:digest(words(job.prompt))}:rest;
};
const follows=job=>!!job.workflowWords && job.workflowWords===digest(words(job.prompt));
const stepWords=job=>job?.runsLine!==true || !key.test(lineOf(job))?'':follows(job)?'step':
  Store.autoName(job.prompt) && Store.autoName(job.prompt)===(job.meta?.autoName || String(job.name||'').trim())?'earlier':'';
/* EVERY SCHEDULE IS TIED TO THE STEPS IT WAS MADE FOR, not only one that went through a review: at the write that makes it, and at the first
   start for one an older build made. What it sends stays as it is. While the saved floor and the station's plan differ, an edit is on its way
   and it is tied a moment later (keepTied). One that cannot start (another first step, another agent) is left for the words that say so.
   A request put back to step 1's own words in EDIT TASK is marked as those words again. */
const untied=job=>job?.runsLine===true && !job.workflowBinding && job.state!=='completed' && key.test(lineOf(job));
function bind(jobs,read,getPlan) {
  const open=j=>untied(j) || j?.runsLine===true && !!j.workflowBinding && !follows(j);
  if(!Array.isArray(jobs) || !jobs.some(open)) return jobs;
  let rows=[],plan=null;
  try {
    plan=getPlan();
    if(jobs.some(j=>untied(j) && ours(j,armed(plan,lineOf(j))[0]))) { const state=read(); if(state?.status==='ok') rows=Pipeline.workflowRows(state.doc?.station?.meta?.workflows); }
  } catch (_) { return jobs; }   // a held floor, or a save that could not be read: looked at again
  return jobs.map(j=>{
    if(!open(j)) return j;
    const id=lineOf(j), bays=armed(plan,id);
    if(j.workflowBinding) return bays.length && j.workflowBinding===fingerprint({id,tasks:bays}) && words(j.prompt)===words(bays[0].text)?mark(j,bays[0]):j;
    const row=rows.find(r=>r.id===id && r.mode==='saved');
    return row && ours(j,row.tasks[0]) && fingerprint({id,tasks:bays})===fingerprint(row)?mark({...j,workflowBinding:fingerprint(row)},row.tasks[0]):j;
  });
}
const ours=(job,first)=>!!first && first.id===job.dockId && first.aid===job.agentId;
// From the station's start on: the schedules an older build made, and one made while its floor could not be read or was still being saved.
function keepTied({jobs,tie,write,every=5000}) {
  const look=async()=>{
    const now=jobs();
    if(Array.isArray(now) && now.some(untied) && tie(now).some((j,i)=>j!==now[i])) await write(list=>list);
  };
  const go=()=>look().catch(e=>failNote('cron.tie-schedules',e));
  setInterval(go,every).unref();
  return go();
}
const armed=(plan,id)=>(plan?.dockBays||[]).filter(b=>b.workflow && b.lineId===id).map(b=>({id:b.propId,aid:b.agentId,text:b.brief}));
function requestFor(j,next,ask,choice,ctx) {
  if(!choice) {
    if(ask) throw new Refusal('This workflow has a schedule with its own request. Choose what its runs ask for before changing step 1.');
    return j.prompt;
  }
  if(choice.use==='step') return next.text;
  if(choice.use!=='own') stale();
  if(choice.text===undefined || words(choice.text)===words(j.prompt)) return j.prompt;
  const text=typeof choice.text==='string'?words(choice.text):'';
  if(!text || text.length>MAX_REQUEST) throw new Refusal('Write the schedule’s request in 1 to 8,000 characters, or use step 1 only.');
  if(!ctx.scan(text).ok) throw new Refusal('Check the schedule’s own request before saving.');
  return text;
}
function checkIdle(id,ctx) {
  if(ctx.running(id)) throw new Refusal('Wait for this workflow to finish before changing its steps.');
}
function prepare(spec,ctx,jobs,saving=false) {
  const {id,tasks}=spec;
  if(!key.test(id) || ctx.degraded()) stale();
  checkIdle(id,ctx);
  const before=saved(id,ctx.read), target={...before,tasks};
  if(!Pipeline.workflowRows([target]).length) stale();
  const linked=forLine(jobs,id);
  if(!linked.length) return {before,summary:[]};
  if(new Set(linked.map(j=>j.id)).size!==linked.length) stale();
  if([...reservations.values()].some(r=>r.id===id)) throw new Refusal('Another window is saving this workflow.');
  const edits=steps(tasks);
  for(const step of edits) {
    if(!ctx.scan(step.text).ok) throw new Refusal('Check the instructions before scheduling these steps.');
    const invalid=new Refusal('Choose a current crew member for each step.');
    let aid;
    try { aid=ctx.parseAgent(step.aid); } catch (_) { throw invalid; }
    if(aid!==step.aid || !ctx.hasAgent(aid)) throw invalid;
  }
  const nextById=new Map(), prompts=new Map();
  const named=shownNames(()=>({lines:[{lineId:id,name:before.name}],dockBays:before.tasks.map(t=>({propId:t.id,brief:t.text}))}));
  const summary=linked.map(j=>{
    if(j.blockedConfig || j.state==='blocked_config') throw new Refusal('Check the blocked schedule before editing these steps.');
    if(ctx.leases.has(j.id) || j.fireClaim || j.retryCount || j.retryAnchorAt || j.personAskedAt && j.personAskedAt===j.nextRunAt)
      throw new Refusal('Wait for the current scheduled run or retry to finish.');
    const old=before.tasks.find(t=>t.id===j.dockId), next=edits[0];
    // Steps that changed without a review (Undo in Build Mode, an older station put back) left this schedule waiting. The review of the
    // steps as they are now moves it to the first of them, whoever that was before, and asks about the words it still carries.
    const waits=!!j.workflowBinding && j.workflowBinding!==fingerprint(before);
    if(!waits && (!old || old.aid!==j.agentId))
      throw new Refusal('A schedule starts at a missing or reassigned step. Check it in Schedules.');
    if(j.script || j.noAgent || j.skills?.length && j.agentId!==next.aid)
      throw new Refusal('Check this schedule’s script or agent skills in Schedules first.');
    if(j.enabled && !(Date.parse(j.nextRunAt)>ctx.now()+15000))
      throw new Refusal('A schedule is due. Wait for it to finish or pause it first.');
    const custom=!follows(j) && ![old?.text,next.text].some(text=>words(text)===words(j.prompt));
    const ask=custom && (waits || old.text!==next.text || old.aid!==next.aid);
    const prompt=custom?requestFor(j,next,ask && saving,saving && spec.requests?.[j.id],ctx):next.text;
    prompts.set(j.id,prompt);
    nextById.set(j.id,{...j,agentId:next.aid,prompt});
    return {id:j.id,enabled:j.enabled===true,at:j.nextRunAt,custom,
      ...(custom?{ask,name:named(j) || '',request:j.prompt,...(stepWords(j)==='earlier'?{earlier:true}:{})}:{}),
      approvals:!!j.unattendedGrants?.length && (j.workflowBinding || fingerprint(before))!==fingerprint(target)};
  });
  // A collision on the boot sweep's exact key would delete a schedule on restart.
  const planned=jobs.map(j=>nextById.get(j.id)||j);
  checkDuplicates(jobs,planned);
  return {before,edits,summary,prompts,stamp:digest([before,edits,frozen(linked)])};
}
function checkDuplicates(old,planned) {
  const prior=new Set(Mint.sweepDuplicates(old).removed.map(j=>j.id));
  if(Mint.sweepDuplicates(planned).removed.some(j=>!prior.has(j.id)))
    throw new Refusal('These changes would duplicate another schedule. Rename one of the schedules first.');
}
async function hold(spec,ctx) {
  const ticket=crypto.randomBytes(24).toString('hex');
  const {id}=spec;
  let record;
  await ctx.withCronWrite(jobs=>{
    const plan=prepare(spec,ctx,jobs,true);
    if(!plan.stamp || !spec.stamp || plan.stamp!==spec.stamp) stale();
    const old=forLine(jobs,id);
    const held=old.map(j=>({...j,enabled:false,state:'paused',disabledReason:'workflow-edit',
      workflowBinding:j.workflowBinding || fingerprint(plan.before)}));
    record={...plan,id,old,held:digest(frozen(held)),until:ctx.now()+120000};
    const byId=new Map(held.map(j=>[j.id,j]));
    return jobs.map(j=>byId.get(j.id)||j);
  });
  if(!record || digest(frozen(forLine(ctx.jobs(),id)))!==record.held) throw new Refusal(interrupted);
  reservations.set(ticket,record);
  return {ticket};
}
async function finish({ticket,cancel},ctx) {
  const r=reservations.get(ticket);
  if(!r) throw new Refusal(interrupted);
  let paused=false,final;
  await ctx.withCronWrite(jobs=>{
    if(ctx.degraded() || reservations.get(ticket)!==r || ctx.now()>=r.until) stale();
    checkIdle(r.id,ctx);
    const held=forLine(jobs,r.id), row=saved(r.id,ctx.read);
    if(digest(frozen(held))!==r.held || held.some(j=>ctx.leases.has(j.id))) stale();
    if(cancel===true) {
      if(digest(row)!==digest(r.before)) stale();
    } else if(digest(steps(row.tasks))!==digest(r.edits) ||
              row.appId!==r.before.appId || row.appCreatedAt!==r.before.appCreatedAt) stale();
    // The original rows are restored only after byte-for-byte comparison with
    // the holds. A concurrent pause, transfer or timing change always wins.
    const updated=r.old.map((j,i)=>{
      let next=j;
      if(cancel!==true) {
        const step=row.tasks[0], patch={};
        if(j.dockId!==step.id) patch.dockId=step.id;
        if(j.agentId!==step.aid) patch.agentId=step.aid;
        const prompt=r.prompts.get(j.id), old=r.before.tasks.find(t=>t.id===j.dockId);
        if(prompt!==j.prompt) patch.prompt=prompt;
        if(r.summary[i].approvals || Store.grantsRevokedByEdit(j,patch).length) patch.unattendedGrants=[];
        next=mark({...Store.updateJob([Store.keepAutoName(j,old?.text)],j.id,patch)[0],workflowBinding:fingerprint(row)},step);
      }
      // Never replay an occurrence that came due during an interrupted save.
      if(next.enabled && !(Date.parse(next.nextRunAt)>ctx.now())) {
        paused=true;
        return Store.pauseJob([next],next.id)[0];
      }
      return next;
    });
    final=digest(frozen(updated));
    const byId=new Map(updated.map(j=>[j.id,j]));
    const planned=jobs.map(j=>byId.get(j.id)||j);
    if(cancel!==true) checkDuplicates(jobs,planned);
    return planned;
  });
  if(!final || digest(frozen(forLine(ctx.jobs(),r.id)))!==final) throw new Refusal(interrupted);
  reservations.delete(ticket);
  return {paused};
}
async function handle(spec,ctx) {
  const {json}=ctx;
  try {
    expire(ctx.now());
    if(spec.op==='review') {
      const {before,summary,stamp}=prepare(spec,ctx,ctx.jobs());
      return json(200,{ok:true,before,summary,stamp});
    }
    if(spec.op==='hold') return json(200,{ok:true,...await hold(spec,ctx)});
    if(spec.op==='finish') return json(200,{ok:true,...await finish(spec,ctx)});
    return json(400,{error:'Check this workflow edit.'});
  } catch(e) {
    return json(e instanceof Refusal?409:503,{error:e instanceof Refusal?e.message:interrupted});
  }
}
/* WHAT A WORKFLOW'S SCHEDULE IS CALLED. WORK gives it a name made of the first step's words, which nobody chose and nobody changes when
   the workflow is renamed. While it still has that name (meta.autoName, or the words themselves on one made before that was kept) it
   is shown under the workflow's own name, as the station's plan has it now. A name somebody typed stays. */
function shownNames(getPlan) {
  return job=>{
    const id=String(job?.dockId||'').slice(0,27), name=String(job?.name||'').trim(), kept=job?.meta?.autoName;
    if(job?.runsLine!==true || !key.test(id)) return job?.name;
    // a held floor names nothing: the stored name is shown
    let plan;
    try { plan=getPlan(); } catch (_) { return job.name; }
    // One made before the mark was kept and given a request of its own since still has its step's words for a name.
    const auto=kept?[kept]:[job.prompt,plan?.dockBays?.find(b=>b.propId===job.dockId)?.brief];
    return auto.some(text=>text && Store.autoName(text)===name) && plan?.lines?.find(l=>l.lineId===id)?.name || job.name;
  };
}
/* A SCHEDULE THAT WAITS FOR A REVIEW: its workflow's steps, as the station's plan has them, are not the ones approved for it. The run
   refuses (assertReady) and names Work, so the schedule's row says it too and Work offers the review. */
function stepsChanged(getPlan) {
  return job=>{
    const id=lineOf(job);
    if(job?.runsLine!==true || job.state==='completed' || !key.test(id)) return false;
    let plan;
    try { plan=getPlan(); } catch (_) { return false; }   // a held floor: the run says why it waits
    const tasks=armed(plan,id);
    return job.workflowBinding?!!tasks.length && job.workflowBinding!==fingerprint({id,tasks}):tasks.findIndex(t=>t.id===job.dockId)>0;
  };
}
module.exports={handle,assertReady,manualConflict,shownNames,stepsChanged,stepWords,bind,keepTied};
