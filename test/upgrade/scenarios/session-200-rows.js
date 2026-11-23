/* UPGRADE GATE scenario: a long conversation.

   The state: one session of 100 turns (200 rows) the release itself ran and stored, in both places a conversation lives:
   the station's durable transcript (written by 100 real runs) and the save document's session list (the copy the page
   reads at RESUME). After the update the session must still be listed, hold every row in order, be readable by the
   candidate's own page, and take another turn. */
'use strict';
const { watchedRun, digest, pageSaveVerdict } = require('../rig.js');

const SESSION = 'sess-long-200', TURNS = 100;
const said = i => 'Turn ' + (i + 1) + ' of the long session: note ' + (i * 7919 % 1000) + '.';
const rowsOf = turns => (turns || []).map(t => [t.role, typeof t.content === 'string' ? t.content : JSON.stringify(t.content)]);

async function transcript(st) {
  const r = await st.call(st.API, 'GET', '/api/transcript?stream=' + SESSION + '&agent=agent&limit=500');
  return (r.body && Array.isArray(r.body.turns)) ? r.body.turns : [];
}
async function saved(st) {
  const r = await st.call(st.API, 'GET', '/api/save?agent=agent');
  return (r.body && r.body.save) || null;
}

module.exports = {
  id: 'session-200-rows',
  title: 'A 200-row session',

  plans() { return { SL_TURN: { calls: [] }, SL_MORE: { calls: [] } }; },

  async seed(st, ctx) {
    const push = await st.viaDesk('POST', '/api/roster', { updatedAt: Date.now(), agents: [{ agentId: 'agent', name: 'Overseer', system: 'You are the Overseer.', model: 'test/model', provider: 'openrouter', approvalMode: 'ask' }] });
    if (push.status !== 200) throw new Error('the release did not save the crew: ' + push.status);
    const history = [];
    for (let i = 0; i < TURNS; i++) {
      const r = await watchedRun(st, { agentId: 'agent', key: 'SL_TURN', text: said(i), body: { streamId: SESSION, isTask: false } });
      if (r.status !== 200) throw new Error('turn ' + (i + 1) + ' of the session did not run on the release: ' + r.status + ' ' + String(r.error || '').slice(0, 160));
      const reply = r.events.filter(e => e && e.name === 'agent.message.delta' && e.payload && typeof e.payload.text === 'string').map(e => e.payload.text).join('');
      history.push({ role: 'user', content: said(i) + ' PROBE[SL_TURN]' }, { role: 'assistant', content: reply || 'done SL_TURN' });
    }
    const turns = await transcript(st);
    if (turns.length < TURNS * 2) throw new Error('the release\'s transcript holds ' + turns.length + ' rows of the ' + (TURNS * 2) + ' the session ran');
    ctx.state.transcriptRows = turns.length;
    ctx.state.transcriptDigest = digest(rowsOf(turns));

    // the session as the page saves it: a workstream in the save document, its 200 rows in order
    const cur = await st.call(st.API, 'GET', '/api/save?agent=agent');
    const doc = cur.body && cur.body.save;
    if (!doc) throw new Error('the release served no save document to add the session to');
    const at = Date.now();
    doc.workstreams = (doc.workstreams || []).filter(w => w.id !== SESSION).concat([{ id: SESSION, title: 'The long session', agentId: 'agent', lane: 'active', kind: 'chat', createdAt: at - 86400000, lastActiveAt: at, history }]);
    doc.updatedAt = at; doc._saveRevision = cur.body.head && cur.body.head.revision; doc._saveClient = 'upgrade-window';
    const w = await st.call(st.API, 'POST', '/api/save', doc);
    if (w.status !== 200 || !w.body || w.body.ok === false) throw new Error('the release refused the save holding the session: ' + w.status + ' ' + JSON.stringify(w.body).slice(0, 200));
    const back = ((await saved(st)) || {}).workstreams || [];
    const sess = back.find(x => x.id === SESSION);
    if (!sess || (sess.history || []).length !== TURNS * 2) throw new Error('the release stored ' + ((sess && sess.history) || []).length + ' of the session\'s ' + (TURNS * 2) + ' rows');
    ctx.state.historyDigest = digest(rowsOf(sess.history));
  },

  async observe(st, ctx) {
    const out = [];
    const doc = await saved(st);
    const sess = ((doc && doc.workstreams) || []).find(x => x.id === SESSION) || null;
    out.push({ id: 'session-listed', says: 'the session is still in the session list, under its title', ok: !!sess && sess.title === 'The long session', detail: sess ? 'title "' + sess.title + '"' : 'not in the save document' });
    const h = (sess && sess.history) || [];
    out.push({ id: 'session-rows-kept', says: 'it still holds all 200 rows, in order', ok: h.length === TURNS * 2 && digest(rowsOf(h)) === ctx.state.historyDigest, detail: h.length + ' rows' + (h.length === TURNS * 2 && digest(rowsOf(h)) !== ctx.state.historyDigest ? ', content or order changed' : '') });

    let verdict = { status: 'error' };
    try { verdict = pageSaveVerdict(ctx.tree.dir, doc); } catch (e) { verdict = { status: 'threw: ' + (e && e.message) }; }
    const pageSess = verdict.doc && (verdict.doc.workstreams || []).find(x => x.id === SESSION);
    out.push({ id: 'page-reads-session', says: 'the page of the running version reads the save and finds the session whole', ok: verdict.status === 'ok' && !!pageSess && (pageSess.history || []).length === TURNS * 2,
      detail: 'page verdict ' + verdict.status + '; ' + ((pageSess && pageSess.history) || []).length + ' rows after its migration' });

    const turns = await transcript(st);
    out.push({ id: 'transcript-kept', says: 'the station\'s own transcript of it is complete and in order', ok: turns.length === ctx.state.transcriptRows && digest(rowsOf(turns)) === ctx.state.transcriptDigest,
      detail: turns.length + ' rows (the release held ' + ctx.state.transcriptRows + ')' });

    const more = await watchedRun(st, { agentId: 'agent', key: 'SL_MORE', text: 'One more turn after the update.', body: { streamId: SESSION, isTask: false } });
    const after = await transcript(st);
    out.push({ id: 'session-continues', says: 'the session takes another turn and keeps it', ok: more.status === 200 && after.length === turns.length + 2 && /One more turn after the update/.test(JSON.stringify(after.slice(-2))),
      detail: 'status ' + more.status + '; transcript ' + turns.length + ' -> ' + after.length + ' rows' });
    return out;
  }
};
