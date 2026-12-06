//! The system's own dialog for choosing a folder (NSOpenPanel, IFileDialog, the
//! XDG portal), which nsh's `Picker` does not offer: it picks files only.
//!
//! Data flow: one call, one answer. `pick` is async and the dialog runs on the
//! system's own loop (the portal over D-Bus on Linux, the main thread's panel
//! on macOS), so the engine thread keeps running while it is open. iOS,
//! Android and the web have no folder dialog: `available()` is false and
//! `pick` resolves to nothing, as a cancel does.
//!
//! On Linux rfd asks the portal, else zenity, and a desktop with neither looks
//! like a cancel too: `available()` cannot tell beforehand, the portal being
//! started on demand by D-Bus (its name unowned until then) and rfd's D-Bus
//! client its own.

use nsh_core::prelude::*;

/// What `koi-folder-picker` exports to TSX.
#[native_module("koi-folder-picker")]
fn native(registry: &mut Registry) {
    registry.class::<FolderPicker>();
}

/// The system's dialog for choosing a folder.
#[class]
pub struct FolderPicker;

#[class]
impl FolderPicker {
    /// Whether the system has a folder dialog to show: the desktops (macOS, Windows, Linux).
    pub fn available(sys: System) -> bool {
        cfg!(any(target_os = "macos", target_os = "windows", target_os = "linux")) && sys.os.is_desktop()
    }

    /// Asks for a folder, starting in `directory`; `None` when the user cancels.
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    pub async fn pick(title: String, directory: String) -> Option<String> {
        let folder = rfd::AsyncFileDialog::new().set_title(title).set_directory(directory).pick_folder().await?;
        Some(folder.path().to_string_lossy().into_owned())
    }

    /// Asks for a folder, starting in `directory`; `None` when the user cancels.
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    pub async fn pick(_title: String, _directory: String) -> Option<String> {
        None
    }
}
