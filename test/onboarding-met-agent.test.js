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
A.ok(/const met = agent;/.test(head), 'the awakening captures the agent being met before it starts');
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

A.report('onboarding-met-agent');
