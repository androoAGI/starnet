/* dev/seed-rooms-proto.js — Multi-room, multi-agent live StarNet prototype launcher.
   Builds a real 4-room, 5-agent StarNet station via WorldModel (MAIN BRIDGE, CODE LAB,
   DESIGN DECK with a real wired conveyor line, RESEARCH BAY) with room-scoped sessions
   so Andrew can test Named Room Scoping, Walk-Up Conveyor BAYs, and Upgraded Desk Screen
   together inside the real running StarNet app. */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const REPO = path.resolve(__dirname, '..');
const SCRATCH = path.join(REPO, '.scratch', 'deskscreen-bench-1211', 'proto-rooms');
const ENV_DEV = path.join(__dirname, '.env.dev');
const SIDECAR = path.join(REPO, 'sidecar', 'index.js');
const WorldModel = require(path.join(REPO, 'frontend', 'app', 'worldmodel.js'));

function loadEnvDev() {
  if (!fs.existsSync(ENV_DEV)) return;
  for (const raw of fs.readFileSync(ENV_DEV, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const k = line.slice(0, eq).trim();
    let v = line.slice(eq + 1).trim();
    if ((v[0] === '"' && v.endsWith('"')) || (v[0] === "'" && v.endsWith("'"))) v = v.slice(1, -1);
    if (k && process.env[k] === undefined) process.env[k] = v;
  }
}

function buildStation(model) {
  const st = WorldModel.create();
  const r1 = st.spawnRoomId();
  st.renameRoom(r1, 'MAIN BRIDGE');

  // 4 distinct walled rooms connected by clean station corridors (so each room reads cleanly on the floor!)
  const h1 = st.placeHallway({ rect: { x1: 18, y1: 4, x2: 20, y2: 6 } });
  const add2 = st.addRoom({ kind: 'lab', name: 'CODE LAB', rect: { x1: 21, y1: 0, x2: 36, y2: 10 } });
  const r2 = add2.ok ? add2.id : r1;

  const h2 = st.placeHallway({ rect: { x1: 7, y1: 11, x2: 10, y2: 13 } });
  const add3 = st.addRoom({ kind: 'workshop', name: 'DESIGN DECK', rect: { x1: 0, y1: 14, x2: 17, y2: 24 } });
  const r3 = add3.ok ? add3.id : r1;

  const h3 = st.placeHallway({ rect: { x1: 18, y1: 17, x2: 20, y2: 19 } });
  const add4 = st.addRoom({ kind: 'comms', name: 'RESEARCH BAY', rect: { x1: 21, y1: 14, x2: 36, y2: 24 } });
  const r4 = add4.ok ? add4.id : r1;

  const tryProp = (t, x, y, extra) => {
    const res = st.addProp({ t, x, y });
    if (!res || !res.ok) {
      console.warn('[seed-rooms-proto] prop failed:', t, x, y, res && res.error, res && res.msg);
      return null;
    }
    if (extra && extra.deskFor) st.assignDesk(res.id, extra.deskFor);
    if (extra && extra.bayFor) st.assignPropAgent(res.id, extra.bayFor);
    if (extra && extra.label && st.setPropLabel) st.setPropLabel(res.id, extra.label);
    if (extra && extra.brief && st.setPropBrief) st.setPropBrief(res.id, extra.brief);
    return res.id;
  };

  // MAIN BRIDGE (NOVA — Station Overseer)
  tryProp('desk', 8, 2, { deskFor: 'agent' });
  tryProp('comms_dish', 14, 2);
  tryProp('couch', 2, 7);
  tryProp('plant', 1, 2);
  tryProp('plant', 16, 2);

  // CODE LAB (KAI — Engineer, VEGA — QA Tester)
  tryProp('desk', 24, 2, { deskFor: 'kai' });
  tryProp('desk2', 31, 2, { deskFor: 'vega' });
  tryProp('workbench', 23, 7);
  tryProp('plant', 35, 2);

  // DESIGN DECK (LUNA — Web Designer, ORION — Visual Crafter + real wired conveyor line!)
  tryProp('desk', 2, 16, { deskFor: 'luna' });
  tryProp('desk2', 12, 16, { deskFor: 'orion' });
  const inboxId = tryProp('intake', 2, 21, { label: 'DESIGN LINE' });
  const bayId = tryProp('bay', 8, 21, { bayFor: 'luna', brief: 'Design & polish the incoming web page using station taste memory.' });
  const outboxId = tryProp('outbox', 14, 21);
  if (inboxId && bayId) st.connectBelt(inboxId, bayId);
  if (bayId && outboxId) st.connectBelt(bayId, outboxId);

  // RESEARCH BAY (SAGE — Research Analyst)
  tryProp('desk', 27, 16, { deskFor: 'sage' });
  tryProp('comms_dish', 23, 16);
  tryProp('workbench', 32, 20);
  tryProp('plant', 35, 16);

  const now = Date.now();
  const mkAgent = (id, name, color, skin, role, purpose) => ({
    id, name, color, skin, model,
    personaId: 'worker-homie',
    purpose,
    specialtyId: null,
    createdAt: now - 3600000,
    docs: {
      identity: `You are ${name}, ${role} aboard this StarNet station. Friendly, concise, grounded in real tool results.`,
      purpose,
      manual: 'Keep replies sharp and honest. Use real tools when asked to build or inspect.',
      context: `Assigned room crew member (${role}).`
    },
    stats: { xp: 40, level: 2, lifetimeXp: 40, confidence: 65, samples: 3, counters: {}, milestones: [] }
  });

  const hero = mkAgent('agent', 'NOVA', '#5ad0ff', 'approved_android', 'Station Overseer', 'Oversee the station, chat freely with the Commander, and coordinate specialists across rooms.');
  const crew = [
    mkAgent('kai', 'KAI', '#e8a63e', 'approved_blank_amber', 'Full-Stack Engineer (Code Lab)', 'Build reliable backend & frontend features in Code Lab.'),
    mkAgent('vega', 'VEGA', '#5caeff', 'approved_blank_blue', 'QA & Reliability Tester (Code Lab)', 'Verify builds, write tests, and catch regressions in Code Lab.'),
    mkAgent('luna', 'LUNA', '#f08ab8', 'approved_astronaut', 'Web Designer (Design Deck)', 'Craft landing pages, UI polish, and daily web design jobs in Design Deck.'),
    mkAgent('orion', 'ORION', '#6ce09e', 'approved_blank_green', 'Visual Crafter (Design Deck)', 'Design layouts, color systems, and visual assets in Design Deck.'),
    mkAgent('sage', 'SAGE', '#c89bff', 'approved_alien', 'Research Analyst (Research Bay)', 'Investigate markets, competitors, and technical docs in Research Bay.')
  ];

  const mkWs = (id, title, agentId, roomId, userMsg, replyMsg, minsAgo) => ({
    id, title, titleAuto: false, agentId, roomId,
    lane: 'active', kind: 'chat', pinned: id === 'ws_general',
    createdAt: now - minsAgo * 60000,
    updatedAt: now - Math.max(1, minsAgo - 1) * 60000,
    cost: { tokens: 1200, usd: 0.014, calls: 1 },
    history: userMsg ? [
      { role: 'user', content: userMsg, ts: now - minsAgo * 60000 },
      { role: 'assistant', content: replyMsg, ts: now - Math.max(1, minsAgo - 1) * 60000 }
    ] : []
  });

  const workstreams = [
    mkWs('ws_general', 'General', 'agent', r1,
      'Hey NOVA — how is the 4-room station looking?',
      'All four rooms are online: KAI and VEGA are settled in CODE LAB, LUNA and ORION have the Design Deck conveyor wired up, and SAGE is ready in RESEARCH BAY. Click any room on the floor (or the room tabs on the left rail) to focus in.',
      12),
    mkWs('ws_bridge_plan', 'Station Roadmap', 'agent', r1,
      'Keep track of our 1.0 priorities here in Main Bridge.',
      'Noted — Main Bridge holds station-wide planning while specialist work stays scoped inside Code Lab, Design Deck, and Research Bay.',
      45),
    mkWs('ws_code_retry', 'Checkout Retry Backoff', 'kai', r2,
      'Fix duplicate checkout charges on flaky Wi-Fi and disable the button during retry.',
      'Wired exponential backoff (2s/4s/8s) and disabled the checkout CTA during retry. Click my desk computer any time to inspect the steps and files touched.',
      6),
    mkWs('ws_code_hooks', 'Stripe Webhook Verify', 'vega', r2,
      'Verify HMAC signatures on Stripe webhooks and ignore duplicate event IDs.',
      'Ready to test signature validation and replay deduplication as soon as you point me at the handler.',
      28),
    mkWs('ws_design_waitlist', 'Coffee Shop Waitlist', 'luna', r3,
      'Build a clean dark-mode coffee shop waitlist page in waitlist/index.html.',
      'Ready in Design Deck! Say the word and I will write waitlist/index.html live, or drop crates into the Design Line conveyor.',
      4),
    mkWs('ws_design_palette', 'Landing Page Visuals', 'orion', r3,
      'Explore warm amber vs. deep obsidian contrast for the hero section.',
      'Standing by in Design Deck whenever you want visual variations.',
      34),
    mkWs('ws_research_comp', 'Competitor Pricing Audit', 'sage', r4,
      'Compare local-first AI harnesses vs. cloud tab tools.',
      'Ready in Research Bay — ask me to pull fresh live comparisons or inspect docs anytime.',
      19)
  ];

  const save = {
    version: 1,
    agentId: 'agent',
    updatedAt: now,
    savedAt: now,
    doc: {
      schema: 'starnet.save',
      version: 5,
      updatedAt: now,
      agent: hero,
      agents: crew,
      usage: { tokens: 7200, cost: 0.084, calls: 6 },
      prov: 'openrouter',
      station: st.serialize(),
      stationStats: { xp: 140, level: 2, lifetimeXp: 140, confidence: 70, samples: 6, counters: {}, milestones: [] },
      profile: { v: 1, tags: {}, seed: null, enabled: true, total: 0 },
      dossier: { v: 1, dims: { identity: [], stack: [], goals: [], style: [], standing_orders: [] }, seededFrom: {}, updatedAt: 0 },
      workstreams,
      activeId: 'ws_general',
      generalId: 'ws_general'
    }
  };

  const roster = {
    version: 1,
    agents: [hero, ...crew].map(a => ({
      agentId: a.id,
      name: a.name,
      system: a.docs.identity,
      model,
      provider: 'openrouter',
      role: a.purpose
    }))
  };

  return { save, roster, rooms: { r1, r2, r3, r4 } };
}

function main() {
  loadEnvDev();
  const model = String(process.env.SKYNET_DEFAULT_MODEL || 'anthropic/claude-haiku-4.5').trim();
  const port = String(process.env.SKYNET_PORT || '9589').trim();
  const keep = process.argv.includes('--keep');

  if (!keep) {
    fs.rmSync(SCRATCH, { recursive: true, force: true });
    fs.mkdirSync(SCRATCH, { recursive: true });
    const { save, roster } = buildStation(model);
    fs.writeFileSync(path.join(SCRATCH, 'agent.save.json'), JSON.stringify(save, null, 2));
    fs.writeFileSync(path.join(SCRATCH, 'agent.roster.json'), JSON.stringify(roster, null, 2));
    fs.writeFileSync(path.join(SCRATCH, '_commander.dossier.json'), JSON.stringify({ version: 1, name: 'Commander', notes: '' }, null, 2));
  }

  console.log(`\n  ╔══════════════════════════════════════════════════════════╗`);
  console.log(`  ║  StarNet MULTI-ROOM PROTOTYPE (4 rooms · 6 crew · belt)  ║`);
  console.log(`  ╚══════════════════════════════════════════════════════════╝`);
  console.log(`   rooms     : MAIN BRIDGE · CODE LAB · DESIGN DECK · RESEARCH BAY`);
  console.log(`   crew      : NOVA (Overseer) · KAI · VEGA · LUNA · ORION · SAGE`);
  console.log(`   open      : http://127.0.0.1:${port}\n`);

  const env = Object.assign({}, process.env, {
    PORT: port,
    SKYNET_PORT: port,
    SKYNET_DEV: '1',
    SKYNET_FULL_ACCESS: '1',
    SKYNET_DEFAULT_MODEL: model,
    SKYNET_WORKSPACES: SCRATCH
  });
  const child = spawn(process.execPath, [SIDECAR], { cwd: REPO, env, stdio: 'inherit' });
  child.on('exit', code => process.exit(code || 0));
}

if (require.main === module) main();
module.exports = { buildStation };
