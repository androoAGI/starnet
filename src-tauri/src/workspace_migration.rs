//! Workspace data migration and generation activation (extracted from main.rs, Wave 6A).
use super::*;

pub(crate) fn same_path(a: &Path, b: &Path) -> bool {
    #[cfg(windows)]
    {
        a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
    }
    #[cfg(not(windows))]
    {
        a == b
    }
}

pub(crate) fn push_unique_path(out: &mut Vec<PathBuf>, path: PathBuf) {
    if out.iter().any(|p| same_path(p, &path)) {
        return;
    }
    out.push(path);
}

pub(crate) fn legacy_workspace_paths(root: &Path, current: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut appdata_bases = ["LOCALAPPDATA", "APPDATA", "XDG_DATA_HOME"]
        .into_iter()
        .filter_map(|name| std::env::var_os(name).map(PathBuf::from))
        .collect::<Vec<_>>();
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        // Tauri's live macOS root is ~/Library/Application Support/<bundle-id>, while old/manual Node
        // sidecars used ~/.local/share/{StarNet,Skynet}. Both are migration sources; the current root is
        // filtered below. Linux receives the same POSIX fallback that sidecar/workspace-safety.js protects.
        if cfg!(target_os = "macos") {
            appdata_bases.push(home.join("Library").join("Application Support"));
        }
        appdata_bases.push(home.join(".local").join("share"));
    }
    for base in appdata_bases {
        push_unique_path(&mut out, base.join("StarNet").join("workspaces"));
        push_unique_path(&mut out, base.join("Skynet").join("workspaces"));
        push_unique_path(&mut out, base.join("ai.skynet.harness").join("workspaces"));
    }
    push_unique_path(
        &mut out,
        strip_verbatim(root).join("sidecar").join("workspaces"),
    );
    push_unique_path(&mut out, strip_verbatim(root).join("workspaces"));
    out.into_iter()
        .filter(|path| !same_path(path, current))
        .collect()
}

pub(crate) fn copy_missing_dir(src: &Path, dst: &Path) -> std::io::Result<()> {
    let meta = std::fs::symlink_metadata(src)?;
    if meta.file_type().is_symlink() {
        return Ok(());
    }
    if meta.is_file() {
        if !dst.exists() {
            if let Some(parent) = dst.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let _ = std::fs::copy(src, dst)?;
        }
        return Ok(());
    }
    if !meta.is_dir() {
        return Ok(());
    }
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        copy_missing_dir(&entry.path(), &dst.join(entry.file_name()))?;
    }
    Ok(())
}

/// Name of the one-shot done-marker dropped in the live workspace root after the FIRST
/// successful legacy migration. Its presence is the sole signal to never migrate again.
pub(crate) const MIGRATION_MARKER: &str = ".migrated";
pub(crate) const MIGRATION_PENDING_MARKER: &str = ".migration-pending";
pub(crate) const MIGRATION_STAGE_SUFFIX: &str = ".migration-stage";
pub(crate) const MIGRATION_ROLLBACK_SUFFIX: &str = ".migration-rollback";
pub(crate) const MIGRATION_RECEIPT: &str = ".migration-receipt.json";

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MigrationFileReceipt {
    path: String,
    bytes: u64,
    sha256: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MigrationReceipt {
    version: u8,
    validated: bool,
    source_roots: Vec<String>,
    files: Vec<MigrationFileReceipt>,
}

pub(crate) fn migration_sibling(current: &Path, suffix: &str) -> PathBuf {
    let name = current
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("workspaces");
    current.with_file_name(format!("{name}{suffix}"))
}

pub(crate) fn unique_migration_sibling(current: &Path, suffix: &str) -> PathBuf {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    migration_sibling(current, &format!("{suffix}-{}-{stamp}", std::process::id()))
}

pub(crate) fn is_migration_internal(path: &Path) -> bool {
    path.components().count() == 1
        && matches!(
            path.file_name().and_then(|value| value.to_str()),
            Some(MIGRATION_MARKER | MIGRATION_PENDING_MARKER | MIGRATION_RECEIPT)
        )
}

pub(crate) fn hash_file(path: &Path) -> std::io::Result<(u64, String)> {
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut bytes = 0u64;
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        bytes += read as u64;
        hasher.update(&buffer[..read]);
    }
    Ok((bytes, format!("{:x}", hasher.finalize())))
}

/// A legacy root becomes an automatic station source only when its canonical save is readable and proves the
/// StarNet save contract. This is intentionally stronger than "some JSON object": migration may carry other
/// durable stores, but it must never choose between two different stations by directory enumeration order.
pub(crate) fn valid_station_save_hash(root: &Path) -> Option<String> {
    for name in ["agent.save.json", "agent.save.json.bak"] {
        let file = root.join(name);
        let Ok(bytes) = std::fs::read(&file) else {
            continue;
        };
        let Ok(value) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
            continue;
        };
        let doc = value.get("doc").unwrap_or(&value);
        if doc.get("schema").and_then(|v| v.as_str()) != Some("starnet.save")
            || !doc.get("agent").map(|v| v.is_object()).unwrap_or(false)
        {
            continue;
        }
        return hash_file(&file).ok().map(|(_, digest)| digest);
    }
    None
}

pub(crate) fn collect_expected_files(
    root: &Path,
    relative: &Path,
    files: &mut BTreeMap<String, MigrationFileReceipt>,
) -> std::io::Result<()> {
    let path = root.join(relative);
    let metadata = std::fs::symlink_metadata(&path)?;
    if metadata.file_type().is_symlink() || is_migration_internal(relative) {
        return Ok(());
    }
    if metadata.is_file() {
        let key = relative.to_string_lossy().replace('\\', "/");
        if !files.contains_key(&key) {
            let (bytes, sha256) = hash_file(&path)?;
            files.insert(
                key.clone(),
                MigrationFileReceipt {
                    path: key,
                    bytes,
                    sha256,
                },
            );
        }
        return Ok(());
    }
    if metadata.is_dir() {
        for entry in std::fs::read_dir(path)? {
            let entry = entry?;
            collect_expected_files(root, &relative.join(entry.file_name()), files)?;
        }
    }
    Ok(())
}

pub(crate) fn migration_inventory(root: &Path) -> std::io::Result<Vec<MigrationFileReceipt>> {
    let mut files = BTreeMap::new();
    if root.is_dir() {
        collect_expected_files(root, Path::new(""), &mut files)?;
    }
    Ok(files.into_values().collect())
}

pub(crate) fn expected_migration_inventory(sources: &[PathBuf]) -> std::io::Result<Vec<MigrationFileReceipt>> {
    let mut files = BTreeMap::new();
    for source in sources {
        if source.is_dir() {
            collect_expected_files(source, Path::new(""), &mut files)?;
        }
    }
    Ok(files.into_values().collect())
}

pub(crate) fn validate_migration_semantics(
    stage: &Path,
    files: &[MigrationFileReceipt],
) -> std::io::Result<()> {
    for file in files {
        let name = Path::new(&file.path)
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("");
        if name == "agent.roster.json" || name.ends_with(".save.json") {
            let value: serde_json::Value =
                serde_json::from_slice(&std::fs::read(stage.join(&file.path))?)
                    .map_err(|error| std::io::Error::new(std::io::ErrorKind::InvalidData, error))?;
            if !value.is_object() {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    format!("{} must contain a JSON object", file.path),
                ));
            }
        }
    }
    Ok(())
}

pub(crate) fn validate_staged_generation(stage: &Path, receipt: &MigrationReceipt) -> std::io::Result<()> {
    if receipt.version != 1 || !receipt.validated {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "migration receipt is not validated version 1",
        ));
    }
    let actual = migration_inventory(stage)?;
    if actual != receipt.files {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "staged workspace inventory does not match its receipt",
        ));
    }
    validate_migration_semantics(stage, &actual)
}

pub(crate) fn activate_staged_generation(current: &Path, stage: &Path) -> std::io::Result<PathBuf> {
    let rollback = unique_migration_sibling(current, MIGRATION_ROLLBACK_SUFFIX);
    let had_current = current.exists();
    if had_current {
        std::fs::rename(current, &rollback)?;
    }
    if let Err(error) = std::fs::rename(stage, current) {
        if had_current {
            let _ = std::fs::rename(&rollback, current);
        }
        return Err(error);
    }
    Ok(rollback)
}

/// True when the live workspace root already holds real data (anything other than our own
/// marker file). A pre-existing populated root means an earlier install/migration already ran,
/// so we must NOT copy from legacy roots — doing so resurrects files the user deleted.
pub(crate) fn workspace_has_content(current: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(current) else {
        return false;
    };
    entries.flatten().any(|entry| {
        let name = entry.file_name();
        name != std::ffi::OsStr::new(MIGRATION_MARKER)
            && name != std::ffi::OsStr::new(MIGRATION_PENDING_MARKER)
            && name != std::ffi::OsStr::new(MIGRATION_RECEIPT)
    })
}

/// One-time import of data from legacy workspace roots into the live one. THIS RUNS ONCE, EVER.
///
/// Bug it fixes (audit 0.1): running unconditionally every boot means `copy_missing_dir` re-copies
/// any file present in a stale legacy root (e.g. %LOCALAPPDATA%\StarNet\workspaces) but absent in
/// the live root — so agents/prospects/sessions the user DELETED silently reappear on the next
/// launch. Guard rails, checked before any copy:
///   1. If the `.migrated` marker exists in the live root, skip entirely (the definitive signal).
///   2. Belt-and-suspenders: if the live root already has real content, skip and drop the marker
///      so a first-run-with-marker-missing but already-populated install never migrates either.
/// Copies land in a sibling generation first. A hash inventory, semantic state validation, and a
/// durable receipt must all agree before directory renames activate it; the prior generation is
/// retained as rollback evidence.
pub(crate) fn migrate_workspace_data(
    current: &Path,
    legacy_roots: &[PathBuf],
    startup_log: &Option<PathBuf>,
) -> Vec<PathBuf> {
    let mut migrated = Vec::new();
    if let Some(parent) = current.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let marker = current.join(MIGRATION_MARKER);
    let pending = current.join(MIGRATION_PENDING_MARKER);
    let stage = migration_sibling(current, MIGRATION_STAGE_SUFFIX);

    // (1) Already migrated once — never touch legacy roots again.
    if marker.exists() {
        let _ = std::fs::remove_file(&pending);
        return migrated;
    }
    // A populated live root predating migration receipts remains authoritative. Never let a
    // stale sibling generation replace it; only an explicit pending marker permits recovery.
    if !pending.exists() && workspace_has_content(current) {
        let _ = std::fs::write(&marker, b"1");
        return migrated;
    }
    let staged_receipt = std::fs::read(stage.join(MIGRATION_RECEIPT))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<MigrationReceipt>(&bytes).ok());
    if let Some(receipt) = staged_receipt {
        if validate_staged_generation(&stage, &receipt).is_ok() {
            match activate_staged_generation(current, &stage) {
                Ok(rollback) => {
                    log_startup(
                        startup_log,
                        format!(
                            "workspace-migration: activated verified staged generation; rollback={}",
                            rollback.display()
                        ),
                    );
                    return receipt
                        .source_roots
                        .into_iter()
                        .map(PathBuf::from)
                        .collect();
                }
                Err(error) => {
                    log_startup(
                        startup_log,
                        format!(
                            "workspace-migration: RETRY required; staged activation failed: {error}"
                        ),
                    );
                    return migrated;
                }
            }
        }
    }
    // Invalid or incomplete stages are preserved for forensics before a clean retry.
    if stage.exists() {
        let quarantine = unique_migration_sibling(current, ".migration-invalid");
        if let Err(error) = std::fs::rename(&stage, &quarantine) {
            log_startup(
                startup_log,
                format!(
                    "workspace-migration: RETRY required; could not quarantine invalid stage: {error}"
                ),
            );
            return migrated;
        }
    }

    // One valid legacy station is safe to self-heal. Two different valid saves are a product decision, not a
    // filesystem merge: leave both byte-untouched and let Recovery Mode's candidate picker choose explicitly.
    let valid_legacy = legacy_roots
        .iter()
        .filter(|root| root.is_dir())
        .filter_map(|root| valid_station_save_hash(root).map(|digest| (root.clone(), digest)))
        .collect::<Vec<_>>();
    let distinct_saves = valid_legacy
        .iter()
        .map(|(_, digest)| digest.clone())
        .collect::<std::collections::BTreeSet<_>>();
    if distinct_saves.len() > 1 {
        log_startup(
            startup_log,
            format!(
                "workspace-migration: CONFLICT — {} different valid legacy stations found; awaiting explicit Recovery Mode selection",
                distinct_saves.len()
            ),
        );
        return migrated;
    }
    if let Err(error) = std::fs::create_dir_all(&stage)
        .and_then(|_| std::fs::write(stage.join(MIGRATION_PENDING_MARKER), b"1"))
    {
        log_startup(
            startup_log,
            format!("workspace-migration: RETRY required; could not create stage: {error}"),
        );
        return migrated;
    }

    let mut sources = Vec::new();
    if current.is_dir() {
        sources.push(current.to_path_buf());
    }
    if let Some((selected, _)) = valid_legacy.first() {
        // If duplicate roots carry the same save, choose one complete generation deterministically rather than
        // merging unrelated sibling files. The selected root itself remains unchanged as the recovery source.
        sources.push(selected.clone());
    } else {
        sources.extend(legacy_roots.iter().filter(|root| root.is_dir()).cloned());
    }
    let expected = match expected_migration_inventory(&sources) {
        Ok(files) => files,
        Err(error) => {
            let source_roots = sources
                .iter()
                .map(|path| path.display().to_string())
                .collect::<Vec<_>>()
                .join(", ");
            log_startup(
                startup_log,
                format!(
                    "workspace-migration: RETRY required; source inventory failed for {source_roots}: {error}"
                ),
            );
            return migrated;
        }
    };

    let mut copy_failed = false;
    for source in &sources {
        match copy_missing_dir(source, &stage) {
            Ok(()) => {
                if !same_path(source, current) {
                    migrated.push(source.clone());
                }
            }
            Err(error) => {
                copy_failed = true;
                log_startup(
                    startup_log,
                    format!(
                        "workspace-migration: RETRY required; copy from {} failed: {error}",
                        source.display()
                    ),
                );
            }
        }
    }
    if copy_failed {
        migrated.clear();
        return migrated;
    }

    let _ = std::fs::remove_file(stage.join(MIGRATION_PENDING_MARKER));
    let _ = std::fs::remove_file(stage.join(MIGRATION_MARKER));
    let actual = match migration_inventory(&stage) {
        Ok(files) => files,
        Err(error) => {
            log_startup(
                startup_log,
                format!("workspace-migration: RETRY required; staged inventory failed: {error}"),
            );
            migrated.clear();
            return migrated;
        }
    };
    if actual != expected {
        log_startup(
            startup_log,
            "workspace-migration: RETRY required; staged inventory differs from source inventory",
        );
        migrated.clear();
        return migrated;
    }
    if let Err(error) = validate_migration_semantics(&stage, &actual) {
        log_startup(
            startup_log,
            format!("workspace-migration: RETRY required; semantic validation failed: {error}"),
        );
        migrated.clear();
        return migrated;
    }

    let receipt = MigrationReceipt {
        version: 1,
        validated: true,
        source_roots: migrated
            .iter()
            .map(|path| path.to_string_lossy().into_owned())
            .collect(),
        files: actual,
    };
    let receipt_bytes = match serde_json::to_vec_pretty(&receipt) {
        Ok(bytes) => bytes,
        Err(error) => {
            log_startup(
                startup_log,
                format!(
                    "workspace-migration: RETRY required; receipt serialization failed: {error}"
                ),
            );
            migrated.clear();
            return migrated;
        }
    };
    if let Err(error) = std::fs::write(stage.join(MIGRATION_RECEIPT), receipt_bytes)
        .and_then(|_| std::fs::write(stage.join(MIGRATION_MARKER), b"1"))
    {
        log_startup(
            startup_log,
            format!(
                "workspace-migration: RETRY required; could not seal staged generation: {error}"
            ),
        );
        migrated.clear();
        return migrated;
    }
    if let Err(error) = validate_staged_generation(&stage, &receipt) {
        log_startup(
            startup_log,
            format!(
                "workspace-migration: RETRY required; sealed generation validation failed: {error}"
            ),
        );
        migrated.clear();
        return migrated;
    }
    match activate_staged_generation(current, &stage) {
        Ok(rollback) => log_startup(
            startup_log,
            format!(
                "workspace-migration: activated verified generation; rollback={}",
                rollback.display()
            ),
        ),
        Err(error) => {
            log_startup(
                startup_log,
                format!("workspace-migration: RETRY required; activation failed: {error}"),
            );
            migrated.clear();
        }
    }
    migrated
}

#[cfg(test)]
mod workspace_migration_tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "starnet-workspace-migration-{}-{}-{name}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|duration| duration.as_nanos())
                .unwrap_or(0)
        ))
    }

    #[cfg(windows)]
    #[test]
    fn failed_copy_leaves_migration_retryable() {
        use std::os::windows::fs::OpenOptionsExt;

        let base = temp_dir("locked-source");
        let legacy = base.join("legacy");
        let current = base.join("current");
        let startup_log = base.join("startup.log");
        std::fs::create_dir_all(legacy.join("sessions")).unwrap();
        let source = legacy.join("sessions").join("history.jsonl");
        std::fs::write(&source, b"important session").unwrap();

        let lock = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&source)
            .unwrap();
        let migrated = migrate_workspace_data(
            &current,
            std::slice::from_ref(&legacy),
            &Some(startup_log.clone()),
        );
        assert!(
            migrated.is_empty(),
            "a failed legacy root is not reported as migrated"
        );
        assert!(
            !current.join(MIGRATION_MARKER).exists(),
            "a failed copy must not stamp the one-shot marker"
        );
        assert!(
            !current.exists(),
            "a failed copy must not expose a partial live workspace"
        );
        assert!(
            migration_sibling(&current, MIGRATION_STAGE_SUFFIX)
                .join(MIGRATION_PENDING_MARKER)
                .exists(),
            "the failed sibling generation remains retryable"
        );
        let failure_log = std::fs::read_to_string(&startup_log).unwrap();
        assert!(failure_log.contains("RETRY required"));
        assert!(failure_log.contains(&legacy.display().to_string()));

        drop(lock);
        let retried = migrate_workspace_data(&current, std::slice::from_ref(&legacy), &None);
        assert_eq!(
            retried,
            vec![legacy.clone()],
            "the next boot retries the legacy root"
        );
        assert_eq!(
            std::fs::read(current.join("sessions").join("history.jsonl")).unwrap(),
            b"important session"
        );
        assert!(current.join(MIGRATION_MARKER).exists());
        assert!(!current.join(MIGRATION_PENDING_MARKER).exists());
        assert!(current.join(MIGRATION_RECEIPT).exists());

        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn verified_generation_preserves_prior_live_tree_as_rollback() {
        let base = temp_dir("rollback");
        let legacy = base.join("legacy");
        let current = base.join("current");
        std::fs::create_dir_all(&legacy).unwrap();
        std::fs::create_dir_all(&current).unwrap();
        std::fs::write(current.join(MIGRATION_PENDING_MARKER), b"1").unwrap();
        std::fs::write(current.join("agent.save.json"), br#"{"version":1}"#).unwrap();
        std::fs::write(legacy.join("agent.roster.json"), br#"{"agents":[]}"#).unwrap();

        let migrated = migrate_workspace_data(&current, std::slice::from_ref(&legacy), &None);
        assert_eq!(migrated, vec![legacy.clone()]);
        assert!(current.join(MIGRATION_MARKER).exists());
        assert!(current.join(MIGRATION_RECEIPT).exists());
        assert!(current.join("agent.save.json").exists());
        assert!(current.join("agent.roster.json").exists());

        let rollback = std::fs::read_dir(&base)
            .unwrap()
            .flatten()
            .map(|entry| entry.path())
            .find(|path| {
                path.file_name()
                    .and_then(|name| name.to_str())
                    .map(|name| name.starts_with("current.migration-rollback-"))
                    .unwrap_or(false)
            })
            .expect("activation retains the prior live generation");
        assert!(rollback.join("agent.save.json").exists());
        assert!(rollback.join(MIGRATION_PENDING_MARKER).exists());

        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn invalid_semantic_state_never_activates() {
        let base = temp_dir("invalid-json");
        let legacy = base.join("legacy");
        let current = base.join("current");
        std::fs::create_dir_all(&legacy).unwrap();
        std::fs::write(legacy.join("agent.save.json"), b"{not-json").unwrap();

        let migrated = migrate_workspace_data(&current, std::slice::from_ref(&legacy), &None);
        assert!(migrated.is_empty());
        assert!(!current.exists(), "invalid state is never made live");
        assert!(
            migration_sibling(&current, MIGRATION_STAGE_SUFFIX).exists(),
            "invalid stage is retained for recovery and forensics"
        );

        let _ = std::fs::remove_dir_all(base);
    }

    fn station_save(name: &str, updated_at: u64) -> Vec<u8> {
        serde_json::to_vec(&serde_json::json!({
            "version": 1,
            "doc": {
                "schema": "starnet.save",
                "version": 5,
                "updatedAt": updated_at,
                "agent": { "id": "agent", "name": name }
            }
        }))
        .unwrap()
    }

    #[test]
    fn distinct_valid_legacy_stations_wait_for_explicit_selection() {
        let base = temp_dir("station-conflict");
        let first = base.join("first");
        let second = base.join("second");
        let current = base.join("current");
        let startup_log = base.join("startup.log");
        std::fs::create_dir_all(&first).unwrap();
        std::fs::create_dir_all(&second).unwrap();
        std::fs::write(first.join("agent.save.json"), station_save("NOVA", 1)).unwrap();
        std::fs::write(second.join("agent.save.json"), station_save("ORION", 2)).unwrap();

        let migrated = migrate_workspace_data(
            &current,
            &[first.clone(), second.clone()],
            &Some(startup_log.clone()),
        );
        assert!(migrated.is_empty());
        assert!(
            !current.exists(),
            "conflicting stations never create an active generation"
        );
        assert!(first.join("agent.save.json").exists());
        assert!(second.join("agent.save.json").exists());
        assert!(std::fs::read_to_string(startup_log)
            .unwrap()
            .contains("awaiting explicit Recovery Mode selection"));

        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn one_valid_legacy_station_is_selected_without_merging_noise() {
        let base = temp_dir("single-station");
        let station = base.join("station");
        let unrelated = base.join("unrelated");
        let current = base.join("current");
        std::fs::create_dir_all(&station).unwrap();
        std::fs::create_dir_all(&unrelated).unwrap();
        std::fs::write(station.join("agent.save.json"), station_save("NOVA", 1)).unwrap();
        std::fs::write(unrelated.join("unrelated.cache"), b"not station state").unwrap();

        let migrated = migrate_workspace_data(&current, &[station.clone(), unrelated], &None);
        assert_eq!(migrated, vec![station]);
        assert!(current.join("agent.save.json").exists());
        assert!(!current.join("unrelated.cache").exists());

        let _ = std::fs::remove_dir_all(base);
    }
}
