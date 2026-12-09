//! [`Switch`]: the system's switch, iOS's, macOS's and Android's, with
//! `nsh/base`'s `Switch` props.

use nsh_core::{
    JsonValue,
    element::{NativeEvent, native},
    platform::Os,
    prelude::*,
};

use crate::{SWITCH_COMPONENT, label, system_switch, token_color};

/// The props of [`Switch`], as `nsh/base`'s `Switch` names them.
#[derive(Debug, Clone, PartialEq, Props)]
pub struct SwitchProps {
    /// On or off (default off). The app owns the value: the user's flip is
    /// reported with `onChange`, and the switch shows the value the app
    /// passes back.
    #[prop(default)]
    pub checked: Prop<bool>,
    /// It cannot be flipped (default false): the system dims it and screen
    /// readers say it is dimmed.
    #[prop(default)]
    pub disabled: Prop<bool>,
    /// What screen readers say with the switch's state: the setting it
    /// turns on (`"Notifications"`).
    pub accessibility_label: Prop<Option<SharedString>>,
}

/// The events of a [`Switch`].
#[derive(Debug, Clone, PartialEq, Event)]
pub enum SwitchEvent {
    /// The user flipped the switch: the value it asks for. The switch moves
    /// at once, as the system's does; the app sets `checked`, and a value
    /// the app keeps moves it back.
    #[args(checked)]
    Change(bool),
}

/// The system's switch, in its look, motion, haptics and accessibility: a
/// `UISwitch` on iOS (Liquid Glass on iOS 26 and later), on in the theme's
/// `primary` in the appearance shown; an `NSSwitch` on macOS, in the
/// user's accent color, as every Mac switch is (AppKit gives a switch no
/// color); on Android the framework's switch drawn as Material 3's, on in
/// the theme's `primary` (the system's dynamic color without one), in the
/// app's appearance. Its size is the system's where the style leaves it
/// open. Elsewhere (Windows, Linux, the web, terminals) it takes no room
/// and shows nothing, and the app shows `nsh/base`'s `Switch` with the
/// same props.
#[component]
pub fn Switch(props: SwitchProps, cx: Scope<SwitchEvent>) -> impl IntoElement {
    if !system_switch() {
        return view().hidden().into_element();
    }
    let shown = element_ref();
    let switch = native(SWITCH_COMPONENT)
        .element_ref(&shown)
        .prop("checked", move || JsonValue::Bool(props.checked.get()))
        .prop("disabled", move || JsonValue::Bool(props.disabled.get()))
        .prop("accessibilityLabel", move || {
            label(props.accessibility_label.get())
        });
    // iOS's on tint, as `colors` (the platform reads the first); Android's
    // as `tint` (`#RRGGBB`), with the appearance shown (`dark`), which its
    // drawn track and thumb follow. Each is sent again only when the theme
    // or the appearance changes.
    let switch = match os() {
        Os::Ios => switch.prop("colors", || {
            JsonValue::Array(vec![token_color("primary")])
        }),
        Os::Android => switch
            .prop("tint", || {
                tokens()
                    .color("primary")
                    .map_or(JsonValue::Null, |primary| color(primary).to_hex().into())
            })
            .prop("dark", || JsonValue::Bool(dark())),
        _ => switch,
    };
    switch
        .on_native_event(move |event: &NativeEvent| {
            if &*event.name == "change"
                && let Some(checked) = event.data.as_bool()
            {
                cx.emit(SwitchEvent::Change(checked));
                // The control moved itself under the finger. Once the app
                // has heard the flip, a value it kept (it turned the flip
                // down) moves the switch back; a new one comes as `checked`.
                spawn(async move {
                    if props.checked.get_untracked() != checked {
                        shown.command("checked", JsonValue::Bool(!checked));
                    }
                });
            }
        })
        .into_element()
}
