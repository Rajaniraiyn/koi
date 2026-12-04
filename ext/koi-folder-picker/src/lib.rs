//! The system's own dialog for choosing a folder (NSOpenPanel, IFileDialog, the
//! XDG portal), which nsh's `Picker` does not offer: it picks files only.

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
