import { boot, png, HERE, OUT, CREW, artReady } from './lab.mjs';
import { writeFileSync, readFileSync } from 'node:fs'; import { join } from 'node:path';
import { sleep } from '../lib/cdp.mjs';
const steps = JSON.parse(readFileSync(join(HERE, process.argv[2] || 'scene.json'), 'utf8'));
const S = await boot(); const t0 = Date.now();
try {
  const r = await S.ev(`(() => {
    const steps = ${JSON.stringify(steps)}, crew = ${JSON.stringify(CREW.map(c => ({ id: c.id, name: c.name })))};
    const st = WorldModel.create(WorldModel.defaultDoc()); const log = [];
    for (const s of steps) {
      const env = { WorldModel, Pipeline, WorkflowLine, crew: [{ id: 'agent', name: 'NOVA' }].concat(crew), heroId: 'agent', StationTemplates, PropSprites, RoomStyles, LineLayout, LineEdit, EquipmentHelp, canRecruit: false };
      if (s.profile) env.furnishProfile = s.profile;
      let p; try { p = StationBuilder.planEdit(st.serialize(), s.req, env); } catch (e) { p = { ok: false, error: 'threw ' + e.message }; }
      if (!p || !p.ok) { log.push('REFUSED ' + JSON.stringify(s.req).slice(0, 140) + ' => ' + (p && p.error)); continue; }
      const a = StationBuilder.apply(st, p.plan, env); if (!a || !a.ok) log.push('APPLY ' + JSON.stringify(s.req).slice(0, 100) + ' => ' + (a && a.error));
    }
    const doc0 = st.serialize(); for (const id in doc0.rooms) { const want = ({ REACTOR: 'plain', 'CARGO HOLD': 'plain', 'CRYO BAY': 'plain', OBSERVATORY: 'plain', 'CREW DECK': 'plain' })[doc0.rooms[id].name]; if (want) doc0.rooms[id].finish = Object.assign({}, doc0.rooms[id].finish, { interior: want }); }
    const st2 = WorldModel.create(doc0), roomName = p => { const r = st2.roomAt(p.x, p.y), q = st2.rooms().find(z => z.id === r); return q ? q.name : '?'; };
    // the crew deck's drawn desks become real workstations, so an agent can sit at each one
    const swap = ['admin_desk', 'analyst_desk', 'desk', 'senior_desk'], deck = st2.props().filter(p => p.t === 'crew_desk'); let k = 0;
    for (const p of deck) { for (const c of st2.props().filter(c => /^(swivel|mesh)_chair$/.test(c.t) && c.x >= p.x && c.x <= p.x + 2 && c.y === p.y + 1)) st2.removeProp(c.id); st2.removeProp(p.id);
      let ok = null; for (let j = 0; j < swap.length && !(ok && ok.ok); j++) { const t = swap[(k + j) % swap.length], sp = PropSprites.spec(t); ok = st2.addProp({ t, x: p.x, y: p.y, w: sp.w, h: sp.h, block: sp.blocks !== false }); } k++; if (!ok || !ok.ok) log.push('desk ' + JSON.stringify(ok)); }
    // people in the quarters and the signal room too
    for (const p of st2.props().filter(p => p.t === 'study_desk' && roomName(p) === 'QUARTERS')) { st2.removeProp(p.id); const sp = PropSprites.spec('admin_desk'), q = st2.addProp({ t: 'admin_desk', x: p.x, y: p.y, w: sp.w, h: sp.h, block: true }); if (!q || !q.ok) log.push('night desk ' + JSON.stringify(q)); }
    for (const [x, y] of [[41, 11], [57, 11], [41, 14], [57, 14]]) { const sp = PropSprites.spec('df_desk'), q = st2.addProp({ t: 'df_desk', x, y, w: sp.w, h: sp.h, block: true }); if (!q || !q.ok) log.push('signal desk ' + x + ',' + y + ' ' + JSON.stringify(q)); }
    const seats = ${JSON.stringify(JSON.parse(readFileSync(join(HERE, 'seats.json'), 'utf8')))}; const used = {};
    const work = st2.props().filter(p => p.t === 'bay' || ${JSON.stringify(['desk','desk2','console','consoleL','pixelrig','bench','microscope_desk','crt_testbench','df_desk','tech_desk','hwtest_desk','news_proof_desk','senior_desk','nurse_desk','analyst_desk','inspect_bench','admin_desk','supervisor_desk','reactor_console','o2_console','telemetry_console','vitals_console','engineer_console','helm_console','copilot_console','duty_console_w','duty_console_e'])}.includes(p.t)).sort((a, b) => a.y - b.y || a.x - b.x);
    for (const p of work) { const n = roomName(p), list = seats[n]; if (!list) continue; const i = used[n] = (used[n] || 0); if (list[i]) { const q = st2.assignPropAgent(p.id, list[i]); if (q && q.ok === false) log.push('seat ' + n + ' ' + JSON.stringify(q)); } used[n]++; }
    log.push('workstations ' + JSON.stringify(work.reduce((o, p) => { const n = roomName(p); (o[n] = o[n] || []).push(p.t + '@' + p.x + ',' + p.y + (p.agentId ? ':' + p.agentId : '')); return o; }, {})));
    World.loadStation(st2); World.rebake(); window.__st = st2;
    return { log, doc: st2.serialize(), rooms: st2.rooms().map(q => ({ id: q.id, name: q.name, kind: q.kind, rects: q.rects })) };
  })()`);
  console.log(r.log.join('\n') || 'all steps applied'); writeFileSync(join(HERE, 'station.json'), JSON.stringify(r.doc)); writeFileSync(join(OUT, 'rooms.json'), JSON.stringify(r.rooms, null, 1));
  await artReady(S.ev, '__st');
  await png(S.ev, 'World.renderStill(2400, { noBodies: true })', join(OUT, 'overview.png'));
  for (const n of process.argv.slice(3)) { const rm = r.rooms.find(q => q.name === n); if (!rm) continue; await png(S.ev, `World.renderStillOfTiles(${JSON.stringify(rm.rects[0])}, 1400, { noBodies: true })`, join(OUT, 'room-' + n.toLowerCase().replace(/\W+/g, '-') + '.png')); }
  console.log('done', Date.now() - t0, 'ms');
} catch (e) { console.error(e); } finally { await S.stop(); process.exit(0); }
