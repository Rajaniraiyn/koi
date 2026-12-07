//! The walked index: fff's picker, shared by every `Finder` of a workspace and closed with the last of them.

use std::borrow::Cow;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, Once, OnceLock, Weak};
use std::time::Duration;

use fff_search::file_picker::FilePicker;
use fff_search::frecency::FrecencyTracker;
use fff_search::{FFFMode, FileItem, FilePickerOptions, FuzzySearchOptions, PaginationArgs, QueryParser, SharedFilePicker, SharedFrecency};
use nsh_core::prelude::*;

use crate::{Entry, FileMatch, entries, is_hidden, name_at, utf16_indices, wants_hidden};

/// A first query waits this long for the walk; after that it searches what is walked so far.
const WALK: Duration = Duration::from_secs(3);
/// A first listing waits for the walk, else a half-walked folder would look smaller than it is.
const LIST_WALK: Duration = Duration::from_secs(30);

/// The open indexes by workspace folder. Weak, so the last user's drop closes one.
static OPEN: LazyLock<Mutex<HashMap<PathBuf, Weak<Index>>>> = LazyLock::new(Default::default);
/// Recent changes, kept in the app's data folder; none without one.
static FRECENCY: OnceLock<SharedFrecency> = OnceLock::new();

/// A workspace's index, its watcher and its git statuses, while it has users.
pub struct Index {
    root: PathBuf,
    pub(crate) files: SharedFilePicker,
    frecency: &'static SharedFrecency,
    /// Git statuses are read once, by the first listing, so its letters are there from the start.
    statuses: Once,
}

impl Index {
    /// The index of `root`: the open one, else a new one.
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
        // Room for the hidden files, which are dropped after the search.
        let page = PaginationArgs { offset: 0, limit: limit.saturating_mul(4).max(100) };
        let found = picker.fuzzy_search(&parsed, None, FuzzySearchOptions { pagination: page, ..Default::default() });
        let hidden = wants_hidden(query);
        // One character is too little for fff to match on (it ranks every file then), so it must be in the name.
        let single = (query.chars().count() == 1).then(|| query.to_lowercase());
        let mut matches = Vec::new();
        for ((item, score), ranges) in found.items.iter().zip(&found.scores).zip(&found.match_byte_offsets) {
            let path = item.relative_path(picker);
            if !hidden && is_hidden(&path) {
                continue;
            }
            let indices = match &single {
                Some(needle) => {
                    let Some(byte) = name_at(&path, needle) else { continue };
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

/// The last user went: close the index, cancel its walk and stop its watcher, even while fff's threads hold the picker.
impl Drop for Index {
    fn drop(&mut self) {
        {
            let mut open = lock(&OPEN);
            // Unless a new user has opened the workspace meanwhile.
            if open.get(&self.root).is_some_and(|index| index.strong_count() == 0) {
                open.remove(&self.root);
            }
        }
        // Dropped outside fff's lock: dropping wakes fff's threads, which take that lock.
        let picker = self.files.write().ok().and_then(|mut files| files.take());
        if let Some(mut picker) = picker {
            picker.stop_background_monitor();
        }
    }
}

/// A file's change as one letter (`Entry::status`); none when unchanged or ignored.
fn letter(item: &FileItem) -> Option<&'static str> {
    match fff_search::git::format_git_status_opt(item.git_status) {
        Some("untracked") => Some("U"),
        Some("modified" | "staged_modified") => Some("M"),
        Some("deleted" | "staged_deleted") => Some("D"),
        Some("renamed") => Some("R"),
        Some("staged_new") => Some("A"),
        Some(_) => None,
        // A status without a name here (a conflict, a changed type) still counts as a change.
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
    mutex.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn failed(error: impl std::fmt::Display) -> JsError {
    JsError::Error(error.to_string())
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::process::Command;
    use std::sync::Arc;
    use std::sync::atomic::Ordering;
    use std::time::{Duration, Instant};

    use super::Index;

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
        // Ignored target/ left out, hidden ones in. With no commit, everything is untracked.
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
        // A file written before the watcher is up is never heard of. Under load both take a while.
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
