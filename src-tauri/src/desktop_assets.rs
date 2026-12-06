//! Share packaged media with the sidecar without changing the Tauri origin,
//! protocol response handling, HTML transformation, or IPC permissions.
use std::borrow::Cow;
use std::collections::{BTreeSet, HashMap};
use std::path::{Component, Path, PathBuf};
use std::sync::{OnceLock, RwLock};
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::{App, Assets, Wry};

pub(crate) struct DesktopAssets {
    embedded: Box<dyn Assets<Wry>>,
    media: BTreeSet<String>,
    root: OnceLock<PathBuf>,
    embedded_cache: RwLock<HashMap<String, Vec<u8>>>,
    media_paths: RwLock<HashMap<String, PathBuf>>,
}

impl DesktopAssets {
    pub(crate) fn new(embedded: Box<dyn Assets<Wry>>) -> Self {
        Self {
            embedded,
            media: serde_json::from_str(include_str!("../frontend-embed/loose-assets.json"))
                .expect("invalid staged media allowlist"),
            root: OnceLock::new(),
            embedded_cache: RwLock::new(HashMap::new()),
            media_paths: RwLock::new(HashMap::new()),
        }
    }

    fn read_media(&self, key: &str) -> Option<Vec<u8>> {
        if !self.media.contains(key) {
            return None;
        }
        let root = self.root.get()?;
        if let Ok(paths) = self.media_paths.read() {
            if let Some(cached) = paths.get(key) {
                if let Ok(bytes) = std::fs::read(cached) {
                    return Some(bytes);
                }
            }
        }
        let candidate = resolve_media_path(root, key)?;
        let bytes = std::fs::read(&candidate).ok()?;
        if let Ok(mut paths) = self.media_paths.write() {
            if paths.len() < 1024 {
                paths.insert(key.to_string(), candidate);
            }
        }
        Some(bytes)
    }

    fn get_embedded_cached(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        let key_str = key.as_ref();
        let cacheable = key_str.ends_with(".js")
            || key_str.ends_with(".css")
            || key_str.ends_with(".html")
            || key_str.ends_with(".json");
        if !cacheable {
            return self.embedded.get(key);
        }
        if let Ok(cache) = self.embedded_cache.read() {
            if let Some(bytes) = cache.get(key_str) {
                return Some(Cow::Owned(bytes.clone()));
            }
        }
        let found = self.embedded.get(key)?;
        let owned = found.into_owned();
        if let Ok(mut cache) = self.embedded_cache.write() {
            if cache.len() < 512 {
                cache.insert(key_str.to_string(), owned.clone());
            }
        }
        Some(Cow::Owned(owned))
    }
}

fn resolve_media_path(root: &Path, key: &str) -> Option<PathBuf> {
    let relative = key.strip_prefix("/assets/")?;
    // Reject Windows alternate streams, drive/UNC paths and traversal on every OS.
    if relative.is_empty()
        || relative.contains(['\\', ':'])
        || Path::new(relative)
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return None;
    }
    let candidate = root.join(relative).canonicalize().ok()?;
    if !candidate.starts_with(root) || !candidate.is_file() {
        return None; // also rejects a symlink/junction escaping the media root
    }
    Some(candidate)
}

pub(crate) fn exe_stat_fingerprint() -> Option<String> {
    let meta = std::fs::metadata(std::env::current_exe().ok()?).ok()?;
    let len = meta.len();
    if len == 0 {
        return None;
    }
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    Some(format!("{len}:{mtime}"))
}

pub(crate) fn warm_exe_meta_matches(
    marker_path: Option<&PathBuf>,
    current_version: &str,
    stat_now: Option<&str>,
    last_id: Option<&str>,
) -> bool {
    let (Some(mp), Some(stat), Some(last)) = (
        marker_path.and_then(|p| p.parent().map(|d| d.join("last-run-exe-meta"))),
        stat_now,
        last_id,
    ) else {
        return false;
    };
    std::fs::read_to_string(&mp)
        .map(|s| s.trim() == format!("{}|{}|{}", current_version.trim(), stat, last))
        .unwrap_or(false)
}

pub(crate) fn write_warm_exe_meta(
    marker_path: Option<&PathBuf>,
    current_version: &str,
    stat_now: Option<&str>,
    current_build: &str,
) {
    if let (Some(mp), Some(stat)) = (
        marker_path.and_then(|p| p.parent().map(|d| d.join("last-run-exe-meta"))),
        stat_now,
    ) {
        let _ = std::fs::write(mp, format!("{}|{}|{}", current_version.trim(), stat, current_build));
    }
}

#[cfg(test)]
fn read_media(root: &Path, key: &str) -> Option<Vec<u8>> {
    let candidate = resolve_media_path(root, key)?;
    std::fs::read(candidate).ok()
}

impl Assets<Wry> for DesktopAssets {
    fn setup(&self, app: &App<Wry>) {
        self.embedded.setup(app);
        let media = super::project_root(app.handle())
            .join("frontend")
            .join("assets");
        match media.canonicalize() {
            Ok(root) => {
                let _ = self.root.set(root);
            }
            Err(error) => super::log_startup(
                &super::startup_log_path(app.handle()),
                format!("desktop media unavailable: {}: {error}", media.display()),
            ),
        }
    }

    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        self.get_embedded_cached(key)
            .or_else(|| self.read_media(key.as_ref()).map(Cow::Owned))
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(
            self.embedded
                .iter()
                .chain(self.media.iter().filter_map(|key| {
                    self.read_media(key)
                        .map(|bytes| (Cow::Borrowed(key.as_str()), Cow::Owned(bytes)))
                })),
        )
    }

    fn csp_hashes(&self, path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        self.embedded.csp_hashes(path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TestEmbedded;
    impl Assets<Wry> for TestEmbedded {
        fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
            (key.as_ref() == "/index.html").then(|| Cow::Borrowed(b"embedded HTML".as_slice()))
        }
        fn iter(&self) -> Box<AssetsIter<'_>> {
            Box::new(std::iter::empty())
        }
        fn csp_hashes(&self, _: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
            Box::new(std::iter::once(CspHash::Script("sha256-test")))
        }
    }

    #[test]
    fn media_reads_are_confined_to_the_resource_directory() {
        let temp = std::env::temp_dir().join(format!("starnet-media-{}", uuid::Uuid::new_v4()));
        let root = temp.join("assets");
        std::fs::create_dir_all(root.join("nested")).unwrap();
        std::fs::write(root.join("nested/texture.png"), b"texture").unwrap();
        std::fs::write(temp.join("secret"), b"outside").unwrap();
        let root = root.canonicalize().unwrap();
        let assets = DesktopAssets {
            embedded: Box::new(TestEmbedded),
            media: BTreeSet::from(["/assets/nested/texture.png".into()]),
            root: OnceLock::from(root.clone()),
            embedded_cache: RwLock::new(HashMap::new()),
            media_paths: RwLock::new(HashMap::new()),
        };
        assert_eq!(
            assets.get(&AssetKey::from("index.html")).unwrap().as_ref(),
            b"embedded HTML"
        );
        assert_eq!(
            assets
                .get(&AssetKey::from("assets/nested/texture.png"))
                .unwrap()
                .as_ref(),
            b"texture"
        );
        std::fs::write(root.join("unlisted.png"), b"not in the build").unwrap();
        assert!(assets.get(&AssetKey::from("assets/unlisted.png")).is_none());
        assert_eq!(
            assets
                .csp_hashes(&AssetKey::from("index.html"))
                .next()
                .unwrap()
                .hash(),
            "sha256-test"
        );
        assert_eq!(
            read_media(&root, "/assets/nested/texture.png"),
            Some(b"texture".to_vec())
        );
        for path in [
            "/assets/../secret",
            "/assets/nested/../../secret",
            "/assets/",
            "/assets/nested",
            "/assets/missing.png",
            "/assets/C:/secret",
            "/assets/nested\\texture.png",
            "/assets/nested/texture.png:stream",
            "/sidecar/index.js",
            "/assets//secret",
        ] {
            assert!(read_media(&root, path).is_none(), "{path}");
        }
        std::fs::remove_dir_all(temp).unwrap();
    }
}
