//! Reading a child's output as lines.

use std::io::{ErrorKind, Read};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering::Relaxed};

use super::{ChildEvent, MAX_LINE};

/// What the readers are doing, for the one that reports the exit.
#[derive(Default)]
pub(super) struct Pulse {
    pub(super) reads: AtomicU64,
    pub(super) sending: AtomicUsize,
}

#[derive(Clone, Copy)]
pub(super) enum Stream {
    Stdout,
    Stderr,
}

/// Reads `source` to its end, sending its complete lines as they come. `Err` says why it stopped before.
pub(super) fn read_lines(mut source: impl Read, stream: Stream, events: &async_channel::Sender<ChildEvent>, pulse: &Pulse) -> Result<(), String> {
    let (mut buffer, mut pending) = (vec![0u8; 64 * 1024], Vec::new());
    let send = |lines: Vec<String>| {
        if lines.is_empty() {
            return true;
        }
        let event = match stream {
            Stream::Stdout => ChildEvent { stdout: lines, ..Default::default() },
            Stream::Stderr => ChildEvent { stderr: lines, ..Default::default() },
        };
        pulse.sending.fetch_add(1, Relaxed);
        let sent = events.send_blocking(event).is_ok();
        pulse.sending.fetch_sub(1, Relaxed);
        pulse.reads.fetch_add(1, Relaxed);
        sent
    };
    loop {
        let read = match source.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => read,
            Err(error) if error.kind() == ErrorKind::Interrupted => continue,
            Err(_) => break,
        };
        pulse.reads.fetch_add(1, Relaxed);
        let lines = take_lines(&mut pending, &buffer[..read]);
        if pending.len() > MAX_LINE {
            return Err(format!("a line is longer than {} MiB", MAX_LINE / 1024 / 1024));
        }
        if !send(lines) {
            return Ok(());
        }
    }
    // The last line, when the output ends without a `\n`.
    if !pending.is_empty() {
        send(vec![line(&pending)]);
    }
    Ok(())
}

/// The complete lines `chunk` finishes, after what `pending` holds; the rest stays in `pending`.
pub(super) fn take_lines(pending: &mut Vec<u8>, chunk: &[u8]) -> Vec<String> {
    // Only the new bytes can hold a `\n`: what `pending` has is a line begun.
    let (mut start, mut scan) = (0, pending.len());
    pending.extend_from_slice(chunk);
    let mut lines = Vec::new();
    while let Some(at) = pending[scan..].iter().position(|&byte| byte == b'\n') {
        lines.push(line(&pending[start..scan + at]));
        (start, scan) = (scan + at + 1, scan + at + 1);
    }
    pending.drain(..start);
    lines
}

/// A line's text: its trailing `\r` dropped, bytes that are not UTF-8 replaced.
fn line(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes.strip_suffix(b"\r").unwrap_or(bytes)).into_owned()
}

#[cfg(all(test, unix))]
mod tests {
    use super::take_lines;

    #[test]
    fn lines_across_chunk_boundaries() {
        let mut pending = Vec::new();
        assert_eq!(take_lines(&mut pending, b"one\ntw"), ["one"]);
        assert_eq!(take_lines(&mut pending, b"o\r\n\nthr"), ["two", ""]);
        assert_eq!(take_lines(&mut pending, b"ee\n"), ["three"]);
        assert!(pending.is_empty());
    }

    #[test]
    fn a_line_cut_inside_a_character_is_whole_once_complete() {
        let mut pending = Vec::new();
        let bytes = "fish 🐟\n".as_bytes();
        assert!(take_lines(&mut pending, &bytes[..7]).is_empty());
        assert_eq!(take_lines(&mut pending, &bytes[7..]), ["fish 🐟"]);
    }
}
