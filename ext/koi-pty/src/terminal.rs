//! A program in a pseudo-terminal of the desktop's (openpty, ConPTY): its
//! output streams as text, its input and size are calls.

use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use nsh_core::prelude::*;
use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};

use crate::launch::{self, failed};
use crate::{PtyEvent, decode};

/// Chunks of output waiting for the engine (at most 16 KiB each) before the program is made to wait.
const BACKLOG: usize = 64;

/// A running program: its terminal, its input and how to end it.
pub struct Terminal {
    master: Arc<Mutex<Option<Box<dyn MasterPty + Send>>>>,
    input: mpsc::Sender<Vec<u8>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    pub pid: Option<u32>,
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
    pub fn program(sys: &System, program: &str, args: &[String], cwd: &str, cols: u16, rows: u16) -> Result<(Self, async_channel::Receiver<PtyEvent>), JsError> {
        launch::grant_program(sys, program)?;
        let mut command = CommandBuilder::new(program);
        command.args(args);
        Self::start(sys, command, launch::is_ssh(program), cwd, cols, rows)
    }

    fn start(sys: &System, mut command: CommandBuilder, session: bool, cwd: &str, cols: u16, rows: u16) -> Result<(Self, async_channel::Receiver<PtyEvent>), JsError> {
        let cwd: PathBuf = launch::grant_folder(sys, cwd)?;
        command.cwd(&cwd);
        // What a child gets, and the user's session for the login shell and `ssh`.
        command.env_clear();
        for (name, value) in launch::environment(sys, session, std::env::vars_os()) {
            command.env(name, value);
        }
        // portable-pty hands every program the user's login shell as SHELL, whatever it was cleared of: a program
        // that is not the shell or `ssh` gets the standard one instead.
        #[cfg(unix)]
        if !session {
            command.env("SHELL", "/bin/sh");
        }
        // What the terminal is, for the programs that color their output.
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        command.env("TERM_PROGRAM", "Koi");
        let pair = native_pty_system().openpty(size(cols, rows)).map_err(failed)?;
        let mut child = pair.slave.spawn_command(command).map_err(failed)?;
        // The program holds the terminal's other end now; ours would keep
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

        // Input on a thread of its own: a program that stops reading fills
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
            // program left behind still holds it open (and lets ConPTY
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
