//! The shell's working folder, as it reports it (OSC 7), read off its output without changing it.

/// An OSC's text longer than this is not a folder report: it is dropped, not kept growing.
const LONGEST: usize = 8 * 1024;

#[derive(Default)]
enum State {
    #[default]
    Text,
    /// After ESC: `]` starts an OSC.
    Escape,
    /// Inside an OSC, its text so far (`None`: too long to be of interest).
    Osc(Option<Vec<u8>>),
    /// After ESC inside an OSC: `\` ends it (ST).
    OscEscape(Option<Vec<u8>>),
}

/// Follows output across reads, remembering a sequence cut in two.
#[derive(Default)]
pub struct WorkingFolder {
    state: State,
}

impl WorkingFolder {
    /// The folder the last `ESC ] 7 ; file://host/path` in `bytes` reports, if there was one.
    pub fn scan(&mut self, bytes: &[u8]) -> Option<String> {
        let mut found = None;
        for &byte in bytes {
            self.state = match (std::mem::take(&mut self.state), byte) {
                (State::Text | State::Escape, 0x1b) => State::Escape,
                (State::Escape, b']') => State::Osc(Some(Vec::new())),
                (State::Text | State::Escape, _) => State::Text,
                // BEL ends an OSC, as does ST (ESC \).
                (State::Osc(text), 0x07) | (State::OscEscape(text), b'\\') => {
                    found = text.as_deref().and_then(folder).or(found);
                    State::Text
                }
                (State::Osc(text), 0x1b) => State::OscEscape(text),
                // ESC then anything else abandons the OSC (and may begin a new sequence).
                (State::OscEscape(_), 0x1b) => State::Escape,
                (State::OscEscape(_), b']') => State::Osc(Some(Vec::new())),
                (State::OscEscape(_), _) => State::Text,
                (State::Osc(text), byte) => State::Osc(text.and_then(|mut text| {
                    (text.len() < LONGEST).then(|| {
                        text.push(byte);
                        text
                    })
                })),
            };
        }
        found
    }
}

/// The path in an OSC 7 text (`7;file://host/path`): percent-decoded, absolute.
fn folder(osc: &[u8]) -> Option<String> {
    let url = osc.strip_prefix(b"7;")?.strip_prefix(b"file://")?;
    // The host (empty, or the machine's name) runs to the path's slash.
    let path = &url[url.iter().position(|&byte| byte == b'/')?..];
    let mut bytes = Vec::with_capacity(path.len());
    let mut rest = path.iter().copied();
    while let Some(byte) = rest.next() {
        if byte != b'%' {
            bytes.push(byte);
            continue;
        }
        let (high, low) = (rest.next()?, rest.next()?);
        bytes.push(u8::try_from((char::from(high).to_digit(16)? << 4) | char::from(low).to_digit(16)?).ok()?);
    }
    String::from_utf8(bytes).ok()
}

#[cfg(test)]
mod tests {
    use super::WorkingFolder;

    #[test]
    fn a_report_ended_by_bell_or_st_is_the_folder() {
        let mut tracker = WorkingFolder::default();
        assert_eq!(tracker.scan(b"\x1b]7;file://host/home/me/koi\x07$ ").as_deref(), Some("/home/me/koi"));
        assert_eq!(tracker.scan(b"\x1b]7;file:///tmp\x1b\\").as_deref(), Some("/tmp"));
        assert_eq!(tracker.scan(b"plain text").as_deref(), None);
    }

    #[test]
    fn percent_escapes_are_decoded_and_the_last_report_wins() {
        let mut tracker = WorkingFolder::default();
        let out = b"\x1b]7;file:///a\x07\x1b]0;a title\x07\x1b]7;file:///My%20Docs/caf%C3%A9\x07";
        assert_eq!(tracker.scan(out).as_deref(), Some("/My Docs/café"));
    }

    #[test]
    fn a_report_cut_at_any_byte_is_still_read() {
        let out = b"x\x1b]7;file://h/work/%E2%9C%93\x1b\\y";
        for cut in 0..=out.len() {
            let mut tracker = WorkingFolder::default();
            let found = tracker.scan(&out[..cut]).or(tracker.scan(&out[cut..]));
            assert_eq!(found.as_deref(), Some("/work/✓"), "cut at {cut}");
        }
    }

    #[test]
    fn what_is_not_a_folder_is_ignored() {
        let mut tracker = WorkingFolder::default();
        for out in [&b"\x1b]7;http://x/y\x07"[..], b"\x1b]7;file://hostonly\x07", b"\x1b]7;file:///bad%zz\x07", b"\x1b]7;file:///%ff\x07"] {
            assert_eq!(tracker.scan(out), None, "{out:?}");
        }
        // A huge OSC does not grow without end, and the next one is read.
        let long = [b"\x1b]7;file:///".as_slice(), &vec![b'a'; 20_000], b"\x07\x1b]7;file:///ok\x07"].concat();
        assert_eq!(tracker.scan(&long).as_deref(), Some("/ok"));
    }
}
