//! A program with pipes, not a terminal: `ssh`'s connections, which carry
//! everything an SSH machine does. Its output arrives as lines, its input is
//! queued without a limit (`process.spawn` holds 1 MiB), and it does not count
//! against nsh's 32 children. Every blocking read and write is a thread's;
//! the channel toward the engine is bounded, so a program whose output the
//! engine does not take waits (the pipe pushes back) instead of filling memory.

use nsh_core::prelude::*;

/// A line longer than this ends the child with an error: no output of Koi's
/// is that long, and a program that never prints `\n` would fill memory.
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
    process: desktop::Process,
}

#[class]
impl Child {
    /// Starts `program` with `args` in `cwd`, in a process group of its own. Throws `ERR_ACCESS_DENIED` when the program
    /// (by its name or path) is not granted by `capabilities.process.execute` or `cwd` by `capabilities.fs.write`,
    /// `ERR_FEATURE_UNAVAILABLE_ON_PLATFORM` off the desktops, or the system's error when it does not start. It gets what
    /// a child of nsh gets (`PATH`, `HOME`, language, what `capabilities.process.env` grants); the user's session
    /// (`SSH_AUTH_SOCK`, `USER`, ...) only when the program is `ssh`.
    pub fn new(sys: System, program: String, args: Vec<String>, cwd: String) -> Result<Self, JsError> {
        #[cfg(desktop)]
        if sys.os.is_desktop() {
            let (process, events) = desktop::Process::start(&sys, &program, &args, &cwd)?;
            return Ok(Self { events, process });
        }
        let _ = (sys, program, args, cwd);
        Err(crate::unavailable("programs"))
    }

    /// Whether programs run here: the desktops (macOS, Windows, Linux).
    pub fn available(sys: System) -> bool {
        cfg!(desktop) && sys.os.is_desktop()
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

    /// Ends it and what it started (its process group): SIGTERM, then SIGKILL
    /// after 250 ms if it still runs; on Windows its tree is terminated. Its exit follows as the last event.
    pub fn kill(&self) {
        #[cfg(desktop)]
        self.process.kill();
    }

    /// Its process id, while it runs.
    #[getter]
    pub fn pid(&self) -> Option<u32> {
        #[cfg(desktop)]
        return self.process.pid();
        #[cfg(not(desktop))]
        None
    }
}

#[cfg(desktop)]
mod desktop {
    use std::io::{ErrorKind, Read, Write};
    use std::process::{Command, Stdio};
    use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering::Relaxed};
    use std::sync::{Arc, Mutex, mpsc};
    use std::thread;
    use std::time::Duration;

    use nsh_core::prelude::*;

    use super::{ChildEvent, MAX_LINE};
    use crate::launch::{self, failed};

    /// Events waiting for the engine before the readers wait: each is a read's lines (at most 64 KiB of them).
    const BACKLOG: usize = 64;
    /// How long after it ended the pipes may stay quiet before what a program it left behind holds open stops being waited for.
    const LEFTOVER: Duration = Duration::from_millis(200);
    /// How long a child that was asked to end may take before it is killed.
    const GRACE: Duration = Duration::from_millis(250);

    /// What the readers are doing, for the one that reports the exit.
    #[derive(Default)]
    struct Pulse {
        reads: AtomicU64,
        sending: AtomicUsize,
    }

    #[derive(Clone, Copy)]
    enum Stream {
        Stdout,
        Stderr,
    }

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
            let mut command = Command::new(program);
            command.args(args).current_dir(cwd).env_clear();
            command.envs(launch::environment(sys, launch::is_ssh(program), std::env::vars_os()));
            command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
            isolate(&mut command);
            let mut child = command.spawn().map_err(failed)?;
            let pid = child.id();
            let (Some(mut stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
                return Err(failed("the child's pipes are missing"));
            };
            let exited = Arc::new(AtomicBool::new(false));
            let (events, received) = async_channel::bounded(BACKLOG);

            // Input on a thread of its own, from a queue without a limit: a child that stops reading makes this wait, not the engine.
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
            if let Some(input) = self.input.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).as_ref() {
                let _ = input.send(bytes);
            }
        }

        pub fn end(&self) {
            self.input.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).take();
        }

        pub fn kill(&self) {
            terminate(self.pid, &self.exited);
        }

        pub fn pid(&self) -> Option<u32> {
            (!self.exited.load(Relaxed)).then_some(self.pid)
        }
    }

    impl Drop for Process {
        /// A child nobody reads goes with its `Child`.
        fn drop(&mut self) {
            self.kill();
        }
    }

    /// Reads `source` to its end, sending its complete lines as they come. `Err` says why it stopped before.
    fn read_lines(mut source: impl Read, stream: Stream, events: &async_channel::Sender<ChildEvent>, pulse: &Pulse) -> Result<(), String> {
        let (mut buffer, mut pending) = (vec![0u8; 64 * 1024], Vec::new());
        let send = |lines: Vec<String>| {
            if lines.is_empty() {
                return true;
            }
            let event = match stream {
                Stream::Stdout => ChildEvent { stdout: lines, ..Default::default() },
                Stream::Stderr => ChildEvent { stderr: lines, ..Default::default() },
            };
            pulse.sending.fetch_add(1, Relaxed);
            let sent = events.send_blocking(event).is_ok();
            pulse.sending.fetch_sub(1, Relaxed);
            pulse.reads.fetch_add(1, Relaxed);
            sent
        };
        loop {
            let read = match source.read(&mut buffer) {
                Ok(0) => break,
                Ok(read) => read,
                Err(error) if error.kind() == ErrorKind::Interrupted => continue,
                Err(_) => break,
            };
            pulse.reads.fetch_add(1, Relaxed);
            let lines = take_lines(&mut pending, &buffer[..read]);
            if pending.len() > MAX_LINE {
                return Err(format!("a line is longer than {} MiB", MAX_LINE / 1024 / 1024));
            }
            if !send(lines) {
                return Ok(());
            }
        }
        // The last line, when the output ends without a `\n`.
        if !pending.is_empty() {
            send(vec![line(&pending)]);
        }
        Ok(())
    }

    /// The complete lines `chunk` finishes, after what `pending` holds; the rest stays in `pending`.
    pub fn take_lines(pending: &mut Vec<u8>, chunk: &[u8]) -> Vec<String> {
        // Only the new bytes can hold a `\n`: what `pending` has is a line begun.
        let (mut start, mut scan) = (0, pending.len());
        pending.extend_from_slice(chunk);
        let mut lines = Vec::new();
        while let Some(at) = pending[scan..].iter().position(|&byte| byte == b'\n') {
            lines.push(line(&pending[start..scan + at]));
            (start, scan) = (scan + at + 1, scan + at + 1);
        }
        pending.drain(..start);
        lines
    }

    /// A line's text: its trailing `\r` dropped, bytes that are not UTF-8 replaced.
    fn line(bytes: &[u8]) -> String {
        String::from_utf8_lossy(bytes.strip_suffix(b"\r").unwrap_or(bytes)).into_owned()
    }

    /// Ends the child's process group: asked to, then, if it still runs after the grace, killed.
    fn terminate(pid: u32, exited: &Arc<AtomicBool>) {
        if exited.load(Relaxed) {
            return;
        }
        signal(pid, false);
        let exited = exited.clone();
        thread::spawn(move || {
            thread::sleep(GRACE);
            if !exited.load(Relaxed) {
                signal(pid, true);
            }
        });
    }

    /// Its own process group, so that ending it ends what it started.
    #[cfg(unix)]
    fn isolate(command: &mut Command) {
        std::os::unix::process::CommandExt::process_group(command, 0);
    }

    /// No console window of its own.
    #[cfg(windows)]
    fn isolate(command: &mut Command) {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::os::windows::process::CommandExt::creation_flags(command, CREATE_NO_WINDOW);
    }

    /// SIGTERM (SIGKILL when `force`) to the process group `pid` leads.
    #[cfg(unix)]
    fn signal(pid: u32, force: bool) {
        let signal = if force { libc::SIGKILL } else { libc::SIGTERM };
        // SAFETY: `kill` takes numbers only; a negative pid is the group `pid` leads, which the child's own spawn made.
        unsafe {
            libc::kill(-(pid as libc::pid_t), signal);
        }
    }

    /// Windows has no signals: `taskkill` ends the tree at once (no grace).
    #[cfg(windows)]
    fn signal(pid: u32, force: bool) {
        let _ = force;
        let _ = Command::new("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"]).stdout(Stdio::null()).stderr(Stdio::null()).status();
    }

    #[cfg(all(test, unix))]
    mod tests {
        use super::take_lines;

        #[test]
        fn lines_across_chunk_boundaries() {
            let mut pending = Vec::new();
            assert_eq!(take_lines(&mut pending, b"one\ntw"), ["one"]);
            assert_eq!(take_lines(&mut pending, b"o\r\n\nthr"), ["two", ""]);
            assert_eq!(take_lines(&mut pending, b"ee\n"), ["three"]);
            assert!(pending.is_empty());
        }

        #[test]
        fn a_line_cut_inside_a_character_is_whole_once_complete() {
            let mut pending = Vec::new();
            let bytes = "fish 🐟\n".as_bytes();
            assert!(take_lines(&mut pending, &bytes[..7]).is_empty());
            assert_eq!(take_lines(&mut pending, &bytes[7..]), ["fish 🐟"]);
        }
    }
}

#[cfg(all(test, desktop, unix))]
mod process_tests {
    use std::time::{Duration, Instant};

    use super::{Child, ChildEvent};
    use crate::launch::testing::{events_until_exit, granting, system};
    use crate::terminal::Terminal;

    /// What a child printed and how it ended.
    #[derive(Debug, Default)]
    struct Outcome {
        stdout: Vec<String>,
        stderr: Vec<String>,
        errors: Vec<String>,
        /// Events after the exit, and whether lines came after it.
        after_exit: bool,
        exited: bool,
        code: Option<i32>,
    }

    /// Reads `child` to its end (or panics after `timeout`).
    fn finish(child: &Child, timeout: Duration) -> Outcome {
        let (mut outcome, deadline) = (Outcome::default(), Instant::now() + timeout);
        while Instant::now() < deadline {
            match child.events.try_recv() {
                Ok(ChildEvent { stdout, stderr, exited, code, error }) => {
                    outcome.after_exit |= outcome.exited;
                    outcome.stdout.extend(stdout);
                    outcome.stderr.extend(stderr);
                    outcome.errors.extend(error);
                    if exited {
                        (outcome.exited, outcome.code) = (true, code);
                    }
                }
                Err(async_channel::TryRecvError::Empty) => std::thread::sleep(Duration::from_millis(5)),
                Err(async_channel::TryRecvError::Closed) => return outcome,
            }
        }
        panic!("the child did not end: {outcome:?}");
    }

    fn child(programs: &[&str], program: &str, args: &[&str]) -> Child {
        Child::new(system(&granting(programs)), program.into(), args.iter().map(ToString::to_string).collect(), "/".into()).unwrap()
    }

    #[test]
    fn lines_stderr_and_the_exit_last() {
        let script = "printf 'a\\nb'; printf 'c\\r\\n\\nd' >&2; sleep 0.05; printf '\\ne\\n'; printf 'f' >&2; exit 5";
        let outcome = finish(&child(&["sh"], "sh", &["-c", script]), Duration::from_secs(10));
        assert_eq!(outcome.stdout, ["a", "b", "e"], "{outcome:?}");
        assert_eq!(outcome.stderr, ["c", "", "df"], "{outcome:?}");
        assert!(outcome.exited && !outcome.after_exit, "nothing follows the exit: {outcome:?}");
        assert_eq!(outcome.code, Some(5));
    }

    #[test]
    fn a_signal_ending_it_has_no_code() {
        let outcome = finish(&child(&["sh"], "sh", &["-c", "kill -9 $$"]), Duration::from_secs(10));
        assert_eq!((outcome.exited, outcome.code), (true, None));
    }

    #[test]
    fn more_than_a_mebibyte_of_input_comes_back_through_cat() {
        let cat = child(&["cat"], "cat", &[]);
        // Queued whole and at once, a thread writing it as `cat` reads (and the output is taken as it comes).
        let line = format!("{}\n", "x".repeat(1023));
        for _ in 0..3072 {
            cat.process.write(line.clone().into_bytes());
        }
        cat.process.end();
        let outcome = finish(&cat, Duration::from_secs(30));
        assert_eq!(outcome.stdout.len(), 3072);
        assert!(outcome.stdout.iter().all(|echoed| echoed.len() == 1023));
        assert_eq!(outcome.code, Some(0));
    }

    #[test]
    fn kill_ends_a_child_that_ignores_its_input_and_what_it_started() {
        let sleeper = child(&["sh"], "sh", &["-c", "sleep 60 & echo $!; trap '' TERM; while :; do sleep 1; done"]);
        // A queue of input it never reads: killing must still end it, and the writer thread.
        for _ in 0..64 {
            sleeper.process.write(vec![b'z'; 64 * 1024]);
        }
        let deadline = Instant::now() + Duration::from_secs(10);
        let background = loop {
            let event = sleeper.events.recv_blocking().unwrap();
            if let Some(pid) = event.stdout.first() {
                break pid.parse::<i32>().unwrap();
            }
            assert!(Instant::now() < deadline);
        };
        let started = Instant::now();
        sleeper.process.kill();
        let outcome = finish(&sleeper, Duration::from_secs(10));
        // It ignored SIGTERM: SIGKILL came after the grace.
        assert!(outcome.exited && outcome.code.is_none(), "{outcome:?}");
        assert!(started.elapsed() < Duration::from_secs(5));
        // Its process group went with it: the `sleep` it started is gone.
        let deadline = Instant::now() + Duration::from_secs(5);
        while std::path::Path::new(&format!("/proc/{background}")).exists() && !std::fs::read_to_string(format!("/proc/{background}/stat")).is_ok_and(|stat| stat.contains(") Z ")) {
            assert!(Instant::now() < deadline, "the process it started still runs");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    #[test]
    fn a_line_over_32_mib_is_an_error_and_ends_the_child() {
        let outcome = finish(&child(&["head", "sh"], "sh", &["-c", "head -c 33554433 /dev/zero | tr '\\0' a; sleep 30"]), Duration::from_secs(60));
        assert_eq!(outcome.errors, ["a line is longer than 32 MiB"], "{outcome:?}");
        assert!(outcome.stdout.is_empty());
        assert!(outcome.exited && outcome.code.is_none(), "{outcome:?}");
    }

    #[test]
    fn a_program_or_folder_not_granted_is_refused() {
        let refused = |capabilities: &str, program: &str, cwd: &str| {
            Child::new(system(capabilities), program.into(), Vec::new(), cwd.into()).err().and_then(|error| error.code().map(str::to_owned))
        };
        assert_eq!(refused(&granting(&["git"]), "sh", "/").as_deref(), Some("ERR_ACCESS_DENIED"));
        assert_eq!(refused(&granting(&["sh"]).replace(r#"["/"]"#, "[]"), "sh", "/").as_deref(), Some("ERR_ACCESS_DENIED"));
    }

    /// A program named `name` that prints its environment (a link to `env`, so that no shell adds variables of its own), run as a child and in a terminal.
    fn environment_of(name: &str) -> (Vec<String>, Vec<String>) {
        let dir = std::env::temp_dir().join(format!("koi-pty-env-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let program = dir.join(name);
        std::os::unix::fs::symlink(["/usr/bin/env", "/bin/env"].iter().find(|env| std::path::Path::new(env).exists()).unwrap(), &program).unwrap();
        let program = program.to_string_lossy().into_owned();
        let granted = || system(&granting(&[name]));
        let piped = finish(&Child::new(granted(), program.clone(), Vec::new(), "/".into()).unwrap(), Duration::from_secs(10)).stdout;
        let (_pty, events) = Terminal::program(&granted(), &program, &[], "/", 80, 24).unwrap();
        let terminal = events_until_exit(&events).0.lines().map(|line| line.trim_end().to_owned()).collect();
        std::fs::remove_dir_all(dir).unwrap();
        (piped, terminal)
    }

    /// The session's variables the test process has.
    fn session() -> Vec<String> {
        ["USER", "LOGNAME", "SHELL", "SSH_AUTH_SOCK"].iter().filter(|name| std::env::var_os(name).is_some()).map(ToString::to_string).collect()
    }

    fn has(env: &[String], name: &str) -> bool {
        env.iter().any(|line| line.split_once('=').is_some_and(|(set, _)| set == name))
    }

    #[test]
    fn only_ssh_and_the_login_shell_get_the_session() {
        let (ssh_piped, ssh_terminal) = environment_of("ssh");
        let (other_piped, other_terminal) = environment_of("claude");
        for name in session() {
            assert!(has(&ssh_piped, &name) && has(&ssh_terminal, &name), "ssh lacks {name}");
            assert!(!has(&other_piped, &name), "another program got {name}");
            // portable-pty always sets SHELL: another program's is the standard shell, not the user's.
            let shell = other_terminal.iter().find_map(|line| line.strip_prefix("SHELL="));
            assert!(if name == "SHELL" { shell == Some("/bin/sh") } else { !has(&other_terminal, &name) }, "another program got {name}");
        }
        // What every child gets, both.
        assert!(has(&ssh_piped, "PATH") && has(&other_piped, "PATH") && has(&other_terminal, "PATH"));
    }
}
