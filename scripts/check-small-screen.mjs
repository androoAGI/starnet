import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { launchChrome, connectCDP, evalJS, capture, sleep } from './lib/cdp.mjs';
import { waitDevReady } from './lib/seed.mjs';
import { createScratch } from './lib/scratch.mjs';
const require = createRequire(import.meta.url);
const { SYNTHETIC_INPUT_BOOTSTRAP } = require('../sidecar/tools/builtin/browser.js')._internals;
const out = '.dogfood/small-screen'; mkdirSync(out, { recursive: true });
// The Chrome profile is scratch, not evidence: os.tmpdir(), removed in finally (scripts/lib/scratch.mjs says why).
const scratch = createScratch('small-screen');
const { proc } = launchChrome({ cdpPort: 9367, win: '1366,768', profileDir: scratch.dir('profile') });
let cdp;
const results = [];
try {
  cdp = await connectCDP(9367);
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: SYNTHETIC_INPUT_BOOTSTRAP });
  await cdp.send('Page.navigate', { url: 'http://127.0.0.1:8967' });
  if (!await waitDevReady(cdp, evalJS, { tries: 24, url: 'http://127.0.0.1:8967' })) throw Error('Seed did not boot');
  console.log('Live app ready');
  await evalJS(cdp, `(() => {
    document.body.classList.add('no-flicker');
    StationUI.openTerm('settings');
    document.querySelector('[data-ts="100"]').click();
    StationUI.closeTerm('settings');
    const toast=document.getElementById('toast-stack'); if(toast)toast.remove();
    const log=document.getElementById('chat-log'); log.replaceChildren();
    const row=document.createElement('div'); row.className='cmsg agent nudge';
    const body=document.createElement('div'); body.className='body'; row.append(body); log.append(row);
    window.layoutFixture=TaskConversation.mount(body, {
      question:'What should I include in your inventory?',
      reason:'A few details will help me create a useful first draft.',
      options:["I’ll write a short free-text inventory",'Give me a quick fill-in template']
    }, async text => { window.layoutAnswer=text; return true; });
  })()`);
  for (const [w,h] of [[1366,768],[1280,720],[1024,600],[800,600],[390,844]]) {
    await cdp.send('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:1,mobile:false});
    for (const zoom of [1,1.45]) {
      await evalJS(cdp, `StationUI.openTerm('settings');document.querySelector('[data-ts="${Math.round(zoom*100)}"]').click();StationUI.closeTerm('settings');`);
      {   // one COMMS layout: its EXPAND button left the header before 0.15.5
        await sleep(180);
        const r=await evalJS(cdp, `(() => {
          const rect=s=>{const e=document.querySelector(s),r=e.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom};};
          return {actualZoom:parseFloat(document.body.style.zoom)||1,panel:rect('#chat-panel'),composer:rect('#chat-inputrow'),log:rect('#chat-log'),card:rect('.task-conversation'),bodyWidth:document.documentElement.scrollWidth,viewport:innerWidth};
        })()`);
        // TEXT SIZE is shared between the glyphs and the layout (TextSize): past 100% the layout grows by less than the text
        const pass=(zoom===1?r.actualZoom===1:r.actualZoom>1&&r.actualZoom<=zoom) && r.bodyWidth<=r.viewport && r.panel.right<=w+2 && r.panel.bottom<=h+2 && r.composer.bottom<=r.panel.bottom+2 && r.composer.y>=r.panel.y && r.log.height>40;
        results.push({w,h,zoom,pass,...r});
        console.log(JSON.stringify({w,h,zoom,pass,chatWidth:r.panel.width,transcriptHeight:r.log.height}));
        if(w===1280 && zoom===1) {
          await evalJS(cdp, `document.getElementById('nav-coach-x')?.click();document.getElementById('toast-stack')?.remove();`);
          await capture(cdp,out,'comms-1280');
        }
      }
    }
  }
  await evalJS(cdp, `document.querySelector('.tc-shortcut').click();document.querySelector('.tc-actions .primary').click();`);
  await sleep(200);
  const answer=await evalJS(cdp, `({text:window.layoutAnswer,answered:document.querySelector('.task-conversation').classList.contains('tc-answered')})`);
  writeFileSync(out+'/results.json',JSON.stringify({results,answer},null,2));
  if(results.some(r=>!r.pass)||!answer.answered) process.exitCode=1;
} finally {
  try {
    if(cdp) { await cdp.send('Browser.close').catch((e)=>console.error('check-small-screen: Browser.close failed: ' + (e && e.message || e))); cdp.ws.close(); }
    if(proc.exitCode===null) { const exit=once(proc,'exit'); proc.kill(); await exit; }
  } finally { await scratch.dispose(); }   // its own finally: a teardown step that throws cannot leak the profile
}
