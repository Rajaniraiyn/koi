//! Local files and the system's file manager, through nsh's own file requests (Rust's only: no runtime module gives
//! them to TSX): the folder dialog (`NSOpenPanel`, `IFileOpenDialog`, GTK's `GtkFileDialog`), opening a file in its
//! default app, showing one selected in Finder, File Explorer or the desktop's file manager, the save dialog
//! (`NSSavePanel`, `IFileSaveDialog`, GTK's) for what Koi exports, and moving a file to the trash.

use nsh_core::file_dialog::{FileFilter, OpenDialog, SaveDialog};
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

    /// Asks where to save `text`, suggesting `name` (`"Session.md"`) of the kind `kind` (`"Markdown"`) with
    /// `extension` (`"md"`) in `directory`, then writes it there: its path, `None` when the user cancels; the error when
    /// no dialog could show or the file could not be written. The user chose the file in the system's dialog, so it is
    /// written wherever that is, outside the folders the app may write to of its own accord.
    pub async fn save_text(
        title: String,
        name: String,
        kind: String,
        extension: String,
        directory: String,
        text: String,
    ) -> Result<Option<String>, String> {
        let dialog = SaveDialog::new()
            .title(title)
            .file_name(name)
            .filter(FileFilter::new(kind, [extension]))
            .button_label("Save")
            .directory(directory);
        let Some(path) = pick_save_path(dialog).await? else {
            return Ok(None);
        };
        let written = path.clone();
        blocking(move || std::fs::write(&written, text))
            .await
            .map_err(|error| error.to_string())?
            .map_err(|error| error.to_string())?;
        Ok(Some(path.to_string_lossy().into_owned()))
    }

    /// Moves the file or folder at `path` (absolute) to the trash (the Recycle Bin on Windows), so the user can take it
    /// back: where it went when the system says (macOS), else `None`; the error when it could not (no such file, a
    /// volume without a trash).
    pub async fn trash(path: String) -> Result<Option<String>, String> {
        let trashed = move_to_trash(path).await?;
        Ok(trashed.map(|path| path.to_string_lossy().into_owned()))
    }
}
