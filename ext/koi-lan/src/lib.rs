//! The one thing TSX cannot do: accept connections. A WebSocket server on the
//! local network; everything above it (pairing, sync, sessions) is TSX. A
//! browser cannot accept connections: there `LanServer` fails to start, and the
//! app drives other machines as a phone does.
//!
//! One Koi per machine hosts agents: the first takes a lock in the app's data
//! directory, and the next finds it taken (`LanServer.running`).

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};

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

type Outboxes = Arc<Mutex<HashMap<u32, Sender<Option<String>>>>>;

/// The instance lock this process holds, kept open while it runs.
static INSTANCE: Mutex<Option<File>> = Mutex::new(None);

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
        use std::{net::TcpListener, sync::mpsc, thread};
        let listener = TcpListener::bind(("0.0.0.0", port)).map_err(|error| format!("port {port}: {error}"))?;
        let port = listener.local_addr().map_err(|error| error.to_string())?.port();
        if let Some(lock) = INSTANCE.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).as_mut() {
            let _ = lock.set_len(0).and_then(|_| write!(lock, "{port}")).and_then(|_| lock.flush());
        }
        listener.set_nonblocking(true).map_err(|error| error.to_string())?;
        let (events, received) = async_channel::unbounded();
        let outboxes = Outboxes::default();
        let stop = Arc::new(AtomicBool::new(false));
        let (accepted, stopped) = (outboxes.clone(), stop.clone());
        thread::spawn(move || {
            let mut ids = 1u32..;
            while !stopped.load(Ordering::Relaxed) {
                let stream = match listener.accept() {
                    Ok((stream, _)) => stream,
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(std::time::Duration::from_millis(25));
                        continue;
                    }
                    Err(_) => continue,
                };
                let _ = stream.set_nonblocking(false);
                let id = ids.next().unwrap_or(0);
                let (outbox, inbox) = mpsc::channel();
                accepted.lock().unwrap().insert(id, outbox);
                let (events, outboxes) = (events.clone(), accepted.clone());
                thread::spawn(move || {
                    let local = stream.peer_addr().is_ok_and(|peer| peer.ip().is_loopback());
                    if let Ok(socket) = tungstenite::accept(stream) {
                        serve(id, local, socket, &inbox, &events);
                    }
                    outboxes.lock().unwrap().remove(&id);
                    let _ = events.send_blocking(LanEvent { id, text: None, local });
                });
            }
        });
        Ok(Self { port, events: received, outboxes, stop })
    }

    /// The port it listens on.
    #[getter]
    pub fn port(&self) -> u16 {
        self.port
    }

    /// This machine's address on the local network, for pairing.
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
        let mut held = INSTANCE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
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
    pub fn send(&self, id: u32, text: String) {
        self.post(id, Some(text));
    }

    /// Closes connection `id`.
    pub fn close(&self, id: u32) {
        self.post(id, None);
    }
}

impl LanServer {
    fn post(&self, id: u32, text: Option<String>) {
        if let Some(outbox) = self.outboxes.lock().unwrap().get(&id) {
            let _ = outbox.send(text);
        }
    }
}

impl Drop for LanServer {
    /// Stops listening: the port is free again (a test's next engine takes it).
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

/// Reads and writes one connection on its own thread until either end closes.
#[cfg(not(target_arch = "wasm32"))]
fn serve(id: u32, local: bool, mut socket: tungstenite::WebSocket<std::net::TcpStream>, inbox: &std::sync::mpsc::Receiver<Option<String>>, events: &async_channel::Sender<LanEvent>) {
    use std::io::ErrorKind;
    use tungstenite::Message;
    let _ = socket.get_ref().set_read_timeout(Some(std::time::Duration::from_millis(20)));
    loop {
        for text in inbox.try_iter() {
            let sent = match text {
                Some(text) => socket.send(Message::text(text)),
                None => return drop(socket.close(None).and_then(|_| socket.flush())),
            };
            if sent.is_err() {
                return;
            }
        }
        match socket.read() {
            Ok(Message::Text(text)) => {
                let _ = events.send_blocking(LanEvent { id, text: Some(text.to_string()), local });
            }
            Ok(_) => {}
            Err(tungstenite::Error::Io(error)) if matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
            Err(_) => return,
        }
    }
}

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
}
