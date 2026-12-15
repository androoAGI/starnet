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
  // A standing crew member measures ~18.5 world px. These limits include the
  // visible depth of the worktop. Tall cabinets and multi-row machines have
  // more headroom than a seated keyboard. Keep seat-specific profiles distinct.
  const heightLimit = new Map();
  for (const [height, names] of [
    [12.5, 'chair:n'],
    [14, 'guitar lavalamp plasmaglobe'],
    [16, 'bedside_drawer equipment_case gigs_amp gigs_partsbin'],
    [18, 'tool_cart reagent_cart'],
    [19, 'operator_terminal vitals_console flight_recorder'],
    [20, 'desk desk2 console consoleL engineer_console tech_desk writer_desk transmitter_console reactor_console crew_desk microscope_desk research_desk supervisor_desk nurse_desk study_desk scan_station admin_desk proof_desk news_proof_desk senior_desk standing_desk hwtest_desk df_desk analyst_desk inertial_gyro scanner_cart'],
    [22, 'pilot_station helm_console copilot_console arcade_rocket arcade_racer parts_bench electronics_bench valve_bench potting_bench water_cooler card_catalog_tall'],
    [23, 'pinball oxygen_stand'],
    [24, 'industrial_servicecab filing_tower tube_amp reagent_cabinet blood_analyzer vitals_tower tool_carousel belljar_cart incubator'],
    [25, 'duty_console_w duty_console_e desk2:e regulator_console extraction_console arcade2 power_cabinet parts_shelf crystal_cabinet spares_shelf case_rack shower_pod herb_rack olive_lounge_chair writing_bureau'],
    [26, 'plant_bookcase display_cabinet comms_uplink armoured_cabinet cooling_tower receiver_cabinet tool_locker_pair slim_locker locker_pair dev_locker sample_fridge linen_cabinet pharmacy_cabinet crockery_cupboard coldstore_door bread_oven quarters_lockerbank'],
    [28, 'chem_fridge die_rack fume_hood rinse_sink diag_scanner patch_rack robot_arm punchbag punchbag_r o2_scrubber'],
    [29, 'telemetry_console_w telemetry_console_e'],
    [30, 'server_cab_w server_cab_e pump_cabinet hydraulic_press'],
    [34, 'cnc_mill grow_rack_cart'],
    [42, 'server_closet solvent_cabinets'],
    [57, 'range_island'],
  ]) for (const key of names.split(' ')) heightLimit.set(key,height);

  // Common clearance rules for solid neighbours on the deck.
  // Keep the contact line and aspect ratio. Use the same fitted rectangle
  // for the painted body, picking, surface support, masks and recovery.
  const deckInset={
    transceiver_rack:.22,industrial_planter:.24,tallplant:.16,
    pinball:.23,quarters_vending:.23,helmet_locker:.2,cable_reel:.18,
    atmo_analyzer:.12,vat:.18,inspect_bench:.8,jig_table:.8,
    longtable:.15,couch:.05,tool_chest:.35
  };
  function crewBounds(id,view,bounds,crop,span) {
    if(closeUp){
      if(view==='s' && (id==='recliner_r'||id==='recliner')){
        // Pull both cushions back from the tabletop, leaving a knee gap.
        const dx=id==='recliner_r'?-5.4:5.4;
        return {...bounds,x:bounds.x+dx};
      }
      const inset=view==='s'?deckInset[id]:id==='loungetable'?.26:undefined;
      if(Number.isFinite(inset))bounds={...bounds,x:inset,width:span-2*inset};
    }
    const cap=heightLimit.get(view==='s'?id:id+':'+view);
    if(!cap)return bounds;
    const h=Math.min(bounds.height,bounds.width*crop.height/crop.width);
    if(h<=cap)return bounds;
    // A side desk works from its inner edge. Shrinking around its centre
    // would leave an empty gap between the keyboard and the sitter.
    const ratio=cap/h, width=bounds.width*ratio, height=bounds.height*ratio;
    const side=/^(duty|telemetry)_console_([we])$/.exec(id);
    let x=bounds.x+(bounds.width-width)*.5, y=bounds.y+bounds.height-height;
    if(side){
      // Reach in from the end of the worktop. The curved wraparound has
      // its controls in the middle row, the angled desk in the near row.
      const left=side[2]==='w', wrap=side[1]==='telemetry';
      const reach=wrap ? 5 : closeUp ? .38 : 2.5;
      x=left ? bounds.x+bounds.width-width+reach : bounds.x-reach;
      if(wrap)y-=(bounds.height-height)*.67;
    } else if(id==='desk2' && view==='e')x=bounds.x;
    return {x,y,width,height};
  }

  // Distance from floor to the top of the seat back, for the body mask.
  function deskBackRise(){
    if(!projectionReview || !remasterOn())return 0;
    const chair=entries.get('chair:n')?.box;
    return chair ? 12-chair.y : 0;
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
  // Source coordinates on the projection sheets, after crop and fit. These
  // are physical decorations. A patch jack is not an agent's status light.
  const inserts = {
    vent_cassette:{fans:[[80,103,27]]},
    cooling_tower:{fans:[[60,117,28],[60,195,28]]},
    patch_rack:{jacks:[79,100,121,149,170,192,219,240,291]},
    engineer_console:{glass:[[81,30,160,70]]},
    helm_console:{glass:[[115,43,116,63]]},
    reactor_console:{glass:[[72,30,77,45],[210,30,77,45]]},
    microscope_desk:{glass:[[356,135,67,52]]},
    nurse_desk:{glass:[[277,82,83,49]]}
  };
  function paintGlass(c,spec,phase){
      for(const [x,y,w,h] of spec.glass||[]) {
        c.fillStyle='#60e6fe34'; c.fillRect(x+3,y+4,w-6,h-8);
        c.fillStyle='#95edffb8'; c.fillRect(x+5,y+h*(.2+phase*.24),w-10,3);
        c.fillStyle='#ceffffbc'; c.fillRect(x+7,y+h*.74,Math.floor(w*(.15+phase*.1)),4);
      }
  }
  function prepareInsert(e, spec) {
    const {body,frame,box,crop}=e;
    const frames=[];
    for(let phase=0;phase<3;phase++) {
      const cv=canvas(body.width,body.height), c=cv.getContext('2d');
      c.drawImage(body,0,0);
      c.globalCompositeOperation='source-atop';
      c.scale(DENSITY,DENSITY); c.translate(box.x-frame.x,box.y-frame.y);
      c.scale(box.width/crop.width,box.height/crop.height); c.translate(-crop.x,-crop.y);
      for(const [x,y,r] of spec.fans||[]) {
        c.save(); c.translate(x,y); c.scale(r,r);
        c.rotate(phase*Math.PI/6);
        for(let i=0;i<4;i++) {
          c.rotate(Math.PI/2);
          c.beginPath(); c.moveTo(.3,-.14); c.lineTo(.76,-.46); c.lineTo(.91,-.18);
          c.lineTo(.87,.12); c.lineTo(.39,.18); c.closePath();
          c.fillStyle=i===0?'#a2d4e5c4':'#729bb8ae'; c.fill();
          c.fillStyle='#d8eaf391'; c.fillRect(.52,.055,.34,.06);
        }
        c.restore();
        // Retain the fixed diagonal guard across a tower's impeller.
        if(spec.fans.length>1) {
          c.save();c.translate(x,y);c.rotate(Math.PI/4);
          c.fillStyle='#1e3448da';c.fillRect(-r,-2,2*r,4);c.fillRect(-2,-r,4,2*r);
          c.fillStyle='#93a4b1';c.fillRect(-r,-2,2*r,1);c.fillRect(-2,-r,1,2*r);c.restore();
        }
      }
      if(spec.jacks) spec.jacks.forEach((y,i)=>{
        if((i+phase)%3===0){c.fillStyle='#6ce3ef73';c.fillRect(82,y-7,16,14);
          c.fillStyle='#c1ffff';c.fillRect(86,y-3,8,6);}
      });
      if(spec.glass)paintGlass(c,spec,phase);
      frames.push(cv);
    }
    return {frames,work:!!spec.glass,period:spec.jacks?720:spec.fans?240:480};
  }

  // Set the painted equipment against the dark V1 deck once, at its fitted
  // resolution. This is also the image restored after a lost canvas.
  // Leave functional colour, the floor markings and alternate art sets alone.
  const uncoated = /^(?:intake|outbox|bay|filter|merger|splitter|joiner|loop|vault|fabricator|floor_.+|decal_.+|rug(?:_.+)?|.+_rug|deck_light|arc_floorlight|steamvent|cablerun|hazardpad|viewport|.+_viewport|observation_slit|industrial_floorvent|industrial_cabletray|bridge_deckperimeter)$/;
  const instrument = /(?:helm|pilot|rack|transceiver|radar|telemetry|console|cabinet|cab_|server|flight|tactical|operator|engineer|panel|amplifier|recorder|control|gyro|monitor|computer|readout|_desk|_bench|_station|analyzer|receiver|_pump|chassis|relay|_cart|_mill|weld|robot|turbine|housing|feeder|press|tool_|loader|_chest|_stand|oxygen|_core)/;
  const organic = /(?:wood|book|paper|flower|plant|grow_|lettuce|brassica|citrus|palm|monstera|herb|tree|chair|stool|couch|recliner|aquarium|cushion|blanket|cot|pillow|beanbag|wingback|bed|sofa|carpet|fishtank)/;
  // Fit the original utility family in the retained body, once on load or
  // recovery. Work in the artwork's coordinate space, never the tile margin
  // or steam extent. RGB only: holes, worn paint and pick masks stay intact.
  const vents = new Set(['floor_grate','floor_grille','floor_vent_sq','industrial_floorvent','steamvent']);
  const markings = new Set(['decal_wrench','decal_gear','decal_medcross','decal_power','decal_arrow']);
  const serviceParts = new Set([...vents,...markings,'arc_floorlight','floor_hatch','industrial_cabletray','cablerun',
    'hazardpad','bridge_deckperimeter','arc_ladder','generator','cable_reel','control_pedestal','monitor_stand','desk_monitor',
    'toolbox','crate','goldcrate','boxes','research_papers','gas_cylinders','vial_rack','parts_shelf','specimen_shelf',
    'tool_chest','speaker','coffee','bookstack','radio']);
  function serviceFinish(id,pixels,box,frame) {
    const {width,height,data}=pixels;
    const left=(box.x-frame.x)*DENSITY,top=(box.y-frame.y)*DENSITY;
    const w=box.width*DENSITY,h=box.height*DENSITY;
    const edge=0x16212b, steel=0x536472, lip=0xabb2aa, ochre=0xd58a38, bone=0xe1c598;
    // Work in hundredths of this particular face. Every stroke is clipped
    // to the original alpha and snaps to the prepared texel grid.
    function plate(x,y,a,b,colour) {
      const l=Math.max(0,Math.round(left+w*x/100)),t=Math.max(0,Math.round(top+h*y/100));
      const r=Math.min(width,Math.round(left+w*(x+a)/100)),d=Math.min(height,Math.round(top+h*(y+b)/100));
      for(let j=t;j<d;j++)for(let i=l;i<r;i++){
        const p=4*(j*width+i);if(!data[p+3])continue;
        data[p]=colour>>16;data[p+1]=(colour>>8)&255;data[p+2]=colour&255;
      }
    }
    // Perforated inspection tag, with a folded lip and a dark punched slot.
    function tag(x,y,a,b,c=bone){
      plate(x,y+1,a,b+1,edge);plate(x,y,a,b,c);plate(x+a*.14,y+b*.26,a*.36,b*.45,0x624e35);
      plate(x+a*.72,y,b*.24*h/w,b,0x9a6434);
    }
    function rib(x,y,a,b,c=steel){
      plate(x,y,a,b,edge);plate(x,y,a,b*.70,c);plate(x,y,a,b*.2,lip);
    }
    // Stable fine pitting derived from the texel, never from the frame.
    function paint(shader){
      for(let j=Math.max(0,Math.floor(top));j<Math.min(height,top+h);j++){
        const y=(j+.5-top)/h;
        for(let i=Math.max(0,Math.floor(left));i<Math.min(width,left+w);i++){
          const p=4*(j*width+i);if(!data[p+3])continue;
          const x=(i+.5-left)/w;
          const seed=Math.imul(i*137+j*1171+37,0x45d9f3b);
          const grit=((seed^(seed>>>11))&15)-7;
          const r=data[p],g=data[p+1],b=data[p+2];
          shader(x,y,r,g,b,grit,p);
        }
      }
    }
    const rgb=(p,r,g,b)=>{data[p]=r;data[p+1]=g;data[p+2]=b;};
    if(id==='arc_floorlight'){
      // The original four fasteners stay in the outer collar. Two recessed
      // amber lenses share a metal bridge. Cooler metal catches the deck key.
      paint((x,y,r,g,b,n,p)=>{
        const u=x-.5,v=y-.5,d=u*u+v*v;
        if(d>.119){
          const key=(.52-y)*22+n*.32;
          if(r<g+12)rgb(p,r*.91+key,g+key+4,b+key+10);
          return;
        }
        const dx=Math.abs(u),dy=Math.abs(v);
        const rim=Math.max(dx-.305,dy-.221,dx+dy-.444,d*1.5-.15);
        if(rim>.015){const s=26+(v>0?24:0)+n;rgb(p,s+13,s+9,s+4);return;}
        if(rim>0||dy<.023){rgb(p,106+n,57+n,19);return;}
        const heat=1-Math.min(1,Math.max(dx*3.29,Math.abs(dy-.113)*9.5));
        const glint=dy>.15&&dy<.18&&v<0?25:0;
        rgb(p,250+heat*15+n*.6,146+heat*73+n*.52+glint,23+heat*96+glint);
      });
    }else if(vents.has(id)){
      const square=id==='floor_vent_sq',tall=id==='floor_grate',hot=id==='steamvent';
      paint((x,y,r,g,b,n,p)=>{
        const value=(r+g*2+b)*.25, border=Math.min(x,1-x)*w<4||Math.min(y,1-y)*h<4;
        const key=1.1-.23*y-.13*x;
        let s=value*key+(border?16:4)+n*.53;
        if(hot)s=value*.56+15+n*.45;
        if(square&&!border)s=value*1.19+n*.38;
        rgb(p,s*.89,s+3,s*1.05+9);
      });
      // Heavy retaining rails across the short ends, heat witness paint
      // and slotted catches. The grating between them is actually open.
      const wide=w>h;
      const rail=(x,y,a,b,c)=>wide?plate(x,y,a,b,c):plate(y,x,b,a,c);
      const len=wide?w:h,thick=wide?h:w, tab=100*4/len;
      for(const x of [tab*.45,100-tab*1.75]){
        rail(x,2,tab*1.35,96,edge);rail(x,4,tab,90,steel);rail(x,4,tab*.25,90,lip);
        for(const y of [13,74])rail(x,y,tab,10,0x202834);
      }
      for(const y of [0,100-300/thick]){
        rail(tab*1.8,y,100-tab*3.6,300/thick,edge);
        rail(tab*1.8,y,100-tab*3.6,100/thick,0x87949c);
      }
      if(hot||tall||square)for(const x of [tab*.45,100-tab*1.75]){
        rail(x,32,tab,34,0x7c4728);rail(x,34,tab*.78,24,ochre);rail(x,34,tab*.22,24,bone);
      }
      if(!hot&&!tall&&!square)for(const x of [6,88]){
        plate(x,5,6,6,ochre);plate(x,89,6,5,0xbb7635);
      }
    }else if(id==='floor_hatch'){
      // Paired grab recesses, split lid, external hinges and a service latch.
      paint((x,y,r,g,b,n,p)=>{
        if(r>g*1.25)return;
        const s=(r+g+b)/3*(1.16-.3*y)+n*.65;
        rgb(p,s*.88,s+5,s+14);
      });
      plate(49,5,2,90,edge);plate(51,6,.8,88,0x748491);
      for(const x of [6,84])for(const y of [18,71]){
        rib(x,y,10,10);plate(x+4,y,2,9,0x323841);
      }
      for(const x of [17,60]){
        rib(x,54,23,4);plate(x+5,45,13,2,0x936332);
        for(let i=0;i<3;i++)rib(x+2,76+i*3,17,2,0x3a4b5a);
      }
      tag(34,15,12,7);rib(45,62,10,8,ochre);
    }else if(markings.has(id)){
      const tint=id==='decal_medcross'?[231,111,76]:id==='decal_power'?[248,178,72]:[208,198,167];
      paint((x,y,r,g,b,n,p)=>{
        const dx=Math.min(x,1-x),dy=Math.min(y,1-y);
        const worn=n===-7?.52:1+n*.018;
        if(Math.min(dx,dy)<.075){
          if(Math.max(dx,dy)<.19)rgb(p,200*worn,143*worn,74*worn);
          else rgb(p,49+n,62+n,72+n);
        }else{
          const s=worn*(.98-.13*y);
          rgb(p,tint[0]*s,tint[1]*s,tint[2]*s);
        }
      });
    }else if(id==='hazardpad'||id==='bridge_deckperimeter'){
      const pad=id==='hazardpad';
      paint((x,y,r,g,b,n,p)=>{
        if(r>g*1.08&&r>b*1.4)rgb(p,r*.94+n,g*.81+n*.5,b*.67+18);
        else rgb(p,r*.66+9,g*.73+13,b*.82+19);
      });
      if(pad){
        rib(0,0,100,7);rib(0,92,100,8);
        for(const x of [0,96]){plate(x,4,4,91,edge);plate(x,9,2,79,steel);}
      }
    }else if(id==='cablerun'||id==='industrial_cabletray'){
      const bowed=id==='cablerun';
      paint((x,y,r,g,b,n,p)=>{
        if(bowed&&x>.42&&x<.58&&b>r+32){rgb(p,244,165+n,67);return;}
        const k=(r+g+b)/3;
        if(g>b*1.32&&g>r*.83)rgb(p,k*.76,k*.95,k*1.12+7);
        else if(r>b*1.45)rgb(p,r*.96,g*.91,b*.79+7);
        else rgb(p,k*.86,k*.97,k*1.04+8);
      });
      if(!bowed)for(const x of [6,23,41,57,75,91])plate(x,38,3,20,0xaf7941);
    }else if(id==='arc_ladder'){
      paint((x,y,r,g,b,n,p)=>{
        const s=(r+g+b)/3;
        if(r>b*1.42)rgb(p,r*.87,g*.73,b+12);
        else rgb(p,s*.79,s*.89,s*.98+7);
      });
    }else workshopFace(id,plate,tag,rib,paint,rgb);
  }
  // Fixed hardware only. Leave display pixels, work cues and animated
  // speaker cones, steam and dial faces to their existing effect layers.
  function workshopFace(id,plate,tag,rib,paint,rgb){
    const ink=0x16232e,alloy=0x647784,ivory=0xcdbd97,amber=0xd08941;
    if(id==='generator'){
      // Vented alternator cover inside the existing bolted circle.
      paint((x,y,r,g,b,n,p)=>{
        const u=x-.5,v=y-.365,d=u*u+v*v;
        if(d<.033){
          const slot=((v+.22)*26)%1;
          const s=d<.0016?88:d>.028?43:slot<.26?106:slot<.72?59:14;
          rgb(p,s*.86+n,s+n,s*1.09+7+n);
        }
      });
      rib(46,32,8,7,amber);tag(18,66,16,7);
      for(const x of [8,85])for(const y of [22,41])rib(x,y,7,14);
      for(let j=0;j<4;j++)rib(56+j*4,65,2,8,0x485362);
    }else if(id==='cable_reel'){
      // Insulating collars and the coiled copper catching a strip of light.
      paint((x,y,r,g,b,n,p)=>{
        if(r>b*1.75&&r>50){
          const y0=y>.5?.72:.21, gleam=Math.max(0,1-Math.abs(y-y0)*17);
          const k=1+gleam*.39+n*.009;
          rgb(p,r*k+9,g*k+3,b*k+2);
        }
      });
      for(const x of [6,87]){
        for(const y of [8,63])rib(x,y,7,8);
        tag(x,43,7,9,amber);
      }
    }else if(id==='control_pedestal'||id==='monitor_stand'||id==='desk_monitor'){
      const desk=id==='desk_monitor',post=id==='monitor_stand';
      if(post){
        plate(7,13,24,3,ivory);rib(72,13,14,4,amber);
        rib(42,55,16,7);rib(22,87,56,6);plate(12,93,13,3,amber);
      }else if(desk){
        rib(14,9,72,5);plate(18,12,19,2,ivory);
        plate(33,72,34,4,ink);rib(40,75,20,4);plate(62,64,12,3,amber);
      }else{
        rib(26,8,40,5);plate(32,8,18,3,ivory);rib(69,8,8,5,amber);
        plate(34,66,32,24,ink);for(let j=0;j<3;j++)rib(37,69+j*6,26,5);
      }
    }else if(id==='toolbox'){
      // Fired red enamel and separate galvanized catches.
      paint((x,y,r,g,b,n,p)=>{
        if(r>g*1.7)rgb(p,r*.67+n,g*.72+r*.125+n,b*.72+r*.07+n);
      });
      for(const x of [13,75]){rib(x,70,12,20);plate(x+4,74,4,9,ink);}
      for(const x of [7,72])rib(x,26,20,6,0x8b3a2a);
      tag(38,53,24,12);
    }else if(id==='crate'||id==='goldcrate'){
      const gold=id==='goldcrate';
      tag(32,gold?19:21,24,10);
      for(let j=0;j<4;j++)plate(59+3*j,22,1.4,6,ink);
      for(const x of [28,61])rib(x,gold?79:81,12,4,gold?0x99733d:alloy);
    }else if(id==='boxes'){
      tag(12,64,17,14);tag(56,46,12,13,0xc69653);
      for(const x of [32,35,39])plate(x,70,2,14,0x634932);
      plate(53,82,12,3,0x705238);
    }else if(id==='research_papers'){
      paint((x,y,r,g,b,n,p)=>{
        if(r>150&&g>150)rgb(p,r*.88+n,g*.83+n,b*.73+n);
      });
      plate(9,11,14,5,0x984831);plate(53,25,13,3,0x405869);
      for(let j=0;j<3;j++)plate(9,52+j*6,18-j*3,3,0x746654);
    }else if(id==='gas_cylinders'||id==='vial_rack'){
      const rack=id==='vial_rack';
      const bands=rack?[0xd7b66d,0xa4cbce,0xd07c41,0x99b5ba]:[ivory,amber,0x87bacc];
      bands.forEach((c,i)=>rib((rack?8:10)+i*(rack?22:28),rack?29:23,rack?16:22,rack?9:6,c));
      if(!rack)rib(41,49,17,8,0x876744);
    }else if(id==='parts_shelf'||id==='specimen_shelf'){
      for(const y of [33,64]){
        rib(8,y,84,3);
        tag(13,y-1,14,4);tag(67,y-1,14,4,y===33?amber:ivory);
      }
    }else if(id==='tool_chest'){
      rib(18,17,56,9,alloy);tag(18,44,23,6);
      for(const x of [13,77])plate(x,77,8,4,amber);
    }else if(id==='speaker'){
      rib(13,13,74,4);tag(19,82,20,6,0xb3915e);
    }else if(id==='coffee'){
      rib(28,12,44,6);rib(30,85,41,6,0x58666c);
      for(const x of [16,78])plate(x,36,5,16,0x889993);
    }else if(id==='bookstack'){
      plate(32,45,7,14,0xb85730);plate(33,45,2,13,0xf8a854);
      for(const x of [16,22])plate(x,62,3,13,0x987643);
      tag(57,83,20,8);
    }else if(id==='radio'){
      rib(12,9,32,7,0x88512c);tag(60,11,22,6);
      plate(15,68,25,3,0x8d663d);
    }
  }

  // Small surface details on the original front views only. Source-pixel
  // coordinates keep the tape and screws on the same panel after fitting.
  // Work directly on the retained colours. Picking and the silhouette stay put.
  function workshopDetails(id, v, write) {
    if(id==='industrial_locker' && v.sourceWidth===292) {
      // Folded shift note and two strips of faded masking tape.
      write(176,155,62,70,0x182333);
      write(174,151,61,69,0xdac294);write(174,151,61,5,0xffe7b4);
      write(184,146,34,12,0xb59362);write(184,166,39,5,0x705442);
      write(184,178,14,3,0x75685a);write(202,176,18,4,0x75685a);
      write(184,187,30,3,0x706153);write(209,201,16,5,0xaa5341);
      write(174,205,11,15,0xb99f75);
      write(84,141,31,12,0x9f6544);write(87,142,19,3,0xe8bb79);
    } else if(id==='industrial_servicecab' && v.sourceWidth===166) {
      // Uncovered fuse recess. The orange latch on the right is untouched.
      write(46,134,78,56,0x8c8c76);write(46,131,78,55,0x111d28);
      write(53,138,64,8,0x030b14);
      for(let n=0;n<4;n++){
        const x=56+16*n;
        write(x,147,9,29,n===1?0xcd7442:0x718a96);
        write(x,148,9,5,0xd2c3a1);write(x,165,9,6,0x394551);
      }
      write(51,183,66,4,0x9b8a6a);write(52,258,19,23,0xae9060);
      write(57,264,10,5,0x41352c);
    } else if(id==='tool_chest' && v.sourceWidth===130) {
      // Socket driver and loose fasteners in the open top tray.
      write(29,32,70,9,0x141f28);write(29,29,50,5,0xadbbc1);
      write(65,25,35,12,0xd2803e);write(68,26,24,3,0xffbf69);
      for(let x of [25,42,59]){write(x,50,10,10,0x92a4aa);write(x+3,53,4,4,0x2c3441);}
    }
  }

  const interiors=/(?:^booth$|table$|bunk|^bar$|^cot$|shelf|locker|cupboard|credenza|drawer|cubby|_counter|^speaker$|^radio$|^mug$|^toolbox$|^coffee$|figurine|modelship|guitar|vial_rack|floorlamp|desklamp|planter|^boxes$|^crate$|^rest_bench$|^garden_bench)/;
  // Contact travels with the small object, including when Build moves
  // it to a different host. Use the lowest opaque part (e.g. lamp base,
  // not shade). The pick mask is captured before this transparent fringe.
  const smallGoods=/^(?:radio|mug|bookstack|figurine|coffee|desklamp|lavalamp|plasmaglobe|modelship|toolbox|plant|vial_rack)$/;
  function tabletopContact(entry){
    const {data,width:w,height:h}=entry.recoveryPixels,alpha=entry.pickAlpha;
    let l=w,r=-1,foot=h;
    for(let y=h-1;y>=0 && (r<0 || y>foot-DENSITY);y--){
      for(let x=0;x<w;x++)if(alpha[y*w+x]>=175){
        if(r<0)foot=y;
        l=Math.min(l,x);r=Math.max(r,x);
      }
    }
    if(r<0)return;
    const cx=(l+r)*.5+DENSITY*.63,cy=foot-DENSITY*.29;
    const rx=(r-l)*.59+DENSITY*1.02, ry=DENSITY*1.32;
    for(let y=Math.max(0,Math.floor(cy-ry));y<h;y++)for(let x=0;x<w;x++){
      const index=y*w+x,i=index*4;
      if(alpha[index])continue;
      const t=1-((x-cx)/rx)**2-((y-cy)/ry)**2;
      if(t<=0)continue;
      data[i]=8;data[i+1]=10;data[i+2]=17;data[i+3]=189*t*t;
    }
  }

  function finishCasing(pixels,id,v,box,frame,crop,effects) {
    const {data:d,width:w,height:h}=pixels;
    // Effect polygons live in full source coordinates, including the transparent
    // margins. Preserve each instrument's original lamp, display and light spill.
    const keep=effects.map(({region})=>{
      const xs=region.map(p=>DENSITY*(box.x-frame.x+(p[0]*v.sourceWidth-crop.x)*box.width/crop.width));
      const ys=region.map(p=>DENSITY*(box.y-frame.y+(p[1]*v.sourceHeight-crop.y)*box.height/crop.height));
      return [Math.floor(Math.min(...xs))-2,Math.floor(Math.min(...ys))-2,
        Math.ceil(Math.max(...xs))+2,Math.ceil(Math.max(...ys))+2];
    });
    const soft=organic.test(id),hardware=!soft&&instrument.test(id),gain=hardware ? 1 : .79;
    // All of these objects receive the same high port-side key as the deck.
    // Use the fitted bounds, not the transparent margin or the native tile.
    const decor=soft || interiors.test(id) || !!v.surfaceSupport;
    const left=(box.x-frame.x)*DENSITY, top=(box.y-frame.y)*DENSITY;
    const dx=1/(box.width*DENSITY), dy=1/(box.height*DENSITY);
    const grain=/table|shelf|bookcase|drawer|wood|credenza|^bar$/.test(id);
    // Material selections are made once per view. Respect the effect
    // exclusion boxes above and never change the alpha used for picking.
    const fixedFace=v.image===id+'.png';
    const wool=patina && /^(couch|wingback_chair(?:_rust)?|recliner(?:_r)?|beanbag|booth|dinerchair|crew_cot|industrial_bench|podchair)$/.test(id);
    const satin=patina && /^(?:industrial_partition|quarters_lockerbank|industrial_locker|industrial_servicecab|tool_locker_pair|locker_pair|slim_locker|oxygen_stand|cylinder_stand|tool_chest|cnc_mill|lathe|gas_cylinders|weld_bench|jig_table|robot_arm|weld_robot|hydraulic_press|pump_cabinet|inspect_bench|steel_counter|cable_reel|equipment_case|industrial_toolcaddy|die_rack|helmet_locker|locker|shower_pod)$/.test(id);
    const pane=satin&&fixedFace&&(id==='industrial_partition'?1:id==='shower_pod'?2:0);
    const rubber=satin&&fixedFace&&(id==='cable_reel'?1:id==='cnc_mill'?2:id==='tool_chest'?3:0);
    const ledge=v.surfaceSupport?.points;
    const lipY=ledge?.length ? (Math.max(...ledge.map(p=>p[1]))*v.sourceHeight-crop.y)/crop.height : -1;

    const stride=w*4;
    let changed=false;
    // Work backwards so the row above and the pixel to the left still hold
    // the original colour. Pick out raised edges without a second image.
    for(let y=h-1;y>=0;y--) {
      // Preserve pigment and the lit top lip. Below the work surface the
      // bounced light falls off into a cool occluded kick plate.
      const fall = Math.max(0, (y/(h-1 || 1)-.42)/.58);
      const bevel = Math.max(0, (y/(h-1 || 1)-.86)/.14);
      const occlusion = fall*.29 + bevel*.19;
      pixel: for(let x=w-1;x>=0;x--) {
        const i=y*stride+x*4;
        if(d[i+3]<(decor?12:225))continue;
        for(let k=0;k<keep.length;k++){
          const e=keep[k];if(x>=e[0]&&x<=e[2]&&y>=e[1]&&y<=e[3])continue pixel;
        }
        let r=d[i],g=d[i+1],b=d[i+2];const value=(r*3+g*6+b)*.1;
        if(satin && value>18 && value<228 && d[i+3]>230){
          const u=(x-left)*dx,t=(y-top)*dy;
          if((pane===1 && t>.107&&t<.356&&b-r>20&&u>.093&&u<.907)||
             (pane===2 && u>.17&&u<.823&&t>.22&&t<.865&&b>r+6)){
            // Two panes catch one diagonal band from the same skylight.
            // Keep the gaskets, painted controls and decals untouched.
            const ray=u+t*(pane===1 ? .45 : .56),q=pane===1?ray%0.43:ray-.58;
            const reflection=q>.158&&q<.226?39:q>.248&&q<.265?21:0;
            const bounce=pane===1?(.35-t)*66:(.63-t)*18;
            d[i]=r*.78+reflection*.69;
            d[i+1]=g*1.02+reflection+5+bounce;
            d[i+2]=b*1.13+reflection+9+bounce;
            changed=true;continue;
          }
          if((rubber===1 && u>.16&&u<.84 && ((t>.015&&t<.36)||(t>.56&&t<.91)) && r>g+8)||
             (rubber===2 && u>.825&&u<.93&&t>.81&&t<.974&&value<88)||
             (rubber===3 && u>.065&&u<.93&&t<.44&&r-b<25)){
            // Tread and sheathing absorb most of the key, retaining a
            // very short dull glint across each wound length of cable.
            const touch=(t<.4?.104:.645)-t, ridge=rubber===1?Math.max(0,1-Math.abs(touch)*14)*15:0;
            d[i]=r*.91+ridge+4;d[i+1]=g*.96+ridge+5;d[i+2]=b*.95+ridge+10;
            changed=true;continue;
          }
          const neutral=Math.max(r,g,b)-Math.min(r,g,b);
          const s=x>0&&d[i-1]>190?d[i-3]:g,up=y>0&&d[i-stride+3]>190?d[i-stride+1]:g;
          if(neutral<32 && value>39){
            // Brushing crosses the panel. A thin, slightly raked return
            // follows the high left key on steel and polished tool faces.
            const v=u+t*.24, band=Math.max(0,1-Math.abs(v-.33)*6);
            const noise=(Math.imul((x>>4)*17+y*103+w,0x735a2d97)>>>27)-15;
            const light=band*21+noise*.56+Math.min(16,Math.max(-9,(2*g-s-up)*.24))-6;
            r+=light-4;g+=light;b+=light+5;
          }else if(neutral>34 && r>g+12 && b<g && value>48){
            // Chips break only the high lip of painted metal.
            const rubbed=2*g-s-up;
            const chip=rubbed>28 && ((x*7+(y>>1)*9)%21)<6 ? 38:0;
            r=r*1.076+chip;g=g*1.022+chip;b=b*.94+chip;
            if(neutral>value*.63){d[i]=r;d[i+1]=g;d[i+2]=b;changed=true;continue;}
          }
        }
        if(decor){
          // Sample toward the key while those pixels are still pristine.
          // Work across painted colour too. The old metal test discarded
          // leather, plants, timber and even the pale edges of linen.
          const fx=(x-left)*dx, fy=(y-top)*dy;
          const above=y>2 && d[i-3*stride+3]>100, before=x>1 && d[i-5]>100;
          const u=above ? d[i-3*stride+1] : g, l=before ? d[i-7] : g;
          const relief=Math.max(-24,Math.min(31,(g-u)*.43+(g-l)*.26));
          const rim=(above ? 0 : 28)+(before ? 0 : 14);
          const seed=Math.imul(x>>(grain?3:1),0x1b873593)^Math.imul(y+w,0x85ebca6b);
          const fleck=(Math.imul(seed^(seed>>>16),0x7feb352d)>>>24)-128;
          const under=fy-lipY-.055;
          const recess=under>=0 && under<.17 ? .28*(1-under/.17) : 0;
          const falloff=.39*fy*fy+.24*fx+.13*Math.max(0,fy*6-5)+recess;
          const light=1.32-falloff;
          const fabric=wool&&value>36&&value<187&&(id==='couch'?fy<.742&&(b-r>8):id==='podchair'?r>b+12:fy<.87);
          // Dense twill on the pads. A soft return on the folded lip, with
          // deeper seams and cooler, less reflective cushion centres.
          const weave=((x+2*y)%5<2?5:-3)+((y%3)===0?3:-1);
          const glint=fabric ? rim*.52+relief*.57+fleck*.045+weave-8 :
            rim + relief + fleck*(grain ? .11 : .079);
          if(fabric){
            r*=.94;g*=1.012;b*=1.055;
            if(id==='couch' && fy>.12 && fy<.41) {
              const across=Math.abs(((fx*190-21+49.5)%49.5)-24.75);
              const fold=Math.max(0,1-Math.abs(across-12.5)/6)*Math.max(0,1-Math.abs(fy-.233)*8);
              r-=17*fold;g-=19*fold;b-=19*fold;
            }
          }
          // Cool reflected deck light stays visible in the lower shadows.
          d[i]=r*light+glint+3;
          d[i+1]=g*(light+.02)+glint*.98+4;
          d[i+2]=b*(light+.085*fy)+glint*.9+6+fy*4;
          changed=true;
          continue;
        }
        if(value<=21||value>=218)continue;
        const chroma=Math.max(r,g,b)-Math.min(r,g,b);
        const metal=Math.max(0,Math.min(1,(value*.63-chroma)/(value*.34)));
        if(!metal)continue;
        const u=y&&d[i-stride+3]>224?d[i-stride+1]:g;
        const l=x&&d[i-1]>224?d[i-3]:g;
        const lip=Math.min(28,Math.max(0,g-(2*u+l)/3)*.52);
        const lift=Math.min((value-21)*1.14,73,(218-value)*.72);
        let light=(lift*(.72-.27*fall)+lip)*metal*gain;
        if(hardware){
          // Worn powder coat. Recesses collect grime, hand-height lips are
          // rubbed back to bright metal. Never touch the protected displays.
          const seam=Math.max(0,Math.min(1,(u+l-2*g)/86));
          const fleck=Math.imul((x>>1)*37+y*177+w*19,0x29359a1b)>>>24;
          const chip=lip>7 && fleck>163 ? 28 : 0;
          light+=(lip*.76+chip-(18+fall*10)*seam+(fleck-127)*.092)*metal;
        }
        // Greys stay cool on the panels. Keep the warmer undertone of paint,
        // upholstery and wood, with the brightest edge close to ivory.
        const warm=r>b+12;
        changed=true;
        d[i]=(r+light*(warm?1:.92))*(1-occlusion);
        d[i+1]=(g+light)*(1-occlusion*.94);
        d[i+2]=(b+light*(warm ? .86 : 1.07))*(1-occlusion*.78);
      }
    }
    if (v.image===id+'.png' && (id==='industrial_locker'||id==='industrial_servicecab'||id==='tool_chest')) {
      const sx=DENSITY*box.width/crop.width, sy=DENSITY*box.height/crop.height;
      const left=DENSITY*(box.x-frame.x)-sx*crop.x, top=DENSITY*(box.y-frame.y)-sy*crop.y;
      workshopDetails(id,v,(x,y,a,b,rgb)=>{
        const x1=Math.max(0,Math.round(left+sx*x)),y1=Math.max(0,Math.round(top+sy*y));
        const x2=Math.min(w,Math.round(left+sx*(x+a))),y2=Math.min(h,Math.round(top+sy*(y+b)));
        for(let j=y1;j<y2;j++)for(let i=x1;i<x2;i++){
          const off=(j*w+i)*4;
          if(d[off+3]!==255||keep.some(([l,t,r,b])=>i>=l&&i<=r&&j>=t&&j<=b))continue;
          d[off]=rgb>>16;d[off+1]=(rgb>>8)&255;d[off+2]=rgb&255;changed=true;
        }
      });
    }
    return changed;
  }

  // Fixed dimetric views for freestanding cabinet families. Each front shares
  // the painted panel with the old square-on unit. The first number sets the
  // exposed cheek (positive for a unit on the left), the second locates the
  // seam between lid and fascia in the original crop. Wall panels, moving
  // parts, screen effects and furniture with a rider keep their authored planes.
  const CASES = {
    tool_locker_pair: [.31,.14,'olive'], parts_shelf: [.32,0,'iron'],
    tool_chest: [.34,.51,'red'], sheet_rack: [-.37,0,'olive'],
    stock_rack: [.37,0,'olive'], operator_terminal: [.32,0,'iron'],
    control_pedestal: [-.31,0,'iron'], sample_fridge: [.3,.11,'iron'],
    specimen_shelf: [.29,0,'iron'], filing_tower: [.38,.18,'olive'],
    pharmacy_cabinet: [.32,.117,'cream',.05], linen_cabinet: [-.32,.117,'cream',.05],
    blood_analyzer: [-.32,.1,'cream'], card_catalog_tall: [-.38,.135,'oak'],
    crockery_cupboard: [-.29,.165,'bronze'], dishwasher: [-.36,.14,'bronze'],
    arcade_racer: [.36,.05,'arcade'], arcade_rocket: [-.36,.04,'red'],
    locker_pair: [.32,.14,'olive'], slim_locker: [.37,.115,'iron'],
    plant_bookcase: [.29,.33,'oak',.224], towel_cubby: [-.28,.30,'bronze'],
    binder_shelf: [.36,0,'bronze'], pick_shelf: [-.39,0,'iron'],
    equipment_case: [-.27,.52,'iron'], patch_rack: [.38,.136,'iron'],
    tool_cart: [-.34,.51,'red',.28], reagent_cabinet: [.35,.194,'bronze',.09],
    hydro_bed: [.27,.73,'olive'], parts_bench: [.26,.56,'iron'],
  };
  const FINISHES = {
    olive: ['#555339','#8e8665','#dbb378'], iron: ['#414549','#7c8080','#e5ab5d'],
    bronze: ['#685643','#b59871','#f6d498'], cream: ['#93836b','#cabea4','#fcf0d4'],
    red: ['#702d20','#ae573b','#ed9447'], arcade: ['#283240','#575a5a','#ec972e'],
    oak: ['#4f3022','#8d5b3c','#d69455']
  };
  // Make the three faces once on the CPU at the normal sheet density. The
  // finished pixels feed the regular body, pick mask, shadows and loss recovery.
  function cabinetView(pixels, box, frame, profile, panelMotion) {
    const [hand, seam, finish, crown=0] = profile;
    const temp = () => {
      const v=document.createElement('canvas'); v.width=pixels.width; v.height=pixels.height;
      return v.getContext('2d',{willReadFrequently:true});
    };
    const src=temp(), g=temp();
    if (!src || !g || !g.transform || !g.createLinearGradient || !src.putImageData) return null;
    const ox=(box.x-frame.x)*DENSITY, oy=(box.y-frame.y)*DENSITY;
    const w=box.width*DENSITY, h=box.height*DENSITY, east=hand>0;
    const side=w*Math.abs(hand), front=w-side;
    // Both axes have the same slopes across the set. Verticals stay vertical,
    // the near foot touches the authored contact plane, the back foot recedes.
    const up=front*.255, back=side*.81, rise=h*(1-crown)-up-back;
    if (rise < h*.20) return null;
    src.putImageData(pixels,0,0); g.imageSmoothingEnabled=true; g.imageSmoothingQuality='high';
    const [wall,edge,trim]=FINISHES[finish];
    const wood=finish==='oak', dark='#19181b', u=DENSITY;
    g.translate(ox,oy+h*crown);
    if(!east){g.translate(w,0);g.scale(-1,1);}
    const rect=(x,y,a,b,c)=>{g.fillStyle=c;g.fillRect(x,y,a,b);};
    const panel=(x,y,a,b)=>{
      rect(x,y,a,b,dark);rect(x+1,y+1,a-2,b-2,edge);
      rect(x+2,y+2,a-4,b-4,wall);
    };
    // Lid, including its rolled back rail. Preserve the painted tray where present.
    const texture=(y0,sh,width,height)=>{
      g.save();if(!east){g.translate(width,0);g.scale(-1,1);}
      g.drawImage(src.canvas,ox,oy+y0*h,w,sh*h,0,0,width,height);g.restore();
    };
    {
      g.save();g.transform(1,-up/front,side/back,1,0,up);
      panel(0,0,front,back+1);
      if(seam) texture(crown,seam-crown,front,back+1);
      rect(.4,0,front-1,1.5,dark); rect(1.5,1.5,front-3,1,trim);
      g.restore();
    }
    // Recessed service hatch, kicked plinth, fasteners and two banks of slots.
    const high=rise;
    g.save();g.transform(1,back/side,0,1,0,up);
    rect(0,0,side+1,high,dark);rect(1.4,1.4,side-1.5,high-4,wall);
    const wash=g.createLinearGradient(0,0,side,high*.25);
    wash.addColorStop(0,east?'#ffffff24':'#0000003b');wash.addColorStop(1,'#090b1377');
    rect(1.4,1.4,side-1.5,high-4,wash);
    rect(1.5,1.5,side-1.5,1.2,edge);
    if(high>u*3 && side>10) {
      panel(side*.12,high*.12,side*.76,high*.72);
      if(wood) {
        for(let n=1;n<5;n++)rect(side*(.15+n*.135),high*.16,.9,high*.62,'#25120678');
      } else {
        const lines=Math.min(6,Math.floor(high/14));
        for(let n=0;n<lines;n++){
          const y=high*.23+n*3.5;rect(side*.23,y+1,side*.54,2,edge);rect(side*.23,y,side*.54,2,dark);
        }
        rect(side*.24,high*.64,side*.33,2.5,trim);
      }
      for(const x of [.18,.77])for(const y of [.16,.78])rect(side*x,high*y,1.6,1.6,'#ffd596');
    }
    rect(side-2,0,1.7,high-2,edge);g.restore();
    g.save();g.transform(1,-up/front,0,1,side,back+up);
    rect(.7,1,front-1.4,rise-3,dark);
    texture(seam,1-seam,front,rise);
    if(panelMotion){
      // Match the slanted front face, including the opposite-facing
      // cabinet and the part of the texture folded over the lid.
      const crop=panelMotion.crop;
      const sy=rise/(1-seam)/crop.height;
      panelMotion.panel={
        a:front/crop.width/DENSITY,b:(east?-up:up)/crop.width/DENSITY,
        d:sy/DENSITY,x:(east?side:0)/DENSITY,
        y:(back+(east?up:0)-seam*crop.height*sy+h*crown)/DENSITY
      };
    }
    g.restore();
    // Decorations sit upright between the lid rails, never on the tilted face.
    if(crown) {
      g.save();g.translate(side*.44,up*.5+back*.5-h*crown);
      texture(0,crown,front,h*crown);
      g.restore();
    }
    const view=g.getImageData(0,0,pixels.width,pixels.height);
    src.canvas.width=g.canvas.width=1;
    return view;
  }

  // Fitted furnishings use the catalogue's native four facing frames,
  // support polygons and seat bands. Paint at preparation time, exactly
  // like the chart desk. There is no separate live layer for these parts.
  // Only the measured built-in views get detail plates. Runtime imports and other packs keep their own art.
  const closeUp = projectionReview;
  const cutList={"record_shelf":[240,219],"modelship":[447,225],"shower_pod":[160,356],"grow_tower":[150,313],"robot_arm":[240,342],"vat":[382,278]};
  function detailPlate(g,id,w,h,part=0){
    const sz=id==='couch'?[190,70]:cutList[id];
    g.save();g.scale(w/sz[0],h/sz[1]);g.lineJoin='round';g.lineCap='round';
    const ink='#202b35',dark='#15212b',shadow='#0c1924',slate='#3d505f',pearl='#d1c9ad',gold='#db8b41',copper='#995e35';
    const metal=['#374553','#808d93','#a4aaa2','#747e81','#4a5662','#293643'];
    const rect=(x,y,w,h,c)=>{g.fillStyle=c;g.fillRect(x,y,w,h)};
    function path(ps,c,b=ink,l=3){
      g.beginPath();g.moveTo(ps[0],ps[1]);for(let i=2;i<ps.length;i+=2)g.lineTo(ps[i],ps[i+1]);
      if(c){g.closePath();g.fillStyle=c;g.fill()}
      if(b){g.lineWidth=l;g.strokeStyle=b;g.stroke()}
    }
    const ln=(ps,c,l)=>path(ps,null,c,l);
    const p=(x,y,w,h,r,c,b=ink,l=3)=>path([x+r,y,x+w-r,y,x+w,y+r,x+w,y+h-r,x+w-r,y+h,x+r,y+h,x,y+h-r,x,y+r],c,b,l);
    const mix=(x,y,u,v,...cs)=>{const a=g.createLinearGradient(x,y,u,v);cs.forEach((c,i)=>a.addColorStop(i/(cs.length-1),c));return a};
    const vi=(y,h,...cs)=>mix(0,y,0,y+h,...cs),hz=(x,w,...cs)=>mix(x,0,x+w,0,...cs);
    const at=(x,y,a,fn)=>{g.save();g.translate(x,y);g.rotate(a);fn();g.restore()};
    const ring=(x,y,rx,ry,c,b=ink,l=3)=>{const pts=[];for(let i=0;i<32;i++){const a=i*Math.PI/16;pts.push(x+rx*Math.cos(a),y+ry*Math.sin(a))}path(pts,c,b,l)};
    const pin=(x,y,s=3)=>{rect(x-s,y-s,2*s,2*s,ink);rect(x-s*.7,y-s*.72,1.32*s,1.09*s,'#b8c1b9')};
    const rail=(ps,t=9,c=slate,bright='#b9bdb5')=>{ln(ps,ink,t+5);ln(ps,c,t);ln(ps.map((z,i)=>z-t*(i%2?.22:.14)),bright,Math.max(1.2,t*.24))};
    const feet=(x,y,w,h)=>{p(x,y,w,h,3,ink,dark);rect(x+3,y+2,w-6,h*.34,'#586573')};
    let seed=71807;
    const rnd=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    if(id==='couch'){
      // Retain the three sitting positions and cushion height. Upholstery
      // wraps both arms. A continuous recessed toe kick meets the deck.
      const seam='#202e39',wall='#344657',welt='#82969b';
      for(const x of [10,89,168]){p(x,56,12,12,1.8,'#394754','#202c36',1.4);rect(x+1,64,10,1.4,'#788184');rect(x-1,66.5,14,3,dark)}
      p(5,13,180,50,7,hz(5,180,'#384451','#25303b','#414858','#2d3943'),ink,1.65);
      p(7,51,176,11,3,vi(51,11,'#202936','#596270','#364454','#212b35'),ink,1.5);
      rect(18,57,153,1,'#827868');
      for(const x of [25,147]){p(x,55,18,5,1,wall,ink,.9);rect(x+4,56,10,1.2,'#b79361')}
      for(let k=0;k<3;k++){
        const x=21+49.5*k;
        const blue=vi(4,28,'#698393','#506a7b','#405b70','#324c60','#20323d');
        p(x+1,1.5,48,34,5.2,blue,seam,1.7);
        ln([x+2,21,x+3,9,x+7,4,x+16,3.5,x+35,3.6,x+41,4,x+46,8,x+47,22],welt,1.25);
        ln([x+6,7,x+41,7,x+44,10],'#375465',1);
        for(let j=0;j<2;j++){
          const a=x+12+j*25;
          ln([a-1.1,13,a,16,a-1.7,20],'#283949bb',.75);
          ln([a+1.8,14,a-.6,17,a+1.8,19],'#83999966',.65);
          p(a-1.7,14.5,3.1,2.8,.8,'#304858','#243946',.65);
          rect(a-1.1,17.6,2,.65,'#78939c');
        }
        ln([x+6,25,x+10,27,x+39,27,x+44,24],'#3a5161',1.3);
        p(x+.7,31,48.3,20.8,4,vi(31,21,'#4f6270','#657987','#495c6b','#303e4c'),seam,1.45);
        path([x+1,37,x+2.5,30,x+7,27,x+42,27,x+47,29,x+49,37,x+46.5,40,x+39,41.6,x+12,41.6,x+4,40],
          vi(27,14,'#213442','#415b6e','#5c7686','#526d82','#43596b'),seam,1.15);
        ln([x+3,36.5,x+7,39.3,x+17,40,x+34,40,x+43,39.3,x+47,36.5],'#93a6a6',1.1);
        ln([x+5,46,x+8,48.7,x+41,48.7,x+45,46],'#7f90984f',1);
        // Topstitched piping set back from the cushion edge.
        for(let a=0;a<13;a++)rect(x+6+a*2.9,43,1.35,.5,'#c4c7bc77');
        for(let i=0;i<21;i++)rect(x+4+40*rnd(),10+15*rnd(),.8,.7,rnd()>.52?'#a9b8bf2e':'#2231402b');
      }
      for(const side of [0,1]){
        g.save();if(side){g.translate(190,0);g.scale(-1,1)}
        p(1,12,22,46,5.5,hz(1,22,'#283848','#677987','#434e5b','#323f49'),seam,1.6);
        p(1.3,7,21,33.1,5,vi(2,39,'#677f8d','#486577','#456175','#334a61'),seam,1.55);
        ln([3.7,30,3.7,13,7.4,9.2,16.8,9.2,20,13,20,30],'#819192',1);
        ln([2,33,6.5,37,17,37,21,33],'#223543',1.65);
        ln([4,34,7,36,16,36,19,34],welt,.9);
        p(4.2,41.5,15.5,10.5,2.5,'#435465','#2c3843',1);
        rect(7,44,10.3,1.9,'#be8350');rect(7,44,7,.5,'#efbf79');
        pin(6,54,1);pin(17.3,54,1);g.restore()
      }
    }
    if(id==='record_shelf'){
      const brown='#3d2c24';
      // Open shelving with jacket spines, receiver and a turntable.
      feet(10,196,30,19);feet(199,196,30,19);
      p(2,77,236,129,7,vi(78,127,'#8e583a','#62402c','#774d35'),brown,5);
      p(8,101,224,95,2,'#342c28',brown);
      let x=15;
      for(let i=0;i<17;i++){
        const w=4+(i*11%5),y=113+i%4*2;
        const shade=['#dbc28e','#6e7670','#bc6545','#878585','#b89e70','#5e7b78'][i%6];
        path([x+5,y,x+w+4,y,x+w,191,x,191],shade,brown,1.8);
        rect(x+5,y+7,w-1,4,pearl);rect(x+2,175,w-1,6,'#442d24a0');x+=w+.75
      }
      p(128,103,8,96,1,'#7d5236',brown);
      p(139,115,88,42,4,hz(139,88,...metal));
      p(144,123,49,15,2,ink);rect(149,127,37,4,'#cba769');
      for(let x of [202,217])ring(x,134,6,7,pearl,brown,2);
      for(let i=0;i<6;i++)rect(146+i*8,146,5,4,ink);
      p(139,160,88,31,2,'#6c462e',brown);p(165,168,35,9,2,'#bf935b',brown);
      path([10,34,227,34,238,99,232,108,7,108,2,99],vi(34,72,'#563d2c','#825b3c','#9d7047'),brown,4);
      ln([6,101,232,101],'#d6a975',3);
      for(let i=0;i<9;i++)rect(12+rnd()*125,41+6.7*i,74,1.7,'#ecba7a42');
      // Sleeve with a second LP sliding out on its right.
      ring(180,42,39.5,38,'#14181c','#8b8574',3);
      for(let u of [23,31])ring(180,42,u,u,null,'#43515c',2);
      ring(180,42,13,12,'#cc6841');ring(180,42,3,3,pearl,null);
      at(96,10,-.063,()=>{
        p(0,0,74,76,1,'#c5b27c',brown);p(5,6,64,51,1,'#355366',null);
        ring(47,25,15,14,'#ce8751',null);
        path([5,50,27,33,42,44,52,36,69,47,69,57,5,57],'#202b3b',null);
        rect(8,63,40,5,brown);rect(52,63,12,5,copper)
      });
      p(16,39,104,58,6,'#484c4c',brown,3);p(18,34,101,55,4,'#8c928b',brown,2);
      ring(58,61,37,24,'#17212c','#ccc6af');ring(58,61,29,18,null,'#465560',1.8);
      ring(58,61,11,7,gold,shadow,2);
      rail([105,47,104,67,87,76],3,'#b3aaa2',pearl);ring(104,46,6,6,slate,ink,2);rect(83,73,9,6,ink)
    }
    if(id==='modelship'){
      // Small survey craft on a single brass plinth, three-quarter plan.
      p(133,181,168,39,9,vi(181,39,'#795536','#433331','#382f2a'),dark,6);
      p(146,172,143,20,6,'#735942','#3b3129',4);p(172,192,88,17,3,'#ca975b','#342522');rect(186,197,55,4,'#7b5437');
      p(207,110,22,72,4,hz(207,22,...metal),ink,6);
      const hull=vi(30,110,'#b6b6a3','#e8dcb7','#a2a8a3','#616d74','#354352');
      const flight=(P,c=hull)=>path(P,c,ink,6);
      // Dorsal wing and drive.
      flight([102,73,49,5,113,5,265,74]);
      ln([75,19,113,19,221,68],copper,11);
      const engine=(x,y)=>at(x,y,-.08,()=>{
        p(0,6,81,28,5,vi(6,28,...metal),dark,5);
        p(20,0,127,41,11,vi(0,41,'#e1d6b7','#929892','#444f5a'),ink,6);
        p(0,3,18,33,4,'#304d63',ink,5);rect(2,8,6,20,'#78bfd7');
        rect(45,2,16,34,och);rect(78,16,54,7,ink)
      });
      const och='#cc6c37';
      engine(15,33);
      flight([88,78,136,59,272,54,346,64,436,95,428,110,338,123,230,129,104,127,85,117],vi(54,75,'#acb0a4','#e9ddba','#b9b7aa','#77818a','#445363'));
      path([85,77,49,28,77,27,171,79,152,88],pearl,ink,5);
      path([60,31,80,32,120,56,83,56],och,null);
      rect(193,74,60,12,'#7e4931');rect(194,70,58,7,'#e8924b');
      // Two blue canopy panes share a dark pressure frame.
      flight([267,72,288,50,326,50,363,78,336,90,282,88],vi(48,42,'#8fcee0','#346477','#233744'));
      ln([310,51,325,86],'#e5dcc6',6);ln([286,61,304,58],'#cfedf0',5);
      ln([368,89,409,97],'#f0e1bc',5);
      flight([111,103,288,104,160,184,64,180],vi(103,82,'#ddd5ba','#9a9c91','#667780'));
      path([156,120,204,120,133,174,91,174],och,null);
      ln([216,116,145,175],'#674f40',4);engine(10,134)
    }
    if(id==='shower_pod'){
      // Enamel shower cubicle, iced sliding glass with a recessed pull.
      const enamel=hz(0,160,'#655f53','#c5b798','#a69882','#beb499','#746e5b');
      const cool='#324752';
      p(3,17,154,334,12,enamel,ink,5);
      p(7,3,146,76,13,vi(2,73,'#e0d7be','#a19887','#786e5c'),ink,4);
      path([10,44,17,12,142,12,150,44,139,49,19,49],enamel,'#726954',3);
      p(35,16,90,23,5,'#394851',cool);
      for(let x=43;x<120;x+=9)rect(x,18,4,17,'#848987');
      rect(19,54,121,9,cool);rect(34,55,91,6,'#c6e4dd');
      p(14,71,132,252,10,'#354958','#474442',5);
      p(22,78,116,232,5,vi(78,232,'#628d92','#426474','#3f5a67','#223742'),cool,4);
      // Shower head and taps visible through the clear strip.
      rail([50,145,50,104,59,95,84,95,84,105],7,'#667681','#b5bcb3');
      path([71,105,98,105,107,116,64,116],'#ccc8ae',cool,4);
      for(let x=68;x<102;x+=8){ln([x,120,x+3,131],'#afd1d4',3)}
      p(29,218,46,23,4,'#546978',cool);
      pin(42,228,5);pin(61,228,5);
      rect(25,141,110,133,vi(141,133,'#9eaea47f','#6486957d','#6176817f'));
      for(let y of [145,155,256,266])rect(26,y,108,4,'#d1e6d972');
      path([113,81,133,81,67,305,45,305],'#d6f0ec36',null);
      for(let j=0;j<34;j++)rect(30+96*rnd(),151+rnd()*112,1.8,1+8*rnd(),'#d7e2da5e');
      p(106,171,20,69,7,cool,ink,4);rect(109,178,7,52,pearl);
      rect(16,315,128,6,'#4d4c45');p(25,324,110,17,4,slate,ink);
      for(let x=32;x<129;x+=8)rect(x,327,4,12,'#999d90');
      for(let x of [9,142]){
        rect(x,86,9,217,hz(x,9,'#635d4d','#b8b39d','#696b62','#524c45'));
        for(let y of [95,159,258,293])pin(x+4,y,3)
      }
      for(let y of [91,265])p(20,y,13,32,3,vi(y,32,...metal),ink,3);
      ln([24,76,132,76,139,85],'#24383e',4);ln([24,306,132,306],'#a38965',5);
      rect(24,318,110,4,'#2d3133');rect(19,70,119,4,'#a9b2a3');
      for(let x of [10,150]){pin(x,62,3.7);pin(x,328,3.4)}
    }
    if(id==='grow_tower'){
      // Narrow three-level hydroponic rack with two copper risers.
      p(17,20,116,277,9,vi(20,277,'#445858','#223537','#475453'),ink,6);
      feet(10,282,130,30);
      for(let x of [14,136]){rail([x,281,x,19,25+(x-14)*.82,9,74,9],9,'#976538','#edba79')}
      p(35,2,80,19,7,hz(35,80,...metal));rect(45,13,60,5,'#e8d498');
      for(let j=0;j<3;j++){
        const Y=87+84*j;
        p(9,Y-11,132,25,6,'#342e28',dark);
        for(let k=0;k<3;k++){
          const x=34+40*k;
          for(let [a,f] of [[-.6,32],[.55,36],[.02,49]]){
            at(x,Y-4,a+(rnd()-.5)*.4,()=>{
              const h=f+rnd()*9,b=j===1?'#283e32':'#314023';
              path([0,4,-12,-h*.22,-14,-h*.61,-7,-h*.9,1,-h,10,-h*.84,15,-h*.45,9,-h*.17],
                vi(-h,h,j===1?'#adc072':'#bed05b',j===1?'#598251':'#829a39','#354326'),b,3);
              ln([0,0,-1,-h*.35,1,-h*.82],'#e3d37d',2.3);
              ln([0,-h*.34,9,-h*.58],b,1.5)
            });
          }
        }
        p(3,Y,144,23,5,vi(Y,23,...metal),ink,4);
        rect(28,Y+6,92,11,'#273b38');rect(41,Y+9,65,3,j===1?'#7ba590':'#abb873');
        pin(14,Y+10);pin(136,Y+10)
      }
      p(19,274,112,21,3,'#3a4c52',ink);
      for(let x=30;x<89;x+=8)rect(x,279,4,10,dark);rect(101,279,17,6,gold);
    }
    if(id==='robot_arm'){
      // Inboard handling arm. Clear space under the wrist separates the
      // open gripper from its turntable and the hydraulic cylinder.
      const brass=['#694324','#c37b36','#f4bd66','#b16a2c','#65422f'];
      const cream=['#60594e','#928775','#b8b19a','#837f6e','#4a5154'];
      const shaft=(a,b,r,pal=metal)=>{
        const dx=b[0]-a[0],dy=b[1]-a[1],L=Math.hypot(dx,dy);
        at(...a,Math.atan2(dy,dx),()=>{
          p(0,-r,L,2*r,6,vi(-r,2*r,...pal),ink,5);
          rect(12,-r+6,L-24,3,'#eee1ba7b');
          rect(12,r-8,L-24,3,'#1b222984')
        })
      };
      const joint=(x,y,r)=>{
        ring(x,y+7,r+1,r*.87,slate,dark,5);ring(x,y,r,r*.9,vi(y-r,2*r,...cream),ink,5);
        ring(x,y,r*.69,r*.61,'#454947','#373e40',4);ring(x,y,r*.43,r*.39,vi(y-r*.48,r,'#999788','#67665a','#4a4e49'),ink,3);
        for(let [u,v] of [[.22,.76],[-.69,-.32],[.59,-.42]])pin(x+r*u,y+r*v,r*.075)
      };
      if(!part||part===1){
        p(55,202,179,136,12,'#28333c',dark,6);
        path([74,178,218,178,234,298,225,315,60,315,54,299],vi(178,137,'#737a77','#555d61','#4f5c62'),ink,5);
        rect(62,289,166,24,ink);
        for(let x=63;x<212;x+=33)path([x,312,x+14,290,x+32,290,x+18,312],gold,null);
        for(const x of [69,221])pin(x,325,5);
        for(const x of [81,212])pin(x,196,6);
        ring(149,247,67,31,'#26303b',dark,6);p(82,210,134,38,9,hz(82,134,...metal),ink,5);
        ring(149,212,66,31,'#66717b',ink,5);ring(149,211,50,24,ink);rect(103,245,54,6,'#9fa59c');
      }
      if(!part||part===2){
        rail([162,202,208,186,227,155,221,99,196,63],12,'#394b59','#81929c');
        shaft([120,197],[146,116],13);shaft([143,124],[170,53],9,cream);
        shaft([152,200],[186,47],33,cream);
        ln([169,155,184,77],'#585c59',14);ln([169,150,181,87],'#37454d',7);
        joint(152,196,39);
      }
      if(!part||part===3){
        rail([213,44,197,14,121,10,80,21,47,55],9,'#4c5962','#9babb1');
        shaft([186,49],[62,61],30,cream);
        p(90,42,60,21,4,'#3e4a52',ink,3);rect(96,47,20,10,gold);rect(120,47,24,10,'#778281');
        joint(186,44,31);joint(61,60,25);
      }
      if(!part||part===4){
        shaft([61,59],[44,96],17,brass);
        p(15,91,60,26,6,vi(91,26,...metal),dark,5);
      }
      if(!part||part===5){
        path([17,112,36,114,23,138,27,156,16,155,5,132],vi(112,45,...cream),ink,5);
      }
      if(!part||part===6){
        path([55,114,72,112,84,132,69,157,59,157,66,136],vi(112,45,...cream),ink,5);
      }
      if(!part||part===7){
        p(11,102,67,17,3,gold,ink,4);pin(24,110,4);pin(64,110,4);
      }
      g.globalCompositeOperation='source-atop';for(let j=0;j<1100;j++)rect(rnd()*240,rnd()*342,1+rnd()*6,1+rnd()*2,rnd()<.45?'#201d1955':'#e1c69834');
    }
    if(id==='vat'){
      // Retain the approved fluid opening and its work-gated ripple.
      // Six clamps anchor the pressure ring. Three sample bottles are
      // captive under a common stainless takeoff rail.
      const steel=['#252a2c','#60594a','#938466','#5a554d','#343634','#6f726a','#2d343c'];
      const well=[8,82,36,38,94,20,287,20,340,35,374,77,374,189,351,228,303,244,80,244,29,226,8,187];
      path(well,hz(8,366,...steel),dark,7);
      p(19,175,344,76,24,'#223641',dark,6);
      for(let x of [35,294])feet(x,236,54,37);
      p(5,21,372,167,55,hz(5,372,...steel),dark,7);
      p(6,6,370,162,53,vi(6,162,'#bfaa83','#746e60','#554e41','#99835f'),ink,6);
      p(18,16,346,145,47,'#293c44',ink,5);
      p(26,23,330,130,41,vi(23,130,'#75401e','#c97921','#efb02b','#e19a32','#b56722'),'#47341e',6);
      // The concave amber meniscus is bright along the inner rim.
      p(34,36,314,112,34,vi(37,109,'#813b0d','#cc6806','#ffb328','#d77909'),'#e6a23e',3);
      ln([39,102,39,70,69,42,112,42],'#ffe68b',4);
      ln([259,141,308,141,341,111,341,87],'#ffe887',3);
      // The surface catches a crescent of light above the intake.
      for(let k=0;k<3;k++){
        const u=[];
        for(let i=0;i<28;i++){
          const t=(i/27)*3.9-.8+k*2.3;
          u.push(188+Math.sin(t)*(122-k*27),91+Math.cos(t)*(43-k*10)+Math.sin(2*t)*2);
        }
        ln(u,'#8c3d0c38',3);ln(u.map((a,i)=>i%2?a-3:a),'#ffe37860',2.2);
      }
      for(let j=0;j<190;j++){
        const x=56+rnd()*266,y=52+rnd()*84;rect(x,y,1+rnd()*6,1+rnd()*2,j%3?'#f9e38521':'#b23f193a')
      }
      for(let x of [68,145,171,197,221,312]){pin(x,13,4);pin(x,159,3)}
      ln([14,55,55,12,77,12],'#ffe2a2',3);ln([326,158,359,121],'#f6d591',2.4);
      for(let [x,y,r] of [[100,105,6],[112,86,3],[241,70,4],[282,97,8],[293,82,3]]){
        ring(x,y,r,r*.84,'#b55b2084','#df8627',2);rect(x-r/2,y-r*.85,r,2.4,'#ffdc73')
      }
      for(let x of [90,255]){
        for(let y of [2,147]){p(x,y,38,27,5,vi(y,29,...metal),ink,4);rect(x+5,y+5,27,7,gold);pin(x+19,y+18)}
      }
      for(let x of [3,351]){p(x,62,28,56,5,hz(x,28,...metal),ink,4);pin(x+13,73,4);pin(x+13,108,4)}
      p(28,176,58,71,6,'#3a4645',ink,5);p(43,184,23,54,4,'#253b43',dark);
      rect(48,201,13,30,'#d99236');rect(48,201,13,4,'#ffdc83');for(let i=0;i<5;i++)rect(67,188+i*10,8,3,pearl);
      p(91,170,188,95,12,hz(91,188,...steel),dark,5);p(100,179,170,74,7,dark,ink,4);
      for(let [x,c] of [[116,'#8cc9c5'],[170,'#cdd49a'],[222,'#e7bb64']]){
        p(x,198,33,49,6,hz(x,33,'#384b54','#c4d4c8','#779797','#3c5457'),ink,3);
        rect(x+5,213,23,25,c);rect(x+7,221,19,4,'#565e56');rect(x+5,205,4,29,'#efffeeb8');
        p(x-1,191,35,14,3,vi(191,14,...metal),shadow,3);
        rect(x+10,177,12,15,'#a1a997')
      }
      rail([99,231,99,182,259,182,271,194,271,216],7,'#8a623e',pearl);rect(107,244,149,4,'#76756a');
      p(287,172,68,76,9,hz(287,68,...metal),ink,4);
      p(298,180,46,19,3,ink);rect(304,185,18,8,gold);rect(326,185,8,8,'#be7a48');
      ring(320,221,17,16,vi(203,33,...metal),shadow,5);ln([319,221,325,211],ink,4);ln([15,189,19,210,29,218],'#c99a60',4);ln([354,214,364,205,366,176],'#d2a862',4)
    }
    // Scuffed enamel and contact shadows at the hems are part of the original
    // body bake. The changing surface in the tank stays inside its own rim.
    if(id==='vat'||id==='shower_pod'||id==='robot_arm'||id==='modelship'||id==='grow_tower'){
      g.globalCompositeOperation='source-atop';
      const W=sz[0],H=sz[1];
      rect(0,0,W,H,mix(0,0,W,H,'#ffdda316','#42362709','#0920335a'));
      const f=id==='vat'||id==='shower_pod';
      if(f){
        for(let j=0;j<W*H*.015;j++){
          const x=W*rnd(),y=H*rnd();if(id==='vat'&&x>33&&y>34&&x<349&&y<149)continue;
          if(id==='shower_pod'&&x>23&&x<136&&y>82&&y<307)continue;
          if(id==='vat'&&x>100&&x<269&&y>178&&y<247)continue;
          rect(x,y,1+2*rnd(),1+rnd()*1.8,j%3?'#09121a35':'#ffd38f34');
        }
      }
    }
    g.restore();
  }

  // Fixed roots, rigid links. Cut the welder at its two bearing races. The
  // other unit uses separate passes of the original mechanical drawing.
  // The one-time atlas is billed to the same cap and recovery as its body.
  const linkRects = {
    weld_robot: [[0,95,108,126],[0,0,116,138],[70,0,170,146]],
    robot_arm: [[50,172,190,170],[70,6,170,235],[29,0,194,98],[12,37,80,81],[1,109,39,53],[51,109,38,53],[6,87,77,38]]
  };
  function rigLayout(id,b) {
    const kx=b.width*DENSITY/240,ky=b.height*DENSITY/(id==='robot_arm'?342:221);
    let width=0,height=0;
    const parts=linkRects[id].map(([x,y,w,h])=>{
      const u=Math.floor(x*kx),v=Math.floor(y*ky),nx=Math.ceil((x+w)*kx)-u,ny=Math.ceil((y+h)*ky)-v;
      const sx=width+2; width+=nx+4;height=Math.max(height,ny+4);
      return {sx,u,v,nx,ny,x:u/kx,y:v/ky,w:nx/kx,h:ny/ky};
    });
    return {width,height,parts,kx,ky,atlas:null};
  }
  function rigBake(rig,id,entry) {
    const {width,height,parts,kx,ky}=rig;
    const atlas=rig.atlas=canvas(width,height),g=atlas.getContext('2d');
    const masks=[
      [0,126,18,124,25,116,32,102,68,102,80,115,106,118,106,221,0,221],
      [0,0,88,0,96,15,106,28,110,48,99,62,75,101,75,117,63,130,46,134,32,127,27,134,0,134],
      [74,19,84,0,240,0,240,146,205,146,152,102,103,61,88,59,76,50,73,38]
    ];
    for(let i=0;i<parts.length;i++){
      const a=parts[i];
      g.save();
      g.beginPath();g.rect(a.sx,2,a.nx,a.ny);g.clip();
      g.translate(a.sx-a.u,2-a.v);g.scale(kx,ky);
      if(id==='robot_arm')detailPlate(g,id,240,342,i+1);
      else {
        const points=masks[i];g.beginPath();g.moveTo(points[0],points[1]);
        for(let j=2;j<points.length;j+=2)g.lineTo(points[j],points[j+1]);
        g.closePath();g.clip();
        g.scale(1/kx,1/ky);
        g.drawImage(entry.body,(entry.frame.x-entry.box.x)*DENSITY,(entry.frame.y-entry.box.y)*DENSITY);
      }
      g.restore();
    }
  }
  function link(g,r,i,offset=0) {
    const p=r.parts[i];
    g.drawImage(r.atlas,p.sx,2,p.nx,p.ny,p.x+offset,p.y,p.w,p.h);
  }
  function hinge(g,x,y,a) {
    g.translate(x,y);g.rotate(a);g.translate(-x,-y);
  }
  function ease(t,from,to){
    const k=Math.min(1,Math.max(0,(t-from)/(to-from)));
    return k*k*(3-2*k);
  }
  // A staggered alignment check. The clamp stays level as its elbow
  // folds, and opens before retracting. No simulated work or status LEDs.
  function rigDraw(g,e,x,y,now) {
    const r=e.rig,b=e.box,handling=e.spec.image==='robot_arm.png';
    const period=80,t=(Math.floor(now/period)%116)*period;
    stepAt(now,period);
    g.save();
    try {
      g.translate(x+b.x,y+b.y);g.scale(r.kx/DENSITY,r.ky/DENSITY);
      g.imageSmoothingQuality='low';
      link(g,r,0);
      if(handling){
        const seek=ease(t,320,1640)-ease(t,3590,4760);
        const lower=ease(t,1020,2100)-ease(t,2880,4020);
        const grip=ease(t,2010,2490)-ease(t,3330,3830);
        const trim=ease(t,6290,7180)-ease(t,7690,8530);
        const a=-.199*seek-.095*lower+.061*trim;
        const b=-.098*seek-.207*lower-.094*trim;
        hinge(g,152,196,a); link(g,r,1);
        hinge(g,186,44,b-a); link(g,r,2);
        hinge(g,61,60,-b); link(g,r,3);
        link(g,r,4,grip*12);link(g,r,5,-grip*12);link(g,r,6);
      }else{
        const clear=ease(t,0,1170)-ease(t,3240,4560);
        const sweep=ease(t,3860,5280)-ease(t,6740,8160);
        const align=ease(t,5200,5960)-ease(t,6310,7500);
        const a=-.232*clear-.145*sweep+.051*align;
        const b=-.142*clear+.174*sweep-.143*align;
        hinge(g,51,111,a);link(g,r,1);
        hinge(g,93,41,b-a);link(g,r,2);
      }
    } finally {g.restore();}
  }
  // Project two nested rings around the existing yoke pins. Every
  // orientation is shared by both instruments. Leave the dome, frame
  // and console on the original body, including its static shadow.
  const wheelSize=72,wheelSteps=32;
  function gimbalStrip(){
    const strip=canvas(8*wheelSize,4*wheelSize),g=strip.getContext('2d');
    const circle=(x,y,r,ink)=>{
      g.fillStyle=ink;g.beginPath();g.arc(x,y,r,0,2*Math.PI);g.fill();
    };
    const stud=(x,y)=>{
      circle(x,y,6,'#161c22');circle(x,y,4.7,'#84776a');
      circle(x,y-.8,3.3,'#4d4946');circle(x-1,y-1.9,1.6,'#d3b993');
    };
    for(let i=0;i<wheelSteps;i++){
      g.save();
      g.translate((i%8+.5)*wheelSize,((i>>3)+.5)*wheelSize);
      g.scale(.49,.49);g.lineCap='round';g.lineJoin='round';
      const phase=i*Math.PI*2/wheelSteps;
      const pitch=.36+.155*Math.sin(phase),bank=.53*Math.sin(phase-.7);
      const sp=Math.sin(pitch),cp=Math.cos(pitch);
      // x points along the axle. v turns on that axle, u turns on v.
      const v=[0,sp,cp],u=[Math.sin(bank),-cp*Math.cos(bank),sp*Math.cos(bank)];
      const radial=[1,0,0],cross=[Math.cos(bank),cp*Math.sin(bank),-sp*Math.sin(bank)];
      const glass=g.createRadialGradient(-30,-47,6,0,1,69);
      glass.addColorStop(0,'#43464b');glass.addColorStop(.64,'#252b32');glass.addColorStop(1,'#141a21');
      g.beginPath();g.ellipse(0,0,65,68,0,0,7);g.fillStyle=glass;g.fill();
      // A fixed foot and the two rear bearing sockets remain in shadow.
      g.beginPath();g.ellipse(0,50,39,10,0,0,TAU);
      g.fillStyle='#0c1018';g.fill();g.strokeStyle='#45403b';g.lineWidth=2;g.stroke();
      g.fillStyle='#706556';g.fillRect(-64,-3,128,5);
      const brass=g.createLinearGradient(-30,-50,25,49);
      ['#c19050','#95643b','#d5aa6a','#704b32'].forEach((c,i)=>brass.addColorStop(i/3,c));
      const steel=g.createLinearGradient(-38,-44,49,18);
      ['#bcae91','#766c5e','#968d7d','#5e584f','#a59983'].forEach((c,i)=>steel.addColorStop(i/4,c));
      function ring(a,b,r,w,colour,near){
        const start=Math.atan2(-a[2],b[2])+(near?0:Math.PI);
        g.beginPath();
        for(let j=0;j<=24;j++){
          const t=start+j*Math.PI/24,c=Math.cos(t)*r,s=Math.sin(t)*r;
          const x=c*a[0]+s*b[0],y=c*a[1]+s*b[1];
          if(j)g.lineTo(x,y);else g.moveTo(x,y);
        }
        g.save();g.translate(0,2);g.lineWidth=w+4;g.strokeStyle='#10161e';g.stroke();g.restore();
        g.lineWidth=w;g.strokeStyle=near?colour:'#72685b';g.stroke();
        g.save();g.translate(-.9,-1.65);g.lineWidth=2.2;
        g.strokeStyle=near?'#f6dfb5c5':'#c8ae7d9a';g.stroke();g.restore();
      }
      ring(radial,v,60,8.2,steel,false);
      ring(u,v,55,9.8,steel,false);
      ring(u,cross,35,5,brass,false);
      const core=g.createRadialGradient(-4,-4,0,0,0,15);
      core.addColorStop(0,'#fff8bd');core.addColorStop(.38,'#e4aa4c');
      core.addColorStop(.78,'#93511d');core.addColorStop(1,'#3f3024');
      circle(0,0,17,'#17191b');circle(0,0,15,core);
      ring(u,cross,35,5,brass,true);
      ring(u,v,55,9.8,steel,true);
      ring(radial,v,60,8.2,steel,true);
      stud(0,60*sp);stud(-59,0);stud(59,0);
      g.beginPath();g.ellipse(0,0,54,60,0,3.83,4.42);
      g.strokeStyle='#c5e2ed68';g.lineWidth=3.1;g.stroke();
      g.restore();
    }
    return strip;
  }
  // Dimensions below are the measured, cropped face, in authored pixels.
  // A model is bound once at load, never by searching a room every frame.
  const TAU=2*Math.PI;
  function glint(g,x,y,r,colour,hot='#fff7dc'){
    g.beginPath();g.arc(x,y,r,0,TAU);g.fillStyle=colour;g.fill();
    g.fillStyle=hot;g.fillRect(x-r*.42,y-r*.38,r*.83,r*.76);
  }
  function rim(g,x,y,rx,ry,start,length,colour,w,angle=0){
    g.beginPath();g.ellipse(x,y,rx,ry,angle,start,start+length);
    g.lineWidth=w;g.strokeStyle=colour;g.stroke();
  }
  function navMap(g,t){
    // A moving satellite passes behind the raised globe on the far arc.
    const a=t*TAU/13500,x=306+159*Math.cos(a),y=116+62*Math.sin(a);
    if(y>83||Math.abs(x-307)>53){
      rim(g,306,116,159,62,a-.33,.29,'#ffe7a993',3.7);
      glint(g,x,y,10,'#ffc358af');
    }
    const b=t*TAU/6260;
    if(Math.sin(b)>0||Math.abs(Math.cos(b))>.64){
      rim(g,309,73,81,13,b-.38,.39,'#adffffca',4.8,-.335);
      const c=81*Math.cos(b),d=13*Math.sin(b);
      glint(g,309+.944*c+.329*d,73-.329*c+.944*d,6,'#91ffffae','#eaffff');
    }
  }
  const astrolabePath=[74,83,115,70,162,63,199,39,264,47];
  function chart(g,t){
    // Retrace only the chart's existing brass inlay. Stop at the last fix.
    const p=(t%8240)/1450;
    if(p>=4)return;
    const k=2*Math.floor(p),u=p-Math.floor(p),r=astrolabePath;
    const x=r[k]+(r[k+2]-r[k])*u,y=r[k+1]+(r[k+3]-r[k+1])*u;
    g.globalAlpha*=Math.min(p*4,(4-p)*4,1);
    glint(g,x,y,6.6,'#ffc96889');
  }
  function gyro(g,t,plate){
    const k=Math.floor(t/125)%wheelSteps;
    const span=wheelSize/.49;
    g.drawImage(plate,k%8*wheelSize,(k>>3)*wheelSize,wheelSize,wheelSize,110-span/2,79-span/2,span,span);
  }
  function scanner(g,t){
    // Only the three installed light guides catch the revolving bore.
    // Nothing scans across the bed or writes to a medical display.
    const u=(t%7330)/5630;
    if(u>=1)return;
    const a=2.6+u*4.2;
    if(!((a>=2.61&&a<=3.67)||(a>=4.42&&a<=5.00)||(a>=5.75&&a<=6.76)))return;
    rim(g,228,232,109,98,a-.090,.18,'#fffffffa',8.5);
    rim(g,228,232,109,98,a-.125,.219,'#b3ffff8c',17);
  }
  function sterilizer(g,t){
    const u=(t%9670)/3900;if(u>=1)return;
    g.globalAlpha*=Math.sin(Math.PI*u);
    const x=67+96*u;
    g.fillStyle='#ffb95a37';g.fillRect(x-5,64,14,40);
    g.fillStyle='#fff3acb2';g.fillRect(x-1,65,5,3);g.fillRect(x,97,8,2);
  }
  function currents(g,t,x,y,height,r,drift){
    // Short rising pairs. A bubble grows on release, drifts sideways,
    // catches a specular edge, then vanishes under the waterline.
    const a=g.globalAlpha;
    for(let j=0;j<2;j++){
      const v=t-j*355;if(v<0||v>2140)continue;
      const q=v/2140,px=x+drift*(Math.sin(q*4.25+j)*.44+j*.52);
      const py=y-height*(q*.72+.28*q*q),s=r*(.72+.28*q)*(j?.75:1);
      g.globalAlpha=a*Math.min(1,q*8,(1-q)*9);
      g.beginPath();g.arc(px,py,s,0,TAU);g.fillStyle='#88dbda8f';g.fill();
      g.fillStyle='#defff5ea';g.fillRect(px-s*.62,py-s*.7,s,s*.8);
    }
    g.globalAlpha=a;
  }
  function cistern(g,t){
    currents(g,t%3260,147,190,56,5,12);
    currents(g,(t+1430)%3710,208,187,50,4.3,-11);
    currents(g,(t+2740)%5130,319,179,48,3.5,5);
    const x=155+23*Math.sin(t/1540);
    rim(g,x,128,24,5,.18,2.68,'#d2fff7a5',2.4);
  }
  function tanks(g,t){
    currents(g,t%4870,66,150,40,2.6,3);
    currents(g,(t+2180)%5320,175,150,40,2.6,-2.8);
  }
  function flask(g,t){
    currents(g,t%5940,161,247,17,2.3,6);
    currents(g,(t+2140)%5470,75,252,14,2.1,-6);
  }
  function meniscus(g,q,x,y,r){
    if(q>=1)return;
    if(q<.33){
      const s=1+q*16;
      rim(g,x,y,s,.7*s,3.26,2.62,'#fff3c58c',2.2);
      rim(g,x,y,s,.64*s,.19,2.82,'#844120aa',2);
    }else{
      const a=g.globalAlpha;g.globalAlpha*=1-(q-.33)/.67;
      rim(g,x,y,4+r*q,1.8+.37*r*q,.18,2.56,'#ffe3a9c9',2.6);
      rim(g,x,y,5+r*q,2.4+.37*r*q,3.62,2.21,'#7a3d2295',2);
      g.globalAlpha=a;
    }
  }
  function vatSurface(g,t){
    meniscus(g,(t%4230)/1760,106,88,26);
    meniscus(g,((t+2570)%5440)/2080,250,104,37);
    meniscus(g,((t+1280)%6910)/1650,179,66,21);
  }
  function gauge(g,t){
    // The pivot stays fixed. Paint over just the original hairline,
    // leaving graduations and the coloured limit sector visible.
    for(let i=0;i<3;i++){
      const x=31+i*44,y=61;
      const a=-.78+.34*Math.sin(t/(1150+300*i)+i*2)+.08*Math.sin(t/320+i);
      g.beginPath();g.moveTo(x-5.6,y+5.6);g.lineTo(x+9,y-9);
      g.lineWidth=3.2;g.strokeStyle='#c9c1aa';g.stroke();
      const dx=Math.cos(a),dy=Math.sin(a);
      g.beginPath();g.moveTo(x-5*dx,y-5*dy);g.lineTo(x+12*dx,y+12*dy);
      g.lineWidth=2.6;g.strokeStyle='#212832';g.stroke();
      g.fillStyle='#212832';g.fillRect(x-2.5,y-2.5,5,5);
    }
  }
  function vapour(g,t,originX,originY,height,width,lean){
    const q=t/2640;
    if(q>=1)return;
    const a=g.globalAlpha;
    const y=originY-height*q,x=originX+lean*q+Math.sin(q*6.5)*width*.95;
    const l=height*(.17+.24*q),swirl=width*(.9+q*1.3);
    const base=y+Math.min(height*q,l),dx=Math.cos(q*7)*swirl;
    g.beginPath();g.moveTo(x,base);
    g.bezierCurveTo(x+swirl,base-l*.33,x-swirl,y+l*.21,x+dx,y);
    g.globalAlpha=a*Math.min(q*5,1)*(1-q);
    g.lineWidth=width*(1.9+q);g.strokeStyle='#edd9b65d';g.stroke();
    g.lineWidth=width*.62;g.strokeStyle='#fff1d9b9';g.stroke();g.globalAlpha=a;
  }
  function stove(g,t){
    vapour(g,t%3860,526,602,110,8,-28);
    vapour(g,(t+1630)%4250,550,606,105,6,-17);
    vapour(g,(t+3080)%5240,412,557,68,6,11);
    // Gas already visible through the grate. Change only the tips.
    const k=Math.sin(t/313)+.58*Math.sin(t/187);
    g.fillStyle='#86ccffad';
    g.fillRect(355,657,5,7+k*2);g.fillRect(373,658,4,6-k*2);g.fillRect(521,665,5,6+k*2);
  }
  function hearth(g,t){
    for(let i=0;i<2;i++){
      const y=i?377:240,s=Math.sin(t/252+i*16),h=14+4*s+4*Math.sin(t/383+i);
      g.beginPath();g.moveTo(153,y);
      g.quadraticCurveTo(153,y-h*.78,166+4*s,y-h);
      g.quadraticCurveTo(165,y-h*.56,178,y);g.fillStyle='#ffe993ad';g.fill();
      g.fillStyle='#ffca6645';g.fillRect(113+4*s,y+12,83,3);
    }
  }
  function coffeeValve(g,t){ vapour(g,t%9250,149,119,32,3.8,-10); }
  function bead(g,t,x,y,h,r){
    if(t>4760)return;
    const q=t/4760,p=ease(q,.24,.64)*.38+ease(q,.66,1)*.62;
    const a=g.globalAlpha;
    g.globalAlpha=a*Math.min(q*4,1,(1-q)*6);x+=1.3*Math.sin(q*8);y+=p*h;
    g.fillStyle='#9fe2ee55';g.fillRect(x-r*.42,y-r*3,r*.84,3*r);
    g.beginPath();g.ellipse(x,y,r,r*1.37,0,0,TAU);g.fillStyle='#264756bd';g.fill();
    g.fillStyle='#d1f0efcf';g.fillRect(x-r*.7,y-r,r,r);g.globalAlpha=a;
  }
  function condensation(g,t){
    bead(g,t%8450,48,155,114,3.8);
    bead(g,(t+3630)%9470,86,170,79,3.2);
  }
  function washstand(g,t){
    const u=t%13640;if(u>=2640)return;
    if(u<1740){
      const s=u/1740,y=94+(u<1350?2*s:2+16*((u-1350)/390)**2);
      glint(g,180,y,1+s*2.2,'#9ab6beab','#daffff');
    }else{
      const q=(u-1740)/900;g.globalAlpha*=1-q;
      rim(g,180,111,3+q*16,1+q*2.5,0,TAU,'#cfedeabd',1.7);
    }
  }
  function platter(g,t){
    // 33 1/3 RPM. The second record in its sleeve and the pickup stay put.
    const a=(t%1800)*TAU/1800;
    rim(g,58,61,24,15,a,.84,'#bad0d7b0',2.6);
    rim(g,58,61,20,12,a+3.2,.75,'#c2d0cd66',2.2);
    const x=58+6*Math.cos(a),y=61+3.6*Math.sin(a);
    g.fillStyle='#592f1c';g.fillRect(x-2,y-1.5,4.3,3.3);
    g.fillStyle='#f1d494';g.fillRect(57,60,2.4,2.3);
  }
  function coinStars(g,t){
    // An idle marquee inside the arcade glass, no scores or player input.
    for(let i=0;i<5;i++){
      const u=((t+793*i)%3610)/3610;
      const x=29+((i*13)%58);
      g.fillStyle=i%2?'#badaffab':'#82cade8a';
      if(u>.48||x<36||x>84)g.fillRect(x,66+47*u,3.15,4.6);
    }
  }
  function road(g,t){
    const q=t%1250/1250;
    for(let i=0;i<3;i++){
      const u=(i+q)/3,s=u*u;
      g.fillStyle='#f4e3a591';
      g.fillRect(56-26*s,101+26*s,1.1+2*s,1.1+3*s);
      g.fillRect(62+26*s,101+26*s,1.1+2*s,1.1+3*s);
    }
  }
  // [width, height, clock interval, painter]. Indexed once per prepared
  // south view. Keep this independent of real occupancy or task status.
  const fittings={
    starmap_table:[600,389,110,navMap],
    holo_table:[360,240,125,chart],
    inertial_gyro:[220,242,125,gyro],
    diag_scanner:[480,564,90,scanner],
    sterilizer_cabinet:[240,249,155,sterilizer],
    pump_cabinet:[480,361,125,cistern],
    water_tanks:[240,258,150,tanks],
    atmo_analyzer:[150,193,160,gauge],
    vat:[382,278,125,vatSurface],
    fume_hood:[240,406,140,flask],
    range_island:[960,880,90,stove],
    bread_oven:[360,538,145,hearth],
    coffee_counter:[360,239,125,coffeeValve],
    shower_pod:[160,356,140,condensation],
    washstand:[360,211,100,washstand],
    record_shelf:[240,219,90,platter],
    arcade_racer:[120,290,100,road],
    arcade_rocket:[120,259,120,coinStars]
  };
  function drawFitting(g,e,x,y,state){
    if(!state||state.still||!(state.now>0)||state.x==null||e.lost)return;
    const fit=e.fitting;
    // The existing vat work ripple and occupied arcade screens take priority.
    if((fit[3]===vatSurface||fit[3]===coinStars||fit[3]===road)&&(state.work||state.occupied))return;
    if(Math.abs(g.getTransform().a)<=1.3)return;
    const b=e.box,dt=fit[2],tick=Math.floor(state.now/dt);
    const offset=((x*29+y*13)/12|0)&1023;
    stepAt(state.now,dt);
    g.save();
    try{
      g.translate(x+b.x,y+b.y);
      const face=e.panel;
      if(face)g.transform(face.a,face.b,0,face.d,face.x,face.y);
      else g.scale(b.width/fit[0],b.height/fit[1]);
      g.globalCompositeOperation='source-over';
      g.lineCap='round';
      fit[3](g,(tick+offset)*dt,e.strip);
    }finally{g.restore();}
  }
  function supportedIsland(source){
    const cv=canvas(960,880), g=cv.getContext('2d');
    function bar(x,y,w,h,colour){g.fillStyle=colour;g.fillRect(x,y,w,h);}
    // The gantry sits on the rear edge of the range. Left and right
    // brackets descend behind the cooking surface, clear of the pans.
    for(const x of [221,696]){
      bar(x-15,420,30,150,'#17191c');bar(x-12,442,24,124,'#655646');
      bar(x-9,458,5,96,'#c0a582');bar(x+5,456,5,96,'#332c26');
      for(const y of [489,536]){
        bar(x-20,y,40,15,'#30221d');bar(x-17,y+2,34,9,'#986339');
        bar(x-13,y+2,13,5,'#ebbe76');
      }
    }
    g.drawImage(source,0,336,960,544,0,336,960,544);
    // Cap both pre-existing copper collars with one recirculating filter.
    bar(270,318,380,39,'#1c1c1e');bar(276,320,368,32,'#675544');
    bar(283,321,354,4,'#ddc094');bar(302,328,316,21,'#241e1b');
    for(let x=312;x<614;x+=13)bar(x,330,5,15,'#756350');
    for(const x of [286,628])bar(x,332,6,6,'#c49b60');
    return cv;
  }
  // Prepare the secondary image at the same density as the main blit.
  // Only these two static views use a companion, never player artwork.
  function companionArt(id,base,w,h){
    const cv=document.createElement('canvas');cv.width=w;cv.height=h;
    const c=cv.getContext('2d',{willReadFrequently:true});
    if(id==='plate_shelf'){
      const half=base.width/2;
      for(let row=0;row<2;row++)
        c.drawImage(base,row*half,0,half,base.height,0,row*12*DENSITY,w,base.height);
    }else{
      c.drawImage(base,0,0);
      // Mask only the glass. Keep the bolts, gasket and inset bevel.
      c.scale(w/480,h/208);
      c.beginPath();c.moveTo(49,55);c.lineTo(430,55);c.lineTo(445,69);
      c.lineTo(445,156);c.lineTo(430,170);c.lineTo(49,170);
      c.lineTo(34,156);c.lineTo(34,69);c.closePath();c.clip();
      c.fillStyle='#060a12';c.fillRect(32,51,418,122);
      let seed=73011;
      const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
      const glow=(x,y,r,tint)=>{
        const a=c.createRadialGradient(x,y,0,x,y,r);
        a.addColorStop(0,tint);a.addColorStop(1,'#09122200');
        c.fillStyle=a;c.fillRect(x-r,y-r,r*2,r*2);
      };
      glow(151,92,152,'#233862cc');glow(257,133,129,'#4134558f');
      for(let i=0;i<106;i++){
        const x=60+rand()*328, y=53+x*.23+29*(rand()+rand()-1);
        glow(x,y,6+rand()*42,i%3?'#558dc12a':'#d59fb624');
      }
      for(let i=0;i<109;i++){
        const x=38+rand()*405,y=56+rand()*112,l=rand();
        c.fillStyle=l>.94?'#dbfaff':l>.76?'#96b6c7':'#6a83a2';
        c.fillRect(x,y,l*2+.6,l*2+.6);
      }
      for(const [x,y] of [[142,88],[171,82],[330,126]]){
        glow(x,y,16,'#8ecffea0');c.fillStyle='#e6ffff';
        c.fillRect(x-4,y-1,9,2);c.fillRect(x-1,y-4,2,9);
      }
    }
    return cv;
  }

  const patina=closeUp && typeof AuroraSky!=='undefined' && AuroraSky.patina;
  function cabinPaper(im,desk){
    const cv=canvas(im.width,im.height),g=cv.getContext('2d');
    g.drawImage(im,0,0);g.globalCompositeOperation='source-atop';
    if(desk){
      g.fillStyle='#171820b3';g.fillRect(65,94,39,6);
      g.fillStyle='#45342b';g.fillRect(68,56,36,42);
      g.fillStyle='#a57644';g.fillRect(68,56,34,3);
      AuroraSky.keepsake(g,71,59,29,36,'frame');
    }else{
      // The postcard follows the foreshortened face of the open locker.
      AuroraSky.keepsake(g,197,344,49,62,'forest',.012,.39);
    }
    return cv;
  }
  const millwork={
    'podchair:s':[237,323],'podchair:e':[262,386],
    'podchair:w':[262,384],'podchair:n':[356,650],
    'booth:w':[289,646],'booth:e':[696,1789],
    'dinerchair:e':[227,359],'dinerchair:w':[226,359],
    'couch:s':[1859,682],'bunk:s':[1139,1188],'longtable:s':[1738,658],
    ...(closeUp ? {'longtable:e':[179,380]} : {}),
    'stool:s':[400,454],'sidetable:s':[236,311]
  };
  function furnishing(g,id,view,w,h){
    if(closeUp&&id==='couch')return detailPlate(g,id,w,h);
    const side=view==='e'||view==='w',table=id==='sidetable',stool=id==='stool';
    const H=table?132:stool?114:side?148:view==='s'?136:182;
    const [sw,sh]=id==='booth'?[40,98]:id==='dinerchair'?[40,63]:id==='bunk'?[100,104]:id==='couch'?[190,70]:id==='longtable'?(side?[76,161]:[160,61]):[100,H];
    g.scale(w/sw,h/sh);
    if(view==='w'){g.translate(sw,0);g.scale(-1,1);}
    g.lineJoin='round';
    const metal='#35404a',ochre='#cb8044',pale='#beb49a',edge='#151c23',lit='#9ea5a1';
    const ramp=(a,b,horizontal,...colors)=>{
      const r=horizontal?g.createLinearGradient(a,0,b,0):g.createLinearGradient(0,a,0,b);
      colors.forEach((c,i)=>r.addColorStop(i/(colors.length-1),c));return r;
    };
    const steel=(a,b)=>ramp(a,b,true,'#29323a','#8e958c','#606971','#37404b','#222932');
    const line=(p,c,width=2)=>{
      g.beginPath();g.moveTo(p[0],p[1]);for(let i=2;i<p.length;i+=2)g.lineTo(p[i],p[i+1]);
      g.strokeStyle=c;g.lineWidth=width;g.stroke();
    };
    const face=(p,c,s=edge,b=2)=>{
      g.beginPath();g.moveTo(p[0],p[1]);for(let i=2;i<p.length;i+=2)g.lineTo(p[i],p[i+1]);
      g.closePath();g.fillStyle=c;g.fill();if(s){g.lineWidth=b;g.strokeStyle=s;g.stroke();}
    };
    const bar=(x,y,a,b,c)=>{g.fillStyle=c;g.fillRect(x,y,a,b);};
    const box=(x,y,a,b,r,c,s=edge)=>face([x+r,y,x+a-r,y,x+a,y+r,x+a,y+b-r,x+a-r,y+b,x+r,y+b,x,y+b-r,x,y+r],c,s);
    const oval=(x,y,a,b,c,s=edge)=>{
      g.beginPath();g.ellipse(x,y,a,b,0,0,Math.PI*2);g.fillStyle=c;g.fill();
      if(s){g.strokeStyle=s;g.lineWidth=2;g.stroke();}
    };
    const pin=(x,y)=>{oval(x,y,2.7,2.5,edge,null);bar(x-1.6,y-1.3,3.2,1.6,pale);};
    if(id==='booth'||id==='dinerchair'){
      const booth=id==='booth', top=booth?14:24, bottom=sh-12;
      const red=ramp(10,39,true,'#552c2b','#9c4840','#a14b3c','#793530');
      for(const x of [6,30]){
        box(x,bottom-4,5,15,1,steel(x,x+5));bar(x-1,bottom+8,7,3,edge);
      }
      box(4,bottom-9,33,14,2,metal);bar(7,bottom+1,25,2,lit);
      box(2,3,10,bottom-2,4,steel(2,12));box(6,1,9,bottom-6,3,'#8a4035');
      line([7,bottom-14,7,7,9,4,12,4],'#e29c71',1.35);
      const n=booth?2:1, span=(bottom-top)/n;
      for(let j=0;j<n;j++){
        const y=top+j*span;
        box(12,y,27,span,4,red);line([14,y+6,17,y+3,35,y+3,37,y+6],'#d98964',1.5);
        for(let k=1;k<4;k++){
          const t=y+span*k/4;
          line([15,t,20,t+1,35,t],'#6c302c',1.5);bar(18,t+1,17,.9,'#c57554');
        }
      }
      bar(4,bottom-4,8,5,metal);pin(8,bottom-2);
      if(booth){bar(12,bottom+4,22,4,edge);bar(15,bottom+5,8,1.8,ochre);}
      return;
    }
    if(id==='bunk'){
      // Quarter berth. The mattress sits in a deep pan between brushed rails.
      // Leave the centre clear for the existing resting pose.
      box(4,6,92,90,4,'#232a31');box(6,1,88,17,4,metal);bar(11,3,78,3,lit);
      for(let x=17;x<80;x+=5)bar(x,8,3,4,edge);
      for(const x of [3,86]){
        box(x,7,11,95,3,steel(x,x+11));bar(x+3,17,3,60,'#343637');
        box(x-1,81,13,14,2,metal);pin(x+5,86);bar(x+2,91,7,3,ochre);
        pin(x+5,13);
      }
      box(11,13,78,74,5,ramp(11,89,true,'#706453','#c7b696','#ab9f8b','#716556'));
      box(19,16,63,24,6,'#61584b',null);
      face([17,17,21,13,76,13,81,15,79,24,82,35,74,34,55,36,24,33,17,35,19,27],
        ramp(13,35,false,'#998a70','#d3c8ae','#afa186'),'#675946',1.3);
      line([20,27,23,18,44,16,66,17,76,16],'#ece0c0',1.3);
      line([20,33,29,29,25,32,41,34,62,33,76,32,67,28],'#84765e',1.2);
      line([12,33,26,43,42,41,62,46,80,42,88,35],'#8e7f65');
      // Quilted olive blanket with a turned-down hem and woven border.
      face([10,42,24,44,60,42,72,45,89,41,90,81,82,89,17,88,10,84],
        ramp(10,90,true,'#454735','#858261','#646950','#747756','#484a36'));
      for(let x=18;x<87;x+=12){
        line([x,52,x-2,59,x+1,71,x,84],'#3c463b',1.3);
        line([x+1,52,x,60,x+3,71,x+1,84],'#969271',1.4);
      }
      line([11,45,26,48,60,46,73,49,89,45],'#343830',9);
      line([11,44,27,46,60,44,73,47,89,43],'#92916c',6);
      line([11,72,60,73,88,71],'#c28c53',4);bar(11,77,78,2,'#cdb382');
      box(12,84,76,15,3,metal);bar(14,85,71,2,lit);
      box(21,89,58,10,2,'#535653');bar(39,90,22,5,edge);bar(42,91,16,1.8,pale);
      return;
    }
    if(id==='couch'){
      // Inboard face of a three-place settee. Separate cushions, deep
      // arm pads and a boot locker on the aisle side of the backrest.
      const blue=(x,w)=>ramp(x,x+w,true,'#293647','#5d7381','#506274','#354153');
      for(const x of [11,89,168]){box(x,53,11,15,2,steel(x,x+11));bar(x-1,64,13,5,edge);}
      box(5,22,180,39,6,metal);box(7,39,176,24,4,'#20252b');
      for(let i=0;i<3;i++){
        const x=23+i*48;
        box(x,10,47,33,6,blue(x,48));
        line([x+2,29,x+4,15,x+10,13,x+38,13,x+43,16],'#8796a0',1.3);
        for(let k=1;k<4;k++)line([x+k*11,17,x+k*11-1,27,x+k*11,34],'#354756',1.2);
        box(x,33,47,20,4,ramp(33,53,false,'#5d6d7b','#3a4752','#273544'));
        bar(x+3,36,40,1.7,lit);
        box(x,54,47,10,2,metal);bar(x+17,56,14,4,edge);bar(x+19,56,10,1.5,pale);
      }
      for(const x of [2,166]){
        box(x,2,22,56,6,steel(x,x+22));box(x+2,1,18,37,5,blue(x,22));
        line([x+4,28,x+4,6,x+7,4,x+15,4],'#a1afb1',1.5);bar(x+3,36,16,3,ochre);
        pin(x+11,47);
      }
      // One ribbed throw folded over an arm.
      face([9,6,22,5,35,12,38,25,34,40,19,38,20,16],ramp(9,37,true,'#9e6141','#be8351','#734532'));
      line([20,29,35,32,34,35,21,33],pale,2);line([14,8,24,15,25,27],'#d8965d');
      return;
    }
    if(id==='longtable' && side){
      // This is the end of the same five-board oak top. Keep the support
      // trapezoid (y=11..103) clear for mugs and the model ship.
      for(const x of [8,56]){
        box(x,100,12,57,2,steel(x,x+12));bar(x-2,154,16,5,edge);
        bar(x,154,11,1.5,lit);bar(x+3,124,2,22,'#a39475');pin(x+6,150);
      }
      box(15,131,46,7,2,metal);bar(19,132,38,1.5,lit);
      box(6,96,64,22,3,metal);for(let x=15;x<63;x+=5)bar(x,109,3,6,edge);
      face([5,9,69,9,75,101,71,109,5,109,1,101],steel(0,76));
      face([8,1,68,1,72,6,75,99,71,104,5,104,1,99,4,6],metal);
      face([10,5,66,5,69,100,7,100],ramp(5,100,false,'#64442f','#976d49','#815537','#6e4733'));
      for(let j=1;j<5;j++){
        const x=10+11.2*j, end=7+12.4*j;
        line([x,6,end,99],'#4b342a',1);line([x+1,6,end+1,99],'#b28a59',.8);
      }
      for(let j=0;j<21;j++){
        const x=12+(j*19)%52,y=12+(j*31)%56;
        line([x,y,x+(x-38)*.018,y+11+j%17],'#edbf8b6e',.85);
      }
      for(const y of [5,96]){
        bar(6,y,64,5,metal);bar(8,y,60,1.1,lit);pin(11,y+2.4);pin(65,y+2.4);
      }
      line([2,98,6,104,70,104,74,98],lit,1.6);
      bar(10,104,10,3,ochre);bar(55,104,9,3,pale);return;
    }
    if(id==='longtable'){
      // Use the exact long table support plane. The rack and rolled
      // nosing sit below it so stacked objects still meet the top.
      for(const x of [7,141]){
        box(x,32,12,27,2,steel(x,x+12));bar(x-2,56,16,4,edge);bar(x,56,11,1.5,lit);
      }
      box(16,38,128,15,2,metal);for(let x=24;x<139;x+=5)bar(x,45,3,6,edge);
      box(1,4,158,45,5,steel(0,159));box(1,1,158,45,5,'#444e52');
      box(5,3,150,41,3,ramp(3,44,false,'#64442f','#976d49','#815537','#6e4733'));
      for(let i=1;i<5;i++){
        bar(6,3+i*8,148,1,'#4b342a');bar(6,4+i*8,148,.8,'#b28a59');
        for(let j=0;j<5;j++)bar(11+(i*67+j*42)%99,i*8-3+j,9+(i*j*8)%32,.65,'#e6b47961');
      }
      for(const x of [3,151]){bar(x,5,5,37,metal);pin(x+2.5,9);pin(x+2.5,39);}
      line([2,41,6,46,153,46,158,40],lit,1.5);
      bar(15,46,15,3,ochre);bar(128,46,13,3,pale);
      return;
    }
    if(table){
      // The original lamp/radio mounting plane spans y=11..141 / 311.
      // Step the rear legs up to that plane. Do not close the footwell.
      for(const x of [13,76]){
        box(x,34,11,63,2,steel(x,x+11));bar(x-1,90,13,9,edge);
      }
      box(18,60,63,31,4,'#25282b');box(19,79,62,11,2,metal);
      for(const x of [7,81]){
        box(x,58,12,69,2,steel(x,x+12));bar(x+3,81,2,32,'#a39a80');
        box(x-3,119,18,11,3,metal);bar(x,120,11,2,lit);pin(x+5,125);
      }
      box(11,61,78,29,3,'#302824');
      box(19,64,62,20,4,ramp(64,85,false,'#856349','#533a2e'));bar(34,68,32,8,edge);
      bar(38,68,24,3,pale);pin(24,74);pin(76,74);
      face([3,46,97,46,97,63,91,71,9,71,3,64],steel(2,97));
      face([9,1,91,1,97,9,98,54,91,62,9,62,2,55,3,8],metal);
      face([12,5,88,5,93,10,94,52,89,58,11,58,6,52,7,10],ramp(5,62,false,'#76533d','#926e4e','#5b4336'));
      for(let j=0;j<8;j++)bar(10+j%3*7,9+j*6,55+(j*13)%22,1.2,j%2?'#c9ab7861':'#2c232070');
      line([3,55,9,62,91,62,96,55],lit);bar(7,63,12,4,ochre);bar(75,63,15,4,'#ccc0a2');
      return;
    }
    const rear=view==='n',hub=side?45:50,base=H-16;
    // Bolted turntable, retaining collar and a short, exposed gas lift.
    oval(hub,base+3,stool?33:30,12,'#252b32');
    oval(hub,base,stool?33:30,12,steel(hub-31,hub+31));
    oval(hub,base-1,21,8,'#242930');oval(hub,base-4,16,7,metal);
    for(const dx of [-24,24])pin(hub+dx,base+1);
    box(hub-9,base-31,18,27,3,steel(hub-9,hub+9));
    bar(hub-10,base-11,20,4,edge);bar(hub-8,base-11,12,2,ochre);
    if(stool){
      oval(50,80,38,12,metal);oval(50,78,32,8,edge);oval(50,75,31,7,steel(17,80));
      box(35,48,30,27,5,steel(35,65));bar(38,62,24,4,edge);bar(62,56,24,6,metal);bar(79,54,8,9,ochre);
      oval(50,44,45,17,steel(5,95));oval(50,39,47,17,'#20272b');
      box(3,24,94,20,8,ramp(2,98,true,'#754339','#a56248','#61372e'));
      oval(50,25,47,23,ramp(2,47,false,'#bc8060','#8b503e','#6d4236'));
      oval(50,24,40,18,'#965945','#dea57b');line([22,19,77,19],'#713d34');
      for(const x of [26,48,70])pin(x,49);return;
    }
    const saddle=ramp(0,98,true,'#6f3931','#ae6247','#874836','#512e29');
    const shell=steel(4,92),trim='#cc9164';
    if(side){
      // Offset bucket, raked back and side cheek. The cushion stays open
      // on the operator's side for the actual seated body.
      face([7,20,16,7,36,6,49,21,58,71,91,81,96,98,86,110,38,117,18,96],metal);
      face([25,20,43,14,54,23,60,69,86,76,90,92,43,86],saddle);
      line([44,21,51,27,57,65],trim);
      for(let y=35;y<67;y+=10)line([39,y+3,52,y], '#542f2b',2.5);
      box(14,3,36,24,7,shell);box(30,6,26,18,5,saddle);line([35,7,49,7,54,11],trim);
      face([31,76,51,69,88,75,97,83,93,94,47,101,32,91],saddle);
      line([47,72,85,76,94,81],trim);line([61,91,95,86],'#5a3128');
      face([4,27,12,15,27,26,40,65,53,93,86,96,93,103,82,114,41,118,17,102,9,77],shell);
      line([6,48,5,27,12,16,24,27,36,65],lit,3);
      face([7,38,14,33,24,43,31,69,23,83,15,77],'#27343c');
      for(let y=43;y<66;y+=6)line([12+(y-43)*.2,y,21+(y-43)*.2,y+4],lit,2);
      line([17,81,22,96,40,110,69,108],ochre,4);
      box(38,68,39,10,4,'#272c31');line([44,69,71,69],lit);
      face([44,78,56,78,51,101,38,98],metal);
      oval(36,92,12,13,edge);oval(36,92,9,10,'#778183');oval(36,92,5,6,metal);pin(36,91);
      box(31,110,37,8,3,metal);pin(75,105);pin(18,31);
    }else if(rear){
      if(closeUp){
        box(18,22,64,25,7,saddle);box(22,18,56,17,6,shell);
        line([27,21,72,21],lit,1.5);
      }else{box(18,12,64,35,8,saddle);box(22,3,56,28,8,shell);}
      face([4,45,17,24,82,24,96,45,91,114,73,144,26,144,9,116],shell);
      box(17,33,66,81,12,metal);box(24,39,52,65,7,'#1c282f');
      for(let j=0;j<7;j++)bar(29,46+j*8,42,4,'#59646a');
      line([10,88,13,112,26,135,74,135,88,111,89,88],ochre,4);
      box(27,119,46,16,3,edge);bar(34,122,23,5,pale);pin(16,47);pin(84,47);
    }else{
      box(8,11,84,86,14,shell);box(17,14,66,71,11,saddle);
      box(19,2,62,22,7,shell);box(24,5,52,18,6,saddle);
      for(let j=0;j<4;j++){bar(24,31+j*9,52,3,'#632f25');bar(24,34+j*9,52,1,trim);}
      box(9,71,82,36,9,shell);box(13,63,74,28,9,saddle);
      line([16,77,23,84,77,84,84,77],trim);
      for(const x of [3,80]){box(x,52,17,42,5,metal);box(x+1,53,15,10,3,lit);pin(x+8,81);}
      bar(23,96,54,4,ochre);bar(38,96,24,4,edge);
    }
  }

  // A physical chart desk, drawn once at preparation time. The fitted canvas
  // goes through the same hit mask, light response and recovery as the catalog.
  // Coordinates are tenths of a world pixel. The tabletop is 12 px deep in
  // projection with 9 px of knee room beneath its front rail.
  function chartDesk(g) {
    const edge='#252c32', joint='#434951', lip='#d5cbaf';
    const ramp=(x,y,w,h,...colors)=>{
      const f=g.createLinearGradient(x,y,x+w,y+h);
      colors.forEach((c,i)=>f.addColorStop(i/(colors.length-1),c));return f;
    };
    const path=(pts,fill,line,width=2)=>{
      g.beginPath();g.moveTo(pts[0],pts[1]);
      for(let i=2;i<pts.length;i+=2)g.lineTo(pts[i],pts[i+1]);
      if(fill){g.closePath();g.fillStyle=fill;g.fill();}
      if(line){g.strokeStyle=line;g.lineWidth=width;g.stroke();}
    };
    const plate=(x,y,w,h,r,c,ink,weight)=>path([x+r,y,x+w-r,y,x+w,y+r,x+w,y+h-r,
      x+w-r,y+h,x+r,y+h,x,y+h-r,x,y+r],c,ink,weight);
    const bar=(x,y,w,h,c)=>{g.fillStyle=c;g.fillRect(x,y,w,h);};
    const bolt=(x,y)=>{bar(x-2,y-2,5,5,edge);bar(x-1,y-2,3,2,lip);};
    const metal=ramp(0,0,356,0,'#847e6e','#b9b09a','#8c8676','#aea994','#777366');
    g.lineJoin='round';
    // Underframe. The transverse brace sits behind the two cast end legs.
    plate(49,140,262,51,5,'#343e47',edge,4);
    plate(85,159,190,27,4,'#1e2c35',joint);
    for(let x=94;x<263;x+=8)bar(x,164,3,16,'#49545b');
    for(const flip of [false,true]){
      g.save();if(flip){g.translate(360,0);g.scale(-1,1);}
      plate(32,203,74,34,8,'#4b5559',edge,5);
      plate(35,201,68,30,7,'#777c79',edge);
      path([43,114,97,129,94,185,88,203,88,219,51,219,51,202,43,191],ramp(41,0,55,0,'#636862','#898c80','#4e5960'),edge,4);
      plate(51,159,36,39,5,'#404c52',edge);
      for(let y=164;y<=188;y+=7){bar(56,y,25,4,'#232d32');bar(56,y+4,25,1.5,'#818781');}
      bar(55,205,29,5,'#b88042');bolt(42,222);bolt(95,222);
      path([37,196,43,206,43,211],null,'#c8c4ae',2);
      g.restore();
    }
    // External feeds terminate under the feet.
    if(!closeUp)
    for(const [w,c] of [[11,edge],[6,'#714b30'],[2,'#bf8441']]){
      g.beginPath();g.moveTo(211,175);g.bezierCurveTo(232,211,256,193,269,211);
      g.strokeStyle=c;g.lineWidth=w;g.stroke();
    }
    // Deep fascia, with the two sloping ends visible from above.
    plate(3,78,354,83,25,'#494e52',edge,5);
    path([5,112,30,130,330,130,355,112,355,136,330,160,30,160,5,136],
      ramp(0,108,0,52,'#797b70','#35404a'),edge,3);
    plate(37,130,286,29,5,'#747a76',edge,3);
    plate(96,136,168,20,3,'#313c45',edge,2);
    for(let i=0;i<3;i++){
      const x=102+i*53;plate(x,139,47,14,2,'#58615e',edge);
      bar(x+7,142,33,3,'#929586');bar(x+7,145,33,4,edge);
    }
    for(const x of [44,274]){plate(x,138,42,14,2,edge);bar(x+6,141,30,6,'#c78340');bar(x+7,141,28,2,'#ffe2a2');}
    // Recesses under the front overhang.
    bar(42,158,275,14,ramp(0,158,0,14,'#101921b0','#25303b00'));
    // Pale cast rim and stepped seal around a recessed glass chart.
    plate(2,10,356,128,27,'#525b5e',edge,4);
    plate(3,5,354,126,26,metal,edge,4);
    path([5,100,5,32,30,7,330,7,354,31],null,lip,3);
    path([6,103,30,127,331,127,354,103],null,'#e0d0ae',2);
    plate(43,13,274,105,13,'#d2c9b0','#6a675a',2);
    plate(46,13,268,101,12,'#39434a',edge,3);
    plate(51,18,258,91,10,ramp(0,20,0,88,'#0a2536','#0a6877','#0c3747'),'#1a292d',3);
    // Fixed etched chart in perspective. This is a physical reference,
    // independent of the station's current jobs or agent telemetry.
    g.save();g.clip();
    for(let i=0;i<12;i++)bar(59+i*22,18,1,92,'#9fddd537');
    for(let i=0;i<9;i++)bar(51,22+i*11,258,1,'#9fddd537');
    const ring=(x,y,r,c,w)=>{
      const pts=[];
      for(let i=0;i<=48;i++){const a=Math.PI*i/24;pts.push(x+r*Math.cos(a),y+r*.47*Math.sin(a));}
      path(pts,null,c,w);
    };
    for(const r of [24,49,77,106])ring(162,63,r,'#6fcac6a0',1.4);
    for(let i=0;i<52;i++){
      const x=55+(i*173)%249,y=20+(i*i*13+i*19)%86;
      bar(x,y,i%6?1.5:3,1.6,'#c1eee6ad');
    }
    const route=[74,83,115,70,162,63,199,39,264,47];
    path(route,null,'#246374',5);path(route,null,'#ffd091',2.1);
    for(let i=0;i<route.length;i+=2)plate(route[i]-3,route[i+1]-2,6,4,1,'#ffe3aa');
    ring(162,63,14,'#8dfff0',2.6);bar(161,50,2,26,'#8dfff0');
    for(let i=0;i<4;i++)bar(68,27+i*4,32-i*4,2,'#a1d6c8');
    path([69,18,140,18,82,109,51,109,51,47],'#e8ffff12');
    path([240,19,267,19,208,109,183,109],'#dafaff0f');g.restore();
    path([59,21,298,21,305,28],null,'#152f33',4);
    path([59,106,295,106,305,98],null,'#77b9ae',2);
    // Instrument pods, keycaps, corner screws, and an angled paper plot
    // clipped over one corner of the glass.
    for(const x of [13,322]){
      plate(x,34,25,65,4,'#485052',joint);
      for(let j=0;j<4;j++){
        const y=40+j*10;bar(x+4,y,17,8,edge);
        bar(x+5,y,15,5,j===1?'#b57534':'#a49b84');bar(x+5,y,15,1,lip);
      }
      plate(x+5,81,15,15,4,'#a9a898',edge);bar(x+10,82,3,7,joint);
    }
    for(const x of [34,326])for(const y of [17,118])bolt(x,y);
    g.save();g.translate(247,77);g.rotate(.16);
    bar(-2,2,59,38,'#17232b99');bar(0,0,55,36,'#cabc94');bar(2,2,26,32,'#e3d5b3');
    for(let i=0;i<5;i++)bar(5,6+i*5,13+(i%3)*4,1.6,'#877d6b');
    path([31,24,36,16,41,18,49,7],null,'#896952',2);
    plate(14,-2,20,6,1,'#79817f',joint);g.restore();
    for(let j=0;j<5;j++){
      const x=59+j*48;
      bar(x,114,2,15,'#4a4c47');bar(x+2,115,2,13,'#e0d5b8');
      bolt(x+8,121);
    }
    plate(143,115,67,16,3,edge,joint);
    for(let j=0;j<7;j++){
      const x=148+j*9;
      bar(x,118,7,9,j===5?'#be6d39':'#898f86');bar(x,118,7,3,j===5?'#ffc173':'#d3d6cb');
    }
    for(const x of [24,295]){bar(x,107,39,6,edge);bar(x,107,39,2,lip);}
    // Worn identification band across the cast lip. Keep the chart clean.
    for(const x of [72,216]){
      bar(x-2,115,35,11,edge);
      for(let j=0;j<3;j++){
        const u=x+j*10;
        path([u,124,u+5,116,u+11,116,u+6,124],'#d39548');
      }
    }
    path([7,60,8,34,30,9,89,9],null,'#f1ca8770',3);
    for(let j=0;j<51;j++){
      const x=30+(j*j*11+31*j)%286,y=j%3?8+j%8:129-j%4;
      bar(x,y,j%6+2,1.65,j%2?'#353739a0':'#e8dfc38c');
    }
    for(const x of [41,308]){
      bar(x,149,8,4,'#5136289c');
      path([x,149,x+7,150,x+4,157],'#7f422fa3');
    }
  }

  // Use the existing readback for a repeatable brushed finish and worn
  // chamfers. Never add a second canvas pass to a displayed frame.
  function etchDesk({data,width,height}) {
    let seed=0x9173;
    for(let y=0;y<height;y++){
      const band=(y%3===1?2:-1)+(y%7===2?1:0);
      for(let x=0;x<width;x++){
        const i=(y*width+x)*4;
        if(data[i+3]<180)continue;
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        const shine=(seed>>>24)/255-.5;
        const metal=(data[i+1]-data[i]<28);
        const shade=metal ? 32*shine+band : 5*shine;
        const a=metal ? 1.07-.39*Math.max(0,y/height-.42) : 1;
        for(let k=i;k<i+3;k++)data[k]=data[k]*a+shade;
      }
    }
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
      const chart=projectionReview && !preloaded && key==='holo_table:s' && v.mode==='approved'
        && v.sourceWidth===360 && v.sourceHeight===303;
      const view=key.split(':')[1];
      const projectionHandled=projectionReview&&typeof ProjectionPropEffects!=='undefined'&&ProjectionPropEffects.matches(id,view,v);
      const profile=projectionReview && !preloaded && !projectionHandled && v.mode==='approved' && millwork[key];
      const measured=measuredGeometry[key],mc=chart?{x:0,y:0,width:360,height:240}:measured&&measured.crop;
      const fitted=profile && profile[0]===v.sourceWidth && profile[1]===v.sourceHeight &&
        measured?.image===v.image && mc?.width===v.sourceWidth && mc.height===v.sourceHeight &&
        !mc.x && !mc.y && !v.foreground && v.effects===false;
      const size=closeUp && !preloaded && view==='s' && v.mode==='approved' && !v.foreground && cutList[id];
      const recut=!!size && size[0]===v.sourceWidth && size[1]===v.sourceHeight && measured?.image===v.image &&
        !mc.x&&!mc.y&&mc.width===size[0]&&mc.height===size[1];
      let im;
      if(recut){
        im=canvas(size[0],size[1]);
        detailPlate(im.getContext('2d',{willReadFrequently:true}),id,im.width,im.height);
      }else if(fitted){
        // Supersample at twice the final density, even for catalogue
        // sheets thousands of pixels across. Acquire a CPU context first.
        im=document.createElement('canvas');
        im.width=Math.min(v.sourceWidth,Math.ceil(v.bounds.width*DENSITY*2));
        im.height=Math.min(v.sourceHeight,Math.ceil(v.bounds.height*DENSITY*2));
        furnishing(im.getContext('2d',{willReadFrequently:true})||im.getContext('2d'),id,view,im.width,im.height);
      }else{
        im=chart?canvas(v.sourceWidth,v.sourceHeight):preloaded||await image(v.image);
        if(chart)chartDesk(im.getContext('2d',{willReadFrequently:true})||im.getContext('2d'));
        if(im.width!==v.sourceWidth || im.height!==v.sourceHeight)throw Error('source dimensions differ');
      }
      const gantry=closeUp && !preloaded && key==='range_island:s' && im.width===960 && im.height===880;
      if(gantry)im=supportedIsland(im);
      if(patina && !preloaded && v.mode==='approved'){
        if(key==='study_desk:s'&&im.width===240&&im.height===243)im=cabinPaper(im,true);
        if(key==='quarters_lockerbank:s'&&im.width===558&&im.height===495)im=cabinPaper(im,false);
      }
      const projection=projectionHandled?ProjectionPropEffects.prepare(id,view,im,v):null;
      const measuredOK=fitted || measured&&measured.image===v.image&&measured.width===im.width&&measured.height===im.height&&mc&&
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
      // One uniform fit for the prepared body, screen effects, masks, pick
      // alpha and floor contact. The navigation footprint remains unchanged.
      const bounds=chart?{x:0,y:0,width:36,height:24}:projectionReview && measuredOK && !preloaded && v.mode==='approved'
        ? crewBounds(id,view,v.bounds,crop,v.footprint.w*12) : v.bounds;
      const detail=closeUp && measuredOK && !preloaded && v.mode==='approved';
      const compact=detail && key==='research_samplecart:s';
      const channel=detail && key==='industrial_cabletray:s';
      const fitBounds=compact ? {x:0,y:-.25,width:24,height:12.25} :
        channel ? {x:0,y:0,width:36,height:5.75} : bounds;
      const box=fit(fitBounds,crop,v.contact,v.sourceHeight);
      // Lay a shallow cable channel along the back edge of the floor tile.
      // The exposed deck separates the jaws of the fabrication arm.
      if(channel){box.y=0;box.height=4.35;}
      // A flush port sits at tile centre. Trim empty edges before the steam extent is added.
      const recessed=detail && (id==='arc_floorlight'||id==='steamvent');
      if(recessed){
        box.height=id==='arc_floorlight'?7.8:box.height;
        box.y=(12-box.height)*.5;
      }
      if(recut){
        // The floor contact and walkable cells do not move. Give the
        // tower its own tile and clear the analyzer on the adjacent tile.
        if(id==='grow_tower') Object.assign(box,{x:.36,width:9.72});
        if(id==='shower_pod') Object.assign(box,{x:.25,width:11.5,y:-8.2,height:32.2});
        if(id==='robot_arm') Object.assign(box,{x:.55,width:22.9});
      }
      // Isolate the measured alpha rectangle before scaling. Sampling outside a
      // drawImage source crop can pull transparent padding into its edge pixels.
      const sample=fitted ? {x:0,y:0,width:im.width,height:im.height} : crop;
      const cropped=canvas(sample.width,sample.height),cg=cropped.getContext('2d');
      // Integer 1:1 staging cannot blend outside the alpha crop. Downscale only
      // afterward, from this isolated canvas, preserving the same sampling edge.
      if(measuredOK){cg.imageSmoothingEnabled=false;cg.drawImage(im,sample.x,sample.y,sample.width,sample.height,0,0,sample.width,sample.height);}
      else {const ci=cg.createImageData(crop.width,crop.height);
        for(let row=0;row<crop.height;row++)ci.data.set(rgba.subarray(((crop.y+row)*im.width+crop.x)*4,((crop.y+row)*im.width+crop.x+crop.width)*4),row*crop.width*4);
        cg.putImageData(ci,0,0);}
      // Release full-resolution staging storage as soon as the cropped source
      // exists. A full catalog must not retain every decode until a later GC.
      rgba=null;if(scan){scan.width=1;scan.height=1;}im.onload=null;im.onerror=null;
      // Trim unused transparent margins of the new fitted art. A small
      // tabletop object gets a sliver of room for contact in its own blit.
      const goods=projectionReview && !preloaded && measuredOK && v.mode==='approved' &&
        v.effects===false && !v.foreground && smallGoods.test(id);
      const frame={...(fitted || goods || recut || compact || channel || recessed ? box : bounds)},regions=v.nativeLayers||[],nb=v.nativeBounds||v.bounds;
      const include=(x,y)=>{const right=Math.max(frame.x+frame.width,x),bottom=Math.max(frame.y+frame.height,y);
        frame.x=Math.min(frame.x,x);frame.y=Math.min(frame.y,y);frame.width=right-frame.x;frame.height=bottom-frame.y;};
      if(gantry){
        const skip=Math.floor(316*box.height/im.height*DENSITY)/DENSITY;
        frame.y+=skip;frame.height-=skip;
      }
      if(v.contact){include(box.x,box.y);include(box.x+box.width,box.y+box.height);}
      if(goods)include(box.x+box.width+1.6,box.y+box.height+1);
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
      const insert=projectionReview && !preloaded && measuredOK && view==='s' && v.mode==='approved' && inserts[id];
      const extra=closeUp&&!preloaded&&measuredOK&&v.mode==='approved'&&!projectionHandled&&
        (key==='plate_shelf:s'&&im.width===240&&im.height===76 ? [pw/2,ph+12*DENSITY] :
         key==='viewport:s'&&im.width===480&&im.height===208 ? [pw,ph] : null);
      const articulated=detail && view==='s' && v.image===id+'.png' &&
        (id==='robot_arm' && recut || id==='weld_robot' && crop.width===240 && crop.height===221);
      const rig=articulated?rigLayout(id,box):null;
      // Idle screens no longer keep three complete copies of each desk.
      // Only their tiny glass markings are drawn when work is confirmed.
      const directGlass=detail && insert?.glass ? insert : null;
      const candidate=detail && view==='s' && v.image===id+'.png' && fittings[id];
      const fitting=candidate && !crop.x && !crop.y && crop.width===candidate[0] && crop.height===candidate[1] ? candidate : null;
      const hasRotor=fitting && fitting[3]===gyro;
      const cost=(hasRotor?wheelSize*wheelSize*wheelSteps:0)+(rig?rig.width*rig.height:0)+(extra?extra[0]*extra[1]:0)+pw*ph*((insert&&!directGlass?3:0)+(projectionHandled?1:v.mode==='native'?3:v.mode==='screen'||v.screenPower?10:v.mode==='pool'?49:['water','scanner','steam','pulse'].includes(v.mode)?13:['content','machine','service'].includes(v.mode)?2:1)+(v.foreground?1:0)+(!projectionHandled&&v.activity?2:0))+(projection?.image?projection.width*projection.height:0);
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
      let twinPixels=!replacing&&measuredOK&&v.mode!=='native'?cpuTwin(im,sample,box,frame,v.exposure||1,pw,ph):null;   // first load only (cpuTwin)
      const consoleKit=projectionReview&&!preloaded&&typeof IndustrialTextures!=='undefined'&&IndustrialTextures.panelKit&&
        (id==='desk'||id==='desk2'||view==='s'&&(id==='console'||id==='deskterminal'||id==='pixelrig'));
      if(consoleKit){
        if(twinPixels)g.putImageData(twinPixels,0,0);
        IndustrialTextures.panelKit(g,id,view,(box.x-frame.x)*DENSITY,(box.y-frame.y)*DENSITY,box.width*DENSITY,box.height*DENSITY);
        twinPixels=g.getImageData(0,0,pw,ph);
      }
      const screen=!projectionHandled&&(v.mode==='screen'||v.screenPower)?authoredScreen(body,v.screenRegions,box,frame,twinPixels):null;
      if(consoleKit&&screen&&view==='s'){
        IndustrialTextures.panelKit(screen.off.getContext('2d'),id,view,(box.x-frame.x)*DENSITY,(box.y-frame.y)*DENSITY,box.width*DENSITY,box.height*DENSITY,true);
      }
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
      const entry={spec:v,frontCouch:!!(fitted&&closeUp&&id==='couch'),body,mask,live,screen,motion,foreground,composed,approved,indicators,projectionHandled,projection,projectionEmitter,frame,box,crop,lost:false,
        cost,runtimeSource:preloaded||null,generation:0,retryAt:0};
      // One byte per prepared pixel; pointer picking never reads a canvas in-frame.
      // Keep the small fitted body in CPU memory, not the full source image. A
      // GPU reset must not change a known authored prop into the legacy drawing.
      // This shares the existing one-time picking readback and is bounded by
      // MAX_PIXELS (at most 64 MiB, including the whole catalog's fitted bodies).
      entry.recoveryPixels=twinPixels||body.getContext('2d').getImageData(0,0,pw,ph);
      // All further writes use device pixels, including direct readback on repair.
      g.setTransform?.(1,0,0,1,0,0);
      const service=detail && view==='s' && serviceParts.has(id) && !v.foreground && !screen && g.putImageData;
      if(chart){etchDesk(entry.recoveryPixels);g.putImageData(entry.recoveryPixels,0,0);}
      if(projectionReview && !preloaded && measuredOK && v.mode==='approved' && !v.foreground &&
          !chart && !uncoated.test(id) && g.putImageData) {
        const effects=projectionHandled ? ProjectionPropEffects.classify(id,view).effects : [];
        if(finishCasing(entry.recoveryPixels,id,v,box,frame,crop,effects) && !goods && !service) g.putImageData(entry.recoveryPixels,0,0);
      }
      if(service){
        serviceFinish(id,entry.recoveryPixels,box,frame);
        if(!goods)g.putImageData(entry.recoveryPixels,0,0);
      }
      const side = CASES[id] && projectionReview && !preloaded && view==='s' && v.mode==='approved' &&
        !v.foreground && !v.screenPower && !v.activity && !insert && !approved &&
        !projectionEmitter && (!projectionHandled || !ProjectionPropEffects.classify(id,view).effects.length);
      if (side && g.putImageData) {
        const turned=cabinetView(entry.recoveryPixels, box, frame, CASES[id],fitting ? entry : null);
        if (turned) {
          g.putImageData(turned,0,0);
          entry.recoveryPixels=turned;
        }
      }
      if(rig){rigBake(rig,id,entry);entry.rig=rig;}
      if(fitting)entry.fitting=fitting;
      if(hasRotor)entry.strip=gimbalStrip();
      if(directGlass)entry.glass=directGlass;
      else if(insert)entry.insert=prepareInsert(entry,insert);
      entry.foregroundPixels=foreground?foreground.getContext('2d').getImageData(0,0,pw,ph):null;
      entry.offPixels=screen?screen.off.getContext('2d').getImageData(0,0,pw,ph):null;
      if(extra){
        // Static companions are mutually exclusive with power-state frames.
        // Share that recovery slot so context loss also restores the second view.
        entry.companion=companionArt(id,body,...extra);
        entry.offPixels=entry.companion.getContext('2d').getImageData(0,0,...extra);
      }
      const pickPixels=entry.recoveryPixels.data;
      entry.pickAlpha=new Uint8Array(pw*ph);
      for(let i=0;i<entry.pickAlpha.length;i++)entry.pickAlpha[i]=pickPixels[i*4+3];
      if(!entry.pickAlpha.some(a=>a>0))throw Error('authored body unavailable after canvas loss');
      if(goods && g.putImageData){
        tabletopContact(entry);
        g.putImageData(entry.recoveryPixels,0,0);
      }
      // A resized runtime prop or a second reset can supersede an in-flight
      // decode. Never publish its stale pixels or charge its budget twice.
      if(replacing&&(entries.get(key)!==replacing||replacing.generation!==generation))return false;
      for(const plane of [body,entry.strip,rig?.atlas,entry.companion,mask,live,foreground,composed,screen&&screen.off,projection&&projection.image,approved&&approved.image,...(entry.insert?entry.insert.frames:[]),...(motion||[]),...(indicators||[]),...Object.values(machineLayers||{})])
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
    const dim=g.createImageData(w,h);dim.data.set(src.data);const phosphor=new Uint8Array(w*h);let sx=0,sy=0,total=0,x0=w,y0=h,x1=0,y1=0;
    for(let p=0;p<w*h;p++){
      const i=p*4,r=src.data[i],gb=Math.min(src.data[i+1],src.data[i+2]),cyan=gb-r;
      if(src.data[i+3]<160)continue;
      const isCyan=cyan>=8&&r<=gb*.8;
      if(!isCyan&&!(glass&&glass[i+3]>=160))continue;
      dim.data[i]=Math.min(12,r*.2+3);dim.data[i+1]=Math.min(20,src.data[i+1]*.055+7);dim.data[i+2]=Math.min(22,src.data[i+2]*.06+8);
      if(!isCyan)continue; // turn off white plot marks too; the moving beam stays cyan
      phosphor[p]=Math.min(255,cyan*2);
      const a=p%w,b=(p/w)|0;x0=Math.min(x0,a);x1=Math.max(x1,a);y0=Math.min(y0,b);y1=Math.max(y1,b);
      sx+=(p%w+.5)*cyan;sy+=(Math.floor(p/w)+.5)*cyan;total+=cyan;
    }
    g.putImageData(dim,0,0);return{off,phosphor,frames:new Map(),w,h,x0,y0,bw:Math.max(1,x1-x0+1),bh:Math.max(1,y1-y0+1),centroid:total?{x:sx/total/DENSITY,y:sy/total/DENSITY}:null};
  }
  function screenBeam(s,phase){
    if(s.frames.has(phase))return s.frames.get(phase);
    const cv=canvas(s.bw,s.bh),g=cv.getContext('2d'),p=g.createImageData(s.bw,s.bh);
    for(let row=0;row<s.bh;row++)for(let col=0;col<s.bw;col++){
      const n=(row+s.y0)*s.w+col+s.x0;
      if(!s.phosphor[n])continue;
      const y=row/s.bh,beam=Math.max(0,1-Math.abs(y-phase/7)/.18),i=(row*s.bw+col)*4;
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
  function whenDemandIdle(){
    if(!manifestLoaded)return ready.then(()=>manifestLoaded?whenDemandIdle():undefined);
    return demandActive.size||demandQueue.size?new Promise(resolve=>demandWaiters.push(resolve)):Promise.resolve();
  }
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
    if(!manifestLoaded)return ready.then(()=>manifestLoaded?preloadAll():undefined);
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
  // Recessed joins in the flight deck. Keep the authored 2x2 pitch and
  // skip painted rooms, where a player has laid their own surface.
  // Printed into the same clipped shadow surface that already follows
  // props in Build. Short arcs follow a chair's pivot. Straight grooves
  // extend back from a bench, where the caster wheels change direction.
  function useMarks(g,p){
    const id=p.t;
    const bench=id==='inspect_bench', chair=id==='chair'||id==='podchair';
    const machine=!bench&&!chair && (id==='cnc_mill'||id==='robot_arm'||id==='weld_robot'||id==='weld_bench'||id==='hydraulic_press'||id==='pump_cabinet'||id==='vat'||id==='jig_table');
    if(!machine&&!chair&&!bench || p.mount==='surface' || p.mount==='wall')return;
    let seed=(p.x*5071+p.y*12763+731)>>>0;
    const rnd=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
    const stroke=(x,y,X,Y,c,w)=>{
      g.strokeStyle=c;g.lineWidth=w;g.beginPath();g.moveTo(x,y);g.lineTo(X,Y);g.stroke()
    };
    const smear=(x,y,w,h,tint)=>{
      g.save();g.translate(x,y);g.scale(w,h);
      const wash=g.createRadialGradient(0,0,.08,0,0,1);
      wash.addColorStop(0,tint);wash.addColorStop(.55,tint.substring(0,7)+'61');
      wash.addColorStop(1,tint.substring(0,7)+'00');
      g.fillStyle=wash;g.fillRect(-1,-1,2,2);g.restore()
    };
    const w=(p.w||1)*12;
    g.save();g.translate(p.x*12+w/2,(p.y+(p.h||1))*12);
    if(machine){
      const edge=(rnd()-.5)*w*.63;
      smear(edge,1,w*.49+2,4.6,'#291e15bc');
      // Dark lubricant collects in the recess at one side of a fixed foot.
      for(let j=0;j<12;j++){
        const x=edge+(rnd()-.5)*w*.58,y=rnd()*4+.8;
        const s=.4+rnd()*1.55;
        stroke(x,y,x+s,y+s*.25,'#20161492',s);
        if(j%4===0)stroke(x,y+s*.6,x+s,y+s*.65,'#b3844f86',.32)
      }
      for(let j=0;j<5;j++){
        const x=(rnd()-.5)*w,y=2+rnd()*3.5;
        stroke(x,y+1,x+1.6+rnd()*3,y-.6,'#dbb785a9',.45+rnd()*.32);
      }
    }else{
      if(bench)g.translate(0,10.6);else{
        g.translate(0,-1.2);
        if(p.r%2)g.scale(.91,.81);
      }
      const wear=bench?8.35:6.95;
      smear(0,1,wear+3.3,5.4,'#2d2921a2');
      const scar=(r,t,span,c,w)=>{
        g.beginPath();g.ellipse(0,.2,r,r*.53,0,t,t+span);
        g.strokeStyle=c;g.lineWidth=w;g.stroke()
      };
      for(let j=0;j<5;j++){
        const r=wear+rnd()*1.6-.7,t=j*1.27+rnd()*.43,s=.32+rnd()*.72;
        scar(r,t,s,'#130f14ac',1.07);
        scar(r+.44,t+.14,s*.76,'#ddc79a99',.68);
      }
      if(bench)for(const x of [-4.3,3.9]){
        const y=5.5+rnd()*1.7;
        stroke(x,-6,x-.34,y,'#1714178d',1.1);
        stroke(x+.65,-3,x+.28,y-1,'#dfc79a99',.56);
      }
    }
    g.restore()
  }
  function paintDeck(g,geo,station,visible) {
    if (!projectionReview || !remasterOn() || !geo?.props || !g.createRadialGradient) return;
    const decks=deckSeams(g,geo,station);
    if(decks)g.save();
    try{
      for(const prop of geo.props)if(!visible || visible(prop)){
        if(decks)traffic(g,geo,decks,prop);
        if(patina)useMarks(g,prop);
        deckContact(g,prop,station);
      }
    }finally{if(decks)g.restore();}
  }
  // High traffic marks sit under the furniture. Use the installed
  // furniture as the stencil so moving it in Build leaves no orphan wear.
  function traffic(g,geo,decks,p) {
    if(p.mount || !/^(?:helm_console|copilot_console|industrial_floorvent|chair|podchair|pilot_station|holo_table|deck_light)$/.test(p.t))return;
    const T=geo.TILE,id=geo.zoneGrid[p.y*geo.COLS+p.x];
    if(!decks.has(id))return;
    const w=p.w*T,h=p.h*T,x=p.x*T,y=p.y*T;
    const mark=(l,t,width,height,c)=>{g.fillStyle=c;g.fillRect(x+l,y+t,width,height);};
    if(p.t==='deck_light'){
      // Gasket and chipped reflectors around each inset runway lamp.
      mark(.3,2.8,11.4,.9,'#0a1520be');mark(.3,8.32,11.4,1,'#0a1520e0');
      mark(1.5,9,8.9,.64,'#aec2bf96');
      for(const l of [.32,10.45]){
        mark(l,3.4,1.21,5.2,'#121820cd');mark(l,4.35,.88,2.8,'#d29c5ccf');
      }
    }else if(p.t==='industrial_floorvent'){
      if(p.r)return;
      // Scored yellow clearance strips on the service side of a grille.
      mark(1,0,w-2,2.4,'#201f24bd');
      for(let i=1;i<w-3;i+=4){
        g.beginPath();g.moveTo(x+i,y+2.2);g.lineTo(x+i+1.5,y);g.lineTo(x+i+3.6,y);g.lineTo(x+i+2.1,y+2.2);
        g.fillStyle='#db9643c0';g.fill();
      }
      mark(w*.36,1,2.2,.58,'#3e3631d6');
    }else if(p.t==='holo_table'||p.t==='pilot_station'){
      for(const l of [2,w-9]){
        mark(l,h-1.7,7.4,2.65,'#171d26ed');
        mark(l,h-1.45,6.8,.67,'#69717b');mark(l,h-.6,4.1,.88,'#bc7a37ab');
        if(p.t==='holo_table'&&geo.zoneGrid[(p.y+p.h)*geo.COLS+p.x+Math.floor(l/T)]===id){
          mark(l,h+1.2,7,1.1,'#dfb267bc');mark(l+1.5,h+1.1,1.5,.8,'#2e251e9e');
        }
      }
    }else{
      const consoleSeat=p.t.endsWith('_console');
      const cx=x+w/2,cy=y+h+(consoleSeat?8:-2);
      // The soft rub must stay on the same deck, even beside a cutout.
      for(let j=Math.floor((cy-10)/T);j<=Math.floor((cy+10)/T);j++)
        for(let i=Math.floor((cx-10)/T);i<=Math.floor((cx+10)/T);i++)
          if(i<0||i>=geo.COLS||geo.zoneGrid[j*geo.COLS+i]!==id)return;
      const scuff=g.createRadialGradient(cx,cy,1,cx,cy,10);
      scuff.addColorStop(0,'#110d09aa');scuff.addColorStop(.62,'#3a25174a');scuff.addColorStop(1,'#3b211500');
      g.fillStyle=scuff;g.fillRect(cx-10,cy-10,20,20);
      const turn=((p.x*17+p.y*31)%29)*.1;
      for(let j=0;j<5;j++){
        const start=turn+j*1.66;
        g.beginPath();g.ellipse(cx,cy,6.2+j*.63,3.3+j*.47,0,start,start+1.55);
        g.strokeStyle=j===0?'#100d0f9e':j%2?'#ccc4a65a':'#16101aa3';
        g.lineWidth=j===0?1.55:.6;g.stroke();
      }
    }
  }
  function deckSeams(g,geo,station) {
    if(!geo.zones || !geo.zoneGrid || !station?.doc)return;
    const rooms=station.doc().rooms, tile=geo.TILE,decks=new Set();
    g.save();
    for(const [id,zone] of Object.entries(geo.zones)){
      const room=rooms[id];
      if(geo.interiorOf?.(id)==='plain' || room?.floorMat!=='flightdeck' || Object.keys(room.floorPaint||{}).length)continue;
      decks.add(id);
      const {x1,y1,x2,y2}=zone;
      for(let y=y1;y<=y2;y+=2)for(let x=x1;x<=x2;x+=2){
        const k=y*geo.COLS+x,grid=geo.zoneGrid;
        if(grid[k]!==id || grid[k+1]!==id || grid[k+geo.COLS]!==id || grid[k+geo.COLS+1]!==id)continue;
        const u=x*tile, v=y*tile, s=tile*2;
        g.fillStyle='rgba(5,11,18,.54)';
        g.fillRect(u+.5,v,s-1,.68);g.fillRect(u,v+.5,.65,s-1);
        g.fillStyle='rgba(173,193,202,.31)';
        g.fillRect(u+1,v+.75,s-2,.44);g.fillRect(u+.75,v+1,.37,s-2);
        for(const d of [2,s-2]){
          g.fillStyle='rgba(8,12,18,.64)';g.fillRect(u+d-.65,v+d-.6,1.3,1.15);
          g.fillStyle='rgba(176,188,192,.55)';g.fillRect(u+d-.5,v+d+.35,1,.44);
        }
      }
    }
    g.restore();
    return decks.size?decks:null;
  }
  // Draw into the station's EXISTING clipped shadow layer. This pass only
  // runs when that layer is rebuilt. No full-room buffer or per-frame blur.
  const installed = /^(?:helm_console|copilot_console|duty_console_[we]|pilot_station|telemetry_console_[we]|holo_table|watch_console|diag_scanner|weld_robot|robot_arm|vat|fusion_core|cnc_mill|pump_cabinet|o2_scrubber|reactor_console)$/;
  const furnishings = /^(?:.*chair.*|stool|recliner.*|booth|.*table|couch|beanbag|.*bed|bunk|crew_cot|.*desk|desk2)$/;
  function deckContact(g, p, station) {
    if (p.mount==='surface' || p.mount==='wall' || !p.t) return;
    const id=p.t, spec=typeof PropSprites!=='undefined' && PropSprites.spec?.(p.t);
    if (id==='deck_light'||id==='arc_floorlight'){
      const x=(p.x+.5)*12,y=(p.y+.5)*12;
      const glow=g.createRadialGradient(x,y,0,x,y,10);
      glow.addColorStop(0,'rgba(252,172,70,.36)');glow.addColorStop(1,'rgba(248,145,44,0)');
      g.save();g.fillStyle=glow;g.fillRect(x-10,y-10,20,20);g.restore();
      return;
    }
    if (!spec || spec.flat || spec.mount==='wall' || spec.mount==='surface' || uncoated.test(id)) return;
    // A potted plant on the floor needs contact. Its tabletop twin must
    // never leave a patch on the floor underneath the table.
    if (spec.stack && (!station?.mountOf || station.mountOf(p)==='surface')) return;
    const view=['s','w','n','e'][(p.r|0)&3];
    const other=view==='e'?'w':view==='w'?'e':null;
    const own=entries.get(id+':'+view), e=own || (other && entries.get(id+':'+other));
    const mirrored=own ? Boolean(p.m) : !p.m;
    if (!e || !e.pickAlpha || e.spec.mode!=='approved') return;
    const box=e.box, f=e.frame, w=box.width, h=box.height;
    const mid=box.x+w*.5, bottom=box.y+h;
    const machine=installed.test(id), seat=furnishings.test(id);
    const size=Math.min(1.25,Math.max(.42,h/22));
    g.save();
    try {
      g.translate(p.x*12,p.y*12);
      if(mirrored){g.translate((p.w||1)*12,0);g.scale(-1,1);}
      // A wide feather catches the underside. The offset lobe follows the
      // station's high NW key. Keep the edges cool in the unlit recesses.
      const pool=(x,y,rx,ry,c,a)=>{
        if(!(rx>0 && ry>0))return;
        g.save();g.translate(x,y);g.scale(rx,ry);
        const ramp=g.createRadialGradient(0,0,0,0,0,1);
        ramp.addColorStop(0,'rgba('+c+','+a+')');ramp.addColorStop(.46,'rgba('+c+','+a*.6+')');
        ramp.addColorStop(1,'rgba('+c+',0)');g.fillStyle=ramp;
        g.fillRect(-1,-1,2,2);g.restore();
      };
      const shade='4,8,15';
      const opacity=g.globalAlpha, dir=mirrored ? -1 : 1;
      const loose=seat || spec.stack || organic.test(id);
      if(loose){
        pool(mid+dir*2.2*size,bottom+.45*size,w*.56+2*size,4.5*size,shade,.55);
        pool(mid,bottom-1.6,w*.56,3.2*size,shade,.6);
      }else{
        pool(mid+dir*4*size,bottom+2.5*size,w*.61+7*size,9.5*size,shade,machine ? .6 : .46);
        pool(mid,bottom-1.2,w*.68+3,5.2*size,shade,.69);
      }
      const face=/^(?:duty|telemetry)_console_[ew]$/.test(id) ? (id.endsWith('_w') ? 1 : -1) : 0;
      const foot=(x,y,a,b)=>{
        // Raised toe plate, chamfered edge and recessed fasteners.
        const r=Math.min(1.65,b*.55);
        g.beginPath();g.moveTo(x-a+r,y-b);g.lineTo(x+a-r,y-b);g.lineTo(x+a,y-b+r);
        g.lineTo(x+a,y+b-r);g.lineTo(x+a-r,y+b);g.lineTo(x-a+r,y+b);
        g.lineTo(x-a,y+b-r);g.lineTo(x-a,y-b+r);g.closePath();
        g.strokeStyle='#10161c';g.lineWidth=1.65;g.stroke();g.fillStyle='#36414a';g.fill();
        g.strokeStyle='#909491';g.lineWidth=.68;g.stroke();
        for(const sign of [-1,1]){
          const bolt=x+sign*(a-2);
          g.fillStyle='#0c141c';g.fillRect(bolt-.75,y+b-1.72,1.6,1.32);
          g.fillStyle='#ad9d7a';g.fillRect(bolt-.46,y+b-1.72,.8,.65);
        }
      };
      if(id==='holo_table'){
        for(const sign of [-1,1])foot(mid+sign*11,bottom-1,4.2,2.1);
      } else if(id==='pilot_station') {
        foot(mid,bottom-1,w*.25,2.85);
      } else if(id.startsWith('duty_console_')){
        foot(mid-face*w*.19,bottom-1,w*.3,2.7);
        foot(mid+face*w*.41,bottom-h*.26,w*.075,1.9);
      } else if(id==='helm_console'||id==='copilot_console'){
        for(const sign of [-1,1])foot(mid+sign*w*.36,bottom-1,w*.13,2.5);
      } else if(machine && !face){
        foot(mid,bottom-1,w*.46,2.8);
      }
      // Recessed seat runners and tie-downs share the deck cache. The
      // stops sit just outside the castings, so the metal disappears
      // under the actual feet. Nothing is attached to loose dining chairs.
      if(id==='podchair' || id==='stool'){
        const side=view==='e'||view==='w';
        const cx=mid+(side ? (view==='w' ? .05 : -.05)*w : 0);
        const cy=bottom-h*(id==='stool' ? .125 : .095);
        if(side){
          const start=cx-w*.54;
          for(const dy of [-1.25,1.25]){
            g.fillStyle='#101821';g.fillRect(start,cy+dy-.86,w*1.08,1.85);
            g.fillStyle='#525b60';g.fillRect(start,cy+dy-.8,w*1.08,.55);
            g.fillStyle='#b07842';
            g.fillRect(start+.2,cy+dy-.65,1.2,.92);
            g.fillRect(start+w*1.08-1.4,cy+dy-.65,1.2,.92);
          }
        }
        g.beginPath();g.ellipse(cx,cy,w*.405,w*.194,0,0,Math.PI*2);
        g.strokeStyle='#0b1018';g.lineWidth=1.2;g.stroke();
        g.fillStyle='#424950';g.fill();g.strokeStyle='#757872';g.lineWidth=.42;g.stroke();
      }else if(id==='bunk'||id==='couch'||id==='longtable'){
        const offset=id==='bunk' ? .426 : .41;
        for(const sign of [-1,1]){
          const x=mid+sign*w*offset;
          g.fillStyle='#10161d';g.fillRect(x-2.25,bottom-1.65,4.5,2.43);
          g.fillStyle='#59626a';g.fillRect(x-1.8,bottom-.62,3.6,.84);
          g.fillStyle='#b29463';g.fillRect(x+sign*1.24-.42,bottom-.68,.84,.68);
        }
      }
      // Short power tails drop beneath the desk into recessed deck sockets.
      // Keep them inside the desk's footprint so the aisle stays clear.
      if(id.startsWith('duty_console_')){
        const x=mid+face*w*.24, y=bottom-h*.19;
        g.beginPath();g.moveTo(x-face*5,y-4);
        g.bezierCurveTo(x+face*1.4,y-5,x-face*3.4,y+2,x+face*1.7,y+2);
        g.lineWidth=1.85;g.strokeStyle='#0a1017';g.stroke();
        g.lineWidth=.67;g.strokeStyle='#896445';g.stroke();
        g.fillStyle='#121920';g.fillRect(x+face*2-1.65,y+.68,3.3,2.6);
        g.fillStyle='#707479';g.fillRect(x+face*2-1.2,y+.85,2.4,.6);
      }
      // Fixed light on the painted surfaces only. Work state remains the
      // responsibility of the existing live screen emitters.
      if(id==='holo_table'){
        pool(mid,bottom-4,w*.49,7,'25,123,139',.16);
      } else if(face) {
        const x=mid+face*w*.3;
        pool(x,bottom-h*.19,17,h*.4,'46,164,182',.25);
      } else if(id==='serving_pass'||id==='bread_oven'||id==='range_island'||id==='brass_floorlamp'){
        pool(mid,bottom+2,w*.64+5,11,'243,142,54',.34);
      }
      // Use the prepared alpha, not the rectangular tile. Track the actual
      // bottom edge of a sloped base, leaving daylight between table legs.
      const stride=e.body.width, alpha=e.pickAlpha;
      const hi=Math.min(e.body.height-1,Math.round((bottom-f.y)*DENSITY));
      const lo=Math.max(0,hi-Math.ceil(Math.min(9,h*(loose ? .14 : .32))*DENSITY));
      const step=DENSITY/2;
      g.fillStyle='rgba(3,6,13,.68)';
      for(let col=1;col<stride;col+=step){
        let row=hi;
        while(row>=lo && alpha[row*stride+col]<165)row--;
        if(row<lo)continue;
        const u=f.x+col/DENSITY, v=f.y+(row+1)/DENSITY;
        // Feather from each actual foot towards starboard. Keep the
        // spaces between legs open and the shadow tight to a pedestal.
        if(loose){
          g.fillRect(u-.34,v-.72,.85,1.2);
          g.globalAlpha=opacity*.52;g.fillRect(u+dir*.58-.47,v-.32,1,1.35);
          g.globalAlpha=opacity;
        }else g.fillRect(u-.3,v-.7,.73,1.85);
      }
    } finally {g.restore();}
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
    if(e.companion && ((id==='plate_shelf'&&w===12&&h===24) ||
      (id==='viewport'&&state?.starPane&&w===48&&h===12))){
      const pane=e.lost?recoveryBody(id+':'+view,e,'off'):e.companion;
      if(pane){
        ctx.save();try{
          ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
          ctx.drawImage(pane,x+e.frame.x,y+e.frame.y,pane.width/DENSITY,pane.height/DENSITY);
        }finally{ctx.restore();}
      }
      return true;
    }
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
      let paint=e.screen&&!occupied?(e.lost?recoveryBody(id+':'+view,e,'off'):e.screen.off):body;
      if(e.insert && !e.lost && state && !state.still && state.now>0 &&
          (!e.insert.work || (occupied && state.work===true))) {
        const period=e.insert.period;
        paint=e.insert.frames[(Math.floor(state.now/period)+Math.abs(((x+2*y)/12)|0))%3];
        stepAt(state.now,period);
      }
      // Only the world draw has live coordinates and time. Overview,
      // stills, silhouettes, picking and recovery retain the parked body.
      if(e.rig && !e.lost && state?.now>0 && state.x!=null && !state.still &&
          Math.abs(ctx.getTransform?.().a)>1.3){
        rigDraw(ctx,e,x,y,state.now);
      }else if(paint)ctx.drawImage(paint,x+f.x,y+f.y,e.body.width/DENSITY,e.body.height/DENSITY);
      if(e.glass && !e.lost && occupied && state?.work===true && !state.still && state.now>0){
        const b=e.box,r=e.crop;
        ctx.save();
        try{
          ctx.translate(x+b.x,y+b.y);
          ctx.scale(b.width/r.width,b.height/r.height);
          ctx.translate(-r.x,-r.y);
          paintGlass(ctx,e.glass,(Math.floor(state.now/480)+Math.abs(((x+2*y)/12)|0))%3);
          stepAt(state.now,480);
        }finally{ctx.restore();}
      }
      if(e.live&&!e.lost)ctx.drawImage(e.live,x+f.x,y+f.y,e.live.width/DENSITY,e.live.height/DENSITY);
      if(e.screen&&!e.lost&&occupied&&!(state&&state.still)){
        const phase=Math.floor((Math.max(0,Number(state&&state.now)||0)%2800)/350);stepAt(Math.max(0,Number(state&&state.now)||0),350);
        if(view==='s' && (id==='desk'||id==='desk2') && typeof IndustrialTextures!=='undefined' && IndustrialTextures.driveTick){
          const b=e.box;
          if(id==='desk2')IndustrialTextures.driveTick(ctx,state,phase,x+b.x,y+b.y,b.width,b.height);
          else if(state?.harnessWork){
            ctx.fillStyle='#ffb754';ctx.fillRect(x+b.x+b.width*(.294+.042*(phase%3)),y+b.y+b.height*.367,b.width*.024,b.height*.022);
          }
        }
        ctx.globalCompositeOperation='source-atop';
        ctx.globalAlpha *= .65 + .2 * Math.max(0,Math.min(1,Number(state&&state.heat)||0));
        const beam=screenBeam(e.screen,phase);
        if(!e.screen.watched)e.screen.watched=new WeakSet();
        if(!e.screen.watched.has(beam)){e.screen.watched.add(beam);watchPlane(id+':'+view,e,beam);}
        ctx.drawImage(beam,x+f.x+e.screen.x0/DENSITY,y+f.y+e.screen.y0/DENSITY,beam.width/DENSITY,beam.height/DENSITY);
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
      if(e.fitting)drawFitting(ctx,e,x,y,state);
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
      // Hold demand until the starter/saved views are published. The
      // renderer can ask for the very same keys while they are decoding.
      manifestLoaded=true;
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
    if(id==='plate_shelf' && closeUp){
      const rack=entries.get('plate_shelf:s');
      if(rack?.companion && (view==='e'||view==='w') && w===12 && h===24){
        const px=Math.floor(x*DENSITY),py=Math.floor((y-rack.frame.y)*DENSITY),buf=rack.offPixels;
        return px>=0 && py>=0 && px<buf.width && py<buf.height && buf.data[(py*buf.width+px)*4+3]>=24;
      }
      if(view==='n')view='s';
    }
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
  return Object.freeze({ready,detailFinish:closeUp,frontCouch:()=>closeUp&&entries.get('couch:s')?.frontCouch===true,enabled,draw,paintDeck,deskBackRise,ensure,ensureProps,preloadAll,whenDemandIdle,lastChange:()=>changeAt,registerRuntime,restore,whenRecovered,drawForeground,emitter,screenEmission,viewGeometry,hitTest,isProjection:()=>projectionReview,revision:()=>revision,
    status:()=>({views:Array.from(entries.keys()),catalog:catalog.size,lazyProps,failures:failures.slice(),pixels:pixelBudget,lost:[...entries.values()].filter(e=>e.lost).length,recovering:repairing.size+repairQueue.size,
      recoveryBytes:[...entries.values()].reduce((n,e)=>n+e.recoveryPixels.data.byteLength+(e.foregroundPixels?.data.byteLength||0)+(e.offPixels?.data.byteLength||0),0)}),
    // Pure contracts exposed for deterministic headless geometry validation.
    validate,fit});
})();
if(typeof module!=='undefined'&&module.exports)module.exports=PropRemaster;
