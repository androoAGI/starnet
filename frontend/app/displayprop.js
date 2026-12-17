/* Room displays. The station stores only an app reference. The preview hook supplies
   current, trusted metadata from Apps. No embeds, app code or network on the floor. */
'use strict';
const DisplayProp = (() => {
  const TILE = 12;
  const STAND = 'app_display_stand';
  const catalog = [
    { id:'app_display_small', label:'DESK DISPLAY', w:2, rise:9, desc:'A small console. Place it on a clear floor tile, then choose an app.' },
    { id:'app_display', label:'WALL DISPLAY', w:4, rise:14, mount:'wall', desc:'A room app at a glance. Place it along the back wall, then choose an app.' },
    { id:'app_display_wide', label:'COMMAND DISPLAY', w:7, rise:17, mount:'wall', desc:'A wide app display with room for the latest update. Place it along the back wall, then choose an app.' },
    { id:STAND, label:'FLOOR STAND DISPLAY', w:6, rise:26, desc:'A large app screen on twin supports. Place its six-tile base on clear floor.' }
  ].map(c => ({...c, cat:'screens', tier:'functional', h:1, blocks:c.id===STAND, animated:true}));
  const byId = new Map(catalog.map(c => [c.id, c]));
  const is = t => byId.has(t);
  const size = t => is(t) ? { w:byId.get(t).w, h:1 } : null;
  const roomIds = (st, room) => {
    if (Array.isArray(room?.memberIds)) return room.memberIds;
    const id = typeof room === 'string' ? room : room?.id;
    const group = typeof RoomScope !== 'undefined' && RoomScope._listRooms?.(st, [])
      .find(r => r.id === id || r.memberIds?.includes(id));
    return group?.memberIds || [id];
  };
  const ok = (st, t, x, y, w, ignoreId) => {
    const room = st.roomById(st.roomAt(x,y));
    if (!room || room.kind === 'corridor') return false;
    for (let i=x; i<x+w; i++) {
      if (st.roomAt(i,y) !== room.id || st.beltAt?.(i,y)) return false;
      if (byId.get(t).mount && st.roomAt(i,y-1)) return false;
      if (st.roomById(st.roomAt(i,y+1))?.kind === 'corridor') return false;
    }
    if ([x-1,x+w].some(i => st.roomById(st.roomAt(i,y))?.kind === 'corridor')) return false;
    if (!st.canPlaceProp(t,x,y,w,1,ignoreId)?.ok) return false;
    // A blocking stand already passed the model’s route and reserved-tile checks.
    if (t===STAND) return true;
    const layout=typeof WorkstationLayout!=='undefined'?WorkstationLayout:typeof require==='function'?require('./workstationlayout'):null;
    return !layout || layout.allowsProp(st,{t,x,y,w,h:1,block:false});
  };

  // A suggested place never changes the station. Search every physical member of the room.
  // Start a stand inside the room. Mounted screens can only occupy the north edge.
  function spot(st, room, t='app_display', hint, ignoreId) {
    if (!st || !room || !is(t)) return null;
    const {w,mount,blocks} = byId.get(t), pointing = Number.isFinite(hint?.x) && Number.isFinite(hint?.y);
    // Aiming a floor stand tests only the six bases under the pointer, including
    // in large joined rooms. Keyboard steps still use nearest-space navigation.
    if (t===STAND && pointing && hint.pointer) {
      const tx=Math.floor(hint.x), y=Math.floor(hint.y), roomId=st.roomAt(tx,y);
      if (!roomId || !roomIds(st,room).includes(roomId)) return null;
      const {x}=snap(st,t,tx,y);
      return ok(st,t,x,y,w) ? {t,x,y,w,h:1,roomId,block:blocks} : null;
    }
    let best = null, score = Infinity;
    for (const id of roomIds(st, room)) {
      const r = st.roomById(id);
      if (!r || r.kind === 'corridor') continue;
      for (const a of r.rects) {
        const cx = pointing ? hint.x : (a.x1+a.x2+1)/2;
        const cy = pointing ? hint.y : t===STAND ? a.y1+Math.floor((a.y2-a.y1)/3) : a.y1;
        for (let y=a.y1; y<=(mount ? a.y1 : a.y2); y++) {
          for (let x=a.x1; x<=a.x2; x++) {
            let d = Math.abs(x+w/2-cx)+Math.abs(y-cy)*(pointing ? 1 : 4);
            if (d >= score || !ok(st,t,x,y,w,ignoreId)) continue;
            // A workstation just in front of the case can hide its lower edge.
            if (!pointing) for (let i=x; i<x+w; i++) {
              const p = st.propAt?.(i,y+1);
              if ((p && p !== ignoreId) || st.beltAt?.(i,y+1)) d += 6;
              if (t===STAND) for (const dy of [-2,-1]) {
                const back=st.propAt?.(i,y+dy);
                if ((back && back!==ignoreId) || st.beltAt?.(i,y+dy)) d+=5;
              }
            }
            if (d >= score) continue;
            best = { t, x, y, w, h:1, roomId:id, block:blocks };
            score = d;
          }
        }
      }
    }
    return best;
  }

  // Build uses a local magnetic snap. Never jump across a wall into another room or
  // stamp a distant free tile in place of an invalid preview. Move keeps its grip.
  function snap(st,t,tx,ty,ignoreId) {
    const c = byId.get(t);
    if (!c) return null;
    const x = ignoreId ? tx : tx-Math.floor(c.w/2);
    if (t===STAND && !ignoreId && st.roomAt(tx,ty)) {
      // Near a corner, keep the entire base in the same room and under the pointer.
      for (let d=0; d<c.w; d++) for (const i of d ? [x-d,x+d] : [x])
        if (tx>=i && tx<i+c.w && ok(st,t,i,ty,c.w)) return {x:i,y:ty};
    }
    if (!c.mount) return { x, y:ty };
    const rid = st.roomAt(tx,ty);
    for (const dy of [0,1,-1,2,-2]) {
      const y = ty+dy;
      const id = st.roomAt(tx,y);
      if (!id || (rid && rid !== id) || (!rid && dy < 0)) continue;
      if (dy < 0 && st.roomAt(tx,ty-1) !== rid) continue;
      if (st.roomAt(tx,y-1)) continue;
      for (let d=0; d<c.w; d++) for (const i of d ? [x-d,x+d] : [x]) {
        if (!ignoreId && (i>tx || i+c.w<=tx)) continue;
        if (ignoreId && d>1) continue;
        if (st.roomAt(i,y)===id && ok(st,t,i,y,c.w,ignoreId)) return { x:i,y };
      }
    }
    return { x, y:ty };
  }

  function hit(props, wp) {
    if (!props || !wp) return null;
    let front=null;
    for (const p of props) {
      const c = byId.get(p.t);
      if (!c) continue;
      const x = wp.x-p.x*TILE, y = wp.y-p.y*TILE;
      if (x<0 || x>=c.w*TILE || y < -c.rise || y >= (c.mount ? 8 : 11)) continue;
      if (p.t===STAND && y>=-2) {
        const edge=Math.min(x,c.w*TILE-x);
        if (edge<5 || (edge>=21 && (y<2 || y>=6))) continue;
      }
      if (!front || p.y>front.y) front=p;
    }
    return front;
  }
  // Room plates get first choice of a free span. In a small room they tuck just above the case.
  function plate(props,x,y,w,tw,th,routes) {
    const lefts = [x+(w-tw)/2, x+w-tw-4, x+4];
    const north=(props || []).filter(p=>p.t==='bay' && p.y*TILE>=y && p.y*TILE<=y+TILE &&
      p.x*TILE<x+w && (p.x+(p.w||1))*TILE>x);
    // The raised arm extends beyond its tile. Lift the title, never the floor.
    const arm=left=>north.some(p=>p.x*TILE-4<left+tw && (p.x+(p.w||1))*TILE+6>left);
    const level=left=>y-th-(arm(left)?TILE:4);
    let top = y;
    const spans = [];
    for (const p of props || []) {
      const c = byId.get(p.t);
      if (!c || p.x*TILE>=x+w || (p.x+c.w)*TILE<=x) continue;
      const reachesPlate = p.t===STAND && p.y*TILE>y && p.y*TILE-c.rise<y-4;
      if (p.y*TILE!==y && !reachesPlate) continue;
      spans.push([p.x*TILE-2,(p.x+c.w)*TILE+2]);
      top = Math.min(top,p.y*TILE-c.rise);
    }
    const free = (left,ty) => !routes?.coversRoute?.(left,ty,tw,th);
    const lx = lefts.find(left => free(left,level(left)) && !spans.some(([a,b]) => left+tw>a && left<b));
    if (lx != null || !spans.length) return { lx: lx ?? lefts[0], ly:level(lx ?? lefts[0]) };
    const high = Math.min(top-th-2,north.length?y-th-TILE:top);
    return { lx:lefts.find(left => free(left,high)) ?? lefts[0], ly:high };
  }

  // Paint the static housing once at remaster resolution. App metadata stays
  // out of the cache so edits, unlinks and missing apps take effect immediately.
  const housings = new Map();
  function housing(g,c,lost) {
    const w=c.w*TILE, small=c.w===2, stand=c.id===STAND, h=stand?24:small?14:c.rise+7;
    const gradient=(x1,y1,x2,y2,...stops)=>{
      const fill=g.createLinearGradient(x1,y1,x2,y2);
      stops.forEach((s,i)=>fill.addColorStop(i/(stops.length-1),s));
      return fill;
    };
    const vertical=(y,h,...colors)=>gradient(0,y,0,y+h,...colors);
    // Cut corners in the same plane as the station's briefing screen.
    function bevel(x,y,w,h,d,fill,edge,weight=.18) {
      g.beginPath();
      g.moveTo(x+d,y); g.lineTo(x+w-d,y); g.lineTo(x+w,y+d); g.lineTo(x+w,y+h-d);
      g.lineTo(x+w-d,y+h); g.lineTo(x+d,y+h); g.lineTo(x,y+h-d); g.lineTo(x,y+d);
      g.closePath(); g.fillStyle=fill; g.fill();
      if (edge) { g.strokeStyle=edge; g.lineWidth=weight; g.stroke(); }
    }
    const steel=(x,width)=>gradient(x,0,x+width,0,
      '#403d39','#a99d89','#625d57','#544f4b','#756c60','#363537','#1b1b1e');
    const dark='#141519', trim='#e2c59a';
    function stud(x,y) {
      bevel(x-.42,y-.39,.84,.84,.24,'#181719','#af9672',.1);
      bevel(x-.21,y-.28,.42,.41,.12,vertical(y-.28,.41,trim,'#755638'));
    }
    if (stand || small) {
      const depth=small?5.8:12.65, foot=h+depth;
      if (stand) {
        bevel(6,h+5,w-12,5.8,2.8,'#080a1050');
        bevel(12,h+4.1,w-24,3.6,.5,vertical(h+4.1,3.6,'#696059','#302f2e','#17191c','#363331'),dark,.55);
        bevel(13,h+4.53,w-26,.23,.1,'#ab9880');
      }
      for (const axis of small?[w/2]:[13,w-13]) {
        const left=axis-7.3, post=axis-3.45;
        bevel(left-.65,foot-4.7,15.9,5.05,1.5,'#05081099');
        bevel(left,foot-5,14.6,4.7,1,vertical(foot-5,4.7,'#514941','#353332','#19191a'),dark,.45);
        bevel(left,foot-6,14.6,4.6,1,vertical(foot-6,4.6,'#49443e','#867966','#554f4b','#9e8e79'),dark,.32);
        bevel(left+.45,foot-1.94,13.7,.27,.12,trim);
        bevel(post-1.1,foot-5.6,9.1,3.6,.76,'#282625','#b9a384');
        bevel(post,h-1.6,6.9,depth-1.25,.55,steel(post,6.9),dark,.42);
        if (!small) {
          bevel(post+1.5,h+.2,3.7,7.9,.46,vertical(h,8,dark,'#544f48','#272626'),'#282528');
          bevel(post+1.89,h+1,.22,6.6,.1,'#b69f7c');
          bevel(post-.6,h-1,8.1,3,.55,vertical(h-1,3,dark,'#302f30','#75695b'),dark,.34);
          stud(axis-5.8,foot-3); stud(axis+5.8,foot-3);
        }
      }
    } else {
      bevel(1,2,w-2,h-1,2,'#0c10168a');
    }
    // The top plane catches the deck lights. The inner metal slopes away
    // into a black rubber seal, with a narrow reflection along the bottom.
    const r=small?1.6:3.1;
    bevel(.28,.28,w-.56,h-.56,r,vertical(0,h,'#8e7f6a','#393837','#26272a','#17181c'),dark,.5);
    bevel(.61,.47,w-1.22,h-1.52,r-.28,vertical(0,3,'#c7ad88','#62594e','#343435'),dark,.27);
    bevel(.72,1.65,w-1.44,h-2.29,r-.52,steel(0,w),dark,.48);
    bevel(.9,1.81,w-1.8,h-2.66,r-.65,vertical(1.8,h-2.7,'#4e4c49','#343333','#4b4640'),trim,.16);
    bevel(1.65,2.44,w-3.3,h-4.23,r-.85,vertical(2.44,h-4.23,'#151619','#282725','#a18c71'),dark,.28);
    bevel(2.16,2.89,w-4.32,h-5.11,small?.65:1.66,'#081317',dark,.35);
    const glass=lost?['#16181c','#292829','#181b1e']:['#041820','#0b3846','#072a37','#041b29'];
    bevel(2.84,3.42,w-5.68,h-6.16,small?.56:1.22,vertical(3.42,h-6.16,...glass),lost?'#4c4844':'#256371',.18);
    bevel(3.14,3.74,w-6.28,h-6.8,small?.45:1,
      gradient(3,4,w*.78,h,'#79e6ff18','#80eaff03','#1e848900','#02212a30'));
    if (!small) for (const side of [0,1]) {
      g.save();
      if (side) { g.translate(w,0); g.scale(-1,1); }
      // Bronze corner keys and recessed amber lenses, mirrored about the glass.
      for (const upper of [true,false]) {
        g.save();
        if (!upper) { g.translate(0,h+.85); g.scale(1,-1); }
        g.beginPath();
        g.moveTo(.46,4.22); g.lineTo(3.32,1.36); g.lineTo(5.32,1.36);
        g.lineTo(5.32,2.87); g.lineTo(4.12,2.87); g.lineTo(2.12,4.87);
        g.lineTo(2.12,6); g.lineTo(.46,6); g.closePath();
        g.fillStyle=gradient(1,2,4,5,'#524132','#c19861','#725438','#342b22');
        g.fill(); g.lineWidth=.23; g.strokeStyle=dark; g.stroke();
        stud(2.58,3.21);
        g.restore();
      }
      bevel(7,h-2.28,6,1.59,.48,'#1d1817','#9e8564');
      bevel(7.64,h-1.97,4.72,.86,.3,vertical(h-1.97,.86,'#af4c0a','#ffe5a2','#f18d19'));
      g.restore();
    }
  }

  function paint(ctx,t,x,y,app,bound) {
    const c=byId.get(t), w=c.w*TILE, small=c.w===2, stand=t===STAND, wide=stand || c.w===7;
    const top=y-c.rise, bottom=y+(stand ? -2 : small ? 5 : 7);
    const rect=(x,y,a,b,color) => { ctx.fillStyle=color; ctx.fillRect(x,y,a,b); };
    ctx.save();
    try {
      const ready=!!app?.name, lost=bound && !ready;
      const light=lost?'#928f82':'#70f5ee';
      const gx=x+(small?3:4), gy=top+3.4, gw=w-2*(gx-x), gh=bottom-gy-2.8;
      const height=c.rise+(c.mount?8:11), key=t+(lost?':dim':'');
      if (typeof document!=='undefined' && ctx.drawImage) {
        let layer=housings.get(key);
        if (!layer) {
          layer=document.createElement('canvas');
          layer.width=w*8; layer.height=height*8;
          const g=layer.getContext('2d');
          g.scale(8,8);
          housing(g,c,lost);
          housings.set(key,layer);
        }
        ctx.imageSmoothingEnabled=true;
        ctx.imageSmoothingQuality='high';
        ctx.drawImage(layer,x,top,w,height);
      } else {
        ctx.save();
        ctx.translate(x,top);
        housing(ctx,c,lost);
        ctx.restore();
      }
      // Never synthesize charts or progress. Render current metadata only. Bound
      // displays whose app has disappeared stay dim until it can be resolved.
      const cx=gx+gw/2, cy=gy+gh/2;
      const text=(value,y,px,ink) => {
        ctx.font=px+'px VT323, monospace';
        ctx.textBaseline='middle';
        ctx.textAlign='center';
        const s=String(value).replace(/\s+/g,' ').trim().slice(0,96).toUpperCase();
        let shown=s;
        if (ctx.measureText(s).width>gw-3) {
          const chars=Array.from(s);
          while (chars.length && ctx.measureText(chars.join('')+'…').width>gw-3) chars.pop();
          shown=chars.join('')+'…';
        }
        ctx.fillStyle=ink;
        ctx.fillText(shown,cx,y,gw-3);
      };
      if (!bound) {
        const p=small?cx:gx+gw/2-9;
        rect(p-2.5,cy-.45,5,.9,light);
        rect(p-.45,cy-2.5,.9,5,light);
        if (!small) {
          ctx.font='8px VT323, monospace'; ctx.fillStyle=light;
          ctx.textBaseline='middle'; ctx.textAlign='left'; ctx.fillText('APP',p+5,cy+.35);
        }
      } else if (small) {
        text(ready ? Array.from(app.name)[0] : '–',cy+.4,9,light);
      } else {
        const detail = wide && ready && (app.title || (Number.isSafeInteger(app.count) && app.count>=0 && (app.count+' update'+(app.count===1?'':'s'))));
        const name=ready ? app.name : '–';
        ctx.font='8px VT323, monospace';
        const words=String(name).trim().split(/\s+/);
        if (!wide && words.length>1 && ctx.measureText(name.toUpperCase()).width>gw-3) {
          const breaks=words.slice(1).map((_,i)=>[words.slice(0,i+1).join(' '),words.slice(i+1).join(' ')]);
          const width=lines=>Math.max(...lines.map(line=>ctx.measureText(line.toUpperCase()).width));
          const lines=breaks.sort((a,b)=>width(a)-width(b))[0];
          text(lines[0],cy-3.3,8,'#e2fffa');
          text(lines[1],cy+3.7,8,'#e2fffa');
        } else text(name,cy+(detail?-3.6:.25),wide?9:8,ready?'#e2fffa':light);
        if (detail) text(detail,cy+4,7,'#6deeea');
      }
    } finally { ctx.restore(); }
  }

  function draw(ctx,t,x,y,f) {
    let app;
    if (f.appId) app = api.preview(f.appId,f.appCreatedAt);
    paint(ctx,t,x,y,app,!!f.appId);
  }
  function drawPreview(ctx,spot,app) {
    if (spot && is(spot.t)) paint(ctx,spot.t,spot.x*TILE,spot.y*TILE,app,!!app);
  }
  const api = {
    catalog, is, size, rise:t=>byId.get(t)?.rise||0, spot, snap, hit, plate, draw, drawPreview,
    preview: () => null,
    openAt(props,point) {
      const prop=hit(props,point);
      if (!prop || typeof RoomDisplays==='undefined') return false;
      RoomDisplays.open(prop);
      return true;
    },
    search: query => !!query && /^apps?(?:\s+(?:screens?|displays?))?$/i.test(query.trim()),
    move(st,p,dx,dy) {
      if (!dx && !dy) return {dx,dy};
      const q=snap(st,p.t,p.x+dx,p.y+dy,p.id);
      return {dx:q.x-p.x,dy:q.y-p.y};
    }
  };
  return api;
})();
if (typeof module !== 'undefined' && module.exports) module.exports = DisplayProp;
