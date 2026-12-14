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
    pipe:     ['x','Pipes',0],
    hatch:    ['x','Hatch',1],
    cooling:  ['x','Vents',2],
    beacon:   ['s','Beacon',0],
    tanks:    ['s','Tanks',1],
    cells:    ['s','Coolers',2],
    thrust:   ['s','Thrusters',3]
  };
  const schemes = {
    medical:'relay',biology:'solar',hydroponics:'array',galley:'mast',quarters:'cabin',
    lounge:'skylight',fabrication:'hoist',helm:'dish',home:'relay',
    bridge:'dish',lab:'solar',hab:'skylight',factory:'hoist',storage:'mast'
  };
  // Port, starboard and keel equipment follow the room's purpose. These
  // choices survive re-numbering on import and edits to unrelated walls.
  const equipment = {
    relay:['cooling','hatch','tanks'], solar:['pipe','cooling','beacon'],
    array:['pipe','pipe','cells'], mast:['hatch','pipe','tanks'],
    cabin:['hatch','cooling','beacon'], skylight:['cooling','hatch','tanks'],
    hoist:['pipe','cooling','cells'], dish:['cooling','hatch','thrust']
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
  function slots(G){
    const all=[],rooms=new Map(),grid=G.zoneGrid,cols=G.COLS,rows=G.ROWS;
    const at=(x,y)=>x>=0&&x<cols&&y>=0&&y<rows?grid[G.idx(x,y)]:null;
    // Only exterior runs with clear space beyond the raised wall get sockets.
    // HullFittings fits the artwork to the remaining clearance between
    // the two painted hull edges, including the lip and the plate ring.
    for(const id of G.ROOM_IDS){
      const z=G.zones[id];if(!z)continue;
      const f=G.finishOf?.(id)||{},family=schemes[f.interior]||schemes[G.kindOf?.(id)]||'relay';
      const list=[];rooms.set(id,list);
      const kit=equipment[family];
      for(const [edge,dx,dy] of directions){
        const side=!!dx,minU=side?z.y1:z.x1,maxU=side?z.y2:z.x2,minV=side?z.x1:z.y1,maxV=side?z.x2:z.y2;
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
              const count=Math.ceil(span/(side?14:18));
              for(let j=0;j<count;j++){
                const a=start+Math.floor(j*span/count),b=start+Math.floor((j+1)*span/count),center=(a+b)/2;
                const px=side?v+(dx>0?1:0):center,py=side?center:v+(dy>0?1:0);
                const spanHere=b-a;
                let part;
                if(side){
                  part=kit[dx<0?0:1];
                  if(j%2)part=part==='pipe'?'cooling':'pipe';
                }
                else if(dy>0)part=j%2?(kit[2]==='cells'?'beacon':'cells'):kit[2];
                else part=j%2?(family==='solar'?'mast':'solar'):family;
                // Keep short spans available for deliberate manual placements.
                // Automatic gear needs enough wall for the device and its feet.
                const slot={id,edge,px,py,span:spanHere,part:f.bare||spanHere<6?'empty':part,flip:false,
                  x:Math.round((px-z.x1)*4096/(z.x2-z.x1+1)),y:Math.round((py-z.y1)*4096/(z.y2-z.y1+1))};
                list.push(slot);all.push(slot);
              }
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
  return {presets,parts,interiors,decks,clean,restore,edit,slots,canMount};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=RoomFinish;
