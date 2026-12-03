/* Authored prop artwork. No catalog, simulation, or orientation ownership.
   Manifest v1: {version:1,props:{id:{views:{s:{image:"id.png",
     sourceWidth,sourceHeight,footprint:{w,h},bounds:{x,y,width,height},
     mode:"static"|"native"|"screen"|"water"|"scanner",nativeLayers:[{polygon:[[x,y],...]}],
     nativeMask:"optional-mask.png",nativeBounds:{x,y,width,height},
     nativeFallbackWhen:["sleeper"]}}}}}.
   Bounds/layers use WORLD pixels relative to the native prop origin (12px/tile).
   Art alpha bounds fit uniformly inside bounds, centered X and at its bottom.
   Mask PNG alpha spans nativeBounds (or bounds); RGB is ignored. Polygon masks
   may extend outside art bounds. Masked casing pixels are removed, then the
   existing native renderer supplies those live pixels, including their OFF state.
   Static mode is an explicit author assertion that the replaced view has no
   internal animation/state. Screen mode animates the NEW art's phosphor and follows
   occupancy without calling the original painter. Native mode is for retained
   legacy drafts only and requires a mask; missing entries/assets,
   custom footprints, classic mode, and unfinished layers retain the native view.
   Source readback happens ONCE at load; frames use small cached canvases only. */
'use strict';
const PropRemaster = (() => {
  // The corrected remaster is the default. Earlier art remains an explicit review choice.
  let draftReview=false,projectionReview=false,lazyProps=false;
  try{
    const query=new URLSearchParams(location.search);
    draftReview=query.get('propReview')==='skins';
    projectionReview=!draftReview&&query.get('textures')!=='classic'&&query.get('propSet')!=='approved';
    const qIdle=query.get('idleRenderer');
    const idleOn=qIdle!=null?(qIdle==='1'||qIdle==='on'):!(typeof localStorage!=='undefined'&&localStorage.getItem('starnet.idleRenderer')==='0');
    lazyProps=idleOn&&typeof document!=='undefined'&&typeof document.getElementById==='function'&&!!document.getElementById('screen-game');
  }catch(_){}
  // Match the camera's 6x close-zoom limit. A 4x staging canvas softened even
  // full-resolution sources before they reached the final CRT pass.
  const ROOT = 'assets/industrial/'+(draftReview?'props-v2/':projectionReview?'projection-correction/':'approved-sheet/'), DENSITY = projectionReview ? 6 : 4, entries = new Map(), catalog = new Map(), failures = [], failedKeys = new Set();
  let revision = 0, pixelBudget = 0, manifestLoaded = false;
  // (16 Mi px, 2026-11-30: the painted work rooms brought the catalog to 450 views, 14.3 Mi px decoded; at 12 Mi the last 57 drew
  // their procedural stand-ins)
  const MAX_PIXELS = 16 * 1024 * 1024;
  let measuredGeometry={};
  const finite = n => typeof n === 'number' && Number.isFinite(n);
  const rectOK = r => r && [r.x,r.y,r.width,r.height].every(finite) &&
    r.width > 0 && r.height > 0 && r.width <= 192 && r.height <= 192 &&
    Math.abs(r.x) <= 192 && Math.abs(r.y) <= 192;
  const fileOK = s => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*\.png$/.test(s);
  const pointOK = p => Array.isArray(p) && p.length === 2 && p.every(finite) && p.every(n => Math.abs(n) <= 384);
  const unitPoint = p => Array.isArray(p)&&p.length===2&&p.every(n=>finite(n)&&n>=0&&n<=1);
  const unitPoly = p => Array.isArray(p)&&p.length>=3&&p.length<=16&&p.every(unitPoint);
  const unitRect = r => r&&[r.x,r.y,r.width,r.height].every(finite)&&r.x>=0&&r.y>=0&&r.width>0&&r.height>0&&r.x+r.width<=1&&r.y+r.height<=1;
  function validate(v) {
    if (!v || !fileOK(v.image) || !Number.isInteger(v.sourceWidth) || !Number.isInteger(v.sourceHeight) ||
        v.sourceWidth < 1 || v.sourceHeight < 1 || v.sourceWidth > 4096 || v.sourceHeight > 4096 ||
        !rectOK(v.bounds) || !v.footprint || ![v.footprint.w,v.footprint.h].every(n => Number.isInteger(n) && n > 0 && n <= 16) ||
        !['static','native','screen','water','scanner','steam','pulse','pool','content','machine','service','approved'].includes(v.mode)) return false;
    if(v.screenPower!=null&&!['occupied','ambient','bound','connected'].includes(v.screenPower))return false;
    if(v.activity!=null&&!['ambient','work','fired'].includes(v.activity))return false;
    if(v.contact!=null&&(!v.contact||![v.contact.x,v.contact.y].every(n=>finite(n)&&n>=0&&n<=1)))return false;
    if (v.exposure != null && (!finite(v.exposure) || v.exposure < .25 || v.exposure > 3)) return false;
    if (v.nativeBounds != null && !rectOK(v.nativeBounds)) return false;
    if (v.nativeMask != null && !fileOK(v.nativeMask)) return false;
    if (v.nativeLayers != null && (!Array.isArray(v.nativeLayers) || v.nativeLayers.length > 32 ||
        v.nativeLayers.some(l => !l || !Array.isArray(l.polygon) || l.polygon.length < 3 ||
          l.polygon.length > 32 || !l.polygon.every(pointOK)))) return false;
    if (v.nativeFallbackWhen != null && (!Array.isArray(v.nativeFallbackWhen) ||
        v.nativeFallbackWhen.some(s => !['sleeper','crates','pins','trophies','journeyStage'].includes(s)))) return false;
    if(v.screenRegions!=null&&(!Array.isArray(v.screenRegions)||v.screenRegions.length>8||v.screenRegions.some(poly=>
      !Array.isArray(poly)||poly.length<3||poly.length>16||poly.some(p=>!Array.isArray(p)||p.length!==2||p.some(n=>!finite(n)||n<0||n>1)))))return false;
    if(['water','scanner','pulse','pool'].includes(v.mode)&&(!v.motion||!unitPoly(v.motion.region)))return false;
    if(v.mode==='water'&&(!Array.isArray(v.motion.bubbleLanes)||v.motion.bubbleLanes.length>4||!v.motion.bubbleLanes.every(unitRect)))return false;
    if(v.mode==='steam'&&(!v.motion||!unitPoint(v.motion.origin)||!finite(v.motion.rise)||v.motion.rise<=0||v.motion.rise>12||v.motion.trigger!=null&&!['ambient','work'].includes(v.motion.trigger)))return false;
    if(v.mode==='pulse'&&(!Array.isArray(v.motion.colour)||v.motion.colour.length!==3||!v.motion.colour.every(n=>finite(n)&&n>=0&&n<=255)||!['work','ambient','fired'].includes(v.motion.trigger)))return false;
    if(v.motion&&v.motion.failureColour!=null&&(!Array.isArray(v.motion.failureColour)||v.motion.failureColour.length!==3||!v.motion.failureColour.every(n=>finite(n)&&n>=0&&n<=255)))return false;
    if(v.foreground!=null&&!unitPoly(v.foreground))return false;
    return v.mode !== 'native' || !!v.nativeMask || !!(v.nativeLayers && v.nativeLayers.length);
  }
  function canvas(w,h) {
    const cv=document.createElement('canvas');cv.width=Math.max(1,Math.ceil(w));cv.height=Math.max(1,Math.ceil(h));
    if(!cv.getContext('2d'))throw Error('canvas unavailable');return cv;
  }
  function image(file) {
    return new Promise((resolve,reject) => {
      const im=new Image();
      im.onload=()=>resolve(im); im.onerror=()=>reject(Error('asset unavailable: '+file)); im.src=ROOT+file;
    });
  }
  function fit(bounds, crop, contact, sourceHeight) {
    const s=Math.min(bounds.width/crop.width,bounds.height/crop.height);
    return {x:bounds.x+(bounds.width-crop.width*s)/2,y:bounds.y+bounds.height-(contact?(contact.y*sourceHeight-(crop.y||0)):crop.height)*s,
      width:crop.width*s,height:crop.height*s};
  }
  // PLAYER-MADE PROPS (userprops.js): a runtime view arrives with its image ALREADY decoded (fetched with the API
  // token and turned into a blob URL — the master token never rides in a URL, and ROOT holds only shipped art).
  // It is held to every manifest rule except the bare-filename one, and only in the plain approved mode.
  const USER_KEY=/^user_[a-z0-9_]{3,60}:[sw]$/;   // south view + the left-facing side view (east = its mirror)
  function runtimeOK(key,v,im){
    return USER_KEY.test(key)&&v&&v.mode==='approved'&&v.effects===false&&!v.contact&&!v.foreground&&!v.nativeLayers&&!v.nativeMask&&!v.screenPower&&!v.activity&&
      validate({...v,image:'runtime.png'})&&im&&im.width===v.sourceWidth&&im.height===v.sourceHeight;
  }
  /* THE CATALOG LOADS WITHOUT A GPU ROUND TRIP PER PROP (2026-11-23, a user: "every time I go on it it doesn't respond for
     like 10 seconds"). prepare() keeps each fitted body's pixels in CPU memory, and read them back from the body's own
     canvas: a synchronous round trip to the GPU for each of the 184 views, 16 ms apiece while the station is drawing its
     first frames. That one line was 2.9 s of the main thread on every open of a 13-agent station. On the first load the
     same picture is painted a second time on CPU-backed canvases (the same crop, fit, density and exposure) and read
     there, which costs under a millisecond; the body the frames draw is painted exactly as before and is never read.
     Anything this cannot do answers null and the body is read back as before: a CPU context that is refused, a view cut
     by a native mask, a source whose crop was measured at load. A REPAIR after graphics loss always reads the body back:
     there the read is the proof that the new body holds pixels, and a blank one must fail and retry. */
  function cpuTwin(im,crop,box,frame,exposure,pw,ph){
    try{
      const make=(w,h)=>{const c=document.createElement('canvas');c.width=Math.max(1,Math.ceil(w));c.height=Math.max(1,Math.ceil(h));const g=c.getContext('2d',{willReadFrequently:true});return g?{c,g}:null;};
      const src=make(crop.width,crop.height),twin=src&&make(pw,ph);if(!twin)return null;
      src.g.imageSmoothingEnabled=false;src.g.drawImage(im,crop.x,crop.y,crop.width,crop.height,0,0,crop.width,crop.height);
      const g=twin.g;g.scale(DENSITY,DENSITY);g.translate(-frame.x,-frame.y);g.imageSmoothingEnabled=true;g.imageSmoothingQuality='high';
      g.filter='brightness('+exposure+')';g.drawImage(src.c,box.x,box.y,box.width,box.height);
      const pixels=g.getImageData(0,0,pw,ph);
      src.c.width=1;src.c.height=1;twin.c.width=1;twin.c.height=1;
      return pixels&&pixels.width===pw&&pixels.height===ph?pixels:null;
    }catch(_){return null;}
  }
  async function prepare(key,v,preloaded,replacing=null,generation=0) {
    try {
      let machineLayers=null;
      if(!(preloaded?runtimeOK(key,v,preloaded):validate(v)))throw Error('invalid manifest view');
      const id=key.split(':')[0];
      if(v.mode==='content'&&(typeof AuthoredPropContent==='undefined'||!AuthoredPropContent.regions[id]))throw Error('authored content unavailable');
      if(v.mode==='service'&&(typeof AuthoredServiceContent==='undefined'||!AuthoredServiceContent.regions[id]))throw Error('authored service content unavailable');
      if(v.mode==='machine'){
        const machine=typeof AuthoredMachineConfig!=='undefined'&&AuthoredMachineConfig.get(id);
        if(!machine||typeof AuthoredPropMotion==='undefined'||machine.motion.sourceWidth!==v.sourceWidth||machine.motion.sourceHeight!==v.sourceHeight)throw Error('authored machine configuration unavailable');
        const layers={};
        for(const [name,file]of Object.entries(machine.layers)){
          if(!fileOK(file))throw Error('invalid machine layer');
          const source=await image(file),scale=Math.min(1,128/Math.max(source.width,source.height));
          const layer=canvas(source.width*scale,source.height*scale),lg=layer.getContext('2d');lg.imageSmoothingQuality='high';lg.drawImage(source,0,0,layer.width,layer.height);layers[name]=layer;
        }
        if(!AuthoredPropMotion.register(id,machine.motion,layers))throw Error('invalid authored mechanism');
        machineLayers=layers;
      }
      const im=preloaded||await image(v.image);
      if(im.width!==v.sourceWidth || im.height!==v.sourceHeight)throw Error('source dimensions differ');
      const view=key.split(':')[1];
      const projectionHandled=projectionReview&&typeof ProjectionPropEffects!=='undefined'&&ProjectionPropEffects.matches(id,view,v);
      const projection=projectionHandled?ProjectionPropEffects.prepare(id,view,im,v):null;
      const measured=measuredGeometry[key],mc=measured&&measured.crop;
      const measuredOK=measured&&measured.image===v.image&&measured.width===im.width&&measured.height===im.height&&mc&&
        [mc.x,mc.y,mc.width,mc.height].every(Number.isInteger)&&mc.x>=0&&mc.y>=0&&mc.width>0&&mc.height>0&&mc.x+mc.width<=im.width&&mc.y+mc.height<=im.height;
      let crop,scan,rgba;
      if(measuredOK)crop={...mc};
      else {
        scan=canvas(im.width,im.height);const sg=scan.getContext('2d');sg.drawImage(im,0,0);
        rgba=sg.getImageData(0,0,im.width,im.height).data;
        let l=im.width,t=im.height,r=-1,b=-1;
        for(let i=3;i<rgba.length;i+=4)if(rgba[i]){const p=(i-3)/4,x=p%im.width,y=Math.floor(p/im.width);l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y);}
        if(r<l)throw Error('empty source');crop={x:l,y:t,width:r-l+1,height:b-t+1};
      }
      const box=fit(v.bounds,crop,v.contact,v.sourceHeight);
      // Isolate the measured alpha rectangle before scaling. Sampling outside a
      // drawImage source crop can pull transparent padding into its edge pixels.
      const cropped=canvas(crop.width,crop.height),cg=cropped.getContext('2d');
      // Integer 1:1 staging cannot blend outside the alpha crop. Downscale only
      // afterward, from this isolated canvas, preserving the same sampling edge.
      if(measuredOK){cg.imageSmoothingEnabled=false;cg.drawImage(im,crop.x,crop.y,crop.width,crop.height,0,0,crop.width,crop.height);}
      else {const ci=cg.createImageData(crop.width,crop.height);
        for(let row=0;row<crop.height;row++)ci.data.set(rgba.subarray(((crop.y+row)*im.width+crop.x)*4,((crop.y+row)*im.width+crop.x+crop.width)*4),row*crop.width*4);
        cg.putImageData(ci,0,0);}
      // Release full-resolution staging storage as soon as the cropped source
      // exists. A full catalog must not retain every decode until a later GC.
      rgba=null;if(scan){scan.width=1;scan.height=1;}im.onload=null;im.onerror=null;
      const frame={...v.bounds},regions=v.nativeLayers||[],nb=v.nativeBounds||v.bounds;
      const include=(x,y)=>{const right=Math.max(frame.x+frame.width,x),bottom=Math.max(frame.y+frame.height,y);
        frame.x=Math.min(frame.x,x);frame.y=Math.min(frame.y,y);frame.width=right-frame.x;frame.height=bottom-frame.y;};
      if(v.contact){include(box.x,box.y);include(box.x+box.width,box.y+box.height);}
      if(projectionHandled){
        const extent=ProjectionPropEffects.frameBounds(id,view);
        if(extent){const px=u=>box.x+(u*v.sourceWidth-crop.x)/crop.width*box.width,py=u=>box.y+(u*v.sourceHeight-crop.y)/crop.height*box.height;
          include(px(extent.x),py(extent.y));include(px(extent.x+extent.width),py(extent.y+extent.height));}
      }
      if(v.mode==='native'){
        for(const region of regions)for(const p of region.polygon)include(p[0],p[1]);
        if(v.nativeMask){include(nb.x,nb.y);include(nb.x+nb.width,nb.y+nb.height);}
      }
      if(v.mode==='steam')include(box.x+v.motion.origin[0]*box.width,box.y+v.motion.origin[1]*box.height-v.motion.rise);
      if(frame.width>256||frame.height>256)throw Error('layer bounds too large');
      const pw=Math.ceil(frame.width*DENSITY),ph=Math.ceil(frame.height*DENSITY);
      const cost=pw*ph*((projectionHandled?1:v.mode==='native'?3:v.mode==='screen'||v.screenPower?10:v.mode==='pool'?49:['water','scanner','steam','pulse'].includes(v.mode)?13:['content','machine','service'].includes(v.mode)?2:1)+(v.foreground?1:0)+(!projectionHandled&&v.activity?2:0))+(projection?.image?projection.width*projection.height:0);
      if(pixelBudget-(replacing?.cost||0)+cost>MAX_PIXELS)throw Error('decoded prop budget exceeded');
      const body=canvas(pw,ph),g=body.getContext('2d');
      g.scale(DENSITY,DENSITY);g.translate(-frame.x,-frame.y);
      g.imageSmoothingEnabled=true;g.imageSmoothingQuality='high';
      g.filter='brightness('+(v.exposure||1)+')';
      g.drawImage(cropped,box.x,box.y,box.width,box.height);
      cropped.width=1;cropped.height=1;
      g.filter='none';
      let mask=null,live=null;
      if(v.mode==='native'){
        mask=canvas(pw,ph);const mg=mask.getContext('2d');
        mg.scale(DENSITY,DENSITY);mg.translate(-frame.x,-frame.y);mg.fillStyle='#fff';
        for(const region of regions){mg.beginPath();region.polygon.forEach((p,i)=>i?mg.lineTo(...p):mg.moveTo(...p));mg.closePath();mg.fill();}
        if(v.nativeMask){const mi=await image(v.nativeMask);mg.drawImage(mi,nb.x,nb.y,nb.width,nb.height);}
        g.setTransform(1,0,0,1,0,0);g.globalCompositeOperation='destination-out';g.drawImage(mask,0,0);
        live=canvas(pw,ph);
      }
      // Concurrent image decodes may finish between the initial budget check
      // and mask decode, so enforce the shared bound again at the commit point.
      if(pixelBudget-(replacing?.cost||0)+cost>MAX_PIXELS)throw Error('decoded prop budget exceeded');
      const twinPixels=!replacing&&measuredOK&&v.mode!=='native'?cpuTwin(im,crop,box,frame,v.exposure||1,pw,ph):null;   // first load only (cpuTwin)
      const screen=!projectionHandled&&(v.mode==='screen'||v.screenPower)?authoredScreen(body,v.screenRegions,box,frame,twinPixels):null;
      const approved= !projectionHandled&&v.mode==='approved'&&v.effects!==false&&typeof ApprovedSheetEffects!=='undefined'&&ApprovedSheetEffects.ids.includes(id)
        ?ApprovedSheetEffects.prepare(id,im,{sourceWidth:v.sourceWidth,sourceHeight:v.sourceHeight,crop}):null;
      const indicators=!projectionHandled&&v.activity?authoredIndicators(body):null;
      const motion=!projectionHandled&&['water','scanner','steam','pulse','pool'].includes(v.mode)?authoredMotion(body,v,box,frame):null;
      let foreground=null;
      if(v.foreground){
        foreground=canvas(pw,ph);const fg=foreground.getContext('2d');fg.beginPath();
        v.foreground.forEach((p,i)=>{const x=(box.x-frame.x+p[0]*box.width)*DENSITY,y=(box.y-frame.y+p[1]*box.height)*DENSITY;i?fg.lineTo(x,y):fg.moveTo(x,y);});
        fg.closePath();fg.clip();fg.drawImage(body,0,0);
      }
      const composed=['content','machine','service'].includes(v.mode)?canvas(pw,ph):null;
      let projectionEmitter=null;
      if(projectionHandled){const emitter=ProjectionPropEffects.classify(id,view).effects.find(e=>['screen','connector','lamp'].includes(e.kind));
        if(emitter){const cx=emitter.region.reduce((n,p)=>n+p[0],0)/emitter.region.length,cy=emitter.region.reduce((n,p)=>n+p[1],0)/emitter.region.length;
          projectionEmitter={x:box.x+(cx*v.sourceWidth-crop.x)/crop.width*box.width,y:box.y+(cy*v.sourceHeight-crop.y)/crop.height*box.height};}}
      const entry={spec:v,body,mask,live,screen,motion,foreground,composed,approved,indicators,projectionHandled,projection,projectionEmitter,frame,box,crop,lost:false,
        cost,runtimeSource:preloaded||null,generation:0,retryAt:0};
      // One byte per prepared pixel; pointer picking never reads a canvas in-frame.
      // Keep the small fitted body in CPU memory, not the full source image. A
      // GPU reset must not change a known authored prop into the legacy drawing.
      // This shares the existing one-time picking readback and is bounded by
      // MAX_PIXELS (at most 64 MiB, including the whole catalog's fitted bodies).
      entry.recoveryPixels=twinPixels||body.getContext('2d').getImageData(0,0,pw,ph);
      entry.foregroundPixels=foreground?foreground.getContext('2d').getImageData(0,0,pw,ph):null;
      entry.offPixels=screen?screen.off.getContext('2d').getImageData(0,0,pw,ph):null;
      const pickPixels=entry.recoveryPixels.data;
      entry.pickAlpha=new Uint8Array(pw*ph);
      for(let i=0;i<entry.pickAlpha.length;i++)entry.pickAlpha[i]=pickPixels[i*4+3];
      if(!entry.pickAlpha.some(a=>a>0))throw Error('authored body unavailable after canvas loss');
      // A resized runtime prop or a second reset can supersede an in-flight
      // decode. Never publish its stale pixels or charge its budget twice.
      if(replacing&&(entries.get(key)!==replacing||replacing.generation!==generation))return false;
      for(const plane of [body,mask,live,foreground,composed,screen&&screen.off,projection&&projection.image,approved&&approved.image,...(motion||[]),...(indicators||[]),...Object.values(machineLayers||{})])
        watchPlane(key,entry,plane);
      pixelBudget+=cost-(replacing?.cost||0);entries.set(key,entry);revision++;
      return true;
    }catch(e){failedKeys.add(key);const reason=String(e.message||e);if(!failures.some(f=>f.view===key&&f.reason===reason))failures.push({view:key,reason});}
    return false;
  }
  const repairQueue=new Set(),repairing=new Set(),repairWaiters=[];
  let repairNotice=false;
  function watchPlane(key,entry,plane){
    if(plane&&plane.addEventListener)plane.addEventListener('contextlost',ev=>{
      ev.preventDefault?.();
      if(entries.get(key)===entry)loseEntry(key,entry);
    },{once:true});
  }
  function loseEntry(key,entry){
    entry.lost=true;entry.generation++;entry.retryAt=0;entry.recoveryBody=entry.recoveryForeground=entry.recoveryOff=entry.recoveryComposed=null;
    repairQueue.add(key);pumpRepairs();
  }
  function queueRepair(key,entry){
    if(entry.lost&&performance.now()>=entry.retryAt&&!repairing.has(key)){repairQueue.add(key);pumpRepairs();}
  }
  function pumpRepairs(){
    for(const key of repairQueue){
      if(repairing.size>=4)break;
      if(repairing.has(key))continue;
      repairQueue.delete(key);
      const old=entries.get(key);if(!old||!old.lost)continue;
      repairing.add(key);const generation=old.generation;
      prepare(key,old.spec,old.runtimeSource,old,generation).then(ok=>{
        if(ok)repairNotice=true;
        else if(entries.get(key)===old&&old.generation===generation)old.retryAt=performance.now()+3000;
      }).finally(()=>{
        repairing.delete(key);pumpRepairs();
      });
    }
    if(repairing.size||repairQueue.size)return;
    if(repairNotice){
      repairNotice=false;
      // Silhouette, picking and lighting consumers must stop using pre-loss
      // canvas caches too. One notification per bounded repair batch.
      try{if(typeof PropSprites!=='undefined'&&PropSprites.userArtChanged)PropSprites.userArtChanged();}catch(_){}
      try{if(typeof window!=='undefined'&&typeof CustomEvent!=='undefined')window.dispatchEvent(new CustomEvent('starnet:prop-art-ready',{detail:{revision}}));}catch(_){}
    }
    while(repairWaiters.length)repairWaiters.shift()();
  }
  function restore(){
    // Queue everything before starting: global loss also covers platforms that
    // silently discard pixels without dispatching individual canvas events.
    for(const [key,entry]of entries){
      if(entry.lost)continue; // repeated global signals share the in-flight repair
      entry.lost=true;entry.generation++;entry.retryAt=0;entry.recoveryBody=entry.recoveryForeground=entry.recoveryOff=entry.recoveryComposed=null;repairQueue.add(key);
    }
    pumpRepairs();return whenRecovered();
  }
  function whenRecovered(){return repairing.size||repairQueue.size?new Promise(resolve=>repairWaiters.push(resolve)):Promise.resolve();}
  function recoveryBody(key,entry,foreground=false){
    queueRepair(key,entry);
    const field=foreground==='off'?'recoveryOff':foreground?'recoveryForeground':'recoveryBody';
    if(!entry[field]){
      if(performance.now()<(entry.bodyRetryAt||0))return null;
      try{
        const pixels=foreground==='off'?entry.offPixels:foreground?entry.foregroundPixels:entry.recoveryPixels;if(!pixels)return null;
        const c=document.createElement('canvas');c.width=pixels.width;c.height=pixels.height;
        // CPU-backed during recovery: this copy must survive a still-resetting GPU.
        const g=c.getContext('2d',{willReadFrequently:true});if(!g)throw Error('recovery canvas unavailable');
        g.putImageData(pixels,0,0);entry[field]=c;watchPlane(key,entry,c);
      }catch(_){entry.bodyRetryAt=performance.now()+3000;return null;}
    }
    return entry[field];
  }
  function recoveryComposition(key,entry,body){
    if(performance.now()<(entry.composedRetryAt||0))return null;
    try{
      let c=entry.recoveryComposed;
      if(!c){c=document.createElement('canvas');c.width=body.width;c.height=body.height;}
      const g=c.getContext('2d',{willReadFrequently:true});
      if(!g||g.isContextLost?.())throw Error('recovery composition unavailable');
      if(!entry.recoveryComposed){entry.recoveryComposed=c;watchPlane(key,entry,c);}
      return {canvas:c,ctx:g};
    }catch(_){entry.recoveryComposed=null;entry.composedRetryAt=performance.now()+3000;return null;}
  }
  // Complete new display art: no original sprite is drawn beneath or over it.
  // Power follows physical occupancy; motion modifies only authored cyan phosphor.
  function authoredScreen(body,regions,box,frame,pixels){
    const w=body.width,h=body.height,src=pixels||body.getContext('2d').getImageData(0,0,w,h),off=canvas(w,h),g=off.getContext('2d');
    let glass=null;
    if(regions&&regions.length){
      const cv=canvas(w,h),cg=cv.getContext('2d');cg.fillStyle='#fff';
      for(const poly of regions){cg.beginPath();poly.forEach((p,i)=>{const x=(box.x-frame.x+p[0]*box.width)*DENSITY,y=(box.y-frame.y+p[1]*box.height)*DENSITY;i?cg.lineTo(x,y):cg.moveTo(x,y);});cg.closePath();cg.fill();}
      glass=cg.getImageData(0,0,w,h).data;
    }
    const dim=g.createImageData(w,h);dim.data.set(src.data);const phosphor=new Uint8Array(w*h);let sx=0,sy=0,total=0;
    for(let p=0;p<w*h;p++){
      const i=p*4,r=src.data[i],gb=Math.min(src.data[i+1],src.data[i+2]),cyan=gb-r;
      if(src.data[i+3]<160)continue;
      const isCyan=cyan>=8&&r<=gb*.8;
      if(!isCyan&&!(glass&&glass[i+3]>=160))continue;
      dim.data[i]=Math.min(12,r*.2+3);dim.data[i+1]=Math.min(20,src.data[i+1]*.055+7);dim.data[i+2]=Math.min(22,src.data[i+2]*.06+8);
      if(!isCyan)continue; // turn off white plot marks too; the moving beam stays cyan
      phosphor[p]=Math.min(255,cyan*2);
      sx+=(p%w+.5)*cyan;sy+=(Math.floor(p/w)+.5)*cyan;total+=cyan;
    }
    g.putImageData(dim,0,0);return{off,phosphor,frames:new Map(),w,h,centroid:total?{x:sx/total/DENSITY,y:sy/total/DENSITY}:null};
  }
  function screenBeam(s,phase){
    if(s.frames.has(phase))return s.frames.get(phase);
    const cv=canvas(s.w,s.h),g=cv.getContext('2d'),p=g.createImageData(s.w,s.h);
    for(let n=0;n<s.phosphor.length;n++)if(s.phosphor[n]){
      const y=Math.floor(n/s.w)/s.h,beam=Math.max(0,1-Math.abs(y-phase/7)/.18),i=n*4;
      p.data[i]=115;p.data[i+1]=235;p.data[i+2]=244;p.data[i+3]=Math.round(s.phosphor[n]/255*beam*110);
    }
    g.putImageData(p,0,0);s.frames.set(phase,cv);return cv;
  }
  // Motion is authored in the new sprite's source coordinates. Water stays
  // decorative; the reader receives an explicit real-belt occupancy flag.
  // All frames are built once, with no legacy sprite fragments or frame readback.
  function authoredMotion(body,v,box,frame){
    const X=n=>(box.x-frame.x+n*box.width)*DENSITY,Y=n=>(box.y-frame.y+n*box.height)*DENSITY;
    const frames=v.mode==='pool'?48:12;
    return Array.from({length:frames},(_,phase)=>{
      const cv=canvas(body.width,body.height),g=cv.getContext('2d'),u=phase/frames;
      if(v.mode==='steam'){
        const x=X(v.motion.origin[0]),y=Y(v.motion.origin[1]),rise=v.motion.rise*DENSITY;
        g.strokeStyle='rgba(218,224,214,'+(.10+.10*Math.sin(u*Math.PI))+')';g.lineWidth=DENSITY*.22;
        g.beginPath();g.moveTo(x,y);g.bezierCurveTo(x+DENSITY*Math.sin(u*6.28),y-rise*.35,x-DENSITY*Math.cos(u*6.28),y-rise*.7,x,y-rise);g.stroke();return cv;
      }
      g.save();g.beginPath();v.motion.region.forEach((p,i)=>i?g.lineTo(X(p[0]),Y(p[1])):g.moveTo(X(p[0]),Y(p[1])));g.closePath();g.clip();
      if(v.mode==='pulse'){
        g.fillStyle='rgba('+v.motion.colour.join(',')+','+(.04+.18*Math.pow(Math.sin(u*Math.PI),2))+')';g.fillRect(0,0,body.width,body.height);
      }else if(v.mode==='pool'){
        const balls=[[.27+.34*(1-Math.cos(u*Math.PI*2))*.5,.29,'#e0d3af'],[.69,.22,'#a25d30'],[.72,.30,'#357b6d'],[.68,.39,'#9b3840']];
        for(const [x,y,colour]of balls){const cx=X(x),cy=Y(y),radius=DENSITY*.62;g.fillStyle='#121915';g.beginPath();g.ellipse(cx+DENSITY*.16,cy+DENSITY*.25,radius,radius*.65,0,0,Math.PI*2);g.fill();
          const sphere=g.createRadialGradient(cx-radius*.3,cy-radius*.4,0,cx,cy,radius);sphere.addColorStop(0,'#f2e4c3');sphere.addColorStop(.3,colour);sphere.addColorStop(1,'#252724');g.fillStyle=sphere;g.beginPath();g.arc(cx,cy,radius,0,Math.PI*2);g.fill();}
      }else if(v.mode==='scanner'){
        const xs=v.motion.region.map(p=>X(p[0])),ys=v.motion.region.map(p=>Y(p[1]));
        const left=Math.min(...xs),top=Math.min(...ys),width=Math.max(...xs)-left,height=Math.max(...ys)-top;
        g.fillStyle='rgba(207,157,249,.48)';g.fillRect(left+u*width,top,Math.max(1,DENSITY*.32),height);
      }else{
        g.strokeStyle='rgba(157,236,225,.20)';g.lineWidth=DENSITY*.16;
        for(let n=0;n<5;n++){
          const yy=.61+n*.023+Math.sin(u*Math.PI*2+n)*.014;
          g.beginPath();g.moveTo(X(.13),Y(yy));g.bezierCurveTo(X(.32),Y(yy+.025),X(.51),Y(yy-.025),X(.73),Y(yy));g.stroke();
        }
      }
      g.restore();
      if(v.mode==='water')for(const [laneIndex,lane]of v.motion.bubbleLanes.entries()){
        g.save();g.beginPath();g.rect(X(lane.x),Y(lane.y),lane.width*box.width*DENSITY,lane.height*box.height*DENSITY);g.clip();
        for(let n=0;n<3;n++){
          const progress=(u+n/3+laneIndex*.17)%1,cx=X(lane.x+lane.width*(.3+.35*Math.sin(n*2+u*4))),cy=Y(lane.y+lane.height*(1-progress));
          const radius=DENSITY*(.18+n*.055);g.strokeStyle='rgba(181,242,236,'+(.24+.4*Math.sin(progress*Math.PI))+')';g.lineWidth=DENSITY*.12;
          g.beginPath();g.arc(cx,cy,radius,0,Math.PI*2);g.stroke();
        }g.restore();
      }
      g.globalCompositeOperation='destination-in';g.drawImage(body,0,0);return cv;
    });
  }
  function authoredIndicators(body){
    const src=body.getContext('2d').getImageData(0,0,body.width,body.height).data;
    return [[239,194,103],[222,85,68]].map(colour=>{const cv=canvas(body.width,body.height),g=cv.getContext('2d'),p=g.createImageData(body.width,body.height);
      for(let i=0;i<src.length;i+=4){const hi=Math.max(src[i],src[i+1],src[i+2]),lo=Math.min(src[i],src[i+1],src[i+2]);if(src[i+3]<180||hi<110||hi-lo<32)continue;
        p.data[i]=colour[0];p.data[i+1]=colour[1];p.data[i+2]=colour[2];p.data[i+3]=Math.min(100,hi-lo);}
      g.putImageData(p,0,0);return cv;});
  }
  const demandQueue=new Set(),demandActive=new Set(),demandWaiters=[],pendingDemandKeys=new Set();
  let demandNotice=false;
  function stampDataset(){
    if(typeof document!=='undefined'&&document.documentElement){
      document.documentElement.dataset.propRasterViews=String(entries.size);
      document.documentElement.dataset.propRasterFailures=String(failures.length);
      document.documentElement.dataset.propRasterDensity=String(DENSITY);
      document.documentElement.dataset.propRasterPixels=String(pixelBudget);
    }
  }
  function pumpDemand(){
    for(const key of demandQueue){
      if(demandActive.size>=4)break;
      if(demandActive.has(key))continue;
      demandQueue.delete(key);
      if(entries.has(key)||failedKeys.has(key))continue;
      const spec=catalog.get(key);if(!spec)continue;
      demandActive.add(key);
      prepare(key,spec).then(ok=>{if(ok)demandNotice=true;}).finally(()=>{
        demandActive.delete(key);pumpDemand();
      });
    }
    if(demandActive.size||demandQueue.size)return;
    if(demandNotice){
      demandNotice=false;stampDataset();
      try{if(typeof PropSprites!=='undefined'&&PropSprites.userArtChanged)PropSprites.userArtChanged();}catch(_){}
      try{if(typeof window!=='undefined'&&typeof CustomEvent!=='undefined')window.dispatchEvent(new CustomEvent('starnet:prop-art-ready',{detail:{revision}}));}catch(_){}
    }
    while(demandWaiters.length)demandWaiters.shift()();
  }
  function whenDemandIdle(){return demandActive.size||demandQueue.size?new Promise(resolve=>demandWaiters.push(resolve)):Promise.resolve();}
  function ensureKey(key){
    if(entries.has(key)||demandActive.has(key)||demandQueue.has(key)||failedKeys.has(key))return false;
    if(!manifestLoaded){pendingDemandKeys.add(key);return true;}
    if(!catalog.has(key))return false;
    demandQueue.add(key);pumpDemand();return true;
  }
  function ensure(id,view){
    if(!id)return false;
    let queued=false;
    if(view){
      if(ensureKey(id+':'+view))queued=true;
      if(view==='e'&&ensureKey(id+':w'))queued=true;
      if(view==='w'&&ensureKey(id+':e'))queued=true;
    }else{for(const v of ['s','w','n','e'])if(ensureKey(id+':'+v))queued=true;}
    return queued;
  }
  function ensureProps(props){
    if(!Array.isArray(props))return Promise.resolve();
    for(const p of props){
      if(!p)continue;
      const id=typeof p==='string'?p:(p.artId||p.t||p.id);
      if(!id)continue;
      const view=typeof p==='object'&&p.r!=null?['s','w','n','e'][(p.r|0)&3]:null;
      ensure(id,view);
      if(view&&view!=='s')ensure(id,'s');
    }
    return whenDemandIdle();
  }
  function preloadAll(){
    for(const key of catalog.keys())ensureKey(key);
    return whenDemandIdle();
  }
  function remasterOn(){
    return typeof IndustrialTextures!=='undefined' && typeof IndustrialTextures.isRemaster==='function' && IndustrialTextures.isRemaster();
  }
  function enabled(id,view='s'){
    if(!remasterOn())return false;
    const key=id+':'+view;
    if(entries.has(key))return true;
    if(lazyProps)ensureKey(key);
    return false;
  }
  /* STILL READOUT (world.js STILL VERDICT, 2026-10-21): when the LAST draw that returned true next changes on its own clock,
     read back by PropSprites with lastChange(), allocation-free. The clock is state.now. `now` while it MOVES (an authored
     content/machine/service layer — unknown motion is motion), the next phase edge of a STEPPED layer (the occupied screen
     beam every 350 ms, a motion strip's next frame), whatever ApprovedSheetEffects / ProjectionPropEffects report for their
     overlays, and Infinity for static art, alpha-only indicator glow and a frozen (still) draw. A native layer painted
     through drawNative is the caller's to judge (it owns that clock). */
  let changeAt=Infinity;
  const stepAt=(t,step)=>{if(t>0){const at=(Math.floor(t/step)+1)*step;if(at<changeAt)changeAt=at;}};
  function draw(ctx,id,view,x,y,w,h,state,drawNative) {
    changeAt=Infinity;
    if(!enabled(id,view))return false;
    const e=entries.get(id+':'+view),v=e.spec;
    // A saved custom box is already a native geometry contract, not permission to squash.
    if(w!==v.footprint.w*12||h!==v.footprint.h*12||
      (v.nativeFallbackWhen||[]).some(k=>state&&state[k]))return false;
    const f=e.frame;
    const body=e.lost?recoveryBody(id+':'+view,e):e.body;
    if(!body)return true; // known authored art never routes a graphics outage to legacy art
    const composition=e.composed?(e.lost?recoveryComposition(id+':'+view,e,body):{canvas:e.composed,ctx:e.composed.getContext('2d')}):null;
    // Composition is optional during a reset. If even the CPU surface cannot be
    // allocated, the normal body path below keeps the retained authored pixels.
    if(composition){
      const {canvas:composed,ctx:g}=composition;g.save();
      try{
        g.setTransform(1,0,0,1,0,0);g.globalAlpha=1;g.globalCompositeOperation='source-over';g.clearRect(0,0,composed.width,composed.height);g.drawImage(body,0,0);
        g.scale(DENSITY,DENSITY);g.translate(-f.x,-f.y);
        if(v.mode==='content')AuthoredPropContent.draw(g,id,{...e.box,crop:e.crop},state||{});
        if(v.mode==='machine'&&!e.lost)AuthoredPropMotion.draw(g,id,{...e.box,crop:e.crop},state||{});
        if(v.mode==='service')AuthoredServiceContent.draw(g,id,{...e.box,crop:e.crop},state||{});
        const ct=Math.max(0,Number(state&&state.now)||0);
        if(ct>0&&(v.mode==='content'||v.mode==='machine'&&!e.lost||v.mode==='service'&&!(state&&state.still)))changeAt=ct;
      }finally{g.restore();}
      ctx.save();try{ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(composed,x+f.x,y+f.y,composed.width/DENSITY,composed.height/DENSITY);}finally{ctx.restore();}
      return true;
    }
    if(e.live&&!e.lost){
      const g=e.live.getContext('2d');g.save();
      try{
        g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,e.live.width,e.live.height);
        g.globalAlpha=1;g.globalCompositeOperation='source-over';g.imageSmoothingEnabled=false;
        g.scale(DENSITY,DENSITY);g.translate(-x-f.x,-y-f.y);
        drawNative(g);
        g.setTransform(1,0,0,1,0,0);g.globalAlpha=1;g.globalCompositeOperation='destination-in';g.drawImage(e.mask,0,0);
      }finally{g.restore();}
    }
    ctx.save();
    try{
      ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
      const baseAlpha=ctx.globalAlpha;
      const occupied=v.screenPower==='ambient'?true:v.screenPower==='connected'?!!state?.live:v.screenPower==='bound'?!!state?.bound&&state.state==='online':state&&typeof state.occupied==='boolean'?state.occupied:!!(state&&state.work);
      const paint=e.screen&&!occupied?(e.lost?recoveryBody(id+':'+view,e,'off'):e.screen.off):body;
      if(paint)ctx.drawImage(paint,x+f.x,y+f.y,e.body.width/DENSITY,e.body.height/DENSITY);
      if(e.live&&!e.lost)ctx.drawImage(e.live,x+f.x,y+f.y,e.live.width/DENSITY,e.live.height/DENSITY);
      if(e.screen&&!e.lost&&occupied&&!(state&&state.still)){
        const phase=Math.floor((Math.max(0,Number(state&&state.now)||0)%2800)/350);stepAt(Math.max(0,Number(state&&state.now)||0),350);
        ctx.globalCompositeOperation='source-atop';
        ctx.globalAlpha *= .65 + .2 * Math.max(0,Math.min(1,Number(state&&state.heat)||0));
        const beam=screenBeam(e.screen,phase);
        if(!e.screen.watched)e.screen.watched=new WeakSet();
        if(!e.screen.watched.has(beam)){e.screen.watched.add(beam);watchPlane(id+':'+view,e,beam);}
        ctx.drawImage(beam,x+f.x,y+f.y,e.body.width/DENSITY,e.body.height/DENSITY);
      }
      const fired=v.mode==='pulse'&&v.motion.trigger==='fired';
      const active=fired?!!(state&&state.fired):v.mode==='scanner'?!!(state&&state.scanning):v.mode==='pool'||['pulse','steam'].includes(v.mode)&&v.motion.trigger==='work'?!!(state&&state.work):true;
      const moving=!(state&&state.still)&&active;
      if(e.motion&&!e.lost&&(moving||v.mode==='pool'||fired&&active)){
        const period=v.mode==='scanner'?900:4800,phase=moving?Math.floor((Math.max(0,Number(state&&state.now)||0)%period)/period*e.motion.length):fired?6:0;
        if(moving)stepAt(Math.max(0,Number(state&&state.now)||0),period/e.motion.length);
        ctx.globalCompositeOperation=v.mode==='steam'?'source-over':'source-atop';
        if(fired&&state.bad&&v.motion.failureColour){
          ctx.fillStyle='rgba('+v.motion.failureColour.join(',')+',.48)';ctx.beginPath();
          v.motion.region.forEach((p,i)=>{const px=x+e.box.x+p[0]*e.box.width,py=y+e.box.y+p[1]*e.box.height;i?ctx.lineTo(px,py):ctx.moveTo(px,py);});ctx.closePath();ctx.fill();
        }else ctx.drawImage(e.motion[phase],x+f.x,y+f.y,e.body.width/DENSITY,e.body.height/DENSITY);
      }
      if(v.mode==='approved'){
        ctx.globalCompositeOperation='source-over';ctx.globalAlpha=baseAlpha;
        if(e.approved&&typeof ApprovedSheetEffects!=='undefined'){ApprovedSheetEffects.draw(ctx,id,{x:x+e.box.x,y:y+e.box.y,width:e.box.width,height:e.box.height,crop:e.crop,sourceWidth:v.sourceWidth,sourceHeight:v.sourceHeight},{...state,prepared:e.lost?null:e.approved});
          if(ApprovedSheetEffects.lastChange)changeAt=Math.min(changeAt,ApprovedSheetEffects.lastChange());}
        approvedState(ctx,id,e,x,y,state||{});
      }
      if(e.projectionHandled){ctx.globalAlpha=baseAlpha;ctx.globalCompositeOperation='source-over';
        ProjectionPropEffects.draw(ctx,id,view,{x:x+e.box.x,y:y+e.box.y,width:e.box.width,height:e.box.height,crop:e.crop,sourceWidth:v.sourceWidth,sourceHeight:v.sourceHeight},state||{},e.lost?null:e.projection);
        if(ProjectionPropEffects.lastChange)changeAt=Math.min(changeAt,ProjectionPropEffects.lastChange());}
    }finally{ctx.restore();}
    return true;
  }
  function approvedState(ctx,id,e,x,y,state){
    // Small real-state marks sit below the source artwork. These are readable
    // telemetry, never invented inventory or replacement geometry in the PNG.
    let label=null;
    if(id==='outbox'&&state.crates>0)label=String(state.crates)+' pending';
    if(id==='missionboard'&&state.pins>0)label=String(state.pins)+' quests';
    if(id==='trophycase'&&state.trophies>0)label=String(state.trophies)+' earned';
    if(id==='airlock'&&state.door)label=String(state.door).slice(0,16);
    // 8 world px, the size of every other world tag (NO FEED, AWAITING APPROVAL): at 3px "1 pending" was ~5px on screen (walk 10-14 #14).
    // At that size it is wider than a 2-tile OUTBOX: state.tagRoom (its room to the hull's outer face, from world.js) keeps it out of space.
    if(label){ctx.font="8px 'VT323','Courier New',monospace";ctx.textAlign='center';ctx.textBaseline='top';ctx.fillStyle='#cbb985';
      let cx=x+e.spec.footprint.w*6;const r=state.tagRoom,tw=r?ctx.measureText(label).width:0;
      if(r&&tw<=r.w)cx=Math.max(r.x+tw/2,Math.min(r.x+r.w-tw/2,cx));
      ctx.fillText(label,cx,y+e.box.y+e.box.height+1);}
    const trigger=e.spec.activity,amount=trigger==='fired'?Math.max(0,Math.min(1,+state.fired||0)):trigger==='work'&&state.work?1:trigger==='ambient'?.3:0;
    if(amount&&!e.lost&&!e.approved&&e.indicators){ctx.globalAlpha*=amount*(state.still?.45:.35+.15*Math.sin((+state.now||0)/280));ctx.drawImage(e.indicators[state.bad?1:0],x+e.frame.x,y+e.frame.y,e.body.width/DENSITY,e.body.height/DENSITY);}
  }
  const ready=(async()=>{
    if(typeof document==='undefined'||typeof Image==='undefined'||typeof fetch!=='function')return;
    try{
      // Classic avoids all optional asset traffic and remains independently runnable.
      if(typeof location!=='undefined' && new URLSearchParams(location.search||'').get('textures')==='classic')return;
      const response=await fetch(ROOT+'manifest.json');if(!response.ok)throw Error('manifest unavailable');
      const manifest=await response.json();
      if(!manifest||manifest.version!==1||!manifest.props||typeof manifest.props!=='object')throw Error('invalid manifest');
      if(projectionReview)try{const geometry=await fetch(ROOT+'runtime-geometry.json');if(geometry.ok){const data=await geometry.json();if(data.version===1&&data.views)measuredGeometry=data.views;}}catch(_){} // older packs retain measured-at-load fallback
      const queue=[];
      for(const [id,p]of Object.entries(manifest.props)){
        if(!/^[A-Za-z0-9_]+$/.test(id)||!p||!p.views)continue;
        for(const [view,v]of Object.entries(p.views))if(['s','n','e','w'].includes(view)){const k=id+':'+view;catalog.set(k,v);queue.push([k,v]);}
      }
      if(queue.length>640)throw Error('too many authored views');
      manifestLoaded=true;
      let bootQueue=queue;
      if(lazyProps){
        // In the main app shell, prepare only starter + saved/placed station props at boot; all other catalog views load on demand.
        const wanted=new Set(['desk','chair','outbox','inbox','missionboard','couch','terminal','console','plant','coffee','bookshelf','workbench','stool','bed','locker','table','airlock']);
        for(const k of pendingDemandKeys)wanted.add(k.split(':')[0]);
        try{
          const raw=typeof localStorage!=='undefined'?(localStorage.getItem('starnet.save')||''):'';
          if(raw){let m;const re=/"t"\s*:\s*"([a-z0-9_]+)"/gi;while((m=re.exec(raw)))wanted.add(m[1]);}
        }catch(_){}
        try{
          const doc=typeof World!=='undefined'&&World.stationDoc&&World.stationDoc();
          if(doc&&Array.isArray(doc.props))for(const p of doc.props)if(p&&p.t)wanted.add(p.t);
        }catch(_){}
        bootQueue=queue.filter(([k])=>{const [id,view]=k.split(':');return pendingDemandKeys.has(k)||(wanted.has(id)&&view==='s');});
        pendingDemandKeys.clear();
      }
      let next=0;
      await Promise.all(Array.from({length:Math.min(4,bootQueue.length)},async()=>{while(next<bootQueue.length){const task=bootQueue[next++];await prepare(...task);}}));
      stampDataset();
      if(lazyProps&&pendingDemandKeys.size){for(const k of pendingDemandKeys)ensureKey(k);pendingDemandKeys.clear();}
    }catch(e){failures.push({view:'manifest',reason:String(e.message||e)});}
  })();
  function emitter(id,view='s',w,h){
    const e=enabled(id,view)&&entries.get(id+':'+view),p=e&&e.screen&&e.screen.centroid;
    if(e&&((w!=null&&w!==e.spec.footprint.w*12)||(h!=null&&h!==e.spec.footprint.h*12)))return null;
    if(e?.projectionEmitter)return {...e.projectionEmitter};
    return p?{x:e.frame.x+p.x,y:e.frame.y+p.y}:null;
  }
  function screenEmission(id,view='s',w,h,state={}){
    const e=enabled(id,view)&&entries.get(id+':'+view);
    if(!e||!e.projectionHandled||w!==e.spec.footprint.w*12||h!==e.spec.footprint.h*12)return null;
    const p=ProjectionPropEffects.screenEmission(id,view,state);if(!p)return null;
    return {...p,screenEmission:true,x:e.box.x+(p.x*e.spec.sourceWidth-e.crop.x)/e.crop.width*e.box.width,
      y:e.box.y+(p.y*e.spec.sourceHeight-e.crop.y)/e.crop.height*e.box.height};
  }
  function drawForeground(ctx,id,view,x,y,w,h,mirror=false){
    const e=enabled(id,view)&&entries.get(id+':'+view);
    if(!e||!e.foreground||w!==e.spec.footprint.w*12||h!==e.spec.footprint.h*12)return false;
    const foreground=e.lost?recoveryBody(id+':'+view,e,true):e.foreground;if(!foreground)return false;
    ctx.save();try{ctx.translate(x,y);if(mirror){ctx.translate(w,0);ctx.scale(-1,1);}ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
      ctx.drawImage(foreground,e.frame.x,e.frame.y,e.body.width/DENSITY,e.body.height/DENSITY);
    }finally{ctx.restore();}return true;
  }
  function viewGeometry(id,view='s'){
    const e=enabled(id,view)&&entries.get(id+':'+view);
    return !e?null:{box:{...e.box},crop:{...e.crop},spec:{...e.spec},surfaceSupport:e.spec.surfaceSupport};
  }
  function hitTest(id,view,x,y,w,h){
    const e=enabled(id,view)&&entries.get(id+':'+view);
    if(!e||w!==e.spec.footprint.w*12||h!==e.spec.footprint.h*12)return null;
    const px=Math.floor((x-e.frame.x)*DENSITY),py=Math.floor((y-e.frame.y)*DENSITY);
    return px>=0&&py>=0&&px<e.body.width&&py<e.body.height&&e.pickAlpha[py*e.body.width+px]>=24;
  }
  let runtimeViews=0;
  // Register one player-made view after boot. Resolves true when the art is prepared and drawable.
  async function registerRuntime(id,v,im,view='s',replace=false){
    if(view!=='s'&&view!=='w')return false;
    const key=String(id)+':'+view;
    if(entries.has(key)&&!replace)return true;
    if(entries.has(key)){   // a resized made prop: drop the old plane and its share of the pixel budget
      const old=entries.get(key);pixelBudget=Math.max(0,pixelBudget-old.cost);
      entries.delete(key);runtimeViews=Math.max(0,runtimeViews-1);
    }
    if(runtimeViews>=400){failures.push({view:key,reason:'too many player-made props'});return false;}
    runtimeViews++;
    await prepare(key,v,im);
    return entries.has(key);
  }
  return Object.freeze({ready,enabled,draw,ensure,ensureProps,preloadAll,whenDemandIdle,lastChange:()=>changeAt,registerRuntime,restore,whenRecovered,drawForeground,emitter,screenEmission,viewGeometry,hitTest,isProjection:()=>projectionReview,revision:()=>revision,
    status:()=>({views:Array.from(entries.keys()),catalog:catalog.size,lazyProps,failures:failures.slice(),pixels:pixelBudget,lost:[...entries.values()].filter(e=>e.lost).length,recovering:repairing.size+repairQueue.size,
      recoveryBytes:[...entries.values()].reduce((n,e)=>n+e.recoveryPixels.data.byteLength+(e.foregroundPixels?.data.byteLength||0)+(e.offPixels?.data.byteLength||0),0)}),
    // Pure contracts exposed for deterministic headless geometry validation.
    validate,fit});
})();
if(typeof module!=='undefined'&&module.exports)module.exports=PropRemaster;
