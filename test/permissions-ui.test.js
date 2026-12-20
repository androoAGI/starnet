'use strict';
// permissions-ui.test.js — source-lock that the Permissions Panel is wired into the SETTINGS view (stationui.js):
// the crew access slider, the standing-grant list, and the store hooks that drive them. A grep-style
// guard (mirrors autonomy-ui / autojobs-ui) so the panel can't silently regress out of the build.
const assert = require('assert');
const fs = require('fs'); const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'stationui.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'app.js'), 'utf8');

let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

// the reorganized pane: execution profile is independent from approval, then unattended + standing grants
// (no duplicated inner h4 for the SECTION — the PROVIDERS rule), topped by the master FULL BYPASS switch.
// Each block header is a real .ms-h (the shared divider-rule idiom), not body-weight .set-row prose —
// that flatness is exactly what made the pane unreadable before the 08-05 spacing pass.
ok(/<h4 class="ms-h">EACH CREW MEMBER/.test(src), 'the crew list is a real section header');
// The unattended ladder lives in AUTONOMY only. Crew Access never writes it.
ok(!/ONE-STEP AUTONOMY/.test(src) && !/id="perm-level"/.test(src), 'no second copy of the AUTONOMY ladder on the permissions pane');
ok(!/id="perm-full-all"/.test(src) && !/id="perm-ask-all"/.test(src), 'no whole-station sweep buttons repeating the postures');
ok(/<h4 class="ms-h"[^>]*>STANDING APPROVALS/.test(src), 'standing-approvals header is a real section header');   // org P02: it carries an id + the consent-timeout data-tip
// Block NUMBERS are gone. They forced the reader to hold a cross-reference ("overridden by block 2")
// and they only existed because the pane made a newcomer walk all four blocks in order.
ok(!/ms-h">\d · /.test(src) && !/block 2/i.test(src), 'no numbered blocks and no cross-references to them');

// ── THE POSTURE FRONT DOOR ──
// Measured: the previous pass still cost 547 words + 16 controls to set up ONE agent. Three postures
// compose reach + approval + unattended so a newcomer answers ONE question; the rest is behind a fold.
ok(/const STATION_POSTURES = \[/.test(src), 'the station postures table exists');
ok(/id="perm-postures"/.test(src) && /const paintPostures = \(\) =>/.test(src), 'the posture front door is rendered');
for (const p of ['CHECK WITH ME', 'LET IT WORK', 'FULL ACCESS']) ok(new RegExp("label: '" + p + "'").test(src), 'posture offered: ' + p);
// TRUTH: a posture is a shortcut for SETTING values, never a badge claiming one. It lights only when
// every component matches, the override outranks it, and applying counts what actually changed.
ok(src.includes('STATION_POSTURES.find(P => present.every(a => agentPostureOf(a) === P))') && !src.includes('snap.level === P.level'),
  'a posture matches only when every agent has both axes, independently of autonomy');
ok(/if \(!snap\.loaded \|\| snap\.masterBypass \|\| snap\.envFullAccess\) return null;/.test(src),
  'the master override outranks every posture (no card may claim a bypassed station)');
const slider = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'accessslider.js'), 'utf8');
ok(/current: activePosture\(\)/.test(src) && slider.includes("live.lock || 'CUSTOM'"), 'a hand-tuned station reads CUSTOM');
ok(src.includes('await access.config.setCrewAccess(present.slice(), P)') && appSrc.includes('CrewAccess.applyCrew(crew, choice,'),
  'crew presets use one confirmed roster patch for the exact crew');
ok(/STATION_POSTURES[\s\S]{0,900}profile: 'station-gear'[\s\S]{0,900}profile: 'trusted-project'[\s\S]{0,900}profile: 'this-computer'/.test(src),
  'postures only ever name LOCAL-runtime profiles (Docker/SSH need a probe and a saved target)');
ok(/CrewAccess\.mount\(postureWrap, STATION_POSTURES, applyPosture, sfx\)/.test(src) && slider.includes('type="range"'),
  'the three settings drive one range control');
// ADVANCED = the whole-station override + Safe Cell maintenance, ONE fold. The override's EFFECT is never hidden:
// the glance and every crew row report it, and the fold opens itself while the override is ON.
ok(/<details class="perm-fold" id="perm-advanced">/.test(src), 'ADVANCED is one closed fold');
{
  const fold = src.slice(src.indexOf('id="perm-advanced"'), src.indexOf('const secBudget'));
  ok(fold.includes('id="perm-bypass"') && fold.includes('perm-exec-policy'), 'ADVANCED holds the override switch and the idle-cell policy');
  for (const h of ['EACH CREW MEMBER', 'STANDING APPROVALS']) ok(!fold.includes(h), 'NOT hidden in ADVANCED: ' + h);
  ok(!/<details/.test(fold.slice(fold.indexOf('perm-advanced') + 5)), 'no nested disclosure inside ADVANCED');
}
ok(/const advFold = bypassWrap\.closest\('details'\);[\s\S]{0,160}advFold\.open = true;/.test(src),
  'an ON override opens its fold, so the switch outranking every row is on screen');
ok(src.includes('Turn the station override off in <b>Advanced</b>'), 'the glance says where to turn the override off');
ok(/id="perm-crew"[\s\S]{0,400}<h4 class="ms-h"[^>]*>STANDING APPROVALS[\s\S]{0,600}id="perm-advanced"/.test(src),
  'the pane runs question → crew → standing approvals → advanced, in that order');
// TIER 2 MUST STAY VISIBLE. Folding the per-agent rows away over-corrected: a posture can only set
// every agent the SAME way, so the "except this one" control may never hide behind a disclosure.
ok(!/id="perm-finetune"/.test(src), 'the per-agent crew rows are NOT behind a fold');
ok(/EACH CREW MEMBER[\s\S]{0,220}<div class="perm-list" id="perm-crew"><\/div>/.test(src),
  'the crew list sits directly under its own header, outside any details');
// (the fold's contents are asserted in the scoped block above — one place, not two)
// the flip button may never go back to sitting inline after the row's sentence (the collision bug)
ok(/class="perm-agent/.test(src) && /class="pa-state"/.test(src), 'agent rows are structured (name/state/button), not one inline sentence');

// the agent DOSSIER asks the SAME question: ACCESS opens on the three answers, the exact controls fold under it
ok(/function accessAnswerCard\(a\)/.test(src) && /accessAnswerCard\(a\), agCommand\(a\)/.test(src) && /executionProfileCard\(a\) \+ approvalCard\(a\) \+ agSkills\(a\.id\)/.test(src), 'dossier ACCESS opens on the three answers (12-07: the answers are drawn FIRST, the what-it-can-use grid under them)');
ok(/<details class="cf-access-more"[\s\S]{0,200}executionProfileCard\(a\) \+ approvalCard\(a\)/.test(src), 'the exact reach ladder + asking pair fold under MORE OPTIONS in the dossier');
const tools = src.slice(src.indexOf('function agSkills(agentId)'), src.indexOf('function agSkillsBrief(agentId)'));
ok(tools.includes('data-access-agent') && !tools.includes('<details') && src.includes('More options<span class="ag-tool-count">'),
  'the count stays visible and tools share More options without adding another disclosure');
ok(src.includes('CrewAccess.mount(accWrap, STATION_POSTURES, applyOne, sfx, name)') &&
  src.slice(src.indexOf('const applyOne = async P'), src.indexOf('const update = CrewAccess.mount(accWrap')).includes('await savePosture(a, P)'), 'dossier reuses the confirmed slider and waits for the selected agent');
ok(slider.includes("agentName ? p.agentBlurb : p.blurb") && slider.includes("agentName + ' only. '") &&
  slider.includes("agentName ? 'ag-access-note' : 'access-note'"), 'single agent preview names its scope and has a distinct description');

// Advanced approvals retain separate local, project-limited, and remote warnings.
{
  const ap = /function approvalCard\(a\) \{[\s\S]*?\n  \}\n/.exec(src);
  ok(!!ap, 'the dossier asking pair is still its own card');
  ok(ap && /chip\('ask', 'ASK FOR APPROVAL', 'stops to check with you before it writes, runs, or reaches out'/.test(ap[0]) && /chip\('full', 'FULL ACCESS', remote \? '[^']+' : fenced \? 'never asks, inside your approved project folders only' : 'uses the whole local computer without approval prompts'/.test(ap[0]), 'the fold reads ASK FOR APPROVAL / FULL ACCESS, as the candidate had it (THE REACH FENCE 11-08: a TRUSTED PROJECT agent\'s tip names its folders)');
  ok(ap && ap[0].includes('Full Access allows files, commands and screen control on this computer without asking.') &&
    ap[0].includes('This changes Trusted Project to This Computer.'), 'the full local reach and profile promotion are explicit');
  ok(ap && ap[0].includes('const fenced = reachFencedId(executionProfileId(a)) && full;') &&
    ap[0].includes('Full Access stays inside approved project folders. No prompts.'), 'an existing project fence is explicit');
  ok(ap && ap[0].includes("const remote = executionProfileId(a) === 'remote-ssh'") &&
    ap[0].includes('on that machine only</b>. No local control.'), 'remote access stays on the remote machine');
  ok(ap && !/ASKS FIRST|NEVER ASKS|never-ask|CHECK WITH ME|LET IT WORK/.test(ap[0]), 'the fold carries no struck P08 name');
  ok(ap && /data-tip="' \+ esc\(desc\)/.test(ap[0]) && !/title="/.test(ap[0]), 'the whole-computer warning is a station data-tip, never a native title');
  ok(/chip\.textContent = 'FULL ACCESS — SURE\?'/.test(src) && !/NEVER ASKS — SURE/.test(src), 'FULL ACCESS keeps its two-press confirm');
  // a custom mix on approvalMode full: the saved reach limits nothing (unrestrictedHostNow), so the row never says
  // "it reaches <reach> and never asks" — reach wording is kept for the asks-first case only
  // THE REACH FENCE (11-08): the ONE reach Full Power keeps (TRUSTED PROJECT) is named as its limit, and only that one
  // …except a REMOTE SSH agent (Andrew 2026-10-19): its Full Power stays on its own machine, and the row says so
  ok(/AP \? AP\.agentBlurb : fenced \? 'full access · only my project folders' : full \? \(id === 'remote-ssh' \? 'full access · on its own remote machine' : 'full access · the whole local computer'\) : 'asks first · ' \+ p\.short/.test(src)
    && /const fenced = effFull && reachFencedId\(id\)/.test(src)
    && /\(fenced\s*\/\/[^\n]*\n\s*\? 'it has <b>full access<\/b> inside <b>' \+ esc\(p\.plainLabel\.toLowerCase\(\)\) \+ '<\/b> only: nothing else on this computer'/.test(src)
    && /: 'it has <b>full access<\/b> over the whole local computer; the saved reach below does not limit it'\)\s*: 'it reaches <b>' \+ esc\(p\.plainLabel\.toLowerCase\(\)\) \+ '<\/b> and asks before risky steps'/.test(src)
    && /'it has <b>full access on its own remote machine<\/b> and none over this computer'/.test(src)
    && !/'never asks · '|\(full \? 'never asks' :/.test(src),
    'a FULL ACCESS custom mix says full access over the whole local computer; only an asks-first mix names its reach');
  ok(!/postureRung|levelSet/.test(src) && !/accessPostures:/.test(src), 'no struck P08 posture-notice rung and no create-screen table export');
}

// ── the plain-language pass (2026-08-07) ──
// AT A GLANCE: the pane opens with ONE ordinary sentence about the station's real posture, counted from
// the same live records the rows render — never a fixed string, never a claim the roster can't back.
ok(/id="perm-glance"/.test(src), 'the pane opens with an AT A GLANCE summary card');
ok(/const paintGlance = \(\) =>/.test(src) && /present\.filter\(a => a && a\.approvalMode === 'full'\)\.length/.test(src),
  'the glance sentence COUNTS the live roster rather than asserting a posture');
// paintCrew() opens by repainting the glance, and repaintPerm() calls paintCrew() right after the
// bypass card — so ONE flip moves the card, every row, and the summary together.
ok(/const paintCrew = \(\) => \{\s*if \(!crewList\) return;\s*paintGlance\(\);/.test(src),
  'the glance repaints with the crew (summary and rows can never disagree)');
ok(src.includes('Full Access includes protected files, commands, apps and screen control, even unattended.'),
  'the glance states the host-wide Full Power meaning in plain words');
// ONE crew row per agent carrying BOTH axes — the two-tables-forty-rows-apart layout is the defect this
// lane closed, so a future split has to break this lock deliberately.
ok(/id="perm-crew"/.test(src), '#perm-crew is the single merged crew list');
ok(!/id="perm-execution"/.test(src) && !/id="perm-approval"/.test(src),
  'reach and approval are NOT two separate crew lists any more');
ok(/data-perm-profile=/.test(src) && /data-ap-flip=/.test(src) && /class="perm-agent perm-crew-row/.test(src),
  'one row carries both the reach chips and the asks-first chips');
ok(/<span class="pc-q">CAN REACH<\/span>/.test(src) && /<span class="pc-q">AUTHORITY'/.test(src),
  'each control is preceded by the plain question it answers');
// the reach ladder must stay ORDERED and self-describing: a meter plus one ordinary sentence per rung.
ok(/const reachMeter = \(n\) =>/.test(src) && /class="pc-dots"/.test(src), 'each reach chip wears a reach meter');
ok(/id: 'safe-cell'[\s\S]{0,900}id: 'remote-ssh'[\s\S]{0,900}id: 'station-gear'[\s\S]{0,900}id: 'trusted-project'[\s\S]{0,900}id: 'this-computer'/.test(src),
  'EXECUTION_PROFILES is ordered safest → broadest (the array order IS the chip order)');
ok(/reach: 1,[\s\S]{0,900}reach: 1,[\s\S]{0,900}reach: 2,[\s\S]{0,900}reach: 3,[\s\S]{0,900}reach: 4,/.test(src),
  'the reach meter never decreases down the ladder');
ok(/EXECUTION_PROFILE_DEFAULT = 'station-gear'/.test(src) && !/\|\| EXECUTION_PROFILES\[0\]/.test(src),
  'the profile fallback is the DEFAULT by id, never an index into the reach-ordered array');
ok(/plain: 'None of your files\./.test(src) && /plain: 'The whole local computer/.test(src),
  'every rung carries a plain-English sentence about what it can touch');
// The block-2 override outranks the per-agent ASKS FIRST axis. A row that still printed "ASKS" under an
// ON override was the app asserting a posture the harness will not honour — the row must report the
// EFFECTIVE state, keep the stored setting visible, and repaint WITH the switch.
ok(/const effFull = full \|\| overridden;/.test(src), 'the row reports the EFFECTIVE approval posture, not the stored one alone');
ok(/const overridden = !!\(snap\.loaded && \(snap\.masterBypass \|\| snap\.envFullAccess\)\);/.test(src),
  'the override state is read from SERVER truth, never guessed locally');
ok(/OVERRIDDEN BY WHOLE-STATION FULL ACCESS/.test(src) && /The whole-station Full Access switch is ON, so this agent has host-wide authority/.test(src),
  'an overridden row says so in plain words instead of contradicting the glance');
ok(/Turn that switch off and it goes back to stopping for your yes/.test(src),
  'the stored setting stays visible as what it returns to (never hidden)');
ok(/paintBypass\(snap\);[\s\S]{0,220}paintCrew\(\);/.test(src),
  'flipping the master switch repaints every crew row, not just the card');
// the advanced Docker housekeeping is no longer the first thing under the crew header
ok(/id="perm-bypass" class="perm-master"/.test(src), 'the master switch is a CARD, not a key-list row');
ok(/class="perm-m-act"/.test(src), 'the bypass control sits on its own line, never inside the prose');

// ── 0 · the master FULL BYPASS switch ──
ok(/id="perm-bypass"/.test(src), '#perm-bypass master-switch host present');
// both directions ride ONE flip() helper (it disables the button in flight and records the failure at
// the card) — so lock the helper plus each direction's call site rather than two literal store calls.
ok(/PermissionsStore\.setBypass\(want\)/.test(src), 'the bypass flip drives PermissionsStore.setBypass');
ok(/flip\(onBtn, true,/.test(src) && /flip\(offBtn, false,/.test(src), 'the switch flips both ways');
ok(/btn\.disabled = true;/.test(src), 'a flip in flight disables its button (no double POST)');
ok(/class="perm-m-err"/.test(src) && /bypassErr/.test(src), 'a refused flip reports AT the switch, not in another block');
ok(/ArmConfirm\.wire\(onBtn/.test(src), 'turning station-wide Full Power ON keeps the two-press confirm');
ok(/snap\.envFullAccess/.test(src), 'an env-forced bypass is explained (pinned switch), never a dead toggle');
ok(src.includes('Includes protected files, arbitrary commands, visible apps and screen control. Project and SSH limits still apply.'), 'the bypass names its authority and exceptions');

// ── 1 · per-agent APPROVAL chips ──
ok(/setApproval/.test(src), 'rows apply through access.config.setApproval (the dossier/-yolo path)');
ok(/ArmConfirm\.wire\(b, \{ armedLabel: 'SURE\? GRANT FULL ACCESS'/.test(src),
  'escalating one agent to Full Access keeps the two-press confirm');
// the SAME three answers per agent: both halves written through the card paths, counted, FULL POWER two-press
ok(/const agentPostureOf = \(a\) => STATION_POSTURES\.find/.test(src), 'a crew row knows which of the three answers it holds');
ok(/data-agent-posture="/.test(src) && /class="ov-vchips pc-chips pc-posture-chips"/.test(src), 'each crew row offers the three answers');
ok(src.includes('const ok = await savePosture(a, P).catch(') && src.includes('const ok = await saveApproval(a, to).catch('),
  'the individual row and exact approval controls wait for confirmed saves');
ok(/if \(P\.id === 'open'\) ArmConfirm\.wire\(b, \{ armedLabel: 'SURE\? WHOLE COMPUTER'/.test(src), 'a per-agent FULL ACCESS keeps the two-press confirm');
ok(/const badge = effFull \? 'FULL ACCESS' : \(AP \? AP\.label : 'CUSTOM'\)/.test(src), 'the row badge reports the EFFECTIVE answer (override first), else CUSTOM');
ok(/<details class="mc-adv pc-exact"/.test(src) && /More options — exact reach, asking, sandbox/.test(src), 'the exact reach ladder / asking / sandbox fold under MORE OPTIONS');

// the standing-grant list + grant/revoke wiring
ok(/id="perm-grants"/.test(src), '#perm-grants standing-grant list present');
ok(/id="perm-status"/.test(src), 'permission authority has a live status/error readout');
ok(/data-perm-grant=|data-perm-revoke=/.test(src), 'per-capability grant/revoke buttons rendered');

// STANDING APPROVALS ledger (P0-5): the section is titled as a ledger, every grant is revocable, provenance +
// teaching empty state are wired, and REVOKE is a destructive two-step arm/confirm (the app's idiom).
ok(/STANDING APPROVALS/.test(src), 'the standing-grant section is titled STANDING APPROVALS');
ok(/data-perm-revoke=/.test(src), 'a REVOKE control is rendered for standing grants');
ok(/pwhen|grantAgeText/.test(src), 'each row shows WHEN it was granted (provenance line)');
ok(/emptyApprovals|No standing approvals yet/.test(src), 'teaching empty state ("answer ALWAYS…") is wired');
// (the arm state itself lives in the shared ArmConfirm helper — the stray dataset.armed the old needle matched
// belonged to the REWIND window, which moved to frontend/app/windows/rewind.js in the BUILDERS split)
ok(/\[data-perm-revoke\]'\)\.forEach\(b => ArmConfirm\.wire\(b/.test(src), 'REVOKE uses the two-step arm/confirm idiom (destructive-action guard)');
ok(/held\.filter\(k => curated\.indexOf\(k\) < 0\)/.test(src), 'NON-curated standing grants are listed too (nothing hidden/irrevocable)');
ok(/pre-approve a capability|pre-bless/i.test(src), 'the curated GRANT offer is kept separate from the active-approvals ledger');
ok(/Full Access includes protected files, commands, apps and screen control, even unattended/.test(src),
  'the permissions panel explicitly applies Full Power to unattended tasks too');
ok(!/unattended runs[^.]*never inherit it/.test(src),
  'the panel never contradicts the persisted Full Access contract');
ok(/Full Access is represented only by the canonical per-agent APPROVAL rows/.test(src),
  'Full Access is not duplicated as an ephemeral standing-grant wildcard');

// the store hooks
ok(!/PermissionsStore\.setLevel\(/.test(src), 'crew access cannot switch on unattended work or grant cabinet writes');
ok(/PermissionsStore\.grant\(/.test(src) && /PermissionsStore\.revoke\(/.test(src), 'grant + revoke wired to the store');
ok(/PermissionsStore\.refresh\(/.test(src), 'panel refreshes grants from the sidecar on open');
ok(/snap\.error/.test(src), 'panel surfaces permission load/mutation failures instead of painting fake empty authority');
ok(!/load:\s*\(\)\s*=>[\s\S]{0,300}\{\s*grants:\s*\[\],\s*grantable:\s*\[\]\s*\}/.test(appSrc), 'permission load failures are not synthesized as an authoritative empty ledger');

// The dial can refresh permissions, but crew access must leave autonomy alone.
ok(/syncPerm\s*=\s*repaintPerm/.test(src), 'the dial→permissions sync hook is wired');
ok(!/repaintDial\(\)/.test(src), 'no dial writes from Crew Access');

// guarded behind a typeof check so an older bundle without the store never throws
ok(/typeof PermissionsStore !== 'undefined'/.test(src), 'permissions block is feature-guarded');

// HONESTY (review S1): a granted-but-inert capability (cabinet:write with no cabinet placed) must be flagged via the
// live placed-caps check, never shown as a silent "writes files" lie (object=capability).
ok(/heroCaps/.test(src), 'panel reads the agent live placed caps (World.heroCaps) to judge effectiveness');
ok(/grantEffective|objectHint/.test(src), 'panel flags a granted-but-inert capability with a place-the-object hint');

// Exercise the actual DOM controller with the same tiny EventTarget surface used by the UI tests.
{
  const sandbox = { module: { exports: {} }, U: { esc: s => s }, RailIcons: { svg: () => '' }, setTimeout, clearTimeout };
  require('vm').runInNewContext(slider, sandbox);
  function control() {
    const e = new EventTarget();
    return Object.assign(e, { dataset: {}, classList: { toggle() {} }, style: { setProperty() {} },
      setAttribute(k, v) { this[k] = v; }, fire(type) { this.dispatchEvent(new Event(type)); } });
  }
  const children = {}, host = control(), stops = [control(), control(), control()];
  host.querySelector = k => children[k] || (children[k] = control());
  host.querySelectorAll = () => stops;
  const presets = ['careful', 'balanced', 'open'].map(id => ({ id, label: id, blurb: id }));
  const writes = [];
  const paint = sandbox.module.exports.mount(host, presets, p => writes.push(p.id), () => {});
  const range = children.input, yes = children['[data-access-confirm]'], cancel = children['[data-access-cancel]'];
  let shown = false;
  children['.access-confirm'].scrollIntoView = () => { shown = !children['.access-confirm'].hidden; };
  const drag = pos => { range.value = pos; range.fire('input'); };
  paint({ key: 'a', current: null, summary: 'mixed' });
  ok(range['aria-valuetext'] === 'CUSTOM' && stops.every(b => b['aria-pressed'] === 'false'), 'custom has no selected stop');
  drag(52);
  paint({ key: 'a', current: null, summary: 'mixed' });
  ok(range.value === 52 && !writes.length, 'polling keeps the pointer and previews do not write');
  drag(98); range.fire('change');
  ok(!children['.access-confirm'].hidden && !writes.length, 'releasing on Full Access only arms');
  ok(shown, 'dragging to Full Access reveals the prompt before scrolling it into view');
  cancel.fire('click'); yes.fire('click');
  ok(!writes.length && children['.access-confirm'].hidden, 'cancelling disarms');
  stops[2].fire('click');
  paint({ key: 'b', current: null, summary: 'new agent' });
  yes.fire('click');
  ok(!writes.length, 'a changed crew cannot inherit confirmation');
  paint({ key: 'c', current: null, lock: 'OVERRIDE ON', summary: 'override' });
  ok(range.disabled && stops.every(b => b.disabled), 'override takes precedence');
  paint({ key: 'd', current: presets[0] });
  drag(90); range.fire('pointercancel'); range.fire('change');
  ok(!writes.length && range.value === 0 && children['.access-confirm'].hidden, 'cancelled drag restores the saved position');
  drag(100); range.fire('change'); yes.fire('click'); yes.fire('click');
  ok(writes.join(',') === 'open', 'confirmation applies exactly once');
}

// Drive the real preset writers with a deferred roster reply. A full SSH or project
// agent must stay fenced until the station acknowledges ASK, even if saving fails.
async function verifyPresetWrites() {
  const source = src.slice(src.indexOf('const STATION_POSTURES = ['), src.indexOf('  // the fallback is the DEFAULT profile by id'));
  function fixture(mode, profile, profileOk = true) {
    const a = { id: 'one', approvalMode: mode, executionProfile: profile };
    const present = [a], writes = [];
    let answer;
    const synced = new Promise(resolve => { answer = resolve; });
    const config = {
      setApproval(id, next) { writes.push(next); a.approvalMode = next; return true; },
      async setExecutionProfile(id, next) { writes.push(next); if (profileOk) a.executionProfile = next; return profileOk; }
    };
    const api = new Function('access', 'App', 'present', 'executionProfileId', source +
      '\nreturn {savePosture, STATION_POSTURES};')({ config }, {configSynced: () => synced}, present, agent => agent.executionProfile);
    return { a, present, answer, writes, choose: i => api.savePosture(a, api.STATION_POSTURES[i]) };
  }
  for (const profile of ['trusted-project', 'remote-ssh']) {
    const f = fixture('full', profile);
    const pending = f.choose(0);
    await new Promise(resolve => setImmediate(resolve));
    ok(f.writes.join() === 'ask' && f.a.executionProfile === profile, 'pending downgrade keeps ' + profile);
    f.answer(false);
    ok(!await pending && f.writes.join() === 'ask', 'refused downgrade never changes the fence');
    const g = fixture('full', profile, false);
    g.answer(true);
    ok(!await g.choose(0) && g.a.approvalMode === 'ask' && g.a.executionProfile === profile, 'failed second save leaves ASK inside the existing fence');
  }
  const refused = fixture('ask', 'station-gear', false);
  ok(!await refused.choose(2) && refused.writes.join() === 'this-computer', 'failed profile cannot trigger a raise');
  for (const acknowledged of [false, true]) {
    const f = fixture('ask', 'station-gear');
    let settled = false;
    const pending = f.choose(2).then(ok => { settled = true; return ok; });
    await new Promise(resolve => setImmediate(resolve));
    ok(!settled && f.writes.join() === 'this-computer,full', 'raise waits for the roster reply after reach');
    f.answer(acknowledged);
    ok(await pending === acknowledged, 'only an acknowledged raise succeeds');
  }
  const removed = fixture('ask', 'station-gear');
  const pending = removed.choose(2);
  removed.present.length = 0;
  removed.answer(true);
  ok(!await pending && removed.writes.length === 1, 'a removed agent cannot inherit a pending raise');
}
async function verifyCrewWrites() {
  const { applyCrew, readCrew } = require('../frontend/app/accessslider.js');
  const agents = Array.from({length: 22}, (_, i) => ({id: 'a' + i, name: 'Mate ' + i, approvalMode: 'ask', executionProfile: 'station-gear'}));
  const before = JSON.stringify(agents);
  const choice = {id: 'open', profile: 'this-computer', approval: 'full'};
  const crewAccess = agents.map(a => ({agentId: a.id, approvalMode: 'full', executionProfile: 'this-computer'}));
  const rosterAccepted = new Map(agents.map(a => [a.id, JSON.stringify({...a, role: 'tester'})]));
  let persisted = 0, settle;
  const calls = [];
  const api = { post(route, body) {
    calls.push([route, body]);
    return new Promise(r => { settle = r; });
  } };
  const save = () => applyCrew(agents.slice(), choice, { api, liveAgents: () => agents, accepted: () => rosterAccepted, persist: () => { persisted++; } });
  const decline = save();
  ok(await save() && calls.length === 1 && calls[0][0] === '/api/roster', 'double submit sends only one crew request');
  ok(calls[0][1].crewAccess.members.length === 22 && JSON.stringify(agents) === before, 'the whole crew is named and no optimistic authority appears');
  settle({ok:false, code:'desk_confirm_required'});
  ok(await decline && !persisted && JSON.stringify(agents) === before, 'declining does not change or retry any member');
  const incomplete = save();
  settle({ok:true, j:{ok:true, crewAccess: crewAccess.slice(1)}});
  ok(await incomplete && !persisted && JSON.stringify(agents) === before, 'partial receipts never set Full Access');
  const replaced = save();
  const last = agents.pop();
  agents.push({ ...last });
  settle({ok:true, j:{ok:true, crewAccess}});
  ok(await replaced && !persisted && JSON.stringify(agents) === before, 'a replacement agent cannot inherit a pending change, even with the same id');
  const accept = save();
  settle({ok:true, j:{ok:true, crewAccess}});
  ok(!await accept && persisted === 1 && calls.length === 4 && agents.every(a => a.approvalMode === 'full' &&
    a.executionProfile === 'this-computer' && JSON.parse(rosterAccepted.get(a.id)).role === 'tester'), 'one complete reply saves every row once');
  let reads = 0;
  api.get = async route => {
    reads++; assert.equal(route, '/api/execution-profiles');
    return { agents: agents.map(a => ({agentId:a.id, name:a.name, profile:{id:'station-gear',approvalMode:'ask'}})) };
  };
  const lost = applyCrew(agents.slice(), {id:'careful',profile:'station-gear',approval:'ask'},
    {api, liveAgents: () => agents, accepted: () => rosterAccepted, persist: () => { persisted++; }});
  settle(null);
  ok(!await lost && reads === 1 && calls.length === 5 && persisted === 2 && agents.every(a => a.approvalMode === 'ask'),
    'a lost response can recover the exact saved state by reading it, without another permission POST');
  const fresh = { agents: agents.map(a => ({agentId:a.id, name:a.name, profile:{id:'this-computer',approvalMode:'full'}})).reverse() };
  let revision = Promise.resolve(), events = 0;
  const refresh = (load, valid = () => true) => readCrew(agents.slice(), valid, {
    api:{get:load}, liveAgents: () => agents, accepted: () => rosterAccepted, synced: () => revision
  });
  const stale = save();
  settle({ok:false, j:{error:'Roster changed'}});
  ok(await stale && calls.length === 6, 'a changed roster never replays a permission request');
  ok(!await refresh(() => ({agents: fresh.agents.slice(1)})) &&
     !await refresh(() => ({agents: fresh.agents.map((a,i) => i ? a : {...a, name:'another agent'})})) &&
     !await refresh(() => ({agents: fresh.agents.map((a,i) => i ? a : {...a, profile:{id:'unknown',approvalMode:'ask'}})})),
    'partial, renamed or invalid authority readings cannot stand in for this crew');
  let valid = true;
  ok(!await refresh(() => {valid = false;return fresh;}, () => valid) &&
     !await refresh(() => {revision = Promise.resolve();return fresh;}) &&
     !await refresh(() => {agents[0] = {...agents[0]};return fresh;}) && JSON.stringify(agents) === before,
     'superseded, racing and replacement-agent replies cannot update access');
  const document = globalThis.document;
  try {
    globalThis.document = {getElementById: id => id === 'rt-list' ? {dispatchEvent(e) {
      assert.equal(e.type, 'starnet:roster-saved'); events++;
    }} : null};
    ok(await refresh(() => fresh) && await refresh(() => fresh) && events === 1 && persisted === 2 &&
       agents.every(a => a.approvalMode === 'full' && a.executionProfile === 'this-computer' &&
         JSON.parse(rosterAccepted.get(a.id)).approvalMode === 'full'),
      'a verified newer roster reveals Full Access, refreshes routine labels once, and never posts old station data');
    const lower = applyCrew(agents.slice(), {id:'careful',profile:'station-gear',approval:'ask'},
      {api, liveAgents: () => agents, accepted: () => rosterAccepted, persist: () => { persisted++; }});
    const reopened = refresh(api.get.bind(api,'/api/execution-profiles'));
    settle({ok:true, j:{ok:true, crewAccess:agents.map(a => ({agentId:a.id,executionProfile:'station-gear',approvalMode:'ask'}))}});
    ok(!await lower && await reopened && events === 2 && persisted === 3 && JSON.stringify(agents) === before,
      'reopening during a write waits for the mutation and the verified change refreshes schedules once');
  } finally { if (document) globalThis.document = document; else delete globalThis.document; }
}
Promise.all([verifyPresetWrites(), verifyCrewWrites()]).then(() => console.log('permissions-ui.test.js OK —', n, 'assertions'))
  .catch(err => { console.error(err); process.exitCode = 1; });
