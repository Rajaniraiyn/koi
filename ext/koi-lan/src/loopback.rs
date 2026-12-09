//! HTTP on this machine only: the endpoint Koi hosts for an agent it spawned (the MCP server of an ACP session).
//! Unlike [`LanServer`](crate::LanServer) it binds 127.0.0.1, never a network interface, speaks plain HTTP/1.1 (a
//! request with a `Content-Length` body, answered whole), and TSX decides every answer, including who may ask.

use std::collections::HashMap;
#[cfg(not(target_arch = "wasm32"))]
use std::io::{self, ErrorKind, Read, Write};
#[cfg(not(target_arch = "wasm32"))]
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
#[cfg(not(target_arch = "wasm32"))]
use std::time::Duration;

use nsh_core::prelude::*;

use crate::locked;

/// A request waiting for an answer. Its header names are the ones TSX needs; the rest is dropped.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct HttpRequest {
    /// Answer it with `respond`.
    pub id: u32,
    pub method: String,
    /// The request target, as sent (path and query).
    pub path: String,
    /// The `Authorization` header, if any.
    pub authorization: Option<String>,
    pub body: String,
}

struct Reply {
    status: u16,
    content_type: String,
    body: String,
}

type Replies = Arc<Mutex<HashMap<u32, async_channel::Sender<Reply>>>>;

/// Requests waiting for TSX, before the connections' threads stall.
#[cfg(not(target_arch = "wasm32"))]
const BACKLOG: usize = 64;
/// The longest request head (line and headers) taken.
#[cfg(not(target_arch = "wasm32"))]
const MAX_HEAD: usize = 32 << 10;
/// The longest body taken.
#[cfg(not(target_arch = "wasm32"))]
const MAX_BODY: usize = 8 << 20;
/// How long a connection's thread waits for input before it checks whether the server stopped.
#[cfg(not(target_arch = "wasm32"))]
const TICK: Duration = Duration::from_millis(250);
/// Time allowed to finish a request once its first byte arrived.
#[cfg(not(target_arch = "wasm32"))]
const REQUEST: Duration = Duration::from_secs(15);

/// An HTTP server on 127.0.0.1 and a free port: requests in, answers out, by id.
#[class]
pub struct LoopbackServer {
    port: u16,
    events: async_channel::Receiver<HttpRequest>,
    replies: Replies,
    stop: Arc<AtomicBool>,
}

#[class]
impl LoopbackServer {
    /// Listens on 127.0.0.1 and a free port.
    #[cfg(target_arch = "wasm32")]
    pub fn new() -> Result<Self, String> {
        Err("a browser cannot accept connections".into())
    }

    /// Listens on 127.0.0.1 and a free port.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn new() -> Result<Self, String> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|error| error.to_string())?;
        let port = listener.local_addr().map_err(|error| error.to_string())?.port();
        let (events, received) = async_channel::bounded(BACKLOG);
        let replies = Replies::default();
        let stop = Arc::new(AtomicBool::new(false));
        let (answers, stopped) = (replies.clone(), stop.clone());
        std::thread::spawn(move || accept(&listener, &stopped, &answers, &events));
        Ok(Self { port, events: received, replies, stop })
    }

    /// The port it listens on.
    #[getter]
    pub fn port(&self) -> u16 {
        self.port
    }

    /// The next request, or none once the server stopped.
    pub async fn next(this: Instance<Self>) -> Option<HttpRequest> {
        this.with(|server| server.events.clone()).recv().await.ok()
    }

    /// Answers request `id` (once); the body is text of `content_type`. Throws if it is gone: answered, or its connection closed.
    pub fn respond(&self, id: u32, status: u16, content_type: String, body: String) -> Result<(), String> {
        let sender = locked(&self.replies).remove(&id).ok_or("The request is gone")?;
        sender.try_send(Reply { status, content_type, body }).map_err(|_| "The request is gone".to_owned())
    }
}

impl Drop for LoopbackServer {
    /// Stops listening and hangs up every connection.
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        locked(&self.replies).clear();
        // The accept thread blocks in `accept`; a connection to ourselves wakes it to see `stop`.
        #[cfg(not(target_arch = "wasm32"))]
        let _ = TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, self.port).into(), Duration::from_millis(250));
    }
}

/// Takes connections until the server stops, each on a thread of its own.
#[cfg(not(target_arch = "wasm32"))]
fn accept(listener: &TcpListener, stop: &Arc<AtomicBool>, replies: &Replies, events: &async_channel::Sender<HttpRequest>) {
    let mut next = 1u32;
    loop {
        let stream = match listener.accept() {
            Ok((stream, _)) if !stop.load(Ordering::Relaxed) => stream,
            Ok(_) => return, // the server's own wake-up
            Err(_) => {
                std::thread::sleep(Duration::from_millis(100));
                continue;
            }
        };
        let (replies, events, stop, first) = (Arc::clone(replies), events.clone(), Arc::clone(stop), next);
        // Request ids count up within a connection; each connection starts a block of them of its own.
        next = next.wrapping_add(1 << 16).max(1);
        std::thread::spawn(move || {
            let _ = serve(stream, first, &stop, &replies, &events);
        });
    }
}

/// What a request's head said, after its body was read.
#[cfg(not(target_arch = "wasm32"))]
struct Parsed {
    method: String,
    path: String,
    authorization: Option<String>,
    body: String,
    close: bool,
}

/// A connection's bytes: what was read past the last request stays for the next.
#[cfg(not(target_arch = "wasm32"))]
struct Wire {
    stream: TcpStream,
    buffer: Vec<u8>,
    stop: Arc<AtomicBool>,
}

#[cfg(not(target_arch = "wasm32"))]
impl Wire {
    /// Reads more into the buffer; `false` at the peer's end.
    fn fill(&mut self, since: &mut Option<std::time::Instant>) -> io::Result<bool> {
        let mut chunk = [0u8; 16 << 10];
        loop {
            match self.stream.read(&mut chunk) {
                Ok(0) => return Ok(false),
                Ok(count) => {
                    self.buffer.extend_from_slice(&chunk[..count]);
                    since.get_or_insert_with(std::time::Instant::now);
                    return Ok(true);
                }
                Err(error) if matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                    if self.stop.load(Ordering::Relaxed) {
                        return Err(ErrorKind::ConnectionAborted.into());
                    }
                    if since.is_some_and(|began| began.elapsed() > REQUEST) {
                        return Err(ErrorKind::TimedOut.into());
                    }
                }
                Err(error) if error.kind() == ErrorKind::Interrupted => {}
                Err(error) => return Err(error),
            }
        }
    }

    /// The next request: `Ok(None)` when the peer ended between requests; `Err(status)` for one that cannot be served.
    fn request(&mut self) -> io::Result<Result<Option<Parsed>, u16>> {
        let mut since = (!self.buffer.is_empty()).then(std::time::Instant::now);
        let head = loop {
            if let Some(at) = self.buffer.windows(4).position(|window| window == b"\r\n\r\n") {
                break at + 4;
            }
            if self.buffer.len() > MAX_HEAD {
                return Ok(Err(431));
            }
            if !self.fill(&mut since)? {
                return Ok(if self.buffer.is_empty() { Ok(None) } else { Err(400) });
            }
        };
        let Ok(text) = std::str::from_utf8(&self.buffer[..head]) else { return Ok(Err(400)) };
        let mut lines = text.split("\r\n");
        let mut start = lines.next().unwrap_or_default().split(' ');
        let (Some(method), Some(path), Some(version)) = (start.next(), start.next(), start.next()) else { return Ok(Err(400)) };
        if !version.starts_with("HTTP/1.") {
            return Ok(Err(505));
        }
        let (mut length, mut authorization, mut close) = (0usize, None, version == "HTTP/1.0");
        for line in lines.filter(|line| !line.is_empty()) {
            let Some((name, value)) = line.split_once(':') else { return Ok(Err(400)) };
            let value = value.trim();
            match name.to_ascii_lowercase().as_str() {
                "content-length" => match value.parse() {
                    Ok(parsed) => length = parsed,
                    Err(_) => return Ok(Err(400)),
                },
                "transfer-encoding" => return Ok(Err(501)),
                "authorization" => authorization = Some(value.to_owned()),
                "connection" => close = value.eq_ignore_ascii_case("close"),
                _ => {}
            }
        }
        if length > MAX_BODY {
            return Ok(Err(413));
        }
        let parsed = (method.to_owned(), path.to_owned());
        while self.buffer.len() < head + length {
            if !self.fill(&mut since)? {
                return Ok(Err(400));
            }
        }
        let Ok(body) = String::from_utf8(self.buffer[head..head + length].to_vec()) else { return Ok(Err(400)) };
        self.buffer.drain(..head + length);
        Ok(Ok(Some(Parsed { method: parsed.0, path: parsed.1, authorization, body, close })))
    }

    fn write(&mut self, status: u16, content_type: &str, body: &str, close: bool) -> io::Result<()> {
        let reason = match status {
            200 => "OK",
            202 => "Accepted",
            400 => "Bad Request",
            401 => "Unauthorized",
            404 => "Not Found",
            405 => "Method Not Allowed",
            413 => "Content Too Large",
            431 => "Request Header Fields Too Large",
            501 => "Not Implemented",
            505 => "HTTP Version Not Supported",
            _ => "Status",
        };
        let connection = if close { "close" } else { "keep-alive" };
        // One write per answer: `write!` on the socket would send each formatted piece as a segment of its own.
        let answer = format!(
            "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: {connection}\r\n\r\n{body}",
            body.len()
        );
        self.stream.write_all(answer.as_bytes())
    }
}

/// Serves one connection until either end closes: each request goes to TSX and waits for its answer.
#[cfg(not(target_arch = "wasm32"))]
fn serve(stream: TcpStream, mut id: u32, stop: &Arc<AtomicBool>, replies: &Replies, events: &async_channel::Sender<HttpRequest>) -> io::Result<()> {
    stream.set_read_timeout(Some(TICK))?;
    stream.set_write_timeout(Some(Duration::from_secs(15)))?;
    let mut wire = Wire { stream, buffer: Vec::new(), stop: Arc::clone(stop) };
    loop {
        let request = match wire.request() {
            Ok(Ok(Some(request))) => request,
            Ok(Ok(None)) => return Ok(()),
            Ok(Err(status)) => return wire.write(status, "text/plain", "", true),
            // The server stopped (its replies were dropped) or the peer failed.
            Err(error) => return Err(error),
        };
        let (answer, waiting) = async_channel::bounded(1);
        locked(replies).insert(id, answer);
        let event = HttpRequest { id, method: request.method, path: request.path, authorization: request.authorization, body: request.body };
        if events.send_blocking(event).is_err() {
            locked(replies).remove(&id);
            return Ok(());
        }
        // Dropping the server drops every waiting sender, which ends the wait.
        let Ok(reply) = waiting.recv_blocking() else { return Ok(()) };
        wire.write(reply.status, &reply.content_type, &reply.body, request.close)?;
        if request.close {
            return Ok(());
        }
        id = id.wrapping_add(1).max(1);
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;

    fn exchange(port: u16, text: &str) -> std::thread::JoinHandle<String> {
        let text = text.to_owned();
        std::thread::spawn(move || {
            let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
            stream.write_all(text.as_bytes()).unwrap();
            let mut seen = Vec::new();
            let mut chunk = [0u8; 1024];
            // One answer: its head, then as many body bytes as it announced.
            loop {
                let count = stream.read(&mut chunk).unwrap();
                seen.extend_from_slice(&chunk[..count]);
                let text = String::from_utf8_lossy(&seen).into_owned();
                if let Some((head, body)) = text.split_once("\r\n\r\n") {
                    let length = head.lines().find_map(|line| line.strip_prefix("Content-Length: ")).and_then(|value| value.parse::<usize>().ok()).unwrap_or(0);
                    if body.len() >= length || count == 0 {
                        return text;
                    }
                }
                if count == 0 {
                    return text;
                }
            }
        })
    }

    #[test]
    fn a_request_reaches_tsx_with_its_authorization_and_body_and_is_answered_by_id() {
        let server = LoopbackServer::new().unwrap();
        let client = exchange(server.port, "POST /mcp HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer abc\r\nContent-Length: 5\r\n\r\nhello");
        let request = server.events.recv_blocking().unwrap();
        assert_eq!((request.method.as_str(), request.path.as_str(), request.authorization.as_deref(), request.body.as_str()), ("POST", "/mcp", Some("Bearer abc"), "hello"));
        server.respond(request.id, 200, "application/json".into(), "{\"ok\":true}".into()).unwrap();
        let answer = client.join().unwrap();
        assert!(answer.starts_with("HTTP/1.1 200 OK\r\n") && answer.ends_with("{\"ok\":true}"), "{answer}");
        assert!(server.respond(request.id, 200, "text/plain".into(), String::new()).is_err(), "answered once");
    }

    #[test]
    fn a_connection_keeps_alive_for_the_next_request() {
        let server = LoopbackServer::new().unwrap();
        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, server.port)).unwrap();
        for word in ["one", "two"] {
            stream.write_all(format!("POST / HTTP/1.1\r\nContent-Length: {}\r\n\r\n{word}", word.len()).as_bytes()).unwrap();
            let request = server.events.recv_blocking().unwrap();
            assert_eq!(request.body, word);
            server.respond(request.id, 202, "text/plain".into(), String::new()).unwrap();
            let mut answer = [0u8; 256];
            let count = stream.read(&mut answer).unwrap();
            assert!(String::from_utf8_lossy(&answer[..count]).starts_with("HTTP/1.1 202 Accepted"));
        }
    }

    #[test]
    fn what_cannot_be_served_is_refused_without_reaching_tsx() {
        let server = LoopbackServer::new().unwrap();
        let chunked = exchange(server.port, "POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n").join().unwrap();
        assert!(chunked.starts_with("HTTP/1.1 501"), "{chunked}");
        let huge = exchange(server.port, &format!("POST / HTTP/1.1\r\nContent-Length: {}\r\n\r\n", MAX_BODY + 1)).join().unwrap();
        assert!(huge.starts_with("HTTP/1.1 413"), "{huge}");
        assert!(server.events.try_recv().is_err());
    }

    #[test]
    fn it_listens_on_loopback_only_and_a_dropped_server_frees_its_port_and_ends_waiting_connections() {
        let server = LoopbackServer::new().unwrap();
        let port = server.port;
        let listener = std::net::TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        assert!(listener.peer_addr().unwrap().ip().is_loopback());
        let waiting = exchange(port, "POST / HTTP/1.1\r\nContent-Length: 1\r\n\r\nx");
        server.events.recv_blocking().unwrap();
        drop(server);
        assert_eq!(waiting.join().unwrap(), "", "hung up without an answer");
        std::thread::sleep(Duration::from_millis(100));
        assert!(TcpListener::bind((Ipv4Addr::LOCALHOST, port)).is_ok());
    }
}
