//! A program in a pseudo-terminal: its output streams as text, its input and size are calls.

use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use nsh_core::prelude::*;
use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};

use crate::launch::{self, failed};
use crate::osc::WorkingFolder;
use crate::{PtyEvent, decode, locked};

/// Output chunks (up to `READ` bytes each) waiting for the engine before the program waits.
const BACKLOG: usize = 64;

/// The status as the `i32` JS gets. Windows statuses such as `0xC0000005` do not fit; they read as the negative they are
/// as a signed value, the way `GetExitCodeProcess` is usually shown.
fn exit_status(code: u32) -> i32 {
    i32::from_ne_bytes(code.to_ne_bytes())
}

/// One read of the program's output: big enough that a burst (`cat` of a log) is few events.
const READ: usize = 64 * 1024;

/// Input accepted and not yet written to the program. A program that stops reading (a stopped job, a hung ssh)
/// must not make a paste pile up in memory without end.
const INPUT_LIMIT: usize = 4 * 1024 * 1024;

/// The smallest size a program is told: a hidden or collapsed view measures 0 or 1 cells, and a program redrawn
/// at that size reflows its screen into the scrollback for good.
///
/// The TSX terminal panel applies the same floor before it asks for a resize: `minimum` in `src/panels/terminal.tsx`
/// (`{ cols: 2, rows: 2 }`). Change them together.
const MIN_COLS: u16 = 2;
const MIN_ROWS: u16 = 2;

/// Input waiting for the writer thread, bounded by bytes. Never blocks the caller: past the limit it refuses.
struct Input {
    queue: mpsc::Sender<Vec<u8>>,
    pending: Arc<AtomicUsize>,
    limit: usize,
}

impl Input {
    /// A queue and what the writer thread takes from it, calling `taken` with each chunk's size once it is written.
    fn new(limit: usize) -> (Self, mpsc::Receiver<Vec<u8>>, Arc<AtomicUsize>) {
        let (queue, inbox) = mpsc::channel();
        let pending = Arc::new(AtomicUsize::new(0));
        (Self { queue, pending: pending.clone(), limit }, inbox, pending)
    }

    /// Queues `bytes`; `false` when that would pass the limit (nothing of it is queued) or the writer is gone.
    fn push(&self, bytes: Vec<u8>) -> bool {
        let size = bytes.len();
        // Only `push` adds and the writer subtracts, so a racing writer only makes room.
        if self.pending.load(Ordering::Acquire).saturating_add(size) > self.limit {
            return false;
        }
        self.pending.fetch_add(size, Ordering::AcqRel);
        if self.queue.send(bytes).is_err() {
            self.pending.fetch_sub(size, Ordering::AcqRel);
            return false;
        }
        true
    }
}

/// A running program: its terminal, its input and how to end it.
pub struct Terminal {
    master: Arc<Mutex<Option<Box<dyn MasterPty + Send>>>>,
    input: Input,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    /// The program's process id, while it runs: it leads the session the terminal made for it.
    pid: Option<u32>,
    exited: Arc<AtomicBool>,
    folder: Arc<Mutex<Option<String>>>,
}

impl Terminal {
    /// The user's login shell in `cwd`, with their session in its environment.
    pub fn login(sys: &System, cwd: &str, cols: u16, rows: u16) -> Result<(Self, async_channel::Receiver<PtyEvent>), JsError> {
        let command = shell();
        let program = program(&command);
        launch::grant_program(sys, &program)?;
        Self::start(sys, command, true, cwd, cols, rows)
    }

    /// `program` with `args`, granted as `process.spawn` grants it; the user's session only if it is `ssh`.
    pub fn program(
        sys: &System,
        program: &str,
        args: &[String],
        cwd: &str,
        cols: u16,
        rows: u16,
    ) -> Result<(Self, async_channel::Receiver<PtyEvent>), JsError> {
        launch::grant_program(sys, program)?;
        let mut command = CommandBuilder::new(program);
        command.args(args);
        Self::start(sys, command, launch::is_ssh(program), cwd, cols, rows)
    }

    fn start(
        sys: &System,
        mut command: CommandBuilder,
        session: bool,
        cwd: &str,
        cols: u16,
        rows: u16,
    ) -> Result<(Self, async_channel::Receiver<PtyEvent>), JsError> {
        let cwd: PathBuf = launch::grant_folder(sys, cwd)?;
        command.cwd(&cwd);
        command.env_clear();
        let mut environment = launch::environment(session, std::env::vars_os(), launch::session_environment);
        // A GUI launch (macOS's) may have no locale, and a program in a non-UTF-8 one garbles what it prints.
        #[cfg(unix)]
        launch::ensure_utf8(&mut environment, launch::installed_locales);
        for (name, value) in environment {
            command.env(name, value);
        }
        // portable-pty sets SHELL to the user's login shell regardless of env_clear; other programs get the standard one.
        #[cfg(unix)]
        if !session {
            command.env("SHELL", "/bin/sh");
        }
        command.env("TERM", "xterm-256color");

        command.env("COLORTERM", "truecolor");
        command.env("TERM_PROGRAM", "Koi");
        let pair = native_pty_system().openpty(size(cols, rows)).map_err(failed)?;
        let mut child = pair.slave.spawn_command(command).map_err(failed)?;
        // Our copy of the slave would keep the output open after the program exits.
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(failed)?;
        let mut writer = pair.master.take_writer().map_err(failed)?;
        let killer = child.clone_killer();
        let pid = child.process_id();
        let master = Arc::new(Mutex::new(Some(pair.master)));
        let (events, received) = async_channel::bounded(BACKLOG);

        let (read_all, all_read) = mpsc::channel::<()>();
        let output = events.clone();
        let folder = Arc::new(Mutex::new(None));
        let reported = folder.clone();
        thread::spawn(move || {
            let (mut buffer, mut pending, mut tracker) = (vec![0u8; READ], Vec::new(), WorkingFolder::default());
            while let Ok(read @ 1..) = reader.read(&mut buffer) {
                if let Some(path) = tracker.scan(&buffer[..read]) {
                    *locked(&reported) = Some(path);
                }
                let data = decode(&mut pending, &buffer[..read]);
                if !data.is_empty() && output.send_blocking(PtyEvent { data: Some(data), exited: false, code: None }).is_err() {
                    break;
                }
            }
            drop(read_all);
        });

        // Input on its own thread: a program that stops reading would otherwise block the caller.
        let (input, inbox, pending) = Input::new(INPUT_LIMIT);
        thread::spawn(move || {
            for bytes in inbox {
                if writer.write_all(&bytes).and_then(|_| writer.flush()).is_err() {
                    break;
                }
                pending.fetch_sub(bytes.len(), Ordering::AcqRel);
            }
        });

        // The exit, after the output. Closing the terminal ends the reader even when a leftover program still holds it.
        let terminal = master.clone();
        let exited = Arc::new(AtomicBool::new(false));
        let ended = exited.clone();
        thread::spawn(move || {
            let status = child.wait();
            // Its pid may be anyone's from here on.
            ended.store(true, Ordering::Release);
            let _ = all_read.recv_timeout(Duration::from_millis(100));
            drop(locked(&terminal).take());
            let _ = all_read.recv_timeout(Duration::from_millis(250));
            let code = match status {
                Ok(status) if status.signal().is_none() => Some(exit_status(status.exit_code())),
                _ => None,
            };
            let _ = events.send_blocking(PtyEvent { data: None, exited: true, code });
            events.close();
        });

        Ok((Self { master, input, killer: Mutex::new(killer), pid, exited, folder }, received))
    }

    /// Queues `bytes` for the program; an error when it has not read what was queued before (see `INPUT_LIMIT`), and these are dropped.
    pub fn write(&self, bytes: Vec<u8>) -> Result<(), JsError> {
        if self.input.push(bytes) {
            return Ok(());
        }
        Err(JsError::Error("the program is not reading its input: it was dropped".into()).with_code("ERR_INPUT_FULL"))
    }

    /// Resizes the terminal, unless the size is one a hidden view reports: the program keeps the last good one.
    pub fn resize(&self, cols: u16, rows: u16) {
        if cols < MIN_COLS || rows < MIN_ROWS {
            return;
        }
        if let Some(master) = locked(&self.master).as_ref() {
            let _ = master.resize(size(cols, rows));
        }
    }

    /// The folder the shell last reported with OSC 7, if it ever did.
    pub fn folder(&self) -> Option<String> {
        locked(&self.folder).clone()
    }

    /// Hangs up the program's whole session, as closing a terminal window does, so what it started goes too.
    pub fn kill(&self) {
        #[cfg(unix)]
        if let Some(group) = self.pid.filter(|_| !self.exited.load(Ordering::Acquire)).and_then(crate::group_of) {
            // SAFETY: `kill` takes numbers only; the child called `setsid`, so its pid leads a group of its own.
            unsafe {
                libc::kill(group, libc::SIGHUP);
            }
        }
        let _ = locked(&self.killer).kill();
    }
}

impl Drop for Terminal {
    /// A program nobody reads goes with its `Pty`.
    fn drop(&mut self) {
        if self.master.lock().is_ok_and(|master| master.is_some()) {
            self.kill();
        }
    }
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.max(1), rows: rows.max(1), pixel_width: 0, pixel_height: 0 }
}

/// `$SHELL`, else the password database's, as a login shell.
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
