'use strict';
/* node test/reply-shape.test.js — THE REPLY SHAPE (2026-11-30), the pure half.

   A. the module (sidecar/reply-shape.js): which runs carry the [REPLY SHAPE] block and which do not;
   B. the wording: nothing per-run in it (it rides the cached prefix), it never weakens a truth rule, and it leaves the
      code-change report's files and verification alone;
   C. one site: runOnceCore appends it once, inside cacheSystemPrefix, with the run's real surface / ownerTrusted / internal /
      delegatedBy / grantedRun.

   RED on the base (a41235372): sidecar/reply-shape.js does not exist and no system prompt carries [REPLY SHAPE].
   The request-level proof (the system text a real sidecar sends through a recording model) is test/reply-shape.e2e.test.js. */
const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const ReplyShape = require('../sidecar/reply-shape.js');

// A. who reads the reply in a conversation
A.ok(ReplyShape.rides({ surface: 'interactive' }), 'A1: a desktop COMMS run (surface interactive) carries it');
A.ok(ReplyShape.rides({ surface: 'autonomous', ownerTrusted: true }), 'A2: an owner-trusted channel DM carries it');
A.ok(!ReplyShape.rides({ surface: 'autonomous' }), 'A3: a routine / unattended run does not');
A.ok(!ReplyShape.rides({ surface: 'interactive', internal: true }), 'A4: internal self-talk does not (its system is verbatim)');
A.ok(!ReplyShape.rides({ surface: 'interactive', delegatedBy: 'lead' }), 'A5: a delegated worker does not (its reader is its lead)');
A.ok(!ReplyShape.rides({ surface: 'interactive', grantedRun: true }), 'A6: a granted /v1 run does not (the client owns its format)');
A.ok(!ReplyShape.rides(), 'A7: no options = no block');
A.eq(ReplyShape.note({ surface: 'interactive' }), ReplyShape.NOTE, 'A8: note() is the constant where it rides');
A.eq(ReplyShape.note({ surface: 'autonomous' }), '', 'A9: note() is empty where it does not');

// B. the wording
const N = ReplyShape.NOTE;
A.ok(N.startsWith('\n\n[REPLY SHAPE] '), 'B1: one fenced block, set off like the other bracketed notes');
A.ok(!/\d{4}-\d\d-\d\d|run_|tb_/.test(N), 'B2: nothing per-run in it (it rides the cached prefix)');
A.ok(/first sentence is the answer/.test(N) && /no preamble/.test(N), 'B3: answer first');
A.ok(/not a report: under about 80 words/.test(N) && /Never retell everything your tools found/.test(N), 'B4: length matched to the ask, no evidence dump');
A.ok(/Headers and bullets only for real lists/.test(N), 'B5: structure only when the content has it');
A.ok(/Uncertainty is a clause/.test(N), 'B6: uncertainty is still said (truth rule kept)');
A.ok(/A code change still names its files and how it was verified\./.test(N), 'B7: a code-change report keeps its files and verification ([HARNESS] work discipline)');
A.ok(/End with the one thing you need from them/.test(N), 'B8: the one ask comes last');
A.ok(N.length <= 760, 'B9: kept short: every conversational call pays it (' + N.length + ' chars)');
// B10. the Commander's own length setting is never overruled: the persona trait's label and the custom block's heading,
// exactly as frontend/app/personas.js writes them into the EFFECTIVE STYLE block
const personasSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'personas.js'), 'utf8');
A.ok(/key: 'verbosity', label: 'LENGTH'/.test(personasSrc) && /CUSTOM STYLE \(overrides preset style/.test(personasSrc), 'B10: personas.js still names the LENGTH trait and the CUSTOM STYLE block');
A.ok(/ If your persona's LENGTH or CUSTOM STYLE asks for more detail, follow it\.$/.test(N), 'B10: and the note yields, last, to one that asks for MORE detail (every persona has a LENGTH line)');

// C. one site: the run loop (runOnceCore) decides and appends it; counted over the whole sidecar (test/helpers/source.js)
const Source = require('./helpers/source.js');
const all = Source.readSidecarSource();
const src = Source.sidecarTopLevelFunction('runOnceCore');
A.ok(src.length > 1000, 'C0: runOnceCore found (' + src.length + ' chars)');
A.eq((all.match(/ReplyShape\.rides\(/g) || []).length, 1, 'C1: the sidecar decides it once');
A.ok(/const replyShapeOn = ReplyShape\.rides\(\{ surface, ownerTrusted, internal, delegatedBy: o\.delegatedBy, grantedRun \}\);\s*\n(?:\s*const picturesOn = [^\n]*\n)?\s*const toolNote = /.test(src),
  'C1: with the run\'s real surface, ownerTrusted, internal, delegatedBy and grantedRun, before the [HARNESS] note');
A.eq((src.match(/ReplyShape\.NOTE/g) || []).length, 1, 'C2: runOnceCore appends the block at exactly one place (granted-context.js only names it in its census)');
A.ok(/const cacheSystemPrefix = persona\.stable \+ toolNote \+ teamNote \+ operatorManual\s*\n\s*\+ \(replyShapeOn \? ReplyShape\.NOTE : ''\)/.test(src),
  'C2: it rides cacheSystemPrefix, right after the operator manual');
// C3. the [HARNESS] closing sentence: a conversation gets the answer, everyone else keeps the final report, byte for byte
A.ok(/\(replyShapeOn \? 'answer the Commander in the \[REPLY SHAPE\] form' \+ \(hasWriteTools \? ' and name any files you saved\.' : '\.'\)\s*\n\s*: 'give the Commander a clear final report of what you found\/did' \+ \(hasWriteTools \? ' and which files you saved\.' : '\.'\)\)/.test(src),
  'C3: [HARNESS] closes on the [REPLY SHAPE] answer only where the block rides; elsewhere its sentence is the one it always was');
A.ok(/when it is fully done, '\s*\n/.test(src), 'C3: the sentence before it ends where it always did ("when it is fully done, ")');

A.report('reply-shape.test');
