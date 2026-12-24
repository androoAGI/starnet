'use strict';
/* node test/voice-default-key.test.js: "Use station default" in SETTINGS belongs to one agent's voice (12-24).
   After the choice went from an agent back to the station, the key of that agent stood there until the voices were read; a press in
   that moment took the station's own voice away. The real picker of stationui.js runs here on the real store of voice.js. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./_assert.js');
const { page, event } = require('./helpers/page-dom.js');
const { functionSourceIn } = require('./helpers/source.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', f), 'utf8');
const tick = () => new Promise(r => setTimeout(r, 0));

(async () => {
  const kept = new Map(), voice = read('voice.js'), from = voice.indexOf('const LOCAL_VOICE_KEY ='), to = voice.indexOf('function microphoneHelp()');
  A.ok(from > 0 && to > from, 'the voice store is found');
  const Voice = vm.runInNewContext('(() => {' + voice.slice(from, to) + '\nreturn { voiceChoice, setVoiceChoice }; })()', { localStorage: { getItem: k => kept.has(k) ? kept.get(k) : null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k) } });
  Voice.setVoiceChoice('af_sky', ''); Voice.setVoiceChoice('am_echo', 'nova');
  const { document } = page('<div id="h"><select id="set-lv-agent"><option value=""></option><option value="nova"></option></select><div id="set-lv-voices"></div><button id="set-lv-inherit"></button><div id="set-lv-msg"></div></div>');
  const waits = [], $ = s => document.querySelector(s), target = $('#set-lv-agent'), key = $('#set-lv-inherit');
  const VoiceLive = { setVoice: (id, aid) => Voice.setVoiceChoice(id, aid), voices: aid => new Promise(r => waits.push(() => r({ available: [{ id: 'af_sky', label: 'Sky', sex: 'female' }], current: Voice.voiceChoice(aid) || 'af_sky', assigned: !!Voice.voiceChoice(aid) }))) };
  const answer = async () => { while (waits.length) waits.shift()(); await tick(); };
  target.value = 'nova';
  vm.runInNewContext('(' + functionSourceIn(read('stationui.js'), 'wireLiveVoice') + ')', { VoiceLive, Voice, voiceForWanted: () => '', settingValue() {}, esc: String, SFX: { click() {} } })($('#h'));
  await answer();
  A.ok(!key.hidden && !key.disabled, 'an agent with a voice of its own has the key');
  target.value = ''; target.dispatchEvent(event('change')); if (target.onchange && !waits.length) target.onchange();
  A.ok(key.hidden, 'the station itself has no such key, not even while its voices are read');
  key.onclick(); await answer();
  A.eq(Voice.voiceChoice(''), 'af_sky', 'and a press that was already on its way leaves the station its voice');
  A.ok(key.hidden && $('#set-lv-msg').textContent === '', 'nothing is said, because nothing changed');
  target.value = 'nova'; target.onchange(); A.ok(!key.hidden, 'back on the agent the key is back'); await answer();
  key.onclick(); await answer(); A.eq([Voice.voiceChoice('nova'), Voice.voiceChoice('')], ['', 'af_sky'], 'there it takes the voice of that agent only');
  A.report('voice-default-key.test');
})().catch(e => { console.error(e); process.exit(1); });
