/* node test/qa-habits.test.js — what the habit journeys (scripts/qa/journeys-habits.mjs, H1 to H8) promise before any browser opens:
   a station they boot never meets the profile or the keys of whoever runs them, the stand-in for an outside agent runs nothing,
   and every check keeps one name. The Guardian files a finding under that name, and a blocked step reports by it. */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const A = require('./_assert.js');
const H = require('../scripts/qa/journeys-habits.mjs');

const QA = path.join(__dirname, '..', 'scripts', 'qa');
const source = fs.readFileSync(path.join(QA, 'journeys-habits.mjs'), 'utf8');

A.eq(H.HABITS.map(h => h.id), ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8'], 'eight journeys, in order');

/* ---- the station's surroundings ---- */
{
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-qa-habits-'));
  const mine = { OPENAI_API_KEY: 'not-for-a-station', STARNET_WORKSPACES: 'C:/a/real/station', SKYNET_OPENROUTER_KEY: 'not-this-either', GITHUB_TOKEN: 'nor-this' };
  const before = Object.assign({}, process.env);
  try {
    Object.assign(process.env, mine);
    const env = H.strangerEnv(home);
    for (const name of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME']) {
      A.ok(String(env[name] || '').startsWith(home) && fs.existsSync(env[name]), name + ' is a folder of the station\'s own');
    }
    for (const name of Object.keys(mine)) A.ok(name in env && env[name] === undefined, name + ' is taken away');
  } finally {
    for (const name of Object.keys(mine)) { if (name in before) process.env[name] = before[name]; else delete process.env[name]; }
    fs.rmSync(home, { recursive: true, force: true });
  }
}

/* ---- the names ---- */
for (const body of source.split(/^async function (?=habit)/m).slice(1)) {
  const journey = body.slice(0, body.indexOf('('));
  const fixed = new Map([...body.matchAll(/^ *const ([A-Z_]+) = '([^'\n]+)'/gm)].map(m => [m[1], m[2]]));
  const listed = [...body.matchAll(/me\.part\(\[(.+)\], async/g)].flatMap(m => [...m[1].matchAll(/\['[^']*', (\w+)\]/g)].map(n => n[1]));
  const checked = [...body.matchAll(/me\.check\('[^']*', ([^,]+),/g)].map(m => m[1]);
  A.ok(listed.length > 0, journey + ' has checks');
  A.eq([...new Set(checked)].sort(), listed.slice().sort(), journey + ': every check is in the list of its part, so a step that cannot be done blocks it by name');
  A.eq(listed.filter(name => !fixed.has(name)), [], journey + ': every name is one fixed text; what varies goes in the detail');
  A.eq(new Set(listed.map(name => fixed.get(name))).size, listed.length, journey + ': no two checks share a name');
}

/* ---- the stand-in for an outside agent ---- */
{
  const file = path.join(QA, 'outside-agent.cjs');
  A.eq([...fs.readFileSync(file, 'utf8').matchAll(/require\('([^']+)'\)/g)].map(m => m[1]), ['node:fs'], 'it has nothing to run a command or reach a network with');
  const talk = (...prompts) => spawnSync(process.execPath, [file, 'acp'], { encoding: 'utf8', timeout: 20000, windowsHide: true,
    input: [['initialize', {}], ['session/new', {}], ...prompts.map(text => ['session/prompt', { prompt: [{ type: 'text', text }] }])]
      .map(([method, params], id) => JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n').join('') }).stdout;
  A.ok(/The code is ANCHOR\./.test(talk('Keep this in mind: the code is ANCHOR', 'What is the code?')), 'it knows what it was told in this session');
  A.ok(/You have not told me a code\./.test(talk('What is the code?')), 'and says so when it was told nothing');
}

A.report('qa-habits.test');
