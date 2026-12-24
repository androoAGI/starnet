//! Sidecar process supervision, orphan reaping, crash guardian, and terminal session coordination (Wave 6A).
use super::*;

/// Node.js can't use a Windows `\\?\` verbatim path as its main module or cwd, so
/// normalize it back to a plain `C:\...` path.
pub(crate) fn strip_verbatim(p: &Path) -> PathBuf {
    let s = p.to_string_lossy();
    match s.strip_prefix(r"\\?\") {
        Some(rest) => PathBuf::from(rest),
        None => p.to_path_buf(),
    }
}

/// Directory holding `sidecar/index.js` (+ `frontend/`, `shared/`). Dev = live
/// worktree one level up; release = bundled resource dir.
pub(crate) fn project_root(app: &tauri::AppHandle) -> PathBuf {
    let candidates = if cfg!(debug_assertions) {
        vec![PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."))]
    } else {
        let mut paths = Vec::new();
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                paths.push(dir.to_path_buf());
            }
        }
        if let Ok(resource_dir) = app.path().resource_dir() {
            paths.push(resource_dir);
        }
        paths.push(PathBuf::from("."));
        paths
    };
    candidates
        .into_iter()
        .map(|p| strip_verbatim(&p))
        .find(|p| p.join("sidecar").join("index.js").exists())
        .unwrap_or_else(|| PathBuf::from("."))
}

/// How long one sidecar spawn may take to open its port before it is declared stuck and stopped.
/// Shared by the first spawn, the guardian respawn and the user restart paths. It was 25 s, but
/// the 2026-09-23 incident showed a healthy boot under memory pressure taking 30 s+ — killing it
/// at 25 s turned a slow start into a failed one (and a crash-loop count on the guardian path).
/// A child that EXITS is still noticed at once (see `wait_for_port_or_exit`), so this only bounds
/// a child that is alive but silent.
pub(crate) const SIDECAR_READY_TIMEOUT: Duration = Duration::from_secs(60);

/// Block (briefly) until the sidecar is accepting connections, or give up.
/// Wait for the sidecar's loopback port, but bail EARLY when the child we are waiting on has already exited —
/// a sidecar that refuses its workspace (exit 73) or throws at boot (exit 1) used to pin the
/// caller for the full 25s timeout per attempt, which made every crash loop 25s slower to notice
/// and blocked the guardian thread meanwhile. Returns `(listening, exited)` where `exited` is
/// `Some(code)` if the child died before the port opened (`code` None = signal/unknown).
pub(crate) fn wait_for_port_or_exit(
    port: u16,
    timeout: Duration,
    sidecar: Option<&Mutex<Option<sidecar_startup::OwnedSidecar>>>,
) -> (bool, Option<Option<i32>>) {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if TcpStream::connect(("127.0.0.1", port)).is_ok() {
            return (true, None);
        }
        if let Some(lock) = sidecar {
            if let Ok(mut guard) = lock.lock() {
                if let Some(child) = guard.as_mut() {
                    if let Ok(Some(status)) = child.try_wait() {
                        return (false, Some(status.code()));
                    }
                }
            }
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    (false, None)
}

/// Resolve the Node runtime. Packaged builds ship one via Tauri externalBin;
/// dev builds fall back to the system PATH.
pub(crate) fn node_binary(root: &Path) -> PathBuf {
    let name = if cfg!(windows) { "node.exe" } else { "node" };
    let root_candidate = root.join(name);
    if root_candidate.exists() {
        return root_candidate;
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let candidate = dir.join(name);
            if candidate.exists() {
                return candidate;
            }
        }
    }
    PathBuf::from("node")
}

// ---- boot-time orphan-sidecar reap -------------------------------------------------------
//
// ESCAPE (2026-07-08): killing the shell hard (`taskkill /F`, crash, task-manager End Task)
// never runs `Drop for AppState` / the ExitRequested handler, so the spawned node.exe sidecar
// survives as an orphan. Multiple live sidecars sharing one WORKSPACES dir break the hard
// one-sidecar-per-WORKSPACES invariant (durable-store safety is in-process only), and Codex
// OAuth refresh-token rotation means two sidecars sharing one token file consume each other's
// tokens ("refresh token already consumed by another client"). Three stale sidecars were found
// alive on a real machine. There is no reliable in-process hook on a hard kill — so the
// RELIABLE half of the fix is here: every boot, BEFORE spawning our own sidecar, terminate any
// process still running from the shell's OWN bundled node runtime.

/// Pure predicate: is `node` a path we may reap by? Only the shell's own bundled runtime
/// qualifies — an absolute path (packaged builds resolve `<install dir>\node.exe`). The dev
/// fallback `node_binary()` returns (`PathBuf::from("node")`, resolved via PATH) is relative,
/// and reaping by it would pattern-match EVERY node.exe on the system (dev servers, other
/// apps). Kept side-effect-free so it is unit-testable.
pub(crate) fn is_reapable_node_path(node: &Path) -> bool {
    node.is_absolute() && node.file_name().is_some()
}

/// Terminate the ORPHANS among the processes running EXACTLY `node` — the bundled runtime this shell spawns its
/// sidecar from (never a generic "node.exe" name match). The image only nominates; sidecar_reap decides: a process
/// whose parent is alive (the `starnet` CLI runs on this very node, and so does a station it booted) or that `keep`
/// names (the terminal sessions this StarNet runs for) is never touched. Returns how many were reaped. Fail-open by
/// design: any enumeration/open/query/terminate error skips that process and never blocks startup.
#[cfg(windows)]
pub(crate) fn reap_orphan_sidecars(node: &Path, keep: &[u32], startup_log: &Option<PathBuf>) -> usize {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, TerminateProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
    };

    if !is_reapable_node_path(node) {
        log_startup(
            startup_log,
            format!(
                "sidecar-reap: skipped — node path {:?} is not an absolute bundled runtime (dev PATH fallback)",
                node
            ),
        );
        return 0;
    }
    // File-name prefilter (cheap, from the snapshot) before the full-image-path check.
    let node_file_name = node
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let mut uninspected = Vec::new();
    let Ok(procs) =
        sidecar_reap::windows_bundled_node_processes(&node_file_name, &|full| same_path(full, node), &mut uninspected)
    else {
        log_startup(
            startup_log,
            "sidecar-reap: snapshot failed — skipped (fail-open)",
        );
        return 0;
    };
    for (pid, why) in &uninspected {
        log_startup(
            startup_log,
            format!("sidecar-reap: skipped pid={pid} ({node_file_name}) — {why}; not proven to run the bundled node, never touched"),
        );
    }
    let reap = sidecar_reap::orphans_to_reap(&procs, keep, std::process::id());
    for p in procs.iter().filter(|p| !reap.contains(&p.pid)) {
        log_startup(
            startup_log,
            format!(
                "sidecar-reap: kept pid={} — {}",
                p.pid,
                sidecar_reap::kept_reason(p, keep, std::process::id(), &reap)
            ),
        );
    }
    let mut reaped = 0usize;
    for pid in reap {
        let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE, 0, pid) };
        if handle.is_null() {
            let error = std::io::Error::last_os_error();
            log_startup(
                startup_log,
                format!("sidecar-reap: skipped orphan pid={pid} — could not open it to end it ({error})"),
            );
            continue;
        }
        // Full image path again, on the handle the kill goes through — the ONLY thing that authorizes it (a pid
        // reused since the listing is never touched).
        if !sidecar_reap::windows_image(handle).is_some_and(|full| same_path(&full, node)) {
            log_startup(
                startup_log,
                format!("sidecar-reap: skipped pid={pid} — it no longer runs the bundled node (its pid was reused since the listing)"),
            );
        } else {
            if unsafe { TerminateProcess(handle, 1) } != 0 {
                reaped += 1;
                log_startup(
                    startup_log,
                    format!(
                        "sidecar-reap: terminated orphan sidecar pid={pid} ({})",
                        node.display()
                    ),
                );
            } else {
                log_startup(
                    startup_log,
                    format!("sidecar-reap: TerminateProcess failed for pid={pid} — skipped (fail-open)"),
                );
            }
        }
        unsafe {
            CloseHandle(handle);
        }
    }
    log_startup(
        startup_log,
        format!(
            "sidecar-reap: done — {reaped} orphan sidecar(s) reaped for {}",
            node.display()
        ),
    );
    reaped
}

#[cfg(target_os = "macos")]
pub(crate) fn mac_process_image_path(pid: i32) -> Option<PathBuf> {
    use std::ffi::{c_void, OsString};
    use std::os::unix::ffi::OsStringExt;

    #[link(name = "proc")]
    unsafe extern "C" {
        fn proc_pidpath(pid: i32, buffer: *mut c_void, buffersize: u32) -> i32;
    }

    const PROC_PIDPATHINFO_MAXSIZE: usize = 4096;
    let mut buffer = vec![0u8; PROC_PIDPATHINFO_MAXSIZE];
    let written = unsafe {
        proc_pidpath(
            pid,
            buffer.as_mut_ptr().cast::<c_void>(),
            buffer.len() as u32,
        )
    };
    if written <= 0 {
        return None;
    }
    let len = buffer
        .iter()
        .position(|byte| *byte == 0)
        .unwrap_or(written as usize);
    Some(PathBuf::from(OsString::from_vec(buffer[..len].to_vec())))
}

/// macOS backstop for a desktop process that exits without running its managed-state Drop hook.
/// Enumerate every PID, nominate only those libproc reports at the exact bundled Node image path,
/// and let sidecar_reap pick the ORPHANS among them (launchd adopted them: ppid 1; `/bin/ps` says the
/// parent) — the `starnet` CLI runs on this very node, and a process whose parent lives or that `keep`
/// names is never touched. Ask each orphan to shut down gracefully, then force only that same
/// verified image if needed.
#[cfg(target_os = "macos")]
pub(crate) fn reap_orphan_sidecars(node: &Path, keep: &[u32], startup_log: &Option<PathBuf>) -> usize {
    use std::ffi::c_void;

    #[link(name = "proc")]
    unsafe extern "C" {
        fn proc_listallpids(buffer: *mut c_void, buffersize: i32) -> i32;
    }
    unsafe extern "C" {
        fn kill(pid: i32, signal: i32) -> i32;
    }

    if !is_reapable_node_path(node) {
        log_startup(
            startup_log,
            format!(
                "sidecar-reap: skipped — node path {:?} is not an absolute bundled runtime (dev PATH fallback)",
                node
            ),
        );
        return 0;
    }

    let estimated = unsafe { proc_listallpids(std::ptr::null_mut(), 0) };
    if estimated <= 0 {
        log_startup(
            startup_log,
            "sidecar-reap: macOS PID enumeration failed — skipped",
        );
        return 0;
    }
    let mut pids = vec![0i32; estimated as usize + 64];
    let capacity = (pids.len() * std::mem::size_of::<i32>()) as i32;
    let count = unsafe { proc_listallpids(pids.as_mut_ptr().cast::<c_void>(), capacity) };
    if count <= 0 {
        log_startup(
            startup_log,
            "sidecar-reap: macOS PID enumeration failed — skipped",
        );
        return 0;
    }
    pids.truncate((count as usize).min(pids.len()));

    // a process whose image path cannot be read (another user's, a protected one) is never a candidate: counted, logged
    let mut uninspected = 0usize;
    let procs: Vec<sidecar_reap::NodeProc> = pids
        .into_iter()
        .filter(|&pid| pid > 0 && pid != std::process::id() as i32)
        .filter(|&pid| match mac_process_image_path(pid) {
            Some(path) => same_path(&path, node),
            None => {
                uninspected += 1;
                false
            }
        })
        .map(|pid| {
            let parent = Command::new("/bin/ps")
                .args(["-o", "ppid=", "-p", &pid.to_string()])
                .output()
                .ok()
                .and_then(|out| sidecar_reap::parse_ps_ppid(&String::from_utf8_lossy(&out.stdout)));
            sidecar_reap::NodeProc {
                pid: pid as u32,
                parent: parent.unwrap_or(0),
                // ps could not say: spared (what is not proven orphaned is never reaped)
                parent_state: match parent {
                    None => sidecar_reap::Parent::Unprovable,
                    Some(0) | Some(1) => sidecar_reap::Parent::Gone,
                    Some(ppid) if terminal_session::terminal_running(ppid) => sidecar_reap::Parent::Alive,
                    Some(_) => sidecar_reap::Parent::Gone,
                },
            }
        })
        .collect();
    if uninspected > 0 {
        log_startup(
            startup_log,
            format!(
                "sidecar-reap: skipped {uninspected} process(es) whose image path could not be read (another user's or a protected process) — not proven to run the bundled node, never touched"
            ),
        );
    }
    let reap = sidecar_reap::orphans_to_reap(&procs, keep, std::process::id());
    for p in procs.iter().filter(|p| !reap.contains(&p.pid)) {
        log_startup(
            startup_log,
            format!(
                "sidecar-reap: kept pid={} — {}",
                p.pid,
                sidecar_reap::kept_reason(p, keep, std::process::id(), &reap)
            ),
        );
    }

    let mut reaped = 0usize;
    for pid in reap.into_iter().map(|pid| pid as i32) {
        const SIGTERM: i32 = 15;
        const SIGKILL: i32 = 9;
        let _ = unsafe { kill(pid, SIGTERM) };
        let deadline = Instant::now() + Duration::from_secs(4);
        while Instant::now() < deadline {
            if !mac_process_image_path(pid).is_some_and(|path| same_path(&path, node)) {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        if mac_process_image_path(pid).is_some_and(|path| same_path(&path, node)) {
            let _ = unsafe { kill(pid, SIGKILL) };
        }
        if !mac_process_image_path(pid).is_some_and(|path| same_path(&path, node)) {
            reaped += 1;
            log_startup(
                startup_log,
                format!(
                    "sidecar-reap: terminated orphan sidecar pid={pid} ({})",
                    node.display()
                ),
            );
        } else {
            log_startup(
                startup_log,
                format!("sidecar-reap: skipped orphan pid={pid} — it is still running after SIGTERM and SIGKILL"),
            );
        }
    }
    log_startup(
        startup_log,
        format!(
            "sidecar-reap: done — {reaped} orphan sidecar(s) reaped for {}",
            node.display()
        ),
    );
    reaped
}

#[cfg(all(not(windows), not(target_os = "macos")))]
pub(crate) fn reap_orphan_sidecars(node: &Path, keep: &[u32], startup_log: &Option<PathBuf>) -> usize {
    let _ = (node, keep);
    log_startup(
        startup_log,
        "sidecar-reap: this platform has no exact-image reaper wired",
    );
    0
}

/// The sidecar accepts both the canonical STARNET_* names and legacy SKYNET_* aliases. Replace both
/// spellings for every shell-owned value so an inherited stale variable cannot split the WebView from
/// its sidecar or override a per-launch credential.
pub(crate) fn set_sidecar_branded_env<V: AsRef<OsStr>>(cmd: &mut Command, legacy_name: &str, value: V) {
    let value = value.as_ref();
    cmd.env(legacy_name, value);
    if let Some(suffix) = legacy_name.strip_prefix("SKYNET_") {
        cmd.env(format!("STARNET_{suffix}"), value);
    } else if let Some(suffix) = legacy_name.strip_prefix("STARNET_") {
        cmd.env(format!("SKYNET_{suffix}"), value);
    }
}

/// Final review #5: once the workspace holds the sidecar's seal record (`authority-seal.json`), say so in the credential
/// store beside the key (credentials::mark_authority_sealed). Checked before each launch and once the sidecar listens
/// (the upgrade's first sealed boot writes the record during its own start). A failure is logged and changes nothing.
pub(crate) fn note_authority_sealed(state: &AppState) {
    if !state.workspaces.join("authority-seal.json").is_file() {
        return;
    }
    if let Err(error) = credentials::mark_authority_sealed(&state.workspaces) {
        log_startup(&state.startup_log, format!("authority-sealed record not saved: {error}"));
    }
}

pub(crate) fn sidecar_command(state: &AppState, entry: &Path, node: &Path) -> Command {
    let mut cmd = Command::new(node);
    // Clear inherited material: only this OS account's verified keychain entry
    // may unlock connector credentials. Sealed data without its key stays locked; with
    // nothing sealed yet, the sidecar runs unencrypted and says so (connector-vault.js).
    cmd.env_remove("STARNET_CONNECTOR_ENCRYPTION_KEY");
    cmd.env_remove("STARNET_CONNECTOR_KEY_ERROR");
    match credentials::connector_encryption_key() {
        Ok(key) => {
            cmd.env("STARNET_CONNECTOR_ENCRYPTION_KEY", key);
        }
        Err(error) => {
            // The reason is non-secret; the sidecar shows it in Connectors so the user (and support)
            // can see WHY sign-ins are unencrypted or locked instead of a bare "locked".
            eprintln!("[connectors] {error}");
            cmd.env("STARNET_CONNECTOR_KEY_ERROR", &error);
        }
    }
    // Final review #5: whether this workspace's permission files were sealed before, from the credential store (never
    // inherited). A record that exists now is noted first, so it holds even if it is later deleted with every trace.
    cmd.env_remove("STARNET_AUTHORITY_SEALED");
    cmd.env_remove("SKYNET_AUTHORITY_SEALED");
    note_authority_sealed(state);
    if credentials::authority_sealed(&state.workspaces) {
        set_sidecar_branded_env(&mut cmd, "STARNET_AUTHORITY_SEALED", "1");
    }
    cmd.arg(entry)
        // The sidecar can load the native Windows desktop driver, but that alone grants nothing:
        // only a locally paired Telegram owner receives the per-run remote-owner lease. Ordinary
        // agent runs remain synthetic/headless by policy in the sidecar.
        .env("STARNET_DESKTOP_SHELL", "1")
        // Only the app removes its own unfinished recovery bundles from Downloads at boot.
        .env("STARNET_SWEEP_BACKUP_TEMPS", "1")
        .env("STARNET_COMPUTER_DRIVER", "1")
        // Do NOT pin STARNET_BROWSER_HEADLESS on the whole sidecar. runOnce gives ordinary
        // model-driven browsing forceHeadless + syntheticInputOnly directly, while the watched
        // browser.login tool is a separately consented, human-driven headed exception. A process-
        // wide env pin disables that exception before its consent flow can run and leaves users
        // with the unsafe/hostile "start Chrome with a debugging port" workaround.
        .env("STARNET_USER_CONTROL_MODE", "preserve")
        .env("STARNET_MCP_STDIO", "0")
        // The packaged build's true version — computeVersionSurface() reads this first, so
        // /api/diagnostics reports the real build instead of "unknown" (the bundled sidecar
        // has no src-tauri/tauri.conf.json to fall back to). Use the same resolved
        // package version as BuildInfo and the updater, including canary overlays.
        .env("STARNET_APP_VERSION", &state.app_version)
        // The exact source this desktop was compiled from (build.rs → `git describe --always --dirty --tags`,
        // e.g. "v0.4.1" clean or "v0.4.1-32-g8b5aae04-dirty"). Exported so the bundled sidecar can surface the
        // real build provenance at /api/version — a packaged app has no .git to derive it from at runtime.
        .env("STARNET_BUILD_DESCRIBE", env!("STARNET_BUILD_DESCRIBE"))
        // Full immutable source identity for installed-smoke/release receipts. Keep this separate from the
        // short human-facing commit exposed by starnet_build_info.
        .env("STARNET_BUILD_SHA", env!("STARNET_BUILD_SHA"))
        .env("STARNET_BUILD_TREE", env!("STARNET_BUILD_TREE"))
        .env(
            "STARNET_BUILD_PROVENANCE_KIND",
            env!("STARNET_BUILD_PROVENANCE_KIND"),
        )
        .env("STARNET_BUILD_DIRTY", env!("STARNET_BUILD_DIRTY"))
        // The windows-subsystem build has no console to inherit, so a boot crash's text was lost.
        // spawn_sidecar drains both pipes on their own threads into sidecar.log (sidecar_output.rs).
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .current_dir(&state.root);
    set_sidecar_branded_env(&mut cmd, "SKYNET_PORT", state.port.to_string());
    set_sidecar_branded_env(&mut cmd, "SKYNET_IPC_TOKEN", &state.ipc_token);
    set_sidecar_branded_env(&mut cmd, "SKYNET_API_TOKEN", &state.api_token);
    set_sidecar_branded_env(&mut cmd, "SKYNET_WORKSPACES", state.workspaces.as_os_str());
    // The station watches this shell and shuts itself down cleanly if it is ever gone without stopping it
    // (sidecar/parent-watch.js) — the belt to the Windows job's braces, and the only guard on macOS and Linux.
    set_sidecar_branded_env(&mut cmd, "SKYNET_PARENT_PID", std::process::id().to_string());
    // How the station opens an app FOR the person so it is never the station's: this exe, run as
    // `--starnet-breakaway` (process_job.rs; sidecar/breakaway.js builds the call). Windows only: no jobs elsewhere.
    match std::env::current_exe() {
        Ok(exe) if cfg!(windows) => set_sidecar_branded_env(&mut cmd, "SKYNET_BREAKAWAY_EXE", exe.as_os_str()),
        _ => {
            cmd.env_remove("SKYNET_BREAKAWAY_EXE");
            cmd.env_remove("STARNET_BREAKAWAY_EXE");
        }
    }
    // A key being saved right now: read after it (and its rollback) ended, so the station starts on what the keychain
    // keeps. Bounded: a keychain waiting on a prompt must not hold the station's start.
    let _keys_at_rest = save_order::SAVES.hold(Duration::from_secs(6));
    if let Some(key) = read_key() {
        set_sidecar_branded_env(&mut cmd, "SKYNET_OPENROUTER_KEY", key);
    }
    for (provider, env_name) in SIDECAR_PROVIDER_KEY_ENVS {
        if let Some(key) = read_key_for(provider) {
            set_sidecar_branded_env(&mut cmd, env_name, key);
        }
    }
    for provider in KEYCHAIN_PROVIDERS {
        let pool = read_key_pool_for(provider);
        if !pool.is_empty() {
            let env_name = format!(
                "SKYNET_KEY_POOL_{}",
                provider.to_ascii_uppercase().replace('-', "_")
            );
            set_sidecar_branded_env(&mut cmd, &env_name, pool.join(","));
        }
    }
    // Channel credentials (Telegram/Discord/Slack/Matrix) inject the same way — keychain -> env -> sidecar runtime layer.
    for (channel, env_name) in SIDECAR_CHANNEL_TOKEN_ENVS {
        if let Some(token) = read_channel_token(channel) {
            set_sidecar_branded_env(&mut cmd, env_name, token);
        }
    }
    let telegram_bot_tokens = read_telegram_bot_tokens(&state.workspaces);
    if !telegram_bot_tokens.is_empty() {
        if let Ok(encoded) = serde_json::to_string(&telegram_bot_tokens) {
            set_sidecar_branded_env(&mut cmd, "SKYNET_TELEGRAM_BOT_TOKENS", encoded);
        }
    }
    // StarNet Cloud device token, same path. Because EVERY sidecar spawn goes through this builder,
    // a sidecar restarted after adoption still comes up linked even though the token is no longer
    // in credits.json — the file keeps the non-secret fields and this supplies the secret.
    if let Some(token) = read_credits_token() {
        cmd.env("STARNET_CREDITS_TOKEN", token);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Reading the saved keys can wait on the person (slow_note.rs): startup.log says so while it waits.
fn with_keychain_watch<T>(state: &AppState, work: impl FnOnce() -> T) -> T {
    let log = state.startup_log.clone();
    slow_note::watched(
        Duration::from_secs(10),
        move || {
            log_startup(
                &log,
                "keychain: the saved keys have not answered after 10 s; the engine starts once they do. If this computer asks to unlock them or to allow StarNet, answer it (the question can be behind the window)",
            )
        },
        |took| {
            log_startup(
                &state.startup_log,
                format!("keychain: the saved keys answered after {} s", took.as_secs()),
            )
        },
        work,
    )
}

/// Spawn the sidecar ONCE, injecting the keychain key (if any) as SKYNET_OPENROUTER_KEY
/// and the per-launch IPC token. Returns true once it's listening.
pub(crate) fn spawn_sidecar(state: &AppState) -> bool {
    let entry = state.root.join("sidecar").join("index.js");
    let node = node_binary(&state.root);
    log_startup(
        &state.startup_log,
        format!(
            "spawn_sidecar root={} entry={} entry_exists={} node={} node_exists={}",
            state.root.display(),
            entry.display(),
            entry.exists(),
            node.display(),
            node.exists()
        ),
    );

    let mut last_error = None;
    for attempt in 0..=20 {
        let mut cmd = with_keychain_watch(state, || sidecar_command(state, &entry, &node));
        let redactor = sidecar_output::Redactor::for_command(&cmd);
        match sidecar_startup::spawn(&mut cmd, &state.sidecar) {
            Ok(spawned) => {
                let pid = spawned.pid;
                for line in spawned.retired.log_lines("station-stop") {
                    log_startup(&state.startup_log, line);
                }
                if let Some(why) = &spawned.job_error {
                    log_startup(&state.startup_log, format!("spawn_sidecar pid={pid}: {why}; the parent watch and the boot reaper remain"));
                }
                let output = sidecar_output::attach(
                    &state.sidecar_log,
                    redactor,
                    pid,
                    spawned.stdout,
                    spawned.stderr,
                );
                if let Ok(mut slot) = state.sidecar_output.lock() {
                    *slot = Some(output.clone());
                }
                let (listening, exited) =
                    wait_for_port_or_exit(state.port, SIDECAR_READY_TIMEOUT, Some(&state.sidecar));
                log_startup(
                    &state.startup_log,
                    match exited {
                        Some(code) => format!(
                            "spawn_sidecar pid={pid} port={} listening=false exited_before_listening code={:?}",
                            state.port, code
                        ),
                        None => format!(
                            "spawn_sidecar pid={pid} port={} listening={listening}",
                            state.port
                        ),
                    },
                );
                if !listening && exited.is_none() {
                    match sidecar_startup::stop_timed_out(&state.sidecar, pid) {
                        Ok(left) => {
                            log_startup(&state.startup_log, format!("spawn_sidecar pid={pid} timed out; child stopped and reaped"));
                            for line in left.log_lines("station-stop") {
                                log_startup(&state.startup_log, line);
                            }
                        }
                        Err(error) => log_startup(&state.startup_log, format!("spawn_sidecar pid={pid} timeout cleanup failed: {error}; retaining child ownership")),
                    }
                }
                record_boot_output(state, &output, listening, exited);
                if listening {
                    note_authority_sealed(state);
                }
                return listening;
            }
            Err(e) if cfg!(windows) && e.raw_os_error() == Some(32) && attempt < 20 => {
                last_error = Some(e.to_string());
                std::thread::sleep(Duration::from_millis(500));
            }
            Err(e) => {
                log_startup(&state.startup_log, format!("spawn_sidecar failed: {e}"));
                eprintln!("[starnet] failed to spawn node sidecar: {e}");
                return false;
            }
        }
    }
    log_startup(
        &state.startup_log,
        format!(
            "spawn_sidecar failed after retrying locked node.exe: {}",
            last_error.unwrap_or_else(|| "unknown error".to_string())
        ),
    );
    false
}

/// A spawn that never came up: copy the engine's own last lines (redacted) into startup.log and keep
/// them for the startup-failure dialog, so support sees the real fault instead of a bare exit code.
/// A spawn that came up clears the previous failure.
pub(crate) fn record_boot_output(
    state: &AppState,
    output: &sidecar_output::Capture,
    listening: bool,
    exited: Option<Option<i32>>,
) {
    if listening {
        if let Ok(mut tail) = state.boot_failure_tail.lock() {
            tail.clear();
        }
        return;
    }
    // The pipes close once the child is gone; give the drain threads a moment to reach EOF so the
    // fatal error (the last thing a crashing Node prints) is in the tail.
    output.wait_drained(Duration::from_millis(1500));
    state.sidecar_log.note(&match exited {
        Some(code) => format!("=== engine pid={} exited before listening code={code:?} ===", output.pid()),
        None => format!("=== engine pid={} timed out before listening ===", output.pid()),
    });
    let tail = output.tail(sidecar_output::STARTUP_LOG_TAIL);
    output.take_report();
    log_startup(
        &state.startup_log,
        sidecar_output::startup_log_block(output.pid(), &tail, state.sidecar_log.path()),
    );
    if let Ok(mut slot) = state.boot_failure_tail.lock() {
        *slot = tail;
    }
}

/// The guardian saw a sidecar that HAD come up exit unexpectedly: put its last lines in startup.log
/// beside the watchdog line (once per child; a spawn that never listened was already reported).
pub(crate) fn record_crash_output(state: &AppState, pid: u32) {
    let output = state
        .sidecar_output
        .lock()
        .ok()
        .and_then(|slot| slot.as_ref().filter(|o| o.pid() == pid).cloned());
    let Some(output) = output else {
        return;
    };
    if !output.take_report() {
        return;
    }
    output.wait_drained(Duration::from_millis(500));
    log_startup(
        &state.startup_log,
        sidecar_output::startup_log_block(
            pid,
            &output.tail(sidecar_output::STARTUP_LOG_TAIL),
            state.sidecar_log.path(),
        ),
    );
}

/// The middle of the startup-failure text both platforms show: a damaged install first (the file it names and its
/// exits, install_manifest.rs), then the engine's own last lines when it printed any, otherwise the possible causes,
/// then where the full logs are.
pub(crate) fn startup_failure_details(
    startup_log: &Option<PathBuf>,
    sidecar_log: Option<&Path>,
    engine_tail: &[String],
    install: &install_manifest::Verdict,
) -> String {
    let cause = match sidecar_output::dialog_excerpt(engine_tail) {
        Some(excerpt) => format!(
            "The engine stopped before it became ready. Its last output (secrets removed):\n\n{excerpt}"
        ),
        None => "The engine exited or did not become ready. Possible causes include unavailable \
                 workspace files, a blocked Node runtime, or a port that could not be opened."
            .to_string(),
    };
    let mut logs = match startup_log {
        Some(p) => format!("Details were written to:\n{}", p.display()),
        None => "No startup log path was available.".to_string(),
    };
    if let Some(p) = sidecar_log {
        logs.push_str(&format!("\nFull engine output:\n{}", p.display()));
    }
    match install.dialog_lead() {
        Some(lead) => format!("{lead}\n\n{cause}\n\n{logs}"),
        None => format!("{cause}\n\n{logs}"),
    }
}

#[cfg(test)]
mod startup_failure_text_tests {
    use super::*;

    #[test]
    fn the_engine_s_own_error_replaces_the_list_of_guesses() {
        let startup = Some(PathBuf::from("C:/data/startup.log"));
        let tail = vec![
            "Error: Cannot find module 'missing'".to_string(),
            "Node.js v22.23.2".to_string(),
        ];
        let whole = install_manifest::Verdict::Verified { files: 2351 };
        let text = startup_failure_details(&startup, Some(Path::new("C:/data/sidecar.log")), &tail, &whole);
        assert!(text.starts_with("The engine stopped before it became ready."), "{text}");
        assert!(text.contains("Error: Cannot find module 'missing'\nNode.js v22.23.2"));
        assert!(text.contains("C:/data/startup.log") && text.contains("C:/data/sidecar.log"));
        assert!(!text.contains("Possible causes"));

        let unchecked = install_manifest::Verdict::NotChecked("dev build".to_string());
        let silent = startup_failure_details(&startup, None, &[], &unchecked);
        assert!(silent.starts_with("The engine exited or did not become ready."), "{silent}");
        assert!(silent.contains("Possible causes"));
        assert!(silent.contains("C:/data/startup.log") && !silent.contains("Full engine output"));
    }

    /// 85f602c4 / E62: a zeroed shell.js. The engine's own last lines never name the file (this is the real tail at
    /// 0b8441064, probe-zeroed-module.json); the failure text now leads with it and its exits, then those lines.
    #[test]
    fn a_damaged_install_leads_the_failure_text() {
        let tail: Vec<String> = [
            "uncaughtException: TypeError: makeShellTool is not a function",
            "    at Object.<anonymous> (C:\\Users\\a\\AppData\\Local\\StarNet\\sidecar\\index.js:5892:24)",
            "    at Module._compile (node:internal/modules/cjs/loader:1781:14)",
            "    at Object..js (node:internal/modules/cjs/loader:1913:10)",
            "    at Module.load (node:internal/modules/cjs/loader:1505:32)",
            "[process-fault] uncaughtException: state is unproven — health flipped to DEGRADED; exiting(1) in 500ms so the shell watchdog restarts a clean process",
        ]
        .iter()
        .map(|line| line.to_string())
        .collect();
        // the verdict the presence pass gives before the spawn, over a real install with shell.js zeroed
        let dir = std::env::temp_dir().join(format!("starnet-failure-text-{}-{}", std::process::id(), now_ms()));
        let shell = dir.join("sidecar").join("tools").join("builtin").join("shell.js");
        std::fs::create_dir_all(shell.parent().unwrap()).unwrap();
        std::fs::write(&shell, "module.exports = { makeShellTool() {} };\n".repeat(2000)).unwrap();
        let (size, sha256) = install_manifest::sha256_file(&shell).unwrap();
        let entries = vec![install_manifest::Entry { path: "sidecar/tools/builtin/shell.js".to_string(), size, sha256 }];
        std::fs::write(&shell, b"").unwrap();
        let verdict = install_manifest::Verdict::after_presence(1, install_manifest::presence_pass(&dir, &entries, None));
        let _ = std::fs::remove_dir_all(&dir);

        let startup = Some(PathBuf::from("C:/data/startup.log"));
        let text = startup_failure_details(&startup, Some(Path::new("C:/data/sidecar.log")), &tail, &verdict);
        let lead = format!(
            "StarNet's installation is damaged: sidecar/tools/builtin/shell.js is empty (0 of {} bytes).",
            install_manifest::grouped(size)
        );
        assert!(text.starts_with(&lead), "{text}");
        assert!(text.contains("restore it from that program's quarantine, or reinstall StarNet from starnetos.com"), "{text}");
        assert!(text.contains("Your station, agents and keys are kept."), "{text}");
        let named = text.find("sidecar/tools/builtin/shell.js").unwrap();
        let engine = text.find("TypeError: makeShellTool is not a function").expect("the engine's own lines still follow");
        assert!(named < engine, "{text}");
        assert!(text.contains("C:/data/startup.log") && text.contains("C:/data/sidecar.log"));
    }
}

/// Startup-failure dialog (audit 0.2). When the FIRST `spawn_sidecar` fails — e.g. a first-run
/// user whose bundled node was blocked by antivirus/Application-Control — the window would
/// otherwise open dead with every /api fetch failing, no explanation, no way back. This surfaces
/// a native error box that names the startup.log path (the diagnostic) and offers Retry.
///
/// Returns `true` if the user chose Retry (caller should re-attempt the spawn), `false` on
/// Cancel/close. Off Windows there is no Retry/Cancel box: a non-blocking notice tells the user
/// and startup continues with the guardian retrying (see the not(windows) variant below).
#[cfg(windows)]
pub(crate) fn show_startup_failure_dialog(_app: &AppHandle, state: &AppState) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, IDRETRY, MB_ICONERROR, MB_RETRYCANCEL, MB_SETFOREGROUND, MB_SYSTEMMODAL,
    };
    let details = startup_failure_details(
        &state.startup_log,
        state.sidecar_log.path(),
        &boot_failure_tail(state),
        &state.install.verdict_for_failure(install_manifest::FAILURE_WAIT),
    );
    let body = format!(
        "StarNet could not start its local engine.\n\n\
         {details}\n\n\
         Click Retry to try starting the engine again, or Cancel to close StarNet."
    );
    let to_wide = |s: &str| -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() };
    let text = to_wide(&body);
    let caption = to_wide("StarNet — startup failed");
    // SYSTEMMODAL + SETFOREGROUND so the box is seen even though the main window isn't up yet.
    let result = unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            caption.as_ptr(),
            MB_RETRYCANCEL | MB_ICONERROR | MB_SETFOREGROUND | MB_SYSTEMMODAL,
        )
    };
    result == IDRETRY
}

/// Off Windows there is no Retry/Cancel box: the app keeps starting and the guardian keeps
/// retrying, but the user is TOLD (non-blocking, so setup never waits on the dialog). Always
/// returns `false` — nobody pressed Retry.
#[cfg(not(windows))]
pub(crate) fn show_startup_failure_dialog(app: &AppHandle, state: &AppState) -> bool {
    log_startup(
        &state.startup_log,
        "startup failed: sidecar did not come up; showing a non-blocking notice",
    );
    eprintln!("[starnet] startup failed: sidecar did not come up (see startup.log)");
    show_nonblocking_startup_notice(
        app,
        "StarNet — local engine not ready",
        format!(
            "StarNet could not start its local engine yet. It will keep retrying in the background, \
             but the station may stay unreachable until it does.\n\n{}",
            startup_failure_details(
                &state.startup_log,
                state.sidecar_log.path(),
                &boot_failure_tail(state),
                &state.install.verdict_for_failure(install_manifest::FAILURE_WAIT)
            )
        ),
        || {},
    );
    false
}

pub(crate) fn boot_failure_tail(state: &AppState) -> Vec<String> {
    state
        .boot_failure_tail
        .lock()
        .map(|tail| tail.clone())
        .unwrap_or_default()
}

/// macOS/Linux user-visible startup notice. Never `blocking_show`: this runs during setup or on a
/// watchdog thread, and a blocking dialog on the main thread before the event loop runs would hang.
/// `then` runs once the user dismisses the dialog.
#[cfg(not(windows))]
pub(crate) fn show_nonblocking_startup_notice(
    app: &AppHandle,
    title: &str,
    body: String,
    then: impl FnOnce() + Send + 'static,
) {
    use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
    app.dialog()
        .message(body)
        .title(title)
        .kind(MessageDialogKind::Error)
        .show(move |_| then());
}

/// Independent of WebView2: even a stalled window constructor must be diagnosable.
/// Windows: a blocking native box. Elsewhere: a non-blocking dialog; `on_dismiss` runs when the
/// user closes it (Windows runs it right after the blocking box returns).
pub(crate) fn report_window_startup_failure(
    app: &AppHandle,
    log: &Option<PathBuf>,
    detail: &str,
    on_dismiss: impl FnOnce() + Send + 'static,
) {
    log_startup(log, format!("webview-startup: {detail}"));
    #[cfg(not(windows))]
    {
        let path = log
            .as_ref()
            .map(|p| p.display().to_string())
            .unwrap_or_else(|| "unavailable".into());
        show_nonblocking_startup_notice(
            app,
            "StarNet — window startup",
            format!("StarNet's window could not finish starting.\n\n{detail}\n\nQuit StarNet and reopen it. If this persists, include startup.log in your bug report:\n{path}"),
            on_dismiss,
        );
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            MessageBoxW, MB_ICONERROR, MB_OK, MB_SETFOREGROUND,
        };
        let path = log
            .as_ref()
            .map(|p| p.display().to_string())
            .unwrap_or_else(|| "unavailable".into());
        let text: Vec<u16> = format!("StarNet's window could not finish starting.\n\n{detail}\n\nQuit StarNet from its tray icon and reopen it. If this persists, include startup.log in your bug report:\n{path}")
            .encode_utf16().chain(std::iter::once(0)).collect();
        let title: Vec<u16> = "StarNet — window startup"
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        unsafe {
            MessageBoxW(
                std::ptr::null_mut(),
                text.as_ptr(),
                title.as_ptr(),
                MB_OK | MB_ICONERROR | MB_SETFOREGROUND,
            );
        }
        let _ = app;
        on_dismiss();
    }
}

/// Retry only in response to the native dialog. Cancel is a full startup abort;
/// the guardian must not turn a cancelled launch into hidden background work.
/// Returns whether startup should proceed.
pub(crate) fn spawn_sidecar_with_retry(app: &AppHandle, state: &AppState) -> bool {
    let mut first = true;
    loop {
        let listening = spawn_sidecar(state);
        if std::mem::take(&mut first) {
            // after the first spawn, never during the engine's own boot: hash every listed file in the background
            let log = state.startup_log.clone();
            install_manifest::start_content_pass(&state.install, move |line| log_startup(&log, line));
        }
        if listening {
            return true;
        }
        // The window is up while the engine boots: a quit during the boot stops the child it waits on. That is
        // not a failed start; the quit owns the exit (no Retry/Cancel box after the user closed StarNet).
        if state.shutting_down.load(Ordering::SeqCst) {
            log_startup(&state.startup_log, "startup: StarNet is quitting; the engine start stands down");
            return false;
        }
        // No native Retry/Cancel dialog exists off Windows, so nobody pressed Cancel: treating the stub's
        // `false` as one aborted setup and panicked the app on any slow or failed first spawn. Keep the
        // pre-dialog behaviour there — open the window and let the guardian keep retrying.
        if !cfg!(windows) {
            show_startup_failure_dialog(app, state);
            log_startup(
                &state.startup_log,
                "startup: no native dialog on this platform — continuing; the guardian keeps retrying",
            );
            return true;
        }
        if !show_startup_failure_dialog(app, state) {
            log_startup(
                &state.startup_log,
                "startup: cancelled; stopping local engine",
            );
            return false;
        }
        log_startup(
            &state.startup_log,
            "startup: user chose Retry — respawning sidecar",
        );
    }
}

/// The first engine start, run beside the window instead of before it. Cancel on the Retry/Cancel box stops the
/// child and exits: a setup Err would panic in Tauri (release builds abort, 0xC0000409), so the exit is ours. A
/// terminal start that is cancelled exits EXIT_START_CANCELLED: `starnet` waits on this process, and a 0 reads as a
/// hand-off to a StarNet already starting (review 0.14.1, F5). A quit while the engine boots owns its own exit.
pub(crate) fn start_engine_beside_window(app: AppHandle, launched_for_terminal: bool) {
    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        // One-time: lift any plaintext channel bot tokens and the cloud device token into the keychain and strip them from
        // their files, BEFORE the first spawn so the injected env reflects the migrated tokens. Here, not in setup: the
        // cloud token's check asks the keychain on EVERY launch, and a keychain that waits on a prompt held the main thread
        // there, with no window and nothing in startup.log (b9a241fc).
        with_keychain_watch(&state, || {
            migrate_channel_tokens_from_plaintext(&state.workspaces);
            migrate_credits_token_from_plaintext(&state.workspaces);
        });
        if !spawn_sidecar_with_retry(&app, &state) {
            if state.shutting_down.load(Ordering::SeqCst) {
                return;
            }
            state.shutting_down.store(true, Ordering::SeqCst);
            state.kill_sidecar();
            log_startup(&state.startup_log, "startup: cancelled by user; exiting cleanly");
            if launched_for_terminal {
                std::process::exit(terminal_session::EXIT_START_CANCELLED);
            }
            std::process::exit(0);
        }
        if state.shutting_down.load(Ordering::SeqCst) {
            return;
        }
        // Respawn the sidecar if it crashes while the window is open (see spawn_guardian); started only now, so a
        // guardian never races this first start into a second child.
        spawn_guardian(app.clone());
        // Keep the tray tooltip/status honest against live sidecar truth.
        spawn_tray_updater(app.clone());
    });
}

// ---- watchdog: respawn a crashed sidecar so the open window keeps working ----
//
// If the sidecar node process exits unexpectedly (crash, OOM), the open page silently loses its
// backend and every /api/* fetch starts failing. One long-lived guardian thread polls the child
// every ~3s and, on an unexpected exit, respawns it on the same loopback port so the page can
// reconnect. `shutting_down` gates the respawn: it is flipped true at intentional quit BEFORE
// `kill_sidecar` runs, so killing the child during exit never races into a respawn.
//
// NOTE: system sleep is held off separately via the keep_awake command path (PowerCreateRequest);
// the watchdog does not touch power state.
pub(crate) fn spawn_guardian(app: AppHandle) {
    std::thread::spawn(move || {
        // Tracks consecutive failed respawns while the sidecar is absent so we back off instead of
        // hammering a permanently-blocked node (audit 0.2: recover even from the None state, but
        // bounded). Reset to 0 whenever the sidecar is confirmed alive.
        let mut consecutive_failures: u32 = 0;
        // CRASH-LOOP CAP (2026-09-03 audit). The crash path used to respawn IMMEDIATELY and FOREVER: a
        // sidecar that exits deterministically at boot (corrupt store, bad env, stale workspace-owner
        // claim → exit 73; uncaught boot throw → exit 1) became an infinite kill/respawn loop and the
        // window only ever said "unreachable". Now each UNEXPECTED exit inside GUARDIAN_CRASH_WINDOW is
        // counted, respawns back off exponentially (1s,2s,4s,…,30s), and after
        // GUARDIAN_MAX_CONSECUTIVE_CRASHES the guardian HALTS: it stops respawning, writes one clear line
        // to startup.log and records the verdict in AppState.guardian (read by starnet_sidecar_status)
        // so the frontend can say so. Intentional exits (0 graceful, 75 recovery/START FRESH) never count.
        // A user RESTART (starnet_restart_sidecar) clears the halt. The sidecar's own breaker
        // (sidecar/crash-ledger.js) normally trips first — at the 3rd fault in 10m it holds itself
        // alive DEGRADED — so this cap is the backstop for exits the sidecar cannot ledger (a throw
        // before its handler is installed, a bad node binary).
        let mut first_crash_at: Option<Instant> = None;
        let mut next_attempt_at: Option<Instant> = None;
        let mut last_counted_pid: Option<u32> = None;
        loop {
            std::thread::sleep(Duration::from_secs(3));
            let Some(state) = app.try_state::<AppState>() else {
                continue;
            };
            let st: &AppState = state.inner();
            if st.shutting_down.load(Ordering::SeqCst) {
                break;
            }
            if st.recovery_in_progress.load(Ordering::SeqCst) {
                continue;
            }

            // Decide under the lock, respawn after releasing it — spawn_sidecar takes the same lock
            // itself, so respawning while holding it would deadlock. `needs_respawn` covers TWO cases:
            //   (a) a child exists but has exited unexpectedly (crash/OOM), and
            //   (b) NO child exists at all — the initial spawn never succeeded (e.g. AV-blocked node).
            // Case (b) is the audit-0.2 fix: previously the guardian only ever healed (a), so a
            // first-run spawn failure left the app permanently dead with no background recovery.
            let mut needs_respawn = false;
            let mut from_none = false;
            // Some(pid, code, signal) when a child is found exited; the pid lets us count each exit ONCE even
            // though the dead child stays in the slot while we back off / after a halt.
            let mut exited: Option<(u32, Option<i32>, Option<i32>)> = None;
            if let Ok(mut guard) = st.sidecar.lock() {
                match guard.as_mut() {
                    Some(child) => {
                        if let Ok(Some(status)) = child.try_wait() {
                            needs_respawn = true; // (a) crashed
                            exited = Some((child.id(), status.code(), sidecar_startup::signal_of(&status)));
                        } else {
                            consecutive_failures = 0; // alive and running
                            first_crash_at = None;
                            next_attempt_at = None;
                            if let Ok(mut g) = st.guardian.lock() {
                                if g.consecutive_crashes != 0
                                    || g.halted
                                    || g.next_respawn_in_ms.is_some()
                                {
                                    g.consecutive_crashes = 0;
                                    g.halted = false;
                                    g.next_respawn_in_ms = None;
                                    g.reason = None;
                                }
                            }
                        }
                    }
                    None => {
                        needs_respawn = true; // (b) never came up
                        from_none = true;
                    }
                }
            }
            if needs_respawn {
                // Re-check the flag: an intentional quit may have landed between the poll and now.
                if st.shutting_down.load(Ordering::SeqCst) {
                    break;
                }
                // Back off the never-came-up case: after a few quick tries, poll far less often so a
                // genuinely blocked node doesn't burn a core.
                if from_none && consecutive_failures >= 5 {
                    // Slow path: ~30s between attempts once we've clearly failed to launch repeatedly.
                    if consecutive_failures % 10 != 0 {
                        consecutive_failures = consecutive_failures.saturating_add(1);
                        continue;
                    }
                }
                // (a) classify the exit exactly once per child.
                if let Some((pid, code, signal)) = exited {
                    let how = sidecar_startup::exit_words(code, signal);
                    // A user restart (starnet_restart_sidecar) clears the shared halt/count; mirror that
                    // into the thread-local crash window so the next crash starts a fresh count.
                    let (halted, shared_count) = st
                        .guardian
                        .lock()
                        .map(|g| (g.halted, g.consecutive_crashes))
                        .unwrap_or((false, 0));
                    if shared_count == 0 {
                        first_crash_at = None;
                    }
                    if last_counted_pid != Some(pid) {
                        last_counted_pid = Some(pid);
                        if sidecar_exit_is_intentional(code) {
                            first_crash_at = None;
                            next_attempt_at = None;
                            if let Ok(mut g) = st.guardian.lock() {
                                g.consecutive_crashes = 0;
                                g.halted = false;
                                g.last_exit_code = code;
                                g.last_exit_at_ms = Some(now_ms());
                                g.next_respawn_in_ms = None;
                                g.reason = None;
                            }
                            log_startup(
                                &st.startup_log,
                                format!("watchdog: sidecar stopped on purpose (code {code:?}) — respawning"),
                            );
                        } else {
                            record_crash_output(st, pid);
                            let now = Instant::now();
                            let window_expired = first_crash_at
                                .map(|t| now.duration_since(t) > GUARDIAN_CRASH_WINDOW)
                                .unwrap_or(true);
                            let mut count = if window_expired { 0 } else { shared_count };
                            if window_expired {
                                first_crash_at = Some(now);
                            }
                            count = count.saturating_add(1);
                            if count >= GUARDIAN_MAX_CONSECUTIVE_CRASHES {
                                // led by a damaged install's named file, when there is one (install_manifest.rs)
                                let reason = install_manifest::with_install_lead(&st.install.verdict(), format!(
                                    "crash-loop: the station service exited {count} times in {} minutes (last exit code {code:?}); the guardian stopped restarting it. Use RESTART STATION SERVICE to try again, or quit StarNet fully and reopen it.",
                                    GUARDIAN_CRASH_WINDOW.as_secs() / 60
                                ));
                                log_startup(
                                    &st.startup_log,
                                    format!("watchdog: HALTED — {reason} (see the sidecar lines above for the fault)"),
                                );
                                eprintln!("[starnet] watchdog halted: {reason}");
                                if let Ok(mut g) = st.guardian.lock() {
                                    g.halted = true;
                                    g.consecutive_crashes = count;
                                    g.last_exit_code = code;
                                    g.last_exit_at_ms = Some(now_ms());
                                    g.next_respawn_in_ms = None;
                                    g.reason = Some(reason);
                                }
                                next_attempt_at = None;
                                continue;
                            }
                            let backoff = guardian_backoff(count);
                            next_attempt_at = Some(now + backoff);
                            log_startup(
                                &st.startup_log,
                                format!(
                                    "watchdog: sidecar exited unexpectedly ({how}) — crash {count}/{GUARDIAN_MAX_CONSECUTIVE_CRASHES} in window; respawning in {}s",
                                    backoff.as_secs()
                                ),
                            );
                            if let Ok(mut g) = st.guardian.lock() {
                                g.halted = false;
                                g.consecutive_crashes = count;
                                g.last_exit_code = code;
                                g.last_exit_at_ms = Some(now_ms());
                                g.next_respawn_in_ms = Some(backoff.as_millis() as u64);
                                g.reason = Some(format!(
                                    "station service exited unexpectedly ({how}) — restart {count} of {GUARDIAN_MAX_CONSECUTIVE_CRASHES} in {}s",
                                    backoff.as_secs()
                                ));
                            }
                        }
                    } else if halted {
                        continue; // capped: the dead child stays put until the user restarts
                    }
                    if let Some(t) = next_attempt_at {
                        if Instant::now() < t {
                            continue; // still inside the backoff
                        }
                    }
                    next_attempt_at = None;
                }
                log_startup(
                    &st.startup_log,
                    if from_none {
                        "watchdog: sidecar never came up — attempting respawn"
                    } else {
                        "watchdog: sidecar exited unexpectedly — respawning"
                    },
                );
                if let Ok(mut g) = st.guardian.lock() {
                    g.next_respawn_in_ms = None;
                }
                if spawn_sidecar(st) {
                    consecutive_failures = 0;
                } else {
                    consecutive_failures = consecutive_failures.saturating_add(1);
                }
            }
        }
    });
}


/// Ask the sidecar to shut down cleanly (it closes the station browser, flushing its sign-ins, and exits), wait a
/// bounded moment for it to leave, then end whatever is left — the one stop routine, stop_station.
pub(crate) fn stop_sidecar_gracefully(state: &AppState) -> Option<u32> {
    stop_station(state, StopHow::Ask, "asked to quit")
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum StopHow {
    /// POST /api/lifecycle/quit first and give the sidecar a bounded moment to run its own graceful shutdown
    Ask,
    /// straight to the end (a cancelled start, a window that never came up, app teardown)
    Now,
}

/// THE way StarNet stops a station it owns. Every stop goes through here: Quit, window close, tray Quit, the updater,
/// RESTART STATION SERVICE, START FRESH, ERASE, a cancelled start, app teardown (a timed-out boot attempt goes through
/// sidecar_startup::stop_timed_out, the same last two steps). In order:
///   1. ask (StopHow::Ask): POST /api/lifecycle/quit; when the sidecar accepts, wait up to 3.5 s for it to run its own
///      graceful shutdown (it closes the station browser, flushing sign-ins, reaps its children, releases its claim).
///      A sidecar that does not answer is not waited for.
///   2. end the sidecar process if it is still there (unix: SIGTERM, 4 s, SIGKILL; Windows: TerminateProcess) and wait
///      for it, so it is gone when this returns;
///   3. end what it left behind (Windows: every process still in the station's job; sidecar_startup end_leftovers),
///      sparing one that shows a window on the user's screen; every process decided about gets a startup.log line.
/// The caller decides about the guardian (shutting_down / recovery_in_progress) BEFORE calling. Returns the stopped
/// sidecar's pid (None = there was none).
pub(crate) fn stop_station(state: &AppState, how: StopHow, why: &str) -> Option<u32> {
    let asked = how == StopHow::Ask && post_sidecar_quit(state, Duration::from_secs(2));
    if asked {
        let deadline = Instant::now() + Duration::from_millis(3500);
        while Instant::now() < deadline {
            let exited = state
                .sidecar
                .lock()
                .ok()
                .map(|mut guard| match guard.as_mut() {
                    Some(child) => matches!(child.try_wait(), Ok(Some(_))),
                    None => true,
                })
                .unwrap_or(true);
            if exited {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    // take it out under the lock, end it after releasing (a respawn takes the same lock)
    let mut owned = state.sidecar.lock().ok().and_then(|mut guard| guard.take())?;
    let pid = owned.id();
    let left_on_its_own = matches!(owned.try_wait(), Ok(Some(_)));
    if !left_on_its_own {
        terminate_sidecar_child(&mut owned);
    }
    let left = owned.end_leftovers();
    drop(owned);
    log_startup(
        &state.startup_log,
        format!(
            "station-stop: pid={pid} {} ({why})",
            match (asked, left_on_its_own) {
                (true, true) => "shut down cleanly when asked",
                (true, false) => "asked to quit, then ended",
                (false, true) => "had already exited",
                (false, false) => "ended without asking",
            }
        ),
    );
    for line in left.log_lines("station-stop") {
        log_startup(&state.startup_log, line);
    }
    Some(pid)
}

/// How long a quit waits for ERASE EVERYTHING before it goes ahead anyway. A normal erase takes seconds.
const ERASE_QUIT_LIMIT: Duration = Duration::from_secs(10 * 60);

/// ERASE EVERYTHING is finished before StarNet quits: nothing on the next launch would finish it. Worker threads only,
/// never the event loop, which the erase needs to clear the window's own storage. True = an erase was running.
pub(crate) fn wait_for_erase(state: &AppState) -> bool {
    if !state.erase_hold.running() {
        return false;
    }
    log_startup(
        &state.startup_log,
        "quit: ERASE EVERYTHING is still running; StarNet quits when it is done",
    );
    let done = state.erase_hold.wait(ERASE_QUIT_LIMIT);
    log_startup(
        &state.startup_log,
        if done {
            "quit: the erase is done"
        } else {
            "quit: the erase is still running after 10 minutes; quitting anyway"
        },
    );
    true
}

/// Shut down in-flight work without persisting an emergency stop. The sidecar
/// drains active runs and records the results. An explicit Pause survives Quit.
pub(crate) fn drain_and_kill_sidecar(state: &AppState) {
    wait_for_erase(state);
    state.shutting_down.store(true, Ordering::SeqCst);
    stop_sidecar_gracefully(state);
}

/// Finish a close decision whose outcome is "keep the supervised process alive in the tray".
/// Two invariants make tray residency honest:
///   1. `close_exit_pending` is cleared — the decision is made, so the one-shot veto must not
///      linger and swallow a later, unrelated exit request.
///   2. The `main` webview window must still exist: every reveal path (tray Open, a second
///      launch's single-instance signal) addresses `get_webview_window("main")`. If the window
///      was destroyed, "residency" would be an unrevealable background process the user can only
///      end from Task Manager — so full-quit instead. The tray must never claim an Open it
///      cannot perform.
pub(crate) fn stay_resident_or_quit(app: &AppHandle, st: &AppState, why: &str) {
    st.close_exit_pending.store(false, Ordering::SeqCst);
    if app.get_webview_window("main").is_some() {
        // it stays: a `starnet` arriving from now on simply attaches (no longer told StarNet is closing)
        st.terminal_closing.store(false, Ordering::SeqCst);
        log_startup(
            &st.startup_log,
            format!("close-request: staying resident ({why})"),
        );
        return;
    }
    log_startup(
        &st.startup_log,
        format!("close-request: {why}, but the main window is gone — unrevealable residency; quitting fully"),
    );
    drain_and_kill_sidecar(st);
    app.exit(0);
}

/// This close would end the runs of `working` agents: bring the window back and let the page ask (quitguard.js: STAY /
/// CLOSE ANYWAY, which destroys the window and quits through ExitRequested). The same for words nobody could keep
/// (close_ask.rs). False = go on and quit: nobody is working and nothing would be lost,
/// there is no window to ask in, or the last ask was never answered.
pub(crate) fn ask_before_quit(app: &AppHandle, st: &AppState, working: u64) -> bool {
    use tauri::Emitter;
    let unsaved = st.close_ask.unsaved();
    if app.get_webview_window("main").is_none() || !st.close_ask.begin(working) {
        if working > 0 || unsaved {
            log_startup(
                &st.startup_log,
                format!("close-request: {working} agent(s) working, unsaved words: {unsaved}, but the window could not ask; quitting"),
            );
        }
        return false;
    }
    log_startup(
        &st.startup_log,
        format!("close-request: {working} agent(s) working, unsaved words: {unsaved}; asking before StarNet closes"),
    );
    // decided: CLOSE ANYWAY's own exit must not be held back as this close's would have been
    st.close_exit_pending.store(false, Ordering::SeqCst);
    show_main_window(app);
    let _ = app.emit_to("main", close_ask::CLOSE_ASK_EVENT, serde_json::json!({ "working": working, "unsaved": unsaved }));
    true
}

/// What a window close decides once the window is hidden (Lane 4D), as one function so the end of the terminal
/// sessions a StarNet ran for (terminal_sessions_over) decides exactly the same way: the close-to-tray preference
/// or REAL armed work keeps the supervised station resident in the tray; nothing armed (or no sidecar listening)
/// is a full quit; a live but unreadable sidecar fails OPEN (killing it could destroy armed work). No hidden
/// daemon, no claim the harness can't prove. `person`: someone pressed the X, so a quit that would end running
/// agents asks first; the end of a terminal session never opens a window by itself.
pub(crate) fn decide_close(app: &AppHandle, st: &AppState, person: bool) {
    let close_to_tray = lifecycle_preferences_snapshot(st).close_to_tray;
    log_startup(
        &st.startup_log,
        format!("close-request: close_to_tray={close_to_tray}"),
    );
    if close_to_tray {
        // Explicit authority to keep the supervised process alive even when no scheduled
        // work is armed. Tray Quit remains the only full-stop action in this mode.
        stay_resident_or_quit(app, st, "close-to-tray preference");
        return;
    }
    // The window is hidden while an erase finishes; opening StarNet again meanwhile keeps it open.
    if wait_for_erase(st)
        && app
            .get_webview_window("main")
            .is_some_and(|win| win.is_visible().unwrap_or(false))
    {
        stay_resident_or_quit(app, st, "opened again while an erase finished");
        return;
    }
    // The end of a terminal session opens no window to ask in: with words nobody could keep, StarNet stays beside the clock.
    if !person && st.close_ask.unsaved() {
        stay_resident_or_quit(app, st, "unsaved words this computer could not keep");
        return;
    }
    let mut probe = probe_lifecycle_armed(st.port, &st.api_token, Duration::from_millis(1500));
    if matches!(probe, LifecycleProbe::Ambiguous) {
        // One retry before deciding — a single slow poll must not park the app in the
        // tray forever when the sidecar is actually healthy and idle.
        probe = probe_lifecycle_armed(st.port, &st.api_token, Duration::from_millis(1500));
    }
    match probe {
        LifecycleProbe::Armed(l) if l.armed => {
            stay_resident_or_quit(app, st, "armed background work");
        }
        LifecycleProbe::Ambiguous => {
            // Alive but unwell — fail OPEN (killing could destroy armed work).
            stay_resident_or_quit(app, st, "armed state ambiguous");
        }
        LifecycleProbe::Armed(l) if person && ask_before_quit(app, st, l.working) => {}
        LifecycleProbe::NotRunning if person && ask_before_quit(app, st, 0) => {}
        _ => {
            // Armed{armed:false} or NotRunning: window-close is a full quit.
            drain_and_kill_sidecar(st);
            app.exit(0);
        }
    }
}

/// Started for the terminal (terminal_session.rs): every 2 s, drop the `starnet` sessions that have exited. When none
/// is left on two ticks running, decide once (terminal_sessions_over) — the extra tick is the grace a `starnet`
/// started right after the last one ended needs to join (a script's next line; ctrl+c and run it again). A crashed
/// or closed terminal counts as ended — the app watches the process and never waits for a goodbye. Stops once that
/// decision is made, or a window close found no session left.
pub(crate) fn watch_terminal_sessions(app: AppHandle) {
    std::thread::spawn(move || {
        let mut quiet_ticks = 0u32;
        loop {
            std::thread::sleep(Duration::from_secs(2));
            let Some(state) = app.try_state::<AppState>() else {
                return;
            };
            let st = state.inner();
            if st.shutting_down.load(Ordering::SeqCst) {
                return;
            }
            let over = {
                let mut pids = st
                    .terminal_pids
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                if !st.launched_for_terminal.load(Ordering::SeqCst) {
                    return;
                }
                pids.retain(|pid| terminal_session::terminal_running(*pid));
                if pids.is_empty() {
                    quiet_ticks += 1;
                } else {
                    quiet_ticks = 0;
                }
                // one decision: from here this StarNet is no longer the terminal's. A `starnet` that arrives while it
                // closes is told so (terminal_closing) and starts StarNet again once this one has quit.
                let decide = quiet_ticks >= 2 && st.launched_for_terminal.swap(false, Ordering::SeqCst);
                if decide {
                    st.terminal_closing.store(true, Ordering::SeqCst);
                }
                decide
            };
            if over {
                terminal_sessions_over(&app, st);
                return;
            }
        }
    });
}

/// Is a `starnet` session this StarNet runs for still alive? (The ones that have exited are dropped.)
pub(crate) fn terminal_sessions_live(st: &AppState) -> bool {
    let mut pids = st
        .terminal_pids
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if !st.launched_for_terminal.load(Ordering::SeqCst) {
        return false;
    }
    pids.retain(|pid| terminal_session::terminal_running(*pid));
    !pids.is_empty()
}

/// Every `starnet` session this StarNet ran for has ended. If nobody has opened the window meanwhile, decide exactly
/// as a window close does — a station with routines armed (or the close-to-tray preference) stays in the tray and an
/// idle one quits, leaving nothing running unseen. A window that is open is a person's: the terminal never closes it.
pub(crate) fn terminal_sessions_over(app: &AppHandle, st: &AppState) {
    let visible = app
        .get_webview_window("main")
        .map(|w| w.is_visible().unwrap_or(false))
        .unwrap_or(false);
    if visible {
        st.terminal_closing.store(false, Ordering::SeqCst);
        log_startup(
            &st.startup_log,
            "terminal-done: the starnet sessions ended, but StarNet was opened meanwhile; it stays as it is",
        );
        return;
    }
    st.startup_reveal.cancel();
    log_startup(
        &st.startup_log,
        "terminal-done: every starnet session it ran for has ended; deciding as a window close",
    );
    decide_close(app, st, false);
}

/// A second launch with the terminal's flags: another `starnet` session attaching to the running station. A StarNet
/// the terminal started runs for this session too, so the first one ending never closes the station under it; a
/// StarNet a person started (or one that stays in the tray) is theirs and only notes it. Never a window, either way.
/// Every outcome is logged with the session's pid — bin/starnet.js reads it to confirm its join (review 0.14.1, F7).
pub(crate) fn join_terminal_session(app: &AppHandle, pid: u32) {
    enum Join {
        Joined,
        Starting,
        Closing,
        NotTracked,
    }
    let outcome = match app.try_state::<AppState>() {
        // setup has not managed its state yet (it may be waiting on the startup-failure dialog): keep the pid until
        // it has, so this session is tracked like the one that started StarNet (review 0.14.1, F6)
        None => {
            if pid > 0 {
                EARLY_TERMINAL_JOINS
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .push(pid);
            }
            Join::Starting
        }
        Some(state) => {
            let st = state.inner();
            let mut pids = st
                .terminal_pids
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if pid > 0 && st.launched_for_terminal.load(Ordering::SeqCst) {
                if !pids.contains(&pid) {
                    pids.push(pid);
                }
                Join::Joined
            } else if st.terminal_closing.load(Ordering::SeqCst) {
                Join::Closing
            } else {
                Join::NotTracked
            }
        }
    };
    log_startup(
        &startup_log_path(app),
        match outcome {
            Join::Joined => format!("second-launch --background: starnet session pid {pid} joins the station the terminal started"),
            Join::Starting => format!("second-launch --background: starnet session pid {pid} joins once StarNet has started"),
            Join::Closing => format!("second-launch --background: starnet session pid {pid} arrived while StarNet is closing (its starnet sessions ended); start StarNet again once it has quit"),
            Join::NotTracked => format!("second-launch --background: starnet session pid {pid}: this StarNet is a person's or stays in the tray; a terminal ending never closes it"),
        },
    );
}

/// The init script every main-window document runs first.
/// LAUNCH OVERLAP (2026-11-30): the window opens while the engine still boots (start_engine_beside_window).
/// `__STARNET_ENGINE_READY__` settles when the engine answers /api/health PROMPTLY (within 1 s; any status, `no-cors`,
/// so a CORS rule can never read as "down"), or 8 s after its first answer. A just-listening engine is busy for seconds

#[cfg(test)]
mod sidecar_reap_tests {
    use super::*;

    #[test]
    fn desktop_owned_env_replaces_poisoned_brand_aliases() {
        fn explicit_env(command: &Command, name: &str) -> Option<String> {
            command
                .get_envs()
                .find(|(key, _)| *key == OsStr::new(name))
                .and_then(|(_, value)| value)
                .map(|value| value.to_string_lossy().into_owned())
        }

        let mut command = Command::new("node");
        command.env("STARNET_PORT", "poisoned-parent-value");
        set_sidecar_branded_env(&mut command, "SKYNET_PORT", "60874");
        assert_eq!(
            explicit_env(&command, "SKYNET_PORT").as_deref(),
            Some("60874")
        );
        assert_eq!(
            explicit_env(&command, "STARNET_PORT").as_deref(),
            Some("60874")
        );

        command.env("SKYNET_API_TOKEN", "stale-legacy-value");
        set_sidecar_branded_env(&mut command, "STARNET_API_TOKEN", "fresh-launch-token");
        assert_eq!(
            explicit_env(&command, "SKYNET_API_TOKEN").as_deref(),
            Some("fresh-launch-token")
        );
        assert_eq!(
            explicit_env(&command, "STARNET_API_TOKEN").as_deref(),
            Some("fresh-launch-token")
        );
    }

    #[test]
    fn dev_path_fallback_is_never_reapable() {
        // node_binary()'s dev fallback is a bare relative "node" resolved via PATH. Reaping by
        // it would match EVERY node.exe on the machine — must be refused.
        assert!(!is_reapable_node_path(Path::new("node")));
        assert!(!is_reapable_node_path(Path::new("node.exe")));
        assert!(!is_reapable_node_path(Path::new("bin/node.exe")));
    }

    #[cfg(windows)]
    #[test]
    fn bundled_absolute_path_is_reapable() {
        assert!(is_reapable_node_path(Path::new(
            r"C:\Program Files\StarNet\node.exe"
        )));
    }

    #[cfg(not(windows))]
    #[test]
    fn bundled_absolute_path_is_reapable() {
        assert!(is_reapable_node_path(Path::new("/opt/starnet/node")));
    }

    /// Ambient end-to-end proof (spawns and terminates REAL processes) — excluded from the
    /// default test run; execute explicitly with `cargo test -- --ignored`. Copies node.exe to
    /// a unique temp "bundled" path and starts three processes: an ORPHAN from it (its parent
    /// exits at once), one from it with a LIVE parent (this test, standing in for the `starnet`
    /// CLI, which runs on the bundled node), and a bystander from the system node. The reap must
    /// kill exactly the orphan.
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn reap_terminates_only_orphans_from_the_exact_path() {
        let node_on_path = std::env::var_os("PATH").and_then(|paths| {
            std::env::split_paths(&paths)
                .map(|d| d.join("node.exe"))
                .find(|p| p.exists())
        });
        let Some(src) = node_on_path else {
            eprintln!("node.exe not on PATH — nothing to prove here, skipping");
            return;
        };
        let dir = std::env::temp_dir().join(format!(
            "starnet-reap-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let bundled = dir.join("node.exe");
        std::fs::copy(&src, &bundled).unwrap();

        let idle = ["-e", "setInterval(function(){}, 1000)"];
        // the orphan: started by a short-lived node that exits at once, so its parent pid is dead
        let starter = "const c=require('child_process').spawn(process.argv[1],['-e','setInterval(function(){},1000)'],{detached:true,stdio:'ignore'});c.unref();console.log(c.pid)";
        let out = Command::new(&src)
            .args(["-e", starter, bundled.to_str().unwrap()])
            .output()
            .unwrap();
        let orphan: u32 = String::from_utf8_lossy(&out.stdout)
            .trim()
            .parse()
            .expect("orphan pid");
        let mut owned = Command::new(&bundled).args(idle).spawn().unwrap();
        let mut bystander = Command::new(&src).args(idle).spawn().unwrap();
        std::thread::sleep(Duration::from_millis(400));

        let reaped = reap_orphan_sidecars(&bundled, &[], &None);
        assert_eq!(reaped, 1, "exactly the planted orphan is reaped");

        std::thread::sleep(Duration::from_millis(400));
        assert!(
            !terminal_session::terminal_running(orphan),
            "the orphan running from the bundled path must be terminated"
        );
        assert!(
            matches!(owned.try_wait(), Ok(None)),
            "a bundled-node process with a live parent (the starnet CLI) must never be touched"
        );
        assert!(
            matches!(bystander.try_wait(), Ok(None)),
            "node from a DIFFERENT path must never be touched"
        );

        let _ = owned.kill();
        let _ = owned.wait();
        let _ = bystander.kill();
        let _ = bystander.wait();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn image_path_match_is_case_insensitive_but_exact() {
        // QueryFullProcessImageNameW may report different casing than our resolved path;
        // same_path must still match — while a DIFFERENT node install must not.
        assert!(same_path(
            Path::new(r"C:\PROGRAM FILES\StarNet\NODE.EXE"),
            Path::new(r"C:\Program Files\StarNet\node.exe"),
        ));
        assert!(!same_path(
            Path::new(r"C:\Program Files\nodejs\node.exe"),
            Path::new(r"C:\Program Files\StarNet\node.exe"),
        ));
    }
}

