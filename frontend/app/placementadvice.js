/* Amber advice for legal prop ghosts. The model still owns all refusals.
   Work in the same local tile frame as World and reuse one projected floor
   until the next edit. No routing compile, world bake or station mutations. */
'use strict';
const PlacementAdvice = (() => {
  const floors = new WeakMap();
  function tiles(G,p,visit) {
    for(let y=p.y;y<p.y+p.h;y++)for(let x=p.x;x<p.x+p.w;x++)visit(G.idx(x,y));
  }
  function index(G,station) {
    const byId=new Map(), byRoom=new Map(), blocked=new Set(), corners=new Set(), desks=[], runs=[], doors=new Map();
    for(const [x,y] of G.chamfers)if(!G.isCorridor(G.zoneGrid[G.idx(x,y)]))corners.add(G.idx(x,y));
    for(const p of G.props){
      byId.set(p.id,p);
      const room=G.zoneGrid[G.idx(p.x,p.y)];
      if(!byRoom.has(room))byRoom.set(room,[]);
      byRoom.get(room).push(p);
      if(p.block!==false)tiles(G,p,i=>blocked.add(i));
      if(station.capForProp(p.t)==='computer')desks.push(p);
    }
    const open=i=>G.zoneGrid[i]!=null&&!corners.has(i)&&!blocked.has(i);
    // Consecutive threshold tiles between the same zones form ONE opening.
    // Crossing part of a wide seam is legal and still leaves an entrance.
    const last=new Map();
    for(const [x,y,u,v] of G.doorDefs){
      const a=G.idx(x,y), b=G.idx(u,v), ra=G.zoneGrid[a], rb=G.zoneGrid[b];
      const side=x===u, key=2*a+Number(side), prev=last.get(key-2*(side?1:G.COLS));
      const run=prev&&prev.ra===ra&&prev.rb===rb?prev:{ra,rb,cells:[],open:false};
      if(run!==prev)runs.push(run);
      run.cells.push([a,b]);last.set(key,run);
      if(open(a)&&open(b))run.open=true;
      for(const [id,i,j] of [[ra,a,b],[rb,b,a]]){
        if(!doors.has(id))doors.set(id,[]);
        doors.get(id).push([i,j]);
      }
    }
    return {byId,byRoom,corners,open,runs,doors,desks,before:new Map()};
  }

  // A desk can be clear at its edge but cut off one aisle farther away.
  // Flood only its own zone, from every still-traversable entrance. No
  // doorway means a standalone room: judge the approach itself, not a
  // hypothetical route to a different building.
  function reached(G,id,doors,open,memo) {
    if(!doors.has(id))return null;
    if(memo.has(id))return memo.get(id);
    const seen=new Set(), todo=[];
    const add=i=>{
      if(G.zoneGrid[i]===id&&!seen.has(i)&&open(i)){seen.add(i);todo.push(i)}
    };
    for(const [i,j] of doors.get(id))if(open(j))add(i);
    for(let n=0;n<todo.length;n++){
      const i=todo[n];
      add(i-1);add(i+1);add(i-G.COLS);add(i+G.COLS);
    }
    memo.set(id,seen);
    return seen;
  }
  function access(G,p,open,doors,memo,anchor,seats,items=[],changed) {
    const room=G.zoneGrid[G.idx(p.x,p.y)];
    const c=anchor.dutyChair(p);
    if(c){
      const i=G.idx(c.x,c.y), matches=q=>anchor.fitsDutyChair(c,q);
      if(!open(i)&&!items.some(matches)&&!G.props.some(q=>!changed?.has(q.id)&&matches(q)))
        return 'LEAVE ROOM FOR A POD CHAIR FACING THE KEYBOARD';
      const clear=anchor.dutyApproaches(G,p,c,(x,y)=>open(G.idx(x,y)));
      if(!clear.length)return 'KEEP A PATH TO THE POD CHAIR';
      const entry=reached(G,room,doors,open,memo);
      return entry&&!clear.some(t=>entry.has(G.idx(t.tx,t.ty)))?'NO PATH FROM DOOR TO POD CHAIR':'';
    }
    const turned=seats.turns(p);
    const seat=turned&&seats.seat(p,p.r,G.TILE);
    const side=seat?seat.side:turned?anchor.frontOf(p):'south';
    const front=anchor.sideTiles(p,side);
    const clear=front.filter(t=>open(G.idx(t.tx,t.ty))&&G.canStep(
      Math.max(p.x,Math.min(t.tx,p.x+p.w-1)),Math.max(p.y,Math.min(t.ty,p.y+p.h-1)),t.tx,t.ty));
    if(!clear.length)return 'KEEP THE WORKSTATION FRONT CLEAR';
    const entry=reached(G,room,doors,open,memo);
    if(entry&&!clear.some(t=>G.zoneGrid[G.idx(t.tx,t.ty)]!==room||entry.has(G.idx(t.tx,t.ty))))return 'NO PATH FROM DOOR TO DESK FRONT';
    return '';
  }

  // Sample the actual opaque artwork in the last tile of the rear prop.
  // A silhouette's upper edge passing behind another is normal perspective.
  // Only flag substantial coverage at the base, across several pixel rows.
  function covers(G,a,b,art) {
    if(b.y+b.h<a.y+a.h||b.y>a.y+a.h+2||a.x+a.w+1<b.x||b.x+b.w+1<a.x)return false;
    let total=0, hidden=0;
    for(let x=1;x<10;x+=2)for(let y=1;y<8;y+=2){
      const px=(a.x+a.w*x/10)*G.TILE,py=(a.y+a.h-y/8)*G.TILE;
      if(art.hitTest(a,px,py)){
        total++;
        if(art.hitTest(b,px,py))hidden++;
      }
    }
    return total>=6&&hidden*3>=total*2;
  }
  function inspect(G,base,props,station,kit) {
    const {art,anchor,seats,machine}=kit;
    const changed=new Set(), add=new Set(), free=new Set(), rooms=new Set();
    const items=props.map(p=>({...p,x:p.x-G.origin.tx,y:p.y-G.origin.ty}));
    for(const p of items){
      const old=p.id&&base.byId.get(p.id);
      if(old){
        changed.add(old.id);
        if(old.block!==false)tiles(G,old,i=>free.add(i));
      }
      if(p.block!==false&&(old||art.spec(p.t)?.blocks!==false))tiles(G,p,i=>{
        add.add(i);rooms.add(G.zoneGrid[i]);
      });
    }
    if(add.size){
      const open=i=>!add.has(i)&&(base.open(i)||(free.has(i)&&!base.corners.has(i)));
      for(const run of base.runs){
        if(run.open&&(rooms.has(run.ra)||rooms.has(run.rb))&&!run.cells.some(([a,b])=>open(a)&&open(b)))
          return 'BLOCKS THE DOOR · LEAVE A TILE OPEN';
      }
      const after=new Map();
      for(const p of base.desks){
        if(changed.has(p.id)||!rooms.has(G.zoneGrid[G.idx(p.x,p.y)]))continue;
        const issue=access(G,p,open,base.doors,after,anchor,seats,items,changed);
        if(issue&&!access(G,p,base.open,base.doors,base.before,anchor,seats))return issue;
      }
      for(const p of items)if(station.capForProp(p.t)==='computer'){
        const issue=access(G,p,open,base.doors,after,anchor,seats,items,changed);
        if(issue)return issue;
      }
    }
    if(items.length===1&&machine(items[0].t)){
      const p=items[0];
      const linked=p.id&&G.links?.some(l=>l.from.prop===p.id||l.to.prop===p.id);
      // The placement ghost already reports new joins. A passing belt
      // only counts on legacy ring floors or when a loose end can attach.
      const close=b=>b&&b.x>=p.x-1&&b.x<=p.x+p.w&&b.y>=p.y-1&&b.y<=p.y+p.h;
      const belt=G.links ? G.links.some(l=>(!l.from.prop&&close(l.path[0]))||(!l.to.prop&&close(l.path[l.path.length-1])))
        : G.belts.some(close);
      if(!linked&&!belt)return 'NO BELT LINK · CONNECT AFTER PLACING';
    }
    if(!art.hitTest)return '';
    for(const p of items){
      if(p.block===false||art.spec(p.t)?.blocks===false||machine(p.t))continue;
      for(const q of base.byRoom.get(G.zoneGrid[G.idx(p.x,p.y)])||[]){
        if(q.block===false||changed.has(q.id)||machine(q.t))continue;
        if(covers(G,q,p,art))return 'MAY HIDE '+String(art.spec(q.t)?.label||q.t).toUpperCase();
        if(covers(G,p,q,art))return 'MAY BE HIDDEN BY '+String(art.spec(q.t)?.label||q.t).toUpperCase();
      }
    }
    return '';
  }
  function check(G,props,station,kit) {
    if(!G||!props.length)return '';
    let base=floors.get(G);
    if(!base){base=index(G,station);floors.set(G,base)}
    const same=base.revision===kit.revision&&base.last&&base.last.length===props.length&&props.every((p,i)=>{
      const q=base.last[i];
      return p.t===q.t&&p.id===q.id&&p.x===q.x&&p.y===q.y&&p.r===q.r&&p.m===q.m&&p.w===q.w&&p.h===q.h;
    });
    if(!same){
      base.note=inspect(G,base,props,station,kit);
      base.revision=kit.revision;
      base.last=props.map(p=>({t:p.t,id:p.id,x:p.x,y:p.y,w:p.w,h:p.h,r:p.r,m:p.m}));
    }
    return base.note;
  }
  return {check};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=PlacementAdvice;
