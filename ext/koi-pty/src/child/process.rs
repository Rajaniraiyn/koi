//! A running child: its threads, its process group and how it is ended.

use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::Duration;

use nsh_core::prelude::*;

use super::ChildEvent;
use super::lines::{Pulse, Stream, read_lines};
use crate::launch::{self, failed};
use crate::locked;

/// Events (each a read's lines) waiting for the engine before the readers wait.
const BACKLOG: usize = 64;
/// How long the pipes may stay quiet after the child ended before leftovers that hold them open are ignored.
const LEFTOVER: Duration = Duration::from_millis(200);
/// How long a child asked to end may take before it is killed.
const GRACE: Duration = Duration::from_millis(250);

/// A running child: its input, its process group and whether it ended.
pub struct Process {
    input: Mutex<Option<mpsc::Sender<Vec<u8>>>>,
    pid: u32,
    exited: Arc<AtomicBool>,
}

impl Process {
    pub fn start(sys: &System, program: &str, args: &[String], cwd: &str) -> Result<(Self, async_channel::Receiver<ChildEvent>), JsError> {
        launch::grant_program(sys, program)?;
        let cwd = launch::grant_folder(sys, cwd)?;
        // `Command` adds only `.exe` to a bare name: npm's `claude.cmd` would read as missing.
        #[cfg(windows)]
        let mut command = Command::new(launch::resolve(program, std::env::var_os("PATH").as_deref(), std::env::var_os("PATHEXT").as_deref()));
        #[cfg(not(windows))]
        let mut command = Command::new(program);
        command.args(args).current_dir(cwd).env_clear();
        command.envs(launch::environment(launch::is_ssh(program), std::env::vars_os(), launch::session_environment));
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        isolate(&mut command);
        let mut child = command.spawn().map_err(failed)?;
        let pid = child.id();
        let (Some(mut stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
            return Err(failed("the child's pipes are missing"));
        };
        let exited = Arc::new(AtomicBool::new(false));
        let (events, received) = async_channel::bounded(BACKLOG);

        // Input on its own thread, from an unbounded queue: a child that stops reading stalls this thread, not the engine.
        let (input, inbox) = mpsc::channel::<Vec<u8>>();
        thread::spawn(move || {
            for bytes in inbox {
                if stdin.write_all(&bytes).is_err() {
                    break;
                }
            }
        });

        let (pulse, (finished, all_finished)) = (Arc::new(Pulse::default()), mpsc::channel::<()>());
        for (stream, source) in [(Stream::Stdout, Box::new(stdout) as Box<dyn Read + Send>), (Stream::Stderr, Box::new(stderr))] {
            let (events, pulse, finished, exited) = (events.clone(), pulse.clone(), finished.clone(), exited.clone());
            thread::spawn(move || {
                if let Err(error) = read_lines(source, stream, &events, &pulse) {
                    let _ = events.send_blocking(ChildEvent { error: Some(error), ..Default::default() });
                    // What it printed has no end: stop it, as `kill` does.
                    terminate(pid, &exited);
                }
                drop(finished);
            });
        }
        drop(finished);

        // The exit, after the output: what it printed last arrives first.
        let ended = exited.clone();
        thread::spawn(move || {
            let status = child.wait();
            ended.store(true, Relaxed);
            // Until both pipes end, or stay quiet: a program it left behind may hold them open for good.
            let mut seen = pulse.reads.load(Relaxed);
            while let Err(mpsc::RecvTimeoutError::Timeout) = all_finished.recv_timeout(LEFTOVER) {
                let now = pulse.reads.load(Relaxed);
                if now == seen && pulse.sending.load(Relaxed) == 0 {
                    break;
                }
                seen = now;
            }
            let code = status.ok().and_then(|status| status.code());
            let _ = events.send_blocking(ChildEvent { exited: true, code, ..Default::default() });
            events.close();
        });

        Ok((Self { input: Mutex::new(Some(input)), pid, exited }, received))
    }

    pub fn write(&self, bytes: Vec<u8>) {
        if let Some(input) = locked(&self.input).as_ref() {
            let _ = input.send(bytes);
        }
    }

    pub fn end(&self) {
        locked(&self.input).take();
    }

    pub fn kill(&self) {
        terminate(self.pid, &self.exited);
    }
}

impl Drop for Process {
    /// A child nobody reads goes with its `Child`.
    fn drop(&mut self) {
        self.kill();
    }
}

/// Ends the child's process group: asked to, then killed after the grace. The kill does not wait on the child itself:
/// it may exit on the request while what it started (a server it spawned, a daemon) ignores it and stays.
fn terminate(pid: u32, exited: &Arc<AtomicBool>) {
    if exited.load(Relaxed) {
        return;
    }
    signal(pid, false);
    thread::spawn(move || {
        thread::sleep(GRACE);
        // Windows' `taskkill /T /F` already ended the whole tree at once.
        if cfg!(unix) {
            signal(pid, true);
        }
    });
}

/// Its own process group, so that ending it ends what it started.
#[cfg(unix)]
fn isolate(command: &mut Command) {
    std::os::unix::process::CommandExt::process_group(command, 0);
}

/// No console window of its own: Koi is a GUI process with no console, so a console program it starts would open one.
/// The child's hidden console is inherited by what it starts (a shell, git, node), so none of them flashes one either.
#[cfg(windows)]
fn isolate(command: &mut Command) {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    std::os::windows::process::CommandExt::creation_flags(command, CREATE_NO_WINDOW);
}

/// Sends SIGTERM (SIGKILL when `force`) to the process group `pid` leads.
#[cfg(unix)]
fn signal(pid: u32, force: bool) {
    let signal = if force { libc::SIGKILL } else { libc::SIGTERM };
    let Some(group) = crate::group_of(pid) else { return };
    // SAFETY: `kill` takes numbers only; a negative pid is the group `pid` leads, which the child's own spawn made.
    unsafe {
        libc::kill(group, signal);
    }
}

/// Windows has no signals: `taskkill` ends the tree at once, so `force` makes no difference.
#[cfg(windows)]
fn signal(pid: u32, _force: bool) {
    // Without a console of its own, as every child Koi starts: a stopped turn or a closed probe (the slash commands'
    // listing) would otherwise flash a console window.
    let mut command = Command::new("taskkill");
    command.args(["/PID", &pid.to_string(), "/T", "/F"]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    isolate(&mut command);
    // Not waited on here: ending a tree takes taskkill a while, and the caller (a stop, a closed probe) must not stall
    // on it. A thread reaps it.
    if let Ok(mut child) = command.spawn() {
        thread::spawn(move || {
            let _ = child.wait();
        });
    }
}
