//! A shell in a pseudo-terminal, which TSX cannot make: `process.spawn` gives
//! a child pipes, and a shell on pipes has no line editing, no job control
//! and no size. The user's login shell (`$SHELL -l`; on Windows PowerShell,
//! else `ComSpec`) runs in a pseudo-terminal of the desktop's (openpty,
//! ConPTY), and its output streams to TSX as text; nsh's `Terminal` draws it.
//!
//! The app's capabilities still apply, as `process.spawn` applies them: the
//! shell must be granted by `capabilities.process.execute` (its name or its
//! path), it runs in a folder `capabilities.fs.write` grants, and it gets
//! the environment a child gets (the host's `PATH`, `HOME`, language), the
//! names `capabilities.process.env` grants, and the user's own session
//! (`SHELL_ENV`: who they are, their SSH agent, Windows' profile folders),
//! which their shell needs and which nsh would otherwise give every child of
//! the app (the agents' CLIs too) once granted there. iOS, Android and the
//! web have no shells to run: `Pty.available()` is false there, and `new Pty`
//! throws.

use nsh_core::prelude::*;

/// What `koi-pty` exports to TSX.
#[native_module("koi-pty")]
fn native(registry: &mut Registry) {
    registry.class::<Pty>();
}

/// What the shell did: printed `data`, or ended (`exited`), with its exit
/// `code` (`None` when a signal ended it).
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct PtyEvent {
    /// Output, whole characters only: a character split across reads waits
    /// for the rest.
    pub data: Option<String>,
    /// The shell ended; the last event.
    pub exited: bool,
    /// Its exit status, once it ended; `None` when a signal ended it.
    pub code: Option<i32>,
}

/// The user's login shell in a pseudo-terminal of `cols` × `rows` cells.
#[class]
pub struct Pty {
    events: async_channel::Receiver<PtyEvent>,
    #[cfg(desktop)]
    shell: desktop::Shell,
}

#[class]
impl Pty {
    /// Starts the user's login shell in `cwd`, `cols` × `rows` cells. Throws
    /// `ERR_ACCESS_DENIED` when the shell or `cwd` is not granted,
    /// `ERR_FEATURE_UNAVAILABLE_ON_PLATFORM` off the desktops, or the system's
    /// error when the shell does not start.
    #[cfg(desktop)]
    pub fn new(sys: System, cwd: String, cols: u16, rows: u16) -> Result<Self, JsError> {
        if !sys.os.is_desktop() {
            return Err(unavailable());
        }
        let (shell, events) = desktop::Shell::start(&sys, &cwd, cols, rows)?;
        Ok(Self { events, shell })
    }

    /// Starts nothing: there are no shells to run here.
    #[cfg(not(desktop))]
    pub fn new(_cwd: String, _cols: u16, _rows: u16) -> Result<Self, JsError> {
        Err(unavailable())
    }

    /// Whether shells run here: the desktops (macOS, Windows, Linux).
    pub fn available(sys: System) -> bool {
        cfg!(desktop) && sys.os.is_desktop()
    }

    /// The next event: output, then its exit; `null` after the exit.
    pub async fn next(this: Instance<Self>) -> Option<PtyEvent> {
        this.with(|pty| pty.events.clone()).recv().await.ok()
    }

    /// Types `data` into the shell (keys, pastes, the terminal's answers).
    pub fn write(&self, data: String) {
        #[cfg(desktop)]
        self.shell.write(data.into_bytes());
        #[cfg(not(desktop))]
        let _ = data;
    }

    /// Resizes the terminal to `cols` × `rows` cells (the shell gets SIGWINCH).
    pub fn resize(&self, cols: u16, rows: u16) {
        #[cfg(desktop)]
        self.shell.resize(cols, rows);
        #[cfg(not(desktop))]
        let _ = (cols, rows);
    }

    /// Ends the shell (SIGHUP, as closing a terminal does; on Windows it is
    /// terminated). Its exit follows as the last event.
    pub fn kill(&self) {
        #[cfg(desktop)]
        self.shell.kill();
    }

    /// The shell's process id, while it runs.
    #[getter]
    pub fn pid(&self) -> Option<u32> {
        #[cfg(desktop)]
        return self.shell.pid;
        #[cfg(not(desktop))]
        None
    }
}

fn unavailable() -> JsError {
    JsError::Error("there are no shells to run on this platform".into()).with_code(nsh_core::element::codes::UNAVAILABLE)
}

/// Decodes output as UTF-8 a chunk at a time: an incomplete character at the
/// end of `bytes` stays in `pending` for the next chunk, and bytes that can
/// never be UTF-8 become U+FFFD.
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

#[cfg(desktop)]
mod desktop {
    use std::io::{Read, Write};
    use std::path::Path;
    use std::sync::mpsc;
    use std::sync::{Arc, Mutex};
    use std::thread;
    use std::time::Duration;

    use nsh_core::prelude::*;
    use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};

    use super::{PtyEvent, decode};

    /// The variables every child gets from the host, as `process.spawn`'s do
    /// (with `LC_*`); the rest need `capabilities.process.env`.
    const CHILD_ENV: &[&str] = &["PATH", "HOME", "USERPROFILE", "SystemRoot", "TEMP", "TMP", "TMPDIR", "LANG"];

    /// What the user's interactive shell gets of their session besides: who
    /// they are, their login shell, their SSH agent (git over SSH, `ssh`),
    /// and on Windows the profile's folders and what finds programs. Only
    /// the terminal's shell gets them, not every child, as
    /// `capabilities.process.env` would give them.
    const SHELL_ENV: &[&str] = &[
        "USER",
        "LOGNAME",
        "SHELL",
        "SSH_AUTH_SOCK",
        "USERNAME",
        "ComSpec",
        "PATHEXT",
        "APPDATA",
        "LOCALAPPDATA",
        "ProgramData",
        "ProgramFiles",
        "SystemDrive",
        "windir",
        "HOMEDRIVE",
        "HOMEPATH",
        "PSModulePath",
    ];

    /// Chunks of output waiting for the engine (at most 16 KiB each) before the shell is made to wait.
    const BACKLOG: usize = 64;

    /// A running shell: its terminal, its input and how to end it.
    pub struct Shell {
        master: Arc<Mutex<Option<Box<dyn MasterPty + Send>>>>,
        input: mpsc::Sender<Vec<u8>>,
        killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
        pub pid: Option<u32>,
    }

    impl Shell {
        pub fn start(sys: &System, cwd: &str, cols: u16, rows: u16) -> Result<(Self, async_channel::Receiver<PtyEvent>), JsError> {
            // A child may write where it runs: its folder needs a write grant.
            let cwd = sys
                .access
                .authorize_file_with_paths(Path::new(cwd), &sys.data_dir.clone().unwrap_or_default(), &sys.paths, true)
                .map_err(|_| JsError::access_denied(format!("`{cwd}` is not granted by capabilities.fs.write"), "fs", cwd))?;
            if !cwd.is_dir() {
                return Err(JsError::Error(format!("`{}` is not a folder", cwd.display())).with_code("ENOTDIR"));
            }
            let mut command = command(sys)?;
            command.cwd(&cwd);
            let pair = native_pty_system().openpty(size(cols, rows)).map_err(failed)?;
            let mut child = pair.slave.spawn_command(command).map_err(failed)?;
            // The shell holds the terminal's other end now; ours would keep
            // its output open after it exits.
            drop(pair.slave);
            let mut reader = pair.master.try_clone_reader().map_err(failed)?;
            let mut writer = pair.master.take_writer().map_err(failed)?;
            let killer = child.clone_killer();
            let pid = child.process_id();
            let master = Arc::new(Mutex::new(Some(pair.master)));
            let (events, received) = async_channel::bounded(BACKLOG);

            // Output, as whole characters, until the terminal closes.
            let (read_all, all_read) = mpsc::channel::<()>();
            let output = events.clone();
            thread::spawn(move || {
                let (mut buffer, mut pending) = (vec![0u8; 16 * 1024], Vec::new());
                while let Ok(read @ 1..) = reader.read(&mut buffer) {
                    let data = decode(&mut pending, &buffer[..read]);
                    if !data.is_empty() && output.send_blocking(PtyEvent { data: Some(data), exited: false, code: None }).is_err() {
                        break;
                    }
                }
                drop(read_all);
            });

            // Input on a thread of its own: a shell that stops reading fills
            // the terminal's buffer, and a write then waits.
            let (input, inbox) = mpsc::channel::<Vec<u8>>();
            thread::spawn(move || {
                for bytes in inbox {
                    if writer.write_all(&bytes).and_then(|_| writer.flush()).is_err() {
                        break;
                    }
                }
            });

            // The exit, after the output: what it printed last arrives first.
            let terminal = master.clone();
            thread::spawn(move || {
                let status = child.wait();
                let _ = all_read.recv_timeout(Duration::from_millis(100));
                // Closing the terminal ends the reader where a program the
                // shell left behind still holds it open (and lets ConPTY
                // flush).
                drop(terminal.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).take());
                let _ = all_read.recv_timeout(Duration::from_millis(250));
                let code = match status {
                    Ok(status) if status.signal().is_none() => Some(status.exit_code() as i32),
                    _ => None,
                };
                let _ = events.send_blocking(PtyEvent { data: None, exited: true, code });
                events.close();
            });

            Ok((Self { master, input, killer: Mutex::new(killer), pid }, received))
        }

        pub fn write(&self, bytes: Vec<u8>) {
            let _ = self.input.send(bytes);
        }

        pub fn resize(&self, cols: u16, rows: u16) {
            if let Some(master) = self.master.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).as_ref() {
                let _ = master.resize(size(cols, rows));
            }
        }

        pub fn kill(&self) {
            let _ = self.killer.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).kill();
        }
    }

    impl Drop for Shell {
        /// A shell nobody reads goes with its `Pty`.
        fn drop(&mut self) {
            if self.master.lock().is_ok_and(|master| master.is_some()) {
                self.kill();
            }
        }
    }

    fn size(cols: u16, rows: u16) -> PtySize {
        PtySize { cols: cols.max(1), rows: rows.max(1), pixel_width: 0, pixel_height: 0 }
    }

    fn failed(error: impl std::fmt::Display) -> JsError {
        JsError::Error(error.to_string())
    }

    /// The user's login shell, with the environment a child gets, once the
    /// app's capabilities grant it.
    fn command(sys: &System) -> Result<CommandBuilder, JsError> {
        let mut command = shell();
        command.env_clear();
        for (name, value) in std::env::vars_os() {
            let Some(text) = name.to_str() else { continue };
            let inherited =
                CHILD_ENV.iter().chain(SHELL_ENV).any(|known| same_name(known, text)) || text.get(..3).is_some_and(|prefix| same_name(prefix, "LC_"));
            if inherited || sys.access.allows_env(text) {
                command.env(&name, value);
            }
        }
        // What the terminal is, for the programs that color their output.
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        command.env("TERM_PROGRAM", "Koi");
        let program = program(&command);
        let name = Path::new(&program).file_stem().and_then(|stem| stem.to_str()).unwrap_or_default();
        if !sys.access.allows_process(&program) && !sys.access.allows_process(name) {
            return Err(JsError::access_denied(
                format!("the shell `{program}` is not granted by capabilities.process.execute (add `{name}`)"),
                "process",
                program,
            ));
        }
        Ok(command)
    }

    fn same_name(a: &str, b: &str) -> bool {
        if cfg!(windows) { a.eq_ignore_ascii_case(b) } else { a == b }
    }

    /// `$SHELL`, else the password database's, as a login shell (`-zsh`).
    #[cfg(unix)]
    fn shell() -> CommandBuilder {
        let mut command = CommandBuilder::new_default_prog();
        if let Some(shell) = std::env::var_os("SHELL") {
            command.env("SHELL", shell);
        }
        command
    }

    /// PowerShell (7, else Windows PowerShell), else `ComSpec`'s `cmd.exe`.
    #[cfg(windows)]
    fn shell() -> CommandBuilder {
        let path = std::env::var_os("PATH").unwrap_or_default();
        let found = ["pwsh.exe", "powershell.exe"].iter().find_map(|exe| std::env::split_paths(&path).map(|dir| dir.join(exe)).find(|file| file.is_file()));
        match found {
            Some(powershell) => {
                let mut command = CommandBuilder::new(powershell);
                command.arg("-NoLogo");
                command
            }
            None => CommandBuilder::new(std::env::var_os("ComSpec").unwrap_or_else(|| "cmd.exe".into())),
        }
    }

    /// The program `command` runs: the login shell's path, or the first argument.
    fn program(command: &CommandBuilder) -> String {
        #[cfg(unix)]
        if command.is_default_prog() {
            return command.get_shell();
        }
        command.get_argv().first().map(|program| program.to_string_lossy().into_owned()).unwrap_or_default()
    }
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
    mod shell {
        use std::sync::Arc;
        use std::time::{Duration, Instant};

        use nsh_core::access::{Access, Capabilities};
        use nsh_core::platform::Os;
        use nsh_core::prelude::*;

        use super::super::{PtyEvent, desktop::Shell};

        /// A desktop's VM whose app declares `capabilities`.
        fn system(capabilities: &str) -> System {
            let declared = Capabilities::from_json(&capabilities.parse().unwrap()).unwrap();
            let access = Access { declared, granted: None };
            System::new(Arc::new(access), None, Default::default(), Default::default()).with_os(Os::Linux)
        }

        /// The user's shell's name, as `capabilities.process.execute` grants it.
        fn granted() -> String {
            let shell = portable_pty::CommandBuilder::new_default_prog().get_shell();
            let name = std::path::Path::new(&shell).file_name().unwrap().to_string_lossy().into_owned();
            format!(r#"{{ "process": {{ "execute": ["{name}"] }}, "fs": {{ "write": ["/"] }} }}"#)
        }

        fn events_until_exit(events: &async_channel::Receiver<PtyEvent>) -> (String, Option<i32>) {
            let (mut output, deadline) = (String::new(), Instant::now() + Duration::from_secs(20));
            while Instant::now() < deadline {
                match events.try_recv() {
                    Ok(PtyEvent { exited: true, code, .. }) => return (output, code),
                    Ok(PtyEvent { data, .. }) => output.push_str(&data.unwrap_or_default()),
                    Err(async_channel::TryRecvError::Empty) => std::thread::sleep(Duration::from_millis(10)),
                    Err(async_channel::TryRecvError::Closed) => break,
                }
            }
            panic!("the shell did not exit: {output}");
        }

        #[test]
        fn runs_the_login_shell_in_a_terminal() {
            let dir = std::env::temp_dir();
            let (shell, events) = Shell::start(&system(&granted()), &dir.to_string_lossy(), 80, 24).unwrap();
            shell.resize(100, 30);
            // A terminal of its own, sized; its folder; then its exit status.
            shell.write(b"stty size; [ -t 0 ] && pwd && echo \"$TERM\"; exit 3\n".to_vec());
            let (output, code) = events_until_exit(&events);
            assert!(output.contains("30 100"), "{output}");
            assert!(output.contains(&*std::fs::canonicalize(&dir).unwrap().to_string_lossy()), "{output}");
            assert!(output.contains("xterm-256color"), "{output}");
            assert_eq!(code, Some(3));
        }

        #[test]
        fn kill_hangs_it_up() {
            let (shell, events) = Shell::start(&system(&granted()), "/", 80, 24).unwrap();
            shell.kill();
            let (_, code) = events_until_exit(&events);
            assert_eq!(code, None, "a signal ended it");
        }

        #[test]
        fn a_shell_or_folder_not_granted_is_refused() {
            let refused =
                |capabilities: &str, cwd: &str| Shell::start(&system(capabilities), cwd, 80, 24).err().and_then(|error| error.code().map(str::to_owned));
            assert_eq!(refused(r#"{ "fs": { "write": ["/"] } }"#, "/").as_deref(), Some("ERR_ACCESS_DENIED"));
            let home_only = granted().replace(r#"["/"]"#, r#"["/nonexistent-koi"]"#);
            assert_eq!(refused(&home_only, "/").as_deref(), Some("ERR_ACCESS_DENIED"));
        }
    }

    #[test]
    fn bytes_that_are_never_utf8_become_replacements() {
        let mut pending = Vec::new();
        assert_eq!(decode(&mut pending, b"ok\xffgo\xc3("), "ok\u{fffd}go\u{fffd}(");
        assert!(pending.is_empty());
    }
}
