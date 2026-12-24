/* node test/plate-of-the-deleted.test.js — a plate on the floor never names an agent that was deleted.

   A workflow placed on the floor draws a station per step from its saved steps. Deleting an agent frees its desks, but a saved step keeps the
   name until somebody picks another: Work says "Choose an agent for step 2", while the plate went on showing the old name. It says NO AGENT,
   the floor's own word for a station nobody has. Runs world.js's own lines. */
'use strict';
const A = require('./_assert.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');
const { callRegion } = require('./helpers/source.js');
const code = callRegion(readFrontendFile('app/world.js'), "if (p.t === 'bay' && p.agentId) {\n          const db = bodyForAgent", '\n        }\n');
const plate = (p, bodies, App) => { const bayLabels = [];
  new Function('p', 'bodyForAgent', 'App', 'bayLabels', 'propOnScreen', 'rig', 'T', 'let dp = p;\n' + code)(p, id => bodies[id] || null, App, bayLabels, () => true, false, 16);
  return bayLabels[0] && bayLabels[0].dockName; };
const step = Object.freeze({ t: 'bay', id: 'wf_1_d1', agentId: 'vesper' }), crew = { agents: () => [{ id: 'rhea' }, { id: 'agent' }] };
A.eq(plate(step, { vesper: { name: 'Vesper II' } }, { agents: () => [{ id: 'vesper' }] }), 'Vesper II', 'somebody on the crew: its own name, as before');
A.eq(plate(step, {}, crew), 'NO AGENT', 'deleted: nobody works here');
A.eq([plate(step, {}, { agents: () => [{ id: 'vesper' }] }), plate(step, {}, undefined)], [undefined, undefined], 'on the crew but not walking about yet, or no crew list to ask: nothing is claimed');
A.report('plate-of-the-deleted');
