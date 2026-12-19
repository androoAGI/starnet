/* node test/toolwords.test.js — frontend/app/toolwords.js (comms-say-once-1210): a station tool call said as a verb, a burst counted
   by kind, a run's footer in the same words. Pure: the module has no DOM. The chat.js wiring is locked in comms-flow.test.js and
   comms-say-once.test.js. */
'use strict';
const A = require('./_assert.js');
const W = require('../frontend/app/toolwords.js');

// one call: live, ran, did not run; the model-facing name (fs_read) and the dotted one are one tool
A.eq([W.verb('fs_read', 'live'), W.verb('fs.read', 'done'), W.verb('fs_read', 'base')], ['Reading', 'Read', 'Read'], 'a read: Reading → Read');
A.eq([W.verb('fs_write', 'live'), W.verb('fs_write', 'done'), W.verb('fs_write', 'base')], ['Writing', 'Wrote', 'Write'], 'a write that did not run reads "Write", never "Wrote"');
A.eq([W.verb('shell_exec', 'done'), W.verb('terminal.start', 'live'), W.verb('web_search', 'done')], ['Ran', 'Running', 'Searched the web for'], 'commands and web searches');
A.eq(W.verb('browser.tab_close', 'done'), 'Used the browser', 'any other browser step still reads as the browser');
A.eq(W.verb('fs.read'), 'Read', 'no state: the done verb');
const kinds = ['execute', 'read', 'edit', 'delete', 'move', 'search', 'fetch', 'think', 'other'];
A.eq(kinds.map(k => W.verb('agy_' + k, 'live')),
  ['Running', 'Reading', 'Editing', 'Deleting', 'Moving', 'Searching', 'Fetching', 'Thinking', 'Using a tool'], 'Antigravity operations use compact verbs');
A.eq([W.verb('agy.execute', 'done'), W.verb('agy_edit', 'base'), W.verb('agy_future', 'live'), W.verb('mcp__agy__execute', 'live')],
  ['Ran', 'Edit', null, null], 'only known ACP kinds are worded');
A.eq(W.did([{ name: 'agy_execute', state: 'ok' }, { name: 'agy_read', state: 'ok' }, { name: 'agy_edit', state: 'skip' }]),
  'used 2 tools · 1 not run', 'a crew call is not counted as a shell command, nor a denied edit as a completed change');
{
  const world = require('fs').readFileSync(require.resolve('../frontend/app/world.js'), 'utf8');
  const tickerTool = require('vm').runInNewContext('(' + A.fnBody(world, 'function tickerTool(') + ')', { ToolWords: W });
  A.eq([tickerTool('agy_execute'), tickerTool('agy_execute', false), tickerTool('mcp__source__list')],
    ['RUNNING', 'RUN', 'SOURCE::LIST'], 'the station plate shows only a live tool in the present tense');
}
// what the module does not know keeps its id (the caller shows it): a connector's or a plugin's tool, whatever its name
A.eq([W.verb('brief.proceed', 'done'), W.verb('station.build', 'live'), W.verb('mcp__fs__read', 'done'), W.verb('plugin__web__search', 'live'), W.verb('', 'done')],
  [null, null, null, null, null], 'unknown, connector and plugin tools are never worded');
// the target is the caller's own digest; "." in a folder listing is the workspace
A.eq([W.target('fs_list', '.'), W.target('fs.search', ''), W.target('fs.read', 'notes.md'), W.target('fs.list', 'src')], ['the workspace', 'the workspace', 'notes.md', 'src'], 'targets');

// a burst: counted by kind in the order they first ran, at most three kinds, then +N more
A.eq(W.tally(['fs_list', 'fs_read', 'fs_read']), 'Listed 1 folder, read 2 files', 'two kinds, first-ran order');
A.eq(W.tally(['fs_edit', 'fs_patch', 'shell_exec', 'terminal.start']), 'Edited 2 files, ran 2 commands', 'an edit and a patch are both edits; a shell and a terminal run are both commands');
A.eq(W.tally(['fs_read', 'fs_list', 'web_search', 'fs_write', 'fs_write', 'brief.proceed']), 'Read 1 file, listed 1 folder, ran 1 web search, +3 more', 'past three kinds the rest is counted, unknown calls with them');
A.eq(W.tally(['brief.proceed', 'mcp__gh__search']), 'Used 2 tools', 'nothing known: the calls count as tools');
A.eq(W.tally(['fs_read', 'brief.proceed']), 'Read 1 file, +1 more', 'an unknown call beside known ones is counted, never dropped');
A.eq([W.tally([]), W.tally(null)], ['', ''], 'no calls, no words');

// the run's footer: what ran in verbs, then what failed and what did not run, apart
A.eq(W.did([{ name: 'fs_read', state: 'ok' }, { name: 'fs_read', state: 'ok' }, { name: 'fs_list', state: 'ok' }]), 'read 2 files, listed 1 folder', 'a clean run');
A.eq(W.did([{ name: 'fs_read', state: 'ok' }, { name: 'fs_read', state: 'err' }, { name: 'fs_write', state: 'skip' }]), 'read 1 file · 1 failed · 1 not run',
  'a failed read is never counted as read, a denied write never as written');
A.eq(W.did([{ name: 'fs_read', state: 'err' }, { name: 'fs_read', state: 'err' }]), '2 steps · 2 failed', 'nothing ran: the step count stands in');
A.eq(W.did([{ name: 'fs_read', state: '' }]), '1 step', 'a call that never settled (a stopped run) is a step, nothing more');
A.eq([W.did([]), W.did(undefined)], ['', ''], 'no calls: nothing to say');

A.report('toolwords.test');
