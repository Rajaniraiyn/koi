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
    // Queued all at once; the writer thread feeds `cat` as it reads.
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
    // Its process group went too: the `sleep` it started is gone.
    let deadline = Instant::now() + Duration::from_secs(5);
    while std::path::Path::new(&format!("/proc/{background}")).exists()
        && !std::fs::read_to_string(format!("/proc/{background}/stat")).is_ok_and(|stat| stat.contains(") Z "))
    {
        assert!(Instant::now() < deadline, "the process it started still runs");
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn kill_ends_what_the_child_started_though_the_child_exits_on_the_request() {
    // The shell dies on SIGTERM at once; the one it started ignores it, so only the kill after the grace ends it.
    let leader = child(&["sh"], "sh", &["-c", r#"sh -c 'trap "" TERM; echo ready; while :; do sleep 1; done' & echo $!; wait"#]);
    let deadline = Instant::now() + Duration::from_secs(10);
    let mut printed = Vec::new();
    while !printed.iter().any(|line| line == "ready") {
        printed.extend(leader.events.recv_blocking().unwrap().stdout);
        assert!(Instant::now() < deadline);
    }
    let background = printed.iter().find_map(|line| line.parse::<i32>().ok()).unwrap();
    leader.process.kill();
    let outcome = finish(&leader, Duration::from_secs(10));
    assert!(outcome.exited, "{outcome:?}");
    let deadline = Instant::now() + Duration::from_secs(5);
    while std::path::Path::new(&format!("/proc/{background}")).exists()
        && !std::fs::read_to_string(format!("/proc/{background}/stat")).is_ok_and(|stat| stat.contains(") Z "))
    {
        assert!(Instant::now() < deadline, "what it started still runs after it exited");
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

/// A program named `name` that prints its environment (a link to `env`, so no shell adds variables), run piped and in a terminal.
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
    ["SHELL", "SSH_AUTH_SOCK"].iter().filter(|name| std::env::var_os(name).is_some()).map(ToString::to_string).collect()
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
    // What every child gets, both: the rest of Koi's environment, such as the user and the graphical session.
    for name in ["USER", "WAYLAND_DISPLAY", "HYPRLAND_INSTANCE_SIGNATURE", "DISPLAY", "XDG_RUNTIME_DIR"].into_iter().filter(|name| std::env::var_os(name).is_some()) {
        assert!(has(&other_piped, name) && has(&other_terminal, name), "another program lacks {name}");
    }
    assert!(has(&ssh_piped, "PATH") && has(&other_piped, "PATH") && has(&other_terminal, "PATH"));
}
