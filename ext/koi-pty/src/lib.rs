//! Programs TSX cannot run itself, started under the app's capabilities.
//!
//! `Pty` runs one in a pseudo-terminal (openpty, ConPTY): the login shell, or
//! a granted program such as `ssh`'s sign-in prompt. `Child` runs one on pipes,
//! with output as lines. Both apply the capabilities as `process.spawn` does;
//! see `launch` for what each program is given. Mobile and web have no
//! programs to run: `available()` is false there and the constructors throw.

mod child;
#[cfg(desktop)]
mod launch;
#[cfg(desktop)]
mod osc;
#[cfg(desktop)]
mod terminal;

#[cfg(desktop)]
use std::sync::{Mutex, MutexGuard};

use nsh_core::prelude::*;

pub use child::{Child, ChildEvent};

/// The `kill` target for the process group `pid` leads (a negative pid). `None` when `pid` is no pid here: signalling
/// the wrapped negative of it would reach some other group.
#[cfg(all(unix, desktop))]
fn group_of(pid: u32) -> Option<libc::pid_t> {
    libc::pid_t::try_from(pid).ok().map(|pid| -pid)
}

/// What `koi-pty` exports to TSX.
#[native_module("koi-pty")]
fn native(registry: &mut Registry) {
    registry.class::<Pty>();
    registry.class::<Child>();
    registry.module::<HostProcess>();
}

/// Read-only information about the process hosting Koi.
#[module]
struct HostProcess;

#[module]
impl HostProcess {
    /// Whether Koi runs in NSH's unbundled AppKit development host.
    pub fn is_bare_macos_dev_host() -> bool {
        if !cfg!(target_os = "macos") {
            return false;
        }
        let Ok(executable) = std::env::current_exe() else {
            return false;
        };
        let name = executable.file_name().and_then(|name| name.to_str()).unwrap_or_default();
        name.starts_with("nsh-") && name.ends_with("-macos-host") && !executable.ancestors().any(|path| path.extension().is_some_and(|ext| ext == "app"))
    }
}

/// What the program did: printed `data`, or ended (`exited`), with its exit
/// `code` (`None` when a signal ended it).
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct PtyEvent {
    /// Output, whole characters only: a character split across reads waits
    /// for the rest.
    pub data: Option<String>,
    /// The program ended; the last event.
    pub exited: bool,
    /// Its exit status, once it ended; `None` when a signal ended it.
    pub code: Option<i32>,
}

/// A program (the user's login shell, or one granted) in a pseudo-terminal of `cols` × `rows` cells.
#[class]
pub struct Pty {
    events: async_channel::Receiver<PtyEvent>,
    #[cfg(desktop)]
    terminal: terminal::Terminal,
}

#[class]
impl Pty {
    /// Starts the user's login shell in `cwd`, `cols` × `rows` cells. Throws `ERR_ACCESS_DENIED` when the shell or
    /// `cwd` is not granted, `ERR_FEATURE_UNAVAILABLE_ON_PLATFORM` off the desktops, or the system's error.
    pub fn new(sys: System, cwd: String, cols: u16, rows: u16) -> Result<Self, JsError> {
        #[cfg(desktop)]
        if sys.os.is_desktop() {
            let (terminal, events) = terminal::Terminal::login(&sys, &cwd, cols, rows)?;
            return Ok(Self { events, terminal });
        }
        let _ = (sys, cwd, cols, rows);
        Err(unavailable("shells"))
    }

    /// Starts `program` with `args` in `cwd`, `cols` × `rows` cells. Throws as `new` does.
    pub fn spawn(sys: System, program: String, args: Vec<String>, cwd: String, cols: u16, rows: u16) -> Result<Self, JsError> {
        #[cfg(desktop)]
        if sys.os.is_desktop() {
            let (terminal, events) = terminal::Terminal::program(&sys, &program, &args, &cwd, cols, rows)?;
            return Ok(Self { events, terminal });
        }
        let _ = (sys, program, args, cwd, cols, rows);
        Err(unavailable("shells"))
    }

    /// Whether programs run in terminals here: the desktops (macOS, Windows, Linux).
    pub fn available(sys: System) -> bool {
        cfg!(desktop) && sys.os.is_desktop()
    }

    /// The next event: all the output that is ready, as one, then its exit; `null` after the exit.
    pub async fn next(this: Instance<Self>) -> Option<PtyEvent> {
        let events = this.with(|pty| pty.events.clone());
        let first = events.recv().await.ok()?;
        Some(coalesce(first, &events))
    }

    /// Types `data` into the program (keys, pastes, the terminal's answers). Throws `ERR_INPUT_FULL` (and drops
    /// `data`) when the program has not read the last 4 MiB typed.
    pub fn write(&self, data: String) -> Result<(), JsError> {
        #[cfg(desktop)]
        return self.terminal.write(data.into_bytes());
        #[cfg(not(desktop))]
        {
            let _ = data;
            Ok(())
        }
    }

    /// The folder the shell last reported it is in (OSC 7); `null` until it does, or if it never does.
    pub fn folder(&self) -> Option<String> {
        #[cfg(desktop)]
        return self.terminal.folder();
        #[cfg(not(desktop))]
        None
    }

    /// Resizes the terminal to `cols` × `rows` cells (the shell gets SIGWINCH). A size under 2 × 2, as a hidden view
    /// measures, is ignored: the program keeps the last one.
    pub fn resize(&self, cols: u16, rows: u16) {
        #[cfg(desktop)]
        self.terminal.resize(cols, rows);
        #[cfg(not(desktop))]
        let _ = (cols, rows);
    }

    /// Ends the program and what it started (SIGHUP to its process group, as closing a terminal does; terminated on Windows). Its exit follows as the last event.
    pub fn kill(&self) {
        #[cfg(desktop)]
        self.terminal.kill();
    }
}

/// What the ready events (up to about 1 MiB of output) amount to as one: their output joined, and the exit if it came.
fn coalesce(first: PtyEvent, events: &async_channel::Receiver<PtyEvent>) -> PtyEvent {
    const MOST: usize = 1024 * 1024;
    let mut event = first;
    while !event.exited && event.data.as_ref().is_none_or(|data| data.len() < MOST) {
        let Ok(next) = events.try_recv() else { break };
        if let Some(more) = next.data {
            event.data.get_or_insert_with(String::new).push_str(&more);
        }
        (event.exited, event.code) = (next.exited, next.code);
    }
    event
}

/// Locks `mutex`, ignoring poisoning: a panicked holder leaves no half-done state here.
#[cfg(desktop)]
fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// The error where nothing of `what` runs.
fn unavailable(what: &str) -> JsError {
    JsError::Error(format!("there are no {what} to run on this platform")).with_code(nsh_core::element::codes::UNAVAILABLE)
}

/// Decodes output as UTF-8 a chunk at a time: an incomplete character at the end waits in `pending`; invalid bytes become U+FFFD.
pub fn decode(pending: &mut Vec<u8>, bytes: &[u8]) -> String {
    pending.extend_from_slice(bytes);
    let mut text = String::with_capacity(pending.len());
    let mut rest = &pending[..];
    loop {
        match std::str::from_utf8(rest) {
            Ok(valid) => {
                text.push_str(valid);
                rest = &[];
                break;
            }
            Err(error) => {
                let (valid, after) = rest.split_at(error.valid_up_to());
                // Checked just now: the part before the error is UTF-8.
                text.push_str(std::str::from_utf8(valid).unwrap_or_default());
                match error.error_len() {
                    Some(bad) => {
                        text.push(char::REPLACEMENT_CHARACTER);
                        rest = &after[bad..];
                    }
                    // A character cut short: wait for the rest of it.
                    None => {
                        rest = after;
                        break;
                    }
                }
            }
        }
    }
    let keep = rest.len();
    pending.drain(..pending.len() - keep);
    text
}

#[cfg(test)]
mod tests {
    use super::{PtyEvent, coalesce, decode};

    fn output(text: &str) -> PtyEvent {
        PtyEvent { data: Some(text.into()), exited: false, code: None }
    }

    #[test]
    fn a_burst_of_output_is_one_event_and_the_exit_ends_it() {
        let (send, receive) = async_channel::unbounded();
        for text in ["b", "c"] {
            send.try_send(output(text)).unwrap();
        }
        send.try_send(PtyEvent { data: None, exited: true, code: Some(2) }).unwrap();
        // Not part of it: nothing follows an exit.
        send.try_send(output("late")).unwrap();
        let event = coalesce(output("a"), &receive);
        assert_eq!(event, PtyEvent { data: Some("abc".into()), exited: true, code: Some(2) });
        // Without a burst, the event is as it came.
        let (_send, receive) = async_channel::unbounded();
        assert_eq!(coalesce(output("a"), &receive), output("a"));
    }

    #[test]
    fn whole_characters_only() {
        let mut pending = Vec::new();
        let bytes = "a→é🐟".as_bytes();
        // Every split point: what comes out is the text, never half a character.
        for cut in 0..=bytes.len() {
            let mut text = decode(&mut pending, &bytes[..cut]);
            text.push_str(&decode(&mut pending, &bytes[cut..]));
            assert_eq!(text, "a→é🐟");
            assert!(pending.is_empty());
        }
    }

    #[test]
    fn a_fish_a_byte_at_a_time() {
        let mut pending = Vec::new();
        let out: Vec<String> = "🐟".bytes().map(|byte| decode(&mut pending, &[byte])).collect();
        assert_eq!(out, ["", "", "", "🐟"]);
    }

    #[cfg(all(desktop, unix))]
    mod programs {
        use crate::launch::testing::{events_until_exit, granting, system};
        use crate::terminal::Terminal;

        /// The user's shell's name, as `capabilities.process.execute` grants it.
        fn shell() -> String {
            let shell = portable_pty::CommandBuilder::new_default_prog().get_shell();
            std::path::Path::new(&shell).file_name().unwrap().to_string_lossy().into_owned()
        }

        #[test]
        fn runs_the_login_shell_in_a_terminal() {
            let dir = std::env::temp_dir();
            let (shell, events) = Terminal::login(&system(&granting(&[&shell()])), &dir.to_string_lossy(), 80, 24).unwrap();
            shell.resize(100, 30);
            shell.write(b"stty size; [ -t 0 ] && pwd && echo \"$TERM\"; exit 3\n".to_vec()).unwrap();
            let (output, code) = events_until_exit(&events);
            assert!(output.contains("30 100"), "{output}");
            assert!(output.contains(&*std::fs::canonicalize(&dir).unwrap().to_string_lossy()), "{output}");
            assert!(output.contains("xterm-256color"), "{output}");
            assert_eq!(code, Some(3));
        }

        #[test]
        fn kill_hangs_it_up() {
            let (shell, events) = Terminal::login(&system(&granting(&[&shell()])), "/", 80, 24).unwrap();
            shell.kill();
            let (_, code) = events_until_exit(&events);
            assert_eq!(code, None, "a signal ended it");
        }

        /// A program that never reads its input, in a terminal.
        fn deaf() -> Terminal {
            let args = ["-c".to_owned(), "sleep 60".to_owned()];
            Terminal::program(&system(&granting(&["sh"])), "sh", &args, "/", 80, 24).unwrap().0
        }

        #[test]
        fn input_a_program_does_not_read_is_refused_past_the_limit() {
            let terminal = deaf();
            let megabyte = || vec![b'x'; 1024 * 1024];
            // The terminal takes a few KiB and the writer waits on the rest, which stays counted.
            for _ in 0..4 {
                terminal.write(megabyte()).unwrap();
            }
            let refused = terminal.write(megabyte()).unwrap_err();
            assert_eq!(refused.code(), Some("ERR_INPUT_FULL"));
            // Small input is refused too while the queue is full, and the caller was never blocked.
            assert!(terminal.write(vec![b'y'; 1024 * 1024]).is_err());
        }

        #[test]
        fn a_size_a_hidden_view_reports_is_ignored() {
            let args = ["-c".to_owned(), "sleep 0.5; stty size; exit 0".to_owned()];
            let (terminal, events) = Terminal::program(&system(&granting(&["sh"])), "sh", &args, "/", 90, 20).unwrap();
            for (cols, rows) in [(0, 0), (1, 1), (1, 40), (120, 1)] {
                terminal.resize(cols, rows);
            }
            let (output, _) = events_until_exit(&events);
            assert!(output.contains("20 90"), "{output}");
        }

        #[test]
        fn kill_hangs_up_what_the_shell_started() {
            let args = ["-c".to_owned(), "sleep 300 & echo started $!; wait".to_owned()];
            let (terminal, events) = Terminal::program(&system(&granting(&["sh"])), "sh", &args, "/", 80, 24).unwrap();
            let mut output = String::new();
            let pid = loop {
                let event = events.recv_blocking().unwrap();
                output.push_str(&event.data.unwrap_or_default());
                if let Some(pid) = output.split_once("started ").and_then(|(_, rest)| rest.split_whitespace().next()).and_then(|pid| pid.parse::<i32>().ok()) {
                    break pid;
                }
            };
            terminal.kill();
            events_until_exit(&events);
            // The sleep is not the shell's child process alone: it left with the group (a zombie awaiting init does not count).
            let gone = || {
                let state =
                    std::fs::read_to_string(format!("/proc/{pid}/stat")).ok().and_then(|stat| stat.rsplit(") ").next().and_then(|rest| rest.chars().next()));
                state.is_none_or(|state| state == 'Z')
            };
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
            while !gone() && std::time::Instant::now() < deadline {
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            assert!(gone(), "process {pid} outlived its terminal");
        }

        #[test]
        fn the_reported_folder_is_kept() {
            let args = ["-c".to_owned(), r"printf '\033]7;file://host/tmp/koi%%20x\007'; sleep 0.2".to_owned()];
            let (terminal, events) = Terminal::program(&system(&granting(&["sh"])), "sh", &args, "/", 80, 24).unwrap();
            events_until_exit(&events);
            assert_eq!(terminal.folder().as_deref(), Some("/tmp/koi x"));
        }

        #[test]
        fn a_program_gets_a_utf8_locale() {
            let args = ["-c".to_owned(), "echo \"[$LANG|$LC_ALL]\"".to_owned()];
            let (_terminal, events) = Terminal::program(&system(&granting(&["sh"])), "sh", &args, "/", 80, 24).unwrap();
            let (output, _) = events_until_exit(&events);
            let locale = output.split_once('[').and_then(|(_, rest)| rest.split_once(']')).map(|(locale, _)| locale.to_owned()).unwrap();
            // Whatever the machine has, it is UTF-8 when it has any such locale.
            let utf8 = crate::launch::installed_locales().iter().any(|name| name.to_lowercase().ends_with("utf8") || name.to_lowercase().ends_with("utf-8"));
            assert!(!utf8 || locale.to_lowercase().contains("utf"), "{locale}");
        }

        #[test]
        fn a_shell_or_folder_not_granted_is_refused() {
            let refused =
                |capabilities: &str, cwd: &str| Terminal::login(&system(capabilities), cwd, 80, 24).err().and_then(|error| error.code().map(str::to_owned));
            assert_eq!(refused(r#"{ "fs": { "read": ["/"] } }"#, "/").as_deref(), Some("ERR_ACCESS_DENIED"));
            let home_only = granting(&[&shell()]).replace(r#"["/"]"#, r#"["/nonexistent-koi"]"#);
            assert_eq!(refused(&home_only, "/").as_deref(), Some("ERR_ACCESS_DENIED"));
        }

        #[test]
        fn a_program_runs_sized_in_a_terminal() {
            let sys = system(&granting(&["sh"]));
            let args = ["-c".to_owned(), "stty size; exit 4".to_owned()];
            let (_pty, events) = Terminal::program(&sys, "sh", &args, "/", 100, 30).unwrap();
            let (output, code) = events_until_exit(&events);
            assert!(output.contains("30 100"), "{output}");
            assert_eq!(code, Some(4));
            // Not granted, or its folder not: refused.
            let refused =
                |sys, program: &str, cwd: &str| Terminal::program(sys, program, &[], cwd, 80, 24).err().and_then(|error| error.code().map(str::to_owned));
            assert_eq!(refused(&sys, "cat", "/").as_deref(), Some("ERR_ACCESS_DENIED"));
            assert_eq!(refused(&system(&granting(&["sh"]).replace(r#"["/"]"#, "[]")), "sh", "/").as_deref(), Some("ERR_ACCESS_DENIED"));
        }
    }

    #[test]
    fn bytes_that_are_never_utf8_become_replacements() {
        let mut pending = Vec::new();
        assert_eq!(decode(&mut pending, b"ok\xffgo\xc3("), "ok\u{fffd}go\u{fffd}(");
        assert!(pending.is_empty());
    }
}
