//! Path helpers both sources share: folder entries, hidden files, and match offsets in UTF-16 units (JS string indices).

use std::borrow::Cow;
use std::collections::HashMap;

use crate::Entry;

/// The entries of folder `dir` among `(path, change)` files: folders first, then files, each by name.
pub fn entries<'a>(files: impl Iterator<Item = (Cow<'a, str>, Option<&'a str>)>, dir: &str) -> Vec<Entry> {
    let prefix = match dir.trim_matches('/') {
        "" => String::new(),
        dir => format!("{dir}/"),
    };
    let mut entries: HashMap<String, Entry> = HashMap::new();
    for (path, status) in files {
        let Some(rest) = path.strip_prefix(&prefix) else { continue };
        match rest.split_once('/') {
            Some((folder, _)) => {
                let entry = entries.entry(folder.to_owned()).or_insert_with(|| Entry { name: folder.to_owned(), folder: true, status: None });
                // A folder keeps its files' change if they all share one; mixed, it is `M`.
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

/// Whether `path` is a hidden file or is in a hidden folder.
pub fn is_hidden(path: &str) -> bool {
    path.split('/').any(|part| part.starts_with('.'))
}

/// The byte offset of `needle` (lowercase, one character) in the file name of `path`, if the name has it.
pub fn name_at(path: &str, needle: &str) -> Option<u32> {
    let name = path.rfind('/').map_or(0, |slash| slash + 1);
    u32::try_from(name + path[name..].to_lowercase().find(needle)?).ok()
}

/// The UTF-16 offsets of the characters in the byte `ranges` of `text`.
pub fn utf16_indices(text: &str, ranges: &[(u32, u32)]) -> Vec<u32> {
    utf16_units(text, |_, byte| u32::try_from(byte).is_ok_and(|byte| ranges.iter().any(|&(start, end)| start <= byte && byte < end)))
}

/// The UTF-16 offsets of the characters in `text` that are at the sorted `positions` (counted in characters).
pub(crate) fn utf16_of_chars(text: &str, positions: &[u32]) -> Vec<u32> {
    utf16_units(text, |at, _| u32::try_from(at).is_ok_and(|at| positions.binary_search(&at).is_ok()))
}

/// The UTF-16 offsets of the characters of `text` that `picked` takes, given a character's position and its byte offset.
fn utf16_units(text: &str, mut picked: impl FnMut(usize, usize) -> bool) -> Vec<u32> {
    let mut indices = Vec::new();
    let mut unit = 0;
    for (at, (byte, char)) in text.char_indices().enumerate() {
        // A character is one or two units; the fallback is the larger.
        let width = u32::try_from(char.len_utf16()).unwrap_or(2);
        if picked(at, byte) {
            indices.extend(unit..unit + width);
        }
        unit += width;
    }
    indices
}

#[cfg(test)]
mod tests {
    use super::{is_hidden, utf16_indices, utf16_of_chars, wants_hidden};

    #[test]
    fn indices_count_utf16_units() {
        // "é" is two bytes and one unit; "🐟" four bytes and two units.
        let text = "é🐟ab";
        assert_eq!(utf16_indices(text, &[(0, 2)]), [0]);
        assert_eq!(utf16_indices(text, &[(2, 6)]), [1, 2]);
        assert_eq!(utf16_indices(text, &[(6, 8)]), [3, 4]);
        assert_eq!(utf16_indices("src/main.rs", &[(4, 8), (9, 11)]), [4, 5, 6, 7, 9, 10]);
        // By character position: the same units.
        assert_eq!(utf16_of_chars(text, &[1, 3]), [1, 2, 4]);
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
}
