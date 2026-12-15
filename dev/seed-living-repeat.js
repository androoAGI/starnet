/* Offline playtest. Start with node dev/seed-living-repeat.js. No provider credentials are inherited.
   A fresh folder per launch prevents collisions with a real station or another agent's prototype. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { buildStation } = require('./seed-rooms-proto');

function fixture({ prewired = true } = {}) {
  const world = buildStation('test/model');
  // The old four-room sketch uses one tile per object. Rebuild this demo's
  // connections against the same footprints people actually place in Build.
  const WM = require('../frontend/app/worldmodel');
  const sprites = require('../frontend/app/propsprites');
  const floor = world.save.doc.station;
  for (const p of floor.props) {
    const spec = sprites.spec(p.t);
    p.w = spec.w;
    p.h = spec.h;
  }
  floor.belts = {};
  if (!prewired) {
    floor.links = [];
    const welcome = world.save.doc.workstreams.find(w => w.title === 'General')?.history?.[1];
    if (welcome) welcome.content = 'Chat here, or open WORK and try the Etsy example. You can also type “Orion, research Etsy trends. Luna, turn the findings into three designs.”';
    floor.props = floor.props.filter(p => !['intake', 'bay', 'outbox'].includes(p.t));
    for (const p of floor.props) {
      if (p.agentId === 'luna') Object.assign(p, { x: 8, y: 18 });
      if (p.agentId === 'orion') Object.assign(p, { x: 8, y: 23 });
    }
  }
  const st = WM.create(floor);
  if (!prewired) {
    for (const [t, x, y] of [['plant', 0, 15], ['plant', 17, 15], ['plant', 0, 23], ['plant', 17, 23],
      ['deck_light', 0, 20], ['deck_light', 17, 20], ['deck_light', 4, 14], ['deck_light', 13, 14]]) {
      const a = st.addProp({ t, x, y, block: t === 'plant' });
      if (!a.ok) throw Error(a.msg);
    }
  }
  if (prewired) {
    const line = ['intake', 'bay', 'outbox'].map(t => st.props().find(p => p.t === t).id);
    for (const [a, b] of [[0, 1], [1, 2]]) {
      const connected = st.connectBelt(line[a], line[b]);
      if (!connected.ok) throw Error(connected.msg || connected.error);
    }
  }
  world.save.doc.station = st.serialize();
  const ws = world.save.doc.workstreams.find(w => w.id === 'ws_design_waitlist');
  const reply = ws.history[1];
  const runId = 'fixture_waitlist_01';
  ws.title = 'Coffee Shop Waitlist · demo';
  ws.history[0].content = 'Design a reusable visual direction for a coffee shop waitlist page.';
  reply.content = 'Use a warm ivory background, one dark espresso headline and a single amber button. Lead with a short invitation. Keep the email field and “Join the waitlist” together above the fold on mobile.';
  reply.sourceRunId = runId;
  ws.runIds = [runId];
  const run = { runId, agentId: ws.agentId, streamId: ws.id, trigger: 'directive', surface: 'interactive', ownerDirective: true, ts: reply.ts, endedAt: reply.ts, reason: 'done',
    title: ws.history[0].content, deliveryText: reply.content, artifacts: [],
    deliverable: { title: ws.title, kind: 'text', summary: 'Sample visual direction for a waitlist page.' } };
  return { ...world, run };
}

// A loopback fixture lets the actual station route a job without an account or a paid model.
// Print only the two evidence flags, never the user's brief or prompt.
async function mockProvider() {
  const server = require('node:http').createServer((req, res) => {
    if (req.url.includes('/models')) {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ data: [{ id: 'starnet/offline-workstation-demo', name: 'Demo · scripted replies', context_length: 32000,
        pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }] }));
    }
    if (!req.url.includes('/chat/completions')) { res.writeHead(404); return res.end(); }
    let raw = '';
    req.on('data', data => { raw += data; });
    req.on('end', () => {
      let body;
      try { body = JSON.parse(raw); } catch (_) { res.writeHead(400); return res.end(); }
      const example = raw.includes('warm ivory background') && raw.includes('Style example only.');
      const last = (body.messages || []).filter(m => m.role === 'user').pop();
      const request = JSON.stringify(last?.content || '');
      if (/choose a poster size/i.test(request) && body.tools?.some(t=>t.function?.name==='brief_ask') && !body.messages.slice(body.messages.lastIndexOf(last)).some(m=>m.role==='tool')) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const args={dimension:'deliverable',question:'Which print size should I use?',options:['18 × 24 in','A2'],recommended:'A2',reason:'It determines the print layout.',discoverable:false};
        const ask={index:0,id:'call_poster_size',type:'function',function:{name:'brief_ask',arguments:JSON.stringify(args)}};
        for(const choice of [{delta:{tool_calls:[ask]}},{delta:{},finish_reason:'tool_calls'}])res.write('data: '+JSON.stringify({choices:[choice]})+'\n\n');
        return res.end('data: [DONE]\n\n');
      }
      const bakery = /sunrise bakery/i.test(request);
      const flowers = /meadow (?:flowers|florist)/i.test(request);
      const email = /welcome (?:email|jo)|invite jo|draft an email for each new/i.test(request);
      console.log('[demo provider] received style example = ' + example + ', received sample bakery brief = ' + bakery);
      const revision = /shorten it to two sentences|edit the draft for clarity/i.test(raw) && /Thanks for joining us/.test(request);
      if (revision) console.log('[demo provider] received the first email draft for revision');
      // The offline cross-room walkthrough checks that step three actually
      // received Luna's design output before offering a sample review.
      const size=/choose a poster size/i.test(raw);
      const review=/Three printable wall art concepts/i.test(request) && /review all three designs and recommend one/i.test(raw);
      const findings=/linen, clay and ink/i.test(request);
      const etsy=/\betsy\b/i.test(request);
      if (findings) console.log('[demo provider] Design step received the Etsy sample findings');
      if (!size && !review && !email && !revision && !etsy && !findings && !(example && (flowers || bakery))) {
        res.writeHead(422, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: 'Offline demo. This request needs a connected model. No live work was done.' } }));
      }
      const content = '[Scripted demo]\n' + (size ? 'Thanks, I received your size selection.' : review
        ? 'Pick the linen horizon. The single ink line reads clearly at thumbnail size and scales to a larger print. Try a landscape and a square crop.'
        : findings
        ? 'Three printable wall art concepts\n1. Linen horizon with a thin ink shoreline.\n2. Terracotta arches on warm cream.\n3. A botanical triptych in charcoal and clay.'
        : etsy ? 'Sample Etsy brief for Luna\nPalette: linen, clay and ink. Direction: printable landscape sets, organic shapes and botanical line art. Fictional examples, no live sales data.'
        : revision
        ? 'Subject: Welcome to Sunrise Bakery\n\nWelcome, Jo! We’ll let you know when the first batch is ready.'
        : email
        ? 'Subject: Welcome to the studio\n\nThanks for joining us. Tell us what you’re planning and we’ll help you get started.'
        : flowers ? 'Meadow Flowers · First pick of the spring blooms. Add your email to reserve a place. Use an amber “Join the flower list” button on warm ivory.'
        : 'Sunrise Bakery · Fresh from the oven. Get the first batch announcement. Pair an email field with one amber “Save my spot” button on an ivory page.');
      if (!body.stream) {
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] }));
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.flushHeaders();
      const send = choice => res.write('data: ' + JSON.stringify({ choices: [choice] }) + '\n\n');
      setTimeout(() => {
        send({ delta: { content } });
        send({ delta: {}, finish_reason: 'stop' });
        res.end('data: [DONE]\n\n');
      }, 7200);   // allow time to watch the crew walk across the room in this scripted demo
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return server;
}

// Isolated, labeled fixture. Real local files, distinct owners and turn IDs.
function crewExamples(list,data) {
  const runs=[];
  function piece(id,title,user,answer,ago,file,body,aid='luna') {
    const src=list.find(w=>w.agentId===aid);
    const runId='fixture_'+id, ts=Date.now()-ago*60000;
    const history=[{role:'user',content:user,ts:ts-10000},{role:'assistant',content:answer,ts,sourceRunId:runId,projectRoot:null}];
    const w={id:'ws_'+id,title,agentId:aid,roomId:src.roomId,kind:'chat',lane:'active',createdAt:ts-10000,lastActiveAt:ts,lastReadAt:ts,
      runIds:[runId],history,deliverables:[],lastRunOk:true};
    if(file){
      const folder=path.join(data,aid);
      fs.mkdirSync(folder,{recursive:true});
      fs.writeFileSync(path.join(folder,file),body);
      w.deliverables.push({kind:file.endsWith('.svg')?'image':'file',title:file,runId,agentId:aid,t:ts});
    }
    list.push(w);
    runs.push({runId,agentId:aid,streamId:w.id,ts,endedAt:ts,trigger:'directive',reason:'done',surface:'interactive',title:user,
      ownerDirective:true,deliveryText:answer,artifacts:file?[{path:file}]:[]});
    return w;
  }
  const posters=piece('etsy_posters','Etsy posters','Design a set of three prints in terracotta and deep green.','Here are three print studies for the Etsy collection.',2,'botanical.svg',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 336 166" width="672" height="332"><rect width="336" height="166" fill="#271f19"/>'+
    ['#f5e6cd','#247066','#b44d33'].map((fill,i)=>'<g transform="translate('+(6+110*i)+' 6)"><rect width="104" height="154" fill="'+fill+'"/><circle cx="'+(38+14*i)+'" cy="46" r="26" fill="'+['#b44d33','#eac487','#ffdaa2'][i]+'"/><path d="M0 120Q38 '+(77-12*i)+' 104 86V154H0" fill="'+['#28544f','#122f2d','#5d3428'][i]+'"/><path d="M0 96Q78 119 104 143V154H0Z" fill="#d59458"/><path d="M19 132Q40 82 86 53M46 86Q19 83 27 56Q48 60 46 86M61 72Q84 99 92 76Q80 64 61 72" stroke="#131f1c" fill="#131f1c"/></g>').join('')+'</svg>');
  for(let i=1;i<10;i++) posters.history.splice(-1,0,{role:'assistant',content:'Sample proof '+i+' ready.',ts:posters.lastActiveAt-10000+i*900},
    {role:'user',content:'Try variation '+(i+1)+' with more space.',ts:posters.lastActiveAt-9900+i*900});
  piece('story_ideas','Story concepts','Draft two short launch stories.','Lead with the artist at work, then show the finished wall.',15);
  piece('launch','Launch deck','Write an opening slide for the studio.','The first slide introduces the collection.',19,'opening.md','# A quieter collection\n\nThree prints for the spaces where we slow down.');
  piece('icon_set','Shop icons','Choose a consistent weight for the store icons.','Use a two-pixel stroke with rounded joins at 24 pixels.',29);
  piece('cart_copy','Cart copy','Give me a shorter label for the shopping cart.','Try “View bag” for compact layouts.',32);
  piece('code_sample','Poster layout','Keep the gallery readable on small displays.','The sample grid now adapts to the available width.',4,'gallery.css','.prints { display:grid; grid-template-columns:repeat(auto-fit,minmax(12rem,1fr)); gap:1rem; }','kai');
  piece('print_check','Print checklist','Make a print checklist.','Confirm the crop, dimensions and color profile.',67).lane='shipped';
  return runs;
}

async function start() {
  const root = path.resolve(__dirname, '..');
  const base = path.join(root, '.scratch', 'crew-focus-1213');
  fs.mkdirSync(base, { recursive: true });
  const home = fs.mkdtempSync(path.join(base, 'demo-'));
  const data = path.join(home, 'workspaces');
  fs.mkdirSync(data);
  const { save, roster, run } = fixture({ prewired: false });
  const examples = crewExamples(save.doc.workstreams, data);
  save.doc.activeId = 'ws_etsy_posters';
  save.doc.agent.model = 'starnet/offline-workstation-demo';
  for (const a of [...save.doc.agents, ...roster.agents]) a.model = save.doc.agent.model;
  for (const [name, obj] of Object.entries({ 'agent.save.json': save, 'agent.roster.json': roster,
    '_commander.dossier.json': { version: 1, name: 'Commander', notes: '' }, 'runs.jsonl': run })) {
    fs.writeFileSync(path.join(data, name), (name==='runs.jsonl'?[run,...examples]:[obj]).map(o=>JSON.stringify(o)).join('\n')+'\n');
  }
  // Browsers also cache a station by origin. Never reuse another seed’s fixed port.
  const socket = require('node:net').createServer();
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const port = String(socket.address().port);
  await new Promise(resolve => socket.close(resolve));
  const server = await mockProvider();
  const env = { SKYNET_OPENROUTER_BASE: 'http://127.0.0.1:' + server.address().port + '/api/v1', SKYNET_OPENROUTER_KEY: 'sk-or-v1-mock',
    PORT: port, SKYNET_PORT: port, SKYNET_DEV: '1', SKYNET_DEFAULT_MODEL: save.doc.agent.model,
    SKYNET_WORKSPACES: data, USERPROFILE: home, HOME: home, APPDATA: home, LOCALAPPDATA: home, XDG_DATA_HOME: home };
  for (const k of ['SystemRoot', 'WINDIR', 'Path', 'PATH', 'TEMP', 'TMP', 'COMSPEC']) if (process.env[k]) env[k] = process.env[k];
  console.log('Demo data in ' + home);
  console.log('Open http://127.0.0.1:' + port + ' · OFFLINE DEMO ONLY · No live answers or news');
  const child = spawn(process.execPath, [path.join(root, 'sidecar', 'index.js')], { cwd: root, env, stdio: 'inherit' });
  child.on('exit', code => { server.close(); process.exitCode = code || 0; });
}
if (require.main === module) start();
module.exports = { fixture, mockProvider };
