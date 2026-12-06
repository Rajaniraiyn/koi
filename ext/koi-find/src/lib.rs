//! A workspace's files, found as one types after `@`: fff's index (fff.nvim's
//! Rust core, `fff-search`), which walks the folder as git does (`.gitignore`,
//! `.git/info/exclude`, the global excludes), keeps itself current with the
//! file system's events, and matches with typos forgiven, ranking a file by
//! the match, by how recently git saw it change and by its edits not yet
//! committed.
//!
//! Hidden files and folders (`.github/`, `.env`) stay out of the matches
//! unless the query asks for them with a `.` of its own. The workspace must
//! be granted by `capabilities.fs.read`; the home folder and the file
//! system's root are not indexed, being too large to walk. iOS, Android and
//! the web have no workspaces: `Finder.available()` is false there, and
//! `new Finder` throws.
//!
//! A `Finder` can also be given its files (`Finder.over`): another machine's
//! workspace, as `git ls-files` and `git status` list it there. It then walks
//! and watches nothing, so it needs no capability and works wherever the app
//! runs; it matches with fff's own matcher (typos forgiven, the match's
//! quality ranking, the changed files first among equals) and lists folders as
//! the walked index does. `update` replaces its files.
//!
//! Lifetime: a `Finder` is one user of a workspace's index. The first
//! `new Finder(workspace)` starts the index (its walk, then its watcher and
//! git statuses); later ones share it; when the last is disposed (or
//! collected) the index is dropped and its watcher stopped, so a workspace
//! no one searches holds no file handles. A query in flight is a user too.
//!
//! Data flow: calls, not streams. TSX asks (`find` per keystroke, `list` per
//! folder opened) and gets one answer; the index is the state, in Rust, so
//! nothing but the matches (path, score, UTF-16 offsets) crosses. Every call
//! runs on a thread of its own, since the first waits for a walk and a query
//! scans the index; the engine thread only awaits the answer. The watcher is
//! what keeps later answers current, so TSX never polls.

mod listed;

use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::Arc;

use nsh_core::prelude::*;

#[cfg(desktop)]
use desktop::Index;
use listed::Listing;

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

/// A file or folder in a folder of the workspace, as the index has it.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Entry {
    /// Its name in the folder.
    pub name: String,
    /// Whether it is a folder (one with files the index has: git keeps no empty folders).
    pub folder: bool,
    /// A file's change as git sees it, as one letter: `M` modified, `A` added, `U` untracked, `D` deleted, `R` renamed,
    /// otherwise changed `M` too; a folder's its files' one kind of change, or `M` for mixed ones. None: unchanged, or no git repository.
    pub status: Option<String>,
}

/// A file `Finder.over` is given: where it is, and its change.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct IndexedFile {
    /// Its path from the workspace, with `/` between folders.
    pub path: String,
    /// Its change as git sees it, as one letter (see `Entry.status`); none or empty: unchanged.
    pub status: Option<String>,
}

/// Where a finder's files come from.
#[derive(Clone)]
enum Source {
    /// A folder walked, watched and read from git.
    Walked(Arc<Index>),
    /// A list it was given.
    Listed(Arc<Listing>),
}

impl Source {
    fn find(&self, query: &str, limit: usize) -> Result<Vec<FileMatch>, JsError> {
        match self {
            Self::Walked(index) => index.find(query, limit),
            Self::Listed(listing) => Ok(listing.find(query, limit)),
        }
    }

    fn list(&self, dir: &str) -> Result<Vec<Entry>, JsError> {
        match self {
            Self::Walked(index) => index.list(dir),
            Self::Listed(listing) => Ok(listing.list(dir)),
        }
    }
}

/// One user of a workspace's index (the index lives while it has one), or an index of files it was given.
#[class]
pub struct Finder {
    source: Source,
}

#[class]
impl Finder {
    /// Opens the index of `workspace`, starting it (walking, then watching)
    /// unless another `Finder` has it open. Throws `ERR_ACCESS_DENIED` when
    /// the workspace is not granted, `ERR_FEATURE_UNAVAILABLE_ON_PLATFORM`
    /// off the desktops.
    pub fn new(sys: System, workspace: String) -> Result<Self, JsError> {
        if !sys.os.is_desktop() {
            return Err(unavailable());
        }
        let root = sys
            .access
            .authorize_file_with_paths(std::path::Path::new(&workspace), &sys.data_dir.clone().unwrap_or_default(), &sys.paths, false)
            .map_err(|_| JsError::access_denied(format!("`{workspace}` is not granted by capabilities.fs.read"), "fs", workspace.clone()))?;
        Ok(Self { source: Source::Walked(Index::open(&root, sys.data_dir.as_deref())?) })
    }

    /// An index of `files` instead of a folder: another machine's workspace, as `git ls-files` and `git status` list it
    /// there. Nothing is read from this machine, so no capability is needed and it works on every platform. Searched and
    /// listed as a folder's index is; `update` replaces the files.
    pub fn over(files: Vec<IndexedFile>) -> Self {
        Self { source: Source::Listed(Arc::new(Listing::new(files))) }
    }

    /// Replaces the files of a finder made by `over` (a search in flight finishes with the ones it began with). Throws
    /// on a finder of a folder, whose files are what is on disk.
    pub fn update(&self, files: Vec<IndexedFile>) -> Result<(), JsError> {
        match &self.source {
            Source::Listed(listing) => {
                listing.replace(files);
                Ok(())
            }
            Source::Walked(_) => Err(JsError::Error("a finder of a folder takes no files: only one made by `Finder.over` does".into())),
        }
    }

    /// Whether folders are walked here: the desktops (macOS, Windows, Linux). `over` works everywhere.
    pub fn available(sys: System) -> bool {
        cfg!(desktop) && sys.os.is_desktop()
    }

    /// The `limit` files that match `query` best, best first; with an empty
    /// query, the files changed most recently.
    pub fn find(&self, query: String, limit: u32) -> Later<Vec<FileMatch>> {
        let source = self.source.clone();
        Later::new(off_thread(move || source.find(&query, limit as usize)))
    }

    /// What is in the folder `dir` (its path from the workspace, `""` for the workspace itself) as the index has
    /// it, git's ignored files left out, hidden ones in: folders first, then files, each by name.
    pub fn list(&self, dir: String) -> Later<Vec<Entry>> {
        let source = self.source.clone();
        Later::new(off_thread(move || source.list(&dir)))
    }
}

/// `work`'s result, run on a thread of its own: a workspace's first query waits for its walk.
async fn off_thread<T: Send + 'static>(work: impl FnOnce() -> Result<T, JsError> + Send + 'static) -> Result<T, JsError> {
    let (sender, answer) = async_channel::bounded(1);
    std::thread::spawn(move || {
        // Room for the one answer: it never waits.
        let _ = sender.try_send(work());
    });
    answer.recv().await.map_err(|_| JsError::Error("the search stopped".into()))?
}

fn unavailable() -> JsError {
    JsError::Error("there are no workspaces to search on this platform".into()).with_code(nsh_core::element::codes::UNAVAILABLE)
}

/// No index off the desktops: no `Finder` is ever made there.
#[cfg(not(desktop))]
enum Index {}

#[cfg(not(desktop))]
impl Index {
    fn open(_root: &std::path::Path, _data_dir: Option<&std::path::Path>) -> Result<Arc<Self>, JsError> {
        Err(unavailable())
    }

    fn find(&self, _query: &str, _limit: usize) -> Result<Vec<FileMatch>, JsError> {
        match *self {}
    }

    fn list(&self, _dir: &str) -> Result<Vec<Entry>, JsError> {
        match *self {}
    }
}

/// What is in the folder `dir` (its path from the workspace, `""` for the workspace itself) of the files given as
/// `(path, change)`: folders first, then files, each by name; a folder's change is its files' one kind, or `M` when mixed.
pub fn entries<'a>(files: impl Iterator<Item = (Cow<'a, str>, Option<&'a str>)>, dir: &str) -> Vec<Entry> {
    let prefix = match dir.trim_matches('/') {
        "" => String::new(),
        dir => format!("{dir}/"),
    };
    // By name: a folder's entry, and whether anything in it changed.
    let mut entries: HashMap<String, Entry> = HashMap::new();
    for (path, status) in files {
        let Some(rest) = path.strip_prefix(&prefix) else { continue };
        match rest.split_once('/') {
            Some((folder, _)) => {
                let entry = entries.entry(folder.to_owned()).or_insert_with(|| Entry { name: folder.to_owned(), folder: true, status: None });
                // One kind of change throughout (a new folder's files all untracked) is the folder's; mixed, it changed.
                entry.status = match (entry.status.take(), status) {
                    (None, status) => status.map(Into::into),
                    (Some(was), Some(now)) if was != now => Some("M".into()),
                    (was, _) => was,
                };
            }
            None => {
                entries.insert(rest.to_owned(), Entry { name: rest.to_owned(), folder: false, status: status.map(Into::into) });
            }
        }
    }
    let mut entries: Vec<Entry> = entries.into_values().collect();
    entries.sort_by(|a, b| b.folder.cmp(&a.folder).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())).then_with(|| a.name.cmp(&b.name)));
    entries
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
    use std::borrow::Cow;
    use std::collections::HashMap;
    use std::path::{Path, PathBuf};
    use std::sync::{Arc, LazyLock, Mutex, MutexGuard, Once, OnceLock, Weak};
    use std::time::Duration;

    use fff_search::file_picker::FilePicker;
    use fff_search::frecency::FrecencyTracker;
    use fff_search::{FFFMode, FileItem, FilePickerOptions, FuzzySearchOptions, PaginationArgs, QueryParser, SharedFilePicker, SharedFrecency};
    use nsh_core::prelude::*;

    use crate::{Entry, FileMatch, entries, is_hidden, utf16_indices, wants_hidden};

    /// How long a workspace's first query waits for its walk; after it, what
    /// was walked so far is searched.
    const WALK: Duration = Duration::from_secs(3);
    /// How long a workspace's first listing waits: a folder half walked would
    /// show as if it held less.
    const LIST_WALK: Duration = Duration::from_secs(30);

    /// The indexes open, by their workspace's folder: weak, so the last user's going drops one.
    static OPEN: LazyLock<Mutex<HashMap<PathBuf, Weak<Index>>>> = LazyLock::new(Default::default);
    /// The files' recent changes, kept in the app's data folder; none without one.
    static FRECENCY: OnceLock<SharedFrecency> = OnceLock::new();

    /// A workspace's index, its watcher and its git statuses, while it has users.
    pub struct Index {
        root: PathBuf,
        pub(crate) files: SharedFilePicker,
        frecency: &'static SharedFrecency,
        /// fff reads git's statuses after its walk, on a thread of its own: the first listing reads them itself, so
        /// its letters are there from the start. Then the watcher keeps them current.
        statuses: Once,
    }

    impl Index {
        /// The index of `root`: the one open, else a new one, walking, then watching.
        pub fn open(root: &Path, data_dir: Option<&Path>) -> Result<Arc<Self>, JsError> {
            let mut open = lock(&OPEN);
            if let Some(index) = open.get(root).and_then(Weak::upgrade) {
                return Ok(index);
            }
            let frecency = frecency(data_dir);
            let files = SharedFilePicker::default();
            let options = FilePickerOptions { base_path: root.to_string_lossy().into_owned(), mode: FFFMode::Ai, ..Default::default() };
            FilePicker::new_with_shared_state(files.clone(), frecency.clone(), options).map_err(|error| match error {
                fff_search::Error::FilesystemRoot(_) => JsError::Error("the home folder and the file system's root are too large to search".into()),
                other => failed(other),
            })?;
            let index = Arc::new(Self { root: root.to_owned(), files, frecency, statuses: Once::new() });
            open.insert(root.to_owned(), Arc::downgrade(&index));
            Ok(index)
        }

        pub fn find(&self, query: &str, limit: usize) -> Result<Vec<FileMatch>, JsError> {
            self.files.wait_for_scan(WALK);
            let guard = self.files.read().map_err(failed)?;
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

        pub fn list(&self, dir: &str) -> Result<Vec<Entry>, JsError> {
            self.files.wait_for_scan(LIST_WALK);
            self.statuses.call_once(|| {
                let _ = self.files.refresh_git_status(self.frecency);
            });
            let guard = self.files.read().map_err(failed)?;
            let Some(picker) = guard.as_ref() else { return Ok(Vec::new()) };
            let files = picker.get_files().iter().chain(picker.get_overflow_files()).filter(|item| !item.is_deleted());
            Ok(entries(files.map(|item| (Cow::Owned(item.relative_path(picker)), letter(item))), dir))
        }
    }

    /// The last user went: the index is closed, its walk cancelled and its watcher stopped, even while fff's own
    /// threads still hold the shared picker.
    impl Drop for Index {
        fn drop(&mut self) {
            {
                let mut open = lock(&OPEN);
                // Unless a new user opened the workspace again meanwhile.
                if open.get(&self.root).is_some_and(|index| index.strong_count() == 0) {
                    open.remove(&self.root);
                }
            }
            // Taken out under fff's lock, dropped outside it: dropping wakes fff's threads, which take that lock.
            let picker = self.files.write().ok().and_then(|mut files| files.take());
            if let Some(mut picker) = picker {
                picker.stop_background_monitor();
            }
        }
    }

    /// A file's change as one letter (`Entry::status`); none when it is unchanged or ignored.
    fn letter(item: &FileItem) -> Option<&'static str> {
        match fff_search::git::format_git_status_opt(item.git_status) {
            Some("untracked") => Some("U"),
            Some("modified" | "staged_modified") => Some("M"),
            Some("deleted" | "staged_deleted") => Some("D"),
            Some("renamed") => Some("R"),
            Some("staged_new") => Some("A"),
            Some(_) => None,
            // What it does not name (a conflict, a changed type) is a change too.
            None => Some("M"),
        }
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

    /// A lock that survives a panic while it was held: the map stays whole.
    fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
        mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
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
        use std::path::PathBuf;
        use std::process::Command;
        use std::sync::Arc;
        use std::sync::atomic::Ordering;
        use std::time::{Duration, Instant};

        use crate::desktop::Index;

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

        fn paths(index: &Index, query: &str) -> Vec<String> {
            index.find(query, 20).unwrap().into_iter().map(|found| found.path).collect()
        }

        #[test]
        fn matches_as_git_sees_the_files() {
            let root = workspace("matches");
            let index = Index::open(&root, None).unwrap();
            let found = index.find("mainrs", 20).unwrap();
            assert_eq!(found[0].path, "src/main.rs");
            // "main" and "rs" of "src/main.rs", by UTF-16 offset.
            assert!(found[0].indices.starts_with(&[4, 5, 6, 7]), "{:?}", found[0].indices);
            // Ignored by .gitignore: never found.
            assert!(!paths(&index, "main").iter().any(|path| path.starts_with("target/")));
            // Hidden unless the query has a dot of its own there.
            assert!(!paths(&index, "ci").iter().any(|path| path.starts_with(".github/")));
            assert!(paths(&index, ".github").contains(&".github/workflows/ci.yml".to_owned()));
            // A typo is forgiven.
            assert_eq!(paths(&index, "readmw")[0], "README.md");
            // A single character is in the name.
            assert_eq!(paths(&index, "l"), ["src/lib.rs"]);
            std::fs::remove_dir_all(root).unwrap();
        }

        #[test]
        fn lists_a_folder_as_git_sees_it() {
            let root = workspace("list");
            let index = Index::open(&root, None).unwrap();
            let top: Vec<(String, bool, Option<String>)> = index.list("").unwrap().into_iter().map(|entry| (entry.name, entry.folder, entry.status)).collect();
            // Folders first, ignored target/ left out, hidden ones in; everything untracked in a repository with no commit.
            let names: Vec<&str> = top.iter().map(|(name, _, _)| name.as_str()).collect();
            assert_eq!(names, [".github", "src", ".gitignore", "README.md"], "{top:?}");
            assert!(top.iter().all(|(_, _, status)| status.as_deref() == Some("U")), "{top:?}");
            let src: Vec<String> = index.list("src").unwrap().into_iter().map(|entry| entry.name).collect();
            assert_eq!(src, ["lib.rs", "main.rs"]);
            std::fs::remove_dir_all(root).unwrap();
        }

        #[test]
        fn new_files_are_found_once_written() {
            let root = workspace("watch");
            let index = Index::open(&root, None).unwrap();
            assert!(paths(&index, "notes").is_empty());
            // A file written before the watcher is up is one it never hears of: the index watches first. Under load
            // (a full `nsh test`) both take a while.
            assert!(index.files.wait_for_watcher(Duration::from_secs(30)), "the watcher never started");
            std::fs::write(root.join("src/notes.md"), "").unwrap();
            let deadline = Instant::now() + Duration::from_secs(30);
            while !paths(&index, "notes").contains(&"src/notes.md".to_owned()) {
                assert!(Instant::now() < deadline, "the new file was never found");
                std::thread::sleep(Duration::from_millis(50));
            }
            std::fs::remove_dir_all(root).unwrap();
        }

        #[test]
        fn an_index_lives_while_it_has_users() {
            let root = workspace("lifetime");
            let first = Index::open(&root, None).unwrap();
            let second = Index::open(&root, None).unwrap();
            assert!(Arc::ptr_eq(&first, &second), "two users of a workspace share its index");
            assert!(first.files.wait_for_watcher(Duration::from_secs(30)), "the watcher never started");
            let files = first.files.clone();
            let watching = files.read().unwrap().as_ref().unwrap().watcher_signal();

            drop(first);
            assert!(files.read().unwrap().is_some(), "the index went with a user left");
            assert!(watching.load(Ordering::Acquire), "the watcher stopped with a user left");
            assert_eq!(paths(&second, "mainrs")[0], "src/main.rs");

            drop(second);
            assert!(files.read().unwrap().is_none(), "the index outlived its last user");
            assert!(!watching.load(Ordering::Acquire), "the watcher outlived its last user");

            // A user after the last starts a new index.
            let third = Index::open(&root, None).unwrap();
            assert!(third.files.read().unwrap().is_some());
            assert_eq!(paths(&third, "mainrs")[0], "src/main.rs");
            std::fs::remove_dir_all(root).unwrap();
        }
    }
}
