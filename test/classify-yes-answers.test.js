/* node test/classify-yes-answers.test.js — a "yes" keeps the agent's tools however the agent asked (reliability plan item 4).
   Red at 54d5232e1, and in v0.16.0: after "Shall I draft it?" a "yes" was a task, after "Can I draft it?" it was plain chat, so
   the run had no tools and the job stopped at the Commander's own go-ahead. 66 of the 308 pairs of the first table below ran
   without tools. COMMS, the terminal, the phone and the chat apps all ask this one classifier.
   The rule under test: a yes to the reply's closing yes/no question moves the work, unless the question asks for something else,
   asks how the reply was, or is small talk. A "no" is never work. */
'use strict';
const A = require('./_assert.js');
const { isTaskDirective } = require('../frontend/app/classify.js');
const after = (prior, reply) => isTaskDirective(reply, { priorAgentTurn: prior });

// the same offer in 22 wordings, each answered with every plain yes
const YES = ['yes', 'Yes please', 'sure', 'ok', 'go ahead', 'do it', 'yep', 'sounds good', 'please do', 'yeah go for it', 'y', '👍', 'absolutely', 'yes, but keep it short'];
const NO = ['no', 'nope', 'nah', 'no thanks', 'thanks', 'ok thanks'];
const OFFER = ['Can I draft it?', 'Shall I draft it?', 'Should I draft it?', 'Want me to draft it?', 'Would you like me to draft it?', 'May I draft it?', 'I can draft it now if you like.', 'I could draft it for you. Sound good?',
  'Ready for me to draft it?', 'Do you want a draft?', 'Do you want me to draft it?', 'Okay if I draft it?', 'Is it okay to draft it now?', 'Let me know if you want me to draft it.', 'Say the word and I will draft it.',
  "I'll draft it once you confirm.", 'Draft it now?', 'Would a draft help?', 'How about I draft it?', 'Shall we draft it?', "Here's the plan. Shall I draft it?\n\n_Sources: notes.md_", 'Shall I draft it? Just say yes.'];
for (const offer of OFFER) {
  const prior = "I read your notes and there's enough for a one-page brief. " + offer;
  for (const yes of YES) A.ok(after(prior, yes), JSON.stringify(yes) + ' keeps the tools after ' + JSON.stringify(offer));
  for (const no of NO) A.ok(!after(prior, no), JSON.stringify(no) + ' is not a go after ' + JSON.stringify(offer));
}

// questions whose yes is a step of the work
const GO = [
  // a remark, a footer or a signature after the question does not hide it
  "Can I draft it? I'd keep it to one page.", 'Shall I draft it? It takes a minute.', "Shall I go ahead?\n\nI'd start with the landing page.", 'Do you want the PDF or the Word version? Either is quick.',
  'Shall I draft it?\n\n**Sources**\n- [Site](https://example.com/a)\n- https://example.com/b', 'Shall I draft it?\n\n---\n_Note: this uses your OpenRouter key._', 'Want me to send it?\n\n— Nova', 'Can I run the script now?\n\nFiles: report.md, data.csv',
  // permission, in the words an agent uses
  'May I overwrite it?', 'Can I delete the old one?', 'Can I move them to the archive folder?', 'Is it alright to overwrite notes.md?', 'Is it safe to delete the cache?', 'Mind if I start now?', 'Would you be okay with me sending it?', 'Are you happy for me to send it?',
  'Do I have your permission to install it?', 'I need your approval before I can deploy it.', 'Can you confirm?', "Reply yes and I'll send it.", 'This will delete 40 files. Are you sure?', 'This will delete 40 files. OK?', 'Can I add something about pricing?',
  // a detail of the work
  'Is this for two people?', 'Should it cover flights too?', 'Do you want it in euros?', 'Do you mean the 2025 file?', 'Is it the one in Downloads?', 'I found two copies. Keep the newer one?', 'Should we use the newer template?', 'Could we start with the homepage?',
  "I've drafted the outline. Want the full version?", 'Would you like a summary too?', 'Want a chart with that?', 'Would a chart be useful here?', 'Would it help if I drafted it?', 'Does the plan look good?', 'Ready?', 'Proceed?', 'Continue?', 'Send it now?',
  // it opens like a question for content and asks for a go
  'What if I draft it?', "Why don't I draft it?", 'How about we start with the homepage?',
  // a check on the plan just stated, or on the request just repeated
  "I'd split this into three files. Does that work?", "I'd send it to Sam and Ana. Sound good?", "I'll use the blue logo, then publish. Is that okay with you?", 'My plan is to scan the folder first. Okay?', "I'd split it into three files. How does that sound?",
  'You want it weekly, on Mondays. Is that right?', 'So you want it weekly, right?',
  // the go is asked for, and a question for content follows it: a yes answers the first (lost their tools in the first cut of this rule)
  'Should I create the repo? What should I name it?', "Want me to fix it now, or when you're back?", 'Should I update the file, which is out of date?', 'I found 3 issues. Want me to fix them? Which first?', 'Shall I send it to Bob, who asked for it?',
  'Should I book it for Friday? What time works?', 'Want me to run it - which takes about a minute?', 'Want me to go ahead and deploy? How does Friday sound?', 'Want me to write the post? Who is it for?', 'Shall I set it up? Which folder? What name?',
  'Can I draft it? What tone should it have?', 'Shall I set it up?\n\nWhich folder should I use?', 'Do you want a chart too? Which numbers matter most?',
  // … with a remark, a lead-in, a list number or more questions between the two (0.16.0 kept the tools here)
  'Want me to create the repo? It takes a minute.\n\nWhat should I name it?', 'Want me to create the repo?\n\nIf so, what should I name it?', 'Want me to build it?\n\n1. What should I call it?\n2. Which colours should I use?',
  'Would you like me to build the page? Here is what I need to know:\n\nWhat should I call it?', 'Shall I book it? The price is $240.\n\nWhich card should I use?', 'Want me to build it?\n\n- What should I call it?\n- Which colours should I use?\n- Where should I put it?\n- When do you need it?\n- Who is it for?',
  // offers whose verb no list held
  'I can restart the server for you.', 'I can convert it to PDF for you.', 'I can rebuild it if you like.', 'I could shorten it for you.', 'I can arrange a call for you.', 'Happy to put together a summary of the thread.', 'I can merge the two branches.'
];
// closings whose yes or ok starts nothing
const TALK = [
  'Anything else?', 'Is there anything else I can help with?', 'Need anything else?', 'Can I help with anything else?', 'Happy to help. Need anything?', 'Any questions?', 'Any other questions?', 'Can I help?', 'Can I help you?',
  'Saved it as notes.md. Does that help?', 'Saved it as notes.md. Did that work?', 'The report is done. All good?', 'Is that clear?', 'Does that make sense?', 'Are you happy with it?', 'Do you like it?', 'Is this what you wanted?',
  'Here is the brief. Is that what you were looking for?', 'Does that answer your question?', 'Did that solve it?', 'Is everything okay now?', 'Better?', "It's done, right?",
  'Did you have a good weekend?', 'Did you sleep well?', 'Are you there?',
  // open questions ask for content
  'Hi! How can I help?', 'Who should I send it to?', 'Which one do you want?', 'What should I call it?', 'When do you need it?', "I'd split it into files. How many do you want?",
  // … and the question before them asks for no go either
  'Did that help? What should we do next?', 'Any questions? What would you like to do next?', 'Is that clear?\n\nWhich part should change?', 'How are you? What can I help with today?', 'Happy to help! What would you like to work on?', 'Anything else? What is next?',
  'Did that help? I cleaned up three files.\n\nWhat should we do next?', 'All done. Anything else? If not, what is next on your list?', 'How are you? I am fine. What are you up to today?', 'I sent it. What should I do next?',
  // a question taken back, answered or doubted by what follows it
  'Should I have used tabs? Anyway, the file is saved.', "Can I fix it? I'm not sure I can fix that from here.", 'Want a summary? Here it is: three pages, two charts.', 'Could I run it? I already did.',
  // statements, reports and what an agent can now reach
  'Here is the file.', 'All done.', 'I sent it to Sam.', 'The build is green now.', 'I read all three pages.', "You're welcome!", 'Nice to meet you.', 'I can connect to the server now.', 'I can reach the site again.', 'I can access the repo now.',
  'I can reproduce the bug on my side.', 'I could push the branch and it passed.', 'Glad I could restart it for you.', "I can't restart it for you.", 'I can only restart it for you by hand.', 'I can confirm that for you.', 'Files: a.md, b.md', 'Sources:\nhttps://example.com/a'
];
for (const prior of GO) for (const yes of ['yes', 'ok', 'sure', 'yes please']) A.ok(after(prior, yes), JSON.stringify(yes) + ' keeps the tools after ' + JSON.stringify(prior));
for (const prior of TALK) for (const yes of ['yes', 'ok', 'sure', 'yes please']) A.ok(!after(prior, yes), JSON.stringify(yes) + ' starts no work after ' + JSON.stringify(prior));
for (const prior of GO.concat(TALK)) for (const no of NO) A.ok(!after(prior, no), JSON.stringify(no) + ' is never a go: ' + JSON.stringify(prior));

// only the agent's LAST reply is asked, and never the Commander's yes alone
A.ok(!isTaskDirective('yes'), 'a yes with no agent turn before it stays chat');
A.ok(!after('', 'yes'), 'a yes after an empty reply stays chat');
A.ok(!after('Shall I draft it?\nIt is drafted: brief.md is in your folder.', 'ok'), 'an offer the same reply already carried out is not open');

A.report('classify-yes-answers.test');
