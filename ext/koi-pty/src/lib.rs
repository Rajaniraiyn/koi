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
mod terminal;

use std::sync::{Mutex, MutexGuard};

use nsh_core::prelude::*;

pub use child::{Child, ChildEvent};

/// What `koi-pty` exports to TSX.
#[native_module("koi-pty")]
fn native(registry: &mut Registry) {
    registry.class::<Pty>();
    registry.class::<Child>();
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

    /// The next event: output, then its exit; `null` after the exit.
    pub async fn next(this: Instance<Self>) -> Option<PtyEvent> {
        this.with(|pty| pty.events.clone()).recv().await.ok()
    }

    /// Types `data` into the program (keys, pastes, the terminal's answers).
    pub fn write(&self, data: String) {
        #[cfg(desktop)]
        self.terminal.write(data.into_bytes());
        #[cfg(not(desktop))]
        let _ = data;
    }

    /// Resizes the terminal to `cols` × `rows` cells (the shell gets SIGWINCH).
    pub fn resize(&self, cols: u16, rows: u16) {
        #[cfg(desktop)]
        self.terminal.resize(cols, rows);
        #[cfg(not(desktop))]
        let _ = (cols, rows);
    }

    /// Ends the program (SIGHUP, as closing a terminal does; terminated on Windows). Its exit follows as the last event.
    pub fn kill(&self) {
        #[cfg(desktop)]
        self.terminal.kill();
    }
}

/// Locks `mutex`, ignoring poisoning: a panicked holder leaves no half-done state here.
fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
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
    use super::decode;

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
            shell.write(b"stty size; [ -t 0 ] && pwd && echo \"$TERM\"; exit 3\n".to_vec());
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

        #[test]
        fn a_shell_or_folder_not_granted_is_refused() {
            let refused =
                |capabilities: &str, cwd: &str| Terminal::login(&system(capabilities), cwd, 80, 24).err().and_then(|error| error.code().map(str::to_owned));
            assert_eq!(refused(r#"{ "fs": { "write": ["/"] } }"#, "/").as_deref(), Some("ERR_ACCESS_DENIED"));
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
