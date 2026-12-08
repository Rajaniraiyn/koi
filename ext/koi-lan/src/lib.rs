//! The one thing TSX cannot do: accept connections, on every interface.
//! Each connection is a WebSocket, or line mode when it opens with `KOI/1\n`
//! (newline-framed text, for peers with only a pipe, such as `ssh -W`). Both
//! arrive as [`LanEvent`]s. Each connection has its own thread; the engine
//! never touches a socket.

use std::collections::HashMap;
use std::fs::File;
use std::io::Read;
use std::path::PathBuf;
#[cfg(not(target_arch = "wasm32"))]
use std::sync::atomic::AtomicUsize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use nsh_core::prelude::*;

/// What `koi-lan` exports to TSX.
#[native_module("koi-lan")]
fn native(registry: &mut Registry) {
    registry.class::<LanServer>();
    registry.class::<loopback::LoopbackServer>();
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

/// The contents of the rendezvous file (see `LanServer::advertise`).
#[derive(Debug, Clone, PartialEq, JsObject, serde::Serialize, serde::Deserialize)]
pub struct Rendezvous {
    /// The port it listens on.
    pub port: u16,
    /// Admits a loopback connection in place of a pairing code.
    pub secret: String,
    /// Which Koi it is.
    pub id: String,
}

#[cfg(not(target_arch = "wasm32"))]
type Outboxes = Arc<Mutex<HashMap<u32, Outbox>>>;
#[cfg(target_arch = "wasm32")]
type Outboxes = Arc<Mutex<HashMap<u32, ()>>>;

/// Events waiting for the engine, before the readers stall.
#[cfg(not(target_arch = "wasm32"))]
const BACKLOG: usize = 256;
// Count metadata-heavy bursts as well as bytes. Leave space for one large durable row plus its RPC envelope.
#[cfg(not(target_arch = "wasm32"))]
const OUTGOING_MESSAGES: usize = 1024;
#[cfg(not(target_arch = "wasm32"))]
const OUTGOING_BYTES: usize = 64 << 20;

const CLOSED: &str = "The device connection is closed";

#[cfg(not(target_arch = "wasm32"))]
struct Outbox {
    sender: async_channel::Sender<Output>,
    queued: Arc<AtomicUsize>,
}

#[cfg(not(target_arch = "wasm32"))]
enum Output {
    Write(Outgoing),
    Drain(async_channel::Sender<()>),
}

#[cfg(not(target_arch = "wasm32"))]
struct Outgoing {
    text: String,
    // Include the active socket write in the byte budget.
    bytes: usize,
    queued: Arc<AtomicUsize>,
}

#[cfg(not(target_arch = "wasm32"))]
impl Drop for Outgoing {
    fn drop(&mut self) {
        self.queued.fetch_sub(self.bytes, Ordering::Relaxed);
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl Outbox {
    fn new(messages: usize) -> (Self, async_channel::Receiver<Output>) {
        let (sender, inbox) = async_channel::bounded(messages);
        (Self { sender, queued: Arc::default() }, inbox)
    }

    fn send(&self, text: String, max_bytes: usize) -> Result<(), &'static str> {
        let bytes = text.len();
        self.queued.try_update(Ordering::Relaxed, Ordering::Relaxed, |used| {
            used.checked_add(bytes).filter(|&total| total <= max_bytes)
        }).map_err(|_| "The device's outgoing byte limit was reached")?;
        self.enqueue(Output::Write(Outgoing { text, bytes, queued: self.queued.clone() }))
    }

    fn enqueue(&self, output: Output) -> Result<(), &'static str> {
        self.sender.try_send(output).map_err(|error| {
            if error.is_closed() { CLOSED } else { "The device's outgoing message limit was reached" }
        })
    }
}

/// The instance lock this process holds, kept open while it runs.
static INSTANCE: Mutex<Option<File>> = Mutex::new(None);

/// Locks `mutex`, ignoring poisoning: a panicked holder leaves no half-done state here.
fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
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

    /// This machine's address on the local network, the one its default route leaves by.
    pub fn address() -> Option<String> {
        let socket = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
        socket.connect("192.0.2.1:9").ok()?; // picks the route; sends nothing
        Some(socket.local_addr().ok()?.ip().to_string())
    }

    /// Takes this machine's Koi lock in `data_dir`. `None` when this process holds it;
    /// otherwise the port of the Koi that does (0 if it has not said yet), which hosts the agents.
    /// No `data_dir` means no lock, so `None`.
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

    /// Writes the rendezvous file, `$XDG_STATE_HOME/koi/lan.json` (else `~/.local/state/koi/lan.json`, `~` being `$HOME` or Windows' `%USERPROFILE%`),
    /// for other Koi and SSH clients on this machine to find the port and secret. Removed when the server
    /// drops, unless a newer Koi has replaced it.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn advertise(&self, id: String, secret: String) -> Result<(), String> {
        let dir = rendezvous::directory().ok_or("no state directory (none of XDG_STATE_HOME, HOME or, on Windows, USERPROFILE is set)")?;
        self.advertise_in(dir, id, secret)
    }

    /// Fails: a browser has no files.
    #[cfg(target_arch = "wasm32")]
    pub fn advertise(&self, _id: String, _secret: String) -> Result<(), String> {
        Err("a browser has no files".into())
    }

    /// The rendezvous file this machine's Koi left, if any. Only reads.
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

    /// Queues `text` in order. Throws if the connection closed or cannot accept more output.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn send(&self, id: u32, text: String) -> Result<(), String> {
        locked(&self.outboxes).get(&id).ok_or(CLOSED)?.send(text, OUTGOING_BYTES).map_err(str::to_owned)
    }

    /// Fails: there are no connections.
    #[cfg(target_arch = "wasm32")]
    pub fn send(&self, _id: u32, _text: String) -> Result<(), String> {
        Err(CLOSED.into())
    }

    /// Waits for preceding messages to be written to the socket.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn drain(&self, id: u32) -> Result<Later<()>, String> {
        let (sent, pending) = async_channel::bounded(1);
        locked(&self.outboxes).get(&id).ok_or(CLOSED)?.enqueue(Output::Drain(sent))?;
        Ok(Later::new(async move { pending.recv().await.map_err(|_| CLOSED) }))
    }

    /// Fails: there are no connections.
    #[cfg(target_arch = "wasm32")]
    pub fn drain(&self, _id: u32) -> Result<Later<()>, String> {
        Err(CLOSED.into())
    }

    /// Closes connection `id`.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn close(&self, id: u32) {
        if let Some(outbox) = locked(&self.outboxes).get(&id) {
            outbox.sender.close();
        }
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
}

impl Drop for LanServer {
    /// Stops listening and hangs up every connection.
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        locked(&self.outboxes).clear();
        #[cfg(not(target_arch = "wasm32"))]
        if let Some((dir, secret)) = locked(&self.advertised).take() {
            rendezvous::remove(&dir, &secret);
        }
        // The accept thread blocks in `accept`; a connection to ourselves wakes it to see `stop`.
        #[cfg(not(target_arch = "wasm32"))]
        let _ = std::net::TcpStream::connect_timeout(&(std::net::Ipv4Addr::LOCALHOST, self.port).into(), std::time::Duration::from_millis(250));
    }
}

#[cfg(not(target_arch = "wasm32"))]
#[cfg(not(target_arch = "wasm32"))]
mod connection;
mod loopback;
#[cfg(not(target_arch = "wasm32"))]
mod rendezvous;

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
    fn the_outbox_limits_active_and_waiting_bytes_and_keeps_order() {
        let (outbox, inbox) = Outbox::new(2);
        assert_eq!(outbox.send("abc".into(), 5), Ok(()));
        let first = inbox.try_recv().unwrap();
        assert_eq!(outbox.send("def".into(), 5), Err("The device's outgoing byte limit was reached"));
        assert_eq!(outbox.send("de".into(), 5), Ok(()));
        drop(first);
        assert_eq!(outbox.send("f".into(), 5), Ok(()));
        assert_eq!(outbox.send("g".into(), 5), Err("The device's outgoing message limit was reached"));
        assert_eq!(outbox.queued.load(Ordering::Relaxed), 3);
        outbox.sender.close();
        assert!(matches!(inbox.try_recv(), Ok(Output::Write(message)) if message.text == "de"));
        assert!(matches!(inbox.try_recv(), Ok(Output::Write(message)) if message.text == "f"));
        assert!(matches!(inbox.try_recv(), Err(async_channel::TryRecvError::Closed)));
        assert_eq!(outbox.send("x".into(), 5), Err(CLOSED));
        assert_eq!(outbox.queued.load(Ordering::Relaxed), 0);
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
        server.send(event.id, "hi".into()).unwrap();
        assert_eq!(client.read().unwrap().into_text().unwrap().as_str(), "hi");
        drop(server);
        // Hanging up: the client reads a close, then the end.
        while client.read().is_ok_and(|message| !message.is_close()) {}
    }
}
