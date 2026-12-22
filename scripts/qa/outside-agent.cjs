/* scripts/qa/outside-agent.cjs — a stand-in for Google's `agy`, for journey H7 (journeys-habits.mjs). STARNET_AGY_BIN names it.
 *
 * It speaks agy's protocol and runs NOTHING. What it was asked and what it "ran" goes to OUTSIDE_AGENT_LOG, one JSON line each,
 * so a check can tell a command that ran once from one that ran twice. What it does depends on the last of these in the message
 * (earlier ones can be the conversation so far, which StarNet may send along):
 *   "push the site"       says it ran two commands, then stays busy until the file <log>.finish exists
 *   "charge the invoice"  says it ran one command, then the program dies
 *   "what is the code"    answers with the code, if anything it was sent in this session says "the code is ..."
 *   "the code is ...", and anything else: a short plain answer
 */
'use strict';
const fs = require('node:fs');
const LOG = process.env.OUTSIDE_AGENT_LOG;
const [command] = process.argv.slice(2);
const keep = (what) => { if (LOG) fs.appendFileSync(LOG, JSON.stringify({ at: Date.now(), pid: process.pid, ...what }) + '\n'); };
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

if (command === '--version') { console.log('1.5.28'); process.exit(0); }
if (command === 'models') { console.log('Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)'); process.exit(0); }
if (command === 'usage') {
  const window = (id, name) => ({ id, name, window: id, remaining_fraction: 0.9, reset_time: new Date(Date.now() + 864e5).toISOString() });
  console.log(JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [{ name: 'Gemini Models', buckets: [window('weekly', 'Weekly Limit Remaining'), window('5h', 'Five Hour Limit Remaining')] }] } } }));
  process.exit(0);
}
if (command !== 'acp') process.exit(2);

const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
const update = (change) => send({ method: 'session/update', params: { sessionId: 'session', update: change } });
const say = (text) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const heard = [];
let runs = 0;
async function run(line) {
  const toolCallId = 'run_' + (++runs);
  update({ sessionUpdate: 'tool_call', toolCallId, kind: 'execute', title: line, status: 'in_progress' });
  await sleep(150);
  keep({ ran: line });
  update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'completed' });
  await sleep(100);
}
async function prompt(id, words) {
  heard.push(words);
  keep({ asked: words });
  const wanted = (words.toLowerCase().match(/push the site|charge the invoice|what is the code|the code is|also update the footer/g) || []).pop();
  if (wanted === 'push the site') {
    say('On it. ');
    await run('git push origin main');
    await run('node send-newsletter.js');
    say('Both commands ran. Checking the result. ');
    while (!fs.existsSync(LOG + '.finish')) await sleep(100);
    say('The site is live.');
  } else if (wanted === 'charge the invoice') {
    await run('node charge-invoice.js');
    process.exit(3);
  } else if (wanted === 'what is the code') {
    const code = heard.join('\n').match(/the code is (\w+)/i);
    say(code ? 'The code is ' + code[1] + '.' : 'You have not told me a code.');
  } else say('Understood.');
  send({ id, result: { stopReason: 'end_turn' } });
}

let rest = '';
process.stdin.on('data', (chunk) => {
  rest += chunk;
  for (let end; (end = rest.indexOf('\n')) >= 0;) {
    const line = rest.slice(0, end).trim(); rest = rest.slice(end + 1);
    if (!line) continue;
    const { id, method, params } = JSON.parse(line);
    if (method === 'session/new') send({ id, result: { sessionId: 'session', models: { availableModels: [{ modelId: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' }], currentModelId: 'gemini-4-neon-high' } } });
    else if (method === 'session/prompt') prompt(id, (params.prompt || []).map(part => part.text || '').join('\n'));
    else if (method === 'initialize') send({ id, result: { protocolVersion: 1, agentCapabilities: {} } });
    else if (id !== undefined && method) send({ id, result: {} });
  }
});
process.stdin.on('end', () => process.exit(0));
