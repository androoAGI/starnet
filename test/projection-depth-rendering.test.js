'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Canvas=require('@napi-rs/canvas');
const makeCanvas=()=>Canvas.createCanvas(1,1);
async function materials(){
  const allocated=[];
  class Image {constructor(){const c=Canvas.createCanvas(12,12);c.getContext('2d').fillRect(0,0,12,12);Object.defineProperty(c,'src',{set(){queueMicrotask(()=>c.onload());}});return c;}}
  const scope={module:{exports:{}},URLSearchParams,location:{search:'?propSet=projection'},Image,document:{documentElement:{dataset:{}},createElement(){const c=makeCanvas();allocated.push(c);return c;}}};
  vm.runInNewContext(fs.readFileSync('frontend/app/industrialtextures.js','utf8'),scope);
  const api=scope.module.exports;await api.ready;return {api,allocated};
}
(async()=>{
  const {api,allocated}=await materials(),base=Canvas.createCanvas(64,64);let g=api.detailContext(base.getContext('2d'));
  // Subpixel alternating bars expose aliasing; large planes must retain alpha.
  for(let x=8;x<56;x++){g.fillStyle=x%2?'#c0c0c0':'#404040';g.fillRect(x,8,1,48);}
  const target=Canvas.createCanvas(400,400),ctx=target.getContext('2d'),native=ctx.drawImage.bind(ctx);let source;
  ctx.drawImage=(im,...args)=>{source=im;return native(im,...args);};
  ctx.setTransform(1,0,0,1,0,0);assert(api.drawBase(ctx,base));assert.equal(source.width,48,'distant architecture uses a coarser 0.75x plate while props remain independent');
  const first=source;api.drawBase(ctx,base);assert.equal(source,first,'stationary frames reuse the plate');
  const px=ctx.getImageData(0,0,64,64).data;assert.equal(px[3],0,'empty space stays transparent');assert.equal(px[(32*64+32)*4+3],255,'interior remains opaque');
  ctx.setTransform(1.2,0,0,1.2,0,0);api.drawBase(ctx,base);
  assert.equal(source.width,96,'dashboard zoom resolves trim on the 1.5x plate');
  ctx.setTransform(6,0,0,6,0,0);api.drawBase(ctx,base);assert.equal(source.width,384,'close view retains the full authored detail');
  g.fillStyle='#ff0000';g.fillRect(0,0,64,64);ctx.setTransform(1,0,0,1,0,0);api.drawBase(ctx,base);assert.notEqual(source,first,'rebaked pixels invalidate cached reductions');
  const center=ctx.getImageData(32,32,1,1).data;assert(center[0]>240&&center[1]<5,'new pixels survive pyramid rebuild');

  // Execute the real world watchdog against real canvas pixels. Losing only a
  // remaster plate used to evade it because the native bake remained opaque.
  const world=fs.readFileSync('frontend/app/world.js','utf8');
  const watchdog=world.slice(world.indexOf('  let bakeProbe = null;'),world.indexOf('  /* ---------- STAGE CONTEXT LOSS'));
  let rebuilt=0;
  let probeReads=0;
  const lossScope={performance:{now:()=>100},document:{createElement(){const c=makeCanvas(),ctx=c.getContext('2d'),read=ctx.getImageData.bind(ctx);ctx.getImageData=(...args)=>{probeReads++;return read(...args);};return c;}},IndustrialTextures:api,cache:{baseCv:base},cv:null,stageProbeOff:true,bakeDirty:false,console:{warn(){}},
    rebake(){rebuilt++;g.fillStyle='#ff0000';g.fillRect(0,0,64,64);lossScope.recordBakeProbe();}};
  vm.runInNewContext(watchdog+'\nthis.recordBakeProbe=recordBakeProbe;this.blank=bakeWentBlank;this.watch=watchCanvasLoss;this.batch=prepareProbeBatch;this.endBatch=()=>{probeBatch=null;};',lossScope);
  lossScope.recordBakeProbe();assert.equal(lossScope.blank(),false);
  const readsBefore=probeReads;lossScope.batch();
  assert.equal(probeReads-readsBefore,1,'all cached station layers share one pixel readback');
  assert.equal(lossScope.blank(),false);assert.equal(probeReads-readsBefore,1,'watchdog reuses the batch without extra GPU readbacks');lossScope.endBatch();
  const levels=api.baseLayers(base);assert(levels.length>1,'zoom reductions exist');
  const low=levels.at(-1);low.getContext('2d').clearRect(0,0,low.width,low.height);
  assert.equal(base.getContext('2d').getImageData(32,32,1,1).data[3],255,'native bake survives: old watchdog missed this');
  lossScope.batch();
  assert.equal(lossScope.blank(),true,'blank overview plate detected independently');
  lossScope.watch(1000);lossScope.endBatch();assert.equal(rebuilt,0,'LOD loss does not rebuild entire station');assert.equal(lossScope.blank(),false,'recovery replaces damaged zoom chain');
  ctx.clearRect(0,0,400,400);api.drawBase(ctx,base);assert(ctx.getImageData(32,32,1,1).data[3]>0,'recovered station actually renders');
  for(let i=0;i<3;i++){
    // Restore a fresh detail plate as a normal rebake would.
    g=api.detailContext(base.getContext('2d'));g.fillRect(0,0,64,64);lossScope.recordBakeProbe();
    const hi=api.baseLayers(base)[0];hi.getContext('2d').clearRect(0,0,hi.width,hi.height);
    assert.equal(lossScope.blank(),true,'high resolution loss detected');lossScope.watch(1300+i*300);
    assert.equal(lossScope.blank(),false,'repeated losses heal without a success cooldown');
    assert.equal(api.drawBase(ctx,base),false,'lost high detail falls back to intact native bake');
    ctx.clearRect(0,0,400,400);ctx.drawImage(base,0,0);
    assert.equal(ctx.getImageData(32,32,1,1).data[3],255,'native fallback visibly preserves the station');
  }
  assert.equal(rebuilt,0,'detail loss never forces a full station rebake');
  g=api.detailContext(base.getContext('2d'));g.fillRect(0,0,64,64);lossScope.recordBakeProbe();
  base.getContext('2d').clearRect(0,0,64,64);lossScope.watch(2400);
  assert.equal(rebuilt,1,'native bake loss still invokes full recovery');
  // Returned lists cannot mutate cache ownership, and absent/empty plates are safe.
  api.baseLayers(base).length=0;assert(api.baseLayers(base).length>0);
  lossScope.cache.baseCv=Canvas.createCanvas(64,64);api.detailContext(lossScope.cache.baseCv.getContext('2d'));
  lossScope.recordBakeProbe();assert.equal(lossScope.blank(),false,'legitimately empty station does not loop');
  const tile=Canvas.createCanvas(12,12),tg=tile.getContext('2d');
  api.floor(tg,0,0,12,0,0,'plate');assert.equal(tg.getImageData(6,6,1,1).data[3],255);
  for(const c of allocated)c.getContext('2d').clearRect(0,0,c.width,c.height);
  tg.clearRect(0,0,12,12);api.floor(tg,0,0,12,0,0,'plate');
  assert.equal(tg.getImageData(6,6,1,1).data[3],0,'lost material caches would paint an empty rebake');
  api.restoreMaterials();api.floor(tg,0,0,12,0,0,'plate');
  assert.equal(tg.getImageData(6,6,1,1).data[3],255,'original image restores material and derived tint caches');
  // GPU resets can throw during readback. Only a security/taint failure is
  // permanent; a transient read must not blind the floor watchdog forever.
  lossScope.cache.baseCv=base;g=api.detailContext(base.getContext('2d'));g.fillRect(0,0,64,64);lossScope.recordBakeProbe();
  const beforeTransient=rebuilt;
  vm.runInNewContext("sentinelCtx.getImageData=()=>{throw Object.assign(new Error('context lost'),{name:'InvalidStateError'});};",lossScope);
  lossScope.watch(5000);
  assert.equal(rebuilt,beforeTransient+1,'temporary read failure triggers recovery');
  assert.equal(lossScope.blank(),false,'fresh CPU probe can witness the repaired floor');
  base.getContext('2d').clearRect(0,0,64,64);lossScope.watch(5300);
  assert.equal(rebuilt,beforeTransient+2,'a later loss still heals after the temporary read error');
  vm.runInNewContext("sentinelCtx.getImageData=()=>{throw Object.assign(new Error('context lost while baking'),{name:'InvalidStateError'});};",lossScope);
  lossScope.recordBakeProbe();assert.equal(lossScope.blank(),true,'failed initial read remains pending instead of disarming recovery');
  lossScope.watch(5600);assert.equal(lossScope.blank(),false,'probe registration retries after recovery');
  base.getContext('2d').clearRect(0,0,64,64);lossScope.recordBakeProbe();
  assert.equal(lossScope.blank(),true,'blank rebuild of a previously occupied floor is not accepted as empty');
  lossScope.watch(5900);assert.equal(lossScope.blank(),false,'blank rebuild can recover on the next watchdog check');
  const sparse=Canvas.createCanvas(256,256),sparseCtx=sparse.getContext('2d');
  sparseCtx.fillRect(20,20,8,8);sparseCtx.fillRect(212,212,8,8);
  lossScope.cache.baseCv=sparse;lossScope.geo={COLS:16,TILE:16,zoneGrid:Array(256).fill(null)};
  lossScope.geo.zoneGrid[17]='room';lossScope.geo.zoneGrid[221]='room';
  lossScope.recordBakeProbe();const beforeSparse=rebuilt;
  for(const now of [6300,10000,14000])lossScope.watch(now);
  assert.equal(lossScope.blank(),false,'occupied tile witnesses sparse healthy floors that all nine coarse points miss');
  assert.equal(rebuilt,beforeSparse,'healthy sparse floors never trigger recovery or prop reload storms');
  delete lossScope.geo;
  // Browser async path: no GPU readback inside the frame, stale snapshots cannot
  // invalidate a fresh bake, and a stuck encoder retains a bounded backstop.
  let fakeNow=100,closedBitmaps=0;const callbacks=[];
  lossScope.performance.now=()=>fakeNow;
  const originalCreate=lossScope.document.createElement;
  lossScope.document.createElement=()=>{const c=originalCreate();c.toBlob=cb=>{const bytes=c.toBuffer('image/png');callbacks.push(()=>cb(bytes));};return c;};
  lossScope.createImageBitmap=async bytes=>{const im=await Canvas.loadImage(bytes);im.close=()=>closedBitmaps++;return im;};
  vm.runInNewContext('probeAtlas=null;probeAtlasCtx=null;',lossScope);
  lossScope.cache.baseCv=base;g=api.detailContext(base.getContext('2d'));g.fillRect(0,0,64,64);lossScope.recordBakeProbe();
  let count=probeReads;lossScope.batch();assert.equal(probeReads,count,'async snapshot does not synchronously read GPU pixels');
  await callbacks.shift()();assert.equal(closedBitmaps,1,'decoded probe bitmap is released');
  lossScope.batch();assert.equal(lossScope.blank(),false);lossScope.endBatch();
  lossScope.batch();lossScope.recordBakeProbe();count=probeReads;
  await callbacks.shift()();assert.equal(probeReads,count,'stale pre-rebake result is discarded before readback');
  lossScope.batch();count=probeReads;fakeNow+=1100;lossScope.batch();
  assert.equal(probeReads,count+1,'hung async snapshot falls back once instead of disabling recovery');lossScope.endBatch();
  await callbacks.shift()();

  count=probeReads;lossScope.batch();assert.equal(probeReads,count,'late successful encoder resumes asynchronous checks');
  await callbacks.shift()();lossScope.batch();lossScope.endBatch();

  vm.runInNewContext("sentinelCtx.getImageData=()=>{throw Object.assign(new Error('tainted'),{name:'SecurityError'});};",lossScope);
  assert.equal(lossScope.blank(),false,'actual taint is unknowable, not a recovery loop');
  assert.equal(vm.runInNewContext('probeOff',lossScope),true,'only SecurityError permanently disables readback');

  const props=fs.readFileSync('frontend/app/propsprites.js','utf8'),start=props.indexOf('  function contactShadow('),end=props.indexOf('  function projectedShadow(',start);
  assert(start>0&&end>start);
  const scope={document:{createElement:makeCanvas},contactShadows:new WeakMap()};
  vm.runInNewContext(props.slice(start,end)+'\nthis.contact=contactShadow;',scope);
  const mask=Canvas.createCanvas(60,80),m=mask.getContext('2d');m.fillStyle='#000';
  m.fillRect(18,45,24,2); // elevated tabletop must not produce a solid contact slab
  m.fillRect(18,47,2,13);m.fillRect(40,47,2,13);
  const contact=scope.contact(mask,12),a=contact.getContext('2d').getImageData(0,0,contact.width,7).data;
  const alpha=x=>a[(3*contact.width+x)*4+3];
  assert(alpha(20)>200&&alpha(42)>200,'actual feet have contact');assert.equal(alpha(31),0,'open space between legs stays open');
  assert.equal(scope.contact(mask,12),contact,'contact extraction is cached');
  const air=Canvas.createCanvas(60,80);air.getContext('2d').fillRect(16,20,30,20);
  const noContact=scope.contact(air,12).getContext('2d').getImageData(0,0,64,7).data;
  assert(!noContact.some((v,i)=>i%4===3&&v),'raised artwork without feet cannot create floor contact');
  console.log('PASS: overview filtering, close detail, stable alpha, cache invalidation, silhouette foot contact and open leg gaps.');
})().catch(e=>{console.error(e);process.exitCode=1;});
