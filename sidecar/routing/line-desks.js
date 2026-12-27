/* sidecar/routing/line-desks.js — A LINE STARTS ONLY WHEN IT CAN FINISH: is there a step that this job has to pass and that cannot run
   because its agent has no desk (no computer) in its room?

   The model loop refuses such a step (loop.js, its compute gate), but only when the job gets there: every step before it is paid for by
   then, and the line delivers nothing. So every door that lets a job onto a line asks here first, before the first model call: a schedule
   and Run Now (workflow-edit.js), every channel, the phone, the INBOX and the triggers (the hub's lineOriginFor), the sample job and
   station.test_line, station.start_line, the step test, and the line an OUTBOX sends to (handoff-runner.js).

     blockedStep(plan, dockId, able)  the dock of the first step that EVERY way through the line from `dockId` has to pass and that is not
                                      `able`, or null. Pure. It takes the ways chainStepDock takes:
                                        · a FILTER, a SPLITTER that takes turns, a LOOP's done and escalation lanes: the job takes ONE of
                                          them, so one way that can finish is enough and the line runs as it always did
                                        · a LOOP's way back is only taken on a revise, so a step that sits on it alone is not one it has to pass
                                        · a COPY split runs EVERY branch and its JOINER sends on without the one that failed, which is never a
                                          finished job: each branch has to be able to finish, and so has the way on from the JOINER
                                        · an OUTBOX is the end, also one that sends to another line: this line's work is done and delivered
                                          there, and the other line is asked at its own door
     makeLineDesks(deps)              the same question on the station as it is now (its floor, rooms, crew and access):
       missing(agentId, dockId)       { dock, step, who } for work that enters at this dock (its agent's entry dock without one), or null
       ofJob(job)                     the same for a schedule that runs its line
       blocked(lineId)                the sentence for a job at the line's INBOX, or null: any entry that can finish will do
       refusal(lineId, did, again)    the same for what was asked for by hand, with what to do (it was not 'sent': 'send' it again). No lineId: at
                                      any INBOX of the station
       testRefusal(agentId, dockId, steps)   the same for a line test that starts at this dock; steps: the only ones it runs, or null for all
       pass(lineId, agentId, dockId, ruled)   lineId, or a refusal the hub says in the chat (`held`, as for a floor that cannot be read). ruled:
                                      whether the line's channel rules take this chat's messages: they answer for it (trigger-runner.js), and
                                      say nothing to a message that is not for them
     A step can run without a desk of its own on Full Access, on an access that brings its own computer, and with an outside agent: that is
     asked of the same rules the run itself is under, never of the furniture alone. Work from somebody else than the owner has less than that
     and is refused by the step itself, as before.
     An unreadable floor is not answered here: its own refusal is thrown on. */
'use strict';
const Pipeline = require('../../frontend/app/pipeline.js');
const Authorize = require('../authorize.js');
const ProjectTools = require('../capability/project-tools.js');
const { resolveTools } = require('../capability/resolve.js');
const { isOutside } = require('../agy/steps.js');
const { startsAsCommand } = require('../routine-identity.js');
const { crewedDocksOnLine } = require('./trigger-runner.js');
const { DIRV, key, outLanes, splitLanes, loopLanes } = Pipeline._internals;

const END = Object.freeze({ miss: null, end: true, joins: [] });   // the job can leave the line from here
const uniq = list => list.filter((x, i, all) => all.indexOf(x) === i);

function blockedStep(plan, dockId, able) {
  if (!plan || dockId == null) return null;
  const L = Pipeline.dockLayer(plan), map = plan.belts || {}, junctions = plan.junctions || {}, dockAt = L.bayTileToDock;
  const known = new Map();
  // one answer per place. A place that is asked again while it is being worked out is a circle, which the compiler refuses: no finding of ours
  const once = (id, ask) => { if (!known.has(id)) { known.set(id, END); known.set(id, ask()); } return known.get(id); };
  // one way that can finish is enough
  const any = ways => {
    const open = ways.filter(w => !w.miss);
    if (!open.length) return ways[0] || END;
    return { miss: null, end: open.some(w => w.end), joins: uniq(open.flatMap(w => w.joins)) };
  };
  // the work goes on from the JOINERs its branches meet at
  const past = jk => once('past ' + jk, () => {
    const [x, y] = jk.split(',').map(Number), out = outLanes(map, x, y)[0];
    return out ? along(x + DIRV[out][0], y + DIRV[out][1], null) : END;
  });
  const every = branches => {
    const bad = branches.find(b => b.miss);
    if (bad) return bad;
    const meet = branches.filter(b => !b.end);
    return meet.length ? any(uniq(meet.flatMap(b => b.joins)).map(past)) : END;
  };
  // the step at this dock and everything after it
  const step = dock => once('dock ' + dock, () => {
    if (!able(L.agentOfDock[dock], dock)) return { miss: dock, end: false, joins: [] };
    const rec = L.dockChains[dock];
    if (rec && rec.workflow) return rec.next.length ? step(rec.next[0]) : END;
    return rec && rec.tile ? along(rec.tile.x, rec.tile.y, dock) : END;
  });
  // along the belt with what dock `from` made, to the next step, a junction with more than one way on, or the end of the line
  function along(x, y, from) {
    for (const seen = new Set(); map[key(x, y)] && !seen.has(key(x, y));) {
      const k = key(x, y), owner = dockAt[k], j = junctions[k] || {};
      if (owner && owner !== from) return step(owner);
      if (j.kind === 'join') return { miss: null, end: false, joins: [k] };
      const ways = waysOn(j, k, x, y);
      if (ways) {
        const go = dir => along(x + DIRV[dir][0], y + DIRV[dir][1], from);
        return once('at ' + k + ' ' + from, () => (j.fanout ? every : any)(ways.map(go)));
      }
      seen.add(k);
      const v = DIRV[map[k]];
      x += v[0]; y += v[1];
    }
    return END;
  }
  // the lanes the job may leave this junction on (chainStepDock's own reading of each kind), or null where the belt just goes on
  function waysOn(j, k, x, y) {
    const lanes = outLanes(map, x, y);
    if (!lanes.length) return null;
    if (j.kind === 'split') return j.fanout ? lanes : splitLanes(map, junctions, dockAt, x, y);
    if (j.kind === 'loop') { const l = loopLanes(map, x, y, j); return [l.done, l.esc].filter(Boolean); }
    if (j.kind !== 'filter') return null;
    return uniq(Object.values(j.routes || {}).filter(d => lanes.includes(d)).concat(lanes.includes(j.def) ? j.def : lanes[0]));
  }
  // the dock it enters at, with the other branches when that is one branch of a COPY split (chain.js runs them all)
  let way = every([dockId].concat(Pipeline.fanSiblingsDock(plan, dockId).map(n => n.dockId)).map(step));
  for (let guard = 0; !way.miss && !way.end && guard < 64; guard++) way = any(way.joins.map(past));
  return way.miss;
}

const sentence = m => 'the ' + (m.step ? m.step + ' step' : 'step') + ' (' + m.who + ') has no desk in its room';
const cannot = (m, did, again) => sentence(m) + ', so this line cannot run. Nothing was ' + (did || 'sent') + '. Add the desk, then ' + (again || 'send') + ' it again';
const whole = text => text.charAt(0).toUpperCase() + text.slice(1) + '.';

function makeLineDesks(d) {
  function able(agentId, dockId, provider) {
    if (isOutside(provider || d.providerOf(agentId))) return true;   // it works in an app of its own, which asks for no desk
    const policy = Authorize.createRunPolicy(Object.assign({ agentId, hostPowerWithheld: false, environment: null }, d.access));
    const { station } = ProjectTools.projectStation({ id: agentId }, { surface: 'autonomous', floorless: true, station: d.stationFor(agentId, dockId) || undefined }, { lead: false },
      { connectorIds: [], fullPower: policy.fullPowerNow() && !policy.remoteMachineNow(), unrestrictedHost: policy.unrestrictedHostNow(), executionProfile: policy.executionProfile });
    return resolveTools(agentId, station).hasCompute;
  }
  function named(plan, dock) {
    if (!dock) return null;
    const station = d.getStation(), agentId = Pipeline.agentOfDock(plan, dock);
    const prop = ((station && station.props) || []).find(p => p.id === dock) || {};
    return { dock, step: String(prop.label || prop.role || '').trim(), who: String(d.nameOf(agentId) || agentId).toUpperCase() };
  }
  // provider: the job's own, when it names one for the step it starts at
  function missing(agentId, dockId, provider, free) {
    const plan = d.getPlan(), entry = plan ? Pipeline.dockOf(plan, agentId, dockId) : null;
    return plan ? named(plan, blockedStep(plan, entry, (a, dock) => (dock === entry ? free || able(a, dock, provider) : able(a, dock)))) : null;
  }
  function missingOn(lineId) {
    const plan = d.getPlan(), found = plan ? crewedDocksOnLine(plan, lineId || null).map(dock => blockedStep(plan, dock, able)) : [];
    return found.length && found.every(Boolean) ? named(plan, found[0]) : null;
  }
  return {
    missing,
    // a first step that only runs a script or a slash command asks no model and needs no desk; the steps after it do
    ofJob: job => (job && job.runsLine === true ? missing(job.agentId, job.dockId, job.provider, job.noAgent === true || startsAsCommand(job)) : null),
    blocked: lineId => { const m = missingOn(lineId); return m && sentence(m); },
    refusal: (lineId, did, again) => { const m = missingOn(lineId); return m && whole(cannot(m, did, again)); },
    testRefusal(agentId, dockId, steps) { const m = missing(agentId, dockId); return m && (!steps || steps.some(s => s.dockId === m.dock)) ? whole(cannot(m)) : null; },
    pass(lineId, agentId, dockId, ruled) {
      const m = lineId && !(ruled && ruled(lineId)) ? missing(agentId, dockId) : null;
      if (m) throw Object.assign(new Error(whole(cannot(m))), { held: true, status: 'no-desk', why: cannot(m) });
      return lineId;
    }
  };
}

module.exports = { blockedStep, makeLineDesks };
