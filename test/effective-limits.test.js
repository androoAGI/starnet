'use strict';
/* Pure registry readback plus the actual settings renderer. Unknown facts remain unknown; proposed restart
 * values never masquerade as active caps, and a sign-in/local chat does not inherit a dollar-run cap. */
const assert = require('node:assert/strict');
const { readFrontendFile } = require('./helpers/frontend-source.js');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const R = require('../sidecar/limits-registry.js');
const active = { maxIters: 0, maxConcurrentAgents: 0, consentTimeoutMs: 120000, cronTickMs: 60000,
  maxSubscriptionTokens: 9000000, maxUnpricedTokens: 2000000 };
const projection = R.effective({ classes: ['subscription', 'local', 'managed', 'metered'], env: key => key === 'MAX_UNPRICED_TOKENS' ? '2000000' : undefined,
  active, runtimeSaved: { maxIters: 20, maxSubscriptionTokens: 9000000 }, runtimeBootSaved: {},
  budget: { perRun: 0, perAgent: 1, perDay: 5, global: 0 }, budgetSaved: { perDay: 5, perRun: 0 },
  readback: { managedPerRun: { value: 2, source: 'default' }, unknownImageRun: { value: 10, source: 'default' } } });
const row = key => projection.rows.find(r => r.key === key);
assert.deepEqual([row('maxIters').value, row('maxIters').nextValue, row('maxIters').source], [0, 20, 'default'], 'pending restart leaves active value/source truthful');
assert.deepEqual([row('maxSubscriptionTokens').value, row('maxSubscriptionTokens').nextValue, row('maxSubscriptionTokens').source], [9000000, undefined, 'saved'], 'next-run ceiling can be active without restart');
assert.equal(row('maxUnpricedTokens').source, 'env', 'explicit environment source wins');
assert.deepEqual([row('perRun').value, row('perRun').source], [0, 'saved'], 'explicit no-cap is a real saved choice');
assert.deepEqual(row('perRun').inUse, ['metered', 'managed'], 'sign-in/local chat has no dollar-run cap');
assert.ok(row('perDay').inUse.includes('subscription') && row('perDay').inUse.includes('local'), 'paid media keeps cross-run dollar policy');
assert.deepEqual(row('managedPerRun').inUse, ['managed']);
assert.deepEqual(row('maxSubscriptionTokens').inUse, ['subscription']);
assert.deepEqual([row('workerUsd').value, row('workerUsd').source], [null, 'unknown'], 'missing enforcing-owner readback is not the catalog default');
const ui = readFrontendFile('frontend/app/stationui.js');
const from = ui.indexOf('  function effectiveLimitsHtml('), to = ui.indexOf('\n  function wireBudget(', from);
assert.ok(from >= 0 && to > from, 'actual settings renderer exists');
const ctx = vm.createContext({ esc: value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]) });
vm.runInContext(ui.slice(from, to) + '\nthis.render = effectiveLimitsHtml;', ctx);
const html = ctx.render(projection);
assert.match(html, /WHAT|API KEY/, 'current payer groups render');
assert.match(html, /saved: 20; after restart/, 'pending restart disclosed beside active value');
assert.match(html, /Paid images only; chat calls spend no dollars\./, 'plan/local media distinction is visible');
assert.match(html, /unavailable/, 'unknown owner readback stays unavailable');
assert.doesNotMatch(html, /<input|<button|generationId/, 'effective inventory is read-only and does not expose provider handles');
const hostile = { classes: ['subscription'], rows: [{ ...row('maxSubscriptionTokens'), label: '<img src=x onerror=bad>', hint: '<script>bad</script>', where: '"bad"', env: '<bad>' }] };
assert.doesNotMatch(ctx.render(hostile), /<img|<script>|STARNET_<bad>/, 'metadata rendered as text');
// the limits a person can change stand first, the built-in ones behind one fold, and no figure is in milliseconds (st-system-8)
const one = ctx.render({ classes: ['metered'], rows: projection.rows.map(r => ({ ...r, value: r.value === null ? r.def : r.value })) });
assert.equal(one.split('<details').length, 2, 'one fold for the built-in limits of a payer');
const [yours, built] = one.split('<details');
assert.ok(/PER DAY/.test(yours) && /CONSENT TIMEOUT/.test(yours) && !/TOOL OUTPUT FLOOR|WORKER SILENCE/.test(yours), 'what SETTINGS can change stands in the open');
assert.ok(/TOOL OUTPUT FLOOR/.test(built) && /WORKER SILENCE/.test(built), 'the rest is all still there, in the fold');
assert.match(one, /<strong>2 minutes<\/strong>/, 'CONSENT TIMEOUT reads 2 minutes');
assert.match(one, /<strong>45 seconds per pass<\/strong>/, 'SKILL PASS TIMEOUT reads 45 seconds per pass');
assert.doesNotMatch(one, /\d ms\b|\bday rail\b|restart the app| > /, 'no milliseconds, no program words');
// the background token limit is set on the agent's MEMORY page, not in SETTINGS: its line names that card, and it is no built-in limit
const aux = projection.rows.find(r => r.key === 'auxTokenCeiling'), plan = ctx.render({ classes: ['subscription'], rows: projection.rows.map(r => ({ ...r, value: r.value === null ? r.def : r.value })) });
assert.equal(aux.where, 'CREW > AGENTS > MEMORY > HOW IT LEARNS');
assert.ok(readFrontendFile('frontend/app/easy-dossier.js').includes("'HOW IT LEARNS'"), 'the card is called that');
assert.ok(plan.indexOf('BACKGROUND SIGN-IN TOKENS') > 0 && plan.indexOf('BACKGROUND SIGN-IN TOKENS') < plan.indexOf('<details'), 'and stands with the limits a person can change');
assert.match(ctx.render(null), /unavailable/, 'missing API section is not an all-clear');
assert.match(ctx.render({ classes: [], rows: [] }), /No payer is selected/, 'empty payer inventory states its scope');
console.log('effective-limits.test: active/source/payer/unknown/read-only renderer assertions OK');
