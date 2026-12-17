/* A room's equipment is a skin on its outer walls. Project once per geometry.
   The renderer and the pointer use the same source rectangles and attachment points. */
'use strict';
const HullFittings=(()=>{
  const M=typeof RoomFinish!=='undefined'?RoomFinish:require('./roomfinish.js');
  const cache=new WeakMap(),images=[];
  const sheets=['shift-crown','shift-ribs','keel','outfit','profiles'];
  // Packed by dev/bake-hull-profiles.mjs. Each size is authored at its own
  // proportions. The last three pixels bed into the edge of the painted hull.
  const profiles=['sensor','exchanger','windows','armor','conduit'];
  function profileFrame(type,tier){
    const sx=tier===1?210:2,sy=profiles.indexOf(type)*100+(tier===2?52:2);
    const sw=[204,380,708][tier];
    const sh=(type==='conduit'?[18,22,24]:[34,46,48])[tier];
    return {atlas:4,sx,sy,sw,sh};
  }
  const plates=[[255,139,86,43],[66,138,88,44],[370,142,91,44],[233,139,90,42],
    [99,146,83,42],[399,139,93,44],[212,141,89,42],[74,140,86,42]];
  function art(i){
    if(images[i])return images[i];
    if(typeof Image==='undefined')return null;
    const im=images[i]=new Image();
    im.onload=()=>{if(typeof World!=='undefined')World.wakeIn?.()};
    im.src='assets/meridian-'+sheets[i]+'.webp';
    return im;
  }
  // Atlas columns face in pairs. The service hatch is drawn in the reverse
  // order to the pressure pipes and radiators. Each run starts at a different
  // height and finishes at the same lower saddle (y=416).
  const ribs={pipe:[0,5],hatch:[4,1],cooling:[2,3]};
  // Match StationBake's silhouette: north wall + crown + lip, and the
  // underside of the padded plate ring. The artwork tucks behind those
  // edges by a fraction of its height, even on a three-tile wall.
  const pad=7,north=30+4+2,south=40+pad,roofReach=62/216;
  // The expansion sheet packs three roof rows, two keel rows and
  // four west/east pairs. They share the original attachment geometry.
  const keelY=3*216,ribY=keelY+2*164;
  function shape(slot,key,flip){
    const [kind,,row,atlas=kind==='n'?0:kind==='x'?1:2]=M.parts[key];
    const len=slot.rail??slot.span*12,px=slot.px*12+(slot.shift||0),py=slot.py*12;
    let sx,sy,sw,sh,w,h,x,y,mirror=!!flip;
    if(kind==='n'){
      sy=row*216;sh=216;
      // Shrink the complete rack on short roofs. Cropping through the base
      // left half number plates and sliced the cables off both ends.
      sx=0;sw=672;w=Math.min(len,216);h=w/3;
      x=px-w/2;y=py-north-w*roofReach;
    }else if(kind==='s'){
      sx=0;sy=(atlas===3?keelY:0)+row*164;sw=576;sh=164;
      w=Math.min(len,216);h=w*sh/sw;
      x=px-w/2;y=py+south-w/18;
    }else{
      const west=slot.edge==='w';
      sw=84;
      if(atlas===3){
        sx=(row*2+(west?0:1))*sw;sy=ribY;sh=336;
      }else{
        const column=ribs[key][west?0:1];
        sx=column*sw;sy=56+24*(column%3);sh=417-sy;
      }
      // Keep the paired connectors flat against the seven-pixel side wall.
      // Scale the complete assembly as a unit, with clearance for both collars.
      h=Math.min(sh/3,len-6);w=h*sw/sh;
      const reach=pad-w*.22;
      x=west?px-reach-w:px+reach;
      y=py-h/2+(slot.rise||0);
    }
    return {kind,atlas,row,sx,sy,sw,sh,x,y,w,h,mirror};
  }
  function occupied(G,x,y){
    return x>=0&&x<G.COLS&&y>=0&&y<G.ROWS&&G.zoneGrid[G.idx(x,y)]!=null;
  }
  function fitRack(G,s){
    const roof=s.edge==='n',first=s.px-s.span/2,end=first+s.span;
    // A return wall at either end of a recess projects past its tile by
    // the thickness of the plate ring. Do not move the saved socket.
    const inset=x=>{
      for(let k=0;k<(roof?13:12);k++){
        if(occupied(G,x,roof?s.py-1-k:s.py+k))return pad;
      }
      return 0;
    };
    const left=inset(first-1),right=inset(end);
    s.shift=(left-right)/2;
    s.rail=s.span*12-left-right;
    // RoomFinish already guarantees eleven clear rows above a roof.
    // In a narrow gap leave three pixels between the antenna and the
    // skirt above it. Scale the complete rack to the remaining headroom.
    if(roof&&s.rail*roofReach>11*12-south-north-3){
      for(let gap=11;gap<=12;gap++){
        for(let x=first;x<end;x++)if(occupied(G,x,s.py-gap-1)){
          s.rail=Math.min(s.rail,(gap*12-south-north-3)/roofReach);
          return;
        }
      }
    }
  }
  // Exposed floor tiles can still be hidden by the neighbour's skirt or
  // raised wall. Fit the rack to the visible straight rail between them.
  // Keep the saved mount coordinates unchanged when a corridor comes and goes.
  function fitRail(G,s){
    const east=s.edge==='e',first=s.py-s.span/2,end=first+s.span;
    const beside=y=>{
      for(let i=0;i<3;i++)if(occupied(G,east?s.px+i:s.px-i-1,y))return true;
      return false;
    };
    // Side walls sit half a wall above the floor. Inset the whole assembly
    // from the two chamfers, even for an upside-down installation.
    let top=first*12-14,bottom=end*12-14;
    for(let y=first-1;y>=first-5;y--){
      if(beside(y)){top=Math.max(top,(y+1)*12+south);break}
    }
    for(let y=end;y<=end+1;y++){
      if(beside(y)){bottom=Math.min(bottom,y*12-north);break}
    }
    s.rail=bottom-top;
    s.rise=(top+bottom)/2-s.py*12;
    if(!s.mount&&s.rail<66)s.part='empty';
    // Retain a 20px manual assembly plus its two three-pixel margins.
    return s.rail>=26;
  }
  // Build one silhouette from the same exposed, collision-checked runs as
  // the editor. Sockets remain independent, including ones behind the trim.
  const isSide=s=>s.edge==='e'||s.edge==='w';
  const axis=s=>isSide(s)?s.px:s.py;
  const along=s=>isSide(s)?s.py:s.px;
  function spanOf(s){
    // fitRack can shorten an individual mast in a narrow gap. The lower
    // continuous roof gets its own height check, independent of mast size.
    const center=along(s)*12+(isSide(s)?s.rise:0);
    const length=isSide(s)?s.rail:s.span*12;
    return [center-length/2,center+length/2];
  }
  function roofType(G,id,finish){
    const wall=G.wallMatOf?.(id),hull=G.hullMatOf?.(id);
    const role=finish.interior&&finish.interior!=='auto'?finish.interior:G.kindOf?.(id);
    if(wall==='viewport')return 'windows';
    if(wall==='pipework')return 'conduit';
    if(wall==='radiator'||wall==='kiln'||hull==='heatsink')return 'exchanger';
    if(hull==='truss'||wall==='hauler')return 'armor';
    switch(role){
      case 'helm':case 'bridge':case 'medical':return 'sensor';
      case 'fabrication':case 'factory':return 'exchanger';
      case 'plain':case 'storage':return 'armor';
      case 'biology':case 'lab':case 'galley':return 'conduit';
      default:return 'windows';
    }
  }
  function profile(G,id,slots,landed){
    const z=G.zones[id],width=z.x2-z.x1+1,height=z.y2-z.y1+1;
    if(width<=M.compactHull.width&&height<=M.compactHull.height)return null;
    const finish=G.finishOf?.(id)||{};
    if(finish.bare||!M.shipExterior(G.hullMatOf?.(id),G.wallMatOf?.(id),landed))return null;
    // Match using the full interval, never the length of one small mounting
    // point. Clipped corners, blocked sockets and room entrances split a run.
    let best=null;
    for(let i=0;i<slots.length;){
      const s=slots[i],side=isSide(s),edge=s.edge,wall=axis(s);
      let [start,end]=spanOf(s);
      let j=i+1;
      for(;j<slots.length;j++){
        const t=slots[j];
        if(t.edge!==edge||axis(t)!==wall)break;
        const [lo,hi]=spanOf(t);
        if(lo!==end)break;
        end=hi;
      }
      const length=end-start;
      // Prefer the roof on broad buildings. On towers, follow the longest
      // exposed side. Use the keel only when it offers much more space.
      const score=length*(side?(height>width*1.5?1:.42):edge==='n'?1:.28);
      if(length>=15*12&&(!best||score>best.score))best={i,j,side,edge,wall,start,end,length,score};
      i=j;
    }
    if(!best)return null;
    const {i,j,side,edge,wall,start,end,length}=best;
    // Only true outside corners get load-bearing shoulder plates. A cut
    // through a doorway or an internal return uses a capped conduit instead.
    let type=edge==='n'?roofType(G,id,finish):'conduit';
    if(type==='armor'&&(start!==z.x1*12||end!==(z.x2+1)*12||wall!==z.y1||slots[i].shift||slots[j-1].shift))type='conduit';
    const armor=type==='armor';
    const target=armor?length-10:Math.min(length-28,length*(side ? .74 : .61)+32);
    const tier=target<278?0:target<508?1:2;
    const frame=profileFrame(type,tier);
    const center=(start+end)/2;
    let reach=side?21:edge==='s'?25:62;
    if(edge==='n'&&target/frame.sw*(frame.sh-3)>46){
      // Eleven rows were cleared by RoomFinish. A taller roof needs up
      // to two more to avoid the lower skirt of a room directly above it.
      for(let gap=11;gap<=12;gap++){
        for(let x=Math.floor(start/12);x<Math.ceil(end/12);x++)if(occupied(G,x,wall-gap-1)){
          reach=Math.min(reach,gap*12-north-south-3);
          break;
        }
      }
    }
    const scale=Math.min(target/frame.sw,reach/(frame.sh-3),1.38);
    const len=armor?target:frame.sw*scale,depth=frame.sh*scale;
    const lo=center-len/2,hi=center+len/2,foot=3*scale;
    // Do not move a replacement to another wall when a user removes it
    // or installs manual equipment. Explicit mounts win only where touched.
    for(let n=i;n<j;n++)if(slots[n].mount){
      const [a,b]=spanOf(slots[n]);
      if(a<hi&&b>lo)return null;
    }
    const anchor=wall*12;
    const outer=edge==='w'?anchor-pad-depth+foot:edge==='e'?anchor+pad-foot:
      edge==='n'?anchor-north-depth+foot:anchor+south-foot;
    return {...frame,id,type,tier,edge,wall,scale,
      x:side?outer:lo,y:side?lo:outer,w:side?depth:len,h:side?len:depth};
  }
  function layout(G){
    // Changing the backdrop leaves geometry intact. Share the plan between
    // Build hit tests and World, rebuilding only when this distinction changes.
    const scene=(typeof Terrain!=='undefined'&&Terrain.getGround?.())||
      (typeof SpaceBG!=='undefined'&&SpaceBG.getBackdrop?.());
    const landed=scene==='forest'||scene==='city'||scene==='ocean';
    let plan=cache.get(G);
    if(!plan||plan.landed!==landed){
      plan=M.slots(G,landed);
      plan.landed=landed;
      // Reserve each mount's largest footprint, even when empty. On a concave corner
      // a horizontal and a vertical run can otherwise intersect in the same vacuum.
      const buckets=new Map(), blocked=new Set();
      const overlap=(a,b)=>a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h;
      function cellsFor(a){
        const cells=[];
        for(let x=Math.floor(a.x/192);x<=Math.floor((a.x+a.w)/192);x++)
          for(let y=Math.floor(a.y/192);y<=Math.floor((a.y+a.h)/192);y++)cells.push(x+','+y);
        return cells;
      }
      function reserve(cells,a){
        for(const k of cells){
          if(!buckets.has(k))buckets.set(k,[]);
          buckets.get(k).push(a);
        }
      }
      for(const s of plan.all){
        const side=s.edge==='w'||s.edge==='e';
        if(side&&!fitRail(G,s)){blocked.add(s);continue}
        if(!side)fitRack(G,s);
        // Whatever the device, a side mount can take the entire rail and
        // reaches at most 29 pixels from the deck. Reserve it for future edits.
        const a=side?{x:s.px*12-(s.edge==='w'?29:0),y:s.py*12+s.rise-s.rail/2,w:29,h:s.rail}
          :shape(s,s.edge==='n'?'mast':'tanks',false);
        const cells=cellsFor(a);
        if(cells.some(k=>buckets.get(k)?.some(b=>overlap(a,b)))){
          blocked.add(s);continue;
        }
        a.active=!!s.mount||s.part!=='empty';
        reserve(cells,a);
        if(s.part!=='empty')s.art=shape(s,s.part,s.flip);
      }
      if(blocked.size){
        plan.all=plan.all.filter(s=>!blocked.has(s));
        for(const [id,list] of plan.rooms)plan.rooms.set(id,list.filter(s=>!blocked.has(s)));
      }
      // The hot path visits only visible artwork, never empty sockets. Reuse
      // the reservation buckets to check neighbouring mounted pieces and any
      // accepted profiles before allowing a second room to share the gap.
      plan.paint=[];
      plan.profiles=new Map();
      for(const s of plan.all)if(s.art)plan.paint.push(s.art);
      for(const [id,list] of plan.rooms){
        const a=profile(G,id,list,landed);
        if(!a)continue;
        const cells=cellsFor(a);
        if(cells.some(k=>buckets.get(k)?.some(b=>b.active&&overlap(a,b))))continue;
        plan.profiles.set(id,a);
        plan.paint.push(a);
        reserve(cells,{...a,active:true});
      }
      cache.set(G,plan);
    }
    return plan;
  }
  function blit(ctx,r,im){
    const {kind,atlas,row,sx,sy,sw,sh,x,y,w,h,mirror}=r;
    if(r.atlas===4){
      // Side runs and underside runs share one authored conduit strip.
      if(r.edge!=='n'){
        const side=isSide(r);
        ctx.save();
        ctx.translate(x+w/2,y+h/2);
        ctx.rotate(r.edge==='w'?-Math.PI/2:side?Math.PI/2:Math.PI);
        const len=side?h:w,depth=side?w:h;
        ctx.drawImage(im,sx,sy,sw,sh,-len/2,-depth/2,len,depth);
        ctx.restore();
      }else if(r.type==='armor'&&w>sw*r.scale+.01){
        // Stretch only the two plain seams when headroom limits the
        // scale. The center lock and both tapered ends keep their aspect.
        const half=sw/2,joint=[44,80,144][r.tier],wing=half-joint;
        const center=joint*r.scale,end=wing*r.scale,gap=w/2-end-center;
        ctx.drawImage(im,sx+wing-3,sy,5,sh,x+end-.5,y,gap+1,h);
        ctx.drawImage(im,sx+sw-wing-2,sy,5,sh,x+w-end-gap-.5,y,gap+1,h);
        ctx.drawImage(im,sx,sy,wing,sh,x,y,end,h);
        ctx.drawImage(im,sx+wing,sy,2*joint,sh,x+w/2-center,y,2*center,h);
        ctx.drawImage(im,sx+sw-wing,sy,wing,sh,x+w-end,y,end,h);
      }else ctx.drawImage(im,sx,sy,sw,sh,x,y,w,h);
      return;
    }
    if(mirror){
      ctx.save();
      if(kind==='x'){ctx.translate(0,2*y+h);ctx.scale(1,-1)}
      else{ctx.translate(2*x+w,0);ctx.scale(-1,1)}
    }
    ctx.drawImage(im,sx,sy,sw,sh,x,y,w,h);
    if(mirror){
      ctx.restore();
      // Keep the number plate readable on a flipped rack.
      if(atlas===0){
        const [a,b,c,d]=plates[row];
        ctx.drawImage(im,a,sy+b,c,d,x+(sw-a-c)*w/sw,y+b*h/sh,c*w/sw,d*h/sh);
      }
    }
  }
  function draw(ctx,G,scale,panX,panY,width,height){
    if(!G?.zoneGrid||!G.ROOM_IDS||!G.idx||!scale)return;
    const plan=layout(G),l=-panX/scale,r=(width-panX)/scale,t=-panY/scale,b=(height-panY)/scale;
    if(!plan.paint.length)return;
    ctx.save();ctx.imageSmoothingEnabled=true;
    for(const a of plan.paint){
      if(a.x>r||a.y>b||a.x+a.w<l||a.y+a.h<t)continue;
      const im=art(a.atlas);
      if(!im?.naturalWidth)continue;
      // High magnification otherwise smears the one-pixel fins and rivets.
      if(a.atlas===4)ctx.imageSmoothingEnabled=a.scale*scale<=1.6;
      blit(ctx,a,im);
    }
    ctx.restore();
  }
  function thumbnail(cv,key){
    const type=M.parts[key][0],a=shape({span:type==='x'?11:18,px:0,py:0,edge:'w'},key,false),im=art(a.atlas);
    if(!im)return;
    function paint(){
      const ctx=cv.getContext('2d');if(!ctx)return;
      // Show the device rather than a hairline at thumbnail scale.
      if(type==='x'){a.sy+=Math.round((a.sh-144)/2);a.sh=144;a.h=a.w*a.sh/a.sw}
      const z=Math.min(cv.width/a.w,cv.height/a.h);
      ctx.drawImage(im,a.sx,a.sy,a.sw,a.sh,(cv.width-a.w*z)/2,(cv.height-a.h*z)/2,a.w*z,a.h*z);
    }
    if(im.naturalWidth)paint();else im.addEventListener?.('load',paint,{once:true});
  }
  return {sheets,profiles,profileFrame,invalidate:G=>cache.delete(G),layout,shape,draw,blit,art,thumbnail};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=HullFittings;
