//! Unified loopback HTTP/1.1 client for sidecar mutations, lifecycle probes, and graceful shutdown (Wave 6A).
use super::*;

/// The number of this push, rising for as long as the app runs. A push the station was too busy to answer is given up on
/// here and rolled back, but the station still reads it later: it drops one that arrives after a higher number
/// (sidecar/credential-store.js `push`, handleSetChannelToken), so a given-up key never lands on the one after it.
fn push_number() -> serde_json::Value {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    NEXT.fetch_add(1, Ordering::SeqCst).into()
}

/// Push the live provider config to the already-running sidecar (no restart). The JSON body is
/// authenticated by the per-launch IPC token. Blocks until the sidecar acks, so the config is live
/// before the caller proceeds to a run.
pub(crate) fn push_provider_config(
    state: &AppState,
    provider: &str,
    key: Option<&str>,
    base_url: Option<&str>,
) -> Result<(), String> {
    let mut payload = serde_json::Map::new();
    payload.insert("seq".to_string(), push_number());
    payload.insert(
        "provider".to_string(),
        serde_json::Value::String(normalize_provider(provider).to_string()),
    );
    if let Some(key) = key {
        payload.insert(
            "key".to_string(),
            serde_json::Value::String(key.trim().to_string()),
        );
    }
    if let Some(base_url) = base_url {
        payload.insert(
            "baseUrl".to_string(),
            serde_json::Value::String(base_url.trim().to_string()),
        );
    }
    let body = serde_json::Value::Object(payload).to_string();
    post_sidecar_json(state, "/api/key", &body, "provider configuration")
}

pub(crate) fn push_key(state: &AppState, key: &str) -> Result<(), String> {
    push_provider_config(state, "openrouter", Some(key), None)
}

pub(crate) fn push_provider_key_pool(state: &AppState, provider: &str, keys: &[String]) -> Result<(), String> {
    let body = serde_json::json!({
        "seq": push_number(),
        "provider": normalize_provider(provider),
        "keyPool": keys,
    })
    .to_string();
    post_sidecar_json(state, "/api/key", &body, "provider key pool")
}

pub(crate) fn parse_sidecar_status(response: &[u8]) -> Result<u16, String> {
    let header_end = response
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .ok_or_else(|| "incomplete HTTP acknowledgement".to_string())?;
    let head = std::str::from_utf8(&response[..header_end])
        .map_err(|_| "non-UTF-8 HTTP acknowledgement".to_string())?;
    let line = head
        .lines()
        .next()
        .ok_or_else(|| "empty HTTP acknowledgement".to_string())?;
    let mut parts = line.split_whitespace();
    let version = parts.next().unwrap_or("");
    if version != "HTTP/1.1" && version != "HTTP/1.0" {
        return Err(format!("invalid HTTP acknowledgement: {line}"));
    }
    parts
        .next()
        .ok_or_else(|| format!("missing HTTP status: {line}"))?
        .parse::<u16>()
        .map_err(|_| format!("invalid HTTP status: {line}"))
}

/// Low-level loopback HTTP/1.1 request helper shared by every sidecar mutation, lifecycle probe, halt, and quit call.
/// Eliminates duplicated raw TcpStream formatting, timeout wiring, and bounded read loops across the desktop shell.
enum LoopbackHttpError {
    Connect(std::io::Error),
    Io(String),
}

fn send_loopback_http(
    port: u16,
    method: &str,
    path: &str,
    token_header: &str,
    token: &str,
    body: Option<&str>,
    timeout: Duration,
    read_until_eof: bool,
    max_bytes: usize,
    operation: &str,
) -> Result<Vec<u8>, LoopbackHttpError> {
    use std::io::{Read, Write};
    let head = match body {
        Some(payload) => format!(
            "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n{token_header}: {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            payload.as_bytes().len()
        ),
        None => format!(
            "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n{token_header}: {token}\r\nConnection: close\r\n\r\n"
        ),
    };
    let mut s = TcpStream::connect(("127.0.0.1", port)).map_err(LoopbackHttpError::Connect)?;
    s.set_read_timeout(Some(timeout))
        .map_err(|e| LoopbackHttpError::Io(format!("sidecar {operation} read-timeout setup failed: {e}")))?;
    s.set_write_timeout(Some(timeout))
        .map_err(|e| LoopbackHttpError::Io(format!("sidecar {operation} write-timeout setup failed: {e}")))?;
    s.write_all(head.as_bytes())
        .map_err(|e| LoopbackHttpError::Io(format!("sidecar {operation} header failed: {e}")))?;
    if let Some(payload) = body {
        s.write_all(payload.as_bytes())
            .map_err(|e| LoopbackHttpError::Io(format!("sidecar {operation} body failed: {e}")))?;
    }
    s.flush()
        .map_err(|e| LoopbackHttpError::Io(format!("sidecar {operation} flush failed: {e}")))?;

    let mut response = Vec::with_capacity(512);
    let mut chunk = [0u8; 512];
    loop {
        if !read_until_eof && response.windows(4).any(|window| window == b"\r\n\r\n") {
            break;
        }
        match s.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                if response.len() + n > max_bytes {
                    if read_until_eof {
                        response.extend_from_slice(&chunk[..max_bytes - response.len()]);
                        break;
                    }
                    return Err(LoopbackHttpError::Io(format!(
                        "sidecar {operation} acknowledgement exceeded {max_bytes} bytes"
                    )));
                }
                response.extend_from_slice(&chunk[..n]);
            }
            Err(e) => {
                if read_until_eof && !response.is_empty() {
                    break; // a timeout mid-read still yields what arrived; parser decides
                }
                return Err(LoopbackHttpError::Io(format!(
                    "sidecar {operation} acknowledgement failed: {e}"
                )));
            }
        }
    }
    Ok(response)
}

/// Send one authenticated JSON mutation and wait for a complete, bounded HTTP response head. TCP reads are not
/// message-framed: a successful status line may arrive in several packets, so one small read cannot prove an ack.
pub(crate) fn post_sidecar_json(
    state: &AppState,
    path: &str,
    body: &str,
    operation: &str,
) -> Result<(), String> {
    const MAX_RESPONSE_HEAD: usize = 8192;
    let response = send_loopback_http(
        state.port,
        "POST",
        path,
        "X-Skynet-Token",
        &state.ipc_token,
        Some(body),
        Duration::from_secs(5),
        false,
        MAX_RESPONSE_HEAD,
        operation,
    )
    .map_err(|e| match e {
        LoopbackHttpError::Connect(err) => format!("sidecar {operation} connect failed: {err}"),
        LoopbackHttpError::Io(msg) => msg,
    })?;
    let status = parse_sidecar_status(&response)
        .map_err(|e| format!("sidecar {operation} acknowledgement invalid: {e}"))?;
    if status == 200 {
        Ok(())
    } else {
        Err(format!("sidecar rejected {operation}: HTTP {status}"))
    }
}

#[cfg(test)]
mod sidecar_ack_tests {
    use super::*;

    #[test]
    fn parses_complete_http_status_after_arbitrary_headers() {
        assert_eq!(
            parse_sidecar_status(b"HTTP/1.1 200 OK\r\nX-Long: value\r\n\r\n").unwrap(),
            200
        );
        assert_eq!(
            parse_sidecar_status(b"HTTP/1.0 409 Conflict\r\n\r\n").unwrap(),
            409
        );
    }

    #[test]
    fn rejects_partial_or_malformed_acknowledgements() {
        assert!(parse_sidecar_status(b"HTTP/1.1 200 OK\r\nX-Part: yes\r\n").is_err());
        assert!(parse_sidecar_status(b"NOTHTTP 200 OK\r\n\r\n").is_err());
        assert!(parse_sidecar_status(b"HTTP/1.1 nope\r\n\r\n").is_err());
    }
}

/// Push a channel bot token to the already-running sidecar (no restart), authenticated by the per-launch IPC
/// token — mirrors push_provider_config. An empty token clears it on the sidecar.
pub(crate) fn push_channel_token(state: &AppState, channel: &str, token: &str) {
    let mut payload = serde_json::Map::new();
    payload.insert("seq".to_string(), push_number());
    payload.insert(
        "channel".to_string(),
        serde_json::Value::String(channel.to_string()),
    );
    payload.insert(
        "token".to_string(),
        serde_json::Value::String(token.trim().to_string()),
    );
    let body = serde_json::Value::Object(payload).to_string();
    let _ = post_sidecar_json(state, "/api/channels/token", &body, "channel token");
}

// ---- Lane 4D: supervised background lifecycle (tray + close-to-tray + bounded drain) ----
//
// The tray owns the ONE sidecar's visibility contract: closing the window keeps the station running ONLY when
// the sidecar proves armed work exists (GET /api/lifecycle/armed), and that state is explicit in the tray. If
// nothing is armed, window-close = full quit (drain + kill + app.exit) — no hidden daemon. Every decision reads
// LIVE sidecar truth; a poll failure degrades to "not armed" (a dead sidecar can't be doing background work, so
// a full quit is the safe + honest choice).

/// The classified outcome of one lifecycle poll. The DISTINCTION matters for the close decision (M2):
/// a refused TCP connect proves no sidecar is listening — nothing armed can exist, quitting is safe. But a
/// connect that SUCCEEDS and then times out / returns garbage means the sidecar is ALIVE but slow or unwell —
/// killing it on that evidence could destroy armed background work, so those cases must fail OPEN (keep the
/// process; the tray keeps polling until the status recovers).
pub(crate) enum LifecycleProbe {
    /// TCP connect failed — no sidecar is listening on the port. Safe to fully quit.
    NotRunning,
    /// Connect succeeded but the poll didn't produce a valid 200 snapshot (read timeout, non-200, malformed
    /// body). The sidecar is alive; its armed state is UNKNOWN — never treat this as "not armed".
    Ambiguous,
    /// A valid 200 snapshot — the sidecar's own truthful account.
    Armed(LifecycleArmed),
}

/// Decode an HTTP/1.1 chunk-framed body (`<hex-size>\r\n<bytes>\r\n … 0\r\n\r\n`) into its payload.
/// None = the framing is malformed or the read stopped mid-chunk (a timeout's partial body must
/// never parse as a complete snapshot). Byte-wise so a multi-byte character can never panic a slice.
pub(crate) fn decode_chunked_body(raw: &str) -> Option<String> {
    let bytes = raw.as_bytes();
    let mut out: Vec<u8> = Vec::new();
    let mut pos = 0usize;
    loop {
        let line_end = bytes[pos..].windows(2).position(|w| w == b"\r\n")? + pos;
        let size_str = std::str::from_utf8(&bytes[pos..line_end]).ok()?;
        let size = usize::from_str_radix(size_str.trim().split(';').next()?.trim(), 16).ok()?;
        if size == 0 {
            return Some(String::from_utf8_lossy(&out).into_owned());
        }
        let start = line_end + 2;
        let end = start.checked_add(size)?;
        if end > bytes.len() {
            return None;
        }
        out.extend_from_slice(&bytes[start..end]);
        pos = if bytes[end..].starts_with(b"\r\n") {
            end + 2
        } else {
            end
        };
    }
}

/// Pure parser for the raw HTTP response text of GET /api/lifecycle/armed. None = not a valid 200 snapshot
/// (callers classify that as Ambiguous). Kept side-effect-free so it is unit-testable (M3).
pub(crate) fn parse_lifecycle_response(text: &str) -> Option<LifecycleArmed> {
    // Status line must be 200; the body is the JSON after the header/body blank line.
    let status_line = text.lines().next().unwrap_or("");
    if !status_line.contains(" 200 ") {
        return None;
    }
    let (head, raw_body) = text.split_once("\r\n\r\n")?;
    // Node's http server answers an HTTP/1.1 request with `Transfer-Encoding: chunked` unless the
    // handler sets an explicit Content-Length. Feeding the chunk framing straight to the JSON
    // parser rejected EVERY live snapshot as Ambiguous — so window-close always failed open into
    // the tray and left an unopenable background process (the 0.10.x zombie). Dechunk first.
    let body = if head.lines().any(|l| {
        let lower = l.to_ascii_lowercase();
        lower.starts_with("transfer-encoding:") && lower.contains("chunked")
    }) {
        decode_chunked_body(raw_body)?
    } else {
        raw_body.to_string()
    };
    let json: serde_json::Value = serde_json::from_str(body.trim()).ok()?;
    // `armed` must be PRESENT and boolean — a 200 without it is not our snapshot (never default to false
    // here: the caller would translate that into "safe to kill").
    let armed = json.get("armed").and_then(|v| v.as_bool())?;
    let reasons = json
        .get("reasons")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    // a station from before 0.17.0 says nothing about working agents: nothing is known, so nothing is asked
    let working = json.get("working").and_then(|v| v.as_u64()).unwrap_or(0);
    Some(LifecycleArmed { armed, reasons, working })
}

/// Blocking poll of GET /api/lifecycle/armed, classified per LifecycleProbe. Uses the per-launch API token as
/// the X-StarNet-Token header (the same gate the frontend fetches use); no Origin header (absent Origin is
/// allowed for loopback callers).
pub(crate) fn probe_lifecycle_armed(port: u16, api_token: &str, timeout: Duration) -> LifecycleProbe {
    const MAX_LIFECYCLE_BODY: usize = 64 * 1024;
    let raw = match send_loopback_http(
        port,
        "GET",
        "/api/lifecycle/armed",
        "X-StarNet-Token",
        api_token,
        None,
        timeout,
        true,
        MAX_LIFECYCLE_BODY,
        "lifecycle armed probe",
    ) {
        Ok(bytes) => bytes,
        Err(LoopbackHttpError::Connect(_)) => return LifecycleProbe::NotRunning,
        Err(LoopbackHttpError::Io(_)) => return LifecycleProbe::Ambiguous,
    };
    let text = String::from_utf8_lossy(&raw);
    match parse_lifecycle_response(&text) {
        Some(l) => LifecycleProbe::Armed(l),
        None => LifecycleProbe::Ambiguous,
    }
}

/// Back-compat convenience for surfaces that only need the snapshot when one is available (the frontend
/// status command). The close decision must NOT use this — it needs the full classification above.
pub(crate) fn query_lifecycle_armed(port: u16, api_token: &str, timeout: Duration) -> Option<LifecycleArmed> {
    match probe_lifecycle_armed(port, api_token, timeout) {
        LifecycleProbe::Armed(l) => Some(l),
        _ => None,
    }
}

/// POST /api/halt (the E-STOP) to the running sidecar, bounded by `timeout`. Aborts every in-flight run,
/// releases the cron lock, and reaps backend-owned background processes — so no unattended spend outlives the
/// action. Best-effort: a dead sidecar or timeout is a no-op (nothing to halt). API-token guarded like the UI.
pub(crate) fn post_sidecar_halt(state: &AppState, timeout: Duration) {
    let _ = send_loopback_http(
        state.port,
        "POST",
        "/api/halt",
        "X-StarNet-Token",
        &state.api_token,
        Some("{}"),
        timeout,
        false,
        8192,
        "halt",
    );
}

/// POST /api/lifecycle/quit: ask the sidecar to run its own graceful shutdown. On Windows `kill_sidecar` ends the
/// child with TerminateProcess, which no handler in the sidecar can see — so the STATION browser (a real Chrome
/// window the sidecar started) was left running with its network proxy dead, still holding the durable profile
/// (2026-09-30 release review). Best-effort and bounded like the halt: a dead sidecar is simply already gone.
/// Returns whether the sidecar accepted (a 2xx): only then is waiting for it to leave worth the time.
pub(crate) fn post_sidecar_quit(state: &AppState, timeout: Duration) -> bool {
    match send_loopback_http(
        state.port,
        "POST",
        "/api/lifecycle/quit",
        "X-StarNet-Token",
        &state.api_token,
        Some("{}"),
        timeout,
        false,
        8192,
        "quit",
    ) {
        Ok(response) => quit_was_accepted(&response),
        Err(_) => false,
    }
}

/// `HTTP/1.x 2xx` — the sidecar said it is shutting down.
pub(crate) fn quit_was_accepted(response: &[u8]) -> bool {
    response.starts_with(b"HTTP/1.1 2") || response.starts_with(b"HTTP/1.0 2")
}

#[cfg(test)]
mod lifecycle_probe_tests {
    use super::*;

    // ---- parse_lifecycle_response: the pure decision the close path/tray rely on (M3) ----

    #[test]
    fn parses_valid_200_snapshot_with_reasons() {
        let raw = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"armed\":true,\"reasons\":[\"1 routine armed\",\"Telegram connected\"]}";
        let l = parse_lifecycle_response(raw).expect("valid 200 snapshot parses");
        assert!(l.armed);
        assert_eq!(l.reasons, vec!["1 routine armed", "Telegram connected"]);
    }

    #[test]
    fn parses_valid_200_not_armed() {
        let raw = "HTTP/1.1 200 OK\r\n\r\n{\"armed\":false,\"reasons\":[]}";
        let l = parse_lifecycle_response(raw).expect("valid idle snapshot parses");
        assert!(!l.armed);
        assert!(l.reasons.is_empty());
        assert_eq!(l.working, 0, "a station that says nothing about working agents is not asked about");
    }

    #[test]
    fn parses_how_many_agents_are_working() {
        let raw = "HTTP/1.1 200 OK\r\n\r\n{\"armed\":false,\"reasons\":[],\"working\":2}";
        let l = parse_lifecycle_response(raw).expect("valid busy snapshot parses");
        assert!(!l.armed, "working agents never arm the tray");
        assert_eq!(l.working, 2);
    }

    #[test]
    fn parses_nodes_chunked_200_snapshot() {
        // EXACTLY what node's http server emits for the armed endpoint when no Content-Length is
        // set (HTTP/1.1 → Transfer-Encoding: chunked). This framing being unparseable is the root
        // cause of the 0.10.x close-leaves-an-unopenable-background-process bug: every close
        // probe read as Ambiguous, so the shell always failed open into the tray.
        let raw = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nCache-Control: no-store\r\nDate: Thu, 20 Aug 2026 21:17:18 GMT\r\nConnection: close\r\nTransfer-Encoding: chunked\r\n\r\n1c\r\n{\"armed\":false,\"reasons\":[]}\r\n0\r\n\r\n";
        let l = parse_lifecycle_response(raw).expect("node's chunked idle snapshot parses");
        assert!(!l.armed);
        assert!(l.reasons.is_empty());
    }

    #[test]
    fn parses_chunked_snapshot_split_across_chunks() {
        let raw = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\ne\r\n{\"armed\":true,\r\nd\r\n\"reasons\":[]}\r\n0\r\n\r\n";
        let l = parse_lifecycle_response(raw).expect("multi-chunk snapshot parses");
        assert!(l.armed);
    }

    #[test]
    fn rejects_truncated_chunked_body() {
        // A read timeout can yield a partial chunk — that must classify Ambiguous (None), never
        // parse as a complete snapshot.
        let raw =
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n1c\r\n{\"armed\":false,\"rea";
        assert!(parse_lifecycle_response(raw).is_none());
        // ...and a body that never reaches the 0-terminator is equally incomplete.
        let raw = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n1c\r\n{\"armed\":false,\"reasons\":[]}\r\n";
        assert!(parse_lifecycle_response(raw).is_none());
    }

    #[test]
    fn rejects_non_200_status() {
        // A 403 (token mismatch) or 500 must NOT read as a snapshot — the caller classifies it Ambiguous
        // (alive but unwell), never "not armed".
        assert!(
            parse_lifecycle_response("HTTP/1.1 403 Forbidden\r\n\r\nforbidden token").is_none()
        );
        assert!(parse_lifecycle_response(
            "HTTP/1.1 500 Internal Server Error\r\n\r\n{\"error\":\"x\"}"
        )
        .is_none());
    }

    #[test]
    fn rejects_missing_or_garbage_body() {
        assert!(
            parse_lifecycle_response("HTTP/1.1 200 OK\r\n\r\n").is_none(),
            "empty body"
        );
        assert!(
            parse_lifecycle_response("HTTP/1.1 200 OK\r\n\r\nnot-json").is_none(),
            "garbage body"
        );
        assert!(
            parse_lifecycle_response("HTTP/1.1 200 OK").is_none(),
            "no header/body separator"
        );
        assert!(
            parse_lifecycle_response("").is_none(),
            "empty response (read timeout yielded nothing)"
        );
    }

    #[test]
    fn rejects_200_without_armed_field() {
        // `armed` must be present and boolean — defaulting a missing field to false would let a half-written
        // response authorize a kill.
        assert!(parse_lifecycle_response("HTTP/1.1 200 OK\r\n\r\n{\"reasons\":[]}").is_none());
        assert!(parse_lifecycle_response("HTTP/1.1 200 OK\r\n\r\n{\"armed\":\"yes\"}").is_none());
    }

    #[test]
    fn tolerates_missing_reasons() {
        let l = parse_lifecycle_response("HTTP/1.1 200 OK\r\n\r\n{\"armed\":true}")
            .expect("armed without reasons parses");
        assert!(l.armed);
        assert!(l.reasons.is_empty());
    }

    // ---- refused-vs-timeout classification (the M2 distinction) ----

    #[test]
    fn refused_connect_classifies_not_running() {
        // Reserve a port, then close the listener so nothing is listening — connect must be refused.
        let port = {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap().port()
        };
        assert!(matches!(
            probe_lifecycle_armed(port, "t", Duration::from_millis(300)),
            LifecycleProbe::NotRunning
        ));
    }

    #[test]
    fn silent_listener_classifies_ambiguous_not_not_running() {
        // A listener that ACCEPTS but never responds = alive-but-slow sidecar. This must be Ambiguous
        // (fail open), never NotRunning — killing on this evidence could destroy armed work.
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = std::thread::spawn(move || {
            // Hold the accepted socket open (no response) until the client times out.
            if let Ok((sock, _)) = listener.accept() {
                std::thread::sleep(Duration::from_millis(900));
                drop(sock);
            }
        });
        let got = probe_lifecycle_armed(port, "t", Duration::from_millis(300));
        assert!(matches!(got, LifecycleProbe::Ambiguous));
        let _ = handle.join();
    }

    #[test]
    fn live_responder_classifies_armed() {
        use std::io::{Read as _, Write as _};
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = std::thread::spawn(move || {
            if let Ok((mut sock, _)) = listener.accept() {
                let mut buf = [0u8; 2048];
                let _ = sock.read(&mut buf); // consume the request head
                let body = "{\"armed\":true,\"reasons\":[\"Night shift armed\"]}";
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = sock.write_all(resp.as_bytes());
            }
        });
        match probe_lifecycle_armed(port, "t", Duration::from_millis(1000)) {
            LifecycleProbe::Armed(l) => {
                assert!(l.armed);
                assert_eq!(l.reasons, vec!["Night shift armed"]);
            }
            _ => panic!("a live 200 responder must classify Armed"),
        }
        let _ = handle.join();
    }
}

