/* node test/desktop-lifecycle-preferences.test.js
   Locks the small preference seam added to the existing tray supervisor: native status reaches the Settings
   controls, writes are read back rather than assumed, startup visibility obeys the stored choice, close-to-tray
   bypasses the armed-work-only quit decision, and explicit tray Quit remains present. */
'use strict';
const { readTauriSource } = require('./helpers/tauri-source.js');
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const Lifecycle = require('../frontend/app/lifecycle.js');

const ROOT = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

(async () => {
  const calls = [];
  const win = { __TAURI__: { core: { invoke: async (command, args) => {
    calls.push({ command, args });
    if (command === 'starnet_lifecycle_status') return {
      supervised: true, armed: false, reasons: [], startMinimized: true, closeToTray: true
    };
    if (command === 'starnet_set_start_minimized') return { version: 1, startMinimized: !!args.enabled, closeToTray: true };
    if (command === 'starnet_set_close_to_tray') return { version: 1, startMinimized: true, closeToTray: !!args.enabled };
    throw new Error('unexpected command ' + command);
  } } } };

  const status = await Lifecycle.status({ win });
  A.eq(status, { supervised: true, armed: false, reasons: [], startMinimized: true, closeToTray: true }, 'native status exposes both verified preferences');
  A.eq(await Lifecycle.setStartMinimized(false, { win }), { startMinimized: false, closeToTray: true }, 'start-minimized setter returns native read-back');
  A.eq(await Lifecycle.setCloseToTray(false, { win }), { startMinimized: true, closeToTray: false }, 'close-to-tray setter returns native read-back');
  A.eq(calls.map(call => call.command), ['starnet_lifecycle_status', 'starnet_set_start_minimized', 'starnet_set_close_to_tray'], 'bridge calls only the three lifecycle commands');

  const browser = await Lifecycle.status({ win: {} });
  A.eq(browser, { supervised: false, armed: false, reasons: [], startMinimized: false, closeToTray: false }, 'browser preview claims no native background preferences');

  const main = readTauriSource();
  const prefs = read('src-tauri/src/lifecycle_preferences.rs');
  const settings = read('frontend/app/stationui.js');
  A.ok(/mod lifecycle_preferences;/.test(main), 'desktop shell owns one focused lifecycle-preference module');
  A.ok(/starnet_set_start_minimized[\s\S]*starnet_set_close_to_tray/.test(main), 'both native preference commands are registered');
  A.ok(/StartupReveal::new\(start_minimized\)/.test(main), 'stored start-minimized choice gates initial window reveal');
  A.ok(/payload\.event\(\) == tauri::webview::PageLoadEvent::Finished[\s\S]{0,250}startup_reveal\.finish_load\(\)[\s\S]{0,400}window\.show\(\)/.test(main), 'only the first completed document load may auto-reveal the window');
  // WebView2 crash recovery (webview_recovery.rs) may re-reveal a REBUILT window, but only one that was showing before it died.
  A.ok(/let reveal_rebuilt = Arc::new\(AtomicBool::new\(restore\.is_some_and\(\|r\| r\.visible\)\)\)/.test(main), 'a crash-rebuilt window reveals itself only if the window it replaces was showing');
  A.ok(/WindowEvent::CloseRequested[\s\S]{0,250}startup_reveal\.cancel\(\)[\s\S]{0,300}win\.hide\(\)/.test(main), 'closing cancels any delayed startup reveal before hiding');
  A.ok(/close_to_tray\s*=\s*lifecycle_preferences_snapshot\(st\)\.close_to_tray[\s\S]{0,500}?if close_to_tray[\s\S]{0,500}?stay_resident_or_quit[\s\S]{0,120}?return;/.test(main), 'stored close-to-tray choice keeps the supervised process alive before armed-work probing — via the revealable-residency invariant');
  A.ok(/fn stay_resident_or_quit[\s\S]{0,800}?close_exit_pending\.store\(false[\s\S]{0,800}?get_webview_window\("main"\)[\s\S]{0,2000}?drain_and_kill_sidecar[\s\S]{0,200}?app\.exit\(0\)/.test(main), 'every stay-resident decision clears the exit veto and full-quits if the main window is gone (no unrevealable background process)');
  // The whole Quit arm. Its one way out before the stop is the question about words nobody could keep (close_ask.rs).
  const quitAt = main.indexOf('"lifecycle_quit" =>'), quitArm = main.slice(quitAt, main.indexOf('app2.exit(0);', quitAt)).replace(/\/\/.*$/gm, '');
  A.ok(quitAt > 0 && /drain_and_kill_sidecar\(state\.inner\(\)\);\s*\}\s*$/.test(quitArm), 'explicit tray Quit still drains and stops the sidecar');
  A.ok((quitArm.match(/\breturn\b/g) || []).length === 1 && /if state\.close_ask\.unsaved\(\) && ask_before_quit\(&app2, state\.inner\(\), 0\) \{\s*return;\s*\}\s*drain_and_kill_sidecar/.test(quitArm), 'tray Quit is held back only to ask about words that could not be kept');
  // A QUIT IS NOT AN E-STOP (2026-12-10): the quit path sends no POST /api/halt (it saved a halt that outlived the restart);
  // the tray's Pause Automation is still the E-STOP.
  const drain = (/fn drain_and_kill_sidecar\(state: &AppState\) \{([\s\S]*?)\n\}/.exec(main) || [])[1] || '';
  A.ok(/stop_sidecar_gracefully\(state\)/.test(drain) && !/post_sidecar_halt/.test(drain), 'a quit shuts the station down cleanly and sends no E-STOP');
  A.ok(/"lifecycle_pause"[\s\S]{0,400}?post_sidecar_halt/.test(main), 'the tray\'s Pause Automation still sends the E-STOP');
  A.ok(/#\[cfg\(unix\)\][\s\S]*?fn terminate_sidecar_child[\s\S]*?SIGTERM[\s\S]*?child\.kill\(\)/.test(main), 'Unix Quit gives the owned sidecar a graceful stop before the force-kill fallback');
  A.ok(/#\[cfg\(target_os = "macos"\)\][\s\S]*?fn reap_orphan_sidecars[\s\S]*?proc_listallpids[\s\S]*?mac_process_image_path\(pid\)[\s\S]*?SIGTERM[\s\S]*?SIGKILL/.test(main), 'macOS boot reaps only processes proven to use the exact bundled Node image');
  A.ok(/save_verified[\s\S]*read_exact\(path\)/.test(prefs), 'native preferences require exact read-back before success');
  A.ok(/id="set-start-minimized"/.test(settings) && /Lifecycle\.setStartMinimized/.test(settings), 'Settings renders and wires START MINIMIZED TO TRAY');
  A.ok(/id="set-close-to-tray"/.test(settings) && /Lifecycle\.setCloseToTray/.test(settings), 'Settings renders and wires CLOSE WINDOW TO TRAY');
  A.ok(/close_exit_pending\.store\(true/.test(main) && /RunEvent::ExitRequested\s*\{\s*api,\s*code[\s\S]*close_exit_pending\.swap\(false[\s\S]*api\.prevent_exit\(\)/.test(main), 'only a paired main-window close prevents event-loop exit while the close worker decides');

  A.ok(/if !spawn_sidecar_with_retry\((?:app\.handle\(\),\s*|&app,\s*)?&state\) \{[\s\S]{0,300}?kill_sidecar\(\)[\s\S]{0,300}?std::process::exit\(0\)[\s\S]{0,600}?spawn_guardian\(/.test(main), 'startup Cancel stops the sidecar and exits cleanly before the guardian starts');
  A.ok(!/if !spawn_sidecar_with_retry\((?:app\.handle\(\),\s*|&app,\s*)?&state\) \{\s*return Err/.test(main), 'startup Cancel never returns a setup Err (release panic=abort turns it into a crash)');
  A.ok(/sidecar_startup::spawn/.test(main) && /!listening && exited.is_none\(\)[\s\S]{0,150}sidecar_startup::stop_timed_out/.test(main), 'the desktop uses tracked spawning and reaps a timed-out attempt');
  A.ok(/startup_reveal.is_pending\(\)/.test(main) && /report_window_startup_failure/.test(main), 'a hidden stalled window gets a native diagnostic');
  // A hidden native window does NOT hide the WebView2 page: without SetIsVisible(false) the world's rAF loop kept
  // rendering at full rate while parked in the tray (2026-09-25 report, ~a full core).
  A.ok(/fn set_webview_on_screen[\s\S]{0,300}?controller\(\)\.SetIsVisible\(on_screen\)/.test(main), 'the page visibility follows the native window through the WebView2 controller');
  A.ok(/let _ = win\.hide\(\);\s*set_webview_on_screen\(&win, false\)/.test(main), 'close-to-tray marks the page hidden so rendering pauses');
  A.ok(/fn show_main_window[\s\S]{0,300}?set_webview_on_screen\(&win, true\)/.test(main) && /reveal it\s*let _ = win\.unminimize\(\);\s*set_webview_on_screen\(&win, true\)/.test(main), 'every tray/relaunch reveal marks the page visible again');
  A.ok(/WindowEvent::Resized\(_\)[\s\S]{0,200}?sync_webview_on_screen/.test(main) && /PageLoadEvent::Finished[\s\S]{0,1200}?sync_webview_on_screen\(&window\)/.test(main), 'minimize/restore and a load into a hidden window re-sync page visibility');
  // A QUIT STOPS WHAT ITS OLD E-STOP STOPPED, WITHOUT THE LASTING HALT (review round 1): the sidecar's own shutdown ends a goal-loop
  // pass as cancelled, closes group chats, aborts station one-shot calls, stops the overseer, and line triggers read the flag.
  {
    const { readSidecarSource } = require('./helpers/source');
    const src = readSidecarSource();
    const a = src.indexOf('function gracefulShutdown(');
    // CODE only: each line's trailing comment is cut first, so a statement that slid behind a `//` (it did once, and ran nothing) fails here
    const body = src.slice(a, src.indexOf("runTable.stopAll('shutdown')", a)).split('\n').map(line => line.replace(/\s\/\/ .*$/, '').replace(/\/\*.*?\*\//g, '')).join('\n');
    A.ok(a > 0 && body.length > 200 && body.length < 12000, 'gracefulShutdown is readable up to the kill of every admitted run');
    A.ok(/loopDriver\.abortAllLeases\('StarNet closed while this pass ran'\)/.test(body), 'a goal-loop pass in flight is settled cancelled BEFORE the runs are killed (left running, the next start paused the loop)');
    A.ok(/groupSessions\.close\(\)/.test(body), 'group chats start no next turn');
    A.ok(/for \(const c of Array\.from\(stationOneShots\)\) c\.abort\(\)/.test(body), 'a station one-shot call in flight is aborted');
    A.ok(/if \(overseerTimer\) clearInterval\(overseerTimer\)/.test(body), 'the overseer timer comes down');
    A.ok(!/saveCronHalted\(true\)|saveLoopsHalted\(true\)|engageHalt\(/.test(body), 'and no lasting halt is written by a shutdown');
    A.ok(/overseer\.paused\(\) \|\| \(typeof _shuttingDown !== 'undefined' && _shuttingDown\)\) return;/.test(src), 'a review tick already due starts nothing while the station closes (typeof-guarded: tests lift tickOverseer into a sandbox)');
    // each statement stands in front of any comment on its own line, whatever the comment's shape (the stripping above knows only two)
    const whole = src.slice(a, src.indexOf("runTable.stopAll('shutdown')", a));
    for (const stmt of ["loopDriver.abortAllLeases('StarNet closed while this pass ran')", 'groupSessions.close()', 'for (const c of Array.from(stationOneShots)) c.abort()', 'if (overseerTimer) clearInterval(overseerTimer)']) {
      const line = whole.split('\n').find(l => l.indexOf(stmt) >= 0) || '';
      const before = line.slice(0, line.indexOf(stmt)).replace(/'[^']*'/g, "''");
      A.ok(line && before.indexOf('//') < 0 && before.indexOf('/*') < 0, 'no comment opens before `' + stmt.slice(0, 40) + '` on its line');
    }
    A.ok(/const triggerRunner = makeTriggerRunner\(\{[\s\S]{0,2500}?closing: \(\) => _shuttingDown === true,/.test(src), 'line triggers are told the station is closing');
  }

  A.report('desktop-lifecycle-preferences');
})().catch(error => { console.error(error); process.exit(1); });
