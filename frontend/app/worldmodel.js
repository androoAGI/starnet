/* STARNET — worldmodel.js : the canonical, mutable, serializable STATION document.

   This is the single source of truth the builder edits and that both the renderer
   (via projectGeometry → stationbake.js) and the future AgentOrg runtime read.

   PURITY CONTRACT (so it stays headless-testable and deterministic):
     - no DOM, no canvas, no `window`/`document`
     - no ambient wall-clock or RNG — ids are a per-document counter, timestamps are injected
   It only depends on the global `U` (util.js: U.clamp/U.shade/U.hash) — none of which are
   non-deterministic. See frontend/app/BUILDER.md for the full contract.

   The model stores LOGICAL geometry in signed world-tile coords (unbounded; the station can
   grow in any direction). `projectGeometry()` emits the v7 MAP-shaped object the bake consumes,
   shifted into a non-negative local frame with a margin for the hull. */
'use strict';

const WorldModel = (() => {
  const finishes = () => typeof RoomFinish !== 'undefined' ? RoomFinish : typeof require === 'function' ? require('./roomfinish.js') : null;
  /* MOUNT RULES lookup, injected once at module level (NOT per station instance) — a per-instance
     setter would have to be re-armed at every create()/deserialize()/undo-clone site, and the one
     that got missed would silently place wall props in open floor. Null = no rules installed, which
     is the plain-node/test case: every prop is placeable on bare deck exactly as before. */
  const screenWidth = t => t === 'app_display' ? 4 : t === 'app_display_small' ? 2 : t === 'app_display_wide' ? 7 : t === 'app_display_stand' ? 5 : 0;
  const wallDisplay = t => t === 'app_display' || t === 'app_display_wide';
  const validApp = (id, born) => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,47}$/.test(id) && Number.isSafeInteger(born) && born > 0;
  let propRules = null;
  function setPropRules(fn) { propRules = (typeof fn === 'function') ? fn : null; }
  /* an unnamed line's LETTER from its INBOX's persistent id (p14 -> N), never its index among surviving lines — pure, so a plan
     copy (stationbuilder) reserves the same LINE <letter> the floor shows (station.lineLetter is this, for an INBOX). The one rule
     lives in pipeline.js (Pipeline.lineLetterOf), beside lineNames, so the sidecar names a line by the same letter. */
  function lineLetterOf(id) {
    const P = pipelineModule();
    return P && typeof P.lineLetterOf === 'function' ? P.lineLetterOf(id) : '';
  }
  // a line name as the floor SHOWS it (Pipeline.lineWord: 'Line: Alpha 2' and 'alpha 2' are both LINE ALPHA 2) — the one duplicate key
  function lineNameKeyOf(label) {
    const P = pipelineModule(), s = String(label == null ? '' : label).replace(/\s+/g, ' ').trim();
    return !s ? '' : P && P.lineWord ? P.lineWord(s, '') : 'LINE ' + (s.replace(/^line\b[\s:·.\-–—]*/i, '').trim() || s).toUpperCase();
  }
  // the ONE line-budget normalizer (pipeline.js): the browser global, or the module in node tests. Absent
  // (no compiler loaded) -> limits are dropped rather than stored raw: a number no executor normalized never rides a save.
  // the ONE compiler (browser global or node require) — read lazily so load order never matters
  function pipelineModule() {
    let P = (typeof Pipeline !== 'undefined') ? Pipeline : null;
    if (!P && typeof require === 'function') { try { P = require('./pipeline.js'); } catch (_) { P = null; } }
    return P;
  }
  function normalizeLimits(raw) {
    const P = pipelineModule();
    return (P && typeof P.normalizeLineLimits === 'function') ? P.normalizeLineLimits(raw) : null;
  }
  const validLineId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
  function mintIntakeLine(prop, props) {
    if (prop && prop.t === 'intake') {
      const used = new Set((props || []).filter(p => p.t === 'intake' && validLineId(p.lineId)).map(p => p.lineId));
      const base = 'line-' + String(prop.id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
      let candidate = base, n = 1;
      while (used.has(candidate)) candidate = base + '-' + (++n);
      prop.lineId = candidate;
    }
    return prop;
  }
  function intakeOrder(a, b) {
    const an = /^p(\d+)$/.exec(a.id), bn = /^p(\d+)$/.exec(b.id);
    if (an && bn) return Number(an[1]) - Number(bn[1]);
    if (an) return -1;
    if (bn) return 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }
  function migrateIntakeLines(doc) {
    const doors = doc.props.filter(p => p.t === 'intake').sort(intakeOrder);
    if (!doors.length) return;
    const P = pipelineModule();
    if (!P || typeof P.lineComponents !== 'function') return; // retain legacy keys until the compiler is available
    const used = new Set();
    for (const p of doors) {
      if (validLineId(p.lineId) && !used.has(p.lineId)) used.add(p.lineId);
      else delete p.lineId;
    }
    const geo = { props: doc.props, belts: Object.keys(doc.belts).map(k => { const [x, y] = k.split(',').map(Number); return { x, y, dir: doc.belts[k] }; }) };
    if (Array.isArray(doc.links)) geo.links = doc.links;
    for (const c of P.lineComponents(geo)) {
      const members = doors.filter(p => c.intakes.includes(p.id));
      // A legacy component's key is already used by its trigger and ledgers.
      // Adopt that key once, rather than translating historical records.
      if (members.length && !members.some(p => validLineId(p.lineId)) && validLineId(c.key) && !used.has(c.key)) {
        members[0].lineId = c.key; used.add(c.key);
      }
    }
    for (const p of doors) if (!validLineId(p.lineId)) {
      const base = 'line-' + String(p.id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
      let candidate = base, n = 1;
      while (used.has(candidate)) candidate = base + '-' + (++n);
      p.lineId = candidate; used.add(candidate);
    }
  }
  const TILE = 12;
  const MARGIN = 3;     // tile padding around the bounding box (hull extrusion + chamfer arcs need room)
  const MIN_ROOM = 3;   // min room floor side, in tiles
  const MIN_HALL = 2;   // min hallway length, in tiles (long axis)
  const MAX_SPAN = 240; // max station footprint span per axis (keeps the bake canvas bounded)
  const HULL_PAD = 14;  // extra canvas px below the grid for the south hull extrusion (matches v7 H = ROWS*T+14)

  /* FILTER/MERGER junction config carried on a prop (additive, like a BAY's agentId; the pipeline reads
     routes/def for filters, bufferSize for mergers). Sanitized so a hand-edited save can never inject a bad lane. */
  const JDIRS = { E: 1, W: 1, N: 1, S: 1 };
  const cleanDir = d => (JDIRS[d] ? d : null);
  function cleanRoutes(r) {
    if (!r || typeof r !== 'object') return null;
    const out = {}; let n = 0;
    for (const k in r) { const key = String(k).slice(0, 24); if (key && JDIRS[r[k]]) { out[key] = r[k]; n++; } }
    return n ? out : null;
  }
  const cleanBuf = b => { const n = b | 0; return n >= 2 ? n : null; };

  /* PROP ORIENTATION (additive, like block/agentId/door). The model stays PURE — it does not know the
     catalog, so it does not police WHICH props may turn; that is the renderer's call
     (PropSprites.canRotate / facings) and the builder only ever offers a facing the art can honestly
     draw. Here we store intent and keep it well-formed: `r` = quarter turns clockwise 0..3, `m` =
     mirrored. Both are omitted at their defaults so an unturned prop serializes byte-identical to
     before. NOTE the footprint w/h on the record are already the EFFECTIVE (turned) dims — the
     builder swaps them at placement when, and only when, the art re-tiles. That is deliberate: every
     consumer of a prop rect (canPlaceProp, blockedTiles, propFootprint, PropAnchor.sideTiles,
     hit-testing, DUPE) keeps reading w/h and needs no knowledge of r at all, so orientation stays
     contained to the renderer and the builder. */
  const cleanRot = v => ((v | 0) & 3);
  const AID_RE = /^[A-Za-z0-9_-]{1,40}$/;   // notebook/fs-jail agentId grammar (mirrors the sidecar hub)
  const WHEN_RE = /^[A-Za-z0-9_.:-]{1,40}$/;
  function cleanPipelineEdge(e) {
    if (!e || typeof e !== 'object') return null;
    const from = String(e.from || '').trim();
    const to = String(e.to || '').trim();
    const whenKind = String(e.whenKind || 'handoff').trim();
    if (!AID_RE.test(from) || !AID_RE.test(to) || from === to || !WHEN_RE.test(whenKind)) return null;
    const out = { from, to, whenKind };
    const lane = String(e.lane == null ? '' : e.lane).trim();
    if (lane) {
      if (!WHEN_RE.test(lane)) return null;
      out.lane = lane;
    }
    return out;
  }
  // copy any present + valid junction config from src onto dst (mutates dst; additive — absent fields untouched)
  function applyJunctionCfg(dst, src) {
    const routes = cleanRoutes(src.routes); if (routes) dst.routes = routes;
    const def = cleanDir(src.def); if (def) dst.def = def;
    const buf = cleanBuf(src.bufferSize); if (buf) dst.bufferSize = buf;
    // JOINER / LOOP gate config (2026-08-21): bounded ints + a lane dir + a tag, same sanitizing discipline
    const tm = Math.floor(+src.timeoutMin); if (isFinite(tm) && tm >= 1 && tm <= 120) dst.timeoutMin = tm;
    const mx = Math.floor(+src.maxIter); if (isFinite(mx) && mx >= 1 && mx <= 20) dst.maxIter = mx;
    const done = cleanDir(src.done); if (done) dst.done = done;
    const esc = cleanDir(src.esc); if (esc) dst.esc = esc;   // LOOP escalation lane (2026-08-30)
    if (typeof src.when === 'string' && /^[A-Za-z0-9_.:-]{1,40}$/.test(src.when)) dst.when = src.when;
    /* a LOOP gate's POLICY WHEN ITS PASSES RUN OUT (line-hold lane): 'hold' stops the job for a person, 'escalate' takes the escalation lane.
       Only those two are ever stored — the default ('send': the work goes on marked unapproved) is the ABSENCE of the field, so a floor
       that never said it saves, compiles and hashes exactly as it always did (pipeline.js reads `p.onSpent`) */
    if (src.onSpent === 'hold' || src.onSpent === 'escalate') dst.onSpent = src.onSpent;
    if (src.divide === true) dst.divide = true;   // a SPLITTER that divides ONE job into parts (2026-10-10) — only ever true
    return dst;
  }
  /* a CLIP (station.copyLines) a quarter turn clockwise: tile (x, y) of a clip H tall goes to (H-1-y, x), every belt's
     heading and every junction's compass lane turns with it (E→S→W→N→E), a machine marked `turns` faces one step round.
     Pure. A clip holding a machine that is not square cannot turn (its box would change) — the caller asks clipTurns. */
  const TURN_CW = { E: 'S', S: 'W', W: 'N', N: 'E' };
  const clipTurns = clip => !!clip && Array.isArray(clip.nodes) && clip.nodes.every(n => (n.w | 0 || 1) === (n.h | 0 || 1));
  function rotateClip(clip, turns) {
    let c = clip;
    const k = ((((turns == null ? 1 : turns) | 0) % 4) + 4) % 4;
    for (let i = 0; i < k && clipTurns(c); i++) {
      const H = c.h, rd = d => TURN_CW[d] || d;
      const rcfg = cfg => {
        const o = Object.assign({}, cfg);
        if (o.routes && typeof o.routes === 'object') { const r = {}; for (const tag in o.routes) r[tag] = rd(o.routes[tag]); o.routes = r; }
        for (const f of ['def', 'done', 'esc']) if (o[f]) o[f] = rd(o[f]);
        return o;
      };
      c = Object.assign({}, c, {
        w: c.h, h: c.w, rot: (((c.rot | 0) + 1) & 3),
        nodes: c.nodes.map(n => {
          const o = Object.assign({}, n, { x: H - n.y - (n.h || 1), y: n.x });
          if (n.cfg) o.cfg = rcfg(n.cfg);
          if (n.turns) { const r = ((n.r | 0) + 1) & 3; if (r) o.r = r; else delete o.r; }
          return o;
        }),
        links: (c.links || []).map(l => Object.assign({}, l, { path: (l.path || []).map(t => ({ x: H - 1 - t.y, y: t.x, d: rd(t.d) })) })),
        belts: (c.belts || []).map(t => ({ x: H - 1 - t.y, y: t.x, d: rd(t.d) }))
      });
    }
    return c;
  }

  /* Airlock door state — a SPATIAL room-seal mechanic, carried on an 'airlock' prop exactly like a BAY
     carries agentId. A room containing a SEALING airlock (closed|jammed) is cut off ON THE FLOOR:
     projectGeometry drops its boundary doors so canStep — and thus every agent BODY path — can't cross in
     or out. It's a staging seal (an unmerged-branch metaphor); it does NOT change the agent's run, tools, or
     capabilities (the BAY governs those). The room is visually private until "merged".
       open   = connected to trunk (DEFAULT — stored as an absent field, so old docs are unchanged)
       closed = private, sealed
       jammed = a merge conflict (sealed + a red spark on the prop) */
  const DOOR_STATES = { open: 1, closed: 1, jammed: 1 };
  const cleanDoor = s => (DOOR_STATES[s] ? s : null);
  const doorSeals = s => s === 'closed' || s === 'jammed';

  // Placed equipment maps to real capabilities. A workstation grants compute only to its assigned operator.
  const CAP_PROP_MAP = {
    console: 'computer', consoleL: 'computer', desk: 'computer', desk2: 'computer', pixelrig: 'computer', bench: 'computer',  // a workstation = compute
    // the painted work rooms' desks, each the crew's seat in its room (Andrew 2026-12-01: they replace the black terminals there)
    microscope_desk: 'computer', crt_testbench: 'computer', df_desk: 'computer', tech_desk: 'computer', hwtest_desk: 'computer', news_proof_desk: 'computer', senior_desk: 'computer', nurse_desk: 'computer', analyst_desk: 'computer', inspect_bench: 'computer', admin_desk: 'computer', supervisor_desk: 'computer', reactor_console: 'computer', o2_console: 'computer', telemetry_console: 'computer', vitals_console: 'computer', engineer_console: 'computer', helm_console: 'computer', copilot_console: 'computer', duty_console_w: 'computer', duty_console_e: 'computer',
    war_intelcab: 'cabinet', safe: 'cabinet', vault: 'cabinet', rack: 'cabinet', shelf: 'cabinet',                            // a locked cabinet = files
    comms_dish: 'dish', comms_uplink: 'dish', comms_beacon: 'dish',                                                           // a comms dish = web
    gigs_servercart: 'notebook', bridge_relaystack: 'notebook', core: 'notebook',                                            // a server/databank = memory
    connector_portal: 'connector',                                                                                           // a connector portal = an MCP server's live tools (per-instance, bound to a connectorId)
    plugin_terminal: 'plugin',                                                                                               // a plugin terminal = that plugin's tools (per-instance, bound to a pluginId) + opens its window
    workbench: 'workbench',                                                                                                   // a workbench = shell.exec + verify.run (real code execution, consent-gated)
    studio: 'studio',                                                                                                         // a media studio = image_generate / image_analyze (G1b: image tools finally have a placeable body)
    jukebox: 'jukebox'                                                                                                        // a jukebox = Spotify tools (search/now-playing/play/pause/queue); INERT until Spotify is connected in TOOLSETS
  };

  /* the plain-English POWER each capability grants — one OWNED source of truth so the palette tile, the
     placement toast, and the Field Manual all say the SAME word for the same thing (kills DISH-vs-antenna
     drift: a prop, the power it grants, and what the agent then does all match). */
  const CAP_LABEL = {
    computer: 'COMPUTE', cabinet: 'FILES', dish: 'WEB', notebook: 'MEMORY', connector: 'LIVE TOOLS', workbench: 'TERMINAL', studio: 'IMAGES', jukebox: 'SPOTIFY', plugin: 'PLUGIN TOOLS'
  };
  function grantLabelForProp(propType) { const c = CAP_PROP_MAP[propType]; return c ? (CAP_LABEL[c] || c) : null; }   // prop -> plain power word (or null = inert decor)

  /* the paint palette — each is a floor BASE colour; every other floor detail
     (seams / rivets / vents / hatches) is derived from it via U.shade in the bake.
     The COLOURED bases stay in a dark low-value SUBSTRATE band (floor, not accent light) so the
     CRT phosphor + warm room-light pools read on top — their variety comes from spreading the HUE
     across the wheel, not from brightness. bone + onyx are the deliberate exceptions: the bright
     and near-black ends of the value range, for decks that want stark contrast. This catalog is the
     sole source: add a colour here and it appears in the SURFACE palette's COLOUR row AND as a room floor
     style automatically. */
  const FLOOR_STYLES = {
    // 2026-09-02: hull #33302a -> #3c3429, decking #2c2924 -> #342d25. The stock hab is what every
    // new station boots on and it measured the greyest room in the building (mean chroma 11 on a
    // furnished floor vs 22 on oak). Same value band, a notch of warmth — the lamp pools finally
    // have a colour to land on. Every other swatch is untouched.
    hull:     { base: '#3a3b41', label: 'HULL' },
    corridor: { base: '#31333a', label: 'DECKING' },
    cobalt:   { base: '#2b3340', label: 'COBALT' },
    rust:     { base: '#3a302a', label: 'RUST' },
    sterile:  { base: '#34383a', label: 'STERILE' },
    crimson:  { base: '#3a2b2b', label: 'CRIMSON' },
    verdant:  { base: '#2c3a2e', label: 'VERDANT' },
    // extended spectrum — warm → cool, same dark substrate band, each a distinct hue
    ember:    { base: '#402a1c', label: 'EMBER' },
    amber:    { base: '#3c3420', label: 'AMBER' },
    moss:     { base: '#34391f', label: 'MOSS' },
    teal:     { base: '#213a3c', label: 'TEAL' },
    indigo:   { base: '#282a48', label: 'INDIGO' },
    violet:   { base: '#332941', label: 'VIOLET' },
    orchid:   { base: '#3e2a3a', label: 'ORCHID' },
    // natural tones — the hues the PLANK / TURF materials were drawn for. Same dark substrate
    // band as everything above: a wood deck is a DARK wood deck, so the room-light pools still
    // read on top of it. (Any material still renders in any hue — these are just the fitting ones.)
    walnut:   { base: '#3b2b20', label: 'WALNUT' },
    oak:      { base: '#46372a', label: 'OAK' },
    ash:      { base: '#3a3630', label: 'ASH' },
    fern:     { base: '#2a3f24', label: 'FERN' },
    // MEADOW — fern's warm twin, added for TURF (2026-07-25). Real grass is olive: red and green
    // close together with blue well under both. FERN is a blue-leaning green, and because vivid()
    // drives the DOMINANT channel hardest, its lifts run toward pure green rather than the
    // yellow-green of a lawn. Raising red and dropping blue is what buys the olive.
    meadow:   { base: '#374024', label: 'MEADOW' },
    // value poles — the bright + near-black ends of the range (stark, deliberate)
    bone:     { base: '#e7e3d9', label: 'BONE' },
    /* WHITE — bone's neutral twin, added 2026-08-05 for the SHELL axis (Andrew: "lets add white as a
       colour for the shell"). BONE is a warm cream; this is the achromatic pole, which is what reads
       as PAINT rather than as stone. It matters most on a hull: the exterior is the one surface with
       no ambient over it, so it is the only place a white actually stays white — and a whitewashed
       STUCCO or CLAPBOARD building is the point of having it. See the bright-pole band in
       stationbake's vacuum(), which is what keeps it from being clamped into the dark shell band
       along with every ordinary hue. */
    white:    { base: '#f2f0ea', label: 'WHITE' },
    onyx:     { base: '#0e0e12', label: 'ONYX' },
    /* JEWEL TONES (2026-11-01): the station designer's palettes washed out, since every swatch above is dark and low in chroma and
       the warm lamp pass pulls them all toward the same brown (neon's orchid floor rendered bronze). Same value band, about twice the
       chroma. Nothing defaults to them. */
    royal:    { base: '#252a6a', label: 'ROYAL' },
    sapphire: { base: '#153c6a', label: 'SAPPHIRE' },
    plum:     { base: '#45205e', label: 'PLUM' },
    magenta:  { base: '#5e1c52', label: 'MAGENTA' },
    jade:     { base: '#114a48', label: 'JADE' },
    oxblood:  { base: '#561a1f', label: 'OXBLOOD' },
    copper:   { base: '#5c3118', label: 'COPPER' },
    honey:    { base: '#5b4018', label: 'HONEY' },
    // pale stone for palettes that promise it (Brutalist's concrete): ASH reads as dark earth under the lamps
    concrete: { base: '#8c8a84', label: 'CONCRETE' },
    limestone: { base: '#b8b1a3', label: 'LIMESTONE' },
  };

  /* the deck MATERIAL catalog — the second floor axis, orthogonal to colour.
     FLOOR_STYLES picks the HUE; this picks the RECIPE the bake draws in that hue (plate seams,
     grate holes, wood grain, grass blades...). Both compose: every material derives its marks
     from the tile's own base via U.shade, so a TURF deck painted COBALT is blue grass — odd,
     but coherent and the user's call. `pitch` is the plate/plank cell in tiles; `suggest` is the
     hue the SURFACE palette pre-selects when you pick that material (a UI convenience only — the
     model never forces a colour). This catalog is the sole source: add a material here, give it
     a recipe in stationbake, and it appears in the SURFACE palette's MATERIAL row automatically. */
  const FLOOR_MATERIALS = {
    // the hab default since 2026-07-25 — see the note above deckSpine in stationbake.js
    spine: { label: 'SPINE',  pitch: [4, 3], suggest: null },
    alloy: { label: 'ALLOY', pitch: [4, 3], suggest: 'hull' },
    plate: { label: 'PLATE',  pitch: [2, 2], suggest: null },
    panel: { label: 'PANEL',  pitch: [4, 1], suggest: null },
    tile:  { label: 'TILE',   pitch: [2, 2], suggest: null },
    tread: { label: 'TREAD',  pitch: [2, 2], suggest: null },
    soft:  { label: 'MATTED', pitch: [3, 2], suggest: null },
    // v4 additions — the decks that don't look like the old station
    grate: { label: 'GRATE',  pitch: [1, 1], suggest: 'onyx' },
    hex:   { label: 'HEX',    pitch: [1, 1], suggest: 'sterile' },
    plank: { label: 'PLANK',  pitch: [5, 1], suggest: 'walnut' },
    turf:  { label: 'TURF',   pitch: [1, 1], suggest: 'meadow' },
    // v6 CORRIDOR candidates — decks sized and surfaced for a passage rather than a room.
    // See the note above deckRunner in stationbake.js.
    // 2026-09-03 additions — painters live above paintDeck in stationbake.js
    diamond: { label: 'DIAMOND', pitch: [1, 1], suggest: null },
    resin:   { label: 'RESIN',   pitch: [4, 4], suggest: 'sterile' },
    ceramic: { label: 'CERAMIC', pitch: [3, 3], suggest: 'bone' },
    cargo:   { label: 'CARGO',   pitch: [3, 2], suggest: 'rust' },
    runner:   { label: 'RUNNER',   pitch: [2, 2], suggest: null },
    treadway: { label: 'TREADWAY', pitch: [3, 2], suggest: null },
    meshway:  { label: 'MESHWAY',  pitch: [3, 3], suggest: null },
    // Cut-stone slabs, herringbone wood and ribbed industrial mat.
    basalt:   { label: 'BASALT',   pitch: [3, 2], suggest: 'hull' },
    parquet:  { label: 'PARQUET',  pitch: [3, 3], suggest: 'walnut' },
    rubber:   { label: 'RUBBER',   pitch: [2, 2], suggest: 'corridor' },
    slotted:  { label: 'SLOTTED',  pitch: [3, 2], suggest: 'corridor' },
    terrazzo: { label: 'TERRAZZO', pitch: [4, 4], suggest: 'hull' },
    octile:   { label: 'OCTILE',   pitch: [2, 2], suggest: 'sterile' },
    flightdeck: { label: 'FLIGHT DECK', pitch: [2, 2], suggest: 'hull' },
    lunar: { label: 'LUNAR', pitch: [4, 2], suggest: 'sterile' },
    maggrid: { label: 'MAG GRID', pitch: [2, 2], suggest: 'corridor' },
    habitat: { label: 'HABITAT', pitch: [2, 2], suggest: 'corridor' },
    // glazed two-tone quarry squares (a galley's floor, 2026-11-30)
    checker: { label: 'CHECKER', pitch: [1, 1], suggest: 'bone' },
  };
  const MAT_ORDER = ['spine', 'alloy', 'runner', 'treadway', 'meshway', 'plate', 'diamond', 'cargo', 'panel', 'tile', 'ceramic', 'resin', 'tread', 'soft', 'grate', 'hex', 'plank', 'turf', 'basalt', 'parquet', 'rubber', 'slotted', 'terrazzo', 'octile', 'flightdeck', 'lunar', 'maggrid', 'habitat', 'checker'];

  /* the WALL material catalog — the deck's opposite number. Walls carry the same two axes as the
     floor (hue × recipe) and read from the same FLOOR_STYLES hue catalog, because a room should be
     able to be cobalt all the way up. `room.wallStyle` null means "follow this room's floor hue",
     which is what makes a freshly-built station instantly varied instead of one brown-grey box.
     `viewport` is the odd one out: it doesn't PAINT the wall, it punches a hole in it — the bake
     leaves those pixels transparent so the live drifting starfield behind the station shows
     through. Baked stars would be a lie; the real sky is already back there. */
  const WALL_MATERIALS = {
    bulkhead: { label: 'BULKHEAD', suggest: null },
    courses:  { label: 'COURSES',  suggest: null },
    service:  { label: 'SERVICE',  suggest: null },
    plating:  { label: 'PLATING',  suggest: null },
    ribbed:   { label: 'RIBBED',   suggest: null },
    panelled: { label: 'PANEL',    suggest: null },
    viewport: { label: 'VIEWPORT', suggest: null },
    pipework: { label: 'PIPEWORK', suggest: null },
    wainscot: { label: 'WAINSCOT', suggest: 'walnut' },
    hedge:    { label: 'HEDGE',    suggest: 'fern' },
    pressure: { label: 'PRESSURE', suggest: 'bone' },
    radiator: { label: 'RADIATOR', suggest: 'hull' },
    utility: { label: 'UTILITY', suggest: 'cobalt' },
    acoustic: { label: 'PADDED', suggest: 'ash' },
    braced: { label: 'BRACED', suggest: null },
    machinery: { label: 'MACHINERY', suggest: null },
    insulation: { label: 'INSULATION', suggest: 'amber' },
    hauler:   { label: 'HAULER',   suggest: 'bone' },
    kiln:     { label: 'KILN',     suggest: 'rust' },
    teak:     { label: 'TEAK',     suggest: 'walnut' },
    medbay:   { label: 'MEDBAY',   suggest: 'bone' },
    turbine:  { label: 'TURBINE',  suggest: 'hull' },
    liner:    { label: 'LINER',    suggest: 'indigo' },
  };
  const WALL_ORDER = ['bulkhead', 'courses', 'service', 'plating', 'ribbed', 'panelled', 'viewport', 'pipework', 'wainscot', 'hedge', 'pressure', 'radiator', 'utility', 'acoustic', 'braced', 'machinery', 'insulation', 'hauler', 'kiln', 'teak', 'medbay', 'turbine', 'liner'];

  /* the HULL material catalog — THE THIRD SURFACE AXIS (2026-08-05, Andrew, circling the outside
     edges of five rooms in a screenshot: "the outer walls are not customizable... for users who
     want to put their station in the forest, and want a more cabin feel").

     DECK and WALLS dress the INSIDE of a room. The hull is everything you see of it from OUTSIDE:
     the plate that surrounds the footprint, the texture over that plate, the framed rim + bolts,
     the rounded corner arcs, and — the surface that actually reads at a glance — the SKIRT, the
     tall face extruded below the station's silhouette. All five were painted from five hardcoded
     constants, so every room in every station had the identical dark riveted shell. Now the shell
     is per room, which is what makes a mixed station read as a CITY of separate buildings rather
     than one hull with seams in it.

     `suggest` is the hue a material defaults to when the room carries no explicit hullStyle. Unlike
     the wall axis — where `suggest` is only a UI convenience — this one binds in the MODEL, because
     a hull's default has to be a tone the material was drawn for: TIMBER at the station's own
     #191712 is black wood, which is nobody's cabin. `station` alone suggests null, meaning "keep
     the shell's own tone" — the literal legacy constants, so every station already built renders
     pixel-identical until someone paints it.

     Adding one here is the whole job: give it a recipe in stationbake's HULL_RECIPES and it appears
     in the REFIT SURFACE palette's HULL target automatically. */
  const HULL_MATERIALS = {
    station:   { label: 'STATION',   suggest: null,     blurb: 'riveted hull plate — the exterior you launched with' },
    monocoque: { label: 'MONOCOQUE', suggest: 'bone', blurb: 'large inset alloy panels with recessed joints and protected edge rails' },
    timber:    { label: 'TIMBER',    suggest: 'walnut', blurb: 'stacked log courses — the cabin' },
    clapboard: { label: 'CLAPBOARD', suggest: 'ash',    blurb: 'lapped siding boards — the farmhouse' },
    shingle:   { label: 'SHINGLE',   suggest: 'oak',    blurb: 'overlapping shingles — a pitched roof from above' },
    brick:     { label: 'BRICK',     suggest: 'ember',  blurb: 'narrow fired-clay masonry with dark recessed mortar' },
    stone:     { label: 'STONE',     suggest: 'ash',    blurb: 'irregular rubble masonry — the cottage' },
    stucco:    { label: 'STUCCO',    suggest: 'amber',  blurb: 'rendered plaster + corner quoins — adobe' },
    curtain:   { label: 'CURTAIN',   suggest: 'indigo', blurb: 'glass curtain wall + mullions — the tower' },
    hedge:     { label: 'HEDGE',     suggest: 'fern',   blurb: 'clipped hedge — the garden wall' },
  };
  Object.assign(HULL_MATERIALS, {
    thermal: { label: 'THERMAL', suggest: 'hull', blurb: 'dark carbon thermal shielding with interlocking armor panels' },
    heatsink: { label: 'HEATSINK', suggest: 'hull', blurb: 'radiator fins between calm graphite cladding panels' },
    truss: { label: 'TRUSS', suggest: 'hull', blurb: 'diagonal structural braces over recessed armor' },
    louver: { label: 'LOUVER', suggest: 'hull', blurb: 'deep chevron intake blades in armored frames' },
    ceramic: { label: 'CERAMIC', suggest: 'bone', blurb: 'pale ceramic-composite plates with graphite joints' }
  });
  const HULL_ORDER = ['station', 'monocoque', 'timber', 'clapboard', 'shingle', 'brick', 'stone', 'stucco', 'curtain', 'hedge', 'thermal', 'heatsink', 'truss', 'louver', 'ceramic'];

  /* room categories — a capability-zone label + a default floor (hue + material). kind drives
     nothing behavioural yet (capability mapping is a later pass); it tags the zone + seeds the
     look. `mat` is the DEFAULT deck material a room of this kind is built with — a room whose
     floorMat is null renders at this material.

     THIS MAP IS THE AUTHORITY on a room's default deck. `MAT_BY_KIND` in stationbake.js looks like
     a second copy but is only a fallback for geometry that arrives without `matOf` — projected
     geometry always carries it, so editing stationbake alone changes NOTHING you can see. Change
     both, and keep them agreeing.

     2026-07-25: hab and corridor moved off `plate` onto `spine` (they must move together or a
     corridor reads as a different floor through the doorway). This DELIBERATELY changes the look of
     every station already built — floorMat is null on all of them — because the default deck is the
     one surface every player sees. `plate` stays in the palette, so the old look is still choosable
     and nothing is destroyed. It also means the Guardian goldens all shift. */
  const ROOM_KINDS = {
    hab:      { label: 'HAB',      floor: 'hull',     mat: 'spine' },
    bridge:   { label: 'BRIDGE',   floor: 'cobalt',   mat: 'panel' },
    lab:      { label: 'LAB',      floor: 'sterile',  mat: 'tile'  },
    factory:  { label: 'FOUNDRY',  floor: 'rust',     mat: 'tread' },
    quarters: { label: 'QUARTERS', floor: 'verdant',  mat: 'soft'  },
    storage:  { label: 'STORAGE',  floor: 'rust',     mat: 'tread' },
    corridor: { label: 'CORRIDOR', floor: 'corridor', mat: 'spine' },
  };
  // a room's effective deck material: explicit override, else the kind default, else plate.
  const matOfRoom = rm => (rm && FLOOR_MATERIALS[rm.floorMat]) ? rm.floorMat
    : ((rm && ROOM_KINDS[rm.kind] && ROOM_KINDS[rm.kind].mat) || 'plate');
  // walls: material defaults to plating; hue defaults to FOLLOWING THE FLOOR, so every room's
  // walls harmonize with its deck without the Commander having to pick twice.
  /* THE AUTHORITY on a room's default wall material (stationbake's `wallMatOf` fallback is only for
     geometry arriving without one). 2026-07-25: moved off `plating` onto `bulkhead` — every room
     carries wallMat null, so this reaches stations already built, deliberately, for the same reason
     the deck default moved. `plating` stays in the palette as the classic. */
  const wallMatOfRoom = rm => (rm && WALL_MATERIALS[rm.wallMat]) ? rm.wallMat : 'bulkhead';
  /* A CORRIDOR'S WALL IS THE STATION'S BULKHEAD, NOT ITS DECKING (2026-07-29, Andrew: "light
     doesn't seem to reflect on the walls of the hallway"). Following the deck is right for a ROOM —
     wall and floor are the same room's finish — but a corridor's floor style is DECKING #2c2924,
     the DARKEST entry in the table, and its wall inherited that on top of two other deliberate
     dimmings (corUp 8 vs up 14, LIGHT.corridor 0.42 vs room 0.6). Stacked, they put a hallway wall
     face at luma 26.5 where a room's reads 39.5 — BELOW what a room wall measures after its own
     ambient, so no amount of light could ever bring it back. That is why the wall read as unlit
     next to a deck that had just been fixed.
     Same law stationbake's sideCap note already states for the wall's top surface: a hallway's
     bulkhead is the same slab of station as the rooms it connects. A wall's HEIGHT may differ
     between space types — that is the tunnel read and it stays — its MATERIAL may not.
     Default only: an explicitly painted wallStyle still wins. */
  const wallStyleOfRoom = rm => {
    if (rm && FLOOR_STYLES[rm.wallStyle]) return rm.wallStyle;
    if (rm && rm.kind === 'corridor') return 'hull';
    if (rm && FLOOR_STYLES[rm.floorStyle]) return rm.floorStyle;
    return 'hull';
  };
  /* THE AUTHORITY on a room's exterior shell (stationbake's HULL_RECIPES fallback is only for
     geometry arriving without one). Defaults to `station` so nothing already built moves. */
  const hullMatOfRoom = rm => rm && rm.hullMat === 'insulation' ? 'thermal' : (rm && HULL_MATERIALS[rm.hullMat]) ? rm.hullMat : 'station';
  /* A HULL'S HUE, or null for "the shell's own tone". Explicit paint wins; otherwise the material's
     own suggested hue (see the HULL_MATERIALS note on why this binds in the model and the wall
     axis's `suggest` does not). A CORRIDOR follows the room it connects only in spirit — it takes
     its own hull like any other footprint, because a covered walkway between a cabin and a brick
     house is a real architectural choice and forcing it either way would take that away. */
  const hullStyleOfRoom = rm => {
    if (rm && FLOOR_STYLES[rm.hullStyle]) return rm.hullStyle;
    const def = HULL_MATERIALS[hullMatOfRoom(rm)];
    return (def && def.suggest) || null;
  };
  const KIND_ORDER = ['hab', 'bridge', 'lab', 'factory', 'quarters', 'storage'];

  /* ---------- pure geometry helpers ---------- */
  const normRect = r => ({
    x1: Math.min(r.x1, r.x2), y1: Math.min(r.y1, r.y2),
    x2: Math.max(r.x1, r.x2), y2: Math.max(r.y1, r.y2)
  });
  const rectW = r => r.x2 - r.x1 + 1;
  const rectH = r => r.y2 - r.y1 + 1;
  const rectsHit = (a, b) => a.x1 <= b.x2 && b.x1 <= a.x2 && a.y1 <= b.y2 && b.y1 <= a.y2; // inclusive: shares a tile
  const inRect = (r, x, y) => x >= r.x1 && x <= r.x2 && y >= r.y1 && y <= r.y2;
  const clone = o => JSON.parse(JSON.stringify(o));
  const pad2 = n => String(n).padStart(2, '0'); const freePlaces = (d, id) => { const freed = new Set((d.props || []).filter(p => p.agentId === id).map(p => p.id)); if (freed.size) for (const p of d.props) { if (freed.has(p.id)) { delete p.agentId; delete p.homeBay; } if (freed.has(p.id) || freed.has(p.deskId)) delete p.deskId; } };   // nothing in this layout belongs to that agent any more

  /* STATION IDENTITY (2026-08-07 conveyor audit). `meta.createdAt` is the station's DURABLE ID: the
     REFIT one-shots (first ride, ORDERS, the finish-the-line registry) namespace their localStorage
     keys on it, so a second station must not inherit the first one's dismissals. It used to be
     stamped 0 by every path — no caller ever passed one — which made that namespace the constant
     string 'default' and every "per-station" latch global. Stamped once at creation, backfilled once
     on migrate for docs saved before this existed, and never touched again. Injectable so tests and
     any future importer stay deterministic. */
  function stationId() { return (typeof Date !== 'undefined' && Date.now) ? Date.now() : 1; }   let idStart = { of: 0, from: 0 };   // where THIS WINDOW's new ids start (startHistory), kept by station and not by copy: whatever is planned on a copy of the floor and then done on the floor itself gets the same ids
  /* SAVE VERSION. 2 (2026-09-28, the conveyor-links plan): the doc carries `links` — the explicit machine-to-machine
     connections its belts make (Pipeline.deriveLinks). Belts stay in the save, so an older build that opens a v2 save
     still routes by tiles; this build re-derives the links from the belts on load, so a save an older build edited
     can never carry stale ones. */
  const STATION_VERSION = 2;
  function freshDoc(createdAt) {
    const doc = {
      schema: 'starnet.station', version: STATION_VERSION, _nid: 1,
      meta: { name: 'STARNET STATION', createdAt: createdAt || stationId(), tier: 0, spawnRoomId: null, trunkRoomId: null },
      rooms: {}, order: [], props: [], belts: {}, edges: []
    };
    // seed the shabby starter HAB (18×11 floor — the v7 / world.js starter room), so a new
    // station is never empty and the builder has something to extend from.
    const id = 'r' + (doc._nid++);
    doc.rooms[id] = {
      id, kind: 'hab', name: 'HAB-01',
      rects: [{ x1: 0, y1: 0, x2: 17, y2: 10 }],
      floorStyle: 'hull', floorMat: null, wallStyle: null, wallMat: null, hullStyle: null, hullMat: null, tier: 0, floorPaint: {}
    };
    doc.order.push(id);
    doc.meta.spawnRoomId = id;
    doc.meta.trunkRoomId = id;   // the starter HAB is the integration hub — it never seals
    return doc;
  }

  /* ---------- STARTER-LINE BLUEPRINT CATALOG (static, headless-testable) ----------
     Four whole pre-wired lines. Coordinates are LOCAL to the blueprint's top-left; w/h is the
     bounding footprint (for palette schematics + cursor centering). Machine footprints mirror the
     PropSprites catalog exactly (docks 2×2 solid, junctions 1×1 walkable ON the line); every lane's
     last tile aims INTO its destination footprint so the crate visibly sinks at the dock — the same
     shape connectBelt lays by hand. Each blueprint must compile (pipeline.js compileRoutingPlan)
     to UNBOUND_BAY warns ONLY — locked by test/blueprints.test.js. */
  /* BAY ROLES (guided workflows Phase 1, 2026-08-05): a blueprint bay stamps MEANING, not a blank
     dock — `role` names who should crew it, `desc` says what that crew member does (placard copy),
     `cls` maps to the real Specialties class the one-click summon deploys. The catalog is static
     code (single source for copy + class wiring); the SAVED doc carries only the prop's `role`
     string — see migrate()'s prop whitelist. Role is provenance: it survives binding (a suggestion,
     never a gate — sandbox law), and hand-placed bays simply have none. */
  const BAY_ROLES = {
    RESEARCHER: { desc: 'digs sources & builds the brief', cls: 'researcher' },
    WRITER:     { desc: 'drafts the result',               cls: 'writer' },
    ENGINEER:   { desc: 'works the code lane',             cls: 'engineer' },
    GENERALIST: { desc: 'handles everything else',         cls: 'chief' },
    CREW:       { desc: 'works its share of the stream',   cls: 'chief' },
    SHIPPER:    { desc: 'finishes the job & ships it',     cls: 'chief' },
    REVIEWER:   { desc: 'judges the draft & calls the verdict', cls: 'reviewer' },
    TESTER:     { desc: 'checks the change & calls the verdict', cls: 'reviewer', name: 'TESTER' },   // `name`: a recruit is named for the step, not its class
    ANALYST:    { desc: 'turns the branches into one answer',   cls: 'analyst' },
    FIXER:      { desc: 'takes over when the loop gives up',    cls: 'chief' },
    PLANNER:    { desc: 'divides the job into parts for the branches', cls: 'analyst' },   // the step before a SPLIT THE JOB splitter (2026-10-10)
  };
  /* THE SHELF (expanded 2026-08-29). Array order IS shelf order: the simplest working line first,
     then one line per MACHINE the floor owns — FILTER, SPLITTER, LOOP gate, JOINER, MERGER — so a
     Commander meets a mechanic by stamping a line that already uses it correctly instead of wiring
     one from parts. Every entry is held to the same contract by test/blueprints.test.js: stamped
     and crewed it compiles with ZERO errors, so no shelf line can introduce a warn the Commander
     did not cause. Keep footprints tight — a blueprint is only useful if it FITS on a real deck. */
  const BLUEPRINTS = [
    { id: 'front_desk', grp: 'chain', label: 'FRONT DESK', w: 12, h: 2,
      desc: 'INBOX ▸ WORKSTATION ▸ OUTBOX — one agent handles the job and sends the result.',
      props: [
        { t: 'intake', x: 0, y: 0, w: 2, h: 2 },
        { t: 'bay', x: 5, y: 0, w: 2, h: 2, role: 'GENERALIST' },
        { t: 'outbox', x: 10, y: 0, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 1, d: 'E' }, { x: 3, y: 1, d: 'E' }, { x: 4, y: 1, d: 'E' },
        { x: 7, y: 1, d: 'E' }, { x: 8, y: 1, d: 'E' }, { x: 9, y: 1, d: 'E' },
      ] },
    /* the FRONT DESK with a hard ceiling: the INBOX stamps carrying a line budget ($5/day, $1/message)
       so the line can NEVER spend more than it says on the card — the worry-free first line. */
    { id: 'allowance_desk', grp: 'chain', label: 'ALLOWANCE DESK', w: 12, h: 2,
      desc: 'INBOX ▸ WORKSTATION ▸ OUTBOX — capped at $5 a day and $1 a message. Adjust the limit at the INBOX.',
      props: [
        { t: 'intake', x: 0, y: 0, w: 2, h: 2, label: 'ALLOWANCE', limits: { maxUsdPerDay: 5, maxUsdPerMessage: 1 } },
        { t: 'bay', x: 5, y: 0, w: 2, h: 2, role: 'GENERALIST' },
        { t: 'outbox', x: 10, y: 0, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 1, d: 'E' }, { x: 3, y: 1, d: 'E' }, { x: 4, y: 1, d: 'E' },
        { x: 7, y: 1, d: 'E' }, { x: 8, y: 1, d: 'E' }, { x: 9, y: 1, d: 'E' },
      ] },
    /* TWO ENTRIES, ONE DESK: every INBOX is its own named line with its own budget — two doors
       funneled through a MERGER means channel work and routine work share a crew but keep separate
       names, budgets and logbooks. */
    { id: 'two_doors', grp: 'chain', label: 'TWO DOORS', w: 14, h: 6,
      desc: 'Two INBOXes ▸ MERGER ▸ WORKSTATION ▸ OUTBOX — two lines share one workstation. Each keeps its own name and budget.',
      props: [
        { t: 'intake', x: 0, y: 0, w: 2, h: 2 },
        { t: 'intake', x: 0, y: 4, w: 2, h: 2 },
        { t: 'merger', x: 4, y: 3, w: 1, h: 1, block: false },
        { t: 'bay', x: 7, y: 2, w: 2, h: 2, role: 'GENERALIST' },
        { t: 'outbox', x: 12, y: 2, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 1, d: 'E' }, { x: 3, y: 1, d: 'E' }, { x: 4, y: 1, d: 'S' }, { x: 4, y: 2, d: 'S' },
        { x: 2, y: 5, d: 'E' }, { x: 3, y: 5, d: 'E' }, { x: 4, y: 5, d: 'N' }, { x: 4, y: 4, d: 'N' },
        { x: 4, y: 3, d: 'E' }, { x: 5, y: 3, d: 'E' }, { x: 6, y: 3, d: 'E' },
        { x: 9, y: 3, d: 'E' }, { x: 10, y: 3, d: 'E' }, { x: 11, y: 3, d: 'E' },
      ] },
    { id: 'research_line', grp: 'chain', label: 'RESEARCH LINE', w: 17, h: 2,
      desc: 'INBOX ▸ STEP 1 ▸ STEP 2 ▸ OUTBOX — two agents handle a job in order.',
      props: [
        { t: 'intake', x: 0, y: 0, w: 2, h: 2 },
        { t: 'bay', x: 5, y: 0, w: 2, h: 2, role: 'RESEARCHER' },
        { t: 'bay', x: 10, y: 0, w: 2, h: 2, role: 'WRITER' },
        { t: 'outbox', x: 15, y: 0, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 1, d: 'E' }, { x: 3, y: 1, d: 'E' }, { x: 4, y: 1, d: 'E' },
        { x: 7, y: 1, d: 'E' }, { x: 8, y: 1, d: 'E' }, { x: 9, y: 1, d: 'E' },
        { x: 12, y: 1, d: 'E' }, { x: 13, y: 1, d: 'E' }, { x: 14, y: 1, d: 'E' },
      ] },
    /* THE LOOP GATE, pre-wired (2026-08-29). The one legal way round: the reviewer's verdict decides,
       the crate re-enters at the DRAFTER on the back lane, and the pass count ends it either way.
       `when: 'approved'` stamps configured because a gate with no verdict word sends EVERY pass back
       until the cap — a line that quietly spends three runs on work the reviewer already passed. */
    { id: 'revision_loop', grp: 'gate', label: 'REVISION LOOP', w: 18, h: 5,
      desc: 'INBOX ▸ DRAFTER ▸ REVIEWER ▸ LOOP GATE — the reviewer sends the draft back round for another pass until the verdict is APPROVED (3 passes max), then it ships.',
      props: [
        { t: 'intake', x: 0, y: 3, w: 2, h: 2 },
        { t: 'bay', x: 4, y: 3, w: 2, h: 2, role: 'WRITER' },
        { t: 'bay', x: 9, y: 3, w: 2, h: 2, role: 'REVIEWER' },
        { t: 'loop', x: 13, y: 4, w: 1, h: 1, block: false, done: 'E', when: 'approved', maxIter: 3 },
        { t: 'outbox', x: 16, y: 3, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 4, d: 'E' }, { x: 3, y: 4, d: 'E' },
        { x: 6, y: 4, d: 'E' }, { x: 7, y: 4, d: 'E' }, { x: 8, y: 4, d: 'E' },
        { x: 11, y: 4, d: 'E' }, { x: 12, y: 4, d: 'E' }, { x: 13, y: 4, d: 'E' },
        { x: 14, y: 4, d: 'E' }, { x: 15, y: 4, d: 'E' },
        // the BACK lane: up out of the gate, west over the top of the line, down into the drafter's ring.
        // The column runs ALL the way to the lane row (3,3) — it already delivered from (3,2), but a
        // column that stops a tile short READS broken, and a line that looks broken is one nobody trusts.
        { x: 13, y: 3, d: 'N' }, { x: 13, y: 2, d: 'N' }, { x: 13, y: 1, d: 'N' }, { x: 13, y: 0, d: 'W' },
        { x: 12, y: 0, d: 'W' }, { x: 11, y: 0, d: 'W' }, { x: 10, y: 0, d: 'W' }, { x: 9, y: 0, d: 'W' },
        { x: 8, y: 0, d: 'W' }, { x: 7, y: 0, d: 'W' }, { x: 6, y: 0, d: 'W' }, { x: 5, y: 0, d: 'W' },
        { x: 4, y: 0, d: 'W' },
        { x: 3, y: 0, d: 'S' }, { x: 3, y: 1, d: 'S' }, { x: 3, y: 2, d: 'S' }, { x: 3, y: 3, d: 'S' },
      ] },
    { id: 'sorting_office', grp: 'sort', label: 'SORTING OFFICE', w: 13, h: 5,
      desc: 'INBOX ▸ FILTER ▸ two WORKSTATIONS ▸ two OUTBOXes — code goes one way and other jobs go the other.',
      props: [
        { t: 'intake', x: 0, y: 0, w: 2, h: 2 },
        // pre-configured so a fresh stamp never nags FILTER_NO_DEFAULT: code → east lane, everything else → south
        { t: 'filter', x: 4, y: 1, w: 1, h: 1, block: false, routes: { code: 'E' }, def: 'S' },
        { t: 'bay', x: 7, y: 0, w: 2, h: 2, role: 'ENGINEER' },     // the filter's `code -> E` lane lands here
        { t: 'bay', x: 7, y: 3, w: 2, h: 2, role: 'GENERALIST' },   // the default (everything-else) lane
        { t: 'outbox', x: 11, y: 0, w: 2, h: 2 },
        { t: 'outbox', x: 11, y: 3, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 1, d: 'E' }, { x: 3, y: 1, d: 'E' }, { x: 4, y: 1, d: 'E' },
        { x: 5, y: 1, d: 'E' }, { x: 6, y: 1, d: 'E' },
        { x: 4, y: 2, d: 'S' }, { x: 4, y: 3, d: 'S' }, { x: 4, y: 4, d: 'E' }, { x: 5, y: 4, d: 'E' }, { x: 6, y: 4, d: 'E' },
        { x: 9, y: 1, d: 'E' }, { x: 10, y: 1, d: 'E' },
        { x: 9, y: 4, d: 'E' }, { x: 10, y: 4, d: 'E' },
      ] },
    /* FULL TRIAGE. The filter's THREE lanes are exactly Classify.getTag's three tags (code /
       research / general) — a routes map naming a tag the classifier never emits would leave a dock
       dark forever. The MERGER funnels the three lanes back into one exit: every crate rides
       straight through (it combines nothing), so ONE outbox serves all three specialists. */
    { id: 'triage_desk', grp: 'sort', label: 'TRIAGE DESK', w: 16, h: 8,
      desc: 'INBOX ▸ FILTER ▸ three WORKSTATIONS ▸ MERGER ▸ OUTBOX — code, research and everything else each get a specialist.',
      props: [
        { t: 'intake', x: 0, y: 3, w: 2, h: 2 },
        { t: 'filter', x: 5, y: 4, w: 1, h: 1, block: false, routes: { code: 'N', research: 'S' }, def: 'E' },
        { t: 'bay', x: 8, y: 0, w: 2, h: 2, role: 'ENGINEER' },       // the code lane (N)
        { t: 'bay', x: 8, y: 3, w: 2, h: 2, role: 'GENERALIST' },     // the default lane (E)
        { t: 'bay', x: 8, y: 6, w: 2, h: 2, role: 'RESEARCHER' },     // the research lane (S)
        { t: 'merger', x: 11, y: 4, w: 1, h: 1, block: false },
        { t: 'outbox', x: 14, y: 3, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 4, d: 'E' }, { x: 3, y: 4, d: 'E' }, { x: 4, y: 4, d: 'E' }, { x: 5, y: 4, d: 'E' },
        { x: 5, y: 3, d: 'N' }, { x: 5, y: 2, d: 'N' }, { x: 5, y: 1, d: 'E' }, { x: 6, y: 1, d: 'E' }, { x: 7, y: 1, d: 'E' },
        { x: 6, y: 4, d: 'E' }, { x: 7, y: 4, d: 'E' },
        { x: 5, y: 5, d: 'S' }, { x: 5, y: 6, d: 'S' }, { x: 5, y: 7, d: 'E' }, { x: 6, y: 7, d: 'E' }, { x: 7, y: 7, d: 'E' },
        { x: 10, y: 1, d: 'E' }, { x: 11, y: 1, d: 'S' }, { x: 11, y: 2, d: 'S' }, { x: 11, y: 3, d: 'S' },
        { x: 10, y: 4, d: 'E' },
        { x: 10, y: 7, d: 'E' }, { x: 11, y: 7, d: 'N' }, { x: 11, y: 6, d: 'N' }, { x: 11, y: 5, d: 'N' },
        { x: 11, y: 4, d: 'E' }, { x: 12, y: 4, d: 'E' }, { x: 13, y: 4, d: 'E' },
      ] },
    /* PARALLEL CREW ships (2026-10-10): it had no MERGER and no OUTBOX, so its results reached no door, and its splitter's
       COPY TO EACH could never be switched on. Now its three branches meet at a MERGER (the split takes turns) that ships. */
    { id: 'parallel_crew', grp: 'crew', label: 'PARALLEL CREW', w: 17, h: 8,
      desc: 'INBOX ▸ SPLITTER ▸ three WORKSTATIONS ▸ MERGER ▸ OUTBOX — three agents take turns handling jobs.',
      props: [
        { t: 'intake', x: 0, y: 3, w: 2, h: 2 },
        { t: 'splitter', x: 4, y: 4, w: 1, h: 1, block: false },
        { t: 'bay', x: 8, y: 0, w: 2, h: 2, role: 'CREW' },
        { t: 'bay', x: 8, y: 3, w: 2, h: 2, role: 'CREW' },
        { t: 'bay', x: 8, y: 6, w: 2, h: 2, role: 'CREW' },
        { t: 'merger', x: 12, y: 4, w: 1, h: 1, block: false },
        { t: 'outbox', x: 15, y: 3, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 4, d: 'E' }, { x: 3, y: 4, d: 'E' }, { x: 4, y: 4, d: 'E' },
        { x: 4, y: 3, d: 'N' }, { x: 4, y: 2, d: 'N' }, { x: 4, y: 1, d: 'E' }, { x: 5, y: 1, d: 'E' }, { x: 6, y: 1, d: 'E' }, { x: 7, y: 1, d: 'E' },
        { x: 5, y: 4, d: 'E' }, { x: 6, y: 4, d: 'E' }, { x: 7, y: 4, d: 'E' },
        { x: 4, y: 5, d: 'S' }, { x: 4, y: 6, d: 'S' }, { x: 4, y: 7, d: 'E' }, { x: 5, y: 7, d: 'E' }, { x: 6, y: 7, d: 'E' }, { x: 7, y: 7, d: 'E' },
        { x: 10, y: 1, d: 'E' }, { x: 11, y: 1, d: 'E' }, { x: 12, y: 1, d: 'S' }, { x: 12, y: 2, d: 'S' }, { x: 12, y: 3, d: 'S' },
        { x: 10, y: 4, d: 'E' }, { x: 11, y: 4, d: 'E' },
        { x: 10, y: 7, d: 'E' }, { x: 11, y: 7, d: 'E' }, { x: 12, y: 7, d: 'N' }, { x: 12, y: 6, d: 'N' }, { x: 12, y: 5, d: 'N' },
        { x: 12, y: 4, d: 'E' }, { x: 13, y: 4, d: 'E' }, { x: 14, y: 4, d: 'E' },
      ] },
    /* FAN-OUT ▸ FAN-IN. A SPLITTER whose lanes reach a JOINER compiles as a FAN-OUT (`fanout: true`):
       every branch runs the SAME job, and the joiner is a real barrier — it holds one crate per
       in-lane and releases ONE merged crate. That is the difference from PARALLEL CREW, whose
       joiner-less splitter round-robins one job to one dock. The ANALYST dock past the barrier is
       the stage that turns three partial answers into the one that ships. */
    { id: 'swarm_synthesis', grp: 'crew', label: 'RESEARCH SWARM', w: 20, h: 8,
      desc: 'INBOX ▸ SPLITTER ▸ three WORKSTATIONS ▸ JOINER ▸ ANALYST ▸ OUTBOX — three agents work in parallel. One agent combines all three results.',
      props: [
        { t: 'intake', x: 0, y: 3, w: 2, h: 2 },
        { t: 'splitter', x: 5, y: 4, w: 1, h: 1, block: false },
        { t: 'bay', x: 8, y: 0, w: 2, h: 2, role: 'RESEARCHER' },
        { t: 'bay', x: 8, y: 3, w: 2, h: 2, role: 'RESEARCHER' },
        { t: 'bay', x: 8, y: 6, w: 2, h: 2, role: 'RESEARCHER' },
        { t: 'joiner', x: 11, y: 4, w: 1, h: 1, block: false },
        { t: 'bay', x: 14, y: 3, w: 2, h: 2, role: 'ANALYST' },
        { t: 'outbox', x: 18, y: 3, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 4, d: 'E' }, { x: 3, y: 4, d: 'E' }, { x: 4, y: 4, d: 'E' }, { x: 5, y: 4, d: 'E' },
        { x: 5, y: 3, d: 'N' }, { x: 5, y: 2, d: 'N' }, { x: 5, y: 1, d: 'E' }, { x: 6, y: 1, d: 'E' }, { x: 7, y: 1, d: 'E' },
        { x: 6, y: 4, d: 'E' }, { x: 7, y: 4, d: 'E' },
        { x: 5, y: 5, d: 'S' }, { x: 5, y: 6, d: 'S' }, { x: 5, y: 7, d: 'E' }, { x: 6, y: 7, d: 'E' }, { x: 7, y: 7, d: 'E' },
        { x: 10, y: 1, d: 'E' }, { x: 11, y: 1, d: 'S' }, { x: 11, y: 2, d: 'S' }, { x: 11, y: 3, d: 'S' },
        { x: 10, y: 4, d: 'E' },
        { x: 10, y: 7, d: 'E' }, { x: 11, y: 7, d: 'N' }, { x: 11, y: 6, d: 'N' }, { x: 11, y: 5, d: 'N' },
        { x: 11, y: 4, d: 'E' }, { x: 12, y: 4, d: 'E' }, { x: 13, y: 4, d: 'E' },
        { x: 16, y: 4, d: 'E' }, { x: 17, y: 4, d: 'E' },
      ] },
    { id: 'second_opinion', grp: 'crew', label: 'SECOND OPINION', w: 15, h: 6,
      desc: 'INBOX ▸ SPLITTER ▸ two WORKSTATIONS ▸ JOINER ▸ OUTBOX — two agents work independently and both answers arrive together.',
      props: [
        { t: 'intake', x: 0, y: 2, w: 2, h: 2 },
        { t: 'splitter', x: 5, y: 3, w: 1, h: 1, block: false },
        { t: 'bay', x: 7, y: 0, w: 2, h: 2, role: 'CREW' },
        { t: 'bay', x: 7, y: 4, w: 2, h: 2, role: 'CREW' },
        { t: 'joiner', x: 10, y: 3, w: 1, h: 1, block: false },
        { t: 'outbox', x: 13, y: 2, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 3, d: 'E' }, { x: 3, y: 3, d: 'E' }, { x: 4, y: 3, d: 'E' }, { x: 5, y: 3, d: 'N' },
        { x: 5, y: 2, d: 'N' }, { x: 5, y: 1, d: 'E' }, { x: 6, y: 1, d: 'E' },
        { x: 5, y: 4, d: 'S' }, { x: 5, y: 5, d: 'E' }, { x: 6, y: 5, d: 'E' },
        { x: 9, y: 1, d: 'E' }, { x: 10, y: 1, d: 'S' }, { x: 10, y: 2, d: 'S' },
        { x: 9, y: 5, d: 'E' }, { x: 10, y: 5, d: 'N' }, { x: 10, y: 4, d: 'N' },
        { x: 10, y: 3, d: 'E' }, { x: 11, y: 3, d: 'E' }, { x: 12, y: 3, d: 'E' },
      ] },
    /* ROUND-ROBIN WITH A SHIPPING DOOR: no joiner downstream, so the split alternates — each job
       runs on ONE of the two docks (halved queue, not doubled spend) — and both docks' results
       funnel through the MERGER to the same pallet. The high-volume inbox line. */
    { id: 'load_balancer', grp: 'crew', label: 'LOAD BALANCER', w: 15, h: 6,
      desc: 'INBOX ▸ SPLITTER ▸ two WORKSTATIONS ▸ MERGER ▸ OUTBOX — two agents take turns handling jobs.',
      props: [
        { t: 'intake', x: 0, y: 2, w: 2, h: 2 },
        { t: 'splitter', x: 5, y: 3, w: 1, h: 1, block: false },
        { t: 'bay', x: 7, y: 0, w: 2, h: 2, role: 'CREW' },
        { t: 'bay', x: 7, y: 4, w: 2, h: 2, role: 'CREW' },
        { t: 'merger', x: 10, y: 3, w: 1, h: 1, block: false },
        { t: 'outbox', x: 13, y: 2, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 3, d: 'E' }, { x: 3, y: 3, d: 'E' }, { x: 4, y: 3, d: 'E' }, { x: 5, y: 3, d: 'N' },
        { x: 5, y: 2, d: 'N' }, { x: 5, y: 1, d: 'E' }, { x: 6, y: 1, d: 'E' },
        { x: 5, y: 4, d: 'S' }, { x: 5, y: 5, d: 'E' }, { x: 6, y: 5, d: 'E' },
        { x: 9, y: 1, d: 'E' }, { x: 10, y: 1, d: 'S' }, { x: 10, y: 2, d: 'S' },
        { x: 9, y: 5, d: 'E' }, { x: 10, y: 5, d: 'N' }, { x: 10, y: 4, d: 'N' },
        { x: 10, y: 3, d: 'E' }, { x: 11, y: 3, d: 'E' }, { x: 12, y: 3, d: 'E' },
      ] },
    { id: 'ship_out', grp: 'chain', label: 'SHIP-OUT LOOP', w: 7, h: 2,
      desc: 'WORKSTATION ▸ OUTBOX — one agent sends each finished job to the pallet.',
      props: [
        { t: 'bay', x: 0, y: 0, w: 2, h: 2, role: 'SHIPPER' },
        { t: 'outbox', x: 5, y: 0, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 1, d: 'E' }, { x: 3, y: 1, d: 'E' }, { x: 4, y: 1, d: 'E' },
      ] },
    /* ---- THE POWER TIER (2026-08-29): multi-mechanic lines for Commanders past the onramp. Same
       contract as every card above (zero-error crewed compile, one undo), they just chain the
       machines the shelf has already taught. */
    { id: 'assembly_line', grp: 'chain', label: 'ASSEMBLY LINE', w: 22, h: 2,
      desc: 'INBOX ▸ four STEPS ▸ OUTBOX — research, analyze, write and deliver. Each step builds on the last.',
      props: [
        { t: 'intake', x: 0, y: 0, w: 2, h: 2 },
        { t: 'bay', x: 4, y: 0, w: 2, h: 2, role: 'RESEARCHER' },
        { t: 'bay', x: 8, y: 0, w: 2, h: 2, role: 'ANALYST' },
        { t: 'bay', x: 12, y: 0, w: 2, h: 2, role: 'WRITER' },
        { t: 'bay', x: 16, y: 0, w: 2, h: 2, role: 'SHIPPER' },
        { t: 'outbox', x: 20, y: 0, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 1, d: 'E' }, { x: 3, y: 1, d: 'E' },
        { x: 6, y: 1, d: 'E' }, { x: 7, y: 1, d: 'E' },
        { x: 10, y: 1, d: 'E' }, { x: 11, y: 1, d: 'E' },
        { x: 14, y: 1, d: 'E' }, { x: 15, y: 1, d: 'E' },
        { x: 18, y: 1, d: 'E' }, { x: 19, y: 1, d: 'E' },
      ] },
    /* FILTER + LOOP on one line: code takes the reviewed lane (engineer's work must pass the
       reviewer's verdict to ship), everything else lands on the generalist. */
    /* the ESCALATION LANE, pre-wired (2026-08-30): the gate's THIRD lane. Approved work ships, a
       failed pass goes back round — and work that runs OUT of passes drops to the FIXER, who does
       what they can with it and ships THAT. Nothing ever leaves the line as a bare apology. */
    { id: 'fire_escape', grp: 'gate', label: 'FIRE ESCAPE', w: 19, h: 8,
      desc: 'INBOX ▸ DRAFTER ▸ REVIEWER ▸ LOOP GATE with THREE lanes — approved ships, revise goes back round, and out-of-passes drops to the FIXER, who salvages it and ships that.',
      props: [
        { t: 'intake', x: 0, y: 3, w: 2, h: 2 },
        { t: 'bay', x: 4, y: 3, w: 2, h: 2, role: 'WRITER' },
        { t: 'bay', x: 9, y: 3, w: 2, h: 2, role: 'REVIEWER' },
        { t: 'loop', x: 13, y: 4, w: 1, h: 1, block: false, done: 'E', esc: 'S', when: 'approved', maxIter: 3 },
        { t: 'outbox', x: 16, y: 3, w: 2, h: 2 },
        { t: 'bay', x: 15, y: 6, w: 2, h: 2, role: 'FIXER' },
      ],
      belts: [
        { x: 2, y: 4, d: 'E' }, { x: 3, y: 4, d: 'E' },
        { x: 6, y: 4, d: 'E' }, { x: 7, y: 4, d: 'E' }, { x: 8, y: 4, d: 'E' },
        { x: 11, y: 4, d: 'E' }, { x: 12, y: 4, d: 'E' }, { x: 13, y: 4, d: 'E' },
        { x: 14, y: 4, d: 'E' }, { x: 15, y: 4, d: 'E' },
        // the BACK lane (full column to the lane row, as always)
        { x: 13, y: 3, d: 'N' }, { x: 13, y: 2, d: 'N' }, { x: 13, y: 1, d: 'N' }, { x: 13, y: 0, d: 'W' },
        { x: 12, y: 0, d: 'W' }, { x: 11, y: 0, d: 'W' }, { x: 10, y: 0, d: 'W' }, { x: 9, y: 0, d: 'W' },
        { x: 8, y: 0, d: 'W' }, { x: 7, y: 0, d: 'W' }, { x: 6, y: 0, d: 'W' }, { x: 5, y: 0, d: 'W' },
        { x: 4, y: 0, d: 'W' },
        { x: 3, y: 0, d: 'S' }, { x: 3, y: 1, d: 'S' }, { x: 3, y: 2, d: 'S' }, { x: 3, y: 3, d: 'S' },
        // the ESCALATION lane: down out of the gate, into the fixer — then the fixer ships too
        { x: 13, y: 5, d: 'S' }, { x: 13, y: 6, d: 'E' }, { x: 14, y: 6, d: 'E' },
        { x: 17, y: 6, d: 'E' }, { x: 18, y: 6, d: 'N' }, { x: 18, y: 5, d: 'N' },
      ] },
    /* BUILD & TEST (2026-09-28, from PR #47 by @mvanhorn): the software loop without CODE FOUNDRY's sorter. The
       TESTER's verdict decides — a failing change goes back up and over into the BUILDER's top edge (the CODE
       FOUNDRY back-lane shape), a passing one ships; the pass count ends it either way. `when: 'approved'` is the
       gate word verdict.js also reads from "VERDICT: pass". The SOFTWARE STUDIO preset stamps this same line. */
    { id: 'build_test', grp: 'gate', label: 'BUILD & TEST', w: 16, h: 4,
      desc: 'INBOX ▸ BUILDER ▸ TESTER ▸ LOOP GATE ▸ OUTBOX — the tester checks the change and sends it back to the builder until it passes (3 passes max), then it ships.',
      props: [
        { t: 'intake', x: 0, y: 2, w: 2, h: 2 },
        { t: 'bay', x: 4, y: 2, w: 2, h: 2, role: 'ENGINEER' },
        { t: 'bay', x: 8, y: 2, w: 2, h: 2, role: 'TESTER' },
        { t: 'loop', x: 12, y: 3, w: 1, h: 1, block: false, done: 'E', when: 'approved', maxIter: 3 },
        { t: 'outbox', x: 14, y: 2, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 3, d: 'E' }, { x: 3, y: 3, d: 'E' },
        { x: 6, y: 3, d: 'E' }, { x: 7, y: 3, d: 'E' },
        { x: 10, y: 3, d: 'E' }, { x: 11, y: 3, d: 'E' }, { x: 12, y: 3, d: 'E' }, { x: 13, y: 3, d: 'E' },
        // the back lane: up out of the gate, west over the tester, down into the builder's top edge
        { x: 12, y: 2, d: 'N' }, { x: 12, y: 1, d: 'N' }, { x: 12, y: 0, d: 'W' },
        { x: 11, y: 0, d: 'W' }, { x: 10, y: 0, d: 'W' }, { x: 9, y: 0, d: 'W' }, { x: 8, y: 0, d: 'W' },
        { x: 7, y: 0, d: 'W' }, { x: 6, y: 0, d: 'W' }, { x: 5, y: 0, d: 'S' }, { x: 5, y: 1, d: 'S' },
      ] },
    { id: 'code_foundry', grp: 'gate', label: 'CODE FOUNDRY', w: 19, h: 7,
      desc: 'INBOX ▸ FILTER ▸ ENGINEER ▸ REVIEWER ▸ LOOP GATE ▸ OUTBOX — code work is built, reviewed, and sent back round until the verdict is APPROVED; everything else takes the generalist lane to its own OUTBOX.',
      props: [
        { t: 'intake', x: 0, y: 2, w: 2, h: 2 },
        { t: 'filter', x: 4, y: 3, w: 1, h: 1, block: false, routes: { code: 'E' }, def: 'S' },
        { t: 'bay', x: 7, y: 2, w: 2, h: 2, role: 'ENGINEER' },
        { t: 'bay', x: 11, y: 2, w: 2, h: 2, role: 'REVIEWER' },
        { t: 'loop', x: 14, y: 3, w: 1, h: 1, block: false, done: 'E', when: 'approved', maxIter: 3 },
        { t: 'outbox', x: 17, y: 2, w: 2, h: 2 },
        { t: 'bay', x: 7, y: 5, w: 2, h: 2, role: 'GENERALIST' },
        { t: 'outbox', x: 11, y: 5, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 3, d: 'E' }, { x: 3, y: 3, d: 'E' }, { x: 4, y: 3, d: 'E' },
        { x: 5, y: 3, d: 'E' }, { x: 6, y: 3, d: 'E' },
        { x: 9, y: 3, d: 'E' }, { x: 10, y: 3, d: 'E' },
        { x: 13, y: 3, d: 'E' }, { x: 14, y: 3, d: 'E' },
        { x: 15, y: 3, d: 'E' }, { x: 16, y: 3, d: 'E' },
        // the LOOP's back lane: over the reviewer, down into the engineer's ring (full column to the bay)
        { x: 14, y: 2, d: 'N' }, { x: 14, y: 1, d: 'N' }, { x: 14, y: 0, d: 'W' },
        { x: 13, y: 0, d: 'W' }, { x: 12, y: 0, d: 'W' }, { x: 11, y: 0, d: 'W' },
        { x: 10, y: 0, d: 'W' }, { x: 9, y: 0, d: 'W' }, { x: 8, y: 0, d: 'S' },
        { x: 8, y: 1, d: 'S' },
        // the default (everything-else) lane south to the generalist
        { x: 4, y: 4, d: 'S' }, { x: 4, y: 5, d: 'S' }, { x: 4, y: 6, d: 'E' },
        { x: 5, y: 6, d: 'E' }, { x: 6, y: 6, d: 'E' },
        { x: 9, y: 6, d: 'E' }, { x: 10, y: 6, d: 'E' },
      ] },
    /* EVERY MECHANIC ON ONE FLOOR: fan-out ▸ barrier ▸ synthesis ▸ review ▸ verdict-gated loop.
       The gate's back lane re-enters at the ANALYST — a failed review redoes the synthesis from
       the same two takes, never re-runs the crews. */
    { id: 'gauntlet', grp: 'flagship', label: 'THE GAUNTLET', w: 25, h: 6,
      desc: 'INBOX ▸ SPLITTER ▸ two WORKSTATIONS ▸ JOINER ▸ ANALYST ▸ REVIEWER ▸ LOOP GATE ▸ OUTBOX — two takes, one synthesis, and a reviewer who sends it back until the verdict is APPROVED.',
      props: [
        { t: 'intake', x: 0, y: 2, w: 2, h: 2 },
        { t: 'splitter', x: 5, y: 3, w: 1, h: 1, block: false },
        { t: 'bay', x: 7, y: 0, w: 2, h: 2, role: 'CREW' },
        { t: 'bay', x: 7, y: 4, w: 2, h: 2, role: 'CREW' },
        { t: 'joiner', x: 10, y: 3, w: 1, h: 1, block: false },
        { t: 'bay', x: 13, y: 2, w: 2, h: 2, role: 'ANALYST' },
        { t: 'bay', x: 17, y: 2, w: 2, h: 2, role: 'REVIEWER' },
        { t: 'loop', x: 20, y: 3, w: 1, h: 1, block: false, done: 'E', when: 'approved', maxIter: 3 },
        { t: 'outbox', x: 23, y: 2, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 3, d: 'E' }, { x: 3, y: 3, d: 'E' }, { x: 4, y: 3, d: 'E' }, { x: 5, y: 3, d: 'N' },
        { x: 5, y: 2, d: 'N' }, { x: 5, y: 1, d: 'E' }, { x: 6, y: 1, d: 'E' },
        { x: 5, y: 4, d: 'S' }, { x: 5, y: 5, d: 'E' }, { x: 6, y: 5, d: 'E' },
        { x: 9, y: 1, d: 'E' }, { x: 10, y: 1, d: 'S' }, { x: 10, y: 2, d: 'S' },
        { x: 9, y: 5, d: 'E' }, { x: 10, y: 5, d: 'N' }, { x: 10, y: 4, d: 'N' },
        { x: 10, y: 3, d: 'E' }, { x: 11, y: 3, d: 'E' }, { x: 12, y: 3, d: 'E' },
        { x: 15, y: 3, d: 'E' }, { x: 16, y: 3, d: 'E' },
        { x: 19, y: 3, d: 'E' }, { x: 20, y: 3, d: 'E' },
        { x: 21, y: 3, d: 'E' }, { x: 22, y: 3, d: 'E' },
        // the LOOP's back lane: over the reviewer, down into the analyst (full column to the bay)
        { x: 20, y: 2, d: 'N' }, { x: 20, y: 1, d: 'N' }, { x: 20, y: 0, d: 'W' },
        { x: 19, y: 0, d: 'W' }, { x: 18, y: 0, d: 'W' }, { x: 17, y: 0, d: 'W' },
        { x: 16, y: 0, d: 'W' }, { x: 15, y: 0, d: 'W' },
        { x: 14, y: 0, d: 'S' }, { x: 14, y: 1, d: 'S' },
      ] },
    /* TWO GATES IN SERIES: the draft is reviewed to approval, then the approved draft is POLISHED
       and reviewed again by a second gate. Each gate's back lane re-enters its OWN stage — gate 1
       redrafts, gate 2 re-polishes; a crate never rides backwards past an approval it earned. */
    { id: 'crucible', grp: 'flagship', label: 'THE CRUCIBLE', w: 29, h: 5,
      desc: 'INBOX ▸ DRAFTER ▸ REVIEWER ▸ LOOP ▸ POLISHER ▸ EDITOR ▸ LOOP ▸ OUTBOX — two verdict gates in series: drafted until approved, then polished until approved again.',
      props: [
        { t: 'intake', x: 0, y: 3, w: 2, h: 2 },
        { t: 'bay', x: 4, y: 3, w: 2, h: 2, role: 'WRITER' },
        { t: 'bay', x: 9, y: 3, w: 2, h: 2, role: 'REVIEWER' },
        { t: 'loop', x: 13, y: 4, w: 1, h: 1, block: false, done: 'E', when: 'approved', maxIter: 3 },
        { t: 'bay', x: 16, y: 3, w: 2, h: 2, role: 'SHIPPER' },
        { t: 'bay', x: 20, y: 3, w: 2, h: 2, role: 'REVIEWER' },
        { t: 'loop', x: 24, y: 4, w: 1, h: 1, block: false, done: 'E', when: 'approved', maxIter: 3 },
        { t: 'outbox', x: 27, y: 3, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 4, d: 'E' }, { x: 3, y: 4, d: 'E' },
        { x: 6, y: 4, d: 'E' }, { x: 7, y: 4, d: 'E' }, { x: 8, y: 4, d: 'E' },
        { x: 11, y: 4, d: 'E' }, { x: 12, y: 4, d: 'E' }, { x: 13, y: 4, d: 'E' },
        { x: 14, y: 4, d: 'E' }, { x: 15, y: 4, d: 'E' },
        // gate 1's back lane: over the top, down into the drafter (full column to the lane row)
        { x: 13, y: 3, d: 'N' }, { x: 13, y: 2, d: 'N' }, { x: 13, y: 1, d: 'N' }, { x: 13, y: 0, d: 'W' },
        { x: 12, y: 0, d: 'W' }, { x: 11, y: 0, d: 'W' }, { x: 10, y: 0, d: 'W' }, { x: 9, y: 0, d: 'W' },
        { x: 8, y: 0, d: 'W' }, { x: 7, y: 0, d: 'W' }, { x: 6, y: 0, d: 'W' }, { x: 5, y: 0, d: 'W' },
        { x: 4, y: 0, d: 'W' },
        { x: 3, y: 0, d: 'S' }, { x: 3, y: 1, d: 'S' }, { x: 3, y: 2, d: 'S' }, { x: 3, y: 3, d: 'S' },
        // the approved draft rides on: polisher, editor, gate 2, out
        { x: 18, y: 4, d: 'E' }, { x: 19, y: 4, d: 'E' },
        { x: 22, y: 4, d: 'E' }, { x: 23, y: 4, d: 'E' }, { x: 24, y: 4, d: 'E' },
        { x: 25, y: 4, d: 'E' }, { x: 26, y: 4, d: 'E' },
        // gate 2's back lane: down into the polisher
        { x: 24, y: 3, d: 'N' }, { x: 24, y: 2, d: 'N' }, { x: 24, y: 1, d: 'N' }, { x: 24, y: 0, d: 'W' },
        { x: 23, y: 0, d: 'W' }, { x: 22, y: 0, d: 'W' }, { x: 21, y: 0, d: 'W' }, { x: 20, y: 0, d: 'W' },
        { x: 19, y: 0, d: 'W' }, { x: 18, y: 0, d: 'W' }, { x: 17, y: 0, d: 'W' }, { x: 16, y: 0, d: 'W' },
        { x: 15, y: 0, d: 'S' }, { x: 15, y: 1, d: 'S' }, { x: 15, y: 2, d: 'S' }, { x: 15, y: 3, d: 'S' },
      ] },
    /* TRIAGE WITH DEPTH: each of the filter's three lanes is its own little line — code gets built
       THEN reviewed, research gets dug THEN written up, everything else takes the chief — and every
       lane funnels through one MERGER to one door. */
    { id: 'mission_control', grp: 'flagship', label: 'MISSION CONTROL', w: 20, h: 10,
      desc: 'INBOX ▸ FILTER ▸ three two-stage lanes ▸ MERGER ▸ OUTBOX — code is built then reviewed, research is dug then written, the rest takes the chief; one door ships it all.',
      props: [
        { t: 'intake', x: 0, y: 4, w: 2, h: 2 },
        { t: 'filter', x: 5, y: 5, w: 1, h: 1, block: false, routes: { code: 'N', research: 'S' }, def: 'E' },
        { t: 'bay', x: 8, y: 0, w: 2, h: 2, role: 'ENGINEER' },
        { t: 'bay', x: 12, y: 0, w: 2, h: 2, role: 'REVIEWER' },
        { t: 'bay', x: 8, y: 4, w: 2, h: 2, role: 'GENERALIST' },
        { t: 'bay', x: 8, y: 8, w: 2, h: 2, role: 'RESEARCHER' },
        { t: 'bay', x: 12, y: 8, w: 2, h: 2, role: 'WRITER' },
        { t: 'merger', x: 15, y: 5, w: 1, h: 1, block: false },
        { t: 'outbox', x: 18, y: 4, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 5, d: 'E' }, { x: 3, y: 5, d: 'E' }, { x: 4, y: 5, d: 'E' }, { x: 5, y: 5, d: 'E' },
        // the code lane: up, east, build then review, then down into the merger
        { x: 5, y: 4, d: 'N' }, { x: 5, y: 3, d: 'N' }, { x: 5, y: 2, d: 'N' },
        { x: 5, y: 1, d: 'E' }, { x: 6, y: 1, d: 'E' }, { x: 7, y: 1, d: 'E' },
        { x: 10, y: 1, d: 'E' }, { x: 11, y: 1, d: 'E' },
        { x: 14, y: 1, d: 'E' }, { x: 15, y: 1, d: 'S' }, { x: 15, y: 2, d: 'S' }, { x: 15, y: 3, d: 'S' }, { x: 15, y: 4, d: 'S' },
        // the default lane straight through the chief
        { x: 6, y: 5, d: 'E' }, { x: 7, y: 5, d: 'E' },
        { x: 10, y: 5, d: 'E' }, { x: 11, y: 5, d: 'E' }, { x: 12, y: 5, d: 'E' }, { x: 13, y: 5, d: 'E' }, { x: 14, y: 5, d: 'E' },
        // the research lane: down, east, dig then write, then up into the merger
        { x: 5, y: 6, d: 'S' }, { x: 5, y: 7, d: 'S' }, { x: 5, y: 8, d: 'S' },
        { x: 5, y: 9, d: 'E' }, { x: 6, y: 9, d: 'E' }, { x: 7, y: 9, d: 'E' },
        { x: 10, y: 9, d: 'E' }, { x: 11, y: 9, d: 'E' },
        { x: 14, y: 9, d: 'E' }, { x: 15, y: 9, d: 'N' }, { x: 15, y: 8, d: 'N' }, { x: 15, y: 7, d: 'N' }, { x: 15, y: 6, d: 'N' },
        // one funnel, one door
        { x: 15, y: 5, d: 'E' }, { x: 16, y: 5, d: 'E' }, { x: 17, y: 5, d: 'E' },
      ] },
    /* THE WHOLE MACHINE: a three-researcher swarm feeds one analyst, the analyst's synthesis is
       written up, and a verdict gate holds the door — its back lane re-enters at the WRITER, so a
       failed review rewrites the piece from the same research, never re-runs the swarm. */
    { id: 'deep_dive', grp: 'flagship', label: 'THE DEEP DIVE', w: 31, h: 8,
      desc: 'INBOX ▸ SPLITTER ▸ three RESEARCHERs ▸ JOINER ▸ ANALYST ▸ WRITER ▸ REVIEWER ▸ LOOP ▸ OUTBOX — a research swarm, one synthesis, one write-up, and a reviewer holding the door.',
      props: [
        { t: 'intake', x: 0, y: 3, w: 2, h: 2 },
        { t: 'splitter', x: 5, y: 4, w: 1, h: 1, block: false },
        { t: 'bay', x: 8, y: 0, w: 2, h: 2, role: 'RESEARCHER' },
        { t: 'bay', x: 8, y: 3, w: 2, h: 2, role: 'RESEARCHER' },
        { t: 'bay', x: 8, y: 6, w: 2, h: 2, role: 'RESEARCHER' },
        { t: 'joiner', x: 11, y: 4, w: 1, h: 1, block: false },
        { t: 'bay', x: 14, y: 3, w: 2, h: 2, role: 'ANALYST' },
        { t: 'bay', x: 18, y: 3, w: 2, h: 2, role: 'WRITER' },
        { t: 'bay', x: 22, y: 3, w: 2, h: 2, role: 'REVIEWER' },
        { t: 'loop', x: 26, y: 4, w: 1, h: 1, block: false, done: 'E', when: 'approved', maxIter: 3 },
        { t: 'outbox', x: 29, y: 3, w: 2, h: 2 },
      ],
      belts: [
        { x: 2, y: 4, d: 'E' }, { x: 3, y: 4, d: 'E' }, { x: 4, y: 4, d: 'E' }, { x: 5, y: 4, d: 'E' },
        { x: 5, y: 3, d: 'N' }, { x: 5, y: 2, d: 'N' }, { x: 5, y: 1, d: 'E' }, { x: 6, y: 1, d: 'E' }, { x: 7, y: 1, d: 'E' },
        { x: 6, y: 4, d: 'E' }, { x: 7, y: 4, d: 'E' },
        { x: 5, y: 5, d: 'S' }, { x: 5, y: 6, d: 'S' }, { x: 5, y: 7, d: 'E' }, { x: 6, y: 7, d: 'E' }, { x: 7, y: 7, d: 'E' },
        { x: 10, y: 1, d: 'E' }, { x: 11, y: 1, d: 'S' }, { x: 11, y: 2, d: 'S' }, { x: 11, y: 3, d: 'S' },
        { x: 10, y: 4, d: 'E' },
        { x: 10, y: 7, d: 'E' }, { x: 11, y: 7, d: 'N' }, { x: 11, y: 6, d: 'N' }, { x: 11, y: 5, d: 'N' },
        { x: 11, y: 4, d: 'E' }, { x: 12, y: 4, d: 'E' }, { x: 13, y: 4, d: 'E' },
        { x: 16, y: 4, d: 'E' }, { x: 17, y: 4, d: 'E' },
        { x: 20, y: 4, d: 'E' }, { x: 21, y: 4, d: 'E' },
        { x: 24, y: 4, d: 'E' }, { x: 25, y: 4, d: 'E' }, { x: 26, y: 4, d: 'E' },
        { x: 27, y: 4, d: 'E' }, { x: 28, y: 4, d: 'E' },
        // the gate's back lane: over the reviewer, down into the writer (full column to the lane row)
        { x: 26, y: 3, d: 'N' }, { x: 26, y: 2, d: 'N' }, { x: 26, y: 1, d: 'N' }, { x: 26, y: 0, d: 'W' },
        { x: 25, y: 0, d: 'W' }, { x: 24, y: 0, d: 'W' }, { x: 23, y: 0, d: 'W' }, { x: 22, y: 0, d: 'W' },
        { x: 21, y: 0, d: 'W' }, { x: 20, y: 0, d: 'W' }, { x: 19, y: 0, d: 'W' }, { x: 18, y: 0, d: 'W' },
        { x: 17, y: 0, d: 'S' }, { x: 17, y: 1, d: 'S' }, { x: 17, y: 2, d: 'S' }, { x: 17, y: 3, d: 'S' },
      ] },
  ];
  /* PLAIN NAMES + KIND OF WORK (2026-09-28, moved here 2026-09-29): what each line does in everyday words (the shelf card's
     name; the station name stays as its tag), and the kind of work it is for (the shelf's sections, the same kinds the
     station presets are for). One source for the Lines shelf, the agent's station builder and the tests. */
  const LINE_PLAIN = {
    front_desk: 'One agent', allowance_desk: 'One agent, $5 a day', ship_out: 'Agent work to OUTBOX', two_doors: 'Two ways in',
    revision_loop: 'Draft + review', crucible: 'Two review rounds', fire_escape: 'Review + a fixer',
    build_test: 'Build + test', code_foundry: 'Build + review',
    research_line: 'Research + write', swarm_synthesis: 'Three researchers', deep_dive: 'Deep dive + review', assembly_line: 'Four-step chain',
    sorting_office: 'Sort by type', triage_desk: 'Three specialists', parallel_crew: 'Split across three', load_balancer: 'Take turns', mission_control: 'Full triage',
    second_opinion: 'Second opinion', gauntlet: 'Two takes, reviewed',
  };
  const LINE_WORK = {
    front_desk: 'any', allowance_desk: 'any', ship_out: 'any', two_doors: 'any',
    revision_loop: 'write', crucible: 'write', fire_escape: 'write',
    build_test: 'code', code_foundry: 'code',
    research_line: 'research', swarm_synthesis: 'research', deep_dive: 'research', assembly_line: 'research',
    sorting_office: 'volume', triage_desk: 'volume', parallel_crew: 'volume', load_balancer: 'volume', mission_control: 'volume',
    second_opinion: 'decide', gauntlet: 'decide',
  };
  for (const bp of BLUEPRINTS) { if (LINE_PLAIN[bp.id]) bp.plain = LINE_PLAIN[bp.id]; if (LINE_WORK[bp.id]) bp.work = LINE_WORK[bp.id]; }

  /* ============================================================= */
  // A personal computer always wins. New standalone workstations have an
  // onboard computer. Never infer one on load from an old powerless trigger.
  function homeSeat(props, aid) {
    if (!aid || !Array.isArray(props)) return null;
    let first, preferred;
    for (const p of props) {
      if (!p || p.agentId !== aid) continue;
      if (CAP_PROP_MAP[p.t] === 'computer') return p;
      if (p.t !== 'bay' || p.deskId || p.onboard !== true) continue;
      if (!first) first = p;
      if (!preferred && p.homeBay === true) preferred = p;
    }
    return preferred || first || null;
  }
  function makeStation(doc) {
    doc = doc || freshDoc();
    migrate(doc);
    let seq = 0;
    const subs = [];
    const undoStack = [], redoStack = []; const idFrom = () => (idStart.of === doc.meta.createdAt ? idStart.from : 0), newNid = () => { doc._nid = Math.max(doc._nid, idFrom()); return doc._nid++; };   // a new thing's number: right after the last one, never before this window's start

    /* ---------- LINKS (the conveyor-links plan, phase A, 2026-09-28) ----------
       doc.links = the floor's explicit machine-to-machine connections (Pipeline.deriveLinks), in world tiles. Until the
       link tools land every belt edit is still a tile edit, so the links FOLLOW the belts: a cache re-derived whenever
       what the derivation reads changes (the belts, a belt machine's place or size, a FILTER's routes, a LOOP's exit),
       checked on its identity too (an undo or a load hands in other links — re-derived, never trusted). A derivation
       is ADOPTED only when the plan its links compile to is identical to the ring rule's, so this phase can never move a
       line; null = not adopted (no compiler loaded, or a floor they would not reproduce) and the compiler keeps the ring
       rule, exactly as before links existed. The derivation reads the junction config projectGeometry hands the
       compiler (routes / def / done — not esc, which the projection does not carry), so the two can never disagree. */
    const LINK_MACHINES = { intake: 1, bay: 1, outbox: 1, splitter: 1, filter: 1, merger: 1, joiner: 1, loop: 1 };
    const linkCache = { sig: null, links: undefined };
    function currentLinks() {
      const P = pipelineModule();
      if (!P || typeof P.deriveLinks !== 'function') { doc.links = null; return null; }
      const props = [], geoProps = [], belts = [];
      for (const p of doc.props) {
        if (!LINK_MACHINES[p.t]) continue;
        const o = { id: p.id, t: p.t, x: p.x, y: p.y, w: p.w || 1, h: p.h || 1 };
        if (p.t === 'intake' && validLineId(p.lineId)) o.lineId = p.lineId;
        if (p.routes) o.routes = p.routes; if (p.def) o.def = p.def; if (p.done) o.done = p.done;
        props.push(o);
        const g = Object.assign({}, o);
        if (p.agentId) g.agentId = p.agentId; if (p.when) g.when = p.when; if (p.maxIter) g.maxIter = p.maxIter; if (p.timeoutMin) g.timeoutMin = p.timeoutMin;
        geoProps.push(g);
      }
      for (const k in doc.belts) { const q = k.split(','); belts.push({ x: +q[0], y: +q[1], dir: doc.belts[k] }); }
      const sig = JSON.stringify([props, belts]);
      if (linkCache.sig === sig && linkCache.links === doc.links) return doc.links;
      let links = null;
      if (Array.isArray(doc.links) && typeof P.reconcileLinks === 'function') {
        // PHASE B: the floor's links are what the Commander built — keep every one the floor still stands behind, drop
        // what an edit broke (its belt stays, loose), and link each loose run that joins two machines
        try { links = P.reconcileLinks({ props, belts, links: doc.links, idFrom: idFrom() }).links; } catch (e) { links = doc.links; }
      } else try {
        // a floor that never had links (a v1 save, or one this build could not adopt): today's ring rule, written down
        const derived = P.deriveLinks({ props, belts });
        const geo = { props: geoProps, belts };
        if (JSON.stringify(P.compileRoutingPlan(geo)) === JSON.stringify(P.compileRoutingPlan(Object.assign({}, geo, { links: derived })))) links = derived;
      } catch (e) { links = null; }
      doc.links = links;
      linkCache.sig = sig; linkCache.links = links;
      return links;
    }

    const fail = (code, msg) => ({ ok: false, error: code, msg: msg || code });

    /* ---------- read accessors ---------- */
    const rooms = () => doc.order.map(id => doc.rooms[id]);
    const roomById = id => doc.rooms[id] || null;
    const spawnRoomId = () => doc.meta.spawnRoomId;

    function eachRectWorld(ignoreId, fn) {
      for (const id of doc.order) {
        if (id === ignoreId) continue;
        const rm = doc.rooms[id];
        for (const r of rm.rects) fn(id, rm, r);
      }
    }

    // Preserve first-room-wins on overlaps. Rebuild after snapshot and emit, even during a transaction.
    let roomIdx = null, propIdx = null, propIdIdx = null;
    function dropRoomIdx() { roomIdx = null; propIdx = null; propIdIdx = null; }
    function roomIndex() {
      if (roomIdx) return roomIdx;
      const m = new Map();
      for (const id of doc.order) {
        const rm = doc.rooms[id];
        if (!rm || !rm.rects) continue;
        for (const r of rm.rects) {
          for (let y = r.y1; y <= r.y2; y++) {
            for (let x = r.x1; x <= r.x2; x++) {
              const k = x + ',' + y;
              if (!m.has(k)) m.set(k, id);   // first room in doc.order wins — same as the scan's early return
            }
          }
        }
      }
      return (roomIdx = m);
    }
    function displayOnWall(p) { // Derive the mount after moves, resizes and undo.
      if (p.t!=='app_display_stand') return false;
      for (let i=0;i<screenWidth(p.t);i++) if (roomAt(p.x+i,p.y-1)) return false;
      return true;
    }
    function roomAt(tx, ty) {
      const v = roomIndex().get(Math.floor(tx) + ',' + Math.floor(ty));
      return v === undefined ? null : v;
    }

    /* ---------- props (furniture) ---------- */
    const props = () => doc.props;
    /* PROP INDEXES (2026-08-08 perf pass) — same lifetime and the same two drop points as roomIdx.
       Both are built in doc.props order, so "last entry = topmost" and "first id wins" match the
       array scans they replace EXACTLY; a prop covering a tile is registered on every tile of its
       footprint, which is precisely the rectsHit relation the overlap test asks about. Motivation:
       a blueprint candidate scan is thousands of checkProp calls and each one walked the whole prop
       list, so REFIT's candidate field went quadratic in props. */
    function propIndex() {
      if (propIdx) return propIdx;
      const m = new Map();
      for (const p of doc.props) {
        const w = p.w || 1, h = p.h || 1;
        for (let y = p.y; y < p.y + h; y++) {
          for (let x = p.x; x < p.x + w; x++) {
            const k = x + ',' + y, a = m.get(k);
            if (a) a.push(p); else m.set(k, [p]);
          }
        }
      }
      return (propIdx = m);
    }
    const propsAtTile = (x, y) => propIndex().get(Math.floor(x) + ',' + Math.floor(y)) || null;
    function propIdIndex() {
      if (propIdIdx) return propIdIdx;
      const m = new Map();
      for (const p of doc.props) if (!m.has(p.id)) m.set(p.id, p);   // first wins — same as Array.find
      return (propIdIdx = m);
    }
    const propById = id => propIdIndex().get(id) || null;
    const propFootprint = p => ({ x1: p.x, y1: p.y, x2: p.x + (p.w || 1) - 1, y2: p.y + (p.h || 1) - 1 });
    // topmost prop occupying a tile (last in array = drawn last = on top)
    function propAt(tx, ty) {
      const at = propsAtTile(tx, ty);
      return at ? at[at.length - 1].id : null;
    }

    /* ---------- belts (conveyor) ----------
       A keyed graph "x,y"->dir (E|W|N|S). Belts are walkable floor machinery; boxes ride above
       them (the conveyor runtime lives in conveyor.js — the model only owns topology). */
    const DIRS = { E: [1, 0], W: [-1, 0], S: [0, 1], N: [0, -1] };
    const beltKey = (x, y) => (x | 0) + ',' + (y | 0);
    const beltAt = (x, y) => doc.belts[beltKey(x, y)] || null;
    const belts = () => Object.keys(doc.belts).map(k => { const p = k.split(','); return { x: +p[0], y: +p[1], dir: doc.belts[k] }; });

    function bounds() {
      let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
      eachRectWorld(null, (id, rm, r) => {
        if (r.x1 < mnx) mnx = r.x1; if (r.y1 < mny) mny = r.y1;
        if (r.x2 > mxx) mxx = r.x2; if (r.y2 > mxy) mxy = r.y2;
      });
      if (mnx === Infinity) { mnx = mny = 0; mxx = mxy = 0; }
      return { minTx: mnx, minTy: mny, maxTx: mxx, maxTy: mxy };
    }

    /* ---------- layered validation (returns {ok} | {ok:false, error, msg}) ---------- */
    // Only wall displays need a clear north edge after all moving rooms have landed.
    function displayWallLoss(rects, moves = []) {
      for (const p of doc.props) {
        if (!wallDisplay(p.t)) continue;
        const w = screenWidth(p.t);
        const ride = moves.find(m => m.rm.id === roomAt(p.x, p.y));
        const left = p.x + (ride?.dx || 0), y = p.y - 1 + (ride?.dy || 0);
        for (let x = left; x < left + w; x++) {
          const old = roomAt(x, y);
          if (old && !ride) continue;  // an unrelated edit must not freeze a legacy layout
          if ((old && !moves.some(m => m.rm.id === old)) || rects.some(r => inRect(r, x, y)))
            return fail('LOSES_WALL', 'Move the display first. It needs the back wall here.');
        }
      }
    }
    function checkRects(rects, kind, ignoreId, resizing = false) {
      const isCor = kind === 'corridor';
      for (const r of rects) {
        const w = rectW(r), h = rectH(r);
        if (isCor) {
          if (Math.min(w, h) < 1) return fail('TOO_SMALL', 'hallway needs width');
          if (Math.max(w, h) < MIN_HALL) return fail('TOO_SHORT', 'hallway too short');
        } else {
          if (w < MIN_ROOM || h < MIN_ROOM) return fail('TOO_SMALL', 'room min ' + MIN_ROOM + '×' + MIN_ROOM);
        }
      }
      // candidate rects must not overlap EACH OTHER (multi-rect / L-shaped footprints)
      for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++)
        if (rectsHit(rects[i], rects[j])) return fail('OVERLAP', 'self-overlapping footprint');
      // Cap the full span before it can balloon the bake canvas.
      let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
      const acc = r => { if (r.x1 < mnx) mnx = r.x1; if (r.y1 < mny) mny = r.y1; if (r.x2 > mxx) mxx = r.x2; if (r.y2 > mxy) mxy = r.y2; };
      eachRectWorld(ignoreId, (id, rm, r) => acc(r));
      for (const r of rects) acc(r);
      if (mxx - mnx + 1 > MAX_SPAN || mxy - mny + 1 > MAX_SPAN) return fail('TOO_FAR', 'too far from the station');
      let hitName = null;
      eachRectWorld(ignoreId, (id, rm, r) => {
        if (hitName) return;
        for (const nr of rects) if (rectsHit(nr, r)) { hitName = rm.name || id; return; }
      });
      if (hitName) return fail('OVERLAP', 'overlaps ' + hitName);
      // Build previews a translated room with ignoreId. Resizing never translates contents.
      const rm = !resizing && ignoreId && roomById(ignoreId), a = rm?.rects?.[0], b = rects[0];
      const carry = a && b && rectW(a) === rectW(b) && rectH(a) === rectH(b) && (a.x1 !== b.x1 || a.y1 !== b.y1);
      if(ignoreId && !carry && doc.rooms[ignoreId]) {
        const blocked=checkWorkResize(ignoreId,rects); if(blocked) return blocked;
      }
      return displayWallLoss(rects, carry ? [{rm, dx:b.x1-a.x1, dy:b.y1-a.y1}] : []) || { ok:true };
    }

    const canPlaceRoom = (rects, kind, ignoreId) => checkRects((rects || []).map(normRect), kind || 'hab', ignoreId);
    const canPlaceHallway = (rects, ignoreId) => canPlaceRoom(rects, 'corridor', ignoreId);
    // Build and the station builder share these touching candidates, ordered right, below, left, above.
    function roomSpots(W, H, kind, limit) {
      W |= 0; H |= 0;
      if (W < MIN_ROOM || H < MIN_ROOM) return [];
      const b = bounds(), cands = [];
      const midY = (b.minTy + b.maxTy) >> 1, midX = (b.minTx + b.maxTx) >> 1;
      for (let y = b.minTy - H + 1; y <= b.maxTy; y++) cands.push({ x: b.maxTx + 1, y, d: Math.abs(y + (H >> 1) - midY) });
      for (let x = b.minTx - W + 1; x <= b.maxTx; x++) cands.push({ x, y: b.maxTy + 1, d: 1000 + Math.abs(x + (W >> 1) - midX) });
      for (let y = b.minTy - H + 1; y <= b.maxTy; y++) cands.push({ x: b.minTx - W, y, d: 2000 + Math.abs(y + (H >> 1) - midY) });
      for (let x = b.minTx - W + 1; x <= b.maxTx; x++) cands.push({ x, y: b.minTy - H, d: 3000 + Math.abs(x + (W >> 1) - midX) });
      cands.sort((p, q) => p.d - q.d || p.y - q.y || p.x - q.x);
      const touches = (x, y) => {
        for (let yy = y; yy < y + H; yy++) if (roomAt(x - 1, yy) || roomAt(x + W, yy)) return true;
        for (let xx = x; xx < x + W; xx++) if (roomAt(xx, y - 1) || roomAt(xx, y + H)) return true;
        return false;
      };
      const out = [], max = limit > 0 ? limit : Infinity;
      for (const c of cands) {
        if (out.length >= max) break;
        if (!touches(c.x, c.y)) continue;
        const rect = { x1: c.x, y1: c.y, x2: c.x + W - 1, y2: c.y + H - 1 };
        if (canPlaceRoom([rect], kind || 'hab').ok) out.push(rect);
      }
      return out;
    }

    /* ---------- history (snapshot-based — small docs, correct by construction) ---------- */
    // links ride the snapshot exactly as the doc holds them (absent / null / a derivation) so an UNDO restores the doc exactly;
    // a restored derivation is a different array, so the link cache re-checks it against the restored belts on the next read
    const snap = () => clone({ rooms: doc.rooms, order: doc.order, meta: doc.meta, _nid: doc._nid, props: doc.props, belts: doc.belts, edges: doc.edges, links: doc.links });
    // A floor undo can remove a conveyor but must not erase run history or revive a completed one-off.
    function restoreMeta(meta) {
      // Floor history must never bring back a withdrawn permission.
      if(doc.meta.roomEquipment) meta.roomEquipment=doc.meta.roomEquipment; else delete meta.roomEquipment;
      if (!Array.isArray(doc.meta.workflows) || !doc.meta.workflows.length) return meta;
      const runs=doc.meta.workflows.filter(w=>w && (w.mode==='once'||w.mode==='past')), byId=new Map(runs.map(w=>[w.id,w]));
      const kept=(Array.isArray(meta.workflows)?meta.workflows:[]).filter(Boolean).map(w=>w.mode==='once' && byId.has(w.id)?byId.get(w.id):w);
      return {...meta,workflows:kept.concat(runs.filter(w=>!kept.some(v=>v.id===w.id)))};
    }
    function snapshot(label) { dropRoomIdx(); if (batchDepth) return; equipment?.prune(); const s = snap(); if (label) s._label = String(label).slice(0, 32); undoStack.push(s); if (undoStack.length > 120) undoStack.shift(); redoStack.length = 0; }
    // One transaction = one undo slot. Failed batches restore the pre-edit station.
    let batchDepth = 0;
    function transact(fn, label) {
      /* A REFUSED batch leaves history exactly as it found it (sweep 2026-10-01): snapshot() clears redo, so a refused
         group move / Ctrl+D after an undo used to kill Ctrl+Y. And a NESTED batch (applyLineLayout inside apply) never
         pushed its own slot, yet popped one on failure — the outer batch's (or the user's previous undo). */
      const nested = batchDepth > 0;
      const verify=!nested && label!=='WORKFLOW' ? workFloor()?.guard(model) : null;
      const inner = nested ? snap() : null;
      const redoKept = nested ? null : redoStack.slice();
      const seqAtStart = seq;
      snapshot(label);
      batchDepth++;
      let r;
      try { r = fn(); if(r?.ok && verify) r=verify(model) || r; } catch (e) { r = fail('THREW', String((e && e.message) || e)); }
      finally { batchDepth--; }
      if (!r || !r.ok) {
        if (nested) restore(inner);
        else { restore(undoStack.pop()); redoStack.length = 0; Array.prototype.push.apply(redoStack, redoKept); }
        /* a refused batch that never emitted was never SEEN half-done: the restored doc has the same value, so the static bake
           still holds — re-derive navigation/routing (restore hands in new prop objects), never re-bake the whole station
           (~2.5 s on a big one) for a move or a nudge the floor refused. One whose inner edits did emit stays global. */
        emit([], seq === seqAtStart ? { staticBakeUnchanged: true } : { global: true });
      }
      if(!nested && r?.ok) equipment?.prune();
      return r;
    }
    // undo/redo never restores copies of a player-made prop that was deleted since (its art and catalog row are gone)
    const keepRestored = (p) => !(propRules && p && typeof p.t === 'string' && p.t.startsWith('user_')) || !!propRules(p.t);
    function restore(s) { dropRoomIdx(); doc.rooms = s.rooms; doc.order = s.order; doc.meta = restoreMeta(s.meta); doc._nid = s._nid; doc.props = (s.props || []).filter(keepRestored); doc.belts = s.belts || {}; doc.edges = s.edges || []; if (s.links === undefined) delete doc.links; else doc.links = Array.isArray(s.links) ? s.links : null; }
    // Global edits (e.g. hull) invalidate the entire render cache.
    function emit(dirtyRects, opts) {
      seq++;
      dropRoomIdx();   // the floor just moved — the tile->room index is the derived state that must not survive it
      if(!batchDepth) equipment?.prune();
      const patch = { seq, dirtyRects: dirtyRects || [] };
      if (opts && opts.global) patch.global = true;
      // Ordinary prop edits change navigation/routing and the live sprite pass,
      // but not the baked deck, walls or room lights. Airlocks remain full edits.
      if (opts && opts.staticBakeUnchanged) patch.staticBakeUnchanged = true;
      subs.forEach(fn => { try { fn(patch); } catch (e) { /* a listener must never break a mutation */ } });
      return patch;
    }

    /* A SEALING AIRLOCK MOVES A WHOLE ROOM'S DOORWAYS (2026-10-13). A room holding a closed or jammed airlock has no
       boundary doors at all (projectGeometry), so placing, moving, pasting or removing one changes the walls along the
       room's whole edge — not just under the airlock. Its footprint alone left BUILD MODE's chunked bake showing the old
       doorways (~6.5k stale pixels sealing one room on the demo station); these edits now also name the rects of every
       room such an airlock stands, or stood, in. `spots` are airlock-shaped {t, door, x, y}; anything else is skipped. */
    function sealRoomRects(spots) {
      const out = [], seen = new Set();
      for (const s of spots) {
        if (!s || s.t !== 'airlock' || !doorSeals(s.door)) continue;
        const rid = roomAt(s.x, s.y);
        if (!rid || seen.has(rid) || !doc.rooms[rid]) continue;
        seen.add(rid);
        for (const r of doc.rooms[rid].rects) out.push({ x1: r.x1, y1: r.y1, x2: r.x2, y2: r.y2 });
      }
      return out;
    }
    const roomRectsAt = (x, y) => { const rid = roomAt(x, y), rm = rid && doc.rooms[rid]; return rm ? rm.rects.map(r => ({ x1: r.x1, y1: r.y1, x2: r.x2, y2: r.y2 })) : []; };

    /* ---------- mutations ---------- */
    function addRoom(opts) {
      const kind = ROOM_KINDS[opts.kind] ? opts.kind : 'hab';
      const rects = (opts.rects || (opts.rect ? [opts.rect] : [])).map(normRect);
      if (!rects.length) return fail('NO_RECT', 'nothing to place');
      const v = checkRects(rects, kind);
      if (!v.ok) return v;
      snapshot();
      const id = 'r' + newNid();
      const floorStyle = FLOOR_STYLES[opts.floorStyle] ? opts.floorStyle : ROOM_KINDS[kind].floor;
      // null = "inherit the kind default" — never write the default out, so a room built today
      // and a room built before the material axis existed serialize (and render) identically.
      const floorMat = FLOOR_MATERIALS[opts.floorMat] ? opts.floorMat : null;
      const label = ROOM_KINDS[kind].label, autoName = (n) => { const name = label + '-' + pad2(n); return Object.values(doc.rooms).some(r => r.name === name) ? autoName(n + 1) : name; };
      doc.rooms[id] = {
        id, kind, name: opts.name || autoName(doc.order.length + 1),
        rects, floorStyle, floorMat, wallStyle: null, wallMat: null, hullStyle: null, hullMat: null, tier: 0, floorPaint: {}
      };
      doc.order.push(id);
      if (!doc.meta.spawnRoomId && kind !== 'corridor') doc.meta.spawnRoomId = id;
      emit(rects);
      return { ok: true, id };
    }

    const placeHallway = opts => addRoom(Object.assign({}, opts, { kind: 'corridor' }));

    function removeRoom(id) {
      const rm = doc.rooms[id];
      if (!rm) return fail('NOT_FOUND', 'no such room');
      // "delete", not "reclaim" — the REFIT tool this message answers is labelled DELETE (build.js)
      if (id === doc.meta.spawnRoomId) return fail('SPAWN_ROOM', 'the main room can’t be deleted');
      snapshot();
      const dirty = rm.rects.slice();
      delete doc.rooms[id];
      doc.order = doc.order.filter(x => x !== id);
      // Remove the deck and its supported contents in one undo snapshot.
      // A straddling prop loses support too; neighboring-room contents stay intact.
      doc.props = doc.props.filter(p => {
        const f = propFootprint(p);
        if (!rm.rects.some(r => rectsHit(f, r))) return true;
        dirty.push(f); return false;
      });
      for (const key of Object.keys(doc.belts)) {
        const [x, y] = key.split(',').map(Number);
        if (rm.rects.some(r => x >= r.x1 && x <= r.x2 && y >= r.y1 && y <= r.y2)) delete doc.belts[key];
      }
      pruneSendTo();
      emit(dirty);
      return { ok: true };
    }

    /* RESIZE A ROOM (2026-09-30, the agent's REFIT access): one rect for its whole footprint, grown or shrunk where it
       stands. Everything on it must still stand on it — a prop or belt the new edges would leave off the deck refuses the
       whole resize, all-or-nothing — and the new footprint passes the same checks as a new room (size, no overlap, the
       span). Per-tile paint outside it goes. One undo slot. */
    function resizeRoom(id, rect) {
      const rm = doc.rooms[id];
      if (!rm) return fail('NOT_FOUND', 'no such room');
      const nr = normRect(rect || {});
      const v = checkRects([nr], rm.kind, id, true);
      if (!v.ok) return v;
      const inOld = (x, y) => rm.rects.some(r => x >= r.x1 && x <= r.x2 && y >= r.y1 && y <= r.y2);
      const inNew = (x, y) => x >= nr.x1 && x <= nr.x2 && y >= nr.y1 && y <= nr.y2;
      for (const p of doc.props) {
        const fp = propFootprint(p);
        for (let y = fp.y1; y <= fp.y2; y++) for (let x = fp.x1; x <= fp.x2; x++)
          if (inOld(x, y) && !inNew(x, y)) return fail('CUTS_CONTENTS', aPiece(p.t) + ' would be left off the floor');
      }
      for (const k of Object.keys(doc.belts)) { const q = k.split(','), x = +q[0], y = +q[1]; if (inOld(x, y) && !inNew(x, y)) return fail('CUTS_CONTENTS', 'a belt would be left off the floor'); }
      // Retain the resize-only rule for other wall art.
      for (const p of doc.props) if (!screenWidth(p.t) && ruleOf(p.t).mount === 'wall') {
        for (let x = p.x; x < p.x + (p.w || 1); x++) if (!roomAt(x, p.y - 1) && inNew(x, p.y - 1))
          return fail('LOSES_WALL', aPiece(p.t) + ' hangs on the wall there: it would be left in mid-floor — move it first');
      }
      snapshot();
      const before = rm.rects.slice();
      rm.rects = [nr];
      if (rm.floorPaint) for (const k of Object.keys(rm.floorPaint)) { const q = k.split(','); if (!inNew(+q[0], +q[1])) delete rm.floorPaint[k]; }
      emit(before.concat([nr]));
      return { ok: true };
    }
    // a room's TYPE (the TYPE palette's kind: HAB, BRIDGE, LAB, FOUNDRY, QUARTERS, STORAGE) after it is built; never to or from a corridor
    function setRoomKind(id, kind) {
      const rm = doc.rooms[id];
      if (!rm) return fail('NOT_FOUND', 'no such room');
      if (!ROOM_KINDS[kind] || kind === 'corridor' || rm.kind === 'corridor') return fail('BAD_KIND', 'unknown room type');
      if (rm.kind === kind) return { ok: true };
      snapshot();
      rm.kind = kind;
      emit(rm.rects.slice());
      return { ok: true };
    }

    function moveWorkstations(id, dx, dy) {
      if (Array.isArray(doc.meta.workflows)) for(const row of doc.meta.workflows)
        if(row?.room===id && row.layout?.v===1 && Number.isSafeInteger(row.layout.x) && Number.isSafeInteger(row.layout.y)) {
          row.layout.x+=dx; row.layout.y+=dy;
        }
    }
    function moveRoom(id, dTx, dTy) {
      const rm = doc.rooms[id];
      if (!rm) return fail('NOT_FOUND', 'no such room');
      if (!dTx && !dTy) return { ok: true };
      const moved = rm.rects.map(r => ({ x1: r.x1 + dTx, y1: r.y1 + dTy, x2: r.x2 + dTx, y2: r.y2 + dTy }));
      const v = checkRects(moved, rm.kind, id);
      if (!v.ok) return v;
      // Carry whole props and belt tiles together. A straddler stays put and can veto the landing.
      const inRoom = (x, y) => { for (const r of rm.rects) if (x >= r.x1 && x <= r.x2 && y >= r.y1 && y <= r.y2) return true; return false; };
      const wholly = f => { for (let y = f.y1; y <= f.y2; y++) for (let x = f.x1; x <= f.x2; x++) if (!inRoom(x, y)) return false; return true; };
      const riders = doc.props.filter(p => wholly(propFootprint(p)));
      const riding = new Set(riders.map(p => p.id));
      const hits = (a, b) => a.x1 <= b.x2 && a.x2 >= b.x1 && a.y1 <= b.y2 && a.y2 >= b.y1;
      const stayers = doc.props.filter(p => !riding.has(p.id));
      for (const p of riders) {
        const f = propFootprint(p);
        const nf = { x1: f.x1 + dTx, y1: f.y1 + dTy, x2: f.x2 + dTx, y2: f.y2 + dTy };
        for (const q of stayers) if (hits(nf, propFootprint(q))) return fail('OVERLAP', 'a machine straddling the edge is in the way');
      }
      const beltRiders = Object.keys(doc.belts).filter(k => { const p = k.split(','); return inRoom(+p[0], +p[1]); });
      for (const k of beltRiders) {
        const p = k.split(','), t = { x1: +p[0] + dTx, y1: +p[1] + dTy, x2: +p[0] + dTx, y2: +p[1] + dTy };
        for (const q of stayers) if (q.block !== false && hits(t, propFootprint(q))) return fail('OVERLAP', 'a machine straddling the edge is in the way');
      }
      snapshot();
      const before = rm.rects.slice();
      rm.rects = moved; moveWorkstations(id,dTx,dTy);
      if (rm.floorPaint && Object.keys(rm.floorPaint).length) {
        const np = {};
        for (const k in rm.floorPaint) { const p = k.split(',').map(Number); np[(p[0] + dTx) + ',' + (p[1] + dTy)] = rm.floorPaint[k]; }
        rm.floorPaint = np;
      }
      for (const p of riders) { p.x += dTx; p.y += dTy; }
      if (beltRiders.length) {
        const ride = new Set(beltRiders), nb = {};
        for (const k in doc.belts) {
          if (!ride.has(k)) { nb[k] = doc.belts[k]; continue; }
          const p = k.split(',');
          nb[beltKey(+p[0] + dTx, +p[1] + dTy)] = doc.belts[k];
        }
        doc.belts = nb;
      }
      emit(before.concat(moved));
      return { ok: true };
    }

    // A group move checks only the final floor plan and applies as one undo slot.
    function moveRooms(moves) {
      const list = (Array.isArray(moves) ? moves : []).filter(m => m && doc.rooms[m.id] && (Math.round(+m.dx || 0) || Math.round(+m.dy || 0)));
      if (!list.length) return { ok: true, moved: 0 };
      if (new Set(list.map(m => m.id)).size !== list.length) return fail('BAD_MOVE', 'a room is moved twice');
      const plans = list.map(m => {
        const rm = doc.rooms[m.id], dx = Math.round(+m.dx || 0), dy = Math.round(+m.dy || 0);
        const inRoom = (x, y) => rm.rects.some(r => x >= r.x1 && x <= r.x2 && y >= r.y1 && y <= r.y2);
        const wholly = f => { for (let y = f.y1; y <= f.y2; y++) for (let x = f.x1; x <= f.x2; x++) if (!inRoom(x, y)) return false; return true; };
        return { rm, dx, dy, rects: rm.rects.map(r => ({ x1: r.x1 + dx, y1: r.y1 + dy, x2: r.x2 + dx, y2: r.y2 + dy })),
          riders: doc.props.filter(p => wholly(propFootprint(p))), belts: Object.keys(doc.belts).filter(k => { const p = k.split(','); return inRoom(+p[0], +p[1]); }) };
      });
      const hits = (a, b) => a.x1 <= b.x2 && a.x2 >= b.x1 && a.y1 <= b.y2 && a.y2 >= b.y1;
      // a piece across an open join (a bench straddling two flush rooms) rides when every tile of it is in rooms moving by
      // the same step
      const rode = new Set(); for (const pl of plans) for (const p of pl.riders) rode.add(p.id);
      for (const p of doc.props) {
        if (rode.has(p.id)) continue;
        const f = propFootprint(p); let step = null, ok = true;
        for (let y = f.y1; y <= f.y2 && ok; y++) for (let x = f.x1; x <= f.x2 && ok; x++) {
          const pl = plans.find(q => q.rm.rects.some(r => x >= r.x1 && x <= r.x2 && y >= r.y1 && y <= r.y2));
          if (!pl || (step && (step.dx !== pl.dx || step.dy !== pl.dy))) ok = false; else if (!step) step = pl;
        }
        if (ok && step) { step.riders.push(p); rode.add(p.id); }
      }
      const finalOf = new Map(plans.map(pl => [pl.rm.id, pl.rects]));
      const all = Object.keys(doc.rooms).map(id => ({ id, rm: doc.rooms[id], rects: finalOf.get(id) || doc.rooms[id].rects }));
      // the span of the station as it will stand
      let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
      for (const z of all) for (const r of z.rects) { mnx = Math.min(mnx, r.x1); mny = Math.min(mny, r.y1); mxx = Math.max(mxx, r.x2); mxy = Math.max(mxy, r.y2); }
      if (mxx - mnx + 1 > MAX_SPAN || mxy - mny + 1 > MAX_SPAN) return fail('TOO_FAR', 'too far from the station');
      // no moved room lands on another room (moved or not)
      for (const pl of plans) for (const z of all) if (z.id !== pl.rm.id && pl.rects.some(r => z.rects.some(q => hits(r, q)))) return fail('OVERLAP', (pl.rm.name || pl.rm.id) + ' would overlap ' + (z.rm.name || z.id));
      const lost = displayWallLoss(plans.flatMap(pl => pl.rects), plans);
      if (lost) return lost;
      const riding = new Set(), beltOf = new Map();
      for (const pl of plans) { for (const p of pl.riders) riding.add(p.id); for (const k of pl.belts) beltOf.set(k, pl); }
      for (const pl of plans) {
        for (const p of doc.props) if (!riding.has(p.id) && pl.rects.some(r => hits(r, propFootprint(p)))) return fail('OVERLAP', 'a piece at (' + p.x + ', ' + p.y + ') is in the way of ' + (pl.rm.name || pl.rm.id));
        for (const k in doc.belts) { if (beltOf.has(k)) continue; const p = k.split(','), t = { x1: +p[0], y1: +p[1], x2: +p[0], y2: +p[1] }; if (pl.rects.some(r => hits(r, t))) return fail('OVERLAP', 'a belt at (' + p[0] + ', ' + p[1] + ') is in the way of ' + (pl.rm.name || pl.rm.id)); }
      }
      snapshot();
      const dirty = [];
      for (const pl of plans) {
        dirty.push(...pl.rm.rects, ...pl.rects);
        pl.rm.rects = pl.rects; moveWorkstations(pl.rm.id,pl.dx,pl.dy);
        if (pl.rm.floorPaint && Object.keys(pl.rm.floorPaint).length) {
          const np = {};
          for (const k in pl.rm.floorPaint) { const p = k.split(',').map(Number); np[(p[0] + pl.dx) + ',' + (p[1] + pl.dy)] = pl.rm.floorPaint[k]; }
          pl.rm.floorPaint = np;
        }
        for (const p of pl.riders) { p.x += pl.dx; p.y += pl.dy; }
      }
      if (beltOf.size) {
        const nb = {};
        for (const k in doc.belts) { const pl = beltOf.get(k); if (!pl) { nb[k] = doc.belts[k]; continue; } const p = k.split(','); nb[beltKey(+p[0] + pl.dx, +p[1] + pl.dy)] = doc.belts[k]; }
        doc.belts = nb;
      }
      emit(dirty);
      return { ok: true, moved: plans.length };
    }

    function setFloor(id, styleId) {
      const rm = doc.rooms[id];
      if (!rm) return fail('NOT_FOUND', 'no such room');
      if (!FLOOR_STYLES[styleId]) return fail('BAD_STYLE', 'unknown floor');
      if (rm.floorStyle === styleId && !Object.keys(rm.floorPaint || {}).length) return { ok: true };
      snapshot();
      rm.floorStyle = styleId;
      rm.floorPaint = {};   // a whole-room repaint clears per-tile overrides
      emit(rm.rects.slice());
      return { ok: true };
    }

    /* the MATERIAL axis. Picking the room-kind's own default normalizes back to null so the
       serialized doc never carries a redundant value (and an old save round-trips unchanged). */
    function setMaterial(id, matId) {
      const rm = doc.rooms[id];
      if (!rm) return fail('NOT_FOUND', 'no such room');
      if (!FLOOR_MATERIALS[matId]) return fail('BAD_MAT', 'unknown deck material');
      const kindMat = (ROOM_KINDS[rm.kind] && ROOM_KINDS[rm.kind].mat) || 'plate';
      const next = matId === kindMat ? null : matId;
      if ((rm.floorMat || null) === next) return { ok: true };   // no-op: don't burn an undo slot
      snapshot();
      rm.floorMat = next;
      emit(rm.rects.slice());
      return { ok: true };
    }

    /* lay a whole deck — hue AND material — in ONE undo slot. This is what the REFIT SURFACE tool
       commits on a room click, so "undo" reverses the deck the Commander saw laid, not half of it.
       Either field may be omitted to leave that axis alone. */
    function setDeck(id, opts) {
      const rm = doc.rooms[id];
      if (!rm) return fail('NOT_FOUND', 'no such room');
      const o = opts || {};
      const styleId = o.style == null ? null : o.style;
      const matId = o.mat == null ? null : o.mat;
      if (styleId != null && !FLOOR_STYLES[styleId]) return fail('BAD_STYLE', 'unknown floor');
      if (matId != null && !FLOOR_MATERIALS[matId]) return fail('BAD_MAT', 'unknown deck material');
      const kindMat = (ROOM_KINDS[rm.kind] && ROOM_KINDS[rm.kind].mat) || 'plate';
      const nextMat = matId == null ? (rm.floorMat || null) : (matId === kindMat ? null : matId);
      // a whole-room repaint also clears per-tile overrides, so having any is itself a change
      const styleChanges = styleId != null && (rm.floorStyle !== styleId || !!Object.keys(rm.floorPaint || {}).length);
      const matChanges = (rm.floorMat || null) !== nextMat;
      if (!styleChanges && !matChanges) return { ok: true };
      snapshot();
      if (styleId != null) { rm.floorStyle = styleId; rm.floorPaint = {}; }
      rm.floorMat = nextMat;
      emit(rm.rects.slice());
      return { ok: true };
    }

    // One undo slot for hue and finish. 'follow' resets the hue. Only an unset material defaults to Bulkhead.
    function setWalls(id, opts) {
      const rm = doc.rooms[id];
      if (!rm) return fail('NOT_FOUND', 'no such room');
      const o = opts || {};
      const wantStyle = o.style === 'follow' ? null : (o.style == null ? undefined : o.style);
      const wantMat = o.mat == null ? undefined : o.mat;
      if (wantStyle !== undefined && wantStyle !== null && !FLOOR_STYLES[wantStyle]) return fail('BAD_STYLE', 'unknown wall colour');
      if (wantMat !== undefined && !WALL_MATERIALS[wantMat]) return fail('BAD_MAT', 'unknown wall material');
      // picking the room's own floor hue IS "follow" — normalize so it never serializes redundantly
      const nextStyle = wantStyle === undefined ? (rm.wallStyle || null)
        : (wantStyle === rm.floorStyle ? null : wantStyle);
      const nextMat = wantMat === undefined ? (rm.wallMat || null) : wantMat;
      if ((rm.wallStyle || null) === nextStyle && (rm.wallMat || null) === nextMat) return { ok: true };
      snapshot();
      rm.wallStyle = nextStyle;
      rm.wallMat = nextMat;
      emit(rm.rects.slice());
      return { ok: true };
    }

    /* HULL — the exterior shell, third axis, same shape as setWalls: hue AND material in ONE undo
       slot. `{style: 'follow'}` clears back to the material's own default tone; `{style: null}` (or
       omitting it) leaves that axis alone. Picking `station` normalizes the material back to null so
       a doc that was never re-clad serializes exactly as it did before this axis existed. */
    function setFinish(id, action) {
      return finishes()?.edit(doc.rooms[id], action, snapshot, emit) || fail('BAD_FINISH', 'No finish available');
    }
    function setHull(id, opts) {
      const rm = doc.rooms[id];
      if (!rm) return fail('NOT_FOUND', 'no such room');
      const o = opts || {};
      const wantStyle = o.style === 'follow' ? null : (o.style == null ? undefined : o.style);
      const wantMat = o.mat == null ? undefined : o.mat;
      if (wantStyle !== undefined && wantStyle !== null && !FLOOR_STYLES[wantStyle]) return fail('BAD_STYLE', 'unknown hull colour');
      if (wantMat !== undefined && !HULL_MATERIALS[wantMat]) return fail('BAD_MAT', 'unknown hull material');
      const nextMat = wantMat === undefined ? (rm.hullMat || null) : (wantMat === 'station' ? null : wantMat);
      // picking the material's OWN suggested hue IS "follow" — normalize so it never serializes
      // redundantly (and so a later catalog re-tune reaches rooms that never chose a tone).
      const suggested = (HULL_MATERIALS[nextMat || 'station'] || {}).suggest || null;
      const nextStyle = wantStyle === undefined ? (rm.hullStyle || null)
        : (wantStyle === suggested ? null : wantStyle);
      if ((rm.hullStyle || null) === nextStyle && (rm.hullMat || null) === nextMat) return { ok: true };
      snapshot();
      rm.hullStyle = nextStyle;
      rm.hullMat = nextMat;
      // The skirt groups all rooms by skin. Re-cladding changes the entire composite.
      emit(rm.rects.slice(), { global: true });
      return { ok: true };
    }

    function paintTiles(id, tiles, styleId) {
      const rm = doc.rooms[id];
      if (!rm) return fail('NOT_FOUND', 'no such room');
      if (!FLOOR_STYLES[styleId]) return fail('BAD_STYLE', 'unknown floor');
      rm.floorPaint = rm.floorPaint || {};
      const writes = [];
      for (const t of tiles) {
        const k = t[0] + ',' + t[1];
        if (roomAt(t[0], t[1]) === id && rm.floorPaint[k] !== styleId) writes.push(k);
      }
      if (!writes.length) return { ok: true };   // a no-op must not consume an undo slot
      snapshot();
      for (const k of writes) rm.floorPaint[k] = styleId;
      emit(rm.rects.slice());
      return { ok: true };
    }

    // Floor paint is transparent to overlaps. Display bindings and mounts also work headlessly
    // without the catalog rules injected by the renderer.
    const ruleOf = (t) => (propRules && t) ? (propRules(t) || {}) : {}, pieceName = t => ruleOf(t).label || LABEL_OF[t] || String(t).toUpperCase().replace(/_/g, ' '), aPiece = t => (/^[AEIOU]/i.test(pieceName(t)) ? 'an ' : 'a ') + pieceName(t);   // the name the library shows, never the id
    const needsBackWall = t => ruleOf(t).mount === 'wall' || wallDisplay(t);
    // the single surface prop wholly covering `foot`, or null
    /* A host must WHOLLY contain `foot`, so it necessarily covers foot's top-left tile — the index
       list for that one tile is therefore a superset of every possible host, and walking it topmost-
       first picks the same prop the full reverse scan did (the restricted walk is a subsequence of
       the full one, and both take the first match). */
    function surfaceHostFor(foot, ignoreId) {
      const at = propsAtTile(foot.x1, foot.y1);
      if (!at) return null;
      for (let i = at.length - 1; i >= 0; i--) {
        const p = at[i];
        if (p.id === ignoreId) continue;
        if (!ruleOf(p.t).surface) continue;
        const f = propFootprint(p);
        if (foot.x1 >= f.x1 && foot.x2 <= f.x2 && foot.y1 >= f.y1 && foot.y2 <= f.y2) return p;
      }
      return null;
    }
    function workFloor() {
      if (!doc.meta?.workflows?.some?.(w=>w?.mode==='saved' && w.layout)) return null;
      return typeof WorkstationLayout !== 'undefined' ? WorkstationLayout : typeof require === 'function' ? require('./workstationlayout') : null;
    }
    const workSpace=(foot,type,id)=>workFloor()?.reserve(model,foot,type,id);
    function checkWorkResize(id, rects) {
      const verify=workFloor()?.guard(model);
      if(!verify) return null;
      const next=clone(doc); next.rooms[id].rects=rects;
      return verify(makeStation(next));
    }
    const guardFloor=fn=>(...args)=>!batchDepth && workFloor() ? transact(()=>fn(...args)) : fn(...args);
    function checkProp(foot, ignoreId, type, ignoreSet) {
      if (foot.x2 < foot.x1 || foot.y2 < foot.y1) return fail('NO_RECT', 'nothing to place');
      for (let y = foot.y1; y <= foot.y2; y++) for (let x = foot.x1; x <= foot.x2; x++) {
        if (!roomAt(x, y)) return fail('OFF_DECK', 'must sit on a deck');
      }
      const rule = ruleOf(type), width = screenWidth(type);
      if (width) {
        if (foot.x2-foot.x1+1 !== width || foot.y1 !== foot.y2) return fail('NO_RECT', 'wrong size for this display');
        const id = roomAt(foot.x1,foot.y1), corridor = (x,y) => roomById(roomAt(x,y))?.kind === 'corridor';
        const clearDoor = () => fail('DOORWAY', 'leave the doorway clear');
        if (corridor(foot.x1,foot.y1) || corridor(foot.x1-1,foot.y1) || corridor(foot.x2+1,foot.y1)) return clearDoor();
        for (let x=foot.x1; x<=foot.x2; x++) {
          if (roomAt(x,foot.y1) !== id || corridor(x,foot.y1+1) || (type==='app_display_stand' && corridor(x,foot.y1-1))) return clearDoor();
          if (beltAt(x,foot.y1)) return fail('OVERLAP', 'a conveyor runs here');
        }
      }
      let host = null;
      // This camera only shows the north wall. Every mounted tile needs a clear north edge.
      if (needsBackWall(type)) {
        for (let x = foot.x1; x <= foot.x2; x++) {
          if (roomAt(x, foot.y1 - 1)) return fail('NEEDS_WALL', 'must hang on a wall — put it against the top edge of a room');
        }
      }
      if (rule.mount === 'surface') {
        host = surfaceHostFor(foot, ignoreId);
        if (!host) return fail('NEEDS_SURFACE', 'must stand on a table');
      } else if (rule.stack) {
        host = surfaceHostFor(foot, ignoreId);   // optional: on a table if there is one, else plain deck
      }
      // Flat decals can sit beneath objects. Screens still own their tiles.
      if (!rule.flat || rule.screenSpace) {
        for (let y = foot.y1; y <= foot.y2; y++) {
          for (let x = foot.x1; x <= foot.x2; x++) {
            const at = propsAtTile(x, y);
            if (!at) continue;
            for (const p of at) {
              if (p.id === ignoreId || (ignoreSet && ignoreSet.has(p.id))) continue;
              if (host && p.id === host.id) continue;         // its own table is not an obstacle
              if (rule.screenSpace && !screenWidth(p.t)) continue;
              if (ruleOf(p.t).flat && !(width && ruleOf(p.t).screenSpace)) continue;                 // standing ON a rug is the point of a rug
              return fail('OVERLAP', 'overlaps a prop');
            }
          }
        }
      }
      return workSpace(foot,type,ignoreId) || { ok: true, host: host ? host.id : null };
    }
    const canPlaceProp = (t, x, y, w, h, ignoreId, ignoreSet) =>
      checkProp({ x1: x, y1: y, x2: x + (w || 1) - 1, y2: y + (h || 1) - 1 }, ignoreId, t, ignoreSet);

    function addProp(opts) {
      const t = String(opts.t || '').trim();
      if (!t) return fail('NO_TYPE', 'no prop type');
      const w = Math.max(1, opts.w | 0 || 1), h = Math.max(1, opts.h | 0 || 1);
      const x = opts.x | 0, y = opts.y | 0;
      const v = checkProp({ x1: x, y1: y, x2: x + w - 1, y2: y + h - 1 }, null, t);
      if (!v.ok) return v;
      const screen = screenWidth(t);
      if (screen && (opts.appId != null || opts.appCreatedAt != null) && !validApp(opts.appId, opts.appCreatedAt)) return fail('BAD_APP', 'choose an app from Apps');
      snapshot();
      const id = 'p' + newNid();
      // block defaults true; the caller (builder) passes the catalog's blocks flag. Wall murals /
      // floor rugs pass block:false so agents walk over/along them (they're flat decor, not obstacles).
      const prop = { id, t, x, y, w, h };
      if (t !== 'app_display_stand' && (opts.block === false || screen)) prop.block = false;
      if (screen && opts.appId) { prop.appId = opts.appId; prop.appCreatedAt = opts.appCreatedAt; }
      if (!screen && typeof opts.agentId === 'string' && opts.agentId) prop.agentId = opts.agentId;   // a BAY binds a belt endpoint to an agent
      if (t === 'bay' && typeof opts.deskId === 'string' && propById(opts.deskId)) prop.deskId = opts.deskId;
      if (t === 'bay' && !prop.deskId && opts.onboard === true) prop.onboard = true;
      const r0 = cleanRot(opts.r); if (r0) prop.r = r0;    // orientation: omitted when facing south (the default)
      if (opts.m) prop.m = 1;                              // mirrored handedness
      applyJunctionCfg(prop, opts);   // a FILTER/MERGER carries its routes/def/bufferSize (inert on other props)
      if (cleanDoor(opts.door)) prop.door = opts.door;   // an AIRLOCK carries its seal state (inert on other props)
      mintIntakeLine(prop, doc.props);
      doc.props.push(prop);
      emit([{ x1: x, y1: y, x2: x + w - 1, y2: y + h - 1 }].concat(sealRoomRects([prop])), { staticBakeUnchanged: t !== 'airlock' });
      return { ok: true, id };
    }
    /* turn a PLACED prop a quarter turn (default clockwise). Whether a turn RESIZES the prop is the
       renderer's knowledge, not the model's — a floor decal and a table genuinely re-tile (their
       footprint IS their picture), while an upright cabinet keeps its box (its second tile is
       vertical drawing room, not depth). So the caller passes the effective box it wants; omitted,
       the footprint is left alone. A turn that re-tiles can genuinely FAIL — turning a 3x1 table
       with a wall one tile north of it has nowhere to go — and the caller shows that reason rather
       than silently clipping. Snapshot-based like every other mutation, so UNDO restores the facing. */
    function rotateProp(id, turns, box) {
      const p = propById(id);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      if (deskMate(p)) return fail('DOCKED', 'Remove the conveyor port before turning the workstation.');
      const t = cleanRot(turns == null ? 1 : turns);
      if (!t) return { ok: true };                       // a full turn is a no-op: don't burn an undo slot
      const nw = Math.max(1, (box && box.w | 0) || p.w), nh = Math.max(1, (box && box.h | 0) || p.h);
      if (nw !== p.w || nh !== p.h) {
        const v = checkProp({ x1: p.x, y1: p.y, x2: p.x + nw - 1, y2: p.y + nh - 1 }, id, p.t);
        if (!v.ok) return v;
      }
      snapshot();
      const before = propFootprint(p);
      const nr = cleanRot((p.r | 0) + t);
      p.w = nw; p.h = nh;
      if (nr) p.r = nr; else delete p.r;                 // back to south = back to the default shape on disk
      emit([before, propFootprint(p)], { staticBakeUnchanged: p.t !== 'airlock' });
      return { ok: true, r: nr };
    }
    /* set a PLACED prop's facing outright (the builder walks the prop's OWN honest facing list, so it
       computes the next facing and hands it here rather than blind-adding 1). */
    function faceProp(id, r, box) {
      const p = propById(id);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      return rotateProp(id, cleanRot(cleanRot(r) - (p.r | 0)), box);
    }
    /* flip a PLACED prop's handedness. Never changes the footprint, so unlike a turn it cannot fail. */
    function mirrorProp(id) {
      const p = propById(id);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      snapshot();
      if (p.m) delete p.m; else p.m = 1;
      emit([propFootprint(p)], { staticBakeUnchanged: p.t !== 'airlock' });
      return { ok: true, m: p.m ? 1 : 0 };
    }
    function removeProp(id) {
      const i = doc.props.findIndex(p => p.id === id);
      if (i < 0) return fail('NOT_FOUND', 'no such prop');
      snapshot();
      const p = doc.props[i], paired = deskMate(p);
      if (paired && paired.deskId) delete paired.deskId;
      doc.props.splice(i, 1);
      if (p.t === 'intake') pruneSendTo();   // an OUTBOX that sent work to this INBOX now sends it nowhere (one undo with the delete)
      emit([propFootprint(p)].concat(sealRoomRects([p])), { staticBakeUnchanged: p.t !== 'airlock' });
      return { ok: true };
    }
    // A move keeps the route, not merely the visible pieces. Check the compiler with temporary
    // crew on empty bays as well: an unsafe floor must not wait until hiring to reveal its cycle.
    function moveRouting() {
      const routing = routingSummary(doc.props.filter(p => p.t === 'bay').map(p => p.id));
      sendMemo.k = null;
      const g = sendGraph();
      return { routing, lines: g ? g.comps.map(c => c.props.slice().sort().join(',')).sort() : null };
    }
    /* `lost` = the moved machine's own links its belts could not re-lay (relayLinksOf). The refusal names the real cause (wave 2,
       worldmodel-09): a connection that appeared, or one of ANOTHER machine's that broke, is the route changing (WOULD_REWIRE — e.g.
       dropped onto another line's belt); only its own belts lost is ITS BELT CAN'T FOLLOW HERE (LINK_LOST); else the compiled route */
    function moveRouteRefusal(before, links, lost) {
      const after = moveRouting(), now = currentLinks() || [];
      const pair = l => l.from.prop + '>' + l.to.prop;
      const expected = new Set(links.map(pair)), gone = new Set((lost || []).map(l => l.from + '>' + l.to));
      const rewire = () => sendFail('WOULD_REWIRE', 'Moving here would change which machines receive the work. Choose clear floor where the same belts can follow.', 'THIS MOVE WOULD CHANGE THE ROUTE');
      if (now.some(l => !expected.has(pair(l))) || links.some(l => !gone.has(pair(l)) && !now.some(n => pair(n) === pair(l)))) return rewire();
      if (lost && lost.length) return Object.assign(sendFail('LINK_LOST', 'Its belt finds no clear route from there. Move it where the belt can follow, or take the belt up first.', 'ITS BELT CAN’T FOLLOW HERE'), { lost });
      if (before && JSON.stringify(before) !== JSON.stringify(after)) return rewire();
      return null;
    }
    const moveMemo = { k: null, v: null };
    /* the route BEFORE a move is the same for every tile of one drag: compiled once per edit on the live floor and handed to
       each probe copy (final floor lane M13 — a drag on a big station compiled it twice per tile crossed, 60-170 ms each) */
    const routeMemo = { k: null, v: null };
    function liveMoveRouting() { if (routeMemo.k !== seq) { routeMemo.v = moveRouting(); routeMemo.k = seq; } return routeMemo.v; }
    function canMoveProps(ids, dx, dy) {
      const k = JSON.stringify([seq, ids, dx, dy]);
      if (moveMemo.k !== k) {
        const conv = (ids || []).some(id => { const q = propById(id); return !!(q && CONNECTABLE[q.t]); });
        const probe = makeStation(clone(doc));
        moveMemo.v = probe.moveProps(ids, dx, dy, conv ? { routeBefore: liveMoveRouting() } : null); moveMemo.k = k;
      }
      return clone(moveMemo.v);
    }
    function canMoveProp(id, x, y) {
      const p = propById(id);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      const k = JSON.stringify([seq, id, x, y]);
      if (moveMemo.k !== k) {
        const probe = makeStation(clone(doc));
        moveMemo.v = probe.moveProp(id, x - p.x, y - p.y, CONNECTABLE[p.t] ? { routeBefore: liveMoveRouting() } : null); moveMemo.k = k;
      }
      return clone(moveMemo.v);
    }
    // the plan and palette the station was laid out in, so what is added later can follow them. Advice to the builder: nothing on the floor reads it
    function setStationPlan(v) { doc.meta.stationPlan = v ? clone(v) : undefined; if (!v) delete doc.meta.stationPlan; return { ok: true }; }
    // A docked desk and port travel together. A hand-drawn adjacent BAY has no deskId.
    function deskMate(p) {
      if (!p || !p.agentId || p.r || p.w !== 2 || p.h !== 1) return null;
      const port = p.t === 'bay' ? p : /^(desk|desk2)$/.test(p.t) && doc.props.find(q => q.deskId === p.id);
      const desk = port && port.deskId && propById(port.deskId);
      if (!desk || !/^(desk|desk2)$/.test(desk.t) || port.t !== 'bay' || port.agentId !== desk.agentId ||
          port.r || desk.r || port.w !== 2 || desk.w !== 2 || port.h !== 1 || desk.h !== 1 ||
          port.x !== desk.x || port.y + 1 !== desk.y || roomAt(port.x, port.y) !== roomAt(desk.x, desk.y)) return null;
      return p === port ? desk : port;
    }
    function moveProp(id, dTx, dTy, o) {
      const p = propById(id);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      if (!dTx && !dTy) return { ok: true };
      if (deskMate(p)) return moveProps([id], dTx, dTy, o);
      const nx = p.x + dTx, ny = p.y + dTy;
      const v = checkProp({ x1: nx, y1: ny, x2: nx + p.w - 1, y2: ny + p.h - 1 }, id, p.t);
      if (!v.ok) return v;
      const linked = CONNECTABLE[p.t] && Array.isArray(currentLinks());
      const links = linked ? clone(currentLinks()) : [], route = linked ? ((o && o.routeBefore) || moveRouting()) : null;
      if (linked && isJunction(p) && links.some(l => l.from.prop !== id && l.to.prop !== id && (l.path || []).some(t => t.x === nx && t.y === ny)))
        return sendFail('ON_BELT', 'A junction cannot move onto another belt: it would take that line. Choose clear floor.', 'ANOTHER BELT RUNS HERE');
      return transact(() => {
      const before = propFootprint(p);
      if (!linked) {
        p.x = nx; p.y = ny;
        emit([before, propFootprint(p)].concat(sealRoomRects([Object.assign({}, p, { x: before.x1, y: before.y1 }), p])), { staticBakeUnchanged: p.t !== 'airlock' });
        return { ok: true };
      }
      // A LINKED MACHINE'S BELTS FOLLOW IT (conveyor-links phase B): each link to another machine is lifted and re-laid
      // from its new spot, keeping its id and ports. One that finds no route refuses the move IN ITS OWN WORDS (wave 2,
      // worldmodel-09 — it read "would change which machines receive the work"), unless the move also rewires another
      // machine's connections (moveRouteRefusal decides which); the transact puts everything back either way
      const r = relayLinksOf(p, () => { p.x = nx; p.y = ny; });
      // (set down ON another machine's belt, the move takes that line — the route changing is the cause, whatever its own belts do)
      const onOther = links.some(l => l.from.prop !== id && l.to.prop !== id && (l.path || []).some(q => q.x >= nx && q.x < nx + p.w && q.y >= ny && q.y < ny + p.h));
      const no = moveRouteRefusal(route, links, onOther ? null : r.lost); if (no) return no;
      emit([before, propFootprint(p)].concat(r.dirty), { staticBakeUnchanged: true });
      return { ok: true, relaid: r.relaid, lost: r.lost };   // (lost is always empty here now: a lost link refused above)
      }, 'MOVE');
    }
    // Lift links once and validate the group as a rigid whole. Reconnect after every member has moved.
    function moveProps(ids, dTx, dTy, o) {
      const group = new Set(ids || []);
      for (const id of group) { const mate = deskMate(propById(id)); if (mate) group.add(mate.id); }
      const ps = Array.from(group).map(propById).filter(Boolean);
      if (!ps.length) return fail('NOT_FOUND', 'no such prop');
      if (!dTx && !dTy) return { ok: true };
      // the route can only change when a conveyor piece moves (the links and the compiler read LINK_MACHINES and belts only):
      // a group of plants and lamps never pays for a compile (final floor lane M13)
      const conv = ps.some(q => CONNECTABLE[q.t]);
      const linksBefore = conv ? clone(currentLinks() || []) : null, routeBefore = conv ? ((o && o.routeBefore) || moveRouting()) : null;
      return transact(() => {
        const set = new Set(ps.map(q => q.id)), dirty = ps.map(propFootprint);
        const L = Array.isArray(doc.links) ? doc.links : [];
        const mine = L.filter(l => l && l.from && l.to && l.from.prop != null && l.to.prop != null && l.from.prop !== l.to.prop && (set.has(l.from.prop) || set.has(l.to.prop)));
        const others = L.filter(l => mine.indexOf(l) < 0), keepTile = new Set(), cell = (x, y) => ({ x1: x, y1: y, x2: x, y2: y });
        for (const l of others) for (const t of (l.path || [])) keepTile.add(beltKey(t.x, t.y));
        for (const q of ps) if (isJunction(q) && keepTile.has(beltKey(q.x + dTx, q.y + dTy)))
          return sendFail('ON_BELT', 'A junction cannot move onto another belt: it would take that line. Choose clear floor.', 'ANOTHER BELT RUNS HERE');
        for (const l of mine) for (const t of (l.path || [])) { const k = beltKey(t.x, t.y); if (!keepTile.has(k) && doc.belts[k]) { delete doc.belts[k]; dirty.push(cell(t.x, t.y)); } }
        for (const q of ps) if (isJunction(q) && mine.some(l => l.from.prop === q.id || l.to.prop === q.id)) { const k = beltKey(q.x, q.y); if (!keepTile.has(k) && doc.belts[k]) { delete doc.belts[k]; dirty.push(cell(q.x, q.y)); } }
        if (Array.isArray(doc.links)) doc.links = others;
        for (const q of ps) { q.x += dTx; q.y += dTy; }
        dropRoomIdx();
        for (const q of ps) {
          if (q.deskId && set.has(q.deskId) && roomAt(q.x, q.y) !== roomAt(q.x, q.y + 1)) return fail('DOCKED', 'Keep the whole workstation in one room.');
          const v = checkProp(propFootprint(q), q.id, q.t, set);
          if (!v.ok) return Object.assign({}, v, { prop: q.id });
          dirty.push(propFootprint(q));
        }
        const { relaid, lost, ends } = layAgain(mine, dirty);
        if (lost.length) return { ok: false, error: 'LINK_LOST', msg: 'moving these together would take up a belt link — move those machines one at a time (their belts follow)', lost };
        for (const id of ends) { const J = propById(id); if (J && isJunction(J)) syncJunctionCfg(J); }
        if (conv) { const no = moveRouteRefusal(routeBefore, linksBefore); if (no) return no; }
        emit(dirty.concat(sealRoomRects(ps.flatMap(q => [q, Object.assign({}, q, { x: q.x - dTx, y: q.y - dTy })]))), { staticBakeUnchanged: !ps.some(q => q.t === 'airlock') });
        return { ok: true, relaid };
      });
    }
    /* lay lifted links again. A belt that leaves by a side can take the tile the next one needs: when one is lost or goes far round, all
       are laid from the nearest tiles too (corners included, `anyStart`) and the floor with fewer lost, else clearly fewer tiles, stays. */
    function layAgain(mine, dirty) {
      const belts = Object.assign({}, doc.belts), links = doc.links, far = (A, B, n) => n > Math.abs(A.x - B.x) + Math.abs(A.y - B.y) + 4;
      const lay = anyStart => { const out = { relaid: [], lost: [], ends: new Set(), tiles: 0, far: false };
        for (const k in doc.belts) if (!(k in belts)) delete doc.belts[k]; Object.assign(doc.belts, belts); doc.links = links;
        for (const l of mine) {
          const A = propById(l.from.prop), B = propById(l.to.prop), r = (A && B) ? planBelt(A, B, true, { anyLength: true, anyStart }) : fail('NOT_FOUND', 'no such prop');
          if (!r.ok) { out.lost.push({ id: l.id, from: l.from.prop, to: l.to.prop, msg: r.msg }); continue; }
          for (const d of layBelt(A, B, r, true, l)) dirty.push(d);
          out.relaid.push(l.id); out.ends.add(A.id); out.ends.add(B.id); out.tiles += r.path.length; out.far = out.far || far(A, B, r.path.length); } return out; };
      const side = lay(false); if (!side.lost.length && !side.far) return side;
      const near = lay(true); return near.lost.length < side.lost.length || (near.lost.length === side.lost.length && near.tiles + mine.length < side.tiles) ? near : lay(false);
    }
    /* lift every link between machine p and another machine (the belt tiles no other link rides), run `mutate` (the move),
       then lay each one again with the connect planner — same two machines, same id, same ports. A junction's own tile
       moves with it. Junctions at either end then take their compass config from the re-laid lanes (syncJunctionCfg), so
       a FILTER's CODE lane is still its CODE lane whichever side it now leaves from. No snapshot, no emit. */
    function relayLinksOf(p, mutate) {
      const L = Array.isArray(doc.links) ? doc.links : [];
      const touches = l => l && l.from && l.to && (l.from.prop === p.id || l.to.prop === p.id);
      const mine = L.filter(l => touches(l) && l.from.prop != null && l.to.prop != null && l.from.prop !== l.to.prop);
      const others = L.filter(l => mine.indexOf(l) < 0);
      const keepTile = new Set();
      for (const l of others) for (const t of (l.path || [])) keepTile.add(beltKey(t.x, t.y));
      const dirty = [], cell = (x, y) => ({ x1: x, y1: y, x2: x, y2: y });
      for (const l of mine) for (const t of l.path) { const k = beltKey(t.x, t.y); if (!keepTile.has(k) && doc.belts[k]) { delete doc.belts[k]; dirty.push(cell(t.x, t.y)); } }
      if (isJunction(p) && mine.length) { const k = beltKey(p.x, p.y); if (!keepTile.has(k) && doc.belts[k]) { delete doc.belts[k]; dirty.push(cell(p.x, p.y)); } }
      doc.links = others;
      mutate();
      const { relaid, lost, ends } = layAgain(mine, dirty);
      for (const id of ends) { const J = propById(id); if (J && isJunction(J)) syncJunctionCfg(J); }
      return { dirty, relaid, lost };
    }
    // the lane (compass dir) each of junction J's out-links leaves on — from its tile to the link's first belt (or, belt-less,
    // to the next junction) — paired with the link
    function junctionOutLanes(J) {
      const out = [], dirTo = (a, b) => (b.x > a.x ? 'E' : b.x < a.x ? 'W' : b.y > a.y ? 'S' : 'N');
      for (const l of (Array.isArray(doc.links) ? doc.links : [])) {
        if (!l || !l.from || l.from.prop !== J.id) continue;
        const nb = (l.path && l.path[0]) || (l.to && l.to.prop != null && propById(l.to.prop));
        if (nb && Math.abs(nb.x - J.x) + Math.abs(nb.y - J.y) === 1) out.push({ link: l, dir: dirTo(J, nb) });
      }
      return out;
    }
    /* a junction's compass config FROM its links (after its lanes moved): a FILTER routes each tag down the lane of the link
       carrying it and its default down the EVERYTHING ELSE link; a LOOP's done / esc are its done / esc links' lanes. Only
       what a link names is rewritten — config no link speaks for is left as it was. Keeps an older build (which reads the
       compass) and the panel reading the same routes the compiler does. */
    function syncJunctionCfg(J) {
      const lanes = junctionOutLanes(J);
      if (J.t === 'filter') {
        const named = lanes.filter(o => (Array.isArray(o.link.from.tags) && o.link.from.tags.length) || o.link.from.else);
        if (!named.length) return;
        const routes = {};
        for (const o of named) for (const tag of (o.link.from.tags || [])) if (!(tag in routes)) routes[tag] = o.dir;
        const def = (named.find(o => o.link.from.else) || {}).dir || null;
        if (Object.keys(routes).length) J.routes = routes; else delete J.routes;
        if (def) J.def = def; else if (named.some(o => o.link.from.else)) delete J.def;
      } else if (J.t === 'loop') {
        const done = lanes.find(o => o.link.from.port === 'done'), esc = lanes.find(o => o.link.from.port === 'esc');
        if (done) J.done = done.dir;
        if (esc) J.esc = esc.dir;
      }
    }
    /* ---------- belt mutations ----------
       A belt tile must sit on a deck and not on a blocking prop. Belts are 1×1, keyed by tile;
       setBelt overwrites the direction in place (re-laying over a belt just re-aims it). */
    function beltPlaceable(x, y) {
      if (!roomAt(x, y)) return fail('OFF_DECK', 'belts must sit on a deck');
      const pid = propAt(x, y);
      if (pid) { const p = propById(pid); if (p && (p.block !== false || screenWidth(p.t))) return fail('ON_PROP', 'a prop is in the way'); }
      return workSpace({x1:x,y1:y,x2:x,y2:y},'belt') || { ok: true };
    }
    function setBelt(x, y, dir) {
      x |= 0; y |= 0;
      if (!DIRS[dir]) return fail('BAD_DIR', 'bad belt direction');
      const v = beltPlaceable(x, y); if (!v.ok) return v;
      if (doc.belts[beltKey(x, y)] === dir) return { ok: true };   // no-op: don't burn an undo slot
      snapshot();
      doc.belts[beltKey(x, y)] = dir;
      emit([{ x1: x, y1: y, x2: x, y2: y }], { staticBakeUnchanged: true });   // belts are the conveyor's layer, never the deck bake
      return { ok: true };
    }
    function removeBelt(x, y) {
      const k = beltKey(x, y);
      if (!doc.belts[k]) return fail('NOT_FOUND', 'no belt here');
      snapshot();
      delete doc.belts[k];
      emit([{ x1: x | 0, y1: y | 0, x2: x | 0, y2: y | 0 }], { staticBakeUnchanged: true });
      return { ok: true };
    }
    // batch-remove a set of belt tiles in ONE undo slot (a RECLAIM drag clearing a whole run —
    // mirrors placeBeltRun's single-snapshot shape so one UNDO restores the lot). Tiles with no belt
    // are silently skipped; an all-empty request is a no-op fail so the caller can flag "no belts".
    function removeBelts(tiles) {
      const hit = (tiles || []).map(t => [t[0] | 0, t[1] | 0]).filter(([x, y]) => doc.belts[beltKey(x, y)]);
      if (!hit.length) return fail('NOT_FOUND', 'no belts here');
      snapshot();
      const dirty = [];
      for (const [x, y] of hit) { delete doc.belts[beltKey(x, y)]; dirty.push({ x1: x, y1: y, x2: x, y2: y }); }
      emit(dirty, { staticBakeUnchanged: true });
      return { ok: true, count: hit.length };
    }
    // the tiles of a straight run a→b as [x, y, dir]; dir = the dominant drag axis (drag east → E belts, etc.)
    function runTiles(a, b) {
      const ax = a.tx | 0, ay = a.ty | 0, dx = (b.tx | 0) - ax, dy = (b.ty | 0) - ay, horiz = Math.abs(dx) >= Math.abs(dy);
      const s = (horiz ? dx : dy) >= 0 ? 1 : -1, dir = horiz ? (s > 0 ? 'E' : 'W') : (s > 0 ? 'S' : 'N'), tiles = [];
      for (let i = 0; i <= Math.abs(horiz ? dx : dy); i++) tiles.push(horiz ? [ax + i * s, ay, dir] : [ax, ay + i * s, dir]);
      return tiles;
    }
    // may [x, y, dir] tiles be laid? Every tile is judged first, so a run is all-or-nothing (the ghost already tinted it) — and
    // never a belt out of an OUTBOX or into an INBOX (see HANDOFF_WORDS)
    function canLayTiles(tiles) {
      for (const [x, y] of tiles) { const v = beltPlaceable(x, y); if (!v.ok) return v; }
      return runHandoffRefusal(tiles) || { ok: true };
    }
    function layTiles(tiles) {
      const v = canLayTiles(tiles); if (!v.ok) return v;
      if (tiles.every(([x, y, d]) => doc.belts[beltKey(x, y)] === d)) return { ok: true };   // no-op: no undo slot burned
      snapshot();   // one undo slot for the whole run
      for (const [x, y, d] of tiles) doc.belts[beltKey(x, y)] = d;
      emit(tiles.map(([x, y]) => ({ x1: x, y1: y, x2: x, y2: y })), { staticBakeUnchanged: true });
      return { ok: true, dir: tiles[0][2], count: tiles.length };
    }
    const placeBeltRun = (a, b) => layTiles(runTiles(a, b)), canPlaceBeltRun = (a, b) => canLayTiles(runTiles(a, b));

    /* ---------- INSERT A STEP (workflow panel "+" on a belt, 2026-09-22) ----------
       insertBayBetween(fromId, toId, {role, w, h, block}) puts a NEW BAY on the line between two machines that
       one belt connects directly: the old lane is lifted, a bay is placed on clear deck near where that lane
       ran, and connectBelt lays from -> new -> to. ONE undo slot, all-or-nothing (transact). It REFUSES —
       nothing changes — when the lane is not a plain direct belt (it passes another machine, or merges with a
       lane from elsewhere), or when no nearby spot both fits a bay and lets both belts lay themselves. */
    function directLane(A, B) {
      const inFoot = (p, x, y) => x >= p.x && x < p.x + (p.w || 1) && y >= p.y && y < p.y + (p.h || 1);
      const ringSet = p => { const out = new Set(), w = p.w || 1, h = p.h || 1;
        for (let y = p.y - 1; y <= p.y + h; y++) for (let x = p.x - 1; x <= p.x + w; x++) if (!inFoot(p, x, y)) out.add(x + ',' + y);
        return out; };
      const aRing = ringSet(A), bRing = ringSet(B);
      const others = doc.props.filter(p => CONNECTABLE[p.t] && p.id !== A.id && p.id !== B.id);
      const touchesOther = (x, y) => others.some(p => inFoot(p, x, y) || ringSet(p).has(x + ',' + y));
      const feeders = (x, y) => { let n = 0; for (const d in DIRS) { const v = DIRS[d], nd = doc.belts[beltKey(x - v[0], y - v[1])]; if (nd === d) n++; } return n; };
      const heads = [];
      for (const k of aRing) { const p = k.split(','), x = +p[0], y = +p[1]; if (doc.belts[k] && !feeders(x, y)) heads.push({ x, y }); }
      let why = null;
      for (const h0 of heads) {
        const tiles = [], seen = new Set();
        let t = h0, reached = false, bad = null, mergeAt = -1;
        while (t && doc.belts[beltKey(t.x, t.y)] && !seen.has(beltKey(t.x, t.y))) {
          const k = beltKey(t.x, t.y); seen.add(k);
          /* ANOTHER BELT JOINS HERE (2026-09-27 audit B3). On a stamped REVISION LOOP the gate's return belt joins the
             INBOX lane just before the writer, so every insert between INBOX and WRITER — the natural place for a
             research step — was refused. The new BAY goes in BEFORE the join: only the lane's own segment up to the
             join is lifted, the shared part stays (it still carries the other belt's work to B), and the new bay is
             belted into B on a lane of its own. The walk carries on so PASSES and reaching B are still checked. */
          if (tiles.length && mergeAt < 0 && feeders(t.x, t.y) > 1) mergeAt = tiles.length;
          if (!aRing.has(k) && !bRing.has(k) && touchesOther(t.x, t.y)) { bad = 'PASSES'; break; }
          tiles.push({ x: t.x, y: t.y });
          if (bRing.has(k)) reached = true;
          const v = DIRS[doc.belts[k]], nx = t.x + v[0], ny = t.y + v[1];
          if (reached && !bRing.has(beltKey(nx, ny))) break;   // the lane's tail runs out along B's ring
          t = { x: nx, y: ny };
        }
        if (reached && !bad) return mergeAt > 0 ? { ok: true, tiles: tiles.slice(0, mergeAt), beforeJoin: true } : { ok: true, tiles };
        if (bad) why = bad;
      }
      if (why === 'PASSES') return fail('LANE_PASSES', 'this belt passes another machine, so a step cannot be added here automatically. Add it by hand: Conveyors › MACHINES › WORKSTATION, then connect it with BELT');
      return fail('NO_DIRECT_LANE', 'no single belt runs straight from the first machine to the next, so a step cannot be added here automatically. Add it by hand: Conveyors › MACHINES › WORKSTATION, then connect it with BELT');
    }
    /* the compiler's own verdict on a trial insert: with probe agents on any uncrewed endpoint, the compiled plan
       must hand A's work to the new bay and the new bay's to B (or ship it to B when B is an OUTBOX), with no
       new blocking error. The probe ids never persist — the props are restored before returning. */
    /* what the REST of the floor routes to, with probe agents on the named uncrewed bays: every loop gate's back target
       and every dock's hand-off targets (dock-keyed — prop ids survive an origin shift). insertBayBetween compares this
       before and after, so an insert can never quietly re-route a lane it was not asked to touch (2026-09-27: a new
       research step parked beside a REVISION LOOP's return belt became the gate's back target). */
    function routingSummary(probeIds) {
      const P = pipelineModule();
      if (!P || !P.compileRoutingPlan) return null;
      const probes = [];
      for (const id of probeIds) { const p = doc.props.find(q => q.id === id); if (p && p.t === 'bay' && !p.agentId) { p.agentId = '__insert_probe_' + probes.length; probes.push(p); } }
      let out = null;
      try {
        const plan = P.compileRoutingPlan(projectGeometry());
        const backs = [];
        for (const k in (plan.gateDocks || {})) { const g = plan.gateDocks[k]; backs.push(String(g && g.backTo || '') + '>' + String(g && g.escTo || '')); }
        const next = {};
        for (const d in (plan.dockChains || {})) next[d] = (plan.dockChains[d].next || []).slice().sort().join(',') + (plan.dockChains[d].outbox ? '+out' : '');
        out = { backs: backs.sort().join('|'), next };
      } catch (e) { out = null; }
      for (const p of probes) delete p.agentId;
      return out;
    }
    function insertCompiles(A, newId, B, before) {
      const P = pipelineModule();
      if (!P || !P.compileRoutingPlan) return true;   // no compiler loaded: the geometric checks stand alone
      if (before) {
        const after = routingSummary([A.id, newId, B.id]);
        if (!after || after.backs !== before.backs) return false;   // a loop gate would send work somewhere new
        for (const d in before.next) if (d !== A.id && d !== newId && after.next[d] !== before.next[d]) return false;   // another dock re-routed
      }
      const probes = [];
      const probe = id => { const p = doc.props.find(q => q.id === id); if (p && p.t === 'bay' && !p.agentId) { p.agentId = '__insert_probe_' + probes.length; probes.push(p); } return p; };
      const a = probe(A.id), n = probe(newId), b = probe(B.id);
      let ok = false;
      try {
        const plan = P.compileRoutingPlan(projectGeometry());
        const blocking = (plan.errors || []).filter(e => !e.warn);
        const ch = plan.chains || {};
        const intoNew = a.t === 'bay' ? !!(ch[a.agentId] && ch[a.agentId].next.indexOf(n.agentId) >= 0)
          : a.t === 'intake' ? !!(plan.reach && plan.reach[n.agentId]) : true;
        const outOfNew = b.t === 'bay' ? !!(ch[n.agentId] && ch[n.agentId].next.indexOf(b.agentId) >= 0)
          : b.t === 'outbox' ? !!(ch[n.agentId] && ch[n.agentId].outbox) : !!(ch[n.agentId] && (ch[n.agentId].next.length || ch[n.agentId].gated || ch[n.agentId].outbox));
        ok = !blocking.length && intoNew && outOfNew;
      } catch (e) { ok = false; }
      for (const p of probes) delete p.agentId;
      return ok;
    }
    /* the + button's DRY RUN (2026-09-27 audit B3): would insertBayBetween succeed here? The Workflow panel greys out a "+"
       that can only refuse and says why on hover, instead of offering a role picker that ends in an error. The lane rules
       alone were not enough (2026-09-28 retest): the "+" between a REVISION LOOP's two bays in the starter room passed them,
       and the insert then refused NO_ROOM. So the answer is the REAL insert, run on a throwaway copy of this floor (the
       replaceLayout probe pattern) with the same bay size, cached per floor version so the panel's repaints stay free. */
    const insertProbe = { seq: -1, memo: {} };
    function canInsertBayBetween(fromId, toId, o) {
      const A = propById(fromId), B = propById(toId);
      if (!A || !B) return fail('NOT_FOUND', 'no such prop');
      if (!CONNECTABLE[A.t] || !CONNECTABLE[B.t]) return fail('NOT_CONNECTABLE', 'insert between workflow machines');
      const lane = directLane(A, B);
      if (!lane.ok) return lane;
      if (insertProbe.seq !== seq) { insertProbe.seq = seq; insertProbe.memo = {}; }
      const size = { w: (o && o.w) | 0, h: (o && o.h) | 0, block: !(o && o.block === false) };
      const k = fromId + '>' + toId + ':' + size.w + 'x' + size.h + (size.block ? '' : 'w');
      if (!insertProbe.memo[k]) {
        let r;
        try { r = makeStation(clone(doc)).insertBayBetween(fromId, toId, size); } catch (e) { r = fail('THREW', String((e && e.message) || e)); }
        // (x, y = where the dry run put the BAY: the same insert on a clone at the same edit lands it there too — the drop ghost
        // stands THERE, never at the pointer: final floor lane M4)
        insertProbe.memo[k] = (r && r.ok) ? { ok: true, beforeJoin: !!lane.beforeJoin, x: r.x, y: r.y } : (r || fail('NO_ROOM', 'no room for a new workstation here'));
      }
      return insertProbe.memo[k];
    }
    function insertBayBetween(fromId, toId, o) {
      const A = propById(fromId), B = propById(toId);
      if (!A || !B) return fail('NOT_FOUND', 'no such prop');
      if (!CONNECTABLE[A.t] || !CONNECTABLE[B.t]) return fail('NOT_CONNECTABLE', 'insert between workflow machines');
      const lane = directLane(A, B);
      if (!lane.ok) return lane;
      const W = Math.max(1, ((o && o.w) | 0) || 2), H = Math.max(1, ((o && o.h) | 0) || 2);
      const role = (o && typeof o.role === 'string' && BAY_ROLES[o.role]) ? o.role : null;
      const block = !(o && o.block === false);
      const mid = lane.tiles[lane.tiles.length >> 1];
      const cands = [];
      for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) cands.push({ x: mid.x + dx - (W >> 1), y: mid.y + dy - (H >> 1), d: dx * dx + dy * dy });
      cands.sort((a, b) => a.d - b.d || a.y - b.y || a.x - b.x);
      const before = routingSummary([A.id, B.id]);
      return transact(() => {
        for (const t of lane.tiles) delete doc.belts[beltKey(t.x, t.y)];
        emit(lane.tiles.map(t => ({ x1: t.x, y1: t.y, x2: t.x, y2: t.y })), { staticBakeUnchanged: true });
        let tried = 0;
        for (const c of cands) {
          if (tried > 60) break;
          let clear = true;
          for (let y = c.y; y < c.y + H && clear; y++) for (let x = c.x; x < c.x + W && clear; x++) if (doc.belts[beltKey(x, y)]) clear = false;
          if (!clear || !checkProp({ x1: c.x, y1: c.y, x2: c.x + W - 1, y2: c.y + H - 1 }, null, 'bay').ok) continue;
          // a dock's 1-tile ring is its hookup zone: a new bay whose ring touches another machine (or its ring)
          // would share hookup tiles with it and the compiler would read the wrong hand-offs — keep clear
          if (doc.props.some(p => CONNECTABLE[p.t] && p.x - 1 <= c.x + W && p.x + (p.w || 1) >= c.x - 1 && p.y - 1 <= c.y + H && p.y + (p.h || 1) >= c.y - 1)) continue;
          // …and clear of every OTHER belt: a bay whose ring touches a passing lane HOOKS that lane (the lanes this insert
          // lays for itself come after, and belong to it)
          let brushes = false;
          for (let y = c.y - 1; y <= c.y + H && !brushes; y++) for (let x = c.x - 1; x <= c.x + W && !brushes; x++)
            if (!(x >= c.x && x < c.x + W && y >= c.y && y < c.y + H) && doc.belts[beltKey(x, y)]) brushes = true;
          if (brushes) continue;
          tried++;
          const pre = snap();
          const add = addProp({ t: 'bay', x: c.x, y: c.y, w: W, h: H, block });
          if (!add.ok) { restore(pre); continue; }
          if (role) { const np = doc.props.find(q => q.id === add.id); if (np) np.role = role; }
          const c1 = connectBelt(A.id, add.id);
          const c2 = c1.ok ? connectBelt(add.id, B.id) : c1;
          if (!c1.ok || !c2.ok) { restore(pre); continue; }
          if (!insertCompiles(A, add.id, B, before)) { restore(pre); continue; }
          return { ok: true, id: add.id, x: c.x, y: c.y, removed: lane.tiles.length, laid: (c1.count || 0) + (c2.count || 0) };
        }
        return fail('NO_ROOM', 'no clear spot near this belt fits a new WORKSTATION with both belts. Make floor space, or place one yourself (Conveyors › MACHINES › WORKSTATION) and connect it with BELT');
      });
    }

    /* ---------- LINE EDITS (conveyor-links phase D, 2026-09-29) ----------
       A LINE is the machines its links join. lineGraph(id) hands the layout engine (linelayout.js) the line holding that
       machine as a graph — every machine PINNED where it stands, every link with the belt it rides — plus the floor WITHOUT
       the line (everything a new layout must go round). applyLineLayout(graph, layout) writes the engine's answer back in
       ONE undo slot, all-or-nothing: the line's old belts are lifted, a machine gone from the graph is removed, a new one is
       placed and a moved one moved, every belt is laid and every link written, and each junction takes its compass config
       from its lanes. A machine that cannot stand where it lands, or a belt off the deck, fails the whole edit. */
    function lineOf(propId) {
      const L = currentLinks();
      const start = propById(propId);
      if (!Array.isArray(L) || !start || !LINK_MACHINES[start.t]) return null;
      const seen = new Set([start.id]), queue = [start.id];
      while (queue.length) {
        const id = queue.shift();
        for (const l of L) {
          if (!l || !l.from || !l.to) continue;
          const other = l.from.prop === id ? l.to.prop : l.to.prop === id ? l.from.prop : null;
          if (other != null && !seen.has(other) && propById(other)) { seen.add(other); queue.push(other); }
        }
      }
      return { ids: Array.from(seen), links: L.filter(l => l && l.from && l.to && seen.has(l.from.prop) && seen.has(l.to.prop)) };
    }
    function lineGraph(propId) {
      // no machine named: an empty line on the whole floor (where a NEW line is laid)
      const line = propId == null ? (Array.isArray(currentLinks()) ? { ids: [], links: [] } : null) : lineOf(propId);
      if (!line) return fail('NOT_LINKED', 'this machine is not on a floor that builds by links');
      const nodes = line.ids.map(id => {
        const p = propById(id), n = { id, t: p.t, w: p.w || 1, h: p.h || 1, pin: { x: p.x, y: p.y } };
        if (p.role) n.role = p.role;
        if (p.agentId) n.agentId = p.agentId;
        if (p.t === 'outbox' && p.sendTo) n.sendTo = p.sendTo;   // SEND TO rides the graph (a re-laid line keeps where it sends)
        return n;
      });
      const links = line.links.map(l => {
        const from = { node: l.from.prop, port: l.from.port || 'out' };
        if (Array.isArray(l.from.tags) && l.from.tags.length) from.tags = l.from.tags.slice();
        if (l.from.else) from.else = true;
        return { id: l.id, from, to: { node: l.to.prop }, path: (l.path || []).map(t => ({ x: t.x, y: t.y, d: t.d })) };
      });
      // the floor round the line: every room, whatever else stands there, every belt this line's links do not ride alone
      const mine = new Set(line.ids), ownTiles = new Set();
      for (const l of line.links) for (const t of (l.path || [])) ownTiles.add(beltKey(t.x, t.y));
      for (const id of line.ids) { const p = propById(id); if (isJunction(p)) ownTiles.add(beltKey(p.x, p.y)); }
      for (const l of currentLinks()) if (!(mine.has(l.from.prop) && mine.has(l.to.prop))) for (const t of (l.path || [])) ownTiles.delete(beltKey(t.x, t.y));
      const rects = [], blocked = [], junctions = [], belts = {};
      for (const id of doc.order) for (const r of doc.rooms[id].rects) rects.push({ x1: r.x1, y1: r.y1, x2: r.x2, y2: r.y2 });
      for (const p of doc.props) {
        if (mine.has(p.id) || ruleOf(p.t).flat) continue;   // a rug is deck paint: a machine may stand on it
        blocked.push({ x: p.x, y: p.y, w: p.w || 1, h: p.h || 1 });
        if (isJunction(p)) junctions.push({ x: p.x, y: p.y });
      }
      for (const k in doc.belts) if (!ownTiles.has(k)) belts[k] = doc.belts[k];
      return { ok: true, graph: { nodes, links }, floor: { rects, blocked, belts, junctions } };
    }
    /* A READY-MADE LINE AS A GRAPH (conveyor-links phase E): its machines — each with everything a stamp gives it (a BAY's
       role, an INBOX's name and budget, a junction's routes / passes / verdict, the card's SET UP BEFORE YOU PLACE cap and
       tries) — and the links its drawn belts make (the same derivation a stamped floor adopts). The layout engine lays it
       out wherever the drawn tile map will not go (LineEdit.placeBlueprint); applyLineLayout writes it, one undo. */
    function blueprintGraph(id, opts) {
      const bp = blueprintById(id, opts && opts.name);
      if (!bp) return fail('NOT_FOUND', 'no such blueprint');
      const P = pipelineModule();
      if (!P || typeof P.deriveLinks !== 'function') return fail('NO_COMPILER', 'the line compiler is not loaded');
      const ov = (opts && typeof opts === 'object') ? opts : {};
      const CFG = ['routes', 'def', 'bufferSize', 'timeoutMin', 'maxIter', 'done', 'esc', 'when', 'divide', 'onSpent'];
      const nodes = bp.props.map((sp, i) => {
        const n = { id: 'b' + i, t: sp.t, w: sp.w || 1, h: sp.h || 1 };
        if (sp.block === false) n.block = false;
        if (sp.role && BAY_ROLES[sp.role]) n.role = sp.role;
        if (sp.t === 'intake' && typeof sp.label === 'string' && sp.label.trim()) n.label = sp.label.trim().slice(0, 48);
        if (sp.t === 'intake' && (sp.limits || (ov.limits && typeof ov.limits === 'object'))) n.limits = Object.assign({}, sp.limits || {}, ov.limits || {});
        const cfg = {};
        for (const k of CFG) if (sp[k] != null) cfg[k] = sp[k];
        if (sp.t === 'loop' && ov.maxIter != null) cfg.maxIter = ov.maxIter;
        if (Object.keys(cfg).length) n.cfg = cfg;
        if (n.t === 'bay' && n.role) { const pb = { t: 'bay', role: n.role }; stampBrief(pb, ov.briefs); if (pb.brief) n.brief = pb.brief; if (pb.hands) n.hands = pb.hands; }
        return n;
      });
      const drawn = bp.props.map((sp, i) => {
        const o = { id: 'b' + i, t: sp.t, x: sp.x, y: sp.y, w: sp.w || 1, h: sp.h || 1 };
        if (sp.routes) o.routes = sp.routes; if (sp.def) o.def = sp.def; if (sp.done) o.done = sp.done;
        return o;
      });
      const links = P.deriveLinks({ props: drawn, belts: bp.belts.map(b => ({ x: b.x, y: b.y, dir: b.d })) })
        .filter(l => l && !l.ring && l.from && l.to && l.from.prop != null && l.to.prop != null)
        .map(l => {
          const from = { node: l.from.prop, port: l.from.port || 'out' };
          if (Array.isArray(l.from.tags) && l.from.tags.length) from.tags = l.from.tags.slice();
          if (l.from.else) from.else = true;
          return { id: l.id, from, to: { node: l.to.prop } };
        });
      return { ok: true, graph: { nodes, links }, label: bp.label };
    }
    function applyLineLayout(graph, L) {
      if (!graph || !Array.isArray(graph.nodes) || !L || !L.ok) return fail('NO_LAYOUT', 'there is no layout to lay');
      const first = graph.nodes.find(n => propById(n.id));
      const line = first ? lineOf(first.id) : { ids: [], links: [] };
      if (!line) return fail('NOT_LINKED', 'this line is not on a floor that builds by links');
      if (line.ids.some(id => deskMate(propById(id)))) return fail('DOCKED', 'Move the workstation as a unit or remove its port before tidying.');
      const oldLinkIds = new Set(line.links.map(l => l.id));
      // a NEW labelled INBOX (a shelf line laid out to fit) is numbered past a name another line already shows — judged on the floor
      // before the edit, the line's own INBOXes excepted (wave 2, worldmodel-07)
      const own = new Set(line.ids.filter(id => { const q = propById(id); return !!q && q.t === 'intake'; })), fresh = {};
      for (const n of graph.nodes) if (n.t === 'intake' && !propById(n.id) && typeof n.label === 'string' && n.label.trim() && !(n.label in fresh)) fresh[n.label] = freshIntakeLabel(n.label, own);
      return transact(() => {
        const dirty = [], cell = (x, y) => ({ x1: x, y1: y, x2: x, y2: y });
        const mine = new Set(line.ids), inLine = l => mine.has(l.from.prop) && mine.has(l.to.prop);
        const L0 = Array.isArray(doc.links) ? doc.links : [];
        // 1. lift the line: its belts (the tiles no other line's link rides), its junction tiles, its links
        const keepTile = new Set();
        for (const l of L0) if (!inLine(l)) for (const t of (l.path || [])) keepTile.add(beltKey(t.x, t.y));
        const lift = (x, y) => { const k = beltKey(x, y); if (!keepTile.has(k) && doc.belts[k]) { delete doc.belts[k]; dirty.push(cell(x, y)); } };
        for (const l of L0) if (inLine(l)) for (const t of (l.path || [])) lift(t.x, t.y);
        for (const id of line.ids) { const p = propById(id); if (p && isJunction(p)) lift(p.x, p.y); }
        doc.links = L0.filter(l => !inLine(l));
        // 2. a machine the graph no longer holds is removed
        const inGraph = new Set(graph.nodes.map(n => n.id));
        const gone = line.ids.filter(id => !inGraph.has(id));
        if (gone.length) {
          for (const id of gone) { const p = propById(id); if (p) dirty.push(propFootprint(p)); }
          doc.props = doc.props.filter(p => gone.indexOf(p.id) < 0);
          pruneSendTo();
          dropRoomIdx();
        }
        // 3. new machines placed, existing ones moved where the layout put them
        const idOf = {};
        for (const n of graph.nodes) {
          const at = L.nodes[n.id];
          if (!at) return fail('NO_LAYOUT', 'the layout has no place for a machine of this line');
          let p = propById(n.id);
          if (!p) {
            if (!LINK_MACHINES[n.t]) return fail('NOT_CONNECTABLE', 'a line is made of workflow machines');
            p = { id: 'p' + newNid(), t: n.t, x: at.x | 0, y: at.y | 0, w: Math.max(1, n.w | 0 || 1), h: Math.max(1, n.h | 0 || 1) };
            if (n.block === false) p.block = false;
            if (n.role && BAY_ROLES[n.role]) p.role = n.role;
            if (typeof n.agentId === 'string' && n.agentId) p.agentId = n.agentId;
            if (n.t === 'bay') stampBrief(p, n.role && (n.brief || n.hands) ? { [n.role]: { does: n.brief, hands: n.hands } } : null);
            if ((n.t === 'intake' || n.t === 'bay') && typeof n.label === 'string' && n.label.trim()) p.label = (n.t === 'intake' && fresh[n.label]) || n.label.trim().slice(0, 48);
            if (n.t === 'intake' && n.limits && typeof n.limits === 'object') {   // through the one normalizer, as a stamp does
              const nl = normalizeLimits(n.limits);
              if (nl) p.limits = { maxHops: nl.maxHops, maxUsdPerMessage: nl.maxUsdPerMessage, maxUsdPerDay: nl.maxUsdPerDay };
            }
            applyJunctionCfg(p, n.cfg || {});
            if (n.t === 'outbox' && typeof n.sendTo === 'string' && n.sendTo) p.sendTo = n.sendTo.slice(0, 64);   // (a new OUTBOX keeps its SEND TO; pruned below if its INBOX is gone)
            mintIntakeLine(p, doc.props);
            doc.props.push(p);
          } else if (p.x !== at.x || p.y !== at.y) {
            dirty.push(propFootprint(p));
            p.x = at.x | 0; p.y = at.y | 0;
          }
          idOf[n.id] = p.id;
          dirty.push(propFootprint(p));
        }
        dropRoomIdx();
        for (const n of graph.nodes) {   // every machine of the line stands where it may (checked after all of them moved)
          const p = propById(idOf[n.id]), v = checkProp(propFootprint(p), p.id, p.t);
          if (!v.ok) return v;
        }
        // 4. every belt the layout lays (a junction's own tile included)
        for (const b of (L.belts || [])) {
          if (!DIRS[b.d]) return fail('BAD_DIR', 'bad belt direction');
          const v = beltPlaceable(b.x, b.y); if (!v.ok) return v;
          doc.belts[beltKey(b.x, b.y)] = b.d; dirty.push(cell(b.x, b.y));
        }
        // 5. its links: an old link keeps its id, a new one is numbered after the highest the floor held — the line's own
        //    lifted links included, so a new link never takes an old one's number (and pushes that link to another)
        const links = doc.links.slice(), placed = [];
        for (const l of (L.links || [])) {
          const from = { prop: idOf[l.from.prop], port: l.from.port || 'out' };
          if (Array.isArray(l.from.tags) && l.from.tags.length) from.tags = l.from.tags.slice();
          if (l.from.else) from.else = true;
          const id = (oldLinkIds.has(l.id) && !links.some(q => q.id === l.id)) ? l.id : nextLinkId(links.concat(L0));
          const link = { id, from, to: { prop: idOf[l.to.prop], port: 'in' }, path: (l.path || []).map(t => ({ x: t.x, y: t.y, d: t.d })) };
          links.push(link); placed.push(link);
        }
        doc.links = links;
        // A layout edits only this line. Tile adjacency must not absorb a neighbour into it.
        sendMemo.k = null;
        const edited = new Set(Object.values(idOf)), components = sendGraph();
        if (components && components.comps.some(c => c.props.some(id => edited.has(id)) && c.props.some(id => !edited.has(id))))
          return sendFail('JOINS_FLOOR', 'This layout would join a different line. Move this line onto clearer floor before adding a step.', 'ANOTHER LINE IS TOO CLOSE');
        // 6. a junction's compass config follows its lanes (a FILTER's routes, a LOOP's done / escape)
        for (const n of graph.nodes) { const p = propById(idOf[n.id]); if (p && isJunction(p)) syncJunctionCfg(p); }
        pruneSendTo();
        emit(dirty, { staticBakeUnchanged: true });
        return { ok: true, ids: idOf, links: placed.map(l => l.id), removed: gone };
      });
    }

    /* ---------- CONNECT MODE (2026-07-05 UX reshape): connect MACHINES, not tiles ----------
       connectBelt(fromId, toId) lays a correctly-oriented belt path between two workflow props
       automatically: BFS over deck tiles (never through blocking props, never under ANY prop, never
       trampling an existing lane), flow from → to, the final tile aimed INTO the target's footprint so
       the crate visibly sinks at the dock. A junction that already sits ON a line starts its branch from
       a free neighbor (the out-lane forms naturally). All-or-nothing, one undo slot. This is what makes
       the tile-perfect wiring rules (ring adjacency, junction-on-line, direction) unlearnable-by-necessity:
       the user clicks INBOX then BAY, and the path knows the rules for them. */
    const CONNECTABLE = { intake: 1, bay: 1, outbox: 1, filter: 1, splitter: 1, merger: 1, joiner: 1, loop: 1 };
    /* 1x1 JUNCTIONS ARE ON-LINE MACHINES (2026-08-22 stranded-user fix). The compiler (pipeline.js) reads a
       splitter/joiner/loop/filter/merger by the belt UNDER its own tile: in-lanes are 4-neighbours flowing
       INTO that tile, out-lanes are 4-neighbours flowing away. The old connect path treated a junction like a
       dock — any pathable ring tile (corners included) was a goal and the junction's own tile was never laid
       — so the UI chimed CONNECTED while the compiler reported SPLIT_ONE_LANE / JOIN_ONE_LANE / BAY_NOT_FED.
       Now: a beltless junction is ENTERED/LEFT through its own tile (the lane runs through it, the junction
       tile takes the lane's heading); a junction already on a line is reached only by its 4-neighbours with
       the last tile aimed INTO it (an in-lane — a corner can never be one), or left from a free 4-neighbour
       (an out-lane). The would-be lane is checked against the compiler's own lane readers BEFORE a tile is
       written — a lane the compiler would not count is refused (honest failure, no chime), never laid. */
    const JUNCTION = { filter: 1, splitter: 1, merger: 1, joiner: 1, loop: 1 };
    const isJunction = p => !!JUNCTION[p.t] && (p.w || 1) === 1 && (p.h || 1) === 1;
    /* CONNECT ON A LINKED FLOOR (conveyor-links phase B, 2026-09-28): the lane is a LINK — from this machine, to that
       one, along this belt — so it hooks exactly its two machines and nothing it passes. Three rules replace the old
       ring workarounds:
         · the belt's LAST tile sits in the destination's ring and NOT in a start machine's, so the tile the work arrives
           on belongs to the destination alone — two machines side by side get a belt round the far side, never a
           TOO CLOSE refusal or a spacing rule;
         · no tile but the lane's own two ends touches a junction's tile, or that junction would read it as a lane;
         · a third machine's ring is skirted on the first pass for tidiness only — passing it hooks nothing.
       A floor whose links were never adopted keeps the ring-rule behaviour (TOO CLOSE included), unchanged. */
    /* NO BELT OUT OF AN OUTBOX OR INTO AN INBOX (2026-10-09 P0) — LINES HAND WORK ON BY SEND TO (2026-10-10). Dispatch never
       routes THROUGH an OUTBOX (a line's finished work lands there) and an INBOX is where a line STARTS, so a belt out of an
       OUTBOX or into an INBOX carries no job. Live, one was accepted with "CONNECTED · N belts laid themselves" and fused two
       lines into one jumbled line (one lineId, one budget), and a user lost three days to it. Every way the Commander lays a
       belt — the BELT tool's two clicks, the lane it previews, a hand-drawn run — still refuses both: no chime, nothing laid.
       The words now say the one way two lines DO chain: the OUTBOX dropped on the next line's INBOX is a SEND TO (below) — a
       pointer on the OUTBOX, never a belt, so the two lines keep their own identities and budgets. */
    const HANDOFF_WORDS = {
      FROM_OUTBOX: { msg: 'An OUTBOX ends its line — no belt leaves it. To hand this line’s finished work to another line, drag the OUTBOX onto that line’s INBOX (SEND TO).', short: 'AN OUTBOX ENDS ITS LINE — DROP IT ON AN INBOX TO SEND TO' },
      INTO_INBOX: { msg: 'An INBOX is where a line starts — no belt runs into it. To feed it another line’s finished work, drag that line’s OUTBOX onto it (SEND TO).', short: 'AN INBOX STARTS A LINE — DROP AN OUTBOX ON IT TO SEND TO' }
    };
    const handoffFail = code => Object.assign(fail(code, HANDOFF_WORDS[code].msg), { short: HANDOFF_WORDS[code].short });
    function beltEndRefusal(A, B) {
      if (A && A.t === 'outbox') return handoffFail('FROM_OUTBOX');
      if (B && B.t === 'intake') return handoffFail('INTO_INBOX');
      return null;
    }
    // every refusal of a lane A -> B before its route is asked: its ends (above), then a circle (below) — previewBelt, connectBelt
    // and connectRefusal all read this one, so the ghost, the BELT tool's armed check and the commit say the same thing
    const laneRefusal = (A, B) => beltEndRefusal(A, B) || (A && B ? circleRefusal(A, B.id) : null);
    // the BELT tool asks before its FIRST click arms a machine and before its second: null = fine, else the refusal. An OUTBOX
    // may be armed — its only destination is another line's INBOX, which is a SEND TO (answered by sendToRefusal), never a belt.
    function connectRefusal(fromId, toId) {
      const A = fromId != null ? doc.props.find(p => p.id === fromId) : null, B = toId != null ? doc.props.find(p => p.id === toId) : null;
      if (A && A.t === 'outbox' && !B) return null;
      if (A && A.t === 'outbox' && B && B.t === 'intake') return sendToRefusal(A.id, B.id);
      return laneRefusal(A, B);
    }

    /* ---------- NO CIRCLE BUT A LOOP'S (2026-10-11 — found live on the SELECT MOVES refine) ----------
       BAY p20 dragged onto BAY p19 — p19 already feeding p20 — went green and laid p20 → p19: a work-line CIRCLE. The compiler
       calls it CHAIN_CYCLE (a BLOCKING error: the plan is not deployable, so routing stops for the WHOLE station) the moment the
       bays are crewed, and an uncrewed floor shows nothing at all until then — so the floor must never get there. A LOOP gate's
       BACK lane is the one sanctioned way to send work back: the compiler never counts it as a static hand-off (pipeline.js
       nextTiles), and neither does this. A new lane is refused when the machine its work goes on to already hands work on, round
       the floor's links, to the machine the lane leaves — unless the lane leaves a LOOP (a lane out of a LOOP that runs upstream
       IS its back lane). Every way a lane is laid asks it — connectBelt (the BELT tool's two clicks, the hand's connect, JOIN A
       LINE, a drop, the second half of a merge / branch), relinkTo, previewBeltTo's merge, previewBranch, a hand-drawn run
       (runHandoffRefusal), a paste — and every preview reads the same verdict, so the ghost goes red where the commit would
       refuse, in the same words. A floor not built by links has none to walk: its compile still names the cycle. */
    // the links a LOOP gate sends work BACK round on, read the compiler's way (pipeline.js compileRoutingPlan: a linked floor's
    // 'done' / 'esc' / 'back' ports, else the gate's compass config, then loopLanes picks done, back and escape)
    function loopBackLinks(L, belts) {
      const back = new Set(), I = (pipelineModule() || {})._internals;
      for (const J of doc.props) {
        if (J.t !== 'loop') continue;
        const outs = L.filter(l => l && l.from && l.from.prop === J.id);
        if (!outs.length) continue;
        if (!I || typeof I.loopLanes !== 'function' || typeof I.outLanes !== 'function' || typeof I.dirBetween !== 'function') {
          for (const l of outs) if (l.from.port !== 'done' && l.from.port !== 'esc') back.add(l.id);   // (no compiler: every unnamed exit)
          continue;
        }
        const dirOf = l => I.dirBetween({ x: J.x, y: J.y }, (l.path && l.path[0]) || null);
        const named = port => { const l = outs.find(q => q.from.port === port); return l ? dirOf(l) : null; };
        const cDone = named('done') || J.done || null, cBack = named('back');
        let cEsc = named('esc') || J.esc || null;
        if (cBack && !named('esc')) { const rest = I.outLanes(belts, J.x, J.y).filter(d => d !== cDone && d !== cBack); if (rest.length === 1) cEsc = rest[0]; }
        const ll = I.loopLanes(belts, J.x, J.y, { done: cDone, esc: cEsc });
        for (const l of outs) if (ll.back && dirOf(l) === ll.back) back.add(l.id);
      }
      return back;
    }
    // machine id -> the machines it hands work on to, along links L (a LOOP's back lane is no hand-off; `skip` = a link left out)
    function handOffs(L, belts, skip) {
      const back = loopBackLinks(L, belts), next = {};
      for (const l of L) {
        if (!l || !l.from || !l.to || l.from.prop == null || l.to.prop == null || back.has(l.id) || (skip != null && l.id === skip)) continue;
        (next[l.from.prop] = next[l.from.prop] || []).push(l.to.prop);
      }
      return next;
    }
    function handsOnTo(next, a, b) {
      if (a === b) return true;
      const seen = new Set([a]), q = [a];
      while (q.length) for (const n of (next[q.shift()] || [])) { if (n === b) return true; if (!seen.has(n)) { seen.add(n); q.push(n); } }
      return false;
    }
    const machineWord = p => p && p.t === 'bay' ? 'STEP' : (p && LABEL_OF[p.t]) || 'MACHINE';
    function circleFail(here, there, fromId, toId) {
      return Object.assign(fail('CIRCLE', 'That belt would close a circle: ' + there.toLowerCase() + ' already hands its work on, round to ' + here.toLowerCase()
        + ', so a job would go round for ever and routing would stop for the whole station. A LOOP gate is the one way to send work back — belt it upstream from a LOOP.'),
      { short: 'A CIRCLE — ' + there + ' ALREADY HANDS WORK BACK TO ' + here + ' · USE A LOOP TO SEND WORK BACK', circle: { from: fromId, back: toId } });
    }
    /* null = a new lane out of machine A, whose work goes on to machine `toId`, closes no circle — else the refusal. o.skip = a
       link the edit lifts first (a RE-ROUTE); o.here / o.there = how the floor names the two ends ('THIS BELT', 'THAT BELT');
       o.strict = a LOOP's lane judged like any other: a BRANCH off a belt the LOOP's work already rides, or a RE-ROUTE of its done /
       escape lane (the link keeps its port) — neither is its back lane. */
    function sendMergeRefusal(fromId, toId) {
      const g = sendGraph(), a = g && g.lineOfProp[fromId], b = g && g.lineOfProp[toId];
      if (a && b && a !== b && (sendReaches(g, a, b) || sendReaches(g, b, a)))
        return sendFail('SEND_TO_CONFLICT', 'That belt would join lines connected by SEND TO and stop their handoff. Clear SEND TO before joining these lines.', 'THIS BELT WOULD BREAK SEND TO');
      return null;
    }
    function circleRefusal(A, toId, o) {
      if (!A || toId == null) return null;
      const handoff = sendMergeRefusal(A.id, toId); if (handoff) return handoff;
      const L = currentLinks();
      const next = Array.isArray(L) ? handOffs(L, doc.belts, o && o.skip) : null;
      if (!next || !handsOnTo(next, toId, A.id)) return null;
      if (A.t === 'loop' && !(o && o.strict)) {
        // an exit counts as the LOOP's back lane only when it really hands work round to the LOOP: an ESCAPE lane laid before
        // the back lane is read as "back" by the lane-order guess (it runs nowhere upstream), and must not block the real one
        const outs = L.filter(l => l.from && l.from.prop === A.id), back = loopBackLinks(L, doc.belts);
        if (outs.length && (!outs.some(l => back.has(l.id) && handsOnTo(next, l.to.prop, A.id)) || (o && back.has(o.skip)))) return null;
        return sendFail('CIRCLE', outs.length ? 'This LOOP already has its back lane. Another upstream exit would close a circle.' : 'Connect the LOOP’s done lane downstream before adding its back lane.', outs.length ? 'LOOP ALREADY HAS A BACK LANE' : 'DRAW THE LOOP DONE LANE FIRST');
      }
      return circleFail((o && o.here) || 'THIS ' + machineWord(A), (o && o.there) || 'THAT ' + machineWord(propById(toId)), A.id, toId);
    }
    // a BRANCH off belt `own` ({link} under the splitter): the splitter hands on what the belt's START sends it, so the new lane to
    // `toId` closes a circle when that machine already hands work back to the start — unless the belt is a LOOP's back lane
    function branchCircle(own, toId, there) {
      const L = currentLinks();
      if (!own || !own.link || !Array.isArray(L) || loopBackLinks(L, doc.belts).has(own.link.id)) return null;
      return circleRefusal(propById(own.link.from.prop), toId, { strict: true, here: 'THIS BELT', there });
    }
    // a set of links that hands work round in a circle among `ids` (a paste's own machines) — the first link that closes one, or null
    function circleAmong(L, belts, ids) {
      const next = handOffs(L, belts, null), back = loopBackLinks(L, belts);
      for (const l of L) {
        if (!l || !l.from || !l.to || !ids.has(l.from.prop) || !ids.has(l.to.prop)) continue;
        if (back.has(l.id)) continue;
        if ((next[l.from.prop] || []).indexOf(l.to.prop) >= 0 && handsOnTo(next, l.to.prop, l.from.prop)) return l;
      }
      return null;
    }

    /* ---------- SEND TO (2026-10-10) — one line hands its finished work on to another ----------
       The OUTBOX carries `sendTo` = the target INBOX's prop id. A prop id, never a lineId: the line's saved identity
       names accounting ownership, while this pointer names the precise door the Commander chose. Never a belt or a link: the
       compiler joins whatever belts connect into ONE line (Pipeline.lineComponents), and two lines fused into one is the
       10-09 P0. The compiler turns the pointers into plan.sendTo (outside plan.hash), and the sidecar's handoff runner starts
       the target line's own job — its own crew, its own budget — when this line's job reaches the OUTBOX clean.
       Refused here, at the edit: an INBOX of this same line, and a pointer that would send work round in a circle (the
       sidecar refuses a cycle again at run time — the plan can be re-posted mid-run). */
    const sendMemo = { k: null, v: null };
    function sendGraph() {
      if (sendMemo.k === seq) return sendMemo.v;
      const P = pipelineModule();
      let v = null;
      if (P && typeof P.lineComponents === 'function') {
        try {
          const props = [], belts = [];
          for (const p of doc.props) if (LINK_MACHINES[p.t]) props.push({ id: p.id, t: p.t, x: p.x, y: p.y, w: p.w || 1, h: p.h || 1, agentId: p.agentId || null, ...(p.t === 'intake' && validLineId(p.lineId) ? { lineId: p.lineId } : {}) });
          for (const k in doc.belts) { const q = k.split(','); belts.push({ x: +q[0], y: +q[1], dir: doc.belts[k] }); }
          const L = currentLinks(), comps = P.lineComponents(Array.isArray(L) ? { props, belts, links: L } : { props, belts });
          const lineOfProp = {}, edges = {};
          for (const c of comps) for (const id of c.props) lineOfProp[id] = c.key;
          for (const p of doc.props) {
            if (p.t !== 'outbox' || !p.sendTo) continue;
            const a = lineOfProp[p.id], b = lineOfProp[p.sendTo];
            if (a && b && a !== b) (edges[a] = edges[a] || []).push(b);
          }
          v = { comps, lineOfProp, edges };
        } catch (e) { v = null; }   // (a floor the compiler cannot read refuses nothing on a guess — the compile warns)
      }
      sendMemo.k = seq; sendMemo.v = v;
      return v;
    }
    // The fallback name follows the persistent INBOX id, never its index among surviving lines.
    function lineLetter(intakeId) {
      const p = propById(intakeId); if (!p || p.t !== 'intake') return null;
      return lineLetterOf(p.id);
    }
    /* THE LINE NAME (final floor lane, 2026-10-12) — the ONE rule every surface names a line by (floor plates, SEND TO chips and
       plates, the Workflow panel, LINE WATCH and crate cards, the Workflows window, the lead's station.layout / refit cards):
       a line is called by its first NAMED INBOX ('LINE RESEARCH' — Pipeline.lineWord, the compiled line record's own `name`),
       else LINE <the letter of its first INBOX>. Never by a BAY's step name, never by whatever prop keys the line (a line whose
       first-placed machine is a BAY is keyed by that BAY). `ref` = a line's id (its compiled lineId = its component key) or one of
       its INBOXes; null when that names no line with an INBOX on this floor (the caller says so plainly).
       NO TWO LINES SHARE A NAME (repair): Pipeline.lineNames gives an unnamed line whose LINE <letter> a named line already shows
       LINE <letter> 2 — a line named 'F' and a new unnamed INBOX p6 (= F) were both LINE F, and the lead could not tell them apart
       even by room. An INBOX on no line yet shows its own label, else its own letter. */
    const shownWord = lineNameKeyOf;
    function intakesOfLine(g, ref) {
      const id = ref == null ? '' : String(ref), ip = propById(id);
      const c = g ? (g.comps.find(x => x.key === id) || (ip && ip.t === 'intake' ? g.comps.find(x => x.key === g.lineOfProp[id]) : null)) : null;
      return c ? c.intakes : ip && ip.t === 'intake' ? [id] : [];
    }
    const labelled = q => !!q && typeof q.label === 'string' && !!q.label.trim();
    // an INBOX's own word (an INBOX on no line: its label, else its letter)
    const ownWord = q => labelled(q) ? shownWord(q.label) : 'LINE ' + lineLetterOf(q.id);
    // every line on this floor (a component with an INBOX still standing), as Pipeline.lineNames reads a compiled line record
    function lineRecs(g) {
      const out = [];
      for (const c of (g ? g.comps : [])) {
        const ins = c.intakes.filter(id => propById(id)); if (!ins.length) continue;
        const named = ins.map(propById).find(labelled);
        out.push({ lineId: c.key, intakes: ins, name: named ? named.label.trim().slice(0, 48) : '' });
      }
      return out;
    }
    function shownNames(g) { const P = pipelineModule(); return P && typeof P.lineNames === 'function' ? P.lineNames(lineRecs(g)) : {}; }
    function lineName(ref) {
      const g = sendGraph(), id = ref == null ? '' : String(ref), ip = propById(id);
      const c = g ? (g.comps.find(x => x.key === id) || (ip && ip.t === 'intake' ? g.comps.find(x => x.key === g.lineOfProp[id]) : null)) : null;
      if (c) return shownNames(g)[c.key] || null;
      return ip && ip.t === 'intake' ? ownWord(ip) : null;
    }
    // …and the name of the line any machine stands on (an OUTBOX, a BAY), by the same rule; null off every line
    function lineNameAt(propId) { const g = sendGraph(), k = g && g.lineOfProp[propId]; return k ? lineName(k) : null; }
    /* the duplicate-name key (the same shown word): 'Alpha 2', 'Line: Alpha 2' and 'LINE—Alpha 2' all SHOW as LINE ALPHA 2. A name is
       taken when another LINE shows it — judged per line, by the name the floor shows it under (lineName), never per INBOX: a second,
       unnamed INBOX of a named line shows that line's name, so its own letter is no one's (repair — 'Another line is already
       called LINE D' named a line no plate showed). An INBOX on no line yet counts by its own word. `except` = INBOX ids whose line
       is skipped (the line being named). */
    const lineNameKey = label => shownWord(label);
    function lineNameTaken(label, except) {
      const k = lineNameKey(label); if (!k) return false;
      const g = sendGraph(), names = shownNames(g), onLine = new Set();
      for (const r of lineRecs(g)) {
        r.intakes.forEach(id => onLine.add(id));
        if (names[r.lineId] === k && !(except && r.intakes.some(id => except.has(id)))) return true;
      }
      return doc.props.some(q => q.t === 'intake' && !onLine.has(q.id) && !(except && except.has(q.id)) && ownWord(q) === k);
    }
    // a line as the floor names it, by its component key (sendToRefusal, setSendTo, sendToChoices)
    const lineWord = (g, key) => g && g.comps.some(x => x.key === key) ? lineName(key) : null;
    // does line `from` reach line `to` through the floor's SEND TO pointers (transitively)?
    function sendReaches(g, from, to) {
      if (!g || !from || !to) return false;
      const seen = new Set([from]), q = [from];
      while (q.length) {
        const k = q.shift();
        if (k === to) return true;
        for (const n of (g.edges[k] || [])) if (!seen.has(n)) { seen.add(n); q.push(n); }
      }
      return false;
    }
    const sendFail = (code, msg, short) => Object.assign(fail(code, msg), { short });
    // null = this OUTBOX may send to this INBOX, else the refusal (with the floor's caption in `short`)
    function oldHandoffBelts(outboxId) {
      const O = propById(outboxId); if (!O || O.t !== 'outbox') return [];
      return (currentLinks() || []).filter(l => l.from.prop === outboxId && propById(l.to.prop)?.t === 'intake')
        .map(l => ({ id: l.id, intakeId: l.to.prop, name: propById(l.to.prop).label || null }));
    }
    function convertHandoffBelt(outboxId) {
      const old = oldHandoffBelts(outboxId);
      if (old.length !== 1) return sendFail('OLD_BELT', old.length ? 'This OUTBOX has several old handoff belts. Remove the extras before converting.' : 'No old OUTBOX-to-INBOX belt is here.', 'CHOOSE ONE OLD HANDOFF BELT');
      return transact(() => {
        const l = currentLinks().find(q => q.id === old[0].id), dirty = liftLink(l);
        sendMemo.k = null;
        const r = setSendTo(outboxId, old[0].intakeId); if (!r.ok) return r;
        emit(dirty, { staticBakeUnchanged: true });
        return Object.assign({}, r, { converted: old[0].id });
      }, 'SEND TO');
    }
    function sendToRefusal(outboxId, intakeId) {
      const O = propById(outboxId), I = propById(intakeId);
      if (!O || !I) return fail('NOT_FOUND', 'no such prop');
      if (O.t !== 'outbox') return sendFail('BAD_TYPE', 'Only an OUTBOX sends its line’s finished work on.', 'ONLY AN OUTBOX SENDS WORK ON');
      if (I.t !== 'intake') return sendFail('NOT_INBOX', 'An OUTBOX hands its work on only to another line’s INBOX — drop it on one.', 'DROP THE OUTBOX ON ANOTHER LINE’S INBOX');
      const g = sendGraph();
      const a = g && g.lineOfProp[O.id], b = g && g.lineOfProp[I.id];
      // (10-11) both ends must be on a line, or the compiler drops the pointer: never a green ghost + a chime for a hand-off it won't make
      if (g && !a) return sendFail('NO_LINE', 'This OUTBOX ends no line yet — belt the last workstation of a line into it first.', 'THIS OUTBOX ENDS NO LINE YET');
      if (g && !b) return sendFail('NO_LINE', 'That INBOX starts no line yet — belt it to a workstation first.', 'THAT INBOX STARTS NO LINE YET');
      if (oldHandoffBelts(outboxId).some(l => l.intakeId === intakeId)) return sendFail('OLD_BELT', 'An old belt joins this OUTBOX to that INBOX. Convert it to SEND TO so the lines can work separately.', 'CONVERT THE OLD BELT TO SEND TO');
      if (a && b && a === b) return sendFail('SAME_LINE', 'That INBOX starts this same line — pick another line’s INBOX.', 'THAT INBOX STARTS THIS SAME LINE');
      if (a && b && sendReaches(g, b, a)) {
        const nm = lineWord(g, b);
        return sendFail('SEND_LOOP', 'That would send work round in a circle — ' + (nm || 'that line') + ' already sends its work on, back to this line.', 'A LOOP — ' + (nm || 'THAT LINE') + ' ALREADY SENDS WORK BACK HERE');
      }
      return null;
    }
    /* setSendTo(outboxId, intakeId | null) — point an OUTBOX at another line's INBOX (or, null, at nowhere). One undo slot;
       a no-op burns none. */
    function setSendTo(outboxId, intakeId) {
      const O = propById(outboxId);
      if (!O) return fail('NOT_FOUND', 'no such prop');
      if (O.t !== 'outbox') return sendFail('BAD_TYPE', 'Only an OUTBOX sends its line’s finished work on.', 'ONLY AN OUTBOX SENDS WORK ON');
      if (intakeId == null || intakeId === '') {
        if (!O.sendTo) return { ok: true, id: O.id, sendTo: null };
        snapshot('SEND TO');   // (undo says UNDID · SEND TO, never SETTINGS — wave 2, worldmodel-11)
        delete O.sendTo;
        emit([propFootprint(O)], { staticBakeUnchanged: true });
        return { ok: true, id: O.id, sendTo: null };
      }
      const no = sendToRefusal(outboxId, intakeId);
      if (no) return no;
      const g = sendGraph(), toLine = (g && g.lineOfProp[intakeId]) || null;
      if (O.sendTo === intakeId) return { ok: true, id: O.id, sendTo: intakeId, toLine, name: lineWord(g, toLine) };
      const I = propById(intakeId);
      snapshot('SEND TO');
      O.sendTo = intakeId;
      emit([propFootprint(O), propFootprint(I)], { staticBakeUnchanged: true });
      return { ok: true, id: O.id, sendTo: intakeId, toLine, name: lineWord(g, toLine) };
    }
    /* sendToChoices(outboxId) — every OTHER line this OUTBOX could send to, for the Workflow panel's SEND TO chips:
       [{ intakeId, lineId, name, on, refusal }] (one per line: its first INBOX), refusal = the reason a chip is disabled. */
    function sendToChoices(outboxId) {
      const O = propById(outboxId), g = sendGraph();
      if (!O || O.t !== 'outbox' || !g) return [];
      const mine = g.lineOfProp[O.id], out = [];
      for (const c of g.comps) {
        if (c.key === mine || !c.intakes.length) continue;
        const on = c.intakes.indexOf(O.sendTo) >= 0, intakeId = on ? O.sendTo : c.intakes[0];
        out.push({ intakeId, lineId: c.key, name: lineWord(g, c.key), on, refusal: sendToRefusal(O.id, intakeId) });
      }
      return out;
    }
    // a pointer whose INBOX is gone points nowhere — dropped with the edit that removed it (same undo slot)
    function pruneSendTo() {
      for (const p of doc.props) if (p.sendTo && !doc.props.some(q => q.id === p.sendTo && q.t === 'intake')) delete p.sendTo;
    }
    /* …and a HAND-DRAWN run is judged by what a floor built by links would make of it: reconcileLinks joins a loose run that
       runs out of one machine and into another, so the run is refused when it would add a link out of an OUTBOX or into an
       INBOX. (A floor not yet built by links keeps the ring rule's reading, as before.) Memoized per floor version + run: the
       REFIT ghost asks every frame. */
    const runMemo = { k: null, v: null };
    function runHandoffRefusal(tiles) {   // [x, y, dir]
      const P = pipelineModule(), L0 = currentLinks();
      if (!P || typeof P.reconcileLinks !== 'function' || !Array.isArray(L0) || !tiles.length) return null;
      const k = seq + '|' + tiles.join(';');
      if (runMemo.k === k) return runMemo.v;
      let v = null;
      try {
        const props = [], belts = [];
        for (const p of doc.props) {
          if (!LINK_MACHINES[p.t]) continue;
          const o = { id: p.id, t: p.t, x: p.x, y: p.y, w: p.w || 1, h: p.h || 1 };
          if (p.routes) o.routes = p.routes; if (p.def) o.def = p.def; if (p.done) o.done = p.done;
          props.push(o);
        }
        const after = Object.assign({}, doc.belts);
        for (const [x, y, d] of tiles) after[beltKey(x, y)] = d;
        for (const kk in after) { const q = kk.split(','); belts.push({ x: +q[0], y: +q[1], dir: after[kk] }); }
        const pair = l => l.from.prop + '>' + l.to.prop, was = new Set(L0.filter(l => l && l.from && l.to).map(pair));
        const typeOf = id => { const p = doc.props.find(q => q.id === id); return p ? p.t : null; };
        const L1 = P.reconcileLinks({ props, belts, links: L0 }).links;
        for (const l of L1) {
          if (!l || !l.from || !l.to || l.from.prop == null || l.to.prop == null || was.has(pair(l))) continue;
          if (typeOf(l.from.prop) === 'outbox') { v = handoffFail('FROM_OUTBOX'); break; }
          if (typeOf(l.to.prop) === 'intake') { v = handoffFail('INTO_INBOX'); break; }
          v = sendMergeRefusal(l.from.prop, l.to.prop); if (v) break;
        }
        // …and never a lane that hands work back round a circle (NO CIRCLE BUT A LOOP'S): judged on the links the run would make
        if (!v) {
          const next = handOffs(L1, after, null), back = loopBackLinks(L1, after);
          for (const l of L1) {
            if (!l || !l.from || !l.to || l.from.prop == null || l.to.prop == null || was.has(pair(l)) || back.has(l.id)) continue;
            if ((next[l.from.prop] || []).indexOf(l.to.prop) >= 0 && handsOnTo(next, l.to.prop, l.from.prop)) { v = circleFail('THIS ' + machineWord(propById(l.from.prop)), 'THAT ' + machineWord(propById(l.to.prop)), l.from.prop, l.to.prop); break; }
          }
        }
      } catch (e) { v = null; }   // (a floor the reconciler cannot read is judged as before — the run is not refused on a guess)
      runMemo.k = k; runMemo.v = v;
      return v;
    }
    function connectBelt(fromId, toId, o) {
      const A = doc.props.find(p => p.id === fromId), B = doc.props.find(p => p.id === toId);
      if (!A || !B) return fail('NOT_FOUND', 'no such prop');
      if (A.id === B.id) return fail('SAME_PROP', 'pick two different machines');
      if (!CONNECTABLE[A.t] || !CONNECTABLE[B.t]) return fail('NOT_CONNECTABLE', 'connect workflow machines (INBOX/workstation/OUTBOX/junctions)');
      const no = laneRefusal(A, B);   // its ends, then a circle (NO CIRCLE BUT A LOOP'S)
      if (no) return no;
      const linked = Array.isArray(currentLinks());
      const r = planBelt(A, B, linked, o);
      if (!r.ok) return r;
      snapshot();   // one undo slot for the whole connection
      // a LOOP's real back lane, drawn after its escape lane: the lane-order guess took that escape for the back lane, so name
      // it as the escape (its port, and the gate's compass config) before the back lane goes down — same undo slot
      if (A.t === 'loop' && linked) {
        const L0 = currentLinks(), bk = loopBackLinks(L0, doc.belts), nx = handOffs(L0, doc.belts, null), I = (pipelineModule() || {})._internals;
        const fake = L0.find(l => l.from && l.from.prop === A.id && bk.has(l.id) && !handsOnTo(nx, l.to.prop, A.id));
        if (fake && I && typeof I.dirBetween === 'function' && handsOnTo(nx, B.id, A.id)) {
          const d = I.dirBetween({ x: A.x, y: A.y }, fake.path && fake.path[0]);
          if (d) { fake.from = Object.assign({}, fake.from, { port: 'esc' }); A.esc = d; }
        }
      }
      emit(layBelt(A, B, r, linked, null), { staticBakeUnchanged: true });
      return { ok: true, count: r.path.length, from: A.t, to: B.t };
    }
    // the next free link id (l1, l2, …) — ids are never reused while a link still holds one
    function nextLinkId(links) {
      let n = idFrom();
      for (const l of (links || [])) { const m = l && /^l(\d+)$/.exec(String(l.id)); if (m) n = Math.max(n, +m[1]); }
      return 'l' + (n + 1);
    }
    // what a junction's lane `d` carries, read off its compass config (a FILTER's routed tags / EVERYTHING ELSE, a LOOP's
    // exit) — the same reading Pipeline.deriveLinks uses, so a drawn lane and a derived one mean the same thing
    function junctionPort(J, d) {
      const f = { prop: J.id, port: 'out' };
      if (J.t === 'filter') {
        const r = (J.routes && typeof J.routes === 'object') ? J.routes : {}, tags = [];
        for (const tag in r) if (r[tag] === d) tags.push(tag);
        if (tags.length) f.tags = tags;
        if (J.def === d) f.else = true;
      } else if (J.t === 'loop') { if (J.done === d) f.port = 'done'; else if (J.esc === d) f.port = 'esc'; }
      return f;
    }
    // the route a lane A -> B would take (pure: reads the doc, writes nothing) — { ok, path, dirs, exitTile, … } or a fail.
    // o.flip (THE HAND's R, 2026-10-10): the search tries the vertical step before the horizontal one, so where two shortest
    // routes exist the corner turns the other way. The preview and the commit pass the same o, so what was drawn is laid.
    function planBelt(A, B, linked, o) {
      let STEPS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
      const inFoot = (p, x, y) => x >= p.x && x < p.x + (p.w || 1) && y >= p.y && y < p.y + (p.h || 1);
      const inBox = (p, x, y) => x >= p.x - 1 && x <= p.x + (p.w || 1) && y >= p.y - 1 && y <= p.y + (p.h || 1);
      const aJ = isJunction(A), bJ = isJunction(B);
      const aOn = !!doc.belts[beltKey(A.x, A.y)], bOn = !!doc.belts[beltKey(B.x, B.y)];
      // a path tile: on deck, not an existing belt, not under ANY prop (docks hook via ring adjacency) —
      // EXCEPT a beltless 1x1 junction endpoint's own tile: the lane must run THROUGH it
      const pathable = (x, y) => !doc.belts[beltKey(x, y)] && !!roomAt(x, y) && !workSpace({x1:x,y1:y,x2:x,y2:y},'belt')
        && (!propAt(x, y) || (aJ && !aOn && x === A.x && y === A.y) || (bJ && !bOn && x === B.x && y === B.y));
      // the 1-tile ring around a footprint (the expanded rect minus the footprint) — matches beltTileNear's hookup scan
      const ring = p => {
        const out = [], w = p.w || 1, h = p.h || 1;
        for (let y = p.y - 1; y <= p.y + h; y++) for (let x = p.x - 1; x <= p.x + w; x++)
          if (!inFoot(p, x, y)) out.push({ x, y });
        return out;
      };
      const N4 = [[1, 0, 'E'], [-1, 0, 'W'], [0, 1, 'S'], [0, -1, 'N']];
      const dirTo = (a, b) => (b.x > a.x ? 'E' : b.x < a.x ? 'W' : b.y > a.y ? 'S' : 'N');
      const adj = (x, y, p) => Math.abs(x - p.x) + Math.abs(y - p.y) === 1;
      // LINKED: a tile beside any OTHER junction would be read as its lane — off limits. Beside an endpoint junction it is
      // only the lane's own first (A) or last (B) tile.
      const nearOther = new Set();
      if (linked) for (const p of doc.props) {
        if (!isJunction(p) || p.id === A.id || p.id === B.id) continue;
        for (const [dx, dy] of N4) nearOther.add(beltKey(p.x + dx, p.y + dy));
      }
      // Side-by-side belts belong to one floor component. Keep the new route away from every
      // third line, including plain belts without a junction; otherwise a harmless-looking corner
      // silently absorbs that line and changes its budget and SEND TO identity.
      if (linked) {
        const g = sendGraph();
        const ownerOf = p => { const at = g && !g.lineOfProp[p.id] && linkAtTile(p.x, p.y); return g && (g.lineOfProp[p.id] || (at && g.lineOfProp[at.link.from.prop])); };
        const allowed = new Set([ownerOf(A), ownerOf(B)].filter(Boolean));
        if (g) for (const l of (currentLinks() || [])) {
          const owner = g.lineOfProp[l.from.prop] || g.lineOfProp[l.to.prop];
          if (!owner || allowed.has(owner)) continue;
          for (const t of (l.path || [])) for (const [dx, dy] of N4) nearOther.add(beltKey(t.x + dx, t.y + dy));
        }
      }
      /* A NEWER BAY'S LANE INTO AN OLDER BAY NEVER RUNS ON A TILE BOTH RINGS SHARE (2026-10-09 P0). On a linked floor a bay hooks
         every tile of its own links inside its ring, and a tile two bays both hook belongs to the one later in the floor's order.
         Laid from the newer bay into an older one standing a tile from it, that shared tile made the older bay read its own way IN
         as a way OUT to the newer: the two handed work to each other (CHAIN_CYCLE — routing off for the whole station) while the
         floor chimed CONNECTED. Such a lane goes round the shared tiles, or is refused TOO CLOSE. (The other way round the newer bay
         owns the tile, and it IS its way in.) */
      const sharedRing = (linked && A.t === 'bay' && B.t === 'bay' && doc.props.indexOf(A) > doc.props.indexOf(B))
        ? (x, y) => inBox(A, x, y) && inBox(B, x, y) : () => false;
      // START set: a beltless junction starts ON its own tile; a machine already ON a line branches from a
      // free 4-neighbor of its tile (an out-lane); anything else starts from a pathable ring tile.
      let starts = [];
      if (aJ && !aOn) { if (pathable(A.x, A.y)) starts.push({ x: A.x, y: A.y }); }
      else if (aOn) { for (const [dx, dy] of N4) { const x = A.x + dx, y = A.y + dy; if (pathable(x, y)) starts.push({ x, y }); } }
      else for (const t of ring(A)) if (pathable(t.x, t.y)) starts.push(t);
      if (linked) starts = starts.filter(t => !nearOther.has(beltKey(t.x, t.y)));
      if (starts.length && !starts.some(t => !sharedRing(t.x, t.y))) return fail('TOO_CLOSE', 'these two workstations stand too close — a belt from this one into that one would touch both at once. Move one a tile further away, then connect again');
      starts = starts.filter(t => !sharedRing(t.x, t.y));
      if (!starts.length) return fail('FROM_BLOCKED', aJ ? 'no free tile beside the ' + A.t.toUpperCase() + ' to leave from — clear one of its four sides' : 'no free tile beside the start machine');
      // GOAL set: a beltless junction is entered THROUGH its own tile; a junction already on a line only via a
      // free 4-neighbour (the last tile aims INTO it = an in-lane); for docks, pathable ring tiles — EDGE tiles
      // preferred over corners, so the lane's last tile can aim straight INTO the footprint and the crate
      // visibly sinks at the dock (corners are the fallback when every edge is taken)
      const goalEdge = new Set(), goalCorner = new Set();
      if (bJ && !bOn) {
        // its own tile is the goal — but only reachable through one of its four sides (or straight out of A)
        const open = N4.some(([dx, dy]) => pathable(B.x + dx, B.y + dy) || inFoot(A, B.x + dx, B.y + dy));
        if (open && pathable(B.x, B.y)) goalEdge.add(B.x + ',' + B.y);
      }
      else if (bJ) { for (const [dx, dy] of N4) { const x = B.x + dx, y = B.y + dy; if (pathable(x, y)) goalEdge.add(x + ',' + y); } }
      else for (const t of ring(B)) {
        if (!pathable(t.x, t.y)) continue;
        const corner = (t.x < B.x || t.x >= B.x + (B.w || 1)) && (t.y < B.y || t.y >= B.y + (B.h || 1));
        (corner ? goalCorner : goalEdge).add(t.x + ',' + t.y);
      }
      if (linked) {
        // the tile work arrives on at a BAY is that bay's alone — never in the start machine's ring (a tile two docks share
        // belongs to one of them only) — and no arrival tile sits beside another junction
        const own = B.t === 'bay' && !aJ;
        for (const set of [goalEdge, goalCorner]) for (const k of [...set]) {
          const q = k.split(','), x = +q[0], y = +q[1];
          if ((own && inBox(A, x, y)) || nearOther.has(k)) set.delete(k);
        }
      } else if (!aJ && !bJ && B.t === 'bay' && (A.t === 'intake' || A.t === 'bay')) {
        /* TOO CLOSE (2026-09-27 audit B4, ring-rule floors only): when a job SOURCE sits within a tile of the BAY it
           feeds, their rings overlap, and a belt tile inside BOTH is read as the source's own mouth AND the bay's
           hookup at once — so the lane must START outside the destination's ring and END outside the source's; when no
           such tiles exist the two machines are simply too close, and we say so instead of laying a belt that can never
           carry work. (BAY→OUTBOX is exempt: a shared tile there is a valid ship-out mouth.) A linked floor has no such
           rule: its links say which machine each end belongs to. */
        const ringKeys = p => new Set(ring(p).map(t => t.x + ',' + t.y));
        const aRing = ringKeys(A), bRing = ringKeys(B);
        const tooClose = () => fail('TOO_CLOSE', 'these two machines are too close — a belt between them would touch both at once, so the job would never arrive. Move the ' + pieceName(B.t) + ' one tile further away, then connect again');
        for (let i = starts.length - 1; i >= 0; i--) if (bRing.has(starts[i].x + ',' + starts[i].y)) starts.splice(i, 1);
        if (!starts.length) return tooClose();
        for (const k of [...goalEdge]) if (aRing.has(k)) goalEdge.delete(k);
        for (const k of [...goalCorner]) if (aRing.has(k)) goalCorner.delete(k);
        if (!goalEdge.size && !goalCorner.size) return tooClose();
      }
      const goals = goalEdge.size ? goalEdge : goalCorner;
      if (!goals.size) return fail('TO_BLOCKED', bJ ? 'no free tile beside the ' + B.t.toUpperCase() + ' to enter it from — clear one of its four sides' : 'no free tile beside the destination');
      /* A LANE THAT BRUSHES A THIRD MACHINE HOOKS IT (2026-08-22, ring-rule floors): the compiler treats EVERY belt tile in
         a machine's 1-tile ring as a hookup, so a shortest path that hugged the reviewer's ring on its way back to the
         writer made the reviewer its own next stage (CHAIN_CYCLE) — a lane the user never drew. The ring tiles of every
         machine that is neither endpoint are avoided on the first pass; only when no route exists without them are they
         allowed. (On a linked floor passing hooks nothing — the skirt is kept for tidy floors.) */
      const foreignRing = new Set();
      for (const p of doc.props) {
        if (!CONNECTABLE[p.t] || p.id === A.id || p.id === B.id) continue;
        for (const t of ring(p)) foreignRing.add(t.x + ',' + t.y);
      }
      /* …AND SO DOES A LANE THAT ENDS IN ONE (2026-09-23 playtest). The first pass also prefers a goal tile no third
         machine touches — edge first, then corner — and only when none exists falls back to the whole goal set. */
      const cleanGoals = new Set([...goalEdge].filter(k => !foreignRing.has(k)));
      if (!cleanGoals.size) for (const k of goalCorner) if (!foreignRing.has(k)) cleanGoals.add(k);
      const via = o && o.via;
      if (via && (!Number.isInteger(via.x) || !Number.isInteger(via.y) || !pathable(via.x, via.y) || nearOther.has(beltKey(via.x, via.y))))
        return sendFail('NO_WAYPOINT', 'The belt cannot pass through that tile. Pick clear deck away from other lines.', 'NO CLEAR BELT ROUTE THROUGH HERE');
      const viaKey = via ? beltKey(via.x, via.y) : null;
      function bfs(avoid, from) {
        const want = (avoid && cleanGoals.size) ? cleanGoals : goals;
        const prev = new Map(), q = [];
        for (const s of from || starts) {
          const pos = beltKey(s.x, s.y), passed = !via || pos === viaKey, k = via ? pos + ',' + Number(passed) : pos;
          if (!prev.has(k) && !(avoid && foreignRing.has(pos))) { prev.set(k, null); q.push({ x: s.x, y: s.y, passed, key: k }); }
        }
        let hit = null, head = 0;
        while (head < q.length && !hit) {
          const t = q[head++];
          const tk = t.key;
          if (t.passed && want.has(beltKey(t.x, t.y))) { hit = t; break; }
          // LINKED: a tile beside a beltless destination junction may only step onto that junction's own tile
          const preGoal = linked && bJ && !bOn && adj(t.x, t.y, B);
          for (const [dx, dy] of STEPS) {
            const x = t.x + dx, y = t.y + dy, pos = beltKey(x, y), passed = t.passed || pos === viaKey, k = via ? pos + ',' + Number(passed) : pos;
            if (prev.has(k) || !pathable(x, y) || sharedRing(x, y)) continue;
            if (avoid && foreignRing.has(pos) && !want.has(pos)) continue;
            if (linked) {
              if (preGoal && !(x === B.x && y === B.y)) continue;
              if (nearOther.has(pos)) continue;
              // beside the start junction: only the first lane tile (a step straight off a beltless junction's own tile)
              if (aJ && adj(x, y, A) && !(!aOn && t.x === A.x && t.y === A.y)) continue;
              // beside the destination junction: only as the arrival (a goal), or the step onto a beltless one's tile
              if (bJ && adj(x, y, B) && !want.has(pos) && bOn) continue;
            }
            prev.set(k, tk); q.push({ x, y, passed, key: k });
          }
          if (q.length > (via ? 8192 : 4096)) return { err: fail('NO_PATH', 'no route found (path too long)') };
        }
        return { hit, prev };
      }
      const sides = (aJ || aOn || (o && o.anyStart)) ? [] : starts.filter(t => (t.x >= A.x && t.x < A.x + (A.w || 1)) || (t.y >= A.y && t.y < A.y + (A.h || 1))), steps = f => { let n = 0; for (let k = f.hit.key; k; k = f.prev.get(k)) n++; return n; }, leave = avoid => { const any = bfs(avoid), side = !any.err && any.hit && sides.length && sides.length < starts.length ? bfs(avoid, sides) : null; return side && side.hit && steps(side) <= steps(any) + 1 ? side : any; }, search = () => { let f = leave(true); if (!f.err && !f.hit) f = leave(false); return f; };   // a belt leaves a machine by one of its SIDES: a tile at its corner is a hookup too and one step shorter, but reads as cut off, so a side wins unless it costs more than that step
      let found = search();
      if (found.err) return found.err;
      /* R FLIPS THE CORNER: the same search, asked to try the vertical step toward B first (then the horizontal one) — the
         first ordering whose route differs from the plain one wins; where only one shortest route exists, it stays. */
      if (o && o.flip && found.hit) {
        const keyOf = f => { const out = []; let ck = f.hit.key; while (ck) { out.push(ck); ck = f.prev.get(ck); } return out.join(';'); };
        const plain = keyOf(found), mid = p => ({ x: p.x + (p.w || 1) / 2, y: p.y + (p.h || 1) / 2 }), ca = mid(A), cb = mid(B);
        const hx = cb.x >= ca.x ? [1, 0] : [-1, 0], vy = cb.y >= ca.y ? [0, 1] : [0, -1], neg = v => [-v[0], -v[1]];
        for (const order of [[vy, hx, neg(hx), neg(vy)], [hx, vy, neg(vy), neg(hx)]]) {
          STEPS = order;
          const alt = search();
          if (!alt.err && alt.hit && keyOf(alt) !== plain) { found = alt; break; }
        }
      }
      const hit = found.hit, prev = found.prev;
      if (!hit) return fail('NO_PATH', 'no clear route between these machines');
      // rebuild the path start→goal
      const path = [];
      let ck = hit.key;
      while (ck) { const pp = ck.split(','); path.unshift({ x: +pp[0], y: +pp[1] }); ck = prev.get(ck); }  const gapOf = (a, aw, b, bw) => Math.max(0, b - a - aw, a - b - bw), straight = gapOf(A.x, A.w || 1, B.x, B.w || 1) + gapOf(A.y, A.h || 1, B.y, B.h || 1);  // A BELT NEVER TOURS THE STATION: boxed in by another line, two machines 10 tiles apart got 200 tiles through five rooms
      if (!(o && o.anyLength) && path.length > 40 && path.length > 4 * (straight + 4)) return sendFail('ROUNDABOUT', 'The only free way there is ' + path.length + ' tiles round the station. Something blocks the short way: move a machine, or the belt between them.', 'NO SHORT WAY · THE BELT WOULD RUN ' + path.length + ' TILES');  if (via && new Set(path.map(t => beltKey(t.x, t.y))).size !== path.length)
        return sendFail('NO_WAYPOINT', 'That detour would double back over itself. Pick a tile beside the route instead.', 'THE BELT WOULD DOUBLE BACK HERE');
      // orient each tile at the next; the LAST tile aims into B's footprint (open-end sink at the dock)
      const dirs = [];
      for (let i = 0; i < path.length - 1; i++) dirs.push(dirTo(path[i], path[i + 1]));
      const last = path[path.length - 1];
      let endDir = null;
      if (bJ && !bOn) {
        // the lane runs THROUGH the junction: its tile keeps the lane's heading (away from where it came)
        if (dirs.length) endDir = dirs[dirs.length - 1];
        else for (const [dx, dy, d] of N4) if (inFoot(A, last.x - dx, last.y - dy)) { endDir = d; break; }
      } else for (const [dx, dy, d] of N4) if (inFoot(B, last.x + dx, last.y + dy)) { endDir = d; break; }
      dirs.push(endDir || (dirs.length ? dirs[dirs.length - 1] : 'E'));
      // PROVE THE LANE BEFORE LAYING IT: read the would-be map with the compiler's own lane readers
      // (Pipeline._internals) — the junction must count this lane exactly the way the chime will claim.
      const exitTile = aJ ? (aOn ? path[0] : (path.length > 1 ? path[1] : null)) : null;
      const P = (aJ || bJ) ? pipelineModule() : null;
      if (P && P._internals) {
        const map = {};
        for (const k in doc.belts) map[k] = doc.belts[k];
        for (let i = 0; i < path.length; i++) map[path[i].x + ',' + path[i].y] = dirs[i];
        if (bJ) {
          // the tile that feeds the junction. A beltless junction is ENTERED through its own tile, so the path ends
          // ON it and the feeder is the tile before; a junction already on a line is reached at a free 4-neighbour,
          // so the path's LAST tile is the feeder. Reading path[len-2] there (2026-09-27 audit W1) picked a tile
          // diagonal to the junction whenever the lane turned on its last step — a correct second in-lane into a
          // JOINER/MERGER was refused and the split-then-join shape could not be wired with clicks.
          const entry = bOn ? path[path.length - 1] : (path.length > 1 ? path[path.length - 2] : null);
          const sideIn = entry ? dirTo({ x: B.x, y: B.y }, entry) : null;
          const ins = P._internals.inLanes(map, B.x, B.y);
          if (!map[B.x + ',' + B.y] || (sideIn && ins.indexOf(sideIn) < 0))
            return fail('JUNCTION_NO_IN', 'that lane would not enter the ' + B.t.toUpperCase() + ' — the belt must run INTO its tile');
        }
        if (aJ) {
          const sideOut = exitTile ? dirTo({ x: A.x, y: A.y }, exitTile) : null;
          const outs = P._internals.outLanes(map, A.x, A.y);
          if (!map[A.x + ',' + A.y] || (sideOut && outs.indexOf(sideOut) < 0) || (!sideOut && !bJ))
            return fail('JUNCTION_NO_OUT', 'that lane would not leave the ' + A.t.toUpperCase() + ' — the belt must run OUT of its tile');
        }
      }
      return { ok: true, path, dirs, exitTile, aJ, bJ, aOn, bOn };
    }
    /* lay a planned lane (no snapshot, no emit — the caller owns both): the belt, a LOOP's done lane, the junction arrows,
       and on a linked floor the LINK itself. `keep` (a re-laid link: its id and ports) survives a MOVE. Returns the dirty
       rects. */
    function layBelt(A, B, r, linked, keep) {
      const { path, dirs, exitTile, aJ, bJ, aOn, bOn } = r;
      const dirTo = (a, b) => (b.x > a.x ? 'E' : b.x < a.x ? 'W' : b.y > a.y ? 'S' : 'N');
      const dirty = [];
      for (let i = 0; i < path.length; i++) { doc.belts[beltKey(path[i].x, path[i].y)] = dirs[i]; dirty.push({ x1: path[i].x, y1: path[i].y, x2: path[i].x, y2: path[i].y }); }
      /* a LOOP gate's DONE lane: connecting the gate to an OUTBOX names that lane `done` (unless the
         Commander already chose one). The compiler otherwise defaults to the first exit in E,S,W,N order,
         which on a floor whose back lane happens to sit east would send every spent crate BACK round. */
      if (A.t === 'loop' && B.t === 'outbox' && !A.done && exitTile && !keep) {
        A.done = dirTo({ x: A.x, y: A.y }, exitTile);
        dirty.push({ x1: A.x, y1: A.y, x2: A.x, y2: A.y });
      }
      /* a junction tile's own arrow must point at an OUT-lane: a joiner entered from the south while its tile
         still aimed south (the heading of the first lane that reached it) drew an arrow INTO an in-lane. The
         compiler never reads that arrow, but the floor does — re-aim it at the first out-lane. */
      const P = pipelineModule();
      if (P && P._internals) for (const J of [A, B]) {
        if (!isJunction(J)) continue;
        const jk = beltKey(J.x, J.y), cur = doc.belts[jk]; if (!cur) continue;
        const outs = P._internals.outLanes(doc.belts, J.x, J.y);
        if (outs.length && outs.indexOf(cur) < 0) { doc.belts[jk] = outs[0]; dirty.push({ x1: J.x, y1: J.y, x2: J.x, y2: J.y }); }
      }
      if (linked) {
        // the LINK: its path is the lane's belt, minus a beltless junction's own tile (that is now the tile it works on)
        let lp = path.map(t => ({ x: t.x, y: t.y, d: doc.belts[beltKey(t.x, t.y)] }));
        if (aJ && !aOn) lp = lp.slice(1);
        if (bJ && !bOn) lp = lp.slice(0, -1);
        const lane = aJ ? dirTo({ x: A.x, y: A.y }, exitTile || { x: B.x, y: B.y }) : null;
        const from = (keep && keep.from) ? Object.assign({}, keep.from, { prop: A.id }) : aJ ? junctionPort(A, lane) : { prop: A.id, port: 'out' };
        const links = Array.isArray(doc.links) ? doc.links.slice() : [];
        const id = (keep && keep.id && !links.some(l => l.id === keep.id)) ? keep.id : nextLinkId(links);
        links.push({ id, from, to: { prop: B.id, port: 'in' }, path: lp });
        doc.links = links;
      }
      return dirty;
    }

    /* ---------- CONNECTION PREVIEW: what would this placement hook? (2026-09-23 playtest) ----------
       The compiler hooks a machine to EVERY belt tile in its 1-tile ring (corners included) — "a dock touches
       the line wherever the line touches it". That is the routing law and it stays. What was wrong is that it
       happened SILENTLY: a line stamped right under another joined it while the ghost stayed green, and a
       bay dropped against a lane became a stage of it. A connection must be VISIBLE and INTENTIONAL, so the
       ghost asks this before the drop.
       connectionPreview({ props:[{t,x,y,w,h}], belts:[{x,y,d}], ignoreId }) -> [{ propId, t, agentId, label }]
       — the EXISTING workflow machines the candidate would hook up with, by the compiler's own reading:
         · a candidate machine whose footprint+ring covers an existing belt tile joins that belt's line;
         · a candidate belt tile inside an existing machine's footprint+ring hooks that machine;
         · a candidate belt flowing into an existing belt (or fed by one) joins that belt's line.
       A line = the belt component (4-neighbour, direction-blind — lineComponents' rule) plus every machine
       touching it. `ignoreId` is a machine being MOVED: it is left out, and so is every machine it is ALREADY
       lined up with (a nudge along its own lane is not a new connection). Pure: reads the doc, writes nothing. */
    function connectionPreview(cand) {
      if (Array.isArray(currentLinks())) return linkedPreview(cand);
      const cp = (cand && cand.props) || [], cb = (cand && cand.belts) || [], ignoreId = cand && cand.ignoreId;
      const machines = doc.props.filter(p => CONNECTABLE[p.t] && p.id !== ignoreId);
      const inZone = (p, x, y) => x >= p.x - 1 && x <= p.x + (p.w || 1) && y >= p.y - 1 && y <= p.y + (p.h || 1);
      const belts = doc.belts;
      // the line (belt component + touching machines) through a set of seed belt tiles
      const lineThrough = (seeds, skipId) => {
        const seen = new Set(), q = [];
        for (const k of seeds) if (belts[k] && !seen.has(k)) { seen.add(k); q.push(k); }
        while (q.length) {
          const k = q.shift(), p0 = k.split(','), x = +p0[0], y = +p0[1];
          for (const d in DIRS) { const nk = beltKey(x + DIRS[d][0], y + DIRS[d][1]); if (belts[nk] && !seen.has(nk)) { seen.add(nk); q.push(nk); } }
        }
        const out = new Set();
        if (!seen.size) return out;
        for (const m of doc.props) {
          if (!CONNECTABLE[m.t] || m.id === skipId) continue;
          let hit = false;
          for (let y = m.y - 1; y <= m.y + (m.h || 1) && !hit; y++) for (let x = m.x - 1; x <= m.x + (m.w || 1) && !hit; x++) if (seen.has(beltKey(x, y))) hit = true;
          if (hit) out.add(m.id);
        }
        return out;
      };
      const seeds = new Set(), direct = new Set();
      for (const c of cp) {
        if (!CONNECTABLE[c.t]) continue;
        const w = c.w || 1, h = c.h || 1;
        for (let y = c.y - 1; y <= c.y + h; y++) for (let x = c.x - 1; x <= c.x + w; x++) if (belts[beltKey(x, y)]) seeds.add(beltKey(x, y));
      }
      for (const b of cb) {
        for (const m of machines) if (inZone(m, b.x, b.y)) direct.add(m.id);
        const v = DIRS[b.d];
        if (v) { const nk = beltKey(b.x + v[0], b.y + v[1]); if (belts[nk]) seeds.add(nk); }
        for (const d in DIRS) { const nx = b.x - DIRS[d][0], ny = b.y - DIRS[d][1]; if (belts[beltKey(nx, ny)] === d) seeds.add(beltKey(nx, ny)); }
      }
      const hits = lineThrough(seeds, ignoreId);
      for (const id of direct) hits.add(id);
      if (ignoreId) {   // a MOVE: what the machine is already lined up with is not a new connection
        const me = doc.props.find(p => p.id === ignoreId);
        if (me) {
          const own = [];
          for (let y = me.y - 1; y <= me.y + (me.h || 1); y++) for (let x = me.x - 1; x <= me.x + (me.w || 1); x++) if (belts[beltKey(x, y)]) own.push(beltKey(x, y));
          for (const id of lineThrough(own, ignoreId)) hits.delete(id);
        }
        hits.delete(ignoreId);
      }
      return doc.props.filter(p => hits.has(p.id)).sort((a, b) => (a.x - b.x) || (a.y - b.y))
        .map(p => ({ propId: p.id, t: p.t, agentId: p.agentId || null, label: p.label || null }));
    }
    /* WILL IT CONNECT, ON A LINKED FLOOR (conveyor-links phase B): the dry run IS the real edit on a probe copy — place
       (or move) the candidate there and read which EXISTING machines it ends up linked with. A machine dropped beside a
       belt joins nothing; one dropped where a loose belt runs into it (or out of it) picks that belt up; a MOVE brings its
       own links along, so only a loose belt at the new spot is a new connection. Same answer shape as the ring rule's. */
    function linkedPreview(cand) {
      const cp = (cand && cand.props) || [], cb = (cand && cand.belts) || [], ignoreId = cand && cand.ignoreId;
      const probe = makeStation(clone(doc));
      const pairs = ls => new Set((ls || []).map(l => l.from.prop + '>' + l.to.prop));
      const before = pairs(probe.links()), mine = new Set();
      if (ignoreId) {
        const me = probe.propById(ignoreId), c = cp[0];
        if (!me || !c || !probe.moveProp(ignoreId, c.x - me.x, c.y - me.y).ok) return [];
        mine.add(ignoreId);
      } else for (const c of cp) {
        if (!CONNECTABLE[c.t]) continue;
        const r = probe.addProp({ t: c.t, x: c.x, y: c.y, w: c.w, h: c.h, block: c.block });
        if (r && r.ok) mine.add(r.id);
      }
      for (const b of cb) probe.setBelt(b.x, b.y, b.d);
      const hits = new Set();
      for (const l of (probe.links() || [])) {
        if (before.has(l.from.prop + '>' + l.to.prop)) continue;
        for (const id of [l.from.prop, l.to.prop]) if (id != null && !mine.has(id) && doc.props.some(p => p.id === id)) hits.add(id);
      }
      return doc.props.filter(p => hits.has(p.id)).sort((a, b) => (a.x - b.x) || (a.y - b.y))
        .map(p => ({ propId: p.id, t: p.t, agentId: p.agentId || null, label: p.label || null }));
    }
    // the lane a click A -> B would lay, without laying it — { ok, path:[{x,y,d}] } or { ok:false, msg } (REFIT draws it
    // under the cursor mid-connect, so the Commander sees where the belt will run before the click)
    function previewBelt(fromId, toId, o) {
      const A = doc.props.find(p => p.id === fromId), B = doc.props.find(p => p.id === toId);
      if (!A || !B || A.id === B.id || !CONNECTABLE[A.t] || !CONNECTABLE[B.t]) return { ok: false, msg: 'pick two different machines' };
      const no = laneRefusal(A, B);   // (the connect's own verdict — the ghost goes red where the commit refuses)
      if (no) return { ok: false, error: no.error, msg: no.msg, short: no.short, circle: no.circle };
      const r = planBelt(A, B, Array.isArray(currentLinks()), o);
      return r.ok ? { ok: true, path: r.path.map((t, i) => ({ x: t.x, y: t.y, d: r.dirs[i] })) } : { ok: false, error: r.error, msg: r.msg };
    }

    /* ---------- THE HAND (2026-10-10 build-hand lane): the floor is built by DRAGGING ----------
       Andrew's prototype (scratchpad proto/build-mode-proto.html) defines the feel: drag a machine and a belt follows the
       pointer to wherever you let go — onto a machine (connect, or re-route a BAY's one exit), onto a belt (merge into it:
       a MERGER lands on that tile), or onto empty floor (pick what goes there). Drag a belt's middle and it branches (a
       SPLITTER lands on that tile). Every one of these is the connect planner above (planBelt) — the preview asks it with a
       stand-in for the end that does not exist yet (the junction about to land on a belt, the empty tile), the commit lays
       the same route through connectBelt with the same `o` — so the ghost is the belt. Each gesture is ONE undo (transact).
       Nothing here writes during a drag: previews are pure, the build mode memoizes them per (edit, tile, flip). */
    const tileKey = (x, y) => (x | 0) + ',' + (y | 0);
    // the link whose belt runs over tile x,y (a junction's own tile is no link's), with the tile's index on its path
    function linkAtTile(x, y) {
      const L = currentLinks();
      if (!Array.isArray(L)) return null;
      for (const l of L) {
        const i = (l.path || []).findIndex(t => t.x === (x | 0) && t.y === (y | 0));
        if (i >= 0) return { link: l, i };
      }
      return null;
    }
    /* may a 1x1 junction go ON this belt tile? It must sit inside one link (never its first or last tile — those belong to
       the machines at its ends, and a junction there takes the line apart), with no other belt or junction beside it (the
       compiler would read that neighbour as one of its lanes: JUNCTION_TOUCH). null = yes, else the refusal. Pure. */
    function junctionOnBeltRefusal(x, y) {
      x |= 0; y |= 0;
      if (!doc.belts[tileKey(x, y)]) return fail('NO_BELT', 'there is no belt on that tile');
      if (!Array.isArray(currentLinks())) return fail('NOT_LINKED', 'this floor does not build by links yet — connect with BELT first');
      const at = linkAtTile(x, y);
      if (!at) return Object.assign(fail('LOOSE_BELT', 'that belt joins no two machines — connect it first'), { short: 'THIS BELT JOINS NOTHING' });
      const path = at.link.path;
      if (at.i === 0 || at.i === path.length - 1) return Object.assign(fail('BELT_END', 'too close to the machine at the end of this belt — use a tile further along it'), { short: 'TOO CLOSE TO A MACHINE — A TILE FURTHER ALONG' });
      const prev = path[at.i - 1], next = path[at.i + 1];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        const own = (prev && prev.x === nx && prev.y === ny) || (next && next.x === nx && next.y === ny);
        if (!own && doc.belts[tileKey(nx, ny)]) return Object.assign(fail('JUNCTION_TOUCH', 'another belt runs right beside this tile — use a tile where only this belt passes'), { short: 'ANOTHER BELT TOUCHES THIS TILE' });
        const q = propAt(nx, ny), qp = q && propById(q);
        if (qp && isJunction(qp)) return Object.assign(fail('NEAR_JUNCTION', 'a junction already stands beside this tile — use a tile further along'), { short: 'TOO CLOSE TO ANOTHER JUNCTION' });
      }
      if (propAt(x, y)) return fail('OVERLAP', 'something already stands on that tile');
      /* a THIRD machine beside the cut (repair 2026-10-11, fuzz-found): the compiler hooks a machine to every belt tile in its 1-tile
         ring, corners included — so where the junction's tile or the tile either side of it sits in the ring of a machine that is
         not this belt's own end, the floor's reconcile can hand the run to that machine instead of the junction (a p4↔p5 cycle and
         the line cut in two, while the ghost said yes). The tile is refused; the commit checks the same thing (junctionOnBelt). */
      // (the tile before the cut may touch only the belt's START, the tile after it only its END — one in the other end's ring
      //  too is just as ambiguous: the reconcile handed a run beside both ends to the wrong one)
      const from = at.link.from.prop, to = at.link.to.prop;
      const inRing = (q, tx, ty) => tx >= q.x - 1 && tx <= q.x + (q.w || 1) && ty >= q.y - 1 && ty <= q.y + (q.h || 1);
      for (const q of doc.props) {
        if (!CONNECTABLE[q.t]) continue;
        const near = (q.id !== from && q.id !== to && inRing(q, x, y)) || (prev && q.id !== from && inRing(q, prev.x, prev.y)) || (next && q.id !== to && inRing(q, next.x, next.y));
        if (near) return Object.assign(fail('NEAR_MACHINE', 'another machine stands right beside this part of the belt — it would take the line here; use a tile further along'), { short: 'TOO CLOSE TO ANOTHER MACHINE' });
      }
      return null;
    }
    /* put a 1x1 junction ON a belt tile: the link it sits on becomes two (the floor's own reconcile — the first keeps the
       link's id), and a FILTER's EVERYTHING ELSE lane / a LOOP's DONE lane is the lane the belt already runs on, so the
       line keeps flowing exactly as before (a filter with no default lane is a finding). `o.cfg` = settings carried in
       hand (a pipette / a copy): passes, verdict, wait — never a compass lane from somewhere else. One undo. */
    const HAND_CFG = ['maxIter', 'when', 'timeoutMin', 'bufferSize', 'divide', 'onSpent'];   // (+divide: a SPLIT THE JOB splitter picked up keeps dividing — applyJunctionCfg writes it only when literally true)
    function junctionOnBelt(x, y, t, o) {
      if (!JUNCTION[t]) return fail('NOT_JUNCTION', 'only a 1×1 junction goes on a belt');
      const no = junctionOnBeltRefusal(x, y);
      if (no) return no;
      const lane = doc.belts[tileKey(x, y)];
      const placement = { t, x: x | 0, y: y | 0, w: 1, h: 1, block: !!(o && o.block === true) };   // a junction is walked over (catalog blocks:false)
      const cfg = (o && o.cfg) || {};
      for (const k of HAND_CFG) if (cfg[k] != null) placement[k] = cfg[k];
      if (t === 'filter') placement.def = lane;
      if (t === 'loop') placement.done = lane;
      const c0 = linkAtTile(x, y).link, cut = { id: c0.id, from: { prop: c0.from.prop }, to: { prop: c0.to.prop } };   // (plain copies: the reconcile may re-aim the link object)
      const was = (currentLinks() || []).map(l => ({ id: l.id, from: l.from.prop, to: l.to.prop }));
      return transact(() => {
        const r = addProp(placement);
        if (!r.ok) return r;
        const after = currentLinks();   // the link under it splits now, inside this undo slot
        /* the floor's own judge (backstop for the refusal above): every other link keeps both its ends, and the cut link became
           exactly its start → the junction and the junction → its end. Anything else re-wired the floor: undone, refused. */
        if (Array.isArray(after)) {
          const kept = was.every(w => w.id === cut.id || after.some(l => l.id === w.id && l.from.prop === w.from && l.to.prop === w.to));
          const fresh = after.filter(l => l.id === cut.id || !was.some(w => w.id === l.id));
          const split = fresh.length === 2 && fresh.some(l => l.from.prop === cut.from.prop && l.to.prop === r.id) && fresh.some(l => l.from.prop === r.id && l.to.prop === cut.to.prop);
          if (!kept || !split) return Object.assign(fail('WOULD_REWIRE', 'a machine beside this belt would take the line here — use a tile further along'), { short: 'TOO CLOSE TO ANOTHER MACHINE' });
        }
        return { ok: true, id: r.id, lane };
      }, LABEL_OF[t]);
    }
    // a stand-in machine for an end that does not exist yet — never in doc.props, so no rule counts it as a third machine
    const standIn = (t, x, y) => ({ id: '__hand_' + t + '_' + x + '_' + y, t, x: x | 0, y: y | 0, w: 1, h: 1 });
    const pathOut = r => r.path.map((t, i) => ({ x: t.x, y: t.y, d: r.dirs[i] }));
    /* where a drag from machine `fromId` would lay its belt if let go over tile {x,y} that is NOT a machine:
         · a belt tile → MERGE: a MERGER lands on that tile and the belt runs into it (mode 'merge');
         · empty deck → the belt runs to beside that tile, where the piece you then pick will stand (mode 'floor').
       { ok, mode, path:[{x,y,d}] } or { ok:false, mode, error, msg, short }. Pure. */
    function previewBeltTo(fromId, tile, o) {
      const A = doc.props.find(p => p.id === fromId);
      if (!A || !CONNECTABLE[A.t]) return { ok: false, msg: 'drag from a workflow machine' };
      const x = tile.x | 0, y = tile.y | 0, linked = Array.isArray(currentLinks());
      if (doc.belts[tileKey(x, y)]) {
        const no = junctionOnBeltRefusal(x, y) || beltEndRefusal(A, null);
        if (no) return { ok: false, mode: 'merge', error: no.error, msg: no.msg, short: no.short };
        const at = linkAtTile(x, y);
        if (at && (at.link.from.prop === A.id || at.link.to.prop === A.id)) return { ok: false, mode: 'merge', error: 'OWN_BELT', msg: 'that is this machine’s own belt', short: 'THIS MACHINE’S OWN BELT' };
        // a MERGER on that belt hands on to the belt's END: a circle when that machine already hands work back to A
        const cr = at ? circleRefusal(A, at.link.to.prop, { there: 'THAT BELT' }) : null;
        if (cr) return { ok: false, mode: 'merge', error: cr.error, msg: cr.msg, short: cr.short, circle: cr.circle };
        const r = planBelt(A, standIn('merger', x, y), linked, o);
        return r.ok ? { ok: true, mode: 'merge', path: pathOut(r) } : { ok: false, mode: 'merge', error: r.error, msg: r.msg };
      }
      if (!roomAt(x, y)) return { ok: false, mode: 'floor', error: 'OFF_DECK', msg: 'that is not station floor', short: 'NOT STATION FLOOR' };
      if (propAt(x, y)) return { ok: false, mode: 'floor', error: 'OVERLAP', msg: 'something stands there', short: 'SOMETHING STANDS HERE' };
      const no = beltEndRefusal(A, null);
      if (no) return { ok: false, mode: 'floor', error: no.error, msg: no.msg, short: no.short };
      const r = planBelt(A, standIn('__tile', x, y), linked, o);
      return r.ok ? { ok: true, mode: 'floor', path: pathOut(r) } : { ok: false, mode: 'floor', error: r.error, msg: r.msg };
    }
    /* A BELT DRAWN FROM BARE FLOOR TURNS ITS OWN CORNERS (2026-12-21): from tile a to tile b — or into machine o.toId — by the connect
       planner's own route, a stand-in at each bare end. A loose belt under a is carried on from there. Preview and lay are one route. */
    function previewRun(a, b, o) {
      const A = standIn('splitter', a.x, a.y), B = o && o.toId ? propById(o.toId) : standIn('merger', b.x, b.y);
      const r = B ? beltEndRefusal(null, B) || planBelt(A, B, Array.isArray(currentLinks()), o) : fail('NOT_FOUND', 'no such machine');
      if (!r.ok) return r;
      const tiles = r.path.map((t, i) => [t.x, t.y, r.dirs[i]]), p = r.path[0];
      if (r.aOn) tiles.unshift([A.x, A.y, p.x > A.x ? 'E' : p.x < A.x ? 'W' : p.y > A.y ? 'S' : 'N']);
      const v = canLayTiles(tiles);
      return v.ok ? { ok: true, path: tiles.map(([x, y, d]) => ({ x, y, d })), tiles } : v;
    }
    const layRun = (a, b, o) => { const r = previewRun(a, b, o); return r.ok ? layTiles(r.tiles) : r; };
    /* a drag that starts on the MIDDLE of a belt branches it: a SPLITTER lands on that tile and a new belt leaves it for
       `to` — a machine id, another belt tile (a MERGER lands there too) or an empty tile. Pure preview, same shape. */
    function previewBranch(from, to, o) {
      const fx = from.x | 0, fy = from.y | 0, linked = Array.isArray(currentLinks());
      const no = junctionOnBeltRefusal(fx, fy);
      if (no) return { ok: false, mode: 'branch', error: no.error, msg: no.msg, short: no.short };
      const S = standIn('splitter', fx, fy), own = linkAtTile(fx, fy);
      if (typeof to === 'string') {
        const B = doc.props.find(p => p.id === to);
        if (!B || !CONNECTABLE[B.t]) return { ok: false, mode: 'branch', msg: 'branch to a workflow machine' };
        if (own && (own.link.to.prop === B.id || own.link.from.prop === B.id)) return { ok: false, mode: 'branch', error: 'SAME_LINE', msg: 'that machine is already on this belt', short: 'ALREADY ON THIS BELT' };
        const end = beltEndRefusal(null, B);
        if (end) return { ok: false, mode: 'branch', error: end.error, msg: end.msg, short: end.short };
        const cr = branchCircle(own, B.id, 'THAT ' + machineWord(B));
        if (cr) return { ok: false, mode: 'branch', error: cr.error, msg: cr.msg, short: cr.short, circle: cr.circle };
        const r = planBelt(S, B, linked, o);
        return r.ok ? { ok: true, mode: 'branch', path: pathOut(r) } : { ok: false, mode: 'branch', error: r.error, msg: r.msg };
      }
      const tx = to.x | 0, ty = to.y | 0;
      if (doc.belts[tileKey(tx, ty)]) {
        const at = linkAtTile(tx, ty);
        if (own && at && at.link.id === own.link.id) return { ok: false, mode: 'branchmerge', error: 'SAME_BELT', msg: 'that is the same belt', short: 'THE SAME BELT' };
        const no2 = junctionOnBeltRefusal(tx, ty);
        if (no2) return { ok: false, mode: 'branchmerge', error: no2.error, msg: no2.msg, short: no2.short };
        if (Math.abs(tx - fx) + Math.abs(ty - fy) <= 1) return { ok: false, mode: 'branchmerge', error: 'NEAR_JUNCTION', msg: 'too close to the branch point', short: 'TOO CLOSE TO THE BRANCH' };
        const cr = at ? branchCircle(own, at.link.to.prop, 'THAT BELT') : null;
        if (cr) return { ok: false, mode: 'branchmerge', error: cr.error, msg: cr.msg, short: cr.short, circle: cr.circle };
        const r = planBelt(S, standIn('merger', tx, ty), linked, o);
        return r.ok ? { ok: true, mode: 'branchmerge', path: pathOut(r) } : { ok: false, mode: 'branchmerge', error: r.error, msg: r.msg };
      }
      if (!roomAt(tx, ty)) return { ok: false, mode: 'branchfloor', error: 'OFF_DECK', msg: 'that is not station floor', short: 'NOT STATION FLOOR' };
      if (propAt(tx, ty)) return { ok: false, mode: 'branchfloor', error: 'OVERLAP', msg: 'something stands there', short: 'SOMETHING STANDS HERE' };
      const r = planBelt(S, standIn('__tile', tx, ty), linked, o);
      return r.ok ? { ok: true, mode: 'branchfloor', path: pathOut(r) } : { ok: false, mode: 'branchfloor', error: r.error, msg: r.msg };
    }
    // the MERGE gesture: a MERGER on belt tile {x,y}, and machine fromId belted into it — one undo
    function mergeBelt(fromId, tile, o) {
      const A = doc.props.find(p => p.id === fromId);
      if (!A) return fail('NOT_FOUND', 'no such prop');
      const pv = previewBeltTo(fromId, tile, o);
      if (!pv.ok || pv.mode !== 'merge') return Object.assign(fail(pv.error || 'NO_PATH', pv.msg || 'no clear route to that belt'), { short: pv.short });
      return transact(() => {
        const m = junctionOnBelt(tile.x, tile.y, 'merger', o);
        if (!m.ok) return m;
        const c = connectBelt(fromId, m.id, o);
        return c.ok ? { ok: true, id: m.id, count: c.count } : c;
      }, 'MERGER');
    }
    /* the BRANCH gesture: a SPLITTER on belt tile `from`, and a belt from it to `to` (a machine id, or a belt tile, which
       takes a MERGER, or an empty tile + a piece type in o.place = {t,w,h,block}) — one undo */
    function branchBelt(from, to, o) {
      const pv = previewBranch(from, to, o);
      if (!pv.ok) return Object.assign(fail(pv.error || 'NO_PATH', pv.msg || 'no clear route for that branch'), { short: pv.short });
      return transact(() => {
        const s = junctionOnBelt(from.x, from.y, 'splitter', o);
        if (!s.ok) return s;
        let toId = typeof to === 'string' ? to : null, made = null;
        if (!toId && doc.belts[tileKey(to.x, to.y)]) { const m = junctionOnBelt(to.x, to.y, 'merger', o); if (!m.ok) return m; toId = made = m.id; }
        if (!toId) { const d = placeNear(o && o.place, to); if (!d.ok) return d; toId = made = d.id; }
        const c = connectBelt(s.id, toId, o);
        return c.ok ? { ok: true, id: s.id, made, count: c.count } : c;
      }, 'SPLITTER');
    }
    /* stand a new machine of spec {t,w,h,block} at (or as near as fits) tile {x,y} — the empty-floor drop. A 1x1 junction
       goes exactly there; a 2x2 machine tries the four footprints that cover the tile, then a ring further out. */
    function placeNear(spec, tile) {   // (the spot and its near neighbours only — no avoidance of the source machine: addProp's checks + the belt decide)
      if (!spec || !spec.t) return fail('NO_TYPE', 'pick what goes here');
      const w = Math.max(1, spec.w | 0 || 1), h = Math.max(1, spec.h | 0 || 1), x0 = tile.x | 0, y0 = tile.y | 0;
      const cands = [[x0, y0]];
      for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) if (dx || dy) cands.push([x0 - dx, y0 - dy]);
      if (w > 1 || h > 1) for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1], [-w, 0], [0, -h], [1, 1], [-w, -h]]) cands.push([x0 + dx, y0 + dy]);
      const clearOfBelts = (x, y) => { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (doc.belts[tileKey(xx, yy)]) return false; return true; };
      let last = fail('NO_ROOM', 'no room for ' + aPiece(String(spec.t)) + ' there');
      for (const [x, y] of cands) {
        if (!clearOfBelts(x, y)) continue;
        const placement = { t: spec.t, x, y, w, h, block: spec.block !== false };
        const cfg = spec.cfg || {};
        for (const k of HAND_CFG) if (cfg[k] != null) placement[k] = cfg[k];
        if (typeof spec.agentId === 'string' && spec.agentId) placement.agentId = spec.agentId;
        const r = addProp(placement);
        if (r.ok) {
          const np = propById(r.id);
          if (np && spec.role && BAY_ROLES[spec.role]) np.role = spec.role;
          return r;
        }
        last = r;
      }
      return last;
    }
    // the EMPTY-FLOOR drop: stand a piece there (placeNear) and belt machine fromId into it — one undo
    function dropFrom(fromId, tile, spec, o) {
      return transact(() => {
        const d = placeNear(spec, tile);
        if (!d.ok) return d;
        const c = connectBelt(fromId, d.id, o);
        return c.ok ? { ok: true, id: d.id, count: c.count } : c;
      }, LABEL_OF[spec && spec.t] || 'PIECE');
    }
    /* which of `specs` [{t,w,h,block}] fit a drop at tile {x,y} — asked on a probe copy (the real edit, thrown away), once,
       on RELEASE (never per frame): the dock lists only these. from = a machine id, or {belt:{x,y}} for a branch. */
    function probeDrop(from, tile, specs, o) {
      const out = [];
      for (const spec of (specs || [])) {
        let r, path = null, rect = null;
        try {
          const probe = makeStation(clone(doc));
          r = (from && typeof from === 'object' && from.belt) ? probe.branchBelt(from.belt, tile, Object.assign({}, o, { place: spec })) : probe.dropFrom(from, tile, spec, o);
          /* the belt THIS piece gets and where it stands (repair 2026-10-11): a 2x2 stands on the tile the 1x1 stand-in's route
             ended on, so its real belt stops a tile sooner — the dock's ghost draws this one, never the stand-in's */
          const made = r && r.ok ? (r.made || r.id) : null, np = made && probe.propById(made);
          if (np) {
            rect = { x1: np.x, y1: np.y, x2: np.x + (np.w || 1) - 1, y2: np.y + (np.h || 1) - 1 };
            const l = (probe.links() || []).find(q => q.to.prop === made);
            if (l) path = (l.path || []).map(q => ({ x: q.x, y: q.y, d: q.d }));
          }
        } catch (e) { r = fail('THREW', String((e && e.message) || e)); }
        out.push({ t: spec.t, ok: !!(r && r.ok), msg: r && !r.ok ? (r.short || r.msg) : null, path, rect });
      }
      return out;
    }
    /* RE-ROUTE: link linkId is lifted (the tiles no other link rides) and laid again from its same start to machine toId —
       same id, same port (a FILTER's CODE lane stays its CODE lane), one undo. A route that will not go is refused whole. */
    function relinkTo(linkId, toId, o) {
      const L = currentLinks();
      if (!Array.isArray(L)) return fail('NOT_LINKED', 'this floor does not build by links yet');
      const l = L.find(q => q.id === linkId);
      const A = l && propById(l.from.prop), C = propById(toId);
      if (!l || !A) return fail('NOT_FOUND', 'no such belt');
      if (!C || !CONNECTABLE[C.t]) return fail('NOT_CONNECTABLE', 'connect workflow machines');
      if (C.id === A.id) return fail('SAME_PROP', 'pick two different machines');
      // (the lane it re-lays is lifted first; a LOOP's lane keeps its port, so only its BACK lane may be re-laid upstream)
      const no = beltEndRefusal(A, C) || circleRefusal(A, C.id, { skip: l.id, strict: A.t === 'loop' && !loopBackLinks(L, doc.belts).has(l.id) });
      if (no) return no;
      return transact(() => {
        const dirty = liftLink(l);
        const r = planBelt(A, C, true, o);
        if (!r.ok) return r;
        for (const d of layBelt(A, C, r, true, { id: l.id, from: l.from })) dirty.push(d);
        for (const J of [A, C]) if (isJunction(J)) syncJunctionCfg(J);
        emit(dirty, { staticBakeUnchanged: true });
        return { ok: true, count: r.path.length, id: l.id };
      }, 'RE-ROUTE');
    }
    /* the preview of a re-route (pure): the route a lane from the start of linkId to toId would take once that link is
       lifted — asked on a probe copy, memoized by the caller per (edit, link, target, flip) */
    function previewRelink(linkId, toId, o) {
      try {
        const probe = makeStation(clone(doc));
        const L = probe.links() || [], l = L.find(q => q.id === linkId);
        if (!l) return { ok: false, msg: 'no such belt' };
        const r = probe.relinkTo(linkId, toId, o);
        if (!r || !r.ok) return { ok: false, error: r && r.error, msg: r && r.msg, short: r && r.short };
        const nl = (probe.links() || []).find(q => q.id === linkId);
        return { ok: true, path: nl ? nl.path.map(t => ({ x: t.x, y: t.y, d: t.d })) : [] };
      } catch (e) { return { ok: false, msg: String((e && e.message) || e) }; }
    }
    // Reshaping preserves both endpoints and routing. Its preview runs the exact same transaction
    // on a copy, and caches one verdict per pointer tile instead of compiling on every paint frame.
    function reshapeLink(linkId, x, y, o) {
      const links = clone(currentLinks() || []), l = links.find(q => q.id === linkId);
      if (!l) return fail('NOT_FOUND', 'no such belt');
      const before = (o && o.routeBefore) || moveRouting();
      return transact(() => {
        const r = relinkTo(linkId, l.to.prop, Object.assign({}, o, { via: { x, y }, anyLength: true })); if (!r.ok) return r;
        const after = (currentLinks() || []).find(q => q.id === linkId);
        if (!after || !after.path.some(t => t.x === x && t.y === y)) return sendFail('NO_WAYPOINT', 'The belt cannot keep that bend while joining the same machines.', 'NO CLEAR BELT ROUTE THROUGH HERE');
        const no = moveRouteRefusal(before, links); if (no) return no;
        return r;
      }, 'RESHAPE BELT');
    }
    const reshapeMemo = { k: null, v: null };
    function canReshapeLink(linkId, x, y, o) {
      const k = JSON.stringify([seq, linkId, x, y, !!(o && o.flip)]);
      if (reshapeMemo.k !== k) {
        const probe = makeStation(clone(doc)), r = probe.reshapeLink(linkId, x, y, Object.assign({}, o, { routeBefore: liveMoveRouting() }));
        const l = r.ok && (probe.links() || []).find(q => q.id === linkId);
        reshapeMemo.v = l ? Object.assign({}, r, { path: l.path }) : r; reshapeMemo.k = k;
      }
      return clone(reshapeMemo.v);
    }
    // lift link l off the floor (its tiles no other link rides; no snapshot, no emit) — returns the dirty rects
    function liftLink(l) {
      const L = Array.isArray(doc.links) ? doc.links : [], dirty = [], keep = new Set();
      for (const q of L) if (q !== l && q.id !== l.id) for (const t of (q.path || [])) keep.add(tileKey(t.x, t.y));
      for (const t of (l.path || [])) { const k = tileKey(t.x, t.y); if (!keep.has(k) && doc.belts[k]) { delete doc.belts[k]; dirty.push({ x1: t.x, y1: t.y, x2: t.x, y2: t.y }); } }
      doc.links = L.filter(q => q.id !== l.id);
      return dirty;
    }
    // REMOVE A WHOLE BELT (right-click on a belt): the link under tile x,y goes, with every tile no other link rides — one undo
    function removeLinkAt(x, y) {
      const at = linkAtTile(x, y);
      if (!at) return fail('NOT_FOUND', 'no linked belt here');
      snapshot('BELT');
      const dirty = liftLink(at.link);
      emit(dirty, { staticBakeUnchanged: true });
      return { ok: true, id: at.link.id, from: at.link.from.prop, to: at.link.to.prop, tiles: dirty.length };
    }
    /* the belt tiles a machine is hooked to RIGHT NOW (its footprint + 1-tile ring) — REFIT's move ghost reads it
       to say "its belts stay here" when a drag would leave them behind (belts never ride along with a prop) */
    function hookedBelts(propId) {
      const p = doc.props.find(q => q.id === propId);
      if (!p || !CONNECTABLE[p.t]) return [];
      const out = [];
      for (let y = p.y - 1; y <= p.y + (p.h || 1); y++) for (let x = p.x - 1; x <= p.x + (p.w || 1); x++) if (doc.belts[beltKey(x, y)]) out.push({ x, y });
      return out;
    }

    /* ---------- COPY / PASTE / WHOLE LINES (THE HAND, part 2 — 2026-10-11, Andrew's prototype) ----------
       A CLIP is a piece of floor in your hand: its machines (each with what makes it THAT machine — a BAY's role, crew, brief
       and hand-off phrase, an INBOX's name and budget, a junction's routes / passes / verdict / wait, a facing, a door's seal)
       and the belts between them (every link whose two ends are both in it, with the tiles it rides, and the belt under each
       junction), all relative to the clip's top-left tile. What never travels: a connector or plugin bind (a live server
       relationship), an INBOX's project folder, its triggers and webhook secrets (those live in the sidecar, keyed by the old
       INBOX), and a SEND TO that points outside the clip (counted in `dropped`; one that points inside it is re-pointed on
       paste). Crew travels only where the caller's `o.agent(id)` says that agent is on this station.
       pasteLines lays a clip EXACTLY as drawn — every machine where the clip says, every belt tile on clear floor (never over
       another belt, never touching a junction already here), then asks the floor's own reconcile whether every pasted belt
       still joins the two machines it joined and nothing already here was joined into the copy, and asks the compiler whether
       the copy stays a line of its own (a belt laid beside another line's fuses the two) — one undo, all-or-nothing.
       pasteLinesLaid is the fallback: the same clip as a graph, laid out by the layout engine near the spot (LineEdit). */
    const CLIP_CFG_DIRS = ['def', 'done', 'esc'];
    /* a pasted INBOX keeps its line's name, numbered when that name is already SHOWN here ("RESEARCH" → "RESEARCH 2") — by the one
       name key setPropLabel refuses on (final floor lane M32: 'Alpha' pasted beside 'Line Alpha 2' made a second LINE ALPHA 2) */
    //  (numbered by the ONE rule, Pipeline.uniqueLineName — 'BATCH 7' pasted beside itself is BATCH 8, as the lead numbers it; a
    //  stamped / laid shelf line's INBOX name is numbered the same way: wave 2, worldmodel-07)
    function freshIntakeLabel(label, except) {
      const base = String(label || '').trim().slice(0, 48), P = pipelineModule();
      if (!base) return base;
      /* side-effect-free first: every name a line can SHOW is some INBOX's own word, or (an unnamed line numbered past a named one)
         that word + ' N' — so when no INBOX's word is the name or its stem, nothing shows it, and the line graph (which adopts the
         floor's links on a floor that never had them — a stamp mid-way through a fixture changed how later stamps were linked) is
         never asked */
      const key = shownWord(base);
      if (!doc.props.some(q => q.t === 'intake' && !(except && except.has(q.id)) && (w => w === key || key.startsWith(w + ' '))(ownWord(q)))) return base;
      if (!lineNameTaken(base, except)) return base;
      return P && typeof P.uniqueLineName === 'function' ? P.uniqueLineName(base, v => lineNameTaken(v, except)) : base;
    }
    function lineMembers(propId) {
      const line = lineOf(propId);
      return line ? { ids: line.ids.slice(), links: line.links.map(l => l.id) } : null;
    }
    function copyLines(ids, o) {
      const opt = o || {}, set = new Set((ids || []).filter(id => propById(id)));
      if (!set.size) return fail('NOTHING', 'select something to copy first');
      const L = Array.isArray(currentLinks()) ? currentLinks() : [];
      const inClip = L.filter(l => l && l.from && l.to && l.from.prop !== l.to.prop && set.has(l.from.prop) && set.has(l.to.prop));
      /* an OLD SAVE's hand-off belt never travels as a belt (final floor lane M30 — a hand-off is SEND TO, never a belt: a pasted one
         fused the two copied lines into ONE line, one budget). Every link the clip carries is judged by the floor's own end rule
         (beltEndRefusal: no belt out of an OUTBOX, none into an INBOX) — a direct OUTBOX → INBOX belt AND one that runs through a
         junction (OUTBOX → MERGER → INBOX: repair, it pasted as a belt and fused the copy). Such a link stays behind, and so does
         every junction left with no way in or no way out once it is gone (with its belts and tile). The hand-off travels as what
         convertHandoffBelt makes of it: that OUTBOX's SEND TO, when its old belts reach exactly one INBOX in the copy and it sends
         nowhere already; any other old belt is counted (oldBelts) — said, never pasted. */
      const tOf = id => (propById(id) || {}).t;
      const gone = new Set(inClip.filter(l => tOf(l.from.prop) === 'outbox' || tOf(l.to.prop) === 'intake'));
      const deadJ = new Set();
      for (let more = gone.size > 0; more;) {
        more = false;
        for (const id of set) {
          const J = propById(id); if (!J || !isJunction(J) || deadJ.has(id)) continue;
          const mine = inClip.filter(l => l.from.prop === id || l.to.prop === id);
          if (!mine.some(l => gone.has(l))) continue;   // (only a junction an old hand-off belt runs through)
          const live = mine.filter(l => !gone.has(l));
          if (live.some(l => l.to.prop === id) && live.some(l => l.from.prop === id)) continue;
          deadJ.add(id); live.forEach(l => gone.add(l)); more = true;
        }
      }
      // where each OUTBOX's old belts lead: through the junctions that stay behind, to the INBOXes in the copy they reach
      const oldSend = {};
      for (const l of gone) {
        if (tOf(l.from.prop) !== 'outbox') continue;
        const reach = oldSend[l.from.prop] = oldSend[l.from.prop] || new Set(), seen = new Set(), q = [l];
        while (q.length) {
          const k = q.shift(); if (seen.has(k)) continue; seen.add(k);
          if (tOf(k.to.prop) === 'intake') reach.add(k.to.prop);
          else if (deadJ.has(k.to.prop)) for (const n of gone) if (n.from.prop === k.to.prop) q.push(n);
        }
      }
      let oldBelts = 0;
      for (const l of gone) if (tOf(l.from.prop) !== 'outbox' && tOf(l.to.prop) === 'intake' && !deadJ.has(l.from.prop)) oldBelts++;   // (into an INBOX from a step)
      const ps = doc.props.filter(p => set.has(p.id) && !deadJ.has(p.id));
      const ls = inClip.filter(l => !gone.has(l));
      const tiles = new Map();
      for (const l of ls) for (const t of (l.path || [])) { const k = beltKey(t.x, t.y); if (doc.belts[k]) tiles.set(k, { x: t.x, y: t.y, d: doc.belts[k] }); }
      for (const p of ps) if (isJunction(p)) { const k = beltKey(p.x, p.y); if (doc.belts[k]) tiles.set(k, { x: p.x, y: p.y, d: doc.belts[k] }); }
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      const grow = (ax, ay, bx, by) => { x0 = Math.min(x0, ax); y0 = Math.min(y0, ay); x1 = Math.max(x1, bx); y1 = Math.max(y1, by); };
      for (const p of ps) grow(p.x, p.y, p.x + (p.w || 1) - 1, p.y + (p.h || 1) - 1);
      for (const t of tiles.values()) grow(t.x, t.y, t.x, t.y);
      let dropped = 0, crewLeft = 0;
      const nodes = ps.map(p => {
        const n = { oid: p.id, t: p.t, x: p.x - x0, y: p.y - y0, w: p.w || 1, h: p.h || 1 };
        if (p.block === false) n.block = false;
        const r0 = cleanRot(p.r); if (r0) n.r = r0;
        if (p.m) n.m = 1;
        if (typeof opt.turns === 'function' && opt.turns(p.t)) n.turns = 1;
        if (p.t === 'bay') {
          if (p.role && BAY_ROLES[p.role]) n.role = p.role;
          if (typeof p.agentId === 'string' && p.agentId) { if (typeof opt.agent !== 'function' || opt.agent(p.agentId)) n.agentId = p.agentId; else crewLeft++; }
          if (typeof p.brief === 'string' && p.brief.trim()) n.brief = p.brief.slice(0, 2000);
          if (typeof p.hands === 'string' && p.hands.trim()) n.hands = p.hands.slice(0, 160);
        }
        if (p.t === 'bay' && typeof p.label === 'string' && p.label.trim()) n.label = p.label.trim().slice(0, 48);
        if (p.t === 'intake') {
          if (typeof p.label === 'string' && p.label.trim()) n.label = p.label.trim().slice(0, 48);
          if (p.limits && typeof p.limits === 'object') n.limits = Object.assign({}, p.limits);
        }
        const cfg = applyJunctionCfg({}, p); if (Object.keys(cfg).length) n.cfg = cfg;
        if (cleanDoor(p.door)) n.door = p.door;
        const old = p.t === 'outbox' && oldSend[p.id] ? [...oldSend[p.id]] : [];
        const own = p.t === 'outbox' && typeof p.sendTo === 'string' && p.sendTo ? p.sendTo : null;
        const sendTo = own || (old.length === 1 ? old[0] : null);
        if (oldSend[p.id] && (own || old.length !== 1)) oldBelts++;   // (an old hand-off the copy cannot carry as its SEND TO)
        if (sendTo) { if (set.has(sendTo)) n.sendTo = sendTo; else dropped++; }
        return n;
      });
      const links = ls.map(l => {
        const from = { node: l.from.prop, port: l.from.port || 'out' };
        if (Array.isArray(l.from.tags) && l.from.tags.length) from.tags = l.from.tags.slice();
        if (l.from.else) from.else = true;
        return { id: l.id, from, to: { node: l.to.prop }, path: (l.path || []).map(t => ({ x: t.x - x0, y: t.y - y0, d: t.d })) };
      });
      const belts = Array.from(tiles.values()).map(t => ({ x: t.x - x0, y: t.y - y0, d: t.d }));
      return { ok: true, clip: { v: 1, w: x1 - x0 + 1, h: y1 - y0 + 1, x0, y0, n: nodes.length, nb: links.length, nodes, links, belts, dropped, oldBelts, crewLeft } };
    }
    /* may clip go down with its top-left on tile (ax, ay)? Pure (reads the floor, writes nothing): every machine and every belt
       tile is asked of the floor, and EVERY spot that will not take its piece is reported (the ghost paints those red) —
       { ok, error, msg, short, badNodes:[index], badTiles:['x,y'] }. The floor's reconcile is asked by probePaste. */
    function checkPaste(clip, ax, ay) {
      if (!clip || !Array.isArray(clip.nodes) || !clip.nodes.length) return Object.assign(fail('NOTHING', 'there is nothing in hand to paste'), { badNodes: [], badTiles: [] });
      ax |= 0; ay |= 0;
      const badNodes = [], badTiles = [], clipTiles = new Set();
      let first = null;
      const why = (code, msg, short) => { if (!first) first = Object.assign(fail(code, msg), { short }); };
      for (const b of (clip.belts || [])) clipTiles.add(beltKey(ax + b.x, ay + b.y));
      const surfaces = clip.nodes.filter(n => ruleOf(n.t).surface).map(n => ({ x1: ax + n.x, y1: ay + n.y, x2: ax + n.x + n.w - 1, y2: ay + n.y + n.h - 1 }));
      clip.nodes.forEach((n, i) => {
        const f = { x1: ax + n.x, y1: ay + n.y, x2: ax + n.x + n.w - 1, y2: ay + n.y + n.h - 1 };
        let v = checkProp(f, null, n.t);
        if (!v.ok && v.error === 'NEEDS_SURFACE' && surfaces.some(s => f.x1 >= s.x1 && f.x2 <= s.x2 && f.y1 >= s.y1 && f.y2 <= s.y2)) v = { ok: true };   // its table comes with it
        if (!v.ok) {
          badNodes.push(i);
          if (v.error === 'OVERLAP') why('OVERLAP', v.msg, 'SOMETHING ALREADY STANDS WHERE A PIECE GOES');
          else if (v.error === 'OFF_DECK') why('OFF_DECK', v.msg, 'PART OF IT IS OFF THE STATION FLOOR');
          else why(v.error, v.msg, String(v.msg || v.error).toUpperCase());
          return;
        }
        for (let y = f.y1; y <= f.y2; y++) for (let x = f.x1; x <= f.x2; x++) if (doc.belts[beltKey(x, y)]) { badNodes.push(i); why('ON_BELT', 'a belt already runs where a piece of the copy goes', 'A BELT ALREADY RUNS WHERE A PIECE GOES'); return; }
        if (isJunction(n)) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const k = beltKey(f.x1 + dx, f.y1 + dy);
          if (doc.belts[k] && !clipTiles.has(k)) { badNodes.push(i); why('JUNCTION_TOUCH', 'a belt already here would touch a junction of the copy', 'A BELT HERE TOUCHES A JUNCTION OF THE COPY'); return; }
        }
      });
      for (const b of (clip.belts || [])) {
        const x = ax + b.x, y = ay + b.y, k = beltKey(x, y);
        const held=workSpace({x1:x,y1:y,x2:x,y2:y},'belt');
        let bad = null;
        if (held) bad=[held.error,held.msg,held.short];
        else if (!roomAt(x, y)) bad = ['OFF_DECK', 'belts must sit on a deck', 'PART OF IT IS OFF THE STATION FLOOR'];
        else if (doc.belts[k]) bad = ['ON_BELT', 'a belt is already here', 'A BELT IS ALREADY HERE'];
        else {
          const pid = propAt(x, y), p = pid && propById(pid);
          if (p && (p.block !== false || isJunction(p))) bad = ['ON_PROP', 'something stands where a belt of the copy runs', 'SOMETHING STANDS WHERE A BELT RUNS'];
          else for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {   // (a junction already here would read the tile as one of its lanes)
            const q = propAt(x + dx, y + dy), qp = q && propById(q);
            if (qp && isJunction(qp)) { bad = ['NEAR_JUNCTION', 'a belt of the copy would touch a junction already here', 'A BELT WOULD TOUCH A JUNCTION HERE']; break; }
          }
        }
        if (bad) { badTiles.push(k); why(bad[0], bad[1], bad[2]); }
      }
      if (first) return Object.assign(first, { badNodes, badTiles });
      return { ok: true, badNodes, badTiles };
    }
    // lay one clip node down (no snapshot, no emit): its id, everything it carries, sanitized the way every setter sanitizes it
    function clipProp(n, ax, ay, o, newLabels) {
      const p = { id: 'p' + newNid(), t: n.t, x: (ax | 0) + n.x, y: (ay | 0) + n.y, w: Math.max(1, n.w | 0 || 1), h: Math.max(1, n.h | 0 || 1) };
      clipExtras(p, n, o, newLabels);
      return p;
    }
    function clipExtras(p, n, o, newLabels) {
      if (n.block === false) p.block = false;
      const r0 = cleanRot(n.r); if (r0) p.r = r0; else delete p.r;
      if (n.m) p.m = 1;
      if (p.t === 'bay') {
        if (n.role && BAY_ROLES[n.role]) p.role = n.role;
        if (typeof n.agentId === 'string' && n.agentId && (!o || typeof o.agent !== 'function' || o.agent(n.agentId))) p.agentId = n.agentId; else delete p.agentId;
        if (typeof n.brief === 'string' && n.brief.trim()) p.brief = n.brief.slice(0, 2000);
        if (typeof n.hands === 'string' && n.hands.trim()) p.hands = n.hands.replace(/\s+/g, ' ').trim().slice(0, 160);
      }
      if (p.t === 'bay' && typeof n.label === 'string' && n.label.trim()) p.label = n.label.trim().slice(0, 48);
      if (p.t === 'intake') {
        if (typeof n.label === 'string' && n.label.trim()) { const nm = freshIntakeLabel(n.label, newLabels); if (nm) p.label = nm; }
        if (newLabels) newLabels.delete(p.id);   // (named now: the next pasted INBOX's name is judged against this one's)
        if (n.limits && typeof n.limits === 'object') { const nl = normalizeLimits(n.limits); if (nl) p.limits = { maxHops: nl.maxHops, maxUsdPerMessage: nl.maxUsdPerMessage, maxUsdPerDay: nl.maxUsdPerDay }; }
      }
      if (n.cfg) applyJunctionCfg(p, n.cfg);
      if (cleanDoor(n.door)) p.door = n.door;
    }
    // the clip's machines, mounted ones last (a lamp goes down after the table it stands on)
    const clipOrder = clip => clip.nodes.map((n, i) => i).sort((a, b) => { const ma = ruleOf(clip.nodes[a].t), mb = ruleOf(clip.nodes[b].t); return ((ma.mount === 'surface' || ma.stack) ? 1 : 0) - ((mb.mount === 'surface' || mb.stack) ? 1 : 0) || a - b; });
    function pasteLines(clip, ax, ay, o) {
      const c = checkPaste(clip, ax, ay);
      if (!c.ok) return c;
      ax |= 0; ay |= 0;
      const linked = Array.isArray(currentLinks());
      return transact(() => {
        const map = {}, made = [], dirty = [], cell = (x, y) => ({ x1: x, y1: y, x2: x, y2: y }), fresh = new Set();
        for (const i of clipOrder(clip)) {
          const n = clip.nodes[i], p = clipProp(n, ax, ay, o, null);   // (each piece is named before it goes down: the copy's earlier INBOXes already count)
          const v = checkProp(propFootprint(p), null, p.t);
          if (!v.ok) return Object.assign(v, { short: 'A PIECE OF THE COPY CANNOT STAND THERE' });
          mintIntakeLine(p, doc.props);
          doc.props.push(p); propIdx = null; propIdIdx = null; fresh.add(p.id);
          map[n.oid] = p.id; made.push(p.id); dirty.push(propFootprint(p));
        }
        for (const b of (clip.belts || [])) {
          if (!DIRS[b.d]) return fail('BAD_DIR', 'bad belt direction');
          const x = ax + b.x, y = ay + b.y, k = beltKey(x, y);
          if (doc.belts[k]) return Object.assign(fail('ON_BELT', 'a belt is already here'), { short: 'A BELT IS ALREADY HERE' });
          doc.belts[k] = b.d; dirty.push(cell(x, y));
        }
        const placed = [];
        if (linked) {
          const links = Array.isArray(doc.links) ? doc.links.slice() : [];
          for (const l of (clip.links || [])) {
            const from = { prop: map[l.from.node], port: l.from.port || 'out' };
            if (Array.isArray(l.from.tags) && l.from.tags.length) from.tags = l.from.tags.slice();
            if (l.from.else) from.else = true;
            const link = { id: nextLinkId(links), from, to: { prop: map[l.to.node], port: 'in' }, path: (l.path || []).map(t => ({ x: ax + t.x, y: ay + t.y, d: t.d })) };
            if (!link.from.prop || !link.to.prop) return fail('BAD_CLIP', 'a belt of the copy has lost an end');
            links.push(link); placed.push(link);
          }
          doc.links = links;
          // the floor's own judge: every pasted belt still joins its two machines, and nothing already here joined the copy
          const after = currentLinks() || [], mine = new Set(made);
          for (const l of placed) {
            const k = after.find(q => q.id === l.id);
            if (!k || k.from.prop !== l.from.prop || k.to.prop !== l.to.prop) return Object.assign(fail('BELT_LOST', 'a belt of the copy would not hold here'), { short: 'A BELT OF THE COPY WOULD NOT HOLD HERE' });
          }
          const ours = new Set(placed.map(l => l.id));
          if (after.some(q => !ours.has(q.id) && (mine.has(q.from.prop) || mine.has(q.to.prop)))) return Object.assign(fail('JOINS_FLOOR', 'the copy would join a belt already here'), { short: 'IT WOULD JOIN A BELT ALREADY HERE' });
          // …and no belt of the copy runs beside another line's: the compiler joins belts that touch into ONE line (one line id,
          // one budget — the 10-09 P0), so the copy must stay a line of its own (the check applyLineLayout makes)
          sendMemo.k = null;
          const comps = sendGraph();
          if (comps && comps.comps.some(c => c.props.some(id => mine.has(id)) && c.props.some(id => !mine.has(id))))
            return sendFail('JOINS_FLOOR', 'the copy would join another line: a belt of it runs right beside that line', 'ANOTHER LINE IS TOO CLOSE');
          for (const id of made) { const J = propById(id); if (J && isJunction(J)) syncJunctionCfg(J); }
          // …and a copy never brings a work-line circle onto the floor (a legacy floor's — NO CIRCLE BUT A LOOP'S)
          const cl = circleAmong(currentLinks() || [], doc.belts, mine);
          if (cl) return circleFail('THIS ' + machineWord(propById(cl.from.prop)), 'THAT ' + machineWord(propById(cl.to.prop)), cl.from.prop, cl.to.prop);
        }
        // SEND TO inside the copy points at the copy's own INBOX
        for (const n of clip.nodes) if (n.sendTo && map[n.sendTo] && map[n.oid]) { const P = propById(map[n.oid]); if (P && P.t === 'outbox') P.sendTo = map[n.sendTo]; }
        emit(dirty.concat(sealRoomRects(made.map(propById))), { staticBakeUnchanged: !clip.nodes.some(n => n.t === 'airlock') });
        return { ok: true, ids: made, map, links: placed.map(l => l.id), belts: (clip.belts || []).length };
      }, (o && typeof o.label === 'string' && o.label) || 'PASTE');
    }
    // the full verdict on a probe copy (the real paste, thrown away) — the ghost asks this only when checkPaste said yes
    function probePaste(clip, ax, ay) {
      try {
        const probe = makeStation(clone(doc));
        const r = probe.pasteLines(clip, ax, ay);
        return r && r.ok ? { ok: true } : { ok: false, error: r && r.error, msg: r && r.msg, short: r && r.short };
      } catch (e) { return { ok: false, error: 'THREW', msg: String((e && e.message) || e) }; }
    }
    /* the clip as the layout engine's graph (workflow machines only — a lamp has no lane to lay out): fresh node ids no prop
       can hold, every link without its drawn path. pasteLinesLaid writes the engine's layout of it, one undo. */
    function clipGraph(clip, o) {
      if (!clip || !Array.isArray(clip.nodes) || !clip.nodes.length) return fail('NOTHING', 'there is nothing in hand');
      if (clip.nodes.some(n => !LINK_MACHINES[n.t])) return fail('NOT_LINE', 'only conveyor pieces can be laid out to fit');
      const idOf = oid => 'clip:' + clip.nodes.findIndex(n => n.oid === oid);
      const nodes = clip.nodes.map((n, i) => {
        const g = { id: 'clip:' + i, t: n.t, w: n.w, h: n.h };
        if (n.block === false) g.block = false;
        if (n.role && BAY_ROLES[n.role]) g.role = n.role;
        if (typeof n.agentId === 'string' && n.agentId && (!o || typeof o.agent !== 'function' || o.agent(n.agentId))) g.agentId = n.agentId;
        if (n.t === 'intake' && n.label) g.label = n.label;
        if (n.t === 'intake' && n.limits) g.limits = Object.assign({}, n.limits);
        if (n.cfg) g.cfg = Object.assign({}, n.cfg);
        return g;
      });
      const links = (clip.links || []).map(l => ({ id: l.id, from: Object.assign({}, l.from, { node: idOf(l.from.node) }), to: { node: idOf(l.to.node) } }));
      return { ok: true, graph: { nodes, links } };
    }
    function pasteLinesLaid(clip, L, o) {
      const g = clipGraph(clip, o);
      if (!g.ok) return g;
      return transact(() => {
        const r = applyLineLayout(g.graph, L);
        if (!r || !r.ok) return r || fail('NOT_APPLIED', 'the copy could not be laid out');
        const map = {}, made = [], fresh = new Set();
        clip.nodes.forEach((n, i) => { const id = r.ids['clip:' + i]; if (id) { map[n.oid] = id; made.push(id); fresh.add(id); } });
        // a copy never brings a work-line circle onto the floor (NO CIRCLE BUT A LOOP'S — the layout synced each junction's lanes)
        const cl = circleAmong(currentLinks() || [], doc.belts, fresh);
        if (cl) return circleFail('THIS ' + machineWord(propById(cl.from.prop)), 'THAT ' + machineWord(propById(cl.to.prop)), cl.from.prop, cl.to.prop);
        /* the layout just synced each junction's compass from the lanes IT laid (applyLineLayout step 6) — the clip's compass is
           the old floor's (or a turned one's), so it never goes back on: a stale LOOP done / FILTER route re-tagged the next lane
           drawn out of it (repair 2026-10-11). Everything else the clip carries (passes, verdict, wait, buffer) still lands. */
        const laidNode = n => {
          if (!n.cfg) return n;
          const cfg = Object.assign({}, n.cfg); delete cfg.routes; for (const f of CLIP_CFG_DIRS) delete cfg[f];
          return Object.assign({}, n, { cfg });
        };
        /* the layout laid each INBOX with the clip's raw name (the original line's own): unnamed first, so each copied line is
           named in turn against the floor and the copy's earlier lines — by the name each LINE shows (lineNameTaken), the way a
           plain paste names each INBOX before it goes down */
        for (const id of fresh) { const q = propById(id); if (q && q.t === 'intake') delete q.label; }
        clip.nodes.forEach(n => {
          const p = propById(map[n.oid]); if (!p) return;
          const keep = { x: p.x, y: p.y, w: p.w, h: p.h };
          clipExtras(p, laidNode(n), o, null);
          Object.assign(p, keep);   // (a laid-out machine keeps the spot the engine gave it)
          if (n.sendTo && map[n.sendTo] && p.t === 'outbox') p.sendTo = map[n.sendTo];
        });
        emit(made.map(id => propFootprint(propById(id))), { staticBakeUnchanged: true });
        return { ok: true, ids: made, map, links: (r.links || []).slice(), laid: true };   // (the belts the layout laid, as pasteLines reports its own)
      }, 'PASTE');
    }
    /* DELETE LINE: every machine of the line holding propId, every belt between them (the tiles no other line rides) and the
       belts under its junctions — one undo. Any SEND TO pointing into the line's INBOXes is let go (its target is gone). */
    function removeLine(propId) {
      const line = lineOf(propId);
      if (!line) return fail('NOT_LINKED', 'this machine is not on a line that builds by links');
      return transact(() => {
        const dirty = [], mine = new Set(line.ids);
        for (const l of line.links) for (const d of liftLink(l)) dirty.push(d);
        const others = Array.isArray(doc.links) ? doc.links : [];
        const ridden = new Set(); for (const l of others) for (const t of (l.path || [])) ridden.add(beltKey(t.x, t.y));
        for (const id of line.ids) { const p = propById(id); if (p && isJunction(p)) { const k = beltKey(p.x, p.y); if (doc.belts[k] && !ridden.has(k)) { delete doc.belts[k]; dirty.push({ x1: p.x, y1: p.y, x2: p.x, y2: p.y }); } } }
        for (const id of line.ids) { const p = propById(id); if (p) dirty.push(propFootprint(p)); }
        doc.props = doc.props.filter(p => !mine.has(p.id));
        for (const p of doc.props) if (p.sendTo && mine.has(p.sendTo)) delete p.sendTo;
        dropRoomIdx();
        emit(dirty, { staticBakeUnchanged: true });
        return { ok: true, ids: line.ids.slice(), links: line.links.map(l => l.id) };
      }, 'LINE');
    }
    /* take these belts up whole (box select's belts, a selection's DELETE): each link by id, with every tile no other link
       rides, plus any loose belt tiles named — no snapshot of its own (call it inside a transact, or it takes one).
       o.junctions (repair 2026-10-11): the junctions the caller is about to remove — the belt tile under each one whose EVERY link
       goes too is taken up with them (a junction's own tile is no link's, so it stayed behind as a loose belt where the junction
       stood, and a CUT line could not be pasted back in place). A junction that keeps a link keeps its tile: the floor rejoins
       the belt it sat on. The rule removeLine applies. */
    function removeLinks(linkIds, tiles, o) {
      const want = new Set(linkIds || []);
      if (!batchDepth) snapshot((want.size + (tiles || []).length) === 1 ? 'BELT' : 'BELTS');
      const L = Array.isArray(currentLinks()) ? currentLinks() : [], dirty = [];
      const under = [];
      for (const id of ((o && o.junctions) || [])) {
        const J = propById(id), mine = J && isJunction(J) ? L.filter(l => l.from.prop === id || l.to.prop === id) : [];
        if (mine.length && mine.every(l => want.has(l.id))) under.push({ x: J.x, y: J.y });
      }
      for (const l of L.filter(q => want.has(q.id))) for (const d of liftLink(l)) dirty.push(d);
      const ridden = new Set(); for (const l of (Array.isArray(doc.links) ? doc.links : [])) for (const t of (l.path || [])) ridden.add(beltKey(t.x, t.y));
      for (const t of (tiles || []).concat(under.filter(q => !ridden.has(beltKey(q.x, q.y))))) { const k = beltKey(t.x, t.y); if (doc.belts[k]) { delete doc.belts[k]; dirty.push({ x1: t.x | 0, y1: t.y | 0, x2: t.x | 0, y2: t.y | 0 }); } }
      emit(dirty, { staticBakeUnchanged: true });
      return { ok: true, tiles: dirty.length };
    }

    /* ---------- STARTER-LINE BLUEPRINTS (the beginner onramp, 2026-08-04) ----------
       A blueprint stamps a whole pre-wired conveyor layout — machines + belts — as ONE mutation
       behind ONE snapshot, so a single UNDO removes the entire line (per-piece stamping would
       burn an undo slot per prop and leave half-lines on a mid-stamp failure). Editing a working
       thing teaches; assembling from parts gatekeeps — so bays stamp UNBOUND (the existing amber
       "NO AGENT — CLICK" nag is the built-in next step) and the FILTER stamps pre-configured
       (routes + def) so a fresh stamp never introduces a warn the Commander didn't cause.
       Placement is all-or-nothing and requires CLEAR DECK for every tile: each machine passes the
       same checkProp a hand placement runs, each belt tile passes beltPlaceable, and nothing may
       stamp over an existing belt (overwriting a laid lane, or burying one under a dock, would
       corrupt a line the Commander already built — BELT_BURIED must never be stampable). */
    function blueprintById(id, name) { const bp = BLUEPRINTS.find(b => b.id === id) || null, at = bp && name ? bp.props.findIndex(s => s.t === 'intake') : -1; return at < 0 || bp.props[at].label ? bp : Object.assign({}, bp, { props: bp.props.map((s, i) => i === at ? Object.assign({}, s, { label: name }) : s) }); }   // (name: its tile's, for the first INBOX, numbered like a pre-labeled one; a line that brings its own keeps it)
    function checkBlueprint(bp, tx, ty) {
      if (!bp) return fail('NOT_FOUND', 'no such blueprint');
      tx |= 0; ty |= 0;
      for (const s of bp.props) {
        const x1 = tx + s.x, y1 = ty + s.y, x2 = x1 + s.w - 1, y2 = y1 + s.h - 1;
        const v = checkProp({ x1, y1, x2, y2 }, null, s.t);
        if (!v.ok) return v;
        for (let yy = y1; yy <= y2; yy++) for (let xx = x1; xx <= x2; xx++)
          if (doc.belts[beltKey(xx, yy)]) return fail('ON_BELT', 'a belt is already here');
      }
      for (const b of bp.belts) {
        const x = tx + b.x, y = ty + b.y;
        const v = beltPlaceable(x, y);
        if (!v.ok) return v;
        if (doc.belts[beltKey(x, y)]) return fail('ON_BELT', 'a belt is already here');
      }
      return { ok: true };
    }
    const canPlaceBlueprint = (id, tx, ty) => checkBlueprint(blueprintById(id), tx, ty);
    /* SET UP BEFORE YOU PLACE (2026-09-28): `opts` = { name, limits, maxIter } from the shelf card. They ride IN the stamp —
       the INBOX's budget through the same normalizer setPropLimits uses, the LOOP's pass cap through the same clamp its
       card uses — inside the ONE snapshot, so one UNDO still removes the whole line. */
    // a stamped BAY of a role the caller gave instructions for carries them (the bounds setPropBrief / setPropHands keep)
    function stampBrief(prop, briefs) {
      const b = prop && prop.t === 'bay' && prop.role && briefs && typeof briefs === 'object' ? briefs[prop.role] : null;
      if (!b || typeof b !== 'object') return;
      const does = typeof b.does === 'string' ? b.does.trim().slice(0, 2000) : '', hands = typeof b.hands === 'string' ? b.hands.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
      if (does && !prop.brief) prop.brief = does;
      if (hands && !prop.hands) prop.hands = hands;
    }
    function stampBlueprint(id, tx, ty, opts) {
      const bp = blueprintById(id, opts && opts.name);
      const v = checkBlueprint(bp, tx, ty);
      if (!v.ok) return v;
      tx |= 0; ty |= 0;
      const ov = (opts && typeof opts === 'object') ? opts : {};
      // a pre-labeled INBOX (ALLOWANCE DESK) is numbered past a name the floor already shows — judged on the floor BEFORE the stamp
      // (stamped twice it made two LINE ALLOWANCE that setPropLabel would refuse: wave 2, worldmodel-07)
      const fresh = {};
      for (const s of bp.props) if (s.t === 'intake' && typeof s.label === 'string' && s.label.trim() && !(s.label in fresh)) fresh[s.label] = freshIntakeLabel(s.label);
      snapshot();   // ONE undo slot for the whole line
      const ids = [], dirty = [];
      for (const s of bp.props) {
        const prop = { id: 'p' + newNid(), t: s.t, x: tx + s.x, y: ty + s.y, w: s.w, h: s.h };
        if (s.block === false) prop.block = false;
        if (s.role && BAY_ROLES[s.role]) prop.role = s.role;   // guided workflows: the dock stamps carrying its ROLE (see BAY_ROLES)
        /* an INBOX may stamp pre-labeled and pre-budgeted (ALLOWANCE DESK, 2026-08-30) — through the
           SAME normalizer setPropLimits uses, so a blueprint can never write a number the executor
           would read differently. Both fields already round-trip via migrate()'s prop whitelist. */
        if (s.t === 'intake' && typeof s.label === 'string' && s.label.trim()) prop.label = fresh[s.label] || s.label.trim().slice(0, 48);
        if (s.t === 'intake' && s.limits) {
          const nl = normalizeLimits(s.limits);
          if (nl) prop.limits = { maxHops: nl.maxHops, maxUsdPerMessage: nl.maxUsdPerMessage, maxUsdPerDay: nl.maxUsdPerDay };
        }
        applyJunctionCfg(prop, s);   // the FILTER's routes/def ride in pre-configured
        if (s.t === 'intake' && ov.limits && typeof ov.limits === 'object') {
          const nl = normalizeLimits(Object.assign({}, prop.limits || {}, ov.limits));
          if (nl) prop.limits = { maxHops: nl.maxHops, maxUsdPerMessage: nl.maxUsdPerMessage, maxUsdPerDay: nl.maxUsdPerDay };
        }
        if (s.t === 'loop' && ov.maxIter != null) applyJunctionCfg(prop, { maxIter: ov.maxIter });
        stampBrief(prop, ov.briefs);   // (a shelf line's steps land with their role's instructions — one undo with the line)
        mintIntakeLine(prop, doc.props);
        doc.props.push(prop);
        ids.push(prop.id);
        dirty.push({ x1: prop.x, y1: prop.y, x2: prop.x + prop.w - 1, y2: prop.y + prop.h - 1 });
      }
      for (const b of bp.belts) {
        const x = tx + b.x, y = ty + b.y;
        doc.belts[beltKey(x, y)] = b.d;
        dirty.push({ x1: x, y1: y, x2: x, y2: y });
      }
      emit(dirty.concat(sealRoomRects(doc.props.filter(q => ids.includes(q.id)))), { staticBakeUnchanged: !bp.props.some(s => s.t === 'airlock') });   // machines + belts only, unless it brings a door
      return { ok: true, ids, props: bp.props.length, belts: bp.belts.length };
    }

    /* WHERE A ROOM'S NAME IS PAINTED (2026-10-13, Andrew: "a huge delay in build mode"). The bake reads a room's name in one
       place: the faint plate it stencils at the bottom-right corner of the room's bounding box (StationBake buildBase, a
       24-char cap at 7px — well inside one chunk reach of that corner). A rename used to emit [] and re-bake the whole
       station (~6 s on a large floor); it now names that corner, so only the chunks around the plate re-bake. */
    /* ...AND ONLY THE TEXT (2026-10-14, the busy-station walk: a rename still froze BUILD MODE ~0.4 s re-baking two chunks).
       The plate is its own pixels and nothing else: 24 chars at 7px written rightward from 28px inside the box's right edge,
       baseline 4px above its bottom — tiles x2-3..x2+12 of its bottom row hold it in any font (<= 7px a glyph). No wall
       paints differently for a name, so the rect carries no wall reach (pad 0; StationBake pads every other rect by its
       dirty reach): one chunk instead of two around most plates. */
    function nameplateRect(rm) {
      let x2 = -Infinity, y2 = -Infinity;
      for (const r of rm.rects) { if (r.x2 > x2) x2 = r.x2; if (r.y2 > y2) y2 = r.y2; }
      return { x1: x2 - 3, y1: y2, x2: x2 + 12, y2, pad: 0 };
    }
    function renameRoom(id, name) {
      const rm = doc.rooms[id];
      if (!rm) return fail('NOT_FOUND', 'no such room');
      const nm = String(name || '').slice(0, 24) || rm.name;
      if (nm === rm.name) return { ok: true };   // no-op: don't burn an undo slot / wipe redo
      snapshot();
      rm.name = nm;
      emit([nameplateRect(rm)]);
      return { ok: true };
    }

    const startHistory = (skip) => { undoStack.length = redoStack.length = 0; if (skip > 0) idStart = { of: doc.meta.createdAt, from: doc._nid + Math.floor(skip) }; };   // UNDO starts here: what setup placed is not the person's edit. skip: a number of this window's own, so that two windows open on one station never give two new things the same id (the later save would put one in the place of the other)
    const asItCame = aid => { const came = makeStation(WorldModel.starterDoc()), floor = d => JSON.stringify([d.rooms, d.order, d.props, d.belts, d.edges, d.links, Object.assign({}, d.meta, { createdAt: 0 })]); if (aid) came.ensureWorkstation(aid); return floor(serialize()) === floor(came.serialize()); };
    // Whole-layout changes use the same single-step history and invalidation as ordinary REFIT edits. Assemble and validate before touching the live doc.
    function replaceLayout(layout, setup, crew) {   // crew: who is on the station now. A kept layout still names an agent deleted since: their places come back free
      if (!layout || layout.schema !== 'starnet.station' || !Array.isArray(layout.props) || !layout.rooms) return fail('BAD_LAYOUT');
      const candidate = migrate(clone(layout)); if (Array.isArray(crew)) for (const id of new Set(candidate.props.map(p => p.agentId))) if (id && !crew.includes(id)) freePlaces(candidate, id);
      if (!candidate.order.length || new Set(candidate.props.map(p => p.id)).size !== candidate.props.length) return fail('BAD_LAYOUT');
      const probe = makeStation(clone(candidate));
      for (const rid of candidate.order) {
        const room = candidate.rooms[rid];
        if (!room.rects.length || room.rects.some(r => ![r.x1,r.y1,r.x2,r.y2].every(Number.isFinite))) return fail('BAD_LAYOUT');
        const placed = probe.canPlaceRoom(room.rects, room.kind, rid);
        if (!placed.ok) return placed;
      }
      /* A TABLE IS CHECKED WITHOUT WHAT STANDS ON IT (2026-11-24). Each prop is asked whether it could stand where it stands,
         against everything else. A mug passes: its table is its host. The table did not: the mug on it is a prop on its tiles,
         and a table has no host, so any layout holding a table with something on it was refused as OVERLAP. Laying a whole
         station out again keeps the main room through here, so one lamp on a side table there refused the build: the room
         "could not be kept as it stands". What rides a table is checked against that table in its own turn. */
      for (const p of candidate.props) {
        let riders = null;
        if (ruleOf(p.t).surface) {
          riders = new Set();
          for (const q of candidate.props) {
            const rq = ruleOf(q.t);
            if (q.id !== p.id && (rq.stack || rq.mount === 'surface') && q.x >= p.x && q.x + (q.w || 1) <= p.x + (p.w || 1) && q.y >= p.y && q.y + (q.h || 1) <= p.y + (p.h || 1)) riders.add(q.id);
          }
        }
        const placed = probe.canPlaceProp(p.t,p.x,p.y,p.w,p.h,p.id,riders);
        if (!placed.ok) return placed;
      }
      const next = makeStation(candidate);
      const owners = [...new Set(doc.props.filter(p => p.agentId).map(p => p.agentId))];
      for (const aid of owners) {
        const placed = next.ensureWorkstation(aid); if (!placed.ok) return placed;
      }
      const prepared = next.serialize();
      prepared.meta.createdAt = doc.meta.createdAt;
      for (const k of ['workflowDrafts','workflows']) { if (doc.meta[k]) prepared.meta[k] = clone(doc.meta[k]); else delete prepared.meta[k]; }
      snapshot(); if (setup === true && asItCame(owners[0])) startHistory();   // nothing on the floor but what it came with (a reload empties the list, so its length says nothing)
      delete doc.meta.roomEquipment;
      restore(prepared);
      emit([], {global:true});
      return {ok:true};
    }

    /* WHAT AN UNDO TOOK BACK, AND WHERE (THE HAND, 2026-10-10 — additive): the footprints of every machine that came,
       went or moved between two states, and every belt tile that changed — plus a word for it: the label the edit was
       taken under, else one read off the diff (the one machine that came or went, BELT, MOVE). Read off the two snapshots
       themselves, so it can never name an edit that did not happen. */
    const LABEL_OF = { intake: 'INBOX', bay: 'WORKSTATION', outbox: 'OUTBOX', splitter: 'SPLITTER', merger: 'MERGER', joiner: 'JOINER', filter: 'FILTER', loop: 'LOOP' };
    function editDiff(a, b) {
      const rects = [], pa = new Map(), pb = new Map();
      for (const p of (a.props || [])) pa.set(p.id, p);
      for (const p of (b.props || [])) pb.set(p.id, p);
      const foot = p => ({ x1: p.x, y1: p.y, x2: p.x + (p.w || 1) - 1, y2: p.y + (p.h || 1) - 1 });
      const came = [], went = [], moved = [];
      for (const [id, p] of pb) { const q = pa.get(id); if (!q) came.push(p); else if (q.x !== p.x || q.y !== p.y || q.w !== p.w || q.h !== p.h) moved.push(p); else if (JSON.stringify(q) !== JSON.stringify(p)) rects.push(foot(p)); }
      for (const [id, p] of pa) if (!pb.has(id)) went.push(p);
      for (const p of came.concat(went)) rects.push(foot(p));
      for (const p of moved) { rects.push(foot(p)); rects.push(foot(pa.get(p.id))); }
      const ba = a.belts || {}, bb = b.belts || {};
      let belts = 0;
      for (const k in ba) if (ba[k] !== bb[k] && rects.length < 400) { const q = k.split(','); rects.push({ x1: +q[0], y1: +q[1], x2: +q[0], y2: +q[1] }); belts++; }
      for (const k in bb) if (!(k in ba) && rects.length < 400) { const q = k.split(','); rects.push({ x1: +q[0], y1: +q[1], x2: +q[0], y2: +q[1] }); belts++; }
      /* ROOMS SAY THEIR NAME TOO (walk 10-14: undoing a stamped room floated a generic UNDID · EDIT): a room that came or went is
         ROOM (a hallway HALLWAY) — it outranks the pieces that left or returned with it; a room only renamed is ROOM NAME, only
         re-floored FLOOR, only re-clad WALLS, otherwise ROOM. `at` = the changed rooms' rects, where the word floats when no
         machine or belt moved (never fed to the re-bake: restoreEmit reads the rooms itself). */
      const ra = a.rooms || {}, rb = b.rooms || {}, at = [], roomCame = [], roomChanged = [];
      for (const id of new Set(Object.keys(ra).concat(Object.keys(rb)))) {
        const x = ra[id], y = rb[id];
        if (x && y && JSON.stringify(x) === JSON.stringify(y)) continue;
        if (!x || !y) roomCame.push(x || y); else roomChanged.push([x, y]);
        for (const r of ((x && x.rects) || []).concat((y && y.rects) || [])) if (at.length < 60) at.push({ x1: r.x1, y1: r.y1, x2: r.x2, y2: r.y2 });
      }
      const ROOM_PART = { name: 'ROOM NAME', floorStyle: 'FLOOR', floorMat: 'FLOOR', floorPaint: 'FLOOR', wallStyle: 'WALLS', wallMat: 'WALLS', hullStyle: 'WALLS', hullMat: 'WALLS', finish: 'FITTINGS' };
      const partOf = ([x, y]) => { const w = new Set(); for (const k of new Set(Object.keys(x).concat(Object.keys(y)))) if (JSON.stringify(x[k]) !== JSON.stringify(y[k])) w.add(ROOM_PART[k] || 'ROOM'); return w.size === 1 ? [...w][0] : 'ROOM'; };
      const roomWord = roomCame.length + roomChanged.length > 1 ? (roomCame.length + roomChanged.length) + ' ROOMS'
        : roomCame.length ? (roomCame[0].kind === 'corridor' ? 'HALLWAY' : 'ROOM')
        : roomChanged.length ? partOf(roomChanged[0]) : '';
      const one = came.length + went.length === 1 ? (came[0] || went[0]) : null;
      const word = roomCame.length ? roomWord
        : one ? (LABEL_OF[one.t] || String(one.t).toUpperCase().replace(/_/g, ' '))
        : (came.length + went.length > 1) ? (came.length + went.length) + ' PIECES'
        : moved.length ? 'MOVE' : belts ? 'BELT' : rects.length ? 'SETTINGS' : roomWord || 'EDIT';
      return { rects, word, at };
    }
    /* AN UNDO RE-BAKES ONLY WHAT IT PUT BACK (2026-10-13, Andrew: "a huge delay in build mode"). undo()/redo() used to
       emit [] — re-bake the whole station — for every slot, so Ctrl+Z on one stool froze BUILD MODE for ~6 s on a
       218-prop floor. The patch now says what the forward edit said, read off the two snapshots: a slot that changed only
       machines, belts, links or pipeline edges (no airlock) leaves the bake alone; changed rooms re-bake their own rects,
       old and new (a renamed one its name plate too); anything the bake reads station-wide — a re-clad shell, the
       trunk/spawn rooms, the room order, any airlock (a sealed room drops every doorway it has) — is a global edit, so
       every chunk re-bakes exactly as before. */
    function restoreEmit(a, b, d) {
      const same = (x, y) => JSON.stringify(x === undefined ? null : x) === JSON.stringify(y === undefined ? null : y);
      const everything = () => emit([], { global: true });
      if (!same(a.meta, b.meta)) return everything();
      const ra = a.rooms || {}, rb = b.rooms || {};
      const common = id => id in ra && id in rb;
      if (!same((a.order || []).filter(common), (b.order || []).filter(common))) return everything();
      const air = new Map();   // airlocks that came, went, moved or changed state
      for (const p of (a.props || [])) if (p.t === 'airlock') air.set(p.id, JSON.stringify(p));
      for (const p of (b.props || [])) if (p.t === 'airlock') { const k = JSON.stringify(p); if (air.get(p.id) === k) air.delete(p.id); else air.set(p.id, k); }
      if (air.size) return everything();
      const rects = [];
      for (const id of new Set(Object.keys(ra).concat(Object.keys(rb)))) {
        const x = ra[id], y = rb[id];
        if (same(x, y)) continue;
        if (x && y && ((x.hullStyle || null) !== (y.hullStyle || null) || (x.hullMat || null) !== (y.hullMat || null))) return everything();
        if (x && y && x.name !== y.name) rects.push(nameplateRect(x), nameplateRect(y));
        if (x && y && same(Object.assign({}, x, { name: null }), Object.assign({}, y, { name: null }))) continue;   // only renamed: just the plate
        for (const r of ((x && x.rects) || []).concat((y && y.rects) || [])) rects.push({ x1: r.x1, y1: r.y1, x2: r.x2, y2: r.y2 });
      }
      return rects.length ? emit(rects.concat(d.rects)) : emit(d.rects, { staticBakeUnchanged: true });
    }
    function undo() {
      if (!undoStack.length) return fail('NOTHING', 'nothing to undo');
      const cur = snap(), back = undoStack.pop();
      if (back._label) cur._label = back._label;
      redoStack.push(cur);
      const d = editDiff(cur, back);
      restore(back);
      restoreEmit(cur, back, d);
      return { ok: true, label: back._label || d.word, rects: d.rects.length ? d.rects : d.at, ...flowsMoved(cur, back) };   // a room-only edit floats over its room
    }
    function redo() {
      if (!redoStack.length) return fail('NOTHING', 'nothing to redo');
      const cur = snap(), fwd = redoStack.pop();
      if (fwd._label) cur._label = fwd._label;
      undoStack.push(cur);
      const d = editDiff(cur, fwd);
      restore(fwd);
      restoreEmit(cur, fwd, d);
      return { ok: true, label: fwd._label || d.word, rects: d.rects.length ? d.rects : d.at, ...flowsMoved(cur, fwd) };
    }
    const canUndo = () => undoStack.length > 0, canRedo = () => redoStack.length > 0, flowsMoved = (a, b) => JSON.stringify(a.meta?.workflows || []) === JSON.stringify(b.meta?.workflows || []) ? {} : { flows: true };   // flows: workflows made in WORK changed, so a schedule may wait now

    /* ---------- projection → the v7 MAP-shaped geometry the bake consumes ---------- */
    function projectGeometry(walls = {}, walkOnly = false) {
      const b = bounds();
      const ox = b.minTx - MARGIN, oy = b.minTy - MARGIN;       // world → local offset
      const COLS = (b.maxTx - b.minTx) + 1 + MARGIN * 2;
      const ROWS = (b.maxTy - b.minTy) + 1 + MARGIN * 2;
      const idx = (x, y) => y * COLS + x;
      const zoneGrid = new Array(COLS * ROWS).fill(null);
      const zones = {};            // id → local bounding rect
      const allRects = [];         // [{z,x1,y1,x2,y2}] local
      const ROOM_IDS = [];
      const corridor = {};

      for (const id of doc.order) {
        const rm = doc.rooms[id];
        const isCor = rm.kind === 'corridor';
        if (isCor) corridor[id] = true; else ROOM_IDS.push(id);
        let bx1 = Infinity, by1 = Infinity, bx2 = -Infinity, by2 = -Infinity;
        for (const r of rm.rects) {
          const lr = { z: id, x1: r.x1 - ox, y1: r.y1 - oy, x2: r.x2 - ox, y2: r.y2 - oy };
          allRects.push(lr);
          for (let y = lr.y1; y <= lr.y2; y++) for (let x = lr.x1; x <= lr.x2; x++) zoneGrid[idx(x, y)] = id;
          if (lr.x1 < bx1) bx1 = lr.x1; if (lr.y1 < by1) by1 = lr.y1;
          if (lr.x2 > bx2) bx2 = lr.x2; if (lr.y2 > by2) by2 = lr.y2;
        }
        zones[id] = { x1: bx1, y1: by1, x2: bx2, y2: by2 };
      }

      const isCorridor = z => corridor[z] === true;

      /* spatial room-seal: a room holding a SEALING airlock (closed|jammed) gets NO boundary doors
         below, so canStep can't cross its edge — the agent's BODY is sealed in, like an unmerged branch
         (floor containment only, not capability isolation). The
         trunk room (the integration hub) never seals, so the station can't be severed from its core. */
      const sealed = new Set();
      for (const p of doc.props) {
        if (p.t !== 'airlock' || !doorSeals(p.door)) continue;
        const rid = roomAt(p.x, p.y);
        if (rid && rid !== doc.meta.trunkRoomId) sealed.add(rid);
      }

      /* auto-doors: open a threshold wherever two different zones are orthogonally adjacent,
         so abutting rooms/corridors connect with no manual door tool (foundation default). A seam is
         skipped when either side's room is sealed — that absence is exactly what isolates the room. */
      const doorDefs = [];
      const doorSet = new Set();
      const addDoor = (x1, y1, x2, y2) => {
        const k = x1 + ',' + y1 + '>' + x2 + ',' + y2;
        if (doorSet.has(k)) return;
        doorDefs.push([x1, y1, x2, y2]);
        doorSet.add(k); doorSet.add(x2 + ',' + y2 + '>' + x1 + ',' + y1);
      };
      const linkable = (a, b) => b != null && b !== a && !sealed.has(a) && !sealed.has(b);
      for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
        const z = zoneGrid[idx(x, y)];
        if (z == null) continue;
        if (x + 1 < COLS) { const nz = zoneGrid[idx(x + 1, y)]; if (linkable(z, nz)) addDoor(x, y, x + 1, y); }
        if (y + 1 < ROWS) { const nz = zoneGrid[idx(x, y + 1)]; if (linkable(z, nz)) addDoor(x, y, x, y + 1); }
      }

      const canStep = (x1, y1, x2, y2) => {
        if (x2 < 0 || y2 < 0 || x2 >= COLS || y2 >= ROWS) return false;
        const za = zoneGrid[idx(x1, y1)], zb = zoneGrid[idx(x2, y2)];
        if (zb == null) return false;
        if (za === zb) return true;
        return doorSet.has(x1 + ',' + y1 + '>' + x2 + ',' + y2);
      };

      /* chamfers: round the convex, void-exposed corners. A corner is roundable when both of its
         orthogonal-outward neighbours are void.

         HALLWAYS GET THE ART, NOT THE BLOCK (2026-08-10). This ran for ROOMS ONLY — "corridors stay
         slim" — and that is the whole of the broken hallway corner Andrew circled: with no chamfer,
         a hallway's convex corner is a raw right angle where the tall north face (extruded up-screen
         by WALL.corUp) collides with the side band (a top surface at floor level), and nothing
         reconciles the step between them. A room never shows it because a room gets rounded. It also
         explains why the corner tracked the 08-08 wall lane exactly: the step IS corUp tall, so
         raising it 8→12 turned a nick into a block.

         But the exclusion was not arbitrary and must not simply be deleted: a chamfer tile is also
         an UNWALKABLE tile, and hallways are narrow. MIN_HALL allows 2 wide, so blocking both
         corners of a 2-wide end row severs the hallway there — and a 2x2 hallway (Andrew has one
         joining r3 to r1) would have all four corners blocked and become an impassable hole in the
         station's connectivity. Measured, not feared: with the block left in, a 2x2 hallway comes
         back with 2 of its 4 tiles walkable. Pathing would have broken silently on existing saves.

         So the two meanings of "chamfer" are separated, because they were only ever conflated:
           · `chamfers`     — ART. What the bake rounds. Rooms AND corridors.
           · `chamferBlock` — WALKABILITY. What stops being floor. Rooms only, exactly as before.
         Corridor walkability is therefore identical to before this change; only the shell, the crown
         ring and the corner's wall art move. Locked by worldmodel.test.js. */
      const chamfers = [], chamferBlock = [];
      const isVoid = (x, y) => (x < 0 || y < 0 || x >= COLS || y >= ROWS) ? true : zoneGrid[idx(x, y)] == null;
      for (const id of doc.order) {
        const rm = doc.rooms[id];
        const isCor = rm.kind === 'corridor';
        const cut = (x, y, kind) => { chamfers.push([x, y, kind]); if (!isCor) chamferBlock.push([x, y]); };
        for (const r of rm.rects) {
          const lx1 = r.x1 - ox, ly1 = r.y1 - oy, lx2 = r.x2 - ox, ly2 = r.y2 - oy;
          if (isVoid(lx1 - 1, ly1) && isVoid(lx1, ly1 - 1)) cut(lx1, ly1, 'tl');
          if (isVoid(lx2 + 1, ly1) && isVoid(lx2, ly1 - 1)) cut(lx2, ly1, 'tr');
          if (isVoid(lx1 - 1, ly2) && isVoid(lx1, ly2 + 1)) cut(lx1, ly2, 'bl');
          if (isVoid(lx2 + 1, ly2) && isVoid(lx2, ly2 + 1)) cut(lx2, ly2, 'br');
        }
      }

      const styleBase = sid => (FLOOR_STYLES[sid] || FLOOR_STYLES.hull).base;
      const baseColorOf = (id, lx, ly) => {
        const rm = doc.rooms[id];
        if (!rm) return styleBase('hull');
        const ov = rm.floorPaint && rm.floorPaint[(lx + ox) + ',' + (ly + oy)];
        return styleBase(ov || rm.floorStyle);
      };

      /* ---------- walkability + pathfinding (local tile frame; pure) ----------
         A tile is walkable if it belongs to a zone, isn't a rounded-corner (chamfer)
         tile, and isn't in the caller's `extra` blocked set (furniture/desks live in
         the renderer, not the model, so they're passed in per query). path() is a BFS
         that only crosses zone seams where canStep allows (same zone or a door). */
      const blockedTiles = new Set();
      // chamferBlock, NOT chamfers — a hallway's corner is rounded in ART but stays walkable, or a
      // 2-wide hall loses its end row and a 2x2 hall becomes an impassable hole. See the split above.
      for (const c of chamferBlock) blockedTiles.add(c[0] + ',' + c[1]);
      // props occupy their footprint: shift to the local frame, block walking, and emit for the
      // renderer. This is the seam the walkability contract promised — furniture lives here now.
      const propsLocal = [];
      for (const p of doc.props) {
        const lx = p.x - ox, ly = p.y - oy, w = p.w || 1, h = p.h || 1;
        const lp = { id: p.id, t: p.t, x: lx, y: ly, w, h, block: p.block !== false, agentId: p.agentId || null };
        if (p.deskId && deskMate(p)) lp.deskId = p.deskId;
        if (p.r) lp.r = p.r; if (p.m) lp.m = 1;   // orientation -> PropSprites.draw (turned/flipped art) + PropAnchor (which side is its front); w,h above are already the effective box
        if (p.role) lp.role = p.role;   // a role-carrying dock's placard/nag copy (guided workflows)
        // a bound bay's CAPABILITY room (desk room first, else this bay's room) -> the compiler's SPLIT_CREW advice
        if (p.t === 'bay' && p.agentId) { const cr = agentRoomId(p.agentId, p.id); if (cr) lp.capRoom = cr; }
        if (p.brief) lp.brief = p.brief;   // a dock's standing job brief -> the compiled plan (step editor; prompt text only)
        if (p.hands) lp.hands = p.hands;   // a dock's HANDS OFF phrase -> composed into that brief by the compiler (workflow panel)
        if (p.label) lp.label = p.label;   // an INTAKE's line name (step editor; legibility only, never routing)
        if (p.t === 'outbox' && p.sendTo) lp.sendTo = p.sendTo;   // SEND TO: the INBOX this OUTBOX hands its line's finished work on to -> plan.sendTo
        if (p.t === 'intake' && p.projectRoot) lp.projectRoot = p.projectRoot;
        if (p.t === 'intake' && validLineId(p.lineId)) lp.lineId = p.lineId;
        if (p.limits) lp.limits = p.limits;   // an INTAKE's LINE BUDGET -> the compiled plan (pipeline normalizes; chain executor reads)
        if (p.routes) lp.routes = p.routes; if (p.def) lp.def = p.def; if (p.bufferSize) lp.bufferSize = p.bufferSize;   // junction config -> the bake/pipeline
        if (p.timeoutMin) lp.timeoutMin = p.timeoutMin; if (p.maxIter) lp.maxIter = p.maxIter; if (p.done) lp.done = p.done; if (p.when) lp.when = p.when; if (p.onSpent) lp.onSpent = p.onSpent;   // joiner / loop gate config (onSpent: the gate's policy when its passes run out)
        if (p.divide) lp.divide = true;   // a SPLITTER's SPLIT THE JOB mode -> the compiler (meaningful only with a JOINER downstream)
        if (p.door) lp.door = p.door;   // an AIRLOCK's seal state -> the prop sprite's status light / jam spark
        if (p.connectorId) lp.connectorId = p.connectorId;   // a CONNECTOR PORTAL's bound server -> live state + firing pulse on the sprite
        if (p.appId && screenWidth(p.t)) { lp.appId = p.appId; lp.appCreatedAt = p.appCreatedAt; }
        if (p.pluginId) lp.pluginId = p.pluginId;            // a PLUGIN TERMINAL's bound plugin -> the click opens that plugin's window
        if (p.t==='app_display_stand') lp.wallMounted=displayOnWall(p);
        propsLocal.push(lp);
        if (p.block === false) continue;   // flat decor (rugs / wall panels) never blocks walking
        for (let yy = ly; yy < ly + h; yy++) for (let xx = lx; xx < lx + w; xx++) blockedTiles.add(xx + ',' + yy);
      }
      // belts: shift into the local frame for the renderer/transport. Belts are WALKABLE — they
      // are never added to blockedTiles (floor machinery; boxes ride above, agents step across).
      const beltsLocal = [];
      for (const k in doc.belts) { const p = k.split(','); beltsLocal.push({ x: +p[0] - ox, y: +p[1] - oy, dir: doc.belts[k] }); }
      // the floor's LINKS, shifted the same way — the compiler reads hookups and FILTER / LOOP ports from them (absent when
      // the floor's links could not be adopted: the compiler then keeps the ring rule, exactly as before links existed)
      const lk = walkOnly ? null : currentLinks();
      const linksLocal = lk ? lk.map(l => { const o = { id: l.id, from: l.from, to: l.to, path: l.path.map(t => ({ x: t.x - ox, y: t.y - oy, d: t.d })) }; if (l.ring) o.ring = true; return o; }) : null;
      const walkable = (lx, ly, extra) => {
        if (lx < 0 || ly < 0 || lx >= COLS || ly >= ROWS) return false;
        if (zoneGrid[idx(lx, ly)] == null) return false;
        const k = lx + ',' + ly;
        return !blockedTiles.has(k) && !(extra && extra.has(k));
      };
      /* ---------- path smoothing (string-pulling) ----------
         path() is a 4-NEIGHBOUR BFS, so its raw output is a staircase of orthogonal tile hops: a body
         following it pivots 90° at nearly every tile and never once moves diagonally. We pull the string —
         from the current anchor, keep the FARTHEST later waypoint with clear line of sight and drop
         everything between — which collapses the staircase into long straight runs and true diagonals.
         losClear is deliberately conservative. It walks the segment one tile at a time; every touched tile
         must be walkable; every orthogonal hop must satisfy canStep (so a shortcut can NEVER skip a zone
         seam that a door is meant to gate); and an exact diagonal step demands BOTH corner tiles plus the
         canStep legality of both ways around — so a shortcut can't squeeze a body through the diagonal gap
         between two blockers. canStep is orthogonal-only, so it is never called on a diagonal pair. */
      // Validate both the logical tile-centre route and the rendered foot route.
      // world.js footOf uses (x + .5, y + 1 - 1/TILE), so a centre-only
      // shortcut can cross a wall beside a doorway even when its BFS is legal.
      // The visible wall face occupies part of an otherwise walkable edge tile.
      // A foot may enter through an open north doorway, but may only turn beside
      // it after clearing the 9px wall face (5px in corridors). Keep this finer
      // clearance separate from floor occupancy so existing narrow halls survive.
      const wallClearance = new Uint8Array(COLS * ROWS);
      for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){
        if(zoneGrid[idx(x,y)]==null)continue;
        wallClearance[idx(x,y)]=(!canStep(x,y,x,y-1)?1:0)|(!canStep(x,y,x-1,y)?2:0)|(!canStep(x,y,x+1,y)?4:0);
      }
      // The raised doorway returns occupy the corridor ABOVE the room seam.
      // Keep a sprite-width lane through that silhouette, not just a legal foot
      // tile. In a two-tile hall the anchors move inward; no floor tile is removed.
      const mouthLanes = [];
      const wallUp = Number.isFinite(walls.up) ? Math.max(0, Math.round(walls.up)) : 30;
      const capH = Number.isFinite(walls.capH) ? Math.max(2, Math.round(walls.capH)) : 4;
      const { open: openJoins, mouths, frames: doorFrames } = finishes()?.classifyJoins?.({ COLS, ROWS, idx, zoneGrid, canStep, isCorridor, mouthRows: Math.ceil((wallUp+capH)/TILE) }, doorDefs)
        || { open: new Set(), mouths: [] };
      // Keep doorDefs for routing, even where the floor has no visual boundary.
      const sillDefs = doorDefs.filter(([x,y,u,v]) => {
        if (openJoins.has(x+','+y+(x===u?',s':',e'))) return false;
        const a = zoneGrid[idx(x,y)], b = zoneGrid[idx(u,v)];
        return matOfRoom(doc.rooms[a]) !== matOfRoom(doc.rooms[b]) || baseColorOf(a,x,y) !== baseColorOf(b,u,v);
      });
      if (wallUp >= 4) for (const {start,end,y} of mouths) {
        const x0=start*TILE,x1=(end+1)*TILE;
        const reach=start===end ? 0 : Math.min(6,Math.floor((x1-x0-8)/2));
        const inset=Math.min((x1-x0)/2-.5,reach+1+4.5);
        mouthLanes.push({x0,x1,top:y*TILE-wallUp-capH,bottom:y*TILE+10,left:x0+inset,right:x1-inset});
      }
      function footPoint(x,y) {
        let px=x*TILE+TILE/2;const py=y*TILE+TILE-1;
        for(const m of mouthLanes)if(px>=m.x0&&px<m.x1&&py>=m.top-TILE&&py<=m.bottom+TILE)
          px=Math.max(m.left,Math.min(m.right,px));
        return {x:px,y:py};
      }
      function clearMouths(ax,ay,bx,by) {
        for(const m of mouthLanes) {
          let lo=0,hi=1;
          const dy=by-ay;
          if(Math.abs(dy)<1e-10){if(ay<m.top||ay>m.bottom)continue;}
          else {const a=(m.top-ay)/dy,b=(m.bottom-ay)/dy;lo=Math.max(0,Math.min(a,b));hi=Math.min(1,Math.max(a,b));if(lo>hi)continue;}
          const a=ax+(bx-ax)*lo,b=ax+(bx-ax)*hi;
          // Only this opening owns the interval. Its shoulders are already
          // rejected by the tile/face checks below.
          if(Math.max(a,b)<m.x0||Math.min(a,b)>m.x1)continue;
          if(Math.min(a,b)<m.left-1e-8||Math.max(a,b)>m.right+1e-8)return false;
        }
        return true;
      }
      function segmentClear(ax, ay, bx, by, extra, physical = false) {
        if (![ax, ay, bx, by].every(Number.isFinite)) return false;
        if (physical && !clearMouths(ax*TILE, ay*TILE, bx*TILE, by*TILE)) return false;
        const x0 = Math.floor(ax), y0 = Math.floor(ay), x1 = Math.floor(bx), y1 = Math.floor(by);
        let x = x0, y = y0;
        const dx = Math.abs(bx - ax), dy = Math.abs(by - ay);
        const xi = bx > ax ? 1 : -1, yi = by > ay ? 1 : -1;
        const stepX = dx ? 1 / dx : Infinity, stepY = dy ? 1 / dy : Infinity;
        let nextX = dx ? (xi > 0 ? x + 1 - ax : ax - x) / dx : Infinity;
        let nextY = dy ? (yi > 0 ? y + 1 - ay : ay - y) / dy : Infinity;
        let entered=0;
        const clearFace=(x,y,from,to)=>{
          if(!physical)return true;
          const flags=wallClearance[idx(x,y)];if(!flags)return true;
          const cor=isCorridor(zoneGrid[idx(x,y)]),side=((cor?2:4)+.5)/TILE,north=((cor?5:9)+.5)/TILE;
          const xa=ax+(bx-ax)*from-x,xb=ax+(bx-ax)*to-x,ya=ay+(by-ay)*from-y,yb=ay+(by-ay)*to-y;
          return (!(flags&1)||Math.min(ya,yb)>=north-1e-8)
            && (!(flags&2)||Math.min(xa,xb)>=side-1e-8)
            && (!(flags&4)||Math.max(xa,xb)<=1-side+1e-8);
        };
        let guard = Math.abs(x1 - x0) + Math.abs(y1 - y0) + 1;
        while ((x !== x1 || y !== y1) && guard-- > 0) {
          if (!walkable(x, y, extra)) return false;
          const leaving=Math.min(1,nextX,nextY);
          if(!clearFace(x,y,entered,leaving))return false;
          entered=leaving;
          if (nextX < nextY - 1e-10) {
            if (!walkable(x + xi, y, extra) || !canStep(x, y, x + xi, y)) return false;
            x += xi; nextX += stepX;
          } else if (nextY < nextX - 1e-10) {
            if (!walkable(x, y + yi, extra) || !canStep(x, y, x, y + yi)) return false;
            y += yi; nextY += stepY;
          } else {
            // At a grid corner both orthogonal passages must be open.
            if (!walkable(x + xi, y, extra) || !walkable(x, y + yi, extra)) return false;
            if (!canStep(x, y, x + xi, y) || !canStep(x, y, x, y + yi)) return false;
            if (!canStep(x + xi, y, x + xi, y + yi) || !canStep(x, y + yi, x + xi, y + yi)) return false;
            x += xi; y += yi; nextX += stepX; nextY += stepY;
          }
        }
        return guard > 0 && walkable(x1, y1, extra) && clearFace(x1,y1,entered,1);
      }
      function losClear(x0, y0, x1, y1, extra) {
        const a=footPoint(x0,y0),b=footPoint(x1,y1);
        return segmentClear(x0 + .5, y0 + .5, x1 + .5, y1 + .5, extra)
          && segmentClear(a.x/TILE,a.y/TILE,b.x/TILE,b.y/TILE,extra,true);
      }
      // Pixel-space companion for actual starts, corner lookahead and body nudges.
      const clearFootSegment = (ax, ay, bx, by, extra) => segmentClear(ax / TILE, ay / TILE, bx / TILE, by / TILE, extra, true);
      function smoothPath(pts, sx, sy, extra) {
        if (!pts || pts.length < 3) return pts;
        const out = [];
        let ax = sx, ay = sy, i = 0;
        while (i < pts.length) {
          let best = i;
          for (let j = pts.length - 1; j > i; j--) {
            if (losClear(ax, ay, pts[j].x, pts[j].y, extra)) { best = j; break; }
          }
          out.push(pts[best]);
          ax = pts[best].x; ay = pts[best].y;
          i = best + 1;
        }
        return out;
      }
      /* PATH SCRATCH + EDGE MEMO (2026-10-20, idle-CPU lane). path() allocated and filled a fresh
         COLS*ROWS Int32Array on EVERY call, then re-proved every BFS edge from scratch: two footPoint
         objects, a clearFootSegment walk and a dozen "x,y" strings + Set lookups per edge. One idle
         wander() decision makes up to 48 calls on the same geometry, so the same edges were re-proved
         dozens of times a second (an all-unreachable burst measured ~80 ms on a 20-room station).
         Everything an edge's verdict depends on EXCEPT the caller's `extra` is fixed once this geo is
         projected: floor, blockedTiles, canStep's doors, mouth lanes and wall faces never change after.
           · seen/prev/queue are per-geo scratch arrays; a generation stamp replaces the per-call fill.
           · a geo's FIRST call runs the old per-edge test as-is: the builder validates on throwaway geos
             that answer one question, and those must not pay to build a memo they never read again.
           · from the second call, edgeMemo[cur*4+d] holds an edge's extra-independent verdict, worked
             out once: -1 = closed, else 1 + the offset in edgeTiles of every tile whose `extra`
             membership the old test asked. It is filled by running that UNCHANGED test (walkable +
             canStep + clearFootSegment) with a recording `extra` that blocks nothing, so the memo
             cannot drift from the real check.
           · per call, the edge is open iff none of its recorded tiles is in `extra`. A plain Set/Map
             is read once into a generation-stamped tile mask (only the exact "x,y" keys walkable()
             builds count); any other has()-object is asked per tile, once per call.
         BFS order, smoothPath and every answer are identical — test/path-oracle.test.js runs a verbatim
         copy of the old path() against this one on seeded random stations and `extra` shapes. */
      const N = COLS * ROWS;
      let pathGen = 0, pathSeen = null, pathPrev = null, pathQueue = null, exStamp = null, exVal = null, edgeMemo = null, exAsk = null;
      const edgeTiles = [], probeKeys = [];
      const probeExtra = { has(k) { probeKeys.push(k); return false; } };   // records each walkable(…, extra) lookup
      function probeEdge(cx, cy, nx, ny) {
        probeKeys.length = 0;
        if (!walkable(nx, ny, probeExtra) || !canStep(cx, cy, nx, ny)) return -1;
        const a = footPoint(cx, cy), b = footPoint(nx, ny);
        if (!clearFootSegment(a.x, a.y, b.x, b.y, probeExtra)) return -1;
        const at = edgeTiles.length;
        edgeTiles.push(0);
        for (const k of probeKeys) {   // walkable() asks only in-grid tiles, so k is always "<digits>,<digits>"
          let x = 0, y = 0, i = 0, c;
          while ((c = k.charCodeAt(i++)) !== 44) x = x * 10 + c - 48;
          while (i < k.length) y = y * 10 + k.charCodeAt(i++) - 48;
          const t = idx(x, y);
          if (edgeTiles.indexOf(t, at + 1) < 0) edgeTiles.push(t);
        }
        edgeTiles[at] = edgeTiles.length - at - 1;
        return at + 1;
      }
      function loadExtra(extra) {   // false = nothing extra blocks this call
        exAsk = null;
        if (!extra) return false;
        const proto = Object.getPrototypeOf(extra);
        if (proto !== Set.prototype && proto !== Map.prototype) { exAsk = extra; return true; }
        for (const k of extra.keys()) {
          if (typeof k !== 'string') continue;
          const c = k.indexOf(',');
          if (c < 0) continue;
          const x = +k.slice(0, c), y = +k.slice(c + 1);
          if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= COLS || y >= ROWS || x + ',' + y !== k) continue;
          const t = idx(x, y);
          exStamp[t] = pathGen; exVal[t] = 1;
        }
        return true;
      }
      function inExtra(t) {
        if (exStamp[t] === pathGen) return exVal[t] === 1;
        if (!exAsk) return false;
        exStamp[t] = pathGen;
        return (exVal[t] = exAsk.has((t % COLS) + ',' + ((t / COLS) | 0)) ? 1 : 0) === 1;
      }
      function path(sx, sy, tx, ty, extra) {
        if (!walkable(tx, ty, extra)) return null;
        if (sx === tx && sy === ty) return [];
        const start = idx(sx, sy), target = idx(tx, ty);
        // a start index off the grid or between tiles never expanded in the old BFS (every neighbour it
        // could name is void or fails canStep), so it always came back null
        if (!Number.isInteger(start) || start < 0 || start >= N) return null;
        if (!pathSeen) { pathSeen = new Uint32Array(N); pathPrev = new Int32Array(N); pathQueue = new Int32Array(N); }
        else if (!edgeMemo) { exStamp = new Uint32Array(N); exVal = new Uint8Array(N); edgeMemo = new Int32Array(N * 4); }
        if (++pathGen === 0xffffffff) { pathSeen.fill(0); if (exStamp) exStamp.fill(0); pathGen = 1; }
        const gen = pathGen, memo = edgeMemo, hasExtra = memo !== null && loadExtra(extra);
        pathSeen[start] = gen; pathPrev[start] = start;
        pathQueue[0] = start;
        let head = 0, tail = 1;
        while (head < tail) {
          const cur = pathQueue[head++];
          if (cur === target) break;
          const cx = cur % COLS, cy = (cur / COLS) | 0;
          for (let d = 0; d < 4; d++) {
            const nx = cx + (d === 0 ? 1 : d === 1 ? -1 : 0), ny = cy + (d === 2 ? 1 : d === 3 ? -1 : 0);
            if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
            const ni = idx(nx, ny);
            if (pathSeen[ni] === gen) continue;
            if (memo) {
              const m = cur * 4 + d;
              let e = memo[m];
              if (e === 0) e = memo[m] = probeEdge(cx, cy, nx, ny);
              if (e < 0) continue;
              if (hasExtra) {
                let open = true;
                for (let i = e, end = e + edgeTiles[e - 1]; i < end; i++) if (inExtra(edgeTiles[i])) { open = false; break; }
                if (!open) continue;
              }
            } else {   // first call on this geo: the old test, verbatim
              if (!walkable(nx, ny, extra) || !canStep(cx, cy, nx, ny)) continue;
              const a = footPoint(cx, cy), b = footPoint(nx, ny);
              if (!clearFootSegment(a.x, a.y, b.x, b.y, extra)) continue;
            }
            pathSeen[ni] = gen; pathPrev[ni] = cur; pathQueue[tail++] = ni;
          }
        }
        if (pathSeen[target] !== gen) return null;
        const out = []; let cur = target;
        while (cur !== start) { out.push({ x: cur % COLS, y: (cur / COLS) | 0 }); cur = pathPrev[cur]; }
        out.reverse();
        return smoothPath(out, sx, sy, extra);   // collapse the BFS staircase into straight runs + diagonals
      }

      const homeBays = Object.create(null);
      for (const p of doc.props) if (p.onboard && p.agentId && !homeBays[p.agentId]) {
        const home = homeWorkstation(p.agentId);
        if (home?.t === 'bay') homeBays[p.agentId] = home.id;
      }
      return {
        TILE, COLS, ROWS, W: COLS * TILE, H: ROWS * TILE + HULL_PAD,
        origin: { tx: ox, ty: oy }, workflows: doc.meta.workflows, homeBays, computerAgents: doc.props.filter(p=>p.agentId && CAP_PROP_MAP[p.t]==='computer').map(p=>p.agentId).concat(Object.keys(homeBays)),
        allRects, zones, ROOM_IDS, isCorridor, chamfers, windows: [], props: propsLocal, belts: beltsLocal, ...(linksLocal ? { links: linksLocal } : {}),
        doorDefs, sillDefs, openJoins, doorFrames, zoneGrid, idx, canStep, baseColorOf, walkable, path, clearFootSegment, footPoint, blockedTiles,
        nameOf: id => (doc.rooms[id] ? doc.rooms[id].name : ''),
        kindOf: id => (doc.rooms[id] ? doc.rooms[id].kind : null),
        matOf: id => matOfRoom(doc.rooms[id]),   // effective deck material (override, else kind default)
        // walls: effective material, and the base colour to derive the wall palette from (a room's
        // own wall hue when set, else its floor hue — so walls harmonize with the deck by default)
        wallMatOf: id => wallMatOfRoom(doc.rooms[id]),
        wallBaseOf: id => styleBase(wallStyleOfRoom(doc.rooms[id])),
        // the exterior shell: effective material, and the hue to derive its palette from. NULL base
        // is meaningful and must be passed through as null — it means "the shell's own tone", which
        // the bake answers with its literal legacy constants rather than a derived ramp.
        finishOf: id => doc.rooms[id]?.finish || null,
        interiorOf: id => doc.rooms[id]?.finish?.interior || 'auto',
        hullMatOf: id => hullMatOfRoom(doc.rooms[id]),
        hullBaseOf: id => { const s = hullStyleOfRoom(doc.rooms[id]); return s ? styleBase(s) : null; },
        FLOOR_STYLES, FLOOR_MATERIALS, WALL_MATERIALS, HULL_MATERIALS
      };
    }

    /* ---------- agent-bay binding (Phase B: a belt endpoint named for an agent) ---------- */
    function assignPropAgent(propId, agentId, opts) {
      const p = doc.props.find(q => q.id === propId);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      const aid = String(agentId || '').trim();
      if (aid && !AID_RE.test(aid)) return fail('BAD_AGENT', 'agentId must match ' + AID_RE);
      snapshot();
      const mate = deskMate(p);
      if (mate && aid !== p.agentId) delete (p.deskId ? p : mate).deskId;
      if (p.t === 'bay' && aid !== p.agentId) {
        delete p.homeBay;
        if (aid && !p.deskId && opts?.onboard === true) p.onboard = true;
      }
      if (aid) p.agentId = aid; else delete p.agentId;   // empty string unbinds
      emit([{ x1: p.x, y1: p.y, x2: p.x + (p.w || 1) - 1, y2: p.y + (p.h || 1) - 1 }], { staticBakeUnchanged: true });
      return { ok: true, id: propId, agentId: aid || null };
    }
    // cycle an AIRLOCK's door state (open|closed|jammed) — the room-seal (merge/staging) handle. Mirrors
    // assignPropAgent. 'open' clears the field (= default) so docs stay clean. A full re-bake (emit []) is
    // used because sealing flips the room's whole wall/threshold boundary, not just the prop's footprint.
    function setDoorState(propId, state) {
      const p = doc.props.find(q => q.id === propId);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      const s = cleanDoor(state);
      if (!s) return fail('BAD_STATE', 'door state must be open|closed|jammed');
      snapshot();
      if (s === 'open') delete p.door; else p.door = s;
      emit([propFootprint(p)].concat(roomRectsAt(p.x, p.y)));   // sealing or opening changes that room's doorways, all round its edge
      return { ok: true, id: propId, door: p.door || 'open' };
    }
    // set/replace a FILTER's routes+def or a MERGER's bufferSize (cfg null/empty clears). Mirrors assignPropAgent.
    /* JOINER <-> MERGER, in place (2026-09-28 — the splitter's COPY TO EACH / TAKE TURNS switch). On the floor they are the
       SAME machine — a 1x1 junction on the belt that several lanes run into and one runs out of — and differ only in what
       they do with a job's parts: a JOINER waits for every branch and sends ONE combined result on (it is what makes the
       split upstream COPY), a MERGER lets each job go on alone (the split TAKES TURNS). Swapping the type keeps the tile,
       every belt and the prop id; the JOINER-only wait limit goes with the JOINER. One undo step. */
    const JOIN_SWAP = { joiner: 'merger', merger: 'joiner' };
    function swapJoinerMerger(propId) {
      const p = doc.props.find(q => q.id === propId);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      const to = JOIN_SWAP[p.t];
      if (!to) return fail('BAD_TYPE', 'only a JOINER and a MERGER swap');
      snapshot();
      p.t = to;
      delete p.timeoutMin;
      emit([propFootprint(p)], { staticBakeUnchanged: true });
      return { ok: true, id: p.id, t: to };
    }
    /* SPLIT THE JOB (2026-10-10 — "add splitting one job"): a SPLITTER whose branches meet at a JOINER either COPIES the
       job to every branch or DIVIDES it — the step before the splitter writes the job as numbered parts and each branch
       is handed only its own. One flag on the splitter, one undo; the JOINER and the belts stay as they are. */
    function setSplitDivide(propId, on) {
      const p = doc.props.find(q => q.id === propId);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      if (p.t !== 'splitter') return fail('BAD_TYPE', 'only a SPLITTER divides a job');
      if (!!p.divide === !!on) return { ok: true, id: p.id, divide: !!on, already: true };
      snapshot('SPLIT THE JOB');
      if (on) p.divide = true; else delete p.divide;
      emit([propFootprint(p)], { staticBakeUnchanged: true });
      return { ok: true, id: p.id, divide: !!on };
    }
    function configureJunction(propId, cfg) {
      const p = doc.props.find(q => q.id === propId);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      const linkedNow = Array.isArray(currentLinks());
      snapshot();
      delete p.routes; delete p.def; delete p.bufferSize; delete p.timeoutMin; delete p.maxIter; delete p.done; delete p.when; delete p.onSpent;   // replace wholesale (a save that wants the gate's policy names it: the panel and the station designer do)
      if (cfg) applyJunctionCfg(p, cfg);
      // a linked floor: the junction's out-links carry what the new config routes down their lanes (links are what the
      // compiler reads — a route set in the panel must land on the link it names)
      if (linkedNow && isJunction(p)) {
        const lanes = junctionOutLanes(p);
        if (lanes.length) doc.links = doc.links.map(l => { const o = lanes.find(q => q.link === l); return o ? Object.assign({}, l, { from: junctionPort(p, o.dir) }) : l; });
      }
      emit([{ x1: p.x, y1: p.y, x2: p.x + (p.w || 1) - 1, y2: p.y + (p.h || 1) - 1 }], { staticBakeUnchanged: true });
      return { ok: true, id: propId, routes: p.routes || null, def: p.def || null, bufferSize: p.bufferSize || null, timeoutMin: p.timeoutMin || null, maxIter: p.maxIter || null, done: p.done || null, when: p.when || null, onSpent: p.onSpent || null };
    }
    // bind/clear the connectorId on a CONNECTOR PORTAL — WHICH MCP server this gateway grants (per-instance).
    // A blank id unbinds (the portal grants nothing until bound; bayObjects emits it only when bound). Mirrors
    // assignPropAgent's shape; the live state/tools come from the sidecar connector manager keyed by this id.
    function bindConnector(propId, connectorId) {
      const p = doc.props.find(q => q.id === propId);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      snapshot();
      const id = (connectorId == null ? '' : String(connectorId)).trim();
      if (id) p.connectorId = id; else delete p.connectorId;
      emit([{ x1: p.x, y1: p.y, x2: p.x + (p.w || 1) - 1, y2: p.y + (p.h || 1) - 1 }], { staticBakeUnchanged: true });
      return { ok: true, id: propId, connectorId: p.connectorId || null };
    }
    function bindApp(propId, appId, appCreatedAt) {
      const p = propById(propId);
      if (!p || !screenWidth(p.t)) return fail('NOT_A_DISPLAY', 'select an app display');
      if (appId != null && appId !== '' && !validApp(appId, appCreatedAt)) return fail('BAD_APP', 'choose an app from Apps');
      if ((p.appId || null) !== (appId || null) || (appId && appCreatedAt !== p.appCreatedAt)) {
        snapshot();
        if (appId) { p.appId = appId; p.appCreatedAt = appCreatedAt; }
        else { delete p.appId; delete p.appCreatedAt; }
        emit([propFootprint(p)], { staticBakeUnchanged: true });
      }
      return { ok:true, id:propId, appId:p.appId || null };
    }
    // bind/clear the pluginId on a PLUGIN TERMINAL — WHICH plugin's tools it grants and whose window it opens.
    const PLUGIN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
    function bindPlugin(propId, pluginId) {
      const p = doc.props.find(q => q.id === propId);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      if (p.t !== 'plugin_terminal') return fail('NOT_A_TERMINAL', 'only a plugin terminal can be bound to a plugin');
      const id = (pluginId == null ? '' : String(pluginId)).trim();
      if (id && !PLUGIN_ID_RE.test(id)) return fail('BAD_PLUGIN', 'that is not a plugin id');
      snapshot();
      if (id) p.pluginId = id; else delete p.pluginId;
      emit([{ x1: p.x, y1: p.y, x2: p.x + (p.w || 1) - 1, y2: p.y + (p.h || 1) - 1 }], { staticBakeUnchanged: true });
      return { ok: true, id: propId, pluginId: p.pluginId || null };
    }
    /* PLACE A PLUGIN'S TERMINAL (install places it — Andrew 2026-09-29): a REAL placed prop, bound to the plugin, in
       the agent's capability room (desk room, then bay room, then the spawn room). Idempotent: an existing terminal
       for this plugin anywhere on the station is returned as-is, never duplicated. Scans the room for the first
       spot the ordinary placement rules accept (walls, doors, walk paths), top rows first so it stands against the
       wall like the other capability props. Fails honestly when the room is full — the caller says so. */
    function placePluginTerminal(pluginId, agentId) {
      const pid = String(pluginId || '').trim();
      if (!PLUGIN_ID_RE.test(pid)) return fail('BAD_PLUGIN', 'that is not a plugin id');
      const existing = doc.props.find(p => p.t === 'plugin_terminal' && p.pluginId === pid);
      if (existing) return { ok: true, existing: true, id: existing.id, x: existing.x, y: existing.y, roomId: roomAt(existing.x, existing.y) };
      const aid = String(agentId || '').trim();
      const desk = aid ? doc.props.find(p => SEAT_WORKSTATIONS[p.t] && p.agentId === aid) : null;
      const roomId = (desk && roomAt(desk.x, desk.y)) || (aid && agentRoomId(aid)) || doc.meta.spawnRoomId;
      const rm = roomId && doc.rooms[roomId];
      if (!rm || !Array.isArray(rm.rects) || !rm.rects.length) return fail('NO_ROOM', 'no room to place the terminal in');
      for (const r of rm.rects) {
        const midX = Math.floor((r.x1 + r.x2) / 2);
        const cols = [];
        for (let d = 0; d <= r.x2 - r.x1; d++) { if (midX + d <= r.x2) cols.push(midX + d); if (d && midX - d >= r.x1) cols.push(midX - d); }
        for (let y = r.y1; y <= r.y2 - 1; y++) {
          for (const x of cols) {
            if (!canPlaceProp('plugin_terminal', x, y, 1, 2).ok) continue;
            const added = addProp({ t: 'plugin_terminal', x, y, w: 1, h: 2 });
            if (!added.ok) continue;
            const p = doc.props.find(q => q.id === added.id);
            p.pluginId = pid;
            emit([{ x1: x, y1: y, x2: x, y2: y + 1 }], { staticBakeUnchanged: true });
            return { ok: true, id: added.id, x, y, roomId };
          }
        }
      }
      return fail('ROOM_FULL', 'no free spot for a terminal in that room');
    }
    /* set/clear a BAY's standing JOB BRIEF (step editor, 2026-08-05) — what this step does with arriving
       work. PROMPT TEXT ONLY: it rides the compiled plan into run prompts and never changes who runs or
       what tools they hold. Mirrors assignPropAgent's shape; empty clears; bounded at 2000 chars (the
       same cap migrate()/the compiler enforce, so no path can smuggle an unbounded blob into a save). */
    // a BAY's ROLE — the step's name on its line (RESEARCHER, WRITER, …): one of BAY_ROLES, or none (the Workflow panel's ROLE
    // chips, conveyor-links phase D). No change, no undo slot.
    function setPropRole(propId, role) {
      const p = doc.props.find(q => q.id === propId);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      if (p.t !== 'bay') return fail('BAD_TYPE', 'only a workstation has a role');
      const r = (typeof role === 'string' && BAY_ROLES[role]) ? role : null;
      if ((p.role || null) === r) return { ok: true, id: propId, role: r };
      snapshot();
      if (r) p.role = r; else delete p.role;
      emit([{ x1: p.x, y1: p.y, x2: p.x + (p.w || 1) - 1, y2: p.y + (p.h || 1) - 1 }], { staticBakeUnchanged: true });
      return { ok: true, id: propId, role: r };
    }
    function setPropBrief(propId, brief) {
      const p = doc.props.find(q => q.id === propId);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      if (p.t !== 'bay') return fail('BAD_TYPE', 'only a workstation carries a job brief');
      const b = (brief == null ? '' : String(brief)).trim().slice(0, 2000);
      if ((p.brief || '') === b || (!p.brief && !b)) return { ok: true, id: propId, brief: p.brief || null };   // no-op: no undo slot, no re-emit
      snapshot();
      if (b) p.brief = b; else delete p.brief;
      emit([{ x1: p.x, y1: p.y, x2: p.x + (p.w || 1) - 1, y2: p.y + (p.h || 1) - 1 }], { staticBakeUnchanged: true });
      return { ok: true, id: propId, brief: p.brief || null };
    }
    /* set/clear a BAY's HANDS OFF phrase (workflow panel, 2026-09-22) — the short "what this step hands to the
       next one" (e.g. "a 200-word draft"). NOT cosmetic: Pipeline.composeStageBrief folds it into the brief the
       agent receives ("When you're done, hand off: …"). Prompt text only, like the brief. Bounded at 160. */
    function setPropHands(propId, hands) {
      const p = doc.props.find(q => q.id === propId);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      if (p.t !== 'bay') return fail('BAD_TYPE', 'only a workstation hands work off');
      const h = (hands == null ? '' : String(hands)).replace(/\s+/g, ' ').trim().slice(0, 160);
      if ((p.hands || '') === h || (!p.hands && !h)) return { ok: true, id: propId, hands: p.hands || null };
      snapshot();
      if (h) p.hands = h; else delete p.hands;
      emit([{ x1: p.x, y1: p.y, x2: p.x + (p.w || 1) - 1, y2: p.y + (p.h || 1) - 1 }], { staticBakeUnchanged: true });
      return { ok: true, id: propId, hands: p.hands || null };
    }
    // set/clear an INTAKE's line name (step editor) — pure legibility (the finish-the-line header + the
    // intake glance); routing never reads it. Mirrors setPropBrief; bounded at 48 chars like migrate().
    function setPropLabel(propId, label) {
      const p = doc.props.find(q => q.id === propId);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      if (p.t !== 'intake' && p.t !== 'bay') return fail('BAD_TYPE', 'only an INBOX or workstation has a name');
      const l = (label == null ? '' : String(label)).trim().slice(0, 48);
      if ((p.label || '') === l || (!p.label && !l)) return { ok: true, id: propId, label: p.label || null };
      // one name per line, judged by what the floor SHOWS (lineNameTaken — 'Line: Alpha 2' is LINE ALPHA 2, and an unnamed line
      // shows LINE <its letter>); this INBOX and the others of its own line never block it (final floor lane M32 / R30)
      if (p.t === 'intake' && l) {
        const own = new Set([p.id].concat(intakesOfLine(sendGraph(), p.id)));
        if (lineNameTaken(l, own)) return sendFail('DUPLICATE_NAME', 'Another line is already called ' + lineNameKey(l) + '. Choose a distinct name.', 'THAT LINE NAME IS ALREADY IN USE');
      }
      snapshot('NAME');   // (UNDID · NAME)
      if (l) p.label = l; else delete p.label;
      emit([{ x1: p.x, y1: p.y, x2: p.x + (p.w || 1) - 1, y2: p.y + (p.h || 1) - 1 }], { staticBakeUnchanged: true });
      return { ok: true, id: propId, label: p.label || null };
    }
    function setPropProject(propId, projectRoot) {
      const p = doc.props.find(q => q.id === propId);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      if (p.t !== 'intake') return fail('BAD_TYPE', 'only an INBOX carries a project');
      const root = typeof projectRoot === 'string' ? projectRoot.trim().slice(0, 4096) : '';
      // Every Inbox in one connected workflow shares the setting and one undo step.
      const P = pipelineModule();
      const line = P && P.lineComponents(projectGeometry()).find(c => c.intakes.includes(propId));
      const targets = doc.props.filter(q => q.t === 'intake' && (line ? line.intakes.includes(q.id) : q.id === propId));
      if (targets.every(q => (q.projectRoot || '') === root)) return { ok: true, projectRoot: root };
      snapshot();
      for (const q of targets) { if (root) q.projectRoot = root; else delete q.projectRoot; }
      emit(targets.map(q => ({ x1: q.x, y1: q.y, x2: q.x + (q.w || 1) - 1, y2: q.y + (q.h || 1) - 1 })), { staticBakeUnchanged: true });
      return { ok: true, projectRoot: root };
    }
    /* set/clear an INTAKE's LINE BUDGET (REFIT flow card, 2026-08-21): { maxHops, maxUsdPerMessage, maxUsdPerDay }.
       Normalized + clamped through the ONE shared normalizer (Pipeline.normalizeLineLimits) so the doc never
       holds a number the executor would read differently; null/empty clears (= executor defaults). Only an
       INBOX carries it; like setPropLabel, no-op edits take no undo slot. */
    function setPropLimits(propId, limits) {
      const p = doc.props.find(q => q.id === propId);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      if (p.t !== 'intake') return fail('BAD_TYPE', 'only an INBOX carries a line budget');
      const norm = normalizeLimits(limits);
      const next = norm ? { maxHops: norm.maxHops, maxUsdPerMessage: norm.maxUsdPerMessage, maxUsdPerDay: norm.maxUsdPerDay } : null;
      const same = JSON.stringify(p.limits || null) === JSON.stringify(next);
      if (same) return { ok: true, id: propId, limits: p.limits || null, clamped: (norm && norm.clamped) || [] };
      snapshot();
      if (next) p.limits = next; else delete p.limits;
      emit([{ x1: p.x, y1: p.y, x2: p.x + (p.w || 1) - 1, y2: p.y + (p.h || 1) - 1 }], { staticBakeUnchanged: true });
      return { ok: true, id: propId, limits: p.limits || null, clamped: (norm && norm.clamped) || [] };
    }
    const propsByType = t => doc.props.filter(p => p.t === t).map(clone);
    const propsByAgent = agentId => doc.props.filter(p => p.agentId === agentId).map(clone);
    const pipelineEdges = () => clone(doc.edges || []);
    function setPipelineEdges(edges) {
      const clean = [];
      const seen = {};
      for (const e of (Array.isArray(edges) ? edges : [])) {
        const ce = cleanPipelineEdge(e);
        if (!ce) continue;
        const k = ce.from + '>' + ce.to + ':' + ce.whenKind + ':' + (ce.lane || '');
        if (seen[k]) continue;
        seen[k] = true; clean.push(ce);
      }
      if (JSON.stringify(clean) === JSON.stringify(doc.edges || [])) return { ok: true, count: clean.length };
      snapshot();
      doc.edges = clean;
      emit([], { staticBakeUnchanged: true });
      return { ok: true, count: clean.length };
    }
    function addPipelineEdge(edge) {
      const ce = cleanPipelineEdge(edge);
      if (!ce) return fail('BAD_EDGE', 'edge must be {from,to,whenKind,lane?}');
      return setPipelineEdges((doc.edges || []).concat([ce]));
    }
    function removePipelineEdge(edge) {
      const ce = cleanPipelineEdge(edge);
      if (!ce) return fail('BAD_EDGE', 'edge must be {from,to,whenKind,lane?}');
      const before = doc.edges || [];
      const next = before.filter(e => !(e.from === ce.from && e.to === ce.to && e.whenKind === ce.whenKind && (e.lane || '') === (ce.lane || '')));
      if (next.length === before.length) return fail('NOT_FOUND', 'no such edge');
      snapshot();
      doc.edges = next;
      emit([], { staticBakeUnchanged: true });
      return { ok: true, count: next.length };
    }
    function homeWorkstation(aid) { return homeSeat(doc.props,aid); }
    function setHomeWorkstation(aid, id) {
      const p = propById(id), home = homeWorkstation(aid);
      if (!aid || p?.t !== 'bay' || p.agentId !== aid || p.deskId || (home && home.t !== 'bay'))
        return fail('NOT_HOME', 'Choose an assigned workstation for an agent without a personal desk.');
      if (p.homeBay && home === p) return {ok:true,id};
      snapshot();
      for (const q of doc.props) if (q.t === 'bay' && q.agentId === aid) delete q.homeBay;
      p.onboard = p.homeBay = true;
      emit([], {staticBakeUnchanged:true});
      return {ok:true,id};
    }
    // A desk supplies every run. Without one, explicit manual steps keep
    // their own room. Chats and Work use the home bay, never a union of rooms.
    function agentRoomId(agentId, dockId) {
      const bay = (dockId != null && doc.props.find(p => p.t === 'bay' && p.agentId === agentId && p.id === dockId))
        || doc.props.find(p => p.t === 'bay' && p.agentId === agentId);
      const personal=/^wf_[a-f0-9]{24}_d[a-f0-9]{1,8}$/.test(dockId); if (!bay && !personal) return null;
      const home = homeWorkstation(agentId);
      const p = personal || !dockId || home && home.t !== 'bay' ? home || (!personal && bay) : bay;
      return p ? roomAt(p.x, p.y) : null;
    }
    const sharing=typeof RoomEquipment!=='undefined'?RoomEquipment:typeof require==='function'?require('./roomequipment'):null;
    const equipment=sharing?.create({doc,seq:()=>seq,roomAt,projectGeometry,homeWorkstation,propById,caps:CAP_PROP_MAP,
      changed:()=>emit([],{staticBakeUnchanged:true})});
    // Each run keeps its own capability room. Shared equipment may extend
    // only an equipped seat, never the identity or ownership of a computer.
    function bayObjects(agentId,dockId) {
      const room=agentRoomId(agentId,dockId);
      if(!room) return [];
      const owners=new Set(doc.props.filter(p=>p.t==='bay' && p.agentId && agentRoomId(p.agentId,p.id)===room).map(p=>p.agentId));
      const out=[], seat=dockId && !/^wf_[a-f0-9]{24}_d[a-f0-9]{1,8}$/.test(dockId)?propById(dockId):homeWorkstation(agentId);
      if(seat?.t==='bay' && seat.onboard && !seat.deskId && seat.agentId===agentId && roomAt(seat.x,seat.y)===room) out.push('computer');
      for(const p of doc.props) {
        const cap=CAP_PROP_MAP[p.t];
        if(!cap || roomAt(p.x,p.y)!==room) continue;
        if(cap==='computer' && !(p.agentId===agentId || (!p.agentId && owners.size<=1))) continue;
        // Each portal or plugin grants only its own bound instance.
        if(cap==='connector' || cap==='plugin') {
          const field=cap+'Id';
          if(p[field]) out.push({objectType:cap,[field]:p[field]});
        } else if(!out.includes(cap)) out.push(cap);
      }
      return equipment ? equipment.extend(out,agentId,dockId) : out;
    }
    // Seed a personal computer only if no working seat already exists.
    const SEAT_WORKSTATIONS = { desk: 1, desk2: 1, console: 1, consoleL: 1, pixelrig: 1, bench: 1, microscope_desk: 1, crt_testbench: 1, df_desk: 1, tech_desk: 1, hwtest_desk: 1, news_proof_desk: 1, senior_desk: 1, nurse_desk: 1, analyst_desk: 1, inspect_bench: 1, admin_desk: 1, supervisor_desk: 1, reactor_console: 1, o2_console: 1, telemetry_console: 1, vitals_console: 1, engineer_console: 1, helm_console: 1, copilot_console: 1, duty_console_w: 1, duty_console_e: 1 };
    // A desk needs a free approach on the south side.
    function deskSeatFree(x, y, w) {
      for (let sx = x; sx < x + w; sx++) {
        const top = propsAtTile(sx, y + 1)?.at(-1);
        if (roomAt(sx, y + 1) && (!top || top.block === false)) return true;
      }
      return false;
    }
    // Legacy scan for a starter room or detached annex. Prefer a free south approach.
    function deskSpotIn(r) {
      let any = null;
      const rows = [];
      for (let y = r.y1 + 1; y <= r.y2; y++) rows.push(y);
      rows.push(r.y1);
      for (const y of rows)
        for (let x = r.x1; x <= r.x2; x++) {
          if (!canPlaceProp('desk', x, y, 2, 1).ok) continue;
          if (deskSeatFree(x, y, 2)) return { x, y };
          if (!any) any = { x, y };
        }
      return any;
    }
    const seatAnchors = () => typeof PropAnchor !== 'undefined' ? PropAnchor : typeof require === 'function' ? require('./propanchor.js') : null;
    const seatFits = (p, aid, A = seatAnchors()) =>
      !A?.isDuty?.(p) || A.canStaffDuty(projectGeometry({}, true), p.id, aid);
    function ensureWorkstation(agentId) {
      const aid = String(agentId || '').trim();
      if (!aid || !AID_RE.test(aid)) return fail('BAD_AGENT');
      const own = homeWorkstation(aid);
      if (own) return { ok: true, existing: true, id: own.id, agentId: aid, x: own.x, y: own.y, roomId: roomAt(own.x, own.y) };
      // Reuse unclaimed desks only in the spawn room, never a decorated office elsewhere.
      const adopt = doc.props.find(p => SEAT_WORKSTATIONS[p.t] && !p.agentId && roomAt(p.x, p.y) === doc.meta.spawnRoomId && seatFits(p,aid));
      if (adopt) {
        const bound = assignPropAgent(adopt.id, aid);
        return bound.ok ? Object.assign({}, bound, { adopted: true, x: adopt.x, y: adopt.y, roomId: roomAt(adopt.x, adopt.y) }) : bound;
      }
      const rm = doc.meta.spawnRoomId && doc.rooms[doc.meta.spawnRoomId];
      const r = rm && rm.rects && rm.rects[0];
      if (!r) return fail('NO_SPAWN_ROOM');
      // Connected builds share the pathfinder with the renderer. Empty single rooms
      // and isolated starter annexes keep the original compact seeding behaviour.
      const A = seatAnchors();
      const g = A && A.fleetDesk && doc.order.length > 1 ? projectGeometry({},true) : null;
      let spot;
      if (g && g.doorDefs.length) {
        spot = A.fleetDesk(g, rm.id, SEAT_WORKSTATIONS, (x,y)=>canPlaceProp('desk',x,y,2,1).ok);
      } else {
        const x = Math.min(r.x2-1, r.x1+Math.max(1,Math.floor((r.x2-r.x1)/2)));
        const y = Math.min(r.y1+1,r.y2-1);
        if (canPlaceProp('desk',x,y,2,1).ok && deskSeatFree(x,y,2)) spot = {x,y};
        for (const id of [rm.id, ...doc.order.filter(k=>k!==rm.id)]) {
          if (spot) break;
          if (doc.rooms[id].kind === 'corridor') continue;
          for (const rect of doc.rooms[id].rects) { spot = deskSpotIn(rect); if (spot) break; }
        }
      }
      if (!spot) return fail('NO_ROOM_FOR_DESK');
      const res = addProp({ t: 'desk', x: spot.x, y: spot.y, w: 2, h: 1, block: true });
      if (!res.ok) return res;
      const bound = assignPropAgent(res.id, aid);
      return bound.ok ? Object.assign({}, bound, { x: spot.x, y: spot.y, roomId: roomAt(spot.x, spot.y) }) : bound;
    }
    // One desk per agent. Release the old seats atomically so the first bound computer remains the real home.
    function assignDesk(propId, agentId) {
      const p = doc.props.find(q => q.id === propId);
      if (!p) return fail('NOT_FOUND', 'no such prop');
      const aid = String(agentId || '').trim();
      if (aid && !AID_RE.test(aid)) return fail('BAD_AGENT', 'agentId must match ' + AID_RE);
      if (aid && !seatFits(p,aid)) return fail('NO_SEAT', 'Leave room beside the keyboard for a Pod Chair facing the screen and a clear approach.');
      const seat = t => CAP_PROP_MAP[t] === 'computer';
      const others = (aid && seat(p.t)) ? doc.props.filter(q => q.id !== propId && q.agentId === aid && seat(q.t)).map(q => q.id) : [];
      const r = others.length ? transact(() => {
        for (const id of others) { const u = assignPropAgent(id, ''); if (!u.ok) return u; }
        return assignPropAgent(propId, aid);
      }) : assignPropAgent(propId, aid);
      return r && r.ok ? Object.assign({}, r, { released: others }) : r;
    }

    /* ---------- serialize / subscribe ---------- */
    const serialize = () => { currentLinks(); return clone(doc); };
    function onChange(fn) { subs.push(fn); return () => { const i = subs.indexOf(fn); if (i >= 0) subs.splice(i, 1); }; }

    const model = {
      doc: () => doc, rooms, roomById, roomAt, displayOnWall, bounds, spawnRoomId,
      equipmentChoices:equipment?.equipmentChoices, setEquipmentSharing:equipment?.setEquipmentSharing, webSharingFor:equipment?.webSharingFor, equipmentSharedFrom:equipment?.equipmentSharedFrom,
      props, propById, propAt, belts, beltAt, deskMate,
      getSeq: () => seq, FLOOR_STYLES, FLOOR_MATERIALS, MAT_ORDER, WALL_MATERIALS, WALL_ORDER, HULL_MATERIALS, HULL_ORDER, ROOM_KINDS, KIND_ORDER, TILE, MIN_ROOM, MIN_HALL,
      matOfRoom: id => matOfRoom(doc.rooms[id]),   // the room's effective deck material (for the palette's active state)
      wallMatOfRoom: id => wallMatOfRoom(doc.rooms[id]),
      wallStyleOfRoom: id => wallStyleOfRoom(doc.rooms[id]),
      hullMatOfRoom: id => hullMatOfRoom(doc.rooms[id]),
      hullStyleOfRoom: id => hullStyleOfRoom(doc.rooms[id]),
      // validation (no mutation — for ghost previews)
      canPlaceRoom, canPlaceHallway, canPlaceProp, canPlaceBeltRun, canPlaceBlueprint, roomSpots, needsBackWall,
      // mount rules: injected so the model never imports the prop catalog (see MOUNT RULES).
      // surfaceHostOf is the read surface the world layer uses to decide whether a placed prop is
      // ACTUALLY standing on a table right now — a prop whose table was reclaimed renders back on the
      // deck rather than floating, so no save ever needs migrating.
      // Callers may hold a projected prop. Always measure the original by ID.
      surfaceHostOf: (p) => {
        const host = p ? surfaceHostFor(propFootprint(propById(p.id) || p), p.id) : null;
        return host ? host.id : null;
      },
      // mountOf is the ONE question a renderer asks: "is this prop standing on a table RIGHT NOW?"
      // -> 'surface' | null. It folds both halves — the type may mount at all (mount/stack) AND a host
      // is actually under it — so the live world and the REFIT editor cannot answer it differently.
      // They did: build.js resolved neither half, so every table-top prop drew SURFACE_RISE px low
      // (sunk into its table) and with a sort key tied to the table's, i.e. sometimes behind it too.
      mountOf: (p) => {
        if (!p) return null;
        const rule = ruleOf(p.t);
        if (rule.mount !== 'surface' && !rule.stack) return null;
        return surfaceHostFor(propFootprint(propById(p.id) || p), p.id) ? 'surface' : null;
      },
      setWorkflows(rows,temporary=false) { if (!temporary) snapshot('WORKFLOW'); doc.meta.workflows = clone(rows); emit([], {staticBakeUnchanged:true}); return {ok:true}; },
      // Another window saved this workflow. Its row replaces this page's old copy, in the Undo steps too, so undoing a floor edit never takes that save back.
      adoptWorkflow(row) { const was=JSON.stringify(doc.meta.workflows.find(w=>w?.id===row.id)); for(const s of [doc,...undoStack,...redoStack]) if(Array.isArray(s.meta.workflows)) s.meta.workflows=s.meta.workflows.map(w=>w && JSON.stringify(w)===was?clone(row):w); emit([],{staticBakeUnchanged:true}); return {ok:true}; },
      addRoom:guardFloor(addRoom), placeHallway:guardFloor(placeHallway), removeRoom:guardFloor(removeRoom),
      moveRoom:guardFloor(moveRoom), moveRooms:guardFloor(moveRooms), resizeRoom, setRoomKind, setFloor, setMaterial, setDeck, setWalls, setHull, setFinish, paintTiles, renameRoom,
      setWorkflowDrafts(rows) { snapshot('WORKFLOW DRAFT'); doc.meta.workflowDrafts = clone(rows); emit([], { staticBakeUnchanged: true }); return { ok: true }; },
      addProp, removeProp, setStationPlan, moveProp, moveProps, canMoveProp, canMoveProps, rotateProp, faceProp, mirrorProp, assignPropAgent, assignDesk, ensureWorkstation, homeWorkstation, setHomeWorkstation, configureJunction, swapJoinerMerger, setSplitDivide, bindConnector, bindPlugin, bindApp, placePluginTerminal, setDoorState, setPropProject, setPropBrief, setPropRole, setPropHands, setPropLabel, setPropLimits, setSendTo, sendToRefusal, sendToChoices, lineLetter, lineName, lineNameAt, lineNameKey, lineNameTaken, oldHandoffBelts, convertHandoffBelt,
      setBelt, removeBelt, removeBelts, placeBeltRun, connectBelt, connectionPreview, hookedBelts, stampBlueprint:guardFloor(stampBlueprint), insertBayBetween, canInsertBayBetween, transact, lineGraph, applyLineLayout, blueprintGraph,
      // agent-bay binding queries. releaseAgent: a deleted agent has no place here any more, in the UNDO steps too (UNDO never brings it back); no step of its own
      releaseAgent(id) { const mine = doc.props.filter(p => p.agentId === id); for (const s of [doc, ...undoStack, ...redoStack]) freePlaces(s, id); if (mine.length) emit(mine.map(p => ({ x1: p.x, y1: p.y, x2: p.x + (p.w || 1) - 1, y2: p.y + (p.h || 1) - 1 })), { staticBakeUnchanged: true }); return { ok: true, freed: mine.length }; },
      propsByType, propsByAgent, pipelineEdges, setPipelineEdges, addPipelineEdge, removePipelineEdge, agentRoomId, bayObjects,
      capForProp: t => CAP_PROP_MAP[t] || null,   // a prop type's capability objectType (single source for the UI)
      undo, redo, canUndo, canRedo, startHistory, replaceLayout,   // and projection + io:
      projectGeometry, serialize, onChange,
      // the floor's explicit connections (world tiles), or null when not adopted — see LINKS above
      links: () => { const l = currentLinks(); return l ? clone(l) : null; },
      // does this floor build by LINKS (every floor this build adopted)? — REFIT retires the ring-rule advice when it does
      isLinked: () => Array.isArray(currentLinks()),
      previewBelt, connectRefusal,
      isBackLink: id => loopBackLinks(currentLinks() || [], doc.belts).has(id),
      // THE HAND (2026-10-10): the drag gestures — previews are pure, each mutation is one undo
      previewBeltTo, previewRun, layRun, previewBranch, previewRelink, canReshapeLink, reshapeLink, junctionOnBeltRefusal, junctionOnBelt, mergeBelt, branchBelt, dropFrom, probeDrop, relinkTo, removeLinkAt,
      linkAt: (x, y) => { const at = linkAtTile(x, y); return at ? Object.assign(clone(at.link), { at: at.i }) : null; },
      // THE HAND part 2 (2026-10-11): copy / paste a piece of floor with its belts, and the whole-line ops — checks are pure,
      // each mutation is one undo
      lineMembers, copyLines: (ids, o) => { const r = copyLines(ids, o); return r.ok ? { ok: true, clip: clone(r.clip) } : r; },
      checkPaste, probePaste, pasteLines, clipGraph, pasteLinesLaid, removeLine, removeLinks,
    };
    return model;
  }

  /* forward-only migration ladder for serialized docs (none yet — v1 is current) */
  function migrate(doc) {
    if (!doc || typeof doc !== 'object') return doc;
    if (!doc.schema) doc.schema = 'starnet.station';
    if (!doc.version) doc.version = 1;
    // v1 -> v2: links are added — derived from the belts on the first read after load (makeStation's link cache), which is
    // the same compile that routes the floor now, and adopted only when they compile to the identical plan
    if (doc.version < 2) doc.version = 2;
    if (doc.links != null && !Array.isArray(doc.links)) doc.links = null;
    // make deserialize TOTAL over any partial/legacy/corrupted v1 blob (it's the persistence seam):
    if (!doc.rooms || typeof doc.rooms !== 'object') doc.rooms = {};
    if (!Array.isArray(doc.order)) doc.order = Object.keys(doc.rooms);
    // drop order entries with no live room object, and repair any room missing a rects[] array —
    // so a truncated / hand-edited save can never crash the read paths (eachRectWorld/bounds/project).
    doc.order = doc.order.filter(id => doc.rooms[id] && typeof doc.rooms[id] === 'object');
    // floorMat is additive (docs predate the material axis): null/unknown means "inherit the kind
    // default", so a legacy blob and a hand-edited one both fall back to the exact pre-material look.
    for (const id of doc.order) {
      const rm = doc.rooms[id];
      if (!Array.isArray(rm.rects)) rm.rects = [];
      if (!rm.floorPaint) rm.floorPaint = {};
      if (!FLOOR_MATERIALS[rm.floorMat]) rm.floorMat = null;
      // Walls are additive too. Every room written before the wall axis carries a literal
      // wallStyle:'hull' that NOTHING ever read — it's noise, not intent, and keeping it would
      // pin every legacy room's walls to hull instead of letting them follow their own floor.
      // The absence of a wallMat key is the reliable tell that a room predates the axis.
      if (!('wallMat' in rm)) rm.wallStyle = null;
      if (!FLOOR_STYLES[rm.wallStyle]) rm.wallStyle = null;
      if (!WALL_MATERIALS[rm.wallMat]) rm.wallMat = null;
      // the hull axis is additive the same way — absent means `station` at the shell's own tone,
      // which is exactly what every pre-axis room already renders as.
      if (!FLOOR_STYLES[rm.hullStyle]) rm.hullStyle = null;
      // Insulation belongs inside. Retire old exterior selections without changing interior walls or explicit paint.
      if (rm.hullMat === 'insulation') rm.hullMat = 'thermal';
      if (!HULL_MATERIALS[rm.hullMat]) rm.hullMat = null;
      if (rm.finish !== undefined) finishes()?.restore(rm);
    }
    // props are additive (v1 docs predate them); make the read paths total over any blob.
    if (!Array.isArray(doc.props)) doc.props = [];
    // legacy repair: the 2×2 workflow docks shipped as block:false for a while, so agents walked
    // straight through them. They are solid now (catalog blocks:true; belts hook to ring tiles,
    // never under the footprint) — strip the stale flag from saved docs so old stations heal on load.
    const LEGACY_WALKABLE_DOCKS = { intake: 1, bay: 1, outbox: 1 };
    // RETIRED PROP TYPES must be dropped, not merely left unpainted. PropSprites.draw() no-ops on an
    // unknown type, but the doc entry keeps its footprint — so a station saved with a since-retired prop
    // would carry an INVISIBLE obstacle that agents path around forever. Only prunes when the mount-rule
    // lookup is installed (i.e. a real client with the catalog); plain node tests keep every prop.
    if (propRules) doc.props = doc.props.filter(p => !(p && typeof p.t === 'string') || !!propRules(p.t));
    doc.props = doc.props.filter(p => p && typeof p === 'object' && typeof p.t === 'string')
      .map(p => { const o = { id: p.id || null, t: p.t, x: p.x | 0, y: p.y | 0, w: Math.max(1, p.w | 0 || 1), h: Math.max(1, p.h | 0 || 1) }; if (p.block === false && !LEGACY_WALKABLE_DOCKS[p.t]) o.block = false; if (typeof p.agentId === 'string' && p.agentId) o.agentId = p.agentId; const r0 = cleanRot(p.r); if (r0) o.r = r0; if (p.m) o.m = 1; if (typeof p.role === 'string' && p.role) o.role = p.role.slice(0, 24); if (typeof p.brief === 'string' && p.brief.trim()) o.brief = p.brief.slice(0, 2000); if (p.t === 'bay' && typeof p.deskId === 'string' && p.deskId) o.deskId = p.deskId; if (p.t === 'bay' && typeof p.hands === 'string' && p.hands.trim()) o.hands = p.hands.slice(0, 160); if (typeof p.label === 'string' && p.label.trim()) o.label = p.label.slice(0, 48); if (p.t === 'outbox' && typeof p.sendTo === 'string' && p.sendTo.trim()) o.sendTo = p.sendTo.trim().slice(0, 64); if (p.t === 'intake' && validLineId(p.lineId)) o.lineId = p.lineId; if (p.t === 'intake' && typeof p.projectRoot === 'string' && p.projectRoot.trim()) o.projectRoot = p.projectRoot.trim().slice(0, 4096); if (p.t === 'intake' && p.limits && typeof p.limits === 'object') { const nl = normalizeLimits(p.limits); if (nl) o.limits = { maxHops: nl.maxHops, maxUsdPerMessage: nl.maxUsdPerMessage, maxUsdPerDay: nl.maxUsdPerDay }; } applyJunctionCfg(o, p); if (cleanDoor(p.door)) o.door = p.door; if (typeof p.connectorId === 'string' && p.connectorId.trim()) o.connectorId = p.connectorId.trim(); if (p.t === 'plugin_terminal' && typeof p.pluginId === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(p.pluginId.trim())) o.pluginId = p.pluginId.trim();
        if (p.t === 'bay' && !o.deskId && p.onboard === true) {
          o.onboard = true; if (o.agentId && p.homeBay === true) o.homeBay = true;
        }
        if (screenWidth(p.t)) {
          if (p.t === 'app_display_stand') {
            delete o.block;
            if (o.w===6) o.w=screenWidth(p.t); // earlier six-tile preview
          } else o.block = false;
          delete o.agentId;
          if (validApp(p.appId, p.appCreatedAt)) { o.appId = p.appId; o.appCreatedAt = p.appCreatedAt; }
        }
        return o; });
    // Explicit, pack-owned shrinking only. Keep the rendered centre and floor line;
    // never enlarge obstacles or reinterpret a custom saved size. Idempotent on reload.
    for (const p of doc.props) {
      const m = propRules && propRules(p.t)?.footprintMigration;
        if (!m || !m.from || !m.to || (p.r|0) !== 0 || p.w !== m.from.w || p.h !== m.from.h) continue;
      if (![m.to.w,m.to.h,m.dx,m.dy].every(Number.isInteger) || m.to.w<1 || m.to.h<1 ||
          m.dx<0 || m.dy<0 || m.dx+m.to.w>p.w || m.dy+m.to.h>p.h) continue;
      p.x+=m.dx;p.y+=m.dy;p.w=m.to.w;p.h=m.to.h;
    }
    // belts are additive (v1 docs predate them); keep only well-formed "int,int" -> E|W|N|S entries.
    if (!doc.belts || typeof doc.belts !== 'object' || Array.isArray(doc.belts)) doc.belts = {};
    else { const clean = {}; for (const k in doc.belts) { const d = doc.belts[k]; if (/^-?\d+,-?\d+$/.test(k) && (d === 'E' || d === 'W' || d === 'N' || d === 'S')) clean[k] = d; } doc.belts = clean; }
    if (!Array.isArray(doc.edges)) doc.edges = [];
    doc.edges = doc.edges.map(cleanPipelineEdge).filter(Boolean);
    if (!doc.meta || typeof doc.meta !== 'object') doc.meta = { name: 'STARNET STATION', createdAt: 0, tier: 0, spawnRoomId: null };
    /* ONE-TIME, NON-DESTRUCTIVE BACKFILL of the station id (see freshDoc's note). A doc saved before
       station identity existed carries createdAt 0/absent; give it one now so its per-station latches
       stop colliding with every other station's. It must be SAVED on the same load that stamps it —
       app.js persists immediately when the incoming doc had none — or the stamp would re-roll every
       reload and the latches it keys would be lost instead of merely shared. Never overwrites a
       stamp that is already there. */
    if (!doc.meta.createdAt) doc.meta.createdAt = stationId();
    if (typeof doc._nid !== 'number') doc._nid = doc.order.length + 1;
    for (const p of doc.props) if (!p.id) p.id = 'p' + (doc._nid++);   // backfill ids for legacy/partial props
    migrateIntakeLines(doc);
    // spawnRoomId must point at a live non-corridor room (or null) so removeRoom's guard stays meaningful
    if (!doc.meta.spawnRoomId || !doc.rooms[doc.meta.spawnRoomId])
      doc.meta.spawnRoomId = doc.order.find(id => doc.rooms[id] && doc.rooms[id].kind !== 'corridor') || null;
    // trunkRoomId (the integration-hub room that never seals) — additive; default to the spawn room.
    if (!doc.meta.trunkRoomId || !doc.rooms[doc.meta.trunkRoomId])
      doc.meta.trunkRoomId = doc.meta.spawnRoomId || doc.order.find(id => doc.rooms[id] && doc.rooms[id].kind !== 'corridor') || null;
    return doc;
  }

  return {
    TILE, MARGIN, MIN_ROOM, MIN_HALL, FLOOR_STYLES, FLOOR_MATERIALS, MAT_ORDER, WALL_MATERIALS, WALL_ORDER, HULL_MATERIALS, HULL_ORDER, ROOM_KINDS, KIND_ORDER,
    create: doc => makeStation(doc),
    cleanFinish: value => finishes()?.clean(value), deserialize: doc => makeStation(clone(doc)),
    defaultDoc: freshDoc,
    // Product entry composition. Keep the empty construction document available to
    // importers and layout tools; existing saves never pass through this factory.
    starterDoc() {
      const doc = freshDoc();
      const room = doc.rooms[doc.meta.spawnRoomId];
      room.rects = [{ x1: 0, y1: 0, x2: 17, y2: 10 }];
      room.name = 'HOME';
      room.floorMat = 'resin';
      room.wallMat = 'panelled';
      room.hullStyle = 'bone';
      doc.props = [
        // The five essentials are real floor grants. Keep the desk unassigned so
        // ensureWorkstation adopts it for the new Commander on the normal boot path.
        // User-approved placement from the live station, 2026-09-15.
        // Preserve this composition and the original 18 x 11 room footprint.
        { id: 'p' + doc._nid++, t: 'desk', x: 8, y: 1, w: 2, h: 1, block: true },
        { id: 'p' + doc._nid++, t: 'war_intelcab', x: 1, y: 0, w: 1, h: 2, block: true },
        { id: 'p' + doc._nid++, t: 'gigs_servercart', x: 1, y: 9, w: 1, h: 1, block: true },
        { id: 'p' + doc._nid++, t: 'comms_dish', x: 14, y: 0, w: 2, h: 2, block: true },
        { id: 'p' + doc._nid++, t: 'workbench', x: 3, y: 1, w: 2, h: 1, block: true },
        { id: 'p' + doc._nid++, t: 'studio', x: 14, y: 8, w: 2, h: 2, block: true },
        { id: 'p' + doc._nid++, t: 'plant', x: 0, y: 0, w: 1, h: 1, block: false },
        { id: 'p' + doc._nid++, t: 'plant', x: 17, y: 0, w: 1, h: 1, block: false }
      ];
      return doc;
    },
    // pure helpers reused by the build layer
    normRect, rectW, rectH, rectsHit, inRect,
    // install the prop-type -> {mount, surface} lookup once for every station this module makes
    setPropRules,
    // capability legibility — prop -> plain power word (WEB/FILES/…); one owned source for the palette tile + Field Manual
    homeSeat, CAP_PROP_MAP, CAP_LABEL, capForProp: t => CAP_PROP_MAP[t] || null, grantLabelForProp,
    // starter-line blueprints — the static catalog the REFIT LINES palette + headless tests read
    BLUEPRINTS,
    // bay-role catalog (guided workflows): placard copy + summon-class wiring for role-carrying docks
    BAY_ROLES, bayRoleInfo: r => BAY_ROLES[r] || null,
    // a clip (station.copyLines) turned a quarter turn clockwise per turn — pure (THE HAND part 2: R turns a paste in hand)
    rotateClip, clipTurns,
    // an unnamed line's letter from its INBOX id (pure — station.lineLetter for an INBOX)
    lineLetterOf, lineNameKey: lineNameKeyOf,
    // the one numbering rule for a new line's name (Pipeline.uniqueLineName, reached through here by stationbuilder, which takes WM)
    uniqueLineName: (wanted, taken) => { const P = pipelineModule(); return P && typeof P.uniqueLineName === 'function' ? P.uniqueLineName(wanted, taken) : String(wanted == null ? '' : wanted).trim().slice(0, 48); },
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = WorldModel;
