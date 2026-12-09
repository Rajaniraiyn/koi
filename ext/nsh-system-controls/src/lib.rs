//! The system's own switch ([`Switch`]) and segmented control
//! ([`SegmentedControl`]) for Native Shell apps, an nshm: UIKit's on iOS,
//! AppKit's on macOS, and on Android the framework's switch drawn as
//! Material 3's. Each takes the props and events of its `nsh/base`
//! counterpart (`Switch`'s `checked`, `disabled`, `accessibilityLabel` and
//! `onChange({ checked })`; `Select`'s `items`, `value`, `disabled` and
//! `onChange({ value })`), so an app shows one or the other with the same
//! props.
//!
//! The props and events live here, once; each platform's file only makes
//! the view, applies each prop as it changes (and the switch's `checked`
//! command, sent only to move it back after a flip the app turned down)
//! and reports the user's change (`change`, with the switch's value or the
//! segment's index). Elsewhere (Windows, Linux, the web, terminals, and
//! Android's segmented control) the element takes no room and shows
//! nothing, and the app shows `nsh/base`'s.
//!
//! Android's switch is upstream's: the framework's `android.widget.Switch`
//! (its touch, drag, motion, keyboard and TalkBack) with Material 3's track
//! and thumb drawn over it, in the system's dynamic colors and the theme's
//! `primary` (`android/java`, packaged as `android/nsh-system-controls.jar`).
//! Android has no segmented control on purpose: Material 3's segmented
//! button lives in the Material Components library, a Java dependency for
//! one widget.
//!
//! Windows and Linux have none on purpose: Win32 has no switch or
//! segmented control, and WinUI's need the Windows App SDK runtime and a
//! XAML island, whose window covers whatever NSH draws over it and whose
//! keyboard focus NSH's message loop does not route; GTK's widgets wear the
//! GTK theme (GNOME's Adwaita on every desktop) rather than the app's
//! colors, which `nsh/base`'s already wear there.

mod segmented_control;
mod switch;

#[cfg(target_os = "android")]
mod android;
#[cfg(target_os = "ios")]
mod ios;
#[cfg(target_os = "macos")]
mod macos;

use nsh_core::{
    JsonValue,
    platform::{Idiom, Os},
    prelude::*,
};

pub use crate::{
    segmented_control::{
        SegmentedControl, SegmentedControlElement, SegmentedControlEvent, SegmentedControlItem,
        SegmentedControlProps, segmented_control,
    },
    switch::{Switch, SwitchElement, SwitchEvent, SwitchProps, switch},
};

/// The native component of [`SegmentedControl`], which this crate
/// registers on iOS and macOS.
pub const SEGMENTED_CONTROL_COMPONENT: &str = "nsh-system-controls/segmented-control";
/// The native component of [`Switch`], which this crate registers on iOS,
/// macOS and Android.
pub const SWITCH_COMPONENT: &str = "nsh-system-controls/switch";

#[native_module("nsh-system-controls")]
fn native(registry: &mut Registry) {
    registry.register::<SegmentedControl>().register::<Switch>();
}

#[native_components(ios)]
fn components(components: &nsh_platform_ios::Components) {
    ios::register(components);
}

#[native_components(macos)]
fn components(components: &nsh_platform_macos::Components) {
    macos::register(components);
}

#[native_components(android)]
fn components(components: &nsh::Components) {
    android::register(components);
}

/// Whether the system draws the segmented control here: on iOS or macOS,
/// in a window. A terminal on either draws cells, where no system view
/// shows.
fn system_draws() -> bool {
    idiom() != Idiom::Terminal && matches!(os(), Os::Ios | Os::MacOs)
}

/// Whether the system draws the switch here: where it draws the segmented
/// control, and on Android.
fn system_switch() -> bool {
    system_draws() || (idiom() != Idiom::Terminal && os() == Os::Android)
}

/// Theme token `name` in the appearance shown, as the platforms take a
/// color: `0xRRGGBBAA`, `null` where the theme has none. Reading it
/// subscribes to the theme and the appearance, so a new theme or scheme
/// sends the color again and nothing else.
fn token_color(name: &str) -> JsonValue {
    tokens().color(name).map_or(JsonValue::Null, |token| {
        nsh_core::Color::from(color(token)).0.into()
    })
}

/// An `accessibilityLabel` as the platforms take it: `null` for none.
fn label(label: Option<SharedString>) -> JsonValue {
    label.map_or(JsonValue::Null, |label| label.as_ref().into())
}
