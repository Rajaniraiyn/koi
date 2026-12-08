//! What every program Koi starts is granted and gets, in a pseudo-terminal or on pipes.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use nsh_core::prelude::*;

/// What a child does not inherit from Koi's own environment when it is not the user's session (the login shell, `ssh`):
/// their SSH agent, a credential path an agent or `git` should be granted deliberately, not by accident, and their login
/// shell (Claude Code runs its commands through `SHELL`, and only knows bash and zsh).
const SESSION_ONLY_ENV: &[&str] = &["SSH_AUTH_SOCK", "SHELL"];

/// What no child inherits: it names the supervisor of Koi itself (systemd's service-notification socket), so a child
/// that used it would speak for Koi's own unit.
const NEVER_INHERITED_ENV: &[&str] = &["NOTIFY_SOCKET"];

/// The graphical session's variables: where the display, the compositor and the session bus are. A tool that looks at or
/// drives the desktop (`hyprctl`, `wl-copy`, `omarchy agent look`, `xdg-open`) fails without them, and says the display
/// is off. Recovered (when Koi was launched without them) only from the session manager that holds them.
#[cfg(any(target_os = "linux", test))]
const SESSION_BUS_ENV: &[&str] = &[
    "WAYLAND_DISPLAY",
    "DISPLAY",
    "XAUTHORITY",
    "XDG_RUNTIME_DIR",
    "DBUS_SESSION_BUS_ADDRESS",
    "XDG_SESSION_TYPE",
    "XDG_SESSION_DESKTOP",
    "XDG_CURRENT_DESKTOP",
    "XDG_SESSION_ID",
    "HYPRLAND_INSTANCE_SIGNATURE",
    "SWAYSOCK",
    "NIRI_SOCKET",
    "I3SOCK",
];

/// The extensions of the files Windows starts as programs (`CreateProcess` runs `.exe` and `.com`; the standard
/// library runs `.cmd` and `.bat` through `cmd.exe`, escaping their arguments), in `PATHEXT`'s order when it has them.
#[cfg(any(windows, test))]
const RUNNABLE: &[&str] = &[".com", ".exe", ".bat", ".cmd"];

/// A program's name as `capabilities.process.execute` grants it: its file's name, on Windows without the extension
/// that makes it runnable (`claude.cmd`, `CMD.EXE`: `claude`, `CMD`).
pub fn name(program: &str) -> &str {
    let name = Path::new(program).file_name().and_then(|name| name.to_str()).unwrap_or_default();
    if cfg!(windows) { without_runnable_extension(name) } else { name }
}

/// `name` without a `RUNNABLE` extension, in any case.
#[cfg(any(windows, test))]
fn without_runnable_extension(name: &str) -> &str {
    RUNNABLE
        .iter()
        .find_map(|extension| {
            let cut = name.len().checked_sub(extension.len()).filter(|&cut| cut > 0 && name.is_char_boundary(cut))?;
            name[cut..].eq_ignore_ascii_case(extension).then(|| &name[..cut])
        })
        .unwrap_or(name)
}
#[cfg(not(any(windows, test)))]
fn without_runnable_extension(name: &str) -> &str {
    name
}

/// The file Windows should start for `program`, looked up as a shell would: a bare name in each folder of `path`, else
/// the path as given, trying each runnable extension of `pathext` (`claude` is npm's `claude.cmd`). `CreateProcess`
/// only ever adds `.exe`, so without this an npm-installed CLI reads as missing. `program` itself when nothing is found,
/// so starting it fails as it would have.
#[cfg(any(windows, test))]
pub fn resolve(program: &str, path: Option<&std::ffi::OsStr>, pathext: Option<&std::ffi::OsStr>) -> PathBuf {
    let extensions: Vec<String> = {
        let listed = pathext.and_then(|list| list.to_str()).unwrap_or_default();
        let listed: Vec<String> = listed.split(';').map(str::to_ascii_lowercase).filter(|extension| RUNNABLE.contains(&extension.as_str())).collect();
        if listed.is_empty() { RUNNABLE.iter().map(ToString::to_string).collect() } else { listed }
    };
    let candidates = |file: &Path| -> Vec<PathBuf> {
        let named = file.file_name().and_then(|name| name.to_str()).unwrap_or_default();
        if without_runnable_extension(named) != named {
            return vec![file.to_owned()];
        }
        extensions.iter().map(|extension| file.with_file_name(format!("{named}{extension}"))).collect()
    };
    let given = Path::new(program);
    let bare = given.components().count() == 1 && !given.has_root() && !program.contains(':');
    let found = if bare {
        std::env::split_paths(path.unwrap_or_default()).filter(|dir| dir.is_absolute()).find_map(|dir| candidates(&dir.join(given)).into_iter().find(|file| file.is_file()))
    } else {
        candidates(given).into_iter().find(|file| file.is_file())
    };
    found.unwrap_or_else(|| given.to_owned())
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

/// The environment a program gets: everything Koi was started with (a program of the user's runs as it would from
/// their shell, so a desktop tool finds the display and the compositor), except `NEVER_INHERITED_ENV` and, unless
/// `session`, `SESSION_ONLY_ENV`. On Linux the graphical session's variables Koi lacks (a launcher that did not pass
/// them) are filled from `recovered`, asked only when some are missing; what Koi has is never replaced.
pub fn environment(
    session: bool,
    vars: impl Iterator<Item = (OsString, OsString)>,
    recovered: impl FnOnce() -> Vec<(OsString, OsString)>,
) -> Vec<(OsString, OsString)> {
    let is = |list: &[&str], name: &std::ffi::OsStr| name.to_str().is_some_and(|text| list.iter().any(|known| same_name(known, text)));
    let mut env: Vec<_> = vars.filter(|(name, _)| !is(NEVER_INHERITED_ENV, name) && (session || !is(SESSION_ONLY_ENV, name))).collect();
    #[cfg(any(target_os = "linux", test))]
    if SESSION_BUS_ENV.iter().any(|name| !env.iter().any(|(set, _)| set == name)) {
        let missing: Vec<_> = recovered()
            .into_iter()
            .filter(|(name, value)| is(SESSION_BUS_ENV, name) && !value.is_empty() && !env.iter().any(|(set, _)| set == name))
            .collect();
        env.extend(missing);
    }
    #[cfg(not(any(target_os = "linux", test)))]
    let _ = recovered;
    env
}

/// The graphical session's variables the systemd user manager holds (what the compositor or its session starter,
/// `uwsm`, imported into it): `systemctl --user show-environment`, once. Nothing when there is no systemd user manager.
#[cfg(target_os = "linux")]
pub fn session_environment() -> Vec<(OsString, OsString)> {
    static MANAGER: std::sync::OnceLock<Vec<(OsString, OsString)>> = std::sync::OnceLock::new();
    MANAGER
        .get_or_init(|| {
            let output = std::process::Command::new("systemctl")
                .args(["--user", "show-environment"])
                .stdin(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .output();
            output.map(|output| parse_show_environment(&String::from_utf8_lossy(&output.stdout))).unwrap_or_default()
        })
        .clone()
}

/// No other platform has a session manager that holds the display's variables: the app is launched with them.
#[cfg(not(target_os = "linux"))]
pub fn session_environment() -> Vec<(OsString, OsString)> {
    Vec::new()
}

/// The `NAME=value` lines of `systemctl show-environment`, without the values it shell-quotes (`$'…'`: none of the
/// session's names has one).
#[cfg(any(target_os = "linux", test))]
fn parse_show_environment(output: &str) -> Vec<(OsString, OsString)> {
    output.lines().filter_map(|line| line.split_once('=')).filter(|(name, value)| !value.starts_with("$'") && SESSION_BUS_ENV.contains(name)).map(|(name, value)| (name.into(), value.into())).collect()
}

/// UTF-8 locales to offer a program that has none, best first.
#[cfg(unix)]
const UTF8_LOCALES: &[&str] = &["C.UTF-8", "en_US.UTF-8"];

/// Whether a locale name (`en_US.UTF-8`, `C.utf8`) names a UTF-8 one.
#[cfg(unix)]
fn is_utf8(locale: &str) -> bool {
    let codeset = locale.split_once('.').map_or("", |(_, codeset)| codeset.split('@').next().unwrap_or_default());
    codeset.eq_ignore_ascii_case("utf-8") || codeset.eq_ignore_ascii_case("utf8")
}

/// Makes the locale `env` gives a program UTF-8: the variable that decides the character set (`LC_ALL`, else
/// `LC_CTYPE`, else `LANG`) is set to the first of `UTF8_LOCALES` that `installed` lists, if it is not UTF-8 already.
/// Nothing changes when none is installed (naming a missing locale would only make the program fall back to C).
#[cfg(unix)]
pub fn ensure_utf8(env: &mut Vec<(OsString, OsString)>, installed: impl FnOnce() -> Vec<String>) {
    let value = |name: &str| env.iter().find(|(set, _)| set == name).map(|(_, value)| value.to_string_lossy().into_owned()).filter(|value| !value.is_empty());
    let deciding = ["LC_ALL", "LC_CTYPE", "LANG"].into_iter().find(|name| value(name).is_some()).unwrap_or("LANG");
    if value(deciding).is_some_and(|locale| is_utf8(&locale)) {
        return;
    }
    let installed = installed();
    // `locale -a` spells the codeset as it likes (`C.utf8`): compare as locales do.
    let has = |wanted: &str| installed.iter().any(|name| name.eq_ignore_ascii_case(wanted) || name.eq_ignore_ascii_case(&wanted.replace("UTF-8", "utf8")));
    let Some(locale) = UTF8_LOCALES.iter().find(|locale| has(locale)) else { return };
    env.retain(|(name, _)| name != deciding);
    env.push((deciding.into(), (*locale).into()));
}

/// The locales this machine has, by `locale -a`; none when that cannot be asked.
#[cfg(unix)]
pub fn installed_locales() -> Vec<String> {
    let output = std::process::Command::new("locale").arg("-a").stdin(std::process::Stdio::null()).stderr(std::process::Stdio::null()).output();
    output.map(|output| String::from_utf8_lossy(&output.stdout).lines().map(str::to_owned).collect()).unwrap_or_default()
}

/// `program`, once granted: by its name or by its path as given.
pub fn grant_program(sys: &System, program: &str) -> Result<(), JsError> {
    let name = name(program);
    if sys.access.allows_process(program) || sys.access.allows_process(name) {
        return Ok(());
    }
    Err(JsError::access_denied(format!("`{program}` is not granted by capabilities.process.execute (add `{name}`)"), "process", program.to_owned()))
}

/// `cwd`, once granted and known to be a folder. A read grant is enough: what limits a child is `process.execute`, and
/// a program granted there writes wherever its user may (an agent edits the workspace it runs in, wherever it is), so
/// requiring `fs.write` only refused workspaces outside the home folder (a project on Windows' `D:`).
pub fn grant_folder(sys: &System, cwd: &str) -> Result<PathBuf, JsError> {
    let folder = sys
        .access
        .authorize_file_with_paths(Path::new(cwd), &sys.data_dir.clone().unwrap_or_default(), &sys.paths, false)
        .map_err(|_| JsError::access_denied(format!("`{cwd}` is not granted by capabilities.fs.read"), "fs", cwd.to_owned()))?;
    if !folder.is_dir() {
        return Err(JsError::Error(format!("`{}` is not a folder", folder.display())).with_code("ENOTDIR"));
    }
    Ok(folder)
}

/// A system error as a JS error.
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

    /// Capabilities granting `programs` and reading anywhere.
    pub fn granting(programs: &[&str]) -> String {
        let programs = programs.iter().map(|program| format!("\"{program}\"")).collect::<Vec<_>>().join(", ");
        format!(r#"{{ "process": {{ "execute": [{programs}] }}, "fs": {{ "read": ["/"] }} }}"#)
    }
}

#[cfg(all(test, unix))]
mod tests {
    use std::ffi::OsString;

    use super::testing::{granting, system};
    use super::*;

    fn vars() -> Vec<(OsString, OsString)> {
        ["PATH", "HOME", "WAYLAND_DISPLAY", "HYPRLAND_INSTANCE_SIGNATURE", "XDG_RUNTIME_DIR", "SSH_AUTH_SOCK", "SHELL", "NOTIFY_SOCKET", "USER", "ANY_OTHER"]
            .iter()
            .map(|name| (name.into(), "x".into()))
            .collect()
    }

    fn names(env: Vec<(OsString, OsString)>) -> Vec<String> {
        env.into_iter().map(|(name, _)| name.to_string_lossy().into_owned()).collect()
    }

    fn nothing() -> Vec<(OsString, OsString)> {
        Vec::new()
    }

    #[test]
    fn a_child_inherits_the_environment_but_not_the_agent_or_the_supervisor() {
        let child = names(environment(false, vars().into_iter(), nothing));
        assert_eq!(child, ["PATH", "HOME", "WAYLAND_DISPLAY", "HYPRLAND_INSTANCE_SIGNATURE", "XDG_RUNTIME_DIR", "USER", "ANY_OTHER"]);
        // The user's own session (login shell, ssh) also has the SSH agent and login shell.
        let session = names(environment(true, vars().into_iter(), nothing));
        assert_eq!(session, ["PATH", "HOME", "WAYLAND_DISPLAY", "HYPRLAND_INSTANCE_SIGNATURE", "XDG_RUNTIME_DIR", "SSH_AUTH_SOCK", "SHELL", "USER", "ANY_OTHER"]);
    }

    fn manager() -> Vec<(OsString, OsString)> {
        parse_show_environment("WAYLAND_DISPLAY=wayland-9\nHYPRLAND_INSTANCE_SIGNATURE=sig\nHYPRLAND_CMD=$'a b'\nSECRET=x\nDISPLAY=\nXDG_SESSION_TYPE=$'q'\nXDG_RUNTIME_DIR=/run/user/1")
    }

    #[test]
    fn a_launcher_without_the_session_gets_it_from_the_session_manager() {
        let launched: Vec<(OsString, OsString)> = vec![("PATH".into(), "/bin".into()), ("XDG_RUNTIME_DIR".into(), "/run/user/2".into())];
        let env = environment(false, launched.into_iter(), manager);
        let get = |name: &str| env.iter().find(|(set, _)| set == name).map(|(_, value)| value.to_str().unwrap().to_owned());
        assert_eq!(get("WAYLAND_DISPLAY").as_deref(), Some("wayland-9"));
        assert_eq!(get("HYPRLAND_INSTANCE_SIGNATURE").as_deref(), Some("sig"));
        // What Koi has wins; quoted, empty and unrelated names are not taken.
        assert_eq!(get("XDG_RUNTIME_DIR").as_deref(), Some("/run/user/2"));
        for absent in ["HYPRLAND_CMD", "SECRET", "DISPLAY", "XDG_SESSION_TYPE"] {
            assert_eq!(get(absent), None, "{absent}");
        }
    }

    #[test]
    fn the_session_manager_is_not_asked_when_nothing_is_missing() {
        let all: Vec<(OsString, OsString)> = SESSION_BUS_ENV.iter().map(|name| ((*name).into(), "x".into())).collect();
        let env = environment(false, all.clone().into_iter(), || panic!("asked"));
        assert_eq!(env, all);
    }

    fn locale_after(vars: &[(&str, &str)], installed: &[&str]) -> Vec<(String, String)> {
        let mut env: Vec<(OsString, OsString)> = vars.iter().map(|(name, value)| (name.into(), value.into())).collect();
        ensure_utf8(&mut env, || installed.iter().map(ToString::to_string).collect());
        env.into_iter().map(|(name, value)| (name.to_string_lossy().into_owned(), value.to_string_lossy().into_owned())).collect()
    }

    #[test]
    fn a_program_without_a_utf8_locale_gets_one() {
        let installed = ["C", "C.utf8", "en_US.utf8"];
        // Unset, POSIX, or a legacy codeset: the deciding variable becomes UTF-8.
        assert_eq!(locale_after(&[("PATH", "/bin")], &installed), [("PATH".into(), "/bin".into()), ("LANG".into(), "C.UTF-8".into())]);
        assert_eq!(locale_after(&[("LANG", "C")], &installed), [("LANG".into(), "C.UTF-8".into())]);
        assert_eq!(locale_after(&[("LANG", "de_DE.ISO-8859-1")], &["en_US.UTF-8"]), [("LANG".into(), "en_US.UTF-8".into())]);
        // `LC_ALL` outranks `LANG`: it is the one replaced.
        assert_eq!(
            locale_after(&[("LANG", "en_US.UTF-8"), ("LC_ALL", "C")], &installed),
            [("LANG".into(), "en_US.UTF-8".into()), ("LC_ALL".into(), "C.UTF-8".into())]
        );
    }

    #[test]
    fn a_utf8_locale_stays_and_a_missing_one_is_not_named() {
        let installed = ["C.utf8"];
        for locale in ["en_US.UTF-8", "fr_FR.utf8", "de_DE.UTF-8@euro"] {
            assert_eq!(locale_after(&[("LANG", locale)], &installed), [("LANG".into(), locale.into())]);
        }
        assert_eq!(locale_after(&[("LANG", "C")], &["C", "POSIX"]), [("LANG".into(), "C".into())]);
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

#[cfg(test)]
mod windows_lookup {
    use super::*;

    #[test]
    fn a_runnable_extension_comes_off_in_any_case() {
        assert_eq!(without_runnable_extension("claude.cmd"), "claude");
        assert_eq!(without_runnable_extension("CMD.EXE"), "CMD");
        assert_eq!(without_runnable_extension("pwsh.Exe"), "pwsh");
        assert_eq!(without_runnable_extension("run.Bat"), "run");
        assert_eq!(without_runnable_extension("notes.txt"), "notes.txt");
        assert_eq!(without_runnable_extension(".exe"), ".exe");
        assert_eq!(without_runnable_extension("codex"), "codex");
    }

    #[test]
    fn a_bare_name_is_found_by_its_runnable_extensions_in_path_order() {
        let root = std::env::temp_dir().join(format!("koi-pty-resolve-{}", std::process::id()));
        let (first, npm) = (root.join("first"), root.join("npm"));
        std::fs::create_dir_all(&first).unwrap();
        std::fs::create_dir_all(&npm).unwrap();
        // npm leaves an extensionless sh script beside the shim: it is not what Windows runs.
        for file in [first.join("codex.js"), npm.join("claude"), npm.join("claude.cmd"), npm.join("codex.cmd")] {
            std::fs::write(file, "").unwrap();
        }
        let path = std::env::join_paths([&first, &npm]).unwrap();
        let pathext = std::ffi::OsString::from(".COM;.EXE;.BAT;.CMD;.VBS;.JS");
        assert_eq!(resolve("claude", Some(&path), Some(&pathext)), npm.join("claude.cmd"));
        assert_eq!(resolve("codex", Some(&path), Some(&pathext)), npm.join("codex.cmd"), "a .js is not runnable");
        assert_eq!(resolve("claude", Some(&path), None), npm.join("claude.cmd"), "no PATHEXT: the runnable ones");
        // A path is tried as given, then with each extension; a miss stays as asked.
        let shim = npm.join("claude");
        assert_eq!(resolve(shim.to_str().unwrap(), None, Some(&pathext)), npm.join("claude.cmd"));
        assert_eq!(resolve("git", Some(&path), Some(&pathext)), PathBuf::from("git"));
        std::fs::remove_dir_all(root).unwrap();
    }
}
