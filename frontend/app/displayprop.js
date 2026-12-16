/* Room displays. The station stores only an app reference. The preview hook supplies
   current, trusted metadata from Apps. No embeds, app code or network on the floor. */
'use strict';
const DisplayProp = (() => {
  const TILE = 12;
  const catalog = [
    { id:'app_display_small', label:'DESK DISPLAY', w:2, rise:9, desc:'A small console. Place it on a clear floor tile, then choose an app.' },
    { id:'app_display', label:'WALL DISPLAY', w:4, rise:14, mount:'wall', desc:'A room app at a glance. Place it along the back wall, then choose an app.' },
    { id:'app_display_wide', label:'COMMAND DISPLAY', w:7, rise:17, mount:'wall', desc:'A wide app display with room for the latest update. Place it along the back wall, then choose an app.' }
  ].map(c => ({...c, cat:'screens', tier:'functional', h:1, blocks:false, animated:true}));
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
      if (w > 2 && st.roomAt(i,y-1)) return false;
      if (st.roomById(st.roomAt(i,y+1))?.kind === 'corridor') return false;
    }
    if ([x-1,x+w].some(i => st.roomById(st.roomAt(i,y))?.kind === 'corridor')) return false;
    if (!st.canPlaceProp(t,x,y,w,1,ignoreId)?.ok) return false;
    const layout=typeof WorkstationLayout!=='undefined'?WorkstationLayout:typeof require==='function'?require('./workstationlayout'):null;
    return !layout || layout.allowsProp(st,{t,x,y,w,h:1,block:false});
  };

  // A suggested place never changes the station. Search every physical member of the room.
  // Try the north edge first. Only a desktop can fall back to open floor.
  function spot(st, room, t='app_display', hint, ignoreId) {
    if (!st || !room || !is(t)) return null;
    const {w} = byId.get(t), pointing = Number.isFinite(hint?.x) && Number.isFinite(hint?.y);
    let best = null, score = Infinity;
    for (const id of roomIds(st, room)) {
      const r = st.roomById(id);
      if (!r || r.kind === 'corridor') continue;
      for (const a of r.rects) {
        const cx = pointing ? hint.x : (a.x1+a.x2+1)/2;
        const cy = pointing ? hint.y : a.y1;
        for (let y=a.y1; y<=(w>2 ? a.y1 : a.y2); y++) {
          for (let x=a.x1; x<=a.x2; x++) {
            let d = Math.abs(x+w/2-cx)+Math.abs(y-cy)*(pointing ? 1 : 4);
            if (d >= score || !ok(st,t,x,y,w,ignoreId)) continue;
            // A workstation just in front of the case can hide its lower edge.
            if (!pointing) for (let i=x; i<x+w; i++) {
              const p = st.propAt?.(i,y+1);
              if ((p && p !== ignoreId) || st.beltAt?.(i,y+1)) d += 6;
            }
            if (d >= score) continue;
            best = { t, x, y, w, h:1, roomId:id, block:false };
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
    for (const p of props) {
      const c = byId.get(p.t);
      if (!c) continue;
      const x = wp.x-p.x*TILE, y = wp.y-p.y*TILE;
      if (x>=0 && x<c.w*TILE && y>=-c.rise && y<(c.mount ? 8 : 11)) return p;
    }
    return null;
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
      if (!c || p.y*TILE !== y || p.x*TILE>=x+w || (p.x+c.w)*TILE<=x) continue;
      spans.push([p.x*TILE-2,(p.x+c.w)*TILE+2]);
      top = Math.min(top,y-c.rise);
    }
    const free = (left,ty) => !routes?.coversRoute?.(left,ty,tw,th);
    const lx = lefts.find(left => free(left,level(left)) && !spans.some(([a,b]) => left+tw>a && left<b));
    if (lx != null || !spans.length) return { lx: lx ?? lefts[0], ly:level(lx ?? lefts[0]) };
    const high = Math.min(top-th-2,north.length?y-th-TILE:top);
    return { lx:lefts.find(left => free(left,high)) ?? lefts[0], ly:high };
  }

  // Chamfered, face-on terminal. One cast shadow and two standoffs sit behind
  // the case. The glass is inset, with warmer falloff at the foot of the CRT.
  function paint(ctx,t,x,y,app,bound,clean,now) {
    const c = byId.get(t), w=c.w*TILE, small=!c.mount, wide=c.w===7;
    const l=x+1, r=x+w-1, top=y-c.rise, bottom=y+(small ? 5 : 7), span=r-l;
    const rect=(x,y,a,b,color) => { ctx.fillStyle=color; ctx.fillRect(x,y,a,b); };
    function gradient(a,b,colors) {
      const g = ctx.createLinearGradient(0,a,0,b);
      colors.forEach((color,i) => g.addColorStop(i/(colors.length-1),color));
      return g;
    }
    function casework(m,color) {
      const a=top+m,b=bottom-m;
      rect(l+m+1,a,span-2*m-2,b-a,color);
      rect(l+m,a+1,span-2*m,b-a-2,color);
    }
    ctx.save();
    try {
      const ready = !!app?.name, lost = bound && !ready;
      const light = lost ? '#8e8375' : '#ffb64f';
      if (small) {
        rect(x+3,y+8,w-5,3,'#0504069e');
        rect(x+8,y+4,8,5,'#0a0b0e');
        rect(x+9,y+4,6,4,gradient(y+4,y+8,['#131719','#576063','#292c30']));
        rect(x+4,y+8,w-8,2,'#101116');
        rect(x+5,y+8,w-10,.6,'#767573');
      } else {
        rect(l+.5,top+2,span,bottom-top+1,'#00000472');
        for (const i of [l+4,r-8]) {
          rect(i,top-1,4,bottom-top+2,'#0c0d10');
          rect(i+1,top-1,2,.6,'#697077');
          rect(i+1,bottom,2,.5,'#434348');
        }
        rect(l+1,bottom,span-2,5,gradient(bottom,bottom+5,['#e3882930','#de852300']));
      }
      casework(0,'#08090c');
      casework(.6,gradient(top,bottom,clean ?
        ['#969796','#535559','#292a2f','#161921','#434548','#151516'] :
        ['#837a6a','#525253','#39383c','#191b20','#464343','#181815']));
      casework(1.5,'#111217');
      rect(l+2,top+.5,span-4,.4,clean ? '#c3c7c3' : '#b2a185');
      rect(l+2,bottom-1.3,span-4,.55,'#58534d');
      const gx=l+(small?2:3), gy=top+2.5, gw=span-2*(gx-l), gh=bottom-gy-3;
      rect(gx-.65,gy-.6,gw+1.3,gh+1.4,'#040407');
      rect(gx,gy,gw,gh,gradient(gy,gy+gh,lost ?
        ['#101011','#1f1d1b','#0b0b0e'] : ['#130f0c','#2c1c0c','#201408','#130e0b']));
      rect(gx+1,gy,gw-2,.55,'#e1c18d3d');
      rect(gx+.5,gy+.5,.5,gh-1,'#edd4ad1e');
      if (!small) {
        for (const i of [l+1.35,r-2.2]) for (const j of [top+2.3,bottom-3.1]) {
          rect(i-.25,j-.15,1.4,1.35,'#090a0e');
          rect(i,j,.85,.5,'#85817b');
        }
        for (let i=0;i<(wide?9:5);i++) rect(l+4+i*1.6,bottom-2.55,1,.9,'#020204');
        rect(r-8,bottom-2.55,4,.8,light);
      }
      // Never synthesize charts or progress. Render current metadata only. Bound
      // displays whose app has disappeared stay dim until it can be resolved.
      const cx=gx+gw/2, cy=gy+gh/2;
      const text=(value,y,px,ink,left=false) => {
        ctx.font=px+'px VT323, monospace';
        ctx.textBaseline='middle';
        ctx.textAlign=left?'left':'center';
        const s=String(value).replace(/\s+/g,' ').trim().slice(0,96).toUpperCase();
        let shown=s;
        if (ctx.measureText(s).width>gw-3) {
          const chars=Array.from(s);
          while (chars.length && ctx.measureText(chars.join('')+'…').width>gw-3) chars.pop();
          shown=chars.join('')+'…';
        }
        ctx.fillStyle=ink;
        ctx.fillText(shown,left?gx+2:cx,y,gw-3);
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
          text(lines[0],cy-3.3,8,'#ffda92');
          text(lines[1],cy+3.7,8,'#ffda92');
        } else text(name,cy+(detail?-3.6:.25),wide?9:8,ready?'#ffda92':light,!!detail);
        if (detail) text(detail,cy+4,7,'#e6a759',true);
      }
      for (let i=1;i<gh;i+=1.5) rect(gx,gy+i,gw,.25,'#0c080628');
      if (ready && now>0) rect(gx+1,gy+1+((now%5200)/5200)*(gh-2),gw-2,.6,'#ffd37c12');
    } finally { ctx.restore(); }
  }

  function draw(ctx,t,x,y,f,clean,now) {
    let app;
    if (f.appId) app = api.preview(f.appId,f.appCreatedAt);
    paint(ctx,t,x,y,app,!!f.appId,clean,f.still ? 0 : now);
  }
  function drawPreview(ctx,spot,app) {
    if (spot && is(spot.t)) paint(ctx,spot.t,spot.x*TILE,spot.y*TILE,app,!!app,true,0);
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
