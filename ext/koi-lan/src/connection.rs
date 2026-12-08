//! Connections: the thread each one gets, and the two framings (WebSocket, `KOI/1` lines) it may speak.

use std::io::{self, ErrorKind, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::time::{Duration, Instant};

use async_channel::{Receiver, TryRecvError};
use tungstenite::{Error, Message, WebSocket};

use crate::{Arc, AtomicBool, LanEvent, OUTGOING_MESSAGES, Ordering, Outbox, Outboxes, Output, locked};

/// Time allowed to say which protocol is spoken and finish a WebSocket handshake.
const HANDSHAKE: Duration = Duration::from_secs(5);
/// How long a connection's thread waits for input before it checks its outbox.
const TICK: Duration = Duration::from_millis(20);
/// Maximum time without progress in a socket write.
const WRITE_TIMEOUT: Duration = Duration::from_secs(15);
/// A line-mode connection's first bytes; anything else starts a WebSocket handshake.
const GREETING: &[u8] = b"KOI/1\n";
/// The longest line a line-mode peer may send; a longer one closes the connection.
pub(crate) const MAX_LINE: usize = 32 << 20;

/// What waiting a `TICK` on a connection found.
enum Incoming {
    Nothing,
    Text(String),
    Closed,
}

/// A connection's framing, as [`run`] needs it.
trait Wire {
    /// The next text, waiting at most a `TICK`.
    fn read(&mut self) -> io::Result<Incoming>;
    fn write(&mut self, text: String) -> io::Result<()>;
    /// Says goodbye and flushes.
    fn hang_up(&mut self) -> io::Result<()>;
}

fn timed_out(error: &io::Error) -> bool {
    matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut)
}

impl Wire for WebSocket<TcpStream> {
    fn read(&mut self) -> io::Result<Incoming> {
        match WebSocket::read(self) {
            Ok(Message::Text(text)) => Ok(Incoming::Text(text.to_string())),
            Ok(Message::Close(_)) => {
                let _ = self.flush(); // the reply to its close
                Ok(Incoming::Closed)
            }
            Ok(_) => Ok(Incoming::Nothing),
            Err(Error::Io(error)) if timed_out(&error) => Ok(Incoming::Nothing),
            Err(Error::ConnectionClosed | Error::AlreadyClosed) => Ok(Incoming::Closed),
            Err(error) => Err(io::Error::other(error)),
        }
    }

    fn write(&mut self, text: String) -> io::Result<()> {
        self.send(Message::text(text)).map_err(io::Error::other)
    }

    fn hang_up(&mut self) -> io::Result<()> {
        self.close(None).and_then(|()| self.flush()).map_err(io::Error::other)
    }
}

/// Newline-framed UTF-8 text over a socket (line mode).
struct Lines {
    stream: TcpStream,
    /// Bytes received. The next line starts at `start`; `start..scanned` has no newline.
    pending: Vec<u8>,
    start: usize,
    scanned: usize,
}

impl Lines {
    fn new(stream: TcpStream) -> Self {
        Self { stream, pending: Vec::new(), start: 0, scanned: 0 }
    }

    /// The first complete line in `pending`, without its `\n` (and a trailing `\r`).
    fn take_line(&mut self) -> io::Result<Option<String>> {
        let Some(end) = self.pending[self.scanned..].iter().position(|&byte| byte == b'\n').map(|at| at + self.scanned) else {
            self.scanned = self.pending.len();
            return if self.scanned - self.start > MAX_LINE { Err(too_long()) } else { Ok(None) };
        };
        if end - self.start > MAX_LINE {
            return Err(too_long());
        }
        let line = &self.pending[self.start..end];
        let text = String::from_utf8(line.strip_suffix(b"\r").unwrap_or(line).to_vec())
            .map_err(|error| io::Error::new(ErrorKind::InvalidData, error))?;
        self.start = end + 1;
        self.scanned = self.start;
        Ok(Some(text))
    }
}

fn too_long() -> io::Error {
    io::Error::new(ErrorKind::InvalidData, "line too long")
}

impl Wire for Lines {
    fn read(&mut self) -> io::Result<Incoming> {
        if let Some(line) = self.take_line()? {
            return Ok(Incoming::Text(line));
        }
        let mut chunk = [0u8; 64 << 10];
        match self.stream.read(&mut chunk) {
            Ok(0) => Ok(Incoming::Closed),
            Ok(count) => {
                // Reclaim the consumed prefix once per read, even if it held many complete lines.
                if self.start != 0 {
                    drop(self.pending.drain(..self.start));
                    self.scanned -= self.start;
                    self.start = 0;
                }
                self.pending.extend_from_slice(&chunk[..count]);
                Ok(self.take_line()?.map_or(Incoming::Nothing, Incoming::Text))
            }
            Err(error) if timed_out(&error) => Ok(Incoming::Nothing),
            Err(error) => Err(error),
        }
    }

    fn write(&mut self, mut text: String) -> io::Result<()> {
        text.push('\n');
        self.stream.write_all(text.as_bytes())
    }

    fn hang_up(&mut self) -> io::Result<()> {
        self.stream.flush()?;
        self.stream.shutdown(Shutdown::Both)
    }
}

/// Takes connections until the server stops, each on a thread of its own.
pub(crate) fn accept(listener: &TcpListener, stop: &AtomicBool, outboxes: &Outboxes, events: &async_channel::Sender<LanEvent>) {
    for id in 1u32.. {
        let stream = match listener.accept() {
            Ok((stream, _)) if !stop.load(Ordering::Relaxed) => stream,
            Ok(_) => return, // the server's own wake-up
            Err(_) => {
                // Out of descriptors, say: wait for some to come back.
                std::thread::sleep(Duration::from_millis(100));
                continue;
            }
        };
        let (outbox, inbox) = Outbox::new(OUTGOING_MESSAGES);
        locked(outboxes).insert(id, outbox);
        let (outboxes, events) = (Arc::clone(outboxes), events.clone());
        std::thread::spawn(move || {
            let local = stream.peer_addr().is_ok_and(|peer| peer.ip().is_loopback());
            let _ = open(stream).and_then(|wire| run(id, local, wire, &inbox, &events));
            locked(&outboxes).remove(&id);
            drop(inbox);
            let _ = events.send_blocking(LanEvent { id, text: None, local });
        });
    }
}

/// Picks the protocol from the first bytes. Only line mode's greeting is consumed; a WebSocket handshake is left unread.
fn open(stream: TcpStream) -> io::Result<Box<dyn Wire>> {
    stream.set_read_timeout(Some(HANDSHAKE))?;
    stream.set_write_timeout(Some(WRITE_TIMEOUT))?;
    let deadline = Instant::now() + HANDSHAKE;
    let mut seen = [0u8; GREETING.len()];
    loop {
        let count = stream.peek(&mut seen)?;
        if count == 0 {
            return Err(ErrorKind::UnexpectedEof.into());
        }
        if seen[..count] != GREETING[..count] {
            break;
        }
        if count == GREETING.len() {
            let mut stream = stream;
            stream.read_exact(&mut seen)?;
            stream.set_read_timeout(Some(TICK))?;
            return Ok(Box::new(Lines::new(stream)));
        }
        if Instant::now() >= deadline {
            return Err(ErrorKind::TimedOut.into());
        }
        std::thread::sleep(Duration::from_millis(2)); // a prefix is waiting for the rest of it
    }
    let socket = tungstenite::accept(stream).map_err(|error| match error {
        tungstenite::HandshakeError::Failure(error) => io::Error::other(error),
        tungstenite::HandshakeError::Interrupted(_) => ErrorKind::TimedOut.into(),
    })?;
    socket.get_ref().set_read_timeout(Some(TICK))?;
    Ok(Box::new(socket))
}

/// Serves one connection until either end closes: the outbox is written between reads, each `TICK`.
fn run(id: u32, local: bool, mut wire: Box<dyn Wire>, inbox: &Receiver<Output>, events: &async_channel::Sender<LanEvent>) -> io::Result<()> {
    loop {
        loop {
            match inbox.try_recv() {
                Ok(Output::Write(mut message)) => wire.write(std::mem::take(&mut message.text))?,
                Ok(Output::Drain(sent)) => { let _ = sent.try_send(()); }
                Err(TryRecvError::Closed) => return wire.hang_up(),
                Err(TryRecvError::Empty) => break,
            }
        }
        match wire.read()? {
            Incoming::Text(text) => {
                if events.send_blocking(LanEvent { id, text: Some(text), local }).is_err() {
                    return Ok(());
                }
            }
            Incoming::Closed => return Ok(()),
            Incoming::Nothing => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::MAX_LINE;
    use crate::LanServer;

    fn connect(server: &LanServer) -> std::net::TcpStream {
        std::net::TcpStream::connect(("127.0.0.1", server.port)).unwrap()
    }

    fn lines(server: &LanServer) -> (std::net::TcpStream, std::io::BufReader<std::net::TcpStream>) {
        use std::io::Write;
        let mut stream = connect(server);
        stream.write_all(b"KOI/1\n").unwrap();
        stream.set_read_timeout(Some(std::time::Duration::from_secs(5))).unwrap();
        let reader = std::io::BufReader::new(stream.try_clone().unwrap());
        (stream, reader)
    }

    #[test]
    fn lines_flow_both_ways_and_dropping_hangs_up() {
        use std::io::{BufRead, Write};
        let server = LanServer::new(0).unwrap();
        let (mut stream, mut reader) = lines(&server);
        stream.write_all(b"hello\r\n\nsplit ").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(60));
        stream.write_all(b"line\nlast\n").unwrap();
        let mut texts = Vec::new();
        let mut id = 0;
        for _ in 0..3 {
            let event = server.events.recv_blocking().unwrap();
            assert!(event.local);
            (id, texts) = (event.id, [texts, vec![event.text.unwrap()]].concat());
        }
        // The empty line is an event too, and `\r` is dropped.
        assert_eq!(texts, ["hello", "", "split line"]);
        assert_eq!(server.events.recv_blocking().unwrap().text.as_deref(), Some("last"));
        server.send(id, "{\"hi\":1}".into()).unwrap();
        server.send(id, "again".into()).unwrap();
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        assert_eq!(line, "{\"hi\":1}\n");
        line.clear();
        reader.read_line(&mut line).unwrap();
        assert_eq!(line, "again\n");
        drop(server);
        line.clear();
        assert_eq!(reader.read_line(&mut line).unwrap(), 0, "hung up");
    }

    #[test]
    fn a_line_peer_closing_is_the_close_event_and_close_hangs_up() {
        use std::io::BufRead;
        let server = LanServer::new(0).unwrap();
        let (stream, _) = lines(&server);
        drop(stream);
        let event = server.events.recv_blocking().unwrap();
        assert_eq!((event.text, event.local), (None, true));
        let (_stream, mut reader) = lines(&server);
        std::thread::sleep(std::time::Duration::from_millis(100));
        server.close(2);
        let mut line = String::new();
        assert_eq!(reader.read_line(&mut line).unwrap(), 0);
        assert_eq!(server.events.recv_blocking().unwrap().text, None);
    }

    #[test]
    fn a_greeting_in_pieces_is_still_line_mode_and_a_stranger_gets_the_websocket_handshake() {
        use std::io::{BufRead, Write};
        let server = LanServer::new(0).unwrap();
        let mut stream = connect(&server);
        stream.write_all(b"KO").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(50));
        stream.write_all(b"I/1\nx\n").unwrap();
        assert_eq!(server.events.recv_blocking().unwrap().text.as_deref(), Some("x"));
        let mut other = connect(&server);
        other.write_all(b"KOI/2\n").unwrap();
        other.set_read_timeout(Some(std::time::Duration::from_secs(5))).unwrap();
        let mut reader = std::io::BufReader::new(other);
        let mut line = String::new();
        // Not line mode: the handshake rejects it and hangs up.
        assert_eq!(reader.read_line(&mut line).unwrap_or(0), 0);
        assert_eq!(server.events.recv_blocking().unwrap().text, None);
    }

    #[test]
    fn a_line_over_the_bound_closes_the_connection() {
        use std::io::{Read, Write};
        let server = LanServer::new(0).unwrap();
        let (mut stream, _) = lines(&server);
        stream.write_all(b"ok\n").unwrap();
        assert_eq!(server.events.recv_blocking().unwrap().text.as_deref(), Some("ok"));
        let long = vec![b'a'; MAX_LINE + 1];
        let _ = stream.write_all(&long); // it may hang up part way
        let mut rest = Vec::new();
        let _ = stream.read_to_end(&mut rest);
        let event = server.events.recv_blocking().unwrap();
        assert_eq!(event.text, None, "closed, no line delivered");
    }
}
