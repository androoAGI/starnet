/* Ship fittings live on the room, never in the walkway, belt graph, or crew prop list.
   An attachment is a wall direction and a point relative to the room bounds.
   The art and hit boxes are derived from the current exposed edges on each projection. */
'use strict';
const RoomFinish = (() => {
  const presets = {
    home: ['meeting','starmap_table','Star chart, seating and duty consoles'],
    helm: ['comms','pilot_station','Navigation consoles and the pilot station'],
    fabrication: ['workshop','weld_robot','Robotic arms, jigs and inspection stations'],
    hydroponics: ['garden','hydro_bed','Hydroponic beds and potting benches'],
    medical: ['lab','diag_scanner','A scanner, beds and a nursing station'],
    biology: ['lab','vat','Cultures and microscopy stations'],
    galley: ['cafe','range_island','Cooking stations and dining booths']
  };
  const interiors = ['auto','plain','fabrication','helm','lounge','hydroponics','medical','home','biology','galley','quarters'];
  const decks = ['Inherit','Plain','Foundry','Helm','Lounge','Hydro','Medical','Home','Biology','Galley','Quarters'];
  const parts = {
    relay:    ['n','Relay',0],
    solar:    ['n','Solar',1],
    array:    ['n','Arrays',2],
    mast:     ['n','Mast',3],
    cabin:    ['n','Cabin',4],
    skylight: ['n','Habitat',5],
    hoist:    ['n','Crane',6],
    dish:     ['n','Dish',7],
    dome:     ['n','Dome',0,3],
    depot:    ['n','Depot',1,3],
    aerial:   ['n','Aerials',2,3],
    pipe:     ['x','Pipes',0],
    hatch:    ['x','Hatch',1],
    cooling:  ['x','Vents',2],
    fan:      ['x','Fans',0,3],
    coil:     ['x','Coil',1,3],
    pods:     ['x','Pods',2,3],
    lock:     ['x','Airlock',3,3],
    beacon:   ['s','Beacon',0],
    tanks:    ['s','Tanks',1],
    cells:    ['s','Coolers',2],
    thrust:   ['s','Thrusters',3],
    clamp:    ['s','Clamps',0,3],
    gondola:  ['s','Gondola',1,3]
  };
  const schemes = {
    medical:'relay',biology:'solar',hydroponics:'array',galley:'mast',quarters:'cabin',
    lounge:'skylight',fabrication:'hoist',helm:'dish',home:'relay',
    bridge:'dish',lab:'solar',hab:'skylight',factory:'hoist',storage:'mast'
  };
  // Each room type has a lead rack and a set of compatible neighbours.
  // Advance along the rail even when a hallway breaks it into separate runs.
  const roofs = {
    relay:    ['relay','solar','aerial','cabin','dome','mast','array'],
    solar:    ['solar','relay','depot','dome','array','aerial','cabin'],
    array:    ['array','depot','cabin','solar','skylight','mast','relay'],
    mast:     ['mast','cabin','solar','depot','hoist','array','aerial'],
    cabin:    ['cabin','relay','dome','skylight','depot','solar','aerial'],
    skylight: ['skylight','aerial','depot','cabin','solar','relay','dome','mast'],
    hoist:    ['hoist','depot','mast','array','relay','solar','cabin'],
    dish:     ['dish','mast','array','aerial','relay','cabin','dome']
  };
  const sides = ['coil','fan','pods','hatch','pipe','lock','cooling'];
  const keels = ['tanks','beacon','clamp','gondola','cells','thrust'];
  // First port, starboard and keel fittings for each role.
  const equipment = {
    relay:['cooling','hatch','tanks'], solar:['pipe','fan','beacon'],
    array:['coil','pipe','cells'], mast:['lock','cooling','clamp'],
    cabin:['hatch','pods','gondola'], skylight:['pods','coil','tanks'],
    hoist:['fan','lock','clamp'], dish:['cooling','hatch','thrust']
  };
  const has = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
  const canMount = (k,e) => k==='empty' || (has(parts,k) && parts[k][0]===((e==='e'||e==='w')?'x':e));
  const MAX = 128;
  const point = v => Number.isInteger(v) && v>=0 && v<=4096;
  function clean(value) {
    if(!value||typeof value!=='object')return null;
    const out={},mounts=[],keys=new Set();
    if(interiors.includes(value.interior)&&value.interior!=='auto')out.interior=value.interior;
    if(value.bare===true)out.bare=true;
    if(Array.isArray(value.mounts))for(const m of value.mounts.slice(0,MAX)){
      if(!m||!['n','s','e','w'].includes(m.edge)||!point(m.x)||!point(m.y)||typeof m.part!=='string'||!canMount(m.part,m.edge))continue;
      if(m.part==='empty'&&out.bare)continue;
      const key=m.edge+':'+m.x+':'+m.y;
      if(keys.has(key))continue;
      keys.add(key);
      const mount={edge:m.edge,x:m.x,y:m.y,part:m.part};
      if(m.flip===true&&m.part!=='empty')mount.flip=true;
      mounts.push(mount);
    }
    if(mounts.length)out.mounts=mounts;
    return Object.keys(out).length?out:null;
  }
  function restore(room){
    if(!has(room,'finish'))return;
    const f=clean(room.finish);
    if(f&&room.kind!=='corridor')room.finish=f;
    else delete room.finish;
  }
  const fail=msg=>({ok:false,error:'BAD_FINISH',msg});
  function edit(room,action,snapshot,emit){
    if(!room||!Array.isArray(room.rects)||room.kind==='corridor')return fail('Choose a room, not a hallway');
    const f=clean(room.finish)||{};
    if(action && interiors.includes(action.interior))f.interior=action.interior;
    else if(action && (action.mode==='auto'||action.mode==='bare')){
      f.bare=action.mode==='bare';delete f.mounts;
    }else{
      const mount=clean({mounts:[action]})?.mounts?.[0];
      if(!mount)return fail('Choose a fitting for this wall');
      let a=f.mounts||[];
      const key=action.replace||mount;
      a=a.filter(m=>!(m.edge===key.edge&&m.x===key.x&&m.y===key.y));
      if(mount.part!=='empty'||!f.bare)a.push(mount);
      if(a.length>MAX)return fail('This room has reached its fitting limit');
      f.mounts=a;
    }
    const next=clean(f);
    if(JSON.stringify(room.finish||null)===JSON.stringify(next))return {ok:true};
    snapshot();
    if(next)room.finish=next;else delete room.finish;
    emit(room.rects.slice());
    return {ok:true};
  }
  const directions=[['n',0,-1],['s',0,1],['w',-1,0],['e',1,0]];
  // Domestic finishes stay quiet even in orbit. On the ground the default
  // shell needs an explicitly technical wall to opt in. A ship clad in
  // thermal panels, trusses, etc. can still land beside a cabin.
  const shipHulls=new Set(['station','monocoque','thermal','heatsink','truss','louver','ceramic']);
  const homeWalls=new Set(['courses','wainscot','hedge','acoustic','teak','liner']);
  const shipWalls=new Set(['viewport','pipework','pressure','radiator','machinery','insulation','hauler','kiln','medbay','turbine']);
  function shipExterior(hull='station',wall='bulkhead',landed=false){
    if(!shipHulls.has(hull)||homeWalls.has(wall))return false;
    return !landed||hull!=='station'||shipWalls.has(wall);
  }
  // Material decisions belong to the room. Changing sky, moving furniture
  // or renaming it must never change the baked lighting or the doorway.
  const naturalDecks=new Set(['plank','parquet','turf']);
  function residential(G,id){
    if(id==null||!G||G.isCorridor?.(id))return false;
    const hull=G.hullMatOf?.(id)||'station',wall=G.wallMatOf?.(id);
    return !shipExterior(hull,wall)||
      (hull==='station'&&!shipWalls.has(wall)&&naturalDecks.has(G.matOf?.(id)));
  }
  // Plan each continuous wall independently, before applying saved choices.
  // 1 is a full rack and 0 leaves an editable bay clear. Smaller companions
  // tuck against the next (+) or previous (-) rack inside their own footprint.
  const ends=[[],[1],[.76,1],[.68,1,-.75],[1,-.67,.73,1]];
  function arrangeRun(row,start,pool,first,reverse){
    const pattern=[];
    let left=row.length-start;
    // Break long walls into groups of two and three. Leave a service gap
    // between groups, but avoid putting a lone device at the very end.
    while(left>4){
      if(left>5&&(left%3===0||left%4===0))pattern.push(.69,1,-.77,0);
      else pattern.push(1,-.72,0);
      left=row.length-start-pattern.length;
    }
    pattern.push(...ends[left]);
    if(reverse)pattern.reverse();

    // Centre the room's signature piece on a full rack. Pick the remaining
    // equipment without repetition until the family's whole set is visible.
    const occupied=[],mid=(pattern.length-1)/2;
    let lead=-1;
    for(let i=0;i<pattern.length;i++){
      const s=row[start+i],k=pattern[i];
      if(!k){s.part='empty';continue}
      if(k!==1)s.companion=reverse?-k:k;
      else if(lead<0||Math.abs(i-mid)<Math.abs(lead-mid))lead=i;
      occupied.push(i);
    }
    // A second pass starts out of phase and uses a coprime stride so a
    // 240-tile wall doesn't repeat a strip of identical hardware.
    const size=pool.length;
    const rank=i=>i<size?i:1+(i-size)*(size%3===0?size-1:3);
    const offset=first+size-rank(occupied.indexOf(lead))%size;
    for(let i=0;i<occupied.length;i++)row[start+occupied[i]].part=pool[(offset+rank(i))%size];
  }
  function slots(G,landed=false){
    const all=[],rooms=new Map(),grid=G.zoneGrid,cols=G.COLS,rows=G.ROWS;
    const at=(x,y)=>x>=0&&x<cols&&y>=0&&y<rows?grid[G.idx(x,y)]:null;
    // Only exterior runs with clear space beyond the raised wall get sockets.
    // HullFittings fits the artwork to the remaining clearance between
    // the two painted hull edges, including the lip and the plate ring.
    // Room order survives a move, rename and the ID remap on import.
    // Count siblings of this role only, independently of exposed edges.
    const seen=new Map();
    for(const id of G.ROOM_IDS){
      const z=G.zones[id];if(!z)continue;
      const f=G.finishOf?.(id)||{},family=schemes[f.interior]||schemes[G.kindOf?.(id)]||'relay';
      // Keep the sockets and apply saved mounts below, even on a bare wall.
      const auto=!f.bare&&shipExterior(G.hullMatOf?.(id),G.wallMatOf?.(id),landed);
      const list=[];rooms.set(id,list);
      const kit=equipment[family],ordinal=seen.get(family)||0;
      seen.set(family,ordinal+1);
      for(const [edge,dx,dy] of directions){
        const side=!!dx,minU=side?z.y1:z.x1,maxU=side?z.y2:z.x2,minV=side?z.x1:z.y1,maxV=side?z.x2:z.y2;
        const pool=side?sides:dy>0?keels:roofs[family];
        // Stagger the start by several sockets so adjoining two-bay rooms
        // don't just shift the same pair one step along. Visit all six
        // keel devices by alternating even and odd starts every three rooms.
        let next=side?sides.indexOf(kit[dx<0?0:1])+ordinal*3:
          dy>0?keels.indexOf(kit[2])+ordinal*2+Math.floor(ordinal/3):ordinal*3;
        for(let v=minV;v<=maxV;v++){
          let start=null;
          for(let u=minU;u<=maxU+1;u++){
            const x=side?v:u,y=side?u:v;
            let free=u<=maxU&&at(x,y)===id;
            if(free){
              // Most interior tiles stop after one probe. No check depends on room names or a demo layout.
              for(let k=1;k<=(side?(dx>0?5:3):(dy>0?15:11));k++)if(at(x+dx*k,y+dy*k)!=null){free=false;break}
            }
            if(free){if(start===null)start=u;continue}
            if(start===null)continue;
            const span=u-start;
            if(span>=3){
              const count=Math.ceil(span/(side?14:18)),base=list.length,first=next;
              for(let j=0;j<count;j++){
                const a=start+Math.floor(j*span/count),b=start+Math.floor((j+1)*span/count),center=(a+b)/2;
                const px=side?v+(dx>0?1:0):center,py=side?center:v+(dy>0?1:0);
                const spanHere=b-a;
                // Keep short spans available for deliberate manual placements.
                // Automatic gear needs enough wall for the device and its feet.
                const part=!auto||spanHere<6?'empty':pool[next++%pool.length];
                const slot={id,edge,px,py,span:spanHere,part,flip:false,
                  x:Math.round((px-z.x1)*4096/(z.x2-z.x1+1)),y:Math.round((py-z.y1)*4096/(z.y2-z.y1+1))};
                list.push(slot);all.push(slot);
              }
              if(auto&&count>1)arrangeRun(list,base,pool,first,dx>0||dy>0);
            }
            start=null;
          }
        }
      }
      // Explicit choices take priority. If a neighbour covers an edge, its choice sleeps
      // until the edge is exposed again rather than migrating to another wall.
      for(const m of f.mounts||[]){
        let best=null,dist=Infinity;
        for(const s of list){
          if(s.edge!==m.edge||s.mount)continue;
          const side=m.edge==='w'||m.edge==='e';
          if(side?s.x!==m.x:s.y!==m.y)continue;
          const d=side?Math.abs(s.y-m.y)*(z.y2-z.y1+1):Math.abs(s.x-m.x)*(z.x2-z.x1+1);
          if(d<dist&&d<=s.span*2048){best=s;dist=d}
        }
        if(best){best.mount=m;best.flip=!!m.flip;best.part=m.part}
      }
    }
    return {all,rooms};
  }
  // Classify the entire passable span before looking at individual zone IDs.
  // A long corridor's outside edge cannot stand in for a room's missing wall.
  // Only a single room with two real shoulders may own a corridor entrance.
  // This is also the source of the clearance lanes used by walking crew.
  function classifyJoins(g, pairs) {
    const { COLS, ROWS, idx, zoneGrid, canStep, isCorridor } = g;
    const open = new Set(), mouths = [], frames = new Set();
    const at = (x,y) => zoneGrid[idx(x,y)];
    const hall = z => isCorridor && z != null && isCorridor(z);
    function scan(horizontal, fixed, start) {
      const limit = horizontal ? COLS : ROWS;
      const near = c => horizontal ? at(c, fixed-1) : at(fixed-1, c);
      const far = c => horizontal ? at(c, fixed) : at(fixed, c);
      function state(c) {
        const a = near(c), b = far(c);
        if (a === b) return 0;
        if (a == null || b == null) return 2;
        const x = horizontal ? c : fixed-1, y = horizontal ? fixed-1 : c;
        const u = horizontal ? c : fixed, v = horizontal ? fixed : c;
        return canStep(x,y,u,v) || canStep(u,v,x,y) ? 1 : 2;
      }
      // Projected door pairs are in tile order. Only the first in a run owns it.
      if (pairs && start && state(start-1) === 1) return start;
      if (!pairs && state(start) !== 1) return start;
      let end = start;
      while (end+1 < limit && state(end+1) === 1) end++;
      let roomSide = null, room, mixed = false;
      for (let c = start; c <= end; c++) {
        const a = hall(near(c)), b = hall(far(c));
        const side = !!a === !!b ? null : a ? far : near;
        if (c === start) { roomSide = side; room = side && side(c); }
        else if (side !== roomSide || (side && side(c) !== room)) { mixed = true; break; }
      }
      const shoulder = c => (!roomSide || roomSide(c) === room) && state(c) === 2;
      let left = 0, right = 0;
      if (!mixed) {
        for (let c = start-1; c >= 0 && shoulder(c); c--) left++;
        for (let c = end+1; c < limit && shoulder(c); c++) right++;
      }
      // Raised returns project above the entrance. A short throat can put a
      // post across an elbow, a cross-hall or even a separate deck behind it.
      // Look through the full projected height, including empty rows.
      let crossesDeck = false;
      if (horizontal && roomSide === far && left && right) {
        const rows = g.mouthRows ?? Math.ceil(34 / (g.TILE || 12));
        for (let y = fixed-1; y >= Math.max(0, fixed-rows); y--) {
          if (canStep(start,y,start-1,y) || canStep(end,y,end+1,y)) {
            crossesDeck = true;
            break;
          }
        }
      }
      if (!crossesDeck && left && right && end-start+1 < left+right) {
        // The far end may gain or lose its frame after an edit at this end.
        frames.add(horizontal ? [start,fixed-1,end,fixed].join(',') : [fixed-1,start,fixed,end].join(','));
        if (horizontal && roomSide === far) mouths.push({ start, end, y: fixed });
      } else {
        for (let c = start; c <= end; c++) {
          if (horizontal) { open.add(c+','+(fixed-1)+',s'); open.add(c+','+fixed+',n'); }
          else { open.add((fixed-1)+','+c+',e'); open.add(fixed+','+c+',w'); }
        }
      }
      return end;
    }
    if (pairs) {
      for (const [x,y,u,v] of pairs) {
        if (x === u) scan(true, v, x);
        else scan(false, u, y);
      }
    } else {
      // Standalone material previews and renderer fixtures supply a raw grid.
      for (let y=1; y<ROWS; y++) for (let x=0; x<COLS; x++) x=scan(true,y,x);
      for (let x=1; x<COLS; x++) for (let y=0; y<ROWS; y++) y=scan(false,x,y);
    }
    return {open, mouths, frames};
  }
  return {classifyJoins,presets,parts,interiors,decks,clean,restore,edit,slots,canMount,shipExterior,residential};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=RoomFinish;
