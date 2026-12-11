//! Substring search over the text of messages, case-insensitive, with every word of the query in the same part. It is a
//! streaming scan over the text rows, not an index: the text is read once from SQLite's pages and compared in place.

use memchr::memmem::Finder;

/// One word of a query, lowercased.
pub struct Needle {
    folded: Vec<char>,
    /// The word when it is ASCII: searched for in a lowercased copy of the text with a vectorized substring search, which
    /// keeps every byte offset (an ASCII lowercase changes no length).
    ascii: Option<Finder<'static>>,
    length: usize,
}

/// The words of `query`: none when it holds only whitespace.
pub fn needles(query: &str) -> Vec<Needle> {
    query
        .split_whitespace()
        .map(|word| {
            let folded: Vec<char> = word.chars().map(fold).collect();
            let ascii = word.is_ascii().then(|| Finder::new(word.to_ascii_lowercase().as_bytes()).into_owned());
            Needle { folded, ascii, length: word.len() }
        })
        .collect()
}

fn fold(char: char) -> char {
    char.to_lowercase().next().unwrap_or(char)
}

/// `text` with its ASCII letters lowercased, in `into`.
fn lowered(text: &str, into: &mut Vec<u8>) {
    into.clear();
    into.extend(text.bytes().map(|byte| byte.to_ascii_lowercase()));
}

/// The first occurrence of `needle` in `text` at or after byte `from`, as byte offsets of its start and end. `lower` is
/// `text` lowercased (`lowered`).
fn find(text: &str, lower: &[u8], needle: &Needle, from: usize) -> Option<(usize, usize)> {
    match &needle.ascii {
        Some(finder) => finder.find(&lower[from..]).map(|start| (from + start, from + start + needle.length)),
        None => find_folded(text, &needle.folded, from),
    }
}

fn find_folded(text: &str, word: &[char], from: usize) -> Option<(usize, usize)> {
    'start: for (offset, _) in text[from..].char_indices() {
        let start = from + offset;
        let mut rest = text[start..].char_indices();
        for &wanted in word {
            match rest.next() {
                Some((_, char)) if fold(char) == wanted => {}
                _ => continue 'start,
            }
        }
        let end = rest.next().map_or(text.len(), |(at, _)| start + at);
        return Some((start, end));
    }
    None
}

/// Whether `text` holds every word; the byte offset the first word's first occurrence starts at. `scratch` is a buffer the
/// scan reuses from text to text.
pub fn matches(text: &str, needles: &[Needle], scratch: &mut Vec<u8>) -> Option<usize> {
    let (first, others) = needles.split_first()?;
    lowered(text, scratch);
    let (start, _) = find(text, scratch, first, 0)?;
    others.iter().all(|needle| find(text, scratch, needle, 0).is_some()).then_some(start)
}

/// A line of context around a match: the text and where the words fall in it, in UTF-16 units (a JavaScript string's).
pub struct Snippet {
    pub text: String,
    pub ranges: Vec<(u32, u32)>,
}

const BEFORE: usize = 48;
const AFTER: usize = 140;

/// The snippet of `text` around the first occurrence of the first word, at byte `at`: line breaks are single spaces,
/// `…` marks what is cut, and every occurrence of every word inside it is a range.
pub fn snippet(text: &str, needles: &[Needle], at: usize) -> Snippet {
    let mut start = at.saturating_sub(BEFORE);
    while !text.is_char_boundary(start) {
        start -= 1;
    }
    // Begin at a word when the cut falls inside one.
    if start > 0 {
        if let Some(space) = text[start..at].find(char::is_whitespace) {
            start += space + 1;
        }
    }
    let mut end = (at + AFTER).min(text.len());
    while !text.is_char_boundary(end) {
        end += 1;
    }
    let window = &text[start..end];
    let lead = if start > 0 { "…" } else { "" };
    let trail = if end < text.len() { "…" } else { "" };
    let shown: String = window.chars().map(|char| if char.is_whitespace() { ' ' } else { char }).collect();
    let lower = window.to_ascii_lowercase().into_bytes();
    let units = |offset: usize| window[..offset].encode_utf16().count() as u32 + lead.encode_utf16().count() as u32;
    let mut ranges = Vec::new();
    for needle in needles {
        let mut from = 0;
        while let Some((first, last)) = find(window, &lower, needle, from) {
            ranges.push((units(first), units(last)));
            from = last.max(first + 1);
            while from < window.len() && !window.is_char_boundary(from) {
                from += 1;
            }
        }
    }
    ranges.sort_unstable();
    // Overlapping and touching ranges are one.
    let mut merged: Vec<(u32, u32)> = Vec::with_capacity(ranges.len());
    for (first, last) in ranges {
        match merged.last_mut() {
            Some(previous) if first <= previous.1 => previous.1 = previous.1.max(last),
            _ => merged.push((first, last)),
        }
    }
    Snippet { text: format!("{lead}{shown}{trail}"), ranges: merged }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_ignore_case_and_need_every_word() {
        let words = needles("  FIND  tHe ");
        assert_eq!(matches("Please find the bug", &words, &mut Vec::new()), Some(7));
        assert_eq!(matches("find nothing", &words, &mut Vec::new()), None);
        assert_eq!(matches("anything", &needles("   "), &mut Vec::new()), None);
    }

    #[test]
    fn non_ascii_words_fold_case_and_report_byte_offsets() {
        let text = "Ça va très bien: ÉTÉ";
        let words = needles("été");
        let at = matches(text, &words, &mut Vec::new()).unwrap();
        assert_eq!(&text[at..], "ÉTÉ");
        let shown = snippet(text, &words, at);
        assert_eq!(shown.text, text);
        // `Ça va très bien: ` is 17 UTF-16 units.
        assert_eq!(shown.ranges, vec![(17, 20)]);
    }

    #[test]
    fn a_snippet_cuts_at_words_and_marks_every_occurrence() {
        let text = format!("{} needle in a haystack with another NEEDLE\nright after. {}", "word ".repeat(40), "tail ".repeat(60));
        let words = needles("needle");
        let at = matches(&text, &words, &mut Vec::new()).unwrap();
        let shown = snippet(&text, &words, at);
        assert!(shown.text.starts_with("…word"), "{}", shown.text);
        assert!(shown.text.ends_with('…'));
        assert!(!shown.text.contains('\n'));
        let found: Vec<String> = shown
            .ranges
            .iter()
            .map(|&(first, last)| shown.text.encode_utf16().skip(first as usize).take((last - first) as usize).collect::<Vec<u16>>())
            .map(|units| String::from_utf16(&units).unwrap())
            .collect();
        assert_eq!(found, vec!["needle", "NEEDLE"]);
    }
}
