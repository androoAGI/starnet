/* Offline regressions for image-task admission, credential routing, and truthful completion. */
'use strict';
const { readSidecarSource } = require('./helpers/source');
const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const ImageTask = require('../sidecar/image-task.js');
const ModelDock = require('../frontend/app/modeldock.js');

// Explicit creation requests are guarded; analysis/discussion/negation stays on the ordinary path.
A.eq(ImageTask.classify('Create an image of a red cube'), { kind: 'image-generation' }, 'classifies an explicit image-generation request');
A.eq(ImageTask.classify('Please make me a picture of Northstar'), { kind: 'image-generation' }, 'classifies a named visual artifact request');
A.eq(ImageTask.classify('create any image'), { kind: 'image-generation' }, 'classifies a direct image request without an of-clause');
A.eq(ImageTask.classify('Draw me a capybara in a spacesuit'), null, 'an unspecified drawing medium retains the ordinary tool path');
A.eq(ImageTask.classify('Analyze this image and describe it'), null, 'image analysis is not mistaken for generation');
A.eq(ImageTask.classify('Design a logo system and usage guide'), null, 'an ambiguous design deliverable is not forced onto the raster STUDIO path');
A.eq(ImageTask.classify('Do not generate an image; write the prompt only'), null, 'a negated generation request is not artifact-gated');

for (const prompt of [
  'Draw a distinction between TCP and UDP',
  'Illustrate your reasoning with a text example',
  'Create a Docker image for this Node app',
  'Make the profile picture clickable',
  'Explain how image generators create pictures',
  'The image is broken. Create a fix for the upload handler',
  'Write a prompt that says: create an image of a red cube',
  'Can you explain how to generate an image of a red cube?',
  'Do not draw an image of a red cube',
  'Create an SVG image of a red cube',
  'Create an image of a red cube using CSS',
  'Generate an image of a diagram in Mermaid',
  'Draw an image of the architecture using ASCII',
  'Create an image processing script'
]) A.eq(ImageTask.classify(prompt), null, 'ordinary request is not STUDIO-gated: ' + prompt);
for (const prompt of [
  'Please create an image of a red cube',
  'Could you please generate a picture showing a moonlit forest?',
  'Draw an illustration depicting a capybara in a spacesuit',
  'Make me a photorealistic image of a mountain'
]) A.eq(ImageTask.classify(prompt), { kind: 'image-generation' }, 'explicit visual request retains artifact enforcement: ' + prompt);

// Image-output OpenAI models stay off the streaming agent wire and out of the model dock.
A.eq(ImageTask.isImageModel('openai', 'gpt-image-2'), true, 'gpt-image-2 is recognized as an OpenAI image-output model');
A.eq(ImageTask.isAgentModel('openai', 'gpt-5.5'), true, 'OpenAI text models remain valid agent models');
A.ok(/Choose a text model/.test(ImageTask.agentModelBlocker('openai', 'gpt-image-2')), 'image-only model preflight names the working text-model path');
A.eq(ModelDock._internals.isAgentModel({ provider: 'openai', id: 'gpt-image-2' }), false, 'model dock filters OpenAI image-only models');
A.eq(ModelDock._internals.isAgentModel({ provider: 'openai', id: 'gpt-5.5' }), true, 'model dock retains OpenAI text models');

// The configured provider/model remains the agent route. Only credentials proven compatible with
// a dedicated STUDIO transport may be selected for the separate generation call.
const direct = ImageTask.resolveRoute({ providerId: 'openrouter', runKey: 'run-or-key', stationOpenRouterKey: 'station-or-key' });
A.eq(direct.key, 'run-or-key', 'an OpenRouter run uses its own configured key');
A.eq(direct.keySource, 'run', 'the route records that the run key authorized generation');
const directOpenAI = ImageTask.resolveRoute({ providerId: 'openai', runKey: 'run-openai-key', providerBaseUrl: 'https://api.openai.com/v1/' });
A.eq(directOpenAI, { ok: true, provider: 'openai', protocol: 'openai-images', key: 'run-openai-key', baseUrl: 'https://api.openai.com/v1', keySource: 'run' }, 'an OpenAI run keeps its key and selects the Images API transport');
const borrowed = ImageTask.resolveRoute({ providerId: 'gemini', runKey: 'gemini-key', stationOpenRouterKey: 'station-or-key' });
A.eq(borrowed.key, 'station-or-key', 'a non-OpenRouter run uses the separately connected station OpenRouter key');
A.eq(borrowed.keySource, 'station', 'the route never relabels the configured provider key');
const managedInput = { providerId: 'starnet', runKey: 'untrusted-request-key', providerBaseUrl: 'https://wrong.example/v1', managedKey: 'device-token', managedBaseUrl: 'https://account.starnetos.com/v1/' };
const managed = ImageTask.resolveRoute(managedInput);
A.eq(managed, { ok: true, provider: 'starnet', protocol: 'openrouter-chat', key: 'device-token', baseUrl: 'https://account.starnetos.com/v1', keySource: 'managed' }, 'credits-only route keeps the linked credential and endpoint together');
for (const providerId of ['gemini', 'codex', 'custom', 'anthropic']) {
  A.eq(ImageTask.resolveRoute({ ...managedInput, providerId }).provider, 'starnet', providerId + ' conversation can generate using linked credits');
}
A.eq(ImageTask.resolveRoute({ ...managedInput, managedBaseUrl: '', stationOpenRouterKey: 'byok' }).ok, false, 'missing managed endpoint cannot leak device token or silently spend BYOK');
A.eq(ImageTask.resolveRoute({ ...managedInput, managedKey: '' }).ok, false, 'missing managed credential fails closed');
A.eq(ImageTask.admissionBlocker({ hasStudio: true, studioEnabled: true, route: managed }), null, 'linked credits admit generation without an OpenRouter key');
const impossible = ImageTask.resolveRoute({ providerId: 'gemini', runKey: 'gemini-key', stationOpenRouterKey: '' });
A.eq(impossible.ok, false, 'a Gemini key alone is not treated as an OpenRouter STUDIO route');
A.eq(impossible.code, 'media-route-required', 'the incompatible credential path has an exact blocker code');
const borrowedOpenAI = ImageTask.resolveRoute({ providerId: 'gemini', runKey: 'gemini-key', stationOpenAIKey: 'station-openai-key', stationOpenAIBaseUrl: 'https://api.openai.com/v1' });
A.eq(borrowedOpenAI.provider, 'openai', 'a text run can use a separately connected OpenAI key for STUDIO generation');
A.eq(borrowedOpenAI.protocol, 'openai-images', 'the station OpenAI route selects the dedicated Images API');

// The ChatGPT sign-in is a keyless STUDIO route: first for a run on the plan, last resort for any other text run,
// never for a StarNet-credits run.
const planRoute = { ok: true, provider: 'codex', protocol: 'codex-responses', key: '', baseUrl: '', keySource: 'plan' };
A.eq(ImageTask.resolveRoute({ providerId: 'codex', codexSignedIn: true }), planRoute, 'a Codex run renders on its own ChatGPT plan');
A.eq(ImageTask.resolveRoute({ ...managedInput, providerId: 'codex', codexSignedIn: true }).provider, 'codex', 'a Codex run uses the plan before spending linked credits');
// decision 1: the station's OpenRouter credential is placed by its RANK (credential-store.js credentialFor). 'primary' (the desktop
// keychain's key, the branded STARNET_/SKYNET_OPENROUTER_KEY) comes before the station's OpenAI key, as the alias always did; 'gap'
// (a key a page saved, a bare OPENROUTER_API_KEY) comes after every other route, so a route that already rendered keeps billing
// where it did (#146). Either way it goes to the endpoint saved with it.
{
  const station = { providerId: 'custom', runKey: 'c', stationOpenRouterKey: 'or', stationOpenRouterBaseUrl: 'http://proxy.test/v1/', stationOpenAIKey: 'oa', stationOpenAIBaseUrl: 'https://oa.test/v1' };
  const primary = ImageTask.resolveRoute({ ...station, stationOpenRouterRank: 'primary' });
  A.eq([primary.provider, primary.key, primary.baseUrl, primary.keySource], ['openrouter', 'or', 'http://proxy.test/v1', 'station'], 'a primary OpenRouter credential comes before the station OpenAI key, at the endpoint saved with it');
  A.eq(ImageTask.resolveRoute(station).provider, 'openrouter', 'an unranked key is primary (the rank says when it is not)');
  const gap = { ...station, stationOpenRouterRank: 'gap' };
  A.eq(ImageTask.resolveRoute(gap).provider, 'openai', 'a gap credential never displaces the station OpenAI key');
  const noOpenAI = { ...gap, stationOpenAIKey: '' };
  A.eq(ImageTask.resolveRoute({ ...noOpenAI, codexSignedIn: true }).provider, 'codex', 'a gap credential never displaces the ChatGPT sign-in either');
  const filled = ImageTask.resolveRoute(noOpenAI);
  A.eq([filled.ok, filled.provider, filled.key, filled.baseUrl], [true, 'openrouter', 'or', 'http://proxy.test/v1'], 'a gap credential fills the gap, at the endpoint saved with it');
  A.eq(ImageTask.resolveRoute({ ...noOpenAI, providerId: 'starnet' }).ok, false, 'a gap credential never reaches a StarNet-credits run');
  A.eq(ImageTask.resolveRoute({ ...noOpenAI, stationOpenRouterRank: 'primary', providerId: 'starnet' }).ok, false, '...and neither does a primary one');
  A.eq(ImageTask.resolveRoute({ ...noOpenAI, managedKey: 'dev', managedBaseUrl: 'https://cloud.test/v1' }).provider, 'starnet', 'the linked account outranks a gap credential');
  A.eq(ImageTask.resolveRoute({ ...noOpenAI, providerId: 'openrouter', runKey: 'run', providerBaseUrl: 'http://run.test/v1' }).key, 'run', 'a run on OpenRouter uses its own key, never the station credential');
}
A.eq(ImageTask.resolveRoute({ providerId: 'anthropic', runKey: 'k', stationOpenRouterKey: 'or', codexSignedIn: true }).provider, 'openrouter', 'a connected OpenRouter key still wins for a non-Codex run');
A.eq(ImageTask.resolveRoute({ providerId: 'anthropic', runKey: 'k', codexSignedIn: true }), planRoute, 'a keyless non-Codex run falls back to the ChatGPT sign-in');
A.eq(ImageTask.resolveRoute({ providerId: 'starnet', codexSignedIn: true }).ok, false, 'a StarNet-credits run never moves onto the ChatGPT account');
A.eq(ImageTask.resolveRoute({ providerId: 'codex', codexSignedIn: false }).code, 'media-route-required', 'a dead or missing sign-in is no route');
A.ok(/sign in to ChatGPT/.test(ImageTask.admissionBlocker({ hasStudio: true, studioEnabled: true, route: { ok: false }, providerId: 'codex', model: 'gpt-5.5' })), 'the blocker names the ChatGPT sign-in as a fix');

const noGear = ImageTask.admissionBlocker({ hasStudio: false, studioEnabled: false, route: direct, providerId: 'openrouter', model: 'x' });
A.ok(/Open BUILD MODE, place a STUDIO/.test(noGear), 'missing gear names the exact BUILD MODE action');
const disabled = ImageTask.admissionBlocker({ hasStudio: true, studioEnabled: false, route: direct });
A.ok(/MEDIA STUDIO is disabled/.test(disabled) && /CONNECT › ABILITIES › TOOLS/.test(disabled), 'disabled STUDIO names the exact toolset action instead of asking for another prop');
const noRoute = ImageTask.admissionBlocker({ hasStudio: true, studioEnabled: true, route: impossible, providerId: 'gemini', model: 'gemini-2.5-pro' });
A.ok(/gemini \/ gemini-2\.5-pro/.test(noRoute) && /link this station/.test(noRoute), 'incompatible model/key path names both the configured route and exact fix');
A.eq(ImageTask.admissionBlocker({ hasStudio: true, studioEnabled: true, route: direct }), null, 'a placed, enabled STUDIO plus compatible credential is admitted');

// Completion is artifact-backed. Successful prose, successful unrelated tools, or a generic file
// cannot turn an image request green; a collector-proven image path can.
const falseDone = { reason: 'done', messages: [{ role: 'assistant', content: 'Done!' }] };
const completionError = ImageTask.enforceCompletion(falseDone, [{ kind: 'file', path: 'notes.txt' }]);
A.eq(falseDone.reason, 'error', 'done without an image artifact is rewritten to error');
A.ok(/without a produced image artifact/.test(completionError), 'the completion error states the missing proof exactly');
const trueDone = { reason: 'done' };
A.eq(ImageTask.enforceCompletion(trueDone, [{ kind: 'image', path: 'images/result.png' }]), null, 'a produced image artifact preserves done');
A.eq(trueDone.reason, 'done', 'artifact-backed completion stays done');
const clarification = { reason: 'done' };
A.eq(ImageTask.enforceCompletion(clarification, [], { clarifying: true }), null, 'a Task Brief clarification is neutral, not a false completion');
A.eq(clarification.reason, 'done', 'the Task Brief host may map the neutral turn to clarifying');
const alreadyFailed = { reason: 'budget' };
A.eq(ImageTask.enforceCompletion(alreadyFailed, []), null, 'an existing non-success terminal is not rewritten');
A.eq(alreadyFailed.reason, 'budget', 'existing failure reason is preserved');

// Composition-root lock: the pure policy must guard the real run host, including the
// terminal event that consumers use as completion truth.
const indexSource = readSidecarSource();
const runHost = indexSource.slice(indexSource.indexOf('async function runOnce(o)'));
const admissionAt = runHost.indexOf('ImageTask.admissionBlocker');
const loopAt = runHost.indexOf('result = await runAgentLoop');
A.ok(admissionAt >= 0 && loopAt > admissionAt, 'the STUDIO blocker runs before the configured model/fallback loop');
A.ok(/makeImageTools\(\{ openrouter: studioRoute\.ok \? \{ apiKey: studioRoute\.key, model, baseUrl: studioRoute\.baseUrl, provider: studioRoute\.provider, protocol: studioRoute\.protocol/.test(runHost), 'the image tool receives only the compatible resolved key and protocol route');
// #118: the plan image host's live list is read through the SAME primary sign-in image.js posts with (never an extra
// account's list), only on the plan route, and the run's own model is offered only for a Codex run.
const hostListAt = runHost.indexOf('const codexHostModels = codexMemoLiveModelIds(');
A.ok(hostListAt > 0 && hostListAt < runHost.indexOf('const imageTools = makeImageTools('), 'the image-host list is built before the image tools');
A.ok(/const codexHostModels = codexMemoLiveModelIds\(async \(\) => selectProvider\(\{ provider: 'codex', fetch: globalThis\.fetch, token: await ensureCodexAccessToken\(\), renewToken: forceRefreshCodexAccessToken, baseUrl: studioRoute\.baseUrl \|\| '' \}\)\.listModels\(\)\);/.test(runHost), 'the image-host list is the image sign-in\'s LIVE catalog through the per-run memo (offline fallback excluded there, unit-proven in provider.codex.test.js)');
A.ok(/codexHostModels: studioRoute\.protocol === 'codex-responses' \? codexHostModels : undefined, codexRunModel: \(\) => \(usingCodex \? model : ''\)/.test(runHost), 'image.js gets the host list on the plan route and the run model only for a Codex run');
A.ok(/const agentModelBlocker = ImageTask\.agentModelBlocker[\s\S]*const imageRoomId/.test(runHost), 'image-only models are rejected before STUDIO admission or a provider request');
// (run-wire-resolver lane) diagnostics take the pair from ONE source: the newest run's provider AND model, else the Overseer's resolved pair
A.ok(/provider: activeProviderId/.test(runHost) && /\(recent && \(recent\.provider \|\| recent\.model\)\) \? \{ provider: recent\.provider, model: recent\.model \} : runWireFor\('agent'\)/.test(indexSource), 'run history and diagnostics keep the actual provider beside the actual model');
A.ok(/\(taskBrief \|\| imageTask\).*agent\.run\.end/.test(runHost), 'a provisional image-task done event is buffered until artifact settlement');
A.ok(/ImageTask\.enforceCompletion\(result, execution\.artifactList\(\)/.test(runHost), 'the real artifact ledger settles image completion');
A.ok(/reason: taskQuestionAsked \? 'clarifying' : \(\(result && result\.reason\)/.test(runHost), 'the emitted terminal uses the artifact-corrected result reason');



const byokRecovery = ImageTask.admissionBlocker({ hasStudio: true, studioEnabled: true, providerId: 'custom', model: 'local-model', route: { ok: false } });
A.ok(/OpenAI or OpenRouter API key/.test(byokRecovery) && /StarNet account/.test(byokRecovery), 'BYOK media recovery exposes all supported routes');
const managedRecovery = ImageTask.admissionBlocker({ hasStudio: true, studioEnabled: true, providerId: 'starnet', route: { ok: false } });
A.ok(/relink/.test(managedRecovery) && !/OpenRouter/.test(managedRecovery), 'managed failure stays on the linked-account route');

A.report('image-task.test');
