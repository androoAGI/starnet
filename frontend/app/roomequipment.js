/* A shared tool is permission for specific seats to use one existing device.
   Rendering a joined room, adding a prop or importing a build grants nothing.
   Work and the saved-floor sidecar use the same WorldModel projection. */
'use strict';
const RoomEquipment = (() => {
  const kinds = ['dish','studio'];
  const synthetic = /^wf_[a-f0-9]{24}_d[a-f0-9]{1,8}$/;

  // Only the open spans used by RoomScope join sections. A path, a corridor
  // or an ordinary doorway between offices is insufficient.
  function groups(geo) {
    const byRoom=new Map(geo.ROOM_IDS.map(id=>[id,new Set([id])]));
    const at=(x,y)=>byRoom.get(geo.zoneGrid[geo.idx(x,y)]);
    for(const [x,y,u,v] of geo.doorDefs) {
      if(!geo.openJoins?.has(x+','+y+(u>x?',e':',s'))) continue;
      const a=at(x,y), b=at(u,v);
      if(!a || !b || a===b) continue;
      const [keep,drop]=a.size>=b.size?[a,b]:[b,a];
      for(const id of drop) {keep.add(id); byRoom.set(id,keep);}
    }
    return byRoom;
  }

  function create({doc,seq,roomAt,projectGeometry,homeWorkstation,propById,caps,changed}) {
    const tickets=new WeakMap();
    let cache;
    const area=p=>roomAt(p.x,p.y);
    function seatFor(aid,dockId) {
      const home=homeWorkstation(aid);
      if(!dockId || synthetic.test(dockId) || home && home.t!=='bay') return home;
      const p=propById(dockId);
      return p?.t==='bay' && p.agentId===aid ? p : null;
    }
    function state(fresh=false) {
      const saved=doc.meta.roomEquipment;
      if(!fresh && cache && cache.seq===seq() && cache.saved===saved) return cache;
      const byRoom=groups(projectGeometry({},true)), sources=new Map(), seats=[], active=new Map();
      const valid=new Set(), choices=[];
      for(const p of doc.props) {
        const room=area(p), group=byRoom.get(room);
        if(!group || group.size===1) continue;
        const kind=caps[p.t];
        if(kinds.includes(kind)) {
          if(!sources.has(group)) sources.set(group,[]);
          sources.get(group).push({kind,id:p.id,room});
        } else if(p.agentId && (kind==='computer' || p.t==='bay' && p.onboard===true && !p.deskId)) {
          const home=homeWorkstation(p.agentId);
          if(home && (home===p || home.t==='bay' && p.t==='bay')) seats.push({p,room,group});
        }
      }
      // Every persisted item is an exact, bounded tuple. Ignore unknown versions,
      // forged tool types and old bindings. A replacement tool needs a new review.
      if(saved?.v===1 && saved.station===doc.meta.createdAt && Array.isArray(saved.items)) {
        for(const a of saved.items) if(Array.isArray(a) && a.length===6 && kinds.includes(a[0]) &&
          a.every(x=>typeof x==='string' && x.length>0 && x.length<=128)) valid.add(JSON.stringify(a));
      }
      for(const {p,room,group} of seats) for(const kind of kinds) {
        const pool=sources.get(group)?.filter(x=>x.kind===kind);
        if(!pool?.length || pool.some(x=>x.room===room)) continue;
        const key=d=>[kind,d.id,d.room,p.id,room,p.agentId];
        const source=pool.find(d=>valid.has(JSON.stringify(key(d))));
        const row=key(source || pool[0]);
        choices.push({row,group,shared:!!source});
        if(source) {
          if(!active.has(p.id)) active.set(p.id,new Set());
          active.get(p.id).add(kind);
        }
      }
      return cache={seq:seq(),saved,byRoom,choices,active};
    }
    function save(items) {
      if(items.length) doc.meta.roomEquipment={v:1,station:doc.meta.createdAt,items};
      else delete doc.meta.roomEquipment;
      cache=null;
    }
    function prune() {
      if(!doc.meta.roomEquipment) return;
      const items=state().choices.filter(x=>x.shared).map(x=>x.row);
      if(!items.length || JSON.stringify(items)!==JSON.stringify(doc.meta.roomEquipment.items)) save(items);
    }
    function extend(out,aid,dockId) {
      if(!doc.meta.roomEquipment || !out.includes('computer')) return out;
      const seat=seatFor(aid,dockId);
      if(seat) for(const kind of state().active.get(seat.id) || []) if(!out.includes(kind)) out.push(kind);
      return out;
    }
    function equipmentSharedFrom(aid,sourceId,dockId) {
      if(!doc.meta.roomEquipment) return false;
      const seat=seatFor(aid,dockId);
      return !!seat && state().choices.some(x=>x.shared && x.row[1]===sourceId && x.row[3]===seat.id);
    }
    function webSharingFor(aid,dockId) {
      const seat=seatFor(aid,dockId);
      if(!seat || !doc.props.some(p=>caps[p.t]==='dish')) return null;
      const can=state().choices.some(x=>!x.shared && x.row[0]==='dish' && x.row[3]===seat.id);
      return can ? {roomId:area(seat),agentId:aid,seatId:seat.id} : null;
    }
    function equipmentChoices(roomId,seatId) {
      const s=state(), group=s.byRoom.get(roomId), options=new Map();
      for(const {row,group:g,shared} of s.choices) {
        if(g!==group || seatId && row[3]!==seatId) continue;
        const kind=row[0], agentId=row[5], key=JSON.stringify([kind,agentId,shared]);
        if(!options.has(key)) {
          const opt={kind,agentId,shared,count:0};
          options.set(key,opt);
          tickets.set(opt,{seq:s.seq,shared,keys:new Set()});
        }
        const opt=options.get(key);
        opt.count++;
        tickets.get(opt).keys.add(JSON.stringify(row));
      }
      return [...options.values()].map(Object.freeze);
    }
    function setEquipmentSharing(choice,enable) {
      const ticket=tickets.get(choice);
      const stale={ok:false,msg:'The floor changed. Reopen the room to review access.'};
      if(!ticket || ticket.seq!==seq() || enable !== !ticket.shared) return stale;
      const items=[];
      let matched=0;
      for(const {row,shared} of state(true).choices) {
        const match=ticket.keys.has(JSON.stringify(row)) && shared===ticket.shared;
        if(match) matched++;
        if(match ? enable : shared) items.push(row);
      }
      if(matched!==ticket.keys.size) return stale;
      save(items);
      changed();
      return {ok:true};
    }
    return {prune,extend,equipmentSharedFrom,webSharingFor,equipmentChoices,setEquipmentSharing};
  }
  return {create};
})();
if(typeof module!=='undefined' && module.exports) module.exports=RoomEquipment;
