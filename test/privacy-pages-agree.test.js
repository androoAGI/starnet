/* node test/privacy-pages-agree.test.js — THE TWO PRIVACY TEXTS SAY THE SAME TRUE THINGS (0.17.0 review, item 23).

   PRIVACY.md and website/legal/privacy.html each promised "these are the only outbound cases" and disagreed: one said a
   connector sign-in is encrypted, the other plaintext; one knew the Antigravity recap, the other did not; neither named the
   requests the app makes by itself. Two halves:
     1. the shared sections are the same words in both files, so one can never be corrected alone;
     2. what the code contacts by itself is asked from the code (each module run on a recording fetch) and must be named. */
'use strict';
const fs = require('fs');
const path = require('path');
const A = require('./_assert.js');
const { readSidecarSource } = require('./helpers/source');
const ROOT = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const MD = read('PRIVACY.md'), PAGE = read('website/legal/privacy.html'), HELD = read('website/legal/_privacy.nocredits.html');
const squeeze = s => s.replace(/\s+/g, ' ').trim();
const mdWords = s => squeeze(s.replace(/^\| --- .*$/gm, '').replace(/^```$/gm, '').replace(/^\s*- /gm, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  .replace(/^#+ /gm, '').replace(/\*\*|`/g, '').replace(/\|/g, ' '));
const htmlWords = s => squeeze(s.replace(/<\/?(?:code|strong|em|a)\b[^>]*>/g, '').replace(/<[^>]+>/g, ' ')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
const sections = (text, mark) => {
  const out = new Map();
  for (const part of text.split(mark).slice(1)) {
    const cut = part.search(/\n|<\/h[23]>/);
    out.set(squeeze(part.slice(0, cut).replace(/&gt;/g, '>').replace(/&amp;/g, '&')), part.slice(cut));
  }
  return out;
};
const md = sections(MD, /^#{2,3} /m), page = sections(PAGE, /<h[23][^>]*>/), held = sections(HELD, /<h[23][^>]*>/);

// ---- 1. the same words
{
  const own = new Set(['This website (starnetos.com)', 'Changes']);   // the website speaks of itself; the last lines are each file's own
  const names = [...md.keys()].filter(k => !own.has(k));
  A.ok(names.length >= 17, 'PRIVACY.md has its sections (' + names.length + ')');
  A.eq([...page.keys()].filter(k => !own.has(k)), names, 'both texts have the same sections in the same order');
  for (const k of names) A.eq(htmlWords(page.get(k) || ''), mdWords(md.get(k)), 'the same words in both: ' + k);
  // the variant kept for a release without credits: the same sections but that one, and the same words wherever credits play no part
  A.eq([...held.keys()].filter(k => !own.has(k)), names.filter(k => !/Credits/.test(k)), 'the held variant has the same sections');
  for (const k of names.filter(k => held.has(k) && !/credit|StarNet account/i.test(md.get(k)))) A.eq(htmlWords(held.get(k)), mdWords(md.get(k)), 'the held variant says the same: ' + k);
}

// ---- 2. what the code really does
(async () => {
  const called = [];
  const record = answer => async url => { called.push(String(url)); return { ok: true, status: 200, headers: { get: () => null }, json: async () => answer, text: async () => JSON.stringify(answer) }; };
  await require('../sidecar/providers/liveprices.js').makeLivePrices({ fetchImpl: record({}), now: () => 1 }).refresh(true);
  const src = readSidecarSource();
  const cloud = (/CLOUD_URL_DEFAULT = '(https:[^']+)'/.exec(src) || [])[1];
  A.ok(!!cloud, 'the account service has one built-in address');
  await require('../sidecar/tierlist.js').makeTierList({ fetch: record({ boards: [] }), now: () => 1, baseUrl: cloud }).get({});
  await require('../sidecar/providers/openrouter.js').makeOpenRouterProvider({ fetch: record({ data: [] }) }).listModels().catch(() => []);
  called.push(require('../sidecar/browser-install.js').VERSIONS_URL, require('../sidecar/computer-control.js').URL);
  const hosts = [...new Set(called.map(u => new URL(u).hostname))];
  A.eq(hosts.sort(), ['account.starnetos.com', 'github.com', 'googlechromelabs.github.io', 'models.dev', 'openrouter.ai'], 'the addresses the app reaches by itself, asked from the code');
  const spoken = (/String\(o2\.text \|\| '([^']+)'\)/.exec(src) || [])[1];
  A.ok(!!spoken, 'the startup voice check speaks one fixed line');
  const { TEXT_MAX } = require('../sidecar/agy/recap.js');
  const together = require('../sidecar/providers/registry.js').getProviderProfile
    ? new URL(require('../sidecar/providers/registry.js').getProviderProfile('together').baseUrl).hostname : 'api.together.ai';

  for (const [label, doc, map] of [['PRIVACY.md', MD, md], ['privacy.html', PAGE, page], ['the held variant', HELD, held]]) {
    const words = squeeze(doc.replace(/<[^>]+>/g, '')).replace(/`/g, '');
    const auto = map.get('11. Small requests the app makes by itself') || '';
    for (const h of hosts) A.ok(auto.includes(h), label + ' names ' + h + ' among the requests the app makes by itself');
    A.ok(squeeze(auto).includes('"' + spoken + '"'), label + ' quotes the words the voice check sends');
    A.ok(words.includes(TEXT_MAX.toLocaleString('en-US') + ' characters'), label + ' gives the recap its real size');
    A.ok(words.includes(together), label + ' names the Together address the app really asks (' + together + ')');
    A.ok(!/only outbound cases|exactly these situations|Nothing else\./i.test(words), label + ' no longer promises a closed list that is not one');
    A.ok(/connectors\/servicekeys\.json[\s\S]{0,120}Plaintext/i.test(doc), label + ' says a saved service key is plaintext');
    A.ok(/connectors\/state\.json[\s\S]{0,120}AES-256-GCM encrypted on desktop/i.test(doc), label + ' says connector sign-ins are encrypted on desktop');
    A.ok(doc.includes('.secrets/provider-keys.json'), label + ' names the file a provider key falls back to outside the desktop app');
  }

  // ---- 3. what the second review of 0.17.0 measured (12-23)
  // pictures: a linked station's own-key chat has its pictures looked at through StarNet's gateway, unless the key is one of these
  const { resolveRoute } = require('../sidecar/image-task.js');
  const picturesGo = (providerId, more) => resolveRoute(Object.assign({ providerId, runKey: 'k', managedKey: 'm', managedBaseUrl: 'https://gateway.test', stationOpenRouterKey: 'o', stationOpenRouterRank: 'primary' }, more)).provider;
  A.eq(['anthropic', 'gemini', 'claude-code'].map(p => picturesGo(p)), ['starnet', 'starnet', 'starnet'], 'an Anthropic, Gemini or Claude Code chat sends its pictures to the gateway, a saved OpenRouter key or not');
  A.eq([picturesGo('openrouter'), picturesGo('openai'), picturesGo('codex', { codexSignedIn: true }), picturesGo('anthropic', { managedKey: '' })], ['openrouter', 'openai', 'codex', 'openrouter'], 'an OpenRouter, OpenAI or ChatGPT chat does not, nor does an unlinked station');
  const PRICING = squeeze(read('website/pricing.html').replace(/<[^>]+>/g, ''));
  for (const [label, words] of [['PRIVACY.md', mdWords(md.get('StarNet Credits — only if you buy them') || '')], ['privacy.html', htmlWords(page.get('StarNet Credits — only if you buy them') || '')], ['pricing.html', PRICING]]) {
    A.ok(/exception/i.test(words) && /linked to a StarNet account/.test(words) && /pictures?/i.test(words) && /unless the chat runs on|anything other than/.test(words), label + ' says so');
    A.ok(!/touches us at all|nothing goes through us/i.test(words), label + ' does not say nothing reaches StarNet');
  }
  // speech: a line whose key fails is spoken by Microsoft's voice, a clip an agent makes too
  const SL = require('../sidecar/speech-ladder.js');
  const legs = surface => SL.plan({ identity: { engine: 'keyed' }, policy: SL.policyFor(surface), keyed: [{ provider: 'openrouter', key: 'a' }, { provider: 'openai', key: 'b' }] }).map(l => l.engine);
  A.eq([legs('desk'), legs('agent')], [['openrouter', 'edge'], ['openrouter', 'openai', 'edge']], 'who is sent a line, in turn: the chat\'s, and a clip\'s');
  for (const [label, map, plain] of [['PRIVACY.md', md, mdWords], ['privacy.html', page, htmlWords], ['the held variant', held, htmlWords]]) {
    const voice = plain(map.get('5. Voice — speaking and listening') || ''), auto = plain(map.get('11. Small requests the app makes by itself') || '');
    A.ok(/fails or refuses[^.]*the same line goes to Microsoft as well/.test(voice), label + ' says a failed key\'s line goes to Microsoft too');
    A.ok(/audio clip an agent makes[^.]*to each key you hold in turn[^.]*then to Microsoft/.test(voice), label + ' says the same of a clip');
    A.ok(/Chrome for Testing by itself shortly after the first start/.test(auto) && !/first time a browser is needed/.test(auto), label + ' says when the browser is downloaded');
  }
  A.ok(/browserInternals\.resolveChrome\(false\)[\s\S]{0,120}chromiumInstaller\.ensure\(\)[\s\S]{0,90}\}, 5000\)/.test(src), 'the station starts that download by itself, seconds after it starts');
  if (!/<iframe/.test(read('website/index.html'))) for (const [label, doc] of [['privacy.html', PAGE], ['the held variant', HELD]]) A.ok(!/live preview/i.test(doc), label + ' describes no homepage preview: there is none');
  // away jobs: what asking first stops is a message or a request; a page is opened without a yes
  const tools = []; require('../sidecar/tools/builtin/browser.js').makeBrowserTools({}).register({ register: d => tools.push(d) });
  const asks = name => tools.find(d => d.name === name).requiresConsent;
  A.eq([asks('browser.navigate'), asks('browser.click'), asks('browser.type')], [false, true, true], 'opening a page needs no yes; using it does');
  A.ok(/asks first can&rsquo;t send messages or make API requests while you are away[^<]*It can still open web pages/.test(read('website/docs/guides/night-shift.html')), 'the away guide says so');
  A.report('privacy-pages-agree.test');
})().catch(e => { A.ok(false, 'threw: ' + (e && e.stack || e)); A.report('privacy-pages-agree.test'); });
