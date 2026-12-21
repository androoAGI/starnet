/* Station glass window controller. Uses the existing windows, controls and real data. */
(() => {
  'use strict';
  if (!document.body.classList.contains('glass-demo')) return;
  // A single set of 16px outline icons. The button text supplies each accessible name.
  const dockIcons = {
    crew: '<circle cx="6" cy="5" r="2.7"/><path d="M1.5 14v-1a4.5 3.5 0 0 1 9 0v1M11 2.6a2.6 2.6 0 0 1 0 5M12.5 10q2 1 2 3v1"/>',
    work: '<rect x="1.5" y="4.5" width="13" height="9" rx="1.6"/><path d="M5.5 4V2h5v2M2 8q6 2.5 12 0M8 8.5v2"/>',
    build: '<path d="m2 5 6-3.2L14 5 8 8.2zM2 5v6l6 3.2 6-3.2V5M8 8.2v6M5 3.4l6 3.2"/>',
    connect: '<path d="m6.5 6 3-3a3 3 0 0 1 4.2 4.2l-2 2M9.5 10l-3 3a3 3 0 1 1-4.2-4.2l2-2M6 10l4-4"/>',
    apps: '<rect x="2" y="2" width="4.5" height="4.5" rx="1"/><rect x="9.5" y="2" width="4.5" height="4.5" rx="1"/><rect x="2" y="9.5" width="4.5" height="4.5" rx="1"/><rect x="9.5" y="9.5" width="4.5" height="4.5" rx="1"/>',
    system: null
  };
  Object.entries(dockIcons).forEach(([group, paths]) => {
    const icon = document.querySelector('.bb-group[data-group="'+group+'"] > .bb-grp .bb-gi');
    if (icon) { icon.setAttribute('aria-hidden','true'); icon.innerHTML = group === 'system' ? RailIcons.svg('gear') : '<svg viewBox="0 0 16 16" focusable="false" aria-hidden="true">'+paths+'</svg>'; }
  });

  const windowPaths = {
    maximize:'M3 3h10v10H3zM3 5h10',
    restore:'M6 3h7v7M3 6h7v7H3z',
    minimize:'M3 11h10',
    close:'M4 4l8 8M12 4l-8 8'
  };
  const svgIcon = path => '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="'+path+'"/></svg>';
  function paintWindowButton(button, kind, label) {
    button.classList.add('gd-window-button');
    button.setAttribute('aria-label',label); button.setAttribute('data-tip',label);
    if (button.dataset.glyph !== kind) { button.innerHTML=svgIcon(windowPaths[kind]);button.dataset.glyph=kind; }
  }
  const menuPaths = {
    agents:'M5 2h6v5H5zM3 14v-4h10v4',
    recruit:'M3 3h4v4H3zM1 14v-4h8v4M12 4v6M9 7h6',
    commander:'M4 3h8v10H4zM6 6h4M6 9h4',
    tasks:'M2 3h4v4H2zM8 5h6M2 10h4v4H2zM8 12h6',
    deliverables:'M2 5h12v9H2zM2 5l3-3h6l3 3M6 8h4',
    recipes:'M3 2h10v12H3zM6 5h4M6 8h4M6 11h2',
    automation:'M3 6V3h10v4M11 5l2 2 2-2M13 10v3H3V9M1 11l2-2 2 2',
    quests:'M4 14V2h8l-2 3 2 3H4',
    workflows:'M1 6h3v4H1zM6.5 6h3v4h-3zM12 6h3v4h-3zM4 8h2.5M9.5 8H12',
    refit:'M2 3h12v10H2zM7 3v10M7 8h7',
    connectors:'M3 2v4M7 2v4M2 6h6v4H2zM5 10v3h8V9',
    messaging:'M2 3h12v9H7l-3 2v-2H2zM5 6h6M5 9h4',
    manual:'M8 4L2 2v10l6 2 6-2V2zM8 4v10',
    settings:'M2 4h12M2 8h12M2 12h12M5 2v4M11 6v4M7 10v4',
    updates:'M8 12V2M4 6l4-4 4 4M2 11v3h12v-3',
    notifs:'M5 3h6v7l2 2H3l2-2zM7 14h2',
    apps:'M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z',
    newapp:'M2 2h12v12H2zM8 5v6M5 8h6'
  };
  document.querySelectorAll('#bottombar .bb-menu .bb').forEach(button=>{
    const key=button.dataset.term || ({'bb-recruit':'recruit','bb-missions':'recipes','bb-build':'refit','bb-newapp':'newapp','bb-newapp-build':'newapp','bb-mywork':'tasks','bb-automate':'automation','bb-connect':'connectors'})[button.id];
    const icon=button.querySelector('.bb-i');
    if(icon && menuPaths[key]){icon.setAttribute('aria-hidden','true');icon.innerHTML=svgIcon(menuPaths[key]);}
  });

  const states = new Map();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  // Exactly one compositor animation owns a sheet. Superseded exits must never hide a restored window.
  function cancelMotion(w, s) {
    if (s.motion) { s.motion.onfinish = null; s.motion.cancel(); s.motion = null; }
    w.style.willChange = '';
  }
  function moveSheet(w, s, showing, done = () => {}) {
    const travel = s.bell ? '0 -12px' : '0 64px';
    const current = s.motion ? getComputedStyle(w) : null;
    const from = current
      ? {translate:current.translate, opacity:current.opacity}
      : {translate:showing ? travel : '0 0', opacity:showing ? 0 : 1};
    cancelMotion(w,s);
    s.exiting = !showing;
    w.inert = !showing;
    if (showing) seat(w,s);
    // a ONE MENU tab switch (stationui switchFamilyTab) swaps windows in place: no sheet travel either way
    const famSwitch = typeof document !== 'undefined' && !!document.body && document.body.hasAttribute('data-fam-switch');
    if (reducedMotion.matches || famSwitch) { done(); return; }
    const style = getComputedStyle(w);
    const duration = parseFloat(style.getPropertyValue('--t-med')) || 220;
    w.style.willChange = 'translate, opacity';
    const animation = w.animate([from, {translate:showing ? '0 0' : travel, opacity:showing ? 1 : 0}], {
      duration, easing:style.getPropertyValue(showing ? '--ease-out' : '--ease-soft').trim() || 'ease-out', fill:'both'
    });
    s.motion = animation;
    animation.onfinish = () => {
      if (s.motion !== animation) return;
      s.motion = null;
      w.style.willChange = '';
      // Hide/remove before releasing the transparent frame, so there is no one-frame flash.
      done();
      animation.cancel();
    };
  }
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) states.forEach(s => { if (s.motion) s.motion.finish(); });
  });
  const zoom = () => Number.parseFloat(getComputedStyle(document.body).zoom) || 1;
  const rect = el => el && el.getBoundingClientRect();
  // A bar that is not on screen (HUD mode hides #topbar/#bottombar) measures as a zero rect; seating
  // against it put sheets at a negative top, off-screen. A hidden bar is no bar; in the HUD the deck is the top edge.
  const shown = r => (r && r.width > 0 && r.height > 0 ? r : null);
  function band() {
    const z = zoom();
    const top = shown(rect(document.querySelector('#topbar'))) || shown(rect(document.querySelector('#hud-deck')));
    const bottom = shown(rect(document.querySelector('#bottombar')));
    const left = rect(document.querySelector('#left')), right = rect(document.querySelector('#chat-panel'));
    let x = left && left.width ? left.right + 10 : 12;
    let end = right && right.width ? right.left - 10 : innerWidth - 12;
    // The Work strip follows the rails even where a full sheet would span them.
    const stage = shown(rect(document.querySelector('#stage-wrap')));
    const center = stage ? { left: (stage.left + 4)/z, width: (stage.width - 8)/z } : null;
    if (end - x < 520) { x = 12; end = innerWidth - 12; }
    return { center, x:x/z, width:(end-x)/z, top:((top ? top.bottom : 0)+10)/z, bottom:((bottom ? bottom.top : innerHeight)-10)/z };
  }
  function seat(w, s, animate = false, measuredBand) {
    if (!w.isConnected || w._closing || s.exiting || w.classList.contains('term-min-hidden') || !s.docked) return;
    const b = measuredBand || band(), available = Math.max(160,b.bottom-b.top);
    // Catalogs need room below their search/category controls on first open.
    // An explicit drag/keyboard height still wins, exactly as for every other sheet.
    const catalog = w.classList.contains('mkt-window') && w.querySelector('.mkt-stage');
    // The BROWSER window shows a whole web page: at 56% of the band the page is a letterbox strip.
    const page = w.classList.contains('browser-win');
    // The WORKFLOWS window is a work surface: the job, the step working on it and the whole result want the room (2026-09-30).
    const work = w.classList.contains('wfw-win');
    if (work) {
      const center = b.center && b.center.width >= 310 ? b.center : { left:b.x, width:b.width };
      for (const [key, value] of Object.entries(center)) {
        const prop = '--strip-'+key;
        if (w.style.getPropertyValue(prop) !== value+'px') w.style.setProperty(prop, value+'px');
      }
    }
    // The ADD AGENTS picker is a roster you pick from: at 56% its add list showed one agent and a half (walk 10-14 #9).
    // Its two lists keep floors (two agents to add, one member); on a short screen 80% is under them, so it opens as tall as
    // its own overflow says they need (review 10-14: DONE sat 18px under the fold at 1366x768) — still capped by the band.
    const roster = w.classList.contains('gc-picker-win'), rosterBody = roster && w.querySelector('.term-body');
    const rosterNeed = rosterBody ? w.offsetHeight - rosterBody.clientHeight + rosterBody.scrollHeight : 0;
    // The rail windows (CONNECT, SETTINGS, the dossiers, MY WORK, AUTOMATE …) are pages you read and pick from: at 56% a
    // newcomer met a ~470px porthole onto thousands of px, and CONNECT showed its intro but not one service (UX night 10-25).
    // Sibling tabs keep an identical reading height, even on short lists or in the Recruitment Bay.
    const family = !!w.querySelector('.fam-tabs');
    const reading = family || (w.classList.contains('console') && !w.classList.contains('notifs-win'));
    // Reserve room for the desk's tool view and its Stop controls, or the
    // Apps starter, three-line editor and a second row of examples at large text.
    // A shorter band or a manual resize still wins below.
    const preferred = w.classList.contains('desk-win') ? Math.max(492, available * .8)
      : w.classList.contains('apps-win') ? Math.max(492, available * .56)
      : w.classList.contains('cf-bench') ? Math.min(670,available*.94) : catalog && !family ? Math.max(available * .75, w.offsetHeight - catalog.offsetHeight + 260) : page ? available * .82 : work ? available * .8 : roster ? Math.max(available * .8, rosterNeed) : reading ? available * .8 : available * .56;
    const h = s.expanded ? available : Math.min(available, Math.max(220, s.height || preferred));
    w.style.animation = 'none'; w.style.transform = 'none';
    const geometry = {left:b.x+'px',top:(b.bottom-h)+'px',width:b.width+'px',height:h+'px',maxWidth:b.width+'px',maxHeight:available+'px'};
    // Notifications drop from the top-right bell. The same registered window
    // keeps its live list, shortcuts, resize, maximize and focus behavior.
    if (s.bell && !s.expanded) {
      const z = zoom(), right = (innerWidth - 10) / z, width = Math.min(452, (innerWidth - 20) / z);
      Object.assign(geometry, { left:(right-width)+'px', top:b.top+'px', width:width+'px',
        maxWidth:width+'px', height:Math.min(available, Math.max(220, s.height || 530))+'px' });
    }
    Object.entries(geometry).forEach(([key,value]) => { if(w.style[key] !== value) w.style[key] = value; });
    w.classList.add('term-moved','gd-docked');
    if (work || s.bell) w.classList.toggle('gd-sized', !!s.height || s.expanded);
    paintWindowButton(s.expand, s.expanded ? 'restore' : 'maximize', s.expanded ? 'Restore window size' : 'Maximize window');
    s.expand.setAttribute('aria-expanded',String(s.expanded));
    s.dock.hidden = true;
    if (animate) moveSheet(w,s,true);
  }
  function attach(w) {
    if (states.has(w) || w.classList.contains('pw')) return;
    const head = w.querySelector('.term-head'); if (!head) return;
    const saved = w._readDockState ? w._readDockState() : {};
    const s = {docked:true,bell:w.classList.contains('notifs-win'),expanded:saved.expanded === true,height:Number.isFinite(saved.height) && saved.height > 0 ? saved.height : null}; states.set(w,s);
    const remember = () => { if (w._saveDockState) w._saveDockState(s); };
    w.classList.add('gd-sheet');
    w._fitDockedSheet = () => { if (!s.docked) return false; seat(w,s); return true; };
    // a tab swap that carried another window's docked height in AFTER this sheet mounted: take it and re-seat
    w._reseatDock = () => {
      const d = w._readDockState ? w._readDockState() : {};
      s.docked = true; s.expanded = d.expanded === true; s.height = Number.isFinite(d.height) && d.height > 0 ? d.height : null;
      seat(w,s);
    };
    w._animateSheet = (phase, done) => moveSheet(w,s,phase === 'restore',done);
    const controls = document.createElement('span'); controls.className = 'gd-controls';
    const button = (label, action) => {
      const b = document.createElement('button'); b.type='button'; b.textContent=label;
      b.addEventListener('mousedown', e=>e.stopPropagation());
      b.addEventListener('dblclick', e=>e.stopPropagation());
      b.addEventListener('click',e=>{e.stopPropagation();action();}); controls.append(b); return b;
    };
    s.dock = button('DOCK',()=>{s.docked=true;s.expanded=false;seat(w,s,true);remember();});
    paintWindowButton(button('MINIMIZE',()=>w._minimize()),'minimize','Minimize window');
    s.expand = button('EXPAND',()=>{
      if (!s.docked) s.docked=true;
      s.expanded=!s.expanded;seat(w,s);remember();
    });
    const close=head.querySelector('.term-x');
    if(close){
      paintWindowButton(close,'close',close.getAttribute('aria-label') || 'Close window');
      close.addEventListener('mousedown',e=>e.stopPropagation());
      close.addEventListener('dblclick',e=>e.stopPropagation());
    }
    head.addEventListener('dblclick',e=>{
      if(e.target.closest('button'))return;
      e.preventDefault();e.stopImmediatePropagation();w._minimize();
    },true);
    head.insertBefore(controls,head.querySelector('.term-x'));
    const pull = document.createElement('button'); pull.className='gd-pull'; pull.type='button';
    pull.setAttribute('aria-label','Resize panel height. Drag or use arrow keys.');
    pull.title = 'Drag up or down to resize · Double-click to reset';
    (s.bell ? w : head).append(pull);
    let drag = null;
    pull.addEventListener('mousedown',e=>e.stopPropagation());
    pull.addEventListener('dblclick',e=>{
      e.stopPropagation(); s.docked=true; s.expanded=false; s.height=null;
      seat(w,s); remember();
    });
    pull.addEventListener('pointerdown',e=>{
      if(e.button!==0)return;
      e.preventDefault();e.stopPropagation();cancelMotion(w,s);s.docked=true;s.expanded=false;
      drag={y:e.clientY,h:w.getBoundingClientRect().height/zoom()};pull.setPointerCapture(e.pointerId);
    });
    pull.addEventListener('pointermove',e=>{
      if(!drag)return;
      s.height=Math.max(220,drag.h+(s.bell ? -1 : 1)*(drag.y-e.clientY)/zoom());seat(w,s);
    });
    const finish=()=>{if(drag)remember();drag=null;};pull.addEventListener('pointerup',finish);pull.addEventListener('pointercancel',finish);
    pull.addEventListener('keydown',e=>{
      if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
      e.preventDefault();e.stopPropagation();s.docked=true;
      if(e.key==='Home'){s.expanded=false;s.height=220;}
      else if(e.key==='End'){s.expanded=true;}
      else {s.expanded=false;s.height=Math.max(220,w.getBoundingClientRect().height/zoom()+((e.key==='ArrowUp') !== s.bell ? 40 : -40));}
      seat(w,s);remember();
    });
    head.addEventListener('mousedown',e=>{
      if(e.target.closest('button'))return;
      // Bake a partially entered sheet's visual position before the shared drag handler reads it.
      if(s.motion) {
        const r = w.getBoundingClientRect(), z = zoom();
        cancelMotion(w,s);w.style.left=r.left/z+'px';w.style.top=r.top/z+'px';
      }
      const startX=e.clientX, startY=e.clientY;
      let moved=false;
      const move=ev=>{
        if(moved || Math.hypot(ev.clientX-startX,ev.clientY-startY)<4)return;
        // Work can sit in a narrower center column than the other sheets.
        // Carry its visible dimensions into the free window on detachment.
        if (w.classList.contains('ws-docked')) {
          const r = w.getBoundingClientRect(), z = zoom();
          w.style.width = r.width/z+'px'; w.style.height = r.height/z+'px';
        }
        moved=true;s.docked=false;s.expanded=false;s.dock.hidden=false;paintWindowButton(s.expand,'maximize','Maximize window');
        s.expand.setAttribute('aria-expanded','false');w.classList.remove('gd-docked');
        w.style.maxWidth='calc(100vw * var(--sn-unzoom,1) - 24px)';
      };
      window.addEventListener('mousemove',move);
      window.addEventListener('mouseup',()=>{
        window.removeEventListener('mousemove',move);
        if(!moved){w._lastDragMoved=false;seat(w,s);}
      },{once:true});
    },true);
    // Mutation delivery happens before paint: no centered CRT frame before docking.
    seat(w,s,true);
  }
  const host=document.querySelector('#terms'); if(!host)return;
  // stationui seats a new window through this the moment its empty frame mounts, before the builder fills it (one full layout
  // of the content, at the docked width); the observer below still catches any window added some other way
  host._seatSheet = w => { if (!states.has(w)) attach(w); };
  const update=()=>{
    states.forEach((s,w)=>{if(!w.isConnected){cancelMotion(w,s);states.delete(w);}});
    host.querySelectorAll('.term').forEach(w=>{if(!states.has(w))attach(w);});
  };
  new MutationObserver(update).observe(host,{childList:true});
  let layoutFrame = 0;
  const queueLayout = () => {
    if(layoutFrame) return;
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = 0;
      const b = band();
      states.forEach((s,w)=>seat(w,s,false,b));
    });
  };
  const layout=new ResizeObserver(queueLayout);
  ['#topbar','#bottombar','#left','#chat-panel','#stage-wrap'].forEach(sel=>{const el=document.querySelector(sel);if(el)layout.observe(el);});
  window.addEventListener('resize',queueLayout);
  update();
})();
