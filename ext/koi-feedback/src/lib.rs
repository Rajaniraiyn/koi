//! The system's own feedback NSH does not reach, each OS's through its own API (`ui/feedback.ts` decides when):
//! - Android: the touch sound. NSH's views take a tap through its own gestures, never `View.performClick`, so the
//!   system's click never sounds; `click` plays it as a framework button does, through
//!   `AudioManager.playSoundEffect(FX_KEY_CLICK)`, which the system plays only while the user's Touch sounds setting is
//!   on, at its own volume.
//! - macOS: the Force Touch trackpad's haptics (`NSHapticFeedbackManager`; NSH's `Haptics` is the phones' only), as
//!   AppKit's own controls play them: an alignment as something snaps, a level change as a value steps, a generic one
//!   otherwise. The trackpad plays them only while a finger is on it; nothing plays while the user turned Force Click
//!   and haptic feedback off.
//! - Elsewhere nothing: Windows' input haptics (`InputHapticsManager`) need a Windows 11 SDK newer than Koi builds
//!   with, and iOS's haptics are NSH's.

use nsh_core::prelude::*;

#[cfg_attr(target_os = "android", path = "android.rs")]
#[cfg_attr(target_os = "macos", path = "macos.rs")]
#[cfg_attr(not(any(target_os = "android", target_os = "macos")), path = "none.rs")]
mod system;

#[native_module("koi-feedback")]
fn native(registry: &mut Registry) {
    registry.module::<SystemFeedback>();
}

/// A trackpad haptic's kind, as AppKit names them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, PropEnum)]
pub enum TrackpadPattern {
    /// Anything without a kind of its own: a toggle, a choice.
    #[default]
    Generic,
    /// Something snapped into place: an edge to a size, a drag past its threshold.
    Alignment,
    /// A value stepped to its next level: a press held to its second stage.
    LevelChange,
}

/// The system's own feedback.
#[module]
struct SystemFeedback;

#[module]
impl SystemFeedback {
    /// Plays the system's click, as a pressed button does, when the user's Touch sounds setting is on (Android);
    /// nothing elsewhere.
    pub fn click() {
        system::click();
    }

    /// Plays a trackpad haptic under the finger, as the frame draws, when the trackpad has them and the user did not
    /// turn them off (macOS); nothing elsewhere.
    pub fn trackpad(pattern: TrackpadPattern) {
        system::trackpad(pattern);
    }
}
