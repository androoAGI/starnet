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
// The FINISH SETUP and STARTER cards never lie on a workflow machine: with BELT on, a machine under the card cannot be belted (12-24:
// machines in all four wanted spots sent the card back onto the first one). Clear floor anywhere, then folded small, then the
// pointer goes through it. The real positionFinCard runs here over a 1000 x 700 glass, 10 px a tile.
{
  const library = vm.runInNewContext(fs.readFileSync(require.resolve('../frontend/app/build-library.js'), 'utf8') + '\nBuildLibrary', {});
  const place = (props, { line = true, wall = null, dock = null, coach = null, bar = null } = {}) => {
    const on = new Set(line ? [] : ['refit-orders']), size = () => on.has('is-small') ? { width: 230, height: 70 } : { width: 230, height: 250 };
    const card = { style: {}, getBoundingClientRect: size, classList: { contains: k => on.has(k), toggle: (k, v) => v ? on.add(k) : on.delete(k) } };
    const s = vm.createContext({ finCardEl: card, tool: 'belt', tutorialCoaching: () => !!coach, coachRect: () => coach, finPosSig: '', uiVer: 0, geoVer: 0, zoom: 1, panX: 0, panY: 0, T: () => 10,
      finComp: line ? { key: 'l', bbox: { x1: 30, y1: 20, x2: 49, y2: 21 } } : null, cacheGeo: { origin: { tx: 10, ty: 10 } }, U: { uiZoom: () => 1 }, window: { innerWidth: 1000, innerHeight: 700 },
      cv: { width: 1000, height: 700, getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700 }) },
      root: { querySelectorAll: q => q === '.build-coach > *' && bar ? [{ getBoundingClientRect: () => bar }] : [], querySelector: q => { const b = q === '.wf-panel' ? wall : q === '.refit-dock' ? dock : null; return b && { getBoundingClientRect: () => b }; } },
      station: { props: () => props }, BuildLibrary: library });
    vm.runInContext(between('function positionFinCard() {', '/* FIRST SHIP BOOKKEEPING'), s);
    s.positionFinCard();
    const l = parseInt(card.style.left, 10), t = parseInt(card.style.top, 10), z = size();
    return { l, t, r: l + z.width, b: t + z.height, on, hits: props.filter(p => l < (p.x + p.w) * 10 && l + z.width > p.x * 10 && t < (p.y + p.h) * 10 && t + z.height > p.y * 10).length };
  };
  const at = (t, x, y) => ({ t, x, y, w: 2, h: 2 });
  // the line stands at tiles 40..59, 30..31; the others right of it, left of it, under it and above it, as in the report
  const own = [at('intake', 40, 30), at('bay', 50, 30), at('outbox', 58, 30)];
  const crowd = own.concat([at('intake', 64, 34), at('bay', 72, 40), at('bay', 30, 34), at('outbox', 40, 42), at('bay', 50, 44), at('bay', 45, 14), at('intake', 55, 20)]);
  assert.equal(place(own).l, 614, 'with clear floor beside the line the card stands right of it, as before');
  const c = place(crowd);
  assert.equal(c.hits, 0, 'machines on every side of the line: the card still lies on none of them');
  assert.ok(c.l >= 8 && c.r <= 992 && c.t >= 56 && c.b <= 692 && !c.on.has('is-small') && !c.on.has('is-through'), '...whole, on the glass');
  const w = place(crowd, { wall: { left: 700, width: 300 }, dock: { left: 10, right: 210, top: 60, width: 200 } });
  assert.ok(w.hits === 0 && w.l >= 220 && w.r <= 692, '...between the library and the Workflow panel');
  const says = { left: 300, top: 640, right: 700, bottom: 670, width: 400 }, low = place(own.concat([at('bay', 64, 30)]), { bar: says });
  assert.ok(low.hits === 0 && !(low.l < says.right && low.r > says.left && low.t < says.bottom && low.b > says.top), 'nor over the line at the bottom that says what to do now');
  const full = (gapX, gapY) => { const out = []; for (let x = 0; x < 100; x += 4) for (let y = 4; y < 70; y += 4) if (!(x > gapX - 4 && x < gapX + 24 && y > gapY - 4 && y < gapY + 8)) out.push(at('bay', x, y)); return out; };
  const small = place(full(40, 52));
  assert.ok(small.hits === 0 && small.on.has('is-small') && !small.on.has('is-through'), 'room for the head only: the card folds and still covers no machine');
  assert.ok(place(full(-99, -99)).on.has('is-through'), 'a floor full of machines: the pointer goes through the card, so a belt can always be drawn');
  assert.equal(place([at('bay', 80, 10), at('outbox', 90, 14)], { line: false }).hits, 0, 'the starter card in its corner covers no machine either');
  const bubble = { left: 600, top: 280, right: 900, bottom: 400 }, under = place(own, { coach: bubble });
  assert.ok(under.t === 410 || under.r <= 600 || under.l >= 900 || under.b <= 280, 'a coach bubble is never covered');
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
