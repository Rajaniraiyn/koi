//! Keeps the computer from sleeping on its own while an agent works, through the desktops' power APIs (`caffeinate`:
//! IOKit on macOS, logind on Linux, `SetThreadExecutionState` on Windows). The phones and the browser sleep as they
//! would: nothing here for them. The display may still turn off; only the system's idle sleep is held.

use nsh_core::prelude::*;

#[cfg_attr(any(target_os = "macos", target_os = "linux", target_os = "windows"), path = "desktop.rs")]
#[cfg_attr(not(any(target_os = "macos", target_os = "linux", target_os = "windows")), path = "none.rs")]
mod hold;

#[native_module("koi-awake")]
fn native(registry: &mut Registry) {
    registry.module::<KeepAwake>();
}

/// The system's idle sleep, held or not.
#[module]
struct KeepAwake;

#[module]
impl KeepAwake {
    /// Holds the system awake while `on`, and lets it sleep again when not. Asking again for the state it is in changes
    /// nothing. Where the system refuses, or there is nothing to hold, it does nothing.
    pub fn set(on: bool) {
        hold::set(on);
    }
}
