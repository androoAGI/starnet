//! Tauri IPC commands for updates, autostart, build info, sidecar restart, fresh start, and erase (Wave 6A).
use super::*;

/// Open an OAuth/device-auth URL in the user's default system browser.
#[tauri::command]
pub(crate) fn open_external_url(state: State<AppState>, url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("Only http(s) URLs can be opened externally".to_string());
    }
    if url_carries_api_token(trimmed, &state.api_token) {
        return Err("Refusing to hand the station's API token to the system browser".to_string());
    }

    #[cfg(windows)]
    {
        Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", trimmed])
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
    }

    Ok(())
}

/// Windows/tao: set_fullscreen(true) on a MAXIMIZED window keeps the maximized
/// work-area geometry (screen minus taskbar) — a dead strip stays along the bottom
/// and the layout mis-sizes. Remember the maximize across the fullscreen span so
/// exit restores it.
pub(crate) static FS_RESTORE_MAXIMIZE: AtomicBool = AtomicBool::new(false);

/// Toggle the main StarNet desktop window between windowed and fullscreen mode.
#[tauri::command]
pub(crate) fn starnet_toggle_fullscreen(app: AppHandle) -> Result<bool, String> {
    // HUD mode owns the window as a pinned corner panel; F11 there would blow the HUD up over the
    // game it floats above. The window is not fullscreen, so that is the honest answer.
    if hud_mode::is_active(&app) {
        return Ok(false);
    }
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "main window unavailable".to_string())?;
    let next = !win.is_fullscreen().map_err(|e| e.to_string())?;
    if next {
        let was_max = win.is_maximized().unwrap_or(false);
        FS_RESTORE_MAXIMIZE.store(was_max, Ordering::Relaxed);
        if was_max {
            let _ = win.unmaximize();
        }
    }
    win.set_fullscreen(next).map_err(|e| e.to_string())?;
    if !next && FS_RESTORE_MAXIMIZE.swap(false, Ordering::Relaxed) {
        let _ = win.maximize();
    }
    Ok(next)
}

/// Prevent idle system sleep while StarNet is open. This does not force the
/// display to stay on; it only keeps scheduled tasks from being paused by OS sleep.
#[tauri::command]
pub(crate) fn starnet_set_keep_awake(
    enabled: bool,
    state: State<AppState>,
) -> Result<KeepAwakeStatus, String> {
    state
        .keep_awake
        .lock()
        .map_err(|_| "keep-awake state is unavailable".to_string())?
        .set_enabled(enabled)
}

/// Read the current native keep-awake state without changing the OS assertion.
#[tauri::command]
pub(crate) fn starnet_keep_awake_status(state: State<AppState>) -> Result<KeepAwakeStatus, String> {
    Ok(state
        .keep_awake
        .lock()
        .map_err(|_| "keep-awake state is unavailable".to_string())?
        .status())
}

/// Desktop updater status without hitting the network. The frontend uses this to
/// render the Update Center immediately and decide whether native updates exist.
#[tauri::command]
pub(crate) fn starnet_update_status(
    app: AppHandle,
    pending_update: State<PendingUpdate>,
) -> Result<UpdateStatus, String> {
    let pending = pending_update
        .0
        .lock()
        .map_err(|_| "update state is unavailable".to_string())?
        .as_ref()
        .map(update_metadata);
    Ok(UpdateStatus {
        desktop: true,
        current_version: app.package_info().version.to_string(),
        target: tauri_plugin_updater::target(),
        pending,
    })
}

/// Check the signed release manifest and cache the verified update object if a
/// newer build exists. No install happens until the user asks for it.
#[tauri::command]
pub(crate) async fn starnet_update_check(
    app: AppHandle,
    pending_update: State<'_, PendingUpdate>,
) -> Result<UpdateCheck, String> {
    // WINDOWS UPDATE-HANG FIX (canary-proven 2026-07-14): the NSIS installer the updater
    // launches must overwrite the bundled node.exe — but our sidecar is STILL RUNNING from
    // that same node runtime, so it holds a write lock and NSIS freezes on an "error opening
    // file for writing" dialog forever. The plugin exits via std::process::exit(0), which
    // does NOT fire Tauri's ExitRequested handler where the station is normally stopped — so
    // without this hook the sidecar is never reaped before the installer touches node.exe.
    // on_before_exit runs immediately before that process exit: stop the guardian respawn and
    // stop the station (stop_station: it is asked first, so the station browser closes cleanly,
    // then ended with everything it started) so node.exe is unlocked when NSIS arrives. The Update object built here
    // carries this hook into the install path (the plugin clones it onto the pending update).
    let app_for_exit = app.clone();
    let update = app
        .updater_builder()
        .on_before_exit(move || {
            if let Some(state) = app_for_exit.try_state::<AppState>() {
                state.shutting_down.store(true, Ordering::SeqCst);
                // the one stop routine: the station browser closes cleanly and what the station started ends before
                // NSIS touches the install directory
                stop_sidecar_gracefully(state.inner());
            }
        })
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?;
    let metadata = update.as_ref().map(update_metadata);
    *pending_update
        .0
        .lock()
        .map_err(|_| "update state is unavailable".to_string())? = update;
    Ok(UpdateCheck {
        available: metadata.is_some(),
        checked_at: now_ms(),
        update: metadata,
    })
}

/// macOS update staging (customer report 2026-11-07, "cross device link"; the why is in update_staging.rs). When
/// StarNet.app and $TMPDIR are on different volumes, point tempfile's process-wide default temp dir at a folder beside
/// the bundle: tauri-plugin-updater builds its two macOS temp dirs with `tempfile::Builder::tempdir()`, and this crate's
/// tempfile is the plugin's (one tempfile 3.x in Cargo.lock), so both of its renames stay on one volume. Returns the
/// folder to tidy after the install. Err is a sentence for the person: nothing has been downloaded or changed.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn prepare_update_staging() -> Result<Option<PathBuf>, String> {
    let Some(bundle) = std::env::current_exe()
        .ok()
        .and_then(|exe| update_staging::bundle_of(&exe))
    else {
        return Ok(None);
    };
    let system_temp = std::env::temp_dir();
    let staging = update_staging::plan(
        &bundle,
        &system_temp,
        &update_staging::same_volume,
        &|dir: &Path| std::fs::create_dir_all(dir),
    )?;
    if let update_staging::Staging::Beside(dir) = staging {
        // set once per process; a retry finds it already set to this same folder
        let _ = tempfile::env::override_temp_dir(&dir);
    }
    // an override from an earlier attempt names a folder tidied since that attempt: make it again
    let effective = tempfile::env::temp_dir();
    if effective != system_temp {
        let _ = std::fs::create_dir_all(&effective);
        return Ok(Some(effective));
    }
    Ok(None)
}

/// Download, verify, and install the pending update. On Windows the updater exits
/// the app as the installer starts; on other desktop platforms we restart after a
/// successful install so the user lands on the new version.
#[tauri::command]
pub(crate) async fn starnet_update_install(
    app: AppHandle,
    pending_update: State<'_, PendingUpdate>,
    state: State<'_, AppState>,
    on_event: Channel<UpdateInstallEvent>,
    lose_unsaved: Option<bool>,
) -> Result<(), String> {
    // macOS: keep the plugin's staging on StarNet.app's own volume, or refuse up front (update_staging.rs). Runs before
    // the pending update is taken, so a refusal leaves it in place for the next try.
    #[cfg(target_os = "macos")]
    let staging_dir = prepare_update_staging()?;

    let update = {
        let mut guard = pending_update
            .0
            .lock()
            .map_err(|_| "update state is unavailable".to_string())?;
        guard
            .take()
            .ok_or_else(|| "there is no pending update".to_string())?
    };

    let mut started = false;
    let install_result = VerifiedUpdate(&update)
        .download_and_install(
            |chunk_length, content_length| {
                if !started {
                    let _ = on_event.send(UpdateInstallEvent::Started { content_length });
                    started = true;
                }
                let _ = on_event.send(UpdateInstallEvent::Progress { chunk_length });
            },
            || {
                let _ = on_event.send(UpdateInstallEvent::Finished);
            },
            // The download takes minutes: words the computer could not keep since then would go with the restart. The page asks
            // (updates.js) and says here when a person agreed to lose them.
            || lose_unsaved == Some(true) || !state.close_ask.unsaved(),
        )
        .await;

    // the plugin's temp dirs have removed themselves by now: the folder is empty, and remove_dir never recurses
    #[cfg(target_os = "macos")]
    if let Some(dir) = &staging_dir {
        let _ = std::fs::remove_dir(dir);
    }

    if let Err(e) = install_result {
        if let Ok(mut guard) = pending_update.0.lock() {
            *guard = Some(update);
        }
        return Err(e.to_string());
    }

    let _ = on_event.send(UpdateInstallEvent::Installing);
    app.restart()
}

/// THE UPDATE'S OWN SIGNER (GHSA-2hpj-9wm7-rvg5 #10). The pending update, downloaded and minisign-checked by the plugin
/// (Update::download), then checked against the platform signer the release train signs every build with
/// (update_verify.rs: codesign + a Developer ID requirement pinned to StarNet's team on macOS, Authenticode + the
/// release's publisher on Windows) before the plugin installs those SAME bytes (Update::install). Shaped like
/// Update::download_and_install so the install command reads the same; its error is the sentence the Update Center
/// shows, and nothing has been installed or moved when it returns one.
pub(crate) struct VerifiedUpdate<'a>(&'a Update);

impl VerifiedUpdate<'_> {
    async fn download_and_install<C: FnMut(usize, Option<u64>), D: FnOnce(), M: FnOnce() -> bool>(
        &self,
        on_chunk: C,
        on_download_finish: D,
        may_install: M,
    ) -> Result<(), String> {
        let bytes = self
            .0
            .download(on_chunk, on_download_finish)
            .await
            .map_err(|e| e.to_string())?;
        // codesign / PowerShell take seconds: off the async runtime
        let bytes = tauri::async_runtime::spawn_blocking(move || {
            update_verify::verify_update_bytes(&bytes).map(|()| bytes)
        })
        .await
        .map_err(|e| {
            format!("the code signature check could not finish ({e}). Nothing was installed.")
        })??;
        if !may_install() {
            // updates.js reads these words and asks
            return Err("unsaved work could not be kept on this computer".to_string());
        }
        self.0.install(&bytes).map_err(|e| e.to_string())
    }
}

/// P1.5 build provenance: the app version + the git commit/dirty state this binary was compiled from (stamped by
/// build.rs). The frontend diagnostics panel renders "build <version> @ <commit>[ DIRTY]" so a user (or the release
/// train) can prove exactly which source produced an installed exe. Commit is "unknown" when git was unavailable
/// at build time (never a hard failure).
#[derive(serde::Serialize)]
pub(crate) struct BuildInfo {
    version: String,
    commit: String,
    sha: String,
    #[serde(rename = "sourceTree")]
    source_tree: String,
    #[serde(rename = "provenanceKind")]
    provenance_kind: String,
    describe: String,
    dirty: bool,
    #[serde(rename = "executableSha256")]
    executable_sha256: String,
    #[serde(rename = "executableSize")]
    executable_size: u64,
    /// Is the install whole (install_manifest.rs)? The copied diagnostics print it as their `install:` line.
    #[serde(rename = "installIntegrity")]
    install_integrity: serde_json::Value,
}

/// Hash an executable without loading it wholesale into memory. The identity is intentionally
/// content-only: installed-smoke can bind the operator-supplied artifact to the bytes that are
/// actually running without exposing the user's install path to the WebView/evidence bundle.
pub(crate) fn executable_identity(path: &Path) -> Option<(String, u64)> {
    let mut file = std::fs::File::open(path).ok()?;
    let expected_size = file.metadata().ok()?.len();
    if expected_size == 0 {
        return None;
    }
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    let mut bytes_read = 0_u64;
    loop {
        let count = file.read(&mut buffer).ok()?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
        bytes_read = bytes_read.checked_add(count as u64)?;
    }
    if bytes_read != expected_size {
        return None;
    }
    Some((format!("{:x}", hasher.finalize()), bytes_read))
}

pub(crate) fn runtime_executable_identity() -> (String, u64) {
    static IDENTITY: OnceLock<(String, u64)> = OnceLock::new();
    IDENTITY
        .get_or_init(|| {
            std::env::current_exe()
                .ok()
                .and_then(|path| executable_identity(&path))
                .unwrap_or_else(|| (String::new(), 0))
        })
        .clone()
}

#[cfg(test)]
mod executable_identity_tests {
    use super::executable_identity;

    fn temp_file(name: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!(
            "starnet-executable-identity-{}-{}-{name}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|duration| duration.as_nanos())
                .unwrap_or(0)
        ))
    }

    #[test]
    fn hashes_exact_file_bytes_and_size() {
        let file = temp_file("nonempty.bin");
        std::fs::write(&file, b"abc").unwrap();

        let identity = executable_identity(&file).expect("non-empty file has an identity");
        assert_eq!(
            identity,
            (
                "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad".to_string(),
                3
            )
        );

        let _ = std::fs::remove_file(file);
    }

    #[test]
    fn refuses_empty_or_missing_files() {
        let empty = temp_file("empty.bin");
        std::fs::write(&empty, []).unwrap();
        assert_eq!(executable_identity(&empty), None);
        let _ = std::fs::remove_file(&empty);
        assert_eq!(executable_identity(&empty), None);
    }
}

#[tauri::command]
pub(crate) async fn starnet_build_info(app: AppHandle) -> Result<BuildInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (executable_sha256, executable_size) = runtime_executable_identity();
        BuildInfo {
            version: app.package_info().version.to_string(),
            commit: env!("STARNET_BUILD_COMMIT").to_string(),
            sha: env!("STARNET_BUILD_SHA").to_string(),
            source_tree: env!("STARNET_BUILD_TREE").to_string(),
            provenance_kind: env!("STARNET_BUILD_PROVENANCE_KIND").to_string(),
            describe: env!("STARNET_BUILD_DESCRIBE").to_string(),
            dirty: env!("STARNET_BUILD_DIRTY") == "1",
            executable_sha256,
            executable_size,
            install_integrity: app
                .try_state::<AppState>()
                .map(|state| state.install.verdict())
                .unwrap_or_else(|| {
                    install_manifest::Verdict::NotChecked("the shell is still starting".to_string())
                })
                .to_info(),
        }
    })
    .await
    .map_err(|e| format!("build info task failed ({e})"))
}

/// Lane 4D: is launch-at-login currently registered? OPT-IN, default OFF — this only reports the real OS state
/// (Windows Run key / macOS LaunchAgent / Linux autostart .desktop) so the Settings toggle never lies.
#[tauri::command]
pub(crate) async fn starnet_autostart_status(app: AppHandle) -> Result<AutostartStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_autostart::ManagerExt;
        let enabled = app.autolaunch().is_enabled().map_err(|e| e.to_string())?;
        Ok(AutostartStatus {
            desktop: true,
            enabled,
        })
    })
    .await
    .map_err(|e| format!("autostart status task failed ({e})"))?
}

/// Enable/disable launch-at-login and report the resulting REAL state (read back, not assumed). The single-
/// instance plugin guarantees a login launch focuses the running app rather than starting a 2nd sidecar.
#[tauri::command]
pub(crate) async fn starnet_set_autostart(
    app: AppHandle,
    enabled: bool,
) -> Result<AutostartStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_autostart::ManagerExt;
        let manager = app.autolaunch();
        if enabled {
            manager.enable().map_err(|e| e.to_string())?;
        } else {
            manager.disable().map_err(|e| e.to_string())?;
        }
        let now = manager.is_enabled().map_err(|e| e.to_string())?;
        Ok(AutostartStatus {
            desktop: true,
            enabled: now,
        })
    })
    .await
    .map_err(|e| format!("autostart update task failed ({e})"))?
}

/// Lane 4D: the live armed-work summary for the frontend's background-lifecycle surface. Proxies the sidecar's
/// own truth through the supervisor so the UI's "what keeps running when you close the window" copy is gated on
/// the SAME state the tray's close decision uses — never a divergent claim.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LifecycleView {
    supervised: bool,
    armed: bool,
    reasons: Vec<String>,
    start_minimized: bool,
    close_to_tray: bool,
}

/// User-driven restart of the local station service from the STATION DATA UNREACHABLE screen.
/// The guardian only heals a child that has EXITED; a sidecar that is alive but not answering (hung
/// event loop, wedged listener) or one that exits before listening every time it is spawned (a workspace
/// claim refusal) leaves the page polling a dead port forever. This kills whatever child exists, spawns a
/// fresh one on the same port, and reports truthfully whether it came up listening. Never touches user data.
#[tauri::command]
pub(crate) async fn starnet_restart_sidecar(app: AppHandle) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let st: &AppState = state.inner();
        if st.shutting_down.load(Ordering::SeqCst) {
            return Err("StarNet is shutting down".to_string());
        }
        let _recovery = begin_recovery(st)?;
        log_startup(
            &st.startup_log,
            "restart: user requested a station service restart",
        );
        // A user restart is an explicit "try again": clear the guardian's crash-loop halt and count so a
        // fresh window starts. If the sidecar keeps dying, the cap simply re-arms.
        if let Ok(mut g) = st.guardian.lock() {
            if g.halted || g.consecutive_crashes != 0 {
                log_startup(
                    &st.startup_log,
                    format!(
                        "restart: clearing guardian crash-loop state (halted={} crashes={})",
                        g.halted, g.consecutive_crashes
                    ),
                );
            }
            g.halted = false;
            g.consecutive_crashes = 0;
            g.next_respawn_in_ms = None;
            g.reason = None;
        }
        // The one stop routine: a sidecar that still answers shuts down cleanly (its station browser and children with it);
        // one that is wedged is ended without waiting for it. Then spawn_sidecar re-takes the lock.
        stop_station(st, StopHow::Ask, "restart");
        let listening = spawn_sidecar(st);
        log_startup(
            &st.startup_log,
            format!("restart: respawned sidecar listening={listening}"),
        );
        Ok(listening)
    })
    .await
    .map_err(|e| format!("sidecar restart task failed ({e})"))?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FreshStartView {
    ok: bool,
    listening: bool,
    quarantine: Option<String>,
    browser_data_cleared: bool,
    /// The linked-credit record could not be carried: it stays with the set-aside station, and the clean one starts unlinked.
    credits_left_aside: bool,
}

/// Last-resort recovery for a station service that cannot answer HTTP at all. The sidecar-backed
/// START FRESH route cannot help in that state, so the desktop shell stops its own child, moves the
/// entire workspace generation to a reversible quarantine, seals a clean generation against legacy
/// re-migration, and respawns with the same OS-keychain credentials. Purchased credits therefore
/// remain account-bound and are re-injected into the clean sidecar; this command never clears them.
#[tauri::command]
pub(crate) async fn starnet_start_fresh(
    app: AppHandle,
    window: tauri::WebviewWindow,
) -> Result<FreshStartView, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let st: &AppState = state.inner();
        if st.shutting_down.load(Ordering::SeqCst) {
            return Err("StarNet is shutting down".to_string());
        }
        let _recovery = begin_recovery(st)?;
        log_startup(
            &st.startup_log,
            "fresh-start: explicit unreachable-screen reset requested",
        );

        let stopped_pid = stop_station(st, StopHow::Ask, "fresh start");

        let mut acknowledged = legacy_workspace_paths(&st.root, &st.workspaces);
        if let Some(parent) = st.workspaces.parent() {
            push_unique_path(&mut acknowledged, parent.join("update-snapshots"));
        }
        let prepared =
            fresh_start::quarantine_and_prepare(&st.workspaces, &acknowledged, stopped_pid, now_ms());
        let prepared = match prepared {
            Ok(value) => value,
            Err(error) => {
                let listening = spawn_sidecar(st);
                log_startup(
                    &st.startup_log,
                    format!("fresh-start: refused ({error}); original station respawn listening={listening}"),
                );
                return Err(error);
            }
        };

        // The reset deliberately preserves only the protected StarNet credit-account link record.
        // Adopt a transient plaintext token into the OS keychain before the new sidecar starts, matching boot.
        migrate_credits_token_from_plaintext(&st.workspaces);
        // The packaged origin belongs only to StarNet. Clearing it natively removes localStorage,
        // IndexedDB, cookies, service workers and caches on both WebView2 and WKWebView. JS repeats the
        // namespaced localStorage clear as a fallback, and will refuse to reload if neither layer proves it.
        let browser_data_cleared = match window.clear_all_browsing_data() {
            Ok(()) => true,
            Err(error) => {
                log_startup(
                    &st.startup_log,
                    format!("fresh-start: native browser-data clear failed; renderer fallback required ({error})"),
                );
                false
            }
        };
        let listening = spawn_sidecar(st);
        let quarantine = prepared
            .quarantine
            .as_ref()
            .map(|path| path.to_string_lossy().to_string());
        log_startup(
            &st.startup_log,
            format!(
                "fresh-start: clean workspace activated quarantine={:?} listening={listening} credits_left_aside={}",
                quarantine, prepared.credits_left_aside
            ),
        );
        Ok(FreshStartView {
            ok: true,
            listening,
            quarantine,
            browser_data_cleared,
            credits_left_aside: prepared.credits_left_aside,
        })
    })
    .await
    .map_err(|e| format!("fresh-start task failed ({e})"))?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EraseView {
    /// true only when every planned removal and every keychain deletion was confirmed
    ok: bool,
    listening: bool,
    removed: Vec<String>,
    failed: Vec<EraseFailure>,
    keychain_cleared: usize,
    keychain_failed: Vec<String>,
    autostart_disabled: bool,
    browser_data_cleared: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EraseFailure {
    path: String,
    error: String,
}

/// #65 ERASE EVERYTHING (Settings > APP & BACKUP). The full "start over from scratch": stop every run and the
/// sidecar (its graceful quit closes the station browser and reaps its children), swap in a sealed empty station
/// (fresh_start::set_aside_for_erase; a failed move changes NOTHING), then DELETE the old station, every other entry
/// of the app-data folder, older StarNet data roots and both voice-model caches (erase_all.rs: StarNet-owned paths
/// only, links never followed), remove every keychain credential this shell can have created, turn launch-at-login
/// off, clear the WebView's own storage, and start a clean sidecar. The receipt lists what was removed and what
/// could not be, so the UI never claims an erase that did not happen. Project folders the user trusted are
/// recorded by path and are never inside the station data; they are not touched.
#[tauri::command]
pub(crate) async fn starnet_erase_everything(
    app: AppHandle,
    window: tauri::WebviewWindow,
    confirm: String,
) -> Result<EraseView, String> {
    if confirm.trim() != "ERASE" {
        return Err("type ERASE to confirm - nothing was erased".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let st: &AppState = state.inner();
        if st.shutting_down.load(Ordering::SeqCst) {
            return Err("StarNet is shutting down - nothing was erased".to_string());
        }
        let _recovery = begin_recovery(st)?;
        // Closing StarNet from here on waits for the end of this function (wait_for_erase).
        let _erasing = st.erase_hold.begin();
        log_startup(
            &st.startup_log,
            "erase: ERASE EVERYTHING confirmed by the user",
        );

        // Read what only the station files can tell us (agent-bound bot ids) before they go.
        let bot_ids = erase_all::telegram_bot_ids(&st.workspaces);

        // Stop all work, then the sidecar: its graceful quit closes the station browser (which holds files in the
        // station profile) and reaps backgrounded children; the bounded kill guarantees it is gone.
        post_sidecar_halt(st, Duration::from_secs(3));
        let stopped_pid = st
            .sidecar
            .lock()
            .ok()
            .and_then(|guard| guard.as_ref().map(|child| child.id()));
        stop_sidecar_gracefully(st);

        let mut acknowledged = legacy_workspace_paths(&st.root, &st.workspaces);
        if let Some(parent) = st.workspaces.parent() {
            push_unique_path(&mut acknowledged, parent.join("update-snapshots"));
        }
        let prepared = match fresh_start::set_aside_for_erase(
            &st.workspaces,
            &acknowledged,
            stopped_pid,
            now_ms(),
        ) {
            Ok(value) => value,
            Err(error) => {
                let listening = spawn_sidecar(st);
                log_startup(
                    &st.startup_log,
                    format!("erase: refused before any deletion ({error}); station respawn listening={listening}"),
                );
                return Err(format!(
                    "nothing was erased - {error}. Close any other StarNet window or browser and try again."
                ));
            }
        };

        // Older data roots under the per-user app-data bases only; the install folder (and its bundled first-run
        // seed, sealed off by the new generation's migration marker) is never touched.
        let install_root = strip_verbatim(&st.root);
        let legacy: Vec<PathBuf> = legacy_workspace_paths(&st.root, &st.workspaces)
            .into_iter()
            .filter(|path| !path.starts_with(&install_root))
            .collect();
        let extra =
            erase_all::voice_model_cache_roots(std::env::consts::OS, |name| std::env::var_os(name));
        let app_data = st
            .workspaces
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| st.workspaces.clone());
        let targets = erase_all::plan_targets(
            &app_data,
            &st.workspaces,
            prepared.quarantine.as_deref(),
            &legacy,
            &extra,
        );
        st.sidecar_log.release_handle();
        let report = erase_all::remove_all(&targets);

        // Every credential this shell can have created, under the ai.skynet.harness keychain service. A save still being
        // written ends first, and one still waiting is refused: neither may put a key back after this.
        let keys_at_rest = save_order::SAVES.hold(save_order::SAVE_WAIT);
        keys_at_rest.drop_waiting();
        let channels: Vec<&str> = SIDECAR_CHANNEL_TOKEN_ENVS
            .iter()
            .map(|(id, _)| *id)
            .collect();
        let mut keychain_cleared = 0usize;
        let mut keychain_failed = Vec::new();
        for account in erase_all::keychain_accounts(&channels, &bot_ids) {
            match keyring::Entry::new(credentials::KEYCHAIN_SERVICE, account.as_str())
                .map_err(|e| e.to_string())
                .and_then(|entry| delete_credential_honest(&entry))
            {
                Ok(()) => keychain_cleared += 1,
                Err(error) => keychain_failed.push(format!("{account}: {error}")),
            }
        }
        clear_provider_cache();
        if !keys_at_rest.quiet {
            keychain_failed.push("a key was still being saved and may have been stored after this: remove it in AI & MODELS".to_string());
        }
        drop(keys_at_rest);

        let autostart_disabled = {
            use tauri_plugin_autostart::ManagerExt;
            let manager = app.autolaunch();
            let _ = manager.disable();
            matches!(manager.is_enabled(), Ok(false))
        };

        let browser_data_cleared = match window.clear_all_browsing_data() {
            Ok(()) => true,
            Err(error) => {
                log_startup(
                    &st.startup_log,
                    format!(
                        "erase: native browser-data clear failed; renderer fallback required ({error})"
                    ),
                );
                false
            }
        };

        let listening = spawn_sidecar(st);
        let failed: Vec<EraseFailure> = report
            .failed
            .into_iter()
            .map(|(path, error)| EraseFailure { path, error })
            .collect();
        log_startup(
            &st.startup_log,
            format!(
                "erase: removed={} failed={} keychain_cleared={} keychain_failed={} autostart_off={} browser_data_cleared={} listening={}",
                report.removed.len(),
                failed.len(),
                keychain_cleared,
                keychain_failed.len(),
                autostart_disabled,
                browser_data_cleared,
                listening
            ),
        );
        Ok(EraseView {
            ok: failed.is_empty() && keychain_failed.is_empty(),
            listening,
            removed: report.removed,
            failed,
            keychain_cleared,
            keychain_failed,
            autostart_disabled,
            browser_data_cleared,
        })
    })
    .await
    .map_err(|e| format!("erase task failed ({e})"))?
}

/// What the crash guardian knows about the sidecar (read by the STATION DATA UNREACHABLE screen).
/// Pure read of AppState.guardian — no probe, no side effect — so a HALTED crash loop is shown as
/// exactly that instead of a generic "not answering".
#[tauri::command]
pub(crate) fn starnet_sidecar_status(state: State<AppState>) -> GuardianStatus {
    state
        .inner()
        .guardian
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

/// The page's own boot verdict (bootguard.js, once per page load): which station scripts ran, failed to load or threw
/// while loading. boot_report.rs sanitizes it (counts, station paths, error type names and lines only) and this writes
/// its one `page-boot:` line to startup.log, at most boot_report::MAX_LINES per process. Diagnostic only: it answers
/// nothing and refuses nothing.
#[tauri::command]
pub(crate) fn starnet_boot_report(report: serde_json::Value, state: State<AppState>) {
    if let Some(line) = boot_report::accept(&report, &boot_report::BUDGET) {
        log_startup(&state.inner().startup_log, line);
    }
}

/// How the page's startup ended (gh#203: bootguard.js watching app.js's startup): passed, a step stuck past the page's
/// bound, or a throw. start_report.rs sanitizes it (step and screen ids, durations, error type names, station paths and
/// lines only) and this writes its one `page-start:` line to startup.log, within boot_report's per-process budget.
/// `async`, off the main thread: a startup that is stuck may be stuck behind a main thread that is busy, and this line is
/// how that becomes visible. Diagnostic only: it answers nothing and refuses nothing.
#[tauri::command]
pub(crate) async fn starnet_start_report(report: serde_json::Value, state: State<'_, AppState>) -> Result<(), String> {
    if let Some(line) = start_report::accept(&report, &boot_report::BUDGET) {
        log_startup(&state.inner().startup_log, line);
    }
    Ok(())
}

/// The page has the "agents are still working" card on screen (quitguard.js handleShellAsks, close_ask.rs).
#[tauri::command]
pub(crate) fn starnet_close_asked(state: State<'_, AppState>) {
    state.close_ask.shown();
}

/// The page holds words this computer could not keep, or they are safe now (quitguard.js hold).
#[tauri::command]
pub(crate) fn starnet_unsaved_work(state: State<'_, AppState>, unsaved: bool) {
    state.close_ask.set_unsaved(unsaved);
}

#[tauri::command]
pub(crate) async fn starnet_lifecycle_status(app: AppHandle) -> Result<LifecycleView, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let preferences = lifecycle_preferences_snapshot(state.inner());
        match query_lifecycle_armed(state.port, &state.api_token, Duration::from_millis(1500)) {
            Some(l) => LifecycleView {
                supervised: true,
                armed: l.armed,
                reasons: l.reasons,
                start_minimized: preferences.start_minimized,
                close_to_tray: preferences.close_to_tray,
            },
            None => LifecycleView {
                supervised: true,
                armed: false,
                reasons: Vec::new(),
                start_minimized: preferences.start_minimized,
                close_to_tray: preferences.close_to_tray,
            },
        }
    })
    .await
    .map_err(|e| format!("lifecycle status task failed ({e})"))
}

#[tauri::command]
pub(crate) async fn starnet_set_start_minimized(
    app: AppHandle,
    enabled: bool,
) -> Result<LifecyclePreferences, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        update_lifecycle_preferences(state.inner(), |value| value.start_minimized = enabled)
    })
    .await
    .map_err(|e| format!("lifecycle preference task failed ({e})"))?
}

#[tauri::command]
pub(crate) async fn starnet_set_close_to_tray(
    app: AppHandle,
    enabled: bool,
) -> Result<LifecyclePreferences, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        update_lifecycle_preferences(state.inner(), |value| value.close_to_tray = enabled)
    })
    .await
    .map_err(|e| format!("lifecycle preference task failed ({e})"))?
}
