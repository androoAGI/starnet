/* sidecar/tools/builtin/work-decide.js — THE OWNER'S WORD ON A HELD WORK JOB, CARRIED BY THE LEAD (GitHub #197, crew hand-off lane 2026-11-30).

   A work line that stops at a reviewer's gate parks its job HELD (routing/line-hold.js) and tells the owner "open job job-xxx in
   WORKFLOWS". Away from the desk, the owner answered in the paired Discord / Telegram DM — and the lead had no way to carry that
   answer to the job: SEND TO started a NEW job, the held one stayed held. This ONE tool is the WORKFLOWS window's own decision
   keys, reachable by the lead:

     work.decide {}                  — the jobs waiting for a person: id, line, the job, why it stopped, what may be decided
     work.decide { job, action, note?, wait? }
                                     — APPROVE, SEND BACK (with the note) or STOP that SAME job, through the one decision core the
                                       window uses (index.js lineResume.resume: claimed exactly once, refused when the station's
                                       authority changed while it waited), then (wait, default) report how the resumed walk ended

   WHO MAY DECIDE (deps.ownerSpoke): only a run the OWNER started with their own words — the watched COMMS run or the owner's paired
   channel DM — never a worker, a line stage, a group, a routine, a recovery or a run outside content started; and taint-locked, so a
   run that read outside content this turn cannot be talked into deciding. The owner NAMES THE JOB: its id must be in the owner's own
   message (the hold notice gives it), unless it is the only job waiting — the model never picks which job a "yes" was about.

   ONCE (the issue's "stale or duplicate replies should not restart work"): the decision's token is minted from the owner's message
   and the job (deps.turnKey), so the same message delivered twice — or the lead calling twice — is the same decision: the core
   answers its saved receipt and nothing restarts. A reply that arrives after the job moved on (decided, or held again at a later
   gate) is refused with what happened instead. A new hold needs a new message from the owner. Nothing here starts new work. */
'use strict';
const crypto = require('node:crypto');

const ACTIONS = ['approve', 'send_back', 'stop'];
const WAIT_MAX_MS = 100000;
const JOB_RX = /^job-[a-z0-9]{8,24}$/;   // routing/linejobs.js ID_RE

function makeWorkDecideTools(deps) {
  const d = deps || {};
  // the host injects its clock (lint-determinism: no ambient time in backend logic); without one, the wait below counts its 1 s naps
  const now = typeof d.now === 'function' ? d.now : null;
  const sleep = typeof d.sleep === 'function' ? d.sleep : (ms => new Promise(r => setTimeout(r, ms)));
  const refuse = (msg) => ({ content: msg, summary: 'refused', isError: true });
  const heldJobs = () => { try { return (d.listJobs() || []).filter(j => j && j.status === 'held' && j.hold); } catch (_) { return []; } };
  const lineOf = j => String(j.name || j.line || 'a work line');
  const view = j => ({ job: j.id, line: lineOf(j), jobText: String(j.text || '').slice(0, 240), why: (j.hold && j.hold.why) || j.error || '',
    allowed: (j.hold && j.hold.allowed) || [], revision: j.hold && j.hold.revision, heldSince: j.endedAt || j.startedAt || null,
    deciding: (j.hold && j.hold.deciding) || undefined, lastRefused: (j.hold && j.hold.refused) || undefined });

  // no action: the jobs waiting for a person (read only)
  const listHeld = () => {
    const held = heldJobs();
    if (!held.length) return { content: 'No WORK job is waiting for a decision.', summary: '0 held' };
    return { content: JSON.stringify(held.map(view)), summary: held.length + ' held' };
  };

  const decideTool = {
    name: 'work.decide', capability: 'orchestrator', impact: 'none', scope: 'write', requiresConsent: false,
    // the owner's own words are the decision; a run that read outside content this turn may not carry one
    taintLocked: true, timeoutMs: WAIT_MAX_MS + 30000,
    description: 'WORK jobs HELD for a person at a reviewer\'s gate. No action: list them (id, why held, allowed decisions). With job + action: apply the OWNER\'S decision — approve, send_back (note = the owner\'s requested fix) or stop — to THAT SAME job (never a new one) and, with wait (default), report how it ended. Only on the owner\'s own message, for the job the owner named (its id from the hold notice). The same message never decides twice.',
    schema: { type: 'object', properties: {
      job: { type: 'string', description: 'The held job\'s id as the owner named it (job-…).' },
      action: { type: 'string', enum: ACTIONS },
      note: { type: 'string', description: 'For send_back: the owner\'s requested fix, in their words.' },
      wait: { type: 'boolean', description: 'Wait (up to ~100 s) and report how the resumed job ended. Default true.' }
    } },
    run: async (args, ctx) => {
      const a = args && typeof args === 'object' ? args : {};
      if ((a.action == null || a.action === '') && (a.job == null || a.job === '')) return listHeld();
      const who = typeof d.ownerSpoke === 'function' ? d.ownerSpoke(ctx) : { ok: false, why: 'this station cannot tell who sent this message' };
      if (!who || !who.ok) return refuse('NOT DECIDED — only the owner\'s own message can decide a held WORK job (' + ((who && who.why) || 'this run was not started by the owner') + '). Ask the owner, or have them use WORKFLOWS.');
      const action = String(a.action || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
      if (ACTIONS.indexOf(action) < 0) return refuse('action is approve, send_back or stop.');
      const note = String(a.note == null ? '' : a.note).trim().slice(0, 2000);
      if (action === 'send_back' && !note) return refuse('send_back needs note: what the owner wants changed, in their words.');
      const id = String(a.job == null ? '' : a.job).trim().toLowerCase();
      if (!JOB_RX.test(id)) return refuse('job is the held job\'s id (job-…), as work.decide with no action lists it.');

      const held = heldJobs();
      const words = String((typeof d.ownerWords === 'function' && d.ownerWords(ctx)) || '').toLowerCase();
      const named = words.indexOf(id) >= 0 || words.indexOf(id.slice(4)) >= 0;
      const onlyOne = held.length === 1 && held[0].id === id;
      if (!named && !onlyOne) {
        return refuse('NOT DECIDED — the owner\'s message does not name ' + id + (held.length > 1 ? ', and ' + held.length + ' jobs are waiting' : '')
          + '. Ask the owner which job (its id is in the hold notice): ' + held.map(j => j.id + ' on ' + lineOf(j)).join(', '));
      }
      const job = typeof d.getJob === 'function' ? d.getJob(id) : null;
      if (!job) return refuse('NOT DECIDED — no WORK job ' + id + ' on this station.');
      const cur = held.find(j => j.id === id);
      // a reply for a job that is no longer waiting: say what happened, never restart it
      if (!cur) return { content: 'NOT DECIDED — ' + id + ' on ' + lineOf(job) + ' is not waiting for a decision any more (it is ' + job.status + '). Nothing was restarted.', summary: 'not held' };
      if (cur.hold.allowed.indexOf(action) < 0) return refuse('NOT DECIDED — ' + action + ' is not allowed at this stop of ' + id + ' (allowed: ' + cur.hold.allowed.join(', ') + ').');

      const key = typeof d.turnKey === 'function' ? String(d.turnKey(ctx) || '') : '';
      const token = 'owner-' + crypto.createHash('sha256').update([key, id, action].join('\0')).digest('hex').slice(0, 32);
      let r;
      try { r = await d.resume(id, { action, token, revision: cur.hold.revision, note }); }
      catch (e) { return refuse('The decision could not be confirmed durably (' + ((e && e.message) || e) + '). List the held jobs (work.decide, no action) before trying again.'); }
      const said = r && (r.error || r.refused);
      if (r && r.ok && r.replayed) return { content: 'Already decided by this same message: ' + action + ' on ' + id + ' was applied earlier. Nothing was restarted.', summary: 'replayed' };
      if (!r || !r.ok) {
        // line-resume's answer for a token that already carried a DIFFERENT decision (another stop of the job, or other words)
        if (/token was already used|token conflict/i.test(String(said || ''))) return { content: 'NOT DECIDED — this same message of the owner already decided ' + id + ' once. Nothing was restarted. If it is waiting again, that needs a new answer from the owner.', summary: 'stale reply' };
        return refuse('NOT DECIDED — ' + (said ? String(typeof said === 'string' ? said : (said.why || JSON.stringify(said))) : 'the station refused the decision') + '. ' + id + ' is still waiting.');
      }
      if (action === 'stop') return { content: 'STOPPED ' + id + ' on ' + lineOf(job) + ' on the owner\'s word.', summary: 'stopped' };
      const head = (action === 'approve' ? 'APPROVED' : 'SENT BACK') + ' ' + id + ' on ' + lineOf(job) + ' on the owner\'s word — the SAME job resumed.';
      if (a.wait === false || typeof d.getJob !== 'function') return { content: head + ' It is running; WORKFLOWS shows how it ends.', summary: action };
      const until = now ? now() + WAIT_MAX_MS : 0;
      let last = null;
      for (let naps = 0; naps < WAIT_MAX_MS / 1000 && (!now || now() < until); naps++) {
        if (ctx && ctx.signal && ctx.signal.aborted) break;
        await sleep(1000);
        last = d.getJob(id);
        if (last && last.status !== 'running' && last.status !== 'paused') break;
      }
      if (!last || last.status === 'running' || last.status === 'paused') return { content: head + ' It is still running; WORKFLOWS shows how it ends.', summary: action + ' · running' };
      const out = String(last.output || '').replace(/\s+/g, ' ').trim();
      if (last.status === 'held') {
        const again = heldJobs().find(j => j.id === id);
        return { content: head + ' It stopped again, at a later gate: ' + String((again && again.hold && again.hold.why) || last.error || 'a reviewer\'s gate') + '. Tell the owner; their answer decides it.', summary: action + ' · held again' };
      }
      return { content: head + ' It ended ' + last.status + (last.outcome ? ' (' + last.outcome + ')' : '') + '.' + (last.error ? ' ' + String(last.error).slice(0, 300) : '') + (out ? '\nWhat came out: ' + out.slice(0, 1200) : ''), summary: action + ' · ' + last.status };
    }
  };

  return { decideTool, register(reg) { reg.register(decideTool); } };
}

module.exports = { makeWorkDecideTools, ACTIONS };
