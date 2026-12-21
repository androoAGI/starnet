'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../frontend/app/build.js'),'utf8');
const between = (start,end) => source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
function fixture() {
  const s = {tool:'prop',buildGroup:'props',drag:null,dragPid:null,connectFrom:null,connectTo:null,dupe:null,hoverPropId:'placed',propType:'chair',propRot:0,propMir:0,
    hand:null,touchArm:null,dropPick:null,altHeld:false,HOTBAR:[],placingProp:()=>s.tool==='prop'||!!s.hand,setHand(){},toggleHand(){},flipCorner(){},pipette(){},floatHistory(){},   // THE HAND (2026-10-10)
    selBelts:null,setSelection(){},turnClip(){},cutSelected(){},holdClip(){},deleteGroup(){},   // THE HAND part 2 (2026-10-11)
    HAND_PLAN_MODES:{handbelt:1,handbranch:1,beltreshape:1},flipPref:false,paintHandKeys(){},   // releaseDrag consumes R's corner flip of a hand drag (wave 2, build-10)
    edits:0,releases:0,closed:0,focused:false,selectedPropId:null,groupIds:[],selectedRoomId:null,
    root:{querySelectorAll:()=>[],querySelector:()=>null},
    window:{matchMedia:()=>({matches:false})}, BUILD_GROUPS:[['props','Props',['prop']],['workflow','Conveyors',['line','belt']]],
    station:{propById:()=>({id:'placed',t:'chair',r:0,x:0,y:0,w:1,h:1})},
    cv:{}, FACE_WORD:['south','west','north','east'],
    orientEv:()=>({}), canTurn:()=>true, canFlip:()=>true, nextFace:(t,r,d)=>(r+d)&3,
    propBox:()=>({w:1,h:1}), propLabel:t=>t, cardTop:()=>null,
    hideTip(){},hidePropCard(){},toggleKit(){},renderPalette(){},repaintIcons(){},setHint(){},setCursor(){},renderFinCard(){},frameBlueprint(){},fitCamera(){},sfx(){},
    renderPropPreview(){},renderEquipmentInfo(){},renderSelection(){},flashTip(){},pushFlash(){},feedback(){}
  };
  s.station.faceProp=()=>{s.edits++;return{ok:true};}; s.station.mirrorProp=s.station.faceProp;
  s.cv.releasePointerCapture=()=>s.releases++;
  s.close=()=>s.closed++;
  vm.createContext(s);
  vm.runInContext(between('function releaseDrag()', 'let dupe = null;')+
    between('function selectTool(id, o)', '/* FRAME THE GHOST.')+
    source.match(/function deselectTool\(o\) \{[^\n]+/)[0]+'\n'+
    source.match(/const orientTarget = [^\n]+/)[0]+'\n'+
    between('function turnUnderCursor(dir)', '// open the right editor')+
    between('function onKey(ev)', 'function onKeyUp(ev)'),s);
  return s;
}
{
  const s=fixture();
  s.turnUnderCursor(1); s.flipUnderCursor();
  assert.equal(s.edits,0,'R/M cannot mutate hovered furniture while placing a new prop');
  assert.equal(s.propRot,1); assert.equal(s.propMir,1);
  s.tool='select'; s.turnUnderCursor(1); s.flipUnderCursor();
  assert.equal(s.edits,2,'hover rotation and mirroring still work while browsing');
}
// (the MOVE tool is retired — SELECT MOVES, 10-11: a select drag moving a piece, a selected group and a selected room take its place)
for (const state of [{tool:'select',drag:{mode:'propmove'},dragPid:7},{tool:'belt',connectFrom:'inbox'},{tool:'dupe',dupe:{type:'prop'}},{tool:'select',selectedPropId:'placed'},{tool:'select',groupIds:['placed','other']},{tool:'select',drag:{mode:'move',roomId:'r1'},dragPid:9},{tool:'select',selectedRoomId:'r1'}]) {
  const s=Object.assign(fixture(),state);
  s.onKey({key:'Escape',target:null});
  assert.equal(s.tool,'select','one Escape returns to browsing');
  assert.equal(s.drag,null); assert.equal(s.connectFrom,null); assert.equal(s.dupe,null);
  assert.equal(s.dragPid,null); assert.equal(s.closed,0,'cancel does not exit the editor');
  assert.equal(s.selectedPropId,null); assert.equal(s.groupIds.length,0); assert.equal(s.selectedRoomId,null);
  if(state.dragPid) assert.equal(s.releases,1,'cancel releases the captured pointer');
}
{
  const s=fixture(); s.tool='line'; s.buildGroup='workflow';
  s.toggleKit=hidden=>{s.unfolded=!hidden;};
  s.root.querySelector=id=>id==='#refit-propsearch-input' && {
    focus:()=>{s.focused=true;}, select:()=>{s.selected=true;}
  };
  s.onKey({key:'/',target:null,preventDefault(){}});
  assert.equal(s.tool,'select'); assert.equal(s.buildGroup,'props'); assert.equal(s.focused,true);
  assert.ok(s.unfolded && s.selected, 'Slash opens a minimized library and selects the previous query');
}
{
  const tutorial=fs.readFileSync(require.resolve('../frontend/app/tutorial.js'),'utf8');
  const coachCode=tutorial.slice(tutorial.indexOf('function showCoach('),tutorial.indexOf('/* ---- the catalog:'));
  let marked=0;
  const s={active:false,seen:()=>false,document:{querySelector:()=>({})},markSeen:()=>marked++};
  vm.createContext(s); vm.runInContext(coachCode,s);
  for(const key of ['build','prop','belt','connector','wf-bay']) s.showCoach(key,null,'test');
  assert.equal(marked,0,'browsing and placement do not show or consume coach bubbles');
  const progress=[];
  Object.assign(s,{kitMode:false,WorldModel:{grantLabelForProp:()=>null},WF_COACH:{bay:'bay help'},tickBrief:key=>progress.push(key)});
  vm.runInContext(tutorial.slice(tutorial.indexOf('function onPropPlaced('),tutorial.indexOf('function onBeltPlaced(')),s);
  s.onPropPlaced('bay'); assert.deepEqual(progress,['build'],'quiet placement still records real progress');
}
// The shelf uses pointer capture for a single drop. Small clicks and touch scroll
// must still reach their native handlers. A cancelled drag cannot leave a pending drop.
{
  const code = fs.readFileSync(require.resolve('../frontend/app/build-library.js'), 'utf8');
  const window = new EventTarget(), root = new EventTarget(), floor = {};
  const document = { elementFromPoint: x => x >= 100 ? floor : root };
  const library = vm.runInNewContext(code + '\nBuildLibrary', {window, document, AbortController});
  let captured = false, picks = 0, finishes = 0, drops = [], previews = 0;
  root.classList = { add() {}, remove() {} };
  root.setPointerCapture = () => { captured = true; };
  root.hasPointerCapture = () => captured;
  root.releasePointerCapture = () => { captured = false; };
  root.closest = () => ({isConnected:true, dataset:{prop:'plant'}, click(){ picks++; }});
  const cancel = library.wireDrag(root, floor, {
    preview(){ previews++; }, leave(){}, finish(){ finishes++; },
    drop(e, id){ drops.push([id, e.clientX]); }
  });
  function send(type, x, extra = {}) {
    const ev = Object.assign(new Event(type, { cancelable:true }), {
      pointerId: 2, pointerType:'mouse', button:0, buttons:1, isPrimary:true, clientX:x, clientY:0
    }, extra);
    (type === 'pointerdown' ? root : window).dispatchEvent(ev);
  }
  send('pointerdown', 0); send('pointermove', 4); send('pointerup', 4);
  send('pointerdown', 0, {pointerType:'touch'}); send('pointermove', 150); send('pointerup', 150);
  assert.equal(picks, 0, 'click and touch stay native');
  send('pointerdown', 0); send('pointermove', 130); send('pointerup', 140, {pointerId:9});
  assert.equal(captured, true, 'only the dragging pointer can release the shelf');
  assert.equal(previews, 1);
  send('pointerup', 150); send('pointerup', 151);
  assert.equal(captured, false);
  for (const stop of [
    () => send('pointerup', 20), () => send('pointercancel', 120),
    () => send('keydown', 0, {key:'Escape'}), () => send('blur', 0), cancel
  ]) {
    send('pointerdown', 0); send('pointermove', 120); stop(); send('pointerup', 120);
    assert.equal(captured, false);
  }
  assert.equal(picks, 6);
  assert.equal(finishes, picks, 'place and cancel both return to browsing exactly once');
  assert.deepEqual(drops, [['plant', 150]], 'only the release over the floor drops a prop');
}
// Saved is local to this browser. Missing catalog entries are never offered
// for placement, including when a previously saved custom prop is gone.
{
  const code=fs.readFileSync(require.resolve('../frontend/app/build-library.js'),'utf8');
  const storage=new Map();
  const localStorage={getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)};
  const element=()=>({attrs:{},children:[],append(...nodes){this.children.push(...nodes);},
    setAttribute(k,v){this.attrs[k]=v;}});
  const document={createElement:element,createElementNS:element};
  const load=()=>vm.runInNewContext(code+'\nBuildLibrary',{localStorage, document});
  const plant={id:'plant',label:'Plant'}, couch={id:'couch',label:'Couch'};
  const library=load();
  const star=library.card({},plant).children[1];
  assert.equal(star.attrs['aria-pressed'],'false');
  star.onclick();
  assert.equal(star.attrs['aria-pressed'],'true');
  assert.deepEqual(Array.from(load().savedProps([plant,couch])),[plant]);
  assert.equal(load().savedProps([couch]).length,0);
  star.onclick();
  assert.equal(load().savedProps([plant,couch]).length,0);
  localStorage.getItem=()=>'{invalid';
  assert.equal(load().savedProps([plant]).length,0);
}
// Still scenery draws less often, but real edits, input and previews stay live.
{
  const state = vm.createContext({ lastBuildDrawAt:1000, cache:{}, bakeDirty:false, planDirty:false,
    drag:null, touchPts:new Set(), flashes:[], floaters:[], vanishing:[], testNotes:[], convey:null,
    performance:{ now:() => 1016 } });
  vm.runInContext(between('let activeUntil = 0;', 'function frame(now)'), state);
  assert.equal(state.drawDue(1016), false, 'still floor leaves this frame for UI work');
  assert.equal(state.drawDue(1033), true, 'idle animations continue');
  for (const [key, value] of [['planDirty',true],['bakeDirty',true],['cache',null]]) {
    const old = state[key]; state[key] = value;
    assert.equal(state.drawDue(1005), true, 'changes never wait for a pacing interval');
    state[key] = old;
  }
  state.drag = {mode:'pan'};
  assert.equal(state.drawDue(1016), true, 'drag responds even when the pointer paused');
  state.drag = null;
  state.convey = { boxCount:() => 1 };
  assert.equal(state.drawDue(1016), true, 'test ride stays smooth');
  state.convey = null;
  state.wakeFloor();
  assert.equal(state.drawDue(1016), true, 'hand on the floor wakes immediately');
  state.lastBuildDrawAt = 1500;
  assert.equal(state.drawDue(1516), false, 'settles after last input');
}
// Shelf controls count the whole catalog, independent of mounted pages. Search
// hides stale selection and always offers a way back from zero results.
{
  const code = fs.readFileSync(require.resolve('../frontend/app/build-library.js'), 'utf8');
  const document = { createElement: () => ({ setAttribute() {} }) };
  const lib = vm.runInNewContext(code + '\nBuildLibrary', { document });
  const title = {}, menu = { open:true, querySelector:() => title };
  const workspace = { dataset:{}, classList:{toggle() {}}, querySelector:() => null };
  const root = { querySelectorAll:() => [], querySelector:s => ({
    '.refit-propworkspace':workspace, '.refit-category-menu':menu
  })[s] };
  const nodes = [], host = { appendChild:n => nodes.push(n) };
  const view = { section:'decoration', category:'all', categoryLabel:'DECORATION', count:465, query:'', searching:false };
  lib.shelfHeader(root, host, view);
  assert.equal(title.textContent, 'ALL DECORATION · 465');
  let cleared = false;
  lib.shelfHeader(root, host, { ...view, count:0, query:'x404', searching:true, clearSearch() { cleared = true; } });
  assert.ok(menu.hidden && !menu.open);
  assert.match(nodes.at(-2).textContent, /x404/);
  nodes.at(-1).onclick();
  assert.ok(cleared);
}
// A full furniture library keeps keyboard entry at both ends and releases distant
// cards and thumbnail buffers. A callback from a retired shelf must be inert.
{
  const code = fs.readFileSync(require.resolve('../frontend/app/build-library.js'), 'utf8');
  let update, stopped = false;
  class IntersectionObserver {
    constructor(fn) { update = fn; }
    observe() {}
    disconnect() { stopped = true; }
  }
  const document = { createElement: () => ({
    children: [], style:{setProperty(){}}, offsetHeight:500,
    addEventListener(type, fn) { this['on'+type] = fn; },
    replaceChildren() { this.children = []; }
  }) };
  const lib = vm.runInNewContext(code + '\nBuildLibrary', { document, IntersectionObserver });
  const grid = { isConnected:true, children:[], appendChild(page) { this.children.push(page); } };
  const active = new Set(), drawn = [];
  const host = { clientHeight:400, scrollHeight:19455, top:0, get scrollTop(){return this.top;},
    set scrollTop(y){this.top=Math.min(y,this.scrollHeight-this.clientHeight);} };
  const watch = lib.pageShelf(host, grid, Array.from({length:465}, (_,i) => i), (page, specs) => {
    if (specs[0]===444) host.scrollHeight+=13; // a label wraps on the penultimate page
    page.children.push(...specs);
    specs.forEach(id => active.add(id));
    return { draw: () => drawn.push(specs[0]), release: () => specs.forEach(id => active.delete(id)) };
  });
  const pages = grid.children, at = (index, isIntersecting) => ({target:pages[index], isIntersecting});
  assert.ok(active.has(0) && active.has(464) && active.size <= 24, 'keyboard entry without creating every card');
  assert.deepEqual(drawn, [], 'offscreen keyboard targets do not load artwork');
  update([at(10,true), at(11,true)]);
  assert.ok(active.has(120) && active.has(143), 'cards load near the viewport');
  pages[10].onfocusin();
  assert.deepEqual(drawn, [120,132], 'only near pages painted exactly once');
  update([at(10,false), at(11,false)]);
  assert.ok(active.has(119) && active.has(120) && active.has(132), 'focus keeps both tab directions available');
  pages[10].onfocusout();
  update([at(23,true)]);
  assert.ok(!active.has(120) && !active.has(132) && active.has(276) && !pages[10].children.length, 'distant pages released');
  host.scrollTop=19054;
  update([at(23,false),at(37,true),at(38,true)]);
  assert.equal(host.scrollTop,19068,'one wheel movement to the end still reaches the last card when rows expand');
  update([at(37,false),at(38,false)]);
  host.scrollTop=19058;
  update([at(37,true),at(38,true)]);
  assert.equal(host.scrollTop,19058,'do not pull a user near the end down to the last row');
  host.scrollTop=0;
  update([at(37,false),at(38,false)]);
  assert.equal(host.scrollTop,0,'scrolling up is never cancelled');
  for (let i = 1; i < pages.length; i++) {
    update([at(i-1,false),at(i,true),at(23,false)]);
    assert.ok(active.size <= 48, 'bounded while scrolling');
  }
  watch.disconnect();
  update([at(12,true)]);
  assert.ok(stopped && !active.size, 'retired observer cannot repopulate the new shelf');
}
console.log('refit-flow-polish: placement ownership, single Escape cancellation, pointer release, safe search, bounded library and quiet progress PASS');
