/* Permanent Build screenshots. Reuse the parity test's software Chromium and
   localhost asset server. Compare small patches as well as the full image so
   a single new doorway post cannot hide in the average of a whole room.
   To review intentional changes, run node test/stationbake.plate-parity.test.mjs
   and inspect the actual PNGs printed on failure before copying any fixture. */
import { readFileSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadImage, createCanvas } from '@napi-rs/canvas';
import { evalJS } from '../../scripts/lib/cdp.mjs';

async function paint() {
  // Real art and geometry, with no UI fonts, agents or moving clock in frame.
  for (const file of ['approved-sheet-effects','projection-prop-effects','propremaster','authored-surface-mounts',
    'propsprites-work','propsprites-furniture','propsprites-decor','propsprites-rooms','propsprites',
    'propanchor','hullfittings','meridian-plate','worldlight','worldrenderer']) {
    await new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = 'app/' + file + '.js'; s.onload = ok; s.onerror = () => fail(Error(file)); document.body.append(s);
    });
  }
  const get = async file => (await fetch('assets/' + file + '.json')).json();
  const [works, styles] = await Promise.all([get('meridian-works.starnet-build'), get('station-styles'),
    PropRemaster.ready, ...HullFittings.sheets.map((_, i) => HullFittings.art(i).decode())]);
  WorldModel.setPropRules(t => PropSprites.spec(t));
  const cv = document.createElement('canvas'), ctx = cv.getContext('2d');
  cv.width = 1152; cv.height = 480;
  document.body.style.cssText = 'margin:0;overflow:hidden'; document.body.replaceChildren(cv);
  const labels = [];
  async function tile(i, label, st, cx, cy, scale) {
    const G = st.projectGeometry(), baked = StationBake.bake(G);
    const props = G.props.map(p => ({...p, mount: st.mountOf(p)}));
    await PropRemaster.ensureProps(props);
    const x = 192 - (cx - G.origin.tx) * G.TILE * scale;
    const y = 120 - (cy - G.origin.ty) * G.TILE * scale;
    ctx.save(); ctx.translate(i % 3 * 384, Math.floor(i / 3) * 240);
    ctx.beginPath(); ctx.rect(0,0,384,240); ctx.clip();
    ctx.fillStyle = '#090f19'; ctx.fillRect(0,0,384,240);
    ctx.translate(x,y); ctx.scale(scale,scale);
    HullFittings.draw(ctx,G,scale,x,y,384,240);
    StationBake.drawBase(ctx,baked,0,0);
    MeridianPlate.floor(ctx,G,null,scale);
    PropSprites.setCtx(ctx); PropSprites.setNow(0); PropSprites.setSurfaceLayout(props,G);
    // Match Build's propDrawOrder: a rug must never hide the furnishings.
    const order = p => {
      const rule = PropSprites.spec(p.t);
      if (rule?.flat || rule?.recessed) return -1e6;
      const mount = PropSprites.surfacePlacement(p);
      return mount?.authored && Number.isFinite(mount.sortY) ? mount.sortY / G.TILE
        : p.y + (p.h || 1) + (p.mount ? .5 : 0);
    };
    props.sort((a,b) => order(a)-order(b));
    for (const p of props) PropSprites.drawShadow(p,p.mount);
    for (const p of props) PropSprites.draw(p,true,{still:true});
    // Exercise Build's spatial compositor with static prop emissions.
    // The empty layouts above have only their built-in ceiling light.
    const lights = [];
    for (const p of props) {
      const l = PropSprites.lightOf(p,true,true);
      if (l) lights.push({...l,originX:(p.x+p.w/2)*G.TILE,originY:(p.y+p.h/2)*G.TILE});
    }
    const renderer = WorldRenderer.create();
    renderer.begin({geo:G,cache:baked,scale,now:1000,reducedMotion:true});
    if (!renderer.drawLight(ctx,lights,{ambient:StationBake.LIGHT.ambient,emission:.9})) {
      throw Error('WorldLight unavailable for '+label);
    }
    renderer.dispose();
    ctx.restore();
    labels.push(label);
  }
  const rect = (x1,y1,x2,y2) => ({x1,y1,x2,y2});
  const must = r => { if (!r.ok) throw Error(JSON.stringify(r)); };
  const shared = WorldModel.create();
  for (const [a,b] of [[18,21],[22,29]]) must(shared.addRoom({kind:'hab',rect:rect(a,0,b,9)}));
  must(shared.placeHallway({rect:rect(11,-3,56,-1)}));
  await tile(0,'shared wall',shared,20,-1.5,2.5);
  const cross = WorldModel.create();
  must(cross.placeHallway({rect:rect(7,-1,8,-1)}));
  must(cross.placeHallway({rect:rect(0,-3,17,-2)}));
  await tile(1,'short T',cross,8,-1,2.5);
  const thin = WorldModel.create();
  must(thin.placeHallway({rect:rect(7,-6,7,-1)}));
  await tile(2,'single lane',thin,7.5,-1,3);
  const regular = WorldModel.create();
  must(regular.placeHallway({rect:rect(7,-6,10,-1)}));
  await tile(3,'framed entrance',regular,9,-1,2.5);
  const stepped = WorldModel.create();
  must(stepped.addRoom({kind:'hab',rects:[rect(25,0,38,5),rect(25,6,32,10)]}));
  await tile(4,'stepped hull',stepped,32,5,1);
  await tile(5,'observatory',WorldModel.deserialize(styles.find(s=>s.id==='the-annex').build.station),24,6.5,2);
  window.paintInteriors = async () => {
    labels.length = 0;
    // Extract each room from the shipped layout, keeping its mounts, floor,
    // orientation, cables and relative positions. Avoid baking the entire
    // 200-tile station six times just to look at a single corner.
    let i=0;
    for (const [name,x,y,z] of [['HOME',9,5,1.7],['FABRICATION',13,5,2.2],['LOUNGE',9,5,1.7],
      ['HELM',9,5,1.7],['GALLEY',9,5,1.7],['QUARTERS',9,5,1.7]]) {
      const doc=structuredClone(works.station), id=doc.order.find(k=>doc.rooms[k].name===name);
      const room=doc.rooms[id], r=room.rects[0];
      doc.props=doc.props.filter(p=>p.x>=r.x1&&p.x<=r.x2&&p.y>=r.y1&&p.y<=r.y2);
      doc.rooms={[id]:room}; doc.order=[id]; doc.meta.spawnRoomId=doc.meta.trunkRoomId=id;
      doc.belts={}; doc.edges=[]; doc.links=null;
      if (!doc.props.length) throw Error('missing props in '+name);
      await tile(i++,name,WorldModel.deserialize(doc),r.x1+x,r.y1+y,z);
    }
    return labels;
  };
  return labels;
}

async function pixels(png) {
  const image=await loadImage(png);
  if (image.width!==1152 || image.height!==480) throw Error('Unexpected Worldview screenshot dimensions');
  const ctx=createCanvas(1152,480).getContext('2d');
  ctx.drawImage(image,0,0);
  return ctx.getImageData(0,0,1152,480).data;
}

// The references were recorded on Windows. This page loads no UI font, so the letters stencilled on a floor (meridian-plate.js asks for VT323,
// then Consolas) come from whatever monospace font the computer has: on GitHub's Linux the word FABRICATION moves one 16 px square by 10.34
// while the whole picture moves by 0.04. Windows keeps the strict limit; the limit on the whole picture is the same everywhere.
const PATCH_LIMIT=process.platform==='win32'?7:12;

async function compare(reference,png,labels) {
  const [a,b]=await Promise.all([pixels(reference),pixels(png)]);
  let total=0, worst=0, at;
  for (let y=0;y<480;y+=16) for (let x=0;x<1152;x+=16) {
    let delta=0;
    for (let v=y;v<y+16;v++) for (let u=x;u<x+16;u++) {
      const k=(v*1152+u)*4;
      for (let c=k;c<k+3;c++) delta+=Math.abs(a[c]-b[c]);
    }
    total+=delta;
    if (delta>worst) { worst=delta; at=[labels[3*Math.floor(y/240)+Math.floor(x/384)],x%384,y%240]; }
  }
  const mean=total/(1152*480*3), patch=worst/(16*16*3);
  if (mean>0.7 || patch>PATCH_LIMIT) return 'mean '+mean.toFixed(2)+', largest patch '+patch.toFixed(2)+' at '+at;
}

export async function checkWorldview(cdp) {
  await cdp.send('Emulation.setDeviceMetricsOverride',{width:1152,height:480,deviceScaleFactor:1,mobile:false});
  const failures=[];
  let dir;
  for (const [name,src] of [['openings','('+paint.toString()+')()'],['interiors','window.paintInteriors()']]) {
    const labels=await evalJS(cdp,src);
    if (labels?.length!==6) throw Error('Worldview scene failed to render '+JSON.stringify(labels));
    await evalJS(cdp,'new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok(true))))');
    const png=Buffer.from((await cdp.send('Page.captureScreenshot',{format:'png'})).data,'base64');
    const path=fileURLToPath(new URL('../fixtures/worldview/'+name+'.png',import.meta.url));
    const error=existsSync(path)?await compare(readFileSync(path),png,labels):'missing reference';
    if (error) {
      dir ||= mkdtempSync(join(tmpdir(),'starnet-visual-diff-'));
      const actual=join(dir,name+'.png');
      writeFileSync(actual,png);
      failures.push(name+' '+error+'\n  expected '+path+'\n  actual '+actual);
    }
  }
  if (failures.length) throw Error(failures.join('\n'));
  console.log('Worldview screenshots: 12 scenes matched');
}
