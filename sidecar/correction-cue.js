/* sidecar/correction-cue.js — is the Commander's message a CORRECTION of the agent's last piece of work?
   (chat-corrections lane, Andrew 2026-11-30: "it's not just the thumbs, it's the feedback text — hey u did this wrong,
   u forgot to do this — feedback determines how the agent proceeds and gets better at their job".)

   Before this, typed feedback reached durable learning only three ways: a correction sent after a 👍/👎 rating, a
   standing rule with an explicit marker ("always", "never", "from now on"), or the reflection model happening to
   notice it. Plain criticism ("you forgot the footer", "that's wrong", "not what I asked") matched none of the cue
   words, so it opened no learning window and never became taste.

   THREE RULES, three costs:
     - BROAD: learning-cooldown.js cueIn (CORRECTION_CUE there) opens the learning windows early. It covers every message
       this file saves (test/correction-cue.test.js runs the whole corpus through both). A false hit costs one extra pass
       attempt, a miss loses the lesson.
     - correctionIn(text): NARROW and structural. Is the message, on its own, the Commander correcting the agent's last
       work? It must point back at the agent or its work ("you forgot …", "that's wrong", "not what I asked", "No, the
       other folder", "too long"). A new request that merely holds a correction word ("fix the broken login", "find the
       wrong dates in the sheet", "my calendar is too busy, reschedule the 2pm"), a question, and a polite decline ("No,
       thanks.", "Nah, leave it as is.") are not. When in doubt it is not a correction.
     - keepable(text): what is SAVED as a permanent CORRECTED taste line, which every crew member then reads on every
       task. A correction that says nothing another agent could use ("that's wrong", "try again", "redo it") still opens
       the learning windows (reflection reads the transcript and finds the real lesson) but is not saved; neither is one
       the Commander asked not to be saved ("that's wrong, don't save this to memory").

   correctionIn and keepable are PURE (text in, verdict out). capture() is the host step, with its IO injected. */
'use strict';

// the adjectives that describe a DELIVERABLE ("this is too long", "the title is too small"). "too late", "too bad",
// "too busy" and "too much" describe the world as often as the work, so a message saying them is not read as a correction.
const TOO_STYLE = 'verbose|wordy|formal|casual|generic|vague|bland|plain|dark|bright|light|small|big|large|tiny|wide|narrow|complicated|complex|robotic|salesy|stiff|dense|cluttered|cramped|crowded|repetitive|boring|cheesy|blurry|pixelated|faint|pale';
// …plus the sizes, when the subject is the work itself ("this is too long") or nothing ("too long"). A NAMED subject that
// is "too long" may be a meeting or a trip ("the meeting is too long, move it"), so the named-part rule takes style words only.
const TOO_WORK = 'long|short|loud|quiet|' + TOO_STYLE;
// NARROW: the message points back at the agent or its last work
const BACK_AT_WORK = [
  // "you forgot the footer", "u missed a step", "you didn't add the chart", "you still haven't fixed it"
  /\b(?:you|u)(?:\s+(?:still|also|again|just|completely|totally))?\s+(?:forgot|missed|skipped|ignored|misread|misunderstood|left out|left off|dropped|removed|deleted|broke|overwrote|got (?:it|that|this|the \w+) wrong|did (?:it|that|this) wrong|didn'?t|did not|never|haven'?t|have not|failed to|used the wrong|picked the wrong|added (?:an? )?(?:extra|unnecessary|wrong))\b/i,
  // "you're missing the footer", "u are still missing a step"
  /\b(?:you|u)(?:'re| are| r)\s+(?:still\s+)?missing\b/i,
  // "that's wrong", "this is wrong", "it's still broken", "this is too long", "that's not right"
  new RegExp("\\b(?:that|this|it|these|those)(?:'s|'re| is| are| was| were)\\s+(?:still\\s+|all\\s+|completely\\s+|totally\\s+|way\\s+|much\\s+|far\\s+|a bit\\s+|a little\\s+)?(?:wrong|incorrect|inaccurate|broken|missing|not (?:right|correct|it|what i (?:asked|wanted|meant|said))|too\\s+(?:" + TOO_WORK + "))\\b", 'i'),
  // a named part of the work, at the start of the message: "the date is missing", "and the date is wrong", "the title is
  // too small", "the chart is still broken" ("the wifi is broken, fix it" is a new brief: a bare "broken" needs "still")
  new RegExp("^(?:(?:and|also|but|plus|oh|ok|okay|hmm|so)[\\s,]+)?the\\s+\\w+(?:\\s+\\w+)?\\s+(?:is|are|was|were)\\s+(?:still\\s+(?:wrong|incorrect|missing|broken|off)|wrong|incorrect|missing|off|too\\s+(?:" + TOO_STYLE + "))\\b", 'i'),
  // "it doesn't work", "this didn't open", "that does not match"
  /\b(?:it|this|that)\s+(?:still\s+)?(?:doesn'?t|does not|didn'?t|did not|won'?t|isn'?t)\s+(?:work|run|load|open|compile|build|match|look right|render|show)\b/i,
  // "not what I asked", "that isn't what I meant"
  /\bnot what (?:i|we) (?:asked|wanted|meant|said|needed|requested)\b/i,
  // "I said three bullets", "I asked you for a table", "I told you no emojis" ("I asked for quotes from three vendors"
  // is a new brief, so a bare "asked for" is not here)
  /\bi (?:said|already said|asked you|told you|specifically (?:said|asked))\b/i,
  // "it should have a footer", "you should have used tabs", "this shouldn't have changed"
  /\b(?:you|u|it|this|that)\s+should(?:n'?t| not)? have\b/i,
  // "you edited the wrong file"; at the start of the message or a clause: "the wrong file got edited", "that's the wrong
  // date", "wrong font". Not mid-sentence: "find the wrong dates in the sheet and fix them" is a new brief.
  /\b(?:you|u)\s+\w+\s+(?:the|a)\s+wrong\s+\w+/i,
  /(?:^|[,;:.!—–]\s*)(?:(?:and|also|but|plus)\s+)?(?:(?:that|this|it)(?:'s| is| was)\s+)?(?:(?:the|a)\s+)?wrong\s+\w+/i,
  // "too long", "way too wordy", "too formal, loosen it up": opening the message ("I spent too much money this month"
  // and "my calendar is too busy tomorrow" are new briefs)
  new RegExp("^(?:(?:way|much|far|a bit|a little|still|kinda|just|bit|ok|okay|hmm)[\\s,]+)*too\\s+(?:" + TOO_WORK + ")\\b", 'i'),
  // "redo it", "try again", "do it again", "start over"
  /\b(?:redo|try (?:it )?again|do (?:it|that|this) (?:again|over)|start over)\b/i
];
// opens with a flat no: "No, the other file", "nope. shorter", "nah, make it blue" (what follows the no is the correction)
const OPENS_WITH_NO = /^\s*(?:no|nope|nah)\b\s*[,.!:;—–-]+\s*(.*)$/i;
// …unless what follows is a polite close: the reply to "want me to email this too?" is "No, thanks.", "No, that's all.",
// "Nope, I'm good.", "Nah, leave it as is."
const POLITE_CLOSE = /^(?:thanks?|thank you|thx|ty|cheers|i'?m (?:good|fine|ok(?:ay)?|all set|done)|we'?re (?:good|fine|ok(?:ay)?|all set|done)|all (?:good|set)|that'?s (?:all|it|everything|fine|good|ok(?:ay)?|perfect|great|enough)|that(?: will|'?ll) do|never ?mind|no worries|no need|not (?:now|needed|necessary|yet|today)|leave it|keep it|ship it|send it|looks? (?:good|great|fine|perfect)|it'?s (?:fine|good|ok(?:ay)?|perfect|great|all good)|done|nothing else|just that|maybe later|later|good for now|i'?m happy|perfect|great|fine)\b/i;
// a question is a request for information unless it asks why the work went wrong: "why didn't you include the sources?",
// "why isn't it centered?", "why did you remove the header?" ("why did you choose blue?" stays a question)
const WHY_COMPLAINT = /^\s*why\s+(?:(?:didn'?t|did not|don'?t|doesn'?t|isn'?t|aren'?t|wasn'?t|won'?t|can'?t)\s+(?:you|u|it|this|that|the)\b|(?:did|would)\s+(?:you|u)\s+(?:remove|delete|drop|change|skip|ignore|cut|leave out|overwrite|rename|move|break|undo|replace)\b)/i;
// a message that OPENS as a question is one ("did you finish?", "can you find the wrong dates?", "what's missing?")
const OPENS_AS_QUESTION = /^\s*(?:can|could|would|will|what'?s?|how|did|do|does|is|are|was|were|where|when|which|who|whom|whose|should|shall|have|has|may|might|any)\b/i;
// a correction followed by a polite ask: "you forgot the budget section, can you add it?", "that's wrong, could you fix
// the totals?" (the ask is the last clause)
const POLITE_ASK = /^(?:(?:and|so|but)\s+)?(?:(?:can|could|would|will)\s+(?:you|u)|please|pls|plz|mind)\b/i;
// a correction that carries nothing another agent could use: the redo is the whole message
const BARE = /^(?:(?:no|nope|nah|ugh|hmm+|ok|okay|well|wait|nah|oops|meh)[\s,.!—–-]+)*(?:(?:that|this|it)(?:'s| is| was)\s+(?:all\s+|just\s+|still\s+|completely\s+|totally\s+|so\s+)?(?:wrong|incorrect|not right|not it|not correct|broken)|(?:all\s+)?wrong|not right|nope|try (?:it )?again|redo(?:\s+(?:it|that|this))?|do (?:it|that|this) (?:again|over)|start (?:it\s+)?over|again)(?:[\s,.!—–-]+(?:please|pls|plz))?[\s.!]*$/i;
// the Commander said not to keep it (the same opt-out trusted-learning.js preferences() honours)
const OPT_OUT = /\b(?:do not|don't|never)\s+(?:(?:automatically|ever)\s+)?(?:save|store|remember|retain|memorize)\b|\b(?:no|without)\s+(?:persistent\s+)?memor(?:y|ies)\b/i;
const MAX_CHARS = 400;   // a long message is a new brief with context, not a correction (feedbackmemory.looksLikeFeedback's cap)

function norm(text) { return String(text == null ? '' : text).replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ').trim(); }

// one statement (no question mark): does it point back at the work?
function statementCorrects(t) {
  const no = OPENS_WITH_NO.exec(t);
  if (no && no[1].trim() && !POLITE_CLOSE.test(no[1].trim())) return true;
  return BACK_AT_WORK.some(rx => rx.test(t));
}

// NARROW: is the text, on its own, the Commander correcting the agent's last work? -> true | false
function correctionIn(text) {
  const t = norm(text);
  if (!t || t.length > MAX_CHARS) return false;
  if (WHY_COMPLAINT.test(t)) return true;
  if (/\?\s*$/.test(t)) {
    // a question, unless a correction comes first and the question is only the polite ask to fix it
    if (OPENS_AS_QUESTION.test(t)) return false;
    const parts = t.replace(/\?\s*$/, '').split(/\s*(?:[,;:]|—|–|\s-\s|[.!](?=\s))\s*/).filter(Boolean);
    const ask = parts.pop();
    return !!ask && parts.length > 0 && POLITE_ASK.test(ask) && statementCorrects(parts.join(', '));
  }
  return statementCorrects(t);
}

// SAVED as a permanent CORRECTED taste line? A correction with something in it, that the Commander did not opt out of.
function keepable(text) {
  const t = norm(text);
  return correctionIn(t) && !BARE.test(t) && !OPT_OUT.test(t);
}

/* A TYPED CORRECTION IS FEEDBACK (chat-corrections lane, Andrew 2026-11-30: "it's not just the thumbs, it's the feedback
   text: hey u did this wrong, u forgot to do this"). Before this, plain criticism became taste only when it followed a
   👍/👎 within the chat's 10-minute window; with no rating it reached later work only if the reflection model happened to
   notice it. Now the Commander's own next message in the SAME session, when it is keepable (above), folds into the
   corrected run's feedback record through the one feedback write path (d.record = index.js recordFeedbackMemory: the
   personalization pause, the redaction and the crew-wide taste all come with it).
   - WHICH WORK: this agent's newest finished run in the session before this turn. A run that was itself a correction
     ("you forgot the budget section", then "and the date is wrong") is passed over, up to MAX_HOPS, so a follow-up
     folds into the ORIGINAL work's record instead of filing "(on: you forgot the budget section)". Each hop stays inside
     the window. A retried turn (o.retry) corrects nothing new: the first attempt already did.
   - WHOSE WORK: the Commander's own task (ownerDirective) or a recipe they launched in the chat (interactive surface).
     Never a clarifying turn, an internal or delegated run, a step test. A run that read outside content (taintedBy) IS
     eligible: the saved words are the Commander's own, never the run's transcript (the 👍/👎 path rates such runs too);
     only its citation is dropped when the directive was just a file label (wordless) or is quoted material.
   - WHICH VERDICT: a run rated close or missed keeps that verdict (the words become its "wants" / "disliked"); praise or
     no rating files it as CORRECTED (never "LIKED: you forgot X", never a rating it did not get: no XP moves). An unrated
     correction hands the run over (o.run), so the record carries what the work really was (the DESIGN ANCHOR), as a rating does.
   - THE LEARNING WINDOW: when this turn's own words carried a cue (d.cueOpened: the same cueIn the run end asked), its
     run end already opened the windows, before the run's order was taken, so the write says windowOpened and
     recordFeedbackMemory does not open them a second time (which would let this run's passes skip their windows without
     using the token up, and the next run's passes skip them again). Without a cue the write opens them, as a rating does.
   - THE RECEIPT: the save is silent (no button was pressed), so it is registered as a passive "remembered" receipt on
     THIS turn (d.receipt): the Commander sees what was kept, and a new record gets the one-tap ✕ undo.
   Owner-only: o.input is the host-captured trusted directive (TrustedLearning.capture), so a routine, a worker's brief,
   a channel guest or quoted material never reaches here. The host calls it from runOnceCore on every owner turn that
   was not stopped (not behind the task-only trusted-capture gate: "you forgot the footer" is often not classed as a task).
   o: { agentId, runId, streamId, startedAt, input, retry }
   d: { priorRuns(agentId, streamId) -> this agent's newest runs in that session (newest first), through runView('feedback'),
        finished(row) -> RunOutcome.ofRow(row).ok, quoted(words), directiveOf(row) -> what the work was about,
        cueOpened(text) -> did the run end open the learning windows on these words (LearningCooldown.cueIn),
        saved() -> the station save, ratingOf(runId, epoch), record(args) -> recordFeedbackMemory,
        receipt(runId, item), failNote(tag, e), log? }
   -> d.record's answer, or null when nothing applies */
const CHAT_CORRECTION_WINDOW_MS = 30 * 60 * 1000;   // a deliverable takes a while to review: the chat's rated window is 10 min
const MAX_HOPS = 3;                                 // follow-up corrections walked back to the original work

// the work a correction is about, or null. runs: newest first, the current turn already left out.
function correctedRun(runs, startedAt, finished) {
  let at = Number(startedAt) || 0, hops = 0;
  for (const r of runs) {
    const end = Number(r.endedAt) || Number(r.ts) || 0;
    if (!end || !at || end > at || at - end > CHAT_CORRECTION_WINDOW_MS) return null;
    if (hops < MAX_HOPS && r.ownerDirective === true && correctionIn(r.title)) { hops++; at = Number(r.startedAt) || end; continue; }
    const owners = r.ownerDirective === true || (!!r.recipeId && r.surface === 'interactive');
    if (!owners || !finished(r) || r.clarifying || r.internal || r.delegatedBy || r.stepTest) return null;
    return r;
  }
  return null;
}

async function capture(o, d) {
  try {
    const words = norm(o && o.input && o.input.content);
    if (!words || !o.streamId || o.retry || !keepable(words) || d.quoted(words)) return null;
    const agentId = String(o.agentId || 'agent');
    const runs = (d.priorRuns(agentId, String(o.streamId)) || []).filter(r => r && r.runId !== o.runId);
    const prev = correctedRun(runs, o.startedAt, d.finished);
    if (!prev) return null;
    let saved = null;
    try { saved = d.saved() || null; } catch (e) { d.failNote('feedback.chat-correction.save', e); }
    const epoch = Math.max(1, Math.floor(Number(saved && saved.agent && saved.agent.createdAt) || 1));
    const rating = d.ratingOf(prev.runId, epoch);
    const short = !!rating && (rating.verdict === 'ok' || rating.verdict === 'miss');
    let directive = String((d.directiveOf ? d.directiveOf(prev) : (prev.deliveryPrompt || prev.title)) || '');
    if (prev.wordless || d.quoted(directive)) directive = '';
    const fb = await d.record(Object.assign({ agentId, runId: prev.runId, verdict: short ? rating.verdict : 'correction', words, directive, windowOpened: !!(d.cueOpened && d.cueOpened(o.input.content)) }, short ? null : { run: prev }));
    if (fb && fb.stored && fb.id && d.receipt) {
      // a NEW record can be undone whole (✕); an update of a rated run's record only says "updated" (✕ would delete the rating's record)
      d.receipt(o.runId, Object.assign({ id: fb.id, kind: fb.kind || 'profile', content: fb.content || words, scope: 'global', origin: 'feedback', saved: true },
        fb.created ? null : { key: fb.id + '@corrected', revised: true }));
    }
    (d.log || console.log)('[memory] chat correction run=' + o.runId + ' of=' + prev.runId + ' rated=' + (rating ? rating.verdict : 'no') + ' stored=' + !!(fb && fb.stored) + (fb && fb.reason ? ' reason=' + fb.reason : ''));
    return fb;
  } catch (e) { d.failNote('feedback.chat-correction', e); return null; }
}

module.exports = { MAX_CHARS, CHAT_CORRECTION_WINDOW_MS, MAX_HOPS, correctionIn, keepable, correctedRun, capture };
