/* node test/world-await-tags.test.js — the floor's waiting and run tags say what is true and stay readable (live walk 2026-10-14).
     · the AWAITING plate read "AWAITING APPROVAL" while the agent waited on a QUESTION (brief.ask) — it now says it waits on
       your answer; an approval still reads AWAITING APPROVAL;
     · after STOP the hero's plate lingered until the 11-minute TTL or the next snapshot: the hero's last live run ending
       now clears it (a stopped stream loses its run.end, but World.dropRun still runs);
     · RUN clocks at neighbouring desks ran together into one string ("RUN 2:54 RUN 2:14"): a tag that would touch one
       already drawn this frame steps up a line;
     · the agent's name sat on top of AWAITING APPROVAL, or of the room's own name: it now stands beside them. */
'use strict';
const { readSidecarSource } = require('./helpers/source');
const fs = require('fs'), path = require('path'), A = require('./_assert');
const src = fs.readFileSync(path.join(__dirname, '../frontend/app/world.js'), 'utf8');
const fn = n => A.fnBody(src, 'function ' + n + '(');
const onSign = (/, (onSign=\(x,y,w,h\)=>\{.*?return false;\});/.exec(src) || [])[1] || 'onSign=()=>false';

// ── 1. question vs approval, hero and crew ──
{
  const tags = [];
  const ctx = { save() {}, restore() {}, measureText() { return { width: 20 }; }, fillRect() {}, fillText: t => tags.push(t) };
  const mk = awaitPrompt => Function('ctx', 'crewIsAwaiting', 'awaitPrompt',
    `const ${onSign},RoomScope=undefined,panY=0,scale=1,AWAIT_FONT='test',agent={unplaced:false},bodyPosX=b=>b.px,bodyPosY=b=>b.py,rposX=()=>0,rposY=()=>0;${fn('drawAwaitTag')};return drawAwaitTag;`)(ctx, b => !!(b.pendingApprovals && b.pendingApprovals.size), awaitPrompt);
  mk({ promptId: 'q', question: true })(1000);
  mk({ promptId: 'a' })(1000);
  A.eq(tags, ['AWAITING YOUR ANSWER', 'AWAITING APPROVAL'], 'the hero\'s plate says whether it waits on an answer or an approval');
  tags.length = 0;
  const draw = mk(null);
  draw(1000, { px: 1, py: 1, pendingApprovals: new Map([['q', { question: true }]]) });
  draw(1000, { px: 1, py: 1, pendingApprovals: new Map([['q', { question: true }], ['a', {}]]) });
  A.eq(tags, ['AWAITING YOUR ANSWER', 'AWAITING APPROVAL'], 'a crew body waiting only on questions says answer; any approval among its waits says approval');
  A.ok(/enterAwait\(\{ promptId: p\.promptId \|\| '', agentId: p\.agentId \|\| \(agent && agent\.id\), question: p\.tool === 'brief\.ask' \}\)/.test(src), 'the live prompt carries whether it is a question to the hero');
  A.ok(/b\.pendingApprovals\.set\(p\.promptId, \{ at: now, runId: p\.runId \|\| null, question: p\.tool === 'brief\.ask' \}\)/.test(src), '...and to a crew body');
  A.ok(/if \(mine\) enterAwait\(\{ promptId: mine\.promptId \|\| '', agentId: mine\.agentId \|\| \(agent && agent\.id\), question: mine\.tool === 'brief\.ask' \}\)/.test(src), '...and a reconnect snapshot does too');
  const idx = readSidecarSource();
  A.ok(/const row = \{ runId: runId, agentId: \(ask && ask\.workerAgentId\) \|\| agentId, promptId: promptId \};\s*if \(ask && ask\.tool\) row\.tool = ask\.tool;/.test(idx), 'the snapshot names what each open ask is (additive), so a reloaded floor words it right');
}

// ── 1b. NEVER OVER A ROOM'S NAME (12-24): "ENGINEERAWAITING YOUR ANSWER", the tag half see-through on the sign ──
{
  const sign = { x: 60, y: 70, w: 90, h: 18 }, over = r => r.x < sign.x + sign.w && sign.x < r.x + r.w && r.y < sign.y + sign.h && sign.y < r.y + r.h;
  const RoomScope = { signAt: p => p.x >= sign.x && p.x <= sign.x + sign.w && p.y >= sign.y && p.y <= sign.y + sign.h ? 'r1' : null };
  const ctx = { save() {}, restore() {}, measureText: t => ({ width: t.length * 3 }), fillRect() {}, fillText() {} };
  const at = (px, py, panY = 0) => Function('ctx', 'RoomScope', 'panY', `const ${onSign},scale=1,AWAIT_FONT='test',awaitPrompt=null,agent=null,crewIsAwaiting=()=>true,bodyPosX=b=>b.px,bodyPosY=b=>b.py;${fn('drawAwaitTag')};return drawAwaitTag;`)(ctx, RoomScope, panY)(1000, { px, py, pendingApprovals: new Map([['q', { question: true }]]) });
  A.ok(over({ x: 70, y: 77, w: 60, h: 12 }) && [[100, 100], [70, 96], [140, 108], [100, 92]].every(p => !over(at(...p))), 'the waiting tag of an agent under a sign stands clear of it, wherever they stand');
  A.eq([at(100, 200).y, at(100, 200, -195).y, at(100, 90, -65).y], [200 - 31, 200 - 31, 90 + 3], 'away from a sign it stays right above the head, also at the edge of the view; where the view ends above the sign it goes under the feet');
  const p = A.fnBody(src, 'function drawActivityPlates(');
  A.ok(/onSign\(x,y,w,H\) \|\| placed\.some/.test(p) && /step < 3 \? hits\(x, y\) : onSign\(x, y, w, H\)/.test(p) && /if \(onSign\(x, y, w, H\) \|\| b\.operatorPost/.test(p) && /!onSign\(sx, y \+ H - 1, 0\.6, stem\)/.test(p),
    'the working tag steps up past a sign, or beside its agent, and its stem never crosses the name');
}

// ── 2. the hero's plate clears when its last live run ends (STOP's lost run.end included) ──
{
  const rt = Function(`let fnow=0,cleared=0;const performance={now:()=>0},recentRunEnds=new Map(),RECENT_END_TTL_MS=35000,liveRunsByAgent=new Map(),agent={id:'agent'};let awaitPrompt={promptId:'p'};function clearAwait(){cleared++;awaitPrompt=null;}
    ${fn('noteRunStart')}${fn('noteRunEnd')}return {start:noteRunStart,end:noteRunEnd,cleared:()=>cleared,arm:()=>{awaitPrompt={promptId:'p'};}};`)();
  rt.start('agent', 'r1'); rt.start('agent', 'r2');
  rt.end('agent', 'r1');
  A.eq(rt.cleared(), 0, 'another live run of the hero may still be the one waiting: the plate stays');
  rt.end('agent', 'r2');
  A.eq(rt.cleared(), 1, 'the hero\'s last live run ended: nothing can still wait on you for it, the plate clears');
  rt.arm(); rt.start('crew1', 'c1'); rt.end('crew1', 'c1');
  A.eq(rt.cleared(), 1, 'a crewmate\'s run ending never clears the hero\'s plate');
}

// ── 3. neighbouring RUN clocks never run together ──
{
  const drawn = [];
  const ctx = { save() {}, restore() {}, font: '', measureText: t => ({ width: t.length * 4 }), fillText: (t, x, y) => drawn.push({ t, x, y }), set textAlign(v) {}, set textBaseline(v) {}, set shadowBlur(v) {}, set shadowColor(v) {}, set fillStyle(v) {}, set globalAlpha(v) {} };
  const bodies = { a: { agentId: 'a', working: true }, b: { agentId: 'b', working: true }, c: { agentId: 'c', working: true } };
  // desks a and b sit side by side (2 tiles each); c is far away on the same row
  const desks = { a: { x: 2, y: 3, w: 2 }, b: { x: 4, y: 3, w: 2 }, c: { x: 20, y: 3, w: 2 } };
  const draw = Function('ctx', 'bodies', 'desks', `const T=16,RUN_FONT='7px x',linkStaleDim=false,agent=null,desk=null,CrewClock=undefined,
    runStartByAgent=new Map([['a',0],['b',0],['c',0]]),bodyForAgent=id=>bodies[id],crewIsAwaiting=()=>false,deskPropFor=id=>desks[id];
    ${fn('clearOfTags')}${fn('drawRunClocks')};return drawRunClocks;`)(ctx, bodies, desks);
  draw(154000);
  A.eq(drawn.length, 3, 'every working desk still gets its clock');
  const box = d => ({ x0: d.x, x1: d.x + d.t.length * 4, y: d.y });
  const [a, b, c] = drawn.map(box);
  const touch = (p, q) => Math.abs(p.y - q.y) < 9 && p.x0 < q.x1 + 4 && q.x0 < p.x1 + 4;
  A.ok(!touch(a, b), 'the two neighbouring clocks no longer touch: ' + JSON.stringify(drawn));
  A.eq(drawn[0].y, 3 * 16 + 3, 'the first clock keeps its place at its desk\'s crown');
  A.eq(c.y, a.y, 'a far-away desk\'s clock is not moved');
}

// ── 4. the station's own side prompts never light the hero as working (and so never hold it "working" after STOP) ──
// Live (2026-10-14, isolated station): opening a new session fired the INTERNAL session-recommendations prompt; the 30 s
// snapshot reconcile read that run as an orphan live run of NOVA, sat it at its desk WORKING with a RUN clock, and the
// leaked refcount then kept NOVA working past a STOP of its real run until the next reconcile.
{
  const norm = Function(`${fn('normalizeSnapshot')}return normalizeSnapshot;`)();
  const out = norm({ ts: 10000, runs: [
    { runId: 'side', agentId: 'agent', startedAt: 9000, internal: true },
    { runId: 'real', agentId: 'agent', startedAt: 8000 }
  ], prompts: [] });
  A.eq(out.activeRuns.map(r => r.runId), ['real'], 'a self-talk run (internal) is not a live run of the agent; the real one is');
}

// ── 5. an agent's name never covers its waiting sign, or the room's own name (0.17.0 review, E2) ──
// The first station's own floor, its real room plate, waiting sign, desk name and hover plate, painted by the frame's own lines.
// VT323 is 0.4 em wide.
{
  const WM = require('../frontend/app/worldmodel.js'), RS = require('../frontend/app/roomscope.js');
  global.DisplayProp = require('../frontend/app/displayprop.js');
  const st = WM.deserialize(WM.starterDoc());
  st.assignDesk(st.props().find(p => p.t === 'desk').id, 'agent');
  RS.init({ station: () => st, agentIds: () => ['agent'] });
  const geo = st.projectGeometry(), T = geo.TILE, desk = geo.props.find(p => p.t === 'desk');
  const inScope = code => Function('scope', 'with (scope) {' + code + '}');
  const paint = inScope(src.slice(src.lastIndexOf('\n', src.indexOf('drawAwaitTag(now)')), src.indexOf('}   // overlaysOn')));
  const [awaitTag, nameplate] = ['drawAwaitTag', 'drawNameplate'].map(n => inScope(fn(n) + 'return ' + n + ';'));
  const PAINT = { '#160d02': 'sign', '#0c1015': 'tag', '#302416': 'tag', 'rgba(10, 12, 18, 0.94)': 'room', 'rgba(6,5,4,0.92)': 'hover' };
  const hit = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  const show = b => b ? [b.x, b.y, b.w, b.h].map(n => +n.toFixed(1)).join(' ') : 'none';
  // one frame: what the person sees, in world px
  function floor({ name, zoom, tx, question, workflow, hoverDesk, hoverAgent, waiting = true, crew: asCrew }) {
    const seen = {}, view = { scale: zoom, panX: 40, panY: 30 };
    let size = 8, screen = false, reserved = [];
    const ctx = new Proxy({ canvas: null, measureText: t => ({ width: Array.from(t).length * size * 0.4 }), save() {}, restore() { screen = false; },
      setTransform() { screen = true; }, fillRect(x, y, w, h) {
        const kind = PAINT[ctx.fillStyle];
        if (kind && !seen[kind]) seen[kind] = screen ? { x: (x - view.panX) / zoom, y: (y - view.panY) / zoom, w: w / zoom, h: h / zoom } : { x, y, w, h };
      } }, { get: (t, k) => k in t ? t[k] : () => {}, set: (t, k, v) => { if (k === 'font') size = +/(\d+)px/.exec(v)[1]; t[k] = v; return true; } });
    // a station with a workflow already kept names off the room plate (FloorRoutes.reserveRoom); one without did not
    global.FloorRoutes = workflow ? { reserveRoom: b => reserved.push(b), coversRoute: (x, y, w, h) => reserved.some(b => hit({ x, y, w, h }, b)) } : undefined;
    const px = (tx + 0.5) * T, py = (desk.y + 2) * T - 1;   // its seat, one tile below the desk
    const body = { id: 'agent', agentId: 'agent', name, color: '#ffaa33', px, py, visTopPy: py - 17, pendingApprovals: new Map(asCrew && waiting ? [['p', { question }]] : []) };
    const known = { ctx, now: 1000, geo, T, ...view, cv: { width: 1600, height: 1000 }, window: { devicePixelRatio: 1 }, cache: {}, linkStaleDim: false,
      agent: asCrew ? { unplaced: true } : body, crew: asCrew ? [body] : [], awaitPrompt: waiting && !asCrew ? { promptId: 'p', question } : null,
      AWAIT_FONT: "8px 'VT323'", PLATE_FONT: 'VT323', station: st, focusRoomId: null, arrivalScene: null, meetingStage: null, onDesk() {},
      hoverDesk: hoverDesk ? { propId: desk.id } : null, hoverAgent: hoverAgent ? body : null, xpByAgent: new Map(), xpAgent: { level: 3, frac: 0.5 }, levelUpAt: 0,
      U: null, RoomScope: RS, RoomDisplays: undefined, FloorRoutes: undefined, performance: { now: () => 1000 },
      bodyPosX: b => b.px, bodyPosY: b => b.py, rposX: () => px, rposY: () => py, bodyForAgent: () => body, floorDisplayName: b => b.name,
      Math, Map, Array, String, Number, Set, Object, undefined, crewIsAwaiting: b => !!(b.pendingApprovals && b.pendingApprovals.size) };
    const scope = new Proxy(known, { has: () => true, get: (t, k) => k === Symbol.unscopables ? undefined : k in t ? t[k] : () => {} });
    known.drawAwaitTag = awaitTag(scope); known.drawNameplate = nameplate(scope);
    RS.drawRoomFocus(ctx, st, geo, T, zoom, null);
    paint(scope);
    delete global.FloorRoutes;
    return seen;
  }
  const bad = { sign: [], room: [], gone: [], hover: [], jump: [], rest: [], lost: [] };
  let looks = 0;
  for (const workflow of [false, true]) for (const question of [false, true]) for (const name of ['NOVA', 'RESEARCHER', 'LONGESTNAMES']) for (const asCrew of [false, true])
    for (const zoom of [1, 1.5, 2, 2.5, 3, 4]) for (const tx of [desk.x, desk.x + 1]) {
      const at = name + ' zoom ' + zoom + ' tile ' + (tx - desk.x) + (question ? ' question' : '') + (workflow ? ' workflow' : '') + (asCrew ? ' crew' : '');
      const f = floor({ name, zoom, tx, question, workflow, crew: asCrew }); looks++;
      if (!f.sign || !f.room || !f.tag) { bad.gone.push(at + ': sign ' + show(f.sign) + ', room ' + show(f.room) + ', name ' + show(f.tag)); continue; }
      if (hit(f.tag, f.sign)) bad.sign.push(at + ': name ' + show(f.tag) + ' on sign ' + show(f.sign));
      if (hit(f.tag, f.room)) bad.room.push(at + ': name ' + show(f.tag) + ' on room ' + show(f.room));
      const h = floor({ name, zoom, tx, question, workflow, crew: asCrew, hoverAgent: true });
      if (!h.hover || hit(h.hover, h.sign) || hit(h.hover, h.room)) bad.hover.push(at + ': plate ' + show(h.hover) + ', sign ' + show(h.sign) + ', room ' + show(h.room));
      // pointing at a name widens it where it stands: a name that moved could not be clicked. The same with nobody waiting.
      for (const waiting of [true, false]) {
        const { tag } = floor({ name, zoom, tx, question, workflow, crew: asCrew, waiting }), hot = floor({ name, zoom, tx, question, workflow, crew: asCrew, waiting, hoverDesk: true }).tag;
        if (tag && !(hot && hot.w > tag.w && hot.y === tag.y && hot.x <= tag.x + 0.01 && hot.x + hot.w >= tag.x + tag.w - 0.01)) bad.jump.push(at + ': ' + show(tag) + ' became ' + show(hot));
        // with nobody waiting the name is clear of the room's own name too at a usual zoom, and never dropped for want of a place
        if (!waiting && zoom >= 2.5) { const n = floor({ name, zoom, tx, workflow, crew: asCrew, waiting }); if (n.sign || !n.tag || hit(n.tag, n.room)) bad.rest.push(at + ': name ' + show(n.tag) + ', room ' + show(n.room)); }
        if (!waiting && !workflow && !tag) bad.lost.push(at);
      }
    }
  const few = l => l.length + ' of ' + looks + (l.length ? ' — ' + l.slice(0, 3).join(' | ') : '');
  A.eq(few(bad.sign), '0 of ' + looks, 'the desk\'s name never sits on AWAITING APPROVAL or AWAITING YOUR ANSWER');
  A.eq(few(bad.room), '0 of ' + looks, 'nor on the room\'s own name');
  A.eq(few(bad.gone), '0 of ' + looks, 'and all three are there to read');
  A.eq(few(bad.hover), '0 of ' + looks, 'pointing at the waiting agent does not cover them either');
  A.eq(few(bad.jump), '0 of ' + looks, 'a name you point at stays under the pointer');
  A.eq(few(bad.rest), '0 of ' + looks, 'and with nobody waiting the name still leaves the room\'s own name clear');
  A.eq(few(bad.lost), '0 of ' + looks, 'without going missing on a station seen from far out');
}

A.report('world-await-tags.test');
