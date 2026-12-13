/* A room's equipment is a skin on its outer walls. Project once per geometry.
   The renderer and the pointer use the same source rectangles and attachment points. */
'use strict';
const HullFittings=(()=>{
  const M=typeof RoomFinish!=='undefined'?RoomFinish:require('./roomfinish.js');
  const cache=new WeakMap(),images=[];
  const LEDs=[[456,54],[552,79],[273,40],[350,68],[287,78],[128,65],[503,26],[418,41]];
  const plates=[[255,139,86,43],[66,138,88,44],[370,142,91,44],[233,139,90,42],
    [99,146,83,42],[399,139,93,44],[212,141,89,42],[74,140,86,42]];
  function art(i){
    if(images[i])return images[i];
    if(typeof Image==='undefined')return null;
    const im=images[i]=new Image();
    im.onload=()=>{if(typeof World!=='undefined')World.wakeIn?.()};
    im.src='assets/meridian-'+['shift-crown','shift-ribs','keel'][i]+'.webp';
    return im;
  }
  function shape(slot,key,flip){
    const [kind,,row,lo,hi]=M.parts[key],len=slot.span*12,px=slot.px*12,py=slot.py*12;
    let atlas,sx,sy,sw,sh,w,h,x,y,mirror=!!flip;
    if(kind==='n'){
      atlas=0;sy=row*216;sh=216;
      const short=slot.span<9;
      sx=short?lo:0;sw=short?hi-lo:672;
      w=Math.min(len,sw/3);h=Math.min(72,sh*w/sw*(short?1:1.17));
      x=px-w/2;y=py-26-h;
    }else if(kind==='s'){
      atlas=2;sx=0;sy=row*164;sw=576;sh=164;
      w=Math.min(len,218);h=w*sh/sw;
      x=px-w/2;y=py+35;
    }else{
      const west=slot.edge==='w';
      atlas=1;sx=(west?row:5-row)*84;
      sy=52;sw=84;sh=400;
      h=Math.min(154,len);w=Math.min(28,Math.max(16,h*sw/sh));
      x=west?px-w-1:px+1;y=py-h/2;
      // A reversed side run turns along the wall, keeping its sockets against the hull.
    }
    return {atlas,row,sx,sy,sw,sh,x,y,w,h,mirror};
  }
  function layout(G){
    let plan=cache.get(G);
    if(!plan){
      plan=M.slots(G);
      // Reserve each mount's largest footprint, even when empty. On a concave corner
      // a horizontal and a vertical run can otherwise intersect in the same vacuum.
      const buckets=new Map(), blocked=new Set();
      for(const s of plan.all){
        const a=shape(s,({n:'mast',s:'tanks',w:'pipe',e:'pipe'})[s.edge],false);
        const cells=[];
        for(let x=Math.floor(a.x/192);x<=Math.floor((a.x+a.w)/192);x++)
          for(let y=Math.floor(a.y/192);y<=Math.floor((a.y+a.h)/192);y++)cells.push(x+','+y);
        if(cells.some(k=>buckets.get(k)?.some(b=>a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h))){
          blocked.add(s);continue;
        }
        for(const k of cells){
          if(!buckets.has(k))buckets.set(k,[]);
          buckets.get(k).push(a);
        }
        if(s.part!=='empty')s.art=shape(s,s.part,s.flip);
      }
      if(blocked.size){
        plan.all=plan.all.filter(s=>!blocked.has(s));
        for(const [id,list] of plan.rooms)plan.rooms.set(id,list.filter(s=>!blocked.has(s)));
      }
      cache.set(G,plan);
    }
    return plan;
  }
  function blit(ctx,r,im,now,still){
    const {atlas,row,sx,sy,sw,sh,x,y,w,h,mirror}=r;
    if(mirror){
      ctx.save();
      if(atlas===1){ctx.translate(0,2*y+h);ctx.scale(1,-1)}
      else{ctx.translate(2*x+w,0);ctx.scale(-1,1)}
    }
    ctx.drawImage(im,sx,sy,sw,sh,x,y,w,h);
    if(atlas===0&&!still){
      const led=LEDs[row];
      if(led[0]>=sx&&led[0]<sx+sw&&Math.sin(now*.0029+row*1.38)>.78){
        const a=x+(led[0]-sx)*w/sw,b=y+led[1]*h/sh;
        ctx.fillStyle='#ff613c';ctx.fillRect(a-.92,b-.56,1.84,1.12);
        ctx.fillStyle='#f660343d';ctx.fillRect(a-2,b-1.5,4,3);
      }
    }
    if(mirror){
      ctx.restore();
      // Keep the number plate readable on a flipped rack.
      if(atlas===0&&sw===672){
        const [a,b,c,d]=plates[row];
        ctx.drawImage(im,a,sy+b,c,d,x+(sw-a-c)*w/sw,y+b*h/sh,c*w/sw,d*h/sh);
      }
    }
  }
  function draw(ctx,G,scale,panX,panY,width,height,now,still){
    if(!G?.zoneGrid||!G.ROOM_IDS||!G.idx||!scale)return;
    const plan=layout(G),l=-panX/scale,r=(width-panX)/scale,t=-panY/scale,b=(height-panY)/scale;
    ctx.save();ctx.imageSmoothingEnabled=true;
    for(const slot of plan.all){
      const a=slot.art;
      if(!a||a.x>r||a.y>b||a.x+a.w<l||a.y+a.h<t)continue;
      const im=art(a.atlas);
      if(im?.naturalWidth)blit(ctx,a,im,now,still);
    }
    ctx.restore();
  }
  function thumbnail(cv,key){
    const type=M.parts[key][0],a=shape({span:type==='x'?11:18,px:0,py:0,edge:'w'},key,false),im=art(a.atlas);
    if(!im)return;
    function paint(){
      const ctx=cv.getContext('2d');if(!ctx)return;
      const z=Math.min(cv.width/a.w,cv.height/a.h);
      ctx.drawImage(im,a.sx,a.sy,a.sw,a.sh,(cv.width-a.w*z)/2,(cv.height-a.h*z)/2,a.w*z,a.h*z);
    }
    if(im.naturalWidth)paint();else im.addEventListener?.('load',paint,{once:true});
  }
  return {layout,shape,draw,blit,art,thumbnail};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=HullFittings;
