#!/usr/bin/env node
// dev/station-beauty-shots.mjs — render what the station builder really builds, room by room, in the real renderer.
//
// Boots a seeded dev sidecar from THIS worktree, plans a layout through StationBuilder exactly as station.plan does,
// applies it to a fresh world model, loads it into the page's World and saves World.renderStillOfTiles of every room
// (the stage's own scene pass, never a screenshot of the live canvas).
//
//   node dev/station-beauty-shots.mjs <outDir> [scenes.json]
//
// scenes.json: [ { "name": "noir", "request": { "layout": { ... }, "replace": true } } ]. Without it: every style in
// three palettes.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { launchChrome, connectCDP, evalJS, sleep, capture } from '../scripts/lib/cdp.mjs';
import { materializeSeedWorkspace, bootSeededSidecar, waitUp } from '../scripts/lib/seed.mjs';
import ports from '../test/helpers/ports.js';

const args = process.argv.slice(2);
const pos = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
const OUT = resolve(pos[0] || '.worldshots/station-beauty');
// both ports from the OS: several agents shoot on this machine at once, and a fixed pair collided with another run
const [PORT, CDP_PORT] = await ports.allocatePorts(2);
const URL = `http://127.0.0.1:${PORT}/`;
mkdirSync(OUT, { recursive: true });

const STYLES = ['lounge', 'cozy', 'games', 'library', 'quarters', 'garden', 'cafe', 'desks', 'meeting', 'lab', 'workshop', 'comms', 'storage', 'gym'];
const defaults = () => [null, 'noir', 'flagship'].map(theme => ({
  name: theme || 'plain',
  request: { layout: Object.assign({ pattern: 'diamond', rooms: STYLES.map(s => ({ style: s })) }, theme ? { theme } : {}), replace: true },
}));
const scenes = pos[1] && existsSync(pos[1]) ? JSON.parse(readFileSync(pos[1], 'utf8')) : defaults();

const WS = join(tmpdir(), 'starnet-station-beauty-ws-' + PORT);
materializeSeedWorkspace(WS);
const side = bootSeededSidecar({ port: PORT, scratchDir: WS, logFile: join(OUT, 'sidecar.log') });
let proc, cdp;
const stop = code => { try { cdp && cdp.ws.close(); } catch {} try { proc && proc.kill(); } catch {} try { side.kill(); } catch {} process.exit(code); };
try {
  if (!(await waitUp(URL))) throw new Error('the sidecar never came up on ' + URL + ' (see sidecar.log)');
  ({ proc } = launchChrome({ cdpPort: CDP_PORT, profileDir: join(OUT, 'profile'), win: '1600,1000' }));
  cdp = await connectCDP(CDP_PORT);
  await cdp.send('Page.enable');
  await cdp.send('Page.navigate', { url: URL });
  let ready = false;
  for (let i = 0; i < 120 && !ready; i++) { ready = await evalJS(cdp, "typeof World !== 'undefined' && typeof StationBuilder !== 'undefined' && typeof App !== 'undefined' && !!(App.station && App.station()) && !!World.stationDoc()"); if (!ready) await sleep(500); }
  if (!ready) throw new Error('the page never reached the station');
  // The painted prop art decodes after boot, four views at a time. Until it has, every prop draws its old procedural
  // stand-in, and a still shot in that window shows a look the app no longer ships (it fooled a before/after once).
  const art = await evalJS(cdp, `(async () => { await PropRemaster.ready; await PropRemaster.whenRecovered(); const s = PropRemaster.status(); return { views: s.views.length, failures: s.failures, lost: s.lost }; })()`);
  if (!art || !art.views || art.lost) throw new Error('the painted prop art is not loaded (' + JSON.stringify(art) + '): refusing to shoot stand-ins');
  console.log('painted prop art: ' + art.views + ' views' + (art.failures.length ? ', ' + art.failures.length + ' failed' : ''));
  // --lighting N: the ROOM LIGHTING setting (0-100) the rooms are shot under, as a player who moved the slider sees them
  const li = args.indexOf('--lighting');
  if (li >= 0) { const n = Number(args[li + 1]); await evalJS(cdp, `StationUI.setLook({ roomLighting: ${n} }) && true`); console.log('room lighting ' + n); }
  await sleep(1500);
  const report = [];
  for (const sc of scenes) {
    const built = await evalJS(cdp, `(() => {
      const env = { WorldModel, Pipeline, WorkflowLine, crew: [], heroId: null, StationTemplates, PropSprites, RoomStyles,
        LineLayout: typeof LineLayout !== 'undefined' ? LineLayout : null, LineEdit: typeof LineEdit !== 'undefined' ? LineEdit : null,
        EquipmentHelp: typeof EquipmentHelp !== 'undefined' ? EquipmentHelp : null, canRecruit: false };
      const req = ${JSON.stringify(sc.request)};
      const base = ${sc.fromLive ? 'App.station().serialize()' : 'WorldModel.create(WorldModel.defaultDoc()).serialize()'};
      const r = req.layout ? StationBuilder.planLayout(base, req, env) : req.refit ? StationBuilder.planEdit(base, req, env) : StationBuilder.planBuild(base, req, env);
      if (!r || !r.ok) return { error: (r && r.error) || 'no plan' };
      const st = WorldModel.create(JSON.parse(JSON.stringify(base)));
      const a = StationBuilder.apply(st, r.plan, env);
      if (!a || !a.ok) return { error: 'apply: ' + ((a && a.error) || '?') };
      World.loadStation(st); World.rebake();
      window.__beautySt = st;
      const rv = StationBuilder.review ? StationBuilder.review(st.serialize(), env) : null;
      return { summary: r.plan.summary, review: rv, rooms: st.rooms().map(q => ({ id: q.id, name: q.name, kind: q.kind, rects: q.rects })) };
    })()`);
    if (built.error) { report.push({ scene: sc.name, error: built.error }); console.log(sc.name + ': ' + built.error); continue; }
    await sleep(sc.settle || 3500);   // prop sheets load on first use
    const shoot = async (label, expr) => {
      const png = await evalJS(cdp, `(() => { const s = ${expr}; return s && s.canvas ? s.canvas.toDataURL('image/png') : null; })()`);
      if (!png) { console.log('  no still for ' + label); return; }
      writeFileSync(join(OUT, sc.name + '-' + label + '.png'), Buffer.from(png.split(',')[1], 'base64'));
    };
    await shoot('station', 'World.renderStill(2400, { noBodies: true })');
    if (sc.live) await capture(cdp, OUT, sc.name + '-live');   // the stage itself, as the frame loop draws it
    const props = await evalJS(cdp, `window.__beautySt.props().map(p => ({ id: p.id, t: p.t, x: p.x, y: p.y, w: p.w || 1, h: p.h || 1, r: p.r || 0, room: window.__beautySt.roomAt(p.x, p.y),
      painted: (r => { const turned = r && PropSprites.viewAt && PropSprites.viewAt(p.t, r);   // a facing the prop does not offer draws its south art
        return !turned ? PropRemaster.enabled(p.t, 's') : r === 2 ? PropRemaster.enabled(p.t, 'n') : PropRemaster.enabled(p.t, 'e') || PropRemaster.enabled(p.t, 'w'); })((p.r | 0) & 3) }))`);
    const standIns = [...new Set(props.filter(p => !p.painted).map(p => p.t + (p.r ? ':r' + p.r : '')))];
    if (standIns.length) console.log('  ' + sc.name + ': NO painted art for ' + standIns.join(', '));
    for (const rm of built.rooms) {
      if (rm.kind === 'corridor' && !sc.halls) continue;
      const xs = rm.rects.map(q => q.x1), ys = rm.rects.map(q => q.y1), xe = rm.rects.map(q => q.x2), ye = rm.rects.map(q => q.y2);
      const b = { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xe), y2: Math.max(...ye) };
      const label = String(rm.name || rm.id).toLowerCase().replace(/[^a-z0-9]+/g, '-');
      await shoot(label, `World.renderStillOfTiles(${JSON.stringify(b)}, 1400, { noBodies: true })`);
      rm.box = b; rm.props = props.filter(p => p.room === rm.id);
    }
    report.push({ scene: sc.name, summary: built.summary, review: built.review, standIns, rooms: built.rooms });
    console.log(sc.name + ': ' + built.rooms.filter(r => r.kind !== 'corridor').length + ' rooms shot');
  }
  writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 1));
  stop(0);
} catch (e) { console.error(e && e.stack || e); stop(1); }
