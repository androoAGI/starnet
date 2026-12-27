'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const A=require('./_assert.js'),Xp=require('../frontend/app/xp.js');
const source=fs.readFileSync(path.join(__dirname,'../frontend/app/stationui.js'),'utf8');
const agent={id:'agent',name:'NOVA',stats:Xp.fresh()},other={id:'scribe',name:'SCRIBE',stats:Xp.fresh()};
let station=Xp.fresh(),replacements=0;
const practice={text:'real loaded skillbase'};
function surface(html){const node={html,practice:null,querySelector(){return this.practice||{replaceWith(child){node.practice=child;}}},replaceWith(next){replacements++;if(this===growth)growth=next;else brief=next;}};return node;}
let growth=surface(''),brief=surface('');const level={textContent:''};
growth.querySelector=()=>practice;
const w={set innerHTML(value){throw new Error('must not rebuild the dossier and lose editors');},querySelector:s=>s==='.ag-growth'?growth:s==='.ag-hero .stat-grid'?brief:s==='.ag-lv'?level:null};
const context={Xp,XpStore:{stationStats:()=>station},present:[agent,other],esc:String,
 document:{createElement(){return {set innerHTML(html){this.firstElementChild=surface(html);}}}}};
vm.createContext(context);
for(const name of ['agGrowth(a)','agStats(a)','refreshGrowthLive(w, a)'])vm.runInContext(A.fnBody(source,'function '+name+' {'),context);
context.refreshGrowthLive(w,agent);
const initial=replacements;
context.refreshGrowthLive(w,agent);
A.eq(replacements,initial,'unchanged ticks retain the existing DOM');
const approve={name:'memory.feedback',payload:{id:'work:one',reason:'work_great',delta:3}};
agent.stats=Xp.applyEvent(agent.stats,approve).stats;station=Xp.applyEvent(station,approve).stats;
context.refreshGrowthLive(w,agent);
A.ok(growth.html.includes('30 total XP'),'an already-open panel paints XP without waiting for a level-up');
A.ok(growth.html.includes('20 XP TO LV 2'),'the progress threshold follows the earned XP');
A.ok(brief.html.includes('>1</div><div class="stat-lbl">THUMBS-UP'),'BRIEF updates its positive rating count, by the one name it has everywhere');
A.eq(growth.practice,practice,'refresh preserves the already-loaded asynchronous skillbase node');
const same=replacements;context.refreshGrowthLive(w,agent);A.eq(replacements,same,'another idle tick does not rebuild growth');
agent.stats=Xp.applyEvent(agent.stats,{...approve,payload:{...approve.payload,id:'work:two'}}).stats;
context.refreshGrowthLive(w,agent);
A.eq(level.textContent,'Lv 2','the brief level follows the same XP curve');
A.ok(growth.html.includes('60 total XP'),'level-up preserves the total XP readout');
context.refreshGrowthLive(w,other);
A.ok(growth.html.includes('SCRIBE')&&growth.html.includes('0 total XP'),'switching agents reads the selected agent only');
A.ok(A.fnBody(source,'function refreshDossierLive()').includes('refreshGrowthLive(w, selected)'),'the production dossier tick invokes the growth refresh');

/* the crew list, 12-24. STATION XP: the numbers beside the bar are the ones the percent and the bar are made of (118 / 150 stood beside 68 %) */
for(const name of ['stationPrestigeHtml()'])vm.runInContext(A.fnBody(source,'function '+name+' {'),context);
station=Xp.fresh();for(let i=0;i<4;i++)station=Xp.applyEvent(station,{...approve,payload:{...approve.payload,id:'st:'+i}}).stats;
{
 const text=context.stationPrestigeHtml().replace(/<[^>]+>/g,' ').replace(/\s+/g,' '),m=/(\d+) \/ (\d+) XP (\d+)%/.exec(text);
 A.ok(m&&Math.round(100*m[1]/m[2])===Number(m[3]),'the shown numbers make the shown percent: '+text);
}
const between=(from,to)=>{const at=source.indexOf(from);A.ok(at>0,'fixture: '+from);return source.slice(at,source.indexOf(to,at)+to.length);};
/* an agent that waits for you says so on its page and in the list there, as its crew card does; a change made in COMMS is drawn once nobody writes here */
{
 const drawn=[],ask={open:[],live:[]},row={dataset:{i:'0'},st:{textContent:'',classList:{toggle(c,on){if(c==='working')row.lit=on;}}},querySelector:()=>row.st};
 const line={nextSibling:{nodeType:3,textContent:''}},shown={id:'nova',model:'a/one',personaId:'dry'};
 const win={_drawnAs:'',contains:()=>false,querySelector:s=>s==='.ag-role-line .ag-sdot'?line:s==='.ag-role-line'?line:s==='.con-search-in'?win.search:null,querySelectorAll:()=>[row]};
 const c={open:{agents:win},present:[shown],sel:0,activity:()=>'',linkDown:()=>false,refreshGrowthLive(){},agentLive:()=>false,App:{},document:{activeElement:null},agEdit:{},dirty:false,windowDirty:()=>c.dirty,
  invalidate:(...a)=>drawn.push(JSON.stringify(a)),NeedsYou:{asking:id=>ask.open.includes(id)},Channels:{allPending:()=>ask.live.map(id=>({wsId:'w',p:{promptId:'p',agentId:'agent',workerAgentId:id}}))}};
 vm.createContext(c);
 vm.runInContext(between('  const asksYou = ','\n')+between('  const drawnAs = ','\n')+between('  const rowWord = ','\n')+A.fnBody(source,'function refreshDossierLive() {')+';this.tick=refreshDossierLive;this.look=drawnAs;',c);
 win._drawnAs=c.look(shown);c.tick();
 A.eq([row.st.textContent,line.nextSibling.textContent],['idle','ONLINE'],'nobody waits');
 for(const [what,list] of [['a question left open',ask.open],['an approval of the work it was handed',ask.live]]){list.push('nova');c.tick();A.eq([row.st.textContent,line.nextSibling.textContent,row.lit],['needs your OK','NEEDS YOUR OK',true],what);list.pop();}
 shown.personaId='blunt';c.agEdit.purpose=true;c.tick();delete c.agEdit.purpose;c.dirty=true;c.tick();c.dirty=false;win.search={value:'mod'};c.tick();win.search=null;
 win.contains=()=>true;c.document.activeElement={matches:()=>true};c.tick();win.contains=()=>false;
 A.eq(drawn,[],'never under an open editor, unsaved words, a search or the field in use');
 c.tick();A.eq(drawn,['["agents",null,{"fresh":true}]'],'then the page is drawn again, its fields from the new truth');
 win._drawnAs=c.look(shown);c.tick();A.eq(drawn.length,1,'and once');
}
/* CONFIG › ACCESS steps into view when it is opened, never when a page that has it open is only drawn again (EDIT in another card jumped 393 px) */
{
 const seg=between("    body.querySelectorAll('[data-cf-group]').forEach(group => {","\n    });\n"),cfOpen=new Map(),on={},moved=[];
 const pane={getBoundingClientRect:()=>({bottom:500})},group={id:'cf-grp-behaves',dataset:{cfGroup:'nova:cf-grp-behaves'},isConnected:true,open:true,closest:()=>pane,getBoundingClientRect:()=>({bottom:900}),scrollIntoView(){moved.push(1);},addEventListener(n,f){on[n]=f;}};
 vm.runInNewContext(seg,{body:{querySelectorAll:()=>[group]},cfOpen});
 on.toggle();A.eq(moved.length,1,'opened by the person: into view');
 on.toggle();A.eq(moved.length,1,'drawn again while open: the page stays where it is');
 group.open=false;on.toggle();group.open=true;on.toggle();A.eq(moved.length,2,'opened again: into view again');
}
/* AWAY WORK's list: a read that failed says so with the key that reads it again */
{
 const said=[],host={textContent:'reading the build list…',querySelector:()=>null};let answer=null;
 const c={wsLive:host,aid:'nova',wOn:null,a:{},encodeURIComponent,Harness:{api:{get:()=>answer?Promise.resolve(answer):Promise.reject(new Error('slow'))}},renderWsLive:j=>said.push('drawn '+j.items.length),sayUnread:(h,words,again)=>said.push(words)&&(c.again=again)};
 vm.createContext(c);vm.runInContext(A.fnBody(source,'function loadWsLive() {')+';this.go=loadWsLive;',c);
 (async()=>{const rest=()=>new Promise(r=>setImmediate(r));
  c.go();await rest();answer={ok:false};c.go();await rest();
  A.eq([said.join(),host.textContent],['The list could not be read.,The list could not be read.',''],'no answer, and an answer that is none');
  answer={ok:true,items:[1,2]};c.again();await rest();A.eq(said[2],'drawn 2','TRY AGAIN reads it');
  A.report('dossier-growth-live.test');})();
}
