/* sidecar/correction-cue.js — is the Commander's message a CORRECTION of the agent's last piece of work?
   (chat-corrections lane, Andrew 2026-11-30: "it's not just the thumbs, it's the feedback text — hey u did this wrong,
   u forgot to do this — feedback determines how the agent proceeds and gets better at their job".)

   Before this, typed feedback reached durable learning only three ways: a correction sent after a 👍/👎 rating, a
   standing rule with an explicit marker ("always", "never", "from now on"), or the reflection model happening to
   notice it. Plain criticism ("you forgot the footer", "that's wrong", "not what I asked") matched none of the cue
   words, so it opened no learning window and never became taste.

   TWO RULES, two costs:
     - BROAD: any correction word ("wrong", "forgot", "missed", "should have" …) opens the learning windows early. That
       list is learning-cooldown.js CORRECTION_CUE (that policy file imports nothing): a false hit costs one extra pass
       attempt, a miss loses the lesson.
     - correctionIn(text): NARROW and structural. Decides whether the message is saved as a permanent CORRECTED taste
       line on the previous run, which every crew member then reads on every task. A false hit would tell every future
       run the Commander complained about work they did not complain about, so the message must point back at the
       agent or its work ("you forgot …", "that's wrong", "not what I asked", "No, …", "too long"). A new request that
       merely contains a correction word ("fix the broken login", "what's missing from my calendar?") is not one.
       When in doubt it is not a correction, and nothing is saved.

   PURE: text in, verdict out. No clock, no IO. */
'use strict';

// NARROW: the message points back at the agent or its last work
const BACK_AT_WORK = [
  // "you forgot the footer", "u missed a step", "you didn't add the chart", "you still haven't fixed it"
  /\b(?:you|u)(?:\s+(?:still|also|again|just|completely|totally))?\s+(?:forgot|missed|skipped|ignored|misread|misunderstood|left out|left off|dropped|removed|deleted|broke|overwrote|got (?:it|that|this|the \w+) wrong|did (?:it|that|this) wrong|didn'?t|did not|never|haven'?t|have not|failed to|used the wrong|picked the wrong|added (?:an? )?(?:extra|unnecessary|wrong))\b/i,
  // "that's wrong", "this is wrong", "it's still broken", "this is too long", "that's not right"
  /\b(?:that|this|it|these|those)(?:'s|'re| is| are| was| were)\s+(?:still\s+|all\s+|completely\s+|totally\s+|way\s+)?(?:wrong|incorrect|inaccurate|broken|missing|not (?:right|correct|it|what i (?:asked|wanted|meant|said))|too\s+\w+)\b/i,
  // "it doesn't work", "this didn't open", "that does not match"
  /\b(?:it|this|that)\s+(?:still\s+)?(?:doesn'?t|does not|didn'?t|did not|won'?t|isn'?t)\s+(?:work|run|load|open|compile|build|match|look right|render|show)\b/i,
  // "not what I asked", "that isn't what I meant"
  /\bnot what (?:i|we) (?:asked|wanted|meant|said|needed|requested)\b/i,
  // "I said three bullets", "I asked you for a table", "I told you no emojis" ("I asked for quotes from three vendors"
  // is a new brief, so a bare "asked for" is not here)
  /\bi (?:said|already said|asked you|told you|specifically (?:said|asked))\b/i,
  // "it should have a footer", "you should have used tabs", "this shouldn't have changed"
  /\b(?:you|u|it|this|that)\s+should(?:n'?t| not)? have\b/i,
  // "the wrong file", "a wrong date"
  /\b(?:the|a)\s+wrong\s+\w+/i,
  // "too long", "way too wordy": words that describe a deliverable ("too much money this month" is a new brief, so the
  // size words are left to the "it's too …" rule above, which names the work)
  /\btoo (?:long|short|verbose|wordy|formal|casual|generic|vague|bland|busy|plain|dark|bright|complicated|technical|robotic|salesy|stiff|dense|cluttered)\b/i,
  // "redo it", "try again", "do it again", "start over"
  /\b(?:redo|try (?:it )?again|do (?:it|that|this) (?:again|over)|start over)\b/i
];
// opens with a flat no: "No, the other file", "Nope.", "nah, shorter"
const OPENS_WITH_NO = /^\s*(?:no|nope|nah)\b\s*[,.!:;—–-]/i;
// a question is a request for information unless it asks why the work went wrong: "why didn't you include the sources?",
// "why isn't it centered?", "why did you remove the header?" ("why did you choose blue?" stays a question)
const WHY_COMPLAINT = /^\s*why\s+(?:(?:didn'?t|did not|don'?t|doesn'?t|isn'?t|aren'?t|wasn'?t|won'?t|can'?t)\s+(?:you|u|it|this|that|the)\b|(?:did|would)\s+(?:you|u)\s+(?:remove|delete|drop|change|skip|ignore|cut|leave out|overwrite|rename|move|break|undo|replace)\b)/i;
const MAX_CHARS = 400;   // a long message is a new brief with context, not a correction (feedbackmemory.looksLikeFeedback's cap)

function norm(text) { return String(text == null ? '' : text).replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ').trim(); }

// NARROW: is the text, on its own, the Commander correcting the agent's last work? -> true | false
function correctionIn(text) {
  const t = norm(text);
  if (!t || t.length > MAX_CHARS) return false;
  if (WHY_COMPLAINT.test(t)) return true;
  if (/\?\s*$/.test(t)) return false;
  if (OPENS_WITH_NO.test(t)) return true;
  return BACK_AT_WORK.some(rx => rx.test(t));
}

/* A TYPED CORRECTION IS FEEDBACK (chat-corrections lane, Andrew 2026-11-30: "it's not just the thumbs, it's the feedback
   text: hey u did this wrong, u forgot to do this"). Before this, plain criticism became taste only when it followed a
   👍/👎 within the chat's 10-minute window; with no rating it reached later work only if the reflection model happened to
   notice it. Now the Commander's own next message in the SAME session, when it reads as a correction of the work
   (correctionIn above: it points back at the agent or its work, never a new brief that merely holds a correction word),
   folds into the previous finished run's feedback record through the one feedback write path (d.record =
   index.js recordFeedbackMemory: the personalization pause, the redaction, the learning-window open and the crew-wide
   taste all come with it). A run that was rated keeps its verdict; an unrated one is filed as CORRECTED, never as a
   rating it did not get (no XP moves). Owner-only: o.input is the host-captured trusted directive
   (TrustedLearning.capture), so a routine, a worker's brief, a channel guest or quoted material never reaches here.
   The host calls it from runOnceCore on every owner turn that was not stopped (not behind the task-only trusted-capture
   gate: a bare "that's wrong" is often not classed as a task, and it still corrects the last one).
   o: { agentId, runId, streamId, startedAt, input }
   d: { priorRuns(agentId, streamId) -> this agent's newest runs in that session, already through runView('feedback'),
        finished(row) -> RunOutcome.ofRow(row).ok, quoted(words), saved() -> the station save, ratingOf(runId, epoch),
        record(args) -> recordFeedbackMemory, failNote(tag, e), log? }
   -> d.record's answer, or null when nothing applies */
const CHAT_CORRECTION_WINDOW_MS = 30 * 60 * 1000;   // a deliverable takes a while to review: the chat's rated window is 10 min
async function capture(o, d) {
  try {
    const words = String((o && o.input && o.input.content) || '').trim();
    if (!words || !o.streamId || !correctionIn(words) || d.quoted(words)) return null;
    // the work being corrected: this agent's newest finished owner run in this session before this one
    const prev = (d.priorRuns(String(o.agentId || 'agent'), String(o.streamId)) || []).find(r => r && r.runId !== o.runId);
    if (!prev || !d.finished(prev) || prev.clarifying || prev.internal || prev.ownerDirective !== true || prev.delegatedBy || prev.stepTest || prev.taintedBy) return null;
    const endedAt = Number(prev.endedAt) || Number(prev.ts) || 0;
    const startedAt = Number(o.startedAt) || 0;
    if (!endedAt || !startedAt || endedAt > startedAt || startedAt - endedAt > CHAT_CORRECTION_WINDOW_MS) return null;
    let saved = null;
    try { saved = d.saved() || null; } catch (e) { d.failNote('feedback.chat-correction.save', e); }
    const epoch = Math.max(1, Math.floor(Number(saved && saved.agent && saved.agent.createdAt) || 1));
    const rating = d.ratingOf(prev.runId, epoch);
    const fb = await d.record({ agentId: String(o.agentId || 'agent'), runId: prev.runId, verdict: rating ? rating.verdict : 'correction', words, directive: prev.deliveryPrompt || prev.title || '' });
    (d.log || console.log)('[memory] chat correction run=' + o.runId + ' of=' + prev.runId + ' rated=' + (rating ? rating.verdict : 'no') + ' stored=' + !!(fb && fb.stored) + (fb && fb.reason ? ' reason=' + fb.reason : ''));
    return fb;
  } catch (e) { d.failNote('feedback.chat-correction', e); return null; }
}

module.exports = { MAX_CHARS, CHAT_CORRECTION_WINDOW_MS, correctionIn, capture };
