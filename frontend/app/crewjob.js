/* A proposal on the current request, before it goes anywhere. The sketch
   stays local. Only the station can vouch for placement and progress. */
const CrewJob = (() => {
  'use strict';
  const example = 'I need a polished welcome email for Jo at Sunrise Bakery.';
  const norm = text => String(text || '').trim();
  const equal = (a, b) => norm(a).toLowerCase() === norm(b).toLowerCase();
  function split(text, crew) {
    if (!text || text.length > 2000 || /^\s*[/@]/.test(text) || /(?:^|\s)@/.test(text) || /[\r\n]/.test(text)) return null;
    const parts = text.split(/\s*(?:,?\s+(?:and\s+)?then\s+|→|->)\s*/i);
    // A deliverable with a stated quality check can be a goal by itself.
    // Keep review visible and optional, including the exact original request.
    if (parts.length === 1 && /^(?:(?:please|can you|could you|would you)\s+)*(?:i (?:need|want|would like)|write|draft|make|produce|prepare|create|give me)\b/i.test(text)) {
      const polished = /\b(?:polished|publication.ready|ready.to.publish|proofread|ready.to.send)\b/i.test(text);
      const sourced = /\b(?:sourced|fact.checked|well.researched|with (?:links to )?(?:citations|sources))\b/i.test(text);
      if ((polished || sourced) && /\b(email|post|article|report|memo|brief|summary|newsletter|proposal|letter|briefing|guide|story|page|draft|document)\b/i.test(text))
        return [{ text: norm(text) }, { text: sourced
          ? 'Check the claims against the cited sources. Flag anything unverified and return the final version.'
          : 'Edit the draft for clarity and return the polished version.' }];
    }
    if (parts.length < 2 || parts.length > 6 || parts.some(s => norm(s).length < 3)) return null;
    const tasks = parts.map(s => {
      const word = /^([\w-]+)\s*[:,]?\s+(.+)$/i.exec(s);
      const named = word && crew.filter(a => equal(word[1], a.name) || equal(word[1], a.id));
      return named?.length === 1 ? { aid: named[0].id, text: norm(word[2]) } : { aid: '', text: norm(s) };
    });
    // Only offer a handoff for requests. Sentences that merely contain
    // "then" retain the ordinary composer.
    if (!/^(?:(?:please|can you|could you|would you)\s+)*(find|draft|write|create|research|check|gather|prepare|list|look up|search|make|build|design|read|summarize|review|plan|collect|compare|analyze|edit|rewrite|translate|turn|take|outline|give|generate|sort|put|identify|send|help|i need|i want|i would like)\b/i.test(tasks[0].text)) return null;
    return tasks;
  }
  function fit(task, a) {
    const skills = [a.purpose, a.specialtyId].filter(Boolean).join(' ');
    if (/\b(research|find|gather|look up|sources|news|compare|investigate)\b/i.test(task))
      return /research|investigat|analyst|sourc|journalis/i.test(skills);
    if (/\b(review|proofread|edit|test|validate|check|verify)\b/i.test(task))
      return /editor|review|proofread|polish|verify|test|quality/i.test(skills);
    if (/\b(code|debug|implement|build|develop)\b/i.test(task))
      return /engineer|develop|build|code|frontend|backend/i.test(skills);
    if (/\b(design|layout|artwork|illustrate|draw|graphics)\b/i.test(task))
      return /design|illustrat|visual/i.test(skills);
    return /\b(write|draft|report|email|briefing|article|copy)\b/i.test(task) && /writer|copywrit|journalis|writing|content/i.test(skills);
  }
  function propose(text, crew, lead, local, manual) {
    const tasks = split(text, crew) || (manual && norm(text) && norm(text).length <= 2000
      ? [{ text: norm(text) }, { text: 'Check the first draft and return a polished version.' }] : null);
    if (!tasks || crew.length < 2) return null;
    const ordered = [...crew].sort((a, b) => Number(local.includes(b.id)) - Number(local.includes(a.id)));
    const used = new Set();
    return tasks.map((t, i) => {
      const preferred = !i && lead !== 'agent' && ordered.find(a => a.id === lead && (!local.length || local.includes(a.id)));
      const available = ordered.filter(a => !used.has(a.id));
      const nearby = available.filter(a => local.includes(a.id));
      const pool = nearby.length ? nearby : available;
      const aid = t.aid || preferred?.id || pool.find(a => fit(t.text, a))?.id || pool[0]?.id || ordered[i % ordered.length].id;
      used.add(aid);
      return { aid, text: t.text };
    });
  }
  // Reuse the crew, never a past customer's request. Every hop receives
  // the current numbered request and its predecessor's actual output.
  const brief = (i, n) => 'You are step ' + (i + 1) + ' of ' + n + '. For a numbered request, do only item ' + (i + 1) +
    (i ? ' using the previous step’s work.' : '.') + (i === n - 1 ? ' Return the finished answer.' : ' Return your work for the next agent.');
  const request = tasks => tasks.map((t, i) => (i + 1) + '. ' + t.text).join('\n');
  function matches(line, tasks, room) {
    return !!line && line.roomId === room && line.ready?.ready && !line.loops && !line.sends?.length &&
      !line.senderNames?.length && line.outboxes?.length === 1 && !line.flow?.gates?.length &&
      line.steps.length === tasks.length && line.steps.every((s, i) => s.role === 'GENERALIST' &&
        s.agentId === tasks[i].aid && s.brief === brief(i, tasks.length) && !s.hands && !s.label);
  }
  function signature(line) {
    if (!line?.ready?.ready) return '';
    return JSON.stringify([line.key, line.roomId, line.intakeId, line.outboxes, line.loops, line.sends, line.senderNames,
      line.steps.map(s => [s.id, s.agentId, s.brief, s.hands, s.role, s.label]), line.flow?.order, line.flow?.gates]);
  }
  function prepare(f, room, tasks, env) {
    const fail = error => ({ error });
    if (!f?.st || !room || !room.name || !room.id) return fail('Pick a room for this team.');
    if (!Array.isArray(tasks) || tasks.length < 2 || tasks.length > 6 || tasks.some(t => !norm(t.text) ||
        t.text !== norm(t.text) || t.text.length > 2000 || !env.crew.some(a => a.id === t.aid))) return fail('Give each step an agent and a task.');
    if (request(tasks).length > 2000) return fail('Shorten the steps to 2,000 characters in total.');
    const hits = f.lines.filter(l => matches(l, tasks, room.id));
    if (hits.length > 1) return fail('Several conveyors match. Open the one you want in Work.');
    if (hits.length) return { line: hits[0].key, signature: signature(hits[0]) };
    const q = { shape: tasks.map(() => 'GENERALIST'), where: room.name,
      name: tasks.map(t => env.crew.find(a => a.id === t.aid).name || t.aid).join(' → ').slice(0, 38),
      steps: tasks.map((t, i) => ({ step: i + 1, agent: t.aid, instructions: brief(i, tasks.length) })) };
    const res = env.builder.plan(f.st.serialize(), q, env);
    if (!res.ok) return fail(res.error || 'No clear space here. Choose another room.');
    const p = res.plan, part = p.spec.parts?.[0], steps = part?.lines?.[0]?.steps;
    if (!p.ready) return fail(p.blocking?.join(' · ') || 'One of these agents needs a workstation.');
    if (p.spec.parts?.length !== 1 || part.roomId !== room.id || part.room || part.lines?.length !== 1 ||
        steps?.length !== tasks.length || steps.some((s, i) => s.agentId !== tasks[i].aid || s.brief !== brief(i, tasks.length)))
      return fail('The station could not fit these exact steps here. Try a different room.');
    return { plan: p };
  }
  // Recognize only the generic, numbered conveyor we create. It already
  // accepts direct jobs, so the world's feed tutorial does not apply.
  function manual(plan, geo, intake) {
    const line = plan?.lines?.find(l => l.intakes?.length === 1 && l.intakes[0] === intake);
    if (!line || line.stages < 2 || line.outboxes?.length !== 1 || !line.propIds) return false;
    const bays = geo.props.filter(p => p.t === 'bay' && line.propIds.includes(p.id));
    return bays.length === line.stages && bays.every(p => p.agentId && p.role === 'GENERALIST') &&
      bays.every((_, i) => bays.some(p => p.brief === brief(i, bays.length)));
  }
  // A dry plan projects onto the actual floor. Its coordinates come
  // from LineLayout. Nothing is installed and no routing state changes.
  let teamSketch = null;
  function previewTeam(stage) {
    teamSketch = stage;
    if (typeof RoomScope !== 'undefined') World.setFocusRoom(RoomScope.activeRoomId(), { pan: false });
  }
  function drawTeamPreview(ctx, station, geo, T, scale) {
    const s = teamSketch;
    if (!s || s.station !== station || !geo?.origin) return;
    const px = (window.devicePixelRatio || 1) / scale;
    const x = v => (v - geo.origin.tx) * T, y = v => (v - geo.origin.ty) * T;
    ctx.save();
    ctx.lineWidth = 1.5 * px;
    ctx.fillStyle = 'rgba(112,222,216,.4)';
    for (const b of s.belts) ctx.fillRect(x(b.x), y(b.y) + T * .22, T, T * .56);
    ctx.strokeStyle = '#87e2da';
    ctx.font = Math.round(16 * px) + 'px VT323, monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const p of s.props) {
      const left = x(p.x), top = y(p.y), w = p.w * T, h = p.h * T;
      ctx.fillStyle = 'rgba(16,55,62,.89)';
      ctx.fillRect(left, top, w, h);
      ctx.setLineDash([4 * px, 2 * px]);
      ctx.strokeRect(left, top, w, h);
      ctx.setLineDash([]);
      ctx.fillStyle = '#bcfff2';
      const title = ctx.measureText(p.label).width <= (w + T * .7) ? p.label : p.short;
      ctx.fillText(title, left + w / 2, top + h / 2);
    }
    ctx.restore();
  }

  // Chat owns the request until the user explicitly opens details. Read
  // only this run's saved output. Never infer success from a bay animation.
  function chatReceipt(l, source, ui) {
    const { esc, teamFace, liveNow, stop, loadJob, workOf, demoStation, isHeld, open, openJob, openHome } = ui;
    const area = document.getElementById('chat-team-run');
    const origin = source()?.key?.[0];
    if (!area || !origin) return null;
    let timer = 0, digest = '', settled = false;
    const show = () => {
      const r = RoomScope.activeRoomId();
      area.hidden = source()?.key?.[0] !== origin || (!!r && r !== l.roomId);
    };
    const start = () => {
      area.innerHTML = '<div class="cj-sheet">' + teamFace(l) + '<div class="cj-goal"></div>' +
        '<div class="cj-actions"><span role="status"></span><button type="button" disabled>Stop</button></div></div>';
      area.querySelector('.cj-goal').textContent = ui.goal;
      const node = area.querySelector('[role=status]'), button = area.querySelector('button');
      function refreshRun() {
        if (!area.isConnected || ui.running()?.receipt !== receipt) { clearInterval(timer); return; }
        show();
        const live = liveNow(l);
        if (digest !== live.text) { node.textContent = digest = live.text; }
        area.querySelectorAll('[data-cj-dock]').forEach(n => n.classList.toggle('cj-live', n.dataset.cjDock === live.id));
        button.disabled = ui.running().phase !== 'run' || !!ui.running().stopping;
      }
      button.onclick = () => { if (ui.running()?.receipt === receipt && !button.disabled) { button.disabled = true; stop(); } };
      timer = setInterval(refreshRun, 400);
      refreshRun();
    };
    const finish = async (id, message) => {
      clearInterval(timer);
      const container = area.firstElementChild;
      const status = area.querySelector('[role=status]');
      if (status) status.textContent = 'Checking the result…';
      const job = id && await loadJob(id);
      if (container !== area.firstElementChild || !area.isConnected) return;
      const record = job && job.id === id && job.line === l.key;
      const work = record && job.status === 'delivered' && !job.unapproved && !job.continuation && workOf(job.output);
      const answer = work && !work.notes.length && work.rest?.trim();
      const label = message || (answer ? (demoStation() ? 'Offline example' : 'Team reply') :
        !record ? 'Couldn’t read this result. Check Work before retrying.' :
        isHeld(job) || job.unapproved ? 'Needs your review' : job.status === 'failed' ? 'Couldn’t complete the task' :
        job.status === 'stopped' ? 'Stopped' : 'Open the job to see its details.');
      area.innerHTML = '<div class="cj-sheet"><div class="cj-head">' + teamFace(l) +
        '<button type="button" data-dismiss aria-label="Dismiss team reply">×</button></div>'
        + '<div class="cj-note" role="status">' + esc(label) + '</div>'
        + (answer ? '<div class="cj-answer wf-md"></div>' : '')
        + '<div class="cj-actions">' + (answer ? '<button type="button" data-copy>Copy text</button>' : '')
        + '<button type="button" data-open>' + (record ? 'Details ›' : id ? 'Work ›' : 'Review task') + '</button></div></div>';
      if (answer) {
        const node = area.querySelector('.cj-answer');
        node.textContent = answer;
        if (typeof Chat !== 'undefined' && Chat.renderProse) Chat.renderProse(node, answer);
        const b = area.querySelector('[data-copy]');
        b.onclick = async () => {
          try { await navigator.clipboard.writeText(answer); b.textContent = 'Copied'; }
          catch (_) { b.textContent = 'Select the text to copy'; }
        };
      }
      area.querySelector('[data-open]').onclick = () => {
        if (record) return openJob(id);
        if (id) return openHome();
        open({ view: 'line', line: l.key, port: l.key, team: l.key, job: null, step: null, fix: null, msg: null });
      };
      area.querySelector('[data-dismiss]').onclick = () => {
        area.hidden = true; area.replaceChildren(); ui.dismiss(receipt);
      };
      settled = true;
      show();
    };
    const receipt = { start, finish, sync() { if (settled) show(); } };
    return receipt;
  }

  function bind(host, field, options) {
    if (!host || !field) return;
    const { esc, context, launch, thumb, remember } = options;
    let timer, offer, dismissed, editing = false, before, framed;
    const world = !remember && typeof World !== 'undefined' && World.frameReviewRoom && World.setFocusRoom ? World : null;
    function project(o, zoom) {
      if (!world) return;
      const f = o?.prepared, plan = f?.plan, g = plan?.spec.parts[0].lines[0];
      if (g) {
        const names = context().crew;
        const props = g.graph.nodes.map(n => {
          const i = g.steps.findIndex(t => t.node === n.id);
          const name = i >= 0 && names.find(a => a.id === g.steps[i].agentId)?.name;
          const port = n.t === 'intake' ? 'In' : 'Out';
          return { ...g.L.nodes[n.id], w: n.w || 1, h: n.h || 1,
            label: i < 0 ? port : String(name || i + 1).toUpperCase(), short: i < 0 ? port : String(i + 1) };
        });
        previewTeam({ station: options.station(), props, belts: plan.preview.belts });
      } else previewTeam(null);
      if (o && zoom && (g || f?.line)) {
        const camera = world.cameraState();
        if (world.frameReviewRoom(o.room)) { before ||= camera; framed = world.cameraState(); }
      }
    }
    function unframe() {
      if (before && world && JSON.stringify(world.cameraState()) === JSON.stringify(framed)) world.restoreCamera(before);
      before = framed = null;
    }
    const btn = (action, label, cls = '') => '<button type="button" class="' + cls + '" data-cj="' + action + '">' + label + '</button>';
    const changed = () => { if (options.changed) options.changed(!!offer); };
    const current = o => {
      const c = context();
      return !!(o && c && host.isConnected && o === offer && o.text === norm(field.value) &&
        c.key === o.key && o.crewKey === JSON.stringify(c.crew.map(a => [a.id, a.name])));
    };
    function clear() {
      if (offer) { project(null); unframe(); }
      clearTimeout(timer); offer = null; host.hidden = true; host.replaceChildren(); changed();
    }
    function compact(c) {
      if (!c || !host.isConnected || !c.crew?.length || c.crew.length < 2) return;
      const text = norm(field.value);
      if (!text && (c.demo || c.fresh) && !remember) {
        host.hidden = false;
        host.innerHTML = btn('example', '▶ Try a two-agent task', 'cj-example');
      } else if (text && text.length <= 2000 && !/^[/@]/.test(text) && !/(?:^|\s)@/.test(text) && !c.timed) {
        host.hidden = false;
        host.innerHTML = btn('more', '+ Add a teammate', 'cj-extra');
      }
    }
    const option = (v, text, selected) => '<option value="' + esc(v) + '"' + (v === selected ? ' selected' : '') + '>' + esc(text) + '</option>';
    function refresh(o, redraw) {
      if (!current(o)) return clear();
      const c = context();
      if (redraw) {
        const room = c.rooms.find(r => r.id === o.room);
        const crew = c.crew;
        const row = (t, i) => '<div class="cj-row" data-pos="' + i + '">' + thumb(t.aid, 30, 38, 'cj-face')
          + '<div class="cj-desc"><select aria-label="Agent for step ' + (i + 1) + '" data-who="' + i + '">'
          + crew.map(a => option(a.id, a.name || a.id, t.aid)).join('') + '</select>'
          + (editing ? '<textarea maxlength="2000" rows="2" aria-label="Task for step ' + (i + 1) + '" data-do="' + i + '">' + esc(t.text) + '</textarea>'
              : '<span>' + esc(t.text) + '</span>') + '</div>'
          + (editing && o.tasks.length > 2 ? '<button type="button" data-cj="remove" aria-label="Remove step ' + (i + 1) + '">×</button>' : '') + '</div>';
        host.hidden = false;
        host.innerHTML = '<div class="cj-sheet"><div class="cj-head"><strong tabindex="-1">Team plan</strong>'
          + btn('edit', editing ? 'Done editing' : 'Edit steps') + '<button type="button" data-cj="dismiss">' + (remember ? 'One agent' : 'Just chat') + '</button></div>'
          + o.tasks.map(row).join('')
          + (editing && o.tasks.length < 6 ? btn('append', '+ Next step') : '')
          + '<div class="cj-floor"><span data-place></span> <select aria-label="Team room" data-room>'
          + (room ? '' : option('', 'Choose a room', '')) + c.rooms.map(r => option(r.id, r.name, o.room)).join('') + '</select></div>'
          + '<div class="cj-note" role="status"></div><div class="cj-actions"></div></div>';
        changed();
      }
      const note = host.querySelector('.cj-note'), actions = host.querySelector('.cj-actions');
      const room = c.rooms.find(r => r.id === o.room);
      o.prepared = c.prepare(room, o.tasks);
      const p = o.prepared;
      host.querySelector('[data-place]').textContent = p.error ? 'Room' : p.line ? 'Use the conveyor in' : 'Add one conveyor in';
      const timed = c.scheduled(request(o.tasks)) || c.scheduled(o.text);
      const web = !c.demo && c.web(request(o.tasks));
      if (remember) remember.team = { text: o.text, tasks: o.tasks, room: o.room, editing, crewKey: o.crewKey };
      const blocked = p.error || (c.demo && !c.example(request(o.tasks)) && !timed ? 'Offline preview. Try the welcome email sample to see both agents work.' : '');
      note.textContent = blocked || (timed ? 'Check the time before saving.' : web ? 'Review web access before running.' : c.demo ? 'Offline sample · No messages sent' :
        'Each agent gets this request. Each step may cost money.');
      project(o, false);
      actions.innerHTML = (world && (p.plan || p.line) ? btn('show', 'Show in room') : p.plan ? '<details><summary>See placement</summary><div data-preview></div></details>' : '')
        + (blocked ? '' : btn('run', timed ? (p.line ? 'Review schedule' : 'Add & review schedule') : web ? (p.line ? 'Check web access' : 'Add & check web access') : c.demo ? 'Run sample' : 'Run team', 'cj-run'));
      if (!world && p.plan && typeof PlanPreview !== 'undefined') {
        const fig = PlanPreview.el(p.plan.preview);
        if (fig) host.querySelector('[data-preview]').appendChild(fig);
      }
    }
    function suggest(force) {
      clear();
      const c = context();
      if (!c || !host.isConnected) return;
      const text = norm(field.value);
      if (text === dismissed && !force) return;
      const sample = c.demo && text === example && (!c.room || c.local.includes('orion'));
      const crewKey = JSON.stringify(c.crew.map(a => [a.id, a.name]));
      const cached = remember?.team;
      const prior = cached && cached.text === text && cached.crewKey === crewKey ? cached : null;
      const tasks = prior?.tasks || propose(text, c.crew, sample ? 'orion' : c.lead, sample ? ['orion', 'luna'] : c.local, force);
      if (!tasks) return compact(c);
      const first = c.rooms.find(r => r.crewIds.includes(tasks[0].aid));
      const room = prior?.room || c.room || first?.id || c.rooms[0]?.id;
      editing = prior?.editing || false;
      offer = { text, key: c.key, crewKey, tasks, room };
      refresh(offer, true);
    }
    function input(ev) {
      clear(); editing = false; dismissed = null;
      if (remember) remember.team = null;
      if (ev?.isComposing || !host.isConnected) return;
      timer = setTimeout(() => suggest(false), 320);
    }
    host.onclick = ev => {
      const b = ev.target.closest('[data-cj]');
      if (!b || !host.contains(b)) return;
      ev.stopPropagation();
      const act = b.dataset.cj, o = offer;
      if (act === 'example' && !field.value.trim() && context()) {
        field.value = example;
        field.dispatchEvent(new Event('input', { bubbles: true }));
        suggest(false); if (offer) project(offer, true); return;
      }
      if (act === 'more') return suggest(true);
      if (!current(o)) return clear();
      if (act === 'show') return project(o, true);
      if (act === 'dismiss') { if (remember) remember.team = null; dismissed = o.text; clear(); field.focus(); return; }
      if (act === 'edit') editing = !editing;
      if (act === 'remove') o.tasks.splice(+b.closest('[data-pos]').dataset.pos, 1);
      if (act === 'append') o.tasks.push({ aid: context().crew.find(a => !o.tasks.some(t => t.aid === a.id))?.id || o.tasks[0].aid, text: '' });
      if (act === 'run') {
        b.disabled = true;
        project(null); unframe();
        const reason = launch(o);
        if (reason) { b.disabled = false; host.querySelector('.cj-note').textContent = reason; return; }
        clear();
        if (field.value.trim() === o.text) { field.value = ''; field.dispatchEvent(new Event('input', { bubbles: true })); }
        return;
      }
      refresh(o, true);
    };
    host.onchange = ev => {
      const t = ev.target;
      if (!current(offer)) return clear();
      if (t.hasAttribute('data-room')) { unframe(); offer.room = t.value; }
      else if (t.hasAttribute('data-who')) offer.tasks[+t.dataset.who].aid = t.value;
      else return;
      refresh(offer, true);
    };
    host.oninput = ev => {
      const t = ev.target;
      if (!t.hasAttribute('data-do') || !current(offer)) return;
      offer.tasks[+t.dataset.do].text = norm(t.value);
      offer.prepared = null; project(null);
      host.querySelector('.cj-actions').replaceChildren();
      clearTimeout(timer); timer = setTimeout(() => refresh(offer, false), 300);
    };
    field.addEventListener('input', input);
    if (!field.value.trim()) compact(context());
    else if (remember) suggest(false);
    function review() {
      if (!offer && dismissed !== norm(field.value)) {
        const c = context();
        if (c && split(norm(field.value), c.crew)) suggest(false);
      }
      if (!current(offer)) return false;
      project(offer, true);
      host.querySelector('.cj-head strong')?.focus();
      return true;
    }
    return { clear, review, sync() {
      const c = context();
      if (!c || (offer && !current(offer))) { clear(); return; }
      if (!offer && !field.value.trim() && host.hidden) compact(c);
    } };
  }
  return { bind, split, propose, prepare, matches, signature, request, manual, drawTeamPreview, chatReceipt, example };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = CrewJob;
