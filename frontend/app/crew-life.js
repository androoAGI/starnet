/* Off-duty habits and short conversations use the existing world clock.
   The engine owns bodies, motion, work and permissions. No timers or side effects outside that simulation. */
'use strict';

const CrewLife = (() => {
  function create(api) {
    const {
      chatHot, chatFocusBody, crewIsAwaiting, reduceMotion, endEncounter, bodyForAgent, endGathering,
      clearTraffic, seizeFromIdle, propInUse, mayTouchProp, isWorkstationProp, zoneFor, propUse, tileInZone,
      planCouchSit, planSeat, useApproach, setPathTo, arrive, tileOf, deskPropFor, bodyPosX, bodyPosY,
      losClear, dirToward, bodiesInSight, participantBodies, glyphRnd, dialectFor, glyphPhrase, setTalking
    } = api;

    function freeForLife(b, now) {
      return b && !b.unplaced && !b.working && !b._addressed && !b.lying && !b.gather &&
        b.goal !== 'sleep' && b.goal !== 'awaiting' && b.goal !== 'awaitwalk' &&
        b.goal !== 'work' && b.goal !== 'summon' && b.goal !== 'fetch' &&
        (b === api.agent ? api.activity === 'idle' && !api.awaitPrompt : !(b.workUntil > now) && !crewIsAwaiting(b)) &&
        !(chatHot(now) && chatFocusBody() === b);
    }

    // Direction is independent of the walk cycle. The rig drops a cue once
    // its physical context has changed, even when its actor is off camera.
    function playCue(b,kind,start,ms,dir) {
      if (reduceMotion()) return;
      b._acting={kind,dir,start,end:start+ms};
    }
    function offDutyCut(b, now, remember) {
      if (remember && (b.goal === 'use'||b.goal === 'lounge') && b.usingProp && !b.target && b.useUntil-now>1600) {
        b._returnVisit = {id:b.usingProp,watch:b.watchProp,expires:now+120000,face:b.useFace};
      }
      if (b.social) endEncounter(now);
      if(b._acting?.partner){
        const peer=bodyForAgent(b._acting.partner);
        if(peer?._acting?.partner===b.id)peer._acting=null;
      }
      if (b.gather) endGathering(now,false);
      const plan=api.trafficPlans.get(b); if(plan)clearTraffic(plan);
      b._acting=null; b.glance=null; b.trackUntil=0; b.chatter=null; b.stretchUntil=0;
      b.glanceCd=now+1000; b._speechEase=0; b._poseFade=null; b._poseLast=null;
      b.speaking=false; b.talking=false; b.pauseUntil=0; b.stilling=false;
      if(b.say && b.say.until>now && !b.working)b.say={text:'',until:0};
      b.target=null; b.pathPts=null; b.state='idle'; b.sitting=false;
      seizeFromIdle(b);
    }
    function comeToAttention(b, now) {
      offDutyCut(b, now, true);
      b._addressed=true; b.dir='south'; b._rA=null;
    }
    function standDown(b, now) {

      if(b!==api.agent && (b.working||b._addressed)){
        const plan=api.trafficPlans.get(b);if(plan)clearTraffic(plan);
        b.target=null;b.pathPts=null;b.state='idle';b.sitting=false;b.spd=0;
      }
      b._addressed=false; b.lastTaskAt=now;
      b.idleUntil=Math.max(now+1050,b.idleUntil||0);
      playCue(b,'settle',now,940,null);
    }
    // Reuse a prop ID, never old coordinates, seat claims or paths. A rebuild,
    // new assignment, occupied stool or short interruption can cancel the return.
    function resumeBreak(now) {
      const m=api.self._returnVisit;
      api.self._returnVisit=null;
      if(!m || now>m.expires || !api.geo || !api.geo.props || propInUse(m.id))return false;
      const p=api.geo.props.find(v=>v.id===m.id);
      if(!p || !mayTouchProp(api.self.id,p) || isWorkstationProp(p.t))return false;
      const zone=zoneFor(api.self),use=propUse(p);
      if(!tileInZone(zone,p.x,p.y) || (!use && !breakKinds[p.t]))return false;
      if(use?.kind==='couch'){
        const screen=m.watch && api.geo.props.some(q=>q.id===m.watch && propUse(q)?.kind==='tv');
        return planCouchSit(now,p,screen?m.watch:null,m.face,zone);
      }
      if(use?.kind==='seat')return planSeat(now,p,zone);
      if(use?.kind==='bed')return false;
      return approachOffDuty(p,zone,now,use);
    }
    function approachOffDuty(p,zone,now,u){
      const a=PropAnchor.deriveAnchor(p,api.geo,{approach:u?useApproach(u,p):'south',extra:api.blocked});
      if(!a || !tileInZone(zone,a.tx,a.ty) || !setPathTo({x:a.tx,y:a.ty}))return false;
      api.self.goal='use';api.self.usingProp=p.id;api.self.useFace=a.face;api.self.useSit=false;
      if(!api.self.target)arrive(now);
      return true;
    }
    // Index the physical furnishings once per projection. Cache just references,
    // never reservations. Skip the hundreds of floor details on later decisions.
    let fittingsFor=null, stops=null, socialFurniture=null;
    const breakKinds={small_viewport:'horizon',viewport:'horizon',helm_viewport:'horizon',
      terrarium:'garden',industrial_planter:'garden',herb_rack:'garden',reading_shelf:'read',
      book_cubby:'read',record_shelf:'read',modelship:'read',helmet_locker:'kit',industrial_locker:'kit',
      quarters_lockerbank:'kit',coffee:'coffee',coffee_counter:'coffee',water_cooler:'coffee',
      industrial_bench:'seat',couch:'couch',pinball:'arcade',arcade_rocket:'arcade',arcade_racer:'arcade',
      quarters_vending:'vend',grand_jukebox:'juke'};
    function indexFittings(){
      if(fittingsFor===api.geo.props)return;
      fittingsFor=api.geo.props;stops=[];socialFurniture=[];
      for(const p of fittingsFor){
        const use=propUse(p),kind=breakKinds[p.t];
        if(use)socialFurniture.push(p);
        if(kind&&!isWorkstationProp(p.t)&&!p.agentId && (use||!(kind==='seat'||kind==='couch')))
          stops.push({p,kind,use});
      }
    }
    function aptitudes(b) {
      if(b._habit)return b._habit;
      const p=b.pers || {curious:1,restless:1,homebody:1,chatty:1}, choice=[
        ['kit',p.curious*.65+p.homebody*.35],['garden',p.curious],['coffee',p.chatty],
        ['read',p.homebody],['horizon',1.44-p.restless*.6],['arcade',p.restless]];
      let best=-1,style;
      for(const [k,w] of choice) {
        const rank=w+(U.hash(b.id+':off:'+k)%80)/160;
        if(rank>best){best=rank;style=k;}
      }
      b._habit={style,hand:U.hash(b.id+':hand')%2?1:-1,
        pace:p.restless>1.10?.84:p.homebody>.98?1.18:1};
      return b._habit;
    }
    function takeFive(now) {
      if(!api.geo?.props || now<(api.self._nextStop||0) || api.self.goal || api.self.target)return false;
      api.self._nextStop=now+U.irnd(18000,39000);
      const {style}=aptitudes(api.self);
      if(!U.chance(.64))return false;
      indexFittings();
      const zone=zoneFor(api.self), t=tileOf(api.self.px,api.self.py),room=api.roomOfLocalTile(t.x,t.y);
      if(!room)return false;
      // One local decision, one ordinary path request at most. Prefer a personal
      // ritual but don't displace somebody or seek out a room beyond the leash.
      let selected=null,best=-1;
      for(const s of stops){
        const p=s.p;
        if(p.id===api.self._lastStop||!tileInZone(zone,p.x,p.y)||api.roomOfLocalTile(p.x,p.y)!==room)continue;
        if(!mayTouchProp(api.self.id,p)||propInUse(p.id))continue;
        const score=(s.kind===style?2.15:1)*U.rnd(.1,1);
        if(score>best){selected=s;best=score;}
      }
      if(!selected)return false;
      const {p,use}=selected;
      const ok=use?.kind==='couch'?planCouchSit(now,p,null,'south',zone):
        use?.kind==='seat'?planSeat(now,p,zone):approachOffDuty(p,zone,now,use);
      if(ok)api.self._lastStop=p.id;
      return ok;
    }
    // A real machine starts nearby. Give the closest idle observer who can
    // see it one glance. The station-wide gate is checked before any search.
    let noticeAfter = 0;
    function noticeMachine(aid, now, dockId) {
      if(!api.geo || now<noticeAfter || reduceMotion())return;
      noticeAfter=now+12000;
      const p=dockId?api.geo.props.find(q=>q.id===dockId):deskPropFor(aid);
      if(!p)return;
      const x=(p.x+p.w*.5)*api.T, y=(p.y+p.h)*api.T;
      let seen=null,d=4.6*api.T;
      for (const b of api.allBodies()) {
        if(b.id===aid || b.target || b.social || b.stilling && b.restSettled || !freeForLife(b,now))continue;
        const dist=Math.hypot(bodyPosX(b)-x,bodyPosY(b)-y);
        if(dist>=d || dist<.5*api.T || now<(b._noticed||0))continue;
        const tile=tileOf(b.px,b.py);
        if(!losClear(tile.x,tile.y,p.x,p.y))continue;
        d=dist;seen=b;
      }
      if(!seen)return;
      seen._noticed=now+28000;
      playCue(seen,'look',now+180,1040,dirToward(bodyPosX(seen),bodyPosY(seen),x,y));
    }
    function welcomeSitter(b,now) {
      if(api.socialBeat || now<(b.ackCd||0))return;
      for(const other of api.allBodies()){
        if(other===b || !other.seated || other.social || !freeForLife(other,now) || now<(other.ackCd||0) ||
           other.useUntil-now<2300||!bodiesInSight(other,b))continue;
        const dx=bodyPosX(b)-bodyPosX(other),dy=bodyPosY(b)-bodyPosY(other);
        if(Math.abs(dx)<api.T*.6 || Math.hypot(dx,dy)>2.8*api.T)continue;
        const to=dx>0?'east':'west';
        playCue(other,'look',now+230,1360,to);playCue(b,'nod',now+880,730,api.OPP[to]);
        other.ackCd=b.ackCd=now+38000;
        if(other._acting && b._acting){other._acting.partner=b.id;b._acting.partner=other.id;}
        return;
      }
    }

    function beginBreak(b,now){
      if(!freeForLife(b,now)||reduceMotion())return;
      const p=api.geo.props.find(p=>p.id===b.usingProp);
      if(!p)return;
      const style=aptitudes(b),kind=breakKinds[p.t]||propUse(p)?.kind;
      const seated=b.sitting||b.seated, duration=style.pace;
      let cue='lean';
      if(seated)cue='rest';
      else if(kind==='kit')cue='check';
      else if(kind==='horizon')cue='watch';
      else if(kind==='coffee'||kind==='vend'||kind==='arcade'||kind==='pinball'||kind==='juke'||kind==='dj')cue='reach';
      else if(kind==='garden'||kind==='read')cue='study';
      const span=seated?Math.min(b.useUntil-now-40,12000):Math.min(b.useUntil-now-140,Math.round((cue==='watch'?5700:3100)*duration));
      if(span>700)playCue(b,cue,now,span,b.useFace);
      if(b.seated)welcomeSitter(b,now);
    }
    // A passing greeting and its reply share the existing sightline check.
    // The visitor keeps walking. No path or reservation is changed.
    function canGreet(b,now) {
      return freeForLife(b,now) && !b.target && !(b._acting?.kind === 'reach' && now < b._acting.end);
    }
    function greetInPassing(me,other,now,dur){
      if(!freeForLife(other,now)||!freeForLife(me,now)||other._acting?.duet)return false;
      const to=dirToward(bodyPosX(me),bodyPosY(me),other.px,other.py);
      const from=dirToward(other.px,other.py,bodyPosX(me),bodyPosY(me));
      playCue(me,'look',now,dur+180,to);
      playCue(other,'nod',now+165,590,from);
      if(me._acting&&other._acting){me._acting.partner=other.id;other._acting.partner=me.id;}
      return true;
    }

    // The exchange runs on the existing social slot. A score is made once, on
    // arrival of the last crewmate. No speech on the walk, no turn-clock polling,
    // no async callbacks to outlive a summon. Every time below is an offset.
    function conversationAngle(b,x,y) {
      const dx=x-b.px,dy=y-b.py;
      if(Math.min(Math.abs(dx),Math.abs(dy))>.42*Math.max(Math.abs(dx),Math.abs(dy)))
        return (dy<0?'north-':'south-')+(dx<0?'west':'east');
      return dirToward(b.px,b.py,x,y);
    }
    function crewExchange(s, now) {
      const party = participantBodies(s);
      if (party.length !== s.ids.length) return null;
      const n = party.length;
      for (let i = 0; i < n; i++) {
        const b = party[i];
        if (!b.social || b.social.phase !== 'hold') return null;
        for (let j = 0; j < i; j++) {
          const a = party[j];
          const dist = Math.hypot(a.px - b.px, a.py - b.py);
          if (dist < 0.63 * api.T || dist > 3.55 * api.T || !bodiesInSight(a, b)) return null;
        }
      }
      // A pair side by side can briefly look at the same piece of equipment.
      // Probe the existing occupancy mask up to four tiles away. Both lines
      // have to end on the same front, in this room, with no intervening wall.
      function sharedView() {
        if (n !== 2 || s.kind !== 'huddle' || !api.geo.blockedTiles || !api.geo.zoneGrid) return null;
        const a = tileOf(party[0].px, party[0].py), b = tileOf(party[1].px, party[1].py);
        if (a.y !== b.y || a.x === b.x) return null;
        const room = api.geo.zoneGrid[api.geo.idx(a.x, a.y)];
        if (room == null || api.geo.zoneGrid[api.geo.idx(b.x, b.y)] !== room) return null;
        for (const dy of [-1, 1]) {
          for (let k = 1; k <= 4; k++) {
            const y = a.y + k * dy;
            if (y < 0 || y >= api.geo.ROWS || api.geo.zoneGrid[api.geo.idx(a.x,y)] !== room ||
                api.geo.zoneGrid[api.geo.idx(b.x,y)] !== room) break;
            const l = api.geo.blockedTiles.has(a.x + ',' + y), r = api.geo.blockedTiles.has(b.x + ',' + y);
            if (!l && !r) continue;
            if (l && r && losClear(a.x, a.y, a.x, y) && losClear(b.x, b.y, b.x, y)) return dy < 0 ? 'north' : 'south';
            break;
          }
        }
        return null;
      }
      const view = sharedView();
      // The first arrival may have watched its partner approach from a
      // different direction. Let the stance settle toward the actual group.
      for(const b of party){
        let x=0,y=0;
        for(const p of party)if(b!==p){x+=p.px;y+=p.py;}
        b.dir=dirToward(b.px,b.py,x/(n-1),y/(n-1));
        b.social.stance=conversationAngle(b,x/(n-1),y/(n-1));
        aptitudes(b);
      }
      const rnd = glyphRnd(U.hash(s.ids.join('/') + '/' + Math.floor(s.startedAt)));
      const cues = party.map(() => []);

      const face = (i,j)=>conversationAngle(party[i],party[j].px,party[j].py);
      const cue = (i, at, span, kind, dir, words) => cues[i].push({ at, stop: at + span, kind, dir, words });
      // Questions, clipped replies and longer observations have different lengths.
      // A responder can echo the last sign they recognise, in their own dialect.
      const first = rnd() < .7 ? 0 : 1;
      const other = 1 - first;
      const order = n === 3
        ? (rnd() < .5 ? [first, other, 2, first] : [first, 2, first, other, 2])
        : (rnd() < .5 ? [first, other, first] : [first, other, first, other]);
      for (let i = 0; i < n; i++) {
        const lead = i === first;
        cue(i, lead ? 0 : 150 + i * 50, lead ? 480 : 420, lead ? 'look' : 'settle', face(i, lead ? other : first));
      }
      let t = 720 + Math.round(rnd() * 240), last = null;
      for (let k = 0; k < order.length; k++) {
        const i = order[k], j = order[k + 1] ?? order[k - 1];
        const actor = party[i], dialect = dialectFor(actor);
        const brief = k === 1 || (k > 1 && k === order.length - 1);
        const span = Math.min(api.TALK_SPEAK_MS, Math.round((brief ? 530 : 845) + rnd() * 175 + (actor.pers?.chatty || 1) * 110));
        const words = glyphPhrase(U.hash(String(actor.id) + '@' + Math.round(now + t)), dialect);
        words.length = Math.min(words.length, brief ? 1 : 2);
        if (brief) words[0].length = Math.min(words[0].length, 3);
        if (last && (k === 1 || rnd() < .4)) {
          const echo = last[last.length - 1].find(g => dialect.includes(g));
          if (echo !== undefined) words[0][0] = echo;
        }
        last = words;
        cue(i, t, span, 'tell', face(i, j), words);
        for (let h = 0; h < n; h++) if (h !== i) {
          const lag = Math.round(110 + 160 * rnd());
          cue(h, t + lag, span - lag, 'listen', face(h, i));
        }
        t += span;
        if (k === 1 && view) {
          // One looks away and the other follows a fraction later. Their bodies
          // stay oriented toward each other until they take in the view together.
          cue(i, t + 210, 1440, 'look', view);
          cue(j, t + 640, 1180, 'look', view);
          t += 2050;
        } else if (k + 1 < order.length) {
          if (k === 0 || (k === 2 && rnd() < .55)) {
            cue(j, t + 65, 450, 'nod', face(j, i));
            t += 650 + Math.round(rnd() * 240);
          } else t += 370 + Math.round(rnd() * 240);
        }
      }
      const lastSpeaker = order[order.length - 1], receiver = order[order.length - 2];
      cue(receiver, t + 185, 520, 'nod', face(receiver, lastSpeaker));
      cue(lastSpeaker, t + 550, 540, 'settle', face(lastSpeaker, receiver));
      return { from: now, cues, span: t + 1230 };
    }

    function playExchange(b, now, pl, s) {
      const scene = s.exchange;
      if (!scene || (pl._cueDue && now < pl._cueDue)) return false;
      if (now >= scene.from + scene.span) return true;
      const track = scene.cues[pl._seat], elapsed = now - scene.from;
      let next = track[pl._index];
      while (next && next.stop <= elapsed) next = track[++pl._index];
      if (!next || elapsed < next.at) {
        if (b.talking) setTalking(b, false);
        pl._cueDue = scene.from + (next ? next.at : scene.span);
        return;
      }
      const start = scene.from + next.at, end = scene.from + next.stop;
      pl._cueDue = end;
      // Head direction can differ from planted feet during the common glance.
      if (next.dir && next.kind !== 'look') b.dir = next.dir;
      if (!reduceMotion()) b._acting = { kind: next.kind, dir: next.dir, start, end, duet: true };
      if (next.words) {
        // On a skipped frame, drop the previous utterance even if the same
        // speaker happened to own the last frame we saw.
        if (b.talking) setTalking(b, false);
        pl._line = { at: start, until: end + api.CHATTER_FADE_MS, words: next.words };
        setTalking(b, true);
      } else if (b.talking) setTalking(b, false);
    }

    function furniture() { indexFittings(); return socialFurniture; }
    return {
      canGreet, freeForLife, playCue, offDutyCut, comeToAttention, standDown, resumeBreak, aptitudes,
      takeFive, noticeMachine, beginBreak, greetInPassing, crewExchange, playExchange, furniture
    };
  }
  return { create };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = CrewLife;
