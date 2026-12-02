/* node test/correction-cue.test.js — A TYPED CORRECTION IS FEEDBACK (chat-corrections lane, Andrew 2026-11-30:
   "it's not just the thumbs, it's the feedback text — hey u did this wrong, u forgot to do this").

   Proves:
     1. the BROAD rule: plain criticism ("you forgot the footer", "that's wrong") opens the learning windows
        (learning-cooldown.js cueIn), and the old no-cue cases stay quiet;
     2. the NARROW rule (correction-cue.js correctionIn) over a corpus: corrections that point back at the agent or its
        work are saved; new briefs that merely hold a correction word, questions and long messages are not;
     3. feedbackmemory.apply files an unrated correction as CORRECTED (never as a rating), keeps a close / missed rating's
        verdict, gives way over praise, is replaced by a later real rating, and renders a CORRECTED taste line;
     4. the host seam in sidecar/index.js: captureChatCorrection reads the owner's captured words only, finds this
        agent's previous finished owner run in the SAME session within the window, writes through the ONE feedback
        path (recordFeedbackMemory), and runs on every owner turn that was not stopped (not behind the task-only gate).
   The live proof (real sidecar, mock provider) is test/correction-cue.http.test.js. */
'use strict';
const A = require('./_assert.js');
const LC = require('../sidecar/learning-cooldown.js');
const CC = require('../sidecar/correction-cue.js');
const FM = require('../sidecar/feedbackmemory.js');
const memcore = require('../sidecar/memcore.js');
const { renderRecall } = require('../sidecar/context.js');
const { sidecarFunctionSource, readSidecarIndex } = require('./helpers/source');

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
  'why did you remove the header?', "why didn't you include the sources?", "why isn't it centered?"
];
const NOT_SAVED = [
  '', null, 'summarize my inbox', 'now make a table of my emails', 'fix the broken login on the settings page',
  "what's missing from my calendar today?", 'did you finish?', 'can you find the wrong dates in the sheet?',
  'I asked for quotes from three vendors, compare them', 'I spent too much money this month, make a budget',
  'write the weekly report', 'great, thanks', 'perfect, ship it', 'make it a PDF', 'nobody showed up to the meeting',
  'Northern lights forecast for tonight', 'know any good restaurants nearby?', 'add a footer to the report',
  'why did you choose blue?', 'why is the sky blue?', "why doesn't my printer connect to wifi",
  'you forgot ' + 'x'.repeat(CC.MAX_CHARS)
];
for (const t of SAVED) A.ok(CC.correctionIn(t), 'saved as a correction: ' + JSON.stringify(t));
for (const t of NOT_SAVED) A.ok(!CC.correctionIn(t), 'not a correction: ' + JSON.stringify(String(t).slice(0, 60)));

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

// 4. the host seam
{
  const fn = sidecarFunctionSource('captureChatCorrection');
  A.ok(/CorrectionCue\.correctionIn\(words\)/.test(fn), 'only the narrow structural rule decides a save');
  A.ok(/TrustedLearning\.quotedMaterial\(words\)/.test(fn), 'quoted material is never saved as the Commander\'s correction');
  A.ok(/o\.input && o\.input\.content/.test(fn), 'the words are the host-captured owner input, never the transcript');
  A.ok(/runStore\.list\(String\(o\.agentId \|\| 'agent'\), \{ streamId: String\(o\.streamId\)/.test(fn), 'the corrected work is THIS agent\'s run in THIS session');
  A.ok(/r\.runId !== o\.runId/.test(fn), 'never the correcting run itself');
  A.ok(/\.filter\(r => runView\('feedback', r\)\)/.test(fn), 'a deleted session\'s run is never read: its words never reach the taste block');
  for (const guard of ['!RunOutcome.ofRow(prev).ok', 'prev.clarifying', 'prev.internal', 'prev.ownerDirective !== true', 'prev.delegatedBy', 'prev.stepTest', 'prev.taintedBy'])
    A.ok(fn.indexOf(guard) >= 0, 'the corrected work must be a finished owner task: ' + guard);
  A.ok(/startedAt - endedAt > CHAT_CORRECTION_WINDOW_MS/.test(fn) && /endedAt > startedAt/.test(fn), 'only work that ended before this turn, within the window');
  A.ok(/recordFeedbackMemory\(\{[^}]*verdict: rating \? rating\.verdict : 'correction'/.test(fn), 'the ONE feedback write path; a rated run keeps its rating, an unrated one is CORRECTED');
  A.ok(/failNote\('feedback\.chat-correction', e\)/.test(fn), 'a failure never breaks the run');
  const idx = readSidecarIndex();
  A.ok(/const CHAT_CORRECTION_WINDOW_MS = 30 \* 60 \* 1000;/.test(idx), 'the window is 30 minutes');
  A.ok(/if \(trustedLearningInput && !internal && !signal\.aborted\) \{\s*await captureChatCorrection\(\{ agentId, runId, streamId: o\.streamId \|\| '', startedAt: runStartedAt, input: trustedLearningInput \}\);/.test(idx),
    'every owner turn that was not stopped is read: not behind the task-only trusted-capture gate');
  A.eq((idx.match(/captureChatCorrection\(\{/g) || []).length, 1, 'one call site');
}

A.report('correction-cue.test');
