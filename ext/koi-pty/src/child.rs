//! A program on pipes, not a terminal: `ssh`'s connections. Output arrives as
//! lines and input is queued without a limit. Blocking I/O runs on threads, and
//! the channel to the engine is bounded, so a slow engine stalls the program
//! instead of filling memory.

use nsh_core::prelude::*;

/// A longer line ends the child with an error, so a program that never prints `\n` cannot fill memory.
#[cfg(desktop)]
pub const MAX_LINE: usize = 32 * 1024 * 1024;

/// What the child did: printed `stdout` and `stderr` lines, or ended.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct ChildEvent {
    /// Complete lines of its standard output (split on `\n`, a trailing `\r` dropped; the last line, if it has no `\n`, when the output ends).
    pub stdout: Vec<String>,
    /// Complete lines of its standard error, as `stdout`'s.
    pub stderr: Vec<String>,
    /// It ended, all its output delivered; the last event.
    pub exited: bool,
    /// Its exit status, once it ended; `None` when a signal ended it.
    pub code: Option<i32>,
    /// A line longer than 32 MiB was printed: the child is killed (its exit follows) and the rest of that stream is lost.
    pub error: Option<String>,
}

/// A program run on pipes in `cwd`, its output as lines.
#[class]
pub struct Child {
    events: async_channel::Receiver<ChildEvent>,
    #[cfg(desktop)]
    process: process::Process,
}

#[class]
impl Child {
    /// Starts `program` with `args` in `cwd`, in a process group of its own. Throws `ERR_ACCESS_DENIED` when the program
    /// or `cwd` is not granted, `ERR_FEATURE_UNAVAILABLE_ON_PLATFORM` off the desktops, or the system's error.
    pub fn new(sys: System, program: String, args: Vec<String>, cwd: String) -> Result<Self, JsError> {
        #[cfg(desktop)]
        if sys.os.is_desktop() {
            let (process, events) = process::Process::start(&sys, &program, &args, &cwd)?;
            return Ok(Self { events, process });
        }
        let _ = (sys, program, args, cwd);
        Err(crate::unavailable("programs"))
    }

    /// The next event: lines of its output, then its exit; `null` after the exit.
    pub async fn next(this: Instance<Self>) -> Option<ChildEvent> {
        this.with(|child| child.events.clone()).recv().await.ok()
    }

    /// Queues `data` for its standard input, as is (no `\n` added): any amount, written as it reads.
    pub fn write(&self, data: String) {
        #[cfg(desktop)]
        self.process.write(data.into_bytes());
        #[cfg(not(desktop))]
        let _ = data;
    }

    /// Closes its standard input once what was written is.
    pub fn end(&self) {
        #[cfg(desktop)]
        self.process.end();
    }

    /// Ends it and what it started (its process group): SIGTERM, then SIGKILL after 250 ms if it still runs.
    /// On Windows its tree is terminated at once. Its exit follows as the last event.
    pub fn kill(&self) {
        #[cfg(desktop)]
        self.process.kill();
    }
}

#[cfg(desktop)]
mod lines;
#[cfg(desktop)]
mod process;
#[cfg(all(test, desktop, unix))]
mod tests;
