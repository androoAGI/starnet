//! Tauri IPC commands for OS keychain credentials, provider keys, and channel tokens (Wave 6A).
use super::*;
use credentials::parse_key_pool;
use save_order::{Turn, SAVES, SAVE_WAIT};

/// Every command here that changes a credential runs through this: it takes its place in that credential's line where the
/// command arrives, and does ALL of its work (keychain, station, rollback) in its turn, off the main thread. A newer change
/// is then always the last to land (save_order.rs). One that was refused its turn, or took more than 5 seconds, leaves one
/// line in startup.log: a keychain prompt nobody saw reads exactly like that. Never a value.
async fn in_turn<T: Send + 'static>(
    app: AppHandle,
    slot: String,
    what: &'static str,
    work: impl FnOnce(&AppState, &Turn) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let place = SAVES.arrive(&slot);
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let asked = Instant::now();
        let turn = place.turn(SAVE_WAIT).map_err(|why| {
            log_startup(&state.startup_log, format!("key-save: {slot} refused after {} ms, the change before it has not ended", asked.elapsed().as_millis()));
            why
        })?;
        let began = Instant::now();
        let out = work(&state, &turn);
        if began.elapsed() >= Duration::from_secs(5) {
            log_startup(
                &state.startup_log,
                format!("key-save: {slot} took {} ms, {}", began.elapsed().as_millis(), if out.is_ok() { "saved" } else { "not saved" }),
            );
        }
        out
    })
    .await
    .map_err(|e| format!("{what} task failed ({e})"))?
}

/// Store (or, for an empty value, clear) the BYOK key in the OS keychain, then push it
/// to the running sidecar — no restart, so the current page is never disrupted.
#[tauri::command]
pub(crate) async fn harness_store_key(key: String, app: AppHandle) -> Result<(), String> {
    let trimmed = key.trim().to_string();
    // Release prep 12-07: the page falls back to this older OpenRouter command when harness_store_provider_key
    // rejects, including when that command REFUSES a key for its characters. Without the same guard here the
    // fallback stored exactly the key the guard exists to block.
    if let Some(why) = key_char_refusal(&trimmed) {
        return Err(why);
    }
    in_turn(app, "openrouter".to_string(), "key store", move |state, turn| {
        let entry = keychain_entry().map_err(|e| e.to_string())?;
        turn.replace(
            || stored_or_empty(&entry),
            trimmed,
            |key| {
                let kept = if key.is_empty() {
                    delete_credential_honest(&entry)
                } else {
                    entry.set_password(key).map_err(|e| e.to_string())
                };
                invalidate_provider_cache("openrouter");
                kept
            },
            |key, _| push_key(state, key),
        )
    })
    .await
}

/// What a credential holds now, "" for nothing: the value a change that fails goes back to.
fn stored_or_empty(entry: &keyring::Entry) -> String {
    entry.get_password().ok().filter(|v| !v.trim().is_empty()).unwrap_or_default()
}

/// wake-key-guard (macOS 0.15.3): a key with a character above U+00FF (a typographic ’ — “ a document or chat app swapped in)
/// can never ride an HTTP header; the sidecar's undici threw "Cannot convert argument to a ByteString". Refused before the
/// keychain is touched, naming the character and its 1-based position, in the words the page and the sidecar use
/// (harness.js / engine-credential.js keyCharProblem). Never stripped or replaced: a changed character is a different key.
pub(crate) fn key_char_refusal(key: &str) -> Option<String> {
    key.chars().enumerate().find(|(_, c)| (*c as u32) > 0xFF).map(|(i, c)| {
        format!(
            "This key contains {c} (U+{:04X}) at position {} — re-copy it from your provider (a document or chat app may have changed a character).",
            c as u32,
            i + 1
        )
    })
}

#[cfg(test)]
mod key_char_refusal_tests {
    use super::key_char_refusal;

    #[test]
    fn a_character_no_header_can_carry_is_named_with_its_position() {
        assert_eq!(
            key_char_refusal("sk-ant-x\u{2014}y").as_deref(),
            Some("This key contains \u{2014} (U+2014) at position 9 — re-copy it from your provider (a document or chat app may have changed a character).")
        );
        assert!(key_char_refusal("ab\u{1F600}c")
            .unwrap()
            .contains("(U+1F600) at position 3 "));
        for ok in [
            "sk-ant-api03-AbC_d-123",
            "sk-or-v1-0123456789abcdef",
            "caf\u{e9}\u{ff}",
            "",
        ] {
            assert_eq!(key_char_refusal(ok), None, "{ok}");
        }
    }
}

/// Store/clear the key for one provider and optionally update its runtime base URL.
/// The key never returns to the WebView; only configured booleans do.
#[tauri::command]
pub(crate) async fn harness_store_provider_key(
    provider: String,
    key: Option<String>,
    base_url: Option<String>,
    app: AppHandle,
) -> Result<(), String> {
    // A provider id this shell does not know is refused: read as "openrouter" (normalize_provider), its key landed in the
    // OpenRouter keychain slot and went out as the OpenRouter key.
    let provider_id = known_provider(&provider).ok_or_else(|| {
        let shown: String = provider.trim().chars().take(40).collect();
        format!("\"{shown}\" is not a provider this app knows, so nothing was stored")
    })?;
    let key_trimmed = key.as_ref().map(|k| k.trim().to_string());
    // starnet's bearer is the station's device link (its own credits entry), never a key the window hands over: refused
    // here, so it is not pushed into the sidecar's runtime key table either
    if provider_id == "starnet" && matches!(key_trimmed.as_deref(), Some(k) if !k.is_empty()) {
        return Err(
            "StarNet runs on this station's account link, not an API key, so nothing was stored"
                .to_string(),
        );
    }
    if let Some(why) = key_trimmed.as_deref().and_then(key_char_refusal) {
        return Err(why);
    }
    let base_trimmed = base_url.as_ref().map(|u| u.trim().to_string());
    in_turn(app, provider_id.to_string(), "provider key store", move |state, turn| {
        // Only keyed providers in KEYCHAIN_PROVIDERS store an API key in the OS keychain; OAuth/CLI/managed
        // keyless providers (codex, ollama, claude-cli, antigravity, grok, kimi, starnet) never create one.
        if KEYCHAIN_PROVIDERS.contains(&provider_id) {
            if let Some(key_value) = key_trimmed {
                let entry = keychain_entry_for(provider_id).map_err(|e| e.to_string())?;
                return turn.replace(
                    || stored_or_empty(&entry),
                    key_value,
                    |key| {
                        let kept = if key.is_empty() {
                            delete_credential_honest(&entry)
                        } else {
                            entry.set_password(key).map_err(|e| e.to_string())
                        };
                        invalidate_provider_cache(provider_id);
                        kept
                    },
                    // putting the key back leaves the endpoint alone: the station never took the new one
                    |key, putting_back| push_provider_config(state, provider_id, Some(key.as_str()), base_trimmed.as_deref().filter(|_| !putting_back)),
                );
            }
        }
        push_provider_config(state, provider_id, key_trimmed.as_deref(), base_trimmed.as_deref())
    })
    .await
}

/// Replace the complete alternate-key pool for exactly one provider. The old keychain value and live sidecar
/// pool restoration is attempted if the live update cannot be acknowledged; any incomplete rollback is reported.
#[tauri::command]
pub(crate) async fn harness_store_provider_key_pool(
    provider: String,
    keys: Vec<String>,
    app: AppHandle,
) -> Result<usize, String> {
    let provider_id = normalize_provider(&provider);
    // an id this shell does not know is refused too (read as "openrouter" it replaced the OpenRouter pool)
    if known_provider(&provider).is_none() || !KEYCHAIN_PROVIDERS.contains(&provider_id) {
        return Err("this provider does not support alternate API keys".to_string());
    }
    let mut cleaned: Vec<String> = Vec::new();
    for key in keys {
        let trimmed = key.trim().to_string();
        if let Some(why) = key_char_refusal(&trimmed) {
            return Err(format!("A spare key: {why}"));
        }
        if !trimmed.is_empty() && !cleaned.contains(&trimmed) {
            cleaned.push(trimmed);
        }
        if cleaned.len() == 8 {
            break;
        }
    }
    // the provider's own line: its key, its spare keys and its endpoint never overtake each other
    in_turn(app, provider_id.to_string(), "provider key pool", move |state, turn| {
        let entry = keychain_pool_entry_for(provider_id).map_err(|e| e.to_string())?;
        let count = cleaned.len();
        // the stored form of the list; None = nothing stored
        let next = if cleaned.is_empty() {
            None
        } else {
            Some(serde_json::to_string(&cleaned).map_err(|e| e.to_string())?)
        };
        turn.replace(
            || entry.get_password().ok(),
            next,
            |raw: &Option<String>| {
                let kept = match raw {
                    Some(raw) => entry.set_password(raw).map_err(|e| e.to_string()),
                    None => delete_credential_honest(&entry),
                };
                invalidate_provider_cache(provider_id);
                kept
            },
            |raw, _| push_provider_key_pool(state, provider_id, &parse_key_pool(raw.as_deref())),
        )?;
        Ok(count)
    })
    .await
}

/// Whether a BYOK key is configured — never returns the value itself.
#[tauri::command]
pub(crate) async fn harness_has_key() -> bool {
    tauri::async_runtime::spawn_blocking(|| read_key().is_some())
        .await
        .unwrap_or(false)
}

#[tauri::command]
pub(crate) async fn harness_has_provider_key(provider: String) -> bool {
    tauri::async_runtime::spawn_blocking(move || read_key_for(normalize_provider(&provider)).is_some())
        .await
        .unwrap_or(false)
}

/// Each keychain provider's "configured?" flag and spare-key count — never a value. 26 keychain reads, so they run on a
/// blocking worker, never the main thread (gh#203): as a synchronous command this ran ON the main thread, so a keychain
/// that does not answer (locked, or waiting on an access prompt) held the window's event loop with it, and the page
/// awaited it at startup. The page no longer waits for it either (harness.js readAlternateCounts).
#[tauri::command]
pub(crate) async fn harness_provider_key_status() -> Result<Vec<ProviderKeyStatus>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        KEYCHAIN_PROVIDERS
            .iter()
            .map(|provider| ProviderKeyStatus {
                provider: provider.to_string(),
                configured: read_key_for(provider).is_some(),
                alternate_count: read_key_pool_for(provider).len(),
            })
            .collect::<Vec<_>>()
    })
    .await
    .map_err(|e| format!("the keychain read could not finish ({e})"))
}

/// Remove the BYOK key from the keychain and clear it on the running sidecar.
#[tauri::command]
pub(crate) async fn harness_clear_key(app: AppHandle) -> Result<(), String> {
    // Keep FORGET on the same transactional path as an empty save: keychain failures must surface, and a
    // rejected live-sidecar update must restore both copies instead of returning with split restart state.
    harness_store_key(String::new(), app).await
}

/// Adopt a freshly linked station's device token into the OS keychain and strip it from
/// `.secrets/credits.json`. Called by the UI right after a successful link.
///
/// **The token never enters the WebView.** The UI only says "a link just happened"; Rust reads the
/// file, moves the secret, and rewrites the file. That preserves the property the sidecar already
/// guarantees — the device token never leaves the backend — which storing it from JavaScript would
/// have thrown away.
///
/// Returns whether the keychain now holds a token, so the caller can report the truth rather than
/// assume success (a locked keychain leaves the token on disk, by design).
#[tauri::command]
pub(crate) async fn harness_adopt_credits_token(app: AppHandle) -> bool {
    in_turn(app, "credits".to_string(), "credits token adopt", |state, _| {
        Ok(migrate_credits_token_from_plaintext(&state.workspaces))
    })
    .await
    .unwrap_or(false)
}

/// Whether a device token is in the keychain. Never returns the token itself.
#[tauri::command]
pub(crate) async fn harness_has_credits_token() -> bool {
    tauri::async_runtime::spawn_blocking(|| read_credits_token().is_some())
        .await
        .unwrap_or(false)
}

/// Forget the device token (UNLINK). Deletion failures surface as Err so the UI can never claim
/// "unlinked" while a money-spending credential is still in the keychain — truthful telemetry
/// applies to destruction too. Safe under the secret-durability law: relinking mints a new token.
#[tauri::command]
pub(crate) async fn harness_clear_credits_token(app: AppHandle) -> Result<(), String> {
    in_turn(app, "credits".to_string(), "credits token clear", |_, _| {
        let entry = credits_keychain_entry().map_err(|e| e.to_string())?;
        delete_credential_honest(&entry)
    })
    .await
}

/// Store (or, for an empty value, clear) a channel bot token in the OS keychain, then push it to the running
/// sidecar — no restart, so the current page is never disrupted. The token never returns to the WebView.
#[tauri::command]
pub(crate) async fn harness_store_channel_token(
    channel: String,
    token: String,
    app: AppHandle,
) -> Result<(), String> {
    let channel = channel.trim().to_ascii_lowercase();
    let trimmed = token.trim().to_string();
    if !is_known_channel(&channel) {
        // Clearing (empty token) a channel this shell never keychains is vacuously done — nothing was ever
        // stored under its namespace, so FORGET must not report a phantom keychain failure for it. STORING
        // a token for an unknown channel stays an error (defends the keychain account namespace).
        if trimmed.is_empty() {
            return Ok(());
        }
        return Err(format!("unknown channel: {channel}"));
    }
    in_turn(app, format!("channel:{channel}"), "channel token store", move |state, _| {
        let entry = channel_keychain_entry(&channel).map_err(|e| e.to_string())?;
        if trimmed.is_empty() {
            // FORGET path: a swallowed deletion failure here let the UI claim "purged" while the token
            // survived in the OS keychain. A real failure now surfaces to the caller (NoEntry is fine).
            delete_credential_honest(&entry)?;
        } else {
            entry.set_password(&trimmed).map_err(|e| e.to_string())?;
        }
        push_channel_token(state, &channel, &trimmed);
        Ok(())
    })
    .await
}

/// Whether a channel bot token is configured in the keychain — never returns the value itself.
#[tauri::command]
pub(crate) async fn harness_has_channel_token(channel: String) -> bool {
    let channel = channel.trim().to_ascii_lowercase();
    tauri::async_runtime::spawn_blocking(move || {
        is_known_channel(&channel) && read_channel_token(&channel).is_some()
    })
    .await
    .unwrap_or(false)
}
