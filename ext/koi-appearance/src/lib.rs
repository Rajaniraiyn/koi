//! The system's appearance settings nsh's environment does not carry (it has the scheme, the text size, reduced motion
//! and the screen reader): the accent color, and the user's requests for more contrast and less transparency. Each OS's
//! own APIs read them, and Koi follows them as they change (`system` has each OS's):
//! - macOS: `NSColor.controlAccentColor` and `NSWorkspace`'s accessibility display options, followed through
//!   `NSSystemColorsDidChangeNotification` and `NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification`;
//! - Windows: the accent palette's shades Windows 11's own accent buttons take, the high contrast setting and
//!   transparency effects, followed through registry change notifications;
//! - Linux: the settings portal's `org.freedesktop.appearance` `accent-color` and `contrast`, followed through its
//!   `SettingChanged` (desktops that set none leave Koi's own accent);
//! - Android 12 and later: Material You's accent, read again each time the app comes to the front (a wallpaper change
//!   reaches a running app no other way);
//! - iOS: no accent of the user's: UIKit's tint, `systemBlue`;
//! - the web and terminals: nothing, so Koi's own accent stands.

use std::{cell::Cell, sync::OnceLock};

use nsh_core::{Color, prelude::*};
use tokio::sync::watch;

#[cfg_attr(target_os = "linux", path = "linux.rs")]
#[cfg_attr(target_os = "macos", path = "macos.rs")]
#[cfg_attr(target_os = "windows", path = "windows.rs")]
#[cfg_attr(target_os = "android", path = "android.rs")]
#[cfg_attr(target_os = "ios", path = "ios.rs")]
#[cfg_attr(not(any(target_os = "linux", target_os = "macos", target_os = "windows", target_os = "android", target_os = "ios")), path = "none.rs")]
mod system;

#[native_module("koi-appearance")]
fn native(registry: &mut Registry) {
    registry.module::<SystemAppearance>();
}

/// The system's accent, as the OS shades it for each scheme.
#[derive(Debug, Clone, Copy, PartialEq, JsObject)]
pub struct Accent {
    /// On a light background.
    pub light: Color,
    /// On a dark background.
    pub dark: Color,
}

impl Accent {
    /// One color for both schemes, where the OS gives a single one.
    #[cfg_attr(not(any(target_os = "linux", target_os = "macos")), allow(dead_code))]
    pub(crate) fn single(color: Color) -> Self {
        Self { light: color, dark: color }
    }
}

/// What the system asks of an app's look beyond its scheme.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct SystemLook {
    /// The user's accent color; `None` where the OS has none.
    pub accent: Option<Accent>,
    /// The user asked for more contrast (macOS' Increase Contrast, a Windows contrast theme, the portal's `contrast`).
    pub contrast: bool,
    /// The user asked for less transparency (macOS' Reduce Transparency, Windows' transparency effects off).
    pub reduce_transparency: bool,
}

/// The system's appearance settings nsh does not report.
#[module]
pub struct SystemAppearance;

#[module]
impl SystemAppearance {
    /// The system's look, followed as the user changes it: a reactive read that updates on its own.
    pub fn look(_cx: &mut ModuleCx) -> Signal<SystemLook> {
        let look = global::<SystemLook>();
        if !FOLLOWING.replace(true) {
            let mut changes = latest().subscribe();
            // Android's accent is read, not followed: read it now, so the first answer carries it (the app mounts on it).
            #[cfg(target_os = "android")]
            publish(system::read());
            look.set(changes.borrow_and_update().clone());
            #[cfg(target_os = "android")]
            effect(|| {
                if lifecycle() == nsh_core::platform::Lifecycle::Active {
                    publish(system::read());
                }
            });
            spawn(async move {
                let _following = Following;
                while changes.changed().await.is_ok() {
                    look.set(changes.borrow_and_update().clone());
                }
            });
        }
        look
    }
}

thread_local! {
    /// A task of this engine sets `look` from the latest one; it ends with the run that asked (a hot reload).
    static FOLLOWING: Cell<bool> = const { Cell::new(false) };
}

/// Lets the next `look` follow again once the task following ends.
struct Following;

impl Drop for Following {
    fn drop(&mut self) {
        FOLLOWING.set(false);
    }
}

/// The latest look, which the OS's side (`system::follow`, on its own threads or callbacks) publishes; started on the
/// first read, once per process.
fn latest() -> &'static watch::Sender<SystemLook> {
    static LATEST: OnceLock<watch::Sender<SystemLook>> = OnceLock::new();
    let mut first = false;
    let latest = LATEST.get_or_init(|| {
        first = true;
        watch::Sender::new(SystemLook::default())
    });
    if first {
        system::follow(publish);
    }
    latest
}

/// Publishes what the system says now, waking the engine only when it changed.
fn publish(now: SystemLook) {
    latest().send_if_modified(|was| {
        let changed = *was != now;
        *was = now;
        changed
    });
}

/// An 8-bit channel of a component from 0 to 1; `None` out of range (the portal's "unset").
#[cfg_attr(not(any(target_os = "linux", target_os = "macos")), allow(dead_code))]
pub(crate) fn channel(value: f64) -> Option<u8> {
    (0.0..=1.0).contains(&value).then(|| (value * 255.0).round() as u8)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn channels_out_of_range_are_unset() {
        assert_eq!(channel(0.0), Some(0));
        assert_eq!(channel(0.5), Some(128));
        assert_eq!(channel(1.0), Some(255));
        assert_eq!(channel(-1.0), None);
        assert_eq!(channel(f64::NAN), None);
    }
}
