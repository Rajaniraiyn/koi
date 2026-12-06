//! The one thing TSX cannot do: accept connections. A WebSocket server on
//! every interface; everything above it (pairing, sync, sessions) is TSX. A
//! browser cannot accept connections: there `LanServer` fails to start, and the
//! app drives other machines as a phone does.
//!
//! Data flow: the engine thread never touches a socket. Each connection has a
//! thread of its own that reads frames into one bounded channel, which TSX
//! drains with `next()` (a stream of [`LanEvent`]); a full channel stalls the
//! readers and TCP's window pushes back on the peers, so a slow engine costs
//! memory nowhere. The other way is calls: `send` and `close` queue on the
//! connection's outbox, which its thread writes between reads. Text crosses
//! once, as one `String` per frame.
//!
//! One Koi per machine hosts agents: the first takes a lock in the app's data
//! directory, and the next finds it taken (`LanServer.running`).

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

/// A WebSocket server on every interface: text in and out, per connection.
#[class]
pub struct LanServer {
    port: u16,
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
        Ok(Self { port, events: received, outboxes, stop })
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
        // The accept thread waits in `accept`: a connection to ourselves wakes it to see `stop`.
        #[cfg(not(target_arch = "wasm32"))]
        let _ = std::net::TcpStream::connect_timeout(&(std::net::Ipv4Addr::LOCALHOST, self.port).into(), std::time::Duration::from_millis(250));
    }
}

#[cfg(not(target_arch = "wasm32"))]
mod connection {
    use std::io::ErrorKind;
    use std::net::{TcpListener, TcpStream};
    use std::sync::mpsc::{self, Receiver, TryRecvError};
    use std::time::Duration;

    use tungstenite::{Error, Message, WebSocket};

    use super::{Arc, AtomicBool, LanEvent, Ordering, Outboxes, Outgoing, locked};

    /// How long a peer may take to finish the WebSocket handshake.
    const HANDSHAKE: Duration = Duration::from_secs(5);
    /// How long a connection's thread waits for a frame before it looks at its outbox.
    const TICK: Duration = Duration::from_millis(20);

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
                let _ = run(id, local, stream, &inbox, &events);
                locked(&outboxes).remove(&id);
                let _ = events.send_blocking(LanEvent { id, text: None, local });
            });
        }
    }

    /// Reads and writes one connection until either end closes. The socket
    /// is one owner's: reads wait `TICK` for a frame, then the outbox is written.
    fn run(id: u32, local: bool, stream: TcpStream, inbox: &Receiver<Outgoing>, events: &async_channel::Sender<LanEvent>) -> Result<(), Error> {
        stream.set_read_timeout(Some(HANDSHAKE))?;
        let mut socket: WebSocket<TcpStream> = tungstenite::accept(stream).map_err(|error| match error {
            tungstenite::HandshakeError::Failure(error) => error,
            tungstenite::HandshakeError::Interrupted(_) => Error::Io(ErrorKind::TimedOut.into()),
        })?;
        socket.get_ref().set_read_timeout(Some(TICK))?;
        loop {
            loop {
                match inbox.try_recv() {
                    Ok(Outgoing::Text(text)) => socket.send(Message::text(text))?,
                    Ok(Outgoing::Close) | Err(TryRecvError::Disconnected) => {
                        socket.close(None)?;
                        return socket.flush();
                    }
                    Err(TryRecvError::Empty) => break,
                }
            }
            match socket.read() {
                Ok(Message::Text(text)) => {
                    if events.send_blocking(LanEvent { id, text: Some(text.to_string()), local }).is_err() {
                        return Ok(());
                    }
                }
                Ok(Message::Close(_)) => return socket.flush().or(Ok(())),
                Ok(_) => {}
                Err(Error::Io(error)) if matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
                Err(Error::ConnectionClosed | Error::AlreadyClosed) => return Ok(()),
                Err(error) => return Err(error),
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
}
