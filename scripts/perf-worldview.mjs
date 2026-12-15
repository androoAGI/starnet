// Windows visual workload. Run once per revision, alternating order on an idle machine.
// node scripts/perf-worldview.mjs --repo <clean local checkout> --out <report.json>
// Requires GPU Chromium and PowerShell 7 (or --shell <path>). Optional --headed, --shots.
// The old renderer and this one get the same projected station and synthetic
// world bodies. This does not start providers, model sessions or real jobs.
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CDP, connectCDP, evalJS, sleep, collectDiagnostics, capture } from './lib/cdp.mjs';
import { materializeSeedWorkspace, waitUp, waitDevReady } from './lib/seed.mjs';

const arg=(name,d)=>{const i=process.argv.indexOf('--'+name);return i<0?d:process.argv[i+1]};
const here=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const repo=resolve(arg('repo',here)), out=resolve(arg('out',join(tmpdir(),'worldview.json')));
const {bootSeededSidecar}=await import(pathToFileURL(join(repo,'scripts/lib/seed.mjs')).href);
const crew=Number(arg('crew',64)), seconds=Number(arg('seconds',20)), rows=Number(arg('rows',3));
const port=Number(arg('port',49695)), debugPort=port+100, url='http://127.0.0.1:'+port+'/';
if(process.platform!=='win32'||![crew,seconds,rows].every(Number.isInteger)||crew<2||crew>150||seconds<5||seconds>90||rows<1||rows>4)throw Error('Use Windows, 2–150 bodies, 5–90 seconds, and 1–4 rows.');
// Never attach to a browser or sidecar in a different session.
if(!Number.isInteger(port)||port<1024||debugPort>65535)throw Error('Invalid ports');
for(const free of [port,debugPort]){
  const s=createServer();
  s.listen(free,'127.0.0.1');
  await once(s,'listening');
  s.close();
  await once(s,'close');
}
const headed=process.argv.includes('--headed');
const pw=join(process.env.LOCALAPPDATA,'ms-playwright');
const chrome=[process.env.SKYNET_CHROME,join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  ...(existsSync(pw)?readdirSync(pw).filter(p=>/^chromium-\d+$/.test(p)).sort().reverse().map(p=>join(pw,p,'chrome-win64/chrome.exe')):[])].find(p=>p&&existsSync(p));
if(!chrome)throw Error('Set SKYNET_CHROME to a full Chromium executable');
function station(){
  const d=JSON.parse(readFileSync(join(here,'frontend/assets/meridian-works.starnet-build.json'))).station;
  // Repeat the north wing, joining the cross-corridors through the four
  // free columns between Galley and Quarters. No props are placed on joins.
  const wings=d.order.filter(id=>d.rooms[id].rects[0].x1!==7&&d.rooms[id].rects[0].y1<0);
  const stock=d.props.filter(p=>p.y<0);
  function room(base,rects,k){
    const id='r'+d._nid++;
    d.rooms[id]={...base,rects,id,name:base.name+' '+k};d.order.push(id);
  }
  for(let k=1;k<rows;k++){
    const y=22*k;
    for(const id of wings){
      const base=d.rooms[id];
      room(base,base.rects.map(r=>({...r,y1:r.y1-y,y2:r.y2-y})),k);
    }
    room(d.rooms.r10,[{x1:7,y1:-4-y,x2:10,y2:14-y}],k);
    for(const p of stock)d.props.push({...p,id:'p'+d._nid++,y:p.y-y});
  }
  return d;
}
function populate(n){
  const S=App.station(),g=S.projectGeometry(),tiles=[];
  World.setCinecamIdle(1e9);
  for(let y=0;y<g.ROWS;y++)for(let x=0;x<g.COLS;x++){
    const id=g.zoneGrid[g.idx(x,y)];
    if(id&&!g.isCorridor(id)&&g.walkable(x,y))tiles.push(g.footPoint(x,y));
  }
  const existing=World.bodies().filter(b=>b&&!b.unplaced).length;
  for(let i=existing;i<n;i++){
    const id='probe'+i;
    World.spawnAgent({id,name:'PROBE '+i,color:'#77ffdd'});
    const t=tiles[Math.floor((i+.5)*tiles.length/n)];
    if(!World._dbgTeleport(id,t.x,t.y))throw Error('Crew spawn '+i);
  }
  return {placed:World.bodies().filter(b=>b&&!b.unplaced).length,props:S.props().length,rooms:g.ROOM_IDS.length,
    width:g.W,height:g.H,home:S.spawnRoomId(),backdrop:SpaceBG.getBackdrop()};
}
function observe(){
  const b=World.bodies().filter(b=>b&&!b.unplaced),pace=World.renderPace();
  return {placed:b.length,moving:b.filter(x=>x.moving).length,seated:b.filter(x=>x.seated).length,
    pace:pace.mode,still:pace.stillFrames,focused:document.hasFocus(),visible:document.visibilityState==='visible'};
}
function sampleTree(pids,start){
  const args=['-NoProfile','-NonInteractive','-File',join(here,'scripts/perf/app-footprint.ps1'),
    '-RootPid',pids.join(','),'-Seconds',String(seconds),'-Interval','1','-StartAtMs',String(start),'-NoIdentity','-Compress'];
  return new Promise((accept,reject)=>{
    const p=spawn(arg('shell','pwsh.exe'),args,{windowsHide:true,stdio:['ignore','pipe','pipe']});
    let out='',err='';p.stdout.on('data',s=>out+=s);p.stderr.on('data',s=>err+=s);
    p.on('error',reject);
    p.on('close',code=>{
      try{
        if(code)throw Error(err.slice(0,450));
        const w=JSON.parse(out.trim()).windows[0];
        const {total,counterSamples,counterError,preflight,wallS,startedAtMs}=w;
        const sharedMB=w.processes.reduce((sum,p)=>sum+(p.gpuSharedMB||0),0);
        accept({total,sharedMB,counterSamples,counterError,preflight,wallS,offsetMs:startedAtMs-start});
      }catch(e){reject(e)}
    });
  });
}
function summarize({samples,renderFaults,props,scale,canvas,crtBackend},elapsed){
  if(!samples.length||samples.length===3600||renderFaults)throw Error('Bad sample count '+samples.length+', faults '+renderFaults);
  const values=samples.map(s=>s.ms).sort((a,b)=>a-b),n=values.length;
  const parts={};
  for(const s of samples)for(const [name,v] of Object.entries(s.parts||{}))parts[name]=(parts[name]||0)+v/n;
  return {frames:n,drawsPerSecond:n*1000/elapsed,drawMedianMs:values[Math.floor(n/2)],drawP95Ms:values[Math.ceil(n*.95)-1],
    drawMeanMs:values.reduce((a,b)=>a+b,0)/n,parts,renderFaults,props,scale,canvas,crtBackend};
}
const doc=station();
const git=(...a)=>execFileSync('git',a,{cwd:repo,encoding:'utf8',windowsHide:true}).trim();
const result={headed,revision:git('rev-parse','HEAD'),dirty:!!git('status','--porcelain','--','frontend','sidecar','shared'),seconds,rows,crew,views:[]};
const dir=mkdtempSync(join(tmpdir(),'starnet-worldview-'));
const profile=join(dir,'chrome'), scratch=join(dir,'station');
let app,proc,cdp,browser;
try{
  materializeSeedWorkspace(scratch);
  const save=join(scratch,'agent.save.json'),state=JSON.parse(readFileSync(save));
  state.doc.station=doc;writeFileSync(save,JSON.stringify(state));
  app=bootSeededSidecar({port,scratchDir:scratch,fullAccess:false,env:{HOME:dir,USERPROFILE:dir,APPDATA:dir,LOCALAPPDATA:dir,XDG_DATA_HOME:dir}});
  if(!await waitUp(url)||app.exitCode!=null)throw Error('Seeded sidecar unavailable');
  proc=spawn(chrome,[...(headed?[]:['--headless=new']),'--enable-gpu','--use-angle=d3d11','--no-first-run','--no-default-browser-check',
    '--disable-features=CalculateNativeWinOcclusion','--mute-audio','--window-size=1520,980','--remote-debugging-port='+debugPort,
    '--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true});
  cdp=await connectCDP(debugPort);cdp.timeoutMs=90000;
  const version=await (await fetch('http://127.0.0.1:'+debugPort+'/json/version')).json();
  const ws=new WebSocket(version.webSocketDebuggerUrl);await once(ws,'open');browser=new CDP(ws);
  const gpu=(await browser.send('SystemInfo.getInfo')).gpu;
  result.browser=version.Browser;result.gpu=gpu.auxAttributes?.glRenderer||gpu.devices[0]?.deviceString;
  const diag=collectDiagnostics(cdp),E=s=>evalJS(cdp,s);
  for(const name of ['Page','Runtime','Performance'])await cdp.send(name+'.enable');
  await cdp.send('Emulation.setFocusEmulationEnabled',{enabled:true});
  await cdp.send('Page.navigate',{url});await sleep(1100);
  if(!await waitDevReady(cdp,evalJS,{url,tries:35}))throw Error('No live floor');
  await E('Promise.resolve(PropRemaster.ready).then(()=>true)');
  const memory=async()=>{
    await cdp.send('HeapProfiler.collectGarbage');
    const {usedSize,backingStorageSize}=await cdp.send('Runtime.getHeapUsage');
    return {heapMB:usedSize/1048576,backingMB:backingStorageSize/1048576};
  };
  await E('World.setCinecamIdle(1e9);World.frameReviewRoom(null)');
  await sleep(2800);
  result.beforeCrew=await memory();
  result.floor=await E('('+populate.toString()+')('+crew+')');
  console.log(result.gpu,result.floor);
  if(result.floor.placed!==crew||result.floor.props!==doc.props.length||result.floor.rooms!==1+8*rows)throw Error('Wrong fixture');
  await sleep(4500);
  for(const view of ['overview','home']){
    const room=view==='home'?result.floor.home:null;
    if(!await E('World.frameReviewRoom('+JSON.stringify(room)+')'))throw Error('Camera failed');
    await sleep(4900);
    const memoryBefore=await memory();await sleep(1100);
    if(process.argv.includes('--shots'))await capture(cdp,dirname(out),view+'-'+result.revision.slice(0,9));
    const start=Date.now()+4500;
    const counters=sampleTree([proc.pid,app.pid],start).catch(error=>({error:String(error)}));
    await sleep(Math.max(0,start-Date.now()));
    const task=async()=>(await cdp.send('Performance.getMetrics')).metrics.find(v=>v.name==='TaskDuration').value;
    const before=await E('('+observe.toString()+')()');
    const t0=await task(),begin=await E('World._dbgReviewPerformance(true);performance.now()');
    await sleep(seconds*1000);
    const stop=await E('({stamp:performance.now(),data:World._dbgReviewPerformance(false)})');
    const t1=await task(),after=await E('('+observe.toString()+')()');
    const elapsed=stop.stamp-begin,run={view,before,after,elapsed,...summarize(stop.data,elapsed),os:await counters};
    run.mainIdlePct=100-100000*(t1-t0)/elapsed;
    run.stillPct=100*(after.still-before.still)/run.frames;
    run.memoryBefore=memoryBefore;run.memoryAfter=await memory();
    console.log(view,run.frames,run.drawMeanMs,run.os.total||run.os.error,run.os.preflight?.contended?'contended':'');
    result.views.push(run);
    if(run.props!==doc.props.length||!after.visible||!before.visible||!after.focused||after.placed!==crew||!before.focused||before.placed!==crew||diag.exceptions.length)throw Error('Invalid sample');
    if(run.os.error||run.os.counterError||!run.os.counterSamples)throw Error('Counters unavailable: '+(run.os.error||run.os.counterError||'empty'));
  }
  writeFileSync(out,JSON.stringify(result,null,2)+'\n');console.log('Report',out);
}finally{
  browser?.ws.close();cdp?.ws.close();proc?.kill();app?.kill();
  if(dirname(resolve(dir))!==resolve(tmpdir()))throw Error('Unexpected temp directory');
  try{rmSync(dir,{recursive:true,force:true,maxRetries:4,retryDelay:300})}
  catch{console.warn('Temporary benchmark folder retained:',dir)}
}
