//! Keeps the device from sleeping on its own while an agent works, through each system's power API (`caffeinate`: IOKit
//! on macOS, logind on Linux, `SetThreadExecutionState` on Windows, a wake lock on Android, the idle timer on iOS). Only
//! the foreground is held on the phones: iOS suspends a backgrounded app whatever it asks, and Android's wake lock does not
//! outlast a stopped process. The browser sleeps as it would: nothing here for it.

use nsh_core::prelude::*;

#[cfg_attr(not(target_family = "wasm"), path = "hold.rs")]
#[cfg_attr(target_family = "wasm", path = "none.rs")]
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
