//! What every program Koi starts is granted and gets, whether it runs in a
//! pseudo-terminal (the login shell, `ssh`'s sign-in prompt) or on pipes.
//! The app's capabilities apply as `process.spawn` applies them: the program
//! is granted by `capabilities.process.execute` (its name or its path) and
//! runs in a folder `capabilities.fs.write` grants.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use nsh_core::prelude::*;

/// The variables every child gets from the host, as `process.spawn`'s do
/// (with `LC_*`); the rest need `capabilities.process.env`.
const CHILD_ENV: &[&str] = &["PATH", "HOME", "USERPROFILE", "SystemRoot", "TEMP", "TMP", "TMPDIR", "LANG"];

/// What the user's session adds: who they are, their login shell, their SSH
/// agent (git over SSH, `ssh`), and on Windows the profile's folders and what
/// finds programs. Only the login shell and `ssh` get them (`session`): not
/// the agents' CLIs, `git` or any other program, whatever
/// `capabilities.process.env` grants.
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

/// A program's name as `capabilities.process.execute` grants it: its file's name, on Windows without `.exe`.
pub fn name(program: &str) -> &str {
    let name = Path::new(program).file_name().and_then(|name| name.to_str()).unwrap_or_default();
    if cfg!(windows) { name.strip_suffix(".exe").or_else(|| name.strip_suffix(".EXE")).unwrap_or(name) } else { name }
}

/// Whether `program` is OpenSSH's client, the one program besides the login shell that gets the user's session.
pub fn is_ssh(program: &str) -> bool {
    let name = name(program);
    if cfg!(windows) { name.eq_ignore_ascii_case("ssh") } else { name == "ssh" }
}

/// Whether the variable `name` is `known` (Windows' are case-insensitive).
fn same_name(known: &str, name: &str) -> bool {
    if cfg!(windows) { known.eq_ignore_ascii_case(name) } else { known == name }
}

/// The environment a program gets out of `vars` (the host's): what a child gets (`CHILD_ENV`, `LC_*`) and what
/// `capabilities.process.env` grants, and the user's session (`SHELL_ENV`) when `session`.
pub fn environment(sys: &System, session: bool, vars: impl Iterator<Item = (OsString, OsString)>) -> Vec<(OsString, OsString)> {
    vars.filter(|(name, _)| {
        let Some(text) = name.to_str() else { return false };
        CHILD_ENV.iter().any(|known| same_name(known, text))
            || text.get(..3).is_some_and(|prefix| same_name(prefix, "LC_"))
            || (session && SHELL_ENV.iter().any(|known| same_name(known, text)))
            || sys.access.allows_env(text)
    })
    .collect()
}

/// `program`, once granted: by its name or by its path as given.
pub fn grant_program(sys: &System, program: &str) -> Result<(), JsError> {
    let name = name(program);
    if sys.access.allows_process(program) || sys.access.allows_process(name) {
        return Ok(());
    }
    Err(JsError::access_denied(format!("`{program}` is not granted by capabilities.process.execute (add `{name}`)"), "process", program.to_owned()))
}

/// `cwd`, once granted and known to be a folder. A child may write where it runs: its folder needs a write grant.
pub fn grant_folder(sys: &System, cwd: &str) -> Result<PathBuf, JsError> {
    let folder = sys
        .access
        .authorize_file_with_paths(Path::new(cwd), &sys.data_dir.clone().unwrap_or_default(), &sys.paths, true)
        .map_err(|_| JsError::access_denied(format!("`{cwd}` is not granted by capabilities.fs.write"), "fs", cwd.to_owned()))?;
    if !folder.is_dir() {
        return Err(JsError::Error(format!("`{}` is not a folder", folder.display())).with_code("ENOTDIR"));
    }
    Ok(folder)
}

/// The system's error, as one JS throws.
pub fn failed(error: impl std::fmt::Display) -> JsError {
    JsError::Error(error.to_string())
}

#[cfg(all(test, unix))]
pub mod testing {
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    use nsh_core::access::{Access, Capabilities};
    use nsh_core::platform::Os;
    use nsh_core::prelude::*;

    use crate::PtyEvent;

    /// A desktop's VM whose app declares `capabilities`.
    pub fn system(capabilities: &str) -> System {
        let declared = Capabilities::from_json(&capabilities.parse().unwrap()).unwrap();
        let access = Access { declared, granted: None };
        System::new(Arc::new(access), None, Default::default(), Default::default()).with_os(Os::Linux)
    }

    /// What a terminal printed, and its exit status.
    pub fn events_until_exit(events: &async_channel::Receiver<PtyEvent>) -> (String, Option<i32>) {
        let (mut output, deadline) = (String::new(), Instant::now() + Duration::from_secs(20));
        while Instant::now() < deadline {
            match events.try_recv() {
                Ok(PtyEvent { exited: true, code, .. }) => return (output, code),
                Ok(PtyEvent { data, .. }) => output.push_str(&data.unwrap_or_default()),
                Err(async_channel::TryRecvError::Empty) => std::thread::sleep(Duration::from_millis(10)),
                Err(async_channel::TryRecvError::Closed) => break,
            }
        }
        panic!("the program did not exit: {output}");
    }

    /// Capabilities granting `programs` and writing anywhere.
    pub fn granting(programs: &[&str]) -> String {
        let programs = programs.iter().map(|program| format!("\"{program}\"")).collect::<Vec<_>>().join(", ");
        format!(r#"{{ "process": {{ "execute": [{programs}] }}, "fs": {{ "write": ["/"] }} }}"#)
    }
}

#[cfg(all(test, unix))]
mod tests {
    use std::ffi::OsString;

    use super::testing::{granting, system};
    use super::*;

    fn vars() -> Vec<(OsString, OsString)> {
        ["PATH", "HOME", "LANG", "LC_ALL", "USER", "LOGNAME", "SHELL", "SSH_AUTH_SOCK", "SECRET", "GRANTED"].iter().map(|name| (name.into(), "x".into())).collect()
    }

    fn names(env: Vec<(OsString, OsString)>) -> Vec<String> {
        env.into_iter().map(|(name, _)| name.to_string_lossy().into_owned()).collect()
    }

    #[test]
    fn the_session_reaches_the_login_shell_and_ssh_only() {
        let sys = system(r#"{ "process": { "env": ["GRANTED"] } }"#);
        let child = names(environment(&sys, false, vars().into_iter()));
        assert_eq!(child, ["PATH", "HOME", "LANG", "LC_ALL", "GRANTED"]);
        let session = names(environment(&sys, true, vars().into_iter()));
        assert_eq!(session, ["PATH", "HOME", "LANG", "LC_ALL", "USER", "LOGNAME", "SHELL", "SSH_AUTH_SOCK", "GRANTED"]);
    }

    #[test]
    fn ssh_is_a_program_named_ssh() {
        assert!(is_ssh("ssh") && is_ssh("/usr/bin/ssh"));
        assert!(!is_ssh("ssh.sh") && !is_ssh("sshd") && !is_ssh("/tmp/ssh/git") && !is_ssh("claude"));
    }

    #[test]
    fn a_program_is_granted_by_name_or_path() {
        assert!(grant_program(&system(&granting(&["ssh"])), "/usr/bin/ssh").is_ok());
        assert!(grant_program(&system(&granting(&["/usr/bin/ssh"])), "/usr/bin/ssh").is_ok());
        let refused = grant_program(&system(&granting(&["git"])), "ssh").unwrap_err();
        assert_eq!(refused.code(), Some("ERR_ACCESS_DENIED"));
    }
}
