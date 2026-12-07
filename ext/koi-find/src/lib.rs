//! A workspace's files for the `@` picker. On the desktops this is fff's
//! index, walked as git walks the folder, watched, and matched with typos
//! forgiven. Hidden files stay out unless the query has a `.` of its own.
//!
//! `Finder.over` makes an index of files it is given instead (another
//! machine's workspace, as git lists it there). It needs no capability and
//! works on every platform.
//!
//! The index lives while a `Finder` has it open: the first one starts the walk
//! and watcher, and the last one dropped stops them.

#[cfg(desktop)]
mod desktop;
mod listed;
mod paths;

use std::sync::Arc;

use nsh_core::prelude::*;

#[cfg(desktop)]
use desktop::Index;
use listed::Listing;
use paths::utf16_of_chars;
pub use paths::{entries, is_hidden, name_at, utf16_indices, wants_hidden};

#[native_module("koi-find")]
fn native(registry: &mut Registry) {
    registry.class::<Finder>();
}

/// A file that matches a query.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct FileMatch {
    /// Its path from the workspace, with `/` between folders.
    pub path: String,
    /// Higher is better.
    pub score: i32,
    /// Where the query matched in `path`: UTF-16 offsets (JS string indices), ascending.
    pub indices: Vec<u32>,
}

/// A file or folder in a folder of the workspace.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Entry {
    /// Its name in the folder.
    pub name: String,
    /// Whether it is a folder. Git keeps no empty folders, so one always has files.
    pub folder: bool,
    /// The change as git sees it, one letter: `M` modified, `A` added, `U` untracked, `D` deleted, `R` renamed, else `M`.
    /// A folder takes its files' one kind of change, or `M` when they differ. None: unchanged or no git repository.
    pub status: Option<String>,
}

/// A file `Finder.over` is given.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct IndexedFile {
    /// Its path from the workspace, with `/` between folders.
    pub path: String,
    /// Its change, as for `Entry.status`; none or empty: unchanged.
    pub status: Option<String>,
}

/// Where a finder's files come from.
#[derive(Clone)]
enum Source {
    Walked(Arc<Index>),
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

/// A user of a workspace's index, or of an index of files it was given.
#[class]
pub struct Finder {
    source: Source,
}

#[class]
impl Finder {
    /// Opens the index of `workspace`, starting it unless another `Finder` has it open. Throws
    /// `ERR_ACCESS_DENIED` when the workspace is not granted, `ERR_FEATURE_UNAVAILABLE_ON_PLATFORM` off the desktops.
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

    /// An index of `files` instead of a folder. Searched and listed as a folder's is.
    pub fn over(files: Vec<IndexedFile>) -> Self {
        Self { source: Source::Listed(Arc::new(Listing::new(files))) }
    }

    /// Replaces the files of a finder made by `over`; a search in flight keeps the ones it began with. Throws on a
    /// folder's finder.
    pub fn update(&self, files: Vec<IndexedFile>) -> Result<(), JsError> {
        match &self.source {
            Source::Listed(listing) => {
                listing.replace(files);
                Ok(())
            }
            Source::Walked(_) => Err(JsError::Error("a finder of a folder takes no files: only one made by `Finder.over` does".into())),
        }
    }

    /// Whether folders can be walked here: the desktops. `over` works everywhere.
    pub fn available(sys: System) -> bool {
        cfg!(desktop) && sys.os.is_desktop()
    }

    /// The `limit` files that match `query` best, best first; an empty query gives the most recently changed.
    pub fn find(&self, query: String, limit: u32) -> Later<Vec<FileMatch>> {
        let source = self.source.clone();
        Later::new(search_work(move || source.find(&query, usize::try_from(limit).unwrap_or(usize::MAX))))
    }

    /// The folder `dir` (`""` for the workspace itself), as `entries` orders it. Git's ignored files are left out.
    pub fn list(&self, dir: String) -> Later<Vec<Entry>> {
        let source = self.source.clone();
        Later::new(search_work(move || source.list(&dir)))
    }
}

/// Searches on nsh's blocking pool, since a first query can wait for the filesystem walk.
#[cfg(not(target_arch = "wasm32"))]
async fn search_work<T: Send + 'static>(work: impl FnOnce() -> Result<T, JsError> + Send + 'static) -> Result<T, JsError> {
    blocking(work).await.map_err(|_| JsError::Error("the search stopped".into()))?
}

/// The browser only searches lists it was given. nsh's Wasm runtime has no blocking pool.
#[cfg(target_arch = "wasm32")]
async fn search_work<T>(work: impl FnOnce() -> Result<T, JsError>) -> Result<T, JsError> {
    work()
}

fn unavailable() -> JsError {
    JsError::Error("there are no workspaces to search on this platform".into()).with_code(nsh_core::element::codes::UNAVAILABLE)
}

/// Off the desktops no `Finder` is made, so this is never built.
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
