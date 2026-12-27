'use strict';
/* THE AGENT BEING MET, NOT THE ONE ON THE LINE (support 11-21, StarNet 0.15.4: "existing station blocked by onboarding").
   A station whose lead was not marked onboarded opened into GET ACQUAINTED; the Commander clicked a crew member's
   session while the questions were up, finished them, and every relaunch opened GET ACQUAINTED again (the CLI agreed:
   "Overseer setup unfinished"). app.js handed the awakening `agent`, the FOCUSED agent: the rail click refocused it, so
   the answers, the prompt the generated beats read and the onboarded mark went to the crew member, and the lead was saved
   not onboarded. Live repro + fix proof: dev/onboarding-focus-proof.mjs (real Chrome, seeded sidecar, mock model).
   This test pins the wiring: every write the awakening and the deferred interview make names the agent being met. */
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'app.js'), 'utf8');

// the awakening's options object: from the met capture to the end of the Onboarding.start call
const startAt = src.indexOf('Onboarding.start({');
A.ok(startAt > 0, 'app.js starts the awakening');
const head = src.slice(Math.max(0, startAt - 1200), startAt);
A.ok(/const met = lead;/.test(head), 'the awakening captures the lead, independent of the focused chat');
const end = src.indexOf('\n      });', startAt);
const block = src.slice(startAt, end);
A.ok(end > startAt && block.length < 6000, 'the awakening options block is found');
const code = block.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

A.ok(/commit:\s*patch\s*=>\s*applyAgentConfig\(patch,\s*met\.id\)/.test(code), 'each answer is applied to the met agent by id, not the focused one');
A.ok(!/commit:\s*applyAgentConfig\s*,/.test(code), 'the bare focused-agent commit is gone');
A.ok(/done:\s*\(\)\s*=>\s*\{\s*met\.onboarded\s*=\s*true;\s*persist\(\)/.test(code), 'the onboarded mark lands on the met agent, then the save is written');
A.ok(!/agent\.onboarded\s*=\s*true/.test(code.replace(/met\.onboarded/g, '')), 'nothing marks the focused agent onboarded');
A.ok(/getSystem:\s*\(\)\s*=>\s*met\.systemPrompt/.test(code), 'the generated beats read the met agent\'s live prompt');
A.ok(/firstCommand\(\{\s*name:\s*met\.name\s*\}\)/.test(code), 'the first-command tour names the met agent');
// no write inside the block reads the focused binding (`agent`) any more: only its one-time reads at start (name, role, docs, persona)
const liveReads = (code.match(/\(\)\s*=>[^,\n]*\bagent\b(?!s)/g) || []);
A.eq(liveReads, [], 'no callback in the awakening reads the focused `agent` binding');

// the deferred interview (the lead's IOU): resolved to the lead when it is offered, every write names it
const defAt = src.indexOf('Onboarding.offerDeferred({');
A.ok(defAt > 0, 'app.js offers the deferred interview');
const defCode = src.slice(defAt - 300, src.indexOf('}); } catch', defAt)).replace(/\/\/[^\n]*/g, '');
A.ok(/const lead = agents\.get\('agent'\) \|\| agent;/.test(defCode), 'the deferred interview resolves the lead, not whoever is focused');
A.ok(/commit:\s*patch\s*=>\s*applyAgentConfig\(patch,\s*lead && lead\.id\)/.test(defCode), 'its answers are applied to the lead by id');
A.ok(/getSystem:\s*\(\)\s*=>\s*lead \? lead\.systemPrompt/.test(defCode), 'its beats read the lead\'s prompt');

// applyAgentConfig honors the id it is given (the seam the fix relies on)
const apply = src.slice(src.indexOf('function applyAgentConfig(patch, agentId)'), src.indexOf('function applyAgentConfig(patch, agentId)') + 400);
A.ok(/const a = agents\.get\(String\(agentId \|\| ''\)\) \|\| agent;/.test(apply), 'applyAgentConfig writes to the agent it is named, else the focused one');


// Resume an actual saved worker thread before any clicks. The worker owns the
// conversation, never the station epoch, Commander profile or first interview.
{
  const vm = require('node:vm');
  const { fnBody } = require('./_fnbody');
  const modules = ['workstreams', 'dossier', 'dossierstore', 'systems']
    .map(m => fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', m + '.js'), 'utf8')).join('\n;\n');
  const run = modules + '\n' + fnBody(src, 'function focusAgent(id)') + '\n' + fnBody(src, 'function enterGame(opts)') +
    '\nWorkstreams.init(streams); enterGame({awaitingPurpose: !agent.onboarded, wake:false});' +
    '\nresult.focus=agent.id; result.active=Workstreams.active().agentId;' +
    '\nresult.goals=DossierStore.serialize().dims.goals.map(x=>x.text);';
  for (const complete of [false, true]) {
    const noop = () => {};
    const lead = {id:'agent', name:'LEAD', role:'orchestrator', createdAt:101, onboarded:complete, model:'lead/model', docs:{purpose:'LEAD MISSION'}};
    const worker = {id:'alpha', name:'ALPHA', role:'researcher', createdAt:209, model:'crew/model', docs:{purpose:'WORKER MISSION'}};
    const result = {};
    let dock = {v:1, epoch:'101', mode:'staged', online:[], fresh:[], jobs:11, seenRuns:['ok']};
    const ctx = {result, localStorage:{getItem:()=>JSON.stringify(dock), setItem:(k,v)=>{dock=JSON.parse(v);}},
      agent:lead, agents:new Map([[lead.id,lead],[worker.id,worker]]), registerAgent:noop, openSummonBay:noop,
      el:k=>['gt-agent','gt-model','ws-new'].includes(k)?{}:null, refreshUsage:noop, show:noop, SPRITES:{init:noop},
      World:{init:noop,spawn:noop,setOnArcade:noop,setOnClick:noop,start:noop,beginAwakening:noop}, openWorldAgent:noop,
      station:null, pendingStationDoc:null, WorldModel:{starterDoc:noop,create:()=>({})}, watchStationSave:noop,
      liveAgents:()=>[lead,worker], focusWire:a=>a.model, applyWire:m=>{result.model=m;}, composeSystemPrompt:()=>'',
      pendingDossier:null, launchRecipe:noop, JourneyStore:{init:o=>{result.epoch=o.epoch;}},
      Chat:{init:o=>{result.chat=o.name;}}, beginBridgeAuthorityGate:noop, NightReportStore:{init:o=>{result.night=o.agentId;}},
      NightDraftNudge:{init:o=>{result.draft=o.agentId;}}, Briefing:{init:o=>{result.brief=o.agentId;}},
      recomposeAllPrompts:noop, syncChannels:noop, pushRoster:noop, renderRail:noop, newWorkstream:noop, wireRailSearch:noop,
      persist:noop, agentDocs:a=>a.docs, Onboarding:{start:o=>{result.met=o.name; o.commit({purpose:'answers'}); o.done();}},
      applyAgentConfig:(x,id)=>{result.commit=id;}, console, setTimeout:noop, setInterval:noop};
    const streams = {workstreams:[{id:'general',agentId:'agent',history:[]},{id:'saved-thread',agentId:'alpha',history:[]}],
      generalId:'general',activeId:'saved-thread'};
    vm.runInNewContext(run, {...ctx, streams});
    let saved;
    vm.runInNewContext(fnBody(src, 'function persist()') + '\npersist();', {...ctx, agent:worker,
      Harness:{totals:()=>({}), getReasoningEffort:()=>'high'}, Workstreams:{serialize:()=>streams},
      Save:{write:s=>(saved=s)}, serializeAgentLite:a=>a, rosterPushFailed:false, saveFailureNotified:false});
    A.ok(!saved.reasoningEffort, 'a focused crew model cannot become a legacy Overseer effort pin');
    A.eq([dock.epoch,dock.jobs,result.epoch()],['101',11,101],'the dock and journey keep the founding date and progress');
    A.eq(Array.from(result.goals),['LEAD MISSION'],'a restored worker does not seed the Commander dossier');
    A.eq([result.brief,result.draft,result.night],['agent','agent','agent'],'the three station briefings stay with the lead');
    if (complete) {
      A.eq([result.focus,result.active,result.chat,result.model],['alpha','alpha','ALPHA','crew/model'],'the reopened chat uses the worker and its model');
      A.ok(!result.met,'a completed station skips onboarding');
    } else {
      A.eq([result.met,result.commit,result.active,result.chat],['LEAD','agent','agent','LEAD'],'resume the interview with the Overseer in the right conversation');
      A.ok(lead.onboarded && !worker.onboarded,'finishing the interview updates only the Overseer');
    }
  }
}
A.report('onboarding-met-agent');
