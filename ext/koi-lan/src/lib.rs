//! The one thing TSX cannot do: accept connections. A server on every
//! interface; everything above it (pairing, sync, sessions) is TSX. A browser
//! cannot accept connections: there `LanServer` fails to start, and the app
//! drives other machines as a phone does.
//!
//! A connection speaks one of two framings, told apart by its first bytes.
//! Anything but `KOI/1\n` is a WebSocket handshake, and each text message is
//! one event. A connection that opens with exactly `KOI/1\n` is line mode:
//! newline-framed UTF-8 text both ways, each line it sends (without the `\n`,
//! a trailing `\r` dropped) one event, `send` writing the text and a `\n`
//! (the text holds no newline), its end the close event. A line longer than
//! 32 MiB closes the connection. Line mode is for peers that have a pipe and no
//! WebSocket client: `ssh -W 127.0.0.1:<port>` into a remote Koi, and later a
//! `--stdio` server or a Bluetooth link. Both framings arrive as the same
//! [`LanEvent`]s, `local` saying whether the peer's address is loopback (what
//! `ssh -W` arrives as).
//!
//! Data flow: the engine thread never touches a socket. Each connection has a
//! thread of its own that reads frames or lines into one bounded channel, which
//! TSX drains with `next()` (a stream of [`LanEvent`]); a full channel stalls
//! the readers and TCP's window pushes back on the peers, so a slow engine
//! costs memory nowhere. The other way is calls: `send` and `close` queue on
//! the connection's outbox, which its thread writes between reads. Text crosses
//! once, as one `String` per frame or line.
//!
//! One Koi per machine hosts agents: the first takes a lock in the app's data
//! directory, and the next finds it taken (`LanServer.running`). The server
//! can also leave a rendezvous file, `$XDG_STATE_HOME/koi/lan.json` (else
//! `$HOME/.local/state/koi/lan.json`, on every OS) holding `{"port", "secret",
//! "id"}`, readable by its user only: how another Koi on the machine, or an SSH
//! client running `cat` on it, finds the port and the secret that admits a
//! local connection (`LanServer.advertise`, `LanServer.rendezvous`).

use std::collections::HashMap;
use std::fs::File;
use std::io::Read;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use nsh_core::prelude::*;

/// What `koi-lan` exports to TSX.
#[native_module("koi-lan")]
fn native(registry: &mut Registry) {
    registry.class::<LanServer>();
}

/// Something that happened on a connection.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct LanEvent {
    /// The connection.
    pub id: u32,
    /// The text it sent; `None` when it closed.
    pub text: Option<String>,
    /// It comes from this machine (a loopback address). It says where, not
    /// who: a connection from here still pairs like any other.
    pub local: bool,
}

/// Where this machine's Koi is, for another Koi here or reaching it over SSH: the rendezvous file
/// (`$XDG_STATE_HOME/koi/lan.json`, else `$HOME/.local/state/koi/lan.json`), readable by its user only.
#[derive(Debug, Clone, PartialEq, JsObject, serde::Serialize, serde::Deserialize)]
pub struct Rendezvous {
    /// The port it listens on (loopback reaches it).
    pub port: u16,
    /// What it admits from this machine's own connections (a loopback address) in place of a pairing code.
    pub secret: String,
    /// Which Koi it is (its hello's `id`).
    pub id: String,
}

/// What a connection's thread is asked to do.
#[cfg(not(target_arch = "wasm32"))]
enum Outgoing {
    Text(String),
    Close,
}

#[cfg(not(target_arch = "wasm32"))]
type Outboxes = Arc<Mutex<HashMap<u32, std::sync::mpsc::Sender<Outgoing>>>>;
#[cfg(target_arch = "wasm32")]
type Outboxes = Arc<Mutex<HashMap<u32, ()>>>;

/// Events waiting for the engine, before the readers stall.
#[cfg(not(target_arch = "wasm32"))]
const BACKLOG: usize = 256;

/// The instance lock this process holds, kept open while it runs.
static INSTANCE: Mutex<Option<File>> = Mutex::new(None);

/// Locks `mutex`; a thread that panicked holding it left nothing half done here.
fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// A server on every interface: text in and out, per connection, as WebSocket messages or `KOI/1` lines.
#[class]
pub struct LanServer {
    port: u16,
    /// The rendezvous file this server left, to remove when it drops.
    advertised: Mutex<Option<(PathBuf, String)>>,
    events: async_channel::Receiver<LanEvent>,
    outboxes: Outboxes,
    stop: Arc<AtomicBool>,
}

#[class]
impl LanServer {
    /// Listens on `port` (0 picks a free one).
    #[cfg(target_arch = "wasm32")]
    pub fn new(_port: u16) -> Result<Self, String> {
        Err("a browser cannot accept connections".into())
    }

    /// Listens on `port` (0 picks a free one; a taken port is an error).
    #[cfg(not(target_arch = "wasm32"))]
    pub fn new(port: u16) -> Result<Self, String> {
        let listener = std::net::TcpListener::bind(("0.0.0.0", port)).map_err(|error| format!("port {port}: {error}"))?;
        let port = listener.local_addr().map_err(|error| error.to_string())?.port();
        use std::io::Write;
        if let Some(lock) = locked(&INSTANCE).as_mut() {
            let _ = lock.set_len(0).and_then(|_| write!(lock, "{port}")).and_then(|_| lock.flush());
        }
        let (events, received) = async_channel::bounded(BACKLOG);
        let outboxes = Outboxes::default();
        let stop = Arc::new(AtomicBool::new(false));
        let (accepted, stopped) = (outboxes.clone(), stop.clone());
        std::thread::spawn(move || accept(&listener, &stopped, &accepted, &events));
        Ok(Self { port, advertised: Mutex::default(), events: received, outboxes, stop })
    }

    /// The port it listens on.
    #[getter]
    pub fn port(&self) -> u16 {
        self.port
    }

    /// This machine's address on the local network, for pairing: the one its
    /// default route leaves by (`None` when it has no network).
    pub fn address() -> Option<String> {
        let socket = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
        socket.connect("192.0.2.1:9").ok()?; // picks the route; sends nothing
        Some(socket.local_addr().ok()?.ip().to_string())
    }

    /// Takes this machine's Koi lock in `data_dir`, the app's data directory
    /// (once per process; again it changes nothing): `None` when this process
    /// holds it, or the port of the Koi that does (0 if it has not said yet),
    /// which then hosts the agents. Where the app keeps no files (a test's
    /// engine, the web: no `data_dir`) there is no lock: `None`.
    pub fn running(data_dir: Option<String>) -> Option<u16> {
        let mut held = locked(&INSTANCE);
        if held.is_some() {
            return None;
        }
        let dir = PathBuf::from(data_dir?);
        std::fs::create_dir_all(&dir).ok()?;
        let mut file = std::fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(dir.join("instance.lock")).ok()?;
        match file.try_lock() {
            Ok(()) => {
                *held = Some(file);
                None
            }
            Err(std::fs::TryLockError::WouldBlock) => {
                let mut port = String::new();
                let _ = file.read_to_string(&mut port);
                Some(port.trim().parse().unwrap_or(0))
            }
            Err(_) => None, // a file system without locks: let it run
        }
    }

    /// Leaves the rendezvous file for this server: `{"port", "secret", "id"}` in
    /// `$XDG_STATE_HOME/koi/lan.json` (else `$HOME/.local/state/koi/lan.json`),
    /// readable by this user only and replaced whole, never half written. `id`
    /// is which Koi this is and `secret` what it admits from a local connection
    /// in place of a pairing code. It is removed when the server drops, unless a
    /// newer Koi has replaced it by then. Fails in a browser, which has no files.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn advertise(&self, id: String, secret: String) -> Result<(), String> {
        let dir = rendezvous::directory().ok_or("no state directory (neither XDG_STATE_HOME nor HOME is set)")?;
        self.advertise_in(dir, id, secret)
    }

    /// Fails: a browser has no files.
    #[cfg(target_arch = "wasm32")]
    pub fn advertise(&self, _id: String, _secret: String) -> Result<(), String> {
        Err("a browser has no files".into())
    }

    /// The rendezvous file this machine's Koi left (see `advertise`), or `None`
    /// when there is none or it is not one. It only reads: nothing connects.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn rendezvous() -> Option<Rendezvous> {
        rendezvous::read(&rendezvous::directory()?)
    }

    /// `None`: a browser has no files.
    #[cfg(target_arch = "wasm32")]
    pub fn rendezvous() -> Option<Rendezvous> {
        None
    }

    /// The next event: a connection's text, or its close.
    pub async fn next(this: Instance<Self>) -> Option<LanEvent> {
        this.with(|server| server.events.clone()).recv().await.ok()
    }

    /// Sends `text` to connection `id`.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn send(&self, id: u32, text: String) {
        self.post(id, Outgoing::Text(text));
    }

    /// Sends nothing: there are no connections.
    #[cfg(target_arch = "wasm32")]
    pub fn send(&self, _id: u32, _text: String) {}

    /// Closes connection `id`.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn close(&self, id: u32) {
        self.post(id, Outgoing::Close);
    }

    /// Closes nothing: there are no connections.
    #[cfg(target_arch = "wasm32")]
    pub fn close(&self, _id: u32) {}
}

#[cfg(not(target_arch = "wasm32"))]
impl LanServer {
    /// `advertise` with the state directory chosen (tests choose a temporary one).
    fn advertise_in(&self, dir: PathBuf, id: String, secret: String) -> Result<(), String> {
        rendezvous::write(&dir, &Rendezvous { port: self.port, secret: secret.clone(), id }).map_err(|error| format!("{}: {error}", dir.display()))?;
        *locked(&self.advertised) = Some((dir, secret));
        Ok(())
    }

    fn post(&self, id: u32, message: Outgoing) {
        if let Some(outbox) = locked(&self.outboxes).get(&id) {
            let _ = outbox.send(message);
        }
    }
}

impl Drop for LanServer {
    /// Stops listening and hangs up on every connection: the port is free
    /// again (a test's next engine takes it).
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        locked(&self.outboxes).clear();
        #[cfg(not(target_arch = "wasm32"))]
        if let Some((dir, secret)) = locked(&self.advertised).take() {
            rendezvous::remove(&dir, &secret);
        }
        // The accept thread waits in `accept`: a connection to ourselves wakes it to see `stop`.
        #[cfg(not(target_arch = "wasm32"))]
        let _ = std::net::TcpStream::connect_timeout(&(std::net::Ipv4Addr::LOCALHOST, self.port).into(), std::time::Duration::from_millis(250));
    }
}

/// The rendezvous file: where it lives, and writing, reading and removing it.
#[cfg(not(target_arch = "wasm32"))]
mod rendezvous {
    use std::io::{self, Write};
    use std::path::{Path, PathBuf};

    use super::Rendezvous;

    const FILE: &str = "lan.json";

    /// `$XDG_STATE_HOME/koi`, else `$HOME/.local/state/koi`: the same on every OS, so an SSH
    /// client reads it with `${XDG_STATE_HOME:-$HOME/.local/state}/koi/lan.json`.
    pub(super) fn directory() -> Option<PathBuf> {
        let absolute = |name| std::env::var_os(name).map(PathBuf::from).filter(|path| path.is_absolute());
        let state = absolute("XDG_STATE_HOME").or_else(|| absolute("HOME").map(|home| home.join(".local/state")))?;
        Some(state.join("koi"))
    }

    /// Writes `dir/lan.json` (the directory 0700, the file 0600 on unix) by renaming a finished
    /// temporary file over it, so a reader sees the old file or the new one whole.
    pub(super) fn write(dir: &Path, rendezvous: &Rendezvous) -> io::Result<()> {
        let mut directory = std::fs::DirBuilder::new();
        directory.recursive(true);
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut directory, 0o700);
        directory.create(dir)?;
        let temporary = dir.join(format!("{FILE}.{}.tmp", std::process::id()));
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let written = options
            .open(&temporary)
            .and_then(|mut file| file.write_all(&serde_json::to_vec(rendezvous)?).and_then(|()| file.sync_all()))
            .and_then(|()| std::fs::rename(&temporary, dir.join(FILE)));
        if written.is_err() {
            let _ = std::fs::remove_file(&temporary);
        }
        written
    }

    /// The file in `dir`, if it is there and is a rendezvous.
    pub(super) fn read(dir: &Path) -> Option<Rendezvous> {
        serde_json::from_slice(&std::fs::read(dir.join(FILE)).ok()?).ok()
    }

    /// Removes the file in `dir` if it is still the one holding `secret`: a newer Koi's survives.
    pub(super) fn remove(dir: &Path, secret: &str) {
        if read(dir).is_some_and(|current| current.secret == secret) {
            let _ = std::fs::remove_file(dir.join(FILE));
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
mod connection {
    use std::io::{self, ErrorKind, Read, Write};
    use std::net::{Shutdown, TcpListener, TcpStream};
    use std::sync::mpsc::{self, Receiver, TryRecvError};
    use std::time::{Duration, Instant};

    use tungstenite::{Error, Message, WebSocket};

    use super::{Arc, AtomicBool, LanEvent, Ordering, Outboxes, Outgoing, locked};

    /// How long a peer may take to say which protocol it speaks and to finish its WebSocket handshake.
    const HANDSHAKE: Duration = Duration::from_secs(5);
    /// How long a connection's thread waits for input before it looks at its outbox.
    const TICK: Duration = Duration::from_millis(20);
    /// What a line-mode connection says first; anything else is a WebSocket handshake.
    const GREETING: &[u8] = b"KOI/1\n";
    /// The longest line a line-mode peer may send; a longer one closes the connection.
    pub(super) const MAX_LINE: usize = 32 << 20;

    /// What waiting a `TICK` on a connection found.
    enum Incoming {
        Nothing,
        Text(String),
        Closed,
    }

    /// A connection's framing: what [`run`] needs of a WebSocket and of a line stream alike.
    trait Wire {
        /// The next text, waiting at most a `TICK` for it.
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

    /// Newline-framed UTF-8 text over a socket (KOI/1).
    struct Lines {
        stream: TcpStream,
        /// Bytes received and not yet returned; the first `scanned` hold no newline.
        pending: Vec<u8>,
        scanned: usize,
    }

    impl Lines {
        fn new(stream: TcpStream) -> Self {
            Self { stream, pending: Vec::new(), scanned: 0 }
        }

        /// The first complete line in `pending`, without its `\n` (and a trailing `\r`).
        fn take_line(&mut self) -> io::Result<Option<String>> {
            let Some(end) = self.pending[self.scanned..].iter().position(|&byte| byte == b'\n').map(|at| at + self.scanned) else {
                self.scanned = self.pending.len();
                return if self.pending.len() > MAX_LINE { Err(too_long()) } else { Ok(None) };
            };
            if end > MAX_LINE {
                return Err(too_long());
            }
            let mut line: Vec<u8> = self.pending.drain(..=end).collect();
            self.scanned = 0;
            line.pop();
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            String::from_utf8(line).map(Some).map_err(|error| io::Error::new(ErrorKind::InvalidData, error))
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
    pub(super) fn accept(listener: &TcpListener, stop: &AtomicBool, outboxes: &Outboxes, events: &async_channel::Sender<LanEvent>) {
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
            let (outbox, inbox) = mpsc::channel();
            locked(outboxes).insert(id, outbox);
            let (outboxes, events) = (Arc::clone(outboxes), events.clone());
            std::thread::spawn(move || {
                let local = stream.peer_addr().is_ok_and(|peer| peer.ip().is_loopback());
                let _ = open(stream).and_then(|wire| run(id, local, wire, &inbox, &events));
                locked(&outboxes).remove(&id);
                let _ = events.send_blocking(LanEvent { id, text: None, local });
            });
        }
    }

    /// Settles which protocol `stream` speaks from its first bytes, consuming only the line mode's greeting:
    /// a WebSocket handshake is left for the handshake to read.
    fn open(stream: TcpStream) -> io::Result<Box<dyn Wire>> {
        stream.set_read_timeout(Some(HANDSHAKE))?;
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

    /// Reads and writes one connection until either end closes. The socket
    /// is one owner's: reads wait `TICK` for input, then the outbox is written.
    fn run(id: u32, local: bool, mut wire: Box<dyn Wire>, inbox: &Receiver<Outgoing>, events: &async_channel::Sender<LanEvent>) -> io::Result<()> {
        loop {
            loop {
                match inbox.try_recv() {
                    Ok(Outgoing::Text(text)) => wire.write(text)?,
                    Ok(Outgoing::Close) | Err(TryRecvError::Disconnected) => return wire.hang_up(),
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
}

#[cfg(not(target_arch = "wasm32"))]
use connection::accept;

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;

    #[test]
    fn one_koi_per_data_directory() {
        let dir = std::env::temp_dir().join(format!("koi-lan-lock-{}", std::process::id()));
        let path = dir.to_string_lossy().into_owned();
        assert_eq!(LanServer::running(None), None, "no data directory: no lock");
        assert_eq!(LanServer::running(Some(path.clone())), None, "the first takes it");
        assert_eq!(LanServer::running(Some(path.clone())), None, "and keeps it");
        // Another process: a second handle on the same file finds it locked.
        let other = std::fs::OpenOptions::new().read(true).write(true).open(dir.join("instance.lock")).unwrap();
        assert!(matches!(other.try_lock(), Err(std::fs::TryLockError::WouldBlock)));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_dropped_server_frees_its_port() {
        let server = LanServer::new(0).unwrap();
        let port = server.port;
        drop(server);
        std::thread::sleep(std::time::Duration::from_millis(100));
        assert!(std::net::TcpListener::bind(("0.0.0.0", port)).is_ok());
    }

    #[test]
    fn text_flows_both_ways_and_dropping_hangs_up() {
        let server = LanServer::new(0).unwrap();
        let stream = std::net::TcpStream::connect(("127.0.0.1", server.port)).unwrap();
        let (mut client, _) = tungstenite::client("ws://localhost/", stream).unwrap();
        client.send(tungstenite::Message::text("hello")).unwrap();
        let event = server.events.recv_blocking().unwrap();
        assert_eq!((event.text.as_deref(), event.local), (Some("hello"), true));
        server.send(event.id, "hi".into());
        assert_eq!(client.read().unwrap().into_text().unwrap().as_str(), "hi");
        drop(server);
        // Hanging up: the client reads a close, then the end.
        while client.read().is_ok_and(|message| !message.is_close()) {}
    }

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
        server.send(id, "{\"hi\":1}".into());
        server.send(id, "again".into());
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
        // Not line mode: the handshake rejects it and hangs up, and it never was a line.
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
        let long = vec![b'a'; super::connection::MAX_LINE + 1];
        let _ = stream.write_all(&long); // it may hang up part way
        let mut rest = Vec::new();
        let _ = stream.read_to_end(&mut rest);
        let event = server.events.recv_blocking().unwrap();
        assert_eq!(event.text, None, "closed, no line delivered");
    }

    #[test]
    fn advertising_leaves_a_private_file_that_rendezvous_reads_and_dropping_removes_it() {
        let dir = std::env::temp_dir().join(format!("koi-lan-rendezvous-{}", std::process::id())).join("koi");
        let server = LanServer::new(0).unwrap();
        assert_eq!(rendezvous::read(&dir), None, "missing");
        server.advertise_in(dir.clone(), "id-1".into(), "se\"cret".into()).unwrap();
        assert_eq!(rendezvous::read(&dir), Some(Rendezvous { port: server.port, secret: "se\"cret".into(), id: "id-1".into() }));
        let file = dir.join("lan.json");
        let json: serde_json::Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(json, serde_json::json!({ "port": server.port, "secret": "se\"cret", "id": "id-1" }));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
            assert_eq!(std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
        }
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "no temporary file left");
        // Advertising again replaces it whole.
        server.advertise_in(dir.clone(), "id-2".into(), "next".into()).unwrap();
        assert_eq!(rendezvous::read(&dir).unwrap().id, "id-2");
        drop(server);
        assert_eq!(rendezvous::read(&dir), None, "removed with its server");
        std::fs::remove_dir_all(dir.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_server_leaves_another_secrets_file_alone_and_junk_is_no_rendezvous() {
        let dir = std::env::temp_dir().join(format!("koi-lan-newer-{}", std::process::id()));
        let older = LanServer::new(0).unwrap();
        let newer = LanServer::new(0).unwrap();
        older.advertise_in(dir.clone(), "a".into(), "old".into()).unwrap();
        newer.advertise_in(dir.clone(), "b".into(), "new".into()).unwrap();
        drop(older);
        assert_eq!(rendezvous::read(&dir).unwrap().secret, "new", "the newer Koi's file survives");
        std::fs::write(dir.join("lan.json"), "{\"port\": ").unwrap();
        assert_eq!(rendezvous::read(&dir), None, "invalid");
        std::fs::write(dir.join("lan.json"), "{\"port\":1,\"secret\":\"new\"}").unwrap();
        assert_eq!(rendezvous::read(&dir), None, "incomplete");
        drop(newer);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
