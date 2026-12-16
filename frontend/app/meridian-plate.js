/* Station interiors. A style is art, never occupancy or navigation.
 * Clip its floor and service run to the model. Build and World share
 * the same geometry index, so prop edits can reuse the structural bake. */
'use strict';
const MeridianPlate=(()=>{
const on=typeof document!=='undefined' && typeof Path2D==='function';
const stats={bakes:0,rooms:[],lampHits:0};
const styles={
  fabrication:'FABRICATION',helm:'HELM',lounge:'LOUNGE',hydroponics:'HYDROPONICS',
  home:'HOME',biology:'BIOLOGY',medical:'MEDICAL',galley:'GALLEY',quarters:'QUARTERS'
};
const roles={MEDICAL:'medical',FABRICATION:'engineering',HYDROPONICS:'research',BIOLOGY:'research',HELM:'bridge'};
const defaults={bridge:'HELM',factory:'FABRICATION',lab:'BIOLOGY',quarters:'QUARTERS'};
const signatures=[
 ['FABRICATION','jig_table weld_robot robot_arm cnc_mill hydraulic_press'],
 ['HELM','helm_viewport pilot_station helm_console copilot_console'],
 ['MEDICAL','diag_scanner nurse_desk medbed surgical_light'],
 ['HYDROPONICS','citrus_planter grow_tower hydro_bed'],
 ['BIOLOGY','vat microscope_desk research_desk'],
 ['GALLEY','range_island prep_counter'],
 ['HOME','starmap_table'],
 ['LOUNGE','couch booth recliner recliner_r'],
 ['QUARTERS','longtable bunk crew_cot quarters_lockerbank']
].map(([name,types])=>[name,types.split(' ')]);
const extra={BIOLOGY:true,MEDICAL:true,HOME:true,GALLEY:true,QUARTERS:true};
const patina=typeof AuroraSky!=='undefined' && AuroraSky.patina;
const layouts=new WeakMap(),atlas=new Map(),sills=new Map();
let active;
function zone(G,x,y){
 if(x<0||x>=G.COLS||y<0||y>=G.ROWS)return null;
 return G.zoneGrid?.[y*G.COLS+x];
}
// A deliberate deck design wins. Automatic furnishing on a natural
// surface keeps the original wood, stone or turf, even under a terminal.
function quiet(G,id){
 const pick=G.interiorOf?.(id);
 return pick==='plain'||(!Object.hasOwn(styles,pick)&&typeof RoomFinish!=='undefined'&&RoomFinish.residential(G,id));
}
function resolve(G,id,types) {
 const pick=G.interiorOf?.(id);
 if(quiet(G,id))return '';
 if(Object.hasOwn(styles,pick))return styles[pick];
 for(const [name,keys] of signatures)if(keys.some(t=>types?.has(t)))return name;
 return defaults[G.kindOf?.(id)]||'';
}
// Deck services are visual only. A projection already contains rotated
// footprints and local door/belt coordinates. Never write back into the model.
function equipment(t){
 if(/^(?:holo_table|holotable|starmap_table|bridge_tacticaltable)$/.test(t))return 'nav';
 if(/^(?:pilot_station|helm_console|copilot_console|bridge_consolebank)$/.test(t))return 'pilot';
 if(/^(?:patch_rack|transceiver_rack|server_cab_[we]|server_closet|flight_recorder|radar_cabinet|gigs_servercart)$/.test(t))return 'rack';
 if(/^(?:generator|pump_cabinet|pressure_tower|turbine_housing|cooling_tower|o2_scrubber)$/.test(t))return 'utility';
 if(/^(?:cnc_mill|lathe|hydraulic_press|weld_bench|fabricator|pump_bench|grow_tower|hydro_bed|vat|diag_scanner|cryo_pod|bread_oven|range_island|dishwasher|treadmill)$/.test(t))return 'machine';
 if(t==='cable_tray'||t==='industrial_cabletray')return 'tray';
 if(/^(?:robot_arm|weld_robot)$/.test(t))return 'robot';
 if(/^(?:operator_terminal|control_pedestal)$/.test(t))return 'controller';
 if(t!=='wall_console' && (/^(?:desk2?|consoleL?|pixelrig|workbench|bench|crt_testbench|inspect_bench|plugin_terminal|comms_dish|manifest_terminal|vitals_tower)$/.test(t)
    || /(?:_desk|_console(?:_[we])?)$/.test(t)))return 'station';
}
const feeds={pilot:['nav','rack'],station:['rack','utility'],machine:['utility'],
 robot:['controller','utility'],controller:['rack'],tray:['pilot','station','rack','machine','robot']};
const directions=[[0,-1],[-1,0],[1,0],[0,1]];
// The original Home looms, in native art pixels (48 per tile). Origins
// follow the console or desk. Each cable needs its own second endpoint.
// The right and left bends at the off-centre starmap are deliberately different.
const looms={
 rack:[93,166,93,216,120,241,129,275,129,339],
 cabinet:[55,176,53,247,56,303,72,331,115,356],
 chart:[138,362,165,400,204,414,246,416,293,418,322,446,357,456,393,427,418,401],
 chartEast:[138,362,165,400,204,414,246,416,293,418,322,446,357,456,401,427,441,401],
 case:[145,555,148,514,128,479,91,461]
};
function fitLoom(G,source,kind,mirror,match,ports,clear){
 const {p,id}=source,desk=kind==='case',shape=looms[kind];
 const originX=(p.x+(mirror?p.w:0))*12,originY=p.y*12;
 const points=[];
 for(let i=0;i<shape.length;i+=2){
   const dx=(shape[i]-(desk?72:24))/4,dy=(shape[i+1]-(desk?540:300))/4;
   points.push([originX+(mirror?-dx:dx),originY+dy]);
 }
 const reverse=kind==='rack'||kind==='cabinet';
 const end=reverse?points[0]:points.at(-1);
 // Fit the original two plugs independently. Moving either machine a
 // few tiles bends the middle of the run without moving the other plug.
 const radius=desk?1:reverse?2:3;
 let target,dx=0,dy=0,best=Infinity;
 for(let j=-radius;j<=radius;j++)for(let i=-radius;i<=radius;i++){
   const d=i*i+j*j;
   if(d>=best||d>radius*radius)continue;
   const x=Math.floor(end[0]/12)+i,y=Math.floor(end[1]/12)+j;
   if(zone(G,x,y)!==id)continue;
   const peer=ports.get(y*G.COLS+x);
   if(!peer||!match.includes(peer.p.t))continue;
   best=d;target=peer;dx=i*12;dy=j*12;
 }
 if(!target)return;
 // Keep the starmap connector and its corner cover fixed to the
 // table even when the old endpoint still lands somewhere on its top.
 const chart=!desk&&!reverse;
 if(chart){
   if(target.p.w!==3||target.p.h!==2)return;
   dx=(target.p.x-p.x-(mirror?-8:7))*12;
   dy=(target.p.y-p.y-1)*12;
   if(Math.abs(dx)>36||Math.abs(dy)>24)return;
 }
 if(dx||dy)for(let i=0;i<points.length;i++){
   const u=i/(points.length-1),t=reverse?1-u:u,k=t*t*(3-2*t);
   const blend=chart?Math.min(1,i/5):k;
   points[i][0]+=dx*blend;
   // Let the first bend drop beside the seat, clear of its wheels.
   points[i][1]+=dy*(chart&&dy>0?Math.min(1,i):blend);
 }
 // Do not bridge a missing corner, a doorway, or newly placed furniture.
 const cells=new Set();
 for(let i=1;i<points.length;i++){
   const [x,y]=points[i-1],[u,v]=points[i],steps=Math.ceil(Math.hypot(u-x,v-y)/2);
   for(let j=0;j<=steps;j++){
     const col=Math.floor((x+(u-x)*j/steps)/12),row=Math.floor((y+(v-y)*j/steps)/12);
     const k=row*G.COLS+col;
     if(zone(G,col,row)!==id)return;
     if(ports.get(k)===source||ports.get(k)===target)continue;
     if(!clear(k,col,row,target.p))return;
     cells.add(k);
   }
 }
 return {cells,target,run:{from:p.t,to:target.p.t,kind,mirror,points:reverse?points.reverse():points}};
}

function connections(G){
 const stops=new Set(),grates=new Set(),seatRails=new Set(),ports=new Map(),sources=[];
 const skip=new Set((G.ROOM_IDS||[]).filter(id=>quiet(G,id)));
 const key=(x,y)=>y*G.COLS+x;
 for(const [x,y,u,v] of G.doorDefs||[]){stops.add(key(x,y));stops.add(key(u,v))}
 for(const b of G.belts||[])stops.add(key(b.x,b.y));
 for(const p of G.props||[]){
   if(p.mount==='wall'||p.mount==='surface')continue;
   const id=zone(G,p.x,p.y);
   if(id==null||G.isCorridor?.(id)||skip.has(id))continue;
   const type=p.t==='equipment_case'?'case':equipment(p.t);
   // The guide is a hollow perimeter. Actual floor fittings occupy their
   // tiles even where navigation deliberately allows feet to pass.
   if(!type&&p.block===false&&!/^(?:filter|merger|splitter|joiner|loop|airlock|brass_floorlamp|monstera|deck_light|arc_floorlight|steamvent|floor_vent_sq|floor_hatch|floor_grille|floor_grate|industrial_floorvent|cablerun|hazardpad|decal_(?:arrow|gear|medcross|wrench|power)|rug(?:_.+)?|.+_rug)$/.test(p.t))continue;
   const source=type?{p,id,type,uses:0,tiles:[]}:null;
   for(let y=p.y;y<p.y+(p.h||1);y++)for(let x=p.x;x<p.x+(p.w||1);x++){
     const k=key(x,y);
     if(type){
       // A flat tray can legally share space with a machine.
       if(type!=='tray'||!ports.has(k))ports.set(k,source);
       source.tiles.push({x,y});
     }
     else if(p.t==='floor_grate')grates.add(k);
     else if(p.t==='podchair')seatRails.add(k);
     else stops.add(k);
   }
   if(type)sources.push(source);
 }
 // Route clients first, then feed the hub. Stable spatial ordering keeps
 // save/reload and moving an unrelated prop from swapping connections.
 const order={pilot:0,robot:1,machine:2,station:3,controller:4,tray:5,nav:6,rack:7,utility:8,case:9};
 sources.sort((a,b)=>order[a.type]-order[b.type]||Number(b.p.t==='pilot_station')-Number(a.p.t==='pilot_station')||
   a.p.y-b.p.y||a.p.x-b.p.x||a.p.t.localeCompare(b.p.t));
 const runs=new Map();
 const connected=new Set();
 const clear=(k,x,y)=>!ports.has(k)&&!stops.has(k)&&!G.blockedTiles?.has(x+','+y);
 for(const source of sources){
   const {p,id}=source;
   // Both the two-tile Build desks and legacy three-tile desks fit the case plug.
   if(p.r||p.m||(p.w!==3 && !(p.w===2 && (p.t==='desk'||p.t==='desk2'))))continue;
   const loom=(kind,mirror,...types)=>{
     // The recessed channel at the starmap passes under the operator's
     // seat rails and grille. No other prop can occupy its route.
     const recessed=kind==='chart'||kind==='chartEast';
     const free=(k,x,y,table)=>clear(k,x,y)||(recessed&&seatRails.has(k)&&!stops.has(k)&&!ports.has(k)
       &&y===table.y+1&&x===(mirror?table.x+table.w:table.x-1));
     const fit=fitLoom(G,source,kind,mirror,types,ports,free);
     if(!fit)return;
     for(const k of fit.cells)stops.add(k);
     connected.add(source);connected.add(fit.target);
     if(!runs.has(id))runs.set(id,[]);
     runs.get(id).push(fit.run);
     return true;
   };
   if(p.t==='duty_console_w'||p.t==='duty_console_e'){
     const east=p.t==='duty_console_e';
     loom('rack',east,'transceiver_rack','patch_rack');
     loom('cabinet',east,'server_cab_w','server_cab_e');
     loom(east?'chartEast':'chart',east,'starmap_table','holo_table');
   }else if(p.t==='desk'||p.t==='desk2'){
     if(!loom('case',false,'equipment_case'))loom('case',true,'equipment_case');
   }
 }
 for(const k of grates)stops.add(k);
 for(const k of seatRails)stops.add(k);
 for(const source of sources){
   if(connected.has(source)||source.type==='case')continue;

   const {id,type,tiles,p}=source;
   const mates=feeds[type]||[];
   const seen=new Set(),queue=[];
   if(type==='tray'&&tiles.every(a=>ports.get(key(a.x,a.y))!==source))continue;
   const midX=p.x+((p.w||1)-1)/2,midY=p.y+((p.h||1)-1)/2;
   const distance=a=>Math.abs(a.x-midX)+Math.abs(a.y-midY);
   tiles.sort((a,b)=>distance(a)-distance(b));
   // Pick the rear of the unit on tied routes, leaving the operator's
   // side clear. Multiple starts let a turned or wide unit use either end.
   const back=[0,2,3,1][(p.r||0)&3];
   for(const i of [back,...[0,1,2,3].filter(j=>j!==back)]){
     const [dx,dy]=directions[i];
     for(const a of tiles)if(ports.get(key(a.x,a.y))===source)visit(a,dx,dy,1);
   }
   function visit(prev,dx,dy,d){
     const x=prev.x+dx,y=prev.y+dy,k=key(x,y);
     if(zone(G,x,y)!==id||stops.has(k)||ports.has(k)||seen.has(k)||G.blockedTiles?.has(x+','+y))return;
     seen.add(k);
     queue.push({x,y,prev,d,dx,dy});
   }
   let best=null,score=Infinity,tap;
   // A local breadth-first search. A wall socket is preferable to
   // crossing the entire room for a distant panel. No global room cap.
   for(let j=0;j<queue.length;j++){
     const a=queue[j];
     if(a.d>score)break;
     if(!tap||(tap.d===1&&a.d===2))tap=a;
     for(const [dx,dy] of directions){
       const x=a.x+dx,y=a.y+dy,k=key(x,y),z=zone(G,x,y);
       if(z==null){
         if(type!=='tray'&&a.d<=6){
           const turn=a.dx!==dx||a.dy!==dy;
           const cost=a.d+4+(turn ? .6 : 0);
           if(cost<score){best={a,dx,dy,end:'wall'};score=cost}
         }
         continue;
       }
       if(z!==id||stops.has(k))continue;
       const mate=ports.get(k);
       if(mate){
         const rank=mates.indexOf(mate.type);
         if(rank<0||mate.uses>=(mate.type==='nav'?4:3))continue;
         const cost=a.d+rank*1.5+mate.uses*.35;
         if(cost<score){best={a,dx,dy,end:mate.p.t,mate};score=cost}
       }else if(a.d<(mates.length?8:6)&&a.d<score)visit(a,dx,dy,a.d+1);
     }
   }
   if(!best){
     if(!tap||type==='tray')continue;
     best={a:tap,dx:0,dy:0,end:'socket'};
   }
   const {a,dx,dy,end,mate}=best;
   if(mate)mate.uses++;
   const cells=[];
   for(let b=a;b.prev;b=b.prev){cells.push(b);stops.add(key(b.x,b.y))}
   cells.reverse();
   const first=cells[0],points=[];
   const point=(b,u,v)=>points.push([b.x*12+6+u,b.y*12+6+v]);
   point(first,-9*first.dx,-9*first.dy);
   for(const b of cells)point(b,0,0);
   if(dx||dy)point(a,dx*(mate?9:3.5),dy*(mate?9:3.5));
   if(!runs.has(id))runs.set(id,[]);
   runs.get(id).push({from:p.t,to:end,points});
 }
 return runs;
}

// Convert a tile route into a relaxed loom. Round a turn within its
// reserved tile, then let the same spline as the fitted runs wrap it.
function flex(points){
 const pts=[],last=points.length-1;
 const add=(x,y)=>pts.push(x*4,y*4);
 const bow=(points[0][0]+points[0][1])%24<12?1.9:-1.9;
 add(...points[0]);
 for(let i=1;i<last;i++){
   const [x,y]=points[i],a=points[i-1],b=points[i+1];
   if(a[0]===b[0]||a[1]===b[1]){
     const d=bow*Math.sin(i*Math.PI/last);
     add(x+(a[0]===b[0]?d:0),y+(a[1]===b[1]?d:0));
   }else{
     const dx=Math.sign(a[0]-x)+Math.sign(b[0]-x),dy=Math.sign(a[1]-y)+Math.sign(b[1]-y);
     add(x+(a[0]-x)*.45,y+(a[1]-y)*.45);
     add(x+dx*1.25,y+dy*1.25);
     add(x+(b[0]-x)*.45,y+(b[1]-y)*.45);
   }
 }
 add(...points[last]);
 return pts;
}

function serviceRuns(G){
 const layout=index(G);
 return layout.runs||(layout.runs=connections(G));
}
function paintServices(g,r,runs,close){
 g.save();
 try{
   g.scale(.25,.25);
   render(g,r.name,close,false,runs);
 }finally{g.restore()}
}
// Keep the overview sparse. Reuse one bounded raster per occupied patch,
// independent of the total number of rooms. Close-ups are painted directly
// into the existing pair of 4x detail surfaces.
function patches(runs){
 const parts=new Map(),W=216,H=132;
 for(const run of runs){
   const xs=run.points.map(p=>p[0]),ys=run.points.map(p=>p[1]);
   const x1=Math.min(...xs)-8,x2=Math.max(...xs)+8,y1=Math.min(...ys)-8,y2=Math.max(...ys)+8;
   for(let i=Math.floor(x1/W);i<=Math.floor(x2/W);i++)for(let j=Math.floor(y1/H);j<=Math.floor(y2/H);j++){
     const key=i+','+j;
     if(!parts.has(key))parts.set(key,{l:(i+1)*W,t:(j+1)*H,r:i*W,b:j*H,runs:[]});
     const p=parts.get(key);
     p.l=Math.max(i*W,Math.min(p.l,Math.floor(x1)));p.r=Math.min((i+1)*W,Math.max(p.r,Math.ceil(x2)));
     p.t=Math.max(j*H,Math.min(p.t,Math.floor(y1)));p.b=Math.min((j+1)*H,Math.max(p.b,Math.ceil(y2)));
     p.runs.push(run);
   }
 }
 return [...parts.values()].filter(p=>p.r>p.l&&p.b>p.t);
}
// Reserve the visible set before allocating any cables. Evicting a patch
// still needed by this frame caused constant rerasterization in large rooms.
const SERVICE_TEXELS=1572864;
function discardPatch(layout,p){
 if(layout.rendered.delete(p)){
   layout.area-=p.cv.width*p.cv.height;
   p.cv.width=p.cv.height=1;p.cv=null;
 }
}
function drawServices(g,G,view,scale){
 const layout=index(G),{rendered,visible}=layout;
 const limit=scale>2?4:scale>1.25?2:1;
 const l=view?.x,t=view?.y,w=view?.w,h=view?.h;
 const old=layout.window;
 if(!old||old.l!==l||old.t!==t||old.w!==w||old.h!==h||old.limit!==limit){
   const frame=layout.window={l,t,w,h,limit};
   visible.length=0;
   for(const [id,runs] of serviceRuns(G)){
     const r=layout.rooms.get(id);
     if(!r||view&&(r.x>=l+w||r.y>=t+h||r.x+r.w<l||r.y+r.h<t))continue;
     if(!r.patches)r.patches=patches(runs);
     for(const p of r.patches){
       if(view&&(p.l>=l+w||p.t>=t+h||p.r<l||p.b<t))continue;
       p.window=frame;p.room=r;visible.push(p);
     }
   }
   let density=limit,total;
   // The same four-tile/room phase is retained at every density. The
   // last step permits fractional rasters for exceptionally wide overviews.
   for(;;){
     total=0;
     for(const p of visible)total+=Math.ceil((p.r-p.l)*density)*Math.ceil((p.b-p.t)*density);
     if(total<=SERVICE_TEXELS||density<=1/256)break;
     density/=2;
   }
   let missing=total;
   for(const p of visible)if(p.cv){
     if(p.density!==density)discardPatch(layout,p);
     else missing-=p.cv.width*p.cv.height;
   }
   for(const p of rendered){
     if(layout.area+missing<=SERVICE_TEXELS)break;
     if(p.window!==frame)discardPatch(layout,p);
   }
   frame.density=density;
 }
 const density=layout.window.density;
 for(const p of visible){
   const width=p.r-p.l,height=p.b-p.t;
   if(!p.cv){
     const cv=document.createElement('canvas');
     cv.width=Math.ceil(width*density);cv.height=Math.ceil(height*density);
     const pen=cv.getContext('2d');
     if(!pen)continue;
     const sx=cv.width/width,sy=cv.height/height;
     pen.setTransform(sx,0,0,sy,-p.l*sx,-p.t*sy);
     paintServices(pen,p.room,p.runs,density===4);
     cv.addEventListener?.('contextlost',()=>{if(p.cv===cv)discardPatch(layout,p)},{once:true});
     p.cv=cv;p.density=density;rendered.add(p);layout.area+=cv.width*cv.height;
   }
   g.save();g.imageSmoothingEnabled=true;
   g.globalAlpha*=p.room.alpha;
   g.drawImage(p.cv,p.l,p.t,width,height);g.restore();
 }
}

function index(G){
 if(!G)return null;
 let saved=layouts.get(G);
 if(saved)return saved;
 const rooms=new Map(),glass=new Map(),seats=new Map();
 const sources=new Map(),backings=new Map(),types=new Map();
 for(const p of G.props||[]){
   const id=zone(G,p.x,p.y);
   if(id==null)continue;
   if(!types.has(id))types.set(id,new Set());
   types.get(id).add(p.t);
   if(p.t==='industrial_partition'&&!p.r){
     for(let x=p.x;x<p.x+p.w;x++)backings.set(p.y*G.COLS+x,p);
   }
   if(p.t==='mug'||p.t==='desklamp'||p.t==='brass_floorlamp')sources.set(p.y*G.COLS+p.x,p);
 }
 for(const id of G.ROOM_IDS||[]){
   const z=G.zones?.[id];
   if(!z||G.interiorOf?.(id)==='plain')continue;
   const name=resolve(G,id,types.get(id));
   const x=z.x1*12,y=z.y1*12,w=(z.x2-z.x1+1)*12,h=(z.y2-z.y1+1)*12;
   // Automatic finish is a light glaze. The deck's own material and
   // painted colours remain visible, even with a deliberately chosen fit.
   const themed=Object.hasOwn(styles,G.interiorOf?.(id));
   const alpha=themed ? .87 : .46;
   rooms.set(id,{id,z,x,y,w,h,name,alpha,themed,tiles:[],doors:[]});
 }
 for(const rect of G.allRects||[])rooms.get(rect.z)?.tiles.push(rect);
 for(const p of G.props||[]){
   const id=zone(G,p.x,p.y);
   if(!rooms.has(id)||p.r)continue;
   if(p.t==='inspect_bench'){
     const q=backings.get((p.y-1)*G.COLS+p.x);
     if(q && q.x+q.w>=p.x+p.w && zone(G,q.x,q.y)===id)glass.set(p.id,p);
   }else if(p.t==='industrial_bench'||p.t==='couch'){
     const k=p.y*G.COLS+p.x;
     const src=sources.get(k+p.w)||sources.get(k-1);
     if(src&&src.y===p.y&&zone(G,src.x,src.y)===id)
       seats.set(p.id,{x:(src.x+.5)*12,y:(p.y+.6)*12,r:p.t==='couch'?56:43,a:patina?.268:.35,c:[255,180,95]});
   }
 }
 for(const [x,y,nx,ny] of G.sillDefs||G.doorDefs||[]){
   const a=zone(G,x,y),b=zone(G,nx,ny);
   const room=rooms.get(a)||rooms.get(b);
   if(!room?.name||!G.isCorridor?.(room.id===a?b:a))continue;
   const sign=room.id===a?1:-1;
   room.doors.push({x:(x+nx+1)*6,y:(y+ny+1)*6,dx:(nx-x)*sign,dy:(ny-y)*sign});
 }
 saved={rooms,glass,seats,area:0,rendered:new Set(),visible:[]};
 layouts.set(G,saved);
 return saved;
}
function panelRole(G,p){
 if(!G||p.w!==2)return '';
 const id=zone(G,p.x,p.y);
 return roles[index(G).rooms.get(id)?.name]||'';
}
// Rectangles can meet, overlap, form a ring or leave a missing corner.
// Clip once per geometry, including the tall wall only where sky is behind it.
function mask(G,r){
 if(r.clip)return r.clip;
 const path=new Path2D(),{z,id}=r;
 const wall=Math.min(30,typeof StationBake!=='undefined'?StationBake.WALL?.up??30:30);
 for(let y=z.y1;y<=z.y2;y++){
   for(let x=z.x1;x<=z.x2;){
     if(zone(G,x,y)!==id){x++;continue;}
     const top=zone(G,x,y-1),below=zone(G,x,y+1)===id;
     let end=x+1;
     while(end<=z.x2&&zone(G,end,y)===id&&zone(G,end,y-1)===top&&(zone(G,end,y+1)===id)===below)end++;
     const left=zone(G,x-1,y)===id?0:4,right=zone(G,end,y)===id?0:4;
     const a=top===id?0:top==null?1:5,b=below?0:4;
     const start=x*12+left,span=(end-x)*12-left-right;
     path.rect(start,y*12+a,span,12-a-b);
     if(y===z.y1 && top==null && span>24 && wall>0){
       let clear=true;
       for(let v=y-2;v>=y-3&&clear;v--)for(let u=x;u<end;u++)if(zone(G,u,v)!=null){clear=false;break;}
       if(clear)path.rect(start+9,y*12-wall,span-18,wall+a);
     }
     x=end;
   }
 }
 return r.clip=path;
}
function tile(name,sill=false){
 const cache=sill?sills:atlas;
 if(cache.has(name))return cache.get(name);
 const cv=document.createElement('canvas');
 cv.width=sill?208:432;cv.height=sill?88:264;
 const g=cv.getContext('2d');
 if(!g)return null;
 if(sill){
   g.translate(104,78);render(g,name,false,true);
 }else if(extra[name]){
   g.scale(.5,.5);render(g,name,true);
 }else{
   // Keep the long, shallow wall at native resolution. Only the overview
   // floor is reduced. Close floor patches are still made on demand.
   const source=document.createElement('canvas');
   source.width=864;source.height=660;
   const pen=source.getContext('2d');
   if(!pen)return null;
   pen.translate(0,132);render(pen,name,false);
   const wall=document.createElement('canvas');
   wall.width=864;wall.height=132;
   const top=wall.getContext('2d');
   if(!top)return null;
   top.drawImage(source,0,0);
   wall.addEventListener?.('contextlost',()=>cache.delete(name),{once:true});
   cv.wall=wall;
   g.drawImage(source,0,132,864,528,0,0,432,264);
   source.width=source.height=1;
 }
 cv.addEventListener?.('contextlost',()=>cache.delete(name),{once:true});
 cache.set(name,cv);
 stats.bakes++;
 if(!stats.rooms.includes(name))stats.rooms.push(name);
 return cv;
}
function decorate(g,G,r,close=false){
 const {x,y,w,h,name}=r;
 const cv=close?null:tile(name);
 if(!cv&&!close)return;
 g.save();
 try{
   g.clip(mask(G,r));
   g.globalAlpha*=r.alpha;
   g.imageSmoothingEnabled=true;
   // Centre a wider or taller crop for extreme dimensions. This caps the
   // stretch of circular fittings without repeating a room's centrepiece.
   const width=Math.max(w,h*1.16),height=Math.max(h,w*.44);
   const left=x+(w-width)*.5,top=y+(h-height)*.5;
   // Auto keeps the actual wall material. Blending a second pattern
   // of translucent wall ribs over it makes both sets look out of focus.
   if(cv?.wall&&r.themed)g.drawImage(cv.wall,x,y-33,w,33);
   g.save();g.beginPath();g.rect(x,y,w,h);g.clip();
   if(!close){
     g.drawImage(cv,left,top,width,height);
   }else{
     g.save();g.translate(left,top);g.scale(width/864,height/528);
     render(g,name,true);g.restore();
   }
   g.restore();
   for(const d of r.doors){
     const sill=tile(name,true);
     if(!sill)continue;
     g.save();g.translate(d.x,d.y);g.rotate(Math.atan2(-d.dx,d.dy));
     g.drawImage(sill,-6,-17,12,14);g.restore();
   }
 }finally{g.restore()}
}
function floor(g,G,view,scale=1){
 if(!on || G?.TILE!==12 || typeof IndustrialTextures==='undefined' || !IndustrialTextures.enabled())return;
 for(const r of index(G).rooms.values()){
   if(!r.name||view&&(r.x>=view.x+view.w||r.y-33>=view.y+view.h||r.x+r.w<view.x||r.y+r.h<view.y))continue;
   decorate(g,G,r);
 }
 if(scale>=1)drawServices(g,G,view,scale);
}
function createFocus() {
 if (!on) return null;
 const S=4, slots=[];
 let rooms=[],geo, primary=null, secondary=null, prevX,prevY,prevScale,prevW,prevH;
 let delay=0, idle=0, builds=0, totalMs=0, maxMs=0, detailFallbacks=0;
 function cancel(){
   if(delay)clearTimeout(delay);
   if(idle)cancelIdleCallback(idle);
   delay=idle=0;
 }
 function reset(model,bake){
   cancel();
   for(const s of slots)s.cv.width=s.cv.height=1;
   if(still){still.width=still.height=1;still=null}
   stable=0;valid=false;
   slots.length=0;rooms=[];geo=null;primary=secondary=null;prevScale=null;
   active=index(model);
   if(!model||!bake?.baseCv||model.TILE!==12||typeof IndustrialTextures==='undefined'||!IndustrialTextures.enabled())return;
   geo=model;
   // A very large room is divided into bounded camera patches. The same
   // floor origin and clipping path span the joins. Only two can be held.
   for(const owner of active.rooms.values())for(const r of owner.tiles){
     const nx=Math.ceil((r.x2-r.x1+1)/18),ny=Math.ceil((r.y2-r.y1+1)/11);
     const dx=Math.ceil((r.x2-r.x1+1)/nx),dy=Math.ceil((r.y2-r.y1+1)/ny);
     for(let y=r.y1;y<=r.y2;y+=dy)for(let x=r.x1;x<=r.x2;x+=dx){
       const w=Math.min(dx,r.x2-x+1),h=Math.min(dy,r.y2-y+1);
       if(w<3||h<4)continue;
       const rect={z:r.z,x1:x,y1:y,x2:x+w-1,y2:y+h-1};
       rooms.push({owner,rect,name:owner.name,x:x*12,y:y*12,w:w*12,h:h*12,cv:null,detailUnavailable:false});
     }
   }
 }
 // The base owns the actual wall shadow, cut corners and sills. The room
 // interior is opaque, so the stencils, ducts and wires only appear once.
 function feather(g,W,H){
   const mask=(dx,dy,first,last)=>{
     const m=g.createLinearGradient(0,0,dx,dy);
     m.addColorStop(0,'transparent');m.addColorStop(first[0],'transparent');
     m.addColorStop(first[1],'black');m.addColorStop(last[0],'black');
     m.addColorStop(last[1],'transparent');m.addColorStop(1,'transparent');
     g.fillStyle=m;g.fillRect(0,0,W*S,H*S);
   };
   g.globalCompositeOperation='destination-in';
   mask(W*S,0,[5/W,13/W],[1-13/W,1-5/W]);
   mask(0,H*S,[12/H,24/H],[1-13/H,1-5/H]);
   g.globalCompositeOperation='source-over';
 }
 function build(room){
   const started=performance.now(), W=room.w, H=room.h;
   let slot=slots.find(s=>!s.lost && (!s.room || (s.room!==primary && s.room!==secondary)));
   if(!slot){
     if(slots.length>=2)return;
     const cv=document.createElement('canvas');
     cv.width=W*S;cv.height=H*S;
     slot={cv,room:null,lost:false};
     cv.addEventListener('contextlost',()=>{
       slot.lost=true;
       if(slot.room)slot.room.cv=null;
       slot.room=null;prevScale=null;valid=false;
     });
     cv.addEventListener('contextrestored',()=>{slot.lost=false;prevScale=null;});
     slots.push(slot);
   }
   const cv=slot.cv;
   if(cv.width!==W*S)cv.width=W*S;
   if(cv.height!==H*S)cv.height=H*S;
   if(slot.room)slot.room.cv=null;
   slot.room=null;
   try{
     const g=cv.getContext('2d');
     if(!g||g.isContextLost?.())return;
     g.save();
     try{
       g.clearRect(0,0,cv.width,cv.height);
       g.setTransform(S,0,0,S,-room.x*S,-room.y*S);
       if(!StationBake.paintDeckDetail(g,geo,room.rect))throw Error('Missing deck material');
       if(room.name)decorate(g,geo,room.owner,true);
       const leads=serviceRuns(geo).get(room.owner.id);
       if(leads){
         g.save();
         g.globalAlpha*=room.owner.themed?room.owner.alpha:.82;
         paintServices(g,room.owner,leads,true);g.restore();
       }
       g.resetTransform();
       feather(g,W,H);
     } finally {g.restore()}
     slot.room=room;room.cv=cv;valid=false;
     builds++;
     const dt=performance.now()-started;
     totalMs+=dt;maxMs=Math.max(maxMs,dt);
   }catch(e){
     room.detailUnavailable=true;detailFallbacks++;
     console.warn('Keeping station deck',room.name,e);
   }
 }
 function pending(){
   if(primary&&!primary.cv&&!primary.detailUnavailable)return primary;
   if(secondary&&!secondary.cv&&!secondary.detailUnavailable)return secondary;
 }
 function fill(){
   idle=0;
   const room=pending();
   if(document.hidden){prevScale=null;return}
   if(!room)return;
   build(room);
   if((room.cv || room.detailUnavailable) && pending())queue();
 }
 function queue(){
   // One surface per idle slot, after the camera settles on a new room.
   delay=setTimeout(()=>{
     delay=0;
     if(typeof requestIdleCallback==='function')idle=requestIdleCallback(fill,{timeout:220});
     else fill();
   },86);
 }
 function focus(f){
   prevX=f.panX;prevY=f.panY;prevScale=f.scale;prevW=f.width;prevH=f.height;
   let a=null,b=null,first=0,next=0;
   if(f.scale>1.8){
     const left=-f.panX/f.scale,top=-f.panY/f.scale,right=left+f.width/f.scale,bottom=top+f.height/f.scale;
     for(const r of rooms){
       const w=Math.min(right,r.x+r.w)-Math.max(left,r.x);
       const h=Math.min(bottom,r.y+r.h)-Math.max(top,r.y);
       if(w<=0||h<=0)continue;
       const area=w*h;
       if(area>first){next=first;b=a;first=area;a=r;}
       else if(area>next){next=area;b=r;}
     }
   }
   if(b&&next<b.w*b.h*.30)b=null;
   if(a&&first<a.w*a.h*.06)a=null;
   if(primary!==a||secondary!==b){cancel();primary=a;secondary=b;}
   if(!idle&&!delay&&pending())queue();
 }
 // A settled camera can reuse the entire static composite at device
 // resolution. Never capture the sky, live light, props or moving bodies.
 // Transient zooms use the two small room images directly.
 let still=null,stable=0,valid=false,composites=0,hits=0;
 function layers(ctx,f,base,moving=false){
   base(ctx,moving);
   const view={x:-f.panX/f.scale,y:-f.panY/f.scale,w:f.width/f.scale,h:f.height/f.scale};
   floor(ctx,geo,view,Math.min(2,f.scale));
   if(primary?.cv||secondary?.cv){
     ctx.save();
     ctx.imageSmoothingEnabled=true;
     ctx.imageSmoothingQuality=moving||f.scale>=S?'low':'high';
     if(f.scale<2.5)ctx.globalAlpha*=Math.max(0,(f.scale-1.8)/.7);
     if(primary?.cv)ctx.drawImage(primary.cv,primary.x,primary.y,primary.w,primary.h);
     if(secondary?.cv)ctx.drawImage(secondary.cv,secondary.x,secondary.y,secondary.w,secondary.h);
     ctx.restore();
   }

 }
 function draw(ctx,f,base){
   if(!geo || !IndustrialTextures.enabled())return base(ctx);
   active=index(geo);
   if(prevX!==f.panX||prevY!==f.panY||prevScale!==f.scale||prevW!==f.width||prevH!==f.height){
     valid=false;stable=0;focus(f);
   }
   if(!valid){
     if(++stable<3||pending()||f.width*f.height>2100000||!f.width||!f.height)
       return layers(ctx,f,base,stable<3&&f.scale>1.8);
     if(!still){
       still=document.createElement('canvas');
       still.addEventListener('contextlost',()=>{valid=false});
     }
     if(still.width!==f.width||still.height!==f.height){
       still.width=f.width;still.height=f.height;
     }
     const g=still.getContext('2d');
     if(!g||g.isContextLost?.())return layers(ctx,f,base);
     g.resetTransform();g.clearRect(0,0,f.width,f.height);
     g.setTransform(f.scale,0,0,f.scale,f.panX,f.panY);
     layers(g,f,base);valid=true;composites++;
   }else hits++;
   // Skip the empty sky in the overview. Only the station ever appears
   // on this surface. Camera motion still uses the native bake directly.
   ctx.save();ctx.resetTransform();
   if(f.scale<=1.8){
     const l=Math.max(0,Math.floor(f.panX)-1), t=Math.max(0,Math.floor(f.panY)-1);
     const w=Math.min(f.width,Math.ceil(f.panX+geo.W*f.scale)+1)-l;
     const h=Math.min(f.height,Math.ceil(f.panY+geo.H*f.scale)+1)-t;
     if(w>0&&h>0)ctx.drawImage(still,l,t,w,h,l,t,w,h);
   }else ctx.drawImage(still,0,0);
   ctx.restore();
 }
 return {draw,reset,stats:()=>({builds,totalMs,maxMs,failures:detailFallbacks,hits,composites,viewBytes:still?still.width*still.height*4:0,rooms:rooms.length,bytes:slots.reduce((n,s)=>n+s.cv.width*s.cv.height*4,0),
   visible:[primary,secondary].filter(r=>r?.cv).map(r=>r.name)})};
}
function render(g,n,close=false,sill=false,runs=null){
 let seed=4981234;
 const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
 const rect=(x,y,w,h,c)=>{g.fillStyle=c;g.fillRect(x,y,w,h)};
 const path=(ps)=>{g.beginPath();g.moveTo(ps[0],ps[1]);for(let j=2;j<ps.length;j+=2)g.lineTo(ps[j],ps[j+1])};
 const line=(ps,c,w=2)=>{path(ps);g.lineWidth=w;g.strokeStyle=c;g.stroke()};
 const poly=(ps,c,l,u=2)=>{path(ps);g.closePath();if(c){g.fillStyle=c;g.fill()}if(l){g.strokeStyle=l;g.lineWidth=u;g.stroke()}};
 const stop=(l,cs)=>{cs.forEach((c,i)=>l.addColorStop(i/(cs.length-1),c));return l};
 const grad=(x,y,w,h,...c)=>stop(g.createLinearGradient(x,y,x+w,y+h),c);
 const pool=(x,y,W,H,c)=>{g.save();g.translate(x,y);g.scale(W,H);rect(-1,-1,2,2,stop(g.createRadialGradient(0,0,0,0,0,1),[c,c.slice(0,7)+'00']));g.restore()};
 const box=(x,y,w,h,k=7)=>[x+k,y,x+w-k,y,x+w,y+k,x+w,y+h-k,x+w-k,y+h,x+k,y+h,x,y+h-k,x,y+k];
 const scoped=(pts,fn)=>{g.save();path(pts);g.closePath();g.clip();fn();g.restore()};
 const turn=(x,y,a,fn)=>{g.save();g.translate(x,y);g.rotate(a);fn();g.restore()};
 const dark='#101721',rust='#ba8037',edge='#a0afb3',ice='#88d3dc',warm='#ffbe66';
 const bolt=(x,y)=>{rect(x-3,y-2,6,6,'#121923');rect(x-2,y-2,4,4,'#596166');rect(x-2,y-2,3,1,'#c6c0aa')};
 function plate(x,y,w,h,k=8,c='#485159',e='#899196'){
   poly(box(x,y+4,w,h,k),'#0b131ce5',dark,3);poly(box(x,y,w,h,k),c,dark,3);
   line([x+1,y+k,x+k,y+1,x+w-k,y+1],e,2);line([x+k,y+h-1,x+w-k,y+h-1,x+w-1,y+h-k],'#141d26',3);
 }
 function stripes(x,y,w,h,c=rust,sz=13){
   scoped(box(x,y,w,h,0),()=>{rect(x,y,w,h,'#1a2127');for(let i=x-h*2;i<x+w;i+=sz*2)poly([i,y,i+sz,y,i+sz+h*.8,y+h,i+h*.8,y+h],c)})
 }
 function mesh(x,y,w,h,d=7){
   rect(x,y,w,h,'#0b1118');rect(x,y+h,w,2,'#697177');
   for(let i=x+3;i<x+w-4;i+=d){rect(i,y+1,3,h-2,'#374046');rect(i,y+2,1,h-4,'#616765')}
   rect(x,y,w,h,grad(x,y,0,h,'#03090fda','#040a1200','#040a125c'))
 }
 function stamp(t,x,y,size,c,s=.8,align='center'){
   g.save();g.translate(x,y);g.scale(1,s);g.font='900 '+size+'px "VT323","Consolas","Courier New",monospace';g.textAlign=align;g.textBaseline='middle';g.fillStyle=c;g.fillText(t,0,0);g.restore()
 }
 function light(x,y,w,c){
   pool(x+w/2,y+1,w*1.9,w*1.4,c+'67');rect(x-4,y-4,w+8,13,'#101821');rect(x-2,y-3,w+4,8,'#4d5654');rect(x,y,w,5,c);rect(x+2,y,w-4,2,'#fffbdf')
 }
 function pipe(ps,w,c='#555e65'){
  const sh=ps.map((v,i)=>i%2?v+3:v);
  line(sh,'#070c15c5',w+5);line(ps,'#121920',w+4);line(ps,c,w);line(ps.map((v,i)=>i%2?v-w*.22:v-1),'#ccd2c562',Math.max(1,w*.19))
 }
 const chip=(x,y,w,h,count)=>{for(let j=0;j<count;j++){let X=x+rand()*w,Y=y+rand()*h;
  let l=1+rand()*6;rect(X,Y,l,.8+rand()*2,rand()>.55?'#00030b65':'#dad9c835')}};
 const shade=(x,y,w,h)=>rect(x,y,w,h,grad(x,y,0,h,'#050e18ad','#0d202500'));
 const cool=n==='HELM'||n==='HYDROPONICS';
 const key=cool?ice:warm;
 // Cable bundles in deck coordinates. Curves are sampled only during the room bake.
 function services(){
  g.save();g.lineJoin='round';g.lineCap='round';
  const copper='#b57740',water='#529092',armour='#687787',power='#c78936',rubber='#34404d',air='#8aa6a1';
  function cable(pts,cols=[armour,copper,rubber],w=6,clips=[.26,.74],channel=false){
    w*=n==='FABRICATION'?.8:.76;const spacing=w+1.9;const knots=[];for(let i=0;i<pts.length;i+=2)knots.push([pts[i],pts[i+1]]);
    const path=[],r=(cols.length*spacing)/2;
    let len=0;
    function add(x,y){
      const prev=path.at(-1);
      if(prev)len+=Math.hypot(x-prev.x,y-prev.y);
      path.push({x,y,len});
    }
    for(let i=1;i<knots.length;i++){
      const p=knots[i-2]||knots[i-1],q=knots[i-1],z=knots[i],f=knots[i+1]||z;
      const steps=Math.max(6,Math.ceil(Math.hypot(q[0]-z[0],q[1]-z[1])/4));
      for(let a=0;a<steps;a++){
        const t=a/steps,s=t*t*(3-2*t),l=.44*t*(1-t)*(1-t),h=.44*t*t*(1-t);
        const interp=j=>q[j]+(z[j]-q[j])*s+l*(z[j]-p[j])-h*(f[j]-q[j]);
        add(interp(0),interp(1));
      }
    }
    add(...knots.at(-1));
    for(let i=0;i<path.length;i++){
      const a=path[i-1]||path[i],b=path[i+1]||path[i];
      path[i].angle=Math.atan2(b.y-a.y,b.x-a.x);
    }
    const stroke=(d,dx,dy,c,width)=>{
      g.beginPath();
      for(const p of path)g.lineTo(p.x+dx-d*Math.sin(p.angle),p.y+dy+d*Math.cos(p.angle));
      g.lineWidth=width;g.strokeStyle=c;g.stroke();
    };
    stroke(0,1,4,'#050b12a0',r*2+8);
    if(channel){stroke(0,0,0,'#596670',r*2+6);stroke(0,0,-1,'#1a2532',r*2+4)}
    // A recessed shoulder catches light on the far lip. Dark gaps between
    // the insulated lines keep small bundles legible through the scanlines.
    if(close){
      stroke(0,1.5,4.4,'#04081172',r*2+8);
      if(channel){
        stroke(0,0,0,'#15202a',r*2+8);
        stroke(0,-.5,-.5,'#849392',r*2+6);
        stroke(0,0,0,'#1a242c',r*2+3.8)
      }
    }
    stroke(0,0,0,'#0c121d',r*2+2.5);
    cols.forEach((c,i)=>{
      const d=(i-(cols.length-1)*.5)*spacing;
      stroke(d,0,0,c,w);
      if(close){
        stroke(d,0,.18*w,'#050e1c8c',w*.60);
        stroke(d,-.12*w,-.19*w,'#e2e2cc6b',Math.max(1.1,w*.23));
        // A short ferrule on either side of the retaining clips, flush
        // with the run. Keep identification bands off the short harnesses.
        if(len>93){
          for(const at of [11+i*2,len-12-i*2]){
            const p=path.find(v=>v.len>=at);
            turn(p.x-d*Math.sin(p.angle),p.y+d*Math.cos(p.angle),p.angle,()=>{
              rect(-4,-w*.55,8,w*1.1,'#0c151d');
              rect(-3,-w*.56,5.6,w,'#75868b');
              rect(-2,-w*.52,3,w*.32,'#becabe');
              rect(3,-w*.45,2,w*.93,i===0?'#e5ad61':'#80989d')
            })
          }
        }
      }else{
        stroke(d,1,1.2,'#07121c6a',w*.57);stroke(d,-.6,-1.2,'#ffe8c874',w*.24)
      }
    });
    // Caps and ferrules sit under the equipment at both ends.
    for(const p of [path[0],path[path.length-1]])turn(p.x,p.y,p.angle,()=>{
      plate(-7,-r-4,14,r*2+8,3);
      rect(-3,-r,6,r*2,"#202c39");
    });
    for(const f of clips){
      const p=path.find(x=>x.len>=f*len);
      turn(p.x,p.y,p.angle,()=>{
        g.scale(.78,1);const s=r+(channel?5:2);
        rect(-7,-s,14,s*2+1,'#08121a');
        rect(-5,-s+1,10,s*2-2,grad(0,-s,0,s*2,'#364352','#75838b','#414e5a','#6e7879','#374048'));
        rect(-5,-s+1,1.6,s*2-2,'#c2c4b7');rect(3,-s+1,1.7,s*2-2,'#17232e');
        if(close){
          rect(-4,-s+3,1.6,s*2-6,'#d6dece8a');
          rect(2,-s+3,1,s*2-6,'#12212cb3');
          rect(-2,-1,5,2,channel?'#f4bf68':'#9db2bd')
        }
        if(s>10)for(const j of [s-4,-s+4])bolt(0,j);
      });
    }
  }
  function cover(x,y,a,w=46,h=36,paint=false){
    turn(x,y,a,()=>{g.scale(.88,.88);plate(-w/2,-h/2,w,h,4,'#394653','#798389');
     mesh(-w/2+7,-h/2+6,w-14,h-12,6);
     if(paint)stripes(-w/2+4,h/2-8,w-8,6,'#d79a43',7);
     for(let j of [-1,1])bolt(j*(w/2-5),0)
    })
  }
  for(const {kind,mirror,points} of runs){
   g.save();
   if(kind){
     // Use the same local orientation as the authored bundle, including
     // the offsets for ferrules, highlights, retaining straps and covers.
     const rear=kind==='rack'||kind==='cabinet',base=looms[kind];
     const knots=rear?points.slice().reverse():points;
     const [x,y]=knots[0];
     const shape=knots.flatMap(([u,v])=>[base[0]+(u-x)*(mirror?-4:4),base[1]+(v-y)*4]);
     g.translate(x*4,y*4);
     if(mirror)g.scale(-1,1);
     g.translate(-shape[0],-shape[1]);
     if(kind==='rack')cable(shape,[rubber,armour,copper],6,[.27,.68],true);
     else if(kind==='cabinet')cable(shape,[armour,copper],5,[.27,.57,.84]);
     else if(kind==='case')cable(shape,[rubber,copper],4,[.37,.72]);
     else{
       cable(shape,[armour,copper,water],5,[.16,.38,.72],true);
       cover(shape[12]-6,shape[13]-5,0,42,30);
     }
   }else{
     const pts=flex(points);
     const long=points.length>=5;
     if(long)cable(pts,[rubber,armour,copper],6,[.27,.68],true);
     else cable(pts,[armour,copper],5,points.length>3?[.27,.73]:[.5]);
   }
   g.restore();
  }

  g.restore();
 }
 if(runs){services();return}
 // The direction of each scuff follows the door.
 function threshold(){

  const factory=n==='FABRICATION',clean=n==='MEDICAL'||n==='BIOLOGY';
  g.save();
  let s=92377+n.charCodeAt(0)*291+n.length;
  const tick=()=>((s=Math.imul(s,1664525)+1013904223>>>0)/4294967296);
  const tone=clean?'#a5c3bc':factory?'#d29a51':'#baa27a';
  // The highest abrasion is at the inner raised edge and the two boot lanes.
  pool(0,-10,102,52,'#1b161992');
  for(const x of [-36,31]){
    pool(x,-16,33,51,'#c9b89b42');
    for(let i=0;i<(factory?21:12);i++){
      const u=x+tick()*49-24,v=-tick()*32-8,len=4+tick()*19;
      const dx=(tick()-.5)*13;
      line([u,v,u+dx,v-len],'#16171c8a',1.3+tick()*2);
      if(i%3!==1)line([u+1.5,v,u+dx+1.5,v-len*.77],'#efdcbb80',2.1)
    }
  }
  poly(box(-94,-12,188,18,4),'#1a2027','#11151b',3);
  rect(-91,-10,182,6,grad(0,-10,0,6,'#878d89','#4c5a62','#31353b'));
  rect(-88,-10,176,2,tone);
  for(const x of [-83,-64,59,78]){rect(x,-10,4,6,'#1f2830');rect(x,-9,2,3,'#a59e8d')}
  for(let i=0;i<32;i++){
    const x=tick()*110-55, y=-12+tick()*6;
    rect(x,y,1+tick()*7,1.4+tick(),i%3?'#1e2527ad':'#f8eccebb')
  }
  for(const x of [-89,70]){rect(x,-23,19,4,tone+'ad');rect(x+4,-23,3,4,'#1d2426a9')}
  g.restore()
 }

 // Detail at inspection distance. All marks are stable in deck coordinates,
 // driven by the room's fittings. No agent trails or simulated wear state.
 function finishDeck(){
   let key=72167+n.length*137+n.charCodeAt(0);
   const dice=()=>((key=Math.imul(key,1664525)+1013904223>>>0)/4294967296);
   const pit='#070f18b2',rim='#d8d7c46d',steel='#84949b61';
   function rivet(x,y){
     rect(x-2,y-1,5,5,rim);rect(x-2,y-2,5,5,pit);
     rect(x-1,y-1,3,2,steel);rect(x,y-1,1,3,pit)
   }
   function brushed(x,y,w,h,amount){
     // Short interrupted grain on the metal itself. Leave broad planes calm.
     for(let j=0;j<amount;j++){
       const u=x+dice()*(w-16),v=y+dice()*h;
       rect(u,v,Math.min(x+w-u,4+dice()*37),.55+dice()*.64,
         dice()<.55?'#bbc7ce28':'#04091448')
     }
   }
   function arc(x,y,rx,ry,a,b,c,w=1.2){
     g.beginPath();g.ellipse(x,y,rx,ry,0,a,b);g.strokeStyle=c;g.lineWidth=w;g.stroke()
   }
   function caster(x,y){
     for(const [a,b,r] of [[.24,1.06,26],[1.34,2.36,23],[3.5,4.5,24]]){
       arc(x,y,r,r*.56,a,b,'#080b11a0',2.3);
       arc(x+1,y+1,r,r*.56,a,b,'#ccbca762',1.2);
     }
   }
   function drain(x,y,w){
     rect(x-3,y+3,w+6,12,'#0409126e');
     rect(x-2,y-2,w+4,14,'#151e24');rect(x-2,y-2,w+4,1.5,rim);
     rect(x,y,w,10,'#536066');rect(x+2,y+1,w-4,8,'#0d161f');
     for(let i=6;i<w-5;i+=6){
       rect(x+i,y+1,2.6,8,'#34414d');rect(x+i,y+1,1,7,'#879497');
     }
     for(let i=0;i<2;i++)rivet(x+(i?w-4:3),y+5);
   }
   function spill(x,y,r){
     pool(x,y,r,r*.4,'#090f16c9');
     arc(x-4,y,r*.71,r*.24,.68,2.67,'#73898d68');
     arc(x,y,r*.54,r*.21,3.3,5.27,'#110d14ae',2);
     for(let i=0;i<7;i++)rect(x+dice()*r*1.4-r*.7,y+dice()*12,1+dice()*4,1.8,'#0c111b93')
   }
   function panel(x,y,w,h){
     poly(box(x+1,y+2,w,h,5),null,'#adbbc23b',1.5);
     poly(box(x,y,w,h,5),null,'#060e18a8',2);
     for(const X of [x+7,x+w-8])for(const Y of [y+7,y+h-8])rivet(X,Y);
     rect(x+w*.5-8,y+h-10,16,4,pit);rect(x+w*.5-7,y+h-6,14,1,rim);
     brushed(x+6,y+7,w-12,h-14,26)
   }
   if(n==='FABRICATION'){
     // The worn dolly track turns off the stock bed into the main aisle.
     for(const d of [-12,12]){
       g.save();g.setLineDash([22,3,8,5,34,2]);
       for(let k=0;k<3;k++){
         g.beginPath();g.moveTo(64,292+d+k*1.6);g.lineTo(202,292+d+k*1.6);
         g.bezierCurveTo(264,292+d,310-d,357,310-d,400);
         g.lineTo(310-d,441);
         g.lineWidth=k===0?3.6:1.1;g.strokeStyle=k===0?'#060b156e':k===1?'#10161a78':'#c1b4984f';g.stroke()
       }
       g.restore()
     }
     for(const X of [280,560])spill(X,258,26);
     for(const X of [598,745])caster(X,442);
     drain(22,266,193);
     drain(658,266,168);
     panel(653,119,79,80);panel(749,119,57,80);
     brushed(295,317,264,174,168);
     for(const X of [322,540])for(const Y of [310,391,468])rivet(X,Y);
     // Worn enamel cuts across the existing stripes and stencil.
     for(let j=0;j<55;j++){
       rect(370+dice()*116,335+dice()*85,1+dice()*6,.7+dice(),'#0c13206e');
       rect(41+dice()*178,294+dice()*4,1+dice()*7,1.5,'#111721a0')
     }
   }else if(n==='HELM'){
     for(const [x,y] of [[216,182],[648,182],[312,325],[600,325]])caster(x,y);
     for(const x of [48,708]){
       brushed(x,303,101,113,55);
       panel(x,329,94,58)
     }
     for(let i=0;i<16;i++){
       const a=(i+.5)*Math.PI/8;rivet(432+182*Math.cos(a),219+112*Math.sin(a))
     }
   }else if(n==='LOUNGE'){
     // Short hops between weft threads, with a lighter line of flattened pile.
     for(let y=93;y<450;y+=4){
       const wide=y<295?123:82;
       rect(432-wide,y,wide*2,1,'#d3976314');
       rect(432-wide,y+1,wide*2,1,'#0c0a171c');
     }
     for(const x of [352,500])for(let j=0;j<55;j++)rect(x+dice()*12,137+dice()*179,1,4+dice()*7,'#d4ad7723')
   }else if(n==='HYDROPONICS'){
     for(const x of [49,536]){
       for(let j=0;j<36;j++)rect(x+dice()*258,250+dice()*7,1+dice()*13,1.4,'#9fbca65d');
       drain(x+78,262,118);
     }
     for(const x of [283,535])arc(x,302,13,6,.6,5.2,'#89b0a35f')
   }else if(n==='GALLEY'){
     for(const x of [134,614]){
       drain(x+1,295,117);brushed(x,258,116,35,35);
       arc(x+77,284,23,7,.2,2.96,'#b8a28157')
     }
   }else if(n==='BIOLOGY'){
     for(const x of [72,168])caster(x,466);
     drain(310,249,88);drain(480,249,88);
     for(const x of [318,553])arc(x,224,19,7,.25,2.67,'#79b4b97a')
   }else if(n==='MEDICAL'){
     for(const x of [125,579])for(const y of [232,248]){
       rect(x,y,153,2,'#121e2738');rect(x+3,y+2,83,1,'#c9e0e140')
     }
     for(const x of [192,594])brushed(x,280,68,166,48)
   }else if(n==='HOME'){
     for(const [x,y] of [[168,232],[696,232],[312,280],[504,280]])caster(x,y);
     for(const x of [267,532])brushed(x,302,61,140,55)
   }else if(n==='QUARTERS'){
     for(const x of [360,456])caster(x,232);
     for(const x of [154,633])for(let j=0;j<20;j++)rect(x+dice()*32,304+dice()*61,7+dice()*22,1.4,'#e7c99b31')
   }
 }

 if(sill){threshold();return}
 if(extra[n]){
   if(close)finishDeck();
   if(n==='GALLEY')for(let x of [158,638]){plate(x,436,121,15,3);mesh(x+6,439,108,8,7)}
   return;
 }
 // The service crown is lit from below. Keep the three ceiling fixtures clear.
 rect(0,-132,864,157,grad(0,-132,0,157,'#101820af','#0d182145','#13151e70'));
 rect(0,-132,864,15,'#121d28');
 for(let x=10;x<850;x+=106){plate(x,-131,104,13,3,'#374551','#73848b');for(let u of [6,95])bolt(x+u,-125)}
 for(const x of [134,422,710]){
  plate(x,-131,66,18,5,'#5f6261');mesh(x+15,-128,36,9,5);bolt(x+7,-122);bolt(x+57,-122)
 }
 for(const e of [0,1]){
  g.save();if(e){g.translate(864,0);g.scale(-1,1)}
  poly([0,-83,46,-129,78,-129,0,-52],'#202c38','#0f1621',5);
  line([0,-63,61,-124],'#727e83',3);
  for(let i=0;i<3;i++)pipe([9+i*9,-62,9+i*9,-29,21+i*9,-17,21+i*9,18],5,i===0?rust:'#55626d');
  rect(0,0,72,528,grad(0,0,72,0,'#091223b5','#161e2900'));
  g.restore()
 }
 rect(0,0,864,528,'#0a16283a');
 shade(0,11,864,76);

 if(n==='FABRICATION'){
   // Pipe bridge feeds the press and oil header from a common chase.
   for(let k=0;k<3;k++)pipe([30,-51+10*k,204,-51+10*k,225,-72+10*k,370,-72+10*k,397,-45+10*k,614,-45+10*k,640,-71+10*k,834,-71+10*k],7,[rust,'#667076','#475363'][k]);
   for(let X of [124,230,368,598,821]){plate(X,-88,17,113,4,'#283544');for(let y of [-78,-46,-12])bolt(X+9,y)}
   plate(16,-100,122,35,6,'#202a33');stripes(19,-70,117,6,'#e7ae59',10);
   stamp('CARGO',78,-84,26,'#cfc9ac');light(32,-60,72,warm);
   plate(623,-111,88,32,4,'#203039');stamp('BAY',667,-94,20,'#dfbf84',1);
   // Pairs of steel rails run from the shutter to the stock bed and disappear under the arm carriage.
   rect(0,42,223,228,'#121e2c65');
   for(let X of [18,119])turn(X,25,Math.PI/2,()=>{rail(0,0,206)});
   function rail(x,y,w){
    rect(x,y-8,w,19,'#121d29');rect(x,y-7,w,3,'#54616b');rect(x,y+9,w,2,'#7b7e74');
    for(let u=x+4;u<x+w-6;u+=17)rect(u,y-6,5,14,'#39434a');
    rect(x,y-3,w,6,'#6f7880');rect(x,y-3,w,2,'#c6c7b7');rect(x,y+2,w,1,'#242829')
   }
   for(const Y of [145,204])rail(19,Y,321);
   plate(237,100,390,166,25,grad(237,93,0,173,'#404853','#2e3c47','#545c60'));
   poly(box(247,108,370,148,22),'#101c28','#8c8676',2);
   for(let y of [114,239]){mesh(277,y,312,11,7)}
   for(let i=0;i<5;i++){plate(257+i*70,133,68,96,6,i%2?'#3e4950':'#46525a');for(let j of [140,219])bolt(266+i*70,j)}
   for(let X of [275,501]){plate(X,125,86,106,11,'#50585a');stripes(X+4,214,78,12,'#d09941',10)}
   for(let X of [263,363,492,596])for(let Y of [100,258])bolt(X,Y);
   for(let X of [276,512])stripes(X,253,77,10,'#bf8841',9);
   for(let X of [237,618])rect(X,132,9,96,'#c98436');
   // Independent personnel route and recessed power feed, with wear at the crossings.
   line([654,11,654,55,825,55,844,74,844,228,820,252,771,252],'#0e1925aa',21);
   for(let k=0;k<2;k++)pipe([716+11*k,60,813-k*10,60,839-k*10,86,839-k*10,299,815,323,711,323],6,k?'#416169':'#97734a');
   for(let y of [93,177,273]){plate(820,y,29,13,3,'#414950');bolt(825,y+6);bolt(843,y+6)}
   plate(663,124,149,117,24,'#354352ad','#777b76');
   poly(box(669,130,137,105,20),'#172b36a6','#0f1824');
   if(!close){mesh(16,265,206,13);mesh(645,265,194,13)}
   // Grippy service mats, two distinct bench aprons, an unpainted worn route down the centre.
   for(const [x,y,w,h] of [[3,320,257,155],[539,338,320,126]]){
    poly(box(x,y,w,h,13),'#161f29cf','#0b1118',3);
    for(let j=4;j<h-4;j+=5)rect(x+9,y+j,w-18,1.7,'#8b98a422');
    poly(box(x+6,y+5,w-12,h-11,10),null,'#9f927d7d',2)
   }
   for(let x of [598,745]){pool(x,442,55,25,'#121622ae');poly(box(x-51,408,102,48,8),null,'#c7a77267',2)}
   line([4,296,225,296,296,367,296,450,334,488,334,526],'#c68938bc',5);
   line([530,525,530,375,600,305,855,305],'#cf99448f',4);
   line([311,525,311,469,271,429,271,403],'#101b2595',2);
   for(let i=0;i<40;i++){const x=320+rand()*210,y=285+rand()*184;rect(x,y,rand()*16,2,'#d7c7a721')}
   for(let X of [345,518]){line([X,499,X,411],'#c8b27b70',2);line([X-6,429,X,418,X+6,429],'#ddc98a85',3)}
   stamp('FX',432,367,94,'#ddd0a466',.74);stamp('FABRICATION',432,414,23,'#d1c6a785',.96);
   for(let i=0;i<2;i++)poly([303+i*240,276,321+i*240,276,327+i*240,286,297+i*240,286],'#c2a773a1');
   // Oblique shadows from an overhead gantry light, fixed to the space.
   for(let i=0;i<2;i++){const X=112+i*536;poly([X,17,X+41,17,X-136,323,X-179,323],'#0d182753');line([X+51,29,X-111,315],'#0d182736',6)}
   pool(107,409,185,120,'#ef984452');pool(432,152,206,157,'#ffc57b44');
   pool(729,177,145,110,'#6dcad73e');pool(713,431,200,85,'#6489ab3a');
   chip(0,25,864,480,810)
 }

 function planks(x,y,w,h,a,b,c){
   scoped(box(x,y,w,h,10),()=>{
    for(let Y=y;Y<y+h;Y+=12){let X=x-((Y-y)/12%3)*44;
     for(;X<x+w;X+=146){
      rect(X,Y,146,12,rand()<.5?a:b);rect(X,Y,146,1,'#bda4845c');rect(X,Y+10,146,2,c);rect(X,Y,2,10,c);
      for(let k=0;k<4;k++)rect(X+8+rand()*62,Y+2+rand()*6,5+rand()*64,1,'#e8d1ad23')
     }
    }
   });
 }
 function frame(x,y,w,h,k,c){poly(box(x,y,w,h,k),null,c,3);poly(box(x+6,y+6,w-12,h-12,k-3),null,c,1)}
 function ring(x,y,r,c,w=2,s=.72,count=32){
   const ps=[];for(let i=0;i<count;i++){const a=i*Math.PI*2/count;ps.push(x+Math.cos(a)*r,y+Math.sin(a)*r*s)}poly(ps,null,c,w)
 }
 if(n==='LOUNGE'){
   // Reclaimed cabin wood wraps a quiet salon. No cut-ins in the walking surface.
   for(let x=37;x<834;x+=22){rect(x,-114,21,140,grad(x,0,21,0,'#241e21','#674430','#543127','#3a2928'));rect(x,-114,2,125,'#a66c3c')}
   for(let y of [-109,-57,-48,-20])pipe([32,y,833,y],4,'#835c3f');
   for(let x of [78,184,286,464,661,798]){plate(x,-118,18,136,3,'#473433','#a9804f');rect(x+5,-103,3,113,'#b68f58')}
   for(const x of [105,412,764]){light(x,-58,28,'#ffca78');pool(x,-19,88,103,'#ffa53880')}
   const base=box(8,24,848,463,44);
   poly(base,'#241e27',dark,5);
   planks(12,31,840,449,'#4a3734','#513832','#261e23');
   frame(23,36,818,428,28,'#b48c59af');
   const runner=[303,39,559,39,587,67,587,308,554,341,554,444,518,480,518,512,346,512,346,480,310,444,310,341,277,308,277,67];
   poly(runner,'#251e29','#140f18',10);poly(runner,'#522d32','#b18e61',3);
   line([303,92,303,295,333,325,333,435,369,471,369,508],'#b98c5c',2);
   line([561,92,561,295,531,325,531,435,495,471,495,508],'#b98c5c',2);
   // Brass compass rose set into the shared runner.
   ring(432,366,79,'#d5a867b5',3);ring(432,366,70,'#bd9668ae',1);
   for(let a=0;a<8;a++){g.save();g.translate(432,366);g.scale(1,.72);g.rotate(a*Math.PI/4);
    const h=a%2?38:65;poly([-10,-9,0,-h,0,0],'#ca9b65ad');poly([10,-9,0,-h,0,0],'#e3c48594');g.restore()}
   ring(432,366,12,'#bb9662',3);
   poly(box(26,75,213,158,13),'#153033ab','#825737',3);frame(29,78,207,152,11,'#be9d6c9e');
   poly(box(617,63,215,263,18),'#301d26c0','#2e1f22',4);frame(619,66,210,258,14,'#b09060aa');
   for(let X of [38,797])pool(X,295,128,250,'#0d141bba');
   shade(0,23,864,65);pool(395,115,303,217,'#ffaf5650');pool(691,402,160,110,'#ffbc604c');
   pool(183,375,165,153,'#418ac843');chip(14,43,829,435,420)
 }
 if(n==='HELM'){
  // Recessed radial command well with amber nosing and navigation bearings.
  for(let x=15;x<851;x+=65){plate(x,-113,61,130,5,'#223647');for(let y of [-86,-50,-14])mesh(x+6,y,48,23)}
  for(let y of [-104,-26])pipe([22,y,841,y],6,'#476875');
  for(let X of [201,638]){plate(X,-113,26,142,6,'#324451');rect(X+8,-86,7,93,'#9bd3d3');pool(X+10,-36,51,120,'#68cdff5a')}
  const base=[0,24,864,24,864,61,736,61,685,113,650,113,610,73,254,73,214,113,179,113,128,61,0,61];
  poly(base,'#384958',dark,6);poly(base,null,'#b6d8db99',2);
  plate(214,105,436,244,47,grad(220,83,0,275,'#506170','#152940','#36434f'));
  poly(box(225,114,414,228,47),'#112435','#7c969d',2);
  for(let j=0;j<16;j++){
   g.save();g.translate(432,219);g.scale(1,.59);g.rotate(j*Math.PI/8);
   poly([-12,-65,-33,-166,33,-166,12,-65],j%2?'#263e54':'#304457','#0c1a28',2);
   for(let i=0;i<4;i++){g.rotate(Math.PI/32);rect(-1,-169,2,i===0?15:7,i===0?'#ddbd84':'#97aeb8')}
   g.restore()
  }
  for(const r of [65,94,150,171])ring(432,219,r,'#6d97a9ad',2,.59);
  ring(432,219,112,'#84e8f29a',3,.59);
  for(let X of [0,1]){
   g.save();if(X){g.translate(864,0);g.scale(-1,1)}
   frame(15,268,265,183,27,'#9aa4a798');
   line([0,75,122,75,167,120,167,197,218,248,218,321,293,393,293,512],'#b8a27396',4);
   line([345,525,345,456,294,406,294,370,317,348],'#9ec3cb6d',4);
   for(let Y of [171,266])light(231,Y,18,'#8ddbea');
   for(let i=0;i<5;i++)rect(311,375+i*15,17-i*2,3,'#939899af');
   g.restore()
  }
  for(let y=380;y<434;y+=22)line([402,y,432,y-13,462,y],'#91bbca7e',5);
  for(let x of [137,727])pool(x,350,176,186,'#07578e49');
  shade(0,30,864,50);pool(432,148,232,180,'#52d3ff45');chip(12,46,832,400,920);
 }

 if(n==='HYDROPONICS'){
   // Glazed service channels edge the two reservoirs. Water is below the walking plane.
   for(const X of [49,536]){
    plate(X-16,77,309,180,23,'#354b40','#809c80');
    poly(box(X-8,85,291,162,14),'#0e2629','#526658');
    for(const Y of [88,213]){
      rect(X-4,Y,284,27,grad(X,Y,0,27,'#162c31','#298889','#182e35'));
      for(let i=0;i<48;i++)rect(X+rand()*272,Y+2+rand()*19,5+rand()*30,2,'#b6f9cc4f');
      for(let U=X+28;U<X+284;U+=49){rect(U,Y,5,27,'#404d48');rect(U+4,Y,2,27,'#95a796')}
    }
    pipe([X+25,34,X+25,79,X+51,105,X+51,140],8,'#926747');
    for(let Y of [77,246])pipe([X,Y,X+288,Y],6,'#788066')
   }
   planks(3,344,248,139,'#493831','#553e32','#222526');planks(539,334,298,149,'#514134','#654d37','#2a2823');
   poly(box(251,257,308,148,24),'#182e32',dark,5);
   planks(254,262,301,135,'#504232','#645137','#2a2722');frame(256,264,297,131,17,'#beab7d');
   for(const X of [68,206,542,720]){
    const α=X===206||X===720?'#ffed8b29':'#d3f2a729';
    poly([X,6,X+106,6,X-54,460,X-198,460],grad(0,10,0,450,α,'#def2864c','#ccad6000'));
    line([X+92,19,X-72,415],'#11291faa',8)
   }
   for(let X of [102,351,514,765]){pipe([X,-119,X,-10],7,'#957143');light(X-17,-64,40,'#ffcf78')}
   for(let i=0;i<70;i++){let x=235+rand()*349,y=251+rand()*168;if((x>281&&x<522&&y<383)||rand()<.26)continue;turn(x,y,rand()*6,()=>{poly([-6,0,-1,-3,6,0,1,2],rand()>.35?'#939844b0':'#c78632af')})}
   pool(411,305,210,166,'#f6c55251');pool(632,394,150,100,'#ffb97735');chip(6,34,842,459,804)
 }

 if(close)finishDeck();
 // One engineered threshold and latch design across the hull.
 for(let i=0;i<2;i++){
   g.save();if(i){g.translate(864,0);g.scale(-1,1)}
   plate(287,477,48,41,8,'#333e48');
   rect(323,468,8,49,dark);rect(325,473,3,39,'#7c8c88');
   for(let y of [478,508])bolt(319,y);
   light(344,487,23,key);
   for(let X of [37,123,209]){plate(X,504,83,12,2,'#35424f');mesh(X+10,506,63,8,5)}
   g.restore()
 }
}

const badges=new WeakMap();
function bench(g,p,agent,live){
 const backing=active?.glass.get(p.id);if(!on||!agent?.name||!backing||backing.x!==p.x||backing.y!==p.y)return;
 const occupied=!!live?.occupied;
 let tag=badges.get(agent);
 if(!tag||tag.name!==agent.name||tag.color!==agent.color){
   tag={name:agent.name,color:agent.color};badges.set(agent,tag)
 }
 const role=occupied?'lit':'idle';let img=tag[role];
 if(!img){
  img=document.createElement('canvas');img.width=144;img.height=195;
  const a=img.getContext('2d');a.scale(6,6);
  const c=agent.color||'#dba665';
   if(patina&&AuroraSky.keepsake){
     // Stable under roster reordering and through the working/idle transition.
     let word=0;for(const v of String(agent.name))word+=v.charCodeAt(0);
     if(word%2)AuroraSky.keepsake(a,1.36,5.76,3.27,3.52,'memo',.112);
     else AuroraSky.keepsake(a,.76,6.21,3.42,3.72,'coast',-.112);
   }
  a.save();a.translate(13.6,7.8);a.scale(.685,.88);a.fillStyle='#142126b3';a.fillRect(-10,-2.15,20,4.45);
  a.fillStyle='#94b3b87a';a.fillRect(-10,2.1,20,.25);a.fillStyle=c;
  for(let i=0;i<2;i++)a.fillRect(-9.5+i*.95,-1.45,.63,2.9);
  a.textAlign='center';a.textBaseline='middle';a.fillStyle='#d1d8c8';a.font='bold 3.85px "VT323","Consolas", monospace';a.fillText(agent.name.toUpperCase(),.6,.32,14.4);a.restore();
  if(occupied){
   const x=11,y=21.25;
   const low=a.createRadialGradient(x,y,1,x,y,10.7);low.addColorStop(0,'#ffbe6666');low.addColorStop(1,'#f9952700');
   a.fillStyle=low;a.fillRect(0,10,22,22);
   a.fillStyle='#ffe39055';a.beginPath();a.moveTo(x-1,y-3);a.lineTo(x+1,y-3);a.lineTo(x+4,y+5);a.lineTo(x-4,y+5);a.fill()
  }
  tag[role]=img;
 }
 g.save();g.imageSmoothingEnabled=true;g.drawImage(img,p.x*12,p.y*12-22.7,24,32.5);g.restore();
 if(occupied)stats.lampHits++;
}
function rest(p){return on?active?.seats.get(p.id):null}
function pool(p){if(on&&active?.glass.has(p.id))return {x:p.x*12+12,y:p.y*12+5,r:37,a:patina ? .264:.355,c:[255,190,108]}}
return {floor,bench,rest,pool,stats,on,createFocus,panelRole,connections}
})();

if(typeof module!=='undefined'&&module.exports)module.exports=MeridianPlate;
