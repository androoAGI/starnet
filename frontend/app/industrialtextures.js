/* StarNet reference-authored industrial materials, September 2026.
 * Image-authored albedo; geometry, lighting, seats and live activity remain owned
 * by the station renderer. The industrial set is the default; ?textures=classic
 * retains the original renderer for comparison and recovery.
 * A failed or pending asset keeps the complete existing material set visible.
 */
'use strict';
const IndustrialTextures = (() => {
  let requested = true, crateReview = false, projectionReview = false;
  try {
    const query = new URLSearchParams(location.search);
    requested = query.get('textures') !== 'classic';
    crateReview = query.get('propReview') === 'crate';
    projectionReview = query.get('textures') !== 'classic' && query.get('propReview') !== 'skins' && query.get('propSet') !== 'approved';
  } catch (_) {}
  const originals = Object.create(null), failed = [];   // no prototype: a lazy read of 'constructor' is not a material
  /* THE IDLE RENDERER (wave 5: gh#69, gh#114, bug 9256a771, email E55), ON BY DEFAULT (opt out via ?idleRenderer=0 or
     localStorage 'starnet.idleRenderer' = '0'; read once, at load). */
  /* LAZY ART (the idle renderer's second half). Every material used to be decoded AND painted into its own full-size canvas
     at boot, whether this station's floor ever showed it or not: 77 textures, about 353 MiB of canvases (window-leaks ART).
     With lazyArt on, a texture is painted the first time something draws it, and only ART_LRU_MAX painted canvases are
     held, least recently used first out. In the station app shell (#screen-game), unplaced floor/wall/shell variants are
     also fetched on demand instead of decoding 78 full-resolution PNGs at boot. */
  let lazyArt = true;
  try {
    const q = new URLSearchParams(location.search).get('idleRenderer');
    lazyArt = q != null ? (q === '1' || q === 'on') : !(typeof localStorage !== 'undefined' && localStorage.getItem('starnet.idleRenderer') === '0');
  } catch (_) {}
  const isAppShell = typeof document !== 'undefined' && typeof document.getElementById === 'function' && !!document.getElementById('screen-game');
  const lazyFetch = lazyArt && isAppShell;
  const detailedArt = projectionReview && isAppShell;
  const ART_LRU_MAX = 24;
  const artStats = { painted: 0, evicted: 0 };
  const pendingFetches = new Map();
  let knownNames = null, fetchNoticeTimer = 0;
  function artPathOf(name) {
    return 'assets/industrial/' + (name === 'remaster/shell' || shellNames.includes(name) ? name + '-v2' : name) + '.png';
  }
  function fetchOne(name, notify) {
    if (originals[name] || failed.includes(name)) return Promise.resolve();
    if (pendingFetches.has(name)) return pendingFetches.get(name);
    const p = new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        try {
          originals[name] = img;
          if (!lazyArt) images[name] = paintOriginal(name, img);
        } catch (_) { failed.push(name); }
        pendingFetches.delete(name);
        if (notify && originals[name]) scheduleArtNotify();
        resolve();
      };
      img.onerror = () => { failed.push(name); pendingFetches.delete(name); resolve(); };
      img.src = artPathOf(name);
    });
    pendingFetches.set(name, p);
    return p;
  }
  function scheduleArtNotify() {
    if (fetchNoticeTimer || typeof setTimeout !== 'function') return;
    fetchNoticeTimer = setTimeout(() => {
      fetchNoticeTimer = 0;
      if (pendingFetches.size) { scheduleArtNotify(); return; }
      try { if (typeof World !== 'undefined' && World.rebake) World.rebake(); } catch (_) {}
      try { if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') window.dispatchEvent(new CustomEvent('starnet:industrial-art-ready')); } catch (_) {}
    }, 30);
  }
  // Build uses this counter across a bake or swatch draw to tell
  // whether that particular surface had to use temporary pixels.
  let missingReads = 0;
  function lazyImages() {
    const held = new Map();   // name -> painted canvas, oldest use first
    const hold = (name, cv) => {
      held.delete(name); held.set(name, cv);
      while (held.size > ART_LRU_MAX) { const oldest = held.keys().next().value; held.delete(oldest); artStats.evicted++; }
      return cv;
    };
    return new Proxy({}, {
      get(_, name) {
        if (typeof name !== 'string') return undefined;
        if (held.has(name)) return hold(name, held.get(name));
        const img = originals[name];
        if (!img) {
          if (lazyFetch && knownNames && knownNames.has(name) && !failed.includes(name)) { missingReads++; fetchOne(name, true); }
          return undefined;
        }
        let cv = null;
        try { cv = paintOriginal(name, img); } catch (_) {
          // the same verdict a failed paint at load gave: the material is lost, and a lost base material turns the pack off
          delete originals[name]; failed.push(name);
          if (names.includes(name)) loaded = false;
          return undefined;
        }
        artStats.painted++;
        return hold(name, cv);
      },
      set(_, name, cv) { if (cv == null) held.delete(name); else hold(name, cv); return true; },
      has(_, name) { return held.has(name) || !!originals[name]; },
      deleteProperty(_, name) { held.delete(name); return true; },
      ownKeys() { return Array.from(held.keys()); },
      getOwnPropertyDescriptor(_, name) { return held.has(name) ? { value: held.get(name), writable: true, enumerable: true, configurable: true } : undefined; }
    });
  }
  const images = lazyArt ? lazyImages() : {};
  // Exposed to the existing CRT lab for a live, reproducible material review.
  // Keep the finish on the existing light maps. Enabling key or shadeCool
  // here would allocate two more full maps and add a draw to every frame.
  const lighting = { fixtureTint: projectionReview ? .23 : .04, propTint: projectionReview ? .65 : .48,
    propLift: projectionReview ? .85 : .65, ambientLift: projectionReview ? .19 : 0,
    roomBounce: projectionReview ? .74 : 0, wallBounce: projectionReview,
    floorGain: projectionReview ? 1.13 : 1, wallGain: projectionReview ? 1.13 : 1, contact: .28,
    cut: 1, key: 0, keyReach: .5, keyProps: 1, keyPropReach: 1.5, shadeCool: 0 };
  const plates = new WeakMap();
  const plateScales = new WeakMap();   // dense plate -> the exact scale it was painted at (cropBase cuts on it)
  const platePyramids = new WeakMap();
  const detailTargets = new WeakMap(), wallStrips = new Map(), materials = new Map(), emitters = new Map();
  let loaded = false;
  const floorIds = 'spine alloy plate panel tile tread soft grate hex plank turf diamond resin ceramic cargo runner treadway meshway basalt parquet rubber slotted terrazzo octile checker'.split(' ');
  const wallIds = 'bulkhead courses service plating ribbed panelled pipework viewport wainscot hedge braced machinery insulation hauler kiln teak medbay turbine liner'.split(' ');
  const floorArtRevision = new Set(['basalt', 'rubber', 'soft']);
  const floorArtName = id => 'remaster/floors/' + id + (floorArtRevision.has(id) ? '-v2' : '');
  const wallArtRevision = new Set(['bulkhead', 'courses', 'panelled', 'pipework', 'ribbed', 'service']);
  const wallArtName = id => 'remaster/walls/' + id + (wallArtRevision.has(id) ? '-v3' : '');
  const names = ['floor', 'wall', 'shell', 'workstation', 'workstation-compact', 'chair-s', 'chair-e', 'chair-n',
    'tactical-table', 'console-bank', 'equipment-bay', 'deck-perimeter',
    ...floorIds.map(floorArtName), ...wallIds.map(wallArtName),
    'remaster/shell', 'remaster/crown', 'remaster/workstation-e', 'remaster/workstation-n', 'remaster/workstation-compact-n',
    'calibration/crate'];
  const shellMaterials = ['monocoque', 'timber', 'clapboard', 'shingle', 'brick', 'stone', 'stucco', 'curtain', 'hedge', 'thermal', 'heatsink', 'truss', 'louver', 'ceramic'];
  const floorMaterials = ['flightdeck', 'lunar', 'maggrid', 'habitat'];
  const wallMaterials = ['pressure', 'radiator', 'utility', 'acoustic'];
  const shellNames = shellMaterials.map(id => 'shell-' + id);
  const surfaceNames = [...floorMaterials.map(id => 'floor-' + id), ...wallMaterials.map(id => 'wall-' + id)];
  const shellTints = new Map();
  // The references are already lit pictures. These measured albedo gains keep
  // the existing light simulation from applying a second exposure to the art.
  const gain = { floor: 1.25, wall: 1.65, shell: 2.05, workstation: 1.5, 'workstation-compact': 1.5,
    'chair-s': 1.3, 'chair-e': 1.3, 'chair-n': 1.3,
    'tactical-table': 1.5, 'console-bank': 1.5, 'equipment-bay': 1.5, 'deck-perimeter': 1.0,
    'calibration/crate': 1.5, 'remaster/crown': 2.0 };
  // Meridian equipment. All trim is painted once on the fitted, recoverable
  // sprite, before deriving the phosphor mask and the unpowered screen. No
  // standing overlay or second set of seat/occlusion coordinates.
  function panelKit(g,kind,view,x,y,w,h,off=false,role=''){
    if (!g.createLinearGradient || !g.ellipse || !g.setTransform) return;
    g.save();
    try{
      g.setTransform(w/340,0,0,h/307,x,y);g.filter='none';
      g.globalCompositeOperation='source-atop';
      const R=(a,b,c,d,col)=>{g.fillStyle=col;g.fillRect(a,b,c,d)};
      const line=(a,b,c,d,col,t=1.5)=>{g.strokeStyle=col;g.lineWidth=t;g.beginPath();g.moveTo(a,b);g.lineTo(c,d);g.stroke()};
      const poly=(p,col)=>{g.beginPath();g.moveTo(p[0],p[1]);for(let i=2;i<p.length;i+=2)g.lineTo(p[i],p[i+1]);g.closePath();g.fillStyle=col;g.fill()};
      const grad=(b,h,...colors)=>{const a=g.createLinearGradient(0,b,0,b+h);colors.forEach((v,i)=>a.addColorStop(i/(colors.length-1),v));return a};
      const lens=(a,b,c,d,fill,rim,t=1.6)=>{
        g.beginPath();g.ellipse(a,b,c,d,0,0,Math.PI*2);
        if(fill){g.fillStyle=fill;g.fill()}
        if(rim){g.strokeStyle=rim;g.lineWidth=t;g.stroke()}
      };
      const band=role==='research'?'#80c5bd':role==='bridge'?'#dfdec3':role==='engineering'?'#d67342':role==='medical'?'#e66d4c':'#db9240';
      const shadow='#0d0d12',metal='#797472',nickel='#e3d4ac',brass='#db9240',amber='#ffb149';
      function socket(a,b,c,d){
        R(a,b,c,d,grad(b,d,'#131217','#5c5652','#af9684'));
        R(a+2,b+2,c-4,d-4,grad(b,d,'#07080b','#1c1d20','#302f30'));
      }
      function studs(a,b,c){
        for(const i of [a,c]){
          lens(i,b,2.6,2.6,shadow,'#b1936a',1);line(i-1.5,b+1,i+1.5,b-1,'#857864');
        }
      }
      function port(a,b,c,d){
        socket(a,b,c,d); R(a+6,b+5,c-12,d*.48,'#07070a');
        R(a+6,b+6,c-12,2,'#513e28');
        for(let i=0;i<4;i++)R(a+9+i*(c-20)/4,b+9,3,d*.26,grad(b+9,d*.26,'#4f3820','#c2a36c','#32241b'));
        R(a+6,b+.65*d,c-12,d*.17,grad(b+.65*d,d*.17,'#ad9b7d','#746758','#28231d'));
      }
      function stripe(a,b,c,d,color){
        R(a,b,c,d,'#131215c9');
        for(let k=a;k+c*.13+d*.55<=a+c;k+=d*.55+c*.14)poly([k,b+d,k+d*.55,b,k+d*.55+c*.13,b,k+c*.13,b+d],color);
        R(a,b,c,1,'#efe0b39a');R(a,b+d-1,c,1,shadow);
      }
      function vents(a,b,c,d,n){
        socket(a,b,c,d);
        for(let i=0;i<n;i++){
          let top=b+4+i*(d-6)/n;
          R(a+4,top,c-8,(d-6)/n*.66,'#08080b');
          R(a+4,top+(d-6)/n*.66,c-8,1.6,'#756e61');
        }
      }
      function fan(a,b,r){
        lens(a,b,r,r,shadow,'#887463',2);
        for(let i=0;i<6;i++){
          const p=i*Math.PI/3;
          g.save();g.translate(a,b);g.rotate(p);
          poly([1,-1,4,-r+3,-5,-r+5,-3,-2],'#4a4643');g.restore();
        }
        lens(a,b,r*.66,r*.66,null,'#928067',1.3);lens(a,b,r*.26,r*.26,'#171518','#ac925b');
        for(let i=-1;i<=1;i++)line(a-r*.83,b+i*r*.44,a+r*.83,b+i*r*.44,'#161515',2.1);
      }
      function badge(a,b,c,d,colour){
        socket(a,b,c,d);const X=a+c*.28,Y=b+d*.51;
        poly([X,Y-d*.43,X+2,Y-3,X+c*.2,Y,X+2,Y+2,X,Y+d*.41,X-2,Y+2,X-c*.19,Y,X-2,Y-3],colour);
        line(X-7,Y+5,X+8,Y-5,'#fce4a8',1.3);
        R(a+c*.52,b+d*.31,c*.35,3,nickel);R(a+c*.52,b+d*.58,c*.22,2.5,colour);
      }
      function tube(a,b,c,d,mode){
        // Build the satin bezel into the source art. Leave the glass and
        // its power state inside the cutout. The same metal catches the light
        // when the terminal is off, even when the desk is only 24px wide.
        if (kind==='desk' || kind==='desk2' || kind==='compact' || kind==='compactB' || kind==='wide') {
          const rim = grad(b-16,16,'#3a4650','#d1d5c7','#8d9da0','#192731');
          R(a-12,b-16,c+24,16,rim);
          R(a-12,b-2,c+24,4,'#07121c');
          R(a-9,b+d,c+18,9,grad(b+d,9,'#101921','#899ba0','#3b484e'));
          for (const x of [a-15,a+c+2]) {
            R(x,b-9,13,d+13,grad(b-9,d+13,'#adb4ab','#536774','#1c313c'));
            R(x+3,b+4,6,7,'#1b2729');
            R(x+3,b+d-20,6,13,'#b4946b');
          }
          const lip=kind==='desk'?197:184;
          for(const x of [32,231]){
            R(x,lip,77,14,'#101b24');
            R(x,lip,77,10,grad(lip,10,'#e0d8bc','#7c8d91','#30404a'));
          }
        }
        g.save();
        g.beginPath();g.moveTo(a+5,b);g.quadraticCurveTo(a+c*.46,b-2,a+c-5,b);g.lineTo(a+c,b+5);
        g.lineTo(a+c,b+d-4);g.lineTo(a+c-5,b+d);g.lineTo(a+5,b+d);g.lineTo(a,b+d-4);g.lineTo(a,b+4);g.closePath();g.clip();
        g.translate(a,b);g.scale(c/200,d/64);
        if(!off){
          R(0,0,200,64,grad(0,64,'#0b273cb5','#17334275','#0b171eb0'));
          const colour=mode===1?'#83fff1':mode===2?'#a2daf7':'#77edff';
          // Vector scope reticle and orbital tracks, never fabricated log lines or values.
          const cx=mode===1?97:106,cy=32;
          const rad=g.createRadialGradient(cx,cy,0,cx,cy,60);
          rad.addColorStop(0,'#36edfacf');rad.addColorStop(1,'#0d7d9f00');R(32,0,142,64,rad);
          for(let i=0;i<4;i++)R(44+i*36,5,1,54,'#a7faff3d');
          for(let i=0;i<3;i++)R(8,12+i*20,184,1,'#bae6ff4f');
          if(mode===3||mode===4){
            const wave=mode===3?[35,35,17,17,42,42,27,27,39,39,16,16,33,33]:[33,33,27,34,34,36,9,51,33,33,26,26,33,33];
            for(let i=1;i<wave.length;i++)line(58+6.7*(i-1),wave[i-1],58+6.7*i,wave[i],colour,2.4);
          }else if(mode===1){
            lens(cx,cy,22,22,'#034051cb',colour,1.35);
            lens(cx,cy,10,22,null,'#57bfd3',1);lens(cx,cy,22,7,null,'#57bfd3',1);
            g.save();g.translate(cx,cy);g.rotate(-.31);lens(0,0,49,10,null,colour,1.75);
            lens(38,-6,3,3,'#defee9');g.restore();
          }else{
            for(const r of [10,24])lens(cx,cy,r*1.27,r,null,colour,1.4);
            line(cx-42,cy,cx+42,cy,colour,1.25);line(cx,2,cx,62,colour,1.25);
            lens(cx,cy,3,3,'#c4ffff');
          }
          for(let j=0;j<6;j++)R(14+j*4.7,45-j%3*5,2.2,7+j%3*5,colour);
          for(const k of [47,153])R(k,6,1.6,52,'#62d7e2bc');
          for(let j=0;j<5;j++)R(162,13+7*j,[14,23,21,12,17][j],1.65,colour);
          R(0,0,200,64,grad(0,64,'#0708179e','#447c9400','#030b1b3d'));
          for(let j=1;j<64;j+=4)R(0,j,200,1.15,'#0419235e');
        }else{
          R(0,0,200,64,grad(0,64,'#0b0e16bc','#16222daa','#07121a36','#060b10cb'));
          lens(106,32,23,20,null,'#50637148',1.2);
          R(49,32,102,1,'#67839129');R(106,5,1,54,'#67839129');
        }
        poly([3,4,70,4,29,60,-4,60],off?'#9bc6d018':'#c1f5fa1b');
        poly([74,4,86,4,44,60,33,60],'#d2f5ff10');
        R(3,4,194,1.65,off?'#829eae6d':'#b6fafcc9');
        R(5,5,2,49,'#adf2fd4e');R(6,60,186,1.4,'#8bc4cb61');
        g.restore();
      }
      if(view==='e'||view==='w'){
        if(off)return;
        if(kind==='side'){vents(143,225,94,22,4);stripe(143,251,90,6,brass);badge(116,190,57,10,amber)}
        else if(kind==='desk'){vents(view==='e'?59:155,192,125,48,5);stripe(view==='e'?59:155,244,123,14,brass)}
        else if(view==='w'){vents(200,228,86,37,4);stripe(192,208,100,10,brass)}
        else{vents(65,229,171,38,4);stripe(68,216,165,11,amber)}
        return;
      }
      if(view==='n'){
        if(!off){
          if(kind==='desk2'){
            badge(139,60,62,28,amber);stripe(36,176,56,12,brass);stripe(250,176,56,12,brass);
          }else{
            badge(134,77,73,23,amber);stripe(68,182,58,12,brass);stripe(216,182,58,12,brass);
          }
        }
        return;
      }
      if(kind==='desk'){
        tube(89,31,125,73,1);
        if(!off){badge(96,135,50,22,amber);stripe(61,219,39,17,brass);stripe(241,219,38,17,brass);
          vents(21,142,26,34,3);vents(293,142,26,34,3);studs(92,16,247)}
      }else if(kind==='console'||kind==='pixelrig'||kind==='deskterminal'){
        if(kind==='console'){tube(95,44,150,74,2);if(!off){stripe(38,197,65,13,amber);stripe(237,197,65,13,amber)}}
        if(kind==='pixelrig'){tube(79,29,181,54,1);if(!off){badge(134,96,72,15,amber);stripe(39,188,61,13,brass);stripe(240,188,61,13,brass)}}
        if(kind==='deskterminal')tube(71,64,187,86,2);
      }else if(kind==='compact'||kind==='compactB'||kind==='wide'||kind==='desk2'){
        const a=kind==='wide'?77:kind==='desk2'?68:71;
        tube(a,kind==='wide'?48:kind==='desk2'?51:45,340-a*2,kind==='wide'?74:59,role==='engineering'?3:role==='medical'?4:role==='bridge'?2:role==='research'||kind==='compact'?1:2);
        if(off)return;
        const beam=kind==='wide'?7:0;
        if(kind==='wide'){g.translate(0,10);g.scale(1,.965)}
        // A separate intake throat and vented drive, with a bolted kick rail.
        for(const u of [36,236]){
          stripe(u,197,66,11,band);
          studs(u+4,215,u+61);
        }
        port(38,232,53,31);fan(273,253,20);
        R(250,278,44,3,band);
        badge(141,124+beam*.25,57,18,amber);R(83,26,18,4,band);R(239,26,18,4,band);
        for(const u of [47,279]){
          R(u,38,14,72,'#171519a9');R(u+2,41,10,6,band);
          for(let i=0;i<3;i++)R(u+3,53+i*12,8,6,i?'#9b5a23':'#ffd178');
          vents(u,89,14,18,2);
        }
        socket(112,148,106,36);
        for(let j=0;j<4;j++){
          for(let i=0;i<13;i++){
            const p=118+i*7.27+(j%2)*2,q=152+j*7.5;
            const key=i===0||j===2&&i>10?amber:j===3?'#77736a':i%6===2?'#b2a997':'#969388';
            R(p,q,5.6,5.7,'#453c37');R(p,q,5.6,4.2,key);R(p,q,5.6,1.1,'#f3e5c990');
          }
        }
        R(143,174,45,6,'#312920');R(144,174,42,4,'#ac9b79');
        // Knurled encoder with a physical witness mark, not an activity lamp.
        lens(248,167,12,12,shadow,metal);lens(248,166,9,9,grad(155,22,'#eadcc6','#807976','#29242a'),shadow);
        line(248,166,253,159,'#302722',2);line(252,160,255,156,nickel,2);
        R(107,19,124,9,'#181719c4');R(109,21,123,1.5,'#c4a47b');
        for(let i=0;i<12;i++)R(116+i*9.4,22,4,4,'#645b50');
      }
    }finally{g.restore()}
  }
  // Draw the three contact lamps only for proven work at a staffed console.
  // Same phase clock as the existing glass, no process state or timers.
  function driveTick(ctx,state,phase,x,y,w,h){
    if(!state?.harnessWork||!state.occupied||state.still)return;
    ctx.fillStyle='#ffac42';ctx.fillRect(x+w*(.136+.041*(phase%3)),y+h*.405,w*.028,h*.019);
  }


  const fittedDesks=new Map();
  function paintOriginal(name, img, secondary=false, role='') {
    const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
    // An 8-tile repeat covers 96 world units. Even the closest camera
    // needs only 576 samples per axis. Keep 8 per unit for filtering and
    // align tile boundaries before tinting each reusable material.
    const reduce = detailedArt && name.includes('/floors/') && img.width===img.height && img.width>768;
    if (reduce) cv.width = cv.height = 768;
    // Limit the largest source to ten samples per world pixel (camera caps at six).
    // Dim copies and sweep frames are derived from this same smaller backing.
    const panel=detailedArt&&name.includes('workstation');
    if(panel){
      const ratio=Math.min(1,(name.endsWith('-e')?474:name.includes('compact')?272:396)/Math.max(img.width,img.height));
      cv.width=Math.round(img.width*ratio);cv.height=Math.round(img.height*ratio);
    }
    const ctx = cv.getContext('2d');
    if (reduce||panel) ctx.imageSmoothingQuality = 'high';
    const exposure = gain[name] || (name.includes('/floors/') ? 1.25 : name.includes('/walls/') ? 1.65 : name.endsWith('/shell') ? 2.05 : shellNames.includes(name)||surfaceNames.includes(name) ? 1 : 1.5);
    ctx.filter = 'brightness(' + exposure + ')'; ctx.drawImage(img, 0, 0, cv.width, cv.height);
    if(panel){
      const side=name.endsWith('-e');
      panelKit(ctx,side?'side':secondary?'compactB':name.includes('compact')?'compact':'wide',side?'e':name.endsWith('-n')?'n':'s',0,0,cv.width,cv.height,false,role);
    }
    return cv;
  }
  function restoreMaterials() {
    // Rebuilding geometry from zeroed albedo canvases only bakes another blank.
    // Image elements retain their asset source independently of canvas storage.
    if (lazyArt) { for (const name of Object.keys(images)) delete images[name]; }   // repainted from the originals as they are drawn
    else for (const [name, img] of Object.entries(originals)) images[name] = paintOriginal(name, img);
    materials.clear(); wallStrips.clear(); emitters.clear(); shellTints.clear();
    // REDUCED PROP ART and the workstation glass copies are derived from the pictures above: re-derived on their next draw
    fittedDesks.clear(); reduced.clear(); workstationScreens.clear();
  }
  function _dbgLoseMaterials() {
    let count = 0;
    const screens = [...workstationScreens.values()].flatMap(s => s ? [s.off, ...s.frames.values()] : []);
    for (const c of new Set([...Object.values(images), ...materials.values(), ...wallStrips.values(), ...emitters.values(), ...shellTints.values(), ...reduced.values(), ...screens])) {
      if (!c || !c.getContext) continue;
      const g = c.getContext('2d');g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,c.width,c.height);count++;
    }
    return count;
  }
  const allNames = [...names, ...shellNames, ...surfaceNames];
  knownNames = new Set(allNames);
  function bootMaterials() {
    if (!lazyFetch) return allNames;
    // In the station app shell, fetch core station art + styles referenced in the saved station; unused styles load on demand.
    const set = new Set([
      'floor', 'wall', 'shell', 'workstation', 'workstation-compact', 'chair-s', 'chair-e', 'chair-n',
      'remaster/shell', 'remaster/crown', 'remaster/workstation-e', 'remaster/workstation-n', 'remaster/workstation-compact-n',
      floorArtName('plate'), floorArtName('alloy'), floorArtName('panel'), floorArtName('spine'), floorArtName('resin'),
      wallArtName('bulkhead'), wallArtName('plating'), wallArtName('service'), wallArtName('viewport'), wallArtName('panelled')
    ]);
    try {
      const raw = typeof localStorage !== 'undefined' ? (localStorage.getItem('starnet.save') || '') : '';
      if (raw) {
        let m;
        const reF = /"(?:floorMat|floorStyle|floor)"\s*:\s*"([a-z0-9_-]+)"/gi;
        while ((m = reF.exec(raw))) {
          const id = m[1].toLowerCase();
          if (floorIds.includes(id)) set.add(floorArtName(id));
          else if (floorMaterials.includes(id)) set.add('floor-' + id);
        }
        const reW = /"(?:wallMat|wallStyle|wall)"\s*:\s*"([a-z0-9_-]+)"/gi;
        while ((m = reW.exec(raw))) {
          const id = m[1].toLowerCase();
          if (wallIds.includes(id)) set.add(wallArtName(id));
          else if (wallMaterials.includes(id)) set.add('wall-' + id);
        }
        const reS = /"(?:hullMat|shellStyle|shell)"\s*:\s*"([a-z0-9_-]+)"/gi;
        while ((m = reS.exec(raw))) {
          const id = m[1].toLowerCase();
          if (shellMaterials.includes(id)) set.add('shell-' + id);
        }
      }
    } catch (_) {}
    // The projected pack paints remaster/* or the specific station materials.
    // The three legacy source atlases are still available on demand via lazyImages.
    if (detailedArt && projectionReview) for (const name of ['floor','wall','shell']) set.delete(name);
    return Array.from(set);
  }
  function ensureStation(geo) {
    if (!lazyFetch || !geo) return Promise.resolve();
    const need = [];
    const add = n => { if (knownNames.has(n) && !originals[n] && !failed.includes(n) && !need.includes(n)) need.push(n); };
    const addMat = (m, kind) => {
      if (!m) return;
      const id = String(m).toLowerCase();
      if (kind === 'floor') { if (floorIds.includes(id)) add(floorArtName(id)); else if (floorMaterials.includes(id)) add('floor-' + id); }
      else if (kind === 'wall') { if (wallIds.includes(id)) add(wallArtName(id)); else if (wallMaterials.includes(id)) add('wall-' + id); }
      else if (kind === 'shell') { if (shellMaterials.includes(id)) add('shell-' + id); }
    };
    addMat(geo.shellStyle, 'shell');
    if (Array.isArray(geo.ROOM_IDS)) {
      for (const id of geo.ROOM_IDS) {
        if (typeof geo.matOf === 'function') addMat(geo.matOf(id), 'floor');
        if (typeof geo.wallMatOf === 'function') addMat(geo.wallMatOf(id), 'wall');
        if (typeof geo.hullMatOf === 'function') addMat(geo.hullMatOf(id), 'shell');
      }
    }
    const zs = Array.isArray(geo.zones) ? geo.zones : (geo.zones && typeof geo.zones === 'object' ? Object.values(geo.zones) : []);
    for (const z of zs) {
      if (!z) continue;
      addMat(z.floorMat || z.floorStyle, 'floor');
      addMat(z.wallMat || z.wallStyle, 'wall');
      addMat(z.hullMat || z.shellStyle, 'shell');
    }
    if (!need.length) return Promise.resolve();
    return Promise.all(need.map(n => fetchOne(n, true)));
  }
  const ready = requested && typeof Image !== 'undefined' ? Promise.all(bootMaterials().map(name => fetchOne(name, false))).then(() => {
    // Optional material failures fall back per material, without disabling the station pack.
    loaded = !failed.some(name => names.includes(name));
    document.documentElement.dataset.texturePack = loaded ? 'industrial' : 'fallback';
    document.documentElement.dataset.textureRevision = loaded ? 'bridge-remaster' : 'native';
    document.documentElement.dataset.propReview = loaded && crateReview ? 'crate' : 'none';
  }) : Promise.resolve();
  const enabled = () => requested && loaded;
  const isRemaster = enabled;
  const mod = (n, d) => ((n % d) + d) % d;

  // Author the steelwork on each existing material atlas once. Coordinates
  // are fractions of its repeating bays, so wall strips, curved corners and
  // reductions all carry the same machining without extra scene geometry.
  // These are cut into the reusable material atlases. They follow the same
  // world-space phase as the steel, even along bevels and partial rebakes.
  // The albedo is already in CPU memory for the colour pass. Press a
  // brushed grain and local brake dust into the existing 8-tile sheet.
  // Independent of the camera, station seed and simulation clock.
  function millSurface(data,w,h){
    let seed=9724;
    const sample=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>16)/65536-.5;
    for(let y=0;y<h;y++){
      const v=y*96/h%24,line=sample()*7;
      let streak=0;
      for(let x=0;x<w;x++){
        const i=(y*w+x)*4,u=x*96/w%24,tone=data[i+1];
        if(x%9===0)streak=9*sample();
        const seam=Math.min(u,v,24-u,24-v);
        const soot=seam<3?(3-seam)*.057:0;
        const tooth=sample()*39+line+streak;
        const k=1+Math.max(-.16,Math.min(.14,(tone-72)*.006))-soot;
        data[i]=data[i]*k+tooth+soot*27;
        data[i+1]=data[i+1]*k+tooth+soot*10;
        data[i+2]=data[i+2]*k+tooth-soot*12;
      }
    }
  }
  // Pressed skins, grime in the rebate, corners bright where the enamel
  // has lifted. Small hardware repeats. Larger wear belongs to the room.
  function pressDeck(g,bar,plate){
    for(let n=0;n<16;n++){
      g.save();g.translate(n%4*24,Math.floor(n/4)*24);
      const scar=(n*17+n*n*5)%13;
      const coat=['#72848832','#100d103b','#b59a7331','#06091240','#82867e19'][scar%5];
      plate([.6,2,2,.6,22,.6,23.4,2,23.4,22,22,23.4,2,23.4,.6,22],coat);
      // Inset split lip, long locking bar and two captive studs.
      bar(0,0,24,.59,'#080e15bf');bar(0,.6,.57,23.4,'#0d141dcd');
      bar(2.1,.7,19,.42,'#b7bec3a3');bar(.67,2,.34,18,'#a7bcc38c');
      bar(1.7,22.63,20,.57,'#10161dc1');bar(22.8,1,.48,21,'#111720a1');
      for(const x of [1.9,22.15])for(const y of [1.9,22.15]){
        bar(x-.72,y-.68,1.35,1.53,'#141e28da');bar(x-.46,y+.31,.93,.34,'#b4b5aaa7');
      }
      if(n%3!==1){
        const x=5+scar*.45;
        bar(x,20,6.3,1.48,'#a1a6a777');bar(x-.1,19.8,6.4,1.3,'#121b23cf');
        bar(x+.65,20.04,4.97,.56,'#586069a8');
      }
      if(n===2||n===9||n===15){
        bar(2.6,3.9,1.4,4.8,'#cb843cbc');bar(2.6,9.25,1.4,1.45,'#cca171bb');
        bar(2.6,5.5,.84,.53,'#463c37');
      }
      if(n===1||n===8||n===14){
        // A patch set into the skin with an oxidised seam and two bright tabs.
        const l=n%2===0?14:3;
        bar(l,4.6,6.8,3.85,'#211f1bd1');bar(l+.3,5.1,6.2,3.2,'#69685fdd');
        bar(l+.4,5.1,5.9,.55,'#c1b69c');
        bar(l+1,5.95,2.3,1.4,'#382e26');bar(l+3.75,5.95,2.1,1.4,'#c38640');
      }
      if(n===4||n===7||n===13){
        for(let j=0;j<4;j++){
          const l=4+j*1.6;
          plate([l,16+j,l+9,10+j,l+1,16.1+j],'#ebd5af80');
          plate([l,16.3+j,l+8,11+j,l+3,15+j],'#1b1715a1');
        }
      }
      for(let j=0;j<7;j++){
        const x=2+(scar*51+j*17)%19,y=2+(n*29+j*j*5)%19;
        const r=(j+scar)%4+1;
        plate([x,y,x+r,y-.6,x+.3,y+.29],'#ede3c352');
        bar(x+.4,y+.25,r*.47,.19,'#131a21a0');
      }
      g.restore();
    }
  }
  function fitOut(g, key, width, height) {
    const wall = key.includes('/walls/') || key.startsWith('wall-');
    const id = key.split('/').pop().replace(/^(wall|floor)-/, '').replace(/-v\d+$/, '');
    const pigments = wall ? {
      service:'#70d5db', pipework:'#ea9c44', utility:'#df9136',
      bulkhead:'#92b6db', pressure:'#8fced5', panelled:'#93b7c8',
      plating:'#c5c7bb', ribbed:'#7899ad', braced:'#e39b54', machinery:'#cf8559',
      courses:'#9aafa9', radiator:'#9db5c4', acoustic:'#86a1a9', insulation:'#bfa67a'
    } : {
      tread:'#e8a049', cargo:'#e8a049', treadway:'#e8a049', flightdeck:'#97d2ea',
      tile:'#72d1cc', alloy:'#80c5d2', maggrid:'#91aee8', spine:'#8ebed6'
    };
    const ink = pigments[id];
    if (!ink || !wall && !key.includes('floor') || !g.scale || !g.beginPath) return;
    g.save();
    g.scale(width/96,height/96);
    const bar = (x,y,w,h,colour) => { g.fillStyle=colour; g.fillRect(x,y,w,h); };
    const plate = (points,colour) => {
      g.fillStyle=colour; g.beginPath();
      for (let i=0;i<points.length;i+=2) g.lineTo(points[i],points[i+1]);
      g.closePath(); g.fill();
    };
    if (wall) {
      // Structural shoulders, the rubber gasket behind each rib and a
      // chipped enamel band. The usable centre of the old panel stays clear.
      // These bays have their own uprights. Keep the crown rail, but
      // don't cover pipes, clamp bars or fan housings with another frame.
      const framed = /^(bulkhead|panelled|pressure|utility|acoustic|insulation)$/.test(id);
      const strong = /^(bulkhead|pressure|utility)$/.test(id);
      if (framed) for (let i=0;i<2;i++) {
        g.save();
        if (i) { g.translate(96,0); g.scale(-1,1); }
        const end=strong?25:17;
        plate([0,0,end+4,0,end+4,12,10,35,10,67,19,89,19,96,0,96],'#040b15bf');
        plate([0,0,end,0,end,10,7,32,7,66,15,87,15,96,0,96],'#3e5569');
        plate([0,5,end,5,end,11,6,32,6,69,13,89,10,89,3,70,3,29,end-5,11,0,11],'#8195a2');
        plate([4,0,end,0,end,4,4,4],'#afc1c6aa');
        bar(0,0,2,96,'#0b1422bc');
        if(id==='bulkhead'){
          bar(8,35,4,27,'#261c16');bar(8,35,4,12,'#bd7d37');bar(8,49,4,5,'#a07847');
          bar(8,37,2,3,'#525149');bar(8,45,3,1.6,'#251f1e');
          for(let j=0;j<5;j++)bar(13,40+j*3,7,1.65,'#0b1621ae');
        }
        bar(3,39,4,19,'#223245');bar(3,39,4,4,ink);bar(3,46,4,2,ink);
        bar(11,71,19,4,'#081421be');bar(12,71,17,2,ink+'cc');
        bar(12,76,10,1,'#acbed180');
        g.restore();
      }
      if (!framed) {
        // Follow the existing tie posts. Keep the bright catches off the
        // vanes, cross beams, cables and brick faces between them.
        const posts = id==='ribbed' ? [1,32,61,90] : [1,90];
        for (const x of posts) {
          bar(x,6,5,88,'#0d151f9c');
          bar(x+.5,7,1,84,'#91abb9bb');
          for (const y of [12,69]) {
            bar(x-.5,y,6,15,'#121923');
            bar(x,y+.5,5,12,'#536372');
            bar(x,y+.5,5,1.2,'#bac4c3');
            bar(x+.5,y+6,4,5,'#1b252d');
            bar(x+.5,y+7,4,2,ink);
          }
        }
        if (id==='braced') {
          bar(39,63,18,16,'#0b141b'); bar(40,64,16,13,'#55606c');
          bar(40,64,16,1,'#a5b5c1');
          for(const x of [41,53])bar(x,67,2,7,ink);
        } else if (id==='service'||id==='machinery') {
          const x=id==='service'?70:78;
          bar(x,21,8,11,'#10181e'); bar(x,21,8,1,'#93aab5');
          bar(x+1,25,5,2,ink); bar(x+1,29,2,1,'#a98f61');
        } else if (id==='pipework') {
          for(const x of [33,64]){
            bar(x,63,5,17,'#0b151d');bar(x+.5,64,4,14,'#7a8083');
            bar(x+1,64,3,4,ink);bar(x+1,69,3,2,'#cad4d4');
          }
        }
      }
      if (strong) {
        bar(27,7,42,8,'#0a131dde');bar(29,9,38,3,ink+'b3');
        bar(30,9,23,1,'#ceeaffdf');bar(54,8,2,6,'#142133');
        bar(32,90,32,3,'#acb5b978');
      }
      // The top rail also wraps the narrow returns and curved corners.
      // Cut the gasket, splice plates and screw heads into the material once.
      bar(0,0,96,1.3,'#08111c');
      bar(0,1.3,96,.9,'#9eafba');
      bar(0,2.2,96,2.9,'#344454');
      bar(0,5.1,96,1.2,'#111c28');
      for (const x of [4,72]) {
        bar(x,1,20,5.6,'#141d28');
        bar(x+.9,1.2,18,4.5,'#536675');
        bar(x+1,1.2,17,.8,'#afbec0');
        for (const k of [2,15]) {
          bar(x+k,2.3,2.4,2.7,'#18222b');
          bar(x+k+.25,2.3,1.45,1.1,'#abbac0');
        }
      }
      // Recessed edge flanges run behind the centre equipment. Leave the
      // painted field and the legible features of each wall type exposed.
      if (framed) for (let i=0;i<2;i++) {
        g.save();
        if (i) { g.translate(96,0); g.scale(-1,1); }
        const a=strong?25:17;
        plate([a,11,a+3,12,11,34,11,66,18,81,17,84,8,67,8,33],'#0a1620cf');
        plate([a,11,a+1.3,11,8,33,8,68,7,67,7,32],'#99aebb');
        for (const y of [16,78]) {
          const x=y===16?a-7:10;
          bar(x-2,y-2,5,5,'#0a1522');
          bar(x-1.3,y-1.4,3.5,3.4,'#718597');
          bar(x-1.3,y-1.5,3.5,1.1,'#c4cac2');
          bar(x,y-.4,1,1.6,'#253040');
        }
        g.restore();
      }
      if (strong || id==='panelled') {
        // A pair of recessed service hatches, with continuous split
        // lines and a short brushed edge beside each release catch.
        for(const y of [22,50]){
          bar(23,y,50,.95,'#9fb8c7aa');bar(23,y+.95,50,1.6,'#081523d4');
          for(const x of [23,69]){
            bar(x,y+3,2,13,'#09141dbd');bar(x+.4,y+3,.74,12,'#8e9fa794');
            bar(x-1,y+5,4,6,'#162131');bar(x-1,y+5,4,1,'#9baeb6');
            bar(x,y+7,2,2,'#a5885d');
          }
          bar(29,y+5,11,1,'#b6c7cd96');bar(29,y+7,6,.9,'#8da1ac98');
        }
      }
      if (strong || id==='panelled' || id==='plating') {
        // Separate the kick rail from the inspection grille. A dark lip
        // above each vent gives the slots depth under the station lights.
        bar(22,76,52,11,'#82939a90');
        bar(22,75,52,11,'#0b1521ed');
        for(let i=0;i<11;i++){
          const x=24+i*3.4;
          bar(x,76.5,1.65,8,'#394857');
          bar(x,76.5,.77,6.4,'#7f9098');
        }
        bar(64,77,8,7,'#455462');
        bar(65,78,6,2,ink);
        bar(65,81,3,1.1,'#0e1924');
        bar(18,88,60,1,'#9eb4bec2');
        bar(18,89,60,1.6,'#09121cb3');
      }
    } else {
      // Broken inlay corners define a bay without a grid over the floor.
      const hazard = /tread|cargo/.test(id);
      if(id==='flightdeck')pressDeck(g,bar,plate);
      g.globalAlpha=hazard?.69:id==='flightdeck'?.26:.49;
      for (let k=0;k<2;k++) {
        if (k) { g.translate(96,96); g.scale(-1,-1); }
        plate([2,20,2,9,9,2,33,2,33,4,10,4,4,10,4,20],ink);
        bar(10,4,20,.55,'#070d1b');bar(36,2,5,2,ink);
        if (hazard) for (let x=14;x<34;x+=5) plate([x,6,x+3,6,x+1,9,x-2,9],ink);
        if (id==='tile') { bar(8,11,7,2,ink);bar(10.5,8.5,2,7,ink); }
        if (id==='flightdeck') for (let x=9;x<30;x+=6) bar(x,6,.8,3,ink);
      }
    }
    g.restore();
  }

  function finishSteel(g, name, w, h) {
    const crown = name === 'remaster/crown', shell = name === 'remaster/shell';
    const wall = name.includes('/walls/');
    const deck = /\/floors\/(plate|panel|tread|spine|cargo|alloy)$/.test(name);
    if (!crown && !shell && !wall && !deck) return;
    if (wall && /hedge|wainscot|viewport|hauler|kiln|teak|medbay|turbine|liner/.test(name)) return;
    g.save();
    const sx = w / 500, sy = h / 390;
    const bar = (x, y, width, height, ink) => {
      g.fillStyle = ink; g.fillRect(x * sx, y * sy, width * sx, height * sy);
    };
    const edge = '#9ccbe1', shadow = '#091221', oxide = '#ce7639';
    if (deck) {
      // The plate and panel sheets have four two-tile bays per side.
      // Keep the centres quiet around the workers and the conveyor art.
      const panel = /\/(plate|panel)$/.test(name);
      const light = g.createLinearGradient(0, 0, w, h);
      light.addColorStop(0, 'rgba(66,112,149,.05)');
      light.addColorStop(.35, 'rgba(113,169,192,.16)');
      light.addColorStop(.5, 'rgba(66,112,149,.05)');
      light.addColorStop(.85, 'rgba(9,14,31,.22)');
      light.addColorStop(1, 'rgba(66,112,149,.05)');
      bar(0, 0, 500, 390, light);
      for (let i = 0; i < 4; i++) {
        const x = 125 * i;
        for (let j = 0; j < 4; j++) {
          const y = 97.5 * j;
          if (panel) {
            bar(x + 14, y + 3, 96, 1.5, 'rgba(186,220,239,.48)');
            bar(x + 4, y + 13, 1.6, 68, 'rgba(145,198,214,.32)');
            bar(x + 16, y + 91, 94, 3, 'rgba(6,11,19,.58)');
          }
          if ((i + 2 * j) % 4 !== 1) continue;
          bar(x + 72, y + 79, 34, 5, shadow);
          bar(x + 74, y + 80, 18, 2.5, '#c4b78b');
          bar(x + 95, y + 80, 8, 2.5, oxide);
          if (!panel || j % 2) continue;
          bar(x + 15, y + 11, 38, 22, '#74848c');
          bar(x + 15, y + 10, 38, 21, shadow);
          for (let k = 0; k < 5; k++) bar(x + 19 + k * 6, y + 13, 2.6, 15, '#53636e');
        }
      }
    } else if (crown) {
      bar(0, 57, 500, 36, '#86c2e1');
      bar(0, 59, 500, 19, '#d7f3ff');
      bar(0, 181, 500, 36, shadow);
      for (let x = 0; x < 500; x += 125) {
        bar(x + 12, 186, 101, 23, '#6291a7');
        bar(x + 36, 187, 53, 22, '#d1ebf1');
        bar(x, 55, 7, 200, shadow);
        bar(x + 5, 94, 14, 56, oxide);
      }
    } else {
      // Cool reflected light on top-facing metal, indigo occlusion below.
      const grade = g.createLinearGradient(0, 0, 0, shell ? h / 2 : h);
      grade.addColorStop(0, 'rgba(94,172,223,.55)');
      grade.addColorStop(.28, 'rgba(29,81,139,.26)');
      grade.addColorStop(1, 'rgba(5,9,32,.51)');
      bar(0, 0, 500, 390, grade);
      if (shell) {
        for (let x = 0; x < 500; x += 250) {
          bar(x + 42, 35, 166, 5, edge); bar(x + 41, 39, 4, 69, '#537084');
          bar(x + 64, 25, 122, 7, shadow); bar(x + 70, 25, 110, 4, '#c8fcff');
          bar(x + 157, 111, 38, 4, '#9eacb2'); bar(x + 174, 119, 21, 3, '#9eacb2');
          bar(x + 17, 47, 12, 75, '#e6823d'); bar(x + 17, 98, 12, 7, '#ffce89');
          bar(x + 59, 105, 67, 19, shadow);
          for (let j = 0; j < 6; j++) bar(x + 61 + 11 * j, 105, 4, 17, '#59708b');
          bar(x + 58, 125, 68, 3, '#8597a0');
        }
      } else if (/bulkhead|plating|panelled/.test(name)) {
        bar(66, 76, 368, 4, '#8fa9bb');
        bar(59, 160, 382, 11, '#17283b'); bar(59, 161, 382, 3, '#899ba7');
        bar(74, 96, 105, 37, shadow);
        for (let x = 78; x < 176; x += 14) bar(x, 96, 6, 32, '#4c6982');
        bar(74, 133, 105, 3, edge);
        bar(405, 97, 18, 42, oxide); bar(405, 108, 18, 4, '#ffd18a');
        bar(72, 218, 110, 5, '#8ea4b8'); bar(72, 229, 68, 4, '#8ea4b8');
        bar(12, 158, 14, 32, '#a0b7c5'); bar(474, 158, 14, 32, '#a0b7c5');
        bar(12, 184, 14, 12, oxide); bar(474, 184, 14, 12, oxide);
      }
    }
    g.restore();
  }

  // The original plate cuts remain visible under this finish. Work in the
  // same 96-unit repeat that floor(), shell() and their mip levels sample.
  // This is painted on a material-cache miss, never on a tile or a frame.
  function finishStock(g, name, w, h, source) {
    if (!g.lineTo || !g.stroke || !g.translate) return;
    const floor = name.includes('/floors/'), id = name.slice(name.lastIndexOf('/') + 1).replace(/-v\d+$/, '');
    const shell = name === 'remaster/shell', wall = name.includes('/walls/');
    if (floor ? !/^(tile|resin|plate|panel|alloy|tread|cargo|runner|plank|spine)$/.test(id)
      : !shell && !(wall && /^(bulkhead|panelled|service|plating|pipework|wainscot)$/.test(id))) return;
    g.save();
    g.scale(w / 96, h / 96);
    const bar = (x, y, a, b, ink) => { g.fillStyle = ink; g.fillRect(x, y, a, b); };
    const stroke = (x, y, u, v, size, ink) => {
      g.strokeStyle = ink; g.lineWidth = size;
      g.beginPath(); g.moveTo(x, y); g.lineTo(u, v); g.stroke();
    };
    const ramp = (x, y, a, b, stops) => {
      const grad = g.createLinearGradient(x, y, x + a, y + b);
      for (const [at, ink] of stops) grad.addColorStop(at, ink);
      return grad;
    };
    // Recess with sheared corners. The narrow bright lower edge is the
    // exposed side of the cut, not another painted marking.
    const cut = (x, y, a, b, c, ink) => {
      g.beginPath(); g.moveTo(x + c, y); g.lineTo(x + a - c, y);
      g.lineTo(x + a, y + c); g.lineTo(x + a, y + b - c);
      g.lineTo(x + a - c, y + b); g.lineTo(x + c, y + b);
      g.lineTo(x, y + b - c); g.lineTo(x, y + c); g.closePath();
      g.fillStyle = ink; g.fill();
    };
    const dark = '#050912b8', glint = '#b4cad58c', copper = '#cc935fa6';
    // Fixed seed keeps wear attached to the same metal across repaints,
    // chunk cuts, rotated faces and a lost canvas being restored.
    let seed = 871;
    const rnd = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296;
    // The fine scratches on a source plate collapse at the normal zoom.
    // A second scale of the SAME stock gives the metal a readable tooth.
    // Sample only the uninterrupted face, clear of bolts, vents and borders.
    const stock = {
      tile: [.024,.024,.119,.119], resin: [.544,.548,.18,.18],
      plate: [.041,.041,.168,.168], panel: [.041,.041,.16,.16],
      alloy: [.055,.047,.148,.155], plank: [.044,.022,.37,.072],
      shell: [.118,.112,.245,.145], bulkhead: [.185,.175,.5,.11]
    }[id];
    if (stock) {
      const [x,y,a,b] = stock;
      g.save();
      g.globalCompositeOperation = 'soft-light';
      g.globalAlpha = wall || shell ? .37 : id === 'plank' ? .31 : .41;
      g.filter = 'brightness(' + (wall || shell ? 1.6 : 2.6) + ') contrast(2)';
      g.drawImage(source,x*w,y*h,a*w,b*h,0,0,96,96);
      g.restore();
    }
    if (id === 'plank' || id === 'wainscot') finishWood();
    else if (id === 'runner') finishRunner();
    else if (floor) finishDeck();
    else finishCladding();
    g.restore();

    function finishWood() {
      // Nine staggered planks on the floor. The wainscot has vertical
      // boards beneath its metal chair rail. Leave the bolt heads clear.
      if (id === 'wainscot') {
        bar(6, 45.7, 84, .7, '#bf854292');
        bar(6, 46.4, 84, 5, ramp(0,46.4,0,5,[[0,'#0a0301c2'],[1,'#0c071100']]));
        bar(6, 51, 84, 37, '#ae60351b');
        return;
      }
      const seams = [0,58,117,176,236,295,354,413,473,512];
      for (let k = 1; k < seams.length; k++) {
        const y = seams[k - 1] * 96 / 512, depth = (seams[k] - seams[k - 1]) * 96 / 512;
        const wood = ramp(0,y,0,depth,[[0,'#130904a0'],[.09,'#f0ac664d'],[.24,'#d1844224'],
          [.66,'#995b3118'],[.9,'#6a301c22'],[1,'#0f0605aa']]);
        bar(0,y,96,depth,wood);
        for (let j = 0; j < 14; j++) {
          const x = 3 + rnd() * 77, v = y + depth * (.16 + rnd() * .63);
          const len = 4 + rnd() * 12;
          stroke(x,v,x + len,v + rnd() * .46 - .23,.18 + rnd() * .22,j % 3 ? '#f3ac632e' : '#12090580');
        }
      }
    }

    function finishRunner() {
      // The corridor's rubber ribs sit below the original tie-down straps.
      for (const x of [2, 26.6, 51.5, 74.5]) {
        bar(x,0,19,96,ramp(x,0,19,0,[[0,'#05090b70'],[.19,'#61889d35'],[.68,'#54728525'],[1,'#06081294']]));
        for (let k = 0; k < 4; k++) {
          const y = k * 24;
          bar(x + .8,y + 3,1.2,17,'#c28c504e');
          bar(x + 2.3,y + 3,.45,17,'#a8b6b666');
          bar(x + 3.4,y + 20,12,.65,dark);
          bar(x + 3.4,y + 20.7,12,.32,glint);
        }
      }
    }

    function finishDeck() {
      // Register to the actual pressing centres. Resin has an offset
      // repeat. The lab tiles have six seams per axis instead of four.
      const seams = id === 'resin' ? [0,25.1,49.1,73.6,96]
        : id === 'tile' ? [0,16.1,32,48,64,79.9,96] : [0,24,48,72,96];
      const n = seams.length - 1, fine = id === 'tile', tread = id === 'tread';
      const unit = 96 / n;
      const face = ramp(0,0,unit * .32,unit * .91,[[0,'#74879448'],[.25,'#75889627'],
        [.73,'#3643570d'],[1,'#04071176']]);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = seams[i], y = seams[j], a = seams[i+1] - x, b = seams[j+1] - y;
        const key = j * n + i;
        g.save(); g.translate(x,y);
        cut(.53,.53,a-1.06,b-1.06,1.7,face);
        if (rnd() < .34) cut(.74,.74,a-1.48,b-1.48,1.6,'#20252d23');
        // Preserve the four corner fasteners and the dark seam between bays.
        const start = fine ? 2.5 : 3.2;
        bar(start,.65,a-2*start,.44,'#adc2d181');
        bar(.68,start,.43,b-2*start,'#96adbd52');
        bar(a-1.34,start,.7,b-2*start,dark); bar(start,b-1.4,a-2*start,.72,dark);
        // Broken edges and narrow tool marks are deliberately grouped
        // along the lips. Quiet centres keep floor guides legible.
        const nick = start + rnd() * (a - 2 * start - 3);
        bar(nick,.59,1.4+rnd(),.51,'#e9dcc278');
        bar(nick+.7,.5,.32,.56,'#100c09cb');
        if (rnd() < .66) {
          const u = 1.5 + rnd() * (a - 8), v = 3 + rnd() * (b - 7);
          const len = 2.3 + rnd() * 3.7;
          stroke(u,v,u+len,v-2,.3,'#060d1559');
          stroke(u,v+.24,u+len,v-1.76,.19,'#e7d1a46b');
        }
        if (tread && (i+2*j)%4===0) {
          // Raised traction pad, die cut into the outer edge of the tread.
          cut(2.1,b-6.7,10,4.6,.7,'#b6b9aa80');
          cut(2.1,b-7.1,10,4.55,.7,'#0b1119d9');
          for (let k=0;k<4;k++) {
            const u = 3.7 + k * 1.65;
            stroke(u,b-3.5,u+1.2,b-5.5,1.16,dark);
            stroke(u,b-3.8,u+1.2,b-5.8,.66,k===0 ? copper : glint);
          }
        } else if (fine) {
          // A four-tile module shares a recessed coupling across its joints.
          const u = i%2 ? 1.8 : a-1.8, v = j%2 ? 1.8 : b-1.8;
          cut(u-1.32,v-1.32,2.64,2.64,.66,'#090f1cd0');
          bar(u-.78,v-.77,1.56,1.54,'#3c4c5b');
          bar(u-.78,v-.77,1.56,.38,'#97a8ac'); bar(u-.53,v-.17,1.05,.38,dark);
          if (key===1 || key===26) {
            cut(2.7,3.2,10.5,4.9,.7,'#9fb0bc67');
            cut(2.7,2.8,10.5,4.9,.7,'#08111bde');
            for (let k=0;k<6;k++) {
              bar(3.55+k*1.5,3.55,.85,3.3,'#405464');
              bar(3.55+k*1.5,3.55,.32,3.3,'#8799a4');
            }
          } else if ((i+2*j)%6===1) {
            stroke(1.2,4.7,4.8,1.1,.85,'#121821ba');
            stroke(1.34,5.05,5.16,1.23,.41,glint);
            bar(3.3,b-3.4,6.1,1.26,dark);
            bar(3.6,b-3.14,3.4,.62,'#a3b4be'); bar(7.6,b-3.14,1.33,.62,copper);
          }
        }
        if (id === 'resin' || id === 'alloy' || id === 'panel') {
          // Pressed centre panel and paired finger pulls on removable stock.
          const inset = key===3 || key===9;
          if (inset) {
            cut(2.25,2.7,a-4.5,b-4.5,3.25,'#91a5b844');
            cut(2.25,2.12,a-4.5,b-4.5,3.25,'#050b168c');
            cut(2.94,2.95,a-5.88,b-6.1,2.85,ramp(0,3,0,b-6,[[0,'#75868e6b'],[.45,'#65758052'],[1,'#43566138']]));
            for (let q=0;q<5;q++) {
              bar(8.4,8.25+1.4*q,7.35,.88,dark);
              bar(8.4,9.13+1.4*q,7.35,.32,'#8b9fab9c');
            }
            for (const v of [4.3,b-6.2]) {
              bar(a*.5-3.3,v,6.6,1.7,'#84929b9c');
              bar(a*.5-3.3,v-.2,6.6,1.52,'#0e1722');
              bar(a*.5-2.5,v,5,.65,'#4d5f6f');
            }
            bar(5.5,b*.5-.7,1.1,1.4,copper); bar(7.1,b*.5-.7,.5,1.4,glint);
          } else {
            const u = (i+j)%2 ? 4 : a-10;
            bar(u,1.3,6,1.34,'#080c10b6'); bar(u+.5,1.56,5,.58,'#667988');
          }
        }
        g.restore();
      }
    }

    function finishCladding() {
      if (shell) {
        // Only the first forty rows wrap over the front of the hull. Follow
        // the two armoured bays, keeping their existing intakes and paint.
        for (const x of [0,48]) {
          const lip = ramp(0,9,0,16,[[0,'#9bb2c74f'],[.24,'#7890a91f'],[1,'#03081980']]);
          cut(x+8.4,9.4,31.2,15.1,1.8,lip);
          bar(x+10,9.6,27.5,1.15,'#b3c7ccce');
          bar(x+11,9.6,8,.64,'#ebf2e5');
          for (const post of [x+6,x+40]) {
            bar(post,8,2.6,14,dark);
            bar(post,8,1.3,12,'#91a5b5c2');
            bar(post,11,2.6,2,'#cc8c53');
          }
          bar(x+10,11.4,27.5,.5,'#101723ba');
          stroke(x+8.1,15,x+12.8,20.1,.62,glint);
          stroke(x+12.8,20.1,x+35.1,20.1,.52,glint);
          stroke(x+35.1,20.1,x+39.3,15,.6,glint);
          bar(x+14.7,21.4,18,.95,dark); bar(x+15,22.4,17.3,.32,glint);
          for (let k=0;k<5;k++) bar(x+15+k*3.6,21.4,.55,.94,'#627588');
          bar(x+28.3,13.2,6.6,.55,'#c8cbbc8c'); bar(x+31,14.5,4,.48,'#bbc8cf72');
          for (const u of [x+1.1,x+43.8]) {
            bar(u,9.6,2.4,16.5,'#0a111c85');
            bar(u,9.6,.6,16.5,'#a6bbc898');
            bar(u,12.5,2.4,1.9,'#95592fa6');
            bar(u,12.5,2.4,.48,'#ffcd86b3');
          }
          bar(x+9,30.5,30,.53,'#8facc5ab');
          bar(x+9,32.3,30,.68,'#b58560a8');
        }
      } else if (id === 'service') {
        // Emphasise the rolled lips on the existing bank of air vents.
        for (let k=0;k<4;k++) {
          const y = 19.4+k*10.1;
          bar(9,y,53,2.2,ramp(0,y,0,2.2,[[0,'#b2c9dc80'],[1,'#1d314653']]));
          bar(9,y+2.2,53,1.6,'#03070e8c');
          bar(11+k*2,y,12,.58,'#ccd7e291');
        }
        cut(70.4,25,9,22,1.3,'#0c111b7f');
        bar(72,27,1.5,17,'#70819282'); bar(74,28,3.6,6,copper);
        bar(74,28,3.6,1,glint); bar(74,37,3.6,1,glint);
        bar(9,66,51,.87,glint); bar(9,70,51,.64,'#b7804984');
      } else if (id === 'pipework') {
        // Narrow worn collars on the risers. Leave the glass dial exposed.
        for (const [x,y,a] of [[14,22.3,6.5],[14,38.7,6.5],[32.5,33.5,8.3],[32.5,48.3,8.3],[32.5,70.2,8.3]]) {
          bar(x,y,a,2.5,'#d38c3596'); bar(x+.9,y,2,2.5,'#ffe1a58c'); bar(x,y,a,.62,glint);
        }
        for (const y of [36.2,38.8,41.4]) bar(69,y,8.7,.58,glint);
      } else if (id === 'panelled' || id === 'bulkhead') {
        bar(11,13,71,1.4,'#97acbb70'); bar(11,14.4,71,1.35,dark);
        bar(12,15.75,68,1.05,'#61778483');
        // Shallow swage and the two retaining plates on the access panel.
        stroke(41,23,53,23,.83,glint); stroke(53,23,57,27,.83,glint);
        stroke(57,27,72,27,.83,glint);
        for (const u of [6.6,85.6]) {
          bar(u,17,3.3,45,'#060c1478'); bar(u,17,.9,45,glint);
          for(const v of [23,49]) {
            bar(u-1.3,v,5.9,6.1,'#0a1421d8'); bar(u-.9,v,5,4.3,'#687f95');
            bar(u-.9,v,5,.7,'#beccd9'); bar(u+.3,v+1.4,2.6,1.35,dark);
          }
        }
      }
    }
  }

  // Paint stays a real material choice. Tint is applied once to the authored
  // albedo, before lighting; the dark engraved structure survives every hue.
  // Only the final atlas is read on subsequent frames. Release the intermediate
  // albedo after this synchronous bake (different tints can share it during the bake).
  // Keep the source Image for a repaint, context restore or a new build colour.
  const scratchArt = new Set();
  function releaseAlbedo(name) {
    if (!lazyArt || !detailedArt) return;
    if (!scratchArt.size) queueMicrotask(() => {
      for (const key of scratchArt) delete images[key];
      scratchArt.clear();
    });
    scratchArt.add(name);
  }
  function material(name, base) {
    const gain = projectionReview ? Math.max(.65,Math.min(1.2,Number(name.includes('/floors/')?lighting.floorGain:name.includes('/walls/')?lighting.wallGain:1)||1)) : 1;
    const key = name + ':' + base + ':' + gain;
    if ((base || gain !== 1) && materials.has(key)) return materials.get(key);   // a tinted copy needs no base read (LAZY ART: no repaint)
    const im = images[name];
    if (!im || !base && gain===1) {
      if (detailedArt && im) scratchArt.delete(name);
      return im;
    }
    const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
    const g = cv.getContext('2d');
    let paintGain=1;
    if (/^#[0-9a-f]{6}$/i.test(base)) {
      const rgb = parseInt(base.slice(1), 16), mean = ((rgb >> 16) + ((rgb >> 8) & 255) + (rgb & 255)) / 3;
      paintGain=Math.max(.8, Math.min(1.25, .8 + mean / 300));
    }
    g.filter='brightness('+(paintGain*gain)+')';
    g.drawImage(im, 0, 0); g.filter = 'none';
    if(base){g.globalCompositeOperation = 'color'; g.globalAlpha = .42;
    g.fillStyle = base; g.fillRect(0, 0, cv.width, cv.height);}
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    if (projectionReview && g.lineTo && g.createRadialGradient) {
      finishSteel(g, name, cv.width, cv.height);
      finishStock(g, name, cv.width, cv.height, im);
      fitOut(g, name, cv.width, cv.height);
    }
    if (materials.size > 128) materials.clear();
    materials.set(key, cv); releaseAlbedo(name); return cv;
  }

  // Tee the base painter into a denser art plate. The original canvas remains
  // the exact geometry/alpha/readback authority for lights, chunks and picking.
  // Only the final visible blit uses the denser plate; simulation units stay 12px.
  // `referenceSize.scale`, when given, IS the plate's scale (capped at 6): the station bake passes one scale for the
  // whole station so its chunks and the whole-station plate are cut from the same pixel grid (see cropBase).
  function detailContext(ctx, referenceSize = ctx.canvas) {
    if (!enabled()) return ctx;
    const source = ctx.canvas, scale = referenceSize.scale > 0 ? Math.min(6, referenceSize.scale)
      : Math.min(6, 4096 / Math.max(referenceSize.width, referenceSize.height));
    if (scale < 1.5) return ctx;
    const cv = document.createElement('canvas'); cv.width = Math.ceil(source.width * scale); cv.height = Math.ceil(source.height * scale);
    const g = cv.getContext('2d'), transform = ctx.getTransform();
    g.scale(scale, scale); g.transform(transform.a, transform.b, transform.c, transform.d, transform.e, transform.f);
    g.imageSmoothingEnabled = false;
    const paintObjects = new WeakMap(), bound = Object.create(null);
    let boxValid = false, cachedBox = null;
    const READONLY = { getImageData: 1, getTransform: 1, measureText: 1, isPointInPath: 1, isPointInStroke: 1, getContextAttributes: 1 };
    const TRANSFORM_KEY = { save: 1, restore: 1, translate: 1, scale: 1, rotate: 1, transform: 1 };
    plates.set(source, cv); plateScales.set(cv, scale);
    if (cv.addEventListener) cv.addEventListener('contextlost', () => plates.delete(source), { once: true });
    document.documentElement.dataset.textureResolution = String(scale);
    const proxy = new Proxy(ctx, {
      set(target, key, value) { target[key] = value; g[key] = paintObjects.get(value) || value; return true; },
      get(target, key) {
        if (typeof key === 'string' && bound[key]) return bound[key];
        const value = target[key]; if (typeof value !== 'function') return value;
        let fn;
        if (READONLY[key]) fn = value.bind(target);
        else if (key === 'fillRect') fn = (x, y, w, h) => {
          if (!boxValid) { cachedBox = canvasBox(target); boxValid = true; }
          if (cachedBox && !target.shadowBlur && misses(cachedBox, x, y, w, h)) return;
          platePyramids.delete(cv);
          target.fillRect(x, y, w, h);
          g.fillRect(x, y, w, h);
        };
        else if (key === 'drawImage') fn = (im, ...args) => {
          platePyramids.delete(cv);
          const result = target.drawImage(im, ...args), hi = plates.get(im);
          if (!hi) g.drawImage(im, ...args);
          else if (args.length === 2) g.drawImage(hi, ...args, im.width, im.height);
          else if (args.length === 4) g.drawImage(hi, ...args);
          else {
            const [sx, sy, sw, sh, ...dest] = args;
            g.drawImage(hi, sx * hi.width / im.width, sy * hi.height / im.height,
              sw * hi.width / im.width, sh * hi.height / im.height, ...dest);
          }
          return result;
        };
        else if (key === 'setTransform' || key === 'resetTransform') fn = (...args) => {
          boxValid = false;
          value.apply(target, args);
          const m = target.getTransform();
          g.setTransform(m.a * scale, m.b * scale, m.c * scale, m.d * scale, m.e * scale, m.f * scale);
        };
        else if (key === 'createLinearGradient' || key === 'createRadialGradient' || key === 'createPattern') fn = (...args) => {
          const a = target[key](...args), b = g[key](...args);
          if (a && b) {
            paintObjects.set(a, b);
            for (const method of ['addColorStop', 'setTransform']) if (typeof a[method] === 'function') {
              const original = a[method].bind(a);
              a[method] = (...params) => { b[method](...params); return original(...params); };
            }
          }
          return a;
        };
        else if (TRANSFORM_KEY[key]) fn = (...args) => { boxValid = false; const result = value.apply(target, args); g[key](...args); return result; };
        else fn = (...args) => { platePyramids.delete(cv); const result = value.apply(target, args); g[key](...args); return result; };
        if (typeof key === 'string') bound[key] = fn;
        return fn;
      }
    });
    detailTargets.set(proxy, { g, scale });
    return proxy;
  }
  // The world watchdog must inspect the plates actually displayed, not only
  // their native-resolution source. Return a snapshot; ownership stays here.
  function baseLayers(cv) {
    const hi = enabled() && plates.get(cv);
    return hi ? (platePyramids.get(hi) || [hi]).slice() : [];
  }
  function discardBaseLayer(cv, lost) {
    const hi = plates.get(cv);
    if (!hi) return;
    platePyramids.delete(hi);
    // A lost reduction can be rebuilt from the healthy high-resolution plate.
    // If that plate itself died, drawBase falls back to the intact native bake,
    // just as on contextlost. The next normal rebake restores authored detail.
    if (lost === hi) plates.delete(cv);
  }
  /* A CROP OF A BAKED PLATE (2026-10-13, Andrew: "a huge delay in build mode"). BUILD MODE cuts the live world's
     whole-station bake into its chunks instead of re-baking every one of them on the first edit. `dst` already holds
     src's pixels from (x, y); this gives it the matching dense plate, copied 1:1 from src's — never resampled — so the
     chunk draws exactly what the world drew there. Refused (false, nothing registered) unless the cut lands on whole
     plate pixels; the caller then bakes that chunk instead. True with nothing to do when src has no plate either. */
  function cropBase(src, dst, x, y) {
    const hi = enabled() && plates.get(src);
    if (!hi) return true;
    const scale = plateScales.get(hi), sx = x * scale, sy = y * scale;
    if (!(scale > 0) || !Number.isInteger(sx) || !Number.isInteger(sy)) return false;
    const cv = document.createElement('canvas'); cv.width = Math.ceil(dst.width * scale); cv.height = Math.ceil(dst.height * scale);
    const g = cv.getContext('2d'); g.imageSmoothingEnabled = false;
    g.drawImage(hi, sx, sy, cv.width, cv.height, 0, 0, cv.width, cv.height);
    plates.set(dst, cv); plateScales.set(cv, scale);
    if (cv.addEventListener) cv.addEventListener('contextlost', () => plates.delete(dst), { once: true });
    return true;
  }
  // ...and the way back: one plate for `dst` made of its pieces' plates, each copied 1:1 at (x, y) * scale. Refused (false,
  // nothing registered) unless every piece has a plate of one scale that lands on whole plate pixels; true with nothing to
  // do when no piece has a plate.
  function stitchBase(dst, pieces) {
    const plated = enabled() ? pieces.map(p => plates.get(p.cv)) : [];
    if (!plated.some(Boolean)) return true;
    if (!plated.every(Boolean)) return false;
    const scale = plateScales.get(plated[0]);
    if (!(scale > 0) || plated.some(hi => plateScales.get(hi) !== scale) || pieces.some(p => !Number.isInteger(p.x * scale) || !Number.isInteger(p.y * scale))) return false;
    const cv = document.createElement('canvas'); cv.width = Math.ceil(dst.width * scale); cv.height = Math.ceil(dst.height * scale);
    const g = cv.getContext('2d'); g.imageSmoothingEnabled = false;
    pieces.forEach((p, i) => g.drawImage(plated[i], p.x * scale, p.y * scale));
    plates.set(dst, cv); plateScales.set(cv, scale);
    if (cv.addEventListener) cv.addEventListener('contextlost', () => plates.delete(dst), { once: true });
    return true;
  }
  function drawBase(ctx, cv, x = 0, y = 0, moving = false) {
    const hi = enabled() && plates.get(cv);
    if (!hi) return false;
    let source=hi;
    if(projectionReview && ctx.getTransform){
      // Pre-filter the authored plate in bounded half-size steps. A direct
      // six-to-one sample makes rivets and cable ribs alias at overview zoom.
      // Each level keeps the same world rectangle and premultiplied alpha.
      const m=ctx.getTransform(), density=Math.max(Math.hypot(m.a,m.b),Math.hypot(m.c,m.d));
      // Keep the 0.75x plate at 1:1 to avoid shimmer. At dashboard zoom
      // (1.2x) the next level resolves the segmented bevels and door trim.
      // Prefilter only the baked environment; props, crew and lights retain detail.
      const distanceDetail=.67+.33*Math.max(0,Math.min(1,(density-1.4)/1.1));
      const target=Math.max(.25,density*distanceDetail), baseDensity=hi.width/cv.width;
      let chain=platePyramids.get(hi);
      if(!chain){chain=[hi];platePyramids.set(hi,chain);}
      let level=0;
      while(baseDensity/Math.pow(2,level+1)>=target && level<5){
        level++;
        if(!chain[level]){
          const previous=chain[level-1],small=document.createElement('canvas');
          small.width=Math.max(1,Math.ceil(previous.width/2));small.height=Math.max(1,Math.ceil(previous.height/2));
          const sg=small.getContext('2d');sg.imageSmoothingEnabled=true;sg.imageSmoothingQuality='high';
          sg.drawImage(previous,0,0,small.width,small.height);chain.push(small);
          if(small.addEventListener)small.addEventListener('contextlost',()=>platePyramids.delete(hi),{once:true});
        }
      }
      source=chain[level];
    }
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = moving ? 'low' : 'high';
    ctx.drawImage(source, x, y, cv.width, cv.height); ctx.restore(); return true;
  }

  function floor(ctx, X, Y, size, tx, ty, id = 'plate', base, opts) {
    if (!enabled()) return false;
    if (opts && opts.detail === 0) return false;
    const im = floorMaterials.includes(id) ? materialImage('floor-' + id, base, 1.25) : material(floorArtName(floorIds.includes(id) ? id : 'plate'), base);
    if (!im) return false;
    const period = 8;
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(im, mod(tx, period) * im.width / period, mod(ty, period) * im.height / period,
      im.width / period, im.height / period, X, Y, size, size);
    ctx.restore(); return true;
  }
  // Image-authored coping follows the native silhouette; phase is in world units.
  function crown(ctx, x, y, width, height, phase, vertical, base) {
    if (!enabled()) return false;
    const im=material('remaster/crown',base),length=vertical?height:width,depth=vertical?width:height;
    if(length<=0||depth<=0)return false;
    ctx.save();ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
    if(vertical)ctx.transform(0,1,1,0,x,y);else ctx.transform(1,0,0,1,x,y);
    for(let a=0;a<length;){const p=mod(phase+a,96),n=Math.min(length-a,96-p);
      ctx.drawImage(im,p/96*im.width,.13*im.height,n/96*im.width,.73*im.height,a,0,n,depth);a+=n;}
    // A broken bevel shares the material's phase across baked tile
    // boundaries. It stays attached to the wall, below fixtures and props.
    if(projectionReview && depth>=3){
      for(let a=0; a<length;){
        const p=mod(phase+a,24), run=Math.min(length-a,24-p);
        const start=Math.max(0,2-p), span=Math.min(run,23-p)-start;
        if(span>0){
          ctx.fillStyle='rgba(180,205,209,.56)';
          ctx.fillRect(a+start,depth*.23,span,.9);
          ctx.fillStyle='rgba(4,13,19,.6)';
          ctx.fillRect(a+start,depth*.23+.9,span,.6);
        }
        a+=run;
      }
    }
    ctx.restore();return true;
  }
  // Map the authored steel mullion down a splayed doorway reveal. Subpixel
  // slices retain the six-times wall bake resolution rather than pixel stairs.
  /* A DRAW THAT MISSES THE CANVAS IS NOT MADE (2026-10-14, the busy-station walk: a BUILD MODE chunk bake walked every
     doorway reveal and hull column within reach of its 384px square, and most of those slices land beside it). The rect,
     in the context's own units, that its canvas covers — its dense plate covers the same rect — one pixel wider all round;
     null under any transform but an axis-aligned positive one, which never skips. A slice wholly outside it paints
     nothing there, so it is not drawn (the painter's save/restore keeps its state unchanged either way). */
  function canvasBox(ctx) {
    const m = ctx.getTransform ? ctx.getTransform() : null, cv = ctx.canvas;
    if (!m || !cv || m.b !== 0 || m.c !== 0 || !(m.a > 0) || !(m.d > 0)) return null;
    return { x0: (-1 - m.e) / m.a, x1: (cv.width + 1 - m.e) / m.a, y0: (-1 - m.f) / m.d, y1: (cv.height + 1 - m.f) / m.d };
  }
  const misses = (box, x, y, w, h) => !!box && (x + w < box.x0 || x > box.x1 || y + h < box.y0 || y > box.y1);
  function doorReturn(ctx,edge,top,foot,reach,side,base,capH=0) {
    if(!enabled())return false;
    const im=material('remaster/walls/viewport',base),height=foot-top+1;
    if(height<=0)return false;
    ctx.save();ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
    const box=canvasBox(ctx);
    for(let i=0;i<height*6;i++) {
      const y=top+i/6,h=Math.min(1/6,foot+1-y);
      const t=Math.min(1,(y+h/2-top)/(foot-top));
      const w=1+reach*(1-t),x=side?edge-w:edge;
      if(misses(box,x,y,w,h))continue;
      ctx.drawImage(im,(side?.87:.03)*im.width,(.17+.58*(y-top)/height)*im.height,
        .10*im.width,.58*h/height*im.height,x,y,w,h);
      ctx.fillStyle=side?'rgba(0,0,0,0.13)':'rgba(0,0,0,0.27)';ctx.fillRect(x,y,w,h);
    }
    // Shear the steel edge along the jamb, keeping the opening clear.
    if(projectionReview && reach>0 && height>2) {
      const dir=side?-1:1;
      ctx.save();
      ctx.transform(1,0,-dir*reach/(foot-top),1,edge+dir*(reach+.5),top);
      ctx.fillStyle=side?'#849da7':'#aec2c1';
      ctx.fillRect(-.425,0,.85,foot-top);
      ctx.restore();
    }
    const cap=material('remaster/crown',base);
    for(let i=0;i<capH*6;i++) {
      const k=i/6,w=1+reach*(k+1/12)/capH,x=side?edge-w:edge;
      if(misses(box,x,top-capH+k,w,1/6))continue;
      ctx.drawImage(cap,.22*cap.width,(.13+.73*k/capH)*cap.height,
        .18*cap.width,.73/capH/6*cap.height,x,top-capH+k,w,1/6);
    }
    ctx.restore();return true;
  }
  // Four image slices surround the existing transparent sky opening. Never paint glass opaque.
  function viewportFrame(ctx,x,y,w,h,base) {
    if(!enabled())return false;
    const im=material('remaster/walls/viewport',base),sw=im.width,sh=im.height;
    ctx.save();ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
    ctx.drawImage(im,0,0,sw,.17*sh,x,y,w,3);
    ctx.drawImage(im,0,.75*sh,sw,.25*sh,x,y+h-6,w,6);
    ctx.drawImage(im,0,.17*sh,.15*sw,.58*sh,x,y+3,1,h-9);
    ctx.drawImage(im,.85*sw,.17*sh,.15*sw,.58*sh,x+w-.45,y+3,.45,h-9);
    ctx.restore();return true;
  }
  function wall(ctx, X, Y, width, height, tx, id = 'bulkhead', base, opts) {
    if (!enabled()) return false;
    if (id === 'viewport') return false; // glass and its authored frame have a separate painter
    if (opts && opts.detail === 0) return false;
    const im = wallImage(id, base);
    if (!im) return false;
    // One structural bay spans four game tiles. This matches the side/corner
    // face-strip period, so the same material wraps without an extra seam.
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(im, mod(tx, 4) * im.width / 4, 0, im.width / 4, im.height, X, Y, width, height);
    ctx.restore(); return true;
  }
  function wallImage(id, base) {
    if (id === 'viewport') return null;
    return wallMaterials.includes(id) ? materialImage('wall-' + id, base, 1.65) : material(wallArtName(wallIds.includes(id) ? id : 'bulkhead'), base);
  }
  function wallStrip(height, id = 'bulkhead', base, opts) {
    if (!enabled()) return null;
    if (id === 'viewport') return null;
    if (opts && opts.detail === 0) return null;
    const key = [height, id, base || '', opts && opts.detail,projectionReview?lighting.wallGain:1].join(':');
    if (wallStrips.has(key)) return wallStrips.get(key);
    const im = wallImage(id, base);
    if (!im) return null;
    const render = scale => {
      const cv = document.createElement('canvas'); cv.width = 48 * scale; cv.height = height * scale;
      const g = cv.getContext('2d', { willReadFrequently: true }); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.drawImage(im, 0, 0, cv.width, cv.height);
      return { d: g.getImageData(0, 0, cv.width, cv.height).data, w: cv.width, h: cv.height };
    };
    const strip = { ...render(1), x0: 0, hi: { ...render(6), scale: 6 } };
    if (wallStrips.size >= 64) wallStrips.delete(wallStrips.keys().next().value);
    wallStrips.set(key, strip); return strip;
  }
  let _wpCv = null, _wpCtx = null;
  function wallPatch(ctx, x, y, w, h, strip, map) {
    const target = enabled() && detailTargets.get(ctx);
    if (!target || !strip || !strip.hi) return;
    const { g, scale } = target, hi = strip.hi, stepInv = Math.ceil(scale), step = 1 / stepInv;
    // Chunk baking visits the whole station. Reject a patch wholly outside its
    // target before sampling thousands of texels which the canvas would clip.
    // Only the axis-aligned positive transform is culled; other transforms keep
    // the original painter and its sampling phase.
    const mtx = g.getTransform();
    if (mtx.b === 0 && mtx.c === 0 && mtx.a > 0 && mtx.d > 0 &&
        ((x + w) * mtx.a + mtx.e < -1 || x * mtx.a + mtx.e > g.canvas.width + 1 ||
         (y + h) * mtx.d + mtx.f < -1 || y * mtx.d + mtx.f > g.canvas.height + 1)) return;
    const pw = Math.ceil(w * stepInv - 1e-8), ph = Math.ceil(h * stepInv - 1e-8);
    if (pw <= 0 || ph <= 0) return;
    g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
    if (!_wpCv) { _wpCv = document.createElement('canvas'); _wpCtx = _wpCv.getContext('2d', { willReadFrequently: true }); }
    if (_wpCtx && typeof _wpCtx.createImageData === 'function' && typeof _wpCtx.putImageData === 'function' && typeof g.drawImage === 'function') {
      if (_wpCv.width < pw) _wpCv.width = pw;
      if (_wpCv.height < ph) _wpCv.height = ph;
      const img = _wpCtx.createImageData(pw, ph), out = img.data, d = hi.d, hiW = hi.w, hiH = hi.h - 1, hiS = hi.scale, sw = strip.w;
      const half = step / 2 - .5;
      for (let py = 0; py < ph; py++) {
        const syWorld = y + py * step + half;
        let oi = py * pw * 4;
        for (let px = 0; px < pw; px++) {
          const m = map(x + px * step + half, syWorld);
          const sx = Math.floor(mod(m.a + .5, sw) * hiS);
          const sy = Math.max(0, Math.min(hiH, Math.floor(m.d * hiS)));
          const i = (sy * hiW + sx) * 4;
          out[oi] = d[i]; out[oi + 1] = d[i + 1]; out[oi + 2] = d[i + 2]; out[oi + 3] = 255;
          oi += 4;
        }
      }
      _wpCtx.putImageData(img, 0, 0);
      g.imageSmoothingEnabled = false;
      g.drawImage(_wpCv, 0, 0, pw, ph, x, y, pw * step, ph * step);
    } else {
      for (let yy = y; yy < y + h - 1e-8; yy += step) for (let xx = x; xx < x + w - 1e-8; xx += step) {
        const m = map(xx + step / 2 - .5, yy + step / 2 - .5);
        const sx = Math.floor(mod(m.a + .5, strip.w) * hi.scale);
        const sy = Math.max(0, Math.min(hi.h - 1, Math.floor(m.d * hi.scale)));
        const i = (sy * hi.w + sx) * 4, d = hi.d;
        g.fillStyle = 'rgb(' + d[i] + ',' + d[i+1] + ',' + d[i+2] + ')';
        g.fillRect(xx, yy, Math.min(step, x + w - xx), Math.min(step, y + h - yy));
      }
    }
    g.restore();
  }
  function shellImage(id, base) {
    if (id === 'station') return material('remaster/shell', base);
    return materialImage('shell-' + id, base, 2.05);
  }
  function materialImage(name, base, exposure) {
    const tinted = /^#[0-9a-f]{6}$/i.test(base || ''), key = name + ':' + base;
    if (tinted && shellTints.has(key)) return shellTints.get(key);   // the tinted copy first (LAZY ART: no repaint of an evicted base)
    const im = images[name];
    if (!im || !tinted) {
      if (detailedArt && im) scratchArt.delete(name);
      return im;
    }
    // Preserve the saved paint hue. Normalize the authored relief to the palette's
    // exposure instead of multiplying an already-coloured brick or wood picture.
    const cv = document.createElement('canvas'); cv.width = 576; cv.height = Math.max(1, Math.round(576 * im.height / im.width));
    const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0, cv.width, cv.height);
    const pixels = g.getImageData(0, 0, cv.width, cv.height), d = pixels.data;
    let total = 0;
    for (let i = 0; i < d.length; i += 4) total += .299 * d[i] + .587 * d[i + 1] + .114 * d[i + 2];
    const mean = Math.max(1, total / (d.length / 4));
    const n = parseInt(base.slice(1), 16), rgb = [n >> 16 & 255, n >> 8 & 255, n & 255];
    const factor = name.startsWith('shell-') ? exposure : Math.min(exposure, 180 / Math.max(1, .299 * rgb[0] + .587 * rgb[1] + .114 * rgb[2]));
    for (let i = 0; i < d.length; i += 4) {
      const relief = (.299 * d[i] + .587 * d[i + 1] + .114 * d[i + 2]) / mean;
      for (let c = 0; c < 3; c++) d[i + c] = Math.min(220, rgb[c] * factor * relief);
      d[i + 3] = 255; // Surface opacity belongs to the geometry mask, never authored image alpha.
    }
    if(projectionReview && name==='floor-flightdeck' && d.length===cv.width*cv.height*4)millSurface(d,cv.width,cv.height);
    g.putImageData(pixels, 0, 0);
    if (projectionReview) fitOut(g, name, cv.width, cv.height);
    if (shellTints.size >= 24) shellTints.delete(shellTints.keys().next().value);
    shellTints.set(key, cv); releaseAlbedo(name); return cv;
  }
  function shell(ctx, width, height, vx, vy, topOf, material = 'station', base = null) {
    if (!enabled()) return false;
    const im = shellImage(material, base), period = 96;
    if (!im) return false;
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    // a hull layer is cut to the part of the skirt that survives its mask, but the veins walk every column of the chunk
    const box = canvasBox(ctx);
    // Sample each column relative to its actual contour top. The geometry's
    // alpha mask and exposure pass still clip and shade the resulting cladding.
    for (let x = 0; x < width; x++) {
      if (misses(box, x, 0, 1, height)) continue;
      const top = topOf && topOf[x] >= 0 ? topOf[x] : -vy;
      for (let y = 0; y < height;) {
        const sy = mod(y - top, period), h = Math.min(period - sy, height - y);
        if (!misses(box, x, y, 1, h)) ctx.drawImage(im, mod(vx + x, period) * im.width / period, sy * im.height / period,
          im.width / period, h * im.height / period, x, y, 1, h);
        y += h;
      }
      const shade = ctx.createLinearGradient(0, top, 0, top + 40);
      shade.addColorStop(0, 'rgba(0,0,0,0.12)'); shade.addColorStop(1, 'rgba(0,0,0,0.72)');
      ctx.fillStyle = shade; ctx.fillRect(x, 0, 1, height);
    }
    ctx.restore(); return true;
  }
  function shellPlate(ctx, x, y, width, height, material = 'station', base = null) {
    if (!enabled()) return false;
    const im = shellImage(material, base);
    if (!im) return false;
    ctx.save(); ctx.imageSmoothingEnabled = true;
    for (let yy = y; yy < y + height; yy += 96) for (let xx = x; xx < x + width; xx += 96) {
      const w = Math.min(96, x + width - xx), h = Math.min(96, y + height - yy);
      ctx.drawImage(im, 0, 0, im.width * w / 96, im.height * h / 96, xx, yy, w, h);
    }
    ctx.restore(); return true;
  }
  /* REDUCED PROP ART (2026-11-27, Andrew: "every prop looks fine but the consoles / desk / agent computer the main default
     one seems to stragely have this problem": its rims and lamps twitch while the camera glides).
     The pictures below (workstations, chairs, command furniture, the crate, casing grain) were drawn from their full
     ~1000 px sources onto the stage on every frame: the default 2x1 agent desk spreads 768 px of art over 26 world px, a
     9:1 reduction per frame at the usual zoom. Since engine 158 (WebView2/Edge; on Andrew's PC from Nov 24) the stage draws on Skia Graphite,
     where a reduction that steep reads a different few source texels each time the camera moves a fraction of a pixel,
     so a bright rim or lamp blinks. Measured on one seeded station with the same code: the 2x1 desk's camera-motion
     flicker was 0.28 on Edge 157 and 1.63 on Edge 158, while the remastered props (PropRemaster reduces each view once,
     DENSITY 6) stayed at 0.2-0.4. So these pictures are reduced ONCE per picture and drawn size, to ART_DENSITY px per
     world px, and a frame draws that at 6/zoom instead of 9:1. The reduction is an exact area average computed on the
     CPU, not a chain of GPU half steps: Graphite ignores imageSmoothingQuality (high, medium and low drew identically on
     Edge 158), and its 2:1 steps brightened a test lamp grid by 11%, so only the CPU gives every backend the same
     picture. The desk art is already read once for its glass (workstationScreen), so its reduction costs no extra GPU
     read; another picture is read once per drawn size. The dimmed glass copy and each screen-sweep frame are built from
     pixels in memory: those pixels are lent to the copy's first reduction and then let go, never held beside the copy
     (held, one occupied desk's 16 sweep frames kept ~28 MB more than 0.15.4 on Edge 158). ART_DENSITY is world.js MAXZ,
     so the closest zoom still meets a texel per device pixel; a context denser than that, or a source already within
     1.5x, draws the source as before.
     Reductions are derived art: restoreMaterials drops them with the pictures they came from, a lost one drops itself,
     and _dbgLoseMaterials wipes them with every other derived canvas. */
  const ART_DENSITY = 6, REDUCED_MAX = 256;
  const reduced = new Map();   // key -> reduced canvas, least recently drawn first
  // knownPixels: pixels this module holds anyway (the desk art, kept as its glass scan's `original`), read for every size;
  // oncePixels: pixels a canvas was just filled from (the glass copy, a sweep frame), used by its first reduction, then dropped
  const artIds = new WeakMap(), knownPixels = new WeakMap(), oncePixels = new WeakMap(), unreadable = new WeakSet();
  let nextArtId = 1;
  // how much of output cell k ([start + k*step, start + (k+1)*step)) each source cell 0..limit-1 covers, normalised per cell
  function coverage(start, step, n, limit) {
    const cells = new Array(n);
    for (let k = 0; k < n; k++) {
      const a = start + k * step, b = a + step, idx = [], wt = [];
      let sum = 0;
      for (let i = Math.max(0, Math.floor(a)); i < Math.min(limit, Math.ceil(b)); i++) {
        const w = Math.min(b, i + 1) - Math.max(a, i);
        if (w > 0) { idx.push(i); wt.push(w); sum += w; }
      }
      for (let i = 0; i < wt.length; i++) wt[i] /= sum || 1;
      cells[k] = { idx, wt };
    }
    return cells;
  }
  // (sx,sy,sw,sh) of pixels px (ImageData-like) as a tw x th canvas: each output pixel the coverage-weighted mean of the
  // source pixels under it, averaged in premultiplied alpha so transparent edges keep their colour
  function reduce(px, sx, sy, sw, sh, tw, th) {
    const W = px.width, H = px.height, d = px.data, cols = coverage(sx, sw / tw, tw, W), rows = coverage(sy, sh / th, th, H);
    const r0 = Math.max(0, Math.floor(sy)), r1 = Math.min(H, Math.ceil(sy + sh)), band = new Float32Array(Math.max(0, r1 - r0) * tw * 4);
    for (let y = r0; y < r1; y++) {
      const row = y * W * 4, out = (y - r0) * tw * 4;
      for (let k = 0; k < tw; k++) {
        const { idx, wt } = cols[k];
        let r = 0, g = 0, b = 0, a = 0;
        for (let t = 0; t < idx.length; t++) { const i = row + idx[t] * 4, al = d[i + 3] * wt[t]; r += d[i] * al; g += d[i + 1] * al; b += d[i + 2] * al; a += al; }
        const o = out + k * 4; band[o] = r; band[o + 1] = g; band[o + 2] = b; band[o + 3] = a;
      }
    }
    const cv = document.createElement('canvas'); cv.width = tw; cv.height = th;
    const g = cv.getContext('2d');
    if (!g || !g.createImageData || !g.putImageData) return null;
    const image = g.createImageData(tw, th), o8 = image.data;
    for (let j = 0; j < th; j++) {
      const { idx, wt } = rows[j];
      for (let k = 0; k < tw; k++) {
        let r = 0, gg = 0, b = 0, a = 0;
        for (let t = 0; t < idx.length; t++) { const i = ((idx[t] - r0) * tw + k) * 4, w = wt[t]; r += band[i] * w; gg += band[i + 1] * w; b += band[i + 2] * w; a += band[i + 3] * w; }
        const o = (j * tw + k) * 4;
        if (a > 0) { o8[o] = r / a; o8[o + 1] = gg / a; o8[o + 2] = b / a; o8[o + 3] = a; }
      }
    }
    g.putImageData(image, 0, 0);
    return cv;
  }
  // the source pixels under (sx,sy,sw,sh): pixels this module already holds (the desk art it scanned for glass, the glass and
  // sweep copies it built), else one read of that rect of the source canvas; null when the source cannot be read
  function pixelsFor(im, sx, sy, sw, sh) {
    const known = knownPixels.get(im) || oncePixels.get(im);
    if (known) { oncePixels.delete(im); return { px: known, ox: 0, oy: 0 }; }
    if (unreadable.has(im) || !im.getContext) return null;
    const x0 = Math.max(0, Math.floor(sx)), y0 = Math.max(0, Math.floor(sy));
    const x1 = Math.min(im.width, Math.ceil(sx + sw)), y1 = Math.min(im.height, Math.ceil(sy + sh));
    try {
      const g = im.getContext('2d'), px = g && g.getImageData && x1 > x0 && y1 > y0 ? g.getImageData(x0, y0, x1 - x0, y1 - y0) : null;
      if (px) return { px, ox: x0, oy: y0 };
    } catch (_) {}
    return null;
  }
  // The picture to draw for (sx,sy,sw,sh) of `im` landing on a dw x dh world rect: a reduction, or null for the source itself.
  function artFor(ctx, im, sx, sy, sw, sh, dw, dh) {
    if (!im || !(sw > 0) || !(sh > 0) || !(dw > 0) || !(dh > 0) || unreadable.has(im)) return null;
    const m = ctx && ctx.getTransform ? ctx.getTransform() : null;
    if (m && Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d)) > ART_DENSITY * 1.001) return null;
    const tw = Math.max(1, Math.round(dw * ART_DENSITY)), th = Math.max(1, Math.round(dh * ART_DENSITY));
    if (sw <= tw * 1.5 && sh <= th * 1.5) return null;
    let id = artIds.get(im);
    if (!id) { id = nextArtId++; artIds.set(im, id); }
    const key = id + ':' + sx + ',' + sy + ',' + sw + ',' + sh + ':' + tw + 'x' + th;
    let cv = reduced.get(key);
    if (cv) { reduced.delete(key); reduced.set(key, cv); return cv; }
    try {
      const src = typeof document !== 'undefined' ? pixelsFor(im, sx, sy, sw, sh) : null;
      cv = src ? reduce(src.px, sx - src.ox, sy - src.oy, sw, sh, tw, th) : null;
    } catch (_) { cv = null; }
    // a source that cannot be read or reduced draws itself, as before, and is never retried (a repaint is a new source)
    if (!cv) { unreadable.add(im); return null; }
    reduced.set(key, cv);
    while (reduced.size > REDUCED_MAX) reduced.delete(reduced.keys().next().value);
    if (cv.addEventListener) cv.addEventListener('contextlost', () => { if (reduced.get(key) === cv) reduced.delete(key); }, { once: true });
    return cv;
  }
  // A whole picture onto (x,y,w,h), through its reduction when it has one.
  function drawArt(ctx, im, x, y, w, h) {
    ctx.drawImage(artFor(ctx, im, 0, 0, im.width, im.height, w, h) || im, x, y, w, h);
  }
  // Fine authored grain sits inside native casing faces, beneath their hardware.
  // It never paints lights, text, upholstery or the prop's external silhouette.
  function propPanel(ctx, x, y, w, h, base) {
    if (!enabled() || w < 4 || h < 2) return false;
    const im = material('remaster/floors/plate', base);
    ctx.save(); ctx.globalAlpha *= .34; ctx.imageSmoothingEnabled = true;
    const sx = im.width * .035, sy = im.height * .035, sw = im.width * .18, sh = im.height * .18, small = artFor(ctx, im, sx, sy, sw, sh, w, h);
    if (small) ctx.drawImage(small, x, y, w, h);
    else ctx.drawImage(im, sx, sy, sw, sh, x, y, w, h);
    ctx.restore(); return true;
  }
  function workstationFit(x, y, w, h, facing, secondary=false,role="") {
    const compact = Math.max(w, h) < 30, side = facing === 'e';
    const name = side ? 'remaster/workstation-e' : facing === 'n'
      ? 'remaster/workstation' + (compact ? '-compact' : '') + '-n'
      : compact ? 'workstation-compact' : 'workstation';
    const alt=detailedArt && name==='workstation-compact' && originals[name] && (role || (secondary?'other':''));
    if(alt&&!fittedDesks.has(alt))fittedDesks.set(alt,paintOriginal(name,originals[name],alt==='other'||alt==='bridge',role));
    const im=alt?fittedDesks.get(alt):images[name];
    // The side cabinet occupies 75% of the source silhouette width. Its monitor
    // overhang is real height above the walkable footprint, not a wider base.
    // The broad rear crown also overhangs its cabinet; keep the same standing height.
    const cabinetFraction = side ? .75 : facing === 'n' && !compact ? .92 : 1;
    const scale = Math.min((w + 2) / (im.width * cabinetFraction), (h + 11.5) / im.height);
    const dw = im.width * scale, dh = im.height * scale;
    return { name:alt||name, im, x: x + (w - dw) / 2, y: y + h - dh, w: dw, h: dh };
  }
  // A screen's authored cyan phosphor is the only mutable part of its raster.
  // Keep the bezel, brass controls, silhouette and camera projection untouched.
  // Three front/side sources are cached once; rear views have no visible glass.
  const workstationScreens = new Map();
  function workstationScreen(fit) {
    if (workstationScreens.has(fit.name)) return workstationScreens.get(fit.name);
    const im = fit.im, g = im.getContext('2d');
    if (!g || !g.getImageData) return null;
    const data = g.getImageData(0, 0, im.width, im.height);
    knownPixels.set(im, data);   // REDUCED PROP ART: the desk's reduction reads these, not the canvas again
    const off = document.createElement('canvas'); off.width = im.width; off.height = im.height;
    const og = off.getContext('2d');
    // Canvas-less consumers retain the image path; native/browser renderers own pixels.
    if (!og || !og.putImageData || !og.createImageData) return null;
    const original = data.data, dim = og.createImageData(im.width, im.height);
    dim.data.set(original);
    let x0 = im.width, y0 = im.height, x1 = -1, y1 = -1;
    for (let i = 0; i < original.length; i += 4) {
      const r = original[i], cyan = Math.min(original[i+1], original[i+2]) - r;
      if (original[i+3] < 200 || cyan < 8 || r > Math.min(original[i+1], original[i+2]) * .8) continue;
      // Dark smoked glass retains a faint etched diagram, never an emissive CRT.
      dim.data[i] = Math.min(12, r * .2 + 3);
      dim.data[i+1] = Math.min(20, original[i+1] * .055 + 7);
      dim.data[i+2] = Math.min(22, original[i+2] * .06 + 8);
      const pixel = i / 4, x = pixel % im.width, y = Math.floor(pixel / im.width);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    og.putImageData(dim, 0, 0);
    if(detailedArt && !fit.name.endsWith('-e')){
      panelKit(og,fit.name==='workstation'?'wide':'compact','s',0,0,im.width,im.height,true);
      knownPixels.set(off,og.getImageData(0,0,im.width,im.height));
    }else oncePixels.set(off,dim);
    const value = { off, x: x0, y: y0, w: x1-x0+1, h: y1-y0+1, frames: new Map(), original };
    workstationScreens.set(fit.name, value); return value;
  }
  function workstationSweep(screen, fit, phase) {
    if (screen.frames.has(phase)) return screen.frames.get(phase);
    const cv = document.createElement('canvas'); cv.width = screen.w; cv.height = screen.h;
    const g = cv.getContext('2d'), patch = g.createImageData(cv.width, cv.height), d = patch.data;
    for (let y = 0; y < screen.h; y++) for (let x = 0; x < screen.w; x++) {
      const source = ((screen.y+y)*fit.im.width+screen.x+x)*4, r = screen.original[source];
      const cyan = Math.min(screen.original[source+1], screen.original[source+2]) - r;
      if (screen.original[source+3] < 200 || cyan < 8 || r > Math.min(screen.original[source+1], screen.original[source+2]) * .8) continue;
      // The beam crosses only existing phosphor, so even the steep side view
      // stays in its exact screen plane. No invented work counters or code logs.
      const position = y / Math.max(1, screen.h-1);
      const distance = Math.abs(position - phase / 15);
      const beam = Math.max(0, 1 - distance / .2);
      const i = (y*screen.w+x)*4;
      d[i]=115; d[i+1]=235; d[i+2]=244; d[i+3]=Math.round(Math.min(1,cyan/100)*beam*125);
    }
    g.putImageData(patch,0,0); oncePixels.set(cv,patch); screen.frames.set(phase,cv); return cv;
  }
  /* STILL READOUT (world.js STILL VERDICT, 2026-10-21): when the last workstation drawn next changes on the clock, read by
     PropSprites (workstationNext): the occupied screen's sweep steps every 175 ms, so its next phase edge is due; a vacant,
     north-facing or frozen (still) one is its static plate (Infinity). Allocation-free. */
  let wsChangeAt = Infinity;
  function workstation(ctx, x, y, w, h, facing = 's', state) {
    wsChangeAt = Infinity;
    if (!enabled()) return false;
    const fit = workstationFit(x, y, w, h, facing,state?.kitB,state?.panelRole);
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    const occupied = state ? (typeof state.occupied === 'boolean' ? state.occupied : !!state.work) : true;
    const screen = facing === 'n' ? null : workstationScreen(fit);
    drawArt(ctx, !occupied && screen ? screen.off : fit.im, fit.x, fit.y, fit.w, fit.h);   // REDUCED PROP ART
    if (state && occupied && screen && screen.w > 0 && screen.h > 0 && !(state && state.still)) {
      const phase = Math.floor((Math.max(0, Number(state && state.now) || 0) % 2800) / 175);
      const t = Math.max(0, Number(state && state.now) || 0); wsChangeAt = t > 0 ? (Math.floor(t / 175) + 1) * 175 : Infinity;
      const patch = workstationSweep(screen, fit, phase);
      if(detailedArt && facing==='s')driveTick(ctx,state,phase,fit.x,fit.y,fit.w,fit.h);
      ctx.globalCompositeOperation = 'source-atop';
      ctx.globalAlpha *= state && state.work ? .8 + .2*Math.min(1, Math.max(0, state.heat || 0)) : .65;
      drawArt(ctx, patch, fit.x + screen.x / fit.im.width * fit.w, fit.y + screen.y / fit.im.height * fit.h,
        screen.w / fit.im.width * fit.w, screen.h / fit.im.height * fit.h);
    }
    ctx.restore(); return true;
  }
  function workstationEmitter(x, y, w, h, facing = 's') {
    if (!enabled() || facing === 'n') return null;
    const fit = workstationFit(x, y, w, h, facing);
    if (!emitters.has(fit.name)) {
      const d = fit.im.getContext('2d').getImageData(0, 0, fit.im.width, fit.im.height).data;
      let sx = 0, sy = 0, weight = 0;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i+1], b = d[i+2];
        if (d[i+3] < 200 || g < 70 || b < 70 || r > Math.min(g, b) * .55) continue;
        const wt = Math.min(g, b) - r, pixel = i / 4;
        sx += (pixel % fit.im.width + .5) * wt; sy += (Math.floor(pixel / fit.im.width) + .5) * wt; weight += wt;
      }
      emitters.set(fit.name, weight ? { x: sx / weight / fit.im.width, y: sy / weight / fit.im.height } : null);
    }
    const p = emitters.get(fit.name); return p ? { x: fit.x + fit.w * p.x, y: fit.y + fit.h * p.y } : null;
  }
  function chair(ctx, x, y, w, h, facing = 's') {
    if (!enabled()) return false;
    const im = images['chair-' + facing], scale = Math.min(w / im.width, (h + 4) / im.height);
    const dw = im.width * scale, dh = im.height * scale;
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    drawArt(ctx, im, x + (w - dw) / 2, y + h - dh, dw, dh);
    ctx.restore(); return true;
  }
  // Larger command furniture has real catalog footprints. Its transparent
  // artwork is contained within that width and anchored to the floor line,
  // just like the desk; no baked room, floor, or decorative cast shadow.
  function furniture(ctx, name, x, y, w, h) {
    if (!enabled() || !images[name]) return false;
    if (name === 'deck-perimeter') {
      // Floor paint follows the actual decal rectangle, including quarter turns.
      // Its transparent middle preserves the deck texture and allows furnishings.
      ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      drawArt(ctx, images[name], x, y, w, h); ctx.restore(); return true;
    }
    const im = images[name], rise = name === 'console-bank' ? 30 : 12;
    const scale = Math.min(w / im.width, (h + rise) / im.height);
    const dw = im.width * scale, dh = im.height * scale;
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    drawArt(ctx, im, x + (w - dw) / 2, y + h - dh, dw, dh);
    ctx.restore(); return true;
  }
  // One-prop review only. Its original 2x1 placement rectangle and ground line
  // remain authoritative; source aspect is never stretched to fill that rectangle.
  function crate(ctx, x, y, w, h) {
    if (!enabled() || !images['calibration/crate']) return false;
    const im = images['calibration/crate'];
    const scale = Math.min((w + 2) / im.width, (h + 10) / im.height);
    const dw = im.width * scale, dh = im.height * scale;
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    drawArt(ctx, im, x + (w - dw) / 2, y + h - dh, dw, dh);
    ctx.restore(); return true;
  }
  return Object.freeze({ ready, enabled, isRemaster, lighting, detailContext, cropBase, stitchBase, baseLayers, discardBaseLayer, restoreMaterials, _dbgLoseMaterials, ensureStation, missingReads: () => missingReads,
    _dbgArtTouch: name => !!images[name],   // probes/tests: draw-side read of one material (LAZY ART paints it here)
    drawBase, floor, wall, wallStrip, wallPatch, crown, doorReturn, viewportFrame, shell, shellPlate, propPanel, workstation, workstationEmitter, panelKit, driveTick, chair, crate,
    furniture, workstationNext: () => wsChangeAt, supportsWall: id => enabled() && (wallIds.includes(id)||wallMaterials.includes(id)),
    status: () => ({ requested, loaded, failed: failed.slice(), assets: Object.keys(lazyArt ? originals : images), catalogCount: allNames.length, lazyArt, lazyFetch, artHeld: Object.keys(images).length, artPainted: artStats.painted, artEvicted: artStats.evicted,
      artReduced: reduced.size }) });
})();
if (typeof module !== 'undefined' && module.exports) module.exports = IndustrialTextures;
