/* node test/correction-cue.test.js — A TYPED CORRECTION IS FEEDBACK (chat-corrections lane, Andrew 2026-11-30:
   "it's not just the thumbs, it's the feedback text — hey u did this wrong, u forgot to do this").

   Proves:
     1. the BROAD rule: plain criticism ("you forgot the footer", "that's wrong") opens the learning windows
        (learning-cooldown.js cueIn), and the old no-cue cases stay quiet;
     2. the NARROW rule (correction-cue.js correctionIn) over a corpus: corrections that point back at the agent or its
        work are saved (a polite "…, can you fix it?" ask after one included); new briefs that merely hold a correction
        word, questions, polite declines ("No, thanks.") and long messages are not; the broad rule covers every saved one;
        keepable() leaves out a bare redo ("try again") and a message that says not to save it;
     3. feedbackmemory.apply files an unrated correction as CORRECTED (never as a rating), keeps a close / missed rating's
        verdict, gives way over praise, is replaced by a later real rating, and renders a CORRECTED taste line;
     4. correction-cue.js capture (deps injected, driven here with fakes): it reads the owner's captured words only, finds
        this agent's previous finished owner run (or interactive recipe) in the SAME session within the window, walking
        past earlier corrections to the original work, skips a retried turn, keeps a close / missed rating's verdict but
        never files a correction under praise, cites what the work was about (never a file label or quoted text), hands
        the run over for the design anchor, opens no second learning window when the run end already did, registers a
        passive receipt (undoable only when it made a new record), and writes through the ONE feedback path; its host seam
        in sidecar/index.js runs it on every owner turn that was not stopped (not behind the task-only gate).
   The live proof (real sidecar, mock provider) is test/correction-cue.http.test.js. */
'use strict';
const A = require('./_assert.js');
const LC = require('../sidecar/learning-cooldown.js');
const CC = require('../sidecar/correction-cue.js');
const FM = require('../sidecar/feedbackmemory.js');
const memcore = require('../sidecar/memcore.js');
const { renderRecall } = require('../sidecar/context.js');
const { readSidecarIndex } = require('./helpers/source');

// 1. BROAD: correction words open the learning windows
for (const t of ['hey u did this wrong', 'u forgot to do this', 'you forgot the footer', 'You missed a step', 'the date is missing',
  'that is incorrect', 'you left out the summary', 'it should have been three bullets', 'not what I asked for', "that isn't right",
  'redo it', 'try again with a table', 'you ignored my note', "you didn't add the chart"])
  A.ok(LC.cueIn(t), 'correction cue: "' + t + '"');
for (const t of ['save note 5 in the workspace root', 'inspect the station', 'summarize my inbox', 'book a table for two at 7',
  'Never mind, just push the fix.', "I don't know why the test is red, can you look?"])
  A.ok(!LC.cueIn(t), 'still no cue: ' + JSON.stringify(t));

// 2. NARROW: is the message, on its own, a correction of the last work?
const SAVED = [
  'hey u did this wrong', 'u forgot to do this', 'you forgot the footer', 'You missed the second section.', "you didn't add the chart",
  'you still haven’t fixed the title', 'you got the date wrong', 'You used the wrong font', 'you left out the summary',
  "that's wrong", 'this is wrong, the totals do not add up', "it's still broken", "that's not what I asked for", 'this is too long',
  "it doesn't open", 'this does not match the brief', 'not what I wanted', 'I said three bullets', 'I told you no emojis',
  'it should have a footer', 'you should have used tabs', 'the wrong file got edited', 'way too wordy', 'too formal, loosen it up',
  'redo it with real numbers', 'try again', 'No, the other folder', 'nope. shorter', 'nah, make it blue',
  'why did you remove the header?', "why didn't you include the sources?", "why isn't it centered?",
  // a correction with a polite ask to fix it is still one (review 12-03)
  'you forgot the budget section, can you add it?', "that's wrong, could you fix the totals?", 'this is too long, can you shorten it?',
  // a named part of the work, and "you're missing"
  'the date is missing', 'and the date is wrong', 'the title is too small', "you're missing the footer", 'the chart is still broken',
  'you edited the wrong file', "that's the wrong date", 'wrong font, use the brand one'
];
const NOT_SAVED = [
  '', null, 'summarize my inbox', 'now make a table of my emails', 'fix the broken login on the settings page',
  "what's missing from my calendar today?", 'did you finish?', 'can you find the wrong dates in the sheet?',
  'I asked for quotes from three vendors, compare them', 'I spent too much money this month, make a budget',
  'write the weekly report', 'great, thanks', 'perfect, ship it', 'make it a PDF', 'nobody showed up to the meeting',
  'Northern lights forecast for tonight', 'know any good restaurants nearby?', 'add a footer to the report',
  'why did you choose blue?', 'why is the sky blue?', "why doesn't my printer connect to wifi",
  'you forgot ' + 'x'.repeat(CC.MAX_CHARS),
  // polite declines: the reply to "want me to email this too?" (review 12-03)
  'No, thanks.', "No, that's all.", "Nope, I'm good.", 'Nah, leave it as is.', 'no thank you', 'No, looks good', 'nope, ship it', 'No.', 'nah',
  // new briefs that hold "the wrong" or "too …" mid-sentence, and the world (not the work) being "too" something
  'Find the wrong dates in the sheet and fix them.', 'My calendar is too busy tomorrow, reschedule the 2pm.',
  'This PDF is too technical, summarize it for my mom.', "it's too late for that", "that's too bad", 'the wifi is broken, fix it',
  'The meeting is too long, move it to 30 minutes',
  // questions stay questions: one that opens as a question, or a statement with no polite ask behind it
  'can you fix the wrong totals?', 'you finished it?', "what's missing, can you check?"
];
for (const t of SAVED) A.ok(CC.correctionIn(t), 'saved as a correction: ' + JSON.stringify(t));
for (const t of NOT_SAVED) A.ok(!CC.correctionIn(t), 'not a correction: ' + JSON.stringify(String(t).slice(0, 60)));
// the BROAD rule covers every saved correction, so a saved one has always opened the windows at its own run end
for (const t of SAVED) A.ok(LC.cueIn(t), 'the broad cue covers the saved correction: ' + JSON.stringify(t));
for (const t of ['No, thanks.', "Nope, I'm good.", 'Nah, leave it as is.', 'no, looks good']) A.ok(!LC.cueIn(t), 'a polite decline opens no learning window: ' + JSON.stringify(t));
// KEPT as permanent crew-wide taste: a correction with something in it, never a bare redo, never one they said not to save
for (const t of ["that's wrong", 'try again', 'redo it', 'Nope, wrong.', 'start over please', 'it is all wrong!', 'do it again', "that's not right"])
  A.ok(CC.correctionIn(t) && !CC.keepable(t), 'a bare redo opens the windows but is not saved: ' + JSON.stringify(t));
for (const t of ["that's wrong — don't save this to memory", 'you forgot the footer, do not remember this', 'too long. no memory please'])
  A.ok(CC.correctionIn(t) && !CC.keepable(t), 'an opt-out is honoured: ' + JSON.stringify(t));
for (const t of ["that's wrong, the totals are off", 'try again with a table', 'you forgot the footer', 'No, the other folder'])
  A.ok(CC.keepable(t), 'kept: ' + JSON.stringify(t));

// 3. feedbackmemory: the CORRECTED verdict
{
  const deps = (now) => ({ now, nextId: memcore.nextNoteId, nextTrust: memcore.nextTrust, trustDelta: 2 });
  A.eq(FM.content('correction', 'you forgot the footer', 'write the weekly report'), 'CORRECTED: "you forgot the footer" (on: write the weekly report)', 'a correction is filed in their words, as CORRECTED');
  A.eq(FM.content('correction', '', 'write the weekly report'), '', 'a correction with no words teaches nothing (it is not a rating)');

  const r1 = FM.apply([], { runId: 'r1', verdict: 'correction', words: 'you forgot the footer', directive: 'write the weekly report' }, deps(1000));
  A.ok(r1 && r1.created, 'an unrated correction writes a feedback record');
  A.eq([r1.rec.feedbackVerdict, r1.rec.origin, r1.rec.confirmation, r1.rec.scope, r1.rec.kind], ['correction', 'feedback', 'user-confirmed', 'global', 'profile'], 'it is the Commander\'s own taste: user-confirmed, global, Preference kind');
  A.ok(FM.isTaste(r1.rec), 'it reaches the always-on taste block');
  const line = FM.renderTaste(FM.selectTaste(r1.list), renderRecall).text;
  A.ok(/CORRECTED \d{4}-\d{2}-\d{2}: write the weekly report — corrected: "you forgot the footer"/.test(line), 'the taste line reads CORRECTED with their words: ' + line.slice(0, 200));
  A.ok(!/APPROVED|REJECTED|CLOSE/.test(line), 'never shown as a rating it did not get');

  const r2 = FM.apply(r1.list, { runId: 'r1', verdict: 'correction', words: 'and the date is wrong' }, deps(2000));
  A.eq([r2.list.length, r2.created, r2.rec.feedbackWords], [1, false, ['you forgot the footer', 'and the date is wrong']], 'a second correction of the same work folds into the same record');
  A.eq(FM.apply(r2.list, { runId: 'r1', verdict: 'correction', words: 'and the date is wrong' }, deps(3000)), null, 'the same words twice change nothing');

  const rated = FM.apply([], { runId: 'r3', verdict: 'miss', words: '' , directive: 'draft the email' }, deps(1000));
  const onMiss = FM.apply(rated.list, { runId: 'r3', verdict: 'correction', words: 'you forgot the attachment' }, deps(2000));
  A.eq([onMiss.rec.feedbackVerdict, onMiss.rec.content], ['miss', 'DISLIKED: "you forgot the attachment" (on: draft the email)'], 'a run rated missed keeps its verdict; the correction becomes its words');
  const close = FM.apply([], { runId: 'r4', verdict: 'ok', words: 'add sources', directive: 'x' }, deps(1000));
  A.eq(FM.apply(close.list, { runId: 'r4', verdict: 'correction', words: 'you missed the date' }, deps(2000)).rec.feedbackVerdict, 'ok', 'a run rated close keeps its verdict');
  const praised = FM.apply([], { runId: 'r5', verdict: 'great', words: '', directive: 'make the logo' }, deps(1000));
  const onPraise = FM.apply(praised.list, { runId: 'r5', verdict: 'correction', words: 'you forgot the dark version' }, deps(2000));
  A.eq(onPraise.rec.feedbackVerdict, 'correction', 'praise gives way: "you forgot X" is never filed under LIKED');
  A.ok(!/LIKED/.test(onPraise.rec.content), 'no LIKED text over a correction');
  const later = FM.apply(r1.list, { runId: 'r1', verdict: 'miss' }, deps(4000));
  A.eq([later.rec.feedbackVerdict, later.rec.content], ['miss', 'DISLIKED: "you forgot the footer" (on: write the weekly report)'], 'a later real rating replaces the correction verdict and keeps the words');
  const kept = FM.apply([], { runId: 'r6', verdict: 'great', kept: true, directive: 'poster' }, deps(1000));
  const keptCorr = FM.apply(kept.list, { runId: 'r6', verdict: 'correction', words: 'the title is too small' }, deps(2000));
  A.ok(/^STYLE KEPT · RESULT CORRECTED/.test(FM.renderTaste(FM.selectTaste(keptCorr.list), renderRecall).text.split('\n').find(l => /STYLE KEPT/.test(l)).replace(/^.*?(STYLE KEPT)/, '$1')), 'a kept style that was then corrected shows both facts');
  const gone = FM.forgetRatedWork(r1.rec);
  A.eq(gone.content, 'CORRECTED: "you forgot the footer"', 'deleting the corrected session keeps their words, drops the quoted request');
}

// 4. the capture (correction-cue.js capture, deps injected) and its host seam in sidecar/index.js
(async () => {
  const T0 = 1000000, MIN = 60000;
  const prevRun = (over) => Object.assign({ runId: 'w1', reason: 'done', ownerDirective: true, startedAt: T0 - 5 * MIN, endedAt: T0, title: 'Write the weekly report.', deliveryPrompt: 'Write the weekly report.' }, over || {});
  const harness = (over) => {
    const seen = { record: [], notes: [], logs: [], receipts: [] };
    const d = Object.assign({
      priorRuns: () => [prevRun()], finished: () => true, quoted: () => false, saved: () => ({ agent: { createdAt: 7 } }),
      ratingOf: () => null, record: async (a) => { seen.record.push(a); return { stored: true, id: 'note_9', kind: 'profile', content: 'CORRECTED: "' + a.words + '"', created: true }; },
      receipt: (rid, item) => seen.receipts.push([rid, item]), cueOpened: () => true,
      failNote: (tag) => seen.notes.push(tag), log: (l) => seen.logs.push(l)
    }, over || {});
    return { d, seen };
  };
  const turn = (content, over) => Object.assign({ agentId: 'agent', runId: 'c1', streamId: 's1', startedAt: T0 + MIN, input: { content } }, over || {});
  const one = async (content, over, turnOver) => { const x = harness(over); await CC.capture(turn(content, turnOver), x.d); return x; };

  // an unrated correction: CORRECTED on the previous run, the run handed over for the design anchor, no second window
  let h = await one('you forgot the budget section');
  A.eq(h.seen.record, [{ agentId: 'agent', runId: 'w1', verdict: 'correction', words: 'you forgot the budget section', directive: 'Write the weekly report.', windowOpened: true, run: prevRun() }],
    'an unrated correction is written on the PREVIOUS run as CORRECTED, with the run for its design anchor, through the one feedback path');
  A.ok(/^\[memory\] chat correction run=c1 of=w1 rated=no stored=true$/.test(h.seen.logs[0] || ''), 'the host log says what happened: ' + h.seen.logs[0]);
  // the receipt: on THIS turn, undoable because it made a new record
  A.eq(h.seen.receipts, [['c1', { id: 'note_9', kind: 'profile', content: 'CORRECTED: "you forgot the budget section"', scope: 'global', origin: 'feedback', saved: true }]],
    'a passive "remembered" receipt on the correcting turn, with the one-tap undo (a new record)');
  h = await one('you forgot the budget section', { record: async () => ({ stored: true, id: 'note_3', kind: 'profile', content: 'DISLIKED: "x"', created: false }), ratingOf: () => ({ verdict: 'miss' }) });
  A.eq(h.seen.receipts[0] && h.seen.receipts[0][1], { id: 'note_3', kind: 'profile', content: 'DISLIKED: "x"', scope: 'global', origin: 'feedback', saved: true, key: 'note_3@corrected', revised: true },
    'an update of a rated run\'s record says "updated" and offers no undo (✕ would delete the rating\'s whole record)');
  h = await one('you forgot the budget section', { record: async () => ({ stored: false, reason: 'personalization-paused' }) });
  A.eq([h.seen.receipts.length, /stored=false reason=personalization-paused$/.test(h.seen.logs[0] || '')], [0, true], 'nothing stored: no receipt, and the log says why');
  // the learning window: opened by this turn's own run end only when its words carried the cue
  h = await one('you forgot the budget section', { cueOpened: (w) => { A.eq(w, 'you forgot the budget section', 'cueOpened is asked about the owner\'s own captured words'); return false; } });
  A.eq(h.seen.record[0].windowOpened, false, 'no cue at the run end: the write opens the windows itself, as a rating does');

  // WHICH VERDICT: a close / missed rating keeps its verdict (no run handed over: the rating already read it); praise never files a correction as LIKED
  for (const v of ['ok', 'miss']) {
    h = await one('you missed the radiator', { ratingOf: (id, ep) => (id === 'w1' && ep === 7 ? { verdict: v } : null) });
    A.eq([h.seen.record[0].verdict, 'run' in h.seen.record[0]], [v, false], 'a run rated ' + v + ' keeps its verdict (read at the station\'s epoch)');
  }
  h = await one('you forgot the dark version', { ratingOf: () => ({ verdict: 'great' }) });
  A.eq([h.seen.record[0].verdict, 'run' in h.seen.record[0]], ['correction', true], 'a run rated 👍 is CORRECTED, never "LIKED: you forgot the dark version" (review 12-03)');
  {
    const praised = FM.apply([], { runId: 'w1', verdict: 'great', words: '', directive: 'make the logo' }, { now: 1, nextId: memcore.nextNoteId });
    const after = FM.apply(praised.list, h.seen.record[0], { now: 2, nextId: memcore.nextNoteId });
    A.ok(after && !/LIKED/.test(after.rec.content) && after.rec.feedbackVerdict === 'correction', 'end to end through feedbackmemory: ' + (after && after.rec.content));
  }

  // WHOSE WORK: outside content read by the run no longer drops the Commander's own correction; its label citation is dropped
  h = await one('you forgot the sources', { priorRuns: () => [prevRun({ taintedBy: 'web_fetch' })] });
  A.eq(h.seen.record.length, 1, 'a run that read the web or a connector is corrected too (the words are the Commander\'s own) (review 12-03)');
  h = await one('you forgot the sources', { priorRuns: () => [prevRun({ wordless: true, title: 'invoice-0042.pdf', deliveryPrompt: '' })], directiveOf: r => r.title });
  A.eq(h.seen.record[0].directive, '', 'a directive that was only a file\'s label is not cited (a third party\'s name)');
  h = await one('you forgot the sources', { directiveOf: () => '"quoted text"', quoted: w => /^"/.test(w) });
  A.eq(h.seen.record[0].directive, '', 'a quoted directive is not cited');
  h = await one('you forgot the sources', { priorRuns: () => [prevRun({ title: 'yes', deliveryPrompt: '' })], directiveOf: () => 'Draft the quarterly report for the board' });
  A.eq(h.seen.record[0].directive, 'Draft the quarterly report for the board', 'the citation is what the work was about (directiveOf), never "(on: yes)"');
  h = await one('you forgot the sources', { priorRuns: () => [prevRun({ ownerDirective: false, recipeId: 'weekly-digest', surface: 'interactive' })] });
  A.eq(h.seen.record.length, 1, 'a recipe the Commander launched in the chat is their work to correct');

  // WHICH WORK: a follow-up correction folds into the ORIGINAL work, never "(on: you forgot the budget section)"
  const c1 = { runId: 'c1', reason: 'done', ownerDirective: true, startedAt: T0 + MIN, endedAt: T0 + 3 * MIN, title: 'you forgot the budget section' };
  h = await one('and the date is wrong', { priorRuns: () => [c1, prevRun()] }, { runId: 'c2', startedAt: T0 + 4 * MIN });
  A.eq(h.seen.record[0] && h.seen.record[0].runId, 'w1', 'a correction of a correction folds into the original work\'s record (review 12-03)');
  const chain = [1, 2, 3, 4].map(i => ({ runId: 'k' + i, reason: 'done', ownerDirective: true, startedAt: T0 + (10 - 2 * i) * MIN, endedAt: T0 + (11 - 2 * i) * MIN, title: 'you forgot part ' + i }));
  h = await one('you also forgot the footer', { priorRuns: () => chain.slice(0, 3).concat([prevRun()]) }, { startedAt: T0 + 12 * MIN });
  A.eq(h.seen.record[0] && h.seen.record[0].runId, 'w1', 'three corrections back is still the original work');
  h = await one('you also forgot the footer', { priorRuns: () => chain.concat([prevRun()]) }, { startedAt: T0 + 12 * MIN });
  A.eq(h.seen.record[0] && h.seen.record[0].runId, 'k4', 'the walk stops at ' + CC.MAX_HOPS + ' hops');
  h = await one('and the date is wrong', { priorRuns: () => [c1, prevRun({ endedAt: T0 + MIN - CC.CHAT_CORRECTION_WINDOW_MS - 1 })] }, { runId: 'c2', startedAt: T0 + 4 * MIN });
  A.eq(h.seen.record.length, 0, 'each hop stays inside the window');
  h = await one('and the date is wrong', { priorRuns: () => [Object.assign({}, c1, { title: 'Now plan the offsite' }), prevRun()] }, { runId: 'c2', startedAt: T0 + 4 * MIN });
  A.eq(h.seen.record[0] && h.seen.record[0].runId, 'c1', 'a new task in between is the work being corrected');

  const nothing = async (label, content, over, turnOver) => { const x = await one(content, over, turnOver); A.eq(x.seen.record.length, 0, label); return x; };
  const SAY = "that's wrong, the totals are off";
  await nothing('a new brief is never a correction', 'now summarize my inbox');
  await nothing('a polite decline is never a correction (review 12-03)', 'No, thanks.');
  await nothing('a bare redo is not saved as taste (the windows still open)', 'try again');
  await nothing('an opt-out is honoured', "that's wrong — don't save this to memory");
  await nothing('a retried turn corrects nothing new (the first attempt did) (review 12-03)', SAY, null, { retry: true });
  await nothing('quoted material is never the Commander\'s correction', 'you forgot the footer', { quoted: () => true });
  await nothing('no session: nothing to correct', 'you forgot the footer', null, { streamId: '' });
  await nothing('no earlier work in the session', SAY, { priorRuns: () => [] });
  await nothing('never the correcting run itself', SAY, { priorRuns: () => [prevRun({ runId: 'c1' })] });
  await nothing('a run whose typed outcome is not ok (cut short, failed) is no finished work', SAY, { finished: () => false });
  for (const [k, v] of [['clarifying', true], ['internal', true], ['ownerDirective', false], ['delegatedBy', 'lead'], ['stepTest', true]])
    await nothing('the corrected work must be a finished owner task: ' + k + '=' + v, SAY, { priorRuns: () => [prevRun({ [k]: v })] });
  await nothing('a recipe that ran on its own (autonomous) is not the Commander\'s work to correct here', SAY, { priorRuns: () => [prevRun({ ownerDirective: false, recipeId: 'r', surface: 'autonomous' })] });
  await nothing('work that ended after this turn started is not "the last work"', SAY, { priorRuns: () => [prevRun({ endedAt: T0 + 2 * MIN })] });
  await nothing('outside the 30-minute window', SAY, { priorRuns: () => [prevRun({ endedAt: T0 + MIN - CC.CHAT_CORRECTION_WINDOW_MS - 1 })] });
  A.eq(CC.CHAT_CORRECTION_WINDOW_MS, 30 * 60 * 1000, 'the window is 30 minutes');
  const boom = harness({ record: async () => { throw new Error('disk'); } });
  A.eq(await CC.capture(turn('you forgot the footer'), boom.d), null, 'a failure never breaks the run');
  A.eq(boom.seen.notes, ['feedback.chat-correction'], 'and is noted, never swallowed');
  const badSave = harness({ saved: () => { throw new Error('locked'); } });
  await CC.capture(turn('you forgot the footer'), badSave.d);
  A.eq([badSave.seen.notes, badSave.seen.record.length], [['feedback.chat-correction.save'], 1], 'an unreadable save is noted and the correction still lands (epoch 1)');

  // the host seam: the hook in runOnceCore, the readers it hands over, and the one write path
  const idx = readSidecarIndex();
  A.ok(/if \(trustedLearningInput && !internal && !signal\.aborted\) await CorrectionCue\.capture\(\{ agentId, runId, streamId: o\.streamId \|\| '', startedAt: runStartedAt, input: trustedLearningInput, retry: !!\(o\.retryUserRunId \|\| o\.retryOf\) \}, \{/.test(idx),
    'every owner turn that was not stopped is read (the owner\'s captured words only, a retry flagged): not behind the task-only trusted-capture gate');
  A.ok(idx.indexOf("priorRuns: (a, s) => runStore.list(a, { streamId: s, limit: 8 }).filter(r => runView('feedback', r))") >= 0, 'THIS agent\'s runs in THIS session, through runView: a deleted session\'s words never reach the taste block');
  A.ok(idx.indexOf('finished: r => RunOutcome.ofRow(r).ok') >= 0, '"finished" is the run\'s typed outcome, never the bare reason');
  A.ok(idx.indexOf('cueOpened: w => LearningCooldown.cueIn(w)') >= 0, 'the window question is the same cueIn the run end asked');
  A.ok(/directiveOf: r => \{ const p = verdictReview\.peek\(r\.runId\); return FeedbackMemory\.directiveFor\(\[r\.deliveryPrompt, \(p && p\.directive && p\.directive\.text\) \|\| '', r\.title\], p && p\.messages\); \}/.test(idx), 'the citation is found the way a rating finds it (directiveFor over the held review)');
  A.ok(/receipt: \(rid, item\) => \{ recordRunReceipt\(agentId, rid, item\); chanEmit\('memory\.write', \{ agentId, runId: rid, id: item\.id, kind: item\.kind, scope: item\.scope \}\); \}/.test(idx), 'the receipt joins the run\'s receipt batch and tells COMMS to fetch it');
  A.ok(/record: recordFeedbackMemory, receipt: /.test(idx), 'the ONE feedback write path');
  A.eq((idx.match(/CorrectionCue\.capture\(/g) || []).length, 1, 'one call site');
  const rec = idx.slice(idx.indexOf('async function recordFeedbackMemory('), idx.indexOf('async function captureTrustedLearning('));
  A.ok(/if \(o\.windowOpened !== true\) \{ try \{ learningCooldown\.open\(agentId, 'feedback'\); \}/.test(rec), 'recordFeedbackMemory opens the windows unless the caller\'s run end already did');
  A.ok(/return \{ stored: true, id: out\.rec\.id, kind: out\.rec\.kind, content: out\.rec\.content, created: out\.created, reference: refNow \};/.test(rec), 'it answers what it kept (the receipt shows that text)');
  A.report('correction-cue.test');
})().catch(e => { console.error(e); process.exit(1); });
