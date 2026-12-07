//! A list of files, searched the way the walked index is: `neo_frizbee`, the
//! matcher fff uses, over the paths given. fff's index cannot be filled from a
//! list, so the ranking is the list's: the match, then a change breaking a tie.

use std::borrow::Cow;
use std::cmp::Reverse;
use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use neo_frizbee::{Config, Matcher, Scoring, SortStrategy};

use crate::{Entry, FileMatch, IndexedFile, entries, is_hidden, name_at, utf16_indices, utf16_of_chars, wants_hidden};

/// The files of a workspace somewhere else, as it lists them; replaced whole.
pub struct Listing {
    files: RwLock<Arc<[IndexedFile]>>,
}

impl Listing {
    pub fn new(files: Vec<IndexedFile>) -> Self {
        Self { files: RwLock::new(files.into()) }
    }

    pub fn replace(&self, files: Vec<IndexedFile>) {
        *self.files.write().unwrap_or_else(std::sync::PoisonError::into_inner) = files.into();
    }

    fn files(&self) -> Arc<[IndexedFile]> {
        self.files.read().unwrap_or_else(std::sync::PoisonError::into_inner).clone()
    }

    /// The `limit` files that match `query` best, best first; with an empty query, the changed ones, then the rest as listed.
    pub fn find(&self, query: &str, limit: usize) -> Vec<FileMatch> {
        let files = self.files();
        let query = query.trim();
        let hidden = wants_hidden(query);
        let candidates: Vec<&IndexedFile> = files.iter().filter(|file| hidden || !is_hidden(&file.path)).collect();
        let by_change = |file: &&IndexedFile| Reverse(changed(file));
        let parts: Vec<&str> = query.split_whitespace().collect();
        let plain = |file: &IndexedFile, indices| FileMatch { path: file.path.clone(), score: i32::from(changed(file)), indices };

        let [first, ..] = parts[..] else {
            let mut all = candidates;
            all.sort_by_key(by_change);
            return all.into_iter().take(limit).map(|file| plain(file, Vec::new())).collect();
        };
        // One character is too little for the matcher (it ranks every file then), so it must be in the name.
        if parts.len() == 1 && first.chars().count() == 1 {
            let needle = first.to_lowercase();
            let mut named: Vec<(&IndexedFile, u32)> = candidates.into_iter().filter_map(|file| name_at(&file.path, &needle).map(|at| (file, at))).collect();
            named.sort_by_key(|(file, _)| by_change(file));
            return named.into_iter().take(limit).map(|(file, at)| plain(file, utf16_indices(&file.path, &[(at, at + 1)]))).collect();
        }

        let paths: Vec<&str> = candidates.iter().map(|file| file.path.as_str()).collect();
        // Every part must match; a file's score is the parts' sum.
        let mut scores: HashMap<usize, u32> = HashMap::new();
        for (at, part) in parts.iter().enumerate() {
            let hits = Matcher::new(*part, &config(part)).match_list(&paths);
            let now: HashMap<usize, u32> = hits.iter().map(|hit| (slot(hit.index), u32::from(hit.score))).collect();
            if at == 0 {
                scores = now;
            } else {
                scores.retain(|index, _| now.contains_key(index));
                for (index, score) in &mut scores {
                    *score += now[index];
                }
            }
        }
        // A change breaks a tie; then the list's own order.
        let mut ranked: Vec<(usize, u32)> = scores.into_iter().collect();
        ranked.sort_by_key(|&(index, score)| (Reverse(score), Reverse(changed(candidates[index])), index));
        ranked.truncate(limit);

        // Matched characters are found for the page only.
        let page: Vec<&str> = ranked.iter().map(|&(index, _)| paths[index]).collect();
        let mut matched: Vec<Vec<u32>> = vec![Vec::new(); page.len()];
        for part in &parts {
            for hit in Matcher::new(*part, &config(part)).match_list_indices(&page) {
                if let Some(chars) = matched.get_mut(slot(hit.index)) {
                    chars.extend(hit.indices);
                }
            }
        }
        ranked
            .into_iter()
            .zip(matched)
            .map(|((index, score), mut chars)| {
                let path = &candidates[index].path;
                chars.sort_unstable();
                chars.dedup();
                FileMatch { path: path.clone(), score: i32::try_from(score).unwrap_or(i32::MAX), indices: utf16_of_chars(path, &chars) }
            })
            .collect()
    }

    /// What is in the folder `dir`: folders first, then files, each by name.
    pub fn list(&self, dir: &str) -> Vec<Entry> {
        let files = self.files();
        entries(files.iter().map(|file| (Cow::Borrowed(file.path.as_str()), file.change())), dir)
    }
}

impl IndexedFile {
    pub fn change(&self) -> Option<&str> {
        self.status.as_deref().filter(|status| !status.is_empty())
    }
}

/// A matcher's index into the list it was given. An index that does not fit is out of any list, so it finds nothing.
fn slot(index: u32) -> usize {
    usize::try_from(index).unwrap_or(usize::MAX)
}

fn changed(file: &IndexedFile) -> bool {
    file.change().is_some()
}

/// The matcher's settings for one query part: a third of its characters may be typos. The walked index allows
/// at least two, which lets nearly any file through for a short query.
fn config(part: &str) -> Config {
    let capitals = part.chars().any(char::is_uppercase);
    Config {
        max_typos: Some(u16::try_from(part.len() / 3).unwrap_or(u16::MAX)),
        sort: SortStrategy::Unsorted,
        scoring: Scoring { capitalization_bonus: if capitals { 8 } else { 0 }, matching_case_bonus: if capitals { 4 } else { 0 }, ..Default::default() },
        ..Default::default()
    }
}

#[cfg(test)]
mod tests {
    use super::Listing;
    use crate::IndexedFile;

    fn listing(files: &[(&str, Option<&str>)]) -> Listing {
        Listing::new(files.iter().map(|&(path, status)| IndexedFile { path: path.into(), status: status.map(Into::into) }).collect())
    }

    fn workspace() -> Listing {
        listing(&[
            ("src/main.rs", None),
            ("src/lib.rs", Some("M")),
            ("src/ui/panel.tsx", None),
            ("README.md", None),
            ("docs/guide/README.md", Some("U")),
            (".github/workflows/ci.yml", None),
            ("src/é🐟.rs", None),
        ])
    }

    fn paths(listing: &Listing, query: &str) -> Vec<String> {
        listing.find(query, 20).into_iter().map(|found| found.path).collect()
    }

    #[test]
    fn finds_by_fuzzy_match_and_says_where() {
        let found = workspace().find("mainrs", 20);
        assert_eq!(found[0].path, "src/main.rs");
        // "main" and "rs" of "src/main.rs", by UTF-16 offset.
        assert!(found[0].indices.starts_with(&[4, 5, 6, 7]), "{:?}", found[0].indices);
        // Several parts: each must match.
        assert_eq!(paths(&workspace(), "ui panel"), ["src/ui/panel.tsx"]);
        assert!(paths(&workspace(), "ui nothere").is_empty());
    }

    #[test]
    fn forgives_typos_and_ranks_the_best_first() {
        assert_eq!(paths(&workspace(), "readmw")[0], "README.md");
        assert_eq!(paths(&workspace(), "pannel")[0], "src/ui/panel.tsx");
        // The shorter, whole name beats the one deeper in a folder; a change breaks a tie.
        assert_eq!(paths(&workspace(), "README.md"), ["README.md", "docs/guide/README.md"]);
        assert_eq!(paths(&listing(&[("a/x.rs", None), ("b/x.rs", Some("M"))]), "x.rs"), ["b/x.rs", "a/x.rs"]);
    }

    #[test]
    fn hidden_files_only_when_asked_and_a_character_is_in_the_name() {
        assert!(!paths(&workspace(), "ci").iter().any(|path| path.starts_with(".github/")));
        assert!(paths(&workspace(), ".github").contains(&".github/workflows/ci.yml".to_owned()));
        assert_eq!(paths(&workspace(), "p"), ["src/ui/panel.tsx"]);
        // Offsets count UTF-16 units: "é" is one, "🐟" two.
        assert_eq!(workspace().find("🐟", 20)[0].indices, [5, 6]);
    }

    #[test]
    fn an_empty_query_lists_the_changed_files_first() {
        assert_eq!(&paths(&workspace(), "")[..2], ["src/lib.rs", "docs/guide/README.md"]);
        assert_eq!(workspace().find("", 3).len(), 3);
    }

    #[test]
    fn lists_folders_first_with_their_files_one_change_else_modified() {
        let files = listing(&[
            ("src/a.rs", Some("U")),
            ("src/b.rs", Some("U")),
            ("lib/x.rs", Some("U")),
            ("lib/y.rs", None),
            ("lib/z.rs", Some("M")),
            ("top.md", Some("A")),
            ("Zed.md", None),
            ("clean/f", None),
        ]);
        let top: Vec<(String, bool, Option<String>)> = files.list("").into_iter().map(|entry| (entry.name, entry.folder, entry.status)).collect();
        let want = |name: &str, folder, status: Option<&str>| (name.to_owned(), folder, status.map(str::to_owned));
        assert_eq!(
            top,
            [
                want("clean", true, None),
                want("lib", true, Some("M")),
                want("src", true, Some("U")),
                want("top.md", false, Some("A")),
                want("Zed.md", false, None)
            ]
        );
        let src: Vec<String> = files.list("src/").into_iter().map(|entry| entry.name).collect();
        assert_eq!(src, ["a.rs", "b.rs"]);
        assert!(files.list("nowhere").is_empty());
    }

    #[test]
    fn replace_swaps_the_files() {
        let files = workspace();
        files.replace(vec![IndexedFile { path: "new/thing.rs".into(), status: None }]);
        assert_eq!(paths(&files, "thing"), ["new/thing.rs"]);
        assert!(!paths(&files, "mainrs").contains(&"src/main.rs".to_owned()));
    }
}
