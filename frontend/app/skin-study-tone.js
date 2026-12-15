/* Bounded display calibration for the opt-in study skins. Source PNGs, alpha,
 * feet, silhouettes and animation selection stay unchanged. Local lighting is
 * applied afterward by the existing sprite renderer. */
'use strict';
const SkinStudyTone=(()=>{
 const cached=new WeakMap();let builds=0;
 function pixel(r,g,b) {
  const l=.2126*r+.7152*g+.0722*b;
  // Protect the black outline; lift dark interior planes and roll off highlights.
  const lift=6*Math.min(1,l/24)*Math.pow(1-l/255,2);
  const roll=Math.max(0,l-150)*.16;
  const saturation=Math.max(r,g,b)-Math.min(r,g,b)>90?.92:1;
  return [r,g,b].map(c=>Math.max(0,Math.min(255,Math.round(l+(c-l)*saturation+lift-roll))));
 }
 function frame(source) {
  if(cached.has(source))return cached.get(source);
  try {
   if(!source?.width||source.width*source.height>262144)return source;
   const cv=document.createElement('canvas');cv.width=source.width;cv.height=source.height;
   const g=cv.getContext('2d');g.drawImage(source,0,0);
   const data=g.getImageData(0,0,cv.width,cv.height),d=data.data;
   for(let i=0;i<d.length;i+=4)if(d[i+3]){const rgb=pixel(d[i],d[i+1],d[i+2]);d[i]=rgb[0];d[i+1]=rgb[1];d[i+2]=rgb[2];}
   g.putImageData(data,0,0);cached.set(source,cv);builds++;
   cv.addEventListener?.('contextlost',()=>cached.delete(source),{once:true});return cv;
  }catch(_){return source;}
 }
 return {pixel,frame,stats:()=>({builds})};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=SkinStudyTone;

/* Deck rendering. Each action shares one lossless crop and its original
   coordinate system. Joint registration is independent of color masks, so
   articulated skins without alternate suits keep their authored materials. */
const DeckSuits = (() => {
  const enabled = typeof document !== 'undefined' && typeof DATA !== 'undefined' && !!DATA.SKINS;
  const x = 44, y = 26, width = 144 - 2*x, height = 144 - 2*y;
  const catalog = new Map();
  if (enabled && typeof DATA !== 'undefined') {
    for (const skin of Object.values(DATA.SKINS)) catalog.set(skin.set,skin);
  }
  // Column and row of each collar in the trimmed 56 x 92 art. The seated
  // quarters have their own registration, especially the two profile seats.
  const rigLandmarks={
    approved_android:{slim:true,standing:[28,27,27,26,28,26,28,26,27,27,29,26,27,27,26,26], sitting:[19,29,27,34,35,34,27,40]},
    approved_blank_blue:{slim:true,standing:[26,30,28,26,28,25,27,24,29,31,28,26,27,29,27,26], sitting:[15,32,27,40,36,38,28,33]},
    approved_blank_red:{slim:true,standing:[25,31,27,26,28,26,27,24,28,30,29,27,27,26,27,26], sitting:[17,30,28,39,36,34,28,31]},
    approved_blank_amber:{slim:true,standing:[25,30,29,26,28,26,28,26,30,29,27,27,28,26,28,27], sitting:[17,32,28,35,36,39,27,37]},
    approved_blank_green:{slim:true,standing:[25,31,28,25,27,25,26,27,29,31,28,27,27,26,28,25], sitting:[17,32,27,38,39,35,27,36]},
    approved_station_minion:{standing:[28,27,30,26,27,26,26,25,26,27,28,26,28,26,28,25], sitting:[19,37,27,27,37,33,27,40]},
    approved_astronaut:{standing:[27,27,25,28,28,27,30,28,28,27,27,24,28,28,27,25], sitting:[17,32,28,29,35,37,28,39]},
    approved_robot:{standing:[25,28,28,27,28,26,28,27,30,28,29,28,27,27,25,28], sitting:[19,36,27,27,36,31,27,33]},
    approved_alien:{standing:[26,32,28,28,27,28,27,29,28,32,28,30,28,30,27,31], sitting:[20,33,27,32,37,40,28,40]}
  };
  const suits = {
    // helmet and yoke, coverall, lower leg, reflective trim
    approved_astronaut: [
      [[222,218,198],[76,147,163],[63,91,106],[246,176,87]],
      [[234,139,66],[217,105,47],[159,76,45],[249,217,151]],
      [[219,180,106],[151,123,78],[96,100,83],[224,218,182]]
    ],
    // crown, chest plate, leg plate, shoulder caps
    approved_robot: [
      [[207,213,216],[129,160,183],[103,130,154],[223,174,110]],
      [[157,191,179],[79,142,132],[71,104,106],[219,213,171]],
      [[204,175,163],[167,100,87],[102,86,92],[245,181,106]]
    ],
    approved_alien: [[[161,189,116],[147,133,88],[91,99,83],[209,174,98]]]
  };
  // Use the saved roster swatch, never a role, activity, or random spawn order.
  function palette(set, color) {
    const c = typeof color === 'string' ? parseInt(color.slice(1),16) : 0, r = c >> 16 & 255, g = c >> 8 & 255, b = c & 255;
    if (set === 'approved_astronaut') return r > b ? (r - g > 74 ? 1 : 2) : 0;
    if (set === 'approved_robot') return r > g ? 2 : g - r > 12 && b - g < 14 ? 1 : 0;
    return 0;
  }
  const litHull = enabled;
  function grade(data, set, track, variant, top, scene=false) {
    const astr = set === 'approved_astronaut', mech = set === 'approved_robot';
    const back = track.includes('north'), side = /\.(east|west)$/.test(track);
    const suit = suits[set]?.[variant], d = data.data, width = data.width;
    // Keep the light falloff proportional for smaller masters.
    const unit = suit ? 1 : 76 / (catalog.get(set)?.sourceStandingHeight || 76);
    for (let p = 0; p < d.length; p += 4) {
      if (!d[p+3]) continue;
      const r = d[p], g = d[p+1], b = d[p+2], v = (r*54 + g*183 + b*19) / 256;
      const row = (Math.floor(p / (4*width)) - top)*unit, col = p/4 % width;
      if (!suit) {
        // Let the original pigments show through. Lift shadow detail gently,
        // compress bright whites under the CRT, and preserve dark outlines.
        const mid = Math.min(1,Math.max(0,(v-13)/42)) * Math.max(0,1-v/226);
        const roll = Math.max(0,v-175)*.14;
        const warm = Math.max(0,1-row/58);
        const chroma = .94 + .06*Math.max(0,1-Math.abs(r-b)/185);
        d[p]   = v + chroma*(r-v) + mid*(7+10*warm) - roll;
        d[p+1] = v + chroma*(g-v) + mid*(11+4*warm) - roll;
        d[p+2] = v + chroma*(b-v) + mid*(16-5*warm) - roll;
      } else {
        const crown = row < (astr ? 19 : mech ? 17 : 23), outside = Math.abs(col - width/2) >= 9;
        const panel = row >= 21 && row <= 25 && (outside || side);
        const trim = row >= 29 && row <= 31 && (outside || (side && !track.includes('.sit.')));
        const warm = Math.max(0,1 - row/49), lift = Math.min(1,v/35);
        let paint, k;
        // Keep rubber seals, rivets, the harness and the recessed suit joints.
        if (astr && r-g > 24 && g-b > 5) {
          paint = suit[trim ? 3 : crown || panel ? 0 : row > 45 ? 2 : 1];
          k = (v/143 + .12) * (trim ? 1.22 : 1);
        } else if (mech && v > 42 && Math.max(r,g,b)-Math.min(r,g,b)<44) {
          paint = suit[panel ? 3 : crown ? 0 : row > 44 ? 2 : 1];
          // Exposed shins, midriff and face stay common gunmetal.
          if ((row > 7 && row < 17 && !back) || (row > 33 && row < 42) || row > 58) paint = suits.approved_robot[0][2];
          k = v/173 + .07;
        } else if (!astr && !mech && !crown && v > 24 && g-b > 6 && g-r < 9 && !(row > 32 && (outside || side) && v > 76)) {
          paint = suit[panel ? 3 : row > 44 ? 2 : 1];
          k = v/88 + .12;
        }
        if (paint) {
          const shine = Math.max(0,k-1) * 50;
          d[p]   = paint[0]*k + shine + 9*warm;
          d[p+1] = paint[1]*k + shine + 5*warm;
          d[p+2] = paint[2]*k + shine + 7*(1-warm);
        } else if (astr && !back && row > 4 && row < 16 && v > 11 && Math.abs(r-b) < 25 &&
                   (!side || (track.endsWith('.east') ? col >= 31 : col < 25))) {
          // A pale band in the existing face glass, leaving the black gasket intact.
          const sky = row < 11 ? (row < 8 ? .60 : 1) : .14;
          d[p] = v*.78 + 8*sky; d[p+1] = v*1.09 + 63*sky; d[p+2] = v*1.22 + 79*sky;
        } else {
          // Lift the seams out of the scanlines. A warm key on top and cool
          // reflected deck light below match the station's steel and tungsten.
          const mid = lift * Math.max(0,1 - v/220);
          d[p] = r + (12 + 21*warm)*mid + 6;
          d[p+1] = g + (18 + 14*warm)*mid + 9;
          d[p+2] = b + (24 + 3*warm)*mid + 14;
        }
      }
      if(scene && d[p+3]>96) {
        const warm = Math.max(0,1-row/49);
        // A broad bounce from the deck on the suit planes. Narrow upward
        // edges catch the overhead key. Leave the outlines, visor and boot
        // soles dark. Use the original alpha, including between the limbs.
        const Y=(d[p]*54+d[p+1]*183+d[p+2]*19)/256;
        const over=p>=width*12 && d[p-width*12+3]<62;
        const shoulder=row<36 && col>=2 && d[p-8+3]<54;
        const rim=over && row<45 ? 47 : shoulder ? 23 : 0;
        const lo=Math.min(1,Math.max(0,(Y-28)/41)),hi=Math.min(1,Math.max(0,(239-Y)/70));
        const bounce=lo*hi*Math.max(0,1-row/107)*(suit ? 1 : .78);
        const key=(rim+23+warm*6)*bounce;
        d[p]+=key+(warm*5-3)*bounce;
        d[p+1]+=key+3*bounce;
        d[p+2]+=key+10*bounce*(1-warm);
      }
    }
    return data;
  }
  const tracks = new Map(), cropped = new WeakMap();
  const rigBox = { x,y,width,height,size:144 };
  let probe;
  function scan(frame, size) {
    if (!probe) probe = document.createElement('canvas').getContext('2d',{willReadFrequently:true});
    if (probe.canvas.width !== size || probe.canvas.height !== size) {
      probe.canvas.width = probe.canvas.height = size;
    }
    probe.clearRect(0,0,size,size);
    probe.drawImage(frame,0,0);
    return bounds(probe.getImageData(0,0,size,size));
  }
  function bounds(pixels) {
    const size = pixels.width, d = pixels.data;
    let left = size, right = -1, top = size, bottom = -1, sole = -1;
    for (let p=3; p<d.length; p+=4) if (d[p]) {
      const n = p>>2, col = n%size, row = Math.floor(n/size);
      left = Math.min(left,col); right = Math.max(right,col);
      if (top === size) top = row;
      bottom = row;
      if (d[p]>16) sole = row;
    }
    if (sole < 0) throw Error('Missing crew silhouette');
    return {pixels, left,right,top,bottom, pad:size-1-sole};
  }
  function fit(frames, size, rigged) {
    // Union all phases before trimming so that a walk tween has one origin.
    // Include faint alpha, plus a transparent gutter for filtering and rim light.
    let dx = size, dy = size;
    for (const f of frames) {
      dx = Math.min(dx,f.left,size-1-f.right);
      dy = Math.min(dy,f.top,size-1-f.bottom);
    }
    if (rigged) {
      if (size!==144 || dx<x || dy<y) throw Error('Crew art crosses joint map');
      return rigBox;
    }
    dx = Math.max(0,dx-3); dy = Math.max(0,dy-3);
    return {x:dx,y:dy,width:size-2*dx,height:size-2*dy,size};
  }
  function pixelsIn(frame, box) {
    const {x,y,width,height,size} = box, out = new ImageData(width,height), d = frame.pixels.data;
    for (let j=0; j<height; j++) {
      const from = ((y+j)*size+x)*4;
      out.data.set(d.subarray(from,from+width*4),j*width*4);
    }
    return out;
  }
  async function prepare(track, originals) {
    const set = track.split('.')[0], size = originals[0]?.width;
    if (!catalog.has(set) || !size || size>512 || typeof createImageBitmap !== 'function' ||
        originals.some(img=>img.width!==size || img.height!==size)) return originals;
    try {
      const frames = originals.map(img=>scan(img,size));
      const box = fit(frames,size,!!suits[set]);
      const count = suits[set]?.length || 1;
      const bank = await Promise.all(Array.from({length:count},(_,v)=>Promise.all(frames.map(async frame=>{
        const pixels = pixelsIn(frame,box);
        const img = await createImageBitmap(grade(pixels,set,track,v,frame.top-box.y,litHull));
        cropped.set(img,{box,pad:frame.pad});
        return img;
      }))));
      tracks.set(track,bank);
      return bank[0];
    } catch (_) {
      // Never mix a partial crop with full frames if the browser loses a context.
      tracks.delete(track);
      return originals;
    }
  }
  function resolve(track, set, color) {
    const bank = tracks.get(track);
    return bank && (bank.length===1 ? bank[0] : bank[palette(set,color)]);
  }
  function finishId(set, color) {
    return catalog.has(set) ? palette(set,color) : -1;
  }
  function portrait(ctx, set, variant, track=set+'.rot.south', closeUp=false) {
    const size = ctx.canvas.width;
    if (variant<0 || !catalog.has(set) || size!==ctx.canvas.height || size>512) return;
    // Read from the native master. A mapped visor has local column coordinates.
    const box = suits[set] ? rigBox : {x:0,y:0,width:size,height:size,size};
    if (size!==box.size) return;
    const master = ctx.getImageData(0,0,size,size);
    const frame = bounds(master);
    const data = suits[set] ? pixelsIn(frame,box) : master;
    // The small dossier wells don't need the transparent packing around the
    // master. Reserve a constant margin through a walk, guarded by actual alpha.
    let trim = 0;
    if (closeUp) {
      const safe = fit([frame],size,false);
      trim = Math.min(Math.floor(size*.15),safe.x,safe.y);
      ctx.canvas.width = ctx.canvas.height = size-2*trim;
    }
    ctx.putImageData(grade(data,set,track,variant,frame.top-box.y,litHull),box.x-trim,box.y-trim);
  }
  return { enabled, litHull, rigLandmarks, rigBox, prepare, resolve, finishId, portrait, skinForSet: set => catalog.get(set),
    geometry: img => cropped.get(img)?.box, trimmed: img => cropped.has(img), footPad: img => cropped.get(img)?.pad };
})();
