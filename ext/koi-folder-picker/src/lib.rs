//! The system's own folder dialog (NSOpenPanel, IFileDialog, the XDG portal),
//! which nsh's `Picker` lacks: it picks files only. The dialog runs on the
//! system's loop, so the engine thread keeps running while it is open.
//!
//! On Linux rfd uses the portal, else zenity; with neither, the dialog looks
//! like a cancel, and `available()` cannot tell beforehand.

use nsh_core::prelude::*;

#[native_module("koi-folder-picker")]
fn native(registry: &mut Registry) {
    registry.class::<FolderPicker>();
}

/// The system's folder dialog.
#[class]
pub struct FolderPicker;

#[class]
impl FolderPicker {
    /// Whether there is a folder dialog here: the desktops (macOS, Windows, Linux).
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
