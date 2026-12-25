/* Editing a Work schedule crosses two stores. Freeze the exact jobs during
   the normal station save. Only the confirmed, matching revision can release
   them. A crashed window leaves work paused, never a new unattended trigger. */
'use strict';
const crypto=require('node:crypto');
const Store=require('./cron-store');
const Mint=require('./mint-ledger');
const Pipeline=require('../frontend/app/pipeline');
const {homeSeat}=require('../frontend/app/worldmodel');
const {heldWhy}=require('./routing/saved-hold.js');
const {note:failNote}=require('./failopen.js');
const key=/^wf_[a-f0-9]{24}$/;
const changed='The workflow or schedule changed. Reopen it in Work and review the steps.';
const renamed='This schedule names another agent than the first step of its workflow has now. Open its MANAGE › EDIT TASK in SCHEDULES and save to put that right.';
const interrupted='Could not confirm the schedule. Check it in Work before resuming.';
const gone='The workflow of this schedule is not on the station any more. Press Redo in Build Mode to bring it back, or delete the schedule.';
const unread='The saved station could not be read, so the steps of this workflow could not be checked.';
const beingSaved='Saving this workflow. Wait for it to finish.';
/* What the record of a schedule says of a run that did not start (cron-driver keeps it as a hold: no failure, no repeat used, a one-time
   schedule still owed its run). Each stays true once the wait is over: what the schedule waits for now is waitsFor's answer. */
const HOLD='workflow-review', HELD=new Map([
  [changed,'The steps of its workflow had changed and waited for your review, so it did not run.'],
  [gone,'Its workflow was not on the station, so it did not run.'],
  [renamed,'It named another agent than the first step of its workflow, so it did not run. Open MANAGE › EDIT TASK in SCHEDULES and save to put that right.'],
  [unread,'The saved station could not be read, so it did not run.'],
  [beingSaved,'Its workflow was being saved, so it did not run.']
]);
const reservations=new Map();
const started=new Map();   // schedule id -> the schedule as its last run started, and the steps it was approved for
const stale=()=>{ throw new Refusal(changed); };
class Refusal extends Error { constructor(message,say) { super(message); this.say=say; } }   // say: the record's sentence for one that names somebody
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Intake receipts are regenerated when the host writes the jobs file. They are never dispatch inputs.
const frozen=jobs=>jobs.map(({intakeBinding,...job})=>job);
const steps=tasks=>tasks.map(t=>({aid:t.aid,text:t.text}));
const fingerprint=row=>digest([row.id,steps(row.tasks)]);
const lineOf=job=>String(job?.dockId||'').slice(0,27);
// who works on it: the agent it names, then each step's as the station's plan has them
function crewOf(job,getPlan) {
  let plan=null;
  try { plan=getPlan(); } catch (_) { return [job.agentId]; }   // a held floor: the run says why it waits
  return [...new Set([job.agentId,...(job.runsLine===true && key.test(lineOf(job))?armed(plan,lineOf(job)):[]).map(b=>b.aid)])];
}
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
function assertReady(job,read,now,nameOf,getPlan,desk) {
  try { ready(job,read,now,nameOf,getPlan,desk); }
  catch(e) { if(e instanceof Refusal) e.hold={binding:HOLD,say:e.say || HELD.get(e.message) || e.message}; throw e; }
}
function ready(job,read,now,nameOf,getPlan,desk) {
  started.delete(job?.id);
  if(!job?.runsLine) return;
  const id=lineOf(job);
  if(!key.test(id)) {
    if(job.workflowBinding) stale();
    if(circular(getPlan,()=>read()?.doc?.station)) throw new Refusal(...REFUSED.circle());
    const bare=bareStep(job,desk);
    if(bare) throw new Refusal(...REFUSED[bare.kind](bare));
    return;
  }
  const state=read(), station=state?.doc?.station;
  if(state?.status!=='ok') { if(job.workflowBinding) throw new Refusal(unread); return; }
  const wait=waitOf(job,id,station,nameOf,[],circular(getPlan,()=>station));
  if(wait) throw new Refusal(...REFUSED[wait.kind](wait));
  const row=rowOf(station,id);
  // Put away in Work: there is nothing to review. The station refuses the run and says that it was archived.
  if(!row || row.mode==='archived') return;
  if(job.workflowBinding) {
    saved(id,()=>state);
    expire(now);
    if([...reservations.values()].some(r=>r.id===id)) throw new Refusal(beingSaved);
  }
  started.set(job.id,{job:{...job,workflowBinding:fingerprint(row)},ids:row.tasks.map(t=>t.id)});
}
const rowOf=(station,id)=>Pipeline.workflowRows(station?.meta?.workflows).find(r=>r.id===id);
/* WHAT KEEPS A WORKFLOW'S SCHEDULE FROM STARTING, asked one way by its run (ready), by every page that lists it (waitsFor) and between the
   steps of a run (restHeld). null for nothing, or its kind:
     gone   its workflow is not on the station any more
     steps  the steps are not the ones approved for it. First of the rest: the review in Work puts all of it right, the agent too
     agent  it names somebody else (was) than the one who starts step 1 (who), so it can never run
     desk   an agent of the steps (who) has no desk or computer: the station has no route for the workflow until there is one
     crew   the agent of a step (step) was deleted: a desk would not help
     circle the floor has a belt circle (round), so the station has no plan and nothing on it is routed
   bays: the steps as the station's plan has them. It has none in the last three cases, and then they are read from the workflow itself. */
function waitOf(job,id,station,nameOf=aid=>aid,bays=[],round=false) {
  if(isGone(station,id)) return {kind:'gone'};
  const row=rowOf(station,id), tasks=bays.length?bays:row?.mode==='saved'?row.tasks:null;
  if(!tasks) return null;
  // Without a record of its steps: a schedule starts at the first step. If an Undo put another step in front of the one it names, never run
  // the workflow from the middle.
  if(job.workflowBinding?job.workflowBinding!==fingerprint({id,tasks}):tasks.findIndex(t=>t.id===job.dockId)>0) return {kind:'steps'};
  const other='another agent', first=tasks[0];
  if(first.id===job.dockId && first.aid!==job.agentId) return {kind:'agent',who:nameOf(first.aid) || other,was:nameOf(job.agentId) || other};
  const away=Array.isArray(station?.props)?tasks.filter(t=>!homeSeat(station.props,t.aid)):[], left=away.find(t=>!nameOf(t.aid));
  if(left) return {kind:'crew',step:tasks.indexOf(left)+1};
  const who=[...new Set(away.map(t=>nameOf(t.aid)))];
  return who.length?{kind:'desk',many:who.length>1,who:who.length>1?who.slice(0,-1).join(', ')+' and '+who[who.length-1]:who[0]}:round?{kind:'circle'}:null;
}
// A saved station without a plan: the compiler refuses a floor for a circle and for nothing else (pipeline.js, its errors without `warn`).
// A line drawn in Build Mode waits for it too: its schedule ran the first step alone and was called done.
function circular(getPlan,getStation) {
  try { return !!getPlan && getPlan()===null && !!getStation(); } catch (_) { return false; }   // a held floor: the run says why it waits
}
// A line drawn in Build Mode with a step that every run has to pass and whose agent has no desk (routing/line-desks.js, handed in as `desk`).
function bareStep(job,desk) {
  let m;
  try { m=desk?desk(job):null; } catch (_) { return null; }   // a held floor: the run says why it waits
  return m && {kind:'lineDesk',who:m.who,step:m.step?m.step+' step':'step'};
}
const REFUSED={
  steps:()=>[changed], gone:()=>[gone], agent:()=>[renamed],
  desk:w=>[w.who+(w.many?' have':' has')+' no desk or computer on the station, so this workflow cannot run. Open it in WORK: a button there adds one.',w.who+' had no desk or computer on the station, so it did not run.'],
  circle:()=>['The belts on the station send work round in a circle, so no workflow can run. Open Build Mode and cut the circle it marks.','The belts on the station sent work round in a circle, so it did not run.'],
  lineDesk:w=>['The '+w.step+' ('+w.who+') has no desk in its room, so this line cannot run. Nothing was sent. Add the desk, then run it again.','The '+w.step+' ('+w.who+') had no desk in its room, so it did not run.'],
  crew:w=>['The agent of step '+w.step+' is not on the station any more, so this workflow cannot run. Open it in WORK and choose another agent for that step.','The agent of step '+w.step+' was not on the station any more, so it did not run.']
};
// No workflow of that name in the saved station: an Undo went past its making. One that was put away, or whose computer is gone, is still there.
const isGone=(station,id)=>!!station && !(Array.isArray(station.meta?.workflows)?station.meta.workflows:[]).some(w=>w?.id===id);
/* A window that was open before can still show a workflow that another one archived or deleted. A schedule saved on it failed when it was due,
   and a one-time one was used up (12-24). The sentence that refuses the save, or ''. */
function closedTo(job,read) {
  const id=lineOf(job);
  if(job?.runsLine!==true || !key.test(id)) return '';
  const state=read(), station=state?.status==='ok'?state.doc?.station:null;
  if(!station) return '';
  if(isGone(station,id)) return 'This workflow is not on the station any more, so no schedule was saved. Reload StarNet to see the station as it is.';
  return rowOf(station,id)?.mode==='archived'?'This workflow is archived, so no schedule was saved. Reload StarNet, then bring it back in Work.':'';
}
// Manual submissions and schedule saves share one per-line exclusion boundary.
// A legacy unaddressed sample could pick any intake. A named sample only
// conflicts with a hold on its own line. Compare every submitted step against
// the armed plan, including downstream instructions that kept the same agent.
function manualConflict(line,plan,expectedSteps,now) {
  expire(now);
  if([...reservations.values()].some(r=>!line || r.id===line))
    return beingSaved;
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
// The station's own write ties a schedule to its steps and marks the words that are step 1's (bind). That is done here first, so what is
// frozen and compared below is what the write then keeps.
// First of all a run that died while an outside agent had the work is closed, as the next tick would (cut): it is not to be done again, and
// this review is what would start it.
const tied=(ctx,all)=>{ const jobs=ctx.cut?ctx.cut(all):all; return ctx.tie?ctx.tie(jobs):jobs; };
function prepare(spec,ctx,all,saving=false) {
  const {id,tasks}=spec, jobs=tied(ctx,all);
  if(!key.test(id) || ctx.degraded()) stale();
  checkIdle(id,ctx);
  const before=saved(id,ctx.read), target={...before,tasks}, station=ctx.read()?.doc?.station;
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
  const nextById=new Map(), prompts=new Map(), owed=new Set();
  const named=shownNames(()=>({lines:[{lineId:id,name:before.name}],dockBays:before.tasks.map(t=>({propId:t.id,brief:t.text}))}));
  const summary=linked.map(j=>{
    const old=before.tasks.find(t=>t.id===j.dockId), next=edits[0];
    // Steps that changed without a review (Undo in Build Mode, an older station put back) left this schedule waiting. The review of the
    // steps as they are now moves it to the first of them, whoever that was before, and asks about the words it still carries.
    const waits=!!j.workflowBinding && j.workflowBinding!==fingerprint(before);
    // A one-time schedule that waits, for this review or for anything else (another agent for a step, a charge to settle), still owes its
    // run: no tick starts it meanwhile, so its time or a retry is nothing to wait for, and this save may be what it waits for.
    // A paused one has no retry under way either. A claim counts while its run may be alive, not after the station died with it.
    const owes=j.schedule?.kind==='once' && !j.lastRunAt && (waits || !!ctx.waits?.(j));
    if(owes) owed.add(j.id);
    if(ctx.leases.has(j.id) || j.fireClaim && (!ctx.claimLive || ctx.claimLive(j)) || !owes && j.enabled!==false && (j.retryCount || j.retryAnchorAt || j.personAskedAt && j.personAskedAt===j.nextRunAt))
      throw new Refusal('Wait for the current scheduled run or retry to finish.');
    if(!waits && (!old || old.aid!==j.agentId))
      throw new Refusal('A schedule starts at a missing or reassigned step. Check it in Schedules.');
    if(j.script || j.noAgent || j.skills?.length && j.agentId!==next.aid)
      throw new Refusal('Check this schedule’s script or agent skills in Schedules first.');
    if(j.enabled && !owes && !(Date.parse(j.nextRunAt)>ctx.now()+15000))
      throw new Refusal('A schedule is due. Wait for it to finish or pause it first.');
    const custom=!follows(j) && ![old?.text,next.text].some(text=>words(text)===words(j.prompt));
    const ask=custom && (waits || old.text!==next.text || old.aid!==next.aid);
    const prompt=custom?requestFor(j,next,ask && saving,saving && spec.requests?.[j.id],ctx):next.text;
    prompts.set(j.id,prompt);
    const now={...j,agentId:next.aid,prompt};
    nextById.set(j.id,now);
    return {id:j.id,enabled:j.enabled===true,at:j.nextRunAt,custom,
      // its time has passed: it starts with this save, or once what still keeps it is put right
      ...(owes && j.enabled && !(Date.parse(j.nextRunAt)>ctx.now())?{owed:ctx.off?.()?'off':
        {circle:'circle',desk:'desk'}[waitOf({...now,dockId:next.id,workflowBinding:fingerprint(target)},id,station,undefined,tasks,circular(ctx.plan,()=>station))?.kind] || (ctx.spend?.(now)?'spend':'now')}:{}),
      ...(custom?{ask,name:named(j) || '',request:j.prompt,...(stepWords(j)==='earlier'?{earlier:true}:{})}:{}),
      approvals:!!j.unattendedGrants?.length && (j.workflowBinding || fingerprint(before))!==fingerprint(target)};
  });
  // The boot sweep would take one of two schedules this edit makes identical (same time, same everything) on restart.
  const planned=jobs.map(j=>nextById.get(j.id)||j);
  checkDuplicates(jobs,planned);
  // The note of a hold can come while the review is open (its time passed), and a dead run's claim can go: that changes nothing that was reviewed.
  return {before,edits,summary,prompts,owed,stamp:digest([before,edits,frozen(linked).map(({lastHold,fireClaim,heartbeatAt,cutOffAt,...j})=>j)])};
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
    const old=forLine(tied(ctx,jobs),id);
    const held=tied(ctx,old.map(j=>({...j,enabled:false,state:'paused',disabledReason:'workflow-edit',
      workflowBinding:j.workflowBinding || fingerprint(plan.before)})));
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
    const updated=tied(ctx,r.old.map((j,i)=>{
      const owes=r.owed.has(j.id);
      let next=j;
      if(cancel!==true) {
        const step=row.tasks[0], patch={};
        if(j.dockId!==step.id) patch.dockId=step.id;
        if(j.agentId!==step.aid) patch.agentId=step.aid;
        const prompt=r.prompts.get(j.id), old=r.before.tasks.find(t=>t.id===j.dockId);
        if(prompt!==j.prompt) patch.prompt=prompt;
        if(r.summary[i].approvals || Store.grantsRevokedByEdit(j,patch).length) patch.unattendedGrants=[];
        next=mark({...Store.updateJob([Store.keepAutoName(j,old?.text)],j.id,patch)[0],workflowBinding:fingerprint(row)},step);
        if(next.lastHold?.binding===HOLD) delete next.lastHold;
        // It waited for this review past its time: due now, so the next tick starts it.
        if(owes && next.enabled && !(Date.parse(next.nextRunAt)>ctx.now())) next.nextRunAt=new Date(ctx.now()).toISOString();
      }
      // Never replay an occurrence that came due during an interrupted save.
      if(next.enabled && !owes && !(Date.parse(next.nextRunAt)>ctx.now())) {
        paused=true;
        return Store.pauseJob([next],next.id)[0];
      }
      return next;
    }));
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
   is shown under the workflow's own name, as the station's plan has it now. A workflow the plan leaves out (the agent of a step was
   deleted or has no desk, a belt circle, put away in Work) is still on the station, which has its name. A name somebody typed stays. */
function shownNames(getPlan,getStation) {
  return job=>{
    const id=String(job?.dockId||'').slice(0,27), name=String(job?.name||'').trim(), kept=job?.meta?.autoName;
    if(job?.runsLine!==true || !key.test(id)) return job?.name;
    // a held floor names nothing: the stored name is shown
    let plan,line,row;
    try {
      plan=getPlan(); line=plan?.lines?.find(l=>l.lineId===id);
      if(!line) row=rowOf(getStation?.(),id);
    } catch (_) { return job.name; }
    // One made before the mark was kept and given a request of its own since still has its step's words for a name.
    const auto=kept?[kept]:[job.prompt,plan?.dockBays?.find(b=>b.propId===job.dockId)?.brief,row?.tasks.find(t=>t.id===job.dockId)?.text];
    return auto.some(text=>text && Store.autoName(text)===name) && (line || row)?.name || job.name;
  };
}
/* WHAT A WORKFLOW'S SCHEDULE WAITS FOR (waitOf), as the station's plan has its workflow now. The run refuses each of them (assertReady) and
   names the way out, so every page that lists the schedule says it too (scheduler-state.js has the words), and Work offers the review. */
function waitsFor(getPlan,getStation,nameOf,desk) {
  return job=>{
    const id=lineOf(job);
    if(job?.runsLine!==true || job.state==='completed' || job.schedule?.kind==='once' && job.lastRunAt) return null;   // one that is over waits for nothing
    const round=circular(getPlan,getStation);
    if(!key.test(id)) return round?{kind:'circle'}:bareStep(job,desk);
    let plan,station;
    try { plan=getPlan(); station=getStation(); } catch (_) { return null; }   // a held floor: the run says why it waits
    return waitOf(job,id,station,nameOf,armed(plan,id),round);
  };
}
/* A SCHEDULE'S RUN KEEPS TO THE STEPS IT STARTED WITH. An Undo or a floor edit while it runs changes the steps still to come, and nobody
   has reviewed those. The line asks before each later step (`next`), and once more at its end, where a step that was taken away would just
   be missing from a run that reads as finished. '' = go on; the words end the line (routing/line-runner.js). What already ran is kept. */
const MIDRUN={
  steps:()=>'the steps of this workflow changed while it ran, so the rest was not started. Open the workflow in WORK and press Review steps',
  gone:()=>'this workflow was taken off the station while it ran, so the rest was not started. Press Redo in Build Mode to bring it back, or delete the schedule',
  desk:w=>w.who+(w.many?' have':' has')+' no desk or computer on the station any more, so the rest was not started. Open the workflow in WORK: a button there adds one',
  circle:()=>'the belts on the station send work round in a circle, so the rest was not started. Open Build Mode and cut the circle it marks',
  crew:w=>'the agent of step '+w.step+' is not on the station any more, so the rest was not started. Open the workflow in WORK and choose another agent for that step'
};
MIDRUN.agent=MIDRUN.steps;   // another agent for step 1 is another step
function restHeld(getPlan,getStation,nameOf) {
  return (id,ran,next)=>{
    const run=started.get(id);
    if(!run || !next && run.ids.every(step=>ran.includes(step))) return '';
    try {
      const line=lineOf(run.job), bays=armed(getPlan(),line), w=waitOf(run.job,line,getStation(),nameOf,bays,circular(getPlan,getStation));
      return w?MIDRUN[w.kind](w):bays.length?'':heldWhy('workflow-changed');   // no route and nothing of that: it was archived
    } catch(e) { return e?.why || heldWhy('unreadable'); }   // the saved floor cannot be read now
  };
}
const stepsChanged=getPlan=>{ const waits=waitsFor(getPlan,()=>null); return job=>waits(job)?.kind==='steps'; };
module.exports={handle,closedTo,assertReady,manualConflict,shownNames,waitsFor,restHeld,stepsChanged,stepWords,bind,keepTied,crewOf};
