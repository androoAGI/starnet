//! Tauri IPC commands for artifact open/reveal, host desk confirmation, and navigation/CSP guards (Wave 6A).
use super::*;

pub(crate) fn path_is_within(path: &Path, root: &Path) -> bool {
    let path = strip_verbatim(path);
    let root = strip_verbatim(root);
    #[cfg(windows)]
    {
        let path = path.to_string_lossy().to_lowercase();
        let root = root.to_string_lossy().to_lowercase();
        path == root || path.starts_with(&(root + "\\"))
    }
    #[cfg(not(windows))]
    {
        path == root || path.starts_with(&root)
    }
}

pub(crate) fn artifact_path_hits_hard_floor(path: &Path) -> bool {
    path.components().any(|component| {
        let value = component.as_os_str().to_string_lossy().to_ascii_lowercase();
        value == ".git" || value == ".env" || value.starts_with(".env.")
    })
}

pub(crate) fn artifact_roots(workspaces: &Path) -> Vec<PathBuf> {
    let mut roots = vec![workspaces.to_path_buf()];
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from);
    if let Some(home) = home {
        roots.push(home);
    }

    // The workspace and home roots cover agent-owned files plus user-chosen local output
    // folders. Standing path:<root> grants extend that set to trusted projects or drives.
    // Read the same secret-free allowlist the sidecar owns so those deliverables can still
    // be opened from COMMS. A missing/torn file contributes no extra roots: fail closed.
    let allow_file = workspaces.join("permissions.allow.json");
    if let Ok(raw) = std::fs::read_to_string(allow_file) {
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(rows) = value.get("allow").and_then(|row| row.as_array()) {
                for row in rows.iter().filter_map(|row| row.as_str()) {
                    if let Some(root) = row.strip_prefix("path:") {
                        if !root.trim().is_empty() {
                            roots.push(PathBuf::from(root));
                        }
                    }
                }
            }
        }
    }
    roots
}

pub(crate) fn resolve_artifact_path(
    workspaces: &Path,
    agent_id: Option<&str>,
    raw_path: &str,
) -> Result<PathBuf, String> {
    let raw = raw_path.trim();
    if raw.is_empty() || raw.contains('\0') {
        return Err("artifact path is empty or invalid".to_string());
    }
    if raw.starts_with("\\\\") || raw.starts_with("//") {
        return Err("network artifact paths are not supported".to_string());
    }

    let supplied = PathBuf::from(raw);
    let supplied_is_absolute = supplied.is_absolute();
    let relative_root;
    let candidate = if supplied_is_absolute {
        relative_root = None;
        supplied
    } else {
        let agent = agent_id.unwrap_or("agent");
        if !agent
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-')
            || agent.is_empty()
            || agent.len() > 40
        {
            return Err("invalid artifact owner".to_string());
        }
        let root = workspaces.join(agent);
        relative_root = Some(root.clone());
        root.join(supplied)
    };
    if artifact_path_hits_hard_floor(&candidate) {
        return Err("protected station paths cannot be opened".to_string());
    }

    let canonical = std::fs::canonicalize(&candidate)
        .map(|path| strip_verbatim(&path))
        .map_err(|_| "the saved artifact no longer exists".to_string())?;
    if artifact_path_hits_hard_floor(&canonical) {
        return Err("protected station paths cannot be opened".to_string());
    }

    let mut allowed = false;
    if let Some(root) = relative_root {
        if let Ok(root) = std::fs::canonicalize(root).map(|path| strip_verbatim(&path)) {
            allowed = path_is_within(&canonical, &root);
        }
    } else {
        for root in artifact_roots(workspaces) {
            if let Ok(root) = std::fs::canonicalize(root).map(|path| strip_verbatim(&path)) {
                if path_is_within(&canonical, &root) {
                    allowed = true;
                    break;
                }
            }
        }
    }
    if !allowed {
        return Err("artifact is outside the station workspace and trusted folders".to_string());
    }
    Ok(canonical)
}

pub(crate) fn safe_native_artifact_extension(path: &Path) -> bool {
    let ext = path
        .extension()
        .and_then(OsStr::to_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(
        ext.as_str(),
        "md" | "markdown"
            | "txt"
            | "rst"
            | "pdf"
            | "csv"
            | "tsv"
            | "json"
            | "yaml"
            | "yml"
            | "doc"
            | "docx"
            | "xls"
            | "xlsx"
            | "ppt"
            | "pptx"
            | "odt"
            | "ods"
            | "odp"
            | "rtf"
            | "png"
            | "jpg"
            | "jpeg"
            | "gif"
            | "webp"
            | "bmp"
            | "svg"
            | "mp3"
            | "m4a"
            | "ogg"
            | "wav"
            | "flac"
            | "opus"
            | "mp4"
            | "webm"
            | "mov"
            | "mkv"
            | "avi"
    )
}

/// Marker the frontend keys off to tell "the user said no at the native prompt" apart from
/// a real failure (a declined open must NOT trigger the browser-preview fallback).
pub(crate) const HOST_GESTURE_DECLINED: &str = "declined at the host confirmation";

/// Host-boundary human gesture (docs/MISTAKES.md law: "a token, renderer IPC call, or tool
/// annotation is not a human gesture"). Every renderer-callable OS-launch command must obtain
/// an exact, one-shot, NON-CACHEABLE confirmation from a blocking native dialog that names
/// the canonical resolved path and the action, minted by the host at the moment of the call.
/// Nothing is remembered between calls — the next launch asks again. This is an ADDITIONAL
/// gate on top of the path jail and the non-executable extension allowlist, never a
/// replacement for them.
///
/// Must be called off the main thread (Tauri v2 dialogs dispatch to the main thread and
/// block the caller) — both callers are `async` commands, which run on the async runtime.
pub(crate) fn confirm_host_launch(app: &tauri::AppHandle, title: &str, body: &str, verb: &str) -> bool {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
    app.dialog()
        .message(body)
        .title(title)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            verb.to_string(),
            "Cancel".to_string(),
        ))
        .blocking_show()
}

/// Open a proven, non-executable deliverable with the user's OS file association. The
/// renderer supplies the artifact identity, not an unrestricted command: this re-resolves
/// relative paths beneath the owning agent workspace, canonicalizes symlinks, and accepts
/// absolute paths only beneath the user's home or a standing trusted-project root.
/// The spawn itself is gated behind a blocking native host dialog naming the exact resolved
/// path — renderer clicks are not host gestures, and the answer is never cached.
/// `async` so the blocking dialog runs on the async runtime, not the main thread.
#[tauri::command]
pub(crate) async fn starnet_open_artifact(
    path: String,
    agent_id: Option<String>,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let artifact = resolve_artifact_path(&state.workspaces, agent_id.as_deref(), &path)?;
    if !artifact.is_file() {
        return Err("that artifact is not a file".to_string());
    }
    if !safe_native_artifact_extension(&artifact) {
        return Err("that file type stays in the station preview for safety".to_string());
    }
    let body = format!(
        "Open this file with its system default app?\n\n{}",
        artifact.display()
    );
    if !confirm_host_launch(&app, "StarNet — open file", &body, "Open") {
        return Err(format!("open {HOST_GESTURE_DECLINED}"));
    }

    #[cfg(windows)]
    Command::new("rundll32.exe")
        .arg("url.dll,FileProtocolHandler")
        .arg(&artifact)
        .spawn()
        .map_err(|e| format!("Failed to open artifact: {e}"))?;

    #[cfg(target_os = "macos")]
    Command::new("open")
        .arg(&artifact)
        .spawn()
        .map_err(|e| format!("Failed to open artifact: {e}"))?;

    #[cfg(all(unix, not(target_os = "macos")))]
    Command::new("xdg-open")
        .arg(&artifact)
        .spawn()
        .map_err(|e| format!("Failed to open artifact: {e}"))?;

    Ok(())
}

/// Reveal a proven deliverable in Explorer/Finder (or open its containing directory on
/// Linux). Directories are opened directly so the existing Workshop "open folder" action
/// uses the same constrained command. Same host-gesture gate as `starnet_open_artifact`:
/// a blocking native dialog names the exact resolved path before anything spawns.
#[tauri::command]
pub(crate) async fn starnet_reveal_path(
    path: String,
    agent_id: Option<String>,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let artifact = resolve_artifact_path(&state.workspaces, agent_id.as_deref(), &path)?;
    let is_dir = artifact.is_dir();
    let body = format!(
        "{} in the system file manager?\n\n{}",
        if is_dir {
            "Open this folder"
        } else {
            "Reveal this file"
        },
        artifact.display()
    );
    if !confirm_host_launch(&app, "StarNet — reveal in folder", &body, "Reveal") {
        return Err(format!("reveal {HOST_GESTURE_DECLINED}"));
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut command = Command::new("explorer.exe");
        if is_dir {
            command.arg(&artifact);
        } else {
            // Raw, not `.arg`: std would wrap a path with spaces as one quoted token
            // (`"/select,C:\a b\x.md"`), which Explorer does not read as the /select switch.
            command.raw_arg(explorer_select_arg(&artifact));
        }
        command
            .spawn()
            .map_err(|e| format!("Failed to reveal artifact: {e}"))?;
    }

    #[cfg(target_os = "macos")]
    {
        let mut command = Command::new("open");
        if !is_dir {
            command.arg("-R");
        }
        command
            .arg(&artifact)
            .spawn()
            .map_err(|e| format!("Failed to reveal artifact: {e}"))?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    Command::new("xdg-open")
        .arg(if is_dir {
            artifact.clone()
        } else {
            artifact
                .parent()
                .map(Path::to_path_buf)
                .ok_or_else(|| "artifact has no containing folder".to_string())?
        })
        .spawn()
        .map_err(|e| format!("Failed to reveal artifact: {e}"))?;

    Ok(())
}

/// Explorer's select switch for one file: `/select,"<path>"`, quoting only the path so a
/// path with spaces still parses as the switch. Passed with `raw_arg`. A Windows path
/// cannot contain `"`, so the quotes cannot be closed early by the path itself.
#[cfg(any(windows, test))]
pub(crate) fn explorer_select_arg(path: &Path) -> String {
    format!("/select,\"{}\"", path.display())
}

/// THE DESK PROOF (GHSA-2hpj-9wm7-rvg5 #1). The sidecar refuses an AUTHORITY change (FULL BYPASS on, a FULL ACCESS or
/// ALWAYS answer, a standing grant, raising an agent to full access, Remote on, a pairing code, approving a phone) until
/// this shell reports that a person confirmed it here: a renderer click or a page token is not a host gesture (the law
/// confirm_host_launch keeps). The page passes the challenge the sidecar issued (sidecar/deskproof.js); this command shows
/// its words in a blocking native dialog and, only on yes, reports them back with the per-launch IPC token
/// (POST /api/desk/approve), which no page and no child process holds. The sidecar accepts the approval only for the
/// exact words it issued, so a page cannot show one thing and approve another. Nothing is cached: the next change asks again.
#[tauri::command]
pub(crate) async fn starnet_desk_confirm(
    id: String,
    title: String,
    summary: String,
    verb: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    desk_confirm_words_ok(&id, &title, &summary, &verb)?;
    if !confirm_host_launch(&app, &title, &summary, &verb) {
        return Err(format!("desk confirmation {HOST_GESTURE_DECLINED}"));
    }
    let body = serde_json::json!({
        "id": id,
        "title": title,
        "summary": summary,
        "verb": verb,
    })
    .to_string();
    post_sidecar_json(&state, "/api/desk/approve", &body, "desk confirmation")
}

/// The challenge a page hands over must look like one the sidecar issues: an id of its shape, and words with no control
/// character but a line break, within the sidecar's caps. Anything else is refused before any dialog shows.
pub(crate) fn desk_confirm_words_ok(id: &str, title: &str, summary: &str, verb: &str) -> Result<(), String> {
    let id_ok = id.len() >= 19
        && id.len() <= 67
        && id.starts_with("dc_")
        && id[3..]
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    let clean = |s: &str, max: usize| {
        !s.trim().is_empty()
            && s.chars().count() <= max
            && !s.chars().any(|c| c.is_control() && c != '\n')
    };
    if !id_ok || !clean(title, 120) || !clean(summary, 1200) || !clean(verb, 40) {
        return Err("that confirmation is not one StarNet issued".to_string());
    }
    Ok(())
}

#[cfg(test)]
mod artifact_open_tests {
    use super::{
        explorer_select_arg, resolve_artifact_path, safe_native_artifact_extension, strip_verbatim,
    };
    use std::path::Path;

    #[test]
    fn explorer_select_arg_quotes_only_the_path() {
        assert_eq!(
            explorer_select_arg(Path::new(r"C:\My Files\r.md")),
            r#"/select,"C:\My Files\r.md""#
        );
        assert_eq!(
            explorer_select_arg(Path::new(r"C:\work\report.md")),
            r#"/select,"C:\work\report.md""#
        );
        assert_eq!(
            explorer_select_arg(Path::new(r"C:\Users\Zoë\Dokumente\Bericht ü.md")),
            r#"/select,"C:\Users\Zoë\Dokumente\Bericht ü.md""#
        );
        assert_eq!(
            explorer_select_arg(Path::new(r"C:\R&D\a & b.md")),
            r#"/select,"C:\R&D\a & b.md""#
        );
    }

    fn temp_root() -> std::path::PathBuf {
        std::env::temp_dir().join(format!(
            "starnet-artifact-open-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|duration| duration.as_nanos())
                .unwrap_or(0)
        ))
    }

    #[test]
    fn resolves_only_existing_files_inside_the_owning_agent_workspace() {
        let root = temp_root();
        let workspaces = root.join("workspaces");
        let owned = workspaces.join("nova").join("reports").join("handoff.md");
        let escaped = workspaces.join("outside.md");
        std::fs::create_dir_all(owned.parent().unwrap()).unwrap();
        std::fs::write(&owned, b"handoff").unwrap();
        std::fs::write(&escaped, b"outside").unwrap();

        let resolved = resolve_artifact_path(&workspaces, Some("nova"), "reports/handoff.md")
            .expect("owned deliverable resolves");
        assert_eq!(
            resolved,
            strip_verbatim(&std::fs::canonicalize(&owned).unwrap())
        );
        assert!(resolve_artifact_path(&workspaces, Some("nova"), "../outside.md").is_err());
        assert!(
            resolve_artifact_path(&workspaces, Some("../../bad"), "reports/handoff.md").is_err()
        );

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn refuses_protected_and_executable_artifacts() {
        let root = temp_root();
        let workspaces = root.join("workspaces");
        let protected = workspaces.join("nova").join(".env");
        std::fs::create_dir_all(protected.parent().unwrap()).unwrap();
        std::fs::write(&protected, b"secret").unwrap();

        assert!(resolve_artifact_path(&workspaces, Some("nova"), ".env").is_err());
        assert!(safe_native_artifact_extension(Path::new("handoff.md")));
        assert!(!safe_native_artifact_extension(Path::new("installer.exe")));
        assert!(!safe_native_artifact_extension(Path::new("script.ps1")));

        let _ = std::fs::remove_dir_all(root);
    }
}

/// The main window may only navigate within the bundled app origin: `tauri://localhost` (macOS/Linux)
/// or `http(s)://tauri.localhost` (Windows WebView2). Everything else — a dragged-in link, a stray
/// `location = …` — is refused, so no foreign page ever runs in the token-bearing window.
///
/// ONE exception, for FRAMES: the BROWSER window shows pages an agent made inside a sandboxed iframe served
/// by this app's own sidecar (`http://127.0.0.1:<sidecar port>/view/…` and `/workshop-run/…`). WebKit on
/// macOS and WebKitGTK on Linux ask this guard about EVERY frame's navigation (WebView2 asks only about the
/// main frame), so without the exception those pages never load there (2026-09-30 release review). The
/// exception is exactly that loopback origin and the sidecar's SANDBOXED page routes — the BROWSER window's
/// /view/ and /workshop-run/, and the APPS / plugin windows' /plugin-ui/, /plugin-draft/ and /app-ui/ (read from
/// wry 0.55.1 wkwebview/navigation.rs 2026-10-01: navigation_policy has NO main-frame filter, so on macOS those
/// windows were cancelled too). Every one is served with a CSP `sandbox` header (opaque origin, no token, no top
/// navigation), so even a main-frame load of one could not reach the app's privileges.
pub(crate) fn is_app_navigation(url: &tauri::Url, sidecar_port: u16) -> bool {
    match url.scheme() {
        "tauri" => true,
        "http" | "https" if url.host_str() == Some("tauri.localhost") => true,
        "http" => is_sidecar_page(url, sidecar_port),
        _ => false,
    }
}

pub(crate) fn is_sidecar_page(url: &tauri::Url, sidecar_port: u16) -> bool {
    sidecar_port != 0
        && url.host_str() == Some("127.0.0.1")
        && url.port() == Some(sidecar_port)
        && url.username().is_empty()
        && url.password().is_none()
        && SIDECAR_PAGE_ROUTES.iter().any(|route| url.path().starts_with(route))
}

/// The sidecar's sandboxed page routes a frame of the main window may load (see is_app_navigation).
pub(crate) const SIDECAR_PAGE_ROUTES: [&str; 5] = ["/view/", "/workshop-run/", "/plugin-ui/", "/plugin-draft/", "/app-ui/"];

#[cfg(test)]
mod navigation_guard_tests {
    use super::is_app_navigation;

    fn ok(s: &str) -> bool {
        is_app_navigation(&tauri::Url::parse(s).expect("valid url"), 8787)
    }

    #[test]
    fn app_origin_is_allowed() {
        assert!(ok("tauri://localhost/index.html"));
        assert!(ok("http://tauri.localhost/index.html"));
        assert!(ok("https://tauri.localhost/index.html?x=1#y"));
    }

    #[test]
    fn foreign_pages_are_refused() {
        assert!(!ok("https://evil.example/login"));
        assert!(!ok("http://127.0.0.1:8787/"));
        assert!(!ok("http://tauri.localhost.evil.example/"));
        assert!(!ok("file:///C:/Users/x/page.html"));
        assert!(!ok("javascript:alert(1)"));
        assert!(!ok("data:text/html,hi"));
    }

    #[test]
    fn agent_pages_from_this_sidecar_load_in_the_browser_window() {
        // macOS / Linux ask the guard about every frame: the BROWSER window's sandboxed iframe must pass
        assert!(ok("http://127.0.0.1:8787/view/~t/st1.abc/nova/site/index.html"));
        assert!(ok("http://127.0.0.1:8787/workshop-run/~t/st1.abc/nova/r1/index.html"));
        // …and the APPS / plugin windows, which frame the same way (macOS asks about their frames too)
        assert!(ok("http://127.0.0.1:8787/plugin-ui/~t/st1.abc/weather/0123abcd/index.html"));
        assert!(ok("http://127.0.0.1:8787/plugin-draft/~t/st1.abc/weather/0123abcd/index.html"));
        assert!(ok("http://127.0.0.1:8787/app-ui/~t/st1.abc/notes/0123abcd/index.html"));
        assert!(!ok("http://127.0.0.1:9999/app-ui/~t/st1.abc/notes/0123abcd/index.html"));
        assert!(!ok("http://127.0.0.1:8787/app-uix/x"));
        // …and nothing wider: the API, another port, another host, https, credentials, look-alike paths
        assert!(!ok("http://127.0.0.1:8787/api/file?agent=a&path=x"));
        assert!(!ok("http://127.0.0.1:8787/"));
        assert!(!ok("http://127.0.0.1:9999/view/~t/x/nova/a.html"));
        assert!(!ok("http://localhost:8787/view/~t/x/nova/a.html"));
        assert!(!ok("https://127.0.0.1:8787/view/~t/x/nova/a.html"));
        assert!(!ok("http://user:pw@127.0.0.1:8787/view/~t/x/nova/a.html"));
        assert!(!ok("http://127.0.0.1:8787/viewer/x"));
        assert!(!is_app_navigation(&tauri::Url::parse("http://127.0.0.1:0/view/x").unwrap(), 0));
    }
}

#[cfg(test)]
mod csp_pin_tests {
    use super::{pin_config_csp, pin_csp_to_sidecar_port, url_carries_api_token};
    use tauri::utils::config::{Csp, CspDirectiveSources};

    fn shipped_csp() -> String {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("tauri.conf.json parses");
        conf["app"]["security"]["csp"]
            .as_str()
            .expect("csp is a policy string")
            .to_string()
    }

    fn directive<'a>(csp: &'a str, name: &str) -> &'a str {
        csp.split(';')
            .find(|d| d.trim().starts_with(name))
            .unwrap_or_default()
    }

    #[test]
    fn shipped_csp_is_pinned_to_the_one_sidecar_port() {
        let pinned = pin_csp_to_sidecar_port(&shipped_csp(), 51234);
        assert!(!pinned.contains("127.0.0.1:*"), "{pinned}");
        let connect = directive(&pinned, "connect-src");
        assert!(connect.contains("http://127.0.0.1:51234"), "{connect}");
        let script = directive(&pinned, "script-src");
        assert!(script.contains("http://127.0.0.1:51234"), "{script}");
        assert!(!script.contains("'unsafe-inline'"), "{script}");
    }

    #[test]
    fn both_csp_forms_are_pinned() {
        let mut policy = Some(Csp::Policy("connect-src 'self' http://127.0.0.1:*".into()));
        pin_config_csp(&mut policy, 7);
        match policy {
            Some(Csp::Policy(p)) => assert_eq!(p, "connect-src 'self' http://127.0.0.1:7"),
            _ => panic!("policy form lost"),
        }
        let mut map = std::collections::HashMap::new();
        map.insert(
            "connect-src".to_string(),
            CspDirectiveSources::List(vec!["'self'".into(), "http://127.0.0.1:*".into()]),
        );
        map.insert(
            "img-src".to_string(),
            CspDirectiveSources::Inline("'self' http://127.0.0.1:*".into()),
        );
        let mut directive_map = Some(Csp::DirectiveMap(map));
        pin_config_csp(&mut directive_map, 9);
        let rendered = directive_map.unwrap().to_string();
        assert!(!rendered.contains(":*"), "{rendered}");
        assert!(rendered.contains("http://127.0.0.1:9"), "{rendered}");
        let mut none: Option<Csp> = None;
        pin_config_csp(&mut none, 1);
        assert!(none.is_none());
    }

    #[test]
    fn os_browser_never_receives_the_master_token() {
        let tok = "0b7c1f5e-9d1a-4c52-a0a0-2f0f3c9a7e11";
        assert!(url_carries_api_token(
            &format!("http://127.0.0.1:8787/api/file?agent=a&path=x.md&token={tok}"),
            tok
        ));
        assert!(url_carries_api_token(
            &format!("http://127.0.0.1:8787/workshop-run/~t/{tok}/a/r/index.html"),
            tok
        ));
        assert!(!url_carries_api_token(
            "http://127.0.0.1:8787/api/file?agent=a&path=x.md&ticket=st1.abc.0123456789abcdef.x",
            tok
        ));
        assert!(!url_carries_api_token("https://example.com/", ""));
    }
}
