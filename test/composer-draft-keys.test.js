/* node test/composer-draft-keys.test.js — A KEY THE STATION HIDES IS A KEY THE PAGE KEEPS OUT OF A SAVED DRAFT (0.17 review, 2026-12-21).

   What you have not sent is written into the station's save, which is plain text. The page cuts keys out of it with its own list
   (workstreams.js KEY_RES), because it cannot load the station's (sidecar/context.js SECRET_PATTERNS). One example for each of the
   station's rules holds the two together: a rule added there without a shape here is red.

   Every key is made up and put together while the test runs. */
'use strict';
const A = require('./_assert.js');
const W = require('../frontend/app/workstreams.js');
const { redact } = require('../sidecar/context.js');
const { readSidecarSource } = require('./helpers/source.js');

const x = (n, from) => (from || 'aB3dE5fG7hJ9kL2mN4pQ6rS8tU0vW1xY3z').repeat(9).slice(0, n), hex = n => x(n, '9f8e7d6c5b4a3210'), caps = n => x(n, 'A1B2C3D4E5F6G7H8');
const pem = side => '-----' + side + ' RSA PRIVATE' + ' KEY-----';
// one for each rule, in the station's order; [text before the key, the key]
const KEYS = {
  'a private key': ['', pem('BEGIN') + '\n' + x(64) + '\n' + x(40) + '\n' + pem('END')],
  'OpenRouter': ['', 'sk-or-v1-' + x(9)], 'Anthropic': ['', 'sk-ant-' + x(9)], 'OpenAI project': ['', 'sk-proj-' + x(40)],
  'Stripe': ['', 'sk_' + 'live_' + x(24)], 'AWS': ['', 'AKIA' + caps(16)], 'Google API': ['', 'AIza' + x(35)], 'Google access': ['', 'ya29.' + x(40)],
  'GitHub': ['', 'ghs_' + x(36)], 'GitHub fine-grained': ['', 'github_pat_' + x(60)], 'GitLab': ['', 'glpat-' + x(20)],
  'Slack': ['', 'xoxe-' + x(24)], 'Slack app': ['', 'xapp-1-' + x(30)], 'Discord': ['', 'M' + x(25) + '.' + x(6) + '.' + x(32)],
  'Matrix': ['', 'syt_' + x(20)], 'Google refresh': ['', '1//0' + x(40)], 'Groq': ['', 'gsk_' + x(40)], 'Perplexity': ['', 'pplx-' + x(40)],
  'Notion': ['', 'ntn_' + x(40)], 'Linear': ['', 'lin_api_' + x(30)], 'SendGrid': ['', 'SG.' + x(20) + '.' + x(40)], 'a StarNet line trigger': ['', 'whk_' + x(30)],
  'Hugging Face': ['', 'hf_' + x(34)], 'xAI': ['', 'xai-' + x(40)], 'Twilio': ['', 'AC' + hex(32)], 'a JWT': ['', ['eyJ' + x(20), 'eyJ' + x(40), x(30)].join('.')],
  'Telegram': ['', '8123456789:AA' + x(33)], 'any sk- key': ['', 'sk-' + x(20)], 'a bearer token': ['Bearer ', x(12)],
  'the password in a link': ['postgres://me:', 'quiet' + 'river', '@db.example.com/shop'], 'a named password': ['password=', x(9)]
};
const NOT_COPIED = 1;   // the station also hides a key that is already masked ("sk-…****…"): nobody can use one, and it may be what you are asking about

const source = readSidecarSource(), at = source.indexOf('const SECRET_PATTERNS = ['), rules = (source.slice(at, source.indexOf('\n  ];', at)).match(/^    \[/gm) || []).length;
A.eq(rules - NOT_COPIED, Object.keys(KEYS).length, 'the station has a rule without an example here: add one, and its shape to KEY_RES in frontend/app/workstreams.js');

for (const [name, [before, key, after]] of Object.entries(KEYS)) {
  const text = k => 'set it up: ' + before + k + (after || '') + ' and publish the site', put = '[key not saved, paste it again]';
  A.ok(!redact(text(key)).includes(key), name + ': the station hides it');
  A.eq(W.cutKeys(text(key)), text(put), name + ': only the key is cut out of a draft');
  A.eq(W.cutKeys(text(put)), text(put), name + ': and what stands there is left alone');
}
// services on the API KEYS page whose keys have a start of their own: the station's own rules do not name these
for (const [name, key] of Object.entries({ ElevenLabs: 'sk_' + hex(48), Shopify: 'shpat_' + hex(32), Firecrawl: 'fc-' + hex(32), Airtable: 'pat' + x(14) + '.' + hex(64), Jina: 'jina_' + x(60) }))
  A.eq(W.cutKeys('use ' + key + ', then publish'), 'use [key not saved, paste it again], then publish', name + ': cut out of a draft');
// a key of letters only is still a key (12-23: the real filter kept the one the workflow draft test typed)
const letters = n => x(n, 'abcdefghijklmnopqrstuvwxyz');
for (const [before, key] of [['', 'sk-' + letters(26)], ['', 'sk-proj-' + letters(40)], ['', 'gsk_' + letters(40)], ['Bearer ', letters(30)]])
  A.eq(W.cutKeys('use ' + before + key + ' now'), 'use ' + before + '[key not saved, paste it again] now', 'letters only: ' + (before + key).slice(0, 10));
const two = 'first gsk_' + x(30) + ', then ghp_' + x(36) + '.';
A.eq(W.cutKeys(two), 'first [key not saved, paste it again], then [key not saved, paste it again].', 'each key of a message');

for (const plain of ['commit ' + hex(40), 'md5 ' + hex(32), 'sha256 ' + hex(64), 'docs/sk-learn-how-to-use-it.md', 'notes/xai-grok-and-pplx-comparison-2026.md', 'what a bearer authentication-scheme is', 'a bearer internationalization/localization note', 'sk-internationalization-and-localization.md',
  'install sk-video and sk-learn-contrib-model-selection first', 'fc-cache -f -v', 'patent.pending', 'sk_learn_pipeline = make_pipeline()', 'hf_internal_testing_tiny_random_model',
  'password: the same as before', 'authorization: pending', 'http://localhost:8787/station and mail me@example.com', 'the 12345678:9 ratio', 'id 3f2b8c1e-5d4a-4b6f-9e7d-0a1b2c3d4e5f', '', 'AIza', 'sk-'])
  A.eq(W.cutKeys(plain), plain, 'ordinary text stays: ' + plain.slice(0, 40));

// it runs at every pause in typing: a very long paste must not hold the page
const heavy = ['a', 'a.', 'eyJa-', 'sk-', 'password', 'a:', 'SG.a', 'x ', 'http://a:'].map(s => s.repeat(Math.ceil(100000 / s.length))), t0 = process.cpuUsage().user;
for (const s of heavy) W.cutKeys(s);
A.ok((process.cpuUsage().user - t0) / 1000 < 3000, 'nine pastes of 100,000 characters take ' + Math.round((process.cpuUsage().user - t0) / 1000) + ' ms');
A.report('composer-draft-keys.test');
