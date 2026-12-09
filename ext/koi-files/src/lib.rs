//! Local files and the system's file manager, through nsh's own file requests (Rust's only: no runtime module gives
//! them to TSX): the folder dialog (`NSOpenPanel`, `IFileOpenDialog`, GTK's `GtkFileDialog`), opening a file in its
//! default app, and showing one selected in Finder, File Explorer or the desktop's file manager.

use nsh_core::file_dialog::OpenDialog;
use nsh_core::prelude::*;

#[native_module("koi-files")]
fn native(registry: &mut Registry) {
    registry.class::<LocalFiles>();
}

/// This machine's files, as its system shows them.
#[class]
pub struct LocalFiles;

#[class]
impl LocalFiles {
    /// Whether there is a folder dialog to pick a workspace with: the desktops.
    pub fn can_pick_folder(sys: System) -> bool {
        sys.os.is_desktop()
    }

    /// Asks for a folder, starting in `directory`: `None` when the user cancels; the error when no dialog could show
    /// (Linux without a file chooser portal).
    pub async fn pick_folder(title: String, directory: String) -> Result<Option<String>, String> {
        let dialog = OpenDialog::folders().title(title).button_label("Add").directory(directory);
        let picked = pick_paths(dialog).await?;
        Ok(picked.and_then(|paths| paths.into_iter().next()).map(|path| path.to_string_lossy().into_owned()))
    }

    /// Opens the file or folder at `path` (absolute) in its default app; the error when none opens it.
    pub async fn open(path: String) -> Result<(), String> {
        open_path(path).await
    }

    /// Shows the file or folder at `path` (absolute) selected in the file manager; the error when it cannot.
    pub async fn reveal(path: String) -> Result<(), String> {
        reveal_path(path).await
    }
}
