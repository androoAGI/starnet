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

  // A recessed instrument between two ceramic clamps. Keep the glass width
  // and type scale identical across the floor, library and placement preview.
  function paint(ctx,t,x,y,app,bound,clean) {
    const c = byId.get(t), w=c.w*TILE, small=c.w===2, stand=t===STAND, wide=stand || c.w===7;
    const top=y-c.rise, bottom=y+(stand ? -2 : small ? 5 : 7), mid=x+w/2;
    const rect=(x,y,a,b,color) => { ctx.fillStyle=color; ctx.fillRect(x,y,a,b); };
    function gradient(a,b,colors) {
      const g = ctx.createLinearGradient(0,a,0,b);
      colors.forEach((color,i) => g.addColorStop(i/(colors.length-1),color));
      return g;
    }
    ctx.save();
    try {
      const ready = !!app?.name, lost = bound && !ready;
      const light = lost ? '#928f82' : '#70f5ee';
      const shell = clean ? '#d7d6c8' : '#d8c9a9';
      const gx=x+(small?3:4), gy=top+3, gw=w-2*(gx-x), gh=bottom-gy-3;
      if (stand) {
        // Two boxed uprights on deep skids. The crossbar sits behind the posts
        // and the contact shadows stay inside the single occupied floor row.
        rect(x+4,y+4,w-8,6,'#060e1b42');
        rect(x+11,y+2,w-22,4,'#20303d');
        rect(x+11,y+2,w-22,1,'#758691');
        rect(x+11,y+3,w-22,1,'#495f6b');
        for (const axis of [x+13,x+w-13]) {
          rect(axis-9,y+6,18,5,'#050e1db0');
          rect(axis-7,y+2,14,8,'#233543');
          rect(axis-8,y+5,16,4,'#354759');
          rect(axis-7,y+3,14,5,'#697d86');
          rect(axis-6,y+3,12,4,'#9da9a6');
          rect(axis-5,y+1,10,6,'#344756');
          rect(axis-4,bottom,8,8,'#243646');
          rect(axis-3,bottom,6,7,'#72848e');
          rect(axis-3,bottom+1,2,6,shell);
          rect(axis,bottom,2,6,'#384c59');
          rect(axis-5,bottom,10,2,'#85969b');
          rect(axis-6,y+7,12,1,shell);
          for (const dx of [-6,4]) rect(axis+dx,y+5,2,1,'#263849');
        }
      } else if (small) {
        rect(x+2,bottom+3,w-4,3,'#07131da0');
        rect(mid-4,bottom-1,8,5,'#26333f');
        rect(mid-2,bottom,4,3,'#78878a');
        rect(mid-8,bottom+3,16,2,'#354350');
        rect(mid-7,bottom+3,14,1,shell);
      } else {
        rect(x+2,top+4,w-4,bottom-top,'#07111e88');
        for (const i of [x+7,x+w-13]) {
          rect(i,top,6,bottom-top+2,'#233141');
          rect(i+1,bottom,4,1,'#879195');
        }
      }
      // Stepped metal crown, inset glass, slotted lower lip.
      rect(x+2,top,w-4,bottom-top,'#263542');
      rect(x+3,top+1,w-6,2,'#8796a0');
      rect(x+4,top+1,w-8,1,shell);
      rect(gx-1,gy-1,gw+2,gh+2,'#091421');
      rect(gx,gy,gw,gh,gradient(gy,gy+gh,lost ?
        ['#14181f','#292829','#181b1e'] : ['#082234','#104353','#0a3044','#071e30']));
      rect(gx+1,gy,gw-2,1,'#90faff27');
      rect(gx+1,gy+gh-1,gw-2,1,'#53fff138');
      rect(gx,bottom-2,gw,1,'#84939b');
      if (!small) {
        rect(mid-8,bottom-2,16,2,'#34424d');
        for (let i=mid-6;i<mid+6;i+=3) rect(i,bottom-2,2,1,'#101f2e');
      }
      // Mirrored jaws wrap the corners without covering the text.
      for (const side of [-1,1]) {
        const strip=(u,v,a,b,color)=>rect(side<0?x+u:x+w-u-a,v,a,b,color);
        const reach=small?5:8, h=bottom-top;
        strip(0,top+3,3,h-6,'#354551');
        strip(1,top+1,2,h-2,'#8b969a');
        strip(1,top+2,2,h-5,shell);
        strip(2,top+1,reach-2,2,shell);
        strip(3,top,reach-3,1,'#f4f0d8');
        strip(2,bottom-3,reach-2,2,'#adb3af');
        strip(3,bottom-2,reach-3,1,shell);
        strip(1,top+5,2,h-10,'#213747');
        strip(1,top+6,1,h-12,ready?light:'#596775');
        if (stand) {
          // The saddle overlaps both the bezel and upright, even in shadow.
          strip(8,bottom-2,10,3,'#74838e');
          strip(9,bottom-2,8,1,shell);
          strip(10,bottom-1,2,4,shell);
          strip(14,bottom-1,2,2,'#303f50');
        }
        if (!small) {
          strip(3,top+3,1,gh,'#576772');
          strip(4,top+1,2,1,'#606b70');
          strip(4,bottom-2,2,1,'#59636b');
        }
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

  function draw(ctx,t,x,y,f,clean) {
    let app;
    if (f.appId) app = api.preview(f.appId,f.appCreatedAt);
    paint(ctx,t,x,y,app,!!f.appId,clean);
  }
  function drawPreview(ctx,spot,app) {
    if (spot && is(spot.t)) paint(ctx,spot.t,spot.x*TILE,spot.y*TILE,app,!!app,true);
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
