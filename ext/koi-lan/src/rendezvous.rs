//! The rendezvous file: how another Koi or an SSH client on this machine finds the server.

use std::io::{self, Write};
use std::path::{Path, PathBuf};

use crate::Rendezvous;

const FILE: &str = "lan.json";

/// `$XDG_STATE_HOME/koi`, else `~/.local/state/koi`. The same on every OS, so an SSH client can read it with a shell expansion.
/// `~` is `$HOME`, else on Windows `%USERPROFILE%`: a Windows app has no `HOME`, and the `sh` an SSH client reaches there
/// (Git for Windows', MSYS2's) sets `HOME` to the profile folder.
pub(crate) fn directory() -> Option<PathBuf> {
    let absolute = |name| std::env::var_os(name).map(PathBuf::from).filter(|path| path.is_absolute());
    let home = absolute("HOME").or_else(|| if cfg!(windows) { absolute("USERPROFILE") } else { None });
    let state = absolute("XDG_STATE_HOME").or_else(|| home.map(|home| home.join(".local").join("state")))?;
    Some(state.join("koi"))
}

/// Writes `dir/lan.json` (0700 directory, 0600 file on unix) via a temporary file renamed over it, so readers never see a partial file.
pub(crate) fn write(dir: &Path, rendezvous: &Rendezvous) -> io::Result<()> {
    let mut directory = std::fs::DirBuilder::new();
    directory.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut directory, 0o700);
    directory.create(dir)?;
    let temporary = dir.join(format!("{FILE}.{}.tmp", std::process::id()));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let written = options
        .open(&temporary)
        .and_then(|mut file| file.write_all(&serde_json::to_vec(rendezvous)?).and_then(|()| file.sync_all()))
        .and_then(|()| std::fs::rename(&temporary, dir.join(FILE)));
    if written.is_err() {
        let _ = std::fs::remove_file(&temporary);
    }
    written
}

/// The file in `dir`, if it parses as a rendezvous.
pub(crate) fn read(dir: &Path) -> Option<Rendezvous> {
    serde_json::from_slice(&std::fs::read(dir.join(FILE)).ok()?).ok()
}

/// Removes the file in `dir` only if it still holds `secret`; a newer Koi's file survives.
pub(crate) fn remove(dir: &Path, secret: &str) {
    if read(dir).is_some_and(|current| current.secret == secret) {
        let _ = std::fs::remove_file(dir.join(FILE));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::LanServer;

    #[test]
    fn advertising_leaves_a_private_file_that_rendezvous_reads_and_dropping_removes_it() {
        let dir = std::env::temp_dir().join(format!("koi-lan-rendezvous-{}", std::process::id())).join("koi");
        let server = LanServer::new(0).unwrap();
        assert_eq!(read(&dir), None, "missing");
        server.advertise_in(dir.clone(), "id-1".into(), "se\"cret".into()).unwrap();
        assert_eq!(read(&dir), Some(Rendezvous { port: server.port, secret: "se\"cret".into(), id: "id-1".into() }));
        let file = dir.join("lan.json");
        let json: serde_json::Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(json, serde_json::json!({ "port": server.port, "secret": "se\"cret", "id": "id-1" }));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
            assert_eq!(std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
        }
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "no temporary file left");
        // Advertising again replaces it whole.
        server.advertise_in(dir.clone(), "id-2".into(), "next".into()).unwrap();
        assert_eq!(read(&dir).unwrap().id, "id-2");
        drop(server);
        assert_eq!(read(&dir), None, "removed with its server");
        std::fs::remove_dir_all(dir.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_server_leaves_another_secrets_file_alone_and_junk_is_no_rendezvous() {
        let dir = std::env::temp_dir().join(format!("koi-lan-newer-{}", std::process::id()));
        let older = LanServer::new(0).unwrap();
        let newer = LanServer::new(0).unwrap();
        older.advertise_in(dir.clone(), "a".into(), "old".into()).unwrap();
        newer.advertise_in(dir.clone(), "b".into(), "new".into()).unwrap();
        drop(older);
        assert_eq!(read(&dir).unwrap().secret, "new", "the newer Koi's file survives");
        std::fs::write(dir.join("lan.json"), "{\"port\": ").unwrap();
        assert_eq!(read(&dir), None, "invalid");
        std::fs::write(dir.join("lan.json"), "{\"port\":1,\"secret\":\"new\"}").unwrap();
        assert_eq!(read(&dir), None, "incomplete");
        drop(newer);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
