//! A workspace's files, found as one types after `@`: fff's index (fff.nvim's
//! Rust core, `fff-search`), which walks the folder as git does (`.gitignore`,
//! `.git/info/exclude`, the global excludes), keeps itself current with the
//! file system's events, and matches with typos forgiven, ranking a file by
//! the match, by how recently git saw it change and by its edits not yet
//! committed. One index per workspace, shared by every query in the process;
//! the first query starts it and waits a moment for its walk.
//!
//! Hidden files and folders (`.github/`, `.env`) stay out of the matches
//! unless the query asks for them with a `.` of its own. The workspace must
//! be granted by `capabilities.fs.read`; the home folder and the file
//! system's root are not indexed, being too large to walk. iOS, Android and
//! the web have no workspaces: `Finder.available()` is false there.

use nsh_core::prelude::*;

/// What `koi-find` exports to TSX.
#[native_module("koi-find")]
fn native(registry: &mut Registry) {
    registry.class::<Finder>();
}

/// A file that matches a query.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct FileMatch {
    /// Its path from the workspace, with `/` between folders.
    pub path: String,
    /// How well it matches, the match and the file's recent changes
    /// together: higher is better.
    pub score: i32,
    /// Where the query's characters matched in `path`, as UTF-16 offsets
    /// (JS's string indices), ascending.
    pub indices: Vec<u32>,
}

/// The workspaces' indexes.
#[class]
pub struct Finder;

#[class]
impl Finder {
    /// Whether workspaces are indexed here: the desktops (macOS, Windows, Linux).
    pub fn available(sys: System) -> bool {
        cfg!(desktop) && sys.os.is_desktop()
    }

    /// The `limit` files of `workspace` that match `query` best, best first;
    /// with an empty query, the files changed most recently. Throws
    /// `ERR_ACCESS_DENIED` when the workspace is not granted,
    /// `ERR_FEATURE_UNAVAILABLE_ON_PLATFORM` off the desktops.
    #[cfg(desktop)]
    pub async fn find(sys: System, workspace: String, query: String, limit: u32) -> Result<Vec<FileMatch>, JsError> {
        if !sys.os.is_desktop() {
            return Err(unavailable());
        }
        let root = sys
            .access
            .authorize_file_with_paths(std::path::Path::new(&workspace), &sys.data_dir.clone().unwrap_or_default(), &sys.paths, false)
            .map_err(|_| JsError::access_denied(format!("`{workspace}` is not granted by capabilities.fs.read"), "fs", workspace))?;
        let data_dir = sys.data_dir.clone();
        // The first query of a workspace waits for its walk: off the JS thread.
        let (sender, answer) = async_channel::bounded(1);
        std::thread::spawn(move || {
            let _ = sender.send_blocking(desktop::find(&root, data_dir.as_deref(), &query, limit as usize));
        });
        answer.recv().await.map_err(|_| JsError::Error("the search stopped".into()))?
    }

    /// Finds nothing: there are no workspaces here.
    #[cfg(not(desktop))]
    pub async fn find(_workspace: String, _query: String, _limit: u32) -> Result<Vec<FileMatch>, JsError> {
        Err(unavailable())
    }
}

fn unavailable() -> JsError {
    JsError::Error("there are no workspaces to search on this platform".into()).with_code(nsh_core::element::codes::UNAVAILABLE)
}

/// Whether `query` asks for hidden files: a `.` starting it or one of its folders.
pub fn wants_hidden(query: &str) -> bool {
    query.starts_with('.') || query.contains("/.")
}

/// Whether `path` is in a hidden folder or is a hidden file.
pub fn is_hidden(path: &str) -> bool {
    path.split('/').any(|part| part.starts_with('.'))
}

/// The UTF-16 offsets of the characters in the byte `ranges` of `text`.
pub fn utf16_indices(text: &str, ranges: &[(u32, u32)]) -> Vec<u32> {
    let mut indices = Vec::new();
    let mut unit = 0;
    for (byte, char) in text.char_indices() {
        let byte = byte as u32;
        if ranges.iter().any(|&(start, end)| start <= byte && byte < end) {
            indices.extend(unit..unit + char.len_utf16() as u32);
        }
        unit += char.len_utf16() as u32;
    }
    indices
}

#[cfg(desktop)]
mod desktop {
    use std::collections::HashMap;
    use std::path::{Path, PathBuf};
    use std::sync::{LazyLock, Mutex, OnceLock};
    use std::time::Duration;

    use fff_search::file_picker::FilePicker;
    use fff_search::frecency::FrecencyTracker;
    use fff_search::{FFFMode, FilePickerOptions, FuzzySearchOptions, PaginationArgs, QueryParser, SharedFilePicker, SharedFrecency};
    use nsh_core::prelude::*;

    use super::{FileMatch, is_hidden, utf16_indices, wants_hidden};

    /// How long a workspace's first query waits for its walk; after it, what
    /// was walked so far is searched.
    const WALK: Duration = Duration::from_secs(3);

    /// Each workspace's index, by its folder.
    static INDEXES: LazyLock<Mutex<HashMap<PathBuf, SharedFilePicker>>> = LazyLock::new(Default::default);
    /// The files' recent changes, kept in the app's data folder; none without one.
    static FRECENCY: OnceLock<SharedFrecency> = OnceLock::new();

    pub fn find(root: &Path, data_dir: Option<&Path>, query: &str, limit: usize) -> Result<Vec<FileMatch>, JsError> {
        let index = index(root, data_dir)?;
        index.wait_for_scan(WALK);
        let guard = index.read().map_err(failed)?;
        let Some(picker) = guard.as_ref() else { return Ok(Vec::new()) };
        let query = query.trim();
        let parsed = QueryParser::default().parse(query);
        // Hidden files are dropped after the search: room for them in the page.
        let page = PaginationArgs { offset: 0, limit: limit.saturating_mul(4).max(100) };
        let found = picker.fuzzy_search(&parsed, None, FuzzySearchOptions { pagination: page, ..Default::default() });
        let hidden = wants_hidden(query);
        // A single character is too little for fff to match on (it ranks every file then): it must be in the name.
        let single = (query.chars().count() == 1).then(|| query.to_lowercase());
        let mut matches = Vec::new();
        for ((item, score), ranges) in found.items.iter().zip(&found.scores).zip(&found.match_byte_offsets) {
            let path = item.relative_path(picker);
            if !hidden && is_hidden(&path) {
                continue;
            }
            let indices = match &single {
                Some(char) => {
                    let name = path.rfind('/').map_or(0, |slash| slash + 1);
                    let Some(at) = path[name..].to_lowercase().find(char.as_str()) else { continue };
                    let byte = (name + at) as u32;
                    utf16_indices(&path, &[(byte, byte + 1)])
                }
                None => utf16_indices(&path, ranges),
            };
            matches.push(FileMatch { path, score: score.total, indices });
            if matches.len() == limit {
                break;
            }
        }
        Ok(matches)
    }

    /// The index of `root`, started (walking, then watching) on its first query.
    pub(crate) fn index(root: &Path, data_dir: Option<&Path>) -> Result<SharedFilePicker, JsError> {
        let mut indexes = INDEXES.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(index) = indexes.get(root) {
            return Ok(index.clone());
        }
        let index = SharedFilePicker::default();
        let options = FilePickerOptions { base_path: root.to_string_lossy().into_owned(), mode: FFFMode::Ai, ..Default::default() };
        FilePicker::new_with_shared_state(index.clone(), frecency(data_dir).clone(), options).map_err(|error| match error {
            fff_search::Error::FilesystemRoot(_) => JsError::Error("the home folder and the file system's root are too large to search".into()),
            other => failed(other),
        })?;
        indexes.insert(root.to_owned(), index.clone());
        Ok(index)
    }

    fn frecency(data_dir: Option<&Path>) -> &'static SharedFrecency {
        FRECENCY.get_or_init(|| {
            let shared = SharedFrecency::default();
            let opened = data_dir.and_then(|dir| FrecencyTracker::open(dir.join("find").join("frecency")).ok());
            match opened.map(|tracker| shared.init(tracker)) {
                Some(Ok(())) => shared,
                _ => SharedFrecency::noop(),
            }
        })
    }

    fn failed(error: impl std::fmt::Display) -> JsError {
        JsError::Error(error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::{is_hidden, utf16_indices, wants_hidden};

    #[test]
    fn indices_count_utf16_units() {
        // "é" is two bytes and one unit; "🐟" four bytes and two units.
        let text = "é🐟ab";
        assert_eq!(utf16_indices(text, &[(0, 2)]), [0]);
        assert_eq!(utf16_indices(text, &[(2, 6)]), [1, 2]);
        assert_eq!(utf16_indices(text, &[(6, 8)]), [3, 4]);
        assert_eq!(utf16_indices("src/main.rs", &[(4, 8), (9, 11)]), [4, 5, 6, 7, 9, 10]);
    }

    #[test]
    fn hidden_paths_only_when_asked() {
        assert!(is_hidden(".github/workflows/ci.yml"));
        assert!(is_hidden("src/.env"));
        assert!(!is_hidden("src/main.rs"));
        assert!(wants_hidden(".gith"));
        assert!(wants_hidden("src/.en"));
        assert!(!wants_hidden("main.rs"));
    }

    #[cfg(desktop)]
    mod index {
        use std::path::{Path, PathBuf};
        use std::process::Command;
        use std::time::{Duration, Instant};

        use super::super::desktop::{find, index};

        /// A git repository with a few files, an ignored folder and a hidden one.
        fn workspace(name: &str) -> PathBuf {
            let root = std::env::temp_dir().join(format!("koi-find-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&root);
            for (path, text) in [
                ("src/main.rs", "fn main() {}"),
                ("src/lib.rs", ""),
                ("README.md", ""),
                ("target/debug/main.d", ""),
                (".github/workflows/ci.yml", ""),
                (".gitignore", "target/\n"),
            ] {
                let file = root.join(path);
                std::fs::create_dir_all(file.parent().unwrap()).unwrap();
                std::fs::write(file, text).unwrap();
            }
            assert!(Command::new("git").arg("init").arg("-q").arg(&root).status().unwrap().success());
            // fff keeps symlinks resolved as the watcher reports them (macOS's /var is /private/var).
            std::fs::canonicalize(root).unwrap()
        }

        fn paths(root: &Path, query: &str) -> Vec<String> {
            find(root, None, query, 20).unwrap().into_iter().map(|found| found.path).collect()
        }

        #[test]
        fn matches_as_git_sees_the_files() {
            let root = workspace("matches");
            let found = find(&root, None, "mainrs", 20).unwrap();
            assert_eq!(found[0].path, "src/main.rs");
            // "main" and "rs" of "src/main.rs", by UTF-16 offset.
            assert!(found[0].indices.starts_with(&[4, 5, 6, 7]), "{:?}", found[0].indices);
            // Ignored by .gitignore: never found.
            assert!(!paths(&root, "main").iter().any(|path| path.starts_with("target/")));
            // Hidden unless the query has a dot of its own there.
            assert!(!paths(&root, "ci").iter().any(|path| path.starts_with(".github/")));
            assert!(paths(&root, ".github").contains(&".github/workflows/ci.yml".to_owned()));
            // A typo is forgiven.
            assert_eq!(paths(&root, "readmw")[0], "README.md");
            // A single character is in the name.
            assert_eq!(paths(&root, "l"), ["src/lib.rs"]);
            std::fs::remove_dir_all(root).unwrap();
        }

        #[test]
        fn new_files_are_found_once_written() {
            let root = workspace("watch");
            assert!(paths(&root, "notes").is_empty());
            // A file written before the watcher is up is one it never hears of: the index watches first. Under load
            // (a full `nsh test`) both take a while.
            assert!(index(&root, None).unwrap().wait_for_watcher(Duration::from_secs(30)), "the watcher never started");
            std::fs::write(root.join("src/notes.md"), "").unwrap();
            let deadline = Instant::now() + Duration::from_secs(30);
            while !paths(&root, "notes").contains(&"src/notes.md".to_owned()) {
                assert!(Instant::now() < deadline, "the new file was never found");
                std::thread::sleep(Duration::from_millis(50));
            }
            std::fs::remove_dir_all(root).unwrap();
        }
    }
}
