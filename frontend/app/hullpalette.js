/* Extra surface tools share the builder's existing click, undo and save paths. */
'use strict';
const HullPalette = (() => {
  let tab = null, part = 'relay', interior = 'auto';
  const tools = {auto:'Auto', bare:'Clear', empty:'Remove', turn:'Flip'};
  const active = target => tab !== null && target === tab;
  function hint(target) {
    if (!active(target)) return '';
    if (tab === 'floor') return 'Click a room to change floor details · furniture stays in place';
    if (part === 'auto') return 'Reset exterior gear · large rooms get one feature where space allows';
    if (part === 'bare') return 'Click a room to clear all exterior equipment';
    if (part === 'empty' || part === 'turn') return 'Click an exterior piece to ' + (part === 'empty' ? 'remove' : 'flip') + ' it';
    const edge = {n:'top', x:'left or right', s:'bottom'}[RoomFinish.parts[part][0]];
    return 'Click near the ' + edge + ' edge of a room · snaps to the closest clear mount';
  }
  function button(label, selected, cls, choose) {
    const b=document.createElement('button');
    b.type='button'; b.className=cls+(selected?' active':'');
    b.setAttribute('aria-pressed',String(selected));
    b.textContent=label; b.onclick=choose;
    return b;
  }
  function panel(pal, target, cap, refresh) {
    if (target !== 'floor' && target !== 'hull') return false;
    const deck=target==='floor', tabs=document.createElement('div');
    tabs.className='refit-tiers';
    for (const [value,label] of [[null,'FINISH'],[target,deck?'DETAILS':'EQUIPMENT']]) {
      const b=button(label, value ? active(target) : !active(target), 'bb sm refit-tier', () => { tab=value; refresh(); });
      b.dataset.finishTab=value||'paint'; tabs.appendChild(b);
    }
    pal.appendChild(tabs);
    if (!active(target)) return false;
    const group=(caption,items) => {
      cap(caption);
      const grid=document.createElement('div'); grid.className='refit-matgrid';
      grid.setAttribute('aria-label',caption);
      for (const [key,label] of items) {
        const b=button('', (deck?interior:part)===key, 'refit-mattile', () => {
          if (deck) interior=key; else part=key;
          refresh();
        });
        b.dataset[deck?'interior':'fitting']=key;
        if (!deck && RoomFinish.parts[key]) {
          const cv=document.createElement('canvas'); cv.width=60; cv.height=30;
          HullFittings.thumbnail(cv,key); b.appendChild(cv);
        }
        const name=document.createElement('span'); name.className='refit-matname'; name.textContent=label;
        b.appendChild(name); b.title=!deck&&key==='auto'?`Resets individual pieces. Larger rooms get one fitted exterior based on the wall, exterior and floor details. Placing equipment on it replaces it. On Forest, Ocean and Night City, choose a ship hull or a wall like Pressure for automatic gear.`:label; grid.appendChild(b);
      }
      pal.appendChild(grid);
    };
    if (deck) group('FLOOR DETAILS', RoomFinish.interiors.map((id,i)=>[id,RoomFinish.decks[i]]));
    else {
      group('ROOM & PIECES', Object.entries(tools));
      for (const [edge,label] of [['n','ROOF'],['x','SIDES'],['s','UNDERSIDE']]) {
        group(label,Object.entries(RoomFinish.parts).filter(([,p])=>p[0]===edge).map(([key,p])=>[key,p[1]]));
      }
    }
    return true;
  }
  function local(G,w) { return [w.tx-G.origin.tx+.5,w.ty-G.origin.ty+.5]; }
  function hit(G,w) {
    if (!G||!w||tab!=='hull') return null;
    const [x,y]=local(G,w);
    // Let an equipment tap land on its mounting rail, including the raised wall
    // between the roof and the first tile. An actual piece wins at a corner.
    const plan=HullFittings.layout(G),all=plan.all;
    return touched(all,x,y) || profileSocket(plan,x,y) || all.find(s=>{
      if (s.edge==='n'||s.edge==='s') {
        const d=s.edge==='n'?s.py-y:y-s.py;
        return d>=0 && d<=(s.edge==='s'?4:3) && Math.abs(x-s.px)<=s.span/2;
      }
      const d=s.edge==='w'?s.px-x:x-s.px;
      return d>=0 && d<=1 && Math.abs(y-s.py)<=s.span/2;
    });
  }
  // Build supplies whole tiles. A small fitting can be narrower than a
  // tile, or start beyond its centre. Prefer a direct hit, then allow a
  // tile that intersects the artwork before falling back to the rail.
  function touched(slots,x,y) {
    const px=x*12,py=y*12;
    let partial=null;
    for (const s of slots) {
      const a=s.art;
      if (!a) continue;
      if (px>=a.x && px<a.x+a.w && py>=a.y && py<a.y+a.h) return s;
      if (!partial && px+6>a.x && px-6<a.x+a.w && py+6>a.y && py-6<a.y+a.h) partial=s;
    }
    return partial;
  }
  // A wide casing spans several original sockets. Map the tap back to
  // the one underneath it so a replacement, removal and undo all round-trip.
  function profileSocket(plan,x,y,id){
    for(const a of plan.profiles.values()){
      if(id&&a.id!==id)continue;
      if(x*12+6<=a.x||x*12-6>=a.x+a.w||y*12+6<=a.y||y*12-6>=a.y+a.h)continue;
      const side=a.edge==='e'||a.edge==='w';
      let near=null,distance=Infinity;
      for(const s of plan.rooms.get(a.id)){
        if(s.edge!==a.edge||(side?s.px:s.py)!==a.wall)continue;
        const d=Math.abs(side?s.py+s.rise/12-y:s.px-x);
        if(d<=(side?s.rail/24:s.span/2)+.5&&d<distance){near=s;distance=d}
      }
      return near;
    }
    return null;
  }
  function pick(G,id,w) {
    const [x,y]=local(G,w);
    const plan=HullFittings.layout(G),slots=plan.rooms.get(id)||[],target=touched(slots,x,y);
    const covered=!target&&profileSocket(plan,x,y,id);
    if(covered){
      if(part==='turn')return null;
      if(part==='empty')return {...covered,art:plan.profiles.get(id)};
      return RoomFinish.canMount(part,covered.edge)?covered:null;
    }
    let nearest=null,dist=Infinity;
    for (const s of slots) {
      if (part==='turn'||part==='empty' ? !s.art : !RoomFinish.canMount(part,s.edge)) continue;
      if (s===target) return s;
      const d=Math.hypot(x-s.px,y-s.py);
      if (d<dist) { nearest=s; dist=d; }
    }
    return nearest;
  }
  function apply(station,G,id,w) {
    // A flip or removal can land before Build redraws. The projection
    // reads the latest room finish, but its cached fittings are a snapshot.
    const set=choice=>{
      const result=station.setFinish(id,choice);
      if (result.ok) HullFittings.invalidate(G);
      return result;
    };
    if (tab==='floor') return set({interior});
    if (part==='bare'||part==='auto') return set({mode:part});
    const s=pick(G,id,w);
    if (!s&&part==='turn')return {ok:false,error:'NO_MOUNT',msg:'Only individual exterior pieces can be flipped'};
    if (!s) return {ok:false,error:'NO_MOUNT',msg:'No clear mount here for this piece'};
    return set({edge:s.edge,x:s.x,y:s.y,replace:s.mount,
      part:part==='turn'?s.part:part,flip:part==='turn'&&!s.flip});
  }
  function ghost(ctx,G,w,id) {
    if (!G||!w) return;
    const [x,y]=local(G,w);
    id=id||(x>=0&&x<G.COLS&&y>=0&&y<G.ROWS&&G.zoneGrid[G.idx(Math.floor(x),Math.floor(y))])||hit(G,w)?.id;
    if (!id||!G.zones[id]||G.isCorridor(id)) return;
    ctx.save(); ctx.translate(G.origin.tx*12,G.origin.ty*12);
    const roomWide=tab==='floor'||part==='auto'||part==='bare';
    const s=!roomWide&&pick(G,id,w);
    if (s) {
      const a=part==='empty'?s.art:HullFittings.shape(s,part==='turn'?s.part:part,part==='turn'&&!s.flip);
      const im=part!=='empty'&&HullFittings.art(a.atlas);
      if (im?.naturalWidth&&part!=='empty') HullFittings.blit(ctx,a,im);
      ctx.strokeStyle=part==='empty'?'#ff8974':'#face80'; ctx.lineWidth=1.5;
      ctx.strokeRect(a.x,a.y,a.w,a.h);
    } else {
      ctx.fillStyle=roomWide?'rgba(248,186,88,.14)':'rgba(250,86,58,.16)';
      for (const r of G.allRects) if (r.z===id) ctx.fillRect(r.x1*12,r.y1*12,(r.x2-r.x1+1)*12,(r.y2-r.y1+1)*12);
    }
    ctx.restore();
  }
  function lookPreview(escapedName, rooms, count, gear) {
    const placed = gear.filter(step => step.done).length;
    const tools = gear.length ? ' · ' + placed + '/' + gear.length + ' starter tools' : '';
    const hint = placed < gear.length ? 'Add the tools you need in Build. ' : '';
    return '<span><b>' + escapedName + '</b> · ' + rooms + ' · ' + count + ' props' + tools + '</span>'
      + '<span class="station-build-need">' + hint + 'Your backdrop stays the same. Change it in Settings → Look &amp; Sound.</span>';
  }
  // Fetch layout data only when Presets opens. Use the import cleaner,
  // confirmation and backup path, and leave local backdrop settings alone.
  async function preset(dialog,addCard,preview) {
    const grid=dialog.querySelector('[data-build-section="look"] .station-build-grid');
    if (!grid || typeof BuildShare==='undefined' || typeof fetch!=='function') return;
    function card(id,description,file) {
      if (!grid.isConnected) return;
      const r=BuildShare.readBuild(file,WorldModel,1);
      if (!r.ok) { console.warn('Invalid station preset',id,r.message); return; }
      const item={id,name:r.name,rooms:r.stats.rooms,file,description};
      addCard(item,r.doc,grid,()=>preview(item,r.doc));
    }
    try {
      const response=await fetch('assets/meridian-works.starnet-build.json');
      if (!response.ok) throw Error(String(response.status));
      card('meridian-works','A working deck, lab, infirmary and crew quarters around a central hub. Every room is editable.',await response.text());
    } catch (error) { console.warn('Meridian Works could not be loaded',error); }
    if (!grid.isConnected) return;
    try {
      const response=await fetch('assets/station-styles.json');
      if (!response.ok) throw Error(String(response.status));
      for(const {id,description,build} of await response.json())card(id,description,JSON.stringify(build));
    } catch (error) { console.warn('Station styles could not be loaded',error); }
  }
  function open(target) {
    tab=target;
    if (tab==='hull') part='relay';
  }
  return {panel,active,apply,hit,hint,ghost,preset,lookPreview,open};
})();
