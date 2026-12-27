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
    { id:STAND, label:'ADAPTIVE DISPLAY', w:5, rise:23, desc:'Place on five clear tiles. Mounts automatically along the back wall.' }
  ].map(c => ({...c, cat:'screens', tier:'functional', h:1, blocks:c.id===STAND, animated:true}));
  const byId = new Map(catalog.map(c => [c.id, c]));
  const is = t => byId.has(t);
  // Use the larger envelope for the catalog and the visible pose for interaction.
  const rise=(t,wall=true)=>t===STAND && !wall ? 21 : byId.get(t)?.rise || 0;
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
    // Aiming a floor stand tests only the five bases under the pointer, including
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
              if (t===STAND) for (const dy of [-2,-1,2]) {
                const nearby=st.propAt?.(i,y+dy);
                if ((nearby && nearby!==ignoreId) || st.beltAt?.(i,y+dy)) d+=5;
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
      if (x<0 || x>=c.w*TILE || y < -rise(p.t,p.wallMounted) || y >= (c.mount ? 8 : 11)) continue;
      if (p.t===STAND) {
        if (p.wallMounted ? y>0 : y>=0 && Math.abs(x-30)>(y<4?9:15)) continue;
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
  function housing(g,c,lost,wall) {
    const w=c.id===STAND?72:c.w*TILE, small=c.w===2, stand=c.id===STAND, h=stand?24:small?14:c.rise+7;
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
    if (stand) {
      // The two mounting positions share one piece of hardware.
      const poly=(points,fill,stroke=dark,line=.28)=>{
        g.beginPath();
        for (let i=0;i<points.length;i+=2) {
          if (i) g.lineTo(points[i],points[i+1]); else g.moveTo(points[i],points[i+1]);
        }
        g.closePath(); g.fillStyle=fill; g.fill();
        if (stroke) { g.lineWidth=line; g.strokeStyle=stroke; g.stroke(); }
      };
      g.save();
      g.translate(w/2,0);
      if (wall) {
        // The wall rail is behind the steel housing. Its two mounting shoes
        // project toward the camera over the upper edge of the display.
        bevel(-35,5,70,26,3,vertical(5,26,'#02081242','#020713be','#04091516'));
        bevel(-33.6,3.3,67.2,24.7,1.7,'#070a12bc');
        bevel(-32,1.05,64,3.6,.75,vertical(1,3.6,'#938778','#484a48','#242931','#0e1218'),dark,.42);
        bevel(-31.5,1.48,63,.26,.11,'#cdbda2');
        bevel(-30.6,2.14,61.2,1.04,.17,'#15181d');
        for(const k of [-1,1]) {
          g.save();g.scale(k,1);
          bevel(18.6,.24,7.2,6.8,.82,steel(18.6,7.2),dark,.39);
          bevel(19.2,.55,6,.74,.22,'#b0956a');
          bevel(20.15,1.62,4.1,4.4,.56,'#2e3338','#16181b');
          stud(22.2,2.5);stud(29.2,2.58);
          bevel(19.2,21.85,6.1,5.1,.65,vertical(21.8,5.2,'#0c1015','#303337','#72675a'),dark,.4);
          stud(22.25,25.9);
          g.restore();
        }
        // A deep stepped top plane, visible from the station's high camera.
        poly([-35.7,9,-31.65,3.63,31.65,3.63,35.7,9,34,22.8,31.7,25.08,-31.7,25.08,-34,22.8],
          vertical(3.5,21.5,'#736d5d','#474a48','#252932','#13161d'),dark,.6);
        poly([-35.35,8.72,-31.46,3.86,31.46,3.86,35.35,8.72],
          vertical(3.85,4.9,'#93826b','#565653','#414548','#66645b','#b19d7e'),dark,.17);
        bevel(-19,4.42,38,2.98,.63,vertical(4.42,3,'#181e25','#373a3b','#131a21'),'#90795e',.21);
        for(let i=-17.6;i<=17.7;i+=1.6) bevel(i,4.77,.82,2.28,.23,'#0c131b');
        for(const k of [-1,1]) {
          g.save();g.scale(k,1);
          poly([23,3.87,30.2,3.87,33.53,8.44,24.75,8.44],vertical(3.9,4.5,'#6a645c','#a59073','#6d685e'),'#22272b');
          bevel(25.5,5.32,4.23,1.13,.34,'#2b2f32');
          stud(21.25,5.83);g.restore();
        }
        // The front slopes back under the overhang. Keep the glass in this
        // same plane and narrow both lower corners equally.
        poly([-35.5,9,-33.7,7.93,33.7,7.93,35.5,9,33.85,23.32,31.65,25.06,-31.65,25.06,-33.85,23.32],
          vertical(7.9,17.2,'#716b5d','#383d41','#343538','#514c44'),dark,.42);
        bevel(-33.1,8.1,66.2,.31,.14,'#dcc295');
        poly([-33.18,10.3,-32.15,9.03,32.15,9.03,33.18,10.3,32,22.23,30.8,23.39,-30.8,23.39,-32,22.23],
          vertical(9,14.39,'#080f18','#131b1e','#85775c'),dark,.26);
        poly([-32.36,10.92,-31.28,9.82,31.28,9.82,32.36,10.92,31.24,21.48,30,22.58,-30,22.58,-31.24,21.48],
          lost?'#17222b':vertical(9.82,12.76,'#04111e','#082e3c','#0b3845','#0a2431'),'#031018',.6);
        if(!lost) {
          poly([-32.1,11.04,-31.14,10.04,2,10.04,-9.4,22.3,-29.77,22.3,-30.98,21.32],
            gradient(-31,10,-5,23,'#b2f5fd18','#8ae4eb0e','#63dee602'),null);
          bevel(-28.6,22.22,57.2,.16,.06,'#53c0c064');
          bevel(-30.5,25.2,61,5.3,1,vertical(25.2,5.3,'#42cbd231','#2daaba00'));
        }
        for (const k of [-1,1]) {
          g.save();g.scale(k,1);
          poly([33.5,8.42,35.2,9.24,33.48,23,31.74,24.54,32.4,22.76],
            vertical(8,16,'#dfac66','#5c4a38','#836242','#c59357'),'#30251e',.22);
          stud(34.09,10.08);stud(32.95,21.72);
          bevel(23.4,23.8,5.8,.82,.25,'#1b1b19');
          bevel(24,24,4.6,.38,.16,'#ffbd6a');
          g.restore();
        }
        g.restore();
        return;
      } else {
        if(!lost) {
          g.save(); g.translate(0,29); g.scale(1,.235);
          const light=g.createRadialGradient(0,0,1,0,0,34);
          light.addColorStop(0,'#41e2ff63');light.addColorStop(.6,'#26cce333');light.addColorStop(1,'#15cff000');
          g.fillStyle=light;g.fillRect(-35,-35,70,70);g.restore();
        }
        bevel(-20,29.5,40,7.4,3,'#08121c85');
        bevel(-17.6,30.2,35.2,6.1,2,vertical(30,6,'#473d33','#211f21','#14151b'),dark,.55);
        poly([-17.65,32.4,-14.1,28,-10,27,10,27,14.1,28,17.65,32.4,15.2,34.6,-15.2,34.6],
          vertical(27,7.6,'#3d3c40','#766c5d','#3f3c3b','#938474'));
        bevel(-14.9,34.55,29.8,.31,.15,'#ddbf90');
        bevel(-11.7,28.2,23.4,5.7,1.7,'#292626','#ab9073',.24);
        poly([-10.2,32.8,-6.9,29,-5.6,22.3,5.6,22.3,6.9,29,10.2,32.8],
          gradient(-10,0,10,0,'#635b52','#c5ad88','#645b50','#423f3d','#353231','#6a6256','#a98d6b','#443e39'),dark,.46);
        poly([-6.5,32.45,-4.9,29,-4.4,23,4.4,23,4.9,29,6.5,32.45],
          vertical(23,9.4,'#15151a','#4e4842','#383537','#73675a'),'#342f2c');
        bevel(-2.75,24,5.5,7.6,.62,vertical(24,7.6,'#161618','#343231','#1b1d20'),dark);
        bevel(-1.62,29.7,3.24,.51,.17,lost?'#434341':'#7af6eb');
        bevel(-11.5,21,23,4.55,1.15,vertical(21,4.5,'#706054','#242122','#5c5144'),dark,.44);
        bevel(-8.4,24.8,16.8,.22,.08,'#c7aa80');
        for (const dir of [-1,1]) stud(dir*13.8,32.35);
      }
      // Shallow pitched top, swept cheeks and recessed glass.
      poly([-35.85,5.2,-31.7,.28,31.7,.28,35.85,5.2,34.9,19.8,31.7,23.9,-31.7,23.9,-34.9,19.8],
        vertical(.25,23.5,'#8c8270','#3a3531','#242325','#171719'),dark,.42);
      poly([-35,4.65,-31.5,.48,31.5,.48,35,4.65],
        vertical(.48,4,'#ac926c','#665c4d','#544b42','#887863'));
      bevel(-19,.82,38,1.77,.48,vertical(.82,1.77,'#211f1d','#453f39','#201d1b'),dark,.12);
      for (let i=-17;i<=17;i+=1.7) bevel(i,1,.59,1.23,.16,'#121316');
      for (const k of [-1,1]) {
        stud(k*28,1.65);
        bevel(k*24-2.1,1.4,4.2,.42,.15,'#36332e');
      }
      poly([-35.75,5.8,-32.9,2.93,32.9,2.93,35.75,5.8,34.55,20.8,31.8,23.44,-31.8,23.44,-34.55,20.8],
        steel(-35,70),dark,.46);
      poly([-35.37,6,-32.7,3.22,32.7,3.22,35.37,6,34.24,20.5,31.68,23.07,-31.68,23.07,-34.24,20.5],
        vertical(3,20,'#645b50','#302f31','#383638','#565049'),'#eaca96',.16);
      bevel(-33.12,3.98,66.24,17.72,1.72,vertical(4,17.7,'#090f15','#172026','#9d8666'),dark,.3);
      bevel(-32.46,4.49,64.92,16.59,1.33,'#040f16',dark);
      bevel(-31.97,4.97,63.94,15.69,1.03,lost?'#192029':
        gradient(-32,4,30,16,'#0b4050','#092a39','#071e2c','#082632'),lost?'#464848':'#277581',.14);
      if(!lost) poly([-31.73,6.1,-30.8,5.21,10,5.21,-5,20.38,-30.8,20.38,-31.73,19.5],
        gradient(-30,5,0,21,'#7cdeed20','#2efaff08','#85eaf400'),null);
      for (const k of [-1,1]) {
        g.save();g.scale(k,1);
        poly([33.32,4,35.37,6,34.24,20.5,32.5,22.2,32.5,20.98,33.35,19.7,33.85,6.41,32.78,5.17],
          vertical(4,18,'#d4ab74','#6c5031','#805f42','#d5a066'),'#241f1d',.21);
        stud(34.5,6.35);stud(33.7,19.52);
        bevel(23.24,21.79,6.6,1.22,.35,'#191b1f','#b49976',.1);
        bevel(23.86,22.08,5.36,.53,.22,'#ffc267');
        g.restore();
      }
      g.restore();
      return;
    }
    if(small) {
      const depth=5.8, foot=h+depth;
      const axis=w/2;
      const left=axis-7.3, post=axis-3.45;
      bevel(left-.65,foot-4.7,15.9,5.05,1.5,'#05081099');
      bevel(left,foot-5,14.6,4.7,1,vertical(foot-5,4.7,'#514941','#353332','#19191a'),dark,.45);
      bevel(left,foot-6,14.6,4.6,1,vertical(foot-6,4.6,'#49443e','#867966','#554f4b','#9e8e79'),dark,.32);
      bevel(left+.45,foot-1.94,13.7,.27,.12,trim);
      bevel(post-1.1,foot-5.6,9.1,3.6,.76,'#282625','#b9a384');
      bevel(post,h-1.6,6.9,depth-1.25,.55,steel(post,6.9),dark,.42);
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

  // A browser can refuse an auxiliary canvas under memory pressure. Keep
  // the actual screen, mounting position and live label on the main canvas.
  function basicCase(ctx,x,y,w,h,stand,wall,small,clean,lost) {
    const rect=(x,y,w,h,ink)=>{ctx.fillStyle=ink;ctx.fillRect(x,y,w,h);};
    const metal=clean?'#978977':'#8292a2';
    if ((stand && !wall) || small) {
      const mid=x+w/2;
      rect(mid-4,y+h-1,8,small?5:10,'#292c31');
      rect(mid-3,y+h,2,small?4:8,metal);
      rect(mid-w/5,y+h+(small?3:7),w*.4,small?2:3,'#42434a');
    }
    rect(x+1,y,w-2,h,'#23272b');
    rect(x,y+2,w,h-4,'#35383c');
    rect(x+2,y+.6,w-4,1,metal);
    rect(x+2,y+2,w-4,h-4,'#0b111b');
    rect(x+3,y+3,w-6,h-6,lost?'#191d21':'#0b3140');
    rect(x+2,y+h-1.55,w-4,.5,metal);
  }

  function paint(ctx,t,x,y,app,bound,wall=false,clean=true) {
    const c=byId.get(t), stand=t===STAND, w=stand?72:c.w*TILE, small=c.w===2, wide=stand || c.w===7;
    const top=stand?0:y-c.rise, bottom=stand?24:y+(small?5:7);
    ctx.save();
    try {
      const ready=!!app?.name, lost=bound && !ready;
      const light=lost?'#928f82':'#70f5ee';
      const height=stand?(wall?32:37):c.rise+(c.mount?8:11), key=t+(lost?':dim':'')+(wall?':mounted':'');
      let layer=housings.get(key);
      if (!layer && typeof document!=='undefined' && ctx.drawImage) {
        const canvas=document.createElement('canvas');
        canvas.width=w*8; canvas.height=height*8;
        const g=canvas.getContext('2d');
        if (g) {
          g.scale(8,8);
          housing(g,c,lost,wall);
          housings.set(key,canvas);
          layer=canvas;
        }
      }
      const lift=rise(t,wall);
      if (!layer && typeof document!=='undefined') {
        basicCase(ctx,x,stand?y-lift:top,c.w*TILE,stand?(wall?22:21):bottom-top,stand,wall,small,clean,lost);
      }
      if (stand) {
        ctx.translate(x,y-lift);
        ctx.scale(c.w*TILE/72,wall ? .84 : 32/37);
        x=0;
      }
      const gx=x+(small?3:4), gy=top+3.4, gw=w-2*(gx-x), gh=bottom-gy-2.8;
      if (layer) {
        ctx.imageSmoothingEnabled=true;
        ctx.imageSmoothingQuality='high';
        ctx.drawImage(layer,x,top,w,height);
      } else if (typeof document==='undefined') {
        ctx.save();
        ctx.translate(x,top);
        housing(ctx,c,lost,wall);
        ctx.restore();
      }
      if (wall) {
        // Match the reduced front height and the projected center of the glass.
        ctx.translate(0,16.2);
        ctx.scale(.95,.855);
        ctx.translate(1.895,-12.8);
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
        ctx.strokeStyle=light; ctx.lineWidth=.9;
        ctx.beginPath();
        ctx.moveTo(p-2.5,cy); ctx.lineTo(p+2.5,cy);
        ctx.moveTo(p,cy-2.5); ctx.lineTo(p,cy+2.5);
        ctx.stroke();
        if (!small) {
          ctx.font='8px VT323, monospace'; ctx.fillStyle=light;
          ctx.textBaseline='middle'; ctx.textAlign='left'; ctx.fillText('APP',p+5,cy+.35);
        }
      } else if (stand && ready) {
        const detail=app.title || (app.count>0 ? app.count+' update'+(app.count===1?'':'s') : '');
        const title=String(app.name).toUpperCase();
        ctx.font='9px VT323, monospace';
        const badge=ctx.measureText(title).width<=45;
        if (badge) {
          ctx.save();
          ctx.translate(x+14,top+12.8);
          ctx.lineWidth=.45;ctx.lineJoin='round';ctx.lineCap='round';ctx.strokeStyle='#83f4ee';
          ctx.beginPath();ctx.moveTo(7.3,-4.9);ctx.lineTo(7.3,4.9);ctx.strokeStyle='#71eae059';ctx.stroke();
          ctx.strokeStyle='#8bfcf0';
          const path=(pts,fill,closed=true)=>{
            ctx.beginPath();ctx.moveTo(pts[0],pts[1]);
            for(let i=2;i<pts.length;i+=2)ctx.lineTo(pts[i],pts[i+1]);
            if(closed)ctx.closePath();
            if(fill){ctx.fillStyle=fill;ctx.fill();}
            ctx.stroke();
          };
          if (/studio/i.test(title)) {
            path([-5,4.7,-3,-1.5,.8,-3.1,3.2,-.6,1.9,3.2],'#11b4bd73');
            path([1.3,-3.7,2.9,-5.3,5.45,-2.65,3.84,-1.1],'#9ef7ec');
            path([-4.8,4.5,-1.1,.9],null,false);
            path([-1.9,.9,-1.1,.1,-.3,.9,-1.1,1.7],'#93f8e9');
            ctx.strokeStyle='#ffd08d';
            path([-5.4,-3.7,-2.7,-3.7],null,false);path([-4.05,-5.05,-4.05,-2.35],null,false);
          } else {
            path([-5,-2,0,-4.7,5,-2,0,.7],'#2fced58c');
            path([-5,.15,0,2.85,5,.15],null,false);
            ctx.strokeStyle='#ffcb80';path([-5,2.4,0,5.1,5,2.4],null,false);
          }
          ctx.restore();
        }
        const left=badge?x+23.25:x+6, limit=x+66.5-left;
        const label=(s,py,size,ink)=>{
          ctx.font=size+'px VT323, monospace';ctx.fillStyle=ink;
          ctx.textAlign='left';ctx.textBaseline='middle';
          const line=String(s).trim().toUpperCase().replace(/\s+/g,' ');
          let chars=Array.from(line).slice(0,96);
          // Allow a small horizontal fit before dropping words at the edge.
          if(ctx.measureText(line).width>limit*1.12) {
            while(chars.length&&ctx.measureText(chars.join('')+'…').width>limit)chars.pop();
            chars.push('…');
          }
          ctx.fillText(chars.join(''),left,top+py,limit);
        };
        label(title,detail?9.32:12.8,detail?9.35:10.2,'#edfffc');
        if(detail)label(detail,16.74,7,'#7deee9');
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
    paint(ctx,t,x,y,app,!!f.appId,f.wallMounted,clean);
  }
  function drawPreview(ctx,spot,app) {
    if (spot && is(spot.t)) paint(ctx,spot.t,spot.x*TILE,spot.y*TILE,app,!!app,spot.wallMounted);
  }
  const api = {
    catalog, is, size, rise, spot, snap, hit, plate, draw, drawPreview,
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
