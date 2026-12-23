// StarNet — native desktop shell (Tauri v2).
//
// Wraps the existing browser app: spawns the zero-dependency Node sidecar on a
// private loopback port, waits for it to listen, then opens that URL in a native
// WebView2 window. The sidecar's lifetime is bound to this process.
//
// Secrets (roadmap 2.1): BYOK API keys live in the OS keychain (never in
// localStorage). The Rust side stores/reads them via the `keyring` crate. Keys are
// injected into the sidecar's env at spawn AND can be updated live by POSTing provider
// config to the sidecar's token-guarded /api/key endpoint — so changing a key never
// restarts the sidecar (which would kill the page the user is on).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod boot_report;
mod start_report;
mod credentials;
mod desktop_assets;
mod erase_all;
mod fresh_start;
mod hud_mode;
// compiled three ways (build.rs generates, this app checks, test/native-install-manifest tests): each uses part of it
#[allow(dead_code)]
mod install_manifest;
mod lifecycle_preferences;
mod process_identity;
mod process_job;
mod save_order;
mod sidecar_output;
mod sidecar_reap;
mod sidecar_startup;
mod terminal_session;
mod update_staging;
mod webview_recovery;
mod window_visibility;
// GHSA-2hpj #10: the update's own platform signer, checked before the updater installs it (VerifiedUpdate below)
mod update_verify;
mod workspace_migration;
mod sidecar_client;
mod sidecar_supervisor;
mod window_ops;
mod commands_keys;
mod close_ask;
mod commands_artifacts;
mod commands_lifecycle;
use workspace_migration::*;
use sidecar_client::*;
use sidecar_supervisor::*;
use window_ops::*;
use commands_artifacts::*;
use commands_lifecycle::*;

use std::collections::BTreeMap;
use std::ffi::OsStr;
use std::io::Read;
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    ipc::Channel, AppHandle, Manager, RunEvent, State, WebviewUrl, WebviewWindowBuilder,
    WindowEvent,
};
use tauri_plugin_updater::{Update, UpdaterExt};

use credentials::{
    channel_keychain_entry, clear_provider_cache, credits_keychain_entry, delete_credential_honest,
    invalidate_provider_cache, is_known_channel, keychain_entry, keychain_entry_for,
    keychain_pool_entry_for, known_provider, migrate_channel_tokens_from_plaintext,
    migrate_credits_token_from_plaintext, normalize_provider, read_channel_token,
    read_credits_token, read_key, read_key_for, read_key_pool_for, read_telegram_bot_tokens,
    KEYCHAIN_PROVIDERS, SIDECAR_CHANNEL_TOKEN_ENVS,
    SIDECAR_PROVIDER_KEY_ENVS,
};
use lifecycle_preferences::{
    load as load_lifecycle_preferences, save_verified as save_lifecycle_preferences,
    LifecyclePreferences,
};

/// Every code file this build's bundle ships, with its size and sha256 (build.rs, install_manifest.rs). Embedded, so the
/// exe's own signature signs it.
static INSTALL_MANIFEST: &str = include_str!(concat!(env!("OUT_DIR"), "/install-manifest.json"));

/// Shared runtime state: the fixed sidecar port, the per-launch IPC token (shared
/// only with the sidecar), the project root, and the live child.
struct AppState {
    port: u16,
    app_version: String,
    ipc_token: String,
    api_token: String,
    root: PathBuf,
    workspaces: PathBuf,
    startup_log: Option<PathBuf>,
    sidecar: Mutex<Option<sidecar_startup::OwnedSidecar>>,
    // What the sidecar prints (sidecar_output.rs): the rotating sidecar.log beside startup.log, the
    // live child's drained output, and the redacted last lines of the latest spawn that never came up.
    sidecar_log: Arc<sidecar_output::SidecarLog>,
    sidecar_output: Mutex<Option<sidecar_output::Capture>>,
    boot_failure_tail: Mutex<Vec<String>>,
    // Is the install whole (install_manifest.rs)? Set by the presence pass before the first spawn and the content pass
    // after it; read by the startup-failure text, the guardian's halt reason and BuildInfo.
    install: Arc<install_manifest::Integrity>,
    keep_awake: Mutex<KeepAwakeState>,
    lifecycle_preferences_path: PathBuf,
    lifecycle_preferences: Mutex<LifecyclePreferences>,
    close_exit_pending: AtomicBool,
    // Has the page answered the last "agents are still working" ask (close_ask.rs)?
    close_ask: close_ask::CloseAsk,
    startup_reveal: window_visibility::StartupReveal,
    // Pauses the crash guardian while an explicit restart/reset owns the child lifecycle.
    recovery_in_progress: AtomicBool,
    // Held while ERASE EVERYTHING runs: a quit waits for it (wait_for_erase).
    erase_hold: erase_all::EraseHold,
    // Flipped true the instant the app starts exiting, so the guardian thread stops
    // respawning the sidecar during an intentional quit.
    shutting_down: AtomicBool,
    // Crash-loop memory for the guardian (see spawn_guardian): consecutive unexpected sidecar exits,
    // the backoff in force, and the HALTED verdict the frontend reads via starnet_sidecar_status.
    guardian: Mutex<GuardianStatus>,
    // WebView2 crash recovery (webview_recovery.rs): true while a dead main window is being
    // destroyed and rebuilt, so the momentary zero-window state is not taken as an app exit.
    webview_rebuilding: AtomicBool,
    webview_recovery: webview_recovery::RecoveryBudget,
    // Set once setup has built the main window. Before that a second launch must not treat the
    // missing window as a dead instance (see webview_recovery::second_launch_action).
    main_window_built: AtomicBool,
    // This instance was started by `starnet` (the terminal) with `--background`: its window starts parked and
    // it runs while the terminal sessions do; their end decides whether it keeps running (terminal_sessions_over,
    // which leaves an open window alone). Cleared once that decision is made, or by a window close with no
    // session left alive.
    launched_for_terminal: AtomicBool,
    // The `starnet` processes it runs for (the one that started it and any that joined), checked by
    // watch_terminal_sessions. Read and changed together with launched_for_terminal, under this lock.
    terminal_pids: Mutex<Vec<u32>>,
    // Its terminal sessions ended and the close decision is under way: a `starnet` arriving now is told so
    // (join_terminal_session) and starts StarNet again once this one has quit. Cleared if it stays resident.
    terminal_closing: AtomicBool,
}

// `starnet` sessions that asked to join before setup had its state to put them in (the single-instance callback
// can run inside the startup-failure dialog's message loop): moved into terminal_pids once the state is managed.
static EARLY_TERMINAL_JOINS: Mutex<Vec<u32>> = Mutex::new(Vec::new());

/// What the guardian knows about the sidecar's exit history. Serialized verbatim to the frontend
/// (STATION DATA UNREACHABLE screen) so a halted crash loop is shown as such, never as a generic
/// "not answering".
#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct GuardianStatus {
    /// true once the guardian gave up respawning (cap reached). Cleared by a user restart.
    halted: bool,
    /// unexpected exits inside the current crash window (reset once a child stays up).
    consecutive_crashes: u32,
    /// the most recent child exit code (None = killed by signal / unknown).
    last_exit_code: Option<i32>,
    /// wall-clock ms of that exit.
    last_exit_at_ms: Option<u64>,
    /// backoff currently in force before the next respawn, in ms (None = no delay pending).
    next_respawn_in_ms: Option<u64>,
    /// one human line: why the guardian is holding off / halted.
    reason: Option<String>,
}

/// After this many unexpected exits inside GUARDIAN_CRASH_WINDOW the guardian stops respawning.
const GUARDIAN_MAX_CONSECUTIVE_CRASHES: u32 = 6;
const GUARDIAN_CRASH_WINDOW: Duration = Duration::from_secs(10 * 60);
const GUARDIAN_MAX_BACKOFF: Duration = Duration::from_secs(30);

/// Exit codes that mean the sidecar CHOSE to stop and expects a clean respawn — never a crash:
/// 0 = graceful shutdown (SIGTERM / gracefulShutdown), 75 = recovery / START FRESH restart request
/// (sidecar/lineage-routes.js handleWorkspaceRecovery + handleWorkspaceStartFresh exit 75 after the ack).
fn sidecar_exit_is_intentional(code: Option<i32>) -> bool {
    matches!(code, Some(0) | Some(75))
}

/// Exponential backoff before the n-th consecutive crash respawn: 1s, 2s, 4s, 8s, 16s, 30s (cap).
fn guardian_backoff(consecutive_crashes: u32) -> Duration {
    let n = consecutive_crashes.max(1) - 1;
    let secs = 1u64
        .checked_shl(n.min(10))
        .unwrap_or(GUARDIAN_MAX_BACKOFF.as_secs());
    Duration::from_secs(secs).min(GUARDIAN_MAX_BACKOFF)
}

#[cfg(test)]
mod guardian_cap_tests {
    use super::*;

    #[test]
    fn backoff_doubles_from_one_second_and_caps_at_thirty() {
        assert_eq!(guardian_backoff(0), Duration::from_secs(1));
        assert_eq!(guardian_backoff(1), Duration::from_secs(1));
        assert_eq!(guardian_backoff(2), Duration::from_secs(2));
        assert_eq!(guardian_backoff(3), Duration::from_secs(4));
        assert_eq!(guardian_backoff(5), Duration::from_secs(16));
        assert_eq!(guardian_backoff(6), GUARDIAN_MAX_BACKOFF);
        assert_eq!(guardian_backoff(40), GUARDIAN_MAX_BACKOFF);
        assert_eq!(guardian_backoff(u32::MAX), GUARDIAN_MAX_BACKOFF);
    }

    #[test]
    fn sidecar_ready_timeout_outlasts_a_slow_boot_under_memory_pressure() {
        // 2026-09-23: healthy boots under memory pressure took 30 s+; the old 25 s timeout killed them.
        assert!(SIDECAR_READY_TIMEOUT >= Duration::from_secs(60));
    }

    #[test]
    fn intentional_exits_never_count_as_crashes() {
        assert!(sidecar_exit_is_intentional(Some(0)));
        assert!(sidecar_exit_is_intentional(Some(75)));
        assert!(!sidecar_exit_is_intentional(Some(1)));
        assert!(!sidecar_exit_is_intentional(Some(73)));
        assert!(!sidecar_exit_is_intentional(Some(74)));
        assert!(!sidecar_exit_is_intentional(None));
    }

    #[test]
    fn cap_is_reached_on_the_sixth_crash_inside_the_window() {
        let mut count = 0u32;
        let mut halted = false;
        for _ in 0..GUARDIAN_MAX_CONSECUTIVE_CRASHES {
            count = count.saturating_add(1);
            if count >= GUARDIAN_MAX_CONSECUTIVE_CRASHES {
                halted = true;
            }
        }
        assert!(halted);
        assert_eq!(count, 6);
        assert!(GUARDIAN_CRASH_WINDOW >= Duration::from_secs(60));
    }

    #[test]
    fn guardian_status_serializes_camel_case_for_the_frontend() {
        let g = GuardianStatus {
            halted: true,
            consecutive_crashes: 6,
            last_exit_code: Some(73),
            last_exit_at_ms: Some(1),
            next_respawn_in_ms: None,
            reason: Some("crash-loop".to_string()),
        };
        let json = serde_json::to_string(&g).expect("serializes");
        assert!(json.contains("\"halted\":true"));
        assert!(json.contains("\"consecutiveCrashes\":6"));
        assert!(json.contains("\"lastExitCode\":73"));
        assert!(json.contains("\"reason\":\"crash-loop\""));
    }
}

/// Serializes user-driven recovery commands and keeps the guardian paused until every return path
/// (including errors) has finished. Tauri commands may run concurrently, so a plain load/store can
/// let Restart and Start Fresh kill/spawn/move the same station at the same time.
struct RecoveryOperation<'a> {
    flag: &'a AtomicBool,
}

impl Drop for RecoveryOperation<'_> {
    fn drop(&mut self) {
        self.flag.store(false, Ordering::SeqCst);
    }
}

fn begin_recovery(state: &AppState) -> Result<RecoveryOperation<'_>, String> {
    state
        .recovery_in_progress
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .map_err(|_| "another station recovery is already running".to_string())?;
    Ok(RecoveryOperation {
        flag: &state.recovery_in_progress,
    })
}

#[cfg(unix)]
fn terminate_sidecar_child(child: &mut Child) {
    unsafe extern "C" {
        fn kill(pid: i32, signal: i32) -> i32;
    }

    const SIGTERM: i32 = 15;
    let _ = unsafe { kill(child.id() as i32, SIGTERM) };
    let deadline = Instant::now() + Duration::from_secs(4);
    while Instant::now() < deadline {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let _ = child.kill();
    let _ = child.wait();
}

#[cfg(not(unix))]
fn terminate_sidecar_child(child: &mut Child) {
    let _ = child.kill();
    let _ = child.wait();
}

impl AppState {
    /// Stop the sidecar NOW, without asking it first (a cancelled start, a window that never came up, app teardown):
    /// the one stop routine, stop_station, without its graceful ask. A hard kill of the shell (`taskkill /F`, crash,
    /// End Task, power loss) runs none of this; on Windows the station's kill-on-close job (process_job.rs) ends the
    /// tree with the shell, everywhere the sidecar's parent watch (sidecar/parent-watch.js) shuts it down, and
    /// `reap_orphan_sidecars` at the next boot is the backstop for a sidecar too wedged to notice.
    fn kill_sidecar(&self) {
        stop_station(self, StopHow::Now, "stopped without asking");
    }
}

struct PendingUpdate(Mutex<Option<Update>>);

/// Lane 4D: the parsed result of a GET /api/lifecycle/armed poll — the sidecar's truthful account of whether
/// any background work (armed routines, connected channels, an armed night-shift) requires the process to keep
/// running after the window closes. `reasons` are short human strings the tray shows verbatim.
struct LifecycleArmed {
    armed: bool,
    reasons: Vec<String>,
    /// How many agents have a run in flight. Never a reason to stay: a close that would end them asks first (close_ask.rs).
    working: u64,
}

/// Handles to the mutable tray menu items so the background poll thread can keep the tray honest (the status
/// line + tooltip must reflect REAL armed state, never a stale or optimistic claim).
struct TrayHandles {
    status: tauri::menu::MenuItem<tauri::Wry>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AutostartStatus {
    desktop: bool,
    enabled: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct KeepAwakeStatus {
    desktop: bool,
    supported: bool,
    enabled: bool,
    message: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProviderKeyStatus {
    provider: String,
    configured: bool,
    alternate_count: usize,
}

#[cfg(windows)]
struct KeepAwakeHandle {
    handle: windows_sys::Win32::Foundation::HANDLE,
    _reason: Vec<u16>,
}

#[cfg(windows)]
unsafe impl Send for KeepAwakeHandle {}

#[cfg(windows)]
impl KeepAwakeHandle {
    fn create() -> Result<Self, String> {
        use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, INVALID_HANDLE_VALUE};
        use windows_sys::Win32::System::Power::{
            PowerCreateRequest, PowerRequestSystemRequired, PowerSetRequest,
        };
        use windows_sys::Win32::System::Threading::{
            POWER_REQUEST_CONTEXT_SIMPLE_STRING, REASON_CONTEXT, REASON_CONTEXT_0,
        };

        let mut reason: Vec<u16> =
            "StarNet scheduled tasks are allowed to run while the app is open"
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
        let context = REASON_CONTEXT {
            Version: 0,
            Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING,
            Reason: REASON_CONTEXT_0 {
                SimpleReasonString: reason.as_mut_ptr(),
            },
        };
        let handle = unsafe { PowerCreateRequest(&context) };
        if handle.is_null() || handle == INVALID_HANDLE_VALUE {
            let code = unsafe { GetLastError() };
            return Err(format!(
                "PowerCreateRequest failed with Windows error {code}"
            ));
        }
        if unsafe { PowerSetRequest(handle, PowerRequestSystemRequired) } == 0 {
            let code = unsafe { GetLastError() };
            unsafe {
                CloseHandle(handle);
            }
            return Err(format!("PowerSetRequest failed with Windows error {code}"));
        }
        Ok(Self {
            handle,
            _reason: reason,
        })
    }
}

#[cfg(windows)]
impl Drop for KeepAwakeHandle {
    fn drop(&mut self) {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::Power::{PowerClearRequest, PowerRequestSystemRequired};

        unsafe {
            let _ = PowerClearRequest(self.handle, PowerRequestSystemRequired);
            let _ = CloseHandle(self.handle);
        }
    }
}

#[cfg(windows)]
struct KeepAwakeState {
    request: Option<KeepAwakeHandle>,
}

#[cfg(windows)]
impl KeepAwakeState {
    fn new() -> Self {
        Self { request: None }
    }

    fn status(&self) -> KeepAwakeStatus {
        KeepAwakeStatus {
            desktop: true,
            supported: true,
            enabled: self.request.is_some(),
            message: None,
        }
    }

    fn set_enabled(&mut self, enabled: bool) -> Result<KeepAwakeStatus, String> {
        if enabled && self.request.is_none() {
            self.request = Some(KeepAwakeHandle::create()?);
        } else if !enabled {
            self.request = None;
        }
        Ok(self.status())
    }
}

#[cfg(not(windows))]
struct KeepAwakeState;

#[cfg(not(windows))]
impl KeepAwakeState {
    fn new() -> Self {
        Self
    }

    fn status(&self) -> KeepAwakeStatus {
        KeepAwakeStatus {
            desktop: true,
            supported: false,
            enabled: false,
            message: Some(
                "Keep Computer Awake is currently supported on Windows desktop builds.".to_string(),
            ),
        }
    }

    fn set_enabled(&mut self, _enabled: bool) -> Result<KeepAwakeStatus, String> {
        Ok(self.status())
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateStatus {
    desktop: bool,
    current_version: String,
    target: Option<String>,
    pending: Option<UpdateMetadata>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateCheck {
    available: bool,
    checked_at: u64,
    update: Option<UpdateMetadata>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateMetadata {
    version: String,
    current_version: String,
    date: Option<String>,
    body: Option<String>,
    target: String,
    critical: bool,
}

#[derive(Clone, Serialize)]
#[serde(tag = "event", content = "data")]
enum UpdateInstallEvent {
    #[serde(rename_all = "camelCase")]
    Started {
        content_length: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    Progress {
        chunk_length: usize,
    },
    Finished,
    Installing,
}

fn update_metadata(update: &Update) -> UpdateMetadata {
    UpdateMetadata {
        version: update.version.clone(),
        current_version: update.current_version.clone(),
        date: update.date.map(|d| d.to_string()),
        body: update.body.clone(),
        target: update.target.clone(),
        critical: update
            .raw_json
            .get("critical")
            .and_then(|value| value.as_bool())
            .unwrap_or(false),
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

impl Drop for AppState {
    fn drop(&mut self) {
        self.kill_sidecar();
    }
}

fn startup_log_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|dir| {
        let _ = std::fs::create_dir_all(&dir);
        dir.join("startup.log")
    })
}

fn lifecycle_preferences_path(app: &tauri::AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| {
            workspace_path(app)
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_else(|| PathBuf::from("."))
        })
        .join("lifecycle.json")
}

fn workspace_path(app: &tauri::AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .map(|dir| strip_verbatim(&dir).join("workspaces"))
        .unwrap_or_else(|_| {
            let base = std::env::var_os("LOCALAPPDATA")
                .or_else(|| std::env::var_os("APPDATA"))
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("."));
            base.join("ai.skynet.harness").join("workspaces")
        })
}


fn log_startup(path: &Option<PathBuf>, message: impl AsRef<str>) {
    let Some(path) = path else {
        return;
    };
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        use std::io::Write;
        let _ = writeln!(file, "{}", message.as_ref());
    }
}

// ---- WebView2 stale-cache purge on packaged-build change ---------------------------------
//
// The desktop webview loads the frontend COMPILED INTO the exe (tauri.localhost). WebView2
// caches those assets (Cache / `Code Cache/js`) and never revalidates. After an exe swap, V8
// can run OLD bytecode against NEW data — the 2026-07-06 incident (agents vanished from the
// world sim, COMMS fell back to the overseer). A version-only marker is insufficient: release
// candidates are routinely rebuilt and reinstalled under the same semver, which left the old
// voice controller running after the fixed 0.8.0 installer was installed. Key the marker to the
// exact executable bytes and purge on every packaged-build change while PRESERVING user state
// (Local Storage holds the world save under `starnet.save`).

/// Pure decision: given the previously-recorded marker (if any) and the running build identity,
/// should we purge the stale webview caches? Purge on first run (no marker) or on any change.
/// Kept side-effect-free so it can be unit-tested without touching the filesystem.
fn should_purge_webview_cache(last_marker: Option<&str>, current_build: &str) -> bool {
    match last_marker {
        Some(prev) => prev.trim() != current_build.trim(),
        None => true,
    }
}

/// Stable marker payload for the exact packaged executable. The runtime SHA is the authority:
/// unlike semver or the Git tree it changes for a same-version rebuild and covers generated bundle
/// inputs. If hashing the executable fails, fall back to the strongest compile-time source identity.
fn webview_build_identity(current_version: &str) -> String {
    let (executable_sha, executable_size) = runtime_executable_identity();
    let artifact = if !executable_sha.is_empty() && executable_size > 0 {
        format!("exe:{executable_sha}:{executable_size}")
    } else {
        format!(
            "source:{}:{}:{}",
            env!("STARNET_BUILD_SHA"),
            env!("STARNET_BUILD_TREE"),
            env!("STARNET_BUILD_DESCRIBE")
        )
    };
    format!("{}|{}", current_version.trim(), artifact)
}

/// Marker file recording the exact build that last ran. The legacy filename is retained so
/// existing version-only markers differ and force the required one-time migration purge.
fn last_run_version_marker(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|dir| {
        let _ = std::fs::create_dir_all(&dir);
        dir.join("last-run-version")
    })
}

/// Resolve the EBWebView user-data directory the webview will actually use. Honors the
/// WEBVIEW2_USER_DATA_FOLDER override; otherwise the Tauri/WebView2 default of
/// `%LOCALAPPDATA%\<identifier>\EBWebView`.
#[cfg(windows)]
fn webview2_user_data_dir(identifier: &str) -> Option<PathBuf> {
    if let Some(override_dir) = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER") {
        let p = PathBuf::from(override_dir);
        if !p.as_os_str().is_empty() {
            return Some(p);
        }
    }
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .map(|base| base.join(identifier).join("EBWebView"))
}

/// Compiled/GPU cache subdirs under `EBWebView\Default` that are safe to delete on version
/// change. Deliberately EXCLUDES Local Storage / Session Storage / IndexedDB / Cookies —
/// those hold the user's world save and must be byte-preserved.
#[cfg(windows)]
const WEBVIEW2_STALE_CACHE_DIRS: [&str; 5] = [
    "Cache",
    "Code Cache",
    "GPUCache",
    "DawnGraphiteCache",
    "DawnWebGPUCache",
];

/// Delete the stale compiled/GPU caches under `<user_data>\Default`. Fails soft: a locked
/// or missing dir is logged and skipped, never fatal to boot. Returns the dirs actually
/// removed (for logging/telemetry).
#[cfg(windows)]
fn purge_webview2_caches(user_data_dir: &Path, startup_log: &Option<PathBuf>) -> Vec<String> {
    let default_dir = user_data_dir.join("Default");
    let mut removed = Vec::new();
    for name in WEBVIEW2_STALE_CACHE_DIRS {
        let target = default_dir.join(name);
        if !target.exists() {
            continue;
        }
        match std::fs::remove_dir_all(&target) {
            Ok(()) => {
                removed.push(name.to_string());
                log_startup(
                    startup_log,
                    format!("webview-cache-purge: removed {}", target.display()),
                );
            }
            Err(e) => {
                // App likely running / files locked — never crash boot, just record it.
                log_startup(
                    startup_log,
                    format!(
                        "webview-cache-purge: SKIP {} (soft-fail: {e})",
                        target.display()
                    ),
                );
            }
        }
    }
    removed
}

/// Top-level orchestration: compare the exact running build to the stored marker; on first run
/// or any build change, purge the stale webview caches (Windows/WebView2 today; other platforms
/// hook in later), then record the new marker. Platform-neutral marker logic so a future
/// mac/linux (WebKit) purge can reuse the same decision path.
fn purge_stale_webview_cache_on_build_change(
    app: &tauri::AppHandle,
    identifier: &str,
    current_version: &str,
    startup_log: &Option<PathBuf>,
) {
    let marker_path = last_run_version_marker(app);
    let last = marker_path.as_ref().and_then(|p| std::fs::read_to_string(p).ok());
    let last_trimmed = last.as_ref().map(|s| s.trim());
    let stat_now = desktop_assets::exe_stat_fingerprint();
    if desktop_assets::warm_exe_meta_matches(marker_path.as_ref(), current_version, stat_now.as_deref(), last_trimmed) {
        return;
    }

    let current_build = webview_build_identity(current_version);
    if !should_purge_webview_cache(last_trimmed, &current_build) {
        desktop_assets::write_warm_exe_meta(marker_path.as_ref(), current_version, stat_now.as_deref(), &current_build);
        return;
    }

    log_startup(
        startup_log,
        format!("webview-cache-purge: packaged-build change {:?} -> {} — purging stale caches (preserving Local Storage/IndexedDB/cookies)", last_trimmed, current_build),
    );

    #[cfg(windows)]
    match webview2_user_data_dir(identifier) {
        Some(user_data_dir) => {
            let removed = purge_webview2_caches(&user_data_dir, startup_log);
            log_startup(
                startup_log,
                format!("webview-cache-purge: done ({} of {} cache dir(s) removed) under {}", removed.len(), WEBVIEW2_STALE_CACHE_DIRS.len(), user_data_dir.join("Default").display()),
            );
        }
        None => log_startup(startup_log, "webview-cache-purge: could not resolve EBWebView user-data dir — skipped"),
    }
    #[cfg(not(windows))]
    {
        let _ = identifier;
        log_startup(startup_log, "webview-cache-purge: non-Windows platform — no cache purge wired yet");
    }

    // Record the new marker LAST, so a crash mid-purge re-triggers a purge next boot rather
    // than leaving stale caches behind a satisfied marker.
    if let Some(path) = marker_path {
        if let Err(e) = std::fs::write(&path, &current_build) {
            log_startup(startup_log, format!("webview-cache-purge: failed to write marker {} ({e})", path.display()));
        } else {
            desktop_assets::write_warm_exe_meta(Some(&path), current_version, stat_now.as_deref(), &current_build);
        }
    }
}

// ---- sidecar ----

/// Reserve an unused loopback port, then release it so the sidecar can bind it.
fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map(|addr| addr.port())
        .expect("could not reserve a local port for the sidecar")
}

/// The CSP source for the sidecar in tauri.conf.json. The port is picked at runtime, so the
/// config can only say "any 127.0.0.1 port"; `pin_csp_to_sidecar_port` narrows it to the one
/// port this launch's sidecar owns before the app is built (Tauri 2 reads the CSP from the
/// runtime `Config` on every asset response, so `Context::config_mut` is honoured).
const CSP_ANY_LOOPBACK_PORT: &str = "http://127.0.0.1:*";

/// Replace every `http://127.0.0.1:*` source with `http://127.0.0.1:<port>` — connect-src (the
/// fetch bridge + SSE), script-src (BootGuard loads specialties.js from the sidecar), img-src,
/// media-src and frame-src (plugin windows: a sandboxed /plugin-ui/ page served by the sidecar).
/// Any other local service stays unreachable from the webview.
fn pin_csp_to_sidecar_port(csp: &str, port: u16) -> String {
    csp.replace(CSP_ANY_LOOPBACK_PORT, &format!("http://127.0.0.1:{port}"))
}

/// Apply `pin_csp_to_sidecar_port` to whichever CSP form the config carries.
fn pin_config_csp(csp: &mut Option<tauri::utils::config::Csp>, port: u16) {
    use tauri::utils::config::{Csp, CspDirectiveSources};
    match csp {
        Some(Csp::Policy(policy)) => *policy = pin_csp_to_sidecar_port(policy, port),
        Some(Csp::DirectiveMap(map)) => {
            for sources in map.values_mut() {
                match sources {
                    CspDirectiveSources::Inline(s) => *s = pin_csp_to_sidecar_port(s, port),
                    CspDirectiveSources::List(list) => {
                        for s in list.iter_mut() {
                            *s = pin_csp_to_sidecar_port(s, port);
                        }
                    }
                }
            }
        }
        None => {}
    }
}

/// A URL handed to the OS browser must never carry the per-launch master API token: the OS
/// browser keeps it in history, sync and crash reports. The frontend opens files and workshop
/// tools with short-lived scoped tickets (app/apiticket.js); this is the host-side floor.
fn url_carries_api_token(url: &str, api_token: &str) -> bool {
    !api_token.is_empty() && url.contains(api_token)
}





fn main() {
    // `--starnet-breakaway <spec>`: the station opening an app for the person outside its job (process_job.rs). Runs
    // that one program and exits — before Tauri, the single-instance check or anything else of the app starts.
    if let Some(code) = process_job::breakaway_main() {
        std::process::exit(code);
    }
    // `--starnet-verify-install [--root DIR] [--out FILE]`: the install manifest's verdict over this exe's install,
    // headless, for the CI installed proofs and support (install_manifest.rs). Exits 0 verified, 3 damaged, 4 not
    // checked, before Tauri or the single-instance check start.
    if let Some(code) = install_manifest::verify_install_main(std::env::args_os(), INSTALL_MANIFEST) {
        std::process::exit(code);
    }
    let mut context = tauri::generate_context!();
    context.assets = Box::new(desktop_assets::DesktopAssets::new(context.assets));
    // Pick the sidecar port BEFORE the app is built so the webview CSP can name exactly that
    // port (tauri.conf.json can only say 127.0.0.1:*). A second instance also reaches this line
    // but exits through the single-instance plugin before any sidecar is spawned.
    let sidecar_port = free_port();
    pin_config_csp(&mut context.config_mut().app.security.csp, sidecar_port);
    tauri::Builder::default()
        // A second launch should focus the running window, not spin up a 2nd sidecar. Registered FIRST per
        // Tauri guidance (n1): single-instance must run before other plugins so a second process bails early.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            // The terminal's own launch never reveals the window: `--background` is a `starnet` session attaching to
            // the station that is already running (terminal_session.rs).
            if let terminal_session::TerminalLaunch::Background { pid } = terminal_session::parse(argv.iter()) {
                join_terminal_session(app, pid);
                return;
            }
            // a person opening StarNet: revealed as always. The terminal sessions it runs for stay tracked — their end
            // never closes a window that is open, and a close while one is alive waits for it (terminal_sessions_live)
            let win = app.get_webview_window("main");
            // No managed state yet = setup is still booting the sidecar: this instance is starting.
            let (built, rebuilding) = app
                .try_state::<AppState>()
                .map(|state| {
                    (
                        state.main_window_built.load(Ordering::SeqCst),
                        state.webview_rebuilding.load(Ordering::SeqCst),
                    )
                })
                .unwrap_or((false, false));
            let action = webview_recovery::second_launch_action(win.is_some(), built, rebuilding);
            if let Some(win) = win {
                let _ = win.show(); // the window may be hidden in the tray — a relaunch should reveal it
                let _ = win.unminimize();
                set_webview_on_screen(&win, true);
                let _ = win.set_focus();
            } else if action == webview_recovery::SecondLaunch::Wait {
                // Starting up (a slow boot under memory pressure) or rebuilding after a WebView2
                // crash: NOT a zombie. Quitting here killed a still-booting StarNet on 2026-09-23.
                log_startup(
                    &startup_log_path(app),
                    "second-launch: main window not built yet (starting or rebuilding); leaving this instance running",
                );
            } else {
                // No `main` window means this resident instance can never be revealed again (every
                // reveal path addresses that window). Get out of the way — drain on a worker thread
                // (network on the event loop is forbidden) and exit, so the user's next launch
                // boots a fresh instance instead of signalling a zombie forever.
                let app2 = app.clone();
                std::thread::spawn(move || {
                    if let Some(state) = app2.try_state::<AppState>() {
                        log_startup(
                            &state.startup_log,
                            "second-launch: main window missing — exiting unrevealable resident instance",
                        );
                        drain_and_kill_sidecar(state.inner());
                    }
                    app2.exit(0);
                });
            }
        }))
        // Lane 4D: launch-at-login (opt-in, default OFF). macOS uses a LaunchAgent; Windows a Run key; Linux an
        // autostart .desktop. Registered here so the ManagerExt API is available; the toggle lives in Settings.
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        // Host-gesture gate: native confirm dialogs for the OS-launch commands. Rust-side only —
        // the webview gets no dialog capability; the prompt is minted and answered at the host.
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // #181: macOS web content process stops are logged, budgeted and resumed (on_web_content_terminated)
        .with_web_content_recovery()
        .invoke_handler(tauri::generate_handler![
            commands_keys::harness_store_key,
            commands_keys::harness_store_provider_key,
            commands_keys::harness_store_provider_key_pool,
            commands_keys::harness_has_key,
            commands_keys::harness_has_provider_key,
            commands_keys::harness_provider_key_status,
            commands_keys::harness_clear_key,
            commands_keys::harness_store_channel_token,
            commands_keys::harness_has_channel_token,
            commands_keys::harness_adopt_credits_token,
            commands_keys::harness_has_credits_token,
            commands_keys::harness_clear_credits_token,
            commands_artifacts::starnet_open_artifact,
            commands_artifacts::starnet_reveal_path,
            commands_artifacts::starnet_desk_confirm,
            commands_lifecycle::open_external_url,
            commands_lifecycle::starnet_toggle_fullscreen,
            commands_lifecycle::starnet_set_keep_awake,
            commands_lifecycle::starnet_keep_awake_status,
            commands_lifecycle::starnet_update_status,
            commands_lifecycle::starnet_update_check,
            commands_lifecycle::starnet_update_install,
            commands_lifecycle::starnet_build_info,
            commands_lifecycle::starnet_autostart_status,
            commands_lifecycle::starnet_set_autostart,
            commands_lifecycle::starnet_lifecycle_status,
            commands_lifecycle::starnet_close_asked,
            commands_lifecycle::starnet_sidecar_status,
            commands_lifecycle::starnet_boot_report,
            commands_lifecycle::starnet_start_report,
            commands_lifecycle::starnet_restart_sidecar,
            commands_lifecycle::starnet_start_fresh,
            commands_lifecycle::starnet_erase_everything,
            commands_lifecycle::starnet_set_start_minimized,
            commands_lifecycle::starnet_set_close_to_tray,
            hud_mode::starnet_hud_status,
            hud_mode::starnet_hud_set,
            hud_mode::starnet_hud_pin,
            hud_mode::starnet_hud_fold
        ])
        .setup(move |app| {
            // Started by `starnet` (bin/starnet.js) with the app closed: the window stays parked and this StarNet runs
            // for that terminal session (terminal_session.rs, watch_terminal_sessions). A terminal that has already
            // exited (the relaunch after an in-app update keeps the old arguments) makes this a person's launch.
            let parsed_launch = terminal_session::parse(std::env::args());
            let terminal_pid = match terminal_session::at_startup(parsed_launch, terminal_session::terminal_running) {
                terminal_session::TerminalLaunch::Background { pid } => Some(pid),
                terminal_session::TerminalLaunch::Person => None,
            };
            let launched_for_terminal = terminal_pid.is_some();
            let root = project_root(app.handle());
            let port = sidecar_port; // the port the CSP was pinned to in main()
            let ipc_token = uuid::Uuid::new_v4().to_string();
            // per-launch API token: shared with the sidecar via env (it reads SKYNET_API_TOKEN) AND injected
            // into the bundled webview below, so the desktop UI never has to fetch the token over an open route.
            let api_token = uuid::Uuid::new_v4().to_string();
            let startup_log = startup_log_path(app.handle());
            if let (terminal_session::TerminalLaunch::Background { pid }, None) = (parsed_launch, terminal_pid) {
                log_startup(&startup_log, format!("startup: terminal pid={pid} has already exited (a relaunch after an update keeps the old arguments); opening as a person's launch"));
            }
            let workspaces = workspace_path(app.handle());
            let lifecycle_preferences_path = lifecycle_preferences_path(app.handle());
            let lifecycle_preferences = load_lifecycle_preferences(&lifecycle_preferences_path);
            // started for the terminal: parked like start-minimized, for this launch only (the stored choice is untouched)
            let start_minimized = lifecycle_preferences.start_minimized || launched_for_terminal;
            let migrated_workspaces = migrate_workspace_data(
                &workspaces,
                &legacy_workspace_paths(&root, &workspaces),
                &startup_log,
            );
            log_startup(
                &startup_log,
                format!(
                    "startup exe={:?} resource_dir={:?} root={} workspaces={} migrated_from={:?} port={} start_minimized={} close_to_tray={}",
                    std::env::current_exe(),
                    app.path().resource_dir(),
                    root.display(),
                    workspaces.display(),
                    migrated_workspaces,
                    port,
                    lifecycle_preferences.start_minimized,
                    lifecycle_preferences.close_to_tray
                ),
            );
            if let Some(pid) = terminal_pid {
                log_startup(
                    &startup_log,
                    format!("startup: started by starnet (--background, terminal pid {pid}) — the station runs with the app's keys; the window stays parked until someone opens StarNet"),
                );
            }
            // One-time: lift any plaintext channel bot tokens into the keychain and strip them from the file,
            // BEFORE spawning the sidecar so the injected SKYNET_<ID>_TOKEN env reflects the migrated tokens.
            migrate_channel_tokens_from_plaintext(&workspaces);
            // Same one-time sweep for the cloud device token — this is what upgrades an already
            // linked station from a plaintext token to a keychain one, with no user action.
            migrate_credits_token_from_plaintext(&workspaces);
            let sidecar_log = Arc::new(sidecar_output::SidecarLog::beside(&startup_log));
            let state = AppState {
                port,
                app_version: app.package_info().version.to_string(),
                ipc_token,
                api_token: api_token.clone(),
                root,
                workspaces,
                startup_log,
                sidecar: Mutex::new(None),
                sidecar_log,
                sidecar_output: Mutex::new(None),
                boot_failure_tail: Mutex::new(Vec::new()),
                install: Arc::new(install_manifest::Integrity::new()),
                keep_awake: Mutex::new(KeepAwakeState::new()),
                lifecycle_preferences_path,
                lifecycle_preferences: Mutex::new(lifecycle_preferences),
                close_exit_pending: AtomicBool::new(false),
                close_ask: close_ask::CloseAsk::default(),
                startup_reveal: window_visibility::StartupReveal::new(start_minimized),
                recovery_in_progress: AtomicBool::new(false),
                erase_hold: erase_all::EraseHold::default(),
                shutting_down: AtomicBool::new(false),
                guardian: Mutex::new(GuardianStatus::default()),
                webview_rebuilding: AtomicBool::new(false),
                webview_recovery: webview_recovery::RecoveryBudget::default(),
                main_window_built: AtomicBool::new(false),
                launched_for_terminal: AtomicBool::new(launched_for_terminal),
                terminal_pids: Mutex::new(terminal_pid.filter(|pid| *pid > 0).into_iter().collect()),
                terminal_closing: AtomicBool::new(false),
            };
            // Before spawning OUR sidecar: terminate any orphan sidecars left behind by a
            // hard-killed previous shell (Drop/ExitRequested never ran there). Multiple live
            // sidecars on one WORKSPACES dir violate the one-sidecar invariant and burn each
            // other's rotating Codex OAuth refresh tokens. Scoped strictly to ORPHANS whose image
            // path IS our bundled node runtime — never the `starnet` terminal that started this
            // StarNet (it runs on that same node), nor anything with a live parent; fail-open,
            // never blocks startup.
            let keep = state
                .terminal_pids
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .clone();
            reap_orphan_sidecars(&node_binary(&state.root), &keep, &state.startup_log);
            // A damaged install names its file before the engine starts (install_manifest.rs): stat every file the
            // bundle shipped, bounded, never holding up the spawn. Release builds only.
            for line in install_manifest::startup_presence(&state.install, INSTALL_MANIFEST, cfg!(debug_assertions)) {
                log_startup(&state.startup_log, line);
            }
            app.manage(state);
            app.manage(PendingUpdate(Mutex::new(None)));
            app.manage(hud_mode::HudState::default());

            // LAUNCH OVERLAP (2026-11-30): the engine boots on its own thread while this one builds the window, so
            // the page's 284 scripts load during the engine's boot instead of after it (a launch used to be engine
            // ~2.3 s warm / 22 s cold, THEN the window, THEN the page). The page holds every engine call until the
            // engine answers (webview_init_script). The guardian and the tray poller start once it is up.
            start_engine_beside_window(app.handle().clone(), launched_for_terminal);
            // `starnet` sessions that asked to join while setup was still starting are tracked now, like the one that
            // started this StarNet (review 0.14.1, F6)
            let watch_terminals = {
                let st = app.state::<AppState>();
                let early = std::mem::take(
                    &mut *EARLY_TERMINAL_JOINS
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner()),
                );
                let mut pids = st
                    .terminal_pids
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                if st.launched_for_terminal.load(Ordering::SeqCst) && !early.is_empty() {
                    for pid in &early {
                        if !pids.contains(pid) {
                            pids.push(*pid);
                        }
                    }
                    log_startup(
                        &st.startup_log,
                        format!(
                            "terminal: starnet session(s) {early:?} that asked while StarNet was starting are tracked now"
                        ),
                    );
                }
                st.launched_for_terminal.load(Ordering::SeqCst) && !pids.is_empty()
            };
            // Started for a terminal session: StarNet runs while it does (a launch that named no pid stays parked
            // until someone opens it or quits it from the tray).
            if watch_terminals {
                watch_terminal_sessions(app.handle().clone());
            }

            // ---- Lane 4D: tray supervisor ----
            // The tray is the visible owner of the background-lifecycle contract. Open reveals the window; the
            // status line reflects REAL armed work (kept honest by spawn_tray_updater); Pause Automation fires
            // the E-STOP (reaches background work even with the window closed); Quit drains + kills the sidecar
            // and exits. Built here so it exists before the window, so a close-to-tray has somewhere to live.
            {
                let open_item = MenuItem::with_id(app, "lifecycle_open", "Open StarNet", true, None::<&str>)?;
                let hud_item = MenuItem::with_id(app, "lifecycle_hud", "HUD Mode", true, None::<&str>)?;
                let status_item = MenuItem::with_id(
                    app,
                    "lifecycle_status",
                    // Non-committal until the FIRST real poll lands (spawn_tray_updater polls immediately) —
                    // the tray must never assert an armed/idle claim it hasn't read from the sidecar (m2).
                    "Background: checking…",
                    false, // a non-clickable live status line, not an action
                    None::<&str>,
                )?;
                let pause_item = MenuItem::with_id(app, "lifecycle_pause", "Pause Automation (E-STOP)", true, None::<&str>)?;
                let quit_item = MenuItem::with_id(app, "lifecycle_quit", "Quit StarNet", true, None::<&str>)?;
                let sep = PredefinedMenuItem::separator(app)?;
                let menu = Menu::with_items(app, &[&open_item, &hud_item, &status_item, &sep, &pause_item, &quit_item])?;
                let mut tray_builder = TrayIconBuilder::with_id("starnet-tray")
                    .tooltip("StarNet")
                    .menu(&menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| on_tray_menu(app, event.id.as_ref()))
                    .on_tray_icon_event(|tray, event| {
                        // A left click on the tray icon reveals the window (the expected "bring it back" gesture).
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            show_main_window(tray.app_handle());
                        }
                    });
                if let Some(icon) = app.default_window_icon().cloned() {
                    tray_builder = tray_builder.icon(icon);
                }
                tray_builder.build(app)?;
                app.manage(TrayHandles { status: status_item });
                // The tray poller (spawn_tray_updater) starts once the engine is up (start_engine_beside_window):
                // until then the menu keeps its non-committal "checking…" line.
            }

            // Purge stale WebView2 compiled/GPU caches when the packaged build changed, BEFORE the
            // webview window is created — otherwise V8 can run old bytecode against new data
            // (see docs/archive/2026-07/UPDATE_STATE_SAFETY_AUDIT_2026-07-06.md P0.1). Fails soft; never blocks boot.
            {
                let handle = app.handle();
                let identifier = handle.config().identifier.clone();
                let current_version = handle.package_info().version.to_string();
                let log = startup_log_path(handle);
                purge_stale_webview_cache_on_build_change(
                    handle,
                    &identifier,
                    &current_version,
                    &log,
                );
            }

            log_startup(&startup_log_path(app.handle()), "webview-startup: constructing main window");
            // Run outside the UI thread: WebView2 creation itself may stall. A normal
            // load, an explicit close, or start-minimized suppresses this one-shot notice.
            let startup_watch = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(45));
                if let Some(state) = startup_watch.try_state::<AppState>() {
                    if !state.shutting_down.load(Ordering::SeqCst) && state.startup_reveal.is_pending() {
                        report_window_startup_failure(&startup_watch, &state.startup_log, "The window did not finish loading within 45 seconds.", || {});
                    }
                }
            });
            if let Err(error) = build_main_window(app.handle(), None) {
                if let Some(state) = app.try_state::<AppState>() {
                    state.startup_reveal.cancel();
                    state.shutting_down.store(true, Ordering::SeqCst);
                    state.kill_sidecar();
                }
                // Never return the Err: Tauri panics on a setup Err and release builds abort
                // (0xC0000409). The sidecar is already stopped; tell the user, then exit(1).
                // Windows blocks in the native box, then exits. Elsewhere the notice is
                // non-blocking, so setup returns Ok and the process exits when it is dismissed.
                let _ = app.remove_tray_by_id("starnet-tray");
                report_window_startup_failure(
                    app.handle(),
                    &startup_log_path(app.handle()),
                    &error.to_string(),
                    || std::process::exit(1),
                );
                return Ok(());
            }
            app.state::<AppState>()
                .main_window_built
                .store(true, Ordering::SeqCst);

            Ok(())
        })
        .build(context)
        .expect("failed to build the StarNet desktop shell")
        .run(|app, event| {
            // macOS, NOT built or tested here: opening a running StarNet from the Dock or Finder arrives as
            // RunEvent::Reopen, not as a second launch, so a window parked by `starnet` (or by close-to-tray /
            // start-minimized) stays hidden until the menu-bar icon's Open StarNet. A Reopen arm that calls
            // show_main_window would let the Dock reveal it — owed, with a Mac to prove it on (review 0.14.1, F8).
            if let RunEvent::ExitRequested { api, code, .. } = event {
                // WebView2 crash recovery destroys the dead main window before building its
                // replacement; that momentary zero-window state is not a request to quit.
                if code.is_none()
                    && app
                        .try_state::<AppState>()
                        .is_some_and(|state| state.webview_rebuilding.load(Ordering::SeqCst))
                {
                    api.prevent_exit();
                    return;
                }
                // Window close and event-loop exit are separate decisions in Tauri. Hold only the exit paired
                // with our main window's CloseRequested event while its worker decides from the explicit
                // preference / armed-work proof. A second-instance process has no pending close, while the
                // worker's full-quit branch (and Tray Quit / updater) calls app.exit(0) with Some(0).
                let close_exit_pending = code.is_none()
                    && app
                        .try_state::<AppState>()
                        .map(|state| state.close_exit_pending.swap(false, Ordering::SeqCst))
                        .unwrap_or(false);
                if close_exit_pending {
                    api.prevent_exit();
                    return;
                }
                if let Some(state) = app.try_state::<AppState>() {
                    // Stop the guardian from respawning before we stop the child.
                    state.shutting_down.store(true, Ordering::SeqCst);
                    stop_sidecar_gracefully(state.inner());
                }
            }
        });
}
