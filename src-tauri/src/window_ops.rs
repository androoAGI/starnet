//! Main WebView window lifecycle, crash recovery, init script, tray menu, and cache hygiene (Wave 6A).
use super::*;

/// under load (measured 11-30: a 4.6 s health answer), and the page's boot save read has a 2.5 s budget: asking it then
/// showed the SAVE-UNKNOWN gate. Until it settles every fetch bound for the engine waits instead of failing, and an
/// abort still rejects it at once. Afterwards the shim is the old pass-through: a later restart fails as before.
pub(crate) fn webview_init_script(port: u16, api_token: &str) -> String {
    // The frontend is served LOCALLY (bundled via frontendDist), NOT from the sidecar's
    // http origin — Tauri denies IPC (the keychain commands) to remote origins. This shim
    // rewrites the frontend's root-relative /api/* fetches to the sidecar's port.
    // SECURITY (2026-09-23 audit): Tauri re-runs initialization scripts on EVERY top-level
    // navigation. The token is injected only when the document is the bundled app origin, so
    // a page that ever loads in this window (a dropped link, a stray navigation) never receives
    // it. The on_navigation guard in build_main_window is the primary control; this is the second layer.
    let init = format!(
        "if(location.protocol==='tauri:'||location.hostname==='tauri.localhost'){{window.__STARNET_API__='http://127.0.0.1:{port}';window.__STARNET_API_TOKEN__='{api_token}';var _sf=window.fetch,_api=window.__STARNET_API__,_up=false,_first=0;var _later=function(){{return new Promise(function(r){{setTimeout(r,100)}})}};var _probe=function(){{var c=new AbortController(),t=setTimeout(function(){{c.abort()}},15000),s=Date.now();return _sf(_api+'/api/health',{{mode:'no-cors',cache:'no-store',signal:c.signal}}).then(function(){{clearTimeout(t);var n=Date.now();if(!_first)_first=n;if(n-s<=1000||n-_first>=8000){{_up=true;return}}return _later().then(_probe)}},function(){{clearTimeout(t);return _later().then(_probe)}})}};var _ready=_probe();window.__STARNET_ENGINE_READY__=_ready;var _toEngine=function(u){{try{{var s=typeof u==='string'?u:(u&&u.url)||String(u);return s===_api||s.indexOf(_api+'/')===0}}catch(e){{return false}}}};window.fetch=function(u,o){{if(typeof u==='string'&&u.indexOf('/api/')===0)u=_api+u;if(_up||!_toEngine(u))return _sf(u,o);var g=o&&o.signal;return new Promise(function(res,rej){{if(g&&g.aborted){{rej(g.reason);return}}var ab=function(){{rej(g.reason)}};if(g)g.addEventListener('abort',ab,{{once:true}});_ready.then(function(){{if(g)g.removeEventListener('abort',ab);if(g&&g.aborted)return;res(_sf(u,o))}})}})}};}}"
    );
    // Windows runs WITHOUT native decorations (see the window builder below): this flag
    // tells the frontend (app/titlebar.js) to render its own themed titlebar with
    // MIN/MAX/CLOSE riding the Commander's phosphor theme. macOS/browser never set it.
    #[cfg(windows)]
    let init = format!("{init}window.__STARNET_CUSTOM_CHROME__=1;");
    init
}

/// What the user had on screen, carried from a crashed main window into its rebuilt replacement.
#[derive(Clone, Copy)]
#[cfg_attr(not(windows), allow(dead_code))] // only crash recovery (Windows) constructs one
pub(crate) struct MainWindowRestore {
    visible: bool,
    maximized: bool,
    position: Option<tauri::PhysicalPosition<i32>>,
    size: Option<tauri::PhysicalSize<u32>>,
}

/// startup.log names every load of the page after the first (7f43bdba, gh#181: "it went back to the start screen"). With a
/// `webview-recovery:` line just before it the system stopped the page and the shell brought it back; without one the
/// page itself, or a Reload from the window's own menu, asked for it. A page that loops cannot fill the log.
fn note_page_load(app: &AppHandle) {
    static LOADS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let n = LOADS.fetch_add(1, Ordering::SeqCst) + 1;
    if (2..=32).contains(&n) {
        log_startup(
            &startup_log_path(app),
            format!("page-load: the window's page is loading again (load {n} since StarNet started)"),
        );
    }
}

/// Build the `main` webview window: at startup (`restore: None`) and again when WebView2 crash
/// recovery replaces a window whose browser process died (see webview_recovery.rs).
pub(crate) fn build_main_window(
    app: &AppHandle,
    restore: Option<MainWindowRestore>,
) -> tauri::Result<tauri::WebviewWindow> {
    let (init, sidecar_port) = {
        let st = app.state::<AppState>();
        (webview_init_script(st.port, &st.api_token), st.port)
    };
    // A rebuilt window reveals itself after its first load only when the window it replaces was
    // showing — a crash while parked in the tray must not pop the app open.
    let reveal_rebuilt = Arc::new(AtomicBool::new(restore.is_some_and(|r| r.visible)));
    let maximize_rebuilt = restore.is_some_and(|r| r.maximized);
    let reveal_on_load = reveal_rebuilt.clone();

    let main_window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        // Let HTML5 file drops reach COMMS and the existing attachment uploader.
        // Tauri's native handler otherwise intercepts them on Windows.
        .disable_drag_drop_handler()
        .title("StarNet")
        .inner_size(1280.0, 832.0)
        .min_inner_size(960.0, 600.0)
        .initialization_script(&init)
        // SECURITY (2026-09-23 audit): the main window only ever shows the bundled app — at startup AND
        // after a WebView2 crash rebuild (both go through here). With the native drag-drop handler
        // disabled (above), WebView2 would otherwise navigate this frameless window to a link the user
        // drags onto it — a full-window page with no URL bar. External links already leave through
        // open_external_url (the system browser).
        .on_navigation(move |url| is_app_navigation(url, sidecar_port))
        .center()
        .visible(false)
        // Page-load hooks fire for Started AND Finished. Reveal only once,
        // after Finished; a close cancels any still-pending startup reveal.
        .on_page_load(move |window, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Started {
                note_page_load(window.app_handle());
            }
            if payload.event() == tauri::webview::PageLoadEvent::Finished {
                if let Some(state) = window.app_handle().try_state::<AppState>() {
                    let startup = state.startup_reveal.finish_load();
                    let rebuilt = reveal_on_load.swap(false, Ordering::SeqCst);
                    if startup || rebuilt {
                        if rebuilt && maximize_rebuilt {
                            let _ = window.maximize();
                        }
                        let _ = window.show();
                        if startup {
                            log_startup(
                                &state.startup_log,
                                "webview-startup: initial document loaded",
                            );
                        }
                    }
                }
                // Covers start-minimized and a reload while parked in the tray: a document that
                // loads into a hidden window must not render at full rate.
                sync_webview_on_screen(&window);
            }
        });
    // Windows: drop the stock titlebar/border — the frontend draws its own themed
    // chrome (titlebar.js, gated on __STARNET_CUSTOM_CHROME__ above). shadow(true)
    // keeps the DWM drop shadow, and Tauri's undecorated-resize handling keeps the
    // edge-drag resize grips working. macOS keeps native decorations until a mac
    // pass is designed (unverified there — do not blind-apply).
    #[cfg(windows)]
    let main_window = {
        let main_window = main_window.decorations(false).shadow(true);
        match std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") {
            Ok(args) if !args.trim().is_empty() => {
                // Tauri supplies its own WebView2 environment options, so the ambient
                // variable is not inherited automatically. Forward an explicit caller
                // override here; installed QA uses this to open a loopback CDP port.
                // Normal production launches do not set it and therefore expose no
                // debugger. Never log the argument value because callers may add paths.
                log_startup(
                    &startup_log_path(app),
                    "webview-browser-args: explicit environment override forwarded",
                );
                main_window.additional_browser_args(&args)
            }
            _ => main_window,
        }
    };
    let main_window = main_window.build()?;

    if let Some(r) = restore {
        if let Some(position) = r.position {
            let _ = main_window.set_position(position);
        }
        if let Some(size) = r.size {
            let _ = main_window.set_size(size);
        }
    }

    // ---- Lane 4D: close-to-tray, explicitly selected or gated on REAL armed work ----
    // On a close request: ALWAYS intercept + hide immediately (instant feedback, and the poll must not
    // block the UI thread — review m1), then decide on a worker thread from the classified probe (M2):
    //   Armed{armed:true}  -> keep the ONE sidecar running, window lives in the tray (explicit there).
    //   Armed{armed:false} -> nothing armed: drain + kill + exit — full quit, NO background process. While agents
    //                         work, the window comes back with the page's own question first (close_ask.rs).
    //   NotRunning         -> connect refused: no sidecar is listening, so no armed work can exist —
    //                         full quit is safe (this is the ONLY failure that may quit).
    //   Ambiguous (x2)     -> the sidecar ACCEPTED the connection but the poll failed (slow/garbled):
    //                         it is ALIVE and may hold armed work — killing it on that evidence could
    //                         destroy the work, so after one retry we FAIL OPEN: stay hidden in the
    //                         tray and let the updater keep polling until the status recovers.
    // This is the whole product promise: no hidden daemon, and no claim the harness can't prove.
    {
        let app_handle = app.clone();
        main_window.on_window_event(move |event| {
            // Minimize / restore arrive as a resize (WM_SIZE); keep the page's hidden state honest.
            if let WindowEvent::Resized(_) = event {
                if let Some(win) = app_handle.get_webview_window("main") {
                    sync_webview_on_screen(&win);
                }
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                reveal_rebuilt.store(false, Ordering::SeqCst);
                if let Some(state) = app_handle.try_state::<AppState>() {
                    state.startup_reveal.cancel();
                    state.close_exit_pending.store(true, Ordering::SeqCst);
                }
                api.prevent_close();
                if let Some(win) = app_handle.get_webview_window("main") {
                    let _ = win.hide();
                    set_webview_on_screen(&win, false); // parked in the tray: stop rendering
                }
                let app2 = app_handle.clone();
                std::thread::spawn(move || {
                    let Some(state) = app2.try_state::<AppState>() else {
                        log_startup(
                            &None,
                            "close-request: managed app state unavailable; exiting",
                        );
                        app2.exit(0);
                        return;
                    };
                    let st = state.inner();
                    // closed while a `starnet` session it runs for is still alive: it keeps running for that
                    // session, and the session's end decides exactly as this close would have — never a
                    // station closed under a terminal that is still using it
                    if terminal_sessions_live(st) {
                        stay_resident_or_quit(&app2, st, "a starnet session still uses this station");
                        return;
                    }
                    st.launched_for_terminal.store(false, Ordering::SeqCst);
                    decide_close(&app2, st, true);
                });
            }
        });
    }

    #[cfg(windows)]
    install_webview_crash_recovery(&main_window);

    Ok(main_window)
}

/// Hook WebView2's `ProcessFailed` so a crashed browser engine no longer leaves the window white
/// forever while the sidecar keeps running (2026-09-23: the whole WebView2 tree died under memory
/// pressure at 00:57 and the window stayed blank until a manual restart).
#[cfg(windows)]
pub(crate) fn install_webview_crash_recovery(win: &tauri::WebviewWindow) {
    let app = win.app_handle().clone();
    let log = startup_log_path(&app);
    let log_err = log.clone();
    let hooked = win.with_webview(move |platform| {
        use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_PROCESS_FAILED_KIND;
        use webview2_com::ProcessFailedEventHandler;

        let core = match unsafe { platform.controller().CoreWebView2() } {
            Ok(core) => core,
            Err(e) => {
                log_startup(
                    &log,
                    format!("webview-recovery: no CoreWebView2 to hook ({e}); crash recovery OFF for this window"),
                );
                return;
            }
        };
        let handler_app = app.clone();
        let handler = ProcessFailedEventHandler::create(Box::new(move |sender, args| {
            // Unknown until the args say otherwise: an unreadable kind must never look like
            // BROWSER_PROCESS_EXITED (0) and tear the window down.
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND(-1);
            if let Some(args) = args {
                if unsafe { args.ProcessFailedKind(&mut kind) }.is_err() {
                    kind = COREWEBVIEW2_PROCESS_FAILED_KIND(-1);
                }
            }
            on_webview_process_failed(&handler_app, kind.0, sender);
            Ok(())
        }));
        let mut token = 0i64;
        match unsafe { core.add_ProcessFailed(&handler, &mut token) } {
            Ok(()) => log_startup(&log, "webview-recovery: ProcessFailed hook installed"),
            Err(e) => log_startup(
                &log,
                format!("webview-recovery: ProcessFailed hook FAILED ({e}); crash recovery OFF for this window"),
            ),
        }
    });
    if let Err(e) = hooked {
        log_startup(
            &log_err,
            format!(
                "webview-recovery: could not reach the webview to hook ({e}); crash recovery OFF"
            ),
        );
    }
}

/// #181 (Mac, 0.15.0: WAKE -> "testing the wire..." -> back to PRESS ANY KEY, nothing in startup.log). macOS can stop a
/// WKWebView's web content process (memory pressure, a WebKit content crash), and Tauri's default answer reloads the
/// page with only a debug log line: the reporter's logs showed the page booting again while the sidecar ran on, and a
/// first run, which has no save yet, landed back on its title with every choice gone. This replaces that default:
///   - the stop is said in startup.log, as WebView2's are (on_webview_process_failed);
///   - recovery spends the same budget (3 in 10 min), so a page that dies on every load is left as it is and the log
///     says to restart, instead of reloading forever;
///   - the reload carries #webview-recovered, so the page can say what happened and resume a setup in progress.
/// It runs from WebKit's own delegate callback, so the reload hops to another thread and back onto the event loop
/// (as schedule_main_window_rebuild does), never re-entering the runtime from inside that callback.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn on_web_content_terminated(webview: &tauri::Webview) {
    let app = webview.app_handle().clone();
    let log = startup_log_path(&app);
    let label = webview.label().to_string();
    if let Some(state) = app.try_state::<AppState>() {
        if state.shutting_down.load(Ordering::SeqCst) {
            log_startup(&log, format!("webview-recovery: macOS ended the web content process of '{label}' during shutdown; ignored"));
            return;
        }
        if !state.webview_recovery.try_spend(Instant::now()) {
            log_startup(
                &log,
                format!("webview-recovery: macOS stopped the web content process of '{label}'; recovery budget spent (3 in 10 min), leaving the window as-is; restart StarNet to recover"),
            );
            return;
        }
    }
    let webview = webview.clone();
    let task_app = app.clone();
    std::thread::spawn(move || {
        let task_log = log.clone();
        let queued = task_app.run_on_main_thread(move || {
            let marked = webview.url().map(|mut url| {
                url.set_fragment(Some(webview_recovery::RECOVERED_FRAGMENT));
                url
            });
            let how = match marked.and_then(|url| webview.navigate(url)) {
                Ok(()) => "reloading the page (marked #webview-recovered)".to_string(),
                Err(e) => match webview.reload() {
                    Ok(()) => format!("reloading the page (unmarked: {e})"),
                    Err(e2) => format!("reload FAILED ({e2}); restart StarNet to recover"),
                },
            };
            log_startup(
                &task_log,
                format!("webview-recovery: macOS stopped the web content process of '{label}'; {how}"),
            );
        });
        if let Err(e) = queued {
            log_startup(&log, format!("webview-recovery: macOS stopped a web content process; could not queue the reload ({e})"));
        }
    });
}

/// The builder hook for on_web_content_terminated: macOS only (Tauri has no such hook elsewhere; WebView2's
/// ProcessFailed is wired per window in install_webview_crash_recovery).
pub(crate) trait WebContentRecovery {
    fn with_web_content_recovery(self) -> Self;
}

impl WebContentRecovery for tauri::Builder<tauri::Wry> {
    fn with_web_content_recovery(self) -> Self {
        #[cfg(target_os = "macos")]
        {
            self.on_web_content_process_terminate(on_web_content_terminated)
        }
        #[cfg(not(target_os = "macos"))]
        {
            self
        }
    }
}

#[cfg(windows)]
pub(crate) fn on_webview_process_failed(
    app: &AppHandle,
    kind: i32,
    sender: Option<webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2>,
) {
    use webview_recovery::{action_for_kind, kind_name, RecoveryAction};

    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    // Resolve the log path the same way install_webview_crash_recovery does.
    let log = startup_log_path(app);
    let name = kind_name(kind);
    let action = action_for_kind(kind);
    if state.shutting_down.load(Ordering::SeqCst) {
        log_startup(
            &log,
            format!("webview-recovery: {name} during shutdown; ignored"),
        );
        return;
    }
    if action == RecoveryAction::LogOnly {
        log_startup(
            &log,
            format!(
                "webview-recovery: {name} (kind {kind}); WebView2 handles this itself, no action"
            ),
        );
        return;
    }
    if !state.webview_recovery.try_spend(Instant::now()) {
        log_startup(
            &log,
            format!("webview-recovery: {name}; recovery budget spent (3 in 10 min), leaving the window as-is; restart StarNet to recover"),
        );
        return;
    }
    if action == RecoveryAction::Reload {
        match sender.map(|core| unsafe { core.Reload() }) {
            Some(Ok(())) => {
                log_startup(
                    &log,
                    format!("webview-recovery: {name}; reloading the page"),
                );
                return;
            }
            other => {
                let why = match other {
                    Some(Err(e)) => e.to_string(),
                    _ => "no webview on the event".to_string(),
                };
                log_startup(
                    &log,
                    format!("webview-recovery: {name}; reload failed ({why}), rebuilding instead"),
                );
            }
        }
    }
    schedule_main_window_rebuild(app.clone(), name);
}

/// Destroy the dead `main` window and build a fresh one in its place, carrying over its geometry
/// and visibility. Runs off the UI thread and hops onto it for each window operation, because it
/// is triggered from inside the dying webview's own event callback.
#[cfg(windows)]
pub(crate) fn schedule_main_window_rebuild(app: AppHandle, why: &'static str) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let log = startup_log_path(&app);
    if state.webview_rebuilding.swap(true, Ordering::SeqCst) {
        log_startup(
            &log,
            format!("webview-recovery: {why}; a rebuild is already in progress"),
        );
        return;
    }
    log_startup(
        &log,
        format!("webview-recovery: {why}; rebuilding the main window"),
    );
    std::thread::spawn(move || {
        let (tx, rx) = std::sync::mpsc::channel();
        let destroy_app = app.clone();
        let queued = app.run_on_main_thread(move || {
            let restore = destroy_app.get_webview_window("main").map(|win| {
                let maximized = win.is_maximized().unwrap_or(false);
                // A maximized window's geometry IS the monitor: carrying it over would make the
                // rebuilt window's normal (restored) size fill the screen. Let it keep its default
                // normal size and just re-maximize on first load.
                let restore = MainWindowRestore {
                    visible: win.is_visible().unwrap_or(true),
                    maximized,
                    position: if maximized {
                        None
                    } else {
                        win.outer_position().ok()
                    },
                    size: if maximized {
                        None
                    } else {
                        win.inner_size().ok()
                    },
                };
                let _ = win.destroy();
                restore
            });
            let _ = tx.send(restore);
        });
        let restore = match queued {
            Ok(()) => rx.recv_timeout(Duration::from_secs(5)).ok().flatten(),
            Err(_) => None,
        };
        // Tauri frees the "main" label once the destroyed window's teardown has run. Building while
        // the label is still registered fails with a duplicate-label error and leaves NO window, so
        // never build early: keep `webview_rebuilding` set (holds off ExitRequested and the second-
        // launch zombie exit) and keep waiting until the destroy is observed, re-issuing it every 5 s.
        let mut next_destroy = Instant::now() + Duration::from_secs(5);
        let mut warned = false;
        while app.get_webview_window("main").is_some() {
            if app
                .try_state::<AppState>()
                .map_or(true, |s| s.shutting_down.load(Ordering::SeqCst))
            {
                log_startup(&log, "webview-recovery: shutting down; rebuild abandoned");
                if let Some(state) = app.try_state::<AppState>() {
                    state.webview_rebuilding.store(false, Ordering::SeqCst);
                }
                return;
            }
            if Instant::now() >= next_destroy {
                if !warned {
                    log_startup(
                        &log,
                        "webview-recovery: old main window still registered after 5s; re-issuing destroy and waiting",
                    );
                    warned = true;
                }
                let retry_app = app.clone();
                let _ = app.run_on_main_thread(move || {
                    if let Some(win) = retry_app.get_webview_window("main") {
                        let _ = win.destroy();
                    }
                });
                next_destroy = Instant::now() + Duration::from_secs(5);
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let restore = restore.unwrap_or(MainWindowRestore {
            visible: true,
            maximized: false,
            position: None,
            size: None,
        });
        let build_app = app.clone();
        let build_log = log.clone();
        let queued = app.run_on_main_thread(move || {
            match build_main_window(&build_app, Some(restore)) {
                Ok(_) => log_startup(&build_log, "webview-recovery: main window rebuilt"),
                Err(e) => log_startup(
                    &build_log,
                    format!("webview-recovery: main window rebuild FAILED ({e})"),
                ),
            }
            if let Some(state) = build_app.try_state::<AppState>() {
                state.webview_rebuilding.store(false, Ordering::SeqCst);
            }
        });
        if let Err(e) = queued {
            log_startup(
                &log,
                format!("webview-recovery: could not queue the rebuild ({e})"),
            );
            if let Some(state) = app.try_state::<AppState>() {
                state.webview_rebuilding.store(false, Ordering::SeqCst);
            }
        }
    });
}

/// Tell WebView2 whether its page is actually on screen. Tauri's `hide()`/minimize only hide the
/// NATIVE window: the WebView2 controller keeps `IsVisible = true`, so the page never becomes
/// `document.hidden` and every rAF loop (the world renderer) keeps drawing at full rate with no
/// window (2026-09-25 report: ~a full core burned while parked in the tray). The controller's
/// visibility is what makes Chromium mark the page hidden and pause rAF + throttle timers.
#[cfg(windows)]
pub(crate) fn set_webview_on_screen(win: &tauri::WebviewWindow, on_screen: bool) {
    let _ = win.with_webview(move |platform| {
        let _ = unsafe { platform.controller().SetIsVisible(on_screen) };
    });
}
#[cfg(not(windows))]
pub(crate) fn set_webview_on_screen(_win: &tauri::WebviewWindow, _on_screen: bool) {}

/// Re-derive the page's on-screen state from the native window (shown AND not minimized).
pub(crate) fn sync_webview_on_screen(win: &tauri::WebviewWindow) {
    let on_screen = win.is_visible().unwrap_or(true) && !win.is_minimized().unwrap_or(false);
    set_webview_on_screen(win, on_screen);
}

/// Reveal + focus the main window (from a hidden/close-to-tray state or a minimized one).
pub(crate) fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        set_webview_on_screen(&win, true);
        let _ = win.set_focus();
    }
}

pub(crate) fn lifecycle_preferences_snapshot(state: &AppState) -> LifecyclePreferences {
    match state.lifecycle_preferences.lock() {
        Ok(value) => value.clone(),
        Err(poisoned) => poisoned.into_inner().clone(),
    }
}

pub(crate) fn update_lifecycle_preferences(
    state: &AppState,
    update: impl FnOnce(&mut LifecyclePreferences),
) -> Result<LifecyclePreferences, String> {
    let mut current = state
        .lifecycle_preferences
        .lock()
        .map_err(|_| "lifecycle preferences are temporarily unavailable".to_string())?;
    let mut next = current.clone();
    update(&mut next);
    save_lifecycle_preferences(&state.lifecycle_preferences_path, &next)?;
    *current = next.clone();
    Ok(next)
}

/// Tray menu dispatch. Open reveals the window; Pause Automation fires the E-STOP so background work stops even
/// with the window closed; Quit drains + kills the sidecar and exits the app (no daemon left behind).
/// Pause/Quit run their bounded network work on a worker thread — tray menu events arrive on the main loop and
/// a multi-second drain there would freeze the app (review m1).
pub(crate) fn on_tray_menu(app: &AppHandle, id: &str) {
    match id {
        // Open StarNet means the full station: a HUD that is up hands the window back first.
        "lifecycle_open" => {
            hud_mode::request(app, false);
            show_main_window(app);
        }
        // HUD Mode: reveal the window and ask the page to fold into the always-on-top HUD.
        "lifecycle_hud" => {
            show_main_window(app);
            hud_mode::request(app, true);
        }
        "lifecycle_pause" => {
            let app2 = app.clone();
            std::thread::spawn(move || {
                if let Some(state) = app2.try_state::<AppState>() {
                    post_sidecar_halt(state.inner(), Duration::from_secs(3));
                }
            });
        }
        "lifecycle_quit" => {
            let app2 = app.clone();
            std::thread::spawn(move || {
                if let Some(state) = app2.try_state::<AppState>() {
                    // Quit is a full stop, also for agents at work. Words nobody could keep are asked about first (close_ask.rs).
                    if state.close_ask.unsaved() && ask_before_quit(&app2, state.inner(), 0) {
                        return;
                    }
                    drain_and_kill_sidecar(state.inner());
                }
                app2.exit(0);
            });
        }
        _ => {}
    }
}

/// The tray's tooltip and status line for what the station just answered.
fn tray_words(probe: &LifecycleProbe, close_to_tray: bool) -> (String, String) {
    let both = |tip: &str, line: &str| (format!("StarNet — {tip}"), format!("Background: {line}"));
    match probe {
        LifecycleProbe::Armed(l) if l.armed => {
            let summary = if l.reasons.is_empty() { "running in the background".to_string() } else { l.reasons.join(", ") };
            both(&summary, &summary)
        }
        LifecycleProbe::Armed(l) if l.working > 0 => {
            let who = if l.working == 1 { "1 agent working".to_string() } else { format!("{} agents working", l.working) };
            if close_to_tray {
                both(&who, &format!("{who} — close keeps StarNet running"))
            } else {
                both(&format!("{who} (closing asks first)"), &format!("{who} — closing asks first"))
            }
        }
        LifecycleProbe::Armed(_) if close_to_tray => both("idle in tray", "idle — close keeps StarNet running"),
        LifecycleProbe::NotRunning if close_to_tray => both("engine offline (kept in tray)", "engine offline — close keeps StarNet running"),
        LifecycleProbe::Armed(_) | LifecycleProbe::NotRunning => both("idle (closing quits)", "idle — closing quits"),
        LifecycleProbe::Ambiguous => both("status unavailable (close keeps it running)", "status unavailable — close keeps it running"),
    }
}

#[cfg(test)]
mod tray_words_tests {
    use super::*;

    fn station(armed: bool, working: u64) -> LifecycleProbe {
        let reasons = if armed { vec!["2 routines armed".to_string()] } else { Vec::new() };
        LifecycleProbe::Armed(LifecycleArmed { armed, reasons, working })
    }

    #[test]
    fn a_station_with_agents_at_work_is_never_called_idle() {
        assert_eq!(tray_words(&station(false, 1), false).0, "StarNet — 1 agent working (closing asks first)");
        assert_eq!(tray_words(&station(false, 3), false).1, "Background: 3 agents working — closing asks first");
        assert_eq!(tray_words(&station(false, 2), true).1, "Background: 2 agents working — close keeps StarNet running");
    }

    #[test]
    fn the_other_states_read_as_before() {
        assert_eq!(tray_words(&station(true, 1), false), ("StarNet — 2 routines armed".to_string(), "Background: 2 routines armed".to_string()));
        assert_eq!(tray_words(&station(false, 0), false), ("StarNet — idle (closing quits)".to_string(), "Background: idle — closing quits".to_string()));
        assert_eq!(tray_words(&LifecycleProbe::NotRunning, false).0, "StarNet — idle (closing quits)");
        assert_eq!(tray_words(&station(false, 0), true).1, "Background: idle — close keeps StarNet running");
        assert_eq!(tray_words(&LifecycleProbe::Ambiguous, false).1, "Background: status unavailable — close keeps it running");
    }
}

/// Background thread keeping the tray tooltip + status line HONEST: every few seconds it re-polls the sidecar's
/// armed truth and re-renders the tray. When idle it says so ("closing quits"); while agents work it says that, and
/// that a close asks first; when armed it lists the real reasons. Stops when the app is shutting down. A poll failure renders the idle/unknown state, never a stale
/// "still working" claim.
pub(crate) fn spawn_tray_updater(app: AppHandle) {
    std::thread::spawn(move || {
        let (mut last_tooltip, mut last_status): (Option<String>, Option<String>) = (None, None);
        loop {
            let mut active = false;
            if let Some(state) = app.try_state::<AppState>() {
                if state.shutting_down.load(Ordering::SeqCst) { break; }
                let close_to_tray = lifecycle_preferences_snapshot(state.inner()).close_to_tray;
                let probe = probe_lifecycle_armed(state.port, &state.api_token, Duration::from_millis(1500));
                active = matches!(&probe, LifecycleProbe::Armed(l) if l.armed || l.working > 0);
                let (tooltip, status_text) = tray_words(&probe, close_to_tray);
                if last_tooltip.as_deref() != Some(tooltip.as_str()) {
                    if let Some(tray) = app.tray_by_id("starnet-tray") { let _ = tray.set_tooltip(Some(tooltip.as_str())); }
                    last_tooltip = Some(tooltip);
                }
                if last_status.as_deref() != Some(status_text.as_str()) {
                    if let Some(handles) = app.try_state::<TrayHandles>() { let _ = handles.status.set_text(status_text.as_str()); }
                    last_status = Some(status_text);
                }
            }
            std::thread::sleep(Duration::from_secs(if active { 4 } else { 10 }));
        }
    });
}

// ---- Tauri commands (called from the frontend Harness seam) ----


#[cfg(test)]
mod webview_cache_purge_tests {
    use super::*;

    #[test]
    fn purges_on_first_run_when_marker_missing() {
        assert!(should_purge_webview_cache(None, "0.2.4"));
    }

    #[test]
    fn purges_when_packaged_build_changed() {
        assert!(should_purge_webview_cache(
            Some("0.8.0|exe:old:12"),
            "0.8.0|exe:new:12"
        ));
    }

    #[test]
    fn same_version_legacy_marker_forces_migration_purge() {
        assert!(should_purge_webview_cache(
            Some("0.8.0"),
            "0.8.0|exe:new:12"
        ));
    }

    #[test]
    fn no_purge_when_exact_packaged_build_is_unchanged() {
        assert!(!should_purge_webview_cache(
            Some("0.8.0|exe:same:12"),
            "0.8.0|exe:same:12"
        ));
    }

    #[test]
    fn tolerates_whitespace_in_marker() {
        // Markers are written via fs::write and read back with read_to_string; a trailing
        // newline or stray whitespace must NOT be read as a build change (would purge every
        // boot). trim() on both sides guards that.
        assert!(!should_purge_webview_cache(
            Some("0.8.0|exe:same:12\n"),
            "0.8.0|exe:same:12"
        ));
        assert!(!should_purge_webview_cache(
            Some("  0.8.0|exe:same:12  "),
            "0.8.0|exe:same:12"
        ));
    }

    #[cfg(windows)]
    #[test]
    fn honors_env_override_for_user_data_dir() {
        // Serialize env mutation within this test; other tests don't touch these vars.
        let key = "WEBVIEW2_USER_DATA_FOLDER";
        let prev = std::env::var_os(key);
        std::env::set_var(key, r"C:\some\custom\webview");
        let got = webview2_user_data_dir("ai.skynet.harness");
        match prev {
            Some(v) => std::env::set_var(key, v),
            None => std::env::remove_var(key),
        }
        assert_eq!(got, Some(PathBuf::from(r"C:\some\custom\webview")));
    }

    #[cfg(windows)]
    #[test]
    fn purge_deletes_caches_but_preserves_user_state() {
        use std::io::Write;

        // Build a fake EBWebView\Default tree in a unique temp dir.
        let base = std::env::temp_dir().join(format!(
            "starnet-wvpurge-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let default_dir = base.join("Default");
        std::fs::create_dir_all(&default_dir).unwrap();

        // Caches that MUST be deleted.
        for name in WEBVIEW2_STALE_CACHE_DIRS {
            let d = default_dir.join(name);
            std::fs::create_dir_all(&d).unwrap();
            let mut f = std::fs::File::create(d.join("stale.bin")).unwrap();
            f.write_all(b"old-bytecode").unwrap();
        }

        // User state that MUST be preserved (world save lives in Local Storage).
        for name in ["Local Storage", "Session Storage", "IndexedDB"] {
            let d = default_dir.join(name);
            std::fs::create_dir_all(&d).unwrap();
            let mut f = std::fs::File::create(d.join("keep.bin")).unwrap();
            f.write_all(b"starnet.save").unwrap();
        }
        let cookies = default_dir.join("Cookies");
        std::fs::write(&cookies, b"cookie-jar").unwrap();

        let removed = purge_webview2_caches(&base, &None);

        // Every cache dir gone.
        for name in WEBVIEW2_STALE_CACHE_DIRS {
            assert!(
                !default_dir.join(name).exists(),
                "cache dir {name} should have been removed"
            );
        }
        assert_eq!(removed.len(), WEBVIEW2_STALE_CACHE_DIRS.len());

        // Every user-state dir/file preserved.
        for name in ["Local Storage", "Session Storage", "IndexedDB"] {
            assert!(
                default_dir.join(name).join("keep.bin").exists(),
                "user state {name} must be preserved"
            );
        }
        assert!(cookies.exists(), "Cookies must be preserved");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(windows)]
    #[test]
    fn purge_is_soft_when_default_dir_absent() {
        // Missing user-data dir must not panic and must remove nothing.
        let base = std::env::temp_dir().join(format!(
            "starnet-wvpurge-absent-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let removed = purge_webview2_caches(&base, &None);
        assert!(removed.is_empty());
    }
}

